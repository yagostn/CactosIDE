//! Orquestração de agentes — motor: contrato universal de agentes, agendamento simultâneo, worktrees, critérios com
//! evidência, revisão, integração e planejador. Depende só do trait `AgentRunner` (o runtime real, ou um agente falso
//! nos testes), nunca de um fornecedor específico.

use super::*;
use crate::checkpoints;
use crate::orch_model::*;
use crate::orch_store::*;
use std::future::Future;
use std::path::Path;
use std::process::Stdio;

// ---------------------------------------------------------------------------------------------------------------
// Contrato universal de agentes
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    /// Roda sem terminal (pode ser orquestrado).
    pub headless: bool,
    /// Emite eventos estruturados (não só texto).
    pub structured_events: bool,
    /// Retoma a conversa depois que a sessão terminou.
    pub resume: bool,
    pub cancel: bool,
    /// Pausar sem perder o contexto: nenhuma CLI suportada oferece isso hoje.
    pub pause: bool,
    /// "flag" | "prompt-path" | "prompt-at" | "none"
    pub images: String,
    /// Recebe MCPs do Hub por sessão.
    pub mcp_session: bool,
    /// A Cactos consegue limitar a escrita ao projeto (sandbox `workspace-write`).
    pub write: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentDescriptor {
    pub id: String,
    pub name: String,
    pub installed: bool,
    pub version: Option<String>,
    /// Pode receber tarefas do orquestrador.
    pub orchestrable: bool,
    /// Por que não é orquestrável / limites (sempre mostrados ao usuário).
    pub notes: Vec<String>,
    pub capabilities: Capabilities,
}

/// Capacidades REAIS conhecidas de cada agente (derivadas dos adaptadores existentes; nada é presumido para agentes
/// desconhecidos). Agente fora da lista não é orquestrável: só abre em terminal.
pub fn describe_agent(
    id: &str,
    name: &str,
    installed: bool,
    version: Option<String>,
) -> AgentDescriptor {
    let (images, _) = crate::media::agent_image_delivery(id);
    let structured = matches!(id, "codex" | "claude" | "gemini");
    let headless_text = crate::HEADLESS_AGENTS.iter().any(|agent| agent.0 == id);
    let orchestrable = structured || headless_text;
    let mut notes = Vec::new();
    if !orchestrable {
        notes.push("Sem modo headless verificado pela Cactos: só abre em terminal e não recebe tarefas do orquestrador.".to_string());
    }
    if id == "gemini" {
        notes.push("O Gemini CLI roda em somente leitura pela Cactos (não recebe tarefas que escrevem no projeto).".to_string());
    }
    if headless_text {
        notes.push(
            "Resposta em texto simples; a retomada usa a conversa mais recente do diretório."
                .to_string(),
        );
    }
    notes.push("Pausar não é suportado por nenhuma CLI: use Cancelar.".to_string());
    AgentDescriptor {
        id: id.into(),
        name: name.into(),
        installed,
        version,
        orchestrable,
        notes,
        capabilities: Capabilities {
            headless: orchestrable,
            structured_events: structured,
            resume: orchestrable,
            cancel: orchestrable,
            pause: false,
            images: images.into(),
            mcp_session: crate::mcp_inject::adapter_for(id).is_some(),
            write: orchestrable && id != "gemini",
        },
    }
}

#[derive(Debug, Clone)]
pub(crate) struct StartRequest {
    pub project_path: String,
    pub agent_id: String,
    pub prompt: String,
    pub sandbox: String,
    pub model: Option<String>,
    pub approval_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum RunnerError {
    /// A escrita exige aprovação do usuário; a solicitação já foi criada.
    NeedsApproval(String),
    Other(String),
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct SessionInfo {
    /// "running" | "completed" | "failed" | "cancelled" | "interrupted" (processo sumiu sem terminar)
    pub status: String,
    pub final_message: Option<String>,
    pub error: Option<String>,
}

/// Fronteira com os agentes reais. Em produção usa o runtime de sessões da Cactos; nos testes, um agente FALSO.
pub(crate) trait AgentRunner: Send + Sync {
    fn agents(&self) -> impl Future<Output = Vec<AgentDescriptor>> + Send;
    fn start(
        &self,
        request: StartRequest,
    ) -> impl Future<Output = Result<String, RunnerError>> + Send;
    fn resume(
        &self,
        session_id: &str,
        request: StartRequest,
    ) -> impl Future<Output = Result<String, RunnerError>> + Send;
    fn session(
        &self,
        session_id: &str,
    ) -> impl Future<Output = Result<Option<SessionInfo>, AppError>> + Send;
    fn cancel(
        &self,
        project_path: &str,
        session_id: &str,
    ) -> impl Future<Output = Result<(), AppError>> + Send;
}

fn bad(message: impl Into<String>) -> AppError {
    AppError::Permission(message.into())
}

fn clip(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        text.to_string()
    } else {
        format!("{}…", text.chars().take(max).collect::<String>())
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Git auxiliar (worktrees, commit na branch da tarefa, integração)
// ---------------------------------------------------------------------------------------------------------------

fn git_in(dir: &Path, args: &[&str]) -> Result<String, AppError> {
    let output = std::process::Command::new("git")
        .current_dir(dir)
        .args(args)
        .env("GIT_AUTHOR_NAME", "Cactos IDE")
        .env("GIT_AUTHOR_EMAIL", "orquestrador@cactos.local")
        .env("GIT_COMMITTER_NAME", "Cactos IDE")
        .env("GIT_COMMITTER_EMAIL", "orquestrador@cactos.local")
        .stdin(Stdio::null())
        .output()
        .map_err(|error| AppError::Git(format!("não foi possível executar o git: {error}")))?;
    if !output.status.success() {
        return Err(AppError::Git(format!(
            "git {} falhou: {}",
            args.first().unwrap_or(&""),
            String::from_utf8_lossy(&output.stderr)
                .lines()
                .next()
                .unwrap_or("sem detalhes")
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

/// Cria um worktree isolado para a tarefa (parte do último commit; mudanças não commitadas do projeto principal NÃO entram).
fn create_task_worktree(
    project_path: &str,
    task_id: &str,
) -> Result<(String, String, String), AppError> {
    let root = std::fs::canonicalize(project_path)?;
    git_in(&root, &["rev-parse", "--verify", "-q", "HEAD^{commit}"]).map_err(|_| {
        AppError::Git("o worktree isolado exige ao menos um commit no repositório".into())
    })?;
    let name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("projeto");
    let short = task_id.trim_start_matches("task-");
    let path = root
        .parent()
        .unwrap_or(&root)
        .join(format!("{name}-cactos-{short}"));
    if path.exists() {
        return Err(AppError::Git(format!(
            "o diretório {} já existe",
            path.display()
        )));
    }
    let branch = format!("cactos/{short}");
    let base = git_in(&root, &["rev-parse", "HEAD"])?;
    git_in(
        &root,
        &[
            "worktree",
            "add",
            "-b",
            &branch,
            &path.display().to_string(),
            "HEAD",
        ],
    )?;
    Ok((path.display().to_string(), branch, base))
}

/// Grava as mudanças do worktree numa commit da branch da tarefa (só na branch isolada) e lista os arquivos alterados.
fn commit_worktree(worktree: &str, base: &str, message: &str) -> Result<Vec<String>, AppError> {
    let dir = Path::new(worktree);
    git_in(dir, &["add", "-A"])?;
    if !git_in(dir, &["status", "--porcelain"])?.is_empty() {
        git_in(dir, &["commit", "-q", "-m", message])?;
    }
    let names = git_in(dir, &["diff", "--name-only", base, "HEAD"])?;
    let mut files: Vec<String> = names.lines().map(String::from).collect();
    files.sort();
    Ok(files)
}

fn current_branch(project_path: &str) -> Result<String, AppError> {
    let root = std::fs::canonicalize(project_path)?;
    let branch = git_in(&root, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    if branch == "HEAD" {
        return Err(AppError::Git(
            "o projeto está com HEAD solto (detached): entre numa branch antes de integrar".into(),
        ));
    }
    Ok(branch)
}

// ---------------------------------------------------------------------------------------------------------------
// Iniciar tarefa
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartOptions {
    /// Aprovação de escrita já concedida (id do registro em `approvals`).
    #[serde(default)]
    pub approval_id: Option<String>,
    /// Aceita rodar mesmo com outra tarefa reivindicando os mesmos arquivos na mesma árvore (decisão do usuário).
    #[serde(default)]
    pub force_overlap: bool,
}

async fn running_counts(
    db: &SqlitePool,
    project_path: &str,
) -> Result<(Vec<Task>, std::collections::HashMap<String, usize>), AppError> {
    let tasks = list_tasks(db, project_path).await?;
    let mut per_agent = std::collections::HashMap::new();
    for task in tasks.iter().filter(|t| t.status == "running") {
        if let Some(agent) = &task.assignee {
            *per_agent.entry(agent.clone()).or_default() += 1;
        }
    }
    Ok((tasks, per_agent))
}

async fn upstream_for(
    db: &SqlitePool,
    task: &Task,
    all: &[Task],
) -> Result<Vec<Upstream>, AppError> {
    let _ = db;
    let mut ids: Vec<&String> = task.depends_on.iter().collect();
    if let Some(target) = &task.review_of {
        ids.push(target);
    }
    Ok(ids
        .into_iter()
        .filter_map(|id| all.iter().find(|t| &t.id == id))
        .filter(|t| matches!(t.status.as_str(), "done" | "review"))
        .map(|t| Upstream {
            title: t.title.clone(),
            result: t
                .result
                .clone()
                .unwrap_or_else(|| "(sem texto de resultado)".into()),
            files: t.changed_files.clone(),
        })
        .collect())
}

/// Mensagens enviadas a esta tarefa pelo supervisor/outros agentes que ainda não foram entregues.
async fn pending_messages(db: &SqlitePool, task: &Task) -> Result<Vec<String>, AppError> {
    let events = list_events(db, &task.project_path, Some(&task.id), 200).await?;
    let mut inbox: Vec<String> = Vec::new();
    for event in events {
        match event.kind.as_str() {
            "task.running" => break, // tudo que veio antes do último início já foi entregue
            "message.sent" => inbox.push(format!("{}: {}", event.actor, event.message)),
            _ => {}
        }
    }
    inbox.reverse();
    Ok(inbox)
}

pub(crate) async fn start_task<R: AgentRunner>(
    db: &SqlitePool,
    runner: &R,
    task_id: &str,
    options: StartOptions,
    actor: &str,
) -> Result<Task, AppError> {
    let task = get_task(db, task_id).await?;
    if !matches!(
        task.status.as_str(),
        "planned" | "failed" | "blocked" | "review"
    ) {
        return Err(bad(format!(
            "a tarefa está em “{}” e não pode ser iniciada",
            task.status
        )));
    }
    let assignee = task
        .assignee
        .clone()
        .ok_or_else(|| bad("escolha o agente responsável antes de iniciar"))?;
    let agents = runner.agents().await;
    let agent = agents
        .iter()
        .find(|a| a.id == assignee)
        .ok_or_else(|| bad(format!("o agente {assignee} não está cadastrado")))?;
    if !agent.installed {
        return Err(bad(format!(
            "{} não está instalado neste computador",
            agent.name
        )));
    }
    if !agent.orchestrable {
        return Err(bad(format!(
            "{} não pode receber tarefas do orquestrador: {}",
            agent.name,
            agent.notes.first().cloned().unwrap_or_default()
        )));
    }
    if task.sandbox == "workspace-write" && !agent.capabilities.write {
        return Err(bad(format!(
            "{} só roda em somente leitura: troque o agente ou o modo da tarefa",
            agent.name
        )));
    }
    let (all, per_agent) = running_counts(db, &task.project_path).await?;
    let by_id: std::collections::HashMap<&str, &Task> =
        all.iter().map(|t| (t.id.as_str(), t)).collect();
    match dependency_state(&task, &by_id) {
        DepState::Satisfied => {}
        DepState::Waiting(ids) => {
            return Err(bad(format!(
                "aguardando dependências: {}",
                ids.iter()
                    .filter_map(|id| by_id.get(id.as_str()).map(|t| format!("“{}”", t.title)))
                    .collect::<Vec<_>>()
                    .join(", ")
            )))
        }
        DepState::Broken(_) => return Err(bad("uma dependência falhou ou foi cancelada")),
    }
    let settings = get_settings(db, &task.project_path).await?;
    let running_total = all.iter().filter(|t| t.status == "running").count();
    if running_total >= settings.max_concurrent {
        return Err(bad(format!(
            "limite de {} execuções simultâneas atingido: espere uma terminar ou aumente o limite",
            settings.max_concurrent
        )));
    }
    if per_agent.get(&assignee).copied().unwrap_or(0) >= settings.max_per_agent {
        return Err(bad(format!(
            "{} já tem {} sessão(ões) em execução (limite por agente)",
            agent.name, settings.max_per_agent
        )));
    }
    // Sobreposição de arquivos com tarefas em execução na MESMA árvore: risco de sobrescrita mútua.
    if task.isolation == "none" && task.kind == "task" {
        let clashes: Vec<(String, Vec<String>)> = all
            .iter()
            .filter(|other| {
                other.status == "running"
                    && other.id != task.id
                    && other.isolation == "none"
                    && other.kind == "task"
            })
            .map(|other| {
                (
                    other.title.clone(),
                    claims_overlap(&task.files, &other.files),
                )
            })
            .filter(|(_, shared)| !shared.is_empty())
            .collect();
        if !clashes.is_empty() && !options.force_overlap {
            let detail = clashes
                .iter()
                .map(|(title, files)| format!("“{title}” ({})", files.join(", ")))
                .collect::<Vec<_>>()
                .join("; ");
            add_event(
                db,
                &task.project_path,
                Some(&task.id),
                "conflict.risk",
                "supervisor",
                &format!("Início recusado: arquivos em comum com tarefas em execução: {detail}"),
                serde_json::json!({ "clashes": clashes }),
            )
            .await?;
            return Err(bad(format!("outras tarefas em execução reivindicam os mesmos arquivos: {detail}. Use o isolamento por worktree, espere terminarem ou confirme o risco.")));
        }
    }

    // Diretório de trabalho: o projeto, ou o worktree isolado (uma revisão trabalha no worktree da tarefa revisada).
    let mut cwd = task.project_path.clone();
    let mut worktree_path = task.worktree_path.clone();
    let mut branch = task.branch.clone();
    let mut base = task.base_checkpoint.clone();
    if let Some(target) = task
        .review_of
        .as_deref()
        .and_then(|id| all.iter().find(|t| t.id == id))
    {
        if let Some(path) = &target.worktree_path {
            cwd = path.clone();
        }
    } else if let Some(upstream) = upstream_worktree(&task, &all).filter(|_| {
        task.sandbox == "read-only" && task.isolation != "worktree" && task.kind == "task"
    }) {
        // Etapa somente leitura que depende de UMA tarefa com worktree: lê o trabalho dela (ainda não integrado),
        // sem poder escrever nele.
        add_event(
            db,
            &task.project_path,
            Some(&task.id),
            "context.workdir",
            "supervisor",
            "Leitura no worktree da etapa anterior (resultado ainda não integrado ao projeto)",
            serde_json::json!({ "path": upstream }),
        )
        .await?;
        cwd = upstream;
    } else if task.isolation == "worktree" {
        if worktree_path.is_none() {
            let project = task.project_path.clone();
            let id = task.id.clone();
            let (path, new_branch, base_commit) =
                tokio::task::spawn_blocking(move || create_task_worktree(&project, &id))
                    .await
                    .map_err(|_| bad("criação do worktree interrompida"))??;
            add_event(db, &task.project_path, Some(&task.id), "worktree.created", "supervisor", &format!("Worktree isolado criado em {path} (branch {new_branch}); parte do último commit"), serde_json::json!({ "path": path, "branch": new_branch })).await?;
            worktree_path = Some(path);
            branch = Some(new_branch);
            base = Some(base_commit);
        }
        cwd = worktree_path.clone().unwrap_or(cwd);
    } else if task.kind == "task" {
        // Checkpoint do estado ANTES do agente (permite comparar e restaurar); sem Git segue sem ele.
        let project = task.project_path.clone();
        let label = format!("Antes de: {}", clip(&task.title, 80));
        let (agent_id, id) = (assignee.clone(), task.id.clone());
        base = tokio::task::spawn_blocking(move || {
            checkpoints::create(
                &project,
                &label,
                "tarefa de orquestração",
                Some(&agent_id),
                Some(&id),
                true,
            )
            .ok()
            .map(|r| r.checkpoint.id)
        })
        .await
        .ok()
        .flatten();
        if base.is_none() {
            add_event(
                db,
                &task.project_path,
                Some(&task.id),
                "checkpoint.skipped",
                "supervisor",
                "Sem checkpoint: o projeto não é um repositório Git na raiz",
                serde_json::json!({}),
            )
            .await?;
        }
    }

    // Contexto: só o necessário (memória relevante + resultados das dependências + mensagens pendentes).
    let memory = crate::workspace_context::memory_for_task(db, &task.project_path).await?;
    let (selected, omitted) = select_memory(
        &memory,
        &format!("{} {}", task.title, task.description),
        &task.files,
        4000,
    );
    let upstream = upstream_for(db, &task, &all).await?;
    let messages = pending_messages(db, &task).await?;
    let (prompt, mut manifest) = build_task_prompt(
        &task,
        &PromptContext {
            memory: selected,
            upstream,
            messages,
            in_worktree: worktree_path.is_some(),
        },
    );
    manifest.memory_omitted = omitted;
    let request = StartRequest {
        project_path: cwd,
        agent_id: assignee.clone(),
        prompt,
        sandbox: task.sandbox.clone(),
        model: task.model.clone(),
        approval_id: options.approval_id.clone().or(task.approval_id.clone()),
    };
    let started = match (task.session_id.as_deref(), task.status.as_str()) {
        // Retomar a conversa existente (falhou/em revisão) em vez de abrir uma sessão nova.
        (Some(session), "failed" | "review") if agent.capabilities.resume => {
            runner.resume(session, request).await
        }
        _ => runner.start(request).await,
    };
    match started {
        Ok(session_id) => {
            add_event(db, &task.project_path, Some(&task.id), "context.sent", "supervisor", &format!("Contexto enviado a {}: {} memória(s), {} resultado(s) anterior(es), {} mensagem(ns); {} caracteres", agent.name, manifest.memory_included.len(), manifest.upstream.len(), manifest.messages, manifest.chars), serde_json::to_value(&manifest)?).await?;
            let started_at = now();
            transition(
                db,
                &task.id,
                "running",
                actor,
                &format!("Iniciada por {}", agent.name),
                RuntimeUpdate {
                    session_id: Some(Some(session_id)),
                    worktree_path: Some(worktree_path),
                    branch: Some(branch),
                    base_checkpoint: Some(base),
                    error: Some(None),
                    blocked_reason: Some(None),
                    approval_id: Some(None),
                    attempts_increment: true,
                    started_at: Some(Some(started_at)),
                    ended_at: Some(None),
                    ..Default::default()
                },
            )
            .await
        }
        Err(RunnerError::NeedsApproval(approval)) => {
            // A escrita exige aprovação: a tarefa fica bloqueada até o usuário decidir (nada roda sem isso).
            let blocked = transition(
                db,
                &task.id,
                "blocked",
                "supervisor",
                "Aguardando aprovação de escrita no projeto",
                RuntimeUpdate {
                    blocked_reason: Some(Some("aguardando aprovação de escrita".into())),
                    approval_id: Some(Some(approval)),
                    worktree_path: Some(worktree_path),
                    branch: Some(branch),
                    base_checkpoint: Some(base),
                    ..Default::default()
                },
            )
            .await;
            blocked.or_else(|_| get_task_blocked(&task))
        }
        Err(RunnerError::Other(message)) => {
            add_event(
                db,
                &task.project_path,
                Some(&task.id),
                "task.start_failed",
                "supervisor",
                &format!("Não foi possível iniciar: {message}"),
                serde_json::json!({}),
            )
            .await?;
            record(
                db,
                &task.id,
                RuntimeUpdate {
                    error: Some(Some(message.clone())),
                    ..Default::default()
                },
            )
            .await?;
            Err(bad(format!(
                "não foi possível iniciar {}: {message}",
                agent.name
            )))
        }
    }
}

fn get_task_blocked(task: &Task) -> Result<Task, AppError> {
    Ok(Task {
        status: "blocked".into(),
        ..task.clone()
    })
}

// ---------------------------------------------------------------------------------------------------------------
// Reconciliação (progresso real a partir das sessões)
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TickReport {
    pub finished: usize,
    pub failed: usize,
    pub cancelled: usize,
    pub blocked: usize,
    pub unblocked: usize,
    pub dispatched: usize,
    pub plans_updated: usize,
}

impl TickReport {
    pub fn changed(&self) -> bool {
        self.finished
            + self.failed
            + self.cancelled
            + self.blocked
            + self.unblocked
            + self.dispatched
            + self.plans_updated
            > 0
    }
}

async fn finalize_success(
    db: &SqlitePool,
    task: &Task,
    final_message: Option<String>,
) -> Result<(), AppError> {
    let project = task.project_path.clone();
    // Arquivos alterados (REAIS): worktree → commit na branch isolada; mesma árvore → diferença para o checkpoint inicial.
    let mut conflicts: Vec<String> = Vec::new();
    let changed: Vec<String> = if let (Some(path), Some(base), Some(branch)) = (
        task.worktree_path.clone(),
        task.base_checkpoint.clone(),
        task.branch.clone(),
    ) {
        let message = format!("cactos: {}", clip(&task.title, 80));
        let files = tokio::task::spawn_blocking(move || commit_worktree(&path, &base, &message))
            .await
            .map_err(|_| bad("commit do worktree interrompido"))??;
        let (project_for_conflicts, task_branch) = (project.clone(), branch);
        conflicts = tokio::task::spawn_blocking(move || {
            current_branch(&project_for_conflicts).and_then(|main| {
                checkpoints::merge_conflicts(&project_for_conflicts, &main, &task_branch)
            })
        })
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();
        files
    } else if let Some(checkpoint) = task.base_checkpoint.clone() {
        tokio::task::spawn_blocking(move || {
            checkpoints::changes(&project, &checkpoint)
                .map(|c| c.into_iter().map(|change| change.path).collect())
                .unwrap_or_default()
        })
        .await
        .unwrap_or_default()
    } else {
        Vec::new()
    };
    let result = final_message.filter(|m| !m.trim().is_empty());
    let summary = result
        .clone()
        .unwrap_or_else(|| "(o agente terminou sem devolver texto final)".into());
    let message = if conflicts.is_empty() {
        "O agente terminou; a conclusão depende dos critérios".to_string()
    } else {
        format!(
            "O agente terminou, mas o merge teria conflitos em: {}",
            conflicts.join(", ")
        )
    };
    transition(
        db,
        &task.id,
        "review",
        "supervisor",
        &message,
        RuntimeUpdate {
            result: Some(Some(summary.clone())),
            changed_files: Some(changed.clone()),
            conflicts: Some(conflicts.clone()),
            ended_at: Some(Some(now())),
            ..Default::default()
        },
    )
    .await?;
    add_event(
        db,
        &task.project_path,
        Some(&task.id),
        "files.changed",
        task.assignee.as_deref().unwrap_or("agente"),
        &format!("{} arquivo(s) alterado(s)", changed.len()),
        serde_json::json!({ "files": changed }),
    )
    .await?;
    if !conflicts.is_empty() {
        add_event(
            db,
            &task.project_path,
            Some(&task.id),
            "conflict.detected",
            "supervisor",
            &format!("Conflitos de merge: {}", conflicts.join(", ")),
            serde_json::json!({ "files": conflicts }),
        )
        .await?;
    }
    // O resultado vira memória compartilhada: o supervisor o repassa às tarefas que dependem desta.
    let content = format!(
        "{}\n\nArquivos alterados: {}",
        clip(&summary, 1800),
        if changed.is_empty() {
            "(nenhum)".into()
        } else {
            changed
                .iter()
                .take(15)
                .cloned()
                .collect::<Vec<_>>()
                .join(", ")
        }
    );
    save_memory(
        db,
        &task.project_path,
        MemoryInput {
            key: Some(format!("result-{}", task.id)),
            kind: "result".into(),
            title: clip(&task.title, 120),
            content,
            tags: changed.iter().take(8).cloned().collect(),
            task_id: Some(task.id.clone()),
            pinned: false,
        },
        task.assignee.as_deref().unwrap_or("agente"),
    )
    .await?;
    Ok(())
}

/// Worktree (existente em disco) do qual a tarefa deve ler: o da dependência que tem um. Etapas somente leitura sem
/// worktree próprio (revisão, análise) são transparentes: a busca continua nas dependências delas, para que uma cadeia
/// implementa → revisa → analisa leia sempre o código da implementação. Nenhum ou vários worktrees distintos → `None`.
fn upstream_worktree(task: &Task, all: &[Task]) -> Option<String> {
    fn collect(task: &Task, all: &[Task], seen: &mut Vec<String>, found: &mut Vec<String>) {
        for dependency in task
            .depends_on
            .iter()
            .filter_map(|id| all.iter().find(|t| &t.id == id))
        {
            if seen.contains(&dependency.id) {
                continue;
            }
            seen.push(dependency.id.clone());
            match &dependency.worktree_path {
                Some(path) if std::path::Path::new(path).is_dir() => {
                    if !found.contains(path) {
                        found.push(path.clone());
                    }
                }
                _ if dependency.sandbox == "read-only" => collect(dependency, all, seen, found),
                _ => {}
            }
        }
    }
    let (mut seen, mut found) = (vec![task.id.clone()], Vec::new());
    collect(task, all, &mut seen, &mut found);
    (found.len() == 1).then(|| found.remove(0))
}

/// Atualiza o estado das tarefas a partir das sessões reais, propaga bloqueios e (opcionalmente) despacha as prontas.
pub(crate) async fn reconcile<R: AgentRunner>(
    db: &SqlitePool,
    runner: &R,
    project_path: &str,
) -> Result<TickReport, AppError> {
    let mut report = TickReport::default();
    for task in list_tasks(db, project_path)
        .await?
        .into_iter()
        .filter(|t| t.status == "running")
    {
        let Some(session_id) = task.session_id.clone() else {
            transition(
                db,
                &task.id,
                "failed",
                "supervisor",
                "Tarefa em execução sem sessão registrada",
                RuntimeUpdate {
                    error: Some(Some("sem sessão".into())),
                    ended_at: Some(Some(now())),
                    ..Default::default()
                },
            )
            .await?;
            report.failed += 1;
            continue;
        };
        match runner.session(&session_id).await? {
            Some(info) if info.status == "running" => {}
            Some(info) if info.status == "completed" => {
                if task.created_by == crate::exec_link::CHAT_ORIGIN {
                    crate::exec_link::finish_chat_task(db, &task, info.final_message).await?;
                } else {
                    finalize_success(db, &task, info.final_message).await?;
                }
                report.finished += 1;
            }
            Some(info) if info.status == "cancelled" => {
                transition(
                    db,
                    &task.id,
                    "cancelled",
                    "user",
                    "A sessão foi cancelada",
                    RuntimeUpdate {
                        ended_at: Some(Some(now())),
                        ..Default::default()
                    },
                )
                .await?;
                report.cancelled += 1;
            }
            other => {
                let reason = match &other {
                    Some(info) if info.status == "interrupted" => "a sessão foi interrompida (o aplicativo foi reiniciado ou o processo terminou sem concluir)".to_string(),
                    Some(info) => info.error.clone().unwrap_or_else(|| "a sessão terminou com erro".into()),
                    None => "a sessão não foi encontrada".into(),
                };
                transition(
                    db,
                    &task.id,
                    "failed",
                    "supervisor",
                    &format!("Falhou: {reason}"),
                    RuntimeUpdate {
                        error: Some(Some(reason)),
                        ended_at: Some(Some(now())),
                        ..Default::default()
                    },
                )
                .await?;
                report.failed += 1;
                let failed = get_task(db, &task.id).await?;
                // Conversa do Chat não troca de agente sozinha: o usuário está olhando para ela.
                if failed.created_by != crate::exec_link::CHAT_ORIGIN {
                    let _ = crate::orch_fallback::try_fallback(
                        db,
                        runner,
                        &failed,
                        &failed.error.clone().unwrap_or_default(),
                    )
                    .await;
                }
            }
        }
    }
    // Bloqueios por dependência (e desbloqueio quando a dependência volta a ser possível).
    for (id, reason) in dependency_block_changes(&list_tasks(db, project_path).await?) {
        match reason {
            Some(reason) => {
                transition(
                    db,
                    &id,
                    "blocked",
                    "supervisor",
                    &reason,
                    RuntimeUpdate {
                        blocked_reason: Some(Some(reason.clone())),
                        ..Default::default()
                    },
                )
                .await?;
                report.blocked += 1;
            }
            None => {
                transition(
                    db,
                    &id,
                    "planned",
                    "supervisor",
                    "Dependências voltaram a ser possíveis",
                    RuntimeUpdate {
                        blocked_reason: Some(None),
                        ..Default::default()
                    },
                )
                .await?;
                report.unblocked += 1;
            }
        }
    }
    let settings = get_settings(db, project_path).await?;
    if settings.auto_dispatch {
        let tasks = list_tasks(db, project_path).await?;
        let ready: Vec<String> = ready_tasks(&tasks)
            .into_iter()
            .map(|t| t.id.clone())
            .collect();
        for id in ready {
            // Limites, sobreposição e aprovações valem igual: erro = a tarefa simplesmente espera.
            if start_task(db, runner, &id, StartOptions::default(), "supervisor")
                .await
                .is_ok()
            {
                report.dispatched += 1;
            }
        }
    }
    Ok(report)
}

// ---------------------------------------------------------------------------------------------------------------
// Controle do usuário
// ---------------------------------------------------------------------------------------------------------------

pub(crate) async fn cancel_task<R: AgentRunner>(
    db: &SqlitePool,
    runner: &R,
    task_id: &str,
    actor: &str,
) -> Result<Task, AppError> {
    let task = get_task(db, task_id).await?;
    if task.status == "running" {
        if let Some(session) = &task.session_id {
            runner.cancel(&task.project_path, session).await?;
        }
    }
    let cancelled = transition(
        db,
        task_id,
        "cancelled",
        actor,
        "Tarefa cancelada",
        RuntimeUpdate {
            ended_at: Some(Some(now())),
            ..Default::default()
        },
    )
    .await?;
    // Propagação: quem dependia desta tarefa fica bloqueado agora (com o motivo), sem esperar o próximo ciclo.
    for (id, reason) in dependency_block_changes(&list_tasks(db, &task.project_path).await?) {
        if let Some(reason) = reason {
            transition(
                db,
                &id,
                "blocked",
                "supervisor",
                &reason,
                RuntimeUpdate {
                    blocked_reason: Some(Some(reason.clone())),
                    ..Default::default()
                },
            )
            .await?;
        }
    }
    Ok(cancelled)
}

/// Envia uma mensagem a uma tarefa (entregue no próximo início/retomada dela) e deixa o registro no histórico.
pub(crate) async fn send_message(
    db: &SqlitePool,
    task_id: &str,
    from: &str,
    text: &str,
) -> Result<(), AppError> {
    let task = get_task(db, task_id).await?;
    let text = text.trim();
    if text.is_empty() || text.chars().count() > 2000 {
        return Err(bad(
            "mensagem vazia ou longa demais (máximo 2000 caracteres)",
        ));
    }
    add_event(
        db,
        &task.project_path,
        Some(task_id),
        "message.sent",
        from,
        text,
        serde_json::json!({ "to": task_id }),
    )
    .await
}

/// Executa o comando de verificação de um critério (sem shell, política de segurança, tempo limite) e guarda a evidência.
pub(crate) async fn verify_criterion(
    db: &SqlitePool,
    task_id: &str,
    criterion_id: &str,
) -> Result<Task, AppError> {
    let task = get_task(db, task_id).await?;
    let criterion = task
        .criteria
        .iter()
        .find(|c| c.id == criterion_id)
        .ok_or_else(|| bad("critério não encontrado"))?;
    let command = match (&criterion.kind[..], &criterion.command) {
        ("command", Some(command)) => command.clone(),
        _ => return Err(bad("só critérios com comando são verificados pela Cactos; os manuais dependem da sua aprovação")),
    };
    let argv = split_command(&command).map_err(bad)?;
    command_policy(&argv)?;
    let cwd = task
        .worktree_path
        .clone()
        .unwrap_or(task.project_path.clone());
    let started = std::time::Instant::now();
    let output = tokio::task::spawn_blocking({
        let argv = argv.clone();
        move || run_with_timeout(&argv, &cwd, std::time::Duration::from_secs(600))
    })
    .await
    .map_err(|_| bad("verificação interrompida"))?;
    let (met, detail, exit) = match output {
        Ok((code, tail)) => (
            code == 0,
            format!(
                "`{command}` terminou com código {code} em {:.1}s{}",
                started.elapsed().as_secs_f64(),
                if tail.is_empty() {
                    String::new()
                } else {
                    format!(": {tail}")
                }
            ),
            Some(code),
        ),
        Err(reason) => (
            false,
            format!("`{command}` não pôde ser executado: {reason}"),
            None,
        ),
    };
    let mut criteria = task.criteria.clone();
    if let Some(target) = criteria.iter_mut().find(|c| c.id == criterion_id) {
        target.state = if met { "met" } else { "failed" }.into();
        target.evidence = Some(Evidence {
            at: now(),
            by: "cactos".into(),
            detail: clip(&detail, 1500),
            exit_code: exit,
        });
    }
    add_event(
        db,
        &task.project_path,
        Some(task_id),
        if met {
            "criterion.met"
        } else {
            "criterion.failed"
        },
        "cactos",
        &clip(&detail, 400),
        serde_json::json!({ "criterion": criterion_id, "exitCode": exit }),
    )
    .await?;
    record(
        db,
        task_id,
        RuntimeUpdate {
            criteria: Some(criteria),
            ..Default::default()
        },
    )
    .await
}

/// Programas que nunca são executados como verificação (destrutivos ou que elevam privilégio).
pub(crate) fn command_policy(argv: &[String]) -> Result<(), AppError> {
    let program = Path::new(&argv[0])
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    const DENIED: [&str; 24] = [
        "rm",
        "rmdir",
        "mv",
        "dd",
        "mkfs",
        "format",
        "sudo",
        "su",
        "doas",
        "chmod",
        "chown",
        "shutdown",
        "reboot",
        "halt",
        "kill",
        "killall",
        "pkill",
        "del",
        "rd",
        "diskpart",
        "launchctl",
        "crontab",
        "ln",
        "truncate",
    ];
    if DENIED.contains(&program.as_str()) || program.starts_with("mkfs.") {
        return Err(bad(format!("o programa “{program}” não é permitido como verificação (destrutivo ou eleva privilégios)")));
    }
    Ok(())
}

fn run_with_timeout(
    argv: &[String],
    cwd: &str,
    timeout: std::time::Duration,
) -> Result<(i32, String), String> {
    let mut child = std::process::Command::new(&argv[0])
        .args(&argv[1..])
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let deadline = std::time::Instant::now() + timeout;
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(_) => break,
            None if std::time::Instant::now() > deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("tempo limite de 10 minutos excedido".into());
            }
            None => std::thread::sleep(std::time::Duration::from_millis(40)),
        }
    }
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    let tail: String = text
        .trim()
        .chars()
        .rev()
        .take(400)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    Ok((
        output.status.code().unwrap_or(-1),
        tail.replace('\n', " ⏎ "),
    ))
}

/// Aprovação MANUAL de um critério: só vale para critérios manuais (comandos só têm evidência da execução real).
pub(crate) async fn approve_criterion(
    db: &SqlitePool,
    task_id: &str,
    criterion_id: &str,
    met: bool,
    note: &str,
) -> Result<Task, AppError> {
    let task = get_task(db, task_id).await?;
    let mut criteria = task.criteria.clone();
    let target = criteria
        .iter_mut()
        .find(|c| c.id == criterion_id)
        .ok_or_else(|| bad("critério não encontrado"))?;
    if target.kind != "manual" {
        return Err(bad("este critério é verificado por comando: execute a verificação (não é possível aprovar manualmente)"));
    }
    target.state = if met { "met" } else { "open" }.into();
    target.evidence = met.then(|| Evidence {
        at: now(),
        by: "user".into(),
        detail: if note.trim().is_empty() {
            "aprovado pelo usuário".into()
        } else {
            clip(note.trim(), 300)
        },
        exit_code: None,
    });
    add_event(
        db,
        &task.project_path,
        Some(task_id),
        if met {
            "criterion.met"
        } else {
            "criterion.reopened"
        },
        "user",
        &format!(
            "Critério “{}” {}",
            target.text,
            if met { "aprovado" } else { "reaberto" }
        ),
        serde_json::json!({ "criterion": criterion_id }),
    )
    .await?;
    record(
        db,
        task_id,
        RuntimeUpdate {
            criteria: Some(criteria),
            ..Default::default()
        },
    )
    .await
}

pub(crate) async fn complete_task(
    db: &SqlitePool,
    task_id: &str,
    actor: &str,
) -> Result<Task, AppError> {
    let task = get_task(db, task_id).await?;
    let blockers = completion_blockers(&task);
    if !blockers.is_empty() {
        return Err(bad(format!(
            "a tarefa ainda não pode ser concluída: {}",
            blockers.join("; ")
        )));
    }
    transition(
        db,
        task_id,
        "done",
        actor,
        "Concluída: todos os critérios têm evidência",
        RuntimeUpdate::default(),
    )
    .await
}

/// Pede a revisão de uma tarefa a um agente ESCOLHIDO pelo usuário (cria uma tarefa de revisão somente leitura).
pub(crate) async fn request_review(
    db: &SqlitePool,
    task_id: &str,
    reviewer: &str,
    actor: &str,
) -> Result<Task, AppError> {
    let target = get_task(db, task_id).await?;
    if target.kind == "review" {
        return Err(bad("uma revisão não pode ser revisada"));
    }
    if !matches!(target.status.as_str(), "review" | "done") {
        return Err(bad(
            "só tarefas em revisão ou concluídas podem ser revisadas",
        ));
    }
    let description = format!(
        "Revise o trabalho da tarefa “{}”, feito por {}. Aponte problemas concretos (arquivo e linha), riscos e diga se cada critério foi atendido. NÃO modifique arquivos.\n\nArquivos alterados: {}\nResultado informado pelo agente: {}",
        target.title,
        target.assignee.as_deref().unwrap_or("agente"),
        if target.changed_files.is_empty() { "(nenhum registrado)".into() } else { target.changed_files.iter().take(30).cloned().collect::<Vec<_>>().join(", ") },
        clip(target.result.as_deref().unwrap_or("(sem texto)"), 1500)
    );
    let review = create_task(
        db,
        &target.project_path,
        TaskInput {
            title: format!("Revisar: {}", clip(&target.title, 120)),
            description,
            assignee: Some(reviewer.to_string()),
            priority: Some(target.priority.clone()),
            depends_on: vec![],
            files: target.changed_files.iter().take(20).cloned().collect(),
            criteria: vec![CriterionInput {
                id: None,
                text: "Li o parecer do revisor e decidi o que corrigir".into(),
                command: None,
            }],
            sandbox: Some("read-only".into()),
            isolation: Some("none".into()),
            model: None,
        },
        "review",
        Some(task_id),
        actor,
    )
    .await?;
    add_event(
        db,
        &target.project_path,
        Some(task_id),
        "review.requested",
        actor,
        &format!("Revisão pedida a {reviewer}"),
        serde_json::json!({ "reviewTask": review.id }),
    )
    .await?;
    Ok(review)
}

/// Integra a branch isolada da tarefa na branch atual do projeto (merge). Só com confirmação do usuário, sem conflitos e
/// com a árvore principal limpa; cria antes um checkpoint.
pub(crate) async fn integrate_task(db: &SqlitePool, task_id: &str) -> Result<Task, AppError> {
    let task = get_task(db, task_id).await?;
    let (Some(branch), Some(_)) = (task.branch.clone(), task.worktree_path.clone()) else {
        return Err(bad("só tarefas com worktree isolado têm o que integrar"));
    };
    if !matches!(task.status.as_str(), "review" | "done") {
        return Err(bad(
            "integre depois que a tarefa estiver em revisão ou concluída",
        ));
    }
    let project = task.project_path.clone();
    let title = task.title.clone();
    let outcome = tokio::task::spawn_blocking(move || -> Result<(String, Vec<String>), AppError> {
        let root = std::fs::canonicalize(&project)?;
        let main = current_branch(&project)?;
        if !git_in(&root, &["status", "--porcelain"])?.is_empty() {
            return Err(AppError::Git("o projeto principal tem mudanças não commitadas: faça commit ou guarde-as antes de integrar".into()));
        }
        let conflicts = checkpoints::merge_conflicts(&project, &main, &branch)?;
        if !conflicts.is_empty() {
            return Ok((main, conflicts));
        }
        let _ = checkpoints::create(&project, &format!("Antes de integrar: {}", clip(&title, 80)), "integração de tarefa", None, None, true);
        git_in(&root, &["merge", "--no-ff", "-m", &format!("Integra tarefa: {title}"), &branch])?;
        Ok((main, vec![]))
    })
    .await
    .map_err(|_| bad("integração interrompida"))??;
    let (main, conflicts) = outcome;
    if !conflicts.is_empty() {
        record(
            db,
            task_id,
            RuntimeUpdate {
                conflicts: Some(conflicts.clone()),
                ..Default::default()
            },
        )
        .await?;
        add_event(
            db,
            &task.project_path,
            Some(task_id),
            "conflict.detected",
            "supervisor",
            &format!("Integração recusada: conflitos em {}", conflicts.join(", ")),
            serde_json::json!({ "files": conflicts }),
        )
        .await?;
        return Err(bad(format!(
            "a integração teria conflitos em: {}. Nada foi alterado.",
            conflicts.join(", ")
        )));
    }
    add_event(
        db,
        &task.project_path,
        Some(task_id),
        "task.integrated",
        "user",
        &format!(
            "Branch {} integrada em {main}",
            task.branch.as_deref().unwrap_or("")
        ),
        serde_json::json!({ "into": main }),
    )
    .await?;
    record(
        db,
        task_id,
        RuntimeUpdate {
            conflicts: Some(vec![]),
            ..Default::default()
        },
    )
    .await
}

/// Remove o worktree isolado da tarefa (e opcionalmente a branch). Ação destrutiva: a UI pede confirmação.
pub(crate) async fn remove_worktree(
    db: &SqlitePool,
    task_id: &str,
    delete_branch: bool,
) -> Result<Task, AppError> {
    let task = get_task(db, task_id).await?;
    if task.status == "running" {
        return Err(bad("cancele a tarefa antes de remover o worktree"));
    }
    let (Some(path), Some(branch)) = (task.worktree_path.clone(), task.branch.clone()) else {
        return Err(bad("a tarefa não tem worktree"));
    };
    let project = task.project_path.clone();
    tokio::task::spawn_blocking(move || -> Result<(), AppError> {
        let root = std::fs::canonicalize(&project)?;
        // Só remove o que a própria orquestração criou (nome e branch no padrão).
        if !branch.starts_with("cactos/") || !path.contains("-cactos-") {
            return Err(AppError::Git(
                "o worktree não foi criado pela orquestração".into(),
            ));
        }
        git_in(&root, &["worktree", "remove", "--force", &path])?;
        if delete_branch {
            git_in(&root, &["branch", "-D", &branch])?;
        }
        Ok(())
    })
    .await
    .map_err(|_| bad("remoção interrompida"))??;
    add_event(
        db,
        &task.project_path,
        Some(task_id),
        "worktree.removed",
        "user",
        "Worktree removido",
        serde_json::json!({ "branch": task.branch, "branchDeleted": delete_branch }),
    )
    .await?;
    record(
        db,
        task_id,
        RuntimeUpdate {
            worktree_path: Some(None),
            ..Default::default()
        },
    )
    .await
}

// ---------------------------------------------------------------------------------------------------------------
// Supervisor: plano
// ---------------------------------------------------------------------------------------------------------------

pub(crate) async fn start_plan<R: AgentRunner>(
    db: &SqlitePool,
    runner: &R,
    project_path: &str,
    goal: &str,
    agent_id: &str,
) -> Result<PlanRecord, AppError> {
    let agents = runner.agents().await;
    let agent = agents
        .iter()
        .find(|a| a.id == agent_id)
        .ok_or_else(|| bad(format!("o agente {agent_id} não está cadastrado")))?;
    if !agent.installed || !agent.orchestrable {
        return Err(bad(format!(
            "{} não pode planejar: instale-o ou escolha outro agente",
            agent.name
        )));
    }
    let plan = create_plan(db, project_path, goal, agent_id).await?;
    let memory = crate::workspace_context::memory_for_task(db, project_path).await?;
    let (selected, _) = select_memory(&memory, goal, &[], 2500);
    let summary = selected
        .iter()
        .map(|m| {
            format!(
                "- [{}] {}: {}",
                m.kind,
                m.title,
                clip(&m.content.replace('\n', " "), 300)
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    // O planejador só LÊ o projeto: o plano é um rascunho que o usuário revisa antes de virar tarefas.
    let request = StartRequest {
        project_path: project_path.into(),
        agent_id: agent_id.into(),
        prompt: planner_prompt(goal, &summary),
        sandbox: "read-only".into(),
        model: None,
        approval_id: None,
    };
    match runner.start(request).await {
        Ok(session) => update_plan(db, &plan.id, "running", Some(&session), None, None).await,
        Err(error) => {
            let message = match error {
                RunnerError::NeedsApproval(_) => {
                    "o planejador pediu uma permissão que não deveria".to_string()
                }
                RunnerError::Other(message) => message,
            };
            update_plan(db, &plan.id, "failed", None, None, Some(&message)).await
        }
    }
}

/// Lê o resultado do planejador (se terminou) e valida o rascunho. Devolve true quando algo mudou.
pub(crate) async fn poll_plan<R: AgentRunner>(
    db: &SqlitePool,
    runner: &R,
    plan_id: &str,
) -> Result<bool, AppError> {
    let plan = get_plan(db, plan_id).await?;
    if plan.status != "running" {
        return Ok(false);
    }
    let Some(session) = plan.session_id.clone() else {
        update_plan(
            db,
            plan_id,
            "failed",
            None,
            None,
            Some("o planejador não foi iniciado"),
        )
        .await?;
        return Ok(true);
    };
    let Some(info) = runner.session(&session).await? else {
        update_plan(
            db,
            plan_id,
            "failed",
            None,
            None,
            Some("a sessão do planejador não foi encontrada"),
        )
        .await?;
        return Ok(true);
    };
    match info.status.as_str() {
        "running" => Ok(false),
        "completed" => {
            let text = info.final_message.unwrap_or_default();
            match parse_plan(&text) {
                Ok(draft) => {
                    update_plan(db, plan_id, "ready", None, Some(&draft), None).await?;
                    add_event(
                        db,
                        &plan.project_path,
                        None,
                        "plan.ready",
                        &plan.agent_id,
                        &format!("Plano proposto com {} tarefa(s)", draft.tasks.len()),
                        serde_json::json!({ "planId": plan_id, "warnings": draft.warnings }),
                    )
                    .await?;
                }
                Err(reason) => {
                    update_plan(
                        db,
                        plan_id,
                        "failed",
                        None,
                        None,
                        Some(&format!("plano inválido: {reason}")),
                    )
                    .await?;
                    add_event(
                        db,
                        &plan.project_path,
                        None,
                        "plan.invalid",
                        &plan.agent_id,
                        &format!("Plano recusado: {reason}"),
                        serde_json::json!({ "planId": plan_id }),
                    )
                    .await?;
                }
            }
            Ok(true)
        }
        other => {
            let reason = info
                .error
                .unwrap_or_else(|| format!("a sessão do planejador terminou como “{other}”"));
            update_plan(db, plan_id, "failed", None, None, Some(&reason)).await?;
            Ok(true)
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTaskCommit {
    pub key: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
    #[serde(default)]
    pub files: Vec<String>,
    #[serde(default)]
    pub criteria: Vec<CriterionInput>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub sandbox: Option<String>,
    #[serde(default)]
    pub isolation: Option<String>,
    /// Escolhido pelo usuário (ou aceito da sugestão); vazio = sem responsável ainda.
    #[serde(default)]
    pub assignee: Option<String>,
}

/// Transforma o rascunho REVISADO pelo usuário em tarefas reais (na ordem das dependências).
pub(crate) async fn commit_plan(
    db: &SqlitePool,
    plan_id: &str,
    tasks: Vec<PlanTaskCommit>,
) -> Result<Vec<Task>, AppError> {
    let plan = get_plan(db, plan_id).await?;
    if plan.status != "ready" {
        return Err(bad("o plano não está pronto para virar tarefas"));
    }
    if tasks.is_empty() || tasks.len() > 40 {
        return Err(bad("o plano precisa de 1 a 40 tarefas"));
    }
    let keys: std::collections::HashSet<&str> = tasks.iter().map(|t| t.key.as_str()).collect();
    if keys.len() != tasks.len() {
        return Err(bad("chaves repetidas no plano"));
    }
    let mut graph = std::collections::BTreeMap::new();
    for task in &tasks {
        if let Some(missing) = task
            .depends_on
            .iter()
            .find(|d| !keys.contains(d.as_str()) || **d == task.key)
        {
            return Err(bad(format!("dependência inválida: {missing}")));
        }
        graph.insert(task.key.clone(), task.depends_on.clone());
    }
    if let Some(cycle) = detect_cycle(&graph) {
        return Err(bad(format!("dependência circular: {}", cycle.join(" → "))));
    }
    // Ordem topológica simples: cria primeiro quem não depende de ninguém ainda não criado.
    let mut created: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut out = Vec::new();
    let mut remaining: Vec<&PlanTaskCommit> = tasks.iter().collect();
    while !remaining.is_empty() {
        let (ready, waiting): (Vec<_>, Vec<_>) = remaining
            .into_iter()
            .partition(|t| t.depends_on.iter().all(|d| created.contains_key(d)));
        if ready.is_empty() {
            return Err(bad("não foi possível ordenar as dependências do plano"));
        }
        for item in ready {
            let deps = item
                .depends_on
                .iter()
                .filter_map(|d| created.get(d).cloned())
                .collect();
            let task = create_task(
                db,
                &plan.project_path,
                TaskInput {
                    title: item.title.clone(),
                    description: item.description.clone(),
                    assignee: item.assignee.clone().filter(|a| !a.is_empty()),
                    priority: item.priority.clone(),
                    depends_on: deps,
                    files: item.files.clone(),
                    criteria: item.criteria.clone(),
                    sandbox: item.sandbox.clone(),
                    isolation: item.isolation.clone(),
                    model: None,
                },
                "task",
                None,
                "supervisor",
            )
            .await?;
            created.insert(item.key.clone(), task.id.clone());
            out.push(task);
        }
        remaining = waiting;
    }
    update_plan(db, plan_id, "accepted", None, None, None).await?;
    add_event(
        db,
        &plan.project_path,
        None,
        "plan.accepted",
        "user",
        &format!("Plano aceito: {} tarefa(s) criada(s)", out.len()),
        serde_json::json!({ "planId": plan_id }),
    )
    .await?;
    Ok(out)
}

#[cfg(test)]
pub(crate) mod fake {
    //! AGENTES FALSOS — SOMENTE PARA TESTES AUTOMATIZADOS. Simulam sessões (resposta, falha, travamento, pedido de
    //! aprovação) para provar a lógica do orquestrador sem executar nenhum agente real nem usar contas pagas.
    use super::*;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    #[derive(Clone)]
    pub(crate) enum Behavior {
        /// Termina na N-ésima consulta com esta mensagem final.
        Complete {
            after: usize,
            message: String,
        },
        Fail {
            after: usize,
            error: String,
        },
        /// Nunca termina sozinho (a tarefa precisa ser cancelada).
        Hang,
        NeedsApproval,
        StartError(String),
    }

    #[derive(Default)]
    pub(crate) struct FakeState {
        pub next: usize,
        pub sessions: HashMap<String, (Behavior, usize, StartRequest, bool)>,
        pub started: Vec<StartRequest>,
        pub cancelled: Vec<String>,
        pub resumed: Vec<(String, StartRequest)>,
    }

    type Effect = Arc<dyn Fn(&str, &str) + Send + Sync>;

    #[derive(Clone)]
    pub(crate) struct FakeRunner {
        pub state: Arc<Mutex<FakeState>>,
        pub behaviors: Arc<Mutex<HashMap<String, Behavior>>>,
        pub agents: Arc<Mutex<Vec<AgentDescriptor>>>,
        /// Efeito colateral de "o agente editou arquivos": chamado com o diretório de trabalho quando a sessão completa.
        pub on_complete: Arc<Mutex<Option<Effect>>>,
    }

    impl FakeRunner {
        pub fn new() -> Self {
            let agents = ["claude", "codex", "gemini", "grok"]
                .iter()
                .map(|id| describe_agent(id, id, true, Some("fake".into())))
                .chain([describe_agent("meu-agente", "Meu agente", true, None)])
                .collect();
            Self {
                state: Arc::default(),
                behaviors: Arc::default(),
                agents: Arc::new(Mutex::new(agents)),
                on_complete: Arc::default(),
            }
        }
        pub fn behave(&self, agent: &str, behavior: Behavior) {
            self.behaviors
                .lock()
                .unwrap()
                .insert(agent.into(), behavior);
        }
        pub fn on_complete(&self, effect: impl Fn(&str, &str) + Send + Sync + 'static) {
            *self.on_complete.lock().unwrap() = Some(Arc::new(effect));
        }
        pub fn started(&self) -> Vec<StartRequest> {
            self.state.lock().unwrap().started.clone()
        }
    }

    impl AgentRunner for FakeRunner {
        async fn agents(&self) -> Vec<AgentDescriptor> {
            self.agents.lock().unwrap().clone()
        }
        async fn start(&self, request: StartRequest) -> Result<String, RunnerError> {
            let behavior = self
                .behaviors
                .lock()
                .unwrap()
                .get(&request.agent_id)
                .cloned()
                .unwrap_or(Behavior::Complete {
                    after: 1,
                    message: "feito".into(),
                });
            match &behavior {
                Behavior::NeedsApproval if request.approval_id.is_none() => {
                    return Err(RunnerError::NeedsApproval("approval-1".into()))
                }
                Behavior::StartError(message) => return Err(RunnerError::Other(message.clone())),
                _ => {}
            }
            let mut state = self.state.lock().unwrap();
            state.next += 1;
            let id = format!("sess-{}", state.next);
            state.started.push(request.clone());
            let behavior = if matches!(behavior, Behavior::NeedsApproval) {
                Behavior::Complete {
                    after: 1,
                    message: "feito após aprovação".into(),
                }
            } else {
                behavior
            };
            state
                .sessions
                .insert(id.clone(), (behavior, 0, request, false));
            Ok(id)
        }
        async fn resume(
            &self,
            session_id: &str,
            request: StartRequest,
        ) -> Result<String, RunnerError> {
            let mut state = self.state.lock().unwrap();
            state.resumed.push((session_id.into(), request.clone()));
            if let Some(entry) = state.sessions.get_mut(session_id) {
                entry.0 = Behavior::Complete {
                    after: 1,
                    message: "retomado e concluído".into(),
                };
                entry.1 = 0;
                entry.2 = request;
                entry.3 = false;
            }
            Ok(session_id.into())
        }
        async fn session(&self, session_id: &str) -> Result<Option<SessionInfo>, AppError> {
            let effect = self.on_complete.lock().unwrap().clone();
            let mut state = self.state.lock().unwrap();
            let cancelled = state.cancelled.iter().any(|c| c == session_id);
            let Some((behavior, polls, request, done)) = state.sessions.get_mut(session_id) else {
                return Ok(None);
            };
            if cancelled {
                return Ok(Some(SessionInfo {
                    status: "cancelled".into(),
                    final_message: None,
                    error: None,
                }));
            }
            *polls += 1;
            Ok(Some(match behavior.clone() {
                Behavior::Complete { after, message } if *polls >= after => {
                    if !*done {
                        *done = true;
                        if let Some(effect) = effect {
                            effect(&request.project_path, &request.agent_id);
                        }
                    }
                    SessionInfo {
                        status: "completed".into(),
                        final_message: Some(message),
                        error: None,
                    }
                }
                Behavior::Fail { after, error } if *polls >= after => SessionInfo {
                    status: "failed".into(),
                    final_message: None,
                    error: Some(error),
                },
                _ => SessionInfo {
                    status: "running".into(),
                    final_message: None,
                    error: None,
                },
            }))
        }
        async fn cancel(&self, _project_path: &str, session_id: &str) -> Result<(), AppError> {
            self.state.lock().unwrap().cancelled.push(session_id.into());
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    //! Todos os testes deste módulo usam AGENTES FALSOS (`fake::FakeRunner`): nenhum agente real é executado.
    use super::fake::*;
    use super::*;
    use crate::orch_store::tests::{input, memory_db};

    fn sh(dir: &Path, args: &[&str]) -> String {
        git_in(dir, args).unwrap()
    }

    fn repo(label: &str) -> std::path::PathBuf {
        let dir = std::fs::canonicalize(std::env::temp_dir())
            .unwrap()
            .join(format!("cactos-orch-{label}-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        sh(&dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("a.txt"), "linha 1\nlinha 2\n").unwrap();
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/lib.rs"), "fn main() {}\n").unwrap();
        sh(&dir, &["add", "-A"]);
        sh(&dir, &["commit", "-q", "-m", "inicial"]);
        dir
    }

    fn cleanup(dir: &Path) {
        // remove também worktrees irmãos criados pela orquestração
        if let (Some(parent), Some(name)) = (dir.parent(), dir.file_name().and_then(|n| n.to_str()))
        {
            if let Ok(read) = std::fs::read_dir(parent) {
                for entry in read.flatten() {
                    if entry
                        .file_name()
                        .to_string_lossy()
                        .starts_with(&format!("{name}-cactos-"))
                    {
                        std::fs::remove_dir_all(entry.path()).ok();
                    }
                }
            }
        }
        std::fs::remove_dir_all(dir).ok();
    }

    async fn task(db: &SqlitePool, project: &str, title: &str, agent: &str) -> Task {
        create_task(
            db,
            project,
            TaskInput {
                assignee: Some(agent.into()),
                ..input(title)
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap()
    }

    async fn status(db: &SqlitePool, id: &str) -> String {
        get_task(db, id).await.unwrap().status
    }

    #[test]
    fn contrato_descreve_capacidades_reais_e_nao_presume_agentes_desconhecidos() {
        let claude = describe_agent("claude", "Claude Code", true, Some("2.1".into()));
        assert!(
            claude.orchestrable
                && claude.capabilities.write
                && claude.capabilities.structured_events
                && claude.capabilities.mcp_session
        );
        assert_eq!(claude.capabilities.images, "prompt-path");
        let codex = describe_agent("codex", "Codex", true, None);
        assert_eq!(
            (
                codex.capabilities.images.as_str(),
                codex.capabilities.mcp_session
            ),
            ("flag", true)
        );
        let gemini = describe_agent("gemini", "Gemini CLI", true, None);
        assert!(
            gemini.orchestrable && !gemini.capabilities.write,
            "Gemini roda só em somente leitura"
        );
        assert!(gemini.notes.iter().any(|n| n.contains("somente leitura")));
        let grok = describe_agent("grok", "Grok CLI", true, None);
        assert!(
            grok.orchestrable
                && !grok.capabilities.structured_events
                && !grok.capabilities.mcp_session
                && grok.capabilities.images == "none"
        );
        assert!(grok.notes.iter().any(|n| n.contains("texto simples")));
        let custom = describe_agent("custom-abc123", "Meu agente", true, None);
        assert!(
            !custom.orchestrable && !custom.capabilities.headless && !custom.capabilities.cancel
        );
        assert!(custom.notes[0].contains("só abre em terminal"));
        for agent in [&claude, &codex, &gemini, &grok, &custom] {
            assert!(
                !agent.capabilities.pause,
                "nenhuma CLI oferece pausar: {}",
                agent.id
            );
        }
        let ids: std::collections::HashSet<&str> = [
            "claude",
            "codex",
            "gemini",
            "copilot",
            "cursor-agent",
            "kiro-cli",
            "antigravity",
            "grok",
        ]
        .into();
        for id in ids {
            assert!(
                describe_agent(id, id, true, None).orchestrable,
                "{id} tem adaptador de execução"
            );
        }
    }

    #[tokio::test]
    async fn iniciar_valida_responsavel_instalacao_orquestrabilidade_e_modo_de_escrita() {
        let db = memory_db().await;
        let d = repo("valida");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        let sem_dono = create_task(&db, &p, input("sem responsável"), "task", None, "user")
            .await
            .unwrap();
        assert!(
            start_task(&db, &runner, &sem_dono.id, StartOptions::default(), "user")
                .await
                .is_err(),
            "pendente sem responsável"
        );
        let custom = task(&db, &p, "custom", "meu-agente").await;
        assert!(
            start_task(&db, &runner, &custom.id, StartOptions::default(), "user")
                .await
                .unwrap_err()
                .to_string()
                .contains("não pode receber tarefas do orquestrador")
        );
        let fantasma = task(&db, &p, "fantasma", "nao-cadastrado").await;
        assert!(
            start_task(&db, &runner, &fantasma.id, StartOptions::default(), "user")
                .await
                .unwrap_err()
                .to_string()
                .contains("não está cadastrado")
        );
        runner
            .agents
            .lock()
            .unwrap()
            .iter_mut()
            .find(|a| a.id == "grok")
            .unwrap()
            .installed = false;
        let off = task(&db, &p, "grok off", "grok").await;
        assert!(
            start_task(&db, &runner, &off.id, StartOptions::default(), "user")
                .await
                .unwrap_err()
                .to_string()
                .contains("não está instalado")
        );
        let escrita = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("gemini".into()),
                sandbox: Some("workspace-write".into()),
                ..input("gemini escreve")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        assert!(
            start_task(&db, &runner, &escrita.id, StartOptions::default(), "user")
                .await
                .unwrap_err()
                .to_string()
                .contains("só roda em somente leitura")
        );
        assert!(
            runner.started().is_empty(),
            "nenhuma sessão foi aberta por tarefas recusadas"
        );
        let ok = task(&db, &p, "ok", "claude").await;
        let started = start_task(&db, &runner, &ok.id, StartOptions::default(), "user")
            .await
            .unwrap();
        assert_eq!(
            (
                started.status.as_str(),
                started.session_id.as_deref(),
                started.attempts
            ),
            ("running", Some("sess-1"), 1)
        );
        assert!(
            started.base_checkpoint.is_some(),
            "checkpoint criado antes do agente (projeto Git)"
        );
        assert!(
            start_task(&db, &runner, &ok.id, StartOptions::default(), "user")
                .await
                .is_err(),
            "já está em execução"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn cancelar_propaga_bloqueio_imediato_aos_dependentes() {
        let db = memory_db().await;
        let d = repo("cancel-prop");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave("claude", Behavior::Hang);
        let a = task(&db, &p, "A", "claude").await;
        let b = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("codex".into()),
                depends_on: vec![a.id.clone()],
                ..input("B depende de A")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db, &runner, &a.id, StartOptions::default(), "user")
            .await
            .unwrap();
        cancel_task(&db, &runner, &a.id, "user").await.unwrap();
        assert_eq!(status(&db, &a.id).await, "cancelled");
        let blocked = get_task(&db, &b.id).await.unwrap();
        assert_eq!(blocked.status, "blocked", "dependente bloqueado na hora");
        assert!(blocked
            .blocked_reason
            .unwrap_or_default()
            .contains("dependência"));
        assert!(
            runner.state.lock().unwrap().cancelled.len() == 1,
            "a sessão em execução foi cancelada"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn revisor_somente_leitura_le_o_worktree_da_etapa_anterior() {
        let db = memory_db().await;
        let d = repo("upstream");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        let impl_task = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("codex".into()),
                sandbox: Some("workspace-write".into()),
                isolation: Some("worktree".into()),
                ..input("implementa")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db, &runner, &impl_task.id, StartOptions::default(), "user")
            .await
            .unwrap();
        reconcile(&db, &runner, &p).await.unwrap();
        let worktree = get_task(&db, &impl_task.id)
            .await
            .unwrap()
            .worktree_path
            .unwrap();
        sqlx::query("UPDATE orch_tasks SET status = 'done' WHERE id = ?")
            .bind(&impl_task.id)
            .execute(&db)
            .await
            .unwrap();
        let reviewer = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("claude".into()),
                depends_on: vec![impl_task.id.clone()],
                ..input("revisa")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db, &runner, &reviewer.id, StartOptions::default(), "user")
            .await
            .unwrap();
        let started = runner.started();
        assert_eq!(started.last().unwrap().project_path, worktree);
        assert_eq!(started.last().unwrap().sandbox, "read-only");
    }

    /// Regressão da homologação real (implementa → revisa → analisa qualidade): a 3ª etapa depende só da revisão,
    /// que não tem worktree próprio, e lia o projeto principal onde o código da 1ª etapa ainda não existe.
    #[tokio::test]
    async fn terceira_etapa_somente_leitura_herda_o_worktree_da_primeira() {
        let db = memory_db().await;
        let d = repo("upstream-transitivo");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        let impl_task = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("claude".into()),
                sandbox: Some("workspace-write".into()),
                isolation: Some("worktree".into()),
                ..input("implementa")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db, &runner, &impl_task.id, StartOptions::default(), "user")
            .await
            .unwrap();
        reconcile(&db, &runner, &p).await.unwrap();
        let worktree = get_task(&db, &impl_task.id)
            .await
            .unwrap()
            .worktree_path
            .unwrap();
        sqlx::query("UPDATE orch_tasks SET status = 'done' WHERE id = ?")
            .bind(&impl_task.id)
            .execute(&db)
            .await
            .unwrap();
        let reviewer = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("codex".into()),
                depends_on: vec![impl_task.id.clone()],
                ..input("revisa")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db, &runner, &reviewer.id, StartOptions::default(), "user")
            .await
            .unwrap();
        sqlx::query("UPDATE orch_tasks SET status = 'done' WHERE id = ?")
            .bind(&reviewer.id)
            .execute(&db)
            .await
            .unwrap();
        let quality = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("claude".into()),
                depends_on: vec![reviewer.id.clone()],
                ..input("analisa qualidade")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db, &runner, &quality.id, StartOptions::default(), "user")
            .await
            .unwrap();
        let started = runner.started();
        assert_eq!(started.last().unwrap().project_path, worktree);
        assert_eq!(started.last().unwrap().sandbox, "read-only");
    }

    async fn chat_session(db: &SqlitePool, runner: &FakeRunner, project: &str) -> String {
        let id = runner
            .start(StartRequest {
                project_path: project.into(),
                agent_id: "claude".into(),
                prompt: "oi".into(),
                sandbox: "read-only".into(),
                model: None,
                approval_id: None,
            })
            .await
            .unwrap();
        sqlx::query("INSERT INTO agent_sessions (id, agent_id, project_path, cwd, status, sandbox, created_at, started_at) VALUES (?, 'claude', ?, ?, 'running', 'read-only', 't', 't')")
            .bind(&id).bind(project).bind(project).execute(db).await.unwrap();
        id
    }

    #[tokio::test]
    async fn sessao_do_chat_adotada_conclui_direto_sem_revisao_nem_memoria() {
        let db = memory_db().await;
        let runner = FakeRunner::new();
        runner.behave(
            "claude",
            Behavior::Complete {
                after: 1,
                message: "resposta final".into(),
            },
        );
        let session = chat_session(&db, &runner, "/work/chat").await;
        let task = crate::exec_link::adopt_session(&db, "/work/chat", &session, "oi")
            .await
            .unwrap();
        let report = reconcile(&db, &runner, "/work/chat").await.unwrap();
        assert_eq!(report.finished, 1);
        let done = get_task(&db, &task.id).await.unwrap();
        assert_eq!(done.status, "done");
        assert_eq!(done.result.as_deref(), Some("resposta final"));
        let kinds: Vec<String> = list_events(&db, "/work/chat", Some(&task.id), 50)
            .await
            .unwrap()
            .into_iter()
            .map(|e| e.kind)
            .collect();
        assert!(kinds.contains(&"task.done".to_string()));
        assert!(!kinds.contains(&"task.review".to_string()));
        let memories: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM orch_memory")
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(memories, 0);
    }

    #[tokio::test]
    async fn sessao_do_chat_que_falha_nao_aciona_fallback_para_outro_agente() {
        let db = memory_db().await;
        let runner = FakeRunner::new();
        runner.behave(
            "claude",
            Behavior::Fail {
                after: 1,
                error: "quebrou".into(),
            },
        );
        let session = chat_session(&db, &runner, "/work/chat").await;
        let task = crate::exec_link::adopt_session(&db, "/work/chat", &session, "oi")
            .await
            .unwrap();
        let before = runner.started().len();
        reconcile(&db, &runner, "/work/chat").await.unwrap();
        assert_eq!(get_task(&db, &task.id).await.unwrap().status, "failed");
        assert_eq!(
            runner.started().len(),
            before,
            "nenhum agente novo iniciado"
        );
    }

    #[tokio::test]
    async fn agente_dizer_que_terminou_nao_conclui_a_tarefa_so_evidencia_conclui() {
        let db = memory_db().await;
        let d = repo("evidencia");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave(
            "claude",
            Behavior::Complete {
                after: 1,
                message: "Pronto! Todos os testes passam.".into(),
            },
        );
        runner.on_complete(|cwd, agent| {
            std::fs::write(
                Path::new(cwd).join(format!("{agent}.txt")),
                "obra do agente\n",
            )
            .unwrap()
        });
        let t = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("claude".into()),
                criteria: vec![
                    CriterionInput {
                        id: None,
                        text: "build passa".into(),
                        command: Some("true".into()),
                    },
                    CriterionInput {
                        id: None,
                        text: "revisei o diff".into(),
                        command: None,
                    },
                ],
                ..input("Implementar")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        let report = reconcile(&db, &runner, &p).await.unwrap();
        assert_eq!(report.finished, 1);
        let reviewed = get_task(&db, &t.id).await.unwrap();
        assert_eq!(reviewed.status, "review", "terminar NÃO é concluir");
        assert_eq!(
            reviewed.result.as_deref(),
            Some("Pronto! Todos os testes passam.")
        );
        assert_eq!(
            reviewed.changed_files,
            ["claude.txt"],
            "arquivos alterados vêm do diff real com o checkpoint"
        );
        // memória compartilhada recebe o resultado
        let memory = list_memory(&db, &p).await.unwrap();
        assert!(memory.iter().any(|m| m.kind == "result"
            && m.content.contains("Todos os testes passam")
            && m.content.contains("claude.txt")
            && m.author == "claude"));
        // tentar concluir sem evidências falha com os motivos
        let error = complete_task(&db, &t.id, "user")
            .await
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("build passa")
                && error.contains("revisei o diff")
                && error.contains("ainda não foi verificado"),
            "{error}"
        );
        // critério por comando: só a Cactos pode atender (executando), não o usuário "marcando"
        let crit = &reviewed.criteria;
        assert!(approve_criterion(&db, &t.id, &crit[0].id, true, "")
            .await
            .unwrap_err()
            .to_string()
            .contains("verificado por comando"));
        let verified = verify_criterion(&db, &t.id, &crit[0].id).await.unwrap();
        let evidence = verified.criteria[0].evidence.clone().unwrap();
        assert_eq!(
            (
                verified.criteria[0].state.as_str(),
                evidence.by.as_str(),
                evidence.exit_code
            ),
            ("met", "cactos", Some(0))
        );
        assert!(
            complete_task(&db, &t.id, "user").await.is_err(),
            "falta o critério manual"
        );
        approve_criterion(&db, &t.id, &crit[1].id, true, "diff ok")
            .await
            .unwrap();
        let done = complete_task(&db, &t.id, "user").await.unwrap();
        assert_eq!(done.status, "done");
        let kinds: Vec<String> = list_events(&db, &p, Some(&t.id), 50)
            .await
            .unwrap()
            .into_iter()
            .map(|e| e.kind)
            .collect();
        for expected in [
            "task.created",
            "context.sent",
            "task.running",
            "files.changed",
            "task.review",
            "criterion.met",
            "task.done",
        ] {
            assert!(
                kinds.contains(&expected.to_string()),
                "falta o evento {expected}: {kinds:?}"
            );
        }
        cleanup(&d);
    }

    #[tokio::test]
    async fn verificacao_por_comando_registra_falha_recusa_destrutivos_e_nao_usa_shell() {
        let db = memory_db().await;
        let d = repo("verifica");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        let criteria = vec![
            CriterionInput {
                id: None,
                text: "falha".into(),
                command: Some("false".into()),
            },
            CriterionInput {
                id: None,
                text: "lista arquivos".into(),
                command: Some("ls src".into()),
            },
            CriterionInput {
                id: None,
                text: "destrutivo".into(),
                command: Some("rm -rf src".into()),
            },
            CriterionInput {
                id: None,
                text: "inexistente".into(),
                command: Some("programa-que-nao-existe-xyz".into()),
            },
        ];
        let t = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("claude".into()),
                criteria,
                ..input("Verificar")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        reconcile(&db, &runner, &p).await.unwrap();
        let t = get_task(&db, &t.id).await.unwrap();
        let failed = verify_criterion(&db, &t.id, &t.criteria[0].id)
            .await
            .unwrap();
        assert_eq!(
            (
                failed.criteria[0].state.as_str(),
                failed.criteria[0].evidence.as_ref().unwrap().exit_code
            ),
            ("failed", Some(1))
        );
        let listed = verify_criterion(&db, &t.id, &t.criteria[1].id)
            .await
            .unwrap();
        assert!(
            listed.criteria[1]
                .evidence
                .as_ref()
                .unwrap()
                .detail
                .contains("lib.rs"),
            "a evidência traz a saída real do comando"
        );
        assert!(verify_criterion(&db, &t.id, &t.criteria[2].id)
            .await
            .unwrap_err()
            .to_string()
            .contains("não é permitido como verificação"));
        assert!(
            d.join("src/lib.rs").exists(),
            "o comando destrutivo NUNCA rodou"
        );
        let missing = verify_criterion(&db, &t.id, &t.criteria[3].id)
            .await
            .unwrap();
        assert_eq!(missing.criteria[3].state, "failed");
        assert!(missing.criteria[3]
            .evidence
            .as_ref()
            .unwrap()
            .detail
            .contains("não pôde ser executado"));
        assert!(verify_criterion(&db, &t.id, "inexistente").await.is_err());
        assert!(complete_task(&db, &t.id, "user")
            .await
            .unwrap_err()
            .to_string()
            .contains("falhou"));
        for program in [
            "sudo",
            "mv",
            "dd",
            "chmod",
            "pkill",
            "mkfs.ext4",
            "/bin/rm",
            "RM",
        ] {
            assert!(command_policy(&[program.to_string()]).is_err(), "{program}");
        }
        assert!(command_policy(&["npm".into(), "test".into()]).is_ok());
        cleanup(&d);
    }

    #[tokio::test]
    async fn dependencias_encadeiam_com_contexto_das_anteriores_e_falha_bloqueia_as_seguintes() {
        let db = memory_db().await;
        let d = repo("dependencias");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave(
            "codex",
            Behavior::Complete {
                after: 1,
                message: "API pronta em /pay (contrato v2)".into(),
            },
        );
        set_settings(
            &db,
            &p,
            OrchSettings {
                auto_dispatch: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
        save_memory(
            &db,
            &p,
            MemoryInput {
                key: None,
                kind: "convention".into(),
                title: "Estilo".into(),
                content: "usar TypeScript estrito".into(),
                tags: vec![],
                task_id: None,
                pinned: false,
            },
            "user",
        )
        .await
        .unwrap();
        let a = task(&db, &p, "Criar API", "codex").await;
        let b = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("claude".into()),
                depends_on: vec![a.id.clone()],
                description: "consumir a API".into(),
                ..input("Criar tela")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        let c = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("gemini".into()),
                depends_on: vec![b.id.clone()],
                ..input("Testar tudo")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        assert!(
            start_task(&db, &runner, &b.id, StartOptions::default(), "user")
                .await
                .unwrap_err()
                .to_string()
                .contains("aguardando dependências: “Criar API”")
        );
        // tick 1: só A é despachada (B e C esperam)
        assert_eq!(reconcile(&db, &runner, &p).await.unwrap().dispatched, 1);
        assert_eq!(
            (
                status(&db, &a.id).await.as_str(),
                status(&db, &b.id).await.as_str()
            ),
            ("running", "planned")
        );
        // tick 2: A termina (→ revisão, ainda não é "done", então B continua esperando)
        reconcile(&db, &runner, &p).await.unwrap();
        assert_eq!(
            (
                status(&db, &a.id).await.as_str(),
                status(&db, &b.id).await.as_str()
            ),
            ("review", "planned")
        );
        approve_criterion(
            &db,
            &a.id,
            &get_task(&db, &a.id).await.unwrap().criteria[0].id,
            true,
            "",
        )
        .await
        .unwrap();
        complete_task(&db, &a.id, "user").await.unwrap();
        // tick 3: B é despachada e recebe só o necessário: convenção + resultado de A (não o histórico inteiro)
        assert_eq!(reconcile(&db, &runner, &p).await.unwrap().dispatched, 1);
        let prompt = runner
            .started()
            .iter()
            .find(|r| r.agent_id == "claude")
            .unwrap()
            .prompt
            .clone();
        for expected in [
            "consumir a API",
            "usar TypeScript estrito",
            "### Criar API",
            "API pronta em /pay (contrato v2)",
        ] {
            assert!(prompt.contains(expected), "falta {expected}\n{prompt}");
        }
        assert!(
            !prompt.contains("Testar tudo"),
            "nada de tarefas não relacionadas"
        );
        let sent = list_events(&db, &p, Some(&b.id), 20)
            .await
            .unwrap()
            .into_iter()
            .find(|e| e.kind == "context.sent")
            .unwrap();
        assert_eq!(sent.data["upstream"][0], "Criar API");
        assert!(!sent.data["memoryIncluded"].as_array().unwrap().is_empty());
        // B falha → C (que depende dela) fica bloqueada com o motivo; replanejar B desbloqueia
        runner.behave(
            "claude",
            Behavior::Fail {
                after: 1,
                error: "erro de compilação".into(),
            },
        );
        let b_session = get_task(&db, &b.id).await.unwrap().session_id.unwrap();
        runner
            .state
            .lock()
            .unwrap()
            .sessions
            .get_mut(&b_session)
            .unwrap()
            .0 = Behavior::Fail {
            after: 1,
            error: "erro de compilação".into(),
        };
        let report = reconcile(&db, &runner, &p).await.unwrap();
        assert_eq!((report.failed, report.blocked), (1, 1));
        let blocked = get_task(&db, &c.id).await.unwrap();
        assert_eq!(blocked.status, "blocked");
        assert!(blocked
            .blocked_reason
            .unwrap()
            .contains("“Criar tela” (failed)"));
        assert_eq!(
            get_task(&db, &b.id).await.unwrap().error.as_deref(),
            Some("erro de compilação")
        );
        transition(
            &db,
            &b.id,
            "planned",
            "user",
            "replanejada",
            RuntimeUpdate::default(),
        )
        .await
        .unwrap();
        runner.behave("claude", Behavior::Hang);
        let report = reconcile(&db, &runner, &p).await.unwrap();
        assert!(
            report.unblocked >= 1,
            "C volta a planejada quando B volta a ser possível"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn execucao_simultanea_sem_limite_de_tres_respeita_limites_globais_e_por_agente() {
        let db = memory_db().await;
        let d = repo("simultaneo");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        for agent in ["claude", "codex", "gemini", "grok", "meu-agente"] {
            runner.behave(agent, Behavior::Hang);
        }
        runner
            .agents
            .lock()
            .unwrap()
            .push(describe_agent("copilot", "Copilot", true, None));
        runner.behave("copilot", Behavior::Hang);
        set_settings(
            &db,
            &p,
            OrchSettings {
                max_concurrent: 5,
                max_per_agent: 1,
                auto_dispatch: true,
                auto_assign: false,
                auto_fallback: false,
            },
        )
        .await
        .unwrap();
        let mut ids = Vec::new();
        for (i, agent) in ["claude", "codex", "gemini", "grok", "copilot", "claude"]
            .iter()
            .enumerate()
        {
            ids.push(task(&db, &p, &format!("T{i}"), agent).await.id);
        }
        let report = reconcile(&db, &runner, &p).await.unwrap();
        assert_eq!(report.dispatched, 5, "cinco agentes diferentes em paralelo (não há teto de três); a sexta é do mesmo agente da primeira");
        assert_eq!(
            status(&db, &ids[5]).await,
            "planned",
            "limite de 1 sessão por agente"
        );
        let running: Vec<String> = list_tasks(&db, &p)
            .await
            .unwrap()
            .into_iter()
            .filter(|t| t.status == "running")
            .filter_map(|t| t.assignee)
            .collect();
        assert_eq!(running.len(), 5);
        // limite global menor impede novos inícios
        set_settings(
            &db,
            &p,
            OrchSettings {
                max_concurrent: 2,
                max_per_agent: 3,
                auto_dispatch: false,
                auto_assign: false,
                auto_fallback: false,
            },
        )
        .await
        .unwrap();
        let sexta = start_task(&db, &runner, &ids[5], StartOptions::default(), "user")
            .await
            .unwrap_err()
            .to_string();
        assert!(
            sexta.contains("limite de 2 execuções simultâneas"),
            "{sexta}"
        );
        // mesmo agente pode rodar várias sessões quando o limite permite
        let (db2, runner2) = (memory_db().await, FakeRunner::new());
        runner2.behave("claude", Behavior::Hang);
        set_settings(
            &db2,
            &p,
            OrchSettings {
                max_concurrent: 8,
                max_per_agent: 3,
                auto_dispatch: true,
                auto_assign: false,
                auto_fallback: false,
            },
        )
        .await
        .unwrap();
        for i in 0..4 {
            task(&db2, &p, &format!("C{i}"), "claude").await;
        }
        assert_eq!(
            reconcile(&db2, &runner2, &p).await.unwrap().dispatched,
            3,
            "várias sessões do mesmo agente, até o limite"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn terminar_libera_vaga_e_o_despacho_automatico_continua_ate_acabar() {
        let db = memory_db().await;
        let d = repo("fila");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave(
            "codex",
            Behavior::Complete {
                after: 1,
                message: "ok".into(),
            },
        );
        set_settings(
            &db,
            &p,
            OrchSettings {
                max_concurrent: 2,
                max_per_agent: 2,
                auto_dispatch: true,
                auto_assign: false,
                auto_fallback: false,
            },
        )
        .await
        .unwrap();
        let ids: Vec<String> = {
            let mut v = Vec::new();
            for i in 0..5 {
                v.push(task(&db, &p, &format!("F{i}"), "codex").await.id);
            }
            v
        };
        let mut ticks = 0;
        loop {
            reconcile(&db, &runner, &p).await.unwrap();
            ticks += 1;
            let running = list_tasks(&db, &p)
                .await
                .unwrap()
                .iter()
                .filter(|t| t.status == "running")
                .count();
            assert!(running <= 2, "nunca passa do limite");
            if list_tasks(&db, &p)
                .await
                .unwrap()
                .iter()
                .all(|t| t.status == "review")
                || ticks > 20
            {
                break;
            }
        }
        for id in &ids {
            assert_eq!(status(&db, id).await, "review", "todas chegaram a revisão");
        }
        cleanup(&d);
    }

    #[tokio::test]
    async fn cancelar_para_a_sessao_e_nao_ressuscita_no_proximo_ciclo() {
        let db = memory_db().await;
        let d = repo("cancelar");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave("claude", Behavior::Hang);
        let t = task(&db, &p, "Longa", "claude").await;
        let started = start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        let cancelled = cancel_task(&db, &runner, &t.id, "user").await.unwrap();
        assert_eq!(cancelled.status, "cancelled");
        assert_eq!(
            runner.state.lock().unwrap().cancelled,
            vec![started.session_id.clone().unwrap()]
        );
        reconcile(&db, &runner, &p).await.unwrap();
        assert_eq!(status(&db, &t.id).await, "cancelled");
        // cancelar uma tarefa planejada (sem sessão) também funciona; concluída não
        let planned = task(&db, &p, "Planejada", "claude").await;
        assert_eq!(
            cancel_task(&db, &runner, &planned.id, "user")
                .await
                .unwrap()
                .status,
            "cancelled"
        );
        assert_eq!(
            runner.state.lock().unwrap().cancelled.len(),
            1,
            "sem sessão não há o que parar"
        );
        assert!(
            cancel_task(&db, &runner, &planned.id, "user")
                .await
                .is_err(),
            "já cancelada"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn falha_do_agente_vira_tarefa_falhou_com_motivo_e_pode_ser_retomada() {
        let db = memory_db().await;
        let d = repo("falha");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave(
            "codex",
            Behavior::Fail {
                after: 1,
                error: "limite de uso do provedor".into(),
            },
        );
        let t = task(&db, &p, "Instável", "codex").await;
        start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        assert_eq!(reconcile(&db, &runner, &p).await.unwrap().failed, 1);
        let failed = get_task(&db, &t.id).await.unwrap();
        assert_eq!(
            (failed.status.as_str(), failed.error.as_deref()),
            ("failed", Some("limite de uso do provedor"))
        );
        // retomar a MESMA sessão (capacidade resume) em vez de abrir outra
        let resumed = start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        assert_eq!(
            (
                resumed.status.as_str(),
                resumed.attempts,
                resumed.session_id
            ),
            ("running", 2, failed.session_id.clone())
        );
        assert_eq!(runner.state.lock().unwrap().resumed.len(), 1);
        assert!(resumed.error.is_none());
        reconcile(&db, &runner, &p).await.unwrap();
        assert_eq!(status(&db, &t.id).await, "review");
        // erro ao iniciar não deixa a tarefa "em execução" fantasma
        runner.behave("claude", Behavior::StartError("CLI não encontrada".into()));
        let x = task(&db, &p, "X", "claude").await;
        assert!(
            start_task(&db, &runner, &x.id, StartOptions::default(), "user")
                .await
                .unwrap_err()
                .to_string()
                .contains("CLI não encontrada")
        );
        let x = get_task(&db, &x.id).await.unwrap();
        assert_eq!(
            (x.status.as_str(), x.error.as_deref()),
            ("planned", Some("CLI não encontrada"))
        );
        assert!(list_events(&db, &p, Some(&x.id), 5)
            .await
            .unwrap()
            .iter()
            .any(|e| e.kind == "task.start_failed"));
        cleanup(&d);
    }

    #[tokio::test]
    async fn escrita_exige_aprovacao_a_tarefa_bloqueia_e_so_roda_depois_de_aprovada() {
        let db = memory_db().await;
        let d = repo("aprovacao");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave("claude", Behavior::NeedsApproval);
        let t = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("claude".into()),
                sandbox: Some("workspace-write".into()),
                ..input("Editar")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        let blocked = start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        assert_eq!(
            (
                blocked.status.as_str(),
                blocked.approval_id.as_deref(),
                blocked.blocked_reason.as_deref()
            ),
            (
                "blocked",
                Some("approval-1"),
                Some("aguardando aprovação de escrita")
            )
        );
        assert!(runner.started().is_empty(), "nada roda sem a aprovação");
        // o bloqueio por aprovação NÃO é confundido com bloqueio por dependência
        assert!(dependency_block_changes(&list_tasks(&db, &p).await.unwrap()).is_empty());
        let running = start_task(
            &db,
            &runner,
            &t.id,
            StartOptions {
                approval_id: Some("approval-1".into()),
                ..Default::default()
            },
            "user",
        )
        .await
        .unwrap();
        assert_eq!(running.status, "running");
        assert_eq!(
            runner.started()[0].approval_id.as_deref(),
            Some("approval-1")
        );
        assert_eq!(runner.started()[0].sandbox, "workspace-write");
        cleanup(&d);
    }

    #[tokio::test]
    async fn sobreposicao_de_arquivos_na_mesma_arvore_e_recusada_a_menos_que_isolada_ou_confirmada()
    {
        let db = memory_db().await;
        let d = repo("sobreposicao");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave("claude", Behavior::Hang);
        runner.behave("codex", Behavior::Hang);
        let mk = |title: &str, agent: &str, files: &[&str], isolation: &str| TaskInput {
            assignee: Some(agent.into()),
            files: files.iter().map(|f| f.to_string()).collect(),
            isolation: Some(isolation.into()),
            ..input(title)
        };
        let a = create_task(
            &db,
            &p,
            mk("A", "claude", &["src/"], "none"),
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        let b = create_task(
            &db,
            &p,
            mk("B", "codex", &["src/lib.rs"], "none"),
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        let c = create_task(
            &db,
            &p,
            mk("C", "codex", &["docs/"], "none"),
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db, &runner, &a.id, StartOptions::default(), "user")
            .await
            .unwrap();
        let refused = start_task(&db, &runner, &b.id, StartOptions::default(), "user")
            .await
            .unwrap_err()
            .to_string();
        assert!(
            refused.contains("reivindicam os mesmos arquivos")
                && refused.contains("“A” (src/lib.rs)")
                && refused.contains("worktree"),
            "{refused}"
        );
        assert_eq!(status(&db, &b.id).await, "planned");
        assert!(
            list_events(&db, &p, Some(&b.id), 10)
                .await
                .unwrap()
                .iter()
                .any(|e| e.kind == "conflict.risk"),
            "o risco fica registrado"
        );
        start_task(&db, &runner, &c.id, StartOptions::default(), "user")
            .await
            .unwrap(); // arquivos diferentes: livre
        let forced = start_task(
            &db,
            &runner,
            &b.id,
            StartOptions {
                force_overlap: true,
                ..Default::default()
            },
            "user",
        )
        .await
        .unwrap();
        assert_eq!(forced.status, "running", "o usuário assume o risco");
        let (db2, runner2) = (memory_db().await, FakeRunner::new());
        runner2.behave("claude", Behavior::Hang);
        runner2.behave("codex", Behavior::Hang);
        let a2 = create_task(
            &db2,
            &p,
            mk("A", "claude", &["src/"], "none"),
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        let b2 = create_task(
            &db2,
            &p,
            mk("B", "codex", &["src/lib.rs"], "worktree"),
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        start_task(&db2, &runner2, &a2.id, StartOptions::default(), "user")
            .await
            .unwrap();
        let isolated = start_task(&db2, &runner2, &b2.id, StartOptions::default(), "user")
            .await
            .unwrap();
        assert_eq!(
            isolated.status, "running",
            "isolada em worktree não disputa a árvore"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn worktree_isola_o_trabalho_integra_com_checkpoint_recusa_conflito_e_arvore_suja() {
        let db = memory_db().await;
        let d = repo("worktree");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave(
            "claude",
            Behavior::Complete {
                after: 1,
                message: "editei a.txt".into(),
            },
        );
        runner.behave(
            "codex",
            Behavior::Complete {
                after: 1,
                message: "também editei a.txt".into(),
            },
        );
        runner.on_complete(|cwd, agent| {
            std::fs::write(
                Path::new(cwd).join("a.txt"),
                format!("linha 1 ({agent})\nlinha 2\n"),
            )
            .unwrap()
        });
        let mk = |title: &str, agent: &str| TaskInput {
            assignee: Some(agent.into()),
            isolation: Some("worktree".into()),
            sandbox: Some("workspace-write".into()),
            files: vec!["a.txt".into()],
            ..input(title)
        };
        let a = create_task(&db, &p, mk("Mudança A", "claude"), "task", None, "user")
            .await
            .unwrap();
        let b = create_task(&db, &p, mk("Mudança B", "codex"), "task", None, "user")
            .await
            .unwrap();
        let started_a = start_task(&db, &runner, &a.id, StartOptions::default(), "user")
            .await
            .unwrap();
        start_task(&db, &runner, &b.id, StartOptions::default(), "user")
            .await
            .unwrap(); // worktree isola: ambas rodam
        let (wa, branch_a) = (
            started_a.worktree_path.clone().unwrap(),
            started_a.branch.clone().unwrap(),
        );
        assert!(
            Path::new(&wa).join("a.txt").exists() && wa != p && branch_a.starts_with("cactos/")
        );
        assert_eq!(
            runner.started()[0].project_path,
            wa,
            "o agente roda DENTRO do worktree"
        );
        assert!(runner.started()[0].prompt.contains("worktree Git isolado"));
        reconcile(&db, &runner, &p).await.unwrap();
        let a = get_task(&db, &a.id).await.unwrap();
        assert_eq!(
            (
                a.status.as_str(),
                a.changed_files.clone(),
                a.conflicts.is_empty()
            ),
            ("review", vec!["a.txt".to_string()], true)
        );
        assert_eq!(
            std::fs::read_to_string(d.join("a.txt")).unwrap(),
            "linha 1\nlinha 2\n",
            "o diretório principal continua intacto"
        );
        assert_eq!(
            sh(&d, &["log", "--oneline", &branch_a]).lines().count(),
            2,
            "o trabalho foi commitado SÓ na branch isolada"
        );
        // árvore principal suja: integrar é recusado e nada é alterado
        std::fs::write(d.join("rascunho.txt"), "meu rascunho\n").unwrap();
        assert!(integrate_task(&db, &a.id)
            .await
            .unwrap_err()
            .to_string()
            .contains("mudanças não commitadas"));
        std::fs::remove_file(d.join("rascunho.txt")).unwrap();
        let head_before = sh(&d, &["rev-parse", "HEAD"]);
        let integrated = integrate_task(&db, &a.id).await.unwrap();
        assert!(integrated.conflicts.is_empty());
        assert_eq!(
            std::fs::read_to_string(d.join("a.txt")).unwrap(),
            "linha 1 (claude)\nlinha 2\n"
        );
        assert_ne!(sh(&d, &["rev-parse", "HEAD"]), head_before);
        assert!(sh(&d, &["log", "-1", "--format=%s"]).starts_with("Integra tarefa: Mudança A"));
        assert!(
            !checkpoints::list(&p).unwrap().is_empty(),
            "checkpoint antes de integrar"
        );
        // B mexeu na mesma linha: agora a integração teria conflito, é recusada e NADA muda
        reconcile(&db, &runner, &p).await.unwrap();
        let b = get_task(&db, &b.id).await.unwrap();
        assert_eq!(b.status, "review");
        let before = (
            sh(&d, &["rev-parse", "HEAD"]),
            sh(&d, &["status", "--porcelain"]),
        );
        let error = integrate_task(&db, &b.id).await.unwrap_err().to_string();
        assert!(
            error.contains("conflitos em: a.txt") && error.contains("Nada foi alterado"),
            "{error}"
        );
        assert_eq!(
            (
                sh(&d, &["rev-parse", "HEAD"]),
                sh(&d, &["status", "--porcelain"])
            ),
            before
        );
        assert_eq!(get_task(&db, &b.id).await.unwrap().conflicts, ["a.txt"]);
        assert!(
            complete_task(&db, &b.id, "user")
                .await
                .unwrap_err()
                .to_string()
                .contains("conflitos de merge"),
            "com conflito não pode concluir"
        );
        // remover o worktree (destrutivo) só do que a orquestração criou
        let wb = get_task(&db, &b.id).await.unwrap().worktree_path.unwrap();
        let removed = remove_worktree(&db, &b.id, true).await.unwrap();
        assert!(removed.worktree_path.is_none() && !Path::new(&wb).exists());
        assert!(
            sh(&d, &["branch", "--list", "cactos/*"]).lines().count() <= 1,
            "a branch de B foi apagada"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn worktree_exige_commit_e_nao_toca_em_diretorio_existente() {
        let d = std::fs::canonicalize(std::env::temp_dir())
            .unwrap()
            .join(format!("cactos-orch-vazio-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&d).unwrap();
        sh(&d, &["init", "-q", "-b", "main"]);
        assert!(create_task_worktree(&d.display().to_string(), "task-abc")
            .unwrap_err()
            .to_string()
            .contains("ao menos um commit"));
        std::fs::remove_dir_all(&d).ok();
        let r = repo("wt-existe");
        let sibling = r.parent().unwrap().join(format!(
            "{}-cactos-abc",
            r.file_name().unwrap().to_str().unwrap()
        ));
        std::fs::create_dir_all(&sibling).unwrap();
        assert!(create_task_worktree(&r.display().to_string(), "task-abc")
            .unwrap_err()
            .to_string()
            .contains("já existe"));
        std::fs::remove_dir_all(&sibling).ok();
        cleanup(&r);
    }

    #[tokio::test]
    async fn revisao_e_pedida_a_um_agente_escolhido_somente_leitura_no_worktree_da_tarefa() {
        let db = memory_db().await;
        let d = repo("revisao");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.on_complete(|cwd, agent| {
            if agent == "claude" {
                std::fs::write(Path::new(cwd).join("novo.txt"), "x").unwrap();
            }
        });
        let t = create_task(
            &db,
            &p,
            TaskInput {
                assignee: Some("claude".into()),
                isolation: Some("worktree".into()),
                sandbox: Some("workspace-write".into()),
                ..input("Implementar")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        assert!(request_review(&db, &t.id, "codex", "user")
            .await
            .unwrap_err()
            .to_string()
            .contains("só tarefas em revisão"));
        start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        reconcile(&db, &runner, &p).await.unwrap();
        let review = request_review(&db, &t.id, "gemini", "user").await.unwrap();
        assert_eq!(
            (
                review.kind.as_str(),
                review.assignee.as_deref(),
                review.sandbox.as_str(),
                review.review_of.as_deref()
            ),
            ("review", Some("gemini"), "read-only", Some(t.id.as_str())),
            "o revisor foi ESCOLHIDO pelo usuário (aqui, outro fornecedor)"
        );
        assert!(
            review.description.contains("NÃO modifique arquivos")
                && review.description.contains("novo.txt")
        );
        assert!(request_review(&db, &review.id, "codex", "user")
            .await
            .unwrap_err()
            .to_string()
            .contains("uma revisão não pode ser revisada"));
        let started = start_task(&db, &runner, &review.id, StartOptions::default(), "user")
            .await
            .unwrap();
        assert_eq!(started.status, "running");
        let request = runner
            .started()
            .into_iter()
            .find(|r| r.agent_id == "gemini")
            .unwrap();
        assert_eq!(
            request.project_path,
            get_task(&db, &t.id).await.unwrap().worktree_path.unwrap(),
            "o revisor lê o worktree da tarefa revisada"
        );
        assert!(
            request.prompt.contains("### Implementar") && request.prompt.contains("feito"),
            "recebe o resultado do trabalho revisado"
        );
        assert_eq!(request.sandbox, "read-only");
        reconcile(&db, &runner, &p).await.unwrap();
        assert_eq!(
            status(&db, &t.id).await,
            "review",
            "a revisão não altera sozinha o status da tarefa original"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn mensagens_entre_tarefas_sao_entregues_uma_vez_no_proximo_inicio() {
        let db = memory_db().await;
        let d = repo("mensagens");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave(
            "claude",
            Behavior::Complete {
                after: 1,
                message: "ok".into(),
            },
        );
        let t = task(&db, &p, "Receptora", "claude").await;
        send_message(
            &db,
            &t.id,
            "supervisor",
            "O backend mudou o contrato de /pay",
        )
        .await
        .unwrap();
        assert!(send_message(&db, &t.id, "supervisor", "  ").await.is_err());
        assert!(send_message(&db, &t.id, "supervisor", &"x".repeat(2001))
            .await
            .is_err());
        start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        assert!(runner.started()[0]
            .prompt
            .contains("supervisor: O backend mudou o contrato de /pay"));
        reconcile(&db, &runner, &p).await.unwrap();
        transition(
            &db,
            &t.id,
            "planned",
            "user",
            "de novo",
            RuntimeUpdate::default(),
        )
        .await
        .unwrap();
        start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        assert!(
            !runner.started()[1].prompt.contains("O backend mudou"),
            "a mensagem já entregue não se repete"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn recuperacao_apos_reinicio_sessao_perdida_ou_interrompida_vira_falha_com_motivo() {
        let db = memory_db().await;
        let d = repo("recuperacao");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave("claude", Behavior::Hang);
        let a = task(&db, &p, "A", "claude").await;
        let b = task(&db, &p, "B", "codex").await;
        let a = start_task(&db, &runner, &a.id, StartOptions::default(), "user")
            .await
            .unwrap();
        start_task(&db, &runner, &b.id, StartOptions::default(), "user")
            .await
            .unwrap();
        // "reiniciar o app": novo runner sem nenhuma sessão em memória
        let after_restart = FakeRunner::new();
        let report = reconcile(&db, &after_restart, &p).await.unwrap();
        assert_eq!(report.failed, 2);
        let a = get_task(&db, &a.id).await.unwrap();
        assert_eq!(a.status, "failed");
        assert!(a.error.unwrap().contains("não foi encontrada"));
        assert!(
            a.session_id.is_some(),
            "a sessão fica registrada para tentar retomar"
        );
        // sessão que existe no banco mas cujo processo sumiu
        let c = task(&db, &p, "C", "claude").await;
        let c = start_task(&db, &runner, &c.id, StartOptions::default(), "user")
            .await
            .unwrap();
        struct Interrupted(FakeRunner);
        impl AgentRunner for Interrupted {
            async fn agents(&self) -> Vec<AgentDescriptor> {
                self.0.agents().await
            }
            async fn start(&self, r: StartRequest) -> Result<String, RunnerError> {
                self.0.start(r).await
            }
            async fn resume(&self, s: &str, r: StartRequest) -> Result<String, RunnerError> {
                self.0.resume(s, r).await
            }
            async fn session(&self, _: &str) -> Result<Option<SessionInfo>, AppError> {
                Ok(Some(SessionInfo {
                    status: "interrupted".into(),
                    final_message: None,
                    error: None,
                }))
            }
            async fn cancel(&self, p: &str, s: &str) -> Result<(), AppError> {
                self.0.cancel(p, s).await
            }
        }
        reconcile(&db, &Interrupted(runner.clone()), &p)
            .await
            .unwrap();
        let c = get_task(&db, &c.id).await.unwrap();
        assert_eq!(c.status, "failed");
        assert!(c.error.unwrap().contains("interrompida"));
        cleanup(&d);
    }

    #[tokio::test]
    async fn supervisor_planeja_com_agente_escolhido_valida_o_rascunho_e_so_cria_tarefas_apos_revisao(
    ) {
        let db = memory_db().await;
        let d = repo("plano");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        let json = r#"```json
{"tasks":[
 {"key":"api","title":"Criar API","description":"endpoints","files":["src/api/"],"criteria":[{"text":"testes","command":"npm test"}],"priority":"high","sandbox":"workspace-write","roleHint":"backend"},
 {"key":"ui","title":"Criar tela","dependsOn":["api"],"criteria":[{"text":"build","command":"npm run build; rm -rf /"}]},
 {"key":"qa","title":"Testes e2e","dependsOn":["api","ui"]}]}
```"#;
        runner.behave(
            "gemini",
            Behavior::Complete {
                after: 2,
                message: json.into(),
            },
        );
        assert!(
            start_plan(&db, &runner, &p, "Construir o checkout", "meu-agente")
                .await
                .unwrap_err()
                .to_string()
                .contains("não pode planejar")
        );
        assert!(start_plan(&db, &runner, &p, "   ", "gemini").await.is_err());
        let plan = start_plan(&db, &runner, &p, "Construir o checkout", "gemini")
            .await
            .unwrap();
        assert_eq!(
            (plan.status.as_str(), plan.session_id.as_deref()),
            ("running", Some("sess-1"))
        );
        let request = &runner.started()[0];
        assert_eq!(
            (request.sandbox.as_str(), request.agent_id.as_str()),
            ("read-only", "gemini"),
            "o planejador só LÊ o projeto"
        );
        assert!(
            request.prompt.contains("OBJETIVO:\nConstruir o checkout")
                && request.prompt.contains("Responda APENAS com um JSON")
        );
        assert!(
            !poll_plan(&db, &runner, &plan.id).await.unwrap(),
            "ainda rodando"
        );
        assert!(poll_plan(&db, &runner, &plan.id).await.unwrap());
        let ready = get_plan(&db, &plan.id).await.unwrap();
        assert_eq!(ready.status, "ready");
        let draft = ready.draft.unwrap();
        assert_eq!(draft.tasks.len(), 3);
        assert!(
            draft
                .warnings
                .iter()
                .any(|w| w.contains("comando de verificação descartado")),
            "comando perigoso do plano foi descartado"
        );
        assert!(
            list_tasks(&db, &p).await.unwrap().is_empty(),
            "o plano é só um RASCUNHO: nenhuma tarefa foi criada"
        );
        // o usuário revisa: escolhe QUEM executa cada uma (nenhum agente tem função fixa) e aceita
        let commit = |t: &PlanTask, assignee: &str| PlanTaskCommit {
            key: t.key.clone(),
            title: t.title.clone(),
            description: t.description.clone(),
            depends_on: t.depends_on.clone(),
            files: t.files.clone(),
            criteria: t
                .criteria
                .iter()
                .map(|c| CriterionInput {
                    id: None,
                    text: c.text.clone(),
                    command: c.command.clone(),
                })
                .collect(),
            priority: Some(t.priority.clone()),
            sandbox: Some(t.sandbox.clone()),
            isolation: None,
            assignee: Some(assignee.to_string()).filter(|a: &String| !a.is_empty()),
        };
        let created = commit_plan(
            &db,
            &plan.id,
            vec![
                commit(&draft.tasks[2], "claude"),
                commit(&draft.tasks[0], "gemini"),
                commit(&draft.tasks[1], ""),
            ],
        )
        .await
        .unwrap();
        assert_eq!(created.len(), 3);
        let by_title = |title: &str| created.iter().find(|t| t.title == title).unwrap();
        assert_eq!(by_title("Criar API").depends_on, Vec::<String>::new());
        assert_eq!(
            by_title("Criar tela").depends_on,
            [by_title("Criar API").id.clone()]
        );
        assert_eq!(by_title("Testes e2e").depends_on.len(), 2);
        assert_eq!(
            (
                by_title("Criar tela").status.as_str(),
                by_title("Criar API").status.as_str()
            ),
            ("pending", "planned"),
            "sem responsável fica pendente"
        );
        assert!(created.iter().all(|t| t.created_by == "supervisor"));
        assert_eq!(
            by_title("Criar API").assignee.as_deref(),
            Some("gemini"),
            "o planejador não escolhe quem executa: a decisão foi do usuário"
        );
        assert_eq!(get_plan(&db, &plan.id).await.unwrap().status, "accepted");
        assert!(
            commit_plan(&db, &plan.id, vec![commit(&draft.tasks[0], "claude")])
                .await
                .is_err(),
            "um plano só vira tarefas uma vez"
        );
        cleanup(&d);
    }

    #[tokio::test]
    async fn plano_invalido_ou_sessao_do_planejador_com_falha_nao_cria_nada() {
        let db = memory_db().await;
        let d = repo("plano-ruim");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave(
            "claude",
            Behavior::Complete {
                after: 1,
                message: "Claro! Vou começar pelo backend...".into(),
            },
        );
        let sem_json = start_plan(&db, &runner, &p, "x", "claude").await.unwrap();
        poll_plan(&db, &runner, &sem_json.id).await.unwrap();
        let sem_json = get_plan(&db, &sem_json.id).await.unwrap();
        assert_eq!(sem_json.status, "failed");
        assert!(sem_json
            .error
            .unwrap()
            .contains("plano inválido: o planejador não devolveu JSON"));
        runner.behave("codex", Behavior::Complete { after: 1, message: r#"{"tasks":[{"key":"a","title":"A","dependsOn":["b"]},{"key":"b","title":"B","dependsOn":["a"]}]}"#.into() });
        let ciclo = start_plan(&db, &runner, &p, "x", "codex").await.unwrap();
        poll_plan(&db, &runner, &ciclo.id).await.unwrap();
        assert!(get_plan(&db, &ciclo.id)
            .await
            .unwrap()
            .error
            .unwrap()
            .contains("dependência circular"));
        runner.behave(
            "gemini",
            Behavior::Fail {
                after: 1,
                error: "sem cota".into(),
            },
        );
        let falha = start_plan(&db, &runner, &p, "x", "gemini").await.unwrap();
        poll_plan(&db, &runner, &falha.id).await.unwrap();
        assert_eq!(
            get_plan(&db, &falha.id).await.unwrap().error.as_deref(),
            Some("sem cota")
        );
        runner.behave("grok", Behavior::StartError("CLI ausente".into()));
        let nao_iniciou = start_plan(&db, &runner, &p, "x", "grok").await.unwrap();
        assert_eq!(
            (nao_iniciou.status.as_str(), nao_iniciou.error.as_deref()),
            ("failed", Some("CLI ausente"))
        );
        assert!(
            !poll_plan(&db, &runner, &nao_iniciou.id).await.unwrap(),
            "plano já encerrado não é reprocessado"
        );
        assert!(list_tasks(&db, &p).await.unwrap().is_empty());
        // commit com dependência inválida / ciclo é recusado mesmo vindo da interface
        runner.behave(
            "claude",
            Behavior::Complete {
                after: 1,
                message: r#"{"tasks":[{"key":"a","title":"A"}]}"#.into(),
            },
        );
        let ok = start_plan(&db, &runner, &p, "x", "claude").await.unwrap();
        poll_plan(&db, &runner, &ok.id).await.unwrap();
        let item = |key: &str, deps: &[&str]| PlanTaskCommit {
            key: key.into(),
            title: key.into(),
            description: String::new(),
            depends_on: deps.iter().map(|d| d.to_string()).collect(),
            files: vec![],
            criteria: vec![],
            priority: None,
            sandbox: None,
            isolation: None,
            assignee: None,
        };
        assert!(commit_plan(&db, &ok.id, vec![item("a", &["zzz"])])
            .await
            .unwrap_err()
            .to_string()
            .contains("dependência inválida"));
        assert!(
            commit_plan(&db, &ok.id, vec![item("a", &["b"]), item("b", &["a"])])
                .await
                .unwrap_err()
                .to_string()
                .contains("dependência circular")
        );
        assert!(
            commit_plan(&db, &ok.id, vec![item("a", &[]), item("a", &[])])
                .await
                .unwrap_err()
                .to_string()
                .contains("chaves repetidas")
        );
        assert!(list_tasks(&db, &p).await.unwrap().is_empty());
        cleanup(&d);
    }

    #[tokio::test]
    async fn eventos_registram_so_o_que_aconteceu_de_verdade_na_ordem_certa() {
        let db = memory_db().await;
        let d = repo("eventos");
        let p = d.display().to_string();
        let runner = FakeRunner::new();
        runner.behave(
            "codex",
            Behavior::Fail {
                after: 1,
                error: "quebrou".into(),
            },
        );
        let t = task(&db, &p, "Evento", "codex").await;
        start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        reconcile(&db, &runner, &p).await.unwrap();
        let events = list_events(&db, &p, Some(&t.id), 50).await.unwrap();
        let kinds: Vec<&str> = events.iter().rev().map(|e| e.kind.as_str()).collect();
        assert_eq!(
            kinds,
            [
                "task.created",
                "context.sent",
                "task.running",
                "task.failed"
            ]
        );
        assert!(
            !events
                .iter()
                .any(|e| e.kind == "task.review" || e.kind == "task.done"),
            "nada foi inventado"
        );
        let failed = events.iter().find(|e| e.kind == "task.failed").unwrap();
        assert!(failed.message.contains("quebrou") && failed.actor == "supervisor");
        cleanup(&d);
    }
}
