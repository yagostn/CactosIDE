use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpStream},
    path::{Component, Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    time::Duration,
};

use chrono::Utc;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
    FromRow, SqlitePool,
};
use tauri::{AppHandle, Emitter, Manager, State};
use thiserror::Error;
use tracing::info;
use uuid::Uuid;

pub struct TerminalSession {
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    child: Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
}

pub struct ProcessSession {
    pub child: Arc<Mutex<Child>>,
    pub project_path: String,
}

pub struct AgentSession {
    pub child: Arc<Mutex<Child>>,
    pub stdin: Option<Arc<Mutex<Option<ChildStdin>>>>,
    pub project_path: String,
}

#[derive(Default)]
pub struct AppState {
    pub db: Mutex<Option<SqlitePool>>,
    pub terminals: Mutex<HashMap<String, TerminalSession>>,
    pub watchers: Mutex<HashMap<String, RecommendedWatcher>>,
    pub processes: Arc<Mutex<HashMap<String, ProcessSession>>>,
    pub agents: Arc<Mutex<HashMap<String, AgentSession>>>,
}

#[derive(Debug, Error)]
pub enum AppError {
    #[error("erro de banco de dados: {0}")]
    Database(#[from] sqlx::Error),
    #[error("erro de migration: {0}")]
    Migration(#[from] sqlx::migrate::MigrateError),
    #[error("erro de sistema de arquivos: {0}")]
    Io(#[from] std::io::Error),
    #[error("diretório de projeto inválido: {0}")]
    InvalidProjectPath(String),
    #[error("runtime ainda não inicializado")]
    RuntimeNotInitialized,
    #[error("erro de serialização: {0}")]
    Serialization(#[from] serde_json::Error),
    #[error("arquivo não é texto UTF-8: {0}")]
    InvalidUtf8(String),
    #[error("arquivo excede o limite de leitura de 2 MiB: {0}")]
    FileTooLarge(String),
    #[error("erro de terminal: {0}")]
    Terminal(String),
    #[error("erro de Git: {0}")]
    Git(String),
    #[error("erro de file watcher: {0}")]
    Watcher(String),
    #[error("permissão negada: {0}")]
    Permission(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub database_path: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub layout: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePanelInput {
    pub id: String,
    pub workspace_id: String,
    pub kind: String,
    pub title: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub data: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePanel {
    pub id: String,
    pub workspace_id: String,
    pub kind: String,
    pub title: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub data: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceConnectionInput {
    pub id: String,
    pub workspace_id: String,
    pub source_panel_id: String,
    pub target_panel_id: String,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceConnectionRecord {
    pub id: String,
    pub workspace_id: String,
    pub source_panel_id: String,
    pub target_panel_id: String,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorState {
    pub open_files: Vec<String>,
    pub active_file: Option<String>,
}

#[derive(Debug, FromRow)]
struct EditorStateRow {
    open_files: String,
    active_file: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub relative_path: String,
    pub kind: String,
    pub size: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    pub relative_path: String,
    pub content: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileChangeEvent {
    pub project_path: String,
    pub paths: Vec<String>,
    pub kind: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    pub id: String,
    pub cwd: String,
    pub shell: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TerminalRecord {
    pub id: String,
    pub project_path: String,
    pub cwd: String,
    pub shell: String,
    pub status: String,
    pub created_at: String,
    pub ended_at: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutput {
    pub session_id: String,
    pub data: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProcessOutput {
    pub process_id: String,
    pub stream: String,
    pub data: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProcessExit {
    pub process_id: String,
    pub code: Option<i32>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ProcessRecord {
    pub id: String,
    pub project_path: String,
    pub cwd: String,
    pub command: String,
    pub status: String,
    pub pid: Option<i64>,
    pub detected_port: Option<i64>,
    pub agent_session_id: Option<String>,
    pub created_at: String,
    pub ended_at: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExit {
    pub session_id: String,
    pub code: Option<u32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub branch: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub changes: Vec<GitChange>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranch {
    pub name: String,
    pub current: bool,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktree {
    pub path: String,
    pub head: String,
    pub branch: Option<String>,
    pub bare: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit {
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    pub author: String,
    pub date: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChange {
    pub path: String,
    pub index_status: String,
    pub worktree_status: String,
    pub conflicted: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubAuthStatus {
    pub installed: bool,
    pub authenticated: bool,
    pub user: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubRepository {
    pub name: String,
    pub name_with_owner: String,
    pub description: Option<String>,
    pub is_private: bool,
    pub url: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubUser {
    pub login: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubPullRequest {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub url: String,
    pub head_ref_name: String,
    pub base_ref_name: String,
    pub author: Option<GitHubUser>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub path: String,
    pub line: usize,
    pub column: usize,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionRecord {
    pub id: String,
    pub agent_id: String,
    pub project_path: String,
    pub cwd: String,
    pub external_session_id: Option<String>,
    pub status: String,
    pub sandbox: String,
    pub created_at: String,
    pub started_at: String,
    pub ended_at: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    pub session_id: String,
    pub event_type: String,
    pub content: Option<String>,
    pub raw_event: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct MessageBusRecord {
    pub id: String,
    pub project_path: String,
    pub sender_type: String,
    pub sender_id: Option<String>,
    pub recipient_type: String,
    pub recipient_id: Option<String>,
    pub message_type: String,
    pub correlation_id: Option<String>,
    pub dedupe_key: Option<String>,
    pub payload: String,
    pub status: String,
    pub attempts: i64,
    pub max_attempts: i64,
    pub created_at: String,
    pub delivered_at: Option<String>,
    pub cancelled_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SharedContextRecord {
    pub id: String,
    pub project_path: String,
    pub scope_type: String,
    pub scope_id: Option<String>,
    pub kind: String,
    pub title: String,
    pub content: String,
    pub source_refs: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PermissionPolicy {
    pub project_path: String,
    pub profile: String,
    pub scopes: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRecord {
    pub id: String,
    pub project_path: String,
    pub session_id: Option<String>,
    pub action: String,
    pub target: String,
    pub reason: String,
    pub status: String,
    pub requested_at: String,
    pub decided_at: Option<String>,
    pub decided_by: Option<String>,
}

const PERMISSION_PROFILES: [&str; 3] = ["supervised", "balanced", "controlled"];
const MESSAGE_TYPES: [&str; 11] = [
    "MESSAGE",
    "TASK_ASSIGN",
    "TASK_RESULT",
    "REVIEW_REQUEST",
    "REVIEW_RESULT",
    "CONTEXT_REQUEST",
    "CONTEXT_RESPONSE",
    "APPROVAL_REQUEST",
    "APPROVAL_RESULT",
    "BLOCKED",
    "COMPLETE",
];
const CONTEXT_SCOPES: [&str; 4] = ["project", "team", "task", "agent"];
const CONTEXT_KINDS: [&str; 7] = [
    "architecture",
    "business-rule",
    "documentation",
    "file-reference",
    "decision",
    "test-result",
    "artifact",
];

fn validate_message_type(message_type: &str) -> Result<&str, AppError> {
    let message_type = message_type.trim();
    if MESSAGE_TYPES.contains(&message_type) {
        Ok(message_type)
    } else {
        Err(AppError::Terminal("tipo de mensagem inválido".into()))
    }
}

fn validate_context_scope(scope_type: &str) -> Result<&str, AppError> {
    let scope_type = scope_type.trim();
    if CONTEXT_SCOPES.contains(&scope_type) {
        Ok(scope_type)
    } else {
        Err(AppError::Terminal("escopo de contexto inválido".into()))
    }
}

fn validate_context_kind(kind: &str) -> Result<&str, AppError> {
    let kind = kind.trim();
    if CONTEXT_KINDS.contains(&kind) {
        Ok(kind)
    } else {
        Err(AppError::Terminal("tipo de contexto inválido".into()))
    }
}

fn validate_permission_profile(profile: &str) -> Result<&str, AppError> {
    let profile = profile.trim();
    if PERMISSION_PROFILES.contains(&profile) {
        Ok(profile)
    } else {
        Err(AppError::Permission("perfil de permissão inválido".into()))
    }
}

fn validate_permission_scope(scope: &str) -> Result<&str, AppError> {
    match scope.trim() {
        "workspace-write" | "execute-command" | "install-dependencies" | "git-write" => {
            Ok(scope.trim())
        }
        _ => Err(AppError::Permission("escopo de permissão inválido".into())),
    }
}

fn scope_is_authorized(scopes: &str, requested: &str) -> bool {
    serde_json::from_str::<Vec<String>>(scopes)
        .map(|values| values.iter().any(|value| value == requested))
        .unwrap_or(false)
}

fn validate_agent_sandbox(sandbox: &str) -> Result<&str, AppError> {
    match sandbox.trim() {
        "read-only" | "workspace-write" => Ok(sandbox.trim()),
        "danger-full-access" => Err(AppError::Permission(
            "danger-full-access não é permitido pelo runtime".into(),
        )),
        _ => Err(AppError::Permission(
            "modo de sandbox de agente inválido".into(),
        )),
    }
}

fn agent_event_type(event: &serde_json::Value) -> String {
    event
        .get("type")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("raw")
        .to_string()
}

fn agent_event_content(event: &serde_json::Value) -> Option<String> {
    let nested_message_text = event
        .get("message")
        .and_then(|value| value.get("content"))
        .and_then(serde_json::Value::as_array)
        .and_then(|items| items.iter().find_map(|item| item.get("text")));
    [
        event.get("text"),
        event.get("message").and_then(|value| value.get("text")),
        event.get("item").and_then(|value| value.get("text")),
        event.get("content").and_then(|value| value.get("text")),
        nested_message_text,
        event.get("result"),
    ]
    .into_iter()
    .flatten()
    .find_map(serde_json::Value::as_str)
    .map(ToString::to_string)
}

fn codex_adapter() -> AgentAdapterInfo {
    detect_agent_adapter(
        "codex",
        "openai",
        "Codex",
        "codex",
        &[
            "headless",
            "streaming-events",
            "session-resume",
            "process-cancellation",
        ],
        "codex exec --json (JSONL)",
    )
}

fn claude_adapter() -> AgentAdapterInfo {
    detect_agent_adapter(
        "claude",
        "anthropic",
        "Claude Code",
        "claude",
        &[
            "headless",
            "streaming-events",
            "session-resume",
            "process-cancellation",
        ],
        "claude -p --output-format stream-json",
    )
}

fn gemini_adapter() -> AgentAdapterInfo {
    detect_agent_adapter(
        "gemini",
        "google",
        "Gemini CLI",
        "gemini",
        &[
            "headless",
            "streaming-events",
            "session-resume",
            "process-cancellation",
        ],
        "gemini -p --output-format stream-json",
    )
}

fn gemini_args(sandbox: &str, external_session_id: Option<&str>) -> Vec<String> {
    let mut args = vec![
        "-p".to_string(),
        "--output-format".to_string(),
        "stream-json".to_string(),
    ];
    if sandbox == "read-only" {
        args.extend(["--approval-mode".to_string(), "plan".to_string()]);
    }
    if let Some(external_session_id) = external_session_id {
        args.extend(["-r".to_string(), external_session_id.to_string()]);
    }
    args
}

fn claude_args(sandbox: &str, external_session_id: Option<&str>) -> Vec<String> {
    let mut args = vec![
        "-p".to_string(),
        "--output-format".to_string(),
        "stream-json".to_string(),
        "--verbose".to_string(),
    ];
    if sandbox == "workspace-write" {
        args.extend([
            "--input-format".to_string(),
            "stream-json".to_string(),
            "--permission-mode".to_string(),
            "manual".to_string(),
            "--permission-prompts".to_string(),
            "host".to_string(),
            "--permission-prompt-tool".to_string(),
            "stdio".to_string(),
            "--restricted".to_string(),
            "--tools".to_string(),
            "Read,Glob,Grep,Edit,Write".to_string(),
            "--allowedTools".to_string(),
            "Read,Glob,Grep".to_string(),
        ]);
    } else {
        args.extend([
            "--permission-mode".to_string(),
            "plan".to_string(),
            "--permission-prompts".to_string(),
            "none".to_string(),
            "--tools".to_string(),
            "Read,Glob,Grep".to_string(),
        ]);
    }
    if let Some(external_session_id) = external_session_id {
        args.extend(["--resume".to_string(), external_session_id.to_string()]);
    }
    args
}

fn claude_user_message(prompt: &str) -> serde_json::Value {
    serde_json::json!({
        "type": "user",
        "message": {
            "role": "user",
            "content": [{ "type": "text", "text": prompt }]
        },
        "parent_tool_use_id": null
    })
}

fn claude_permission_response(
    request_id: &str,
    allowed: bool,
    message: Option<&str>,
) -> serde_json::Value {
    let response = if allowed {
        serde_json::json!({ "behavior": "allow" })
    } else {
        serde_json::json!({
            "behavior": "deny",
            "message": message.unwrap_or("Permissão negada pelo usuário.")
        })
    };
    serde_json::json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": response
        }
    })
}

fn write_claude_input(
    stdin: &Arc<Mutex<Option<ChildStdin>>>,
    message: &serde_json::Value,
) -> Result<(), AppError> {
    let mut stdin = stdin
        .lock()
        .map_err(|_| AppError::Terminal("stdin do Claude Code indisponível".into()))?;
    let stdin = stdin
        .as_mut()
        .ok_or_else(|| AppError::Terminal("stdin do Claude Code já foi encerrado".into()))?;
    writeln!(stdin, "{}", serde_json::to_string(message)?)?;
    stdin.flush()?;
    Ok(())
}

fn claude_tool_target(
    project_path: &str,
    tool_name: &str,
    input: &serde_json::Value,
) -> Result<String, AppError> {
    if !matches!(tool_name, "Edit" | "Write") {
        return Err(AppError::Permission(format!(
            "a ferramenta {tool_name} não está habilitada para o Claude Code"
        )));
    }
    let file_path = input
        .get("file_path")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| AppError::Permission("pedido de escrita sem file_path válido".into()))?;
    let root = project_root(project_path)?;
    let requested = Path::new(file_path);
    let candidate = if requested.is_absolute() {
        requested.to_path_buf()
    } else {
        root.join(requested)
    };
    let resolved = if candidate.exists() {
        fs::canonicalize(&candidate)?
    } else {
        let parent = candidate
            .parent()
            .ok_or_else(|| AppError::InvalidProjectPath(file_path.to_string()))?;
        fs::canonicalize(parent)?.join(
            candidate
                .file_name()
                .ok_or_else(|| AppError::InvalidProjectPath(file_path.to_string()))?,
        )
    };
    if !resolved.starts_with(&root) {
        return Err(AppError::Permission(
            "o Claude Code tentou escrever fora do projeto".into(),
        ));
    }
    Ok(resolved
        .strip_prefix(&root)
        .unwrap_or(&resolved)
        .to_string_lossy()
        .into_owned())
}

fn redact_claude_tool_input(tool_name: &str, input: &serde_json::Value) -> serde_json::Value {
    if !matches!(tool_name, "Edit" | "Write") {
        return input.clone();
    }
    serde_json::json!({
        "file_path": input.get("file_path").and_then(serde_json::Value::as_str),
        "redacted": true,
        "fields": input.as_object().map(|fields| fields.keys().cloned().collect::<Vec<_>>()).unwrap_or_default(),
    })
}

fn redact_claude_permission_event(event: &serde_json::Value) -> serde_json::Value {
    let mut redacted = event.clone();
    if let Some(request) = redacted.get_mut("request") {
        let tool_name = request
            .get("tool_name")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_string();
        if let Some(input) = request.get("input") {
            let safe_input = redact_claude_tool_input(&tool_name, input);
            request["input"] = safe_input;
        }
    }
    if let Some(content) = redacted
        .get_mut("message")
        .and_then(|message| message.get_mut("content"))
        .and_then(serde_json::Value::as_array_mut)
    {
        for block in content {
            if block.get("type").and_then(serde_json::Value::as_str) != Some("tool_use") {
                continue;
            }
            let tool_name = block
                .get("name")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_string();
            if let Some(input) = block.get("input") {
                let safe_input = redact_claude_tool_input(&tool_name, input);
                block["input"] = safe_input;
            }
        }
    }
    redacted
}

async fn expire_claude_approvals(
    database: &SqlitePool,
    session_id: Option<&str>,
) -> Result<u64, AppError> {
    let decided_at = Utc::now().to_rfc3339();
    let mut transaction = database.begin().await?;
    let approvals = if let Some(session_id) = session_id {
        sqlx::query_as::<_, (String, String, String)>(
            "SELECT id, project_path, target FROM approvals WHERE session_id = ? AND action LIKE 'claude.tool.%' AND status = 'pending'",
        )
        .bind(session_id)
        .fetch_all(&mut *transaction)
        .await?
    } else {
        sqlx::query_as::<_, (String, String, String)>(
            "SELECT a.id, a.project_path, a.target FROM approvals a JOIN agent_sessions s ON s.id = a.session_id WHERE a.action LIKE 'claude.tool.%' AND a.status = 'pending' AND s.status != 'running'",
        )
        .fetch_all(&mut *transaction)
        .await?
    };
    for (approval_id, project_path, target) in &approvals {
        sqlx::query("UPDATE approvals SET status = 'expired', decided_at = ?, decided_by = 'system' WHERE id = ? AND status = 'pending'")
            .bind(&decided_at)
            .bind(approval_id)
            .execute(&mut *transaction)
            .await?;
        sqlx::query("UPDATE claude_permission_requests SET status = 'expired', resolved_at = ? WHERE approval_id = ? AND status = 'pending'")
            .bind(&decided_at)
            .bind(approval_id)
            .execute(&mut *transaction)
            .await?;
        sqlx::query("INSERT INTO audit_events (id, project_path, actor_type, actor_id, action, target, outcome, details, created_at) VALUES (?, ?, 'system', NULL, 'claude.permission.expire', ?, 'expired', '{}', ?)")
            .bind(Uuid::new_v4().to_string())
            .bind(project_path)
            .bind(target)
            .bind(&decided_at)
            .execute(&mut *transaction)
            .await?;
    }
    transaction.commit().await?;
    Ok(approvals.len() as u64)
}

async fn handle_claude_permission_request(
    app: &AppHandle,
    database: &SqlitePool,
    session_id: &str,
    project_path: &str,
    stdin: &Arc<Mutex<Option<ChildStdin>>>,
    event: &serde_json::Value,
) -> Result<(), AppError> {
    let request = event.get("request").filter(|request| {
        request.get("subtype").and_then(serde_json::Value::as_str) == Some("can_use_tool")
    });
    let Some(request) = request else {
        return Ok(());
    };
    let request_id = event
        .get("request_id")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| AppError::Permission("pedido do Claude sem request_id".into()))?;
    let tool_name = request
        .get("tool_name")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| AppError::Permission("pedido do Claude sem tool_name".into()))?;
    let input = request
        .get("input")
        .cloned()
        .unwrap_or_else(|| serde_json::json!({}));
    let tool_use_id = request
        .get("tool_use_id")
        .and_then(serde_json::Value::as_str);

    let target = match claude_tool_target(project_path, tool_name, &input) {
        Ok(target) => target,
        Err(error) => {
            let reason = error.to_string();
            write_claude_input(
                stdin,
                &claude_permission_response(request_id, false, Some(&reason)),
            )?;
            audit_agent_operation(
                database,
                project_path,
                session_id,
                "claude.tool.authorize",
                tool_name,
                "denied",
                serde_json::json!({ "requestId": request_id, "reason": reason }),
            )
            .await;
            return Ok(());
        }
    };

    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM claude_permission_requests WHERE request_id = ?",
    )
    .bind(request_id)
    .fetch_one(database)
    .await?
        > 0;
    if exists {
        return Ok(());
    }

    let approval_id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let mut transaction = database.begin().await?;
    sqlx::query("INSERT INTO approvals (id, project_path, session_id, action, target, reason, status, requested_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)")
        .bind(&approval_id)
        .bind(project_path)
        .bind(session_id)
        .bind(format!("claude.tool.{tool_name}"))
        .bind(&target)
        .bind(format!("Claude Code solicitou {tool_name} em {target}."))
        .bind(&now)
        .execute(&mut *transaction)
        .await?;
    sqlx::query("INSERT INTO claude_permission_requests (approval_id, session_id, request_id, tool_use_id, tool_name, tool_input, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)")
        .bind(&approval_id)
        .bind(session_id)
        .bind(request_id)
        .bind(tool_use_id)
        .bind(tool_name)
        .bind(serde_json::to_string(&redact_claude_tool_input(tool_name, &input))?)
        .bind(&now)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    audit_agent_operation(
        database,
        project_path,
        session_id,
        "claude.tool.authorize",
        &target,
        "approval-required",
        serde_json::json!({ "approvalId": approval_id, "requestId": request_id, "tool": tool_name }),
    )
    .await;
    let _ = app.emit(
        "approval-requested",
        serde_json::json!({ "approvalId": approval_id, "sessionId": session_id }),
    );
    Ok(())
}

fn agent_external_session_id(event: &serde_json::Value) -> Option<String> {
    ["thread_id", "session_id"]
        .into_iter()
        .find_map(|key| event.get(key).and_then(serde_json::Value::as_str))
        .or_else(|| {
            event
                .get("thread")
                .and_then(|value| value.get("id"))
                .and_then(serde_json::Value::as_str)
        })
        .map(ToString::to_string)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentAdapterInfo {
    pub id: String,
    pub provider: String,
    pub display_name: String,
    pub executable: String,
    pub installed: bool,
    pub version: Option<String>,
    pub capabilities: Vec<String>,
    pub protocol: String,
}

fn detect_agent_adapter(
    id: &str,
    provider: &str,
    display_name: &str,
    executable: &str,
    capabilities: &[&str],
    protocol: &str,
) -> AgentAdapterInfo {
    let result = Command::new(executable).arg("--version").output();
    let (installed, version) = match result {
        Ok(output) => {
            let text = String::from_utf8_lossy(&output.stdout);
            let fallback = String::from_utf8_lossy(&output.stderr);
            let version = text
                .lines()
                .chain(fallback.lines())
                .map(str::trim)
                .find(|line| !line.is_empty())
                .map(ToString::to_string);
            (true, version)
        }
        Err(_) => (false, None),
    };
    AgentAdapterInfo {
        id: id.to_string(),
        provider: provider.to_string(),
        display_name: display_name.to_string(),
        executable: executable.to_string(),
        installed,
        version,
        capabilities: capabilities
            .iter()
            .map(|value| (*value).to_string())
            .collect(),
        protocol: protocol.to_string(),
    }
}

#[tauri::command]
async fn detect_agents() -> Result<Vec<AgentAdapterInfo>, AppError> {
    Ok(vec![codex_adapter(), claude_adapter(), gemini_adapter()])
}

async fn persist_agent_event(
    app: &AppHandle,
    database: &SqlitePool,
    session_id: &str,
    event: serde_json::Value,
) -> Result<(), AppError> {
    let event_type = agent_event_type(&event);
    let content = agent_event_content(&event);
    if let Some(external_session_id) = agent_external_session_id(&event) {
        sqlx::query("UPDATE agent_sessions SET external_session_id = ? WHERE id = ? AND external_session_id IS NULL")
            .bind(external_session_id)
            .bind(session_id)
            .execute(database)
            .await?;
    }
    sqlx::query("INSERT INTO agent_messages (id, session_id, role, event_type, content, raw_event, created_at) VALUES (?, ?, 'agent', ?, ?, ?, ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(session_id)
        .bind(&event_type)
        .bind(&content)
        .bind(serde_json::to_string(&event)?)
        .bind(Utc::now().to_rfc3339())
        .execute(database)
        .await?;
    let _ = app.emit(
        "agent-event",
        AgentEvent {
            session_id: session_id.to_string(),
            event_type,
            content,
            raw_event: event,
        },
    );
    Ok(())
}

fn spawn_agent_output_reader(
    app: AppHandle,
    database: SqlitePool,
    session_id: String,
    project_path: String,
    stdin: Option<Arc<Mutex<Option<ChildStdin>>>>,
    stdout: impl Read + Send + 'static,
) {
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            let event = serde_json::from_str::<serde_json::Value>(&line)
                .unwrap_or_else(|_| serde_json::json!({ "type": "raw", "text": line }));
            let terminal_event =
                event.get("type").and_then(serde_json::Value::as_str) == Some("result");
            let database = database.clone();
            let app = app.clone();
            let session_id = session_id.clone();
            let project_path = project_path.clone();
            let stdin = stdin.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(stdin) = &stdin {
                    if let Err(error) = handle_claude_permission_request(
                        &app,
                        &database,
                        &session_id,
                        &project_path,
                        stdin,
                        &event,
                    )
                    .await
                    {
                        tracing::warn!(%error, session_id = %session_id, "falha ao mediar permissão do Claude");
                    }
                }
                let event = if stdin.is_some() {
                    redact_claude_permission_event(&event)
                } else {
                    event
                };
                if let Err(error) = persist_agent_event(&app, &database, &session_id, event).await {
                    tracing::warn!(%error, session_id = %session_id, "falha ao persistir evento do agente");
                }
                if terminal_event {
                    if let Some(stdin) = &stdin {
                        if let Ok(mut stdin) = stdin.lock() {
                            stdin.take();
                        }
                    }
                }
            });
        }
    });
}

fn spawn_agent_stderr_reader(
    app: AppHandle,
    database: SqlitePool,
    session_id: String,
    stderr: impl Read + Send + 'static,
) {
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines() {
            let Ok(line) = line else { break };
            let event = serde_json::json!({ "type": "stderr", "text": line });
            let database = database.clone();
            let app = app.clone();
            let session_id = session_id.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = persist_agent_event(&app, &database, &session_id, event).await {
                    tracing::warn!(%error, session_id = %session_id, "falha ao persistir stderr do agente");
                }
            });
        }
    });
}

fn spawn_agent_exit_watcher(
    app: AppHandle,
    agents: Arc<Mutex<HashMap<String, AgentSession>>>,
    session_id: String,
    child: Arc<Mutex<Child>>,
    database: SqlitePool,
) {
    std::thread::spawn(move || loop {
        let result = child
            .lock()
            .ok()
            .and_then(|mut child| child.try_wait().ok().flatten());
        if let Some(status) = result {
            let next_status = if status.success() {
                "completed"
            } else {
                "failed"
            };
            let database = database.clone();
            let database_session_id = session_id.clone();
            let event_session_id = session_id.clone();
            let agents_for_dispatch = agents.clone();
            tauri::async_runtime::spawn(async move {
                let _ = sqlx::query("UPDATE agent_sessions SET status = ?, ended_at = ? WHERE id = ? AND status = 'running'")
                    .bind(next_status)
                    .bind(Utc::now().to_rfc3339())
                    .bind(&database_session_id)
                    .execute(&database)
                    .await;
                if let Err(error) =
                    expire_claude_approvals(&database, Some(&database_session_id)).await
                {
                    tracing::warn!(%error, session_id = %database_session_id, "falha ao expirar aprovações Claude pendentes");
                }
                if next_status == "completed" {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    let project_path = sqlx::query_scalar::<_, String>(
                        "SELECT project_path FROM agent_sessions WHERE id = ?",
                    )
                    .bind(&database_session_id)
                    .fetch_optional(&database)
                    .await
                    .ok()
                    .flatten();
                    if let Some(project_path) = project_path {
                        if let Err(error) = dispatch_next_queued_message(
                            app.clone(),
                            project_path,
                            database.clone(),
                            agents_for_dispatch,
                            &database_session_id,
                        )
                        .await
                        {
                            tracing::warn!(%error, session_id = %database_session_id, "falha ao despachar mensagem pendente");
                        }
                    }
                }
                let _ = app.emit(
                    "agent-session-exit",
                    serde_json::json!({ "sessionId": event_session_id, "status": next_status }),
                );
            });
            if let Ok(mut sessions) = agents.lock() {
                sessions.remove(&session_id);
            }
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    });
}

async fn ensure_agent_record(
    database: &SqlitePool,
    adapter: &AgentAdapterInfo,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO agents (id, provider, display_name, executable, version, capabilities, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET version=excluded.version, capabilities=excluded.capabilities, updated_at=excluded.updated_at")
        .bind(&adapter.id)
        .bind(&adapter.provider)
        .bind(&adapter.display_name)
        .bind(&adapter.executable)
        .bind(&adapter.version)
        .bind(serde_json::to_string(&adapter.capabilities)?)
        .bind(Utc::now().to_rfc3339())
        .bind(Utc::now().to_rfc3339())
        .execute(database)
        .await?;
    Ok(())
}

#[tauri::command]
async fn start_agent_session(
    app: AppHandle,
    provider: String,
    project_path: String,
    prompt: String,
    sandbox: String,
    approval_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<AgentSessionRecord, AppError> {
    let root = project_root(&project_path)?;
    let sandbox = validate_agent_sandbox(&sandbox)?;
    let adapter = match provider.as_str() {
        "codex" => codex_adapter(),
        "claude" => claude_adapter(),
        _ => {
            return Err(AppError::Terminal(
                "o adaptador ainda não possui execução de sessão implementada".into(),
            ))
        }
    };
    if !adapter.installed {
        return Err(AppError::Terminal(format!(
            "{} não foi encontrado",
            adapter.display_name
        )));
    }
    let prompt = prompt.trim();
    if prompt.is_empty() || prompt.len() > 50_000 {
        return Err(AppError::Terminal("o prompt do agente é inválido".into()));
    }
    let database = pool(&state)?;
    let session_id = Uuid::new_v4().to_string();
    authorize_agent_sandbox(
        &database,
        &project_path,
        &session_id,
        sandbox,
        approval_id.as_deref(),
    )
    .await?;
    ensure_agent_record(&database, &adapter).await?;
    let mut command = Command::new(&adapter.executable);
    command.current_dir(&root);
    if adapter.id == "codex" {
        command.args([
            "exec",
            "--json",
            "--sandbox",
            sandbox,
            "--skip-git-repo-check",
        ]);
        command.arg(prompt);
    } else if adapter.id == "gemini" {
        command.args(gemini_args(sandbox, None));
        command.arg(prompt);
    } else {
        command.args(claude_args(sandbox, None));
        if sandbox == "workspace-write" {
            command.stdin(Stdio::piped());
        } else {
            command.arg(prompt);
        }
    }
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|error| {
        AppError::Terminal(format!(
            "não foi possível iniciar o {}: {error}",
            adapter.display_name
        ))
    })?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::Terminal("stdout do agente indisponível".into()))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::Terminal("stderr do agente indisponível".into()))?;
    let stdin = child
        .stdin
        .take()
        .map(|stdin| Arc::new(Mutex::new(Some(stdin))));
    if let Some(stdin) = &stdin {
        write_claude_input(stdin, &claude_user_message(prompt))?;
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO agent_sessions (id, agent_id, project_path, cwd, status, sandbox, created_at, started_at) VALUES (?, ?, ?, ?, 'running', ?, ?, ?)")
        .bind(&session_id)
        .bind(&adapter.id)
        .bind(&project_path)
        .bind(root.to_string_lossy().as_ref())
        .bind(sandbox)
        .bind(&now)
        .bind(&now)
        .execute(&database)
        .await?;
    let child = Arc::new(Mutex::new(child));
    state
        .agents
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível registrar a sessão do agente".into()))?
        .insert(
            session_id.clone(),
            AgentSession {
                child: child.clone(),
                stdin: stdin.clone(),
                project_path: project_path.clone(),
            },
        );
    spawn_agent_output_reader(
        app.clone(),
        database.clone(),
        session_id.clone(),
        project_path,
        stdin,
        stdout,
    );
    spawn_agent_stderr_reader(app.clone(), database.clone(), session_id.clone(), stderr);
    spawn_agent_exit_watcher(
        app,
        state.agents.clone(),
        session_id.clone(),
        child,
        database.clone(),
    );
    Ok(sqlx::query_as::<_, AgentSessionRecord>("SELECT id, agent_id, project_path, cwd, external_session_id, status, sandbox, created_at, started_at, ended_at FROM agent_sessions WHERE id = ?")
        .bind(session_id)
        .fetch_one(&database)
        .await?)
}

#[allow(clippy::too_many_arguments)]
async fn resume_agent_runtime(
    app: AppHandle,
    project_path: String,
    session_id: String,
    prompt: String,
    sandbox: String,
    approval_id: Option<String>,
    database: SqlitePool,
    agents: Arc<Mutex<HashMap<String, AgentSession>>>,
) -> Result<AgentSessionRecord, AppError> {
    let root = project_root(&project_path)?;
    let requested_sandbox = validate_agent_sandbox(&sandbox)?;
    let prompt = prompt.trim();
    if prompt.is_empty() || prompt.len() > 50_000 {
        return Err(AppError::Terminal("o prompt do agente é inválido".into()));
    }
    let record = sqlx::query_as::<_, AgentSessionRecord>("SELECT id, agent_id, project_path, cwd, external_session_id, status, sandbox, created_at, started_at, ended_at FROM agent_sessions WHERE id = ? AND project_path = ?")
        .bind(&session_id)
        .bind(&project_path)
        .fetch_optional(&database)
        .await?
        .ok_or_else(|| AppError::Terminal("sessão de agente não encontrada".into()))?;
    let sandbox = validate_agent_sandbox(&record.sandbox)?;
    if requested_sandbox != sandbox {
        return Err(AppError::Permission(
            "a retomada deve preservar o sandbox original da sessão".into(),
        ));
    }
    let external_session_id = record.external_session_id.ok_or_else(|| {
        AppError::Terminal("a sessão ainda não forneceu um identificador retomável".into())
    })?;
    let adapter = match record.agent_id.as_str() {
        "codex" => codex_adapter(),
        "claude" => claude_adapter(),
        _ => {
            return Err(AppError::Terminal(
                "o adaptador desta sessão ainda não possui retomada implementada".into(),
            ))
        }
    };
    authorize_agent_sandbox(
        &database,
        &project_path,
        &session_id,
        sandbox,
        approval_id.as_deref(),
    )
    .await?;
    if agents
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível acessar as sessões de agentes".into()))?
        .contains_key(&session_id)
    {
        return Err(AppError::Terminal(
            "a sessão de agente já está em execução".into(),
        ));
    }
    if !adapter.installed {
        return Err(AppError::Terminal(format!(
            "{} não foi encontrado",
            adapter.display_name
        )));
    }
    let mut command = Command::new(&adapter.executable);
    command.current_dir(&root);
    if adapter.id == "codex" {
        command.args([
            "exec",
            "resume",
            "--json",
            "--skip-git-repo-check",
            external_session_id.as_str(),
        ]);
        command.arg(prompt);
    } else if adapter.id == "gemini" {
        command.args(gemini_args(sandbox, Some(external_session_id.as_str())));
        command.arg(prompt);
    } else {
        command.args(claude_args(sandbox, Some(external_session_id.as_str())));
        if sandbox == "workspace-write" {
            command.stdin(Stdio::piped());
        } else {
            command.arg(prompt);
        }
    }
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|error| {
        AppError::Terminal(format!(
            "não foi possível retomar o {}: {error}",
            adapter.display_name
        ))
    })?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::Terminal("stdout do agente indisponível".into()))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::Terminal("stderr do agente indisponível".into()))?;
    let stdin = child
        .stdin
        .take()
        .map(|stdin| Arc::new(Mutex::new(Some(stdin))));
    if let Some(stdin) = &stdin {
        write_claude_input(stdin, &claude_user_message(prompt))?;
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query("UPDATE agent_sessions SET status = 'running', sandbox = ?, started_at = ?, ended_at = NULL WHERE id = ?")
        .bind(sandbox)
        .bind(&now)
        .bind(&session_id)
        .execute(&database)
        .await?;
    sqlx::query("INSERT INTO agent_messages (id, session_id, role, event_type, content, raw_event, created_at) VALUES (?, ?, 'user', 'message', ?, ?, ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(&session_id)
        .bind(prompt)
        .bind(serde_json::json!({ "type": "user_message", "text": prompt }).to_string())
        .bind(&now)
        .execute(&database)
        .await?;
    let child = Arc::new(Mutex::new(child));
    agents
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível registrar a sessão do agente".into()))?
        .insert(
            session_id.clone(),
            AgentSession {
                child: child.clone(),
                stdin: stdin.clone(),
                project_path: project_path.clone(),
            },
        );
    spawn_agent_output_reader(
        app.clone(),
        database.clone(),
        session_id.clone(),
        project_path,
        stdin,
        stdout,
    );
    spawn_agent_stderr_reader(app.clone(), database.clone(), session_id.clone(), stderr);
    spawn_agent_exit_watcher(app, agents, session_id.clone(), child, database.clone());
    Ok(sqlx::query_as::<_, AgentSessionRecord>("SELECT id, agent_id, project_path, cwd, external_session_id, status, sandbox, created_at, started_at, ended_at FROM agent_sessions WHERE id = ?")
        .bind(session_id)
        .fetch_one(&database)
        .await?)
}

#[tauri::command]
async fn resume_agent_session(
    app: AppHandle,
    project_path: String,
    session_id: String,
    prompt: String,
    sandbox: String,
    approval_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<AgentSessionRecord, AppError> {
    let database = pool(&state)?;
    resume_agent_runtime(
        app,
        project_path,
        session_id,
        prompt,
        sandbox,
        approval_id,
        database,
        state.agents.clone(),
    )
    .await
}

#[tauri::command]
async fn list_agent_sessions(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<AgentSessionRecord>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, AgentSessionRecord>("SELECT id, agent_id, project_path, cwd, external_session_id, status, sandbox, created_at, started_at, ended_at FROM agent_sessions WHERE project_path = ? ORDER BY created_at DESC LIMIT 30")
        .bind(project_path)
        .fetch_all(&database)
        .await?)
}

#[tauri::command]
async fn stop_agent_session(
    project_path: String,
    session_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let child = {
        let sessions = state.agents.lock().map_err(|_| {
            AppError::Terminal("não foi possível acessar as sessões de agentes".into())
        })?;
        let session = sessions.get(&session_id).ok_or_else(|| {
            AppError::Terminal("sessão de agente não encontrada ou já encerrada".into())
        })?;
        if session.project_path != project_path {
            return Err(AppError::Terminal(
                "sessão de agente não pertence ao projeto atual".into(),
            ));
        }
        session.child.clone()
    };
    child
        .lock()
        .map_err(|_| AppError::Terminal("processo do agente indisponível".into()))?
        .kill()
        .map_err(|error| {
            AppError::Terminal(format!("não foi possível interromper o agente: {error}"))
        })?;
    let database = pool(&state)?;
    sqlx::query("UPDATE agent_sessions SET status = 'cancelled', ended_at = ? WHERE id = ? AND project_path = ? AND status = 'running'")
        .bind(Utc::now().to_rfc3339())
        .bind(session_id)
        .bind(project_path)
        .execute(&database)
        .await?;
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedContextInput {
    pub id: Option<String>,
    pub scope_type: String,
    pub scope_id: Option<String>,
    pub kind: String,
    pub title: String,
    pub content: String,
    pub source_refs: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentMessageInput {
    pub sender_session_id: Option<String>,
    pub recipient_session_id: Option<String>,
    pub message_type: String,
    pub correlation_id: Option<String>,
    pub dedupe_key: Option<String>,
    pub payload: String,
}

async fn ensure_running_agent_session(
    database: &SqlitePool,
    project_path: &str,
    session_id: &str,
) -> Result<(), AppError> {
    let status = sqlx::query_scalar::<_, String>(
        "SELECT status FROM agent_sessions WHERE id = ? AND project_path = ?",
    )
    .bind(session_id)
    .bind(project_path)
    .fetch_optional(database)
    .await?
    .ok_or_else(|| AppError::Terminal("sessão de agente não encontrada no projeto".into()))?;
    if status != "running" {
        return Err(AppError::Terminal(
            "a sessão de agente não está em execução".into(),
        ));
    }
    Ok(())
}

#[tauri::command]
async fn send_agent_message(
    project_path: String,
    input: AgentMessageInput,
    state: State<'_, AppState>,
) -> Result<MessageBusRecord, AppError> {
    let project_path = project_root(&project_path)?.to_string_lossy().into_owned();
    let message_type = validate_message_type(&input.message_type)?;
    if input.payload.len() > 256 * 1024 {
        return Err(AppError::FileTooLarge("payload da mensagem".into()));
    }
    serde_json::from_str::<serde_json::Value>(&input.payload)
        .map_err(|_| AppError::Terminal("payload da mensagem precisa ser JSON válido".into()))?;
    if let Some(correlation_id) = input.correlation_id.as_deref() {
        if correlation_id.trim().is_empty() || correlation_id.len() > 200 {
            return Err(AppError::Terminal("correlation_id inválido".into()));
        }
    }
    let dedupe_key = input
        .dedupe_key
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if dedupe_key.as_ref().is_some_and(|value| value.len() > 200) {
        return Err(AppError::Terminal("dedupe_key inválido".into()));
    }
    let database = pool(&state)?;
    let (sender_type, sender_id) = if let Some(session_id) = input.sender_session_id.as_deref() {
        ensure_running_agent_session(&database, &project_path, session_id).await?;
        ("agent", Some(session_id))
    } else {
        ("user", None)
    };
    let (recipient_type, recipient_id) =
        if let Some(session_id) = input.recipient_session_id.as_deref() {
            ensure_running_agent_session(&database, &project_path, session_id).await?;
            ("agent", Some(session_id))
        } else {
            ("workspace", None)
        };
    let id = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO message_bus_messages (id, project_path, sender_type, sender_id, recipient_type, recipient_id, message_type, correlation_id, dedupe_key, payload, status, attempts, max_attempts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, 3, ?) ON CONFLICT DO NOTHING")
        .bind(&id)
        .bind(&project_path)
        .bind(sender_type)
        .bind(sender_id)
        .bind(recipient_type)
        .bind(recipient_id)
        .bind(message_type)
        .bind(input.correlation_id.as_deref())
        .bind(dedupe_key.as_deref())
        .bind(&input.payload)
        .bind(Utc::now().to_rfc3339())
        .execute(&database)
        .await?;
    let record = if let Some(dedupe_key) = dedupe_key.as_deref() {
        sqlx::query_as::<_, MessageBusRecord>(
            "SELECT id, project_path, sender_type, sender_id, recipient_type, recipient_id, message_type, correlation_id, dedupe_key, payload, status, attempts, max_attempts, created_at, delivered_at, cancelled_at, error FROM message_bus_messages WHERE project_path = ? AND dedupe_key = ?",
        )
        .bind(&project_path)
        .bind(dedupe_key)
        .fetch_one(&database)
        .await?
    } else {
        sqlx::query_as::<_, MessageBusRecord>(
            "SELECT id, project_path, sender_type, sender_id, recipient_type, recipient_id, message_type, correlation_id, dedupe_key, payload, status, attempts, max_attempts, created_at, delivered_at, cancelled_at, error FROM message_bus_messages WHERE id = ?",
        )
        .bind(&id)
        .fetch_one(&database)
        .await?
    };
    record_audit_event(
        &database,
        Some(&project_path),
        sender_type,
        sender_id,
        "message.send",
        record.recipient_id.as_deref().unwrap_or("workspace"),
        "queued",
        serde_json::json!({ "messageType": record.message_type, "correlationId": record.correlation_id }),
    )
    .await?;
    Ok(record)
}

#[tauri::command]
async fn list_agent_messages(
    project_path: String,
    session_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<MessageBusRecord>, AppError> {
    let project_path = project_root(&project_path)?.to_string_lossy().into_owned();
    let database = pool(&state)?;
    if let Some(session_id) = session_id {
        ensure_running_agent_session(&database, &project_path, &session_id).await?;
        return Ok(sqlx::query_as::<_, MessageBusRecord>("SELECT id, project_path, sender_type, sender_id, recipient_type, recipient_id, message_type, correlation_id, dedupe_key, payload, status, attempts, max_attempts, created_at, delivered_at, cancelled_at, error FROM message_bus_messages WHERE project_path = ? AND (sender_id = ? OR recipient_id = ?) ORDER BY created_at ASC LIMIT 200")
            .bind(&project_path)
            .bind(&session_id)
            .bind(&session_id)
            .fetch_all(&database)
            .await?);
    }
    Ok(sqlx::query_as::<_, MessageBusRecord>("SELECT id, project_path, sender_type, sender_id, recipient_type, recipient_id, message_type, correlation_id, dedupe_key, payload, status, attempts, max_attempts, created_at, delivered_at, cancelled_at, error FROM message_bus_messages WHERE project_path = ? ORDER BY created_at ASC LIMIT 200")
        .bind(&project_path)
        .fetch_all(&database)
        .await?)
}

#[tauri::command]
async fn update_agent_message(
    project_path: String,
    message_id: String,
    status: String,
    error: Option<String>,
    state: State<'_, AppState>,
) -> Result<MessageBusRecord, AppError> {
    let project_path = project_root(&project_path)?.to_string_lossy().into_owned();
    let status = match status.trim() {
        "delivered" => "delivered",
        "failed" => "failed",
        "cancelled" => "cancelled",
        _ => return Err(AppError::Terminal("estado de mensagem inválido".into())),
    };
    if error.as_ref().is_some_and(|value| value.len() > 2_000) {
        return Err(AppError::Terminal(
            "erro de mensagem excede o limite".into(),
        ));
    }
    let database = pool(&state)?;
    let timestamp = Utc::now().to_rfc3339();
    let result = if status == "cancelled" {
        sqlx::query("UPDATE message_bus_messages SET status = ?, cancelled_at = ?, error = ? WHERE id = ? AND project_path = ? AND status IN ('queued', 'failed')")
            .bind(status)
            .bind(&timestamp)
            .bind(error.as_deref())
            .bind(&message_id)
            .bind(&project_path)
            .execute(&database)
            .await?
    } else {
        sqlx::query("UPDATE message_bus_messages SET status = ?, attempts = attempts + 1, delivered_at = CASE WHEN ? = 'delivered' THEN ? ELSE delivered_at END, error = ? WHERE id = ? AND project_path = ? AND status IN ('queued', 'failed') AND attempts < max_attempts")
            .bind(status)
            .bind(status)
            .bind(&timestamp)
            .bind(error.as_deref())
            .bind(&message_id)
            .bind(&project_path)
            .execute(&database)
            .await?
    };
    if result.rows_affected() != 1 {
        return Err(AppError::Terminal(
            "mensagem não está disponível para atualização".into(),
        ));
    }
    Ok(sqlx::query_as::<_, MessageBusRecord>("SELECT id, project_path, sender_type, sender_id, recipient_type, recipient_id, message_type, correlation_id, dedupe_key, payload, status, attempts, max_attempts, created_at, delivered_at, cancelled_at, error FROM message_bus_messages WHERE id = ? AND project_path = ?")
        .bind(message_id)
        .bind(project_path)
        .fetch_one(&database)
        .await?)
}

async fn release_message_claim(database: &SqlitePool, message_id: &str) {
    let _ = sqlx::query(
        "UPDATE message_bus_messages SET status = 'queued' WHERE id = ? AND status = 'dispatching'",
    )
    .bind(message_id)
    .execute(database)
    .await;
}

async fn dispatch_agent_message_runtime(
    app: AppHandle,
    project_path: String,
    message_id: String,
    database: SqlitePool,
    agents: Arc<Mutex<HashMap<String, AgentSession>>>,
) -> Result<MessageBusRecord, AppError> {
    let project_path = project_root(&project_path)?.to_string_lossy().into_owned();
    let message = sqlx::query_as::<_, MessageBusRecord>("SELECT id, project_path, sender_type, sender_id, recipient_type, recipient_id, message_type, correlation_id, dedupe_key, payload, status, attempts, max_attempts, created_at, delivered_at, cancelled_at, error FROM message_bus_messages WHERE id = ? AND project_path = ?")
        .bind(&message_id)
        .bind(&project_path)
        .fetch_optional(&database)
        .await?
        .ok_or_else(|| AppError::Terminal("mensagem não encontrada".into()))?;
    if message.status != "queued" {
        return Err(AppError::Terminal(
            "somente mensagens queued podem ser despachadas".into(),
        ));
    }
    let claim = sqlx::query("UPDATE message_bus_messages SET status = 'dispatching' WHERE id = ? AND project_path = ? AND status = 'queued' AND attempts < max_attempts")
        .bind(&message_id)
        .bind(&project_path)
        .execute(&database)
        .await?;
    if claim.rows_affected() != 1 {
        return Err(AppError::Terminal(
            "a mensagem já está sendo despachada ou atingiu o limite de tentativas".into(),
        ));
    }
    let recipient_id = message.recipient_id.clone().ok_or_else(|| {
        AppError::Terminal("a mensagem não possui uma sessão destinatária".into())
    })?;
    let recipient = sqlx::query_as::<_, AgentSessionRecord>("SELECT id, agent_id, project_path, cwd, external_session_id, status, sandbox, created_at, started_at, ended_at FROM agent_sessions WHERE id = ? AND project_path = ?")
        .bind(&recipient_id)
        .bind(&project_path)
        .fetch_optional(&database)
        .await?;
    let Some(recipient) = recipient else {
        release_message_claim(&database, &message_id).await;
        return Err(AppError::Terminal(
            "sessão destinatária não encontrada".into(),
        ));
    };
    if recipient.status == "running" {
        release_message_claim(&database, &message_id).await;
        return Err(AppError::Terminal(
            "a sessão destinatária ainda está em execução; aguarde o encerramento antes de retomar"
                .into(),
        ));
    }
    if recipient.agent_id != "codex" || recipient.external_session_id.is_none() {
        release_message_claim(&database, &message_id).await;
        return Err(AppError::Terminal(
            "o adaptador destinatário ainda não possui transporte de retomada".into(),
        ));
    }
    let payload = serde_json::from_str::<serde_json::Value>(&message.payload)
        .map_err(|_| AppError::Terminal("payload da mensagem não é JSON válido".into()));
    let payload = match payload {
        Ok(payload) => payload,
        Err(error) => {
            release_message_claim(&database, &message_id).await;
            return Err(error);
        }
    };
    let prompt = payload
        .get("text")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| format!("Mensagem de colaboração: {}", message.payload));
    let resumed = resume_agent_runtime(
        app,
        project_path.clone(),
        recipient_id.clone(),
        prompt,
        recipient.sandbox.clone(),
        None,
        database.clone(),
        agents,
    )
    .await;
    match resumed {
        Ok(_) => {
            sqlx::query("UPDATE message_bus_messages SET status = 'delivered', attempts = attempts + 1, delivered_at = ? WHERE id = ? AND status = 'dispatching'")
                .bind(Utc::now().to_rfc3339())
                .bind(&message_id)
                .execute(&database)
                .await?;
            record_audit_event(
                &database,
                Some(&project_path),
                "user",
                None,
                "message.dispatch",
                &message_id,
                "delivered",
                serde_json::json!({ "recipientSessionId": recipient_id }),
            )
            .await?;
        }
        Err(error) => {
            sqlx::query("UPDATE message_bus_messages SET status = CASE WHEN attempts + 1 >= max_attempts THEN 'failed' ELSE 'queued' END, attempts = attempts + 1, error = ? WHERE id = ? AND status = 'dispatching'")
                .bind(error.to_string())
                .bind(&message_id)
                .execute(&database)
                .await?;
            record_audit_event(
                &database,
                Some(&project_path),
                "user",
                None,
                "message.dispatch",
                &message_id,
                "failed",
                serde_json::json!({}),
            )
            .await?;
            return Err(error);
        }
    }
    Ok(sqlx::query_as::<_, MessageBusRecord>("SELECT id, project_path, sender_type, sender_id, recipient_type, recipient_id, message_type, correlation_id, dedupe_key, payload, status, attempts, max_attempts, created_at, delivered_at, cancelled_at, error FROM message_bus_messages WHERE id = ? AND project_path = ?")
        .bind(message_id)
        .bind(project_path)
        .fetch_one(&database)
        .await?)
}

async fn dispatch_next_queued_message(
    app: AppHandle,
    project_path: String,
    database: SqlitePool,
    agents: Arc<Mutex<HashMap<String, AgentSession>>>,
    recipient_session_id: &str,
) -> Result<(), AppError> {
    let message_id = sqlx::query_scalar::<_, String>("SELECT id FROM message_bus_messages WHERE project_path = ? AND recipient_id = ? AND status = 'queued' AND attempts < max_attempts ORDER BY created_at ASC LIMIT 1")
        .bind(&project_path)
        .bind(recipient_session_id)
        .fetch_optional(&database)
        .await?;
    if let Some(message_id) = message_id {
        let _ =
            dispatch_agent_message_runtime(app, project_path, message_id, database, agents).await?;
    }
    Ok(())
}

#[tauri::command]
async fn dispatch_agent_message(
    app: AppHandle,
    project_path: String,
    message_id: String,
    state: State<'_, AppState>,
) -> Result<MessageBusRecord, AppError> {
    let database = pool(&state)?;
    dispatch_agent_message_runtime(
        app,
        project_path,
        message_id,
        database,
        state.agents.clone(),
    )
    .await
}

#[tauri::command]
async fn save_shared_context(
    project_path: String,
    input: SharedContextInput,
    state: State<'_, AppState>,
) -> Result<SharedContextRecord, AppError> {
    let project_path = project_root(&project_path)?.to_string_lossy().into_owned();
    let scope_type = validate_context_scope(&input.scope_type)?;
    let kind = validate_context_kind(&input.kind)?;
    let title = input.title.trim();
    if title.is_empty() || title.len() > 200 || input.content.len() > 512 * 1024 {
        return Err(AppError::Terminal(
            "contexto excede os limites permitidos".into(),
        ));
    }
    if scope_type != "project" && input.scope_id.as_deref().unwrap_or_default().is_empty() {
        return Err(AppError::Terminal(
            "escopo de contexto exige scope_id".into(),
        ));
    }
    let source_refs = serde_json::from_str::<serde_json::Value>(&input.source_refs)
        .map_err(|_| AppError::Terminal("source_refs precisa ser JSON válido".into()))?;
    if !source_refs.is_array() {
        return Err(AppError::Terminal(
            "source_refs precisa ser uma lista JSON".into(),
        ));
    }
    let database = pool(&state)?;
    let id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let existing_project =
        sqlx::query_scalar::<_, String>("SELECT project_path FROM shared_context WHERE id = ?")
            .bind(&id)
            .fetch_optional(&database)
            .await?;
    if existing_project
        .as_deref()
        .is_some_and(|value| value != project_path)
    {
        return Err(AppError::Permission(
            "contexto pertence a outro projeto".into(),
        ));
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO shared_context (id, project_path, scope_type, scope_id, kind, title, content, source_refs, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET scope_type=excluded.scope_type, scope_id=excluded.scope_id, kind=excluded.kind, title=excluded.title, content=excluded.content, source_refs=excluded.source_refs, updated_at=excluded.updated_at")
        .bind(&id)
        .bind(&project_path)
        .bind(scope_type)
        .bind(input.scope_id)
        .bind(kind)
        .bind(title)
        .bind(input.content)
        .bind(input.source_refs)
        .bind(&now)
        .bind(&now)
        .execute(&database)
        .await?;
    Ok(sqlx::query_as::<_, SharedContextRecord>("SELECT id, project_path, scope_type, scope_id, kind, title, content, source_refs, created_at, updated_at FROM shared_context WHERE id = ?")
        .bind(id)
        .fetch_one(&database)
        .await?)
}

#[tauri::command]
async fn list_shared_context(
    project_path: String,
    scope_type: Option<String>,
    scope_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<SharedContextRecord>, AppError> {
    let project_path = project_root(&project_path)?.to_string_lossy().into_owned();
    let database = pool(&state)?;
    if let Some(scope_type) = scope_type {
        let scope_type = validate_context_scope(&scope_type)?;
        return Ok(sqlx::query_as::<_, SharedContextRecord>("SELECT id, project_path, scope_type, scope_id, kind, title, content, source_refs, created_at, updated_at FROM shared_context WHERE project_path = ? AND scope_type = ? AND (? IS NULL OR scope_id = ?) ORDER BY updated_at DESC LIMIT 200")
            .bind(&project_path)
            .bind(scope_type)
            .bind(scope_id.as_deref())
            .bind(scope_id.as_deref())
            .fetch_all(&database)
            .await?);
    }
    Ok(sqlx::query_as::<_, SharedContextRecord>("SELECT id, project_path, scope_type, scope_id, kind, title, content, source_refs, created_at, updated_at FROM shared_context WHERE project_path = ? ORDER BY updated_at DESC LIMIT 200")
        .bind(&project_path)
        .fetch_all(&database)
        .await?)
}

#[tauri::command]
async fn delete_shared_context(
    project_path: String,
    context_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let project_path = project_root(&project_path)?.to_string_lossy().into_owned();
    let database = pool(&state)?;
    let result = sqlx::query("DELETE FROM shared_context WHERE id = ? AND project_path = ?")
        .bind(context_id)
        .bind(project_path)
        .execute(&database)
        .await?;
    if result.rows_affected() != 1 {
        return Err(AppError::Terminal("contexto não encontrado".into()));
    }
    Ok(())
}

fn project_root(project_path: &str) -> Result<PathBuf, AppError> {
    let root = fs::canonicalize(project_path)?;
    if !root.is_dir() {
        return Err(AppError::InvalidProjectPath(project_path.to_string()));
    }
    Ok(root)
}

fn safe_project_path(
    project_path: &str,
    relative_path: &str,
    allow_missing: bool,
) -> Result<(PathBuf, PathBuf), AppError> {
    let root = project_root(project_path)?;
    let requested = Path::new(relative_path);
    if requested.is_absolute() {
        return Err(AppError::InvalidProjectPath(relative_path.to_string()));
    }
    let candidate = root.join(requested);
    let resolved = if candidate.exists() {
        fs::canonicalize(&candidate)?
    } else if allow_missing {
        let parent = candidate
            .parent()
            .ok_or_else(|| AppError::InvalidProjectPath(relative_path.to_string()))?;
        let canonical_parent = fs::canonicalize(parent)?;
        canonical_parent.join(
            candidate
                .file_name()
                .ok_or_else(|| AppError::InvalidProjectPath(relative_path.to_string()))?,
        )
    } else {
        return Err(AppError::InvalidProjectPath(relative_path.to_string()));
    };
    if !resolved.starts_with(&root) {
        return Err(AppError::InvalidProjectPath(relative_path.to_string()));
    }
    Ok((root, resolved))
}

fn pool(state: &State<'_, AppState>) -> Result<SqlitePool, AppError> {
    state
        .db
        .lock()
        .map_err(|_| AppError::RuntimeNotInitialized)?
        .clone()
        .ok_or(AppError::RuntimeNotInitialized)
}

async fn load_permission_policy(
    database: &SqlitePool,
    project_path: &str,
) -> Result<PermissionPolicy, AppError> {
    Ok(sqlx::query_as::<_, PermissionPolicy>(
        "SELECT project_path, profile, scopes, updated_at FROM permissions WHERE project_path = ?",
    )
    .bind(project_path)
    .fetch_optional(database)
    .await?
    .unwrap_or(PermissionPolicy {
        project_path: project_path.to_string(),
        profile: "balanced".into(),
        scopes: "[]".into(),
        updated_at: Utc::now().to_rfc3339(),
    }))
}

#[allow(clippy::too_many_arguments)]
async fn record_audit_event(
    database: &SqlitePool,
    project_path: Option<&str>,
    actor_type: &str,
    actor_id: Option<&str>,
    action: &str,
    target: &str,
    outcome: &str,
    details: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO audit_events (id, project_path, actor_type, actor_id, action, target, outcome, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(project_path)
        .bind(actor_type)
        .bind(actor_id)
        .bind(action)
        .bind(target)
        .bind(outcome)
        .bind(serde_json::to_string(&details)?)
        .bind(Utc::now().to_rfc3339())
        .execute(database)
        .await?;
    Ok(())
}

async fn audit_user_operation(
    database: &SqlitePool,
    project_path: &str,
    action: &str,
    target: &str,
    details: serde_json::Value,
) {
    if let Err(error) = record_audit_event(
        database,
        Some(project_path),
        "user",
        None,
        action,
        target,
        "allowed",
        details,
    )
    .await
    {
        tracing::warn!(%error, action, target, "falha ao registrar operação do usuário");
    }
}

async fn audit_agent_operation(
    database: &SqlitePool,
    project_path: &str,
    session_id: &str,
    action: &str,
    target: &str,
    outcome: &str,
    details: serde_json::Value,
) {
    if let Err(error) = record_audit_event(
        database,
        Some(project_path),
        "agent",
        Some(session_id),
        action,
        target,
        outcome,
        details,
    )
    .await
    {
        tracing::warn!(%error, action, session_id, "falha ao registrar operação do agente");
    }
}

async fn authorize_agent_action(
    database: &SqlitePool,
    project_path: &str,
    session_id: &str,
    required_scope: &str,
    target: &str,
    approval_id: Option<&str>,
) -> Result<&'static str, AppError> {
    let required_scope = validate_permission_scope(required_scope)?;
    let session = sqlx::query_as::<_, (String, String, String)>(
        "SELECT project_path, sandbox, status FROM agent_sessions WHERE id = ?",
    )
    .bind(session_id)
    .fetch_optional(database)
    .await?
    .ok_or_else(|| AppError::Permission("sessão de agente não encontrada".into()))?;
    if session.0 != project_path {
        return Err(AppError::Permission(
            "sessão de agente não pertence ao projeto atual".into(),
        ));
    }
    if session.2 != "running" {
        return Err(AppError::Permission(
            "a sessão de agente não está em execução".into(),
        ));
    }
    if session.1 != "workspace-write" {
        return Err(AppError::Permission(
            "a sessão precisa estar em workspace-write para usar esta ferramenta".into(),
        ));
    }

    let policy = load_permission_policy(database, project_path).await?;
    if policy.profile == "controlled" && scope_is_authorized(&policy.scopes, required_scope) {
        audit_agent_operation(
            database,
            project_path,
            session_id,
            "agent.tool.authorize",
            target,
            "allowed",
            serde_json::json!({ "scope": required_scope }),
        )
        .await;
        return Ok("allowed");
    }

    let approval_action = format!("agent.scope.{required_scope}");
    if let Some(approval_id) = approval_id {
        let approved = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM approvals WHERE id = ? AND project_path = ? AND session_id = ? AND action = ? AND target = ? AND status = 'approved'",
        )
        .bind(approval_id)
        .bind(project_path)
        .bind(session_id)
        .bind(&approval_action)
        .bind(target)
        .fetch_one(database)
        .await?
            > 0;
        if approved {
            audit_agent_operation(
                database,
                project_path,
                session_id,
                "agent.tool.authorize",
                target,
                "approved",
                serde_json::json!({ "scope": required_scope, "approvalId": approval_id }),
            )
            .await;
            return Ok("approved");
        }
    }

    let approval_id = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO approvals (id, project_path, session_id, action, target, reason, status, requested_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)")
        .bind(&approval_id)
        .bind(project_path)
        .bind(session_id)
        .bind(&approval_action)
        .bind(target)
        .bind(format!("A sessão solicitou o escopo {required_scope}."))
        .bind(Utc::now().to_rfc3339())
        .execute(database)
        .await?;
    audit_agent_operation(
        database,
        project_path,
        session_id,
        "agent.tool.authorize",
        target,
        "approval-required",
        serde_json::json!({ "scope": required_scope, "approvalId": approval_id }),
    )
    .await;
    Err(AppError::Permission(format!(
        "o escopo {required_scope} exige aprovação; solicitação {approval_id} criada"
    )))
}

async fn authorize_agent_sandbox(
    database: &SqlitePool,
    project_path: &str,
    session_id: &str,
    sandbox: &str,
    approval_id: Option<&str>,
) -> Result<(), AppError> {
    if sandbox == "read-only" {
        record_audit_event(
            database,
            Some(project_path),
            "agent",
            Some(session_id),
            "agent.session.start",
            sandbox,
            "allowed",
            serde_json::json!({ "profile": "read-only" }),
        )
        .await?;
        return Ok(());
    }
    let policy = load_permission_policy(database, project_path).await?;
    if policy.profile == "controlled" && scope_is_authorized(&policy.scopes, "workspace-write") {
        record_audit_event(
            database,
            Some(project_path),
            "agent",
            Some(session_id),
            "agent.session.start",
            sandbox,
            "allowed",
            serde_json::json!({ "profile": policy.profile, "scope": "workspace-write" }),
        )
        .await?;
        return Ok(());
    }
    if let Some(approval_id) = approval_id {
        let approved = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM approvals WHERE id = ? AND project_path = ? AND action = 'agent.workspace-write' AND status = 'approved'",
        )
        .bind(approval_id)
        .bind(project_path)
        .fetch_one(database)
        .await?
            > 0;
        if approved {
            record_audit_event(
                database,
                Some(project_path),
                "agent",
                Some(session_id),
                "agent.session.start",
                sandbox,
                "approved",
                serde_json::json!({ "approvalId": approval_id }),
            )
            .await?;
            return Ok(());
        }
    }
    let approval_id = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO approvals (id, project_path, session_id, action, target, reason, status, requested_at) VALUES (?, ?, ?, 'agent.workspace-write', ?, ?, 'pending', ?)")
        .bind(&approval_id)
        .bind(project_path)
        .bind(session_id)
        .bind(project_path)
        .bind("O agente solicitou acesso de escrita no projeto.")
        .bind(Utc::now().to_rfc3339())
        .execute(database)
        .await?;
    record_audit_event(
        database,
        Some(project_path),
        "agent",
        Some(session_id),
        "agent.session.start",
        sandbox,
        "approval-required",
        serde_json::json!({ "approvalId": approval_id, "profile": policy.profile }),
    )
    .await?;
    Err(AppError::Permission(format!(
        "escrita exige aprovação; solicitação {approval_id} criada"
    )))
}

#[tauri::command]
async fn get_permission_policy(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<PermissionPolicy, AppError> {
    let root = project_root(&project_path)?;
    let database = pool(&state)?;
    load_permission_policy(&database, root.to_string_lossy().as_ref()).await
}

#[tauri::command]
async fn set_permission_profile(
    project_path: String,
    profile: String,
    state: State<'_, AppState>,
) -> Result<PermissionPolicy, AppError> {
    let root = project_root(&project_path)?;
    let profile = validate_permission_profile(&profile)?;
    let project_path = root.to_string_lossy().into_owned();
    let database = pool(&state)?;
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO permissions (id, project_path, profile, scopes, created_at, updated_at) VALUES (?, ?, ?, '[]', ?, ?) ON CONFLICT(project_path) DO UPDATE SET profile=excluded.profile, updated_at=excluded.updated_at")
        .bind(Uuid::new_v4().to_string())
        .bind(&project_path)
        .bind(profile)
        .bind(&now)
        .bind(&now)
        .execute(&database)
        .await?;
    record_audit_event(
        &database,
        Some(&project_path),
        "user",
        None,
        "permissions.profile.set",
        profile,
        "allowed",
        serde_json::json!({}),
    )
    .await?;
    load_permission_policy(&database, &project_path).await
}

#[tauri::command]
async fn set_permission_scope(
    project_path: String,
    scope: String,
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<PermissionPolicy, AppError> {
    let root = project_root(&project_path)?;
    let scope = validate_permission_scope(&scope)?;
    let project_path = root.to_string_lossy().into_owned();
    let database = pool(&state)?;
    let current = load_permission_policy(&database, &project_path).await?;
    let mut scopes = serde_json::from_str::<Vec<String>>(&current.scopes).unwrap_or_default();
    if enabled && !scopes.iter().any(|value| value == scope) {
        scopes.push(scope.to_string());
    } else if !enabled {
        scopes.retain(|value| value != scope);
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO permissions (id, project_path, profile, scopes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(project_path) DO UPDATE SET scopes=excluded.scopes, updated_at=excluded.updated_at")
        .bind(Uuid::new_v4().to_string())
        .bind(&project_path)
        .bind(&current.profile)
        .bind(serde_json::to_string(&scopes)?)
        .bind(&now)
        .bind(&now)
        .execute(&database)
        .await?;
    record_audit_event(
        &database,
        Some(&project_path),
        "user",
        None,
        "permissions.scope.set",
        scope,
        "allowed",
        serde_json::json!({ "enabled": enabled }),
    )
    .await?;
    load_permission_policy(&database, &project_path).await
}

#[tauri::command]
async fn list_approvals(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<ApprovalRecord>, AppError> {
    let root = project_root(&project_path)?;
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, ApprovalRecord>("SELECT id, project_path, session_id, action, target, reason, status, requested_at, decided_at, decided_by FROM approvals WHERE project_path = ? ORDER BY requested_at DESC LIMIT 50")
        .bind(root.to_string_lossy().as_ref())
        .fetch_all(&database)
        .await?)
}

#[tauri::command]
async fn resolve_approval(
    approval_id: String,
    decision: String,
    state: State<'_, AppState>,
) -> Result<ApprovalRecord, AppError> {
    let decision = match decision.trim() {
        "approved" => "approved",
        "denied" => "denied",
        _ => return Err(AppError::Permission("decisão de aprovação inválida".into())),
    };
    let database = pool(&state)?;
    let approval = sqlx::query_as::<_, ApprovalRecord>("SELECT id, project_path, session_id, action, target, reason, status, requested_at, decided_at, decided_by FROM approvals WHERE id = ?")
        .bind(&approval_id)
        .fetch_optional(&database)
        .await?
        .ok_or_else(|| AppError::Permission("aprovação não encontrada".into()))?;
    if approval.status != "pending" {
        return Err(AppError::Permission("aprovação já foi decidida".into()));
    }
    let claude_request = sqlx::query_as::<_, (String, String, String)>(
        "SELECT session_id, request_id, tool_name FROM claude_permission_requests WHERE approval_id = ? AND status = 'pending'",
    )
    .bind(&approval_id)
    .fetch_optional(&database)
    .await?;
    let claude_stdin = if let Some((session_id, _, _)) = &claude_request {
        let session_status =
            sqlx::query_scalar::<_, String>("SELECT status FROM agent_sessions WHERE id = ?")
                .bind(session_id)
                .fetch_optional(&database)
                .await?;
        if session_status.as_deref() != Some("running") {
            expire_claude_approvals(&database, Some(session_id)).await?;
            return Err(AppError::Permission(
                "a sessão Claude encerrou; a aprovação foi expirada".into(),
            ));
        }
        let sessions = state.agents.lock().map_err(|_| {
            AppError::Terminal("não foi possível acessar as sessões de agentes".into())
        })?;
        Some(
            sessions
                .get(session_id)
                .and_then(|session| session.stdin.clone())
                .ok_or_else(|| {
                    AppError::Permission(
                        "a sessão Claude encerrou antes da decisão; o pedido não pode mais ser respondido".into(),
                    )
                })?,
        )
    } else {
        None
    };
    let decided_at = Utc::now().to_rfc3339();
    let mut transaction = database.begin().await?;
    let updated = sqlx::query("UPDATE approvals SET status = ?, decided_at = ?, decided_by = 'user' WHERE id = ? AND status = 'pending'")
        .bind(decision)
        .bind(&decided_at)
        .bind(&approval_id)
        .execute(&mut *transaction)
        .await?;
    if updated.rows_affected() != 1 {
        return Err(AppError::Permission(
            "aprovação já foi resolvida por outra ação".into(),
        ));
    }
    if claude_request.is_some() {
        sqlx::query("UPDATE claude_permission_requests SET status = ?, resolved_at = ? WHERE approval_id = ? AND status = 'pending'")
            .bind(decision)
            .bind(&decided_at)
            .bind(&approval_id)
            .execute(&mut *transaction)
            .await?;
    }
    transaction.commit().await?;
    if let (Some((_, request_id, _)), Some(stdin)) = (&claude_request, claude_stdin) {
        if let Err(error) = write_claude_input(
            &stdin,
            &claude_permission_response(
                request_id,
                decision == "approved",
                Some("Ferramenta negada pelo usuário na Cactos IDE."),
            ),
        ) {
            let expired_at = Utc::now().to_rfc3339();
            let mut transaction = database.begin().await?;
            sqlx::query("UPDATE approvals SET status = 'expired', decided_at = ?, decided_by = 'system' WHERE id = ? AND status = 'approved'")
                .bind(&expired_at)
                .bind(&approval_id)
                .execute(&mut *transaction)
                .await?;
            sqlx::query("UPDATE claude_permission_requests SET status = 'expired', resolved_at = ? WHERE approval_id = ? AND status = 'approved'")
                .bind(&expired_at)
                .bind(&approval_id)
                .execute(&mut *transaction)
                .await?;
            transaction.commit().await?;
            return Err(AppError::Permission(format!(
                "a sessão Claude encerrou antes de receber a decisão: {error}"
            )));
        }
    }
    record_audit_event(
        &database,
        Some(&approval.project_path),
        "user",
        None,
        "permissions.approval.resolve",
        &approval.target,
        decision,
        serde_json::json!({
            "approvalId": approval_id,
            "claudeTool": claude_request.as_ref().map(|request| request.2.as_str())
        }),
    )
    .await?;
    Ok(sqlx::query_as::<_, ApprovalRecord>("SELECT id, project_path, session_id, action, target, reason, status, requested_at, decided_at, decided_by FROM approvals WHERE id = ?")
        .bind(approval_id)
        .fetch_one(&database)
        .await?)
}

#[tauri::command]
async fn initialize_runtime(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RuntimeInfo, AppError> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| AppError::InvalidProjectPath(error.to_string()))?;
    std::fs::create_dir_all(&data_dir)?;
    let database_path = data_dir.join("workflow-ide.sqlite3");
    let options = SqliteConnectOptions::new()
        .filename(&database_path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal);
    let database = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?;
    sqlx::migrate!().run(&database).await?;
    expire_claude_approvals(&database, None).await?;
    sqlx::query(
        "UPDATE terminals SET status = 'interrupted', ended_at = ? WHERE status = 'running'",
    )
    .bind(Utc::now().to_rfc3339())
    .execute(&database)
    .await?;
    sqlx::query(
        "UPDATE processes SET status = 'interrupted', ended_at = ? WHERE status = 'running'",
    )
    .bind(Utc::now().to_rfc3339())
    .execute(&database)
    .await?;
    *state
        .db
        .lock()
        .map_err(|_| AppError::RuntimeNotInitialized)? = Some(database);
    info!(path = %database_path.display(), "runtime inicializado");
    Ok(RuntimeInfo {
        database_path: database_path.to_string_lossy().into_owned(),
        platform: std::env::consts::OS.to_string(),
    })
}

#[tauri::command]
async fn list_projects(state: State<'_, AppState>) -> Result<Vec<Project>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, Project>(
        "SELECT id, name, path, created_at, updated_at FROM projects ORDER BY updated_at DESC",
    )
    .fetch_all(&database)
    .await?)
}

#[tauri::command]
async fn touch_project(project_id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let database = pool(&state)?;
    sqlx::query("UPDATE projects SET updated_at = ? WHERE id = ?")
        .bind(Utc::now().to_rfc3339())
        .bind(project_id)
        .execute(&database)
        .await?;
    sqlx::query(
        "UPDATE agent_sessions SET status = 'interrupted', ended_at = ? WHERE status = 'running'",
    )
    .bind(Utc::now().to_rfc3339())
    .execute(&database)
    .await?;
    expire_claude_approvals(&database, None).await?;
    Ok(())
}

#[tauri::command]
async fn create_project(
    name: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<Project, AppError> {
    let project_path = PathBuf::from(&path);
    if !project_path.exists() || !project_path.is_dir() {
        return Err(AppError::InvalidProjectPath(path));
    }
    let database = pool(&state)?;
    let now = Utc::now().to_rfc3339();
    let project = Project {
        id: Uuid::new_v4().to_string(),
        name,
        path: project_path.to_string_lossy().into_owned(),
        created_at: now.clone(),
        updated_at: now,
    };
    let mut transaction = database.begin().await?;
    sqlx::query(
        "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&project.id)
    .bind(&project.name)
    .bind(&project.path)
    .bind(&project.created_at)
    .bind(&project.updated_at)
    .execute(&mut *transaction)
    .await?;
    sqlx::query("INSERT INTO workspaces (id, project_id, name, layout, created_at, updated_at) VALUES (?, ?, 'Principal', '{}', ?, ?)").bind(Uuid::new_v4().to_string()).bind(&project.id).bind(&project.created_at).bind(&project.updated_at).execute(&mut *transaction).await?;
    transaction.commit().await?;
    Ok(project)
}

#[tauri::command]
async fn create_workspace(
    project_id: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<Workspace, AppError> {
    let database = pool(&state)?;
    let now = Utc::now().to_rfc3339();
    let workspace = Workspace {
        id: Uuid::new_v4().to_string(),
        project_id,
        name,
        layout: "{}".into(),
        created_at: now.clone(),
        updated_at: now,
    };
    sqlx::query("INSERT INTO workspaces (id, project_id, name, layout, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(&workspace.id).bind(&workspace.project_id).bind(&workspace.name).bind(&workspace.layout).bind(&workspace.created_at).bind(&workspace.updated_at).execute(&database).await?;
    Ok(workspace)
}

#[tauri::command]
async fn list_workspaces(
    project_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<Workspace>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, Workspace>(
        "SELECT id, project_id, name, layout, created_at, updated_at FROM workspaces WHERE project_id = ? ORDER BY created_at ASC",
    )
    .bind(project_id)
    .fetch_all(&database)
    .await?)
}

#[tauri::command]
async fn list_directory(
    project_path: String,
    relative_path: String,
) -> Result<Vec<FileEntry>, AppError> {
    let (root, directory) = safe_project_path(&project_path, &relative_path, false)?;
    if !directory.is_dir() {
        return Err(AppError::InvalidProjectPath(relative_path));
    }
    let mut entries = Vec::new();
    for item in fs::read_dir(&directory)? {
        let item = item?;
        let path = item.path();
        let metadata = item.metadata()?;
        let relative = path
            .strip_prefix(&root)
            .map_err(|_| AppError::InvalidProjectPath(path.to_string_lossy().into_owned()))?;
        entries.push(FileEntry {
            name: item.file_name().to_string_lossy().into_owned(),
            relative_path: relative.to_string_lossy().replace('\\', "/"),
            kind: if metadata.is_dir() {
                "directory".into()
            } else {
                "file".into()
            },
            size: metadata.len(),
        });
    }
    entries.sort_by_key(|entry| (entry.kind != "directory", entry.name.to_lowercase()));
    Ok(entries)
}

#[tauri::command]
async fn read_file(project_path: String, relative_path: String) -> Result<FileContent, AppError> {
    let (_, file_path) = safe_project_path(&project_path, &relative_path, false)?;
    let metadata = fs::metadata(&file_path)?;
    if metadata.len() > 2 * 1024 * 1024 {
        return Err(AppError::FileTooLarge(relative_path));
    }
    let bytes = fs::read(&file_path)?;
    let content =
        String::from_utf8(bytes).map_err(|_| AppError::InvalidUtf8(relative_path.clone()))?;
    Ok(FileContent {
        relative_path,
        content,
    })
}

#[tauri::command]
async fn write_file(
    project_path: String,
    relative_path: String,
    content: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    if content.len() > 2 * 1024 * 1024 {
        return Err(AppError::FileTooLarge(relative_path));
    }
    let content_bytes = content.len();
    let (_, file_path) = safe_project_path(&project_path, &relative_path, true)?;
    fs::write(file_path, content)?;
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "file.write",
        &relative_path,
        serde_json::json!({ "bytes": content_bytes }),
    )
    .await;
    Ok(())
}

#[tauri::command]
async fn agent_write_file(
    project_path: String,
    session_id: String,
    relative_path: String,
    content: String,
    approval_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    if content.len() > 2 * 1024 * 1024 {
        return Err(AppError::FileTooLarge(relative_path));
    }
    let content_bytes = content.len();
    let (_, file_path) = safe_project_path(&project_path, &relative_path, true)?;
    let database = pool(&state)?;
    let authorization = authorize_agent_action(
        &database,
        &project_path,
        &session_id,
        "workspace-write",
        &relative_path,
        approval_id.as_deref(),
    )
    .await?;
    fs::write(file_path, content)?;
    audit_agent_operation(
        &database,
        &project_path,
        &session_id,
        "agent.file.write",
        &relative_path,
        authorization,
        serde_json::json!({ "bytes": content_bytes }),
    )
    .await;
    Ok(())
}

fn is_ignored_watch_path(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root)
        .map(|relative| {
            relative.components().any(|component| match component {
                Component::Normal(name) => {
                    matches!(name.to_str(), Some(".git" | "node_modules" | "target"))
                }
                _ => false,
            })
        })
        .unwrap_or(true)
}

#[tauri::command]
async fn watch_project_files(
    project_path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let root = project_root(&project_path)?;
    let key = root.to_string_lossy().into_owned();
    let mut watchers = state
        .watchers
        .lock()
        .map_err(|_| AppError::Watcher("não foi possível acessar os watchers".into()))?;
    if watchers.contains_key(&key) {
        return Ok(());
    }
    let callback_root = root.clone();
    let callback_project = project_path;
    let watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        let paths: Vec<String> = event
            .paths
            .iter()
            .filter(|path| !is_ignored_watch_path(&callback_root, path))
            .filter_map(|path| path.strip_prefix(&callback_root).ok())
            .map(|path| path.to_string_lossy().replace('\\', "/"))
            .collect();
        if paths.is_empty() {
            return;
        }
        let _ = app.emit(
            "file-change",
            FileChangeEvent {
                project_path: callback_project.clone(),
                paths,
                kind: format!("{:?}", event.kind),
            },
        );
    })
    .map_err(|error| AppError::Watcher(error.to_string()))?;
    let mut watcher = watcher;
    watcher
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|error| AppError::Watcher(error.to_string()))?;
    watchers.insert(key, watcher);
    Ok(())
}

#[tauri::command]
async fn unwatch_project_files(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let root = project_root(&project_path)?;
    state
        .watchers
        .lock()
        .map_err(|_| AppError::Watcher("não foi possível acessar os watchers".into()))?
        .remove(&root.to_string_lossy().into_owned());
    Ok(())
}

fn default_shell() -> String {
    #[cfg(windows)]
    {
        std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into())
    }
}

#[tauri::command]
async fn create_terminal(
    app: AppHandle,
    project_path: String,
    rows: u16,
    cols: u16,
    state: State<'_, AppState>,
) -> Result<TerminalInfo, AppError> {
    let (_, cwd) = safe_project_path(&project_path, "", false)?;
    let database = pool(&state)?;
    let shell = default_shell();
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    let mut command = CommandBuilder::new(&shell);
    command.cwd(&cwd);
    #[cfg(not(windows))]
    command.arg("-l");
    let child = pair
        .slave
        .spawn_command(command)
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    let id = Uuid::new_v4().to_string();
    let session_id = id.clone();
    let terminal = TerminalSession {
        writer: Arc::new(Mutex::new(writer)),
        master: Arc::new(Mutex::new(pair.master)),
        child: Arc::new(Mutex::new(child)),
    };
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO terminals (id, project_path, cwd, shell, status, created_at) VALUES (?, ?, ?, ?, 'running', ?)")
        .bind(&id)
        .bind(&project_path)
        .bind(cwd.to_string_lossy().as_ref())
        .bind(&shell)
        .bind(now)
        .execute(&database)
        .await?;
    state
        .terminals
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível registrar a sessão".into()))?
        .insert(id.clone(), terminal);
    let database_for_exit = database.clone();
    std::thread::spawn(move || {
        let mut reader = reader;
        let mut buffer = [0_u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(size) => {
                    let data = String::from_utf8_lossy(&buffer[..size]).into_owned();
                    let _ = app.emit(
                        "terminal-output",
                        TerminalOutput {
                            session_id: session_id.clone(),
                            data,
                        },
                    );
                }
            }
        }
        let _ = app.emit(
            "terminal-exit",
            TerminalExit {
                session_id: session_id.clone(),
                code: None,
            },
        );
        let ended_at = Utc::now().to_rfc3339();
        tauri::async_runtime::spawn(async move {
            let _ =
                sqlx::query("UPDATE terminals SET status = 'exited', ended_at = ? WHERE id = ?")
                    .bind(ended_at)
                    .bind(session_id)
                    .execute(&database_for_exit)
                    .await;
        });
    });
    Ok(TerminalInfo {
        id,
        cwd: cwd.to_string_lossy().into_owned(),
        shell,
    })
}

#[tauri::command]
async fn write_terminal(
    session_id: String,
    data: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let terminals = state
        .terminals
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível acessar as sessões".into()))?;
    let terminal = terminals
        .get(&session_id)
        .ok_or_else(|| AppError::Terminal("sessão não encontrada".into()))?;
    let mut writer = terminal
        .writer
        .lock()
        .map_err(|_| AppError::Terminal("writer indisponível".into()))?;
    writer
        .write_all(data.as_bytes())
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    writer
        .flush()
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    Ok(())
}

#[tauri::command]
async fn resize_terminal(
    session_id: String,
    rows: u16,
    cols: u16,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let terminals = state
        .terminals
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível acessar as sessões".into()))?;
    let terminal = terminals
        .get(&session_id)
        .ok_or_else(|| AppError::Terminal("sessão não encontrada".into()))?;
    let master = terminal
        .master
        .lock()
        .map_err(|_| AppError::Terminal("master indisponível".into()))?;
    master
        .resize(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    Ok(())
}

#[tauri::command]
async fn terminate_terminal(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    let terminal = state
        .terminals
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível acessar as sessões".into()))?
        .remove(&session_id);
    if let Some(terminal) = terminal {
        terminal
            .child
            .lock()
            .map_err(|_| AppError::Terminal("child indisponível".into()))?
            .kill()
            .map_err(|error| AppError::Terminal(error.to_string()))?;
        sqlx::query("UPDATE terminals SET status = 'terminated', ended_at = ? WHERE id = ?")
            .bind(Utc::now().to_rfc3339())
            .bind(session_id)
            .execute(&database)
            .await?;
    }
    Ok(())
}

#[tauri::command]
async fn list_terminals(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<TerminalRecord>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, TerminalRecord>("SELECT id, project_path, cwd, shell, status, created_at, ended_at FROM terminals WHERE project_path = ? ORDER BY created_at DESC LIMIT 20")
        .bind(project_path)
        .fetch_all(&database)
        .await?)
}

fn parse_process_command(command: &str) -> Result<(String, Vec<String>), AppError> {
    let mut parts = command.split_whitespace();
    let executable = parts
        .next()
        .ok_or_else(|| AppError::Terminal("o comando do processo não pode ser vazio".into()))?;
    if executable.starts_with('-') {
        return Err(AppError::Terminal("executável de processo inválido".into()));
    }
    Ok((
        executable.to_string(),
        parts.map(ToString::to_string).collect(),
    ))
}

fn detect_process_port(data: &str) -> Option<i64> {
    ["localhost:", "127.0.0.1:", "0.0.0.0:", "port "]
        .iter()
        .find_map(|marker| {
            data.to_ascii_lowercase().find(marker).and_then(|index| {
                let value = data[index + marker.len()..]
                    .chars()
                    .take_while(|character| character.is_ascii_digit())
                    .collect::<String>();
                let port = value.parse::<i64>().ok()?;
                (1..=65_535).contains(&port).then_some(port)
            })
        })
}

fn emit_process_output(
    app: &AppHandle,
    process_id: &str,
    stream: &str,
    data: String,
    database: &SqlitePool,
) {
    if let Some(port) = detect_process_port(&data) {
        let process_id = process_id.to_string();
        let database = database.clone();
        tauri::async_runtime::spawn(async move {
            let _ = sqlx::query("UPDATE processes SET detected_port = ? WHERE id = ?")
                .bind(port)
                .bind(process_id)
                .execute(&database)
                .await;
        });
    }
    let _ = app.emit(
        "process-output",
        ProcessOutput {
            process_id: process_id.to_string(),
            stream: stream.to_string(),
            data,
        },
    );
}

fn spawn_process_reader<R>(
    app: AppHandle,
    database: SqlitePool,
    process_id: String,
    stream: &'static str,
    reader: R,
) where
    R: Read + Send + 'static,
{
    std::thread::spawn(move || {
        let mut reader = BufReader::new(reader);
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => emit_process_output(&app, &process_id, stream, line.clone(), &database),
            }
        }
    });
}

fn configure_process_group(command: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // O processo inicia um grupo próprio para que a interrupção controlada alcance seus filhos.
        unsafe {
            command.pre_exec(|| {
                if libc::setpgid(0, 0) == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        command.creation_flags(CREATE_NEW_PROCESS_GROUP);
    }
}

fn terminate_process_tree(child: &Arc<Mutex<Child>>) -> Result<(), AppError> {
    let mut child = child
        .lock()
        .map_err(|_| AppError::Terminal("processo indisponível".into()))?;
    let pid = child.id().to_string();
    #[cfg(unix)]
    let terminated = Command::new("/bin/kill")
        .args(["-TERM", &format!("-{pid}")])
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    #[cfg(windows)]
    let terminated = Command::new("taskkill")
        .args(["/PID", &pid, "/T", "/F"])
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    if !terminated {
        child
            .kill()
            .map_err(|error| AppError::Terminal(error.to_string()))?;
    }
    Ok(())
}

async fn start_process_runtime(
    app: AppHandle,
    project_path: String,
    command: String,
    agent_session_id: Option<&str>,
    database: SqlitePool,
    processes: Arc<Mutex<HashMap<String, ProcessSession>>>,
) -> Result<ProcessRecord, AppError> {
    let (_, cwd) = safe_project_path(&project_path, "", false)?;
    let (executable, args) = parse_process_command(&command)?;
    let mut process_command = Command::new(&executable);
    process_command
        .args(&args)
        .current_dir(&cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_process_group(&mut process_command);
    let mut child = process_command.spawn().map_err(|error| {
        AppError::Terminal(format!("não foi possível iniciar processo: {error}"))
    })?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let id = Uuid::new_v4().to_string();
    let pid = i64::from(child.id());
    let now = Utc::now().to_rfc3339();
    let command = std::iter::once(executable.as_str())
        .chain(args.iter().map(String::as_str))
        .collect::<Vec<_>>()
        .join(" ");
    if let Err(error) = sqlx::query("INSERT INTO processes (id, project_path, cwd, command, status, pid, agent_session_id, created_at) VALUES (?, ?, ?, ?, 'running', ?, ?, ?)")
        .bind(&id)
        .bind(&project_path)
        .bind(cwd.to_string_lossy().as_ref())
        .bind(&command)
        .bind(pid)
        .bind(agent_session_id)
        .bind(&now)
        .execute(&database)
        .await
    {
        let _ = child.kill();
        return Err(error.into());
    }
    let child = Arc::new(Mutex::new(child));
    processes
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível registrar o processo".into()))?
        .insert(
            id.clone(),
            ProcessSession {
                child: child.clone(),
                project_path: project_path.clone(),
            },
        );
    if let Some(stdout) = stdout {
        spawn_process_reader(app.clone(), database.clone(), id.clone(), "stdout", stdout);
    }
    if let Some(stderr) = stderr {
        spawn_process_reader(app.clone(), database.clone(), id.clone(), "stderr", stderr);
    }
    let database_for_exit = database.clone();
    let processes_for_exit = processes.clone();
    let process_id = id.clone();
    std::thread::spawn(move || {
        let code = loop {
            match child.lock() {
                Ok(mut child) => match child.try_wait() {
                    Ok(Some(status)) => break status.code(),
                    Ok(None) => {}
                    Err(_) => break None,
                },
                Err(_) => break None,
            }
            std::thread::sleep(Duration::from_millis(100));
        };
        let ended_at = Utc::now().to_rfc3339();
        tauri::async_runtime::spawn(async move {
            let _ = sqlx::query("UPDATE processes SET status = CASE WHEN status = 'terminated' THEN status ELSE 'exited' END, ended_at = ? WHERE id = ?")
                .bind(ended_at)
                .bind(&process_id)
                .execute(&database_for_exit)
                .await;
            let _ = app.emit(
                "process-exit",
                ProcessExit {
                    process_id: process_id.clone(),
                    code,
                },
            );
            if let Ok(mut processes) = processes_for_exit.lock() {
                processes.remove(&process_id);
            }
        });
    });
    Ok(ProcessRecord {
        id,
        project_path,
        cwd: cwd.to_string_lossy().into_owned(),
        command,
        status: "running".into(),
        pid: Some(pid),
        detected_port: None,
        agent_session_id: agent_session_id.map(ToString::to_string),
        created_at: now,
        ended_at: None,
    })
}

#[tauri::command]
async fn start_process(
    app: AppHandle,
    project_path: String,
    command: String,
    state: State<'_, AppState>,
) -> Result<ProcessRecord, AppError> {
    let database = pool(&state)?;
    let record = start_process_runtime(
        app,
        project_path,
        command,
        None,
        database.clone(),
        state.processes.clone(),
    )
    .await?;
    audit_user_operation(
        &database,
        &record.project_path,
        "process.start",
        &record.id,
        serde_json::json!({ "command_length": record.command.len(), "pid": record.pid }),
    )
    .await;
    Ok(record)
}

#[tauri::command]
async fn agent_execute_command(
    app: AppHandle,
    project_path: String,
    session_id: String,
    command: String,
    approval_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<ProcessRecord, AppError> {
    let (_, _) = parse_process_command(&command)?;
    let database = pool(&state)?;
    let authorization = authorize_agent_action(
        &database,
        &project_path,
        &session_id,
        "execute-command",
        "process",
        approval_id.as_deref(),
    )
    .await?;
    let record = start_process_runtime(
        app,
        project_path,
        command,
        Some(&session_id),
        database.clone(),
        state.processes.clone(),
    )
    .await?;
    audit_agent_operation(
        &database,
        &record.project_path,
        &session_id,
        "agent.process.start",
        &record.id,
        authorization,
        serde_json::json!({ "command_length": record.command.len(), "pid": record.pid }),
    )
    .await;
    Ok(record)
}

#[tauri::command]
async fn stop_process(
    project_path: String,
    process_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    let child = {
        let processes = state
            .processes
            .lock()
            .map_err(|_| AppError::Terminal("não foi possível acessar os processos".into()))?;
        let process = processes
            .get(&process_id)
            .ok_or_else(|| AppError::Terminal("processo não encontrado ou já encerrado".into()))?;
        if process.project_path != project_path {
            return Err(AppError::Terminal(
                "processo não pertence ao projeto atual".into(),
            ));
        }
        process.child.clone()
    };
    terminate_process_tree(&child)?;
    sqlx::query("UPDATE processes SET status = 'terminated', ended_at = ? WHERE id = ? AND status = 'running'")
        .bind(Utc::now().to_rfc3339())
        .bind(&process_id)
        .execute(&database)
        .await?;
    audit_user_operation(
        &database,
        &project_path,
        "process.stop",
        &process_id,
        serde_json::json!({}),
    )
    .await;
    Ok(())
}

#[tauri::command]
async fn restart_process(
    app: AppHandle,
    project_path: String,
    process_id: String,
    state: State<'_, AppState>,
) -> Result<ProcessRecord, AppError> {
    let database = pool(&state)?;
    let record = sqlx::query_as::<_, ProcessRecord>("SELECT id, project_path, cwd, command, status, pid, detected_port, agent_session_id, created_at, ended_at FROM processes WHERE id = ? AND project_path = ?")
        .bind(&process_id)
        .bind(&project_path)
        .fetch_optional(&database)
        .await?
        .ok_or_else(|| AppError::Terminal("processo não encontrado no projeto atual".into()))?;
    if record.status == "running" {
        let child = {
            let processes = state
                .processes
                .lock()
                .map_err(|_| AppError::Terminal("não foi possível acessar os processos".into()))?;
            processes
                .get(&process_id)
                .map(|process| process.child.clone())
        };
        if let Some(child) = child {
            terminate_process_tree(&child)?;
            sqlx::query("UPDATE processes SET status = 'terminated', ended_at = ? WHERE id = ? AND status = 'running'")
                .bind(Utc::now().to_rfc3339())
                .bind(&process_id)
                .execute(&database)
                .await?;
        }
    }
    let restarted = start_process_runtime(
        app,
        project_path,
        record.command,
        record.agent_session_id.as_deref(),
        database.clone(),
        state.processes.clone(),
    )
    .await?;
    audit_user_operation(
        &database,
        &restarted.project_path,
        "process.restart",
        &process_id,
        serde_json::json!({
            "new_process_id": &restarted.id,
            "command_length": restarted.command.len()
        }),
    )
    .await;
    Ok(restarted)
}

#[tauri::command]
async fn list_processes(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<ProcessRecord>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, ProcessRecord>("SELECT id, project_path, cwd, command, status, pid, detected_port, agent_session_id, created_at, ended_at FROM processes WHERE project_path = ? ORDER BY created_at DESC LIMIT 30")
        .bind(project_path)
        .fetch_all(&database)
        .await?)
}

#[tauri::command]
async fn check_process_health(project_path: String, port: u16) -> Result<bool, AppError> {
    project_root(&project_path)?;
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    Ok(TcpStream::connect_timeout(&address, Duration::from_millis(350)).is_ok())
}

fn run_git(project_path: &str, args: &[&str]) -> Result<String, AppError> {
    let root = project_root(project_path)?;
    let output = Command::new("git")
        .args(args)
        .current_dir(root)
        .output()
        .map_err(|error| AppError::Git(error.to_string()))?;
    if !output.status.success() {
        return Err(AppError::Git(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn run_gh(project_path: &str, args: &[&str]) -> Result<String, AppError> {
    let root = project_root(project_path)?;
    let output = Command::new("gh")
        .args(args)
        .current_dir(root)
        .output()
        .map_err(|error| AppError::Git(format!("GitHub CLI indisponível: {error}")))?;
    if !output.status.success() {
        return Err(AppError::Git(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn parse_gh_json<T: DeserializeOwned>(output: &str) -> Result<T, AppError> {
    serde_json::from_str(output).map_err(AppError::from)
}

#[tauri::command]
async fn github_auth_status(project_path: String) -> Result<GitHubAuthStatus, AppError> {
    let installed = Command::new("gh")
        .arg("--version")
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false);
    if !installed {
        return Ok(GitHubAuthStatus {
            installed: false,
            authenticated: false,
            user: None,
        });
    }
    let user = run_gh(&project_path, &["api", "user", "--jq", ".login"])
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    Ok(GitHubAuthStatus {
        installed,
        authenticated: user.is_some(),
        user,
    })
}

#[tauri::command]
async fn github_repositories(project_path: String) -> Result<Vec<GitHubRepository>, AppError> {
    let output = run_gh(
        &project_path,
        &[
            "repo",
            "list",
            "--limit",
            "30",
            "--json",
            "name,nameWithOwner,description,isPrivate,url",
        ],
    )?;
    parse_gh_json(&output)
}

#[tauri::command]
async fn github_pull_requests(project_path: String) -> Result<Vec<GitHubPullRequest>, AppError> {
    let output = run_gh(
        &project_path,
        &[
            "pr",
            "list",
            "--state",
            "all",
            "--limit",
            "20",
            "--json",
            "number,title,state,url,headRefName,baseRefName,author",
        ],
    )?;
    parse_gh_json(&output)
}

#[tauri::command]
async fn github_create_pull_request(
    project_path: String,
    title: String,
    body: String,
    base: String,
    head: String,
    state: State<'_, AppState>,
) -> Result<GitHubPullRequest, AppError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::Git(
            "o título do pull request não pode ser vazio".into(),
        ));
    }
    let base = validate_git_branch(&base)?;
    let head = validate_git_branch(&head)?;
    let output = run_gh(
        &project_path,
        &[
            "pr",
            "create",
            "--title",
            title,
            "--body",
            body.trim(),
            "--base",
            base,
            "--head",
            head,
            "--json",
            "number,title,state,url,headRefName,baseRefName,author",
        ],
    )?;
    let pull_request: GitHubPullRequest = parse_gh_json(&output)?;
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "github.pull_request.create",
        &pull_request.url,
        serde_json::json!({
            "number": pull_request.number,
            "base": &pull_request.base_ref_name,
            "head": &pull_request.head_ref_name,
        }),
    )
    .await;
    Ok(pull_request)
}

fn parse_git_status(output: &str) -> GitStatus {
    let mut lines = output.lines();
    let header = lines.next().unwrap_or("## HEAD").trim_start_matches("## ");
    let branch = header
        .split("...")
        .next()
        .unwrap_or("HEAD")
        .split(" [")
        .next()
        .unwrap_or("HEAD")
        .to_string();
    let tracking = header.split_once("...").map(|(_, value)| value);
    let upstream = tracking
        .and_then(|value| value.split(" [").next())
        .filter(|value| !value.is_empty())
        .map(ToString::to_string);
    let ahead = header
        .split("ahead ")
        .nth(1)
        .and_then(|value| value.split([',', ']']).next())
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    let behind = header
        .split("behind ")
        .nth(1)
        .and_then(|value| value.split([',', ']']).next())
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    let changes = lines
        .filter(|line| line.len() >= 3)
        .map(|line| {
            let index_status = line[0..1].to_string();
            let worktree_status = line[1..2].to_string();
            let conflicted = index_status == "U"
                || worktree_status == "U"
                || (index_status == "A" && worktree_status == "A")
                || (index_status == "D" && worktree_status == "D");
            GitChange {
                path: line[3..].trim().to_string(),
                index_status,
                worktree_status,
                conflicted,
            }
        })
        .collect();
    GitStatus {
        branch,
        upstream,
        ahead,
        behind,
        changes,
    }
}

#[tauri::command]
async fn git_status(project_path: String) -> Result<GitStatus, AppError> {
    let output = run_git(&project_path, &["status", "--porcelain=v1", "-b"])?;
    Ok(parse_git_status(&output))
}

#[tauri::command]
async fn git_branches(project_path: String) -> Result<Vec<GitBranch>, AppError> {
    let current = run_git(&project_path, &["branch", "--show-current"])?
        .trim()
        .to_string();
    let branches = run_git(
        &project_path,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads/"],
    )?;
    Ok(branches
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(|name| GitBranch {
            name: name.trim().to_string(),
            current: name.trim() == current,
        })
        .collect())
}

#[tauri::command]
async fn git_checkout(
    project_path: String,
    branch: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let branch = validate_git_branch(&branch)?;
    let output = run_git(&project_path, &["switch", branch])?;
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "git.checkout",
        branch,
        serde_json::json!({}),
    )
    .await;
    Ok(output)
}

fn ensure_git_branch_for_sync(status: &GitStatus) -> Result<(), AppError> {
    if status.branch.is_empty() || status.branch == "HEAD" {
        return Err(AppError::Git(
            "a operação remota exige uma branch ativa, não um HEAD destacado".into(),
        ));
    }
    Ok(())
}

fn ensure_git_remote(project_path: &str) -> Result<(), AppError> {
    run_git(project_path, &["remote", "get-url", "origin"])
        .map(|_| ())
        .map_err(|_| AppError::Git("o repositório não possui o remote origin configurado".into()))
}

#[tauri::command]
async fn git_fetch(project_path: String, state: State<'_, AppState>) -> Result<String, AppError> {
    ensure_git_remote(&project_path)?;
    let output = run_git(&project_path, &["fetch", "--all", "--prune"])?;
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "git.fetch",
        "origin",
        serde_json::json!({ "prune": true }),
    )
    .await;
    Ok(output)
}

#[tauri::command]
async fn git_pull(project_path: String, state: State<'_, AppState>) -> Result<String, AppError> {
    let status = parse_git_status(&run_git(
        &project_path,
        &["status", "--porcelain=v1", "-b"],
    )?);
    ensure_git_branch_for_sync(&status)?;
    if status.upstream.is_none() {
        return Err(AppError::Git(
            "a branch atual não possui upstream configurado".into(),
        ));
    }
    let output = run_git(&project_path, &["pull", "--ff-only"])?;
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "git.pull",
        &status.branch,
        serde_json::json!({ "fast_forward_only": true }),
    )
    .await;
    Ok(output)
}

#[tauri::command]
async fn git_push(project_path: String, state: State<'_, AppState>) -> Result<String, AppError> {
    let status = parse_git_status(&run_git(
        &project_path,
        &["status", "--porcelain=v1", "-b"],
    )?);
    ensure_git_branch_for_sync(&status)?;
    ensure_git_remote(&project_path)?;
    let output = run_git(&project_path, &["push", "origin", status.branch.as_str()])?;
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "git.push",
        &status.branch,
        serde_json::json!({ "remote": "origin" }),
    )
    .await;
    Ok(output)
}

fn validate_git_branch(branch: &str) -> Result<&str, AppError> {
    let branch = branch.trim();
    if branch.is_empty()
        || branch.starts_with('-')
        || branch
            .chars()
            .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(AppError::Git("nome de branch inválido".into()));
    }
    Ok(branch)
}

fn parse_git_worktrees(output: &str) -> Vec<GitWorktree> {
    let mut worktrees = Vec::new();
    let mut current: Option<GitWorktree> = None;
    for line in output.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            if let Some(worktree) = current.take() {
                worktrees.push(worktree);
            }
            current = Some(GitWorktree {
                path: path.to_string(),
                head: String::new(),
                branch: None,
                bare: false,
            });
        } else if let Some(head) = line.strip_prefix("HEAD ") {
            if let Some(worktree) = current.as_mut() {
                worktree.head = head.to_string();
            }
        } else if let Some(branch) = line.strip_prefix("branch refs/heads/") {
            if let Some(worktree) = current.as_mut() {
                worktree.branch = Some(branch.to_string());
            }
        } else if line == "bare" {
            if let Some(worktree) = current.as_mut() {
                worktree.bare = true;
            }
        }
    }
    if let Some(worktree) = current {
        worktrees.push(worktree);
    }
    worktrees
}

#[tauri::command]
async fn git_worktrees(project_path: String) -> Result<Vec<GitWorktree>, AppError> {
    let output = run_git(&project_path, &["worktree", "list", "--porcelain"])?;
    Ok(parse_git_worktrees(&output))
}

fn parse_git_history(output: &str) -> Vec<GitCommit> {
    output
        .lines()
        .filter_map(|line| {
            let mut fields = line.splitn(5, '\t');
            Some(GitCommit {
                hash: fields.next()?.to_string(),
                short_hash: fields.next()?.to_string(),
                author: fields.next()?.to_string(),
                date: fields.next()?.to_string(),
                subject: fields.next()?.to_string(),
            })
        })
        .collect()
}

#[tauri::command]
async fn git_history(project_path: String, limit: u16) -> Result<Vec<GitCommit>, AppError> {
    let limit = limit.clamp(1, 100).to_string();
    let format = "--pretty=format:%H%x09%h%x09%an%x09%aI%x09%s";
    let output = match run_git(&project_path, &["log", "-n", limit.as_str(), format]) {
        Ok(output) => output,
        Err(AppError::Git(message))
            if message.contains("does not have any commits")
                || message.contains("no commits yet") =>
        {
            return Ok(Vec::new());
        }
        Err(error) => return Err(error),
    };
    Ok(parse_git_history(&output))
}

fn worktree_target(project_path: &str, requested_path: &str) -> Result<PathBuf, AppError> {
    let root = project_root(project_path)?;
    let requested_path = requested_path.trim();
    if requested_path.is_empty() {
        return Err(AppError::Git(
            "o caminho do worktree não pode ser vazio".into(),
        ));
    }
    let requested = PathBuf::from(requested_path);
    let candidate = if requested.is_absolute() {
        requested
    } else {
        root.parent().unwrap_or(root.as_path()).join(requested)
    };
    let parent = candidate
        .parent()
        .ok_or_else(|| AppError::Git("o diretório pai do worktree é inválido".into()))?;
    let parent = fs::canonicalize(parent)
        .map_err(|_| AppError::Git("o diretório pai do worktree precisa existir".into()))?;
    let name = candidate
        .file_name()
        .ok_or_else(|| AppError::Git("o worktree precisa ter um nome".into()))?;
    let target = parent.join(name);
    if target == root || target.exists() {
        return Err(AppError::Git(
            "o caminho do worktree já existe ou é o projeto atual".into(),
        ));
    }
    Ok(target)
}

#[tauri::command]
async fn git_create_worktree(
    project_path: String,
    path: String,
    branch: String,
    state: State<'_, AppState>,
) -> Result<GitWorktree, AppError> {
    let branch = validate_git_branch(&branch)?;
    let target = worktree_target(&project_path, &path)?;
    let target_string = target.to_string_lossy().into_owned();
    let branch_ref = format!("refs/heads/{branch}");
    let branch_exists = run_git(
        &project_path,
        &["show-ref", "--verify", branch_ref.as_str()],
    )
    .is_ok();
    if branch_exists {
        run_git(
            &project_path,
            &["worktree", "add", target_string.as_str(), branch],
        )?;
    } else {
        run_git(
            &project_path,
            &["worktree", "add", "-b", branch, target_string.as_str()],
        )?;
    }
    let database = pool(&state)?;
    sqlx::query("INSERT INTO git_worktrees (id, project_path, path, branch, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(&project_path)
        .bind(&target_string)
        .bind(branch)
        .bind(Utc::now().to_rfc3339())
        .execute(&database)
        .await?;
    audit_user_operation(
        &database,
        &project_path,
        "git.worktree.create",
        &target_string,
        serde_json::json!({ "branch": branch }),
    )
    .await;
    Ok(GitWorktree {
        path: target_string,
        head: String::new(),
        branch: Some(branch.to_string()),
        bare: false,
    })
}

#[tauri::command]
async fn git_diff(project_path: String, staged: bool) -> Result<String, AppError> {
    if staged {
        run_git(&project_path, &["diff", "--cached", "--no-ext-diff"])
    } else {
        run_git(&project_path, &["diff", "--no-ext-diff"])
    }
}

fn validate_git_path(path: &str) -> Result<&str, AppError> {
    let trimmed = path.trim();
    let requested = Path::new(trimmed);
    if trimmed.is_empty()
        || requested.is_absolute()
        || requested.components().any(|component| {
            matches!(
                component,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return Err(AppError::Git("caminho Git inválido".into()));
    }
    Ok(trimmed)
}

#[tauri::command]
async fn git_show_file(project_path: String, path: String) -> Result<String, AppError> {
    let path = validate_git_path(&path)?;
    let revision_path = format!("HEAD:{path}");
    run_git(&project_path, &["show", revision_path.as_str()])
}

#[tauri::command]
async fn git_stage(
    project_path: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(AppError::Git(
            "o caminho do arquivo não pode ser vazio".into(),
        ));
    }
    run_git(&project_path, &["add", "--", path])?;
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "git.stage",
        path,
        serde_json::json!({}),
    )
    .await;
    Ok(())
}

#[tauri::command]
async fn git_unstage(
    project_path: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(AppError::Git(
            "o caminho do arquivo não pode ser vazio".into(),
        ));
    }
    run_git(&project_path, &["restore", "--staged", "--", path])?;
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "git.unstage",
        path,
        serde_json::json!({}),
    )
    .await;
    Ok(())
}

#[tauri::command]
async fn git_commit(
    project_path: String,
    message: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let message = message.trim();
    if message.is_empty() {
        return Err(AppError::Git(
            "a mensagem do commit não pode ser vazia".into(),
        ));
    }
    let output = run_git(&project_path, &["commit", "-m", message])?;
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "git.commit",
        "repository",
        serde_json::json!({ "message_length": message.len() }),
    )
    .await;
    Ok(output)
}

fn should_skip_search_path(path: &Path) -> bool {
    path.components().any(|component| match component {
        Component::Normal(name) => {
            matches!(name.to_str(), Some(".git" | "node_modules" | "target"))
        }
        _ => false,
    })
}

fn search_directory(
    root: &Path,
    directory: &Path,
    query: &str,
    results: &mut Vec<SearchResult>,
) -> Result<(), AppError> {
    let relative_directory = directory.strip_prefix(root).unwrap_or(directory);
    if results.len() >= 500 || should_skip_search_path(relative_directory) {
        return Ok(());
    }
    for entry in fs::read_dir(directory)? {
        if results.len() >= 500 {
            break;
        }
        let entry = entry?;
        let path = entry.path();
        let file_type = entry.file_type()?;
        let relative = path.strip_prefix(root).unwrap_or(&path);
        if file_type.is_symlink() || should_skip_search_path(relative) {
            continue;
        }
        if file_type.is_dir() {
            search_directory(root, &path, query, results)?;
            continue;
        }
        if !file_type.is_file() {
            continue;
        }
        let metadata = entry.metadata()?;
        if metadata.len() > 2 * 1024 * 1024 {
            continue;
        }
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        let relative = relative.to_string_lossy().replace('\\', "/");
        for (line_index, line) in content.lines().enumerate() {
            let mut offset = 0;
            while let Some(found) = line[offset..].find(query) {
                results.push(SearchResult {
                    path: relative.clone(),
                    line: line_index + 1,
                    column: offset + found + 1,
                    preview: line.trim().chars().take(240).collect(),
                });
                if results.len() >= 500 {
                    return Ok(());
                }
                offset += found + query.len();
                if offset >= line.len() {
                    break;
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn search_project(
    project_path: String,
    query: String,
) -> Result<Vec<SearchResult>, AppError> {
    let root = project_root(&project_path)?;
    let query = query.trim();
    if query.is_empty() || query.len() > 200 {
        return Ok(Vec::new());
    }
    let mut results = Vec::new();
    search_directory(&root, &root, query, &mut results)?;
    Ok(results)
}

#[tauri::command]
async fn save_workspace_panel(
    panel: WorkspacePanelInput,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    let now = Utc::now().to_rfc3339();
    let data = serde_json::to_string(&panel.data)?;
    sqlx::query("INSERT INTO workspace_panels (id, workspace_id, kind, title, x, y, width, height, data, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET x=excluded.x, y=excluded.y, width=excluded.width, height=excluded.height, data=excluded.data, updated_at=excluded.updated_at")
        .bind(panel.id).bind(panel.workspace_id).bind(panel.kind).bind(panel.title).bind(panel.x).bind(panel.y).bind(panel.width).bind(panel.height).bind(data).bind(now).execute(&database).await?;
    Ok(())
}

#[tauri::command]
async fn list_workspace_panels(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<WorkspacePanel>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, WorkspacePanel>("SELECT id, workspace_id, kind, title, x, y, width, height, data, updated_at FROM workspace_panels WHERE workspace_id = ? ORDER BY updated_at ASC").bind(workspace_id).fetch_all(&database).await?)
}

#[tauri::command]
async fn delete_workspace_panel(
    panel_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    sqlx::query("DELETE FROM workspace_panels WHERE id = ?")
        .bind(panel_id)
        .execute(&database)
        .await?;
    Ok(())
}

#[tauri::command]
async fn save_workspace_connection(
    connection: WorkspaceConnectionInput,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    sqlx::query(
        "INSERT INTO workspace_connections (id, workspace_id, source_panel_id, target_panel_id, label) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET source_panel_id=excluded.source_panel_id, target_panel_id=excluded.target_panel_id, label=excluded.label",
    )
    .bind(connection.id)
    .bind(connection.workspace_id)
    .bind(connection.source_panel_id)
    .bind(connection.target_panel_id)
    .bind(connection.label)
    .execute(&database)
    .await?;
    Ok(())
}

#[tauri::command]
async fn list_workspace_connections(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<WorkspaceConnectionRecord>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, WorkspaceConnectionRecord>(
        "SELECT id, workspace_id, source_panel_id, target_panel_id, label FROM workspace_connections WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_all(&database)
    .await?)
}

#[tauri::command]
async fn delete_workspace_connection(
    connection_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    sqlx::query("DELETE FROM workspace_connections WHERE id = ?")
        .bind(connection_id)
        .execute(&database)
        .await?;
    Ok(())
}

#[tauri::command]
async fn load_editor_state(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<Option<EditorState>, AppError> {
    let database = pool(&state)?;
    let row = sqlx::query_as::<_, EditorStateRow>(
        "SELECT open_files, active_file FROM editor_states WHERE workspace_id = ?",
    )
    .bind(workspace_id)
    .fetch_optional(&database)
    .await?;
    row.map(|value| {
        let open_files = serde_json::from_str::<Vec<String>>(&value.open_files)?;
        Ok(EditorState {
            open_files,
            active_file: value.active_file,
        })
    })
    .transpose()
}

#[tauri::command]
async fn save_editor_state(
    workspace_id: String,
    editor_state: EditorState,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    let open_files = serde_json::to_string(&editor_state.open_files)?;
    let active_file = editor_state
        .active_file
        .filter(|file| editor_state.open_files.contains(file));
    sqlx::query("INSERT INTO editor_states (workspace_id, open_files, active_file, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id) DO UPDATE SET open_files=excluded.open_files, active_file=excluded.active_file, updated_at=excluded.updated_at")
        .bind(workspace_id)
        .bind(open_files)
        .bind(active_file)
        .bind(Utc::now().to_rfc3339())
        .execute(&database)
        .await?;
    Ok(())
}

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter("cactos_ide=info")
        .with_target(false)
        .compact()
        .init();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            initialize_runtime,
            list_projects,
            touch_project,
            create_project,
            create_workspace,
            list_workspaces,
            list_directory,
            read_file,
            write_file,
            agent_write_file,
            watch_project_files,
            unwatch_project_files,
            create_terminal,
            write_terminal,
            resize_terminal,
            terminate_terminal,
            list_terminals,
            start_process,
            agent_execute_command,
            stop_process,
            restart_process,
            list_processes,
            check_process_health,
            git_status,
            git_branches,
            git_checkout,
            git_fetch,
            git_pull,
            git_push,
            git_worktrees,
            git_create_worktree,
            git_history,
            github_auth_status,
            github_repositories,
            github_pull_requests,
            github_create_pull_request,
            git_diff,
            git_show_file,
            git_stage,
            git_unstage,
            git_commit,
            search_project,
            detect_agents,
            get_permission_policy,
            set_permission_profile,
            set_permission_scope,
            list_approvals,
            resolve_approval,
            start_agent_session,
            resume_agent_session,
            list_agent_sessions,
            stop_agent_session,
            send_agent_message,
            list_agent_messages,
            update_agent_message,
            dispatch_agent_message,
            save_shared_context,
            list_shared_context,
            delete_shared_context,
            save_workspace_panel,
            list_workspace_panels,
            delete_workspace_panel,
            save_workspace_connection,
            list_workspace_connections,
            delete_workspace_connection,
            load_editor_state,
            save_editor_state
        ])
        .run(tauri::generate_context!())
        .expect("erro ao executar Cactos IDE");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_root(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("cactos-ide-{name}-{}", Uuid::new_v4()))
    }

    #[test]
    fn resolve_arquivo_dentro_do_projeto() {
        let root = test_root("inside");
        fs::create_dir_all(&root).expect("criar diretório de teste");
        let file = root.join("README.md");
        fs::write(&file, "# teste").expect("criar arquivo de teste");

        let (_, resolved) =
            safe_project_path(root.to_str().unwrap(), "README.md", false).expect("arquivo válido");
        assert_eq!(resolved, fs::canonicalize(file).unwrap());
        fs::remove_dir_all(root).expect("limpar diretório de teste");
    }

    #[test]
    fn rejeita_traversal_fora_do_projeto() {
        let root = test_root("escape");
        let outside = root
            .parent()
            .unwrap()
            .join(format!("cactos-ide-outside-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).expect("criar raiz de teste");
        fs::create_dir_all(&outside).expect("criar diretório externo");
        fs::write(outside.join("secret.txt"), "segredo").expect("criar arquivo externo");

        let result = safe_project_path(root.to_str().unwrap(), "../".to_string().as_str(), false);
        assert!(result.is_err());
        fs::remove_dir_all(root).expect("limpar raiz de teste");
        fs::remove_dir_all(outside).expect("limpar diretório externo");
    }

    #[test]
    fn filtra_diretorios_ignorados_pelo_watcher() {
        let root = PathBuf::from("/tmp/cactos-ide-project");
        assert!(is_ignored_watch_path(&root, &root.join(".git/index")));
        assert!(is_ignored_watch_path(
            &root,
            &root.join("node_modules/pkg/index.js")
        ));
        assert!(is_ignored_watch_path(&root, &root.join("target/debug/app")));
        assert!(!is_ignored_watch_path(&root, &root.join("src/main.rs")));
    }

    #[test]
    fn interpreta_status_porcelain_do_git() {
        let status = parse_git_status(
            "## feature/git...origin/feature/git [ahead 2, behind 1]\n M src/lib.rs\nA  src/new.rs\n?? notas.md\nUU conflito.rs\n",
        );
        assert_eq!(status.branch, "feature/git");
        assert_eq!(status.upstream.as_deref(), Some("origin/feature/git"));
        assert_eq!(status.ahead, 2);
        assert_eq!(status.behind, 1);
        assert_eq!(status.changes.len(), 4);
        assert_eq!(status.changes[0].path, "src/lib.rs");
        assert_eq!(status.changes[0].worktree_status, "M");
        assert_eq!(status.changes[1].index_status, "A");
        assert_eq!(status.changes[2].path, "notas.md");
        assert!(status.changes[3].conflicted);
    }

    #[test]
    fn interpreta_historico_de_commits() {
        let history = parse_git_history(
            "0123456789012345678901234567890123456789\t0123456\tCactos IDE\t2026-10-23T12:00:00-03:00\tfeat: histórico\n",
        );
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].hash, "0123456789012345678901234567890123456789");
        assert_eq!(history[0].short_hash, "0123456");
        assert_eq!(history[0].subject, "feat: histórico");
        assert_eq!(history[0].author, "Cactos IDE");
    }

    #[test]
    fn interpreta_respostas_tipadas_do_github() {
        let repositories: Vec<GitHubRepository> = parse_gh_json(
            r#"[{"name":"ide","nameWithOwner":"acme/ide","description":"IDE","isPrivate":true,"url":"https://github.com/acme/ide"}]"#,
        )
        .expect("interpretar repositórios");
        assert_eq!(repositories[0].name_with_owner, "acme/ide");
        assert!(repositories[0].is_private);
        let pull_requests: Vec<GitHubPullRequest> = parse_gh_json(
            r#"[{"number":7,"title":"feat","state":"OPEN","url":"https://github.com/acme/ide/pull/7","headRefName":"feature","baseRefName":"main","author":{"login":"yago"}}]"#,
        )
        .expect("interpretar pull requests");
        assert_eq!(pull_requests[0].number, 7);
        assert_eq!(pull_requests[0].author.as_ref().unwrap().login, "yago");
    }

    #[test]
    fn preserva_capacidades_de_adaptador_detectado() {
        let adapter = detect_agent_adapter(
            "test-agent",
            "test",
            "Agente de teste",
            "definitely-not-installed-cactos-ide-agent",
            &["headless", "streaming-events"],
            "test protocol",
        );
        assert!(!adapter.installed);
        assert_eq!(adapter.version, None);
        assert_eq!(adapter.capabilities, ["headless", "streaming-events"]);
        assert_eq!(adapter.protocol, "test protocol");
    }

    #[test]
    fn extrai_texto_de_eventos_claude_stream_json() {
        let assistant = serde_json::json!({
            "type": "assistant",
            "message": {"content": [{"type": "text", "text": "CLAUDE_OK"}]}
        });
        let result = serde_json::json!({"type": "result", "result": "CLAUDE_RESULT_OK"});

        assert_eq!(
            agent_event_content(&assistant).as_deref(),
            Some("CLAUDE_OK")
        );
        assert_eq!(
            agent_event_content(&result).as_deref(),
            Some("CLAUDE_RESULT_OK")
        );
    }

    #[tokio::test]
    async fn persiste_e_remove_conexoes_e_paineis_de_workspace() {
        let database = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .expect("abrir SQLite de teste");
        sqlx::migrate!()
            .run(&database)
            .await
            .expect("aplicar migrations");
        let now = Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'P1', '/test/p1', ?, ?)")
            .bind(&now).bind(&now).execute(&database).await.unwrap();
        sqlx::query("INSERT INTO workspaces (id, project_id, name, created_at, updated_at) VALUES ('w1', 'p1', 'Main', ?, ?)")
            .bind(&now).bind(&now).execute(&database).await.unwrap();
        sqlx::query("INSERT INTO workspace_panels (id, workspace_id, kind, title, x, y, width, height, data, updated_at) VALUES ('panel-1', 'w1', 'note', 'Nota 1', 10.0, 20.0, 200.0, 150.0, '{}', ?)")
            .bind(&now).execute(&database).await.unwrap();
        sqlx::query("INSERT INTO workspace_connections (id, workspace_id, source_panel_id, target_panel_id, label) VALUES ('c1', 'w1', 'panel-1', 'panel-2', 'fluxo')")
            .execute(&database).await.unwrap();

        let count_p: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM workspace_panels WHERE workspace_id = 'w1'")
                .fetch_one(&database)
                .await
                .unwrap();
        let count_c: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM workspace_connections WHERE workspace_id = 'w1'",
        )
        .fetch_one(&database)
        .await
        .unwrap();
        assert_eq!(count_p, 1);
        assert_eq!(count_c, 1);

        sqlx::query("DELETE FROM workspace_connections WHERE id = 'c1'")
            .execute(&database)
            .await
            .unwrap();
        sqlx::query("DELETE FROM workspace_panels WHERE id = 'panel-1'")
            .execute(&database)
            .await
            .unwrap();

        let count_p2: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM workspace_panels WHERE workspace_id = 'w1'")
                .fetch_one(&database)
                .await
                .unwrap();
        let count_c2: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM workspace_connections WHERE workspace_id = 'w1'",
        )
        .fetch_one(&database)
        .await
        .unwrap();
        assert_eq!(count_p2, 0);
        assert_eq!(count_c2, 0);
    }

    #[test]
    fn restringe_parametros_das_sessoes_gemini_read_only() {
        let start = gemini_args("read-only", None);
        let resume = gemini_args("read-only", Some("session-1"));

        assert!(start
            .windows(2)
            .any(|pair| pair[0] == "--approval-mode" && pair[1] == "plan"));
        assert!(start.iter().any(|argument| argument == "--output-format"));
        assert!(!start.iter().any(|argument| argument == "-r"));
        assert!(resume
            .windows(2)
            .any(|pair| pair[0] == "-r" && pair[1] == "session-1"));
        assert!(resume
            .windows(2)
            .any(|pair| pair[0] == "--approval-mode" && pair[1] == "plan"));
    }

    #[test]
    fn restringe_ferramentas_das_sessoes_claude_read_only() {
        let start = claude_args("read-only", None);
        let resume = claude_args("read-only", Some("session-1"));

        assert!(start
            .windows(2)
            .any(|pair| pair[0] == "--tools" && pair[1] == "Read,Glob,Grep"));
        assert!(!start.iter().any(|argument| argument == "--resume"));
        assert!(resume
            .windows(2)
            .any(|pair| pair[0] == "--tools" && pair[1] == "Read,Glob,Grep"));
        assert!(resume
            .windows(2)
            .any(|pair| pair[0] == "--resume" && pair[1] == "session-1"));
    }

    #[test]
    fn configura_host_de_permissoes_para_claude_workspace_write() {
        let args = claude_args("workspace-write", None);

        assert!(args
            .windows(2)
            .any(|pair| pair[0] == "--permission-prompts" && pair[1] == "host"));
        assert!(args
            .windows(2)
            .any(|pair| pair[0] == "--permission-prompt-tool" && pair[1] == "stdio"));
        assert!(args
            .windows(2)
            .any(|pair| pair[0] == "--tools" && pair[1] == "Read,Glob,Grep,Edit,Write"));
        assert!(args.iter().any(|argument| argument == "--restricted"));
        assert!(!args.iter().any(|argument| argument.contains("Bash")));
    }

    #[test]
    fn valida_alvo_de_escrita_do_claude_no_projeto() {
        let root = test_root("claude-permission-target");
        fs::create_dir_all(root.join("src")).expect("criar projeto temporário");
        let project_path = root.to_str().expect("caminho UTF-8");

        let target = claude_tool_target(
            project_path,
            "Write",
            &serde_json::json!({ "file_path": root.join("src/new.ts") }),
        )
        .expect("aceitar escrita interna");
        assert_eq!(target, "src/new.ts");
        assert!(claude_tool_target(
            project_path,
            "Write",
            &serde_json::json!({ "file_path": root.join("../outside.ts") }),
        )
        .is_err());
        assert!(claude_tool_target(
            project_path,
            "Bash",
            &serde_json::json!({ "command": "touch unsafe" }),
        )
        .is_err());
    }

    #[test]
    fn aplica_regras_basicas_do_permission_engine() {
        assert_eq!(validate_permission_profile("balanced").unwrap(), "balanced");
        assert!(validate_permission_profile("unknown").is_err());
        assert_eq!(
            validate_permission_scope("workspace-write").unwrap(),
            "workspace-write"
        );
        assert!(scope_is_authorized(
            "[\"workspace-write\"]",
            "workspace-write"
        ));
        assert!(!scope_is_authorized("[]", "workspace-write"));
        assert_eq!(
            validate_agent_sandbox("workspace-write").unwrap(),
            "workspace-write"
        );
        assert!(validate_agent_sandbox("danger-full-access").is_err());
        assert_eq!(validate_message_type("TASK_ASSIGN").unwrap(), "TASK_ASSIGN");
        assert!(validate_message_type("UNKNOWN").is_err());
        assert_eq!(validate_context_scope("agent").unwrap(), "agent");
        assert!(validate_context_kind("secret").is_err());
    }

    #[tokio::test]
    async fn aplica_todas_as_migrations_em_sqlite_em_memoria() {
        let database = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .expect("abrir SQLite de teste");
        sqlx::migrate!()
            .run(&database)
            .await
            .expect("aplicar migrations");
        let tables: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('agents', 'agent_messages', 'agent_sessions', 'projects', 'editor_states', 'terminals', 'git_worktrees', 'processes', 'permissions', 'approvals', 'audit_events', 'message_bus_messages', 'shared_context', 'claude_permission_requests') ORDER BY name",
        )
        .fetch_all(&database)
        .await
        .expect("listar tabelas");
        assert_eq!(
            tables,
            [
                "agent_messages",
                "agent_sessions",
                "agents",
                "approvals",
                "audit_events",
                "claude_permission_requests",
                "editor_states",
                "git_worktrees",
                "message_bus_messages",
                "permissions",
                "processes",
                "projects",
                "shared_context",
                "terminals"
            ]
        );
        let process_columns: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('processes') ORDER BY cid")
                .fetch_all(&database)
                .await
                .expect("listar colunas de processos");
        assert!(process_columns
            .iter()
            .any(|column| column == "agent_session_id"));
    }

    #[tokio::test]
    async fn insere_mensagem_com_indice_de_dedupe_parcial() {
        let database = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .expect("abrir SQLite de teste");
        sqlx::migrate!()
            .run(&database)
            .await
            .expect("aplicar migrations");

        sqlx::query("INSERT INTO message_bus_messages (id, project_path, sender_type, recipient_type, message_type, payload, status, attempts, max_attempts, created_at) VALUES (?, ?, 'user', 'agent', 'MESSAGE', ?, 'queued', 0, 3, ?) ON CONFLICT DO NOTHING")
            .bind("message-regression")
            .bind("/tmp/workflow-project")
            .bind(r#"{"text":"teste"}"#)
            .bind(Utc::now().to_rfc3339())
            .execute(&database)
            .await
            .expect("inserir mensagem sem dedupe");

        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM message_bus_messages")
            .fetch_one(&database)
            .await
            .expect("contar mensagens");
        assert_eq!(count, 1);
    }

    #[tokio::test]
    async fn registra_operacao_do_usuario_sem_conteudo_sensivel() {
        let database = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .expect("abrir SQLite de teste");
        sqlx::migrate!()
            .run(&database)
            .await
            .expect("aplicar migrations");

        audit_user_operation(
            &database,
            "/tmp/workflow-project",
            "file.write",
            "src/main.rs",
            serde_json::json!({ "bytes": 42 }),
        )
        .await;

        let row: (String, String, String, String, String) =
            sqlx::query_as("SELECT actor_type, action, target, outcome, details FROM audit_events")
                .fetch_one(&database)
                .await
                .expect("consultar auditoria");
        assert_eq!(row.0, "user");
        assert_eq!(row.1, "file.write");
        assert_eq!(row.2, "src/main.rs");
        assert_eq!(row.3, "allowed");
        assert_eq!(row.4, r#"{"bytes":42}"#);
    }

    #[tokio::test]
    async fn exige_aprovacao_para_ferramenta_de_agente_e_aceita_aprovacao_decidida() {
        let database = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .expect("abrir SQLite de teste");
        sqlx::migrate!()
            .run(&database)
            .await
            .expect("aplicar migrations");
        let now = Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO agent_sessions (id, agent_id, project_path, cwd, status, sandbox, created_at, started_at) VALUES ('session-1', 'codex', '/tmp/project', '/tmp/project', 'running', 'workspace-write', ?, ?)")
            .bind(&now)
            .bind(&now)
            .execute(&database)
            .await
            .expect("criar sessão de teste");

        let denied = authorize_agent_action(
            &database,
            "/tmp/project",
            "session-1",
            "workspace-write",
            "src/main.rs",
            None,
        )
        .await;
        assert!(
            matches!(denied, Err(AppError::Permission(message)) if message.contains("exige aprovação"))
        );
        let approval_id: String =
            sqlx::query_scalar("SELECT id FROM approvals WHERE session_id = 'session-1'")
                .fetch_one(&database)
                .await
                .expect("consultar aprovação criada");
        sqlx::query("UPDATE approvals SET status = 'approved', decided_at = ?, decided_by = 'user' WHERE id = ?")
            .bind(&now)
            .bind(&approval_id)
            .execute(&database)
            .await
            .expect("aprovar ferramenta");

        let approved = authorize_agent_action(
            &database,
            "/tmp/project",
            "session-1",
            "workspace-write",
            "src/main.rs",
            Some(&approval_id),
        )
        .await
        .expect("usar aprovação existente");
        assert_eq!(approved, "approved");
    }

    #[test]
    fn valida_comando_e_detecta_porta_de_processo() {
        let (executable, args) = parse_process_command("pnpm dev --host 127.0.0.1").unwrap();
        assert_eq!(executable, "pnpm");
        assert_eq!(args, ["dev", "--host", "127.0.0.1"]);
        assert_eq!(
            detect_process_port("ready at http://localhost:4173/"),
            Some(4173)
        );
        assert_eq!(detect_process_port("listening on port 3000"), Some(3000));
        assert_eq!(detect_process_port("sem servidor"), None);
        assert!(parse_process_command("").is_err());
    }

    #[test]
    fn executa_comandos_git_em_projeto_temporario() {
        let root = test_root("git");
        fs::create_dir_all(&root).expect("criar projeto temporário");
        let project_path = root.to_str().expect("caminho UTF-8");
        run_git(project_path, &["init"]).expect("inicializar git");
        run_git(
            project_path,
            &["config", "user.email", "cactos-ide@test.invalid"],
        )
        .expect("configurar email de teste");
        run_git(project_path, &["config", "user.name", "Cactos IDE Test"])
            .expect("configurar nome de teste");
        fs::write(root.join("README.md"), "# teste\n").expect("criar arquivo");

        let initial = parse_git_status(
            &run_git(project_path, &["status", "--porcelain=v1", "-b"])
                .expect("consultar status inicial"),
        );
        assert_eq!(initial.changes[0].path, "README.md");
        run_git(project_path, &["add", "--", "README.md"]).expect("adicionar arquivo");
        run_git(project_path, &["commit", "-m", "teste inicial"]).expect("criar commit");
        let history = parse_git_history(
            &run_git(
                project_path,
                &[
                    "log",
                    "-n",
                    "10",
                    "--pretty=format:%H%x09%h%x09%an%x09%aI%x09%s",
                ],
            )
            .expect("consultar histórico"),
        );
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].subject, "teste inicial");
        assert_eq!(
            run_git(project_path, &["show", "HEAD:README.md"]).unwrap(),
            "# teste\n"
        );
        assert_eq!(
            run_git(
                project_path,
                &["for-each-ref", "--format=%(refname:short)", "refs/heads/"]
            )
            .unwrap()
            .lines()
            .count(),
            1
        );
        let worktree_root = test_root("worktree");
        let worktree_path = fs::canonicalize(worktree_root.parent().unwrap())
            .expect("canonicalizar pai do worktree")
            .join(worktree_root.file_name().unwrap());
        let worktree_path = worktree_path.to_str().expect("caminho UTF-8");
        run_git(
            project_path,
            &["worktree", "add", "-b", "feature/test", worktree_path],
        )
        .expect("criar worktree");
        let worktrees = parse_git_worktrees(
            &run_git(project_path, &["worktree", "list", "--porcelain"]).expect("listar worktrees"),
        );
        assert!(
            worktrees.iter().any(|worktree| {
                worktree.path == worktree_path && worktree.branch.as_deref() == Some("feature/test")
            }),
            "worktrees encontrados: {worktrees:?}"
        );
        run_git(
            project_path,
            &["worktree", "remove", "--force", worktree_path],
        )
        .expect("remover worktree");
        let clean = parse_git_status(
            &run_git(project_path, &["status", "--porcelain=v1", "-b"])
                .expect("consultar status final"),
        );
        assert!(clean.changes.is_empty());
        fs::remove_dir_all(root).expect("limpar projeto temporário");
    }

    #[test]
    fn busca_texto_em_arquivos_e_ignora_dependencias() {
        let root = test_root("search");
        let source = root.join("src");
        let dependencies = root.join("node_modules");
        fs::create_dir_all(&source).expect("criar source");
        fs::create_dir_all(&dependencies).expect("criar dependências");
        fs::write(source.join("main.ts"), "const needle = true;\nneedle();\n")
            .expect("criar fonte");
        fs::write(dependencies.join("ignored.ts"), "needle\n").expect("criar dependência");
        let mut results = Vec::new();
        search_directory(&root, &root, "needle", &mut results).expect("buscar arquivos");
        assert_eq!(results.len(), 2);
        assert!(results.iter().all(|result| result.path == "src/main.ts"));
        assert_eq!(results[0].line, 1);
        assert_eq!(results[1].column, 1);
        fs::remove_dir_all(root).expect("limpar projeto de busca");
    }

    #[test]
    fn rejeita_caminho_git_fora_do_projeto() {
        assert!(validate_git_path("../segredo").is_err());
        assert!(validate_git_path("/tmp/segredo").is_err());
        assert_eq!(validate_git_path("src/main.rs").unwrap(), "src/main.rs");
        assert!(validate_git_branch("feature branch").is_err());
        assert_eq!(
            validate_git_branch("feature/backend").unwrap(),
            "feature/backend"
        );
    }
}
