//! Orquestração de agentes — persistência (SQLite): tarefas, eventos reais, memória versionada, equipes, planos e limites.
//! Toda mudança de estado passa por aqui e é validada pelo modelo puro (`orch_model`); cada uma registra um evento.

use super::*;
use crate::orch_model::*;
use serde::de::DeserializeOwned;
use sqlx::sqlite::SqliteRow;
use sqlx::Row;
use std::collections::BTreeMap;

pub(crate) const MAX_TASKS_PER_PROJECT: i64 = 500;

fn bad(message: impl Into<String>) -> AppError {
    AppError::Permission(message.into())
}

pub(crate) fn now() -> String {
    Utc::now().to_rfc3339()
}

pub(crate) fn new_id(prefix: &str) -> String {
    format!("{prefix}-{}", &Uuid::new_v4().simple().to_string()[..12])
}

fn json_vec<T: DeserializeOwned>(text: &str) -> Vec<T> {
    serde_json::from_str(text).unwrap_or_default()
}

fn to_json<T: Serialize>(value: &T) -> Result<String, AppError> {
    Ok(serde_json::to_string(value)?)
}

// ---------------------------------------------------------------------------------------------------------------
// Tarefas
// ---------------------------------------------------------------------------------------------------------------

const TASK_COLUMNS: &str = "id, project_path, title, description, kind, assignee, priority, status, depends_on, files, criteria, sandbox, isolation, model, review_of, session_id, worktree_path, branch, base_checkpoint, result, error, blocked_reason, approval_id, changed_files, conflicts, attempts, position, created_by, created_at, updated_at, started_at, ended_at";

fn row_to_task(row: &SqliteRow) -> Task {
    let text = |name: &str| row.get::<String, _>(name);
    let opt = |name: &str| row.get::<Option<String>, _>(name);
    Task {
        id: text("id"),
        project_path: text("project_path"),
        title: text("title"),
        description: text("description"),
        kind: text("kind"),
        assignee: opt("assignee"),
        priority: text("priority"),
        status: text("status"),
        depends_on: json_vec(&text("depends_on")),
        files: json_vec(&text("files")),
        criteria: json_vec(&text("criteria")),
        sandbox: text("sandbox"),
        isolation: text("isolation"),
        model: opt("model"),
        review_of: opt("review_of"),
        session_id: opt("session_id"),
        worktree_path: opt("worktree_path"),
        branch: opt("branch"),
        base_checkpoint: opt("base_checkpoint"),
        result: opt("result"),
        error: opt("error"),
        blocked_reason: opt("blocked_reason"),
        approval_id: opt("approval_id"),
        changed_files: json_vec(&text("changed_files")),
        conflicts: json_vec(&text("conflicts")),
        attempts: row.get("attempts"),
        position: row.get("position"),
        created_by: text("created_by"),
        created_at: text("created_at"),
        updated_at: text("updated_at"),
        started_at: opt("started_at"),
        ended_at: opt("ended_at"),
    }
}

pub(crate) async fn get_task(db: &SqlitePool, id: &str) -> Result<Task, AppError> {
    let row = sqlx::query(&format!(
        "SELECT {TASK_COLUMNS} FROM orch_tasks WHERE id = ?"
    ))
    .bind(id)
    .fetch_optional(db)
    .await?;
    row.as_ref()
        .map(row_to_task)
        .ok_or_else(|| bad("tarefa não encontrada"))
}

pub(crate) async fn list_tasks(db: &SqlitePool, project_path: &str) -> Result<Vec<Task>, AppError> {
    let rows = sqlx::query(&format!("SELECT {TASK_COLUMNS} FROM orch_tasks WHERE project_path = ? ORDER BY position ASC, created_at ASC")).bind(project_path).fetch_all(db).await?;
    Ok(rows.iter().map(row_to_task).collect())
}

#[cfg(test)]
pub(crate) async fn find_by_session(
    db: &SqlitePool,
    session_id: &str,
) -> Result<Option<Task>, AppError> {
    let row = sqlx::query(&format!(
        "SELECT {TASK_COLUMNS} FROM orch_tasks WHERE session_id = ?"
    ))
    .bind(session_id)
    .fetch_optional(db)
    .await?;
    Ok(row.as_ref().map(row_to_task))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub depends_on: Vec<String>,
    #[serde(default)]
    pub files: Vec<String>,
    #[serde(default)]
    pub criteria: Vec<CriterionInput>,
    #[serde(default)]
    pub sandbox: Option<String>,
    #[serde(default)]
    pub isolation: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CriterionInput {
    #[serde(default)]
    pub id: Option<String>,
    pub text: String,
    #[serde(default)]
    pub command: Option<String>,
}

fn clean_text(value: &str, max: usize, field: &str) -> Result<String, AppError> {
    let trimmed = value.trim();
    if trimmed.chars().count() > max || trimmed.contains('\0') {
        return Err(bad(format!("{field} inválido (máximo {max} caracteres)")));
    }
    Ok(trimmed.to_string())
}

fn valid_agent(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Converte critérios do usuário/planejador: comando é validado (sem shell) e mantém o estado de quem já existia.
fn build_criteria(
    inputs: &[CriterionInput],
    existing: &[Criterion],
) -> Result<Vec<Criterion>, AppError> {
    if inputs.len() > 12 {
        return Err(bad("no máximo 12 critérios por tarefa"));
    }
    inputs
        .iter()
        .map(|input| {
            let text = clean_text(&input.text, 300, "critério")?;
            if text.is_empty() {
                return Err(bad("critério sem texto"));
            }
            let command = match input
                .command
                .as_deref()
                .map(str::trim)
                .filter(|c| !c.is_empty())
            {
                Some(command) => {
                    split_command(command).map_err(|reason| {
                        bad(format!("comando de verificação inválido: {reason}"))
                    })?;
                    Some(command.to_string())
                }
                None => None,
            };
            let kept = input
                .id
                .as_deref()
                .and_then(|id| existing.iter().find(|c| c.id == id))
                .filter(|c| c.text == text && c.command == command);
            Ok(match kept {
                Some(same) => same.clone(),
                None => Criterion {
                    id: new_id("crit"),
                    text,
                    kind: if command.is_some() {
                        "command"
                    } else {
                        "manual"
                    }
                    .into(),
                    command,
                    state: "open".into(),
                    evidence: None,
                },
            })
        })
        .collect()
}

async fn validate_dependencies(
    db: &SqlitePool,
    project_path: &str,
    task_id: &str,
    depends_on: &[String],
) -> Result<(), AppError> {
    let tasks = list_tasks(db, project_path).await?;
    let ids: std::collections::HashSet<&str> = tasks.iter().map(|t| t.id.as_str()).collect();
    for dep in depends_on {
        if dep == task_id {
            return Err(bad("uma tarefa não pode depender dela mesma"));
        }
        if !ids.contains(dep.as_str()) {
            return Err(bad(format!("dependência inexistente neste projeto: {dep}")));
        }
    }
    let mut graph: BTreeMap<String, Vec<String>> = tasks
        .iter()
        .filter(|t| t.id != task_id)
        .map(|t| (t.id.clone(), t.depends_on.clone()))
        .collect();
    graph.insert(task_id.to_string(), depends_on.to_vec());
    if let Some(cycle) = detect_cycle(&graph) {
        return Err(bad(format!("dependência circular: {}", cycle.join(" → "))));
    }
    Ok(())
}

pub(crate) async fn create_task(
    db: &SqlitePool,
    project_path: &str,
    input: TaskInput,
    kind: &str,
    review_of: Option<&str>,
    created_by: &str,
) -> Result<Task, AppError> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM orch_tasks WHERE project_path = ?")
        .bind(project_path)
        .fetch_one(db)
        .await?;
    if count >= MAX_TASKS_PER_PROJECT {
        return Err(bad("limite de tarefas por projeto atingido"));
    }
    let title = clean_text(&input.title, 160, "título")?;
    if title.is_empty() {
        return Err(bad("a tarefa precisa de um título"));
    }
    let priority = input.priority.as_deref().unwrap_or("medium");
    if !PRIORITIES.contains(&priority) {
        return Err(bad("prioridade inválida"));
    }
    let sandbox = input.sandbox.as_deref().unwrap_or("read-only");
    if !matches!(sandbox, "read-only" | "workspace-write") {
        return Err(bad("sandbox inválido (danger-full-access não é permitido)"));
    }
    let isolation = input.isolation.as_deref().unwrap_or("none");
    if !matches!(isolation, "none" | "worktree") {
        return Err(bad("isolamento inválido"));
    }
    if let Some(agent) = input.assignee.as_deref() {
        if !valid_agent(agent) {
            return Err(bad("agente inválido"));
        }
    }
    let id = new_id("task");
    validate_dependencies(db, project_path, &id, &input.depends_on).await?;
    let criteria = ensure_criteria(build_criteria(&input.criteria, &[])?, || new_id("crit"));
    let position: i64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(position), 0) + 1 FROM orch_tasks WHERE project_path = ?",
    )
    .bind(project_path)
    .fetch_one(db)
    .await?;
    let status = if input.assignee.is_some() {
        "planned"
    } else {
        "pending"
    };
    let stamp = now();
    sqlx::query("INSERT INTO orch_tasks (id, project_path, title, description, kind, assignee, priority, status, depends_on, files, criteria, sandbox, isolation, model, review_of, position, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&id).bind(project_path).bind(&title).bind(clean_text(&input.description, 8000, "descrição")?).bind(kind).bind(&input.assignee).bind(priority).bind(status)
        .bind(to_json(&input.depends_on)?).bind(to_json(&normalize_claims(&input.files))?).bind(to_json(&criteria)?).bind(sandbox).bind(isolation)
        .bind(input.model.as_deref().map(str::trim).filter(|m| !m.is_empty())).bind(review_of).bind(position).bind(created_by).bind(&stamp).bind(&stamp)
        .execute(db).await?;
    add_event(
        db,
        project_path,
        Some(&id),
        "task.created",
        created_by,
        &format!("Tarefa criada: {title}"),
        serde_json::json!({ "assignee": input.assignee, "kind": kind }),
    )
    .await?;
    get_task(db, &id).await
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TaskPatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub priority: Option<String>,
    pub depends_on: Option<Vec<String>>,
    pub files: Option<Vec<String>>,
    pub criteria: Option<Vec<CriterionInput>>,
    pub sandbox: Option<String>,
    pub isolation: Option<String>,
    pub model: Option<String>,
}

/// Edita campos de uma tarefa que NÃO está em execução (editar o que um agente está executando seria mentir sobre o que ele fez).
pub(crate) async fn update_task(
    db: &SqlitePool,
    id: &str,
    patch: TaskPatch,
    actor: &str,
) -> Result<Task, AppError> {
    let task = get_task(db, id).await?;
    if task.status == "running" {
        return Err(bad("a tarefa está em execução: cancele-a antes de editar"));
    }
    if task.status == "done" {
        return Err(bad("tarefas concluídas não podem ser editadas"));
    }
    let title = match &patch.title {
        Some(t) => {
            let t = clean_text(t, 160, "título")?;
            if t.is_empty() {
                return Err(bad("a tarefa precisa de um título"));
            }
            t
        }
        None => task.title.clone(),
    };
    let priority = patch.priority.clone().unwrap_or(task.priority.clone());
    if !PRIORITIES.contains(&priority.as_str()) {
        return Err(bad("prioridade inválida"));
    }
    let sandbox = patch.sandbox.clone().unwrap_or(task.sandbox.clone());
    if !matches!(sandbox.as_str(), "read-only" | "workspace-write") {
        return Err(bad("sandbox inválido (danger-full-access não é permitido)"));
    }
    let isolation = patch.isolation.clone().unwrap_or(task.isolation.clone());
    if !matches!(isolation.as_str(), "none" | "worktree") {
        return Err(bad("isolamento inválido"));
    }
    let depends_on = patch.depends_on.clone().unwrap_or(task.depends_on.clone());
    if patch.depends_on.is_some() {
        validate_dependencies(db, &task.project_path, id, &depends_on).await?;
    }
    let criteria = match &patch.criteria {
        Some(inputs) => ensure_criteria(build_criteria(inputs, &task.criteria)?, || new_id("crit")),
        None => task.criteria.clone(),
    };
    let description = match &patch.description {
        Some(d) => clean_text(d, 8000, "descrição")?,
        None => task.description.clone(),
    };
    let files = patch
        .files
        .as_deref()
        .map(normalize_claims)
        .unwrap_or(task.files.clone());
    let model = match &patch.model {
        Some(m) => Some(m.trim().to_string()).filter(|m| !m.is_empty()),
        None => task.model.clone(),
    };
    sqlx::query("UPDATE orch_tasks SET title = ?, description = ?, priority = ?, depends_on = ?, files = ?, criteria = ?, sandbox = ?, isolation = ?, model = ?, updated_at = ? WHERE id = ?")
        .bind(&title).bind(&description).bind(&priority).bind(to_json(&depends_on)?).bind(to_json(&files)?).bind(to_json(&criteria)?).bind(&sandbox).bind(&isolation).bind(&model).bind(now()).bind(id)
        .execute(db).await?;
    add_event(
        db,
        &task.project_path,
        Some(id),
        "task.updated",
        actor,
        &format!("Tarefa editada: {title}"),
        serde_json::json!({}),
    )
    .await?;
    get_task(db, id).await
}

/// Muda o responsável (livre: qualquer agente cadastrado). Não permitido durante a execução.
pub(crate) async fn assign_task(
    db: &SqlitePool,
    id: &str,
    assignee: Option<&str>,
    actor: &str,
) -> Result<Task, AppError> {
    let task = get_task(db, id).await?;
    if matches!(task.status.as_str(), "running" | "done") {
        return Err(bad(
            "não é possível reatribuir uma tarefa em execução ou concluída",
        ));
    }
    if let Some(agent) = assignee {
        if !valid_agent(agent) {
            return Err(bad("agente inválido"));
        }
    }
    let status = match (task.status.as_str(), assignee) {
        ("pending", Some(_)) => "planned",
        ("planned", None) => "pending",
        (other, _) => other,
    };
    sqlx::query("UPDATE orch_tasks SET assignee = ?, status = ?, updated_at = ? WHERE id = ?")
        .bind(assignee)
        .bind(status)
        .bind(now())
        .bind(id)
        .execute(db)
        .await?;
    add_event(
        db,
        &task.project_path,
        Some(id),
        "task.assigned",
        actor,
        &format!("Responsável: {}", assignee.unwrap_or("(nenhum)")),
        serde_json::json!({ "from": task.assignee, "to": assignee }),
    )
    .await?;
    get_task(db, id).await
}

pub(crate) async fn delete_task(db: &SqlitePool, id: &str, actor: &str) -> Result<(), AppError> {
    let task = get_task(db, id).await?;
    if task.status == "running" {
        return Err(bad("cancele a tarefa em execução antes de excluí-la"));
    }
    let dependents: Vec<String> = list_tasks(db, &task.project_path)
        .await?
        .into_iter()
        .filter(|t| {
            t.id != id
                && (t.depends_on.iter().any(|d| d == id) || t.review_of.as_deref() == Some(id))
        })
        .map(|t| t.title)
        .collect();
    if !dependents.is_empty() {
        return Err(bad(format!(
            "outras tarefas dependem desta: {}",
            dependents.join(", ")
        )));
    }
    sqlx::query("DELETE FROM orch_tasks WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    add_event(
        db,
        &task.project_path,
        None,
        "task.deleted",
        actor,
        &format!("Tarefa excluída: {}", task.title),
        serde_json::json!({ "taskId": id }),
    )
    .await?;
    Ok(())
}

/// Dados de execução (sessão, worktree, resultado…) gravados pelo motor. `None` mantém o valor atual.
#[derive(Debug, Default, Clone)]
pub(crate) struct RuntimeUpdate {
    pub session_id: Option<Option<String>>,
    pub worktree_path: Option<Option<String>>,
    pub branch: Option<Option<String>>,
    pub base_checkpoint: Option<Option<String>>,
    pub result: Option<Option<String>>,
    pub error: Option<Option<String>>,
    pub blocked_reason: Option<Option<String>>,
    pub approval_id: Option<Option<String>>,
    pub changed_files: Option<Vec<String>>,
    pub conflicts: Option<Vec<String>>,
    pub criteria: Option<Vec<Criterion>>,
    pub attempts_increment: bool,
    pub started_at: Option<Option<String>>,
    pub ended_at: Option<Option<String>>,
}

/// Troca o status (validando a transição) e grava os dados de execução numa só atualização; registra o evento.
pub(crate) async fn transition(
    db: &SqlitePool,
    id: &str,
    to: &str,
    actor: &str,
    message: &str,
    update: RuntimeUpdate,
) -> Result<Task, AppError> {
    let task = get_task(db, id).await?;
    if !can_transition(&task.status, to) {
        return Err(bad(format!("transição inválida: {} → {to}", task.status)));
    }
    apply(db, &task, Some(to), update).await?;
    add_event(
        db,
        &task.project_path,
        Some(id),
        &format!("task.{to}"),
        actor,
        message,
        serde_json::json!({ "from": task.status }),
    )
    .await?;
    get_task(db, id).await
}

/// Atualiza dados de execução SEM mudar o status (ex.: gravar o caminho do worktree).
pub(crate) async fn record(
    db: &SqlitePool,
    id: &str,
    update: RuntimeUpdate,
) -> Result<Task, AppError> {
    let task = get_task(db, id).await?;
    apply(db, &task, None, update).await?;
    get_task(db, id).await
}

async fn apply(
    db: &SqlitePool,
    task: &Task,
    status: Option<&str>,
    update: RuntimeUpdate,
) -> Result<(), AppError> {
    fn pick<T: Clone>(new: &Option<Option<T>>, old: &Option<T>) -> Option<T> {
        match new {
            Some(value) => value.clone(),
            None => old.clone(),
        }
    }
    let changed = update
        .changed_files
        .clone()
        .unwrap_or(task.changed_files.clone());
    let conflicts = update.conflicts.clone().unwrap_or(task.conflicts.clone());
    let criteria = update.criteria.clone().unwrap_or(task.criteria.clone());
    sqlx::query("UPDATE orch_tasks SET status = ?, session_id = ?, worktree_path = ?, branch = ?, base_checkpoint = ?, result = ?, error = ?, blocked_reason = ?, approval_id = ?, changed_files = ?, conflicts = ?, criteria = ?, attempts = attempts + ?, started_at = ?, ended_at = ?, updated_at = ? WHERE id = ?")
        .bind(status.unwrap_or(&task.status))
        .bind(pick(&update.session_id, &task.session_id)).bind(pick(&update.worktree_path, &task.worktree_path)).bind(pick(&update.branch, &task.branch))
        .bind(pick(&update.base_checkpoint, &task.base_checkpoint)).bind(pick(&update.result, &task.result)).bind(pick(&update.error, &task.error))
        .bind(pick(&update.blocked_reason, &task.blocked_reason)).bind(pick(&update.approval_id, &task.approval_id))
        .bind(to_json(&changed)?).bind(to_json(&conflicts)?).bind(to_json(&criteria)?)
        .bind(i64::from(update.attempts_increment)).bind(pick(&update.started_at, &task.started_at)).bind(pick(&update.ended_at, &task.ended_at)).bind(now()).bind(&task.id)
        .execute(db).await?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OrchEvent {
    pub id: String,
    pub project_path: String,
    pub task_id: Option<String>,
    pub kind: String,
    pub actor: String,
    pub message: String,
    pub data: serde_json::Value,
    pub created_at: String,
}

pub(crate) async fn add_event(
    db: &SqlitePool,
    project_path: &str,
    task_id: Option<&str>,
    kind: &str,
    actor: &str,
    message: &str,
    data: serde_json::Value,
) -> Result<(), AppError> {
    let event_id = new_id("evt");
    sqlx::query("INSERT INTO orch_events (id, project_path, task_id, kind, actor, message, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&event_id).bind(project_path).bind(task_id).bind(kind).bind(actor).bind(message.chars().take(2000).collect::<String>()).bind(data.to_string()).bind(now())
        .execute(db).await?;
    crate::notifications::dispatch(
        db.clone(),
        project_path.to_string(),
        event_id,
        task_id.map(ToString::to_string),
        None,
        kind.to_string(),
        message.to_string(),
    );
    Ok(())
}

pub(crate) async fn list_events(
    db: &SqlitePool,
    project_path: &str,
    task_id: Option<&str>,
    limit: i64,
) -> Result<Vec<OrchEvent>, AppError> {
    let rows = match task_id {
        Some(task) => sqlx::query("SELECT id, project_path, task_id, kind, actor, message, data, created_at FROM orch_events WHERE project_path = ? AND task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?").bind(project_path).bind(task).bind(limit.clamp(1, 500)).fetch_all(db).await?,
        None => sqlx::query("SELECT id, project_path, task_id, kind, actor, message, data, created_at FROM orch_events WHERE project_path = ? ORDER BY created_at DESC, rowid DESC LIMIT ?").bind(project_path).bind(limit.clamp(1, 500)).fetch_all(db).await?,
    };
    Ok(rows
        .iter()
        .map(|row| OrchEvent {
            id: row.get("id"),
            project_path: row.get("project_path"),
            task_id: row.get("task_id"),
            kind: row.get("kind"),
            actor: row.get("actor"),
            message: row.get("message"),
            data: serde_json::from_str(&row.get::<String, _>("data")).unwrap_or_default(),
            created_at: row.get("created_at"),
        })
        .collect())
}

// ---------------------------------------------------------------------------------------------------------------
// Memória compartilhada (versionada)
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryInput {
    /// Mesma chave = nova versão da mesma entrada. Vazia = entrada nova.
    #[serde(default)]
    pub key: Option<String>,
    pub kind: String,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub pinned: bool,
}

fn row_to_memory(row: &SqliteRow) -> MemoryEntry {
    MemoryEntry {
        id: row.get("id"),
        key: row.get("key"),
        kind: row.get("kind"),
        title: row.get("title"),
        content: row.get("content"),
        tags: json_vec(&row.get::<String, _>("tags")),
        task_id: row.get("task_id"),
        author: row.get("author"),
        version: row.get("version"),
        pinned: row.get::<i64, _>("pinned") != 0,
        created_at: row.get("created_at"),
    }
}

const MEMORY_COLUMNS: &str =
    "id, key, kind, title, content, tags, task_id, author, version, pinned, created_at";

pub(crate) async fn save_memory(
    db: &SqlitePool,
    project_path: &str,
    input: MemoryInput,
    author: &str,
) -> Result<MemoryEntry, AppError> {
    if !MEMORY_KINDS.contains(&input.kind.as_str()) {
        return Err(bad("tipo de memória inválido"));
    }
    let title = clean_text(&input.title, 160, "título")?;
    let content = clean_text(&input.content, 8000, "conteúdo")?;
    if title.is_empty() || content.is_empty() {
        return Err(bad("a memória precisa de título e conteúdo"));
    }
    if input.tags.len() > 12 || input.tags.iter().any(|t| t.chars().count() > 60) {
        return Err(bad("tags inválidas"));
    }
    let total: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM orch_memory WHERE project_path = ? AND archived = 0",
    )
    .bind(project_path)
    .fetch_one(db)
    .await?;
    let key = input.key.clone().filter(|k| !k.is_empty());
    let (key, version) = match &key {
        Some(key) => {
            let latest: Option<i64> = sqlx::query_scalar(
                "SELECT MAX(version) FROM orch_memory WHERE project_path = ? AND key = ?",
            )
            .bind(project_path)
            .bind(key)
            .fetch_one(db)
            .await?;
            (key.clone(), latest.unwrap_or(0) + 1)
        }
        None => {
            if total >= 1000 {
                return Err(bad(
                    "limite de memórias do projeto atingido: arquive entradas antigas",
                ));
            }
            (new_id("mem"), 1)
        }
    };
    sqlx::query("UPDATE orch_memory SET archived = 1 WHERE project_path = ? AND key = ?")
        .bind(project_path)
        .bind(&key)
        .execute(db)
        .await?;
    let id = new_id("memv");
    sqlx::query("INSERT INTO orch_memory (id, project_path, key, kind, title, content, tags, task_id, author, version, pinned, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)")
        .bind(&id).bind(project_path).bind(&key).bind(&input.kind).bind(&title).bind(&content).bind(to_json(&input.tags)?).bind(&input.task_id).bind(author).bind(version).bind(i64::from(input.pinned)).bind(now())
        .execute(db).await?;
    add_event(
        db,
        project_path,
        input.task_id.as_deref(),
        "memory.saved",
        author,
        &format!("Memória {} (v{version}): {title}", input.kind),
        serde_json::json!({ "key": key }),
    )
    .await?;
    let row = sqlx::query(&format!(
        "SELECT {MEMORY_COLUMNS} FROM orch_memory WHERE id = ?"
    ))
    .bind(&id)
    .fetch_one(db)
    .await?;
    Ok(row_to_memory(&row))
}

pub(crate) async fn list_memory(
    db: &SqlitePool,
    project_path: &str,
) -> Result<Vec<MemoryEntry>, AppError> {
    let rows = sqlx::query(&format!("SELECT {MEMORY_COLUMNS} FROM orch_memory WHERE project_path = ? AND archived = 0 ORDER BY pinned DESC, created_at DESC")).bind(project_path).fetch_all(db).await?;
    Ok(rows.iter().map(row_to_memory).collect())
}

pub(crate) async fn memory_history(
    db: &SqlitePool,
    project_path: &str,
    key: &str,
) -> Result<Vec<MemoryEntry>, AppError> {
    let rows = sqlx::query(&format!("SELECT {MEMORY_COLUMNS} FROM orch_memory WHERE project_path = ? AND key = ? ORDER BY version DESC")).bind(project_path).bind(key).fetch_all(db).await?;
    Ok(rows.iter().map(row_to_memory).collect())
}

/// "Excluir" arquiva a entrada (o histórico das versões continua consultável).
pub(crate) async fn archive_memory(
    db: &SqlitePool,
    project_path: &str,
    key: &str,
    actor: &str,
) -> Result<(), AppError> {
    let done = sqlx::query(
        "UPDATE orch_memory SET archived = 1 WHERE project_path = ? AND key = ? AND archived = 0",
    )
    .bind(project_path)
    .bind(key)
    .execute(db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(bad("memória não encontrada"));
    }
    add_event(
        db,
        project_path,
        None,
        "memory.archived",
        actor,
        "Memória arquivada",
        serde_json::json!({ "key": key }),
    )
    .await
}

// ---------------------------------------------------------------------------------------------------------------
// Equipes (globais, reutilizáveis)
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub members: Vec<TeamMember>,
}

pub(crate) async fn save_team(db: &SqlitePool, mut team: Team) -> Result<Team, AppError> {
    team.name = clean_text(&team.name, 80, "nome da equipe")?;
    team.description = clean_text(&team.description, 400, "descrição")?;
    if team.name.is_empty() {
        return Err(bad("a equipe precisa de um nome"));
    }
    if team.members.is_empty() || team.members.len() > 32 {
        return Err(bad("a equipe precisa de 1 a 32 integrantes"));
    }
    let mut seen = std::collections::HashSet::new();
    for member in &mut team.members {
        if !valid_agent(&member.agent_id) {
            return Err(bad("agente inválido na equipe"));
        }
        // Responsabilidade é texto livre; o mesmo agente pode aparecer mais de uma vez (várias sessões), com papéis diferentes.
        member.role = clean_text(&member.role, 120, "responsabilidade")?;
        seen.insert((member.agent_id.clone(), member.role.clone()));
    }
    if seen.len() != team.members.len() {
        return Err(bad("integrante repetido com a mesma responsabilidade"));
    }
    let stamp = now();
    if team.id.is_empty() {
        team.id = new_id("team");
        sqlx::query("INSERT INTO orch_teams (id, name, description, members, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(&team.id).bind(&team.name).bind(&team.description).bind(to_json(&team.members)?).bind(&stamp).bind(&stamp).execute(db).await?;
    } else {
        let done = sqlx::query("UPDATE orch_teams SET name = ?, description = ?, members = ?, updated_at = ? WHERE id = ?").bind(&team.name).bind(&team.description).bind(to_json(&team.members)?).bind(&stamp).bind(&team.id).execute(db).await?;
        if done.rows_affected() == 0 {
            return Err(bad("equipe não encontrada"));
        }
    }
    Ok(team)
}

pub(crate) async fn list_teams(db: &SqlitePool) -> Result<Vec<Team>, AppError> {
    let rows = sqlx::query(
        "SELECT id, name, description, members FROM orch_teams ORDER BY name COLLATE NOCASE",
    )
    .fetch_all(db)
    .await?;
    Ok(rows
        .iter()
        .map(|row| Team {
            id: row.get("id"),
            name: row.get("name"),
            description: row.get("description"),
            members: json_vec(&row.get::<String, _>("members")),
        })
        .collect())
}

pub(crate) async fn delete_team(db: &SqlitePool, id: &str) -> Result<(), AppError> {
    let done = sqlx::query("DELETE FROM orch_teams WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(bad("equipe não encontrada"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------------------------
// Planos do supervisor
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanRecord {
    pub id: String,
    pub project_path: String,
    pub goal: String,
    pub agent_id: String,
    pub session_id: Option<String>,
    /// "running" | "ready" | "failed" | "accepted" | "discarded"
    pub status: String,
    pub draft: Option<PlanDraft>,
    pub error: Option<String>,
    pub created_at: String,
}

fn row_to_plan(row: &SqliteRow) -> PlanRecord {
    PlanRecord {
        id: row.get("id"),
        project_path: row.get("project_path"),
        goal: row.get("goal"),
        agent_id: row.get("agent_id"),
        session_id: row.get("session_id"),
        status: row.get("status"),
        draft: row
            .get::<Option<String>, _>("draft")
            .and_then(|text| serde_json::from_str(&text).ok()),
        error: row.get("error"),
        created_at: row.get("created_at"),
    }
}

pub(crate) async fn create_plan(
    db: &SqlitePool,
    project_path: &str,
    goal: &str,
    agent_id: &str,
) -> Result<PlanRecord, AppError> {
    let goal = clean_text(goal, 6000, "objetivo")?;
    if goal.is_empty() {
        return Err(bad("descreva o objetivo"));
    }
    if !valid_agent(agent_id) {
        return Err(bad("agente inválido"));
    }
    let id = new_id("plan");
    let stamp = now();
    sqlx::query("INSERT INTO orch_plans (id, project_path, goal, agent_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'running', ?, ?)").bind(&id).bind(project_path).bind(&goal).bind(agent_id).bind(&stamp).bind(&stamp).execute(db).await?;
    add_event(
        db,
        project_path,
        None,
        "plan.requested",
        "supervisor",
        &format!("Planejamento pedido ao agente {agent_id}"),
        serde_json::json!({ "planId": id }),
    )
    .await?;
    get_plan(db, &id).await
}

pub(crate) async fn get_plan(db: &SqlitePool, id: &str) -> Result<PlanRecord, AppError> {
    let row = sqlx::query("SELECT id, project_path, goal, agent_id, session_id, status, draft, error, created_at FROM orch_plans WHERE id = ?").bind(id).fetch_optional(db).await?;
    row.as_ref()
        .map(row_to_plan)
        .ok_or_else(|| bad("plano não encontrado"))
}

pub(crate) async fn list_plans(
    db: &SqlitePool,
    project_path: &str,
) -> Result<Vec<PlanRecord>, AppError> {
    let rows = sqlx::query("SELECT id, project_path, goal, agent_id, session_id, status, draft, error, created_at FROM orch_plans WHERE project_path = ? ORDER BY created_at DESC LIMIT 20").bind(project_path).fetch_all(db).await?;
    Ok(rows.iter().map(row_to_plan).collect())
}

pub(crate) async fn update_plan(
    db: &SqlitePool,
    id: &str,
    status: &str,
    session_id: Option<&str>,
    draft: Option<&PlanDraft>,
    error: Option<&str>,
) -> Result<PlanRecord, AppError> {
    sqlx::query("UPDATE orch_plans SET status = ?, session_id = COALESCE(?, session_id), draft = COALESCE(?, draft), error = ?, updated_at = ? WHERE id = ?")
        .bind(status).bind(session_id).bind(draft.map(serde_json::to_string).transpose()?).bind(error).bind(now()).bind(id).execute(db).await?;
    get_plan(db, id).await
}

// ---------------------------------------------------------------------------------------------------------------
// Limites e opções do projeto
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OrchSettings {
    /// Sessões de agente simultâneas no projeto (respeita limites de recursos e dos provedores).
    pub max_concurrent: usize,
    pub max_per_agent: usize,
    /// Iniciar sozinho as tarefas prontas (planejadas, com responsável e dependências atendidas). Padrão: desligado.
    pub auto_dispatch: bool,
    /// Sugerir responsável para tarefas sem responsável (nunca executa sem o usuário iniciar, a menos que auto_dispatch esteja ligado).
    pub auto_assign: bool,
    /// Se uma tarefa SOMENTE LEITURA falhar, tenta outro agente compatível (limite de tentativas; nunca em tarefa de escrita
    /// nem marcada como irreversível). Padrão: desligado.
    #[serde(default)]
    pub auto_fallback: bool,
}

impl Default for OrchSettings {
    fn default() -> Self {
        Self {
            max_concurrent: 4,
            max_per_agent: 2,
            auto_dispatch: false,
            auto_assign: false,
            auto_fallback: false,
        }
    }
}

pub(crate) async fn get_settings(
    db: &SqlitePool,
    project_path: &str,
) -> Result<OrchSettings, AppError> {
    let data: Option<String> =
        sqlx::query_scalar("SELECT data FROM orch_settings WHERE project_path = ?")
            .bind(project_path)
            .fetch_optional(db)
            .await?;
    let mut settings: OrchSettings = data
        .and_then(|d| serde_json::from_str(&d).ok())
        .unwrap_or_default();
    settings.max_concurrent = settings.max_concurrent.clamp(1, 16);
    settings.max_per_agent = settings.max_per_agent.clamp(1, 8);
    // Política do Workspace do projeto é um teto que a configuração do projeto não ultrapassa.
    if let Some(cap) = crate::profiles::effective_for_project(db, project_path)
        .await?
        .max_concurrency
    {
        settings.max_concurrent = settings.max_concurrent.min(cap);
        settings.max_per_agent = settings.max_per_agent.min(cap);
    }
    Ok(settings)
}

pub(crate) async fn set_settings(
    db: &SqlitePool,
    project_path: &str,
    mut settings: OrchSettings,
) -> Result<OrchSettings, AppError> {
    settings.max_concurrent = settings.max_concurrent.clamp(1, 16);
    settings.max_per_agent = settings.max_per_agent.clamp(1, 8);
    sqlx::query("INSERT INTO orch_settings (project_path, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(project_path) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
        .bind(project_path).bind(to_json(&settings)?).bind(now()).execute(db).await?;
    add_event(
        db,
        project_path,
        None,
        "settings.changed",
        "user",
        "Opções de orquestração alteradas",
        serde_json::to_value(&settings)?,
    )
    .await?;
    Ok(settings)
}

// ---------------------------------------------------------------------------------------------------------------
// Testes (banco em memória com TODAS as migrations)
// ---------------------------------------------------------------------------------------------------------------

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    pub(crate) async fn memory_db() -> SqlitePool {
        let db = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .expect("abrir SQLite de teste");
        sqlx::migrate!().run(&db).await.expect("aplicar migrations");
        db
    }

    pub(crate) fn input(title: &str) -> TaskInput {
        TaskInput {
            title: title.into(),
            description: String::new(),
            assignee: None,
            priority: None,
            depends_on: vec![],
            files: vec![],
            criteria: vec![],
            sandbox: None,
            isolation: None,
            model: None,
        }
    }

    const P: &str = "/work/app";

    #[tokio::test]
    async fn cria_tarefa_com_padroes_seguros_criterio_manual_e_evento() {
        let db = memory_db().await;
        let task = create_task(&db, P, input("Criar API"), "task", None, "user")
            .await
            .unwrap();
        assert_eq!(
            (
                task.status.as_str(),
                task.priority.as_str(),
                task.sandbox.as_str(),
                task.isolation.as_str()
            ),
            ("pending", "medium", "read-only", "none")
        );
        assert_eq!(
            task.criteria.len(),
            1,
            "sem critérios do usuário entra a aprovação manual"
        );
        assert_eq!(
            (
                task.criteria[0].kind.as_str(),
                task.criteria[0].state.as_str()
            ),
            ("manual", "open")
        );
        let with_agent = create_task(
            &db,
            P,
            TaskInput {
                assignee: Some("codex".into()),
                ..input("Com responsável")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        assert_eq!(
            with_agent.status, "planned",
            "com responsável já nasce planejada"
        );
        let events = list_events(&db, P, Some(&task.id), 10).await.unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(
            (events[0].kind.as_str(), events[0].actor.as_str()),
            ("task.created", "user")
        );
        assert_eq!(
            list_tasks(&db, P)
                .await
                .unwrap()
                .iter()
                .map(|t| t.position)
                .collect::<Vec<_>>(),
            [1, 2]
        );
        assert!(
            list_tasks(&db, "/outro").await.unwrap().is_empty(),
            "isolamento por projeto"
        );
    }

    #[tokio::test]
    async fn validacoes_recusam_entradas_perigosas() {
        let db = memory_db().await;
        for (case, input) in [
            (
                "título vazio",
                TaskInput {
                    title: "  ".into(),
                    ..input("x")
                },
            ),
            (
                "prioridade",
                TaskInput {
                    priority: Some("máxima".into()),
                    ..input("x")
                },
            ),
            (
                "full access",
                TaskInput {
                    sandbox: Some("danger-full-access".into()),
                    ..input("x")
                },
            ),
            (
                "isolamento",
                TaskInput {
                    isolation: Some("docker".into()),
                    ..input("x")
                },
            ),
            (
                "agente",
                TaskInput {
                    assignee: Some("x; rm -rf /".into()),
                    ..input("x")
                },
            ),
            (
                "comando com shell",
                TaskInput {
                    criteria: vec![CriterionInput {
                        id: None,
                        text: "t".into(),
                        command: Some("npm test; rm -rf /".into()),
                    }],
                    ..input("x")
                },
            ),
            (
                "critério vazio",
                TaskInput {
                    criteria: vec![CriterionInput {
                        id: None,
                        text: " ".into(),
                        command: None,
                    }],
                    ..input("x")
                },
            ),
            (
                "título enorme",
                TaskInput {
                    title: "a".repeat(161),
                    ..input("x")
                },
            ),
            (
                "dependência inexistente",
                TaskInput {
                    depends_on: vec!["task-nao-existe".into()],
                    ..input("x")
                },
            ),
        ] {
            assert!(
                create_task(&db, P, input, "task", None, "user")
                    .await
                    .is_err(),
                "{case}"
            );
        }
        assert!(list_tasks(&db, P).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn dependencias_entre_tarefas_sem_ciclos_e_exclusao_protegida() {
        let db = memory_db().await;
        let a = create_task(&db, P, input("A"), "task", None, "user")
            .await
            .unwrap();
        let b = create_task(
            &db,
            P,
            TaskInput {
                depends_on: vec![a.id.clone()],
                ..input("B")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        let c = create_task(
            &db,
            P,
            TaskInput {
                depends_on: vec![b.id.clone()],
                ..input("C")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        let error = update_task(
            &db,
            &a.id,
            TaskPatch {
                depends_on: Some(vec![c.id.clone()]),
                ..Default::default()
            },
            "user",
        )
        .await
        .unwrap_err();
        assert!(
            error.to_string().contains("dependência circular"),
            "{error}"
        );
        assert!(update_task(
            &db,
            &a.id,
            TaskPatch {
                depends_on: Some(vec![a.id.clone()]),
                ..Default::default()
            },
            "user"
        )
        .await
        .unwrap_err()
        .to_string()
        .contains("dela mesma"));
        assert!(delete_task(&db, &a.id, "user")
            .await
            .unwrap_err()
            .to_string()
            .contains("outras tarefas dependem"));
        delete_task(&db, &c.id, "user").await.unwrap();
        delete_task(&db, &b.id, "user").await.unwrap();
        delete_task(&db, &a.id, "user").await.unwrap();
        assert!(list_tasks(&db, P).await.unwrap().is_empty());
        assert!(list_events(&db, P, None, 50)
            .await
            .unwrap()
            .iter()
            .any(|e| e.kind == "task.deleted"));
    }

    #[tokio::test]
    async fn transicoes_sao_validadas_e_registram_evento_com_ator() {
        let db = memory_db().await;
        let t = create_task(
            &db,
            P,
            TaskInput {
                assignee: Some("claude".into()),
                ..input("T")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        assert!(
            transition(
                &db,
                &t.id,
                "done",
                "supervisor",
                "pulando",
                RuntimeUpdate::default()
            )
            .await
            .is_err(),
            "planned → done é proibido"
        );
        let running = transition(
            &db,
            &t.id,
            "running",
            "supervisor",
            "iniciada",
            RuntimeUpdate {
                session_id: Some(Some("s1".into())),
                attempts_increment: true,
                started_at: Some(Some(now())),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(
            (
                running.status.as_str(),
                running.session_id.as_deref(),
                running.attempts
            ),
            ("running", Some("s1"), 1)
        );
        assert_eq!(find_by_session(&db, "s1").await.unwrap().unwrap().id, t.id);
        assert!(update_task(
            &db,
            &t.id,
            TaskPatch {
                title: Some("novo".into()),
                ..Default::default()
            },
            "user"
        )
        .await
        .unwrap_err()
        .to_string()
        .contains("em execução"));
        assert!(assign_task(&db, &t.id, Some("codex"), "user")
            .await
            .is_err());
        transition(
            &db,
            &t.id,
            "review",
            "supervisor",
            "agente terminou",
            RuntimeUpdate {
                result: Some(Some("feito".into())),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let kinds: Vec<String> = list_events(&db, P, Some(&t.id), 20)
            .await
            .unwrap()
            .into_iter()
            .map(|e| e.kind)
            .collect();
        assert_eq!(
            kinds,
            ["task.review", "task.running", "task.created"],
            "mais recente primeiro, só eventos reais"
        );
    }

    #[tokio::test]
    async fn reatribuir_e_livre_entre_quaisquer_agentes_e_ajusta_o_status() {
        let db = memory_db().await;
        let t = create_task(&db, P, input("T"), "task", None, "user")
            .await
            .unwrap();
        assert_eq!(
            assign_task(&db, &t.id, Some("gemini"), "user")
                .await
                .unwrap()
                .status,
            "planned"
        );
        let moved = assign_task(&db, &t.id, Some("meu-agente-custom"), "user")
            .await
            .unwrap();
        assert_eq!(
            (moved.assignee.as_deref(), moved.status.as_str()),
            (Some("meu-agente-custom"), "planned")
        );
        assert_eq!(
            assign_task(&db, &t.id, None, "user").await.unwrap().status,
            "pending"
        );
        let event = &list_events(&db, P, Some(&t.id), 3).await.unwrap()[0];
        assert_eq!(event.data["to"], serde_json::Value::Null);
        assert!(assign_task(&db, &t.id, Some("a b"), "user").await.is_err());
    }

    #[tokio::test]
    async fn editar_preserva_criterios_ja_verificados_e_reabre_os_alterados() {
        let db = memory_db().await;
        let t = create_task(
            &db,
            P,
            TaskInput {
                criteria: vec![
                    CriterionInput {
                        id: None,
                        text: "build ok".into(),
                        command: Some("npm run build".into()),
                    },
                    CriterionInput {
                        id: None,
                        text: "revisar".into(),
                        command: None,
                    },
                ],
                ..input("T")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        let mut verified = t.criteria.clone();
        verified[0].state = "met".into();
        verified[0].evidence = Some(Evidence {
            at: now(),
            by: "cactos".into(),
            detail: "saiu 0".into(),
            exit_code: Some(0),
        });
        record(
            &db,
            &t.id,
            RuntimeUpdate {
                criteria: Some(verified.clone()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let edited = update_task(
            &db,
            &t.id,
            TaskPatch {
                criteria: Some(vec![
                    CriterionInput {
                        id: Some(verified[0].id.clone()),
                        text: "build ok".into(),
                        command: Some("npm run build".into()),
                    },
                    CriterionInput {
                        id: Some(verified[1].id.clone()),
                        text: "revisar o diff".into(),
                        command: None,
                    },
                ]),
                ..Default::default()
            },
            "user",
        )
        .await
        .unwrap();
        assert_eq!(
            edited.criteria[0].state, "met",
            "critério igual mantém a verificação"
        );
        assert_eq!(
            (
                edited.criteria[1].state.as_str(),
                edited.criteria[1].id != verified[1].id
            ),
            ("open", true),
            "critério alterado volta a aberto"
        );
    }

    #[tokio::test]
    async fn memoria_e_versionada_arquivavel_e_isolada_por_projeto() {
        let db = memory_db().await;
        let mi = |key: Option<&str>, content: &str| MemoryInput {
            key: key.map(String::from),
            kind: "decision".into(),
            title: "Banco".into(),
            content: content.into(),
            tags: vec!["db".into()],
            task_id: None,
            pinned: false,
        };
        let v1 = save_memory(&db, P, mi(None, "usar sqlite"), "user")
            .await
            .unwrap();
        assert_eq!(v1.version, 1);
        let v2 = save_memory(&db, P, mi(Some(&v1.key), "usar postgres"), "codex")
            .await
            .unwrap();
        assert_eq!(
            (v2.version, v2.key.as_str(), v2.author.as_str()),
            (2, v1.key.as_str(), "codex")
        );
        let listed = list_memory(&db, P).await.unwrap();
        assert_eq!(listed.len(), 1, "só a versão vigente aparece");
        assert_eq!(listed[0].content, "usar postgres");
        let history = memory_history(&db, P, &v1.key).await.unwrap();
        assert_eq!(
            history.iter().map(|m| m.version).collect::<Vec<_>>(),
            [2, 1],
            "histórico preservado"
        );
        assert!(list_memory(&db, "/outro").await.unwrap().is_empty());
        archive_memory(&db, P, &v1.key, "user").await.unwrap();
        assert!(list_memory(&db, P).await.unwrap().is_empty());
        assert_eq!(
            memory_history(&db, P, &v1.key).await.unwrap().len(),
            2,
            "arquivar não apaga as versões"
        );
        assert!(archive_memory(&db, P, &v1.key, "user").await.is_err());
        for bad in [
            MemoryInput {
                kind: "segredo".into(),
                ..mi(None, "x")
            },
            MemoryInput {
                title: " ".into(),
                ..mi(None, "x")
            },
            MemoryInput {
                content: "".into(),
                ..mi(None, "")
            },
            MemoryInput {
                tags: vec!["t".repeat(61)],
                ..mi(None, "x")
            },
        ] {
            assert!(save_memory(&db, P, bad, "user").await.is_err());
        }
    }

    #[tokio::test]
    async fn equipes_sao_globais_editaveis_e_nao_fixam_funcoes() {
        let db = memory_db().await;
        let team = save_team(
            &db,
            Team {
                id: String::new(),
                name: "Full stack".into(),
                description: "".into(),
                members: vec![
                    TeamMember {
                        agent_id: "claude".into(),
                        role: "Frontend".into(),
                    },
                    TeamMember {
                        agent_id: "codex".into(),
                        role: "Backend".into(),
                    },
                    TeamMember {
                        agent_id: "gemini".into(),
                        role: "Testes".into(),
                    },
                ],
            },
        )
        .await
        .unwrap();
        // trocar quem faz o quê é só editar: nenhuma função é fixa por agente
        let swapped = save_team(
            &db,
            Team {
                members: vec![
                    TeamMember {
                        agent_id: "gemini".into(),
                        role: "Frontend".into(),
                    },
                    TeamMember {
                        agent_id: "claude".into(),
                        role: "Testes".into(),
                    },
                    TeamMember {
                        agent_id: "codex".into(),
                        role: "Backend".into(),
                    },
                    TeamMember {
                        agent_id: "codex".into(),
                        role: "Revisão".into(),
                    },
                ],
                ..team.clone()
            },
        )
        .await
        .unwrap();
        assert_eq!(
            swapped.members.len(),
            4,
            "o mesmo agente pode ter duas responsabilidades"
        );
        assert_eq!(list_teams(&db).await.unwrap(), vec![swapped.clone()]);
        assert!(save_team(
            &db,
            Team {
                id: String::new(),
                name: "x".into(),
                description: "".into(),
                members: vec![]
            }
        )
        .await
        .is_err());
        assert!(save_team(
            &db,
            Team {
                id: String::new(),
                name: "x".into(),
                description: "".into(),
                members: vec![TeamMember {
                    agent_id: "a;b".into(),
                    role: "".into()
                }]
            }
        )
        .await
        .is_err());
        assert!(save_team(
            &db,
            Team {
                id: String::new(),
                name: "x".into(),
                description: "".into(),
                members: vec![
                    TeamMember {
                        agent_id: "a".into(),
                        role: "r".into()
                    },
                    TeamMember {
                        agent_id: "a".into(),
                        role: "r".into()
                    }
                ]
            }
        )
        .await
        .is_err());
        assert!(save_team(
            &db,
            Team {
                id: "inexistente".into(),
                ..swapped
            }
        )
        .await
        .is_err());
        delete_team(&db, &team.id).await.unwrap();
        assert!(list_teams(&db).await.unwrap().is_empty());
        assert!(delete_team(&db, &team.id).await.is_err());
    }

    #[tokio::test]
    async fn planos_e_opcoes_persistem_com_limites() {
        let db = memory_db().await;
        let plan = create_plan(&db, P, "Construir login", "claude")
            .await
            .unwrap();
        assert_eq!(plan.status, "running");
        let draft = PlanDraft {
            tasks: vec![],
            warnings: vec!["aviso".into()],
        };
        let ready = update_plan(&db, &plan.id, "ready", Some("s9"), Some(&draft), None)
            .await
            .unwrap();
        assert_eq!(
            (
                ready.status.as_str(),
                ready.session_id.as_deref(),
                ready.draft.as_ref().map(|d| d.warnings.len())
            ),
            ("ready", Some("s9"), Some(1))
        );
        let failed = update_plan(&db, &plan.id, "failed", None, None, Some("sem JSON"))
            .await
            .unwrap();
        assert_eq!(
            (
                failed.session_id.as_deref(),
                failed.draft.is_some(),
                failed.error.as_deref()
            ),
            (Some("s9"), true, Some("sem JSON")),
            "campos anteriores são preservados"
        );
        assert!(
            create_plan(&db, P, "  ", "claude").await.is_err()
                && create_plan(&db, P, "x", "a b").await.is_err()
        );
        assert_eq!(list_plans(&db, P).await.unwrap().len(), 1);
        assert_eq!(
            get_settings(&db, P).await.unwrap(),
            OrchSettings {
                max_concurrent: 4,
                max_per_agent: 2,
                auto_dispatch: false,
                auto_assign: false,
                auto_fallback: false
            }
        );
        let saved = set_settings(
            &db,
            P,
            OrchSettings {
                max_concurrent: 99,
                max_per_agent: 0,
                auto_dispatch: true,
                auto_assign: true,
                auto_fallback: false,
            },
        )
        .await
        .unwrap();
        assert_eq!(
            (saved.max_concurrent, saved.max_per_agent),
            (16, 1),
            "limites são forçados"
        );
        assert!(get_settings(&db, P).await.unwrap().auto_dispatch);
        assert!(!get_settings(&db, "/outro").await.unwrap().auto_dispatch);
    }
}
