//! Orquestração de agentes — comandos Tauri e o `AgentRunner` de produção (sessões reais da Cactos).

use super::*;
use crate::orch_engine::*;
use crate::orch_model::*;
use crate::orch_store::*;

/// Runner de produção: delega ao runtime de sessões existente (mesmos adaptadores, sandbox, aprovações, MCP e auditoria).
pub(crate) struct TauriRunner {
    pub app: AppHandle,
    pub db: SqlitePool,
    pub agents: LiveSessions,
}

fn approval_id_from(error: &AppError) -> Option<String> {
    let text = error.to_string();
    let rest = text.split("solicitação ").nth(1)?;
    let id = rest.split(' ').next()?;
    (text.contains("exige aprovação") && !id.is_empty()).then(|| id.to_string())
}

fn runner_error(error: AppError) -> RunnerError {
    match approval_id_from(&error) {
        Some(id) => RunnerError::NeedsApproval(id),
        None => RunnerError::Other(error.to_string()),
    }
}

/// Texto final do agente: a última mensagem de resultado/texto com conteúdo (melhor esforço; o formato varia por CLI).
async fn final_message(db: &SqlitePool, session_id: &str) -> Option<String> {
    for kinds in [
        "('result', 'turn.completed', 'item.completed', 'assistant', 'message', 'text')",
        "(SELECT event_type FROM agent_messages WHERE session_id = ?1 AND role = 'agent' AND content IS NOT NULL AND TRIM(content) != '' AND event_type NOT LIKE '%error%' AND event_type NOT LIKE '%tool%')",
    ] {
        let sql = format!("SELECT content FROM agent_messages WHERE session_id = ?1 AND role = 'agent' AND content IS NOT NULL AND TRIM(content) != '' AND event_type IN {kinds} ORDER BY created_at DESC, rowid DESC LIMIT 1");
        if let Ok(Some(text)) = sqlx::query_scalar::<_, String>(&sql).bind(session_id).fetch_optional(db).await {
            return Some(text);
        }
    }
    None
}

impl AgentRunner for TauriRunner {
    async fn agents(&self) -> Vec<AgentDescriptor> {
        let mut adapters = vec![codex_adapter(), claude_adapter(), gemini_adapter()];
        adapters.extend(
            HEADLESS_AGENTS
                .iter()
                .filter_map(|agent| headless_adapter(agent.0)),
        );
        adapters
            .into_iter()
            .map(|adapter| {
                describe_agent(
                    &adapter.id,
                    &adapter.display_name,
                    adapter.installed,
                    adapter.version.clone(),
                )
            })
            .collect()
    }

    async fn start(&self, request: StartRequest) -> Result<String, RunnerError> {
        start_agent_runtime(
            self.app.clone(),
            request.agent_id,
            request.project_path,
            request.prompt,
            request.sandbox,
            request.approval_id,
            request.model,
            None,
            None,
            None,
            self.db.clone(),
            self.agents.clone(),
        )
        .await
        .map(|record| record.id)
        .map_err(runner_error)
    }

    async fn resume(&self, session_id: &str, request: StartRequest) -> Result<String, RunnerError> {
        resume_agent_runtime(
            self.app.clone(),
            request.project_path,
            session_id.to_string(),
            request.prompt,
            request.sandbox,
            request.approval_id,
            request.model,
            None,
            None,
            None,
            self.db.clone(),
            self.agents.clone(),
        )
        .await
        .map(|record| record.id)
        .map_err(runner_error)
    }

    async fn session(&self, session_id: &str) -> Result<Option<SessionInfo>, AppError> {
        session_info(&self.db, &self.agents, session_id).await
    }

    async fn cancel(&self, project_path: &str, session_id: &str) -> Result<(), AppError> {
        cancel_session(&self.db, &self.agents, project_path, session_id).await
    }
}

type LiveSessions = Arc<Mutex<HashMap<String, AgentSession>>>;

async fn session_info(
    db: &SqlitePool,
    agents: &LiveSessions,
    session_id: &str,
) -> Result<Option<SessionInfo>, AppError> {
    let row = sqlx::query_as::<_, (String,)>("SELECT status FROM agent_sessions WHERE id = ?")
        .bind(session_id)
        .fetch_optional(db)
        .await?;
    let Some((status,)) = row else {
        return Ok(None);
    };
    let live = agents
        .lock()
        .map(|sessions| sessions.contains_key(session_id))
        .unwrap_or(false);
    // "running" no banco sem processo vivo = o app foi reiniciado/o processo sumiu.
    let status = if status == "running" && !live {
        "interrupted".to_string()
    } else {
        status
    };
    let final_message = if status == "completed" {
        final_message(db, session_id).await
    } else {
        None
    };
    let error = (status == "failed")
        .then(|| "o agente terminou com erro (veja a sessão para os detalhes)".to_string());
    Ok(Some(SessionInfo {
        status,
        final_message,
        error,
    }))
}

async fn cancel_session(
    db: &SqlitePool,
    agents: &LiveSessions,
    project_path: &str,
    session_id: &str,
) -> Result<(), AppError> {
    let child = {
        let sessions = agents.lock().map_err(|_| {
            AppError::Terminal("não foi possível acessar as sessões de agentes".into())
        })?;
        sessions
            .get(session_id)
            .filter(|s| s.project_path == project_path)
            .map(|s| s.child.clone())
    };
    if let Some(child) = child {
        child
            .lock()
            .map_err(|_| AppError::Terminal("processo do agente indisponível".into()))?
            .kill()
            .map_err(|error| {
                AppError::Terminal(format!("não foi possível interromper o agente: {error}"))
            })?;
    }
    sqlx::query("UPDATE agent_sessions SET status = 'cancelled', ended_at = ? WHERE id = ? AND project_path = ? AND status = 'running'")
        .bind(Utc::now().to_rfc3339()).bind(session_id).bind(project_path).execute(db).await?;
    Ok(())
}

fn runner(app: &AppHandle, state: &State<'_, AppState>) -> Result<TauriRunner, AppError> {
    Ok(TauriRunner {
        app: app.clone(),
        db: pool(state)?,
        agents: state.agents.clone(),
    })
}

fn scope(project_path: &str) -> Result<String, AppError> {
    if parse_remote_project_path(project_path)?.is_some() {
        return Err(AppError::Permission(
            "a orquestração ainda não suporta projetos remotos (SSH)".into(),
        ));
    }
    project_scope_path(project_path)
}

fn changed(app: &AppHandle, project_path: &str) {
    let _ = app.emit("orch-changed", project_path.to_string());
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    tasks: Vec<Task>,
    events: Vec<OrchEvent>,
    memory: Vec<MemoryEntry>,
    teams: Vec<Team>,
    plans: Vec<PlanRecord>,
    settings: OrchSettings,
}

#[tauri::command]
pub(crate) async fn orch_agents(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<AgentDescriptor>, AppError> {
    Ok(runner(&app, &state)?.agents().await)
}

#[tauri::command]
pub(crate) async fn orch_snapshot(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<Snapshot, AppError> {
    let db = pool(&state)?;
    let project = scope(&project_path)?;
    crate::tenancy::require_project_access(&pool(&state)?, &project, "VIEWER").await?;
    Ok(Snapshot {
        tasks: list_tasks(&db, &project).await?,
        events: list_events(&db, &project, None, 120).await?,
        memory: list_memory(&db, &project).await?,
        teams: list_teams(&db).await?,
        plans: list_plans(&db, &project).await?,
        settings: get_settings(&db, &project).await?,
    })
}

#[tauri::command]
pub(crate) async fn orch_task_events(
    task_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<OrchEvent>, AppError> {
    let db = pool(&state)?;
    let task = get_task(&db, &task_id).await?;
    list_events(&db, &task.project_path, Some(&task_id), 200).await
}

#[tauri::command]
pub(crate) async fn orch_task_create(
    app: AppHandle,
    project_path: String,
    input: TaskInput,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let project = scope(&project_path)?;
    crate::tenancy::require_project_access(&pool(&state)?, &project, "DEVELOPER").await?;
    let task = create_task(&pool(&state)?, &project, input, "task", None, "user").await?;
    changed(&app, &project);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_update(
    app: AppHandle,
    task_id: String,
    patch: TaskPatch,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let task = update_task(&pool(&state)?, &task_id, patch, "user").await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_assign(
    app: AppHandle,
    task_id: String,
    assignee: Option<String>,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let task = assign_task(&pool(&state)?, &task_id, assignee.as_deref(), "user").await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_delete(
    app: AppHandle,
    task_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let db = pool(&state)?;
    let task = get_task(&db, &task_id).await?;
    delete_task(&db, &task_id, "user").await?;
    changed(&app, &task.project_path);
    Ok(())
}

#[tauri::command]
pub(crate) async fn orch_task_start(
    app: AppHandle,
    task_id: String,
    options: Option<StartOptions>,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let runner = runner(&app, &state)?;
    let task = start_task(
        &runner.db,
        &runner,
        &task_id,
        options.unwrap_or_default(),
        "user",
    )
    .await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_cancel(
    app: AppHandle,
    task_id: String,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let runner = runner(&app, &state)?;
    let task = cancel_task(&runner.db, &runner, &task_id, "user").await?;
    changed(&app, &task.project_path);
    Ok(task)
}

/// Move uma tarefa de volta para "planejada" (reabrir após falha/cancelamento/revisão) — ação explícita do usuário.
#[tauri::command]
pub(crate) async fn orch_task_replan(
    app: AppHandle,
    task_id: String,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let task = transition(
        &pool(&state)?,
        &task_id,
        "planned",
        "user",
        "Replanejada pelo usuário",
        RuntimeUpdate {
            error: Some(None),
            blocked_reason: Some(None),
            ended_at: Some(None),
            ..Default::default()
        },
    )
    .await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_message(
    app: AppHandle,
    task_id: String,
    text: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let db = pool(&state)?;
    send_message(&db, &task_id, "user", &text).await?;
    changed(&app, &get_task(&db, &task_id).await?.project_path);
    Ok(())
}

#[tauri::command]
pub(crate) async fn orch_task_verify(
    app: AppHandle,
    task_id: String,
    criterion_id: String,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let task = verify_criterion(&pool(&state)?, &task_id, &criterion_id).await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_approve_criterion(
    app: AppHandle,
    task_id: String,
    criterion_id: String,
    met: bool,
    note: Option<String>,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let task = approve_criterion(
        &pool(&state)?,
        &task_id,
        &criterion_id,
        met,
        note.as_deref().unwrap_or(""),
    )
    .await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_complete(
    app: AppHandle,
    task_id: String,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let task = complete_task(&pool(&state)?, &task_id, "user").await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_review(
    app: AppHandle,
    task_id: String,
    reviewer: String,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let task = request_review(&pool(&state)?, &task_id, &reviewer, "user").await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_integrate(
    app: AppHandle,
    task_id: String,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let task = integrate_task(&pool(&state)?, &task_id).await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_remove_worktree(
    app: AppHandle,
    task_id: String,
    delete_branch: bool,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let task = remove_worktree(&pool(&state)?, &task_id, delete_branch).await?;
    changed(&app, &task.project_path);
    Ok(task)
}

#[tauri::command]
pub(crate) async fn orch_task_suggest(
    task_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<Suggestion>, AppError> {
    let runner = runner(&app, &state)?;
    let task = get_task(&runner.db, &task_id).await?;
    let candidates: Vec<Candidate> = runner
        .agents()
        .await
        .into_iter()
        .map(|a| Candidate {
            id: a.id,
            installed: a.installed,
            orchestrable: a.orchestrable,
            can_write: a.capabilities.write,
        })
        .collect();
    let mut load = HashMap::new();
    for t in list_tasks(&runner.db, &task.project_path)
        .await?
        .iter()
        .filter(|t| t.status == "running")
    {
        if let Some(agent) = &t.assignee {
            *load.entry(agent.clone()).or_insert(0usize) += 1;
        }
    }
    let team: Vec<TeamMember> = list_teams(&runner.db)
        .await?
        .into_iter()
        .flat_map(|t| t.members)
        .collect();
    let base = suggest_assignee(
        &format!("{} {}", task.title, task.description),
        task.sandbox == "workspace-write",
        &candidates,
        &load,
        &team,
    );
    // Smart Router: histórico real do Workspace do projeto + política (agentes proibidos saem da lista).
    let tenant = crate::tenancy::project_tenant(&runner.db, &task.project_path).await?;
    let history = crate::router::agent_history(&runner.db, &tenant.id).await?;
    let profile = crate::profiles::effective_for_project(&runner.db, &task.project_path).await?;
    Ok(crate::router::rank(base, &history, &profile))
}

#[tauri::command]
pub(crate) async fn orch_memory_save(
    app: AppHandle,
    project_path: String,
    input: MemoryInput,
    state: State<'_, AppState>,
) -> Result<MemoryEntry, AppError> {
    let project = scope(&project_path)?;
    crate::tenancy::require_project_access(&pool(&state)?, &project, "DEVELOPER").await?;
    let entry = save_memory(&pool(&state)?, &project, input, "user").await?;
    changed(&app, &project);
    Ok(entry)
}

#[tauri::command]
pub(crate) async fn orch_memory_archive(
    app: AppHandle,
    project_path: String,
    key: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let project = scope(&project_path)?;
    archive_memory(&pool(&state)?, &project, &key, "user").await?;
    changed(&app, &project);
    Ok(())
}

#[tauri::command]
pub(crate) async fn orch_memory_history(
    project_path: String,
    key: String,
    state: State<'_, AppState>,
) -> Result<Vec<MemoryEntry>, AppError> {
    memory_history(&pool(&state)?, &scope(&project_path)?, &key).await
}

#[tauri::command]
pub(crate) async fn orch_team_save(
    team: Team,
    state: State<'_, AppState>,
) -> Result<Team, AppError> {
    save_team(&pool(&state)?, team).await
}

#[tauri::command]
pub(crate) async fn orch_team_delete(
    team_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    delete_team(&pool(&state)?, &team_id).await
}

#[tauri::command]
pub(crate) async fn orch_settings_set(
    app: AppHandle,
    project_path: String,
    settings: OrchSettings,
    state: State<'_, AppState>,
) -> Result<OrchSettings, AppError> {
    let project = scope(&project_path)?;
    crate::tenancy::require_project_access(&pool(&state)?, &project, "ADMIN").await?;
    let saved = set_settings(&pool(&state)?, &project, settings).await?;
    changed(&app, &project);
    Ok(saved)
}

#[tauri::command]
pub(crate) async fn orch_plan_start(
    app: AppHandle,
    project_path: String,
    goal: String,
    agent_id: String,
    state: State<'_, AppState>,
) -> Result<PlanRecord, AppError> {
    let project = scope(&project_path)?;
    crate::tenancy::require_project_access(&pool(&state)?, &project, "DEVELOPER").await?;
    let runner = runner(&app, &state)?;
    let plan = start_plan(&runner.db, &runner, &project, &goal, &agent_id).await?;
    changed(&app, &project);
    Ok(plan)
}

#[tauri::command]
pub(crate) async fn orch_plan_commit(
    app: AppHandle,
    plan_id: String,
    tasks: Vec<PlanTaskCommit>,
    state: State<'_, AppState>,
) -> Result<Vec<Task>, AppError> {
    let db = pool(&state)?;
    let plan = get_plan(&db, &plan_id).await?;
    let created = commit_plan(&db, &plan_id, tasks).await?;
    changed(&app, &plan.project_path);
    Ok(created)
}

#[tauri::command]
pub(crate) async fn orch_plan_discard(
    app: AppHandle,
    plan_id: String,
    state: State<'_, AppState>,
) -> Result<PlanRecord, AppError> {
    let db = pool(&state)?;
    let plan = get_plan(&db, &plan_id).await?;
    if plan.status == "accepted" {
        return Err(AppError::Permission("o plano já virou tarefas".into()));
    }
    let updated = update_plan(&db, &plan_id, "discarded", None, None, None).await?;
    changed(&app, &plan.project_path);
    Ok(updated)
}

#[tauri::command]
pub(crate) async fn orch_report(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let project = scope(&project_path)?;
    let name = Path::new(&project)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("projeto")
        .to_string();
    Ok(build_report(
        &name,
        &list_tasks(&pool(&state)?, &project).await?,
    ))
}

// ---------------------------------------------------------------------------------------------------------------
// Workflow Builder (definições por Workspace; execução = tarefas do orquestrador)
// ---------------------------------------------------------------------------------------------------------------

#[tauri::command]
pub(crate) async fn flow_templates() -> Result<Vec<crate::flow_templates::Template>, AppError> {
    Ok(crate::flow_templates::templates())
}

#[tauri::command]
pub(crate) async fn flow_list(
    state: State<'_, AppState>,
) -> Result<Vec<crate::flows::FlowRecord>, AppError> {
    let db = pool(&state)?;
    let tenant = crate::tenancy::active(&db).await?;
    crate::flows::list_flows(&db, &tenant.id).await
}

#[tauri::command]
pub(crate) async fn flow_save(
    id: Option<String>,
    name: String,
    description: String,
    definition: crate::flows::FlowDef,
    state: State<'_, AppState>,
) -> Result<crate::flows::FlowRecord, AppError> {
    let db = pool(&state)?;
    let tenant = crate::tenancy::active(&db).await?;
    crate::flows::save_flow(
        &db,
        &tenant.id,
        id.as_deref(),
        &name,
        &description,
        definition,
        None,
    )
    .await
}

#[tauri::command]
pub(crate) async fn flow_from_template(
    key: String,
    state: State<'_, AppState>,
) -> Result<crate::flows::FlowRecord, AppError> {
    let db = pool(&state)?;
    let tenant = crate::tenancy::active(&db).await?;
    let template = crate::flow_templates::templates()
        .into_iter()
        .find(|t| t.key == key)
        .ok_or_else(|| AppError::Permission("template desconhecido".into()))?;
    crate::flows::save_flow(
        &db,
        &tenant.id,
        None,
        template.name,
        template.description,
        template.definition,
        Some(template.key),
    )
    .await
}

#[tauri::command]
pub(crate) async fn flow_delete(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    crate::flows::delete_flow(&pool(&state)?, &id).await
}

#[tauri::command]
pub(crate) async fn flow_duplicate(
    id: String,
    state: State<'_, AppState>,
) -> Result<crate::flows::FlowRecord, AppError> {
    crate::flows::duplicate_flow(&pool(&state)?, &id).await
}

#[tauri::command]
pub(crate) async fn flow_export(
    id: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::flows::export_flow(&pool(&state)?, &id).await
}

#[tauri::command]
pub(crate) async fn flow_import(
    text: String,
    state: State<'_, AppState>,
) -> Result<crate::flows::FlowRecord, AppError> {
    let db = pool(&state)?;
    let tenant = crate::tenancy::active(&db).await?;
    crate::flows::import_flow(&db, &tenant.id, &text).await
}

#[tauri::command]
pub(crate) async fn flow_run_start(
    app: AppHandle,
    flow_id: String,
    project_path: String,
    state: State<'_, AppState>,
) -> Result<crate::flows::RunRecord, AppError> {
    let project = scope(&project_path)?;
    let db = pool(&state)?;
    // Executar um fluxo inicia agentes: mesma exigência (papel e confirmação recente) de iniciar um agente.
    crate::tenancy::require_project_access_sensitive(&db, &project, "DEVELOPER").await?;
    let run = crate::flows::start_run(&db, &flow_id, &project).await?;
    let runner = runner(&app, &state)?;
    crate::flows::tick(&db, &runner, &run.id).await?;
    changed(&app, &project);
    crate::flows::get_run(&db, &run.id).await
}

#[tauri::command]
pub(crate) async fn flow_runs(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<crate::flows::RunRecord>, AppError> {
    let project = scope(&project_path)?;
    let db = pool(&state)?;
    crate::tenancy::require_project_access(&db, &project, "VIEWER").await?;
    crate::flows::list_runs(&db, &project, 30).await
}

async fn run_project(db: &SqlitePool, run_id: &str, minimum: &str) -> Result<String, AppError> {
    let run = crate::flows::get_run(db, run_id).await?;
    crate::tenancy::require_project_access(db, &run.project_path, minimum).await?;
    Ok(run.project_path)
}

#[tauri::command]
pub(crate) async fn flow_run_cancel(
    app: AppHandle,
    run_id: String,
    state: State<'_, AppState>,
) -> Result<crate::flows::RunRecord, AppError> {
    let db = pool(&state)?;
    let project = run_project(&db, &run_id, "DEVELOPER").await?;
    let out = crate::flows::cancel_run(&db, &runner(&app, &state)?, &run_id).await?;
    changed(&app, &project);
    Ok(out)
}

#[tauri::command]
pub(crate) async fn flow_run_decide(
    app: AppHandle,
    run_id: String,
    node_id: String,
    approve: bool,
    state: State<'_, AppState>,
) -> Result<crate::flows::RunRecord, AppError> {
    let db = pool(&state)?;
    // Aprovar libera integração/continuação: exige ADMIN em organização? Não: o papel de quem executa (DEVELOPER) basta.
    let project = run_project(&db, &run_id, "DEVELOPER").await?;
    let out =
        crate::flows::decide_approval(&db, &runner(&app, &state)?, &run_id, &node_id, approve)
            .await?;
    changed(&app, &project);
    Ok(out)
}

/// Chat → orquestrador: adota a sessão já aberta pelo Chat como tarefa (uma sessão, uma tarefa).
#[tauri::command]
pub(crate) async fn orch_adopt_session(
    app: AppHandle,
    project_path: String,
    session_id: String,
    prompt: String,
    state: State<'_, AppState>,
) -> Result<Task, AppError> {
    let project = scope(&project_path)?;
    let db = pool(&state)?;
    crate::tenancy::require_project_access(&db, &project, "DEVELOPER").await?;
    let task = crate::exec_link::adopt_session(&db, &project, &session_id, &prompt).await?;
    changed(&app, &project);
    Ok(task)
}

/// Histórico da sessão de uma tarefa (inclui sessões em worktree, cujo `project_path` é o do worktree).
#[tauri::command]
pub(crate) async fn orch_task_session_history(
    task_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<AgentHistoryRecord>, AppError> {
    let db = pool(&state)?;
    let task = get_task(&db, &task_id).await?;
    crate::tenancy::require_project_access(&db, &task.project_path, "VIEWER").await?;
    let Some(session_id) = task.session_id else {
        return Ok(Vec::new());
    };
    Ok(sqlx::query_as::<_, AgentHistoryRecord>(
        "SELECT id, session_id, role, event_type, content, created_at FROM agent_messages WHERE session_id = ? AND content IS NOT NULL ORDER BY created_at ASC, rowid ASC LIMIT 1000",
    )
    .bind(session_id)
    .fetch_all(&db)
    .await?)
}

/// Ciclo de fundo: acompanha as sessões reais, atualiza tarefas/planos e avisa a interface. Só toca projetos com atividade.
pub(crate) fn spawn_background(
    app: AppHandle,
    db: SqlitePool,
    agents: Arc<Mutex<HashMap<String, AgentSession>>>,
) {
    tauri::async_runtime::spawn(async move {
        let runner = TauriRunner {
            app: app.clone(),
            db: db.clone(),
            agents,
        };
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let projects: Vec<String> = sqlx::query_scalar("SELECT DISTINCT project_path FROM orch_tasks WHERE status IN ('running', 'planned', 'blocked') UNION SELECT DISTINCT project_path FROM flow_runs WHERE status = 'running' UNION SELECT DISTINCT project_path FROM orch_plans WHERE status = 'running'").fetch_all(&db).await.unwrap_or_default();
            for project in projects {
                let mut touched = false;
                match reconcile(&db, &runner, &project).await {
                    Ok(report) => touched |= report.changed(),
                    Err(error) => {
                        tracing::warn!(%error, project = %project, "falha ao reconciliar a orquestração")
                    }
                }
                match crate::flows::tick_project(&db, &runner, &project).await {
                    Ok(flow_changed) => touched |= flow_changed,
                    Err(error) => {
                        tracing::warn!(%error, project = %project, "falha ao coordenar fluxos")
                    }
                }
                for plan in list_plans(&db, &project)
                    .await
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|p| p.status == "running")
                {
                    touched |= poll_plan(&db, &runner, &plan.id).await.unwrap_or(false);
                }
                if touched {
                    changed(&app, &project);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orch_store::tests::memory_db;

    async fn session(db: &SqlitePool, id: &str, status: &str) {
        sqlx::query("INSERT INTO agent_sessions (id, agent_id, project_path, cwd, status, sandbox, created_at, started_at) VALUES (?, 'claude', '/p', '/p', ?, 'read-only', 't', 't')").bind(id).bind(status).execute(db).await.unwrap();
    }

    async fn message(
        db: &SqlitePool,
        session: &str,
        order: u32,
        role: &str,
        kind: &str,
        content: Option<&str>,
    ) {
        sqlx::query("INSERT INTO agent_messages (id, session_id, role, event_type, content, raw_event, created_at) VALUES (?, ?, ?, ?, ?, '{}', ?)")
            .bind(format!("{session}-{order}")).bind(session).bind(role).bind(kind).bind(content).bind(format!("2026-10-27T10:00:{order:02}Z")).execute(db).await.unwrap();
    }

    #[test]
    fn id_da_aprovacao_vem_da_mensagem_do_runtime_e_so_dela() {
        let error = AppError::Permission(
            "o escopo workspace-write exige aprovação; solicitação abc-123 criada".into(),
        );
        assert_eq!(approval_id_from(&error).as_deref(), Some("abc-123"));
        assert_eq!(
            runner_error(error),
            RunnerError::NeedsApproval("abc-123".into())
        );
        let other = AppError::Terminal("CLI não encontrada".into());
        assert_eq!(approval_id_from(&other), None);
        assert_eq!(
            runner_error(other),
            RunnerError::Other("erro de terminal: CLI não encontrada".into())
        );
    }

    #[tokio::test]
    async fn texto_final_prefere_resultado_ignora_vazios_erros_e_ferramentas() {
        let db = memory_db().await;
        session(&db, "s1", "completed").await;
        message(&db, "s1", 1, "user", "message", Some("pergunta")).await;
        message(&db, "s1", 2, "agent", "result", Some("resposta antiga")).await;
        message(&db, "s1", 3, "agent", "result", Some("resposta final")).await;
        message(&db, "s1", 4, "agent", "progress", Some("   ")).await;
        message(&db, "s1", 5, "agent", "tool_use", Some("rodando ls")).await;
        assert_eq!(
            final_message(&db, "s1").await.as_deref(),
            Some("resposta final")
        );
        session(&db, "s2", "completed").await;
        message(&db, "s2", 1, "agent", "stream", Some("texto parcial")).await;
        message(&db, "s2", 2, "agent", "error", Some("falha qualquer")).await;
        message(
            &db,
            "s2",
            3,
            "agent",
            "tool_result",
            Some("saída da ferramenta"),
        )
        .await;
        assert_eq!(
            final_message(&db, "s2").await.as_deref(),
            Some("texto parcial"),
            "sem resultado, usa o último texto que não é erro nem ferramenta"
        );
        session(&db, "s3", "completed").await;
        assert_eq!(final_message(&db, "s3").await, None);
    }

    #[tokio::test]
    async fn sessao_em_execucao_sem_processo_vivo_conta_como_interrompida() {
        let db = memory_db().await;
        let live: LiveSessions = Arc::default();
        session(&db, "vivo-no-banco", "running").await;
        session(&db, "ok", "completed").await;
        message(&db, "ok", 1, "agent", "result", Some("feito")).await;
        session(&db, "falhou", "failed").await;
        assert_eq!(
            session_info(&db, &live, "vivo-no-banco")
                .await
                .unwrap()
                .unwrap()
                .status,
            "interrupted",
            "o processo não existe mais (app reiniciado)"
        );
        let done = session_info(&db, &live, "ok").await.unwrap().unwrap();
        assert_eq!(
            (done.status.as_str(), done.final_message.as_deref()),
            ("completed", Some("feito"))
        );
        let failed = session_info(&db, &live, "falhou").await.unwrap().unwrap();
        assert_eq!(failed.status, "failed");
        assert!(failed.error.is_some() && failed.final_message.is_none());
        assert!(session_info(&db, &live, "nao-existe")
            .await
            .unwrap()
            .is_none());
        // cancelar uma sessão sem processo vivo apenas marca o banco (idempotente)
        cancel_session(&db, &live, "/p", "vivo-no-banco")
            .await
            .unwrap();
        assert_eq!(
            session_info(&db, &live, "vivo-no-banco")
                .await
                .unwrap()
                .unwrap()
                .status,
            "cancelled"
        );
        cancel_session(&db, &live, "/p", "vivo-no-banco")
            .await
            .unwrap();
        // outro projeto não consegue cancelar a sessão alheia
        session(&db, "alheia", "running").await;
        cancel_session(&db, &live, "/outro", "alheia")
            .await
            .unwrap();
        assert_eq!(
            session_info(&db, &live, "alheia")
                .await
                .unwrap()
                .unwrap()
                .status,
            "interrupted"
        );
    }
}
