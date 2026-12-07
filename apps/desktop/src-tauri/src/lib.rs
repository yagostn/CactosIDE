mod agent_activity;
mod agent_detection;
mod agent_models;
mod agent_permissions;
mod cli_sessions;
use agent_permissions::PermissionMode;
mod agent_usage;
mod browser;
mod checkpoints;
mod exec_link;
mod flow_templates;
mod flows;
mod host_processes;
mod mcp_hub;
mod mcp_inject;
mod media;
mod notifications;
mod orch_commands;
mod orch_engine;
mod orch_fallback;
mod orch_model;
mod orch_store;
mod profiles;
mod qa;
mod router;
mod secrets;
mod tenancy;
mod workspace_context;
mod workspace_tools;

use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    path::{Component, Path, PathBuf},
    process::{Child, ChildStdin, Command, Output, Stdio},
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

use std::sync::atomic::{AtomicBool, Ordering};

use chrono::Utc;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
    Connection, FromRow, SqlitePool,
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, State};
use thiserror::Error;
use tracing::info;
use uuid::Uuid;

pub struct TerminalSession {
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    child: Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
    killer: Arc<Mutex<Box<dyn portable_pty::ChildKiller + Send + Sync>>>,
    output: Arc<Mutex<String>>,
}

struct SpawnedTerminalPty {
    master: Box<dyn MasterPty + Send>,
    reader: Box<dyn Read + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

/// Ambiente do terminal embutido: cores completas para as CLIs de agente e nenhum rastro da sessão que abriu a Cactos.
/// Sem isso, o app aberto de dentro de outro agente/terminal herdava `NO_COLOR`/`FORCE_COLOR` (CLIs em preto e branco)
/// e marcadores como `CLAUDE_CODE_CHILD_SESSION` (o Claude Code desligava recursos achando que era uma sessão filha).
fn apply_terminal_environment(command: &mut CommandBuilder) {
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    // Executar um CLI por caminho absoluto ainda pode exigir `node` via /usr/bin/env.
    // Completa o PATH limitado do Finder sem remover ou reordenar as entradas do usuário.
    let mut search_path = std::env::var_os("PATH")
        .map(|value| std::env::split_paths(&value).collect::<Vec<_>>())
        .unwrap_or_default();
    #[cfg(not(windows))]
    {
        for directory in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
            let path = PathBuf::from(directory);
            if path.is_dir() && !search_path.contains(&path) {
                search_path.push(path);
            }
        }
        if let Some(home) = std::env::var_os("HOME") {
            for directory in [
                ".local/bin",
                ".npm-global/bin",
                ".volta/bin",
                ".bun/bin",
                "Library/pnpm",
            ] {
                let path = PathBuf::from(&home).join(directory);
                if path.is_dir() && !search_path.contains(&path) {
                    search_path.push(path);
                }
            }
        }
    }
    if let Ok(path) = std::env::join_paths(search_path) {
        command.env("PATH", path);
    }
    // Finder launches GUI apps without the interactive shell environment. Keep the
    // user's values when present, but provide a UTF-8 locale for that launch path.
    if command.get_env("LANG").is_none() {
        command.env("LANG", "en_US.UTF-8");
    }
    if command.get_env("LC_CTYPE").is_none() {
        command.env("LC_CTYPE", "en_US.UTF-8");
    }
    for inherited in [
        "NO_COLOR",
        "FORCE_COLOR",
        "CLICOLOR",
        "CLAUDECODE",
        "CLAUDE_CODE_CHILD_SESSION",
        "CLAUDE_CODE_ENTRYPOINT",
        "CLAUDE_CODE_SESSION_ID",
    ] {
        command.env_remove(inherited);
    }
}

fn spawn_terminal_pty(
    program: &str,
    arguments: &[String],
    cwd: &Path,
    rows: u16,
    cols: u16,
) -> Result<SpawnedTerminalPty, AppError> {
    let pair = native_pty_system()
        .openpty(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    let mut command = CommandBuilder::new(program);
    command.cwd(cwd);
    command.args(arguments);
    apply_terminal_environment(&mut command);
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
    Ok(SpawnedTerminalPty {
        master: pair.master,
        reader,
        writer,
        child,
    })
}

fn terminal_exit_code(
    child: &Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
) -> Option<u32> {
    child
        .lock()
        .ok()
        .and_then(|mut child| child.wait().ok())
        .map(|status| status.exit_code())
}

pub struct ProcessSession {
    pub child: Arc<Mutex<Child>>,
    pub project_path: String,
    pub remote: Option<RemoteProcessControl>,
}

#[derive(Clone)]
pub struct RemoteProcessControl {
    pub connection: SshConnectionRecord,
    pub remote_pid: Arc<Mutex<Option<i64>>>,
}

pub struct AgentSession {
    pub child: Arc<Mutex<Child>>,
    pub stdin: Option<Arc<Mutex<Option<ChildStdin>>>>,
    pub project_path: String,
}

pub struct LanguageServerSession {
    pub child: Arc<Mutex<Child>>,
    pub stdin: Arc<Mutex<Option<ChildStdin>>>,
    pub project_path: String,
    pub language_id: String,
}

pub struct DebugAdapterSession {
    pub child: Arc<Mutex<Child>>,
    pub stdin: Arc<Mutex<Option<ChildStdin>>>,
    pub project_path: String,
    pub adapter_id: String,
}

#[derive(Default)]
pub struct AppState {
    pub db: Mutex<Option<SqlitePool>>,
    pub terminals: Mutex<HashMap<String, TerminalSession>>,
    pub watchers: Mutex<HashMap<String, RecommendedWatcher>>,
    pub remote_watchers: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub processes: Arc<Mutex<HashMap<String, ProcessSession>>>,
    pub agents: Arc<Mutex<HashMap<String, AgentSession>>>,
    pub language_servers: Arc<Mutex<HashMap<String, LanguageServerSession>>>,
    pub debug_adapters: Arc<Mutex<HashMap<String, DebugAdapterSession>>>,
    pub searches: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

/// Apenas testes: `State` real sobre um SQLite em memória migrado, para chamar comandos que verificam o Workspace.
#[cfg(test)]
pub(crate) fn gate_state() -> State<'static, AppState> {
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
    let app: &'static tauri::App<tauri::test::MockRuntime> =
        Box::leak(Box::new(tauri::test::mock_app()));
    let db = tauri::async_runtime::block_on(async {
        let db = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(SqliteConnectOptions::new().filename(":memory:"))
            .await
            .unwrap();
        sqlx::migrate!().run(&db).await.unwrap();
        db
    });
    app.manage(AppState::default());
    *app.state::<AppState>().db.lock().unwrap() = Some(db);
    app.state::<AppState>()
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
    #[error("já existe um arquivo neste caminho: {0}")]
    FileExists(String),
    #[error("o arquivo mudou no disco desde que foi aberto: {0}")]
    FileConflict(String),
    #[error("erro de terminal: {0}")]
    Terminal(String),
    #[error("erro de Git: {0}")]
    Git(String),
    #[error("erro de file watcher: {0}")]
    Watcher(String),
    #[error("permissão negada: {0}")]
    Permission(String),
    #[error("busca inválida: {0}")]
    Search(String),
    #[error("cofre seguro do sistema indisponível")]
    SecureStore,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VscodeImportPreview {
    pub found: bool,
    pub settings_path: Option<String>,
    pub supported: serde_json::Map<String, serde_json::Value>,
    pub unsupported: Vec<String>,
    pub extension_count: Option<usize>,
    pub parse_error: Option<String>,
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

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectionRecord {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: i64,
    pub username: String,
    pub identity_file: Option<String>,
    pub forward_agent: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectionInput {
    pub id: Option<String>,
    pub name: String,
    pub host: String,
    pub port: Option<i64>,
    pub username: String,
    pub identity_file: Option<String>,
    pub forward_agent: Option<bool>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRecord {
    pub id: String,
    pub project_path: String,
    pub workspace_id: String,
    pub name: String,
    pub mode: String,
    pub status: String,
    pub max_attempts: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRunRecord {
    pub id: String,
    pub workflow_id: String,
    pub status: String,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowNodeRecord {
    pub id: String,
    pub workflow_id: String,
    pub kind: String,
    pub title: String,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub role: Option<String>,
    pub prompt: String,
    pub context_json: String,
    pub permissions_json: String,
    pub success_criteria: String,
    pub status: String,
    pub attempts: i64,
    pub result_json: Option<String>,
    pub error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowEdgeRecord {
    pub id: String,
    pub workflow_id: String,
    pub source_node_id: String,
    pub target_node_id: String,
    pub label: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TaskConnectionRecord {
    pub id: String,
    pub provider: String,
    pub label: String,
    pub account: Option<String>,
    pub status: String,
    pub scopes_json: String,
    pub last_sync_at: Option<String>,
    pub error: Option<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ExternalTaskRecord {
    pub id: String,
    pub provider: String,
    pub connection_id: String,
    pub external_id: String,
    pub external_url: Option<String>,
    pub container_id: Option<String>,
    pub cactos_project_id: Option<String>,
    pub cactos_workspace_id: Option<String>,
    pub title: String,
    pub description: Option<String>,
    pub list_name: Option<String>,
    pub labels_json: String,
    pub checklists_json: String,
    pub status: String,
    pub priority: Option<String>,
    pub assignees_json: String,
    pub due_at: Option<String>,
    pub external_updated_at: String,
    pub synced_at: String,
    pub capabilities_json: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TaskContainerRecord {
    pub id: String,
    pub provider: String,
    pub connection_id: String,
    pub external_id: String,
    pub container_type: String,
    pub title: String,
    pub external_url: Option<String>,
    pub metadata_json: String,
    pub synced_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkExternalTaskInput {
    pub task_id: String,
    pub cactos_project_id: String,
    pub cactos_workspace_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalTaskInput {
    pub provider: String,
    pub connection_id: String,
    pub external_id: String,
    pub external_url: Option<String>,
    pub container_id: Option<String>,
    pub title: String,
    pub description: Option<String>,
    #[serde(default)]
    pub list_name: Option<String>,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub checklists: Vec<serde_json::Value>,
    pub status: String,
    pub priority: Option<String>,
    pub assignees: Vec<String>,
    pub due_at: Option<String>,
    pub updated_at: String,
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubTaskActionInput {
    pub project_path: String,
    pub external_id: String,
    pub action: String,
    pub value: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubProjectTaskActionInput {
    pub project_path: String,
    pub project_id: String,
    pub external_id: String,
    pub value: String,
}

#[derive(Debug, Deserialize)]
struct GitHubIssuePayload {
    number: u64,
    html_url: String,
    title: String,
    body: Option<String>,
    state: String,
    updated_at: String,
    assignees: Vec<GitHubIssueAssignee>,
    labels: Vec<GitHubIssueLabel>,
    milestone: Option<GitHubIssueMilestone>,
    pull_request: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct GitHubIssueAssignee {
    login: String,
}

#[derive(Debug, Deserialize)]
struct GitHubIssueLabel {
    name: String,
}

#[derive(Debug, Deserialize)]
struct GitHubIssueMilestone {
    due_on: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubGraphqlError {
    message: String,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectsResponse {
    data: Option<GitHubProjectsData>,
    errors: Option<Vec<GitHubGraphqlError>>,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectsData {
    viewer: GitHubProjectsViewer,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectsViewer {
    login: String,
    #[serde(rename = "projectsV2")]
    projects: GitHubProjectConnection,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectConnection {
    nodes: Vec<GitHubProjectPayload>,
    #[serde(rename = "pageInfo")]
    #[serde(default)]
    page_info: GitHubPageInfo,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectPayload {
    id: String,
    number: u64,
    title: String,
    url: String,
    items: GitHubProjectItemConnection,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectItemConnection {
    nodes: Vec<GitHubProjectItemPayload>,
    #[serde(rename = "pageInfo")]
    #[serde(default)]
    page_info: GitHubPageInfo,
}

#[derive(Debug, Default, Deserialize)]
struct GitHubPageInfo {
    #[serde(rename = "hasNextPage")]
    has_next_page: bool,
    #[serde(rename = "endCursor")]
    end_cursor: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectItemsResponse {
    data: Option<GitHubProjectItemsData>,
    errors: Option<Vec<GitHubGraphqlError>>,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectItemsData {
    node: Option<GitHubProjectItemsNode>,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectItemsNode {
    items: GitHubProjectItemConnection,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectItemPayload {
    content: Option<GitHubProjectContent>,
    #[serde(rename = "fieldValues")]
    field_values: GitHubProjectFieldValueConnection,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectFieldValueConnection {
    nodes: Vec<GitHubProjectFieldValue>,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectFieldValue {
    name: Option<String>,
    date: Option<String>,
    text: Option<String>,
    field: Option<GitHubProjectFieldConfiguration>,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectFieldConfiguration {
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectContent {
    id: String,
    number: u64,
    title: String,
    body: Option<String>,
    url: String,
    state: String,
    updated_at: String,
    assignees: GitHubProjectAssigneeConnection,
}

#[derive(Debug, Deserialize)]
struct GitHubProjectAssigneeConnection {
    nodes: Vec<GitHubIssueAssignee>,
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
    pub symlink: bool,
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
    pub workspace_id: Option<String>,
    pub cwd: String,
    pub shell: String,
    pub status: String,
    pub created_at: String,
    pub ended_at: Option<String>,
    pub exit_code: Option<i64>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutput {
    pub session_id: String,
    pub data: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterStatus {
    pub configured: bool,
    pub reason: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: &'static str,
    pub architecture: &'static str,
}

#[tauri::command]
fn platform_info() -> PlatformInfo {
    PlatformInfo {
        os: std::env::consts::OS,
        architecture: std::env::consts::ARCH,
    }
}

const CACTOS_SESSION_ACCOUNT: &str = "desktop-session";
const MAX_SESSION_TOKEN_BYTES: usize = 8 * 1024;
static SESSION_KEYRING_LOCK: Mutex<()> = Mutex::new(());

fn session_keyring_service(bundle_identifier: &str) -> String {
    format!("{bundle_identifier}.cactos-session")
}

fn validate_session_token(token: &str) -> Result<(), AppError> {
    if token.is_empty()
        || token.len() > MAX_SESSION_TOKEN_BYTES
        || token.bytes().any(|byte| !byte.is_ascii_graphic())
    {
        return Err(AppError::SecureStore);
    }
    Ok(())
}

fn session_keyring_entry(bundle_identifier: &str) -> Result<keyring::Entry, AppError> {
    keyring::Entry::new(
        &session_keyring_service(bundle_identifier),
        CACTOS_SESSION_ACCOUNT,
    )
    .map_err(|_| AppError::SecureStore)
}

#[tauri::command]
async fn load_cactos_session_token(app: AppHandle) -> Result<Option<String>, AppError> {
    let identifier = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SESSION_KEYRING_LOCK
            .lock()
            .map_err(|_| AppError::SecureStore)?;
        let entry = session_keyring_entry(&identifier)?;
        match entry.get_password() {
            Ok(token) => {
                validate_session_token(&token)?;
                Ok(Some(token))
            }
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(AppError::SecureStore),
        }
    })
    .await
    .map_err(|_| AppError::SecureStore)?
}

#[tauri::command]
async fn store_cactos_session_token(app: AppHandle, token: String) -> Result<(), AppError> {
    validate_session_token(&token)?;
    let identifier = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SESSION_KEYRING_LOCK
            .lock()
            .map_err(|_| AppError::SecureStore)?;
        session_keyring_entry(&identifier)?
            .set_password(&token)
            .map_err(|_| AppError::SecureStore)
    })
    .await
    .map_err(|_| AppError::SecureStore)?
}

#[tauri::command]
async fn delete_cactos_session_token(app: AppHandle) -> Result<(), AppError> {
    let identifier = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SESSION_KEYRING_LOCK
            .lock()
            .map_err(|_| AppError::SecureStore)?;
        match session_keyring_entry(&identifier)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(AppError::SecureStore),
        }
    })
    .await
    .map_err(|_| AppError::SecureStore)?
}

#[tauri::command]
fn updater_status() -> UpdaterStatus {
    let configured = option_env!("CACTOS_UPDATER_PUBLIC_KEY").is_some()
        && option_env!("CACTOS_UPDATER_ENDPOINT").is_some();
    UpdaterStatus {
        configured,
        reason: if configured {
            "updater_assinado_configurado"
        } else {
            "chave_publica_ou_endpoint_ausente_no_build"
        },
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSafety {
    pub safe: bool,
    pub running_terminals: i64,
    pub running_processes: i64,
    pub running_agents: i64,
    pub running_workflows: i64,
    pub active_ssh_sessions: i64,
    pub reasons: Vec<String>,
}

#[tauri::command]
async fn update_safety(state: State<'_, AppState>) -> Result<UpdateSafety, AppError> {
    let database = state
        .db
        .lock()
        .map_err(|_| AppError::RuntimeNotInitialized)?
        .clone()
        .ok_or(AppError::RuntimeNotInitialized)?;
    let running_terminals =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM terminals WHERE status = 'running'")
            .fetch_one(&database)
            .await?;
    let running_processes = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM processes WHERE status IN ('running', 'starting', 'restarting')",
    )
    .fetch_one(&database)
    .await?;
    let running_agents = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM agent_sessions WHERE status = 'running'",
    )
    .fetch_one(&database)
    .await?;
    let running_workflows = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM workflow_runs WHERE status IN ('queued', 'running', 'awaiting_approval')",
    )
    .fetch_one(&database)
    .await?;
    let active_ssh_sessions = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM terminals WHERE status = 'running' AND (shell = 'ssh' OR shell LIKE 'ssh %')",
    )
    .fetch_one(&database)
    .await?;
    let mut reasons = Vec::new();
    if running_terminals > 0 {
        reasons.push(format!(
            "{running_terminals} terminal(is) com processo ativo"
        ));
    }
    if running_processes > 0 {
        reasons.push(format!("{running_processes} processo(s) em execução"));
    }
    if running_agents > 0 {
        reasons.push(format!(
            "{running_agents} sessão(ões) de agente em execução"
        ));
    }
    if running_workflows > 0 {
        reasons.push(format!(
            "{running_workflows} workflow(s) aguardando ou em execução"
        ));
    }
    if active_ssh_sessions > 0 {
        reasons.push(format!("{active_ssh_sessions} sessão(ões) SSH ativa(s)"));
    }
    Ok(UpdateSafety {
        safe: reasons.is_empty(),
        running_terminals,
        running_processes,
        running_agents,
        running_workflows,
        active_ssh_sessions,
        reasons,
    })
}

const TERMINAL_REPLAY_LIMIT: usize = 128 * 1024;
const GITHUB_REST_PAGE_SIZE: usize = 100;
const GITHUB_REST_MAX_PAGES: usize = 20;

/// Decodificador UTF-8 em fluxo para a saída do PTY. Um caractere multibyte (`─`, `✦`, emoji) pode ser partido entre duas
/// leituras; decodificar cada bloco isoladamente (`from_utf8_lossy`) o transforma em `��`. Aqui os bytes incompletos do fim
/// ficam em `pending` e são completados pela leitura seguinte; só bytes realmente inválidos viram U+FFFD.
#[derive(Default)]
struct Utf8Stream {
    pending: Vec<u8>,
}

impl Utf8Stream {
    fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut output = String::with_capacity(self.pending.len());
        let mut consumed = 0;
        loop {
            match std::str::from_utf8(&self.pending[consumed..]) {
                Ok(valid) => {
                    output.push_str(valid);
                    consumed = self.pending.len();
                    break;
                }
                Err(error) => {
                    let valid_up_to = error.valid_up_to();
                    // O trecho até `valid_up_to` já foi validado por `from_utf8`.
                    output.push_str(
                        std::str::from_utf8(&self.pending[consumed..consumed + valid_up_to])
                            .unwrap_or_default(),
                    );
                    consumed += valid_up_to;
                    match error.error_len() {
                        // Sequência incompleta no FIM do bloco: espera o próximo.
                        None => break,
                        Some(invalid) => {
                            output.push('\u{FFFD}');
                            consumed += invalid;
                        }
                    }
                }
            }
        }
        self.pending.drain(..consumed);
        output
    }

    fn finish(&mut self) -> String {
        if self.pending.is_empty() {
            return String::new();
        }
        String::from_utf8_lossy(&std::mem::take(&mut self.pending)).into_owned()
    }
}

fn append_terminal_output(buffer: &Arc<Mutex<String>>, data: &str) {
    let Ok(mut output) = buffer.lock() else {
        return;
    };
    output.push_str(data);
    if output.len() > TERMINAL_REPLAY_LIMIT {
        let keep = output
            .chars()
            .rev()
            .take(TERMINAL_REPLAY_LIMIT)
            .collect::<String>();
        *output = keep.chars().rev().collect();
    }
}

fn discard_finished_terminal(app: &AppHandle, session_id: &str) {
    if let Ok(mut terminals) = app.state::<AppState>().terminals.lock() {
        terminals.remove(session_id);
    }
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
pub struct MachineProcessUsage {
    pub pid: u32,
    pub name: String,
    pub cpu_percent: f32,
    pub memory_bytes: u64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MachineResourceSnapshot {
    pub cpu_percent: f32,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    pub app_cpu_percent: f32,
    pub app_memory_bytes: u64,
    pub processes: Vec<MachineProcessUsage>,
}

static MACHINE_RESOURCE_SYSTEM: OnceLock<Mutex<sysinfo::System>> = OnceLock::new();

#[tauri::command]
fn machine_resource_snapshot() -> Result<MachineResourceSnapshot, AppError> {
    let system = MACHINE_RESOURCE_SYSTEM.get_or_init(|| Mutex::new(sysinfo::System::new_all()));
    let mut system = system.lock().map_err(|_| AppError::RuntimeNotInitialized)?;
    system.refresh_all();
    // Soma o processo principal da IDE e seus descendentes para separar a carga
    // do aplicativo do uso total do computador.
    let mut app_pids = HashSet::new();
    if let Ok(pid) = sysinfo::get_current_pid() {
        app_pids.insert(pid);
        loop {
            let children = system
                .processes()
                .iter()
                .filter_map(|(child_pid, process)| {
                    process
                        .parent()
                        .filter(|parent_pid| app_pids.contains(parent_pid))
                        .map(|_| *child_pid)
                })
                .collect::<Vec<_>>();
            let previous_len = app_pids.len();
            app_pids.extend(children);
            if app_pids.len() == previous_len {
                break;
            }
        }
    }
    let app_cpu_percent = system
        .processes()
        .iter()
        .filter(|(pid, _)| app_pids.contains(pid))
        .map(|(_, process)| process.cpu_usage())
        .sum();
    let app_memory_bytes = system
        .processes()
        .iter()
        .filter(|(pid, _)| app_pids.contains(pid))
        .map(|(_, process)| process.memory())
        .sum();
    let mut processes = system
        .processes()
        .iter()
        .map(|(pid, process)| MachineProcessUsage {
            pid: pid.as_u32(),
            name: process.name().to_string_lossy().into_owned(),
            cpu_percent: process.cpu_usage(),
            memory_bytes: process.memory(),
        })
        .collect::<Vec<_>>();
    processes.sort_by_key(|process| std::cmp::Reverse(process.memory_bytes));
    processes.truncate(30);
    Ok(MachineResourceSnapshot {
        cpu_percent: system.global_cpu_usage(),
        memory_used_bytes: system.used_memory(),
        memory_total_bytes: system.total_memory(),
        app_cpu_percent,
        app_memory_bytes,
        processes,
    })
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
    /// Início da primeira mensagem do usuário (só preenchido pela listagem do histórico).
    #[sqlx(default)]
    pub preview: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AgentHistoryRecord {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub event_type: String,
    pub content: Option<String>,
    pub created_at: String,
    /// Evento original do agente, com saídas longas encurtadas (raciocínio e ferramentas no chat).
    pub raw_event: Option<String>,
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

fn gemini_prompt_arg(prompt: &str) -> String {
    format!("--prompt={prompt}")
}

fn gemini_args(
    sandbox: &str,
    mode: PermissionMode,
    external_session_id: Option<&str>,
) -> Vec<String> {
    // O prompt vai em `--prompt=<texto>` (ver `gemini_prompt_arg`): `-p` exige o valor logo em seguida e o Gemini CLI
    // 0.65 recusa `-p --output-format …` com "Not enough arguments following: p".
    let mut args = vec!["--output-format".to_string(), "stream-json".to_string()];
    if sandbox == "read-only" {
        args.extend(["--approval-mode".to_string(), "plan".to_string()]);
    } else if let Some(approval) = mode.gemini_approval() {
        args.extend(["--approval-mode".to_string(), approval.to_string()]);
    }
    if let Some(external_session_id) = external_session_id {
        args.extend(["-r".to_string(), external_session_id.to_string()]);
    }
    args
}

/// Agentes sem protocolo de eventos estruturado verificado: rodam em modo headless e a saída em texto vira o chat.
/// (id, provider, nome, executável, protocolo)
const HEADLESS_AGENTS: [(&str, &str, &str, &str, &str); 5] = [
    (
        "copilot",
        "github",
        "GitHub Copilot CLI",
        "copilot",
        "copilot --prompt (texto)",
    ),
    (
        "cursor-agent",
        "cursor",
        "Cursor Agent CLI",
        "cursor-agent",
        "cursor-agent -p --output-format text",
    ),
    (
        "kiro-cli",
        "aws",
        "Kiro CLI",
        "kiro-cli",
        "kiro-cli chat --no-interactive",
    ),
    (
        "antigravity",
        "google",
        "Antigravity",
        "agy",
        "agy --print --output-format text",
    ),
    (
        "grok",
        "xai",
        "Grok CLI",
        "grok",
        "grok --single --output-format plain",
    ),
];

fn headless_agent_definition(
    id: &str,
) -> Option<&'static (
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    &'static str,
)> {
    HEADLESS_AGENTS.iter().find(|agent| agent.0 == id)
}

fn headless_adapter(id: &str) -> Option<AgentAdapterInfo> {
    let (id, provider, name, executable, protocol) = headless_agent_definition(id)?;
    Some(detect_agent_adapter(
        id,
        provider,
        name,
        executable,
        &[
            "headless",
            "streaming-events",
            "session-resume",
            "process-cancellation",
        ],
        protocol,
    ))
}

/// Argumentos do modo headless de cada agente. Apenas flags verificadas em `--help`; o prompt vai como valor de uma
/// flag (`--flag=valor`) ou após `--`, nunca interpretado como opção. O sandbox nunca vira acesso total: shell é negado
/// ou o agente roda em modo somente leitura/edição conforme o sandbox escolhido.
fn extend_args(args: &mut Vec<String>, values: &[&str]) {
    args.extend(values.iter().map(|value| (*value).to_string()));
}

/// Argumentos do modo headless de cada agente (ver HEADLESS_AGENTS).
fn headless_agent_args(
    id: &str,
    sandbox: &str,
    prompt: &str,
    model: Option<&str>,
    resume: bool,
) -> Result<Vec<String>, AppError> {
    let write = sandbox == "workspace-write";
    let mut args: Vec<String> = Vec::new();
    match id {
        "copilot" => {
            // Regras de negação têm precedência sobre --allow-all-tools (necessário no modo não interativo).
            extend_args(
                &mut args,
                &["--allow-all-tools", "--deny-tool=shell", "--no-color"],
            );
            if !write {
                extend_args(&mut args, &["--deny-tool=write"]);
            }
            if resume {
                extend_args(&mut args, &["--continue"]);
            }
            append_model_arg(&mut args, model);
            args.push(format!("--prompt={prompt}"));
        }
        "cursor-agent" => {
            extend_args(&mut args, &["-p", "--output-format", "text", "--trust"]);
            if write {
                extend_args(&mut args, &["--sandbox", "enabled"]);
            } else {
                extend_args(&mut args, &["--mode", "plan"]);
            }
            if resume {
                extend_args(&mut args, &["--continue"]);
            }
            append_model_arg(&mut args, model);
            args.push("--".into());
            args.push(prompt.to_string());
        }
        "kiro-cli" => {
            extend_args(&mut args, &["chat", "--no-interactive"]);
            extend_args(
                &mut args,
                &[if write {
                    "--trust-tools=fs_read,fs_write"
                } else {
                    "--trust-tools=fs_read"
                }],
            );
            if resume {
                extend_args(&mut args, &["--resume"]);
            }
            append_model_arg(&mut args, model);
            args.push("--".into());
            args.push(prompt.to_string());
        }
        "antigravity" => {
            extend_args(
                &mut args,
                &[
                    "--output-format",
                    "text",
                    "--mode",
                    if write { "accept-edits" } else { "plan" },
                ],
            );
            if resume {
                extend_args(&mut args, &["--continue"]);
            }
            append_model_arg(&mut args, model);
            args.push(format!("--print={prompt}"));
        }
        "grok" => {
            extend_args(
                &mut args,
                &[
                    "--output-format=plain",
                    "--permission-mode",
                    if write { "acceptEdits" } else { "plan" },
                ],
            );
            if resume {
                extend_args(&mut args, &["--continue"]);
            }
            append_model_arg(&mut args, model);
            args.push(format!("--single={prompt}"));
        }
        _ => {
            return Err(AppError::Terminal(
                "o adaptador ainda não possui execução de sessão implementada".into(),
            ))
        }
    }
    Ok(args)
}

/// Remove sequências ANSI (cores, cursor, OSC) da saída em texto dos agentes headless.
fn strip_ansi(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(character) = chars.next() {
        if character != '\u{1b}' {
            if character != '\r' {
                out.push(character);
            }
            continue;
        }
        match chars.peek() {
            Some('[') => {
                chars.next();
                for next in chars.by_ref() {
                    if ('@'..='~').contains(&next) {
                        break;
                    }
                }
            }
            Some(']') => {
                chars.next();
                while let Some(next) = chars.next() {
                    if next == '\u{7}' || (next == '\u{1b}' && chars.peek() == Some(&'\\')) {
                        if next == '\u{1b}' {
                            chars.next();
                        }
                        break;
                    }
                }
            }
            Some(_) => {
                chars.next();
            }
            None => {}
        }
    }
    out
}

fn validate_agent_model(model: Option<String>) -> Result<Option<String>, AppError> {
    let Some(model) = model
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
    else {
        return Ok(None);
    };
    if model.len() > 100
        || model.starts_with('-')
        || !model
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "._:/-".contains(character))
    {
        return Err(AppError::Terminal(
            "identificador de modelo inválido".into(),
        ));
    }
    Ok(Some(model))
}

/// Insere `--image <arquivo>` logo depois do subcomando (`exec` ou `exec resume`). A flag é variádica: precisa vir antes
/// de outra flag, senão engoliria o prompt posicional que fica no fim.
fn insert_image_args(arguments: &mut Vec<String>, after: usize, image_args: &[String]) {
    let at = after.min(arguments.len());
    arguments.splice(at..at, image_args.iter().cloned());
}

/// Nível de esforço escolhido no chat; só Claude e Codex têm essa opção na CLI.
fn append_effort_arg(
    arguments: &mut Vec<String>,
    agent_id: &str,
    effort: Option<&str>,
) -> Result<(), AppError> {
    let Some(effort) = effort.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(());
    };
    if !["low", "medium", "high", "xhigh", "max"].contains(&effort) {
        return Err(AppError::Terminal("nível de esforço inválido".into()));
    }
    match agent_id {
        "claude" => arguments.extend(["--effort".to_string(), effort.to_string()]),
        "codex" => arguments.extend([
            "-c".to_string(),
            format!("model_reasoning_effort=\"{effort}\""),
        ]),
        _ => {}
    }
    Ok(())
}

fn append_model_arg(arguments: &mut Vec<String>, model: Option<&str>) {
    if let Some(model) = model {
        arguments.extend(["--model".to_string(), model.to_string()]);
    }
}

/// Argumentos do Claude com os MCPs do Hub. `--mcp-config` é variádico (consome valores até a próxima flag), então vem
/// SEMPRE antes de `-p`, nunca antes do prompt posicional.
fn claude_args_with_mcp(
    mcp_args: &[String],
    sandbox: &str,
    mode: PermissionMode,
    external_session_id: Option<&str>,
) -> Vec<String> {
    let mut args = mcp_args.to_vec();
    args.extend(claude_args(sandbox, mode, external_session_id));
    args
}

fn claude_args(
    sandbox: &str,
    mode: PermissionMode,
    external_session_id: Option<&str>,
) -> Vec<String> {
    let mut args = vec![
        "-p".to_string(),
        "--output-format".to_string(),
        "stream-json".to_string(),
        "--verbose".to_string(),
    ];
    let automatic: &[&str] = match mode {
        PermissionMode::Ask => &[],
        PermissionMode::Edits => &[
            "--permission-mode",
            "acceptEdits",
            "--permission-prompts",
            "none",
            "--restricted",
            "--tools",
            "Read,Glob,Grep,Edit,Write",
        ],
        PermissionMode::Auto => &["--permission-mode", "auto", "--permission-prompts", "none"],
        PermissionMode::Full => &["--dangerously-skip-permissions"],
    };
    if sandbox == "workspace-write" && mode != PermissionMode::Ask {
        extend_args(&mut args, automatic);
    } else if sandbox == "workspace-write" {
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
    if let Some((_, remote_root)) = parse_remote_project_path(project_path)? {
        let requested = Path::new(file_path);
        let relative = if requested.is_absolute() {
            let root = remote_root.trim_end_matches('/');
            let candidate = requested.to_string_lossy();
            candidate
                .strip_prefix(root)
                .and_then(|value| value.strip_prefix('/'))
                .ok_or_else(|| {
                    AppError::Permission(
                        "o Claude Code tentou escrever fora do projeto remoto".into(),
                    )
                })?
                .to_string()
        } else {
            file_path.to_string()
        };
        validate_remote_relative_path(&relative)?;
        return Ok(relative);
    }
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

    // A sessão executa no worktree, mas a aprovação pertence ao projeto registrado.
    // Assim a consulta do painel e o Workspace da notificação usam a mesma origem.
    let approval_project_path = crate::tenancy::owning_project(database, project_path).await?;
    let approval_id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let mut transaction = database.begin().await?;
    sqlx::query("INSERT INTO approvals (id, project_path, session_id, action, target, reason, status, requested_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)")
        .bind(&approval_id)
        .bind(&approval_project_path)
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
    notifications::dispatch(
        database.clone(),
        approval_project_path,
        approval_id,
        None,
        Some(session_id.to_string()),
        "chat.approval".into(),
        format!("Claude Code aguarda autorização para {tool_name}."),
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
    pub integration_type: String,
    pub detection_method: String,
    pub authentication_status: String,
    pub execution_context: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentItemRecord {
    pub id: String,
    pub environment_key: String,
    pub project_path: Option<String>,
    pub category: String,
    pub name: String,
    pub executable: Option<String>,
    pub path: Option<String>,
    pub version: Option<String>,
    pub source: String,
    pub status: String,
    pub compatibility: String,
    pub capabilities_json: String,
    pub metadata_json: String,
    pub detected_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, FromRow)]
struct EnvironmentItemConfigRecord {
    pub item_id: String,
    pub executable_path: String,
    pub arguments_json: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentTaskRecord {
    pub id: String,
    pub label: String,
    pub command: String,
    pub source: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageSupportRecord {
    pub id: String,
    pub name: String,
    pub extensions: Vec<String>,
    pub syntax: String,
    pub status: String,
    pub capabilities: Vec<String>,
    pub language_server: Option<String>,
    pub language_server_path: Option<String>,
    pub language_server_version: Option<String>,
    pub formatter: Option<String>,
    pub formatter_path: Option<String>,
    pub debugger: Option<String>,
    pub debugger_path: Option<String>,
    pub execution_context: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageServerInfo {
    pub session_id: String,
    pub language_id: String,
    pub executable: String,
    pub arguments: Vec<String>,
    pub project_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LanguageServerMessageEvent {
    session_id: String,
    message: serde_json::Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LanguageServerExitEvent {
    session_id: String,
    code: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentSnapshotRecord {
    pub environment_key: String,
    pub project_path: Option<String>,
    pub os: String,
    pub architecture: String,
    pub shell: String,
    pub shells: Vec<String>,
    pub items: Vec<EnvironmentItemRecord>,
    pub stacks: Vec<EnvironmentItemRecord>,
    pub tasks: Vec<EnvironmentTaskRecord>,
    pub languages: Vec<LanguageSupportRecord>,
    pub detected_at: String,
}

fn agent_adapter_definition(
    id: &str,
    provider: &str,
    display_name: &str,
    executable: &str,
    capabilities: &[&str],
    protocol: &str,
) -> AgentAdapterInfo {
    AgentAdapterInfo {
        id: id.into(),
        provider: provider.into(),
        display_name: display_name.into(),
        executable: executable.into(),
        installed: false,
        version: None,
        capabilities: capabilities.iter().map(|value| (*value).into()).collect(),
        protocol: protocol.into(),
        integration_type: "cli".into(),
        detection_method: "executable --version".into(),
        authentication_status: "not-inspected".into(),
        execution_context: "local".into(),
    }
}

fn detect_agent_adapter(
    id: &str,
    provider: &str,
    display_name: &str,
    executable: &str,
    capabilities: &[&str],
    protocol: &str,
) -> AgentAdapterInfo {
    let inspection = inspect_executable(executable);
    let (installed, version, resolved_path) = inspection
        .map(|(path, version, timed_out)| {
            (
                !timed_out,
                version,
                Some(path.to_string_lossy().into_owned()),
            )
        })
        .unwrap_or((false, None, None));
    AgentAdapterInfo {
        installed,
        version,
        executable: resolved_path.unwrap_or_else(|| executable.into()),
        ..agent_adapter_definition(
            id,
            provider,
            display_name,
            executable,
            capabilities,
            protocol,
        )
    }
}

async fn manual_agent_config(
    database: &SqlitePool,
    project_path: &str,
    provider: &str,
) -> Result<Option<(String, Vec<String>)>, AppError> {
    let (environment_key, canonical_project) = environment_key_for_project(Some(project_path))?;
    let project_scope = canonical_project.unwrap_or_else(|| project_path.to_string());
    let config =
        load_environment_item_config(database, &environment_key, &project_scope, provider).await?;
    let config = match config {
        Some(config) => config,
        None if !project_path.starts_with("ssh://") => {
            let Some(config) =
                load_environment_item_config(database, "local", "", provider).await?
            else {
                return Ok(None);
            };
            config
        }
        None => return Ok(None),
    };
    let arguments = serde_json::from_str::<Vec<String>>(&config.arguments_json).map_err(|_| {
        AppError::Permission("a configuração manual do agente contém argumentos inválidos".into())
    })?;
    validate_manual_arguments(&arguments)?;
    Ok(Some((config.executable_path, arguments)))
}

async fn remote_executable_available(
    database: &SqlitePool,
    project_path: &str,
    executable: &str,
) -> Result<bool, AppError> {
    let command = if Path::new(executable).is_absolute() {
        format!("test -x {} && printf ok", shell_quote(executable))
    } else {
        format!(
            "command -v {} >/dev/null 2>&1 && printf ok",
            shell_quote(executable)
        )
    };
    Ok(run_remote_command(database, project_path, &command)
        .await?
        .trim()
        == "ok")
}

async fn apply_manual_agent_detection(
    database: &SqlitePool,
    project_path: Option<&str>,
    adapter: &mut AgentAdapterInfo,
) -> Result<(), AppError> {
    let Some(project_path) = project_path else {
        return Ok(());
    };
    if project_path.starts_with("ssh://") {
        return Ok(());
    }
    let Some((executable, _)) = manual_agent_config(database, project_path, &adapter.id).await?
    else {
        return Ok(());
    };
    apply_manual_agent_executable(adapter, executable);
    adapter.integration_type = "cli-manual".into();
    adapter.detection_method = "caminho configurado pelo usuário".into();
    Ok(())
}

fn apply_manual_agent_executable(adapter: &mut AgentAdapterInfo, executable: String) {
    let inspection = inspect_executable(&executable);
    adapter.executable = executable;
    adapter.installed = inspection
        .as_ref()
        .is_some_and(|(_, _, timed_out)| !timed_out);
    adapter.version = inspection
        .and_then(|(_, version, timed_out)| (!timed_out).then_some(version))
        .flatten();
    adapter.integration_type = "cli-manual".into();
    adapter.detection_method = "caminho configurado pelo usuário".into();
}

#[tauri::command]
async fn detect_agents(
    project_path: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<AgentAdapterInfo>, AppError> {
    tenancy::require_optional_project(&pool(&state)?, project_path.as_deref(), "VIEWER", false)
        .await?;
    let database = pool(&state)?;
    let mut adapters = vec![codex_adapter(), claude_adapter(), gemini_adapter()];
    adapters.extend(
        HEADLESS_AGENTS
            .iter()
            .filter_map(|agent| headless_adapter(agent.0)),
    );
    for adapter in &mut adapters {
        apply_manual_agent_detection(&database, project_path.as_deref(), adapter).await?;
    }
    Ok(adapters)
}

fn remote_agent_definition(provider: &str) -> Result<AgentAdapterInfo, AppError> {
    let adapter = match provider {
        "codex" => agent_adapter_definition(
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
        ),
        "claude" => agent_adapter_definition(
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
        ),
        "gemini" => agent_adapter_definition(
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
        ),
        _ => return Err(AppError::Terminal("adaptador remoto inválido".into())),
    };
    Ok(AgentAdapterInfo {
        installed: false,
        version: None,
        execution_context: "remote".into(),
        ..adapter
    })
}

async fn remote_agent_adapter(
    database: &SqlitePool,
    project_path: &str,
    provider: &str,
) -> Result<AgentAdapterInfo, AppError> {
    let mut adapter = remote_agent_definition(provider)?;
    let command = format!(
        "if command -v {} >/dev/null 2>&1; then {} --version 2>/dev/null; elif where {} >/dev/null 2>&1; then {} --version 2>/dev/null; fi",
        shell_quote(&adapter.executable),
        shell_quote(&adapter.executable),
        shell_quote(&adapter.executable),
        shell_quote(&adapter.executable),
    );
    let output = run_remote_command(database, project_path, &command).await?;
    adapter.version = output
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(ToString::to_string);
    adapter.installed = adapter.version.is_some();
    if let Some((executable, _)) = manual_agent_config(database, project_path, provider).await? {
        adapter.executable = executable.clone();
        adapter.integration_type = "cli-manual".into();
        adapter.detection_method = "caminho configurado pelo usuário".into();
        adapter.installed =
            remote_executable_available(database, project_path, &executable).await?;
        adapter.version = None;
    }
    Ok(adapter)
}

#[tauri::command]
async fn detect_remote_agents(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<AgentAdapterInfo>, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    if parse_remote_project_path(&project_path)?.is_none() {
        return Err(AppError::InvalidProjectPath(
            "detecção remota exige um projeto ssh://".into(),
        ));
    }
    let database = pool(&state)?;
    let mut adapters = Vec::new();
    for provider in ["codex", "claude", "gemini"] {
        adapters.push(remote_agent_adapter(&database, &project_path, provider).await?);
    }
    Ok(adapters)
}

#[derive(Clone, Copy)]
struct EnvironmentToolSpec {
    id: &'static str,
    category: &'static str,
    name: &'static str,
    executable: &'static str,
    compatibility: &'static str,
    capabilities: &'static [&'static str],
}

static ENVIRONMENT_TOOL_CATALOG: &[EnvironmentToolSpec] = &[
    EnvironmentToolSpec {
        id: "git",
        category: "tooling",
        name: "Git",
        executable: "git",
        compatibility: "supported",
        capabilities: &["version", "source-control"],
    },
    EnvironmentToolSpec {
        id: "gh",
        category: "tooling",
        name: "GitHub CLI",
        executable: "gh",
        compatibility: "supported",
        capabilities: &["version", "github"],
    },
    EnvironmentToolSpec {
        id: "docker",
        category: "tooling",
        name: "Docker",
        executable: "docker",
        compatibility: "detected-only",
        capabilities: &["version", "containers"],
    },
    EnvironmentToolSpec {
        id: "podman",
        category: "tooling",
        name: "Podman",
        executable: "podman",
        compatibility: "detected-only",
        capabilities: &["version", "containers"],
    },
    EnvironmentToolSpec {
        id: "node",
        category: "language-runtime",
        name: "Node.js",
        executable: "node",
        compatibility: "supported",
        capabilities: &["version", "runtime"],
    },
    EnvironmentToolSpec {
        id: "npm",
        category: "tooling",
        name: "npm",
        executable: "npm",
        compatibility: "supported",
        capabilities: &["version", "package-manager"],
    },
    EnvironmentToolSpec {
        id: "pnpm",
        category: "tooling",
        name: "pnpm",
        executable: "pnpm",
        compatibility: "supported",
        capabilities: &["version", "package-manager"],
    },
    EnvironmentToolSpec {
        id: "yarn",
        category: "tooling",
        name: "Yarn",
        executable: "yarn",
        compatibility: "detected-only",
        capabilities: &["version", "package-manager"],
    },
    EnvironmentToolSpec {
        id: "bun",
        category: "language-runtime",
        name: "Bun",
        executable: "bun",
        compatibility: "detected-only",
        capabilities: &["version", "runtime", "package-manager"],
    },
    EnvironmentToolSpec {
        id: "deno",
        category: "language-runtime",
        name: "Deno",
        executable: "deno",
        compatibility: "detected-only",
        capabilities: &["version", "runtime"],
    },
    EnvironmentToolSpec {
        id: "python",
        category: "language-runtime",
        name: "Python",
        executable: "python3",
        compatibility: "supported",
        capabilities: &["version", "runtime"],
    },
    EnvironmentToolSpec {
        id: "pip",
        category: "tooling",
        name: "pip",
        executable: "pip3",
        compatibility: "detected-only",
        capabilities: &["version", "package-manager"],
    },
    EnvironmentToolSpec {
        id: "uv",
        category: "tooling",
        name: "uv",
        executable: "uv",
        compatibility: "detected-only",
        capabilities: &["version", "package-manager"],
    },
    EnvironmentToolSpec {
        id: "poetry",
        category: "tooling",
        name: "Poetry",
        executable: "poetry",
        compatibility: "detected-only",
        capabilities: &["version", "package-manager"],
    },
    EnvironmentToolSpec {
        id: "java",
        category: "language-runtime",
        name: "Java/JDK",
        executable: "java",
        compatibility: "detected-only",
        capabilities: &["version", "runtime"],
    },
    EnvironmentToolSpec {
        id: "maven",
        category: "tooling",
        name: "Maven",
        executable: "mvn",
        compatibility: "detected-only",
        capabilities: &["version", "build"],
    },
    EnvironmentToolSpec {
        id: "gradle",
        category: "tooling",
        name: "Gradle",
        executable: "gradle",
        compatibility: "detected-only",
        capabilities: &["version", "build"],
    },
    EnvironmentToolSpec {
        id: "dotnet",
        category: "language-runtime",
        name: ".NET SDK",
        executable: "dotnet",
        compatibility: "detected-only",
        capabilities: &["version", "runtime", "build"],
    },
    EnvironmentToolSpec {
        id: "gcc",
        category: "tooling",
        name: "GCC",
        executable: "gcc",
        compatibility: "detected-only",
        capabilities: &["version", "compiler"],
    },
    EnvironmentToolSpec {
        id: "clang",
        category: "tooling",
        name: "Clang",
        executable: "clang",
        compatibility: "detected-only",
        capabilities: &["version", "compiler"],
    },
    EnvironmentToolSpec {
        id: "go",
        category: "language-runtime",
        name: "Go",
        executable: "go",
        compatibility: "detected-only",
        capabilities: &["version", "runtime", "build"],
    },
    EnvironmentToolSpec {
        id: "rustc",
        category: "language-runtime",
        name: "Rust",
        executable: "rustc",
        compatibility: "supported",
        capabilities: &["version", "runtime", "build"],
    },
    EnvironmentToolSpec {
        id: "cargo",
        category: "tooling",
        name: "Cargo",
        executable: "cargo",
        compatibility: "supported",
        capabilities: &["version", "build", "test"],
    },
    EnvironmentToolSpec {
        id: "php",
        category: "language-runtime",
        name: "PHP",
        executable: "php",
        compatibility: "detected-only",
        capabilities: &["version", "runtime"],
    },
    EnvironmentToolSpec {
        id: "composer",
        category: "tooling",
        name: "Composer",
        executable: "composer",
        compatibility: "detected-only",
        capabilities: &["version", "package-manager"],
    },
    EnvironmentToolSpec {
        id: "ruby",
        category: "language-runtime",
        name: "Ruby",
        executable: "ruby",
        compatibility: "detected-only",
        capabilities: &["version", "runtime"],
    },
    EnvironmentToolSpec {
        id: "bundle",
        category: "tooling",
        name: "Bundler",
        executable: "bundle",
        compatibility: "detected-only",
        capabilities: &["version", "package-manager"],
    },
    EnvironmentToolSpec {
        id: "dart",
        category: "language-runtime",
        name: "Dart",
        executable: "dart",
        compatibility: "detected-only",
        capabilities: &["version", "runtime"],
    },
    EnvironmentToolSpec {
        id: "flutter",
        category: "tooling",
        name: "Flutter",
        executable: "flutter",
        compatibility: "detected-only",
        capabilities: &["version", "build", "test"],
    },
    EnvironmentToolSpec {
        id: "kotlinc",
        category: "language-runtime",
        name: "Kotlin",
        executable: "kotlinc",
        compatibility: "detected-only",
        capabilities: &["version", "compiler"],
    },
    EnvironmentToolSpec {
        id: "swift",
        category: "language-runtime",
        name: "Swift",
        executable: "swift",
        compatibility: "detected-only",
        capabilities: &["version", "compiler"],
    },
    EnvironmentToolSpec {
        id: "bash",
        category: "shell",
        name: "Bash",
        executable: "bash",
        compatibility: "supported",
        capabilities: &["shell"],
    },
    EnvironmentToolSpec {
        id: "zsh",
        category: "shell",
        name: "Zsh",
        executable: "zsh",
        compatibility: "supported",
        capabilities: &["shell"],
    },
    EnvironmentToolSpec {
        id: "fish",
        category: "shell",
        name: "Fish",
        executable: "fish",
        compatibility: "detected-only",
        capabilities: &["shell"],
    },
    EnvironmentToolSpec {
        id: "pwsh",
        category: "shell",
        name: "PowerShell",
        executable: "pwsh",
        compatibility: "detected-only",
        capabilities: &["shell"],
    },
    EnvironmentToolSpec {
        id: "typescript-language-server",
        category: "language-server",
        name: "TypeScript Language Server",
        executable: "typescript-language-server",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "pyright-langserver",
        category: "language-server",
        name: "Pyright Language Server",
        executable: "pyright-langserver",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "rust-analyzer",
        category: "language-server",
        name: "rust-analyzer",
        executable: "rust-analyzer",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation", "format"],
    },
    EnvironmentToolSpec {
        id: "gopls",
        category: "language-server",
        name: "gopls",
        executable: "gopls",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation", "format"],
    },
    EnvironmentToolSpec {
        id: "clangd",
        category: "language-server",
        name: "clangd",
        executable: "clangd",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "jdtls",
        category: "language-server",
        name: "Eclipse JDT Language Server",
        executable: "jdtls",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "omnisharp",
        category: "language-server",
        name: "OmniSharp",
        executable: "omnisharp",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "phpactor",
        category: "language-server",
        name: "Phpactor",
        executable: "phpactor",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "solargraph",
        category: "language-server",
        name: "Solargraph",
        executable: "solargraph",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "kotlin-language-server",
        category: "language-server",
        name: "Kotlin Language Server",
        executable: "kotlin-language-server",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "sourcekit-lsp",
        category: "language-server",
        name: "SourceKit-LSP",
        executable: "sourcekit-lsp",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "dart-language-server",
        category: "language-server",
        name: "Dart Analysis Server",
        executable: "dart",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion", "navigation"],
    },
    EnvironmentToolSpec {
        id: "bash-language-server",
        category: "language-server",
        name: "Bash Language Server",
        executable: "bash-language-server",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion"],
    },
    EnvironmentToolSpec {
        id: "yaml-language-server",
        category: "language-server",
        name: "YAML Language Server",
        executable: "yaml-language-server",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion"],
    },
    EnvironmentToolSpec {
        id: "vscode-html-language-server",
        category: "language-server",
        name: "HTML Language Server",
        executable: "vscode-html-language-server",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion"],
    },
    EnvironmentToolSpec {
        id: "vscode-css-language-server",
        category: "language-server",
        name: "CSS Language Server",
        executable: "vscode-css-language-server",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion"],
    },
    EnvironmentToolSpec {
        id: "vscode-json-language-server",
        category: "language-server",
        name: "JSON Language Server",
        executable: "vscode-json-language-server",
        compatibility: "detected-only",
        capabilities: &["lsp", "diagnostics", "completion"],
    },
    EnvironmentToolSpec {
        id: "prettier",
        category: "formatter",
        name: "Prettier",
        executable: "prettier",
        compatibility: "detected-only",
        capabilities: &["format"],
    },
    EnvironmentToolSpec {
        id: "ruff",
        category: "formatter",
        name: "Ruff",
        executable: "ruff",
        compatibility: "detected-only",
        capabilities: &["format", "diagnostics"],
    },
    EnvironmentToolSpec {
        id: "rustfmt",
        category: "formatter",
        name: "rustfmt",
        executable: "rustfmt",
        compatibility: "detected-only",
        capabilities: &["format"],
    },
    EnvironmentToolSpec {
        id: "gofmt",
        category: "formatter",
        name: "gofmt",
        executable: "gofmt",
        compatibility: "detected-only",
        capabilities: &["format"],
    },
    EnvironmentToolSpec {
        id: "clang-format",
        category: "formatter",
        name: "clang-format",
        executable: "clang-format",
        compatibility: "detected-only",
        capabilities: &["format"],
    },
    EnvironmentToolSpec {
        id: "php-cs-fixer",
        category: "formatter",
        name: "PHP CS Fixer",
        executable: "php-cs-fixer",
        compatibility: "detected-only",
        capabilities: &["format"],
    },
    EnvironmentToolSpec {
        id: "rubocop",
        category: "formatter",
        name: "RuboCop",
        executable: "rubocop",
        compatibility: "detected-only",
        capabilities: &["format", "diagnostics"],
    },
    EnvironmentToolSpec {
        id: "swift-format",
        category: "formatter",
        name: "swift-format",
        executable: "swift-format",
        compatibility: "detected-only",
        capabilities: &["format"],
    },
    EnvironmentToolSpec {
        id: "shfmt",
        category: "formatter",
        name: "shfmt",
        executable: "shfmt",
        compatibility: "detected-only",
        capabilities: &["format"],
    },
    EnvironmentToolSpec {
        id: "codelldb",
        category: "debugger",
        name: "CodeLLDB",
        executable: "codelldb",
        compatibility: "detected-only",
        capabilities: &["dap", "debug"],
    },
    EnvironmentToolSpec {
        id: "delve",
        category: "debugger",
        name: "Delve",
        executable: "dlv",
        compatibility: "detected-only",
        capabilities: &["dap", "debug"],
    },
    EnvironmentToolSpec {
        id: "debugpy",
        category: "debugger",
        name: "debugpy",
        executable: "debugpy",
        compatibility: "adapter-supported",
        capabilities: &["dap", "debug"],
    },
    EnvironmentToolSpec {
        id: "netcoredbg",
        category: "debugger",
        name: ".NET Core Debugger",
        executable: "netcoredbg",
        compatibility: "adapter-supported",
        capabilities: &["dap", "debug"],
    },
    EnvironmentToolSpec {
        id: "codex",
        category: "agent",
        name: "Codex CLI",
        executable: "codex",
        compatibility: "adapter-supported",
        capabilities: &["chat", "execution", "editing", "streaming", "resume"],
    },
    EnvironmentToolSpec {
        id: "claude",
        category: "agent",
        name: "Claude Code",
        executable: "claude",
        compatibility: "adapter-supported",
        capabilities: &[
            "chat",
            "execution",
            "editing",
            "streaming",
            "resume",
            "approvals",
        ],
    },
    EnvironmentToolSpec {
        id: "gemini",
        category: "agent",
        name: "Gemini CLI",
        executable: "gemini",
        compatibility: "adapter-supported",
        capabilities: &["chat", "execution", "editing", "streaming", "resume"],
    },
    EnvironmentToolSpec {
        id: "opencode",
        category: "agent",
        name: "OpenCode",
        executable: "opencode",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "copilot",
        category: "agent",
        name: "GitHub Copilot CLI",
        executable: "copilot",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "cline",
        category: "agent",
        name: "Cline CLI",
        executable: "cline",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "mistral-vibe",
        category: "agent",
        name: "Mistral Vibe",
        executable: "vibe",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "cursor-agent",
        category: "agent",
        name: "Cursor Agent CLI",
        executable: "cursor-agent",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "antigravity",
        category: "agent",
        name: "Antigravity",
        executable: "agy",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "aider",
        category: "agent",
        name: "Aider",
        executable: "aider",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "goose",
        category: "agent",
        name: "Goose",
        executable: "goose",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "qwen-code",
        category: "agent",
        name: "Qwen Code",
        executable: "qwen",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "amp",
        category: "agent",
        name: "Amp",
        executable: "amp",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "droid",
        category: "agent",
        name: "Droid",
        executable: "droid",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "grok",
        category: "agent",
        name: "Grok CLI",
        executable: "grok",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "trae-agent",
        category: "agent",
        name: "Trae Agent",
        executable: "trae-cli",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "kiro-cli",
        category: "agent",
        name: "Kiro CLI",
        executable: "kiro-cli",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "cline",
        category: "agent",
        name: "Cline CLI",
        executable: "cline",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
    EnvironmentToolSpec {
        id: "mistral-vibe",
        category: "agent",
        name: "Mistral Vibe",
        executable: "vibe",
        compatibility: "detected-only",
        capabilities: &["cli-detected"],
    },
];

#[derive(Clone, Copy)]
struct LanguageSupportSpec {
    id: &'static str,
    name: &'static str,
    extensions: &'static [&'static str],
    language_server_id: Option<&'static str>,
    formatter_id: Option<&'static str>,
    debugger_id: Option<&'static str>,
}

static LANGUAGE_SUPPORT_CATALOG: &[LanguageSupportSpec] = &[
    LanguageSupportSpec {
        id: "javascript",
        name: "JavaScript",
        extensions: &["js", "mjs", "cjs"],
        language_server_id: Some("typescript-language-server"),
        formatter_id: Some("prettier"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "typescript",
        name: "TypeScript",
        extensions: &["ts", "mts", "cts", "tsx"],
        language_server_id: Some("typescript-language-server"),
        formatter_id: Some("prettier"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "jsx",
        name: "JSX",
        extensions: &["jsx"],
        language_server_id: Some("typescript-language-server"),
        formatter_id: Some("prettier"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "html",
        name: "HTML",
        extensions: &["html", "htm"],
        language_server_id: Some("vscode-html-language-server"),
        formatter_id: Some("prettier"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "css",
        name: "CSS",
        extensions: &["css", "scss", "less"],
        language_server_id: Some("vscode-css-language-server"),
        formatter_id: Some("prettier"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "json",
        name: "JSON",
        extensions: &["json", "jsonc"],
        language_server_id: Some("vscode-json-language-server"),
        formatter_id: Some("prettier"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "yaml",
        name: "YAML",
        extensions: &["yaml", "yml"],
        language_server_id: Some("yaml-language-server"),
        formatter_id: Some("prettier"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "markdown",
        name: "Markdown",
        extensions: &["md", "markdown"],
        language_server_id: None,
        formatter_id: Some("prettier"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "python",
        name: "Python",
        extensions: &["py", "pyi"],
        language_server_id: Some("pyright-langserver"),
        formatter_id: Some("ruff"),
        debugger_id: Some("debugpy"),
    },
    LanguageSupportSpec {
        id: "java",
        name: "Java",
        extensions: &["java"],
        language_server_id: Some("jdtls"),
        formatter_id: None,
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "csharp",
        name: "C#",
        extensions: &["cs"],
        language_server_id: Some("omnisharp"),
        formatter_id: None,
        debugger_id: Some("netcoredbg"),
    },
    LanguageSupportSpec {
        id: "c",
        name: "C",
        extensions: &["c", "h"],
        language_server_id: Some("clangd"),
        formatter_id: Some("clang-format"),
        debugger_id: Some("codelldb"),
    },
    LanguageSupportSpec {
        id: "cpp",
        name: "C++",
        extensions: &["cc", "cpp", "cxx", "hpp"],
        language_server_id: Some("clangd"),
        formatter_id: Some("clang-format"),
        debugger_id: Some("codelldb"),
    },
    LanguageSupportSpec {
        id: "go",
        name: "Go",
        extensions: &["go"],
        language_server_id: Some("gopls"),
        formatter_id: Some("gofmt"),
        debugger_id: Some("delve"),
    },
    LanguageSupportSpec {
        id: "rust",
        name: "Rust",
        extensions: &["rs"],
        language_server_id: Some("rust-analyzer"),
        formatter_id: Some("rustfmt"),
        debugger_id: Some("codelldb"),
    },
    LanguageSupportSpec {
        id: "php",
        name: "PHP",
        extensions: &["php"],
        language_server_id: Some("phpactor"),
        formatter_id: Some("php-cs-fixer"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "ruby",
        name: "Ruby",
        extensions: &["rb", "rake"],
        language_server_id: Some("solargraph"),
        formatter_id: Some("rubocop"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "kotlin",
        name: "Kotlin",
        extensions: &["kt", "kts"],
        language_server_id: Some("kotlin-language-server"),
        formatter_id: None,
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "swift",
        name: "Swift",
        extensions: &["swift"],
        language_server_id: Some("sourcekit-lsp"),
        formatter_id: Some("swift-format"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "dart",
        name: "Dart",
        extensions: &["dart"],
        language_server_id: Some("dart-language-server"),
        formatter_id: None,
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "sql",
        name: "SQL",
        extensions: &["sql"],
        language_server_id: None,
        formatter_id: None,
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "bash",
        name: "Bash",
        extensions: &["sh", "bash", "zsh"],
        language_server_id: Some("bash-language-server"),
        formatter_id: Some("shfmt"),
        debugger_id: None,
    },
    LanguageSupportSpec {
        id: "powershell",
        name: "PowerShell",
        extensions: &["ps1", "psm1"],
        language_server_id: None,
        formatter_id: None,
        debugger_id: None,
    },
];

fn language_supports_from_items(
    items: &[EnvironmentItemRecord],
    remote: bool,
) -> Vec<LanguageSupportRecord> {
    let find = |id: &str| items.iter().find(|item| item.id == id);
    LANGUAGE_SUPPORT_CATALOG
        .iter()
        .map(|spec| {
            let server = spec.language_server_id.and_then(find);
            let formatter = spec.formatter_id.and_then(find);
            let debugger = spec.debugger_id.and_then(find);
            let mut capabilities = vec!["syntax".to_string()];
            if server.is_some_and(|item| item.path.is_some()) {
                capabilities.extend(
                    ["diagnostics", "completion", "navigation"]
                        .into_iter()
                        .map(String::from),
                );
            }
            if formatter.is_some_and(|item| item.path.is_some()) {
                capabilities.push("format".into());
            }
            if debugger.is_some_and(|item| item.path.is_some()) {
                capabilities.push("debug".into());
            }
            let status = if server.is_some_and(|item| item.path.is_some()) {
                "lsp-available"
            } else {
                "syntax-only"
            };
            LanguageSupportRecord {
                id: spec.id.into(),
                name: spec.name.into(),
                extensions: spec
                    .extensions
                    .iter()
                    .map(|extension| (*extension).into())
                    .collect(),
                syntax: "monaco-built-in".into(),
                status: status.into(),
                capabilities,
                language_server: server.and_then(|item| item.executable.clone()),
                language_server_path: server.and_then(|item| item.path.clone()),
                language_server_version: server.and_then(|item| item.version.clone()),
                formatter: formatter.and_then(|item| item.executable.clone()),
                formatter_path: formatter.and_then(|item| item.path.clone()),
                debugger: debugger.and_then(|item| item.executable.clone()),
                debugger_path: debugger.and_then(|item| item.path.clone()),
                execution_context: if remote {
                    "remote".into()
                } else {
                    "local".into()
                },
            }
        })
        .collect()
}

fn language_server_spec(language_id: &str) -> Option<(&'static str, Vec<String>)> {
    let (executable, arguments): (&str, &[&str]) = match language_id {
        "javascript" | "typescript" | "jsx" => ("typescript-language-server", &["--stdio"]),
        "python" => ("pyright-langserver", &["--stdio"]),
        "rust" => ("rust-analyzer", &[]),
        "go" => ("gopls", &["serve"]),
        "c" | "cpp" => ("clangd", &["--background-index"]),
        "java" => ("jdtls", &[]),
        "csharp" => ("omnisharp", &["--languageserver", "--hostPID", "0"]),
        "php" => ("phpactor", &["language-server"]),
        "ruby" => ("solargraph", &["stdio"]),
        "kotlin" => ("kotlin-language-server", &[]),
        "swift" => ("sourcekit-lsp", &[]),
        "dart" => ("dart", &["language-server", "--protocol=lsp"]),
        "bash" => ("bash-language-server", &["start"]),
        "yaml" => ("yaml-language-server", &["--stdio"]),
        "html" => ("vscode-html-language-server", &["--stdio"]),
        "css" => ("vscode-css-language-server", &["--stdio"]),
        "json" => ("vscode-json-language-server", &["--stdio"]),
        _ => return None,
    };
    Some((
        executable,
        arguments
            .iter()
            .map(|argument| (*argument).into())
            .collect(),
    ))
}

fn write_protocol_frame(
    writer: &mut ChildStdin,
    message: &serde_json::Value,
) -> Result<(), AppError> {
    let body = serde_json::to_vec(message)?;
    if body.len() > 2 * 1024 * 1024 {
        return Err(AppError::Terminal(
            "mensagem de protocolo excede o limite de 2 MiB".into(),
        ));
    }
    write!(writer, "Content-Length: {}\r\n\r\n", body.len())?;
    writer.write_all(&body)?;
    writer.flush()?;
    Ok(())
}

fn take_protocol_frame(buffer: &mut Vec<u8>) -> Option<Result<serde_json::Value, String>> {
    let header_end = buffer.windows(4).position(|window| window == b"\r\n\r\n")?;
    let header = String::from_utf8_lossy(&buffer[..header_end]);
    let content_length = header.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        (name.eq_ignore_ascii_case("content-length"))
            .then(|| value.trim().parse::<usize>().ok())
            .flatten()
    });
    let Some(content_length) = content_length else {
        buffer.drain(..header_end + 4);
        return Some(Err("adaptador enviou cabeçalho sem Content-Length".into()));
    };
    let body_start = header_end + 4;
    let frame_end = body_start.saturating_add(content_length);
    if buffer.len() < frame_end {
        return None;
    }
    let body = buffer[body_start..frame_end].to_vec();
    buffer.drain(..frame_end);
    Some(
        serde_json::from_slice(&body)
            .map_err(|error| format!("JSON de protocolo inválido: {error}")),
    )
}

fn spawn_language_server_reader(
    app: AppHandle,
    sessions: Arc<Mutex<HashMap<String, LanguageServerSession>>>,
    session_id: String,
    child: Arc<Mutex<Child>>,
    mut stdout: impl Read + Send + 'static,
) {
    std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let mut chunk = [0_u8; 8192];
        loop {
            match stdout.read(&mut chunk) {
                Ok(0) => break,
                Ok(size) => {
                    buffer.extend_from_slice(&chunk[..size]);
                    while let Some(frame) = take_protocol_frame(&mut buffer) {
                        match frame {
                            Ok(message) => {
                                let _ = app.emit(
                                    "language-server-message",
                                    LanguageServerMessageEvent {
                                        session_id: session_id.clone(),
                                        message,
                                    },
                                );
                            }
                            Err(error) => {
                                let _ = app.emit(
                                    "language-server-error",
                                    serde_json::json!({ "sessionId": session_id, "error": error }),
                                );
                            }
                        }
                    }
                }
                Err(error) => {
                    let _ = app.emit(
                        "language-server-error",
                        serde_json::json!({ "sessionId": session_id, "error": error.to_string() }),
                    );
                    break;
                }
            }
        }
        let code = child.lock().ok().and_then(|mut process| {
            let status = process.try_wait().ok().flatten().or_else(|| {
                let _ = process.kill();
                process.wait().ok()
            });
            status.and_then(|value| value.code())
        });
        if let Ok(mut entries) = sessions.lock() {
            entries.remove(&session_id);
        }
        let _ = app.emit(
            "language-server-exit",
            LanguageServerExitEvent { session_id, code },
        );
    });
}

#[tauri::command]
async fn start_language_server(
    app: AppHandle,
    language_id: String,
    project_path: String,
    state: State<'_, AppState>,
) -> Result<LanguageServerInfo, AppError> {
    crate::tenancy::require_project_access_sensitive(
        &crate::pool(&state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    let (executable, arguments) = language_server_spec(&language_id).ok_or_else(|| {
        AppError::Terminal(format!("nenhum adapter LSP configurado para {language_id}"))
    })?;
    let remote_project = parse_remote_project_path(&project_path)?;
    let (project_scope, executable_display, mut command) =
        if let Some((connection_id, _)) = remote_project.as_ref() {
            let database = pool(&state)?;
            let connection =
                load_ssh_connection_for_project(&database, connection_id, &project_path).await?;
            let mut ssh = Command::new("ssh");
            ssh.args(ssh_base_args(&connection))
                .arg(remote_agent_command(&project_path, executable, &arguments)?);
            (project_path.clone(), executable.to_string(), ssh)
        } else {
            let root = project_root(&project_path)?;
            let executable_path = resolve_executable_path(executable).ok_or_else(|| {
                AppError::Terminal(format!("servidor LSP não encontrado: {executable}"))
            })?;
            let mut local = Command::new(&executable_path);
            local.current_dir(&root).args(&arguments);
            (
                root.to_string_lossy().into_owned(),
                executable_path.to_string_lossy().into_owned(),
                local,
            )
        };
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut process = command.spawn().map_err(|error| {
        AppError::Terminal(format!("não foi possível iniciar {executable}: {error}"))
    })?;
    let stdout = process
        .stdout
        .take()
        .ok_or_else(|| AppError::Terminal("servidor LSP não expôs stdout".into()))?;
    if let Some(mut stderr) = process.stderr.take() {
        std::thread::spawn(move || {
            let mut sink = Vec::new();
            let _ = stderr.read_to_end(&mut sink);
        });
    }
    let stdin = process
        .stdin
        .take()
        .ok_or_else(|| AppError::Terminal("servidor LSP não expôs stdin".into()))?;
    let child = Arc::new(Mutex::new(process));
    let session_id = Uuid::new_v4().to_string();
    let sessions = state.language_servers.clone();
    sessions
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível registrar o servidor LSP".into()))?
        .insert(
            session_id.clone(),
            LanguageServerSession {
                child: child.clone(),
                stdin: Arc::new(Mutex::new(Some(stdin))),
                project_path: project_scope.clone(),
                language_id: language_id.clone(),
            },
        );
    spawn_language_server_reader(app, sessions, session_id.clone(), child, stdout);
    Ok(LanguageServerInfo {
        session_id,
        language_id,
        executable: executable_display,
        arguments,
        project_path: project_scope,
    })
}

#[tauri::command]
fn send_language_server_message(
    session_id: String,
    project_path: String,
    message: serde_json::Value,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    {
        // A sessão pertence ao projeto (e portanto ao Workspace) que a criou: reautoriza a cada mensagem.
        let owner = state
            .language_servers
            .lock()
            .map_err(|_| AppError::Terminal("sessão indisponível".into()))?
            .get(&session_id)
            .map(|session| session.project_path.clone())
            .ok_or_else(|| AppError::Terminal("sessão não encontrada".into()))?;
        tauri::async_runtime::block_on(tenancy::require_project_access(
            &pool(&state)?,
            &owner,
            "DEVELOPER",
        ))?;
    }
    let object = message
        .as_object()
        .ok_or_else(|| AppError::Terminal("mensagem LSP deve ser um objeto JSON".into()))?;
    if object.get("jsonrpc").and_then(serde_json::Value::as_str) != Some("2.0") {
        return Err(AppError::Terminal(
            "mensagem LSP deve declarar jsonrpc 2.0".into(),
        ));
    }
    let sessions = state
        .language_servers
        .lock()
        .map_err(|_| AppError::Terminal("servidor LSP indisponível".into()))?;
    let session = sessions
        .get(&session_id)
        .ok_or_else(|| AppError::Terminal("sessão LSP não encontrada".into()))?;
    if project_scope_path(&project_path)? != session.project_path {
        return Err(AppError::Permission(
            "sessão LSP não pertence ao projeto atual".into(),
        ));
    }
    let mut stdin = session
        .stdin
        .lock()
        .map_err(|_| AppError::Terminal("stdin LSP indisponível".into()))?;
    let writer = stdin
        .as_mut()
        .ok_or_else(|| AppError::Terminal("stdin LSP já foi encerrado".into()))?;
    write_protocol_frame(writer, &message)
}

#[tauri::command]
fn stop_language_server(
    session_id: String,
    project_path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    {
        // A sessão pertence ao projeto (e portanto ao Workspace) que a criou: reautoriza a cada mensagem.
        let owner = state
            .language_servers
            .lock()
            .map_err(|_| AppError::Terminal("sessão indisponível".into()))?
            .get(&session_id)
            .map(|session| session.project_path.clone())
            .ok_or_else(|| AppError::Terminal("sessão não encontrada".into()))?;
        tauri::async_runtime::block_on(tenancy::require_project_access(
            &pool(&state)?,
            &owner,
            "DEVELOPER",
        ))?;
    }
    let mut sessions = state
        .language_servers
        .lock()
        .map_err(|_| AppError::Terminal("servidor LSP indisponível".into()))?;
    let belongs_to_project = sessions
        .get(&session_id)
        .map(|session| session.project_path.clone())
        .ok_or_else(|| AppError::Terminal("sessão LSP não encontrada".into()))?;
    if project_scope_path(&project_path)? != belongs_to_project {
        return Err(AppError::Permission(
            "sessão LSP não pertence ao projeto atual".into(),
        ));
    }
    let session = sessions
        .remove(&session_id)
        .ok_or_else(|| AppError::Terminal("sessão LSP não encontrada".into()))?;
    if let Ok(mut stdin) = session.stdin.lock() {
        stdin.take();
    }
    let mut child = session
        .child
        .lock()
        .map_err(|_| AppError::Terminal("processo LSP indisponível".into()))?;
    let _ = child.kill();
    let _ = child.wait();
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugAdapterInfo {
    pub session_id: String,
    pub adapter_id: String,
    pub executable: String,
    pub arguments: Vec<String>,
    pub project_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DebugAdapterMessageEvent {
    session_id: String,
    message: serde_json::Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DebugAdapterExitEvent {
    session_id: String,
    code: Option<i32>,
}

fn debug_adapter_spec(adapter_id: &str) -> Result<(PathBuf, Vec<String>), AppError> {
    match adapter_id {
        "netcoredbg" => {
            let executable = resolve_executable_path("netcoredbg").ok_or_else(|| {
                AppError::Terminal("adaptador netcoredbg não encontrado no ambiente atual".into())
            })?;
            Ok((executable, vec!["--interpreter=vscode".into()]))
        }
        "debugpy" => {
            let executable = resolve_executable_path("python3")
                .or_else(|| resolve_executable_path("python"))
                .ok_or_else(|| {
                    AppError::Terminal(
                        "Python não encontrado para iniciar o adaptador debugpy".into(),
                    )
                })?;
            Ok((executable, vec!["-m".into(), "debugpy.adapter".into()]))
        }
        "delve" => Err(AppError::Terminal(
            "Delve foi detectado, mas sua interface DAP oficial é um servidor TCP; conexão DAP remota ainda não está implementada".into(),
        )),
        "codelldb" => Err(AppError::Terminal(
            "CodeLLDB foi detectado, mas o transporte de adapter usado pela extensão exige configuração própria; inicialização DAP local ainda não está implementada".into(),
        )),
        _ => Err(AppError::Terminal(format!(
            "adaptador DAP não suportado para execução automatizada: {adapter_id}"
        ))),
    }
}

fn remote_command_path(output: &str, label: &str) -> Result<String, AppError> {
    let path = output
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .ok_or_else(|| AppError::Terminal(format!("{label} não foi encontrado no host remoto")))?;
    if path.chars().any(|character| character.is_control()) {
        return Err(AppError::Terminal(format!(
            "caminho remoto inválido retornado para {label}"
        )));
    }
    Ok(path.to_string())
}

async fn remote_debug_adapter_spec(
    database: &SqlitePool,
    project_path: &str,
    adapter_id: &str,
) -> Result<(String, Vec<String>), AppError> {
    match adapter_id {
        "netcoredbg" => {
            let executable = remote_command_path(
                &run_remote_command(database, project_path, "command -v netcoredbg").await?,
                "netcoredbg",
            )?;
            Ok((executable, vec!["--interpreter=vscode".into()]))
        }
        "debugpy" => {
            let command = "for candidate in python3 python; do if command -v \"$candidate\" >/dev/null 2>&1 && \"$candidate\" -c 'import debugpy' >/dev/null 2>&1; then command -v \"$candidate\"; exit 0; fi; done; exit 127";
            let executable = remote_command_path(
                &run_remote_command(database, project_path, command).await?,
                "Python com debugpy",
            )?;
            Ok((executable, vec!["-m".into(), "debugpy.adapter".into()]))
        }
        "delve" => Err(AppError::Terminal(
            "Delve foi detectado, mas sua interface DAP oficial é um servidor TCP; conexão DAP remota ainda não está implementada".into(),
        )),
        "codelldb" => Err(AppError::Terminal(
            "CodeLLDB foi detectado, mas o transporte de adapter usado pela extensão exige configuração própria; inicialização DAP remota ainda não está implementada".into(),
        )),
        _ => Err(AppError::Terminal(format!(
            "adaptador DAP não suportado para execução automatizada: {adapter_id}"
        ))),
    }
}

fn spawn_debug_adapter_reader(
    app: AppHandle,
    sessions: Arc<Mutex<HashMap<String, DebugAdapterSession>>>,
    session_id: String,
    child: Arc<Mutex<Child>>,
    mut stdout: impl Read + Send + 'static,
) {
    std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let mut chunk = [0_u8; 8192];
        loop {
            match stdout.read(&mut chunk) {
                Ok(0) => break,
                Ok(size) => {
                    buffer.extend_from_slice(&chunk[..size]);
                    while let Some(frame) = take_protocol_frame(&mut buffer) {
                        match frame {
                            Ok(message) => {
                                let _ = app.emit(
                                    "debug-adapter-message",
                                    DebugAdapterMessageEvent {
                                        session_id: session_id.clone(),
                                        message,
                                    },
                                );
                            }
                            Err(error) => {
                                let _ = app.emit(
                                    "debug-adapter-error",
                                    serde_json::json!({ "sessionId": session_id, "error": error }),
                                );
                            }
                        }
                    }
                }
                Err(error) => {
                    let _ = app.emit(
                        "debug-adapter-error",
                        serde_json::json!({ "sessionId": session_id, "error": error.to_string() }),
                    );
                    break;
                }
            }
        }
        let code = child.lock().ok().and_then(|mut process| {
            let status = process.try_wait().ok().flatten().or_else(|| {
                let _ = process.kill();
                process.wait().ok()
            });
            status.and_then(|value| value.code())
        });
        if let Ok(mut entries) = sessions.lock() {
            entries.remove(&session_id);
        }
        let _ = app.emit(
            "debug-adapter-exit",
            DebugAdapterExitEvent { session_id, code },
        );
    });
}

#[tauri::command]
async fn start_debug_adapter(
    app: AppHandle,
    adapter_id: String,
    project_path: String,
    state: State<'_, AppState>,
) -> Result<DebugAdapterInfo, AppError> {
    crate::tenancy::require_project_access_sensitive(
        &crate::pool(&state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    let remote_project = parse_remote_project_path(&project_path)?;
    let (project_scope, executable, arguments, mut command) =
        if let Some((connection_id, _)) = remote_project.as_ref() {
            let database = pool(&state)?;
            let (remote_executable, arguments) =
                remote_debug_adapter_spec(&database, &project_path, &adapter_id).await?;
            let connection =
                load_ssh_connection_for_project(&database, connection_id, &project_path).await?;
            let mut ssh = Command::new("ssh");
            ssh.args(ssh_base_args(&connection))
                .arg(remote_agent_command(
                    &project_path,
                    &remote_executable,
                    &arguments,
                )?);
            (project_path.clone(), remote_executable, arguments, ssh)
        } else {
            let root = project_root(&project_path)?;
            let (executable_path, arguments) = debug_adapter_spec(&adapter_id)?;
            let executable = executable_path.to_string_lossy().into_owned();
            let mut local = Command::new(&executable_path);
            local.current_dir(&root).args(&arguments);
            (
                root.to_string_lossy().into_owned(),
                executable,
                arguments,
                local,
            )
        };
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut process = command.spawn().map_err(|error| {
        AppError::Terminal(format!(
            "não foi possível iniciar o adaptador DAP {adapter_id}: {error}"
        ))
    })?;
    let stdout = process
        .stdout
        .take()
        .ok_or_else(|| AppError::Terminal("adaptador DAP não expôs stdout".into()))?;
    if let Some(mut stderr) = process.stderr.take() {
        std::thread::spawn(move || {
            let mut sink = Vec::new();
            let _ = stderr.read_to_end(&mut sink);
        });
    }
    let stdin = process
        .stdin
        .take()
        .ok_or_else(|| AppError::Terminal("adaptador DAP não expôs stdin".into()))?;
    let child = Arc::new(Mutex::new(process));
    let session_id = Uuid::new_v4().to_string();
    let sessions = state.debug_adapters.clone();
    sessions
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível registrar o adaptador DAP".into()))?
        .insert(
            session_id.clone(),
            DebugAdapterSession {
                child: child.clone(),
                stdin: Arc::new(Mutex::new(Some(stdin))),
                project_path: project_scope.clone(),
                adapter_id: adapter_id.clone(),
            },
        );
    spawn_debug_adapter_reader(app, sessions, session_id.clone(), child, stdout);
    Ok(DebugAdapterInfo {
        session_id,
        adapter_id,
        executable,
        arguments,
        project_path: project_scope,
    })
}

#[tauri::command]
fn send_debug_adapter_message(
    session_id: String,
    project_path: String,
    message: serde_json::Value,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    {
        // A sessão pertence ao projeto (e portanto ao Workspace) que a criou: reautoriza a cada mensagem.
        let owner = state
            .debug_adapters
            .lock()
            .map_err(|_| AppError::Terminal("sessão indisponível".into()))?
            .get(&session_id)
            .map(|session| session.project_path.clone())
            .ok_or_else(|| AppError::Terminal("sessão não encontrada".into()))?;
        tauri::async_runtime::block_on(tenancy::require_project_access(
            &pool(&state)?,
            &owner,
            "DEVELOPER",
        ))?;
    }
    let object = message
        .as_object()
        .ok_or_else(|| AppError::Terminal("mensagem DAP deve ser um objeto JSON".into()))?;
    if !matches!(
        object.get("type").and_then(serde_json::Value::as_str),
        Some("request" | "response" | "event")
    ) {
        return Err(AppError::Terminal(
            "mensagem DAP deve declarar type request, response ou event".into(),
        ));
    }
    let sessions = state
        .debug_adapters
        .lock()
        .map_err(|_| AppError::Terminal("adaptador DAP indisponível".into()))?;
    let session = sessions
        .get(&session_id)
        .ok_or_else(|| AppError::Terminal("sessão DAP não encontrada".into()))?;
    if project_scope_path(&project_path)? != session.project_path {
        return Err(AppError::Permission(
            "sessão DAP não pertence ao projeto atual".into(),
        ));
    }
    let mut stdin = session
        .stdin
        .lock()
        .map_err(|_| AppError::Terminal("stdin DAP indisponível".into()))?;
    let writer = stdin
        .as_mut()
        .ok_or_else(|| AppError::Terminal("stdin DAP já foi encerrado".into()))?;
    write_protocol_frame(writer, &message)
}

#[tauri::command]
fn stop_debug_adapter(
    session_id: String,
    project_path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    {
        // A sessão pertence ao projeto (e portanto ao Workspace) que a criou: reautoriza a cada mensagem.
        let owner = state
            .debug_adapters
            .lock()
            .map_err(|_| AppError::Terminal("sessão indisponível".into()))?
            .get(&session_id)
            .map(|session| session.project_path.clone())
            .ok_or_else(|| AppError::Terminal("sessão não encontrada".into()))?;
        tauri::async_runtime::block_on(tenancy::require_project_access(
            &pool(&state)?,
            &owner,
            "DEVELOPER",
        ))?;
    }
    let mut sessions = state
        .debug_adapters
        .lock()
        .map_err(|_| AppError::Terminal("adaptador DAP indisponível".into()))?;
    let belongs_to_project = sessions
        .get(&session_id)
        .map(|session| session.project_path.clone())
        .ok_or_else(|| AppError::Terminal("sessão DAP não encontrada".into()))?;
    if project_scope_path(&project_path)? != belongs_to_project {
        return Err(AppError::Permission(
            "sessão DAP não pertence ao projeto atual".into(),
        ));
    }
    let session = sessions
        .remove(&session_id)
        .ok_or_else(|| AppError::Terminal("sessão DAP não encontrada".into()))?;
    if let Ok(mut stdin) = session.stdin.lock() {
        stdin.take();
    }
    let mut child = session
        .child
        .lock()
        .map_err(|_| AppError::Terminal("processo DAP indisponível".into()))?;
    let _ = child.kill();
    let _ = child.wait();
    Ok(())
}

fn resolve_executable_path(executable: &str) -> Option<PathBuf> {
    resolve_executable_path_with(
        executable,
        std::env::var_os("PATH"),
        std::env::var_os("PATHEXT"),
    )
}

fn resolve_executable_path_with(
    executable: &str,
    path_value: Option<std::ffi::OsString>,
    _pathext_value: Option<std::ffi::OsString>,
) -> Option<PathBuf> {
    let candidate = Path::new(executable);
    let has_path = candidate.components().count() > 1 || candidate.is_absolute();
    let bases = if has_path {
        vec![candidate.to_path_buf()]
    } else {
        let mut bases = path_value
            .map(|path| {
                std::env::split_paths(&path)
                    .map(|directory| directory.join(executable))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        #[cfg(not(windows))]
        bases.extend(
            [
                "/opt/homebrew/bin",
                "/opt/homebrew/sbin",
                "/opt/local/bin",
                "/usr/local/bin",
                "/usr/bin",
                "/bin",
            ]
            .into_iter()
            .map(|directory| PathBuf::from(directory).join(executable)),
        );
        // Apps iniciados pelo Finder não herdam necessariamente o PATH do shell.
        // Estes diretórios são instalações locais comuns; nenhum script de login é executado.
        #[cfg(not(windows))]
        if let Some(home) = std::env::var_os("HOME") {
            let home = PathBuf::from(home);
            bases.extend(
                [
                    ".local/bin",
                    ".npm-global/bin",
                    ".volta/bin",
                    ".bun/bin",
                    "Library/pnpm",
                ]
                .into_iter()
                .map(|directory| home.join(directory).join(executable)),
            );
        }
        #[cfg(windows)]
        if let Some(program_files) = std::env::var_os("ProgramFiles") {
            bases.push(PathBuf::from(program_files).join(executable));
        }
        #[cfg(windows)]
        for (variable, subdirectory) in [
            ("USERPROFILE", ".local\\bin"),
            ("APPDATA", "npm"),
            ("LOCALAPPDATA", "pnpm"),
        ] {
            if let Some(root) = std::env::var_os(variable) {
                bases.push(PathBuf::from(root).join(subdirectory).join(executable));
            }
        }
        bases
    };
    let path_extensions = _pathext_value
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| {
            if cfg!(windows) {
                ".COM;.EXE;.BAT;.CMD".into()
            } else {
                String::new()
            }
        });
    let mut candidates = Vec::with_capacity(bases.len());
    for base in bases {
        candidates.push(base.clone());
        if base.extension().is_none() {
            for extension in path_extensions.split(';') {
                let extension = extension.trim_start_matches('.');
                if !extension.is_empty() {
                    candidates.push(base.with_extension(extension));
                }
            }
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

fn inspect_executable(executable: &str) -> Option<(PathBuf, Option<String>, bool)> {
    let path = resolve_executable_path(executable)?;
    let mut child = Command::new(&path)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    let started = Instant::now();
    let timed_out = loop {
        match child.try_wait() {
            Ok(Some(_)) => break false,
            Ok(None) if started.elapsed() < Duration::from_secs(3) => {
                std::thread::sleep(Duration::from_millis(20));
            }
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                break true;
            }
            Err(_) => break false,
        }
    };
    let output = child.wait_with_output().ok()?;
    let version = String::from_utf8_lossy(&output.stdout)
        .lines()
        .chain(String::from_utf8_lossy(&output.stderr).lines())
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(ToString::to_string);
    Some((path, version, timed_out))
}

fn detected_shells() -> (String, Vec<String>) {
    let preferred = std::env::var("SHELL")
        .or_else(|_| std::env::var("COMSPEC"))
        .unwrap_or_else(|_| "unknown".into());
    let shells = ENVIRONMENT_TOOL_CATALOG
        .iter()
        .filter(|tool| tool.category == "shell")
        .filter_map(|tool| {
            resolve_executable_path(tool.executable).map(|path| path.to_string_lossy().into_owned())
        })
        .collect::<Vec<_>>();
    (preferred, shells)
}

fn environment_item_from_spec(
    spec: EnvironmentToolSpec,
    environment_key: &str,
    project_path: Option<&str>,
    now: &str,
    inspection: Option<(String, Option<String>, bool)>,
    remote: bool,
) -> EnvironmentItemRecord {
    let (path, version, timed_out) = inspection
        .map(|(path, version, timed_out)| (Some(path), version, timed_out))
        .unwrap_or((None, None, false));
    let available = path.is_some();
    let compatibility = if timed_out {
        "timeout"
    } else if available {
        spec.compatibility
    } else {
        "unavailable"
    };
    EnvironmentItemRecord {
        id: spec.id.into(),
        environment_key: environment_key.into(),
        project_path: project_path.map(ToString::to_string),
        category: spec.category.into(),
        name: spec.name.into(),
        executable: Some(spec.executable.into()),
        path,
        version,
        source: if remote {
            "remote-path".into()
        } else {
            "PATH".into()
        },
        status: "detected".into(),
        compatibility: compatibility.into(),
        capabilities_json: serde_json::to_string(spec.capabilities).unwrap_or_else(|_| "[]".into()),
        metadata_json: serde_json::json!({ "detection": "version", "remote": remote }).to_string(),
        detected_at: now.into(),
        updated_at: now.into(),
    }
}

fn project_manifest_names() -> &'static [&'static str] {
    &[
        "package.json",
        "Cargo.toml",
        "go.mod",
        "pyproject.toml",
        "requirements.txt",
        "pom.xml",
        "build.gradle",
        "build.gradle.kts",
        "Dockerfile",
        "compose.yaml",
        "compose.yml",
        "composer.json",
        "Gemfile",
        "pubspec.yaml",
        "tsconfig.json",
        "vite.config.ts",
        "next.config.js",
        "angular.json",
    ]
}

fn collect_local_manifests(root: &Path) -> HashMap<String, String> {
    let mut manifests = project_manifest_names()
        .iter()
        .filter_map(|name| {
            let path = root.join(name);
            let metadata = fs::metadata(&path).ok()?;
            if !metadata.is_file() || metadata.len() > 128 * 1024 {
                return None;
            }
            Some(((*name).into(), fs::read_to_string(path).ok()?))
        })
        .collect::<HashMap<_, _>>();
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if !file_type.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if !is_dynamic_project_manifest(&name) || manifests.contains_key(&name) {
                continue;
            }
            let path = entry.path();
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if metadata.len() > 128 * 1024 {
                continue;
            }
            if let Ok(contents) = fs::read_to_string(path) {
                manifests.insert(name, contents);
            }
        }
    }
    manifests
}

fn is_dynamic_project_manifest(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.ends_with(".sln")
        || name.ends_with(".csproj")
        || name.ends_with(".fsproj")
        || name.starts_with("vite.config.")
        || name.starts_with("next.config.")
}

fn collect_remote_manifests(raw: &str) -> HashMap<String, String> {
    let mut manifests = HashMap::new();
    let mut current: Option<String> = None;
    let mut content = String::new();
    for line in raw.lines() {
        if let Some(name) = line.strip_prefix("CACTOS_FILE:") {
            current = Some(name.to_string());
            content.clear();
        } else if line == "CACTOS_END" {
            if let Some(name) = current.take() {
                manifests.insert(name, content.clone());
            }
        } else if current.is_some() {
            content.push_str(line);
            content.push('\n');
        }
    }
    manifests
}

fn stack_item(
    id: &str,
    name: &str,
    source: &str,
    version: Option<String>,
    environment_key: &str,
    project_path: Option<&str>,
    now: &str,
) -> EnvironmentItemRecord {
    EnvironmentItemRecord {
        id: format!("stack:{id}"),
        environment_key: environment_key.into(),
        project_path: project_path.map(ToString::to_string),
        category: "framework".into(),
        name: name.into(),
        executable: None,
        path: None,
        version,
        source: source.into(),
        status: "detected".into(),
        compatibility: "stack-detected".into(),
        capabilities_json: "[\"manifest\"]".into(),
        metadata_json: serde_json::json!({ "source": source }).to_string(),
        detected_at: now.into(),
        updated_at: now.into(),
    }
}

fn add_environment_task(
    tasks: &mut Vec<EnvironmentTaskRecord>,
    id: &str,
    label: &str,
    command: &str,
    source: &str,
    reason: &str,
) {
    if !tasks.iter().any(|task| task.id == id) {
        tasks.push(EnvironmentTaskRecord {
            id: id.into(),
            label: label.into(),
            command: command.into(),
            source: source.into(),
            reason: reason.into(),
        });
    }
}

fn detect_project_profile(
    manifests: &HashMap<String, String>,
    environment_key: &str,
    project_path: Option<&str>,
    now: &str,
) -> (Vec<EnvironmentItemRecord>, Vec<EnvironmentTaskRecord>) {
    let mut stacks = Vec::new();
    let mut tasks = Vec::new();
    if let Some(package) = manifests.get("package.json") {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(package) {
            let dependency_version = |name: &str| {
                ["dependencies", "devDependencies", "peerDependencies"]
                    .into_iter()
                    .find_map(|section| value.get(section)?.get(name)?.as_str())
                    .map(ToString::to_string)
            };
            let stack_defs = [
                ("react", "React"),
                ("next", "Next.js"),
                ("vite", "Vite"),
                ("vue", "Vue"),
                ("nuxt", "Nuxt"),
                ("@angular/core", "Angular"),
                ("svelte", "Svelte"),
                ("@sveltejs/kit", "SvelteKit"),
                ("astro", "Astro"),
                ("express", "Express"),
                ("@nestjs/core", "NestJS"),
                ("electron", "Electron"),
                ("@tauri-apps/api", "Tauri"),
            ];
            for (id, name) in stack_defs {
                if let Some(version) = dependency_version(id) {
                    stacks.push(stack_item(
                        id,
                        name,
                        "package.json",
                        Some(version),
                        environment_key,
                        project_path,
                        now,
                    ));
                }
            }
            if let Some(scripts) = value.get("scripts").and_then(serde_json::Value::as_object) {
                for name in scripts.keys() {
                    add_environment_task(
                        &mut tasks,
                        &format!("npm:{name}"),
                        name,
                        &format!("npm run {name}"),
                        "package.json",
                        "script declarado no manifesto",
                    );
                }
            }
        }
        add_environment_task(
            &mut tasks,
            "npm:install",
            "Instalar dependências",
            "npm install",
            "package.json",
            "manifesto Node.js detectado",
        );
    }
    if manifests.contains_key("tsconfig.json") {
        stacks.push(stack_item(
            "typescript",
            "TypeScript",
            "tsconfig.json",
            None,
            environment_key,
            project_path,
            now,
        ));
    }
    if let Some(config) = manifests
        .keys()
        .find(|name| name.to_ascii_lowercase().starts_with("vite.config."))
    {
        if !stacks.iter().any(|stack| stack.id == "stack:vite") {
            stacks.push(stack_item(
                "vite",
                "Vite",
                config,
                None,
                environment_key,
                project_path,
                now,
            ));
        }
    }
    if let Some(config) = manifests
        .keys()
        .find(|name| name.to_ascii_lowercase().starts_with("next.config."))
    {
        if !stacks.iter().any(|stack| stack.id == "stack:next") {
            stacks.push(stack_item(
                "next",
                "Next.js",
                config,
                None,
                environment_key,
                project_path,
                now,
            ));
        }
    }
    if manifests.contains_key("Cargo.toml") {
        stacks.push(stack_item(
            "rust",
            "Rust",
            "Cargo.toml",
            None,
            environment_key,
            project_path,
            now,
        ));
        for (id, label, command) in [
            ("cargo:build", "Build", "cargo build"),
            ("cargo:test", "Testes", "cargo test"),
            ("cargo:run", "Executar", "cargo run"),
        ] {
            add_environment_task(
                &mut tasks,
                id,
                label,
                command,
                "Cargo.toml",
                "manifesto Cargo detectado",
            );
        }
    }
    if manifests.contains_key("go.mod") {
        stacks.push(stack_item(
            "go",
            "Go",
            "go.mod",
            None,
            environment_key,
            project_path,
            now,
        ));
        add_environment_task(
            &mut tasks,
            "go:test",
            "Testes",
            "go test ./...",
            "go.mod",
            "módulo Go detectado",
        );
        add_environment_task(
            &mut tasks,
            "go:build",
            "Build",
            "go build ./...",
            "go.mod",
            "módulo Go detectado",
        );
    }
    if manifests.contains_key("pyproject.toml") || manifests.contains_key("requirements.txt") {
        stacks.push(stack_item(
            "python",
            "Python",
            if manifests.contains_key("pyproject.toml") {
                "pyproject.toml"
            } else {
                "requirements.txt"
            },
            None,
            environment_key,
            project_path,
            now,
        ));
        if manifests.values().any(|content| content.contains("pytest")) {
            add_environment_task(
                &mut tasks,
                "python:pytest",
                "Testes",
                "python -m pytest",
                "pyproject.toml",
                "pytest declarado no projeto",
            );
        }
    }
    if manifests.contains_key("pom.xml") {
        stacks.push(stack_item(
            "java",
            "Java / Maven",
            "pom.xml",
            None,
            environment_key,
            project_path,
            now,
        ));
        add_environment_task(
            &mut tasks,
            "maven:test",
            "Testes",
            "mvn test",
            "pom.xml",
            "projeto Maven detectado",
        );
        add_environment_task(
            &mut tasks,
            "maven:package",
            "Build",
            "mvn package",
            "pom.xml",
            "projeto Maven detectado",
        );
    }
    if manifests.contains_key("build.gradle") || manifests.contains_key("build.gradle.kts") {
        stacks.push(stack_item(
            "gradle",
            "Java / Gradle",
            if manifests.contains_key("build.gradle.kts") {
                "build.gradle.kts"
            } else {
                "build.gradle"
            },
            None,
            environment_key,
            project_path,
            now,
        ));
        add_environment_task(
            &mut tasks,
            "gradle:test",
            "Testes",
            "gradle test",
            "build.gradle",
            "projeto Gradle detectado",
        );
    }
    if manifests.keys().any(|name| {
        let name = name.to_ascii_lowercase();
        name.ends_with(".sln") || name.ends_with(".csproj") || name.ends_with(".fsproj")
    }) {
        stacks.push(stack_item(
            "dotnet",
            ".NET",
            "solução/projeto",
            None,
            environment_key,
            project_path,
            now,
        ));
        add_environment_task(
            &mut tasks,
            "dotnet:build",
            "Build",
            "dotnet build",
            "*.csproj",
            "projeto .NET detectado",
        );
        add_environment_task(
            &mut tasks,
            "dotnet:test",
            "Testes",
            "dotnet test",
            "*.csproj",
            "projeto .NET detectado",
        );
    }
    if manifests.contains_key("composer.json") {
        stacks.push(stack_item(
            "php",
            "PHP / Composer",
            "composer.json",
            None,
            environment_key,
            project_path,
            now,
        ));
    }
    if manifests.contains_key("Gemfile") {
        stacks.push(stack_item(
            "ruby",
            "Ruby / Bundler",
            "Gemfile",
            None,
            environment_key,
            project_path,
            now,
        ));
    }
    if manifests.contains_key("pubspec.yaml") {
        stacks.push(stack_item(
            "dart",
            "Dart / Flutter",
            "pubspec.yaml",
            None,
            environment_key,
            project_path,
            now,
        ));
    }
    if manifests.contains_key("Dockerfile")
        || manifests.contains_key("compose.yaml")
        || manifests.contains_key("compose.yml")
    {
        stacks.push(stack_item(
            "containers",
            "Docker/Compose",
            "Dockerfile/compose",
            None,
            environment_key,
            project_path,
            now,
        ));
    }
    (stacks, tasks)
}

async fn persist_environment_items(
    database: &SqlitePool,
    items: &[EnvironmentItemRecord],
) -> Result<Vec<EnvironmentItemRecord>, AppError> {
    for item in items {
        let project_scope = item.project_path.as_deref().unwrap_or("");
        sqlx::query("INSERT INTO environment_items (id, environment_key, project_path, category, name, executable, path, version, source, status, compatibility, capabilities_json, metadata_json, detected_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'detected', ?, ?, ?, ?, ?) ON CONFLICT(environment_key, project_path, id) DO UPDATE SET category=excluded.category, name=excluded.name, executable=excluded.executable, path=CASE WHEN environment_items.source = 'manual' THEN environment_items.path ELSE excluded.path END, version=excluded.version, source=CASE WHEN environment_items.source = 'manual' THEN environment_items.source ELSE excluded.source END, compatibility=excluded.compatibility, capabilities_json=excluded.capabilities_json, metadata_json=excluded.metadata_json, detected_at=excluded.detected_at, updated_at=excluded.updated_at")
            .bind(&item.id)
            .bind(&item.environment_key)
            .bind(project_scope)
            .bind(&item.category)
            .bind(&item.name)
            .bind(&item.executable)
            .bind(&item.path)
            .bind(&item.version)
            .bind(&item.source)
            .bind(&item.compatibility)
            .bind(&item.capabilities_json)
            .bind(&item.metadata_json)
            .bind(&item.detected_at)
            .bind(&item.updated_at)
            .execute(database)
            .await?;
    }
    let environment_key = items
        .first()
        .map(|item| item.environment_key.as_str())
        .unwrap_or("");
    let project_scope = items
        .first()
        .and_then(|item| item.project_path.as_deref())
        .unwrap_or("");
    Ok(sqlx::query_as::<_, EnvironmentItemRecord>("SELECT id, environment_key, NULLIF(project_path, '') AS project_path, category, name, executable, path, version, source, status, compatibility, capabilities_json, metadata_json, detected_at, updated_at FROM environment_items WHERE environment_key = ? AND project_path = ? ORDER BY category, name")
        .bind(environment_key)
        .bind(project_scope)
        .fetch_all(database)
        .await?)
}

fn environment_key_for_project(
    project_path: Option<&str>,
) -> Result<(String, Option<String>), AppError> {
    let Some(project_path) = project_path else {
        return Ok(("local".into(), None));
    };
    if parse_remote_project_path(project_path)?.is_some() {
        return Ok((project_path.into(), Some(project_path.into())));
    }
    let root = project_root(project_path)?.to_string_lossy().into_owned();
    Ok((format!("local:{root}"), Some(root)))
}

fn validate_manual_executable_path(value: &str, remote: bool) -> Result<String, AppError> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 || trimmed.chars().any(char::is_control) {
        return Err(AppError::Permission(
            "o caminho do executável manual é inválido".into(),
        ));
    }
    if remote {
        let safe_name = !trimmed.contains('/')
            && !trimmed.contains('\\')
            && trimmed
                .chars()
                .all(|character| character.is_ascii_alphanumeric() || ".-_".contains(character));
        if !Path::new(trimmed).is_absolute() && !safe_name {
            return Err(AppError::Permission(
                "um executável remoto precisa ser absoluto ou um nome simples resolvível pelo PATH"
                    .into(),
            ));
        }
        return Ok(trimmed.to_string());
    }
    let path = if Path::new(trimmed).is_absolute() {
        PathBuf::from(trimmed)
    } else {
        resolve_executable_path(trimmed).ok_or_else(|| {
            AppError::Permission("o executável manual não foi encontrado no PATH".into())
        })?
    };
    if !path.is_file() {
        return Err(AppError::Permission(
            "o caminho manual não aponta para um arquivo executável".into(),
        ));
    }
    Ok(path.to_string_lossy().into_owned())
}

fn validate_manual_arguments(arguments: &[String]) -> Result<(), AppError> {
    if arguments.len() > 32 || arguments.iter().map(String::len).sum::<usize>() > 4096 {
        return Err(AppError::Permission(
            "os argumentos manuais excedem o limite permitido".into(),
        ));
    }
    if arguments
        .iter()
        .any(|argument| argument.len() > 512 || argument.chars().any(char::is_control))
    {
        return Err(AppError::Permission(
            "os argumentos manuais contêm caracteres ou tamanhos inválidos".into(),
        ));
    }
    Ok(())
}

async fn load_environment_item_config(
    database: &SqlitePool,
    environment_key: &str,
    project_path: &str,
    item_id: &str,
) -> Result<Option<EnvironmentItemConfigRecord>, AppError> {
    Ok(sqlx::query_as::<_, EnvironmentItemConfigRecord>(
        "SELECT item_id, executable_path, arguments_json FROM environment_item_configs WHERE environment_key = ? AND project_path = ? AND item_id = ?",
    )
    .bind(environment_key)
    .bind(project_path)
    .bind(item_id)
    .fetch_optional(database)
    .await?)
}

async fn apply_environment_item_configs(
    database: &SqlitePool,
    environment_key: &str,
    project_path: &str,
    items: &mut [EnvironmentItemRecord],
) -> Result<(), AppError> {
    let mut configs = HashMap::<String, EnvironmentItemConfigRecord>::new();
    if environment_key.starts_with("local:") && !project_path.is_empty() {
        for config in sqlx::query_as::<_, EnvironmentItemConfigRecord>(
            "SELECT item_id, executable_path, arguments_json FROM environment_item_configs WHERE environment_key = 'local' AND project_path = ''",
        )
        .fetch_all(database)
        .await?
        {
            configs.insert(config.item_id.clone(), config);
        }
    }
    for config in sqlx::query_as::<_, EnvironmentItemConfigRecord>(
        "SELECT item_id, executable_path, arguments_json FROM environment_item_configs WHERE environment_key = ? AND project_path = ?",
    )
    .bind(environment_key)
    .bind(project_path)
    .fetch_all(database)
    .await?
    {
        configs.insert(config.item_id.clone(), config);
    }
    for config in configs.into_values() {
        let Some(item) = items.iter_mut().find(|item| item.id == config.item_id) else {
            continue;
        };
        let arguments =
            serde_json::from_str::<Vec<String>>(&config.arguments_json).unwrap_or_default();
        if !project_path.starts_with("ssh://") {
            let inspection = inspect_executable(&config.executable_path);
            item.path = inspection
                .as_ref()
                .map(|(path, _, _)| path.to_string_lossy().into_owned());
            item.version = inspection
                .as_ref()
                .and_then(|(_, version, _)| version.clone());
            item.compatibility = match inspection {
                Some((_, _, true)) => "timeout".into(),
                Some(_) => ENVIRONMENT_TOOL_CATALOG
                    .iter()
                    .find(|spec| spec.id == item.id)
                    .map(|spec| spec.compatibility)
                    .unwrap_or("detected-only")
                    .into(),
                None => "unavailable".into(),
            };
        } else {
            item.path = Some(config.executable_path);
        }
        item.source = "manual".into();
        item.metadata_json = serde_json::json!({
            "manual": true,
            "arguments": arguments,
        })
        .to_string();
    }
    Ok(())
}

async fn detect_environment_remote(
    database: &SqlitePool,
    project_path: &str,
    environment_key: &str,
    now: &str,
) -> Result<
    (
        String,
        String,
        String,
        Vec<String>,
        Vec<EnvironmentItemRecord>,
        HashMap<String, String>,
    ),
    AppError,
> {
    let mut command = String::from("printf 'CACTOS_META\\t%s\\t%s\\t%s\\n' \"$(uname -s 2>/dev/null || printf unknown)\" \"$(uname -m 2>/dev/null || printf unknown)\" \"${SHELL:-unknown}\"; for tool in ");
    for spec in ENVIRONMENT_TOOL_CATALOG {
        command.push_str(spec.executable);
        command.push(' ');
    }
    command.push_str("; do if command -v \"$tool\" >/dev/null 2>&1; then printf 'CACTOS_TOOL\\t%s\\t%s\\t' \"$tool\" \"$(command -v \"$tool\")\"; \"$tool\" --version 2>&1 | head -n 1; fi; done");
    let output = run_remote_command(database, project_path, &command).await?;
    let mut os = "unknown".into();
    let mut architecture = "unknown".into();
    let mut shell = "unknown".into();
    let mut detected: HashMap<String, (String, String)> = HashMap::new();
    for line in output.lines() {
        let parts = line.splitn(4, '\t').collect::<Vec<_>>();
        if parts.first() == Some(&"CACTOS_META") && parts.len() == 4 {
            os = parts[1].into();
            architecture = parts[2].into();
            shell = parts[3].into();
        } else if parts.first() == Some(&"CACTOS_TOOL") && parts.len() == 4 {
            detected.insert(
                parts[1].into(),
                (parts[2].into(), parts[3].trim().to_string()),
            );
        }
    }
    let items = ENVIRONMENT_TOOL_CATALOG
        .iter()
        .map(|spec| {
            let inspection = detected
                .get(spec.executable)
                .map(|(path, version)| (path.clone(), Some(version.clone()), false));
            environment_item_from_spec(
                *spec,
                environment_key,
                Some(project_path),
                now,
                inspection,
                true,
            )
        })
        .collect::<Vec<_>>();
    let manifest_command = remote_project_manifest_command();
    let manifests = collect_remote_manifests(
        &run_remote_command(database, project_path, &manifest_command).await?,
    );
    Ok((os, architecture, shell, Vec::new(), items, manifests))
}

fn remote_project_manifest_command() -> String {
    format!(
        "for file in {} ./*.sln ./*.csproj ./*.fsproj ./vite.config.* ./next.config.*; do if test -f \"$file\"; then name=\"${{file#./}}\"; printf 'CACTOS_FILE:%s\\n' \"$name\"; head -c 131072 \"$file\"; printf '\\nCACTOS_END\\n'; fi; done",
        project_manifest_names().join(" ")
    )
}

#[tauri::command]
async fn detect_environment(
    project_path: Option<String>,
    state: State<'_, AppState>,
) -> Result<EnvironmentSnapshotRecord, AppError> {
    tenancy::require_optional_project(&pool(&state)?, project_path.as_deref(), "VIEWER", false)
        .await?;
    let database = pool(&state)?;
    let (environment_key, canonical_project) =
        environment_key_for_project(project_path.as_deref())?;
    let now = Utc::now().to_rfc3339();
    let remote = project_path
        .as_deref()
        .is_some_and(|path| path.starts_with("ssh://"));
    let (os, architecture, shell, mut shells, mut items, manifests) = if remote {
        detect_environment_remote(
            &database,
            project_path.as_deref().unwrap(),
            &environment_key,
            &now,
        )
        .await?
    } else {
        let (shell, shells) = detected_shells();
        let root = canonical_project.as_deref().map(Path::new);
        let manifests = root.map(collect_local_manifests).unwrap_or_default();
        let items = ENVIRONMENT_TOOL_CATALOG
            .iter()
            .map(|spec| {
                environment_item_from_spec(
                    *spec,
                    &environment_key,
                    canonical_project.as_deref(),
                    &now,
                    inspect_executable(spec.executable).map(|(path, version, timed_out)| {
                        (path.to_string_lossy().into_owned(), version, timed_out)
                    }),
                    false,
                )
            })
            .collect::<Vec<_>>();
        (
            std::env::consts::OS.into(),
            std::env::consts::ARCH.into(),
            shell,
            shells,
            items,
            manifests,
        )
    };
    if shells.is_empty() {
        shells = items
            .iter()
            .filter(|item| item.category == "shell")
            .filter_map(|item| item.path.clone())
            .collect();
    }
    apply_environment_item_configs(
        &database,
        &environment_key,
        canonical_project.as_deref().unwrap_or_default(),
        &mut items,
    )
    .await?;
    let (stacks, tasks) = detect_project_profile(
        &manifests,
        &environment_key,
        canonical_project.as_deref(),
        &now,
    );
    let languages = language_supports_from_items(&items, remote);
    items.extend(stacks.clone());
    let items = persist_environment_items(&database, &items).await?;
    Ok(EnvironmentSnapshotRecord {
        environment_key,
        project_path: canonical_project,
        os,
        architecture,
        shell,
        shells,
        items: items
            .iter()
            .filter(|item| item.category != "framework")
            .cloned()
            .collect(),
        stacks: items
            .into_iter()
            .filter(|item| item.category == "framework")
            .collect(),
        tasks,
        languages,
        detected_at: now,
    })
}

#[tauri::command]
async fn set_environment_item_status(
    environment_key: String,
    project_path: Option<String>,
    item_id: String,
    status: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    tenancy::require_optional_project(&pool(&state)?, project_path.as_deref(), "DEVELOPER", true)
        .await?;
    if !matches!(
        status.as_str(),
        "detected" | "active" | "ignored" | "configure"
    ) {
        return Err(AppError::Terminal("estado de ambiente inválido".into()));
    }
    let database = pool(&state)?;
    let result = sqlx::query("UPDATE environment_items SET status = ?, updated_at = ? WHERE environment_key = ? AND project_path = ? AND id = ?")
        .bind(status)
        .bind(Utc::now().to_rfc3339())
        .bind(environment_key)
        .bind(project_path.unwrap_or_default())
        .bind(item_id)
        .execute(&database)
        .await?;
    if result.rows_affected() != 1 {
        return Err(AppError::Terminal(
            "item de ambiente não encontrado; execute a detecção novamente".into(),
        ));
    }
    Ok(())
}

#[tauri::command]
async fn configure_environment_item(
    environment_key: String,
    project_path: Option<String>,
    item_id: String,
    executable_path: String,
    arguments: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    tenancy::require_optional_project(&pool(&state)?, project_path.as_deref(), "DEVELOPER", true)
        .await?;
    if item_id.trim().is_empty() || item_id.len() > 160 || item_id.chars().any(char::is_control) {
        return Err(AppError::Permission(
            "item de ambiente inválido para configuração manual".into(),
        ));
    }
    validate_manual_arguments(&arguments)?;
    let database = pool(&state)?;
    let project_scope = project_path.clone().unwrap_or_default();
    let category = sqlx::query_scalar::<_, String>(
        "SELECT category FROM environment_items WHERE environment_key = ? AND project_path = ? AND id = ?",
    )
    .bind(&environment_key)
    .bind(&project_scope)
    .bind(&item_id)
    .fetch_optional(&database)
    .await?
    .ok_or_else(|| {
        AppError::Terminal("item de ambiente não encontrado; execute a detecção novamente".into())
    })?;
    if category == "framework" {
        return Err(AppError::Permission(
            "frameworks detectados por manifesto não aceitam executável manual".into(),
        ));
    }
    let remote = project_scope.starts_with("ssh://");
    let normalized_path = validate_manual_executable_path(&executable_path, remote)?;
    let arguments_json = serde_json::to_string(&arguments)?;
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO environment_item_configs (id, environment_key, project_path, item_id, executable_path, arguments_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(environment_key, project_path, item_id) DO UPDATE SET executable_path=excluded.executable_path, arguments_json=excluded.arguments_json, updated_at=excluded.updated_at")
        .bind(Uuid::new_v4().to_string())
        .bind(&environment_key)
        .bind(&project_scope)
        .bind(&item_id)
        .bind(&normalized_path)
        .bind(&arguments_json)
        .bind(&now)
        .bind(&now)
        .execute(&database)
        .await?;
    sqlx::query("UPDATE environment_items SET path = ?, source = 'manual', status = 'configure', metadata_json = ?, updated_at = ? WHERE environment_key = ? AND project_path = ? AND id = ?")
        .bind(&normalized_path)
        .bind(serde_json::json!({ "manual": true, "arguments": arguments }).to_string())
        .bind(&now)
        .bind(&environment_key)
        .bind(&project_scope)
        .bind(&item_id)
        .execute(&database)
        .await?;
    if !project_scope.is_empty() {
        audit_user_operation(
            &database,
            &project_scope,
            "environment.item.configure",
            &item_id,
            serde_json::json!({ "manual": true, "argumentCount": arguments.len() }),
        )
        .await;
    }
    Ok(())
}

fn remote_agent_command(
    project_path: &str,
    executable: &str,
    arguments: &[String],
) -> Result<String, AppError> {
    let Some((_, remote_root)) = parse_remote_project_path(project_path)? else {
        return Err(AppError::InvalidProjectPath(project_path.to_string()));
    };
    let mut command = format!(
        "cd {} && exec {}",
        shell_quote(&remote_root),
        shell_quote(executable)
    );
    for argument in arguments {
        command.push(' ');
        command.push_str(&shell_quote(argument));
    }
    Ok(command)
}

fn remote_process_command(
    project_path: &str,
    executable: &str,
    arguments: &[String],
) -> Result<String, AppError> {
    let Some((_, remote_root)) = parse_remote_project_path(project_path)? else {
        return Err(AppError::InvalidProjectPath(project_path.to_string()));
    };
    let mut command = format!(
        "cd {} && printf '{}%s\\n' \"$$\" >&2 && exec {}",
        shell_quote(&remote_root),
        REMOTE_PROCESS_PID_PREFIX,
        shell_quote(executable)
    );
    for argument in arguments {
        command.push(' ');
        command.push_str(&shell_quote(argument));
    }
    Ok(command)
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
            let event = serde_json::from_str::<serde_json::Value>(&line).unwrap_or_else(
                |_| serde_json::json!({ "type": "raw", "text": strip_ansi(&line) }),
            );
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
    // Arquivos temporários de MCP da sessão: apagados quando esta thread termina (processo encerrado).
    _session_files: mcp_inject::SessionFiles,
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
                            agents_for_dispatch.clone(),
                            &database_session_id,
                        )
                        .await
                        {
                            tracing::warn!(%error, session_id = %database_session_id, "falha ao despachar mensagem pendente");
                        }
                    }
                }
                let session_info = sqlx::query_as::<_, (String, String)>(
                    "SELECT project_path, agent_id FROM agent_sessions WHERE id = ?",
                )
                .bind(&database_session_id)
                .fetch_optional(&database)
                .await
                .ok()
                .flatten();
                if let Some((project_path, agent_id)) = session_info {
                    let linked = sqlx::query_scalar::<_, i64>(
                        "SELECT COUNT(*) FROM orch_tasks WHERE session_id = ?",
                    )
                    .bind(&database_session_id)
                    .fetch_one(&database)
                    .await
                    .unwrap_or(0)
                        > 0;
                    if !linked {
                        notifications::dispatch(
                            database.clone(),
                            project_path,
                            format!("chat-exit:{database_session_id}"),
                            None,
                            Some(database_session_id.clone()),
                            if next_status == "completed" {
                                "chat.completed"
                            } else {
                                "chat.failed"
                            }
                            .into(),
                            if next_status == "completed" {
                                format!("{agent_id} concluiu a solicitação.")
                            } else {
                                format!("{agent_id} terminou com erro.")
                            },
                        );
                    }
                }
                let _ = app.emit(
                    "agent-session-exit",
                    serde_json::json!({ "sessionId": event_session_id, "status": next_status }),
                );
                // Só remova a sessão viva após persistir o estado terminal. Caso contrário,
                // o supervisor pode observar `running` no banco e ausência no mapa entre
                // o fim do processo e este UPDATE, classificando uma execução concluída
                // como `interrupted`.
                if let Ok(mut sessions) = agents_for_dispatch.lock() {
                    sessions.remove(&database_session_id);
                }
            });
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
#[allow(clippy::too_many_arguments)]
async fn start_agent_session(
    app: AppHandle,
    provider: String,
    project_path: String,
    prompt: String,
    sandbox: String,
    approval_id: Option<String>,
    model: Option<String>,
    images: Option<Vec<String>>,
    permission_mode: Option<String>,
    effort: Option<String>,
    state: State<'_, AppState>,
) -> Result<AgentSessionRecord, AppError> {
    let database = pool(&state)?;
    start_agent_runtime(
        app,
        provider,
        project_path,
        prompt,
        sandbox,
        approval_id,
        model,
        images,
        permission_mode,
        effort,
        database,
        state.agents.clone(),
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn start_agent_runtime(
    app: AppHandle,
    provider: String,
    project_path: String,
    prompt: String,
    sandbox: String,
    approval_id: Option<String>,
    model: Option<String>,
    images: Option<Vec<String>>,
    permission_mode: Option<String>,
    effort: Option<String>,
    database: SqlitePool,
    agents: Arc<Mutex<HashMap<String, AgentSession>>>,
) -> Result<AgentSessionRecord, AppError> {
    tenancy::require_project_access_sensitive(&database, &project_path, "DEVELOPER").await?;
    profiles::require_agent_allowed(&database, &project_path, &provider).await?;
    let remote_project = parse_remote_project_path(&project_path)?;
    let root = remote_project
        .as_ref()
        .map(|(_, path)| PathBuf::from(path))
        .map(Ok)
        .unwrap_or_else(|| project_root(&project_path))?;
    let sandbox = validate_agent_sandbox(&sandbox)?;
    let mode = PermissionMode::resolve(
        permission_mode.as_deref(),
        sandbox,
        remote_project.is_some(),
    )?;
    let mut adapter = if remote_project.is_some() {
        remote_agent_adapter(&database, &project_path, &provider).await?
    } else {
        match provider.as_str() {
            "codex" => codex_adapter(),
            "claude" => claude_adapter(),
            "gemini" => gemini_adapter(),
            other => headless_adapter(other).ok_or_else(|| {
                AppError::Terminal(
                    "o adaptador ainda não possui execução de sessão implementada".into(),
                )
            })?,
        }
    };
    let manual_arguments = if let Some((executable, arguments)) =
        manual_agent_config(&database, &project_path, &provider).await?
    {
        apply_manual_agent_executable(&mut adapter, executable);
        arguments
    } else {
        Vec::new()
    };
    if !adapter.installed {
        return Err(AppError::Terminal(format!(
            "{} não foi encontrado",
            adapter.display_name
        )));
    }
    let prompt = prompt.trim();
    // Imagens anexadas: só de pastas de mídia da Cactos e só para CLIs com suporte verificado (ver media.rs).
    if remote_project.is_some() && images.as_ref().is_some_and(|list| !list.is_empty()) {
        return Err(AppError::Permission(
            "imagens locais não podem ser enviadas a sessões em hosts SSH".into(),
        ));
    }
    let image_delivery = media::images_for_session(&app, &adapter.id, &images)?;
    let prompt_with_images = format!("{prompt}{}", image_delivery.prompt_suffix);
    let prompt = prompt_with_images.as_str();
    if prompt.is_empty() || prompt.len() > 50_000 {
        return Err(AppError::Terminal("o prompt do agente é inválido".into()));
    }
    let model = validate_agent_model(model)?;
    let session_id = Uuid::new_v4().to_string();
    authorize_agent_sandbox(
        &database,
        &project_path,
        &session_id,
        sandbox,
        mode,
        approval_id.as_deref(),
    )
    .await?;
    ensure_agent_record(&database, &adapter).await?;
    let mut command = if let Some((connection_id, _)) = remote_project.as_ref() {
        let connection =
            load_ssh_connection_for_project(&database, connection_id, &project_path).await?;
        let mut ssh = Command::new("ssh");
        ssh.args(ssh_base_args(&connection));
        ssh
    } else {
        let mut local = Command::new(&adapter.executable);
        local.current_dir(&root);
        local
    };
    let mut agent_arguments = Vec::new();
    // MCPs do Hub autorizados para este agente/projeto/permissão (sem tocar nas configs globais do agente).
    let mcp = mcp_inject::prepare_for_process(&app, &adapter.id, &project_path, sandbox);
    if adapter.id == "codex" {
        agent_arguments.extend(["exec", "--json"].into_iter().map(ToString::to_string));
        agent_arguments.extend(mode.codex_start_flags(sandbox));
        agent_arguments.push("--skip-git-repo-check".to_string());
        insert_image_args(&mut agent_arguments, 1, &image_delivery.args);
        insert_image_args(&mut agent_arguments, 2, &image_delivery.args);
        append_model_arg(&mut agent_arguments, model.as_deref());
        append_effort_arg(&mut agent_arguments, "codex", effort.as_deref())?;
        agent_arguments.extend(mcp.args.clone());
        agent_arguments.extend(manual_arguments.clone());
        agent_arguments.push(prompt.to_string());
    } else if adapter.id == "gemini" {
        agent_arguments.extend(gemini_args(sandbox, mode, None));
        append_model_arg(&mut agent_arguments, model.as_deref());
        agent_arguments.extend(manual_arguments.clone());
        agent_arguments.push(gemini_prompt_arg(prompt));
    } else if headless_agent_definition(&adapter.id).is_some() {
        agent_arguments.extend(headless_agent_args(
            &adapter.id,
            sandbox,
            prompt,
            model.as_deref(),
            false,
        )?);
        command.stdin(Stdio::null());
    } else {
        // `--mcp-config` é variádico: vem antes de `-p` para nunca engolir o prompt posicional.
        agent_arguments.extend(claude_args_with_mcp(&mcp.args, sandbox, mode, None));
        append_model_arg(&mut agent_arguments, model.as_deref());
        append_effort_arg(&mut agent_arguments, "claude", effort.as_deref())?;
        agent_arguments.extend(manual_arguments.clone());
        if mode.claude_host_prompts(sandbox) {
            command.stdin(Stdio::piped());
        } else {
            // `--` encerra as opções: flags variádicas (`--permission-prompts`, `--tools`) engoliriam o prompt.
            agent_arguments.push("--".to_string());
            agent_arguments.push(prompt.to_string());
        }
    }
    if remote_project.is_some() {
        command.arg(remote_agent_command(
            &project_path,
            &adapter.executable,
            &agent_arguments,
        )?);
        if !(adapter.id == "claude" && mode.claude_host_prompts(sandbox)) {
            command.stdin(Stdio::null());
        }
    } else {
        command.args(&agent_arguments);
        command.envs(&mcp.env);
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
    if let Some(notice) = mcp_inject::plan_notice(&mcp.plan) {
        let _ = persist_agent_event(
            &app,
            &database,
            &session_id,
            serde_json::json!({ "type": "mcp_injection", "text": notice }),
        )
        .await;
    }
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
        agents,
        session_id.clone(),
        child,
        database.clone(),
        mcp.files,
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
    model: Option<String>,
    images: Option<Vec<String>>,
    permission_mode: Option<String>,
    effort: Option<String>,
    database: SqlitePool,
    agents: Arc<Mutex<HashMap<String, AgentSession>>>,
) -> Result<AgentSessionRecord, AppError> {
    let remote_project = parse_remote_project_path(&project_path)?;
    let root = remote_project
        .as_ref()
        .map(|(_, path)| PathBuf::from(path))
        .map(Ok)
        .unwrap_or_else(|| project_root(&project_path))?;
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
    if remote_project.is_some() && images.as_ref().is_some_and(|list| !list.is_empty()) {
        return Err(AppError::Permission(
            "imagens locais não podem ser enviadas a sessões em hosts SSH".into(),
        ));
    }
    let image_delivery = media::images_for_session(&app, &record.agent_id, &images)?;
    let prompt_with_images = format!("{prompt}{}", image_delivery.prompt_suffix);
    let prompt = prompt_with_images.as_str();
    if prompt.len() > 50_000 {
        return Err(AppError::Terminal("o prompt do agente é inválido".into()));
    }
    let sandbox = validate_agent_sandbox(&record.sandbox)?;
    let model = validate_agent_model(model)?;
    if requested_sandbox != sandbox {
        return Err(AppError::Permission(
            "a retomada deve preservar o sandbox original da sessão".into(),
        ));
    }
    let external_session_id = match record.external_session_id {
        Some(value) => value,
        // Agentes headless retomam pela conversa mais recente do diretório (sem identificador próprio).
        None if headless_agent_definition(&record.agent_id).is_some() => String::new(),
        None => {
            return Err(AppError::Terminal(
                "a sessão ainda não forneceu um identificador retomável".into(),
            ))
        }
    };
    let mut adapter = if remote_project.is_some() {
        remote_agent_adapter(&database, &project_path, &record.agent_id).await?
    } else {
        match record.agent_id.as_str() {
            "codex" => codex_adapter(),
            "claude" => claude_adapter(),
            "gemini" => gemini_adapter(),
            other => headless_adapter(other).ok_or_else(|| {
                AppError::Terminal(
                    "o adaptador desta sessão ainda não possui retomada implementada".into(),
                )
            })?,
        }
    };
    let manual_arguments = if let Some((executable, arguments)) =
        manual_agent_config(&database, &project_path, &record.agent_id).await?
    {
        apply_manual_agent_executable(&mut adapter, executable);
        arguments
    } else {
        Vec::new()
    };
    let mode = PermissionMode::resolve(
        permission_mode.as_deref(),
        sandbox,
        remote_project.is_some(),
    )?;
    authorize_agent_sandbox(
        &database,
        &project_path,
        &session_id,
        sandbox,
        mode,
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
    let mut command = if let Some((connection_id, _)) = remote_project.as_ref() {
        let connection =
            load_ssh_connection_for_project(&database, connection_id, &project_path).await?;
        let mut ssh = Command::new("ssh");
        ssh.args(ssh_base_args(&connection));
        ssh
    } else {
        let mut local = Command::new(&adapter.executable);
        local.current_dir(&root);
        local
    };
    let mut agent_arguments = Vec::new();
    // MCPs do Hub autorizados para este agente/projeto/permissão (sem tocar nas configs globais do agente).
    let mcp = mcp_inject::prepare_for_process(&app, &adapter.id, &project_path, sandbox);
    if adapter.id == "codex" {
        agent_arguments.extend(
            [
                "exec",
                "resume",
                "--json",
                "--skip-git-repo-check",
                external_session_id.as_str(),
            ]
            .into_iter()
            .map(ToString::to_string),
        );
        // Antes do ID da sessão, que é posicional.
        let at = agent_arguments.len() - 1;
        agent_arguments.splice(at..at, mode.codex_resume_flags());
        append_model_arg(&mut agent_arguments, model.as_deref());
        append_effort_arg(&mut agent_arguments, "codex", effort.as_deref())?;
        agent_arguments.extend(mcp.args.clone());
        agent_arguments.extend(manual_arguments.clone());
        agent_arguments.push(prompt.to_string());
    } else if adapter.id == "gemini" {
        agent_arguments.extend(gemini_args(
            sandbox,
            mode,
            Some(external_session_id.as_str()),
        ));
        append_model_arg(&mut agent_arguments, model.as_deref());
        agent_arguments.extend(manual_arguments.clone());
        agent_arguments.push(gemini_prompt_arg(prompt));
    } else if headless_agent_definition(&adapter.id).is_some() {
        agent_arguments.extend(headless_agent_args(
            &adapter.id,
            sandbox,
            prompt,
            model.as_deref(),
            true,
        )?);
        command.stdin(Stdio::null());
    } else {
        agent_arguments.extend(claude_args_with_mcp(
            &mcp.args,
            sandbox,
            mode,
            Some(external_session_id.as_str()),
        ));
        append_model_arg(&mut agent_arguments, model.as_deref());
        append_effort_arg(&mut agent_arguments, "claude", effort.as_deref())?;
        agent_arguments.extend(manual_arguments.clone());
        if mode.claude_host_prompts(sandbox) {
            command.stdin(Stdio::piped());
        } else {
            // `--` encerra as opções: flags variádicas (`--permission-prompts`, `--tools`) engoliriam o prompt.
            agent_arguments.push("--".to_string());
            agent_arguments.push(prompt.to_string());
        }
    }
    if remote_project.is_some() {
        command.arg(remote_agent_command(
            &project_path,
            &adapter.executable,
            &agent_arguments,
        )?);
        if !(adapter.id == "claude" && mode.claude_host_prompts(sandbox)) {
            command.stdin(Stdio::null());
        }
    } else {
        command.args(&agent_arguments);
        command.envs(&mcp.env);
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
    if let Some(notice) = mcp_inject::plan_notice(&mcp.plan) {
        let _ = persist_agent_event(
            &app,
            &database,
            &session_id,
            serde_json::json!({ "type": "mcp_injection", "text": notice }),
        )
        .await;
    }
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
        agents,
        session_id.clone(),
        child,
        database.clone(),
        mcp.files,
    );
    Ok(sqlx::query_as::<_, AgentSessionRecord>("SELECT id, agent_id, project_path, cwd, external_session_id, status, sandbox, created_at, started_at, ended_at FROM agent_sessions WHERE id = ?")
        .bind(session_id)
        .fetch_one(&database)
        .await?)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn resume_agent_session(
    app: AppHandle,
    project_path: String,
    session_id: String,
    prompt: String,
    sandbox: String,
    approval_id: Option<String>,
    model: Option<String>,
    images: Option<Vec<String>>,
    permission_mode: Option<String>,
    effort: Option<String>,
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
        model,
        images,
        permission_mode,
        effort,
        database,
        state.agents.clone(),
    )
    .await
}

/// Registra no Chat a conversa que o usuário vinha tendo na CLI desta pasta.
#[tauri::command]
async fn import_cli_session(
    project_path: String,
    cwd: String,
    agent_id: String,
    state: State<'_, AppState>,
) -> Result<AgentSessionRecord, AppError> {
    let database = pool(&state)?;
    crate::tenancy::require_project_access(&database, &project_path, "VIEWER").await?;
    let external = cli_sessions::latest(&agent_id, &cwd).ok_or_else(|| {
        AppError::Terminal("Nenhuma conversa dessa CLI foi encontrada nesta pasta. Envie uma mensagem no terminal primeiro.".to_string())
    })?;
    let existing = list_agent_sessions_in(&database, &project_path)
        .await?
        .into_iter()
        .find(|record| record.external_session_id.as_deref() == Some(external.as_str()));
    if let Some(record) = existing {
        return Ok(record);
    }
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO agent_sessions (id, agent_id, project_path, cwd, external_session_id, status, sandbox, created_at, started_at, ended_at) VALUES (?, ?, ?, ?, ?, 'completed', 'read-only', ?, ?, ?)")
        .bind(&id)
        .bind(&agent_id)
        .bind(&project_path)
        .bind(&cwd)
        .bind(&external)
        .bind(&now)
        .bind(&now)
        .bind(&now)
        .execute(&database)
        .await?;
    list_agent_sessions_in(&database, &project_path)
        .await?
        .into_iter()
        .find(|record| record.id == id)
        .ok_or_else(|| AppError::Terminal("Não foi possível registrar a conversa.".to_string()))
}

#[tauri::command]
async fn list_agent_sessions(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<AgentSessionRecord>, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    let database = pool(&state)?;
    list_agent_sessions_in(&database, &project_path).await
}

async fn list_agent_sessions_in(
    database: &SqlitePool,
    project_path: &str,
) -> Result<Vec<AgentSessionRecord>, AppError> {
    Ok(sqlx::query_as::<_, AgentSessionRecord>("SELECT id, agent_id, project_path, cwd, external_session_id, status, sandbox, created_at, started_at, ended_at, (SELECT substr(content, 1, 200) FROM agent_messages WHERE agent_messages.session_id = agent_sessions.id AND role = 'user' AND content IS NOT NULL AND trim(content) <> '' ORDER BY created_at ASC LIMIT 1) AS preview FROM agent_sessions WHERE project_path = ? ORDER BY created_at DESC LIMIT 50")
        .bind(project_path)
        .fetch_all(database)
        .await?)
}

async fn load_agent_history(
    database: &SqlitePool,
    project_path: &str,
    session_id: &str,
) -> Result<Vec<AgentHistoryRecord>, AppError> {
    // As 3000 linhas mais recentes, em ordem cronológica.
    let mut records = sqlx::query_as::<_, AgentHistoryRecord>(
        "SELECT messages.id, messages.session_id, messages.role, messages.event_type, messages.content, messages.created_at, messages.raw_event FROM agent_messages messages INNER JOIN agent_sessions sessions ON sessions.id = messages.session_id WHERE messages.session_id = ? AND sessions.project_path = ? AND messages.event_type != 'stderr' ORDER BY messages.created_at DESC, messages.rowid DESC LIMIT 3000",
    )
    .bind(session_id)
    .bind(project_path)
    .fetch_all(database)
    .await?;
    records.reverse();
    for record in &mut records {
        record.raw_event = record
            .raw_event
            .take()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .map(|mut event| {
                // No Gemini a própria resposta vem em `content`: essa fica inteira.
                let answer = (event.get("type").and_then(serde_json::Value::as_str)
                    == Some("message"))
                .then(|| event.get("content").cloned())
                .flatten();
                shorten_history_payload(&mut event);
                if let Some(answer) = answer {
                    event["content"] = answer;
                }
                event.to_string()
            });
    }
    Ok(records)
}

/// Saídas de ferramenta podem ter megabytes; o chat só precisa saber que existiram.
fn shorten_history_payload(value: &mut serde_json::Value) {
    const LIMIT: usize = 400;
    match value {
        serde_json::Value::Array(items) => items.iter_mut().for_each(shorten_history_payload),
        serde_json::Value::Object(map) => {
            for (key, entry) in map.iter_mut() {
                let bulky = matches!(
                    key.as_str(),
                    "content"
                        | "output"
                        | "aggregated_output"
                        | "stdout"
                        | "stderr"
                        | "originalFile"
                        | "old_string"
                        | "new_string"
                        | "thinking"
                        | "data"
                );
                match entry {
                    serde_json::Value::String(text) if bulky && text.chars().count() > LIMIT => {
                        *text = text.chars().take(LIMIT).collect();
                    }
                    _ => shorten_history_payload(entry),
                }
            }
        }
        _ => {}
    }
}

#[tauri::command]
async fn list_agent_history(
    project_path: String,
    session_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<AgentHistoryRecord>, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    let database = pool(&state)?;
    let project_path = project_scope_path(&project_path)?;
    load_agent_history(&database, &project_path, &session_id).await
}

#[tauri::command]
async fn stop_agent_session(
    project_path: String,
    session_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let project_path = project_scope_path(&project_path)?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    let project_path = project_scope_path(&project_path)?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let project_path = project_scope_path(&project_path)?;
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
    let project_path = project_scope_path(&project_path)?;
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
        None,
        None,
        None,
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let project_path = project_scope_path(&project_path)?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    let project_path = project_scope_path(&project_path)?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let project_path = project_scope_path(&project_path)?;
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

/// Projetos remotos usam uma referência local estável, mas o conteúdo permanece no host SSH:
/// `ssh://<id-da-conexão>/<caminho-absoluto-no-host>`.
fn parse_remote_project_path(project_path: &str) -> Result<Option<(String, String)>, AppError> {
    let Some(rest) = project_path.strip_prefix("ssh://") else {
        return Ok(None);
    };
    let (connection_id, remote_path) = rest
        .split_once('/')
        .map(|(id, path)| (id, format!("/{path}")))
        .unwrap_or((rest, "/".to_string()));
    if connection_id.trim().is_empty()
        || connection_id
            .chars()
            .any(|character| character.is_control())
        || !remote_path.starts_with('/')
        || remote_path
            .chars()
            .any(|character| character == '\0' || character == '\n' || character == '\r')
    {
        return Err(AppError::InvalidProjectPath(project_path.to_string()));
    }
    Ok(Some((connection_id.to_string(), remote_path)))
}

fn project_scope_path(project_path: &str) -> Result<String, AppError> {
    if parse_remote_project_path(project_path)?.is_some() {
        Ok(project_path.to_string())
    } else {
        Ok(project_root(project_path)?.to_string_lossy().into_owned())
    }
}

fn validate_remote_relative_path(relative_path: &str) -> Result<(), AppError> {
    let requested = Path::new(relative_path);
    if requested.is_absolute()
        || requested.components().any(|component| {
            matches!(
                component,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
        || relative_path
            .chars()
            .any(|character| character == '\0' || character == '\n' || character == '\r')
    {
        return Err(AppError::InvalidProjectPath(relative_path.to_string()));
    }
    Ok(())
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\"'\"'"))
}

fn remote_path_for_file(
    project_path: &str,
    relative_path: &str,
) -> Result<(String, String), AppError> {
    let Some((connection_id, root)) = parse_remote_project_path(project_path)? else {
        return Err(AppError::InvalidProjectPath(project_path.to_string()));
    };
    validate_remote_relative_path(relative_path)?;
    let remote_path = if relative_path.is_empty() {
        root
    } else if root == "/" {
        format!("/{relative_path}")
    } else {
        format!("{}/{}", root.trim_end_matches('/'), relative_path)
    };
    Ok((connection_id, remote_path))
}

/// Gera uma validação POSIX executada junto da operação remota de arquivo.
/// Recusa symlinks já presentes nos componentes abaixo da raiz selecionada.
fn remote_path_guard_command(project_path: &str, relative_path: &str) -> Result<String, AppError> {
    let Some((_, remote_root)) = parse_remote_project_path(project_path)? else {
        return Err(AppError::InvalidProjectPath(project_path.to_string()));
    };
    validate_remote_relative_path(relative_path)?;
    Ok(format!(
        "base=$(cd {} 2>/dev/null && pwd -P) || exit 1; relative={}; set -f; old_ifs=$IFS; IFS='/'; current=$base; for component in $relative; do [ -n \"$component\" ] || continue; [ \"$component\" = . ] && continue; current=\"$current/$component\"; if [ -L \"$current\" ]; then printf '%s\\n' 'caminho remoto contém symlink fora do escopo da IDE' >&2; exit 73; fi; done; set +f; IFS=$old_ifs",
        shell_quote(&remote_root),
        shell_quote(relative_path),
    ))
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
    mode: PermissionMode,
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
    // O modo automático foi escolhido pelo usuário no chat; a auditoria registra isso, não uma aprovação por pedido.
    if mode != PermissionMode::Ask {
        record_audit_event(
            database,
            Some(project_path),
            "agent",
            Some(session_id),
            "agent.session.start",
            sandbox,
            "allowed",
            serde_json::json!({ "permissionMode": mode.name() }),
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    let project_path = project_scope_path(&project_path)?;
    let database = pool(&state)?;
    load_permission_policy(&database, &project_path).await
}

#[tauri::command]
async fn set_permission_profile(
    project_path: String,
    profile: String,
    state: State<'_, AppState>,
) -> Result<PermissionPolicy, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "ADMIN").await?;
    let project_path = project_scope_path(&project_path)?;
    let profile = validate_permission_profile(&profile)?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "ADMIN").await?;
    let project_path = project_scope_path(&project_path)?;
    let scope = validate_permission_scope(&scope)?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    let project_path = project_scope_path(&project_path)?;
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, ApprovalRecord>("SELECT id, project_path, session_id, action, target, reason, status, requested_at, decided_at, decided_by FROM approvals WHERE project_path = ?1 \
        OR project_path IN (SELECT path FROM git_worktrees WHERE project_path = ?1 \
                            UNION SELECT worktree_path FROM orch_tasks WHERE project_path = ?1 AND worktree_path IS NOT NULL) \
        ORDER BY requested_at DESC LIMIT 50")
        .bind(project_path)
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
    // Arquivos temporários de MCP de execuções anteriores (podem conter segredos) não sobrevivem ao app.
    mcp_inject::wipe_stale_session_files(&data_dir);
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
    let reconciled_at = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE terminals SET status = 'interrupted', ended_at = ? WHERE status = 'running'",
    )
    .bind(&reconciled_at)
    .execute(&database)
    .await?;
    sqlx::query(
        "UPDATE processes SET status = 'interrupted', ended_at = ? WHERE status = 'running'",
    )
    .bind(&reconciled_at)
    .execute(&database)
    .await?;
    reconcile_agent_sessions(&database, &reconciled_at).await?;
    expire_claude_approvals(&database, None).await?;
    let interrupted_status = workflow_status_after_reconciliation("running")
        .expect("status de reconciliação definido para execução ativa");
    sqlx::query(
        "UPDATE workflow_runs SET status = ?, ended_at = ? WHERE status IN ('queued', 'running', 'awaiting_approval')",
    )
    .bind(interrupted_status)
    .bind(&reconciled_at)
    .execute(&database)
    .await?;
    sqlx::query(
        "UPDATE workflows SET status = ?, updated_at = ? WHERE status IN ('queued', 'running', 'awaiting_approval')",
    )
    .bind(interrupted_status)
    .bind(&reconciled_at)
    .execute(&database)
    .await?;
    sqlx::query("UPDATE workflow_approvals SET status = 'interrupted', decided_at = ? WHERE status = 'pending' AND run_id IN (SELECT id FROM workflow_runs WHERE status = 'interrupted')")
        .bind(&reconciled_at)
        .execute(&database)
        .await?;
    sqlx::query(
        "UPDATE workflow_nodes SET status = 'interrupted', updated_at = ? WHERE status IN ('ready', 'executing', 'awaiting_approval')",
    )
    .bind(&reconciled_at)
    .execute(&database)
    .await?;
    sqlx::query(
        "UPDATE workflow_node_runs SET status = 'interrupted', ended_at = ? WHERE status = 'executing'",
    )
    .bind(&reconciled_at)
    .execute(&database)
    .await?;
    let orchestration_db = database.clone();
    *state
        .db
        .lock()
        .map_err(|_| AppError::RuntimeNotInitialized)? = Some(database);
    if !ORCHESTRATION_STARTED.swap(true, Ordering::SeqCst) {
        orch_commands::spawn_background(app.clone(), orchestration_db, state.agents.clone());
    }
    info!(path = %database_path.display(), "runtime inicializado");
    Ok(RuntimeInfo {
        database_path: database_path.to_string_lossy().into_owned(),
        platform: std::env::consts::OS.to_string(),
    })
}

/// O ciclo de fundo da orquestração roda uma única vez por processo, mesmo se o runtime for reinicializado.
static ORCHESTRATION_STARTED: AtomicBool = AtomicBool::new(false);

async fn reconcile_agent_sessions(
    database: &SqlitePool,
    reconciled_at: &str,
) -> Result<u64, AppError> {
    let result = sqlx::query(
        "UPDATE agent_sessions SET status = 'interrupted', ended_at = ? WHERE status = 'running'",
    )
    .bind(reconciled_at)
    .execute(database)
    .await?;
    Ok(result.rows_affected())
}

#[tauri::command]
async fn list_projects(state: State<'_, AppState>) -> Result<Vec<Project>, AppError> {
    let database = pool(&state)?;
    let tenant_id = tenancy::active_id(&database).await?;
    let mut projects = sqlx::query_as::<_, Project>(
        "SELECT id, name, path, created_at, updated_at FROM projects WHERE tenant_id = ? AND is_archived = 0 ORDER BY updated_at DESC",
    )
    .bind(tenant_id)
    .fetch_all(&database)
    .await?;
    if let Some(root) = option_env!("CACTOS_QA_PROJECT_ROOT") {
        let root = PathBuf::from(root).canonicalize()?;
        projects.retain(|project| {
            qa_path_within_root(Path::new(&project.path), &root).unwrap_or(false)
        });
    }
    Ok(projects)
}

#[tauri::command]
async fn archive_project(project_id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let database = pool(&state)?;
    let tenant_id = tenancy::active_id(&database).await?;
    let result = sqlx::query("UPDATE projects SET is_archived = 1 WHERE id = ? AND tenant_id = ?")
        .bind(project_id)
        .bind(tenant_id)
        .execute(&database)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::InvalidProjectPath(
            "projeto não encontrado neste espaço".into(),
        ));
    }
    Ok(())
}

/// Restringe projetos locais ao fixture quando o binário foi compilado para QA.
/// O valor é compile-time e não existe em builds comuns/distribuíveis.
fn enforce_qa_project_scope(candidate: &Path) -> Result<(), AppError> {
    let Some(root) = option_env!("CACTOS_QA_PROJECT_ROOT") else {
        return Ok(());
    };
    let root = PathBuf::from(root).canonicalize()?;
    if qa_path_within_root(candidate, &root)? {
        Ok(())
    } else {
        Err(AppError::InvalidProjectPath(
            "a build QA só pode abrir ou criar projetos dentro do diretório de fixture configurado"
                .into(),
        ))
    }
}

fn qa_path_within_root(candidate: &Path, root: &Path) -> std::io::Result<bool> {
    let root = root.canonicalize()?;
    let resolved_candidate = if candidate.exists() {
        candidate.canonicalize()?
    } else {
        let parent = candidate
            .parent()
            .filter(|parent| parent.is_dir())
            .ok_or_else(|| {
                std::io::Error::new(std::io::ErrorKind::NotFound, "diretório pai ausente")
            })?;
        let name = candidate.file_name().ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "nome de projeto ausente")
        })?;
        parent.canonicalize()?.join(name)
    };
    Ok(resolved_candidate.starts_with(root))
}

#[tauri::command]
async fn touch_project(project_id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let database = pool(&state)?;
    sqlx::query("UPDATE projects SET updated_at = ? WHERE id = ?")
        .bind(Utc::now().to_rfc3339())
        .bind(project_id)
        .execute(&database)
        .await?;
    Ok(())
}

#[tauri::command]
async fn create_project(
    name: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<Project, AppError> {
    let name = name.trim();
    let requested_path = PathBuf::from(path.trim());
    if name.is_empty() {
        return Err(AppError::InvalidProjectPath(
            "o nome do projeto não pode ficar vazio".into(),
        ));
    }
    if requested_path.exists() {
        return Err(AppError::InvalidProjectPath(
            "o caminho já existe; escolha um novo diretório ou abra o projeto existente".into(),
        ));
    }
    let _parent = requested_path
        .parent()
        .filter(|parent| parent.is_dir())
        .ok_or_else(|| {
            AppError::InvalidProjectPath(
                "o diretório pai precisa existir antes de criar o projeto".into(),
            )
        })?;
    if requested_path.file_name().is_none() {
        return Err(AppError::InvalidProjectPath(
            "informe o caminho de um novo diretório de projeto".into(),
        ));
    }
    enforce_qa_project_scope(&requested_path)?;
    fs::create_dir(&requested_path)?;
    let project_path = requested_path.canonicalize()?;
    let database = pool(&state)?;
    let now = Utc::now().to_rfc3339();
    let project = Project {
        id: Uuid::new_v4().to_string(),
        name: name.to_string(),
        path: project_path.to_string_lossy().into_owned(),
        created_at: now.clone(),
        updated_at: now,
    };
    let tenant = tenancy::active_for_create(&database).await?;
    let mut transaction = database.begin().await?;
    sqlx::query(
        "INSERT INTO projects (id, name, path, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&project.id)
    .bind(&project.name)
    .bind(&project.path)
    .bind(&project.created_at)
    .bind(&project.updated_at)
    .bind(&tenant.id)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(project)
}

#[tauri::command]
async fn add_existing_project(
    name: Option<String>,
    path: String,
    state: State<'_, AppState>,
) -> Result<Project, AppError> {
    let root = project_root(path.trim()).map_err(|_| {
        AppError::InvalidProjectPath("a pasta escolhida não existe ou não é um diretório".into())
    })?;
    enforce_qa_project_scope(&root)?;
    if root.parent().is_none() {
        return Err(AppError::InvalidProjectPath(
            "a raiz do sistema não pode ser registrada como projeto".into(),
        ));
    }
    let project_path = root.to_string_lossy().into_owned();
    let database = pool(&state)?;
    let tenant_id = tenancy::active_id(&database).await?;
    // Reabrir uma pasta já cadastrada devolve o projeto existente, sem duplicar.
    if let Some(existing) = sqlx::query_as::<_, Project>(
        "SELECT id, name, path, created_at, updated_at FROM projects WHERE path = ? AND tenant_id = ?",
    )
    .bind(&project_path)
    .bind(&tenant_id)
    .fetch_optional(&database)
    .await?
    {
        sqlx::query("UPDATE projects SET is_archived = 0 WHERE id = ?")
            .bind(&existing.id)
            .execute(&database)
            .await?;
        return Ok(existing);
    }
    let requested_name = name.as_deref().map(str::trim).unwrap_or("");
    let name = if requested_name.is_empty() {
        root.file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Projeto".into())
    } else {
        requested_name.to_string()
    };
    if name.len() > 160 || name.chars().any(|character| character.is_control()) {
        return Err(AppError::InvalidProjectPath(
            "nome de projeto inválido".into(),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let project = Project {
        id: Uuid::new_v4().to_string(),
        name,
        path: project_path,
        created_at: now.clone(),
        updated_at: now,
    };
    let tenant = tenancy::active_for_create(&database).await?;
    let mut transaction = database.begin().await?;
    sqlx::query(
        "INSERT INTO projects (id, name, path, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&project.id)
    .bind(&project.name)
    .bind(&project.path)
    .bind(&project.created_at)
    .bind(&project.updated_at)
    .bind(&tenant.id)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(project)
}

#[tauri::command]
async fn create_remote_project(
    name: String,
    connection_id: String,
    remote_path: String,
    state: State<'_, AppState>,
) -> Result<Project, AppError> {
    let name = name.trim();
    if name.is_empty() || name.len() > 160 || name.chars().any(|character| character.is_control()) {
        return Err(AppError::InvalidProjectPath(
            "nome de projeto remoto inválido".into(),
        ));
    }
    let remote_path = remote_path.trim();
    if !remote_path.starts_with('/')
        || remote_path
            .chars()
            .any(|character| character == '\0' || character == '\n' || character == '\r')
    {
        return Err(AppError::InvalidProjectPath(
            "o caminho remoto precisa ser absoluto e não conter quebras de linha".into(),
        ));
    }
    let project_path = format!("ssh://{}{}", connection_id.trim(), remote_path);
    let database = pool(&state)?;
    // A criação só é confirmada depois de validar autenticação, host conhecido e existência do diretório.
    run_remote_command(&database, &project_path, "test -d .")
        .await
        .map_err(|error| {
            AppError::Permission(format!(
                "não foi possível validar o projeto remoto: {error}"
            ))
        })?;
    let now = Utc::now().to_rfc3339();
    let project = Project {
        id: Uuid::new_v4().to_string(),
        name: name.to_string(),
        path: project_path,
        created_at: now.clone(),
        updated_at: now,
    };
    let tenant = tenancy::active_for_create(&database).await?;
    let mut transaction = database.begin().await?;
    sqlx::query(
        "INSERT INTO projects (id, name, path, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&project.id)
    .bind(&project.name)
    .bind(&project.path)
    .bind(&project.created_at)
    .bind(&project.updated_at)
    .bind(&tenant.id)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(project)
}

fn validate_clone_url(url: &str) -> Result<String, AppError> {
    let url = url.trim();
    let supported =
        url.starts_with("https://") || url.starts_with("ssh://") || url.starts_with("git@");
    if !supported
        || url.len() > 2_048
        || url
            .chars()
            .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(AppError::Git(
            "URL de clone inválida; use HTTPS, SSH ou formato git@host".into(),
        ));
    }
    Ok(url.to_string())
}

fn clone_target(path: &str) -> Result<(PathBuf, String), AppError> {
    let requested = PathBuf::from(path.trim());
    if !requested.is_absolute() {
        return Err(AppError::InvalidProjectPath(
            "o destino do clone precisa ser um caminho absoluto".into(),
        ));
    }
    if requested.exists() {
        return Err(AppError::InvalidProjectPath(
            "o destino do clone já existe; escolha uma pasta vazia ou um novo caminho".into(),
        ));
    }
    let parent = requested
        .parent()
        .ok_or_else(|| AppError::InvalidProjectPath(path.to_string()))?;
    let parent = fs::canonicalize(parent).map_err(|_| {
        AppError::InvalidProjectPath("o diretório pai do clone precisa existir".into())
    })?;
    let target = parent.join(
        requested
            .file_name()
            .ok_or_else(|| AppError::InvalidProjectPath(path.to_string()))?,
    );
    let name = target
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::InvalidProjectPath(path.to_string()))?;
    Ok((target, name))
}

#[tauri::command]
async fn clone_project(
    name: String,
    url: String,
    destination: String,
    connection_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Project, AppError> {
    let url = validate_clone_url(&url)?;
    let name = name.trim();
    if name.is_empty() || name.len() > 160 || name.chars().any(|character| character.is_control()) {
        return Err(AppError::InvalidProjectPath(
            "nome de projeto inválido".into(),
        ));
    }
    let database = pool(&state)?;
    let (project_path, project_name) =
        if let Some(connection_id) = connection_id.filter(|value| !value.trim().is_empty()) {
            let remote_path = destination.trim();
            if !remote_path.starts_with('/')
                || remote_path
                    .chars()
                    .any(|character| character == '\0' || character == '\n' || character == '\r')
            {
                return Err(AppError::InvalidProjectPath(
                    "o destino remoto precisa ser absoluto".into(),
                ));
            }
            let connection = load_ssh_connection(&database, &connection_id).await?;
            let parent = Path::new(remote_path)
                .parent()
                .ok_or_else(|| AppError::InvalidProjectPath(remote_path.to_string()))?
                .to_string_lossy()
                .into_owned();
            let project_name = Path::new(remote_path)
                .file_name()
                .map(|value| value.to_string_lossy().into_owned())
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| AppError::InvalidProjectPath(remote_path.to_string()))?;
            let command = format!(
                "test -d {} && test ! -e {} && git clone {} {}",
                shell_quote(&parent),
                shell_quote(remote_path),
                shell_quote(&url),
                shell_quote(remote_path),
            );
            run_ssh_command(&database, &connection, &command).await?;
            (
                format!("ssh://{}{}", connection_id, remote_path),
                project_name,
            )
        } else {
            let (target, project_name) = clone_target(&destination)?;
            let mut command = Command::new("git");
            command.args(["clone", url.as_str(), target.to_string_lossy().as_ref()]);
            let output = run_command_output(&mut command, Duration::from_secs(120))
                .map_err(|error| AppError::Git(error.to_string()))?;
            if !output.status.success() {
                return Err(AppError::Git(
                    String::from_utf8_lossy(&output.stderr).trim().to_string(),
                ));
            }
            (target.to_string_lossy().into_owned(), project_name)
        };
    let now = Utc::now().to_rfc3339();
    let project = Project {
        id: Uuid::new_v4().to_string(),
        name: if name.is_empty() {
            project_name
        } else {
            name.to_string()
        },
        path: project_path,
        created_at: now.clone(),
        updated_at: now,
    };
    let tenant = tenancy::active_for_create(&database).await?;
    let mut transaction = database.begin().await?;
    sqlx::query(
        "INSERT INTO projects (id, name, path, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&project.id)
    .bind(&project.name)
    .bind(&project.path)
    .bind(&project.created_at)
    .bind(&project.updated_at)
    .bind(&tenant.id)
    .execute(&mut *transaction)
    .await?;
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

/// Abre a PASTA do projeto no iTerm2 (somente macOS, projeto local). Ação separada do terminal embutido.
#[tauri::command]
async fn open_in_iterm(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        return Err(AppError::Permission(
            "Abrir no iTerm2 só funciona em projetos locais.".into(),
        ));
    }
    let root = project_root(&project_path)?;
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("open")
            .args(["-a", "iTerm"])
            .arg(&root)
            .output()
            .map_err(|error| {
                AppError::Terminal(format!("não foi possível abrir o iTerm2: {error}"))
            })?;
        if !output.status.success() {
            return Err(AppError::Terminal(
                "O iTerm2 não está instalado ou não abriu a pasta.".into(),
            ));
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = root;
        Err(AppError::Permission(
            "Abrir no iTerm2 só existe no macOS.".into(),
        ))
    }
}

const MAX_ATTACHMENT_PREVIEW_BYTES: u64 = 4 * 1024 * 1024;
const MAX_TEXT_EXPORT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentInfo {
    pub name: String,
    pub size: u64,
    pub mime: String,
    pub is_image: bool,
    pub exists: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportedTaskAttachment {
    pub id: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub mime: String,
    pub is_image: bool,
}

fn task_attachment_segment(value: &str, label: &str) -> Result<(), AppError> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(AppError::Permission(format!(
            "{label} inválido para armazenar o anexo."
        )));
    }
    Ok(())
}

fn task_attachment_root(
    app: &AppHandle,
    project_id: &str,
    task_id: &str,
) -> Result<PathBuf, AppError> {
    task_attachment_segment(project_id, "Projeto")?;
    task_attachment_segment(task_id, "Tarefa")?;
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| AppError::Terminal(format!("diretório de dados indisponível: {error}")))?
        .join("taskhub")
        .join("attachments")
        .join(project_id)
        .join(task_id))
}

/// Copia um arquivo escolhido para o armazenamento privado do Task Hub.
#[tauri::command]
async fn import_task_attachment(
    app: AppHandle,
    project_id: String,
    task_id: String,
    source_path: String,
) -> Result<ImportedTaskAttachment, AppError> {
    if source_path.contains('\0') {
        return Err(AppError::Permission("Caminho de anexo inválido.".into()));
    }
    let source = PathBuf::from(&source_path);
    if !source.is_absolute() {
        return Err(AppError::Permission(
            "O arquivo selecionado precisa ter um caminho absoluto.".into(),
        ));
    }
    let metadata = fs::metadata(&source)?;
    if !metadata.is_file() {
        return Err(AppError::Permission(
            "Selecione um arquivo válido para anexar.".into(),
        ));
    }
    let name = source
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| {
            AppError::Permission("O arquivo selecionado não tem um nome válido.".into())
        })?
        .to_string();
    let attachment_id = Uuid::new_v4().to_string();
    let attachment_dir = task_attachment_root(&app, &project_id, &task_id)?.join(&attachment_id);
    fs::create_dir_all(&attachment_dir)?;
    let destination = attachment_dir.join(&name);
    fs::copy(&source, &destination)?;
    let path = destination.to_string_lossy().into_owned();
    let info = attachment_info_for(&path)?;
    Ok(ImportedTaskAttachment {
        id: attachment_id,
        name,
        path,
        size: info.size,
        mime: info.mime,
        is_image: info.is_image,
    })
}

/// Remove apenas arquivos contidos na pasta privada da tarefa informada.
#[tauri::command]
async fn delete_task_attachment(
    app: AppHandle,
    project_id: String,
    task_id: String,
    path: String,
) -> Result<(), AppError> {
    let root = task_attachment_root(&app, &project_id, &task_id)?;
    let target = PathBuf::from(&path);
    let canonical_root = fs::canonicalize(&root).map_err(|_| {
        AppError::Permission("A pasta de anexos desta tarefa não existe mais.".into())
    })?;
    let canonical_target = fs::canonicalize(&target)
        .map_err(|_| AppError::Permission("O anexo não existe mais.".into()))?;
    if !canonical_target.starts_with(&canonical_root) || !canonical_target.is_file() {
        return Err(AppError::Permission(
            "Só é possível remover anexos armazenados nesta tarefa.".into(),
        ));
    }
    fs::remove_file(&canonical_target)?;
    if let Some(parent) = canonical_target.parent() {
        if parent.parent() == Some(canonical_root.as_path()) {
            let _ = fs::remove_dir(parent);
        }
    }
    Ok(())
}

fn mime_from_extension(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("pdf") => "application/pdf",
        Some("md") | Some("txt") | Some("log") => "text/plain",
        Some("json") => "application/json",
        Some("csv") => "text/csv",
        _ => "application/octet-stream",
    }
}

/// Confere a assinatura do arquivo para só tratar como imagem o que realmente é (não confia só na extensão).
fn image_magic_matches(bytes: &[u8], mime: &str) -> bool {
    match mime {
        "image/png" => bytes.starts_with(&[0x89, b'P', b'N', b'G']),
        "image/jpeg" => bytes.starts_with(&[0xFF, 0xD8, 0xFF]),
        "image/gif" => bytes.starts_with(b"GIF8"),
        "image/webp" => bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        _ => false,
    }
}

fn attachment_info_for(path: &str) -> Result<AttachmentInfo, AppError> {
    let target = PathBuf::from(path);
    if !target.is_absolute() || path.contains('\0') {
        return Err(AppError::Permission(
            "O anexo precisa de um caminho absoluto válido.".into(),
        ));
    }
    let name = target
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string());
    let mime = mime_from_extension(&target);
    match std::fs::metadata(&target) {
        Ok(meta) if meta.is_file() => Ok(AttachmentInfo {
            name,
            size: meta.len(),
            mime: mime.into(),
            is_image: mime.starts_with("image/"),
            exists: true,
        }),
        _ => Ok(AttachmentInfo {
            name,
            size: 0,
            mime: mime.into(),
            is_image: mime.starts_with("image/"),
            exists: false,
        }),
    }
}

/// Metadados de um anexo (não lê o conteúdo). Arquivo movido/ausente volta `exists: false`, sem erro.
#[tauri::command]
async fn attachment_info(path: String) -> Result<AttachmentInfo, AppError> {
    attachment_info_for(&path)
}

fn attachment_preview_for(path: &str) -> Result<Option<String>, AppError> {
    use base64::Engine;
    let info = attachment_info_for(path)?;
    if !info.exists || !info.is_image || info.size > MAX_ATTACHMENT_PREVIEW_BYTES {
        return Ok(None);
    }
    let bytes = std::fs::read(path)?;
    if !image_magic_matches(&bytes, &info.mime) {
        return Ok(None);
    }
    Ok(Some(format!(
        "data:{};base64,{}",
        info.mime,
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )))
}

/// Miniatura de imagens de até 4 MiB cuja assinatura confere com a extensão; outros arquivos nunca são lidos.
#[tauri::command]
async fn attachment_preview(path: String) -> Result<Option<String>, AppError> {
    attachment_preview_for(&path)
}

/// Mostra o anexo no gerenciador de arquivos (não abre nem executa o arquivo).
#[tauri::command]
async fn reveal_attachment(path: String) -> Result<(), AppError> {
    let info = attachment_info_for(&path)?;
    if !info.exists {
        return Err(AppError::Permission(
            "O arquivo não existe mais nesse caminho.".into(),
        ));
    }
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg("-R").arg(&path);
        command
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("explorer");
        command.arg(format!("/select,{path}"));
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(Path::new(&path).parent().unwrap_or_else(|| Path::new("/")));
        command
    };
    command.spawn().map_err(|error| {
        AppError::Terminal(format!(
            "não foi possível abrir o gerenciador de arquivos: {error}"
        ))
    })?;
    Ok(())
}

/// Abre diretamente a página de notificações do sistema operacional.
#[tauri::command]
async fn open_system_notification_settings() -> Result<(), AppError> {
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg("x-apple.systempreferences:com.apple.Notifications-Settings.extension");
        command
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("explorer.exe");
        command.arg("ms-settings:notifications");
        command
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    return Err(AppError::Terminal(
        "A abertura direta das configurações de notificações não é compatível com este sistema."
            .into(),
    ));

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let status = command.status().map_err(|error| {
            AppError::Terminal(format!(
                "não foi possível abrir as configurações do sistema: {error}"
            ))
        })?;
        if !status.success() {
            return Err(AppError::Terminal(
                "o sistema não conseguiu abrir as configurações de notificações".into(),
            ));
        }
        Ok(())
    }
}

/// Grava texto em um arquivo escolhido pelo usuário (diálogo nativo). Só .md/.txt, até 2 MiB, pasta existente.
#[tauri::command]
async fn write_text_export(path: String, content: String) -> Result<(), AppError> {
    if content.len() > MAX_TEXT_EXPORT_BYTES {
        return Err(AppError::Permission("O texto excede 2 MiB.".into()));
    }
    let target = PathBuf::from(&path);
    let extension = target
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase);
    if !target.is_absolute() || !matches!(extension.as_deref(), Some("md") | Some("txt")) {
        return Err(AppError::Permission(
            "A exportação só grava arquivos .md ou .txt em caminho absoluto.".into(),
        ));
    }
    if !target.parent().is_some_and(Path::is_dir) {
        return Err(AppError::Permission(
            "A pasta de destino não existe.".into(),
        ));
    }
    std::fs::write(&target, content)?;
    Ok(())
}

const MAX_WORKSPACE_NAME: usize = 60;

fn validate_workspace_name(name: &str) -> Result<String, AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::Permission(
            "O nome do canvas não pode ficar vazio.".into(),
        ));
    }
    if trimmed.chars().count() > MAX_WORKSPACE_NAME {
        return Err(AppError::Permission(format!(
            "O nome do canvas aceita até {MAX_WORKSPACE_NAME} caracteres."
        )));
    }
    if trimmed.chars().any(char::is_control) {
        return Err(AppError::Permission(
            "O nome do canvas contém caracteres inválidos.".into(),
        ));
    }
    Ok(trimmed.to_string())
}

/// Renomeia um canvas (nome único por projeto, sem diferenciar maiúsculas).
#[tauri::command]
async fn rename_workspace(
    workspace_id: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<Workspace, AppError> {
    rename_workspace_in(&pool(&state)?, &workspace_id, &name).await
}

async fn rename_workspace_in(
    database: &SqlitePool,
    workspace_id: &str,
    name: &str,
) -> Result<Workspace, AppError> {
    let name = validate_workspace_name(name)?;
    let current = sqlx::query_as::<_, Workspace>(
        "SELECT id, project_id, name, layout, created_at, updated_at FROM workspaces WHERE id = ?",
    )
    .bind(workspace_id)
    .fetch_optional(database)
    .await?
    .ok_or_else(|| AppError::Permission("Canvas não encontrado.".into()))?;
    let duplicate: Option<String> = sqlx::query_scalar(
        "SELECT id FROM workspaces WHERE project_id = ? AND lower(name) = lower(?) AND id != ?",
    )
    .bind(&current.project_id)
    .bind(&name)
    .bind(workspace_id)
    .fetch_optional(database)
    .await?;
    if duplicate.is_some() {
        return Err(AppError::Permission(
            "Já existe um canvas com esse nome neste projeto.".into(),
        ));
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query("UPDATE workspaces SET name = ?, updated_at = ? WHERE id = ?")
        .bind(&name)
        .bind(&now)
        .bind(workspace_id)
        .execute(database)
        .await?;
    Ok(Workspace {
        name,
        updated_at: now,
        ..current
    })
}

/// Exclui um canvas e seus painéis/conexões numa transação. Sessões PTY/agentes não são tocadas aqui: a interface avisa antes.
#[tauri::command]
async fn delete_workspace(
    workspace_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    delete_workspace_in(&pool(&state)?, &workspace_id).await
}

async fn delete_workspace_in(database: &SqlitePool, workspace_id: &str) -> Result<(), AppError> {
    let mut transaction = database.begin().await?;
    sqlx::query("DELETE FROM workspace_connections WHERE workspace_id = ?")
        .bind(workspace_id)
        .execute(&mut *transaction)
        .await?;
    sqlx::query("DELETE FROM workspace_panels WHERE workspace_id = ?")
        .bind(workspace_id)
        .execute(&mut *transaction)
        .await?;
    sqlx::query("DELETE FROM workspaces WHERE id = ?")
        .bind(workspace_id)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(())
}

/// Duplica um canvas: novos IDs para painéis e conexões, mesmo layout/conteúdo persistido (sessões ao vivo não são copiadas).
#[tauri::command]
async fn duplicate_workspace(
    workspace_id: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<Workspace, AppError> {
    duplicate_workspace_in(&pool(&state)?, &workspace_id, &name).await
}

async fn duplicate_workspace_in(
    database: &SqlitePool,
    workspace_id: &str,
    name: &str,
) -> Result<Workspace, AppError> {
    let name = validate_workspace_name(name)?;
    let source = sqlx::query_as::<_, Workspace>(
        "SELECT id, project_id, name, layout, created_at, updated_at FROM workspaces WHERE id = ?",
    )
    .bind(workspace_id)
    .fetch_optional(database)
    .await?
    .ok_or_else(|| AppError::Permission("Canvas não encontrado.".into()))?;
    let now = Utc::now().to_rfc3339();
    let copy = Workspace {
        id: Uuid::new_v4().to_string(),
        project_id: source.project_id.clone(),
        name,
        layout: source.layout.clone(),
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    let mut transaction = database.begin().await?;
    sqlx::query("INSERT INTO workspaces (id, project_id, name, layout, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(&copy.id).bind(&copy.project_id).bind(&copy.name).bind(&copy.layout).bind(&copy.created_at).bind(&copy.updated_at)
        .execute(&mut *transaction).await?;
    let panels = sqlx::query_as::<_, WorkspacePanel>("SELECT id, workspace_id, kind, title, x, y, width, height, data, updated_at FROM workspace_panels WHERE workspace_id = ?")
        .bind(workspace_id)
        .fetch_all(&mut *transaction)
        .await?;
    let mut remap = std::collections::HashMap::new();
    for panel in &panels {
        let new_id = Uuid::new_v4().to_string();
        remap.insert(panel.id.clone(), new_id.clone());
        sqlx::query("INSERT INTO workspace_panels (id, workspace_id, kind, title, x, y, width, height, data, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(&new_id).bind(&copy.id).bind(&panel.kind).bind(&panel.title).bind(panel.x).bind(panel.y).bind(panel.width).bind(panel.height).bind(&panel.data).bind(&now)
            .execute(&mut *transaction).await?;
    }
    let connections = sqlx::query_as::<_, WorkspaceConnectionRecord>("SELECT id, workspace_id, source_panel_id, target_panel_id, label FROM workspace_connections WHERE workspace_id = ?")
        .bind(workspace_id)
        .fetch_all(&mut *transaction)
        .await?;
    for connection in connections {
        if let (Some(source_id), Some(target_id)) = (
            remap.get(&connection.source_panel_id),
            remap.get(&connection.target_panel_id),
        ) {
            sqlx::query("INSERT INTO workspace_connections (id, workspace_id, source_panel_id, target_panel_id, label) VALUES (?, ?, ?, ?, ?)")
                .bind(Uuid::new_v4().to_string()).bind(&copy.id).bind(source_id).bind(target_id).bind(&connection.label)
                .execute(&mut *transaction).await?;
        }
    }
    transaction.commit().await?;
    Ok(copy)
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
    state: State<'_, AppState>,
) -> Result<Vec<FileEntry>, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        validate_remote_relative_path(&relative_path)?;
        let guard = remote_path_guard_command(&project_path, &relative_path)?;
        let directory = if relative_path.is_empty() {
            ".".to_string()
        } else {
            shell_quote(&relative_path)
        };
        let output = run_remote_command(
            &pool(&state)?,
            &project_path,
            &format!(
                "{guard} && test -d {directory} && for item in {directory}/* {directory}/.[!.]* {directory}/..?*; do [ -e \"$item\" ] || continue; name=\"${{item##*/}}\"; if [ -d \"$item\" ]; then kind=directory; size=0; else kind=file; size=$(wc -c < \"$item\" 2>/dev/null || printf 0); fi; printf '%s\\t%s\\t%s\\n' \"$kind\" \"$size\" \"$name\"; done",
            ),
        )
        .await?;
        let mut entries = output
            .lines()
            .filter_map(|line| {
                let mut fields = line.splitn(3, '\t');
                let kind = fields.next()?;
                let size = fields.next()?.trim().parse::<u64>().ok()?;
                let name = fields.next()?.to_string();
                if name.is_empty() || name == "." || name == ".." {
                    return None;
                }
                let relative = if relative_path.is_empty() {
                    name.clone()
                } else {
                    format!("{relative_path}/{name}")
                };
                Some(FileEntry {
                    name,
                    relative_path: relative,
                    kind: if kind == "directory" {
                        "directory".into()
                    } else {
                        "file".into()
                    },
                    size,
                    symlink: false,
                })
            })
            .collect::<Vec<_>>();
        entries.sort_by_key(|entry| (entry.kind != "directory", entry.name.to_lowercase()));
        return Ok(entries);
    }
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
            symlink: metadata.file_type().is_symlink(),
        });
    }
    entries.sort_by_key(|entry| (entry.kind != "directory", entry.name.to_lowercase()));
    Ok(entries)
}

#[tauri::command]
async fn read_file(
    project_path: String,
    relative_path: String,
    state: State<'_, AppState>,
) -> Result<FileContent, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        let (_, remote_file) = remote_path_for_file(&project_path, &relative_path)?;
        let guard = remote_path_guard_command(&project_path, &relative_path)?;
        let database = pool(&state)?;
        let size_output = run_remote_command(
            &database,
            &project_path,
            &format!(
                "{guard} && test -f {} && wc -c < {}",
                shell_quote(&remote_file),
                shell_quote(&remote_file)
            ),
        )
        .await?;
        let size = size_output
            .trim()
            .parse::<u64>()
            .map_err(|_| AppError::InvalidProjectPath(relative_path.clone()))?;
        if size > 2 * 1024 * 1024 {
            return Err(AppError::FileTooLarge(relative_path));
        }
        let content = run_remote_command(
            &database,
            &project_path,
            &format!(
                "{guard} && test -f {} && cat {}",
                shell_quote(&remote_file),
                shell_quote(&remote_file)
            ),
        )
        .await?;
        return Ok(FileContent {
            relative_path,
            content,
        });
    }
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

fn project_image_preview_local(
    project_path: &str,
    relative_path: &str,
) -> Result<Option<String>, AppError> {
    let (_, file_path) = safe_project_path(project_path, relative_path, false)?;
    let file_path = file_path.to_string_lossy();
    attachment_preview_for(file_path.as_ref())
}

#[tauri::command]
async fn read_project_image(
    project_path: String,
    relative_path: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    if parse_remote_project_path(&project_path)?.is_none() {
        return project_image_preview_local(&project_path, &relative_path);
    }
    use base64::Engine;
    let (_, remote_file) = remote_path_for_file(&project_path, &relative_path)?;
    let guard = remote_path_guard_command(&project_path, &relative_path)?;
    let mime = mime_from_extension(Path::new(&remote_file));
    if !mime.starts_with("image/") {
        return Ok(None);
    }
    let database = pool(&state)?;
    let size_output = run_remote_command(
        &database,
        &project_path,
        &format!(
            "{guard} && test -f {} && wc -c < {}",
            shell_quote(&remote_file),
            shell_quote(&remote_file)
        ),
    )
    .await?;
    let size = size_output
        .trim()
        .parse::<u64>()
        .map_err(|_| AppError::InvalidProjectPath(relative_path.clone()))?;
    if size > MAX_ATTACHMENT_PREVIEW_BYTES {
        return Ok(None);
    }
    let encoded = run_remote_command(
        &database,
        &project_path,
        &format!(
            "{guard} && test -f {} && base64 < {}",
            shell_quote(&remote_file),
            shell_quote(&remote_file)
        ),
    )
    .await?;
    let encoded = encoded.replace(['\n', '\r'], "");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .map_err(|_| AppError::Terminal("não foi possível decodificar a imagem remota".into()))?;
    if !image_magic_matches(&bytes, mime) {
        return Ok(None);
    }
    Ok(Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )))
}

/// `expected`: conteúdo que o chamador viu por último. `None` = sem verificação (comportamento antigo).
fn check_expected_content(
    path: &Path,
    expected: Option<&str>,
    relative_path: &str,
) -> Result<(), AppError> {
    let Some(expected) = expected else {
        return Ok(());
    };
    match fs::read(path) {
        Ok(current) if current == expected.as_bytes() => Ok(()),
        Ok(_) => Err(AppError::FileConflict(relative_path.to_string())),
        // arquivo novo (nunca existiu) ou vazio no editor: nada a proteger; se tinha conteúdo e sumiu, é conflito
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if expected.is_empty() {
                Ok(())
            } else {
                Err(AppError::FileConflict(relative_path.to_string()))
            }
        }
        Err(error) => Err(error.into()),
    }
}

#[tauri::command]
async fn write_file(
    project_path: String,
    relative_path: String,
    content: String,
    expected_content: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    if content.len() > 2 * 1024 * 1024 {
        return Err(AppError::FileTooLarge(relative_path));
    }
    let content_bytes = content.len();
    if parse_remote_project_path(&project_path)?.is_some() {
        let (_, remote_file) = remote_path_for_file(&project_path, &relative_path)?;
        let guard = remote_path_guard_command(&project_path, &relative_path)?;
        let database = pool(&state)?;
        run_remote_file_write(&database, &project_path, &remote_file, &guard, &content).await?;
        audit_user_operation(
            &database,
            &project_path,
            "file.write",
            &relative_path,
            serde_json::json!({ "bytes": content_bytes, "environment": "ssh" }),
        )
        .await;
        return Ok(());
    }
    let (_, file_path) = safe_project_path(&project_path, &relative_path, true)?;
    // Proteção contra sobrescrita silenciosa: se o editor informa o conteúdo que viu por último e o disco é outro
    // (um agente ou outro programa alterou o arquivo), a gravação é recusada para o usuário decidir.
    check_expected_content(&file_path, expected_content.as_deref(), &relative_path)?;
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
async fn create_file(
    project_path: String,
    relative_path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        let (_, remote_file) = remote_path_for_file(&project_path, &relative_path)?;
        let guard = remote_path_guard_command(&project_path, &relative_path)?;
        run_remote_command(
            &pool(&state)?,
            &project_path,
            &format!(
                "{guard} && umask 077 && set -C && : > {}",
                shell_quote(&remote_file)
            ),
        )
        .await?;
    } else {
        create_local_project_file(&project_path, &relative_path)?;
    }
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "file.create",
        &relative_path,
        serde_json::json!({
            "environment": if project_path.starts_with("ssh://") { "ssh" } else { "local" }
        }),
    )
    .await;
    Ok(())
}

fn create_local_project_file(project_path: &str, relative_path: &str) -> Result<(), AppError> {
    let (_, file_path) = safe_project_path(project_path, relative_path, true)?;
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(file_path)
    {
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            Err(AppError::FileExists(relative_path.to_string()))
        }
        Err(error) => Err(error.into()),
    }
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    if content.len() > 2 * 1024 * 1024 {
        return Err(AppError::FileTooLarge(relative_path));
    }
    let content_bytes = content.len();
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
    if parse_remote_project_path(&project_path)?.is_some() {
        let (_, remote_file) = remote_path_for_file(&project_path, &relative_path)?;
        let guard = remote_path_guard_command(&project_path, &relative_path)?;
        run_remote_file_write(&database, &project_path, &remote_file, &guard, &content).await?;
        audit_agent_operation(
            &database,
            &project_path,
            &session_id,
            "agent.file.write",
            &relative_path,
            authorization,
            serde_json::json!({ "bytes": content_bytes, "environment": "ssh" }),
        )
        .await;
        return Ok(());
    }
    let (_, file_path) = safe_project_path(&project_path, &relative_path, true)?;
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

fn remote_file_snapshot_command(remote_root: &str) -> String {
    let root = remote_root.trim_end_matches('/');
    let root = if root.is_empty() { "/" } else { root };
    let excluded = [".git/*", "node_modules/*", "target/*"]
        .into_iter()
        .map(|suffix| shell_quote(&format!("{root}/{suffix}")))
        .collect::<Vec<_>>();
    let find_prefix = format!(
        "find {} -type f ! -path {} ! -path {} ! -path {}",
        shell_quote(root),
        excluded[0],
        excluded[1],
        excluded[2]
    );
    format!(
        "if stat -c '%Y\\t%n' /dev/null >/dev/null 2>&1; then {find_prefix} -exec stat -c '%Y\\t%n' {{}} +; else {find_prefix} -exec stat -f '%m\\t%N' {{}} +; fi | head -n 10001",
    )
}

const REMOTE_WATCH_MAX_ENTRIES: usize = 10_000;

fn parse_remote_file_snapshot(raw: &str, remote_root: &str) -> HashMap<String, String> {
    let root = Path::new(remote_root);
    raw.lines()
        .filter_map(|line| {
            let (stamp, path) = line.split_once('\t')?;
            let path = Path::new(path.trim());
            if is_ignored_watch_path(root, path) {
                return None;
            }
            let relative = path
                .strip_prefix(root)
                .ok()?
                .to_string_lossy()
                .replace('\\', "/");
            let relative = relative.trim_start_matches('/').to_string();
            (!relative.is_empty()).then_some((relative, stamp.trim().to_string()))
        })
        .collect()
}

fn spawn_remote_file_watcher(
    app: AppHandle,
    database: SqlitePool,
    project_path: String,
    remote_root: String,
    stop: Arc<AtomicBool>,
) {
    tauri::async_runtime::spawn(async move {
        let command = remote_file_snapshot_command(&remote_root);
        let mut previous = HashMap::<String, String>::new();
        let mut initialized = false;
        while !stop.load(Ordering::Relaxed) {
            match run_remote_command(&database, &project_path, &command).await {
                Ok(output) => {
                    if output.lines().count() > REMOTE_WATCH_MAX_ENTRIES {
                        let _ = app.emit(
                            "file-watcher-error",
                            serde_json::json!({
                                "projectPath": project_path,
                                "remote": true,
                                "error": "snapshot remoto excede o limite de 10000 arquivos; atualização ignorada"
                            }),
                        );
                        tokio::time::sleep(Duration::from_secs(5)).await;
                        continue;
                    }
                    let current = parse_remote_file_snapshot(&output, &remote_root);
                    if initialized {
                        let mut paths = previous
                            .keys()
                            .chain(current.keys())
                            .cloned()
                            .collect::<HashSet<_>>();
                        paths.retain(|path| previous.get(path) != current.get(path));
                        if !paths.is_empty() {
                            let mut paths = paths.into_iter().collect::<Vec<_>>();
                            paths.sort();
                            let _ = app.emit(
                                "file-change",
                                FileChangeEvent {
                                    project_path: project_path.clone(),
                                    paths,
                                    kind: "remote-poll".into(),
                                },
                            );
                        }
                    }
                    previous = current;
                    initialized = true;
                }
                Err(error) => {
                    let _ = app.emit(
                        "file-watcher-error",
                        serde_json::json!({
                            "projectPath": project_path,
                            "remote": true,
                            "error": error.to_string()
                        }),
                    );
                }
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });
}

#[tauri::command]
async fn watch_project_files(
    project_path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    if let Some((_, remote_root)) = parse_remote_project_path(&project_path)? {
        let stop = Arc::new(AtomicBool::new(false));
        {
            let mut remote_watchers = state.remote_watchers.lock().map_err(|_| {
                AppError::Watcher("não foi possível acessar os watchers remotos".into())
            })?;
            if remote_watchers.contains_key(&project_path) {
                return Ok(());
            }
            remote_watchers.insert(project_path.clone(), stop.clone());
        }
        spawn_remote_file_watcher(app, pool(&state)?, project_path, remote_root, stop);
        return Ok(());
    }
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        if let Some(stop) = state
            .remote_watchers
            .lock()
            .map_err(|_| AppError::Watcher("não foi possível acessar os watchers remotos".into()))?
            .remove(&project_path)
        {
            stop.store(true, Ordering::Relaxed);
        }
        return Ok(());
    }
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
        std::env::var("SHELL")
            .unwrap_or_else(|_| login_shell_from_system().unwrap_or_else(|| "/bin/zsh".into()))
    }
}

#[cfg(not(windows))]
fn login_shell_from_system() -> Option<String> {
    let output = std::process::Command::new("/usr/bin/id")
        .arg("-P")
        .output()
        .ok()?;
    let record = String::from_utf8(output.stdout).ok()?;
    let shell = record.trim().rsplit(':').next()?.trim();
    if shell.starts_with('/') && shell.len() > 1 {
        Some(shell.to_string())
    } else {
        None
    }
}

fn decode_loopback_query_component(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let hex = &value[index + 1..index + 3];
            if let Ok(byte) = u8::from_str_radix(hex, 16) {
                decoded.push(byte);
                index += 3;
                continue;
            }
        }
        decoded.push(if bytes[index] == b'+' {
            b' '
        } else {
            bytes[index]
        });
        index += 1;
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

fn loopback_query_value(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|part| {
        let (name, value) = part.split_once('=')?;
        (name == key).then(|| decode_loopback_query_component(value))
    })
}

fn vscode_home_directory() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

fn vscode_settings_candidates() -> Vec<PathBuf> {
    let Some(home) = vscode_home_directory() else {
        return Vec::new();
    };
    let mut candidates = Vec::new();
    if cfg!(target_os = "macos") {
        candidates.push(home.join("Library/Application Support/Code/User/settings.json"));
        candidates
            .push(home.join("Library/Application Support/Code - Insiders/User/settings.json"));
    } else if cfg!(target_os = "windows") {
        if let Some(app_data) = std::env::var_os("APPDATA") {
            let app_data = PathBuf::from(app_data);
            candidates.push(app_data.join("Code/User/settings.json"));
            candidates.push(app_data.join("Code - Insiders/User/settings.json"));
        }
    } else {
        candidates.push(home.join(".config/Code/User/settings.json"));
        candidates.push(home.join(".config/Code - Insiders/User/settings.json"));
    }
    candidates
}

fn strip_jsonc_comments(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut output = Vec::with_capacity(input.len());
    let mut index = 0;
    let mut in_string = false;
    let mut escaped = false;
    while index < bytes.len() {
        let byte = bytes[index];
        if in_string {
            output.push(byte);
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == b'"' {
                in_string = false;
            }
            index += 1;
            continue;
        }
        if byte == b'"' {
            in_string = true;
            output.push(b'"');
            index += 1;
        } else if byte == b'/' && index + 1 < bytes.len() && bytes[index + 1] == b'/' {
            index += 2;
            while index < bytes.len() && bytes[index] != b'\n' {
                index += 1;
            }
        } else if byte == b'/' && index + 1 < bytes.len() && bytes[index + 1] == b'*' {
            index += 2;
            while index + 1 < bytes.len() && !(bytes[index] == b'*' && bytes[index + 1] == b'/') {
                if bytes[index] == b'\n' {
                    output.push(b'\n');
                }
                index += 1;
            }
            index = (index + 2).min(bytes.len());
        } else {
            output.push(byte);
            index += 1;
        }
    }

    let bytes = output.as_slice();
    let mut without_trailing_commas = Vec::with_capacity(output.len());
    let mut index = 0;
    in_string = false;
    escaped = false;
    while index < bytes.len() {
        let byte = bytes[index];
        if in_string {
            without_trailing_commas.push(byte);
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == b'"' {
                in_string = false;
            }
            index += 1;
            continue;
        }
        if byte == b'"' {
            in_string = true;
            without_trailing_commas.push(b'"');
            index += 1;
            continue;
        }
        if byte == b',' {
            let mut lookahead = index + 1;
            while lookahead < bytes.len() && bytes[lookahead].is_ascii_whitespace() {
                lookahead += 1;
            }
            if lookahead < bytes.len() && matches!(bytes[lookahead], b'}' | b']') {
                index += 1;
                continue;
            }
        }
        without_trailing_commas.push(byte);
        index += 1;
    }
    String::from_utf8_lossy(&without_trailing_commas).into_owned()
}

fn vscode_extension_count(home: &Path) -> Option<usize> {
    let directory = home.join(".vscode/extensions");
    let entries = fs::read_dir(directory).ok()?;
    Some(
        entries
            .flatten()
            .filter(|entry| entry.path().is_dir())
            .count(),
    )
}

#[tauri::command]
fn inspect_vscode_settings() -> Result<VscodeImportPreview, AppError> {
    let supported_keys = [
        "editor.fontFamily",
        "editor.fontSize",
        "editor.tabSize",
        "editor.wordWrap",
        "editor.fontLigatures",
        "editor.minimap.enabled",
    ];
    let extension_count = vscode_home_directory().and_then(|home| vscode_extension_count(&home));
    let Some(settings_path) = vscode_settings_candidates()
        .into_iter()
        .find(|path| path.is_file())
    else {
        return Ok(VscodeImportPreview {
            found: false,
            settings_path: None,
            supported: serde_json::Map::new(),
            unsupported: Vec::new(),
            extension_count,
            parse_error: None,
        });
    };

    let raw = fs::read_to_string(&settings_path)?;
    let parsed = serde_json::from_str::<serde_json::Value>(&strip_jsonc_comments(&raw));
    let Ok(serde_json::Value::Object(object)) = parsed else {
        return Ok(VscodeImportPreview {
            found: true,
            settings_path: Some(settings_path.to_string_lossy().into_owned()),
            supported: serde_json::Map::new(),
            unsupported: Vec::new(),
            extension_count,
            parse_error: Some("settings.json não pôde ser interpretado como JSON/JSONC.".into()),
        });
    };
    let mut supported = serde_json::Map::new();
    let mut unsupported = Vec::new();
    for (key, value) in object {
        if supported_keys.contains(&key.as_str()) {
            supported.insert(key, value);
        } else if unsupported.len() < 100 {
            unsupported.push(key);
        }
    }
    Ok(VscodeImportPreview {
        found: true,
        settings_path: Some(settings_path.to_string_lossy().into_owned()),
        supported,
        unsupported,
        extension_count,
        parse_error: None,
    })
}

#[tauri::command]
fn start_oauth_callback(app: AppHandle) -> Result<String, AppError> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| {
        AppError::Permission(format!("callback OAuth local indisponível: {error}"))
    })?;
    let port = listener
        .local_addr()
        .map_err(|error| {
            AppError::Permission(format!("não foi possível reservar callback OAuth: {error}"))
        })?
        .port();
    listener.set_nonblocking(true).map_err(|error| {
        AppError::Permission(format!("não foi possível preparar callback OAuth: {error}"))
    })?;
    std::thread::spawn(move || {
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(600) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let mut buffer = [0_u8; 8192];
                    let size = stream.read(&mut buffer).unwrap_or(0);
                    let request = String::from_utf8_lossy(&buffer[..size]);
                    let path = request
                        .lines()
                        .next()
                        .and_then(|line| line.split_whitespace().nth(1))
                        .unwrap_or("");
                    let Some(query) = path.strip_prefix("/cactos/oauth/callback?") else {
                        let _ = stream
                            .write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
                        continue;
                    };
                    let code = loopback_query_value(query, "code");
                    let state = loopback_query_value(query, "state");
                    // A API devolve `error` (ex.: cancelled, account_exists) em vez de `code` quando o login não conclui.
                    let error = loopback_query_value(query, "error").filter(|value| {
                        value.len() <= 64
                            && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
                    });
                    let message = if error.is_some() {
                        "Não foi possível concluir o login. Volte à Cactos IDE para ver o motivo."
                    } else {
                        "Autenticação concluída. Você pode retornar à Cactos IDE."
                    };
                    let response = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n<!doctype html><meta charset=\"utf-8\"><title>Cactos IDE</title><p>{message}</p>");
                    let _ = stream.write_all(response.as_bytes());
                    if let Some(state) = state {
                        if code.is_some() || error.is_some() {
                            let _ = app.emit(
                                "cactos-oauth-callback",
                                serde_json::json!({ "code": code, "state": state, "error": error }),
                            );
                            break;
                        }
                    }
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(100));
                }
                Err(_) => break,
            }
        }
    });
    Ok(format!("http://127.0.0.1:{port}/cactos/oauth/callback"))
}

#[tauri::command]
async fn create_terminal(
    app: AppHandle,
    project_path: String,
    rows: u16,
    cols: u16,
    workspace_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<TerminalInfo, AppError> {
    crate::tenancy::require_project_access_sensitive(
        &crate::pool(&state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    if let Some((connection_id, remote_path)) = parse_remote_project_path(&project_path)? {
        return spawn_ssh_terminal(
            app,
            connection_id,
            rows,
            cols,
            project_path,
            Some(remote_path),
            workspace_id,
            state,
        )
        .await;
    }
    let (_, cwd) = safe_project_path(&project_path, "", false)?;
    let shell = default_shell();
    #[cfg(not(windows))]
    let arguments = vec!["-l".to_string()];
    #[cfg(windows)]
    let arguments = Vec::new();
    spawn_local_terminal(
        app,
        project_path,
        workspace_id,
        cwd,
        shell,
        arguments,
        rows,
        cols,
        state,
    )
    .await
}

/// PTY de login isolado do projeto. Só executa comandos oficiais permitidos no backend.
#[tauri::command]
async fn create_agent_login_terminal(
    app: AppHandle,
    agent_id: String,
    rows: u16,
    cols: u16,
    state: State<'_, AppState>,
) -> Result<TerminalInfo, AppError> {
    let (spec, args) = agent_detection::login_spec(&agent_id)
        .ok_or_else(|| AppError::Permission("Este agente não oferece login integrado.".into()))?;
    let configured_path = sqlx::query_scalar::<_, String>(
        "SELECT executable_path FROM environment_item_configs WHERE environment_key = 'local' AND project_path = '' AND item_id = ?",
    )
    .bind(&agent_id)
    .fetch_optional(&pool(&state)?)
    .await?
    .map(PathBuf::from);
    let executable = configured_path
        .or_else(|| resolve_executable_path(spec.executable))
        .ok_or_else(|| AppError::Terminal("Executável do agente não encontrado.".into()))?;
    let cwd = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .filter(|path| path.is_dir())
        .ok_or_else(|| AppError::Terminal("Diretório pessoal não encontrado.".into()))?;
    spawn_local_terminal(
        app,
        format!("agent-auth://{agent_id}"),
        None,
        cwd,
        executable.to_string_lossy().into_owned(),
        args.iter().map(|arg| (*arg).to_string()).collect(),
        rows,
        cols,
        state,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn spawn_local_terminal(
    app: AppHandle,
    project_path: String,
    workspace_id: Option<String>,
    cwd: PathBuf,
    shell: String,
    arguments: Vec<String>,
    rows: u16,
    cols: u16,
    state: State<'_, AppState>,
) -> Result<TerminalInfo, AppError> {
    let database = pool(&state)?;
    let pty = spawn_terminal_pty(&shell, &arguments, &cwd, rows, cols)?;
    let id = Uuid::new_v4().to_string();
    let session_id = id.clone();
    let child = Arc::new(Mutex::new(pty.child));
    let killer = child
        .lock()
        .map_err(|_| AppError::Terminal("child indisponível".into()))?
        .clone_killer();
    let terminal = TerminalSession {
        writer: Arc::new(Mutex::new(pty.writer)),
        master: Arc::new(Mutex::new(pty.master)),
        child,
        killer: Arc::new(Mutex::new(killer)),
        output: Arc::new(Mutex::new(String::new())),
    };
    let child_for_exit = terminal.child.clone();
    let output_buffer = terminal.output.clone();
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO terminals (id, project_path, workspace_id, cwd, shell, status, created_at) VALUES (?, ?, ?, ?, ?, 'running', ?)")
        .bind(&id)
        .bind(&project_path)
        .bind(&workspace_id)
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
        let mut reader = pty.reader;
        let mut buffer = [0_u8; 8192];
        let mut utf8 = Utf8Stream::default();
        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(size) => {
                    let data = utf8.push(&buffer[..size]);
                    if data.is_empty() {
                        continue;
                    }
                    append_terminal_output(&output_buffer, &data);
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
        let trailing = utf8.finish();
        if !trailing.is_empty() {
            append_terminal_output(&output_buffer, &trailing);
            let _ = app.emit(
                "terminal-output",
                TerminalOutput {
                    session_id: session_id.clone(),
                    data: trailing,
                },
            );
        }
        let exit_code = terminal_exit_code(&child_for_exit);
        let ended_at = Utc::now().to_rfc3339();
        let persisted_exit_code = exit_code.map(i64::from);
        tauri::async_runtime::spawn(async move {
            if let Err(error) = sqlx::query(
                "UPDATE terminals SET status = CASE WHEN status = 'running' THEN 'exited' ELSE status END, ended_at = ?, exit_code = ? WHERE id = ?",
            )
            .bind(ended_at)
            .bind(persisted_exit_code)
            .bind(&session_id)
            .execute(&database_for_exit)
            .await
            {
                tracing::warn!("falha ao persistir encerramento do terminal: {error}");
            }
            if let Err(error) =
                notifications::terminal_exited(&database_for_exit, &session_id, exit_code).await
            {
                tracing::warn!(%error, "falha ao notificar encerramento de agente CLI");
            }
            let _ = app.emit(
                "terminal-exit",
                TerminalExit {
                    session_id: session_id.clone(),
                    code: exit_code,
                },
            );
            discard_finished_terminal(&app, &session_id);
        });
    });
    Ok(TerminalInfo {
        id,
        cwd: cwd.to_string_lossy().into_owned(),
        shell,
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn spawn_ssh_terminal(
    app: AppHandle,
    connection_id: String,
    rows: u16,
    cols: u16,
    project_path: String,
    remote_path: Option<String>,
    workspace_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<TerminalInfo, AppError> {
    let database = pool(&state)?;
    let connection =
        load_ssh_connection_for_project(&database, &connection_id, &project_path).await?;
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    let mut args = ssh_terminal_args(&connection);
    if let Some(remote_path) = &remote_path {
        args.push(format!(
            "cd {} && exec ${{SHELL:-/bin/sh}} -l",
            shell_quote(remote_path)
        ));
    }
    let mut command = CommandBuilder::new("ssh");
    for arg in args {
        command.arg(arg);
    }
    apply_terminal_environment(&mut command);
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
    let child = Arc::new(Mutex::new(child));
    let killer = child
        .lock()
        .map_err(|_| AppError::Terminal("child SSH indisponível".into()))?
        .clone_killer();
    let terminal = TerminalSession {
        writer: Arc::new(Mutex::new(writer)),
        master: Arc::new(Mutex::new(pair.master)),
        child,
        killer: Arc::new(Mutex::new(killer)),
        output: Arc::new(Mutex::new(String::new())),
    };
    let child_for_exit = terminal.child.clone();
    let output_buffer = terminal.output.clone();
    let cwd = remote_path.clone().unwrap_or_else(|| {
        format!(
            "{}@{}:{}",
            connection.username, connection.host, connection.port
        )
    });
    let shell = format!("ssh {}", cwd);
    sqlx::query("INSERT INTO terminals (id, project_path, workspace_id, cwd, shell, status, created_at) VALUES (?, ?, ?, ?, ?, 'running', ?)")
        .bind(&id).bind(&project_path).bind(&workspace_id).bind(&cwd).bind(&shell).bind(Utc::now().to_rfc3339()).execute(&database).await?;
    state
        .terminals
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível registrar a sessão SSH".into()))?
        .insert(id.clone(), terminal);
    let database_for_exit = database.clone();
    std::thread::spawn(move || {
        let mut reader = reader;
        let mut buffer = [0_u8; 8192];
        let mut utf8 = Utf8Stream::default();
        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(size) => {
                    let data = utf8.push(&buffer[..size]);
                    if data.is_empty() {
                        continue;
                    }
                    append_terminal_output(&output_buffer, &data);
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
        let trailing = utf8.finish();
        if !trailing.is_empty() {
            append_terminal_output(&output_buffer, &trailing);
            let _ = app.emit(
                "terminal-output",
                TerminalOutput {
                    session_id: session_id.clone(),
                    data: trailing,
                },
            );
        }
        let exit_code = terminal_exit_code(&child_for_exit);
        let ended_at = Utc::now().to_rfc3339();
        let persisted_exit_code = exit_code.map(i64::from);
        tauri::async_runtime::spawn(async move {
            if let Err(error) = sqlx::query(
                "UPDATE terminals SET status = CASE WHEN status = 'running' THEN 'exited' ELSE status END, ended_at = ?, exit_code = ? WHERE id = ?",
            )
            .bind(ended_at)
            .bind(persisted_exit_code)
            .bind(&session_id)
            .execute(&database_for_exit)
            .await
            {
                tracing::warn!("falha ao persistir encerramento do terminal SSH: {error}");
            }
            if let Err(error) =
                notifications::terminal_exited(&database_for_exit, &session_id, exit_code).await
            {
                tracing::warn!(%error, "falha ao notificar encerramento de agente CLI SSH");
            }
            let _ = app.emit(
                "terminal-exit",
                TerminalExit {
                    session_id: session_id.clone(),
                    code: exit_code,
                },
            );
            discard_finished_terminal(&app, &session_id);
        });
    });
    Ok(TerminalInfo { id, cwd, shell })
}

#[tauri::command]
async fn create_ssh_terminal(
    app: AppHandle,
    connection_id: String,
    rows: u16,
    cols: u16,
    workspace_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<TerminalInfo, AppError> {
    spawn_ssh_terminal(
        app,
        connection_id.clone(),
        rows,
        cols,
        format!("ssh://{connection_id}"),
        None,
        workspace_id,
        state,
    )
    .await
}

#[tauri::command]
async fn attach_terminal(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<TerminalInfo, AppError> {
    let database = pool(&state)?;
    let exists = state
        .terminals
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível acessar as sessões".into()))?
        .contains_key(&session_id);
    if !exists {
        return Err(AppError::Terminal(
            "sessão de terminal não está mais viva".into(),
        ));
    }
    let record = sqlx::query_as::<_, TerminalRecord>(
        "SELECT id, project_path, workspace_id, cwd, shell, status, created_at, ended_at, exit_code FROM terminals WHERE id = ?",
    )
    .bind(&session_id)
    .fetch_optional(&database)
    .await?
    .ok_or_else(|| AppError::Terminal("sessão de terminal não encontrada".into()))?;
    if record.status != "running" {
        return Err(AppError::Terminal(
            "sessão de terminal já foi encerrada".into(),
        ));
    }
    Ok(TerminalInfo {
        id: record.id,
        cwd: record.cwd,
        shell: record.shell,
    })
}

#[tauri::command]
async fn take_terminal_buffer(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let terminals = state
        .terminals
        .lock()
        .map_err(|_| AppError::Terminal("não foi possível acessar as sessões".into()))?;
    let terminal = terminals
        .get(&session_id)
        .ok_or_else(|| AppError::Terminal("sessão de terminal não está mais viva".into()))?;
    let mut output = terminal
        .output
        .lock()
        .map_err(|_| AppError::Terminal("buffer do terminal indisponível".into()))?;
    Ok(std::mem::take(&mut *output))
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
    let terminated = {
        let mut terminals = state
            .terminals
            .lock()
            .map_err(|_| AppError::Terminal("não foi possível acessar as sessões".into()))?;
        if let Some(terminal) = terminals.get(&session_id) {
            // A CLI em primeiro plano costuma estar em outro grupo de processos que o shell.
            // Encerrar apenas o PID do shell pode deixar o agente órfão após fechar a aba.
            #[cfg(unix)]
            if let Ok(master) = terminal.master.lock() {
                if let Some(fd) = master.as_raw_fd() {
                    let foreground = unsafe { libc::tcgetpgrp(fd) };
                    let own_group = unsafe { libc::getpgrp() };
                    if foreground > 1 && foreground != own_group {
                        unsafe { libc::kill(-foreground, libc::SIGHUP) };
                    }
                }
            }
            terminal
                .killer
                .lock()
                .map_err(|_| AppError::Terminal("controle do child indisponível".into()))?
                .kill()
                .map_err(|error| AppError::Terminal(error.to_string()))?;
            terminals.remove(&session_id);
            true
        } else {
            false
        }
    };
    if terminated {
        sqlx::query("UPDATE terminals SET status = 'terminated', ended_at = ? WHERE id = ?")
            .bind(Utc::now().to_rfc3339())
            .bind(session_id)
            .execute(&database)
            .await?;
    }
    Ok(())
}

#[tauri::command]
async fn terminal_set_agent(
    session_id: String,
    agent_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    if agent_id.is_empty()
        || agent_id.len() > 64
        || !agent_id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
    {
        return Err(AppError::Terminal(
            "identificador de agente inválido".into(),
        ));
    }
    let database = pool(&state)?;
    let project_path = sqlx::query_scalar::<_, String>(
        "SELECT project_path FROM terminals WHERE id = ? AND status = 'running'",
    )
    .bind(&session_id)
    .fetch_optional(&database)
    .await?
    .ok_or_else(|| AppError::Terminal("terminal ativo não encontrado".into()))?;
    tenancy::require_project_access(&database, &project_path, "VIEWER").await?;
    sqlx::query("UPDATE terminals SET agent_id = ? WHERE id = ? AND status = 'running'")
        .bind(agent_id)
        .bind(session_id)
        .execute(&database)
        .await?;
    Ok(())
}

#[tauri::command]
async fn list_terminals(
    project_path: String,
    workspace_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<TerminalRecord>, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, TerminalRecord>("SELECT id, project_path, workspace_id, cwd, shell, status, created_at, ended_at, exit_code FROM terminals WHERE project_path = ? AND ((? IS NULL AND workspace_id IS NULL) OR workspace_id = ? OR (? IS NOT NULL AND workspace_id IS NULL)) ORDER BY created_at DESC LIMIT 20")
        .bind(project_path)
        .bind(&workspace_id)
        .bind(&workspace_id)
        .bind(&workspace_id)
        .fetch_all(&database)
        .await?)
}

fn parse_process_command(command: &str) -> Result<(String, Vec<String>), AppError> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut quote = None;
    let mut escaped = false;
    let mut token_started = false;

    let mut characters = command.chars().peekable();
    while let Some(character) = characters.next() {
        if escaped {
            current.push(character);
            escaped = false;
            token_started = true;
            continue;
        }
        match quote {
            Some('\'') => {
                if character == '\'' {
                    quote = None;
                } else {
                    current.push(character);
                }
                token_started = true;
            }
            Some('"') => match character {
                '"' => quote = None,
                '\\' if characters
                    .peek()
                    .is_some_and(|next| next.is_whitespace() || matches!(next, '\\' | '"')) =>
                {
                    escaped = true
                }
                _ => current.push(character),
            },
            Some(_) => {
                return Err(AppError::Terminal(
                    "o comando contém um modo de aspas inválido".into(),
                ));
            }
            None => match character {
                '\\' if characters.peek().is_some_and(|next| {
                    next.is_whitespace() || matches!(next, '\\' | '\'' | '"')
                }) =>
                {
                    escaped = true;
                    token_started = true;
                }
                '\\' => {
                    current.push(character);
                    token_started = true;
                }
                '\'' | '"' => {
                    quote = Some(character);
                    token_started = true;
                }
                character if character.is_whitespace() => {
                    if token_started {
                        parts.push(std::mem::take(&mut current));
                        token_started = false;
                    }
                }
                _ => {
                    current.push(character);
                    token_started = true;
                }
            },
        }
    }
    if escaped {
        return Err(AppError::Terminal(
            "o comando termina com um escape incompleto".into(),
        ));
    }
    if quote.is_some() {
        return Err(AppError::Terminal(
            "o comando contém aspas não fechadas".into(),
        ));
    }
    if token_started {
        parts.push(current);
    }
    let mut parts = parts.into_iter();
    let executable = parts
        .next()
        .ok_or_else(|| AppError::Terminal("o comando do processo não pode ser vazio".into()))?;
    if executable.starts_with('-') {
        return Err(AppError::Terminal("executável de processo inválido".into()));
    }
    Ok((executable, parts.collect()))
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

const REMOTE_PROCESS_PID_PREFIX: &str = "__CACTOS_REMOTE_PID__";

fn capture_remote_process_pid(data: &str, remote_pid: &Arc<Mutex<Option<i64>>>) -> bool {
    let Some(value) = data.trim().strip_prefix(REMOTE_PROCESS_PID_PREFIX) else {
        return false;
    };
    let Ok(pid) = value.trim().parse::<i64>() else {
        return false;
    };
    if pid <= 0 {
        return false;
    }
    if let Ok(mut current) = remote_pid.lock() {
        *current = Some(pid);
    }
    true
}

fn spawn_process_reader<R>(
    app: AppHandle,
    database: SqlitePool,
    process_id: String,
    stream: &'static str,
    reader: R,
    remote_pid: Option<Arc<Mutex<Option<i64>>>>,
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
                Ok(_) => {
                    if remote_pid
                        .as_ref()
                        .is_some_and(|pid| capture_remote_process_pid(&line, pid))
                    {
                        continue;
                    }
                    emit_process_output(&app, &process_id, stream, line.clone(), &database);
                }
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

async fn terminate_process_session(
    child: &Arc<Mutex<Child>>,
    remote: Option<RemoteProcessControl>,
    database: &SqlitePool,
) -> Result<(), AppError> {
    let mut remote_error = None;
    if let Some(remote) = remote {
        let deadline = Instant::now() + Duration::from_secs(2);
        let remote_pid = loop {
            let pid = remote.remote_pid.lock().ok().and_then(|value| *value);
            if pid.is_some() || Instant::now() >= deadline {
                break pid;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        };
        if let Some(remote_pid) = remote_pid {
            let command = format!("kill -TERM {}", remote_pid);
            if let Err(error) = run_ssh_command(database, &remote.connection, &command).await {
                remote_error = Some(error);
            }
        }
    }
    let local_result = terminate_process_tree(child);
    if let Some(error) = remote_error {
        return Err(error);
    }
    local_result
}

async fn start_process_runtime(
    app: AppHandle,
    project_path: String,
    command: String,
    agent_session_id: Option<&str>,
    database: SqlitePool,
    processes: Arc<Mutex<HashMap<String, ProcessSession>>>,
) -> Result<ProcessRecord, AppError> {
    let (executable, args) = parse_process_command(&command)?;
    let (cwd, mut process_command, remote_control) =
        if let Some((connection_id, remote_root)) = parse_remote_project_path(&project_path)? {
            let connection =
                load_ssh_connection_for_project(&database, &connection_id, &project_path).await?;
            let remote_pid = Arc::new(Mutex::new(None));
            let remote_command = remote_process_command(
                &project_path,
                &executable,
                &args.iter().map(ToString::to_string).collect::<Vec<_>>(),
            )?;
            let mut command = Command::new("ssh");
            command.args(ssh_base_args(&connection)).arg(remote_command);
            (
                PathBuf::from(remote_root),
                command,
                Some(RemoteProcessControl {
                    connection,
                    remote_pid,
                }),
            )
        } else {
            let (_, cwd) = safe_project_path(&project_path, "", false)?;
            let mut command = Command::new(&executable);
            command.args(&args).current_dir(&cwd);
            (cwd, command, None)
        };
    process_command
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
                remote: remote_control.clone(),
            },
        );
    if let Some(stdout) = stdout {
        spawn_process_reader(
            app.clone(),
            database.clone(),
            id.clone(),
            "stdout",
            stdout,
            remote_control
                .as_ref()
                .map(|control| control.remote_pid.clone()),
        );
    }
    if let Some(stderr) = stderr {
        spawn_process_reader(
            app.clone(),
            database.clone(),
            id.clone(),
            "stderr",
            stderr,
            remote_control
                .as_ref()
                .map(|control| control.remote_pid.clone()),
        );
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
    crate::tenancy::require_project_access_sensitive(
        &crate::pool(&state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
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
    crate::tenancy::require_project_access_sensitive(
        &crate::pool(&state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let database = pool(&state)?;
    let (child, remote) = {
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
        (process.child.clone(), process.remote.clone())
    };
    terminate_process_session(&child, remote, &database).await?;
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
    crate::tenancy::require_project_access_sensitive(
        &crate::pool(&state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    let database = pool(&state)?;
    let record = sqlx::query_as::<_, ProcessRecord>("SELECT id, project_path, cwd, command, status, pid, detected_port, agent_session_id, created_at, ended_at FROM processes WHERE id = ? AND project_path = ?")
        .bind(&process_id)
        .bind(&project_path)
        .fetch_optional(&database)
        .await?
        .ok_or_else(|| AppError::Terminal("processo não encontrado no projeto atual".into()))?;
    if record.status == "running" {
        let process = {
            let processes = state
                .processes
                .lock()
                .map_err(|_| AppError::Terminal("não foi possível acessar os processos".into()))?;
            processes
                .get(&process_id)
                .map(|process| (process.child.clone(), process.remote.clone()))
        };
        if let Some((child, remote)) = process {
            terminate_process_session(&child, remote, &database).await?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, ProcessRecord>("SELECT id, project_path, cwd, command, status, pid, detected_port, agent_session_id, created_at, ended_at FROM processes WHERE project_path = ? ORDER BY created_at DESC LIMIT 30")
        .bind(project_path)
        .fetch_all(&database)
        .await?)
}

fn remote_health_check_command(port: u16) -> String {
    format!("if command -v nc >/dev/null 2>&1; then nc -z -w 1 127.0.0.1 {port}; else exit 2; fi")
}

#[tauri::command]
async fn check_process_health(
    project_path: String,
    port: u16,
    state: State<'_, AppState>,
) -> Result<bool, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        let database = pool(&state)?;
        return Ok(run_remote_command(
            &database,
            &project_path,
            &remote_health_check_command(port),
        )
        .await
        .is_ok());
    }
    project_root(&project_path)?;
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    Ok(TcpStream::connect_timeout(&address, Duration::from_millis(350)).is_ok())
}

fn run_git(project_path: &str, args: &[&str]) -> Result<String, AppError> {
    let root = project_root(project_path)?;
    let mut command = Command::new("git");
    command.args(args).current_dir(root);
    let output = run_command_output(&mut command, Duration::from_secs(120))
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
    let mut command = Command::new("gh");
    command.args(args).current_dir(root);
    let output = run_command_output(&mut command, Duration::from_secs(120))
        .map_err(|error| AppError::Git(format!("GitHub CLI indisponível: {error}")))?;
    if !output.status.success() {
        return Err(AppError::Git(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn github_issues_endpoint(repository: &str, page: usize) -> String {
    format!(
        "repos/{repository}/issues?state=all&per_page={GITHUB_REST_PAGE_SIZE}&page={page}&sort=updated"
    )
}

fn parse_gh_json<T: DeserializeOwned>(output: &str) -> Result<T, AppError> {
    serde_json::from_str(output).map_err(AppError::from)
}

fn remote_git_command(operation: &str, arguments: &[String]) -> Result<String, AppError> {
    let quoted = |value: &str| shell_quote(value);
    let command = match operation {
        "status" if arguments.is_empty() => "git status --porcelain=v1 -z -b".to_string(),
        "branches-current" if arguments.is_empty() => "git branch --show-current".to_string(),
        "branches" if arguments.is_empty() => {
            "git for-each-ref --format='%(refname:short)' refs/heads/".to_string()
        }
        "checkout" if arguments.len() == 1 => {
            let branch = validate_git_branch(&arguments[0])?;
            format!("git switch {}", quoted(branch))
        }
        "branch-create" if (1..=2).contains(&arguments.len()) => {
            let branch = validate_git_branch(&arguments[0])?;
            let base = arguments
                .get(1)
                .map(|value| validate_git_branch(value))
                .transpose()?;
            match base {
                Some(base) => format!("git switch -c {} {}", quoted(branch), quoted(base)),
                None => format!("git switch -c {}", quoted(branch)),
            }
        }
        "fetch" if arguments.is_empty() => "git fetch --all --prune".to_string(),
        "pull" if arguments.is_empty() => "git pull --ff-only".to_string(),
        "push" if arguments.len() == 1 => {
            let branch = validate_git_branch(&arguments[0])?;
            format!("git push origin {}", quoted(branch))
        }
        "worktrees" if arguments.is_empty() => "git worktree list --porcelain".to_string(),
        "history" if arguments.len() == 1 => {
            let limit = arguments[0]
                .parse::<u16>()
                .map(|value| value.clamp(1, 100))
                .map_err(|_| AppError::Git("limite de histórico inválido".into()))?;
            format!(
                "git log -n {} {}",
                limit,
                quoted("--pretty=format:%H%x09%h%x09%an%x09%aI%x09%s")
            )
        }
        "diff" if arguments.len() == 1 => {
            if arguments[0] == "staged" {
                "git diff --cached --no-ext-diff".to_string()
            } else if arguments[0] == "unstaged" {
                "git diff --no-ext-diff".to_string()
            } else {
                return Err(AppError::Git("modo de diff remoto inválido".into()));
            }
        }
        "show" if arguments.len() == 1 => {
            let path = validate_git_path(&arguments[0])?;
            format!("git show {}", quoted(&format!("HEAD:{path}")))
        }
        "stage" if arguments.len() == 1 => {
            let path = validate_git_path(&arguments[0])?;
            format!("git add -- {}", quoted(path))
        }
        "unstage" if arguments.len() == 1 => {
            let path = validate_git_path(&arguments[0])?;
            format!("git restore --staged -- {}", quoted(path))
        }
        "commit" if arguments.len() == 1 => {
            let message = arguments[0].trim();
            if message.is_empty() || message.chars().any(|character| character.is_control()) {
                return Err(AppError::Git("mensagem de commit inválida".into()));
            }
            format!("git commit -m {}", quoted(message))
        }
        "remote" if arguments.is_empty() => "git remote get-url origin".to_string(),
        _ => return Err(AppError::Git("operação Git remota não permitida".into())),
    };
    Ok(command)
}

#[tauri::command]
async fn remote_git(
    project_path: String,
    operation: String,
    arguments: Vec<String>,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    if parse_remote_project_path(&project_path)?.is_none() {
        return Err(AppError::Git("o projeto informado não é remoto".into()));
    }
    let command = remote_git_command(&operation, &arguments)?;
    let database = pool(&state)?;
    let output = run_remote_command(&database, &project_path, &command).await?;
    if matches!(
        operation.as_str(),
        "checkout" | "branch-create" | "fetch" | "pull" | "push" | "stage" | "unstage" | "commit"
    ) {
        audit_user_operation(
            &database,
            &project_path,
            &format!("git.remote.{operation}"),
            operation.as_str(),
            serde_json::json!({ "arguments_count": arguments.len(), "environment": "ssh" }),
        )
        .await;
    }
    Ok(output)
}

fn remote_gh_command(operation: &str, arguments: &[String]) -> Result<String, AppError> {
    let quoted = |value: &str| shell_quote(value);
    match operation {
        "auth" if arguments.is_empty() => Ok("gh api user --jq .login".into()),
        "repositories" if arguments.is_empty() => Ok(
            "gh repo list --limit 30 --json name,nameWithOwner,description,isPrivate,url".into(),
        ),
        "pull-requests" if arguments.is_empty() => Ok(
            "gh pr list --state all --limit 20 --json number,title,state,url,headRefName,baseRefName,author".into(),
        ),
        "projects" if arguments.is_empty() => Ok(format!(
            "gh api graphql -f {}",
            quoted(&format!("query={}", github_projects_query(None)))
        )),
        "issues-page" if arguments.len() == 1 => {
            let page = arguments[0]
                .parse::<usize>()
                .ok()
                .filter(|page| (1..=GITHUB_REST_MAX_PAGES).contains(page))
                .ok_or_else(|| AppError::Git("página de Issues remota inválida".into()))?;
            let endpoint = format!(
                "repos/{{owner}}/{{repo}}/issues?state=all&per_page={GITHUB_REST_PAGE_SIZE}&page={page}&sort=updated"
            );
            Ok(format!(
                "gh api {} --header {}",
                quoted(&endpoint),
                quoted("Accept: application/vnd.github+json")
            ))
        }
        "issues" if arguments.is_empty() => Ok(
            "gh issue list --state all --limit 100 --json number,title,state,url,body,updatedAt,assignees,labels".into(),
        ),
        "create-pull-request" if arguments.len() == 4 => {
            let title = arguments[0].trim();
            if title.is_empty() || title.chars().any(|character| character.is_control()) {
                return Err(AppError::Git("título de pull request remoto inválido".into()));
            }
            let base = validate_git_branch(&arguments[2])?;
            let head = validate_git_branch(&arguments[3])?;
            Ok(format!(
                "gh pr create --title {} --body {} --base {} --head {} --json number,title,state,url,headRefName,baseRefName,author",
                quoted(title),
                quoted(&arguments[1]),
                quoted(base),
                quoted(head)
            ))
        }
        "task-comment" if arguments.len() == 2 => {
            let issue_number = arguments[0].trim();
            if issue_number.is_empty()
                || !issue_number
                    .chars()
                    .all(|character| character.is_ascii_digit())
            {
                return Err(AppError::Git("número de issue remoto inválido".into()));
            }
            let body = arguments[1].trim();
            if body.is_empty() || body.len() > 20_000 {
                return Err(AppError::Git("comentário remoto vazio ou grande demais".into()));
            }
            Ok(format!(
                "gh issue comment {} --body {}",
                quoted(issue_number),
                quoted(body)
            ))
        }
        "task-state" if arguments.len() == 2 => {
            let issue_number = arguments[0].trim();
            if issue_number.is_empty()
                || !issue_number
                    .chars()
                    .all(|character| character.is_ascii_digit())
            {
                return Err(AppError::Git("número de issue remoto inválido".into()));
            }
            let command = match arguments[1].trim() {
                "open" => "reopen",
                "closed" => "close",
                _ => return Err(AppError::Git("estado remoto inválido".into())),
            };
            Ok(format!(
                "gh issue {} {}",
                command,
                quoted(issue_number)
            ))
        }
        "project-status" if arguments.len() == 3 => {
            let project_id = github_project_id_from_container(&arguments[0])?;
            let content_id = validate_github_node_id(&arguments[1], "tarefa")?;
            let value = arguments[2].trim();
            if value.is_empty()
                || value.len() > 200
                || value.chars().any(|character| character.is_control())
            {
                return Err(AppError::Git("status do GitHub Project inválido".into()));
            }
            Ok(remote_github_project_status_command(project_id, content_id, value))
        }
        _ => Err(AppError::Git("operação GitHub remota não permitida".into())),
    }
}

fn remote_github_project_status_command(project_id: &str, content_id: &str, value: &str) -> String {
    let project_id = serde_json::to_string(project_id).unwrap_or_else(|_| "\"\"".into());
    let content_id = serde_json::to_string(content_id).unwrap_or_else(|_| "\"\"".into());
    let value = serde_json::to_string(value).unwrap_or_else(|_| "\"\"".into());
    let script = format!(
        r#"import json, subprocess, sys
PROJECT_ID = {project_id}
CONTENT_ID = {content_id}
REQUESTED_STATUS = {value}

def fail(message):
    sys.stderr.write(message + "\\n")
    raise SystemExit(2)

def graphql(query):
    result = subprocess.run(["gh", "api", "graphql", "-f", "query=" + query], text=True, capture_output=True)
    if result.returncode != 0:
        fail("gh GraphQL indisponível ou sem permissão")
    try:
        body = json.loads(result.stdout)
    except json.JSONDecodeError:
        fail("resposta GraphQL inválida")
    if body.get("errors"):
        fail("GitHub Projects v2 recusou a operação")
    return body.get("data") or {{}}

cursor = None
item_id = None
field_id = None
option_id = None
for page in range(20):
    cursor_literal = "null" if cursor is None else json.dumps(cursor)
    query = "query {{ node(id: " + json.dumps(PROJECT_ID) + ") {{ fields(first:100) {{ nodes {{ __typename id name ... on ProjectV2SingleSelectField {{ options {{ id name }} }} }} }} items(first:100, after: " + cursor_literal + ") {{ nodes {{ id content {{ ... on Issue {{ id }} ... on PullRequest {{ id }} }} }} pageInfo {{ hasNextPage endCursor }} }} }} }}"
    node = (graphql(query) or {{}}).get("node")
    if not node:
        fail("GitHub Project v2 não encontrado")
    if field_id is None:
        for field in (node.get("fields") or {{}}).get("nodes") or []:
            name = str(field.get("name") or "").lower()
            options = field.get("options") or []
            if ("status" in name or "state" in name) and options:
                for option in options:
                    if str(option.get("name") or "").strip().lower() == REQUESTED_STATUS.strip().lower():
                        field_id = field.get("id")
                        option_id = option.get("id")
                        break
            if field_id:
                break
    for item in (node.get("items") or {{}}).get("nodes") or []:
        if ((item.get("content") or {{}}).get("id") == CONTENT_ID):
            item_id = item.get("id")
            break
    if item_id:
        break
    page_info = (node.get("items") or {{}}).get("pageInfo") or {{}}
    if not page_info.get("hasNextPage") or not page_info.get("endCursor"):
        break
    cursor = page_info.get("endCursor")

if not item_id:
    fail("item não encontrado neste GitHub Project")
if not field_id or not option_id:
    fail("opção de Status/State não encontrada neste GitHub Project")
mutation = "mutation {{ updateProjectV2ItemFieldValue(input: {{ projectId: " + json.dumps(PROJECT_ID) + ", itemId: " + json.dumps(item_id) + ", fieldId: " + json.dumps(field_id) + ", value: {{ singleSelectOptionId: " + json.dumps(option_id) + " }} }}) {{ projectV2Item {{ id }} }} }}"
result = graphql(mutation)
if not (((result.get("updateProjectV2ItemFieldValue") or {{}}).get("projectV2Item") or {{}}).get("id")):
    fail("GitHub Projects v2 não confirmou a atualização")
print("status atualizado")
"#,
        project_id = project_id,
        content_id = content_id,
        value = value,
    );
    format!("python3 -c {}", shell_quote(&script))
}

#[tauri::command]
async fn remote_gh(
    project_path: String,
    operation: String,
    arguments: Vec<String>,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    if parse_remote_project_path(&project_path)?.is_none() {
        return Err(AppError::Git("o projeto informado não é remoto".into()));
    }
    let command = remote_gh_command(&operation, &arguments)?;
    let database = pool(&state)?;
    let output = run_remote_command(&database, &project_path, &command).await?;
    if matches!(
        operation.as_str(),
        "create-pull-request" | "task-comment" | "task-state" | "project-status"
    ) {
        let audit_action = format!("github.remote.{operation}");
        audit_user_operation(
            &database,
            &project_path,
            &audit_action,
            "origin",
            serde_json::json!({ "environment": "ssh", "operation": operation }),
        )
        .await;
    }
    Ok(output)
}

#[tauri::command]
async fn github_auth_status(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<GitHubAuthStatus, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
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
async fn github_repositories(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<GitHubRepository>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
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
async fn github_pull_requests(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<GitHubPullRequest>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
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
async fn github_task_action(input: GitHubTaskActionInput) -> Result<(), AppError> {
    let issue_number = input.external_id.trim();
    if issue_number.is_empty()
        || !issue_number
            .chars()
            .all(|character| character.is_ascii_digit())
    {
        return Err(AppError::Git(
            "a tarefa GitHub não possui um número de issue válido".into(),
        ));
    }
    let value = input.value.trim();
    if value.is_empty() || value.len() > 20_000 {
        return Err(AppError::Git(
            "o conteúdo da ação GitHub está vazio ou excede 20.000 caracteres".into(),
        ));
    }
    let repository = run_gh(
        &input.project_path,
        &[
            "repo",
            "view",
            "--json",
            "nameWithOwner",
            "--jq",
            ".nameWithOwner",
        ],
    )?
    .trim()
    .to_string();
    if repository.is_empty() || repository.chars().any(|character| character.is_control()) {
        return Err(AppError::Git(
            "não foi possível identificar o repositório GitHub".into(),
        ));
    }
    let endpoint = format!("repos/{repository}/issues/{issue_number}");
    match input.action.as_str() {
        "comment" => {
            let comments_endpoint = format!("{endpoint}/comments");
            let body_arg = format!("body={value}");
            run_gh(
                &input.project_path,
                &[
                    "api",
                    comments_endpoint.as_str(),
                    "--method",
                    "POST",
                    "-f",
                    body_arg.as_str(),
                ],
            )?;
        }
        "state" => {
            if !matches!(value, "open" | "closed") {
                return Err(AppError::Git(
                    "estado GitHub inválido; use open ou closed".into(),
                ));
            }
            let state_arg = format!("state={value}");
            run_gh(
                &input.project_path,
                &[
                    "api",
                    endpoint.as_str(),
                    "--method",
                    "PATCH",
                    "-f",
                    state_arg.as_str(),
                ],
            )?;
        }
        _ => return Err(AppError::Git("ação GitHub não suportada".into())),
    }
    Ok(())
}

fn validate_github_node_id<'a>(value: &'a str, label: &str) -> Result<&'a str, AppError> {
    let value = value.trim();
    if value.is_empty()
        || value.len() > 200
        || value.chars().any(|character| {
            !(character.is_ascii_alphanumeric() || matches!(character, '_' | ':' | '-'))
        })
    {
        return Err(AppError::Git(format!("identificador de {label} inválido")));
    }
    Ok(value)
}

fn github_project_id_from_container(value: &str) -> Result<&str, AppError> {
    let value = value.trim();
    let project_id = value
        .strip_prefix("github-project:")
        .and_then(|remaining| remaining.rsplit(':').next())
        .unwrap_or(value);
    validate_github_node_id(project_id, "Project")
}

fn github_project_status_lookup_query(project_id: &str, cursor: Option<&str>) -> String {
    let project_id = serde_json::to_string(project_id).unwrap_or_else(|_| "\"\"".into());
    let cursor = cursor
        .map(|value| serde_json::to_string(value).unwrap_or_else(|_| "null".into()))
        .unwrap_or_else(|| "null".into());
    format!(
        r#"query {{
          node(id: {project_id}) {{
            ... on ProjectV2 {{
              fields(first: 100) {{
                nodes {{ __typename id name ... on ProjectV2SingleSelectField {{ options {{ id name }} }} }}
              }}
              items(first: 100, after: {cursor}) {{
                nodes {{ id content {{ ... on Issue {{ id }} ... on PullRequest {{ id }} }} }}
                pageInfo {{ hasNextPage endCursor }}
              }}
            }}
          }}
        }}"#,
        project_id = project_id,
        cursor = cursor,
    )
}

fn github_project_status_mutation_query(
    project_id: &str,
    item_id: &str,
    field_id: &str,
    option_id: &str,
) -> String {
    let project_id = serde_json::to_string(project_id).unwrap_or_else(|_| "\"\"".into());
    let item_id = serde_json::to_string(item_id).unwrap_or_else(|_| "\"\"".into());
    let field_id = serde_json::to_string(field_id).unwrap_or_else(|_| "\"\"".into());
    let option_id = serde_json::to_string(option_id).unwrap_or_else(|_| "\"\"".into());
    format!(
        r#"mutation {{
          updateProjectV2ItemFieldValue(input: {{ projectId: {project_id}, itemId: {item_id}, fieldId: {field_id}, value: {{ singleSelectOptionId: {option_id} }} }}) {{
            projectV2Item {{ id }}
          }}
        }}"#,
        project_id = project_id,
        item_id = item_id,
        field_id = field_id,
        option_id = option_id,
    )
}

fn github_graphql_error(value: &serde_json::Value) -> Option<String> {
    value
        .get("errors")
        .and_then(serde_json::Value::as_array)
        .filter(|errors| !errors.is_empty())
        .map(|errors| {
            errors
                .iter()
                .filter_map(|error| error.get("message").and_then(serde_json::Value::as_str))
                .collect::<Vec<_>>()
                .join("; ")
        })
}

fn github_project_status_option(
    fields: &[serde_json::Value],
    requested_value: &str,
) -> Option<(String, String)> {
    let requested = requested_value.trim().to_ascii_lowercase();
    fields.iter().find_map(|field| {
        let name = field.get("name").and_then(serde_json::Value::as_str)?;
        if !["status", "state"]
            .iter()
            .any(|needle| name.to_ascii_lowercase().contains(needle))
        {
            return None;
        }
        let options = field.get("options").and_then(serde_json::Value::as_array)?;
        let option = options.iter().find(|option| {
            option
                .get("name")
                .and_then(serde_json::Value::as_str)
                .map(|name| name.trim().to_ascii_lowercase() == requested)
                .unwrap_or(false)
        })?;
        Some((
            field.get("id")?.as_str()?.to_string(),
            option.get("id")?.as_str()?.to_string(),
        ))
    })
}

#[tauri::command]
async fn github_project_task_action(
    input: GitHubProjectTaskActionInput,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let project_id = github_project_id_from_container(&input.project_id)?.to_string();
    let external_id = validate_github_node_id(&input.external_id, "tarefa")?.to_string();
    let value = input.value.trim();
    if value.is_empty() || value.len() > 200 {
        return Err(AppError::Git("status do GitHub Project inválido".into()));
    }
    let mut cursor = None;
    let mut item_id = None;
    let mut status_field = None;
    for page in 0..20 {
        let query = github_project_status_lookup_query(&project_id, cursor.as_deref());
        let query_arg = format!("query={query}");
        let output = run_gh(&input.project_path, &["api", "graphql", "-f", &query_arg])?;
        let body: serde_json::Value = parse_gh_json(&output)?;
        if let Some(message) = github_graphql_error(&body) {
            return Err(AppError::Permission(format!(
                "GitHub Projects v2 recusou a consulta: {message}"
            )));
        }
        let node = body
            .pointer("/data/node")
            .ok_or_else(|| AppError::Git("GitHub Project v2 não foi encontrado".into()))?;
        if node.is_null() {
            return Err(AppError::Git("GitHub Project v2 não foi encontrado".into()));
        }
        if status_field.is_none() {
            status_field = node
                .pointer("/fields/nodes")
                .and_then(serde_json::Value::as_array)
                .and_then(|fields| github_project_status_option(fields, value));
        }
        item_id = node
            .pointer("/items/nodes")
            .and_then(serde_json::Value::as_array)
            .and_then(|items| {
                items.iter().find_map(|item| {
                    (item
                        .pointer("/content/id")
                        .and_then(serde_json::Value::as_str)
                        == Some(external_id.as_str()))
                    .then(|| item.get("id")?.as_str().map(str::to_string))
                    .flatten()
                })
            });
        if item_id.is_some() {
            break;
        }
        let page_info = node.pointer("/items/pageInfo");
        let has_next = page_info
            .and_then(|info| info.get("hasNextPage"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
        let next_cursor = page_info
            .and_then(|info| info.get("endCursor"))
            .and_then(serde_json::Value::as_str)
            .map(str::to_string);
        if !has_next || next_cursor.is_none() {
            break;
        }
        cursor = next_cursor;
        if page == 19 {
            return Err(AppError::Git(
                "GitHub Project excedeu o limite seguro de paginação".into(),
            ));
        }
    }
    let item_id =
        item_id.ok_or_else(|| AppError::Git("item não encontrado neste GitHub Project".into()))?;
    let (field_id, option_id) = status_field.ok_or_else(|| {
        AppError::Git("o Project não possui uma opção de Status/State correspondente".into())
    })?;
    let mutation =
        github_project_status_mutation_query(&project_id, &item_id, &field_id, &option_id);
    let mutation_arg = format!("query={mutation}");
    let output = run_gh(
        &input.project_path,
        &["api", "graphql", "-f", &mutation_arg],
    )?;
    let body: serde_json::Value = parse_gh_json(&output)?;
    if let Some(message) = github_graphql_error(&body) {
        return Err(AppError::Permission(format!(
            "GitHub Projects v2 recusou a atualização: {message}"
        )));
    }
    if body
        .pointer("/data/updateProjectV2ItemFieldValue/projectV2Item/id")
        .is_none()
    {
        return Err(AppError::Git(
            "GitHub Projects v2 não confirmou a atualização".into(),
        ));
    }
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &input.project_path,
        "github.project.status",
        &external_id,
        serde_json::json!({ "field": "status", "value_length": value.len() }),
    )
    .await;
    Ok(())
}

fn task_status_from_github(state: &str) -> &'static str {
    if state == "closed" {
        "closed"
    } else {
        "open"
    }
}

fn task_status_from_project_field(value: Option<&str>, fallback: &str) -> &'static str {
    let normalized = value.unwrap_or(fallback).to_ascii_lowercase();
    if normalized.contains("done")
        || normalized.contains("complete")
        || normalized.contains("closed")
    {
        "done"
    } else if normalized.contains("progress")
        || normalized.contains("doing")
        || normalized.contains("review")
    {
        "in_progress"
    } else if normalized.contains("block") {
        "blocked"
    } else if normalized.contains("open")
        || normalized.contains("todo")
        || normalized.contains("backlog")
    {
        "open"
    } else {
        task_status_from_github(fallback)
    }
}

fn external_task_cache_id(
    provider: &str,
    connection_id: &str,
    external_id: &str,
    cactos_project_id: &str,
    cactos_workspace_id: Option<&str>,
) -> String {
    format!(
        "{provider}:{connection_id}:{external_id}:scope:{cactos_project_id}:{}",
        cactos_workspace_id.unwrap_or("project")
    )
}

fn project_field_value<'a>(
    fields: &'a [GitHubProjectFieldValue],
    names: &[&str],
) -> Option<&'a str> {
    fields.iter().find_map(|field| {
        let field_name = field
            .field
            .as_ref()
            .and_then(|configuration| configuration.name.as_deref())
            .unwrap_or("")
            .to_ascii_lowercase();
        if names.iter().any(|name| field_name.contains(name)) {
            field
                .name
                .as_deref()
                .or(field.date.as_deref())
                .or(field.text.as_deref())
        } else {
            None
        }
    })
}

fn github_project_item_selection() -> &'static str {
    r#"
      id
      content {
        ... on Issue { id number title body url state updatedAt assignees(first: 20) { nodes { login } } }
        ... on PullRequest { id number title body url state updatedAt assignees(first: 20) { nodes { login } } }
      }
      fieldValues(first: 30) {
        nodes {
          ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2Field { name } ... on ProjectV2SingleSelectField { name } ... on ProjectV2IterationField { name } ... on ProjectV2MultiSelectField { name } } }
          ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2Field { name } ... on ProjectV2SingleSelectField { name } ... on ProjectV2IterationField { name } ... on ProjectV2MultiSelectField { name } } }
          ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2Field { name } ... on ProjectV2SingleSelectField { name } ... on ProjectV2IterationField { name } ... on ProjectV2MultiSelectField { name } } }
        }
      }
    "#
}

fn github_projects_query(after: Option<&str>) -> String {
    let cursor = after
        .map(|value| serde_json::to_string(value).unwrap_or_else(|_| "null".into()))
        .unwrap_or_else(|| "null".into());
    format!(
        r#"query {{
      viewer {{
        login
        projectsV2(first: 50, after: {cursor}) {{
          nodes {{
            id number title url
            items(first: 100) {{
              nodes {{ {item_selection} }}
              pageInfo {{ hasNextPage endCursor }}
            }}
          }}
          pageInfo {{ hasNextPage endCursor }}
        }}
      }}
    }}"#,
        cursor = cursor,
        item_selection = github_project_item_selection(),
    )
}

fn github_project_items_query(project_id: &str, after: Option<&str>) -> String {
    let project_id = serde_json::to_string(project_id).unwrap_or_else(|_| "\"\"".into());
    let cursor = after
        .map(|value| serde_json::to_string(value).unwrap_or_else(|_| "null".into()))
        .unwrap_or_else(|| "null".into());
    format!(
        r#"query {{
      node(id: {project_id}) {{
        ... on ProjectV2 {{
          items(first: 100, after: {cursor}) {{
            nodes {{ {item_selection} }}
            pageInfo {{ hasNextPage endCursor }}
          }}
        }}
      }}
    }}"#,
        project_id = project_id,
        cursor = cursor,
        item_selection = github_project_item_selection(),
    )
}

#[tauri::command]
async fn sync_github_projects(
    project_path: String,
    cactos_project_id: String,
    cactos_workspace_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<ExternalTaskRecord>, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let remote = parse_remote_project_path(&project_path)?.is_some();
    let remote_database = remote.then(|| pool(&state)).transpose()?;
    let mut project_cursor: Option<String> = None;
    let mut account = String::new();
    let mut projects = Vec::new();
    for page in 0..20 {
        let query = github_projects_query(project_cursor.as_deref());
        let query_argument = format!("query={query}");
        let output = if remote {
            let command = format!("gh api graphql -f {}", shell_quote(&query_argument));
            run_remote_command(
                remote_database.as_ref().expect("database remoto"),
                &project_path,
                &command,
            )
            .await?
        } else {
            run_gh(&project_path, &["api", "graphql", "-f", &query_argument])?
        };
        let response: GitHubProjectsResponse = parse_gh_json(&output)?;
        if let Some(errors) = response.errors.as_ref().filter(|items| !items.is_empty()) {
            return Err(AppError::Permission(format!(
                "GitHub Projects v2 recusou a consulta: {}",
                errors
                    .iter()
                    .map(|error| error.message.as_str())
                    .collect::<Vec<_>>()
                    .join("; ")
            )));
        }
        let data = response
            .data
            .ok_or_else(|| AppError::Git("GitHub Projects v2 não retornou dados".into()))?;
        if account.is_empty() {
            account = data.viewer.login;
        }
        let page_info = data.viewer.projects.page_info;
        projects.extend(data.viewer.projects.nodes);
        if !page_info.has_next_page {
            break;
        }
        project_cursor = page_info.end_cursor;
        if project_cursor.is_none() {
            return Err(AppError::Git(
                "GitHub Projects v2 informou próxima página sem cursor".into(),
            ));
        }
        if page == 19 {
            return Err(AppError::Git(
                "GitHub Projects v2 excedeu o limite de 20 páginas por sincronização".into(),
            ));
        }
    }
    if account.is_empty() {
        return Err(AppError::Git(
            "GitHub Projects v2 não informou a conta".into(),
        ));
    }
    let database = pool(&state)?;
    let connection_id = format!("github-cli:{account}");
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO task_connections (id, provider, label, account, status, scopes_json, source, last_sync_at, error, created_at, updated_at) VALUES (?, 'github', 'GitHub Projects v2', ?, 'connected', ?, 'github-cli', ?, NULL, ?, ?) ON CONFLICT(id) DO UPDATE SET account=excluded.account, status='connected', last_sync_at=excluded.last_sync_at, error=NULL, updated_at=excluded.updated_at")
        .bind(&connection_id)
        .bind(&account)
        .bind(serde_json::to_string(&["read:project"])? )
        .bind(&now)
        .bind(&now)
        .bind(&now)
        .execute(&database)
        .await?;
    let mut synced_ids = Vec::new();
    for mut project in projects {
        let mut item_cursor = project.items.page_info.end_cursor.clone();
        let mut item_has_next = project.items.page_info.has_next_page;
        for item_page in 0..20 {
            if !item_has_next {
                break;
            }
            let cursor = item_cursor.as_deref().ok_or_else(|| {
                AppError::Git("GitHub Project informou próxima página sem cursor".into())
            })?;
            let query = github_project_items_query(&project.id, Some(cursor));
            let query_argument = format!("query={query}");
            let output = if remote {
                let command = format!("gh api graphql -f {}", shell_quote(&query_argument));
                run_remote_command(
                    remote_database.as_ref().expect("database remoto"),
                    &project_path,
                    &command,
                )
                .await?
            } else {
                run_gh(&project_path, &["api", "graphql", "-f", &query_argument])?
            };
            let response: GitHubProjectItemsResponse = parse_gh_json(&output)?;
            if let Some(errors) = response.errors.as_ref().filter(|items| !items.is_empty()) {
                return Err(AppError::Permission(format!(
                    "GitHub Project recusou a página de itens: {}",
                    errors
                        .iter()
                        .map(|error| error.message.as_str())
                        .collect::<Vec<_>>()
                        .join("; ")
                )));
            }
            let items = response
                .data
                .and_then(|data| data.node)
                .ok_or_else(|| AppError::Git("GitHub Project não retornou itens".into()))?
                .items;
            item_has_next = items.page_info.has_next_page;
            item_cursor = items.page_info.end_cursor.clone();
            project.items.nodes.extend(items.nodes);
            if item_has_next && item_page == 19 {
                return Err(AppError::Git(
                    "Itens do GitHub Project excederam o limite de 20 páginas".into(),
                ));
            }
        }
        let container_id = format!("github-project:{account}:{}", project.id);
        sqlx::query("INSERT INTO task_containers (id, provider, connection_id, external_id, container_type, title, external_url, metadata_json, synced_at) VALUES (?, 'github', ?, ?, 'project', ?, ?, ?, ?) ON CONFLICT(provider, connection_id, external_id) DO UPDATE SET title=excluded.title, external_url=excluded.external_url, metadata_json=excluded.metadata_json, synced_at=excluded.synced_at")
            .bind(&container_id)
            .bind(&connection_id)
            .bind(&project.id)
            .bind(&project.title)
            .bind(&project.url)
            .bind(serde_json::json!({ "number": project.number }).to_string())
            .bind(&now)
            .execute(&database)
            .await?;
        for item in project.items.nodes {
            let Some(content) = item.content else {
                continue;
            };
            let fields = item.field_values.nodes;
            let status_value = project_field_value(&fields, &["status", "state"]);
            let priority = project_field_value(&fields, &["priority"]);
            let due_at = project_field_value(&fields, &["due", "date"]);
            let id = external_task_cache_id(
                "github-project",
                &connection_id,
                &content.id,
                &cactos_project_id,
                cactos_workspace_id.as_deref(),
            );
            let assignees = content
                .assignees
                .nodes
                .iter()
                .map(|assignee| assignee.login.clone())
                .collect::<Vec<_>>();
            let capabilities = ["read", "projects", "status", "assignees", "due-date"];
            sqlx::query("INSERT INTO external_tasks (id, provider, connection_id, external_id, external_url, container_id, cactos_project_id, cactos_workspace_id, title, description, status, priority, assignees_json, due_at, external_updated_at, synced_at, capabilities_json) VALUES (?, 'github', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET external_url=excluded.external_url, container_id=excluded.container_id, title=excluded.title, description=excluded.description, status=excluded.status, priority=excluded.priority, assignees_json=excluded.assignees_json, due_at=excluded.due_at, external_updated_at=excluded.external_updated_at, synced_at=excluded.synced_at, cactos_project_id=excluded.cactos_project_id, cactos_workspace_id=excluded.cactos_workspace_id, capabilities_json=excluded.capabilities_json")
                .bind(&id)
                .bind(&connection_id)
                .bind(content.id)
                .bind(content.url)
                .bind(&container_id)
                .bind(&cactos_project_id)
                .bind(&cactos_workspace_id)
                .bind(format!("#{} {}", content.number, content.title))
                .bind(content.body)
                .bind(task_status_from_project_field(status_value, &content.state))
                .bind(priority)
                .bind(serde_json::to_string(&assignees)?)
                .bind(due_at)
                .bind(content.updated_at)
                .bind(&now)
                .bind(serde_json::to_string(&capabilities)?)
                .execute(&database)
                .await?;
            synced_ids.push(id);
        }
    }
    let placeholders = std::iter::repeat_n("?", synced_ids.len())
        .collect::<Vec<_>>()
        .join(",");
    let query = if synced_ids.is_empty() {
        "DELETE FROM external_tasks WHERE connection_id = ? AND cactos_project_id = ? AND ((? IS NULL AND cactos_workspace_id IS NULL) OR cactos_workspace_id = ?) AND id LIKE 'github-project:%'".to_string()
    } else {
        format!("DELETE FROM external_tasks WHERE connection_id = ? AND cactos_project_id = ? AND ((? IS NULL AND cactos_workspace_id IS NULL) OR cactos_workspace_id = ?) AND id LIKE 'github-project:%' AND id NOT IN ({placeholders})")
    };
    let mut statement = sqlx::query(&query)
        .bind(&connection_id)
        .bind(&cactos_project_id)
        .bind(&cactos_workspace_id)
        .bind(&cactos_workspace_id);
    for id in &synced_ids {
        statement = statement.bind(id);
    }
    statement.execute(&database).await?;
    Ok(sqlx::query_as::<_, ExternalTaskRecord>(
        "SELECT id, provider, connection_id, external_id, external_url, container_id, cactos_project_id, cactos_workspace_id, title, description, status, priority, assignees_json, due_at, external_updated_at, synced_at, capabilities_json, list_name, labels_json, checklists_json FROM external_tasks WHERE connection_id = ? AND cactos_project_id = ? AND ((? IS NULL AND cactos_workspace_id IS NULL) OR cactos_workspace_id = ?) AND id LIKE 'github-project:%' ORDER BY external_updated_at DESC",
    )
    .bind(connection_id)
    .bind(cactos_project_id)
    .bind(&cactos_workspace_id)
    .bind(&cactos_workspace_id)
    .fetch_all(&database)
    .await?)
}

#[tauri::command]
async fn list_task_connections(
    state: State<'_, AppState>,
) -> Result<Vec<TaskConnectionRecord>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, TaskConnectionRecord>(
        "SELECT id, provider, label, account, status, scopes_json, last_sync_at, error, source FROM task_connections ORDER BY provider, label",
    )
    .fetch_all(&database)
    .await?)
}

#[tauri::command]
async fn list_task_containers(
    provider: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<TaskContainerRecord>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, TaskContainerRecord>(
        "SELECT id, provider, connection_id, external_id, container_type, title, external_url, metadata_json, synced_at FROM task_containers WHERE (? IS NULL OR provider = ?) ORDER BY provider, title LIMIT 500",
    )
    .bind(&provider)
    .bind(&provider)
    .fetch_all(&database)
    .await?)
}

#[tauri::command]
async fn list_external_tasks(
    project_id: Option<String>,
    workspace_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<ExternalTaskRecord>, AppError> {
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, ExternalTaskRecord>(
        "SELECT id, provider, connection_id, external_id, external_url, container_id, cactos_project_id, cactos_workspace_id, title, description, status, priority, assignees_json, due_at, external_updated_at, synced_at, capabilities_json, list_name, labels_json, checklists_json FROM external_tasks WHERE (? IS NULL OR cactos_project_id = ?) AND (? IS NULL OR cactos_workspace_id = ?) ORDER BY external_updated_at DESC LIMIT 500",
    )
    .bind(&project_id)
    .bind(&project_id)
    .bind(&workspace_id)
    .bind(&workspace_id)
    .fetch_all(&database)
    .await?)
}

#[tauri::command]
async fn link_external_task(
    input: LinkExternalTaskInput,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    let project_exists: Option<String> = sqlx::query_scalar("SELECT id FROM projects WHERE id = ?")
        .bind(&input.cactos_project_id)
        .fetch_optional(&database)
        .await?;
    if project_exists.is_none() {
        return Err(AppError::Git(
            "projeto Cactos não encontrado para vincular a tarefa".into(),
        ));
    }
    if let Some(workspace_id) = input.cactos_workspace_id.as_deref() {
        let workspace_exists: Option<String> =
            sqlx::query_scalar("SELECT id FROM workspaces WHERE id = ? AND project_id = ?")
                .bind(workspace_id)
                .bind(&input.cactos_project_id)
                .fetch_optional(&database)
                .await?;
        if workspace_exists.is_none() {
            return Err(AppError::Git(
                "workspace Cactos não pertence ao projeto informado".into(),
            ));
        }
    }
    let task: Option<ExternalTaskRecord> = sqlx::query_as(
        "SELECT id, provider, connection_id, external_id, external_url, container_id, cactos_project_id, cactos_workspace_id, title, description, status, priority, assignees_json, due_at, external_updated_at, synced_at, capabilities_json, list_name, labels_json, checklists_json FROM external_tasks WHERE id = ?",
    )
        .bind(&input.task_id)
        .fetch_optional(&database)
        .await?;
    let Some(task) = task else {
        return Err(AppError::Git(
            "tarefa externa não encontrada no cache local".into(),
        ));
    };
    let scoped_id = external_task_cache_id(
        &task.provider,
        &task.connection_id,
        &task.external_id,
        &input.cactos_project_id,
        input.cactos_workspace_id.as_deref(),
    );
    sqlx::query("INSERT INTO external_tasks (id, provider, connection_id, external_id, external_url, container_id, cactos_project_id, cactos_workspace_id, title, description, status, priority, assignees_json, due_at, external_updated_at, synced_at, capabilities_json, list_name, labels_json, checklists_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET external_url=excluded.external_url, container_id=excluded.container_id, cactos_project_id=excluded.cactos_project_id, cactos_workspace_id=excluded.cactos_workspace_id, title=excluded.title, description=excluded.description, status=excluded.status, priority=excluded.priority, assignees_json=excluded.assignees_json, due_at=excluded.due_at, external_updated_at=excluded.external_updated_at, synced_at=excluded.synced_at, capabilities_json=excluded.capabilities_json, list_name=excluded.list_name, labels_json=excluded.labels_json, checklists_json=excluded.checklists_json")
        .bind(&scoped_id)
        .bind(&task.provider)
        .bind(&task.connection_id)
        .bind(&task.external_id)
        .bind(&task.external_url)
        .bind(&task.container_id)
        .bind(&input.cactos_project_id)
        .bind(&input.cactos_workspace_id)
        .bind(&task.title)
        .bind(&task.description)
        .bind(&task.status)
        .bind(&task.priority)
        .bind(&task.assignees_json)
        .bind(&task.due_at)
        .bind(&task.external_updated_at)
        .bind(&task.synced_at)
        .bind(&task.capabilities_json)
        .bind(&task.list_name)
        .bind(&task.labels_json)
        .bind(&task.checklists_json)
        .execute(&database)
        .await?;
    if task.id != scoped_id && task.cactos_project_id.is_none() {
        sqlx::query("DELETE FROM external_tasks WHERE id = ?")
            .bind(task.id)
            .execute(&database)
            .await?;
    }
    Ok(())
}

#[tauri::command]
async fn upsert_external_tasks(
    tasks: Vec<ExternalTaskInput>,
    cactos_project_id: String,
    cactos_workspace_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<ExternalTaskRecord>, AppError> {
    let database = pool(&state)?;
    let now = Utc::now().to_rfc3339();
    let mut synced_by_scope: HashMap<(String, Option<String>), HashSet<String>> = HashMap::new();
    for task in tasks {
        if !matches!(
            task.provider.as_str(),
            "trello" | "notion" | "github" | "jira" | "linear"
        ) {
            return Err(AppError::Git("provedor de tarefa externa inválido".into()));
        }
        let source = if task.connection_id.starts_with("github-cli:") {
            "github-cli"
        } else {
            "oauth"
        };
        let connection_label = if source == "github-cli" {
            "GitHub CLI".to_string()
        } else {
            format!("{} (OAuth)", task.provider)
        };
        sqlx::query("INSERT INTO task_connections (id, provider, label, account, status, scopes_json, source, last_sync_at, error, created_at, updated_at) VALUES (?, ?, ?, NULL, 'connected', '[]', ?, ?, NULL, ?, ?) ON CONFLICT(id) DO UPDATE SET status='connected', last_sync_at=excluded.last_sync_at, error=NULL, updated_at=excluded.updated_at")
            .bind(&task.connection_id)
            .bind(&task.provider)
            .bind(connection_label)
            .bind(source)
            .bind(&now)
            .bind(&now)
            .bind(&now)
            .execute(&database)
            .await?;
        let id = external_task_cache_id(
            &task.provider,
            &task.connection_id,
            &task.external_id,
            &cactos_project_id,
            cactos_workspace_id.as_deref(),
        );
        synced_by_scope
            .entry((task.connection_id.clone(), task.container_id.clone()))
            .or_default()
            .insert(id.clone());
        sqlx::query("INSERT INTO external_tasks (id, provider, connection_id, external_id, external_url, container_id, cactos_project_id, cactos_workspace_id, title, description, status, priority, assignees_json, due_at, external_updated_at, synced_at, capabilities_json, list_name, labels_json, checklists_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET external_url=excluded.external_url, container_id=excluded.container_id, cactos_project_id=excluded.cactos_project_id, cactos_workspace_id=excluded.cactos_workspace_id, title=excluded.title, description=excluded.description, status=excluded.status, priority=excluded.priority, assignees_json=excluded.assignees_json, due_at=excluded.due_at, external_updated_at=excluded.external_updated_at, synced_at=excluded.synced_at, capabilities_json=excluded.capabilities_json, list_name=excluded.list_name, labels_json=excluded.labels_json, checklists_json=excluded.checklists_json")
            .bind(&id)
            .bind(&task.provider)
            .bind(&task.connection_id)
            .bind(&task.external_id)
            .bind(task.external_url)
            .bind(task.container_id)
            .bind(&cactos_project_id)
            .bind(&cactos_workspace_id)
            .bind(task.title)
            .bind(task.description)
            .bind(task.status)
            .bind(task.priority)
            .bind(serde_json::to_string(&task.assignees)?)
            .bind(task.due_at)
            .bind(task.updated_at)
            .bind(&now)
            .bind(serde_json::to_string(&task.capabilities)?)
            .bind(task.list_name)
            .bind(serde_json::to_string(&task.labels)?)
            .bind(serde_json::to_string(&task.checklists)?)
            .execute(&database)
            .await?;
    }
    for ((connection_id, container_id), synced_ids) in synced_by_scope {
        let placeholders = std::iter::repeat_n("?", synced_ids.len())
            .collect::<Vec<_>>()
            .join(",");
        let query = format!(
            "DELETE FROM external_tasks WHERE connection_id = ? AND cactos_project_id = ? AND ((? IS NULL AND cactos_workspace_id IS NULL) OR cactos_workspace_id = ?) AND ((? IS NULL AND container_id IS NULL) OR container_id = ?) AND id NOT IN ({placeholders})"
        );
        let mut statement = sqlx::query(&query)
            .bind(&connection_id)
            .bind(&cactos_project_id)
            .bind(&cactos_workspace_id)
            .bind(&cactos_workspace_id)
            .bind(&container_id)
            .bind(&container_id);
        for id in synced_ids {
            statement = statement.bind(id);
        }
        statement.execute(&database).await?;
    }
    Ok(sqlx::query_as::<_, ExternalTaskRecord>(
        "SELECT id, provider, connection_id, external_id, external_url, container_id, cactos_project_id, cactos_workspace_id, title, description, status, priority, assignees_json, due_at, external_updated_at, synced_at, capabilities_json, list_name, labels_json, checklists_json FROM external_tasks WHERE cactos_project_id = ? AND (? IS NULL OR cactos_workspace_id = ?) ORDER BY external_updated_at DESC LIMIT 500",
    )
    .bind(cactos_project_id)
    .bind(&cactos_workspace_id)
    .bind(&cactos_workspace_id)
    .fetch_all(&database)
    .await?)
}

#[tauri::command]
async fn disconnect_task_connection(
    connection_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    let result = sqlx::query("DELETE FROM task_connections WHERE id = ?")
        .bind(connection_id)
        .execute(&database)
        .await?;
    if result.rows_affected() != 1 {
        return Err(AppError::Git("conexão do Task Hub não encontrada".into()));
    }
    Ok(())
}

#[tauri::command]
async fn sync_github_issues(
    project_path: String,
    cactos_project_id: String,
    cactos_workspace_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<ExternalTaskRecord>, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let account = run_gh(&project_path, &["api", "user", "--jq", ".login"])?
        .trim()
        .to_string();
    if account.is_empty() {
        return Err(AppError::Git(
            "GitHub CLI não retornou uma conta autenticada".into(),
        ));
    }
    let repository = run_gh(
        &project_path,
        &[
            "repo",
            "view",
            "--json",
            "nameWithOwner",
            "--jq",
            ".nameWithOwner",
        ],
    )?
    .trim()
    .to_string();
    if repository.is_empty() || repository.chars().any(|character| character.is_control()) {
        return Err(AppError::Git(
            "não foi possível identificar o repositório GitHub".into(),
        ));
    }
    let mut payload = Vec::new();
    for page in 1..=GITHUB_REST_MAX_PAGES {
        let endpoint = github_issues_endpoint(&repository, page);
        let output = run_gh(
            &project_path,
            &[
                "api",
                endpoint.as_str(),
                "--header",
                "Accept: application/vnd.github+json",
            ],
        )?;
        let current: Vec<GitHubIssuePayload> = parse_gh_json(&output)?;
        let page_is_short = current.len() < GITHUB_REST_PAGE_SIZE;
        payload.extend(current);
        if page_is_short {
            break;
        }
        if page == GITHUB_REST_MAX_PAGES {
            return Err(AppError::Git(format!(
                "a sincronização de Issues atingiu o limite seguro de {GITHUB_REST_MAX_PAGES} páginas; refine o repositório ou sincronize novamente"
            )));
        }
    }
    let database = pool(&state)?;
    let connection_id = format!("github-cli:{account}");
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO task_connections (id, provider, label, account, status, scopes_json, source, last_sync_at, error, created_at, updated_at) VALUES (?, 'github', ?, ?, 'connected', ?, 'github-cli', ?, NULL, ?, ?) ON CONFLICT(id) DO UPDATE SET account=excluded.account, status='connected', last_sync_at=excluded.last_sync_at, error=NULL, updated_at=excluded.updated_at")
        .bind(&connection_id)
        .bind(format!("GitHub · {repository}"))
        .bind(&account)
        .bind(serde_json::to_string(&["issues:read"])? )
        .bind(&now)
        .bind(&now)
        .bind(&now)
        .execute(&database)
        .await?;
    let repository_container_id = format!("github-repository:{account}:{repository}");
    sqlx::query("INSERT INTO task_containers (id, provider, connection_id, external_id, container_type, title, external_url, metadata_json, synced_at) VALUES (?, 'github', ?, ?, 'repository', ?, ?, ?, ?) ON CONFLICT(provider, connection_id, external_id) DO UPDATE SET title=excluded.title, external_url=excluded.external_url, metadata_json=excluded.metadata_json, synced_at=excluded.synced_at")
        .bind(&repository_container_id)
        .bind(&connection_id)
        .bind(&repository)
        .bind(&repository)
        .bind(format!("https://github.com/{repository}"))
        .bind(serde_json::json!({ "fullName": repository }).to_string())
        .bind(&now)
        .execute(&database)
        .await?;
    let mut seen = Vec::new();
    for issue in payload
        .into_iter()
        .filter(|issue| issue.pull_request.is_none())
    {
        let id = external_task_cache_id(
            &format!("github:{repository}"),
            &connection_id,
            &issue.number.to_string(),
            &cactos_project_id,
            cactos_workspace_id.as_deref(),
        );
        let capabilities = [
            "read",
            "write",
            "comments",
            "status",
            "assignees",
            "due-date",
            "projects",
        ];
        let assignees = issue
            .assignees
            .iter()
            .map(|item| item.login.clone())
            .collect::<Vec<_>>();
        let priority = issue.labels.iter().find_map(|label| {
            let value = label.name.to_ascii_lowercase();
            if value.contains("priority") {
                Some(label.name.clone())
            } else {
                None
            }
        });
        let due_at = issue.milestone.and_then(|item| item.due_on);
        sqlx::query("INSERT INTO external_tasks (id, provider, connection_id, external_id, external_url, container_id, cactos_project_id, cactos_workspace_id, title, description, status, priority, assignees_json, due_at, external_updated_at, synced_at, capabilities_json) VALUES (?, 'github', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET external_url=excluded.external_url, container_id=excluded.container_id, title=excluded.title, description=excluded.description, status=excluded.status, priority=excluded.priority, assignees_json=excluded.assignees_json, due_at=excluded.due_at, external_updated_at=excluded.external_updated_at, synced_at=excluded.synced_at, cactos_project_id=excluded.cactos_project_id, cactos_workspace_id=excluded.cactos_workspace_id, capabilities_json=excluded.capabilities_json")
            .bind(&id)
            .bind(&connection_id)
            .bind(issue.number.to_string())
            .bind(issue.html_url)
            .bind(&repository_container_id)
            .bind(&cactos_project_id)
            .bind(&cactos_workspace_id)
            .bind(issue.title)
            .bind(issue.body)
            .bind(task_status_from_github(&issue.state))
            .bind(priority)
            .bind(serde_json::to_string(&assignees)?)
            .bind(due_at)
            .bind(issue.updated_at)
            .bind(&now)
            .bind(serde_json::to_string(&capabilities)?)
            .execute(&database)
            .await?;
        seen.push(id);
    }
    let placeholders = std::iter::repeat_n("?", seen.len())
        .collect::<Vec<_>>()
        .join(",");
    let query = if seen.is_empty() {
        "DELETE FROM external_tasks WHERE connection_id = ? AND cactos_project_id = ? AND ((? IS NULL AND cactos_workspace_id IS NULL) OR cactos_workspace_id = ?) AND container_id = ?".to_string()
    } else {
        format!("DELETE FROM external_tasks WHERE connection_id = ? AND cactos_project_id = ? AND ((? IS NULL AND cactos_workspace_id IS NULL) OR cactos_workspace_id = ?) AND container_id = ? AND id NOT IN ({placeholders})")
    };
    let mut statement = sqlx::query(&query)
        .bind(&connection_id)
        .bind(&cactos_project_id)
        .bind(&cactos_workspace_id)
        .bind(&cactos_workspace_id)
        .bind(&repository_container_id);
    for id in &seen {
        statement = statement.bind(id);
    }
    statement.execute(&database).await?;
    Ok(sqlx::query_as::<_, ExternalTaskRecord>(
        "SELECT id, provider, connection_id, external_id, external_url, container_id, cactos_project_id, cactos_workspace_id, title, description, status, priority, assignees_json, due_at, external_updated_at, synced_at, capabilities_json, list_name, labels_json, checklists_json FROM external_tasks WHERE connection_id = ? AND cactos_project_id = ? AND ((? IS NULL AND cactos_workspace_id IS NULL) OR cactos_workspace_id = ?) AND container_id = ? ORDER BY external_updated_at DESC",
    )
    .bind(connection_id)
    .bind(cactos_project_id)
    .bind(&cactos_workspace_id)
    .bind(&cactos_workspace_id)
    .bind(repository_container_id)
    .fetch_all(&database)
    .await?)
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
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
    let nul_terminated = output.as_bytes().contains(&0);
    let mut records = if nul_terminated {
        output.split('\0').collect::<Vec<_>>()
    } else {
        output.lines().collect::<Vec<_>>()
    }
    .into_iter();
    let first = records.next().unwrap_or("## HEAD");
    let (header, first_change) = if let Some(header) = first.strip_prefix("## ") {
        (header, None)
    } else {
        ("HEAD", Some(first))
    };
    let branch_header = header.strip_prefix("No commits yet on ").unwrap_or(header);
    let branch = branch_header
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
    let mut entries = first_change.into_iter().chain(records);
    let mut changes = Vec::new();
    while let Some(record) = entries.next() {
        let bytes = record.as_bytes();
        if bytes.len() < 4 || bytes[2] != b' ' {
            continue;
        }
        let index_status = String::from_utf8_lossy(&bytes[0..1]).into_owned();
        let worktree_status = String::from_utf8_lossy(&bytes[1..2]).into_owned();
        let conflicted = index_status == "U"
            || worktree_status == "U"
            || (index_status == "A" && worktree_status == "A")
            || (index_status == "D" && worktree_status == "D");
        let raw_path = &bytes[3..];
        let path = if nul_terminated {
            String::from_utf8_lossy(raw_path).into_owned()
        } else {
            String::from_utf8_lossy(raw_path).trim().to_string()
        };
        changes.push(GitChange {
            path,
            index_status,
            worktree_status,
            conflicted,
        });
        // Em porcelain -z, rename/copy emite o caminho de destino no registro
        // atual e o caminho de origem no próximo registro NUL.
        if nul_terminated && (bytes[0] == b'R' || bytes[0] == b'C') {
            let _ = entries.next();
        }
    }
    GitStatus {
        branch,
        upstream,
        ahead,
        behind,
        changes,
    }
}

#[tauri::command]
async fn git_status(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<GitStatus, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    let output = run_git(&project_path, &["status", "--porcelain=v1", "-z", "-b"])?;
    Ok(parse_git_status(&output))
}

#[tauri::command]
async fn git_branches(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<GitBranch>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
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

#[tauri::command]
async fn git_create_branch(
    project_path: String,
    branch: String,
    base_ref: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let branch = validate_git_branch(&branch)?;
    let base_ref = base_ref
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(validate_git_branch)
        .transpose()?;
    if let Some(base) = base_ref.as_ref() {
        let commit_ref = format!("{base}^{{commit}}");
        run_git(
            &project_path,
            &["rev-parse", "--verify", "--quiet", commit_ref.as_str()],
        )
        .map_err(|_| AppError::Git("a branch base informada não existe".into()))?;
    }
    let output = match base_ref.as_ref() {
        Some(base) => run_git(&project_path, &["switch", "-c", branch, base])?,
        None => run_git(&project_path, &["switch", "-c", branch])?,
    };
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "git.branch.create",
        branch,
        serde_json::json!({ "base": base_ref }),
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let status = parse_git_status(&run_git(
        &project_path,
        &["status", "--porcelain=v1", "-z", "-b"],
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
    crate::tenancy::require_project_access_sensitive(
        &crate::pool(&state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    let status = parse_git_status(&run_git(
        &project_path,
        &["status", "--porcelain=v1", "-z", "-b"],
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
async fn git_remote_url(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Option<String>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    // Projeto sem Git ou sem origin não é erro: a interface mostra o fallback de avatar.
    Ok(run_git(&project_path, &["remote", "get-url", "origin"])
        .ok()
        .map(|output| output.trim().to_string())
        .filter(|url| !url.is_empty()))
}

#[tauri::command]
async fn git_worktrees(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<GitWorktree>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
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
async fn git_history(
    project_path: String,
    limit: u16,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<GitCommit>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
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

/// Valida a referência base de um novo worktree: nome seguro e commit existente no repositório.
fn resolve_worktree_base(
    project_path: &str,
    base_ref: Option<&str>,
) -> Result<Option<String>, AppError> {
    let Some(value) = base_ref.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let value = validate_git_branch(value)?.to_string();
    let commit_ref = format!("{value}^{{commit}}");
    run_git(
        project_path,
        &["rev-parse", "--verify", "--quiet", commit_ref.as_str()],
    )
    .map_err(|_| AppError::Git("a branch base informada não existe".into()))?;
    Ok(Some(value))
}

#[tauri::command]
async fn git_create_worktree(
    project_path: String,
    path: String,
    branch: String,
    base_ref: Option<String>,
    state: State<'_, AppState>,
) -> Result<GitWorktree, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let branch = validate_git_branch(&branch)?;
    let base_ref = resolve_worktree_base(&project_path, base_ref.as_deref())?;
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
        match base_ref.as_deref() {
            Some(base) => run_git(
                &project_path,
                &[
                    "worktree",
                    "add",
                    "-b",
                    branch,
                    target_string.as_str(),
                    base,
                ],
            )?,
            None => run_git(
                &project_path,
                &["worktree", "add", "-b", branch, target_string.as_str()],
            )?,
        };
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
async fn git_diff(
    project_path: String,
    staged: bool,
    __tenancy_state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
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

fn unstage_git_path(project_path: &str, path: &str) -> Result<(), AppError> {
    let has_head = run_git(project_path, &["rev-parse", "--verify", "HEAD"]).is_ok();
    if has_head {
        run_git(project_path, &["restore", "--staged", "--", path])?;
    } else {
        // Em um repositório recém-inicializado, `git restore --staged` falha
        // porque ainda não existe HEAD. Remova somente a entrada do índice;
        // `--cached` preserva o arquivo de trabalho.
        run_git(project_path, &["rm", "--cached", "--", path])?;
    }
    Ok(())
}

#[tauri::command]
async fn git_show_file(
    project_path: String,
    path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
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
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let path = path.trim();
    if path.is_empty() {
        return Err(AppError::Git(
            "o caminho do arquivo não pode ser vazio".into(),
        ));
    }
    unstage_git_path(&project_path, path)?;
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

/// Amend só é permitido enquanto o último commit ainda não foi enviado ao remoto.
fn ensure_amend_allowed(project_path: &str) -> Result<(), AppError> {
    if run_git(project_path, &["rev-parse", "--verify", "HEAD"]).is_err() {
        return Err(AppError::Git("não há commit anterior para alterar".into()));
    }
    let status = parse_git_status(&run_git(
        project_path,
        &["status", "--porcelain=v1", "-z", "-b"],
    )?);
    if status.upstream.is_some() && status.ahead == 0 {
        return Err(AppError::Git(
            "o último commit já foi enviado ao remoto; alterá-lo reescreveria histórico publicado"
                .into(),
        ));
    }
    Ok(())
}

#[tauri::command]
async fn git_commit(
    project_path: String,
    message: String,
    amend: Option<bool>,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    let message = message.trim();
    if message.is_empty() {
        return Err(AppError::Git(
            "a mensagem do commit não pode ser vazia".into(),
        ));
    }
    let amend = amend.unwrap_or(false);
    if amend {
        ensure_amend_allowed(&project_path)?;
    }
    let output = if amend {
        run_git(&project_path, &["commit", "--amend", "-m", message])?
    } else {
        run_git(&project_path, &["commit", "-m", message])?
    };
    let database = pool(&state)?;
    audit_user_operation(
        &database,
        &project_path,
        "git.commit",
        "repository",
        serde_json::json!({ "message_length": message.len(), "amend": amend }),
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
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<SearchResult>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    let root = project_root(&project_path)?;
    let query = query.trim();
    if query.is_empty() || query.len() > 200 {
        return Ok(Vec::new());
    }
    let mut results = Vec::new();
    search_directory(&root, &root, query, &mut results)?;
    Ok(results)
}

const MAX_PANEL_DATA_BYTES: usize = 512 * 1024;
const MAX_PANELS_PER_BATCH: usize = 500;
const MAX_LAYOUT_BYTES: usize = 64 * 1024;

fn validate_panel(panel: &WorkspacePanelInput) -> Result<String, AppError> {
    let finite = [panel.x, panel.y, panel.width, panel.height]
        .iter()
        .all(|value| value.is_finite() && value.abs() <= 1_000_000.0);
    if !finite || panel.width < 0.0 || panel.height < 0.0 {
        return Err(AppError::Permission(
            "Posição ou tamanho de painel inválido.".into(),
        ));
    }
    if panel.id.is_empty()
        || panel.id.len() > 128
        || panel.kind.is_empty()
        || panel.kind.len() > 40
        || panel.title.chars().count() > 200
    {
        return Err(AppError::Permission(
            "Identificação de painel inválida.".into(),
        ));
    }
    let data = serde_json::to_string(&panel.data)?;
    if data.len() > MAX_PANEL_DATA_BYTES {
        return Err(AppError::Permission("O conteúdo do painel excede 512 KiB; use uma referência a arquivo em vez de embutir dados.".into()));
    }
    Ok(data)
}

/// Grava vários painéis de forma atômica (tudo ou nada): organizar, desfazer e mover em lote.
async fn save_panels_in(
    database: &SqlitePool,
    panels: &[WorkspacePanelInput],
) -> Result<(), AppError> {
    if panels.len() > MAX_PANELS_PER_BATCH {
        return Err(AppError::Permission(
            "Lote de painéis grande demais.".into(),
        ));
    }
    let validated = panels
        .iter()
        .map(|panel| validate_panel(panel).map(|data| (panel, data)))
        .collect::<Result<Vec<_>, _>>()?;
    let now = Utc::now().to_rfc3339();
    let mut transaction = database.begin().await?;
    for (panel, data) in validated {
        sqlx::query("INSERT INTO workspace_panels (id, workspace_id, kind, title, x, y, width, height, data, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, x=excluded.x, y=excluded.y, width=excluded.width, height=excluded.height, data=excluded.data, updated_at=excluded.updated_at")
            .bind(&panel.id).bind(&panel.workspace_id).bind(&panel.kind).bind(&panel.title).bind(panel.x).bind(panel.y).bind(panel.width).bind(panel.height).bind(data).bind(&now)
            .execute(&mut *transaction).await?;
    }
    transaction.commit().await?;
    Ok(())
}

#[tauri::command]
async fn save_workspace_panel(
    panel: WorkspacePanelInput,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    save_panels_in(&pool(&state)?, &[panel]).await
}

#[tauri::command]
async fn save_workspace_panels(
    panels: Vec<WorkspacePanelInput>,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    save_panels_in(&pool(&state)?, &panels).await
}

/// Guarda o layout do canvas (viewport, preferências de grade) como JSON versionado.
async fn save_layout_in(
    database: &SqlitePool,
    workspace_id: &str,
    layout: &str,
) -> Result<(), AppError> {
    if layout.len() > MAX_LAYOUT_BYTES {
        return Err(AppError::Permission(
            "Layout do canvas grande demais.".into(),
        ));
    }
    serde_json::from_str::<serde_json::Value>(layout)
        .map_err(|_| AppError::Permission("Layout do canvas não é um JSON válido.".into()))?;
    let result = sqlx::query("UPDATE workspaces SET layout = ?, updated_at = ? WHERE id = ?")
        .bind(layout)
        .bind(Utc::now().to_rfc3339())
        .bind(workspace_id)
        .execute(database)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::Permission("Canvas não encontrado.".into()));
    }
    Ok(())
}

#[tauri::command]
async fn save_workspace_layout(
    workspace_id: String,
    layout: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    save_layout_in(&pool(&state)?, &workspace_id, &layout).await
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

fn validate_ssh_text(value: &str, field: &str, max_length: usize) -> Result<String, AppError> {
    let value = value.trim();
    if value.is_empty()
        || value.len() > max_length
        || value
            .chars()
            .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(AppError::Permission(format!("{field} SSH inválido")));
    }
    Ok(value.to_string())
}

fn validate_ssh_port(port: i64) -> Result<i64, AppError> {
    if !(1..=65_535).contains(&port) {
        return Err(AppError::Permission("porta SSH inválida".into()));
    }
    Ok(port)
}

fn validate_identity_file(path: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(path) = path.map(str::trim).filter(|path| !path.is_empty()) else {
        return Ok(None);
    };
    let path = if path == "~" {
        vscode_home_directory().unwrap_or_else(|| PathBuf::from(path))
    } else if let Some(relative_to_home) = path.strip_prefix("~/") {
        vscode_home_directory()
            .map(|home| home.join(relative_to_home))
            .unwrap_or_else(|| PathBuf::from(path))
    } else {
        PathBuf::from(path)
    };
    if !path.is_absolute() || !path.is_file() {
        return Err(AppError::Permission(
            "o arquivo de identidade SSH precisa ser um arquivo absoluto existente".into(),
        ));
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

fn ssh_base_args(connection: &SshConnectionRecord) -> Vec<String> {
    let mut args = vec![
        "-o".into(),
        "BatchMode=yes".into(),
        "-o".into(),
        "ConnectTimeout=8".into(),
        "-o".into(),
        "RequestTTY=no".into(),
        "-o".into(),
        "StrictHostKeyChecking=yes".into(),
        "-p".into(),
        connection.port.to_string(),
    ];
    if connection.forward_agent != 0 {
        args.extend(["-A".into()]);
    }
    if let Some(identity_file) = &connection.identity_file {
        args.extend(["-i".into(), identity_file.clone()]);
    }
    // Impede que um destino iniciado por `-` seja interpretado como opção SSH.
    args.push("--".into());
    args.push(format!("{}@{}", connection.username, connection.host));
    args
}

fn ssh_terminal_args(connection: &SshConnectionRecord) -> Vec<String> {
    let mut args = ssh_base_args(connection);
    if let Some(request_tty) = args
        .iter_mut()
        .find(|argument| *argument == "RequestTTY=no")
    {
        *request_tty = "RequestTTY=force".into();
    }
    args.insert(0, "-tt".into());
    args
}

fn ssh_command_args(connection: &SshConnectionRecord) -> Vec<String> {
    let mut args = ssh_base_args(connection);
    args.push("true".into());
    args
}

async fn load_ssh_connection(
    database: &SqlitePool,
    connection_id: &str,
) -> Result<SshConnectionRecord, AppError> {
    tenancy::require_connection_access(database, connection_id, "DEVELOPER", None).await?;
    sqlx::query_as::<_, SshConnectionRecord>("SELECT id, name, host, port, username, identity_file, forward_agent, created_at, updated_at FROM ssh_connections WHERE id = ?")
        .bind(connection_id)
        .fetch_optional(database)
        .await?
        .ok_or_else(|| AppError::Permission("conexão SSH não encontrada".into()))
}

async fn load_ssh_connection_for_project(
    database: &SqlitePool,
    connection_id: &str,
    project_path: &str,
) -> Result<SshConnectionRecord, AppError> {
    tenancy::require_connection_access(database, connection_id, "DEVELOPER", Some(project_path))
        .await?;
    load_ssh_connection(database, connection_id).await
}

async fn run_remote_command(
    database: &SqlitePool,
    project_path: &str,
    command: &str,
) -> Result<String, AppError> {
    let Some((connection_id, remote_root)) = parse_remote_project_path(project_path)? else {
        return Err(AppError::InvalidProjectPath(project_path.to_string()));
    };
    let connection =
        load_ssh_connection_for_project(database, &connection_id, project_path).await?;
    let remote_command = format!("cd {} && {command}", shell_quote(&remote_root));
    run_ssh_command(database, &connection, &remote_command).await
}

async fn run_ssh_command(
    _database: &SqlitePool,
    connection: &SshConnectionRecord,
    command: &str,
) -> Result<String, AppError> {
    let mut process = Command::new("ssh");
    process
        .args(ssh_base_args(connection))
        .arg(command)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let child = process.spawn()?;
    let output = wait_for_child_output(child, Duration::from_secs(120))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr)
            .trim()
            .chars()
            .take(800)
            .collect::<String>();
        return Err(AppError::Permission(if detail.is_empty() {
            "o comando remoto falhou sem mensagem do host SSH".into()
        } else {
            detail
        }));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn wait_for_child_output(mut child: Child, timeout: Duration) -> Result<Output, AppError> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait()? {
            Some(_) => return Ok(child.wait_with_output()?),
            None if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(AppError::Permission(
                    "o subprocesso excedeu o tempo máximo de execução".into(),
                ));
            }
            None => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}

fn run_command_output(command: &mut Command, timeout: Duration) -> Result<Output, AppError> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let child = command.spawn()?;
    wait_for_child_output(child, timeout)
}

async fn run_remote_file_write(
    database: &SqlitePool,
    project_path: &str,
    remote_file: &str,
    path_guard: &str,
    content: &str,
) -> Result<(), AppError> {
    let Some((connection_id, _)) = parse_remote_project_path(project_path)? else {
        return Err(AppError::InvalidProjectPath(project_path.to_string()));
    };
    let connection =
        load_ssh_connection_for_project(database, &connection_id, project_path).await?;
    let mut child = Command::new("ssh")
        .args(ssh_base_args(&connection))
        .arg(format!(
            "{path_guard} && cat > {}",
            shell_quote(remote_file)
        ))
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()?;
    child
        .stdin
        .take()
        .ok_or_else(|| AppError::Terminal("não foi possível abrir stdin do SSH".into()))?
        .write_all(content.as_bytes())?;
    let output = wait_for_child_output(child, Duration::from_secs(120))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr)
            .trim()
            .chars()
            .take(800)
            .collect::<String>();
        return Err(AppError::Permission(if detail.is_empty() {
            "não foi possível gravar o arquivo no host remoto".into()
        } else {
            detail
        }));
    }
    Ok(())
}

#[tauri::command]
async fn list_ssh_connections(
    state: State<'_, AppState>,
) -> Result<Vec<SshConnectionRecord>, AppError> {
    let database = pool(&state)?;
    let tenant_id = tenancy::active_id(&database).await?;
    Ok(sqlx::query_as::<_, SshConnectionRecord>("SELECT id, name, host, port, username, identity_file, forward_agent, created_at, updated_at FROM ssh_connections WHERE tenant_id = ? ORDER BY updated_at DESC")
        .bind(tenant_id)
        .fetch_all(&database)
        .await?)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SshDirectoryListing {
    path: String,
    directories: Vec<String>,
}

fn ssh_directory_list_command(path: &str) -> Result<String, AppError> {
    let path = path.trim();
    if !path.is_empty()
        && (!path.starts_with('/') || path.len() > 4096 || path.chars().any(char::is_control))
    {
        return Err(AppError::InvalidProjectPath(
            "o diretório SSH precisa ter um caminho absoluto válido".into(),
        ));
    }
    let change_directory = if path.is_empty() {
        "cd".to_string()
    } else {
        format!("cd {}", shell_quote(path))
    };
    Ok(format!(
        "{change_directory} 2>/dev/null || exit 2; physical=$(pwd -P) || exit 2; printf '%s\\0' \"$physical\"; for item in ./* ./.[!.]* ./..?*; do [ -d \"$item\" ] || continue; name=\"${{item##*/}}\"; printf '%s\\0' \"$name\"; done"
    ))
}

#[tauri::command]
async fn list_ssh_directories(
    connection_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<SshDirectoryListing, AppError> {
    let database = pool(&state)?;
    let connection = load_ssh_connection(&database, &connection_id).await?;
    let output =
        run_ssh_command(&database, &connection, &ssh_directory_list_command(&path)?).await?;
    let mut items = output.split('\0');
    let canonical_path = items.next().unwrap_or("");
    if !canonical_path.starts_with('/') || canonical_path.chars().any(char::is_control) {
        return Err(AppError::InvalidProjectPath(
            "o host SSH não retornou um diretório absoluto".into(),
        ));
    }
    let mut directories = items
        .filter(|name| {
            !name.is_empty() && *name != "." && *name != ".." && !name.chars().any(char::is_control)
        })
        .map(str::to_string)
        .collect::<Vec<_>>();
    directories.sort_by_key(|name| name.to_lowercase());
    Ok(SshDirectoryListing {
        path: canonical_path.to_string(),
        directories,
    })
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct SshConfigHost {
    alias: String,
    host: String,
    username: Option<String>,
    port: Option<i64>,
}

#[derive(Default)]
struct SshConfigBlock {
    aliases: Vec<String>,
    host: Option<String>,
    username: Option<String>,
    port: Option<i64>,
}

fn parse_ssh_config_hosts(content: &str) -> Vec<SshConfigHost> {
    let mut blocks = Vec::new();
    let mut block = SshConfigBlock::default();
    for line in content.lines() {
        let line = line.split('#').next().unwrap_or("").trim();
        let Some((key, value)) =
            line.split_once(|character: char| character.is_whitespace() || character == '=')
        else {
            continue;
        };
        let value = value.trim().trim_start_matches('=').trim();
        let first = value
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim_matches('"');
        match key.to_ascii_lowercase().as_str() {
            "host" => {
                blocks.push(block);
                block = SshConfigBlock {
                    aliases: value
                        .split_whitespace()
                        .map(|alias| alias.trim_matches('"').to_string())
                        .filter(|alias| {
                            !alias.is_empty()
                                && !alias
                                    .chars()
                                    .any(|character| matches!(character, '*' | '?' | '!'))
                        })
                        .collect(),
                    ..Default::default()
                };
            }
            "match" => {
                blocks.push(block);
                block = SshConfigBlock::default();
            }
            "hostname"
                if !block.aliases.is_empty() && block.host.is_none() && !first.is_empty() =>
            {
                block.host = Some(first.to_string())
            }
            "user"
                if !block.aliases.is_empty() && block.username.is_none() && !first.is_empty() =>
            {
                block.username = Some(first.to_string())
            }
            "port" if !block.aliases.is_empty() && block.port.is_none() => {
                block.port = first
                    .parse::<i64>()
                    .ok()
                    .filter(|port| (1..=65_535).contains(port))
            }
            _ => {}
        }
    }
    blocks.push(block);
    let mut seen = HashSet::new();
    blocks
        .into_iter()
        .flat_map(|block| {
            let SshConfigBlock {
                aliases,
                host,
                username,
                port,
            } = block;
            aliases.into_iter().map(move |alias| SshConfigHost {
                host: host
                    .as_deref()
                    .filter(|value| !value.contains('%'))
                    .unwrap_or(&alias)
                    .to_string(),
                alias,
                username: username.clone(),
                port,
            })
        })
        .filter(|host| seen.insert(host.alias.clone()))
        .collect()
}

#[tauri::command]
async fn list_ssh_config_hosts() -> Result<Vec<SshConfigHost>, AppError> {
    let Some(home) = vscode_home_directory() else {
        return Ok(Vec::new());
    };
    let path = home.join(".ssh/config");
    if !path.exists() {
        return Ok(Vec::new());
    }
    if fs::metadata(&path)?.len() > 1_048_576 {
        return Err(AppError::Permission(
            "arquivo ~/.ssh/config é grande demais para importar".into(),
        ));
    }
    Ok(parse_ssh_config_hosts(&fs::read_to_string(path)?))
}

#[tauri::command]
async fn save_ssh_connection(
    input: SshConnectionInput,
    state: State<'_, AppState>,
) -> Result<SshConnectionRecord, AppError> {
    let database = pool(&state)?;
    let id = input
        .id
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let name = validate_ssh_text(&input.name, "nome", 120)?;
    let host = validate_ssh_text(&input.host, "host", 253)?;
    let username = validate_ssh_text(&input.username, "usuário", 128)?;
    let port = validate_ssh_port(input.port.unwrap_or(22))?;
    let identity_file = validate_identity_file(input.identity_file.as_deref())?;
    let now = Utc::now().to_rfc3339();
    let tenant = tenancy::active_for_create(&database).await?;
    // O upsert só atualiza linha do MESMO Workspace: um id de outro Workspace não é sobrescrito.
    let saved = sqlx::query("INSERT INTO ssh_connections (id, name, host, port, username, identity_file, forward_agent, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, host=excluded.host, port=excluded.port, username=excluded.username, identity_file=excluded.identity_file, forward_agent=excluded.forward_agent, updated_at=excluded.updated_at WHERE ssh_connections.tenant_id = excluded.tenant_id")
        .bind(&id).bind(name).bind(host).bind(port).bind(username).bind(identity_file).bind(input.forward_agent.unwrap_or(false) as i64).bind(&now).bind(&now).bind(&tenant.id).execute(&database).await?;
    if saved.rows_affected() == 0 {
        return Err(AppError::Permission(
            "conexão pertence a outro Workspace".into(),
        ));
    }
    Ok(sqlx::query_as::<_, SshConnectionRecord>("SELECT id, name, host, port, username, identity_file, forward_agent, created_at, updated_at FROM ssh_connections WHERE id = ?")
        .bind(id).fetch_one(&database).await?)
}

#[tauri::command]
async fn delete_ssh_connection(
    connection_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let database = pool(&state)?;
    let tenant = tenancy::active_for_create(&database).await?;
    sqlx::query("DELETE FROM ssh_connections WHERE id = ? AND tenant_id = ?")
        .bind(connection_id)
        .bind(tenant.id)
        .execute(&database)
        .await?;
    Ok(())
}

#[tauri::command]
async fn test_ssh_connection(
    connection_id: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let database = pool(&state)?;
    let connection = load_ssh_connection(&database, &connection_id).await?;
    let mut process = Command::new("ssh");
    process
        .args(ssh_command_args(&connection))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let child = process.spawn()?;
    let output = wait_for_child_output(child, Duration::from_secs(10))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr)
            .trim()
            .chars()
            .take(500)
            .collect::<String>();
        return Err(AppError::Permission(if detail.is_empty() {
            "não foi possível conectar via SSH em modo não interativo".into()
        } else {
            detail
        }));
    }
    Ok(format!(
        "Conexão SSH validada para {}@{}:{}",
        connection.username, connection.host, connection.port
    ))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowInput {
    pub id: Option<String>,
    pub project_path: String,
    pub workspace_id: String,
    pub name: String,
    pub mode: String,
    pub max_attempts: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowNodeInput {
    pub id: Option<String>,
    pub workflow_id: String,
    pub kind: String,
    pub title: String,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub role: Option<String>,
    pub prompt: String,
    pub context_json: String,
    pub permissions_json: String,
    pub success_criteria: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowEdgeInput {
    pub id: Option<String>,
    pub workflow_id: String,
    pub source_node_id: String,
    pub target_node_id: String,
    pub label: Option<String>,
}

fn validate_workflow_mode(mode: &str) -> Result<&str, AppError> {
    match mode {
        "manual" | "automatic" => Ok(mode),
        _ => Err(AppError::Permission("modo de workflow inválido".into())),
    }
}

#[tauri::command]
async fn save_workflow(
    input: WorkflowInput,
    state: State<'_, AppState>,
) -> Result<WorkflowRecord, AppError> {
    let database = pool(&state)?;
    let id = input
        .id
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let name = input.name.trim();
    if name.is_empty()
        || name.len() > 200
        || input.project_path.trim().is_empty()
        || input.workspace_id.trim().is_empty()
    {
        return Err(AppError::Permission("workflow inválido".into()));
    }
    let mode = validate_workflow_mode(input.mode.trim())?;
    let max_attempts = input.max_attempts.clamp(1, 5);
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO workflows (id, project_path, workspace_id, name, mode, status, max_attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?) ON CONFLICT(id) DO UPDATE SET project_path=excluded.project_path, workspace_id=excluded.workspace_id, name=excluded.name, mode=excluded.mode, max_attempts=excluded.max_attempts, updated_at=excluded.updated_at")
        .bind(&id).bind(input.project_path.trim()).bind(input.workspace_id.trim()).bind(name).bind(mode).bind(max_attempts).bind(&now).bind(&now).execute(&database).await?;
    Ok(sqlx::query_as::<_, WorkflowRecord>("SELECT id, project_path, workspace_id, name, mode, status, max_attempts, created_at, updated_at FROM workflows WHERE id = ?").bind(id).fetch_one(&database).await?)
}

#[tauri::command]
async fn list_workflows(
    project_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<WorkflowRecord>, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    let database = pool(&state)?;
    Ok(sqlx::query_as::<_, WorkflowRecord>("SELECT id, project_path, workspace_id, name, mode, status, max_attempts, created_at, updated_at FROM workflows WHERE project_path = ? ORDER BY updated_at DESC").bind(project_path).fetch_all(&database).await?)
}

#[tauri::command]
async fn save_workflow_node(
    input: WorkflowNodeInput,
    state: State<'_, AppState>,
) -> Result<WorkflowNodeRecord, AppError> {
    let database = pool(&state)?;
    let id = input
        .id
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    if input.kind.trim().is_empty()
        || input.kind.len() > 80
        || input.title.trim().is_empty()
        || input.title.len() > 200
        || input.prompt.len() > 50_000
        || input.context_json.len() > 128 * 1024
        || input.permissions_json.len() > 16 * 1024
        || input.success_criteria.len() > 8_000
    {
        return Err(AppError::Permission("nó de workflow inválido".into()));
    }
    let context = serde_json::from_str::<serde_json::Value>(&input.context_json)
        .map_err(|_| AppError::Permission("contexto do nó precisa ser JSON válido".into()))?;
    let permissions = serde_json::from_str::<serde_json::Value>(&input.permissions_json)
        .map_err(|_| AppError::Permission("permissões do nó precisam ser JSON válido".into()))?;
    if !context.is_object() || !permissions.is_object() {
        return Err(AppError::Permission(
            "contexto e permissões do nó precisam ser objetos JSON".into(),
        ));
    }
    let workflow_exists =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM workflows WHERE id = ?")
            .bind(&input.workflow_id)
            .fetch_one(&database)
            .await?;
    if workflow_exists != 1 {
        return Err(AppError::Terminal("workflow não encontrado".into()));
    }
    if let Some(existing_workflow_id) =
        sqlx::query_scalar::<_, String>("SELECT workflow_id FROM workflow_nodes WHERE id = ?")
            .bind(&id)
            .fetch_optional(&database)
            .await?
    {
        if existing_workflow_id != input.workflow_id {
            return Err(AppError::Permission(
                "o nó pertence a outro workflow".into(),
            ));
        }
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO workflow_nodes (id, workflow_id, kind, title, provider, model, role, prompt, context_json, permissions_json, success_criteria, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, title=excluded.title, provider=excluded.provider, model=excluded.model, role=excluded.role, prompt=excluded.prompt, context_json=excluded.context_json, permissions_json=excluded.permissions_json, success_criteria=excluded.success_criteria, updated_at=excluded.updated_at")
        .bind(&id).bind(input.workflow_id).bind(input.kind.trim()).bind(input.title.trim()).bind(input.provider).bind(input.model).bind(input.role).bind(input.prompt).bind(input.context_json).bind(input.permissions_json).bind(input.success_criteria).bind(&now).bind(&now).execute(&database).await?;
    Ok(sqlx::query_as::<_, WorkflowNodeRecord>("SELECT id, workflow_id, kind, title, provider, model, role, prompt, context_json, permissions_json, success_criteria, status, attempts, result_json, error, created_at, updated_at FROM workflow_nodes WHERE id = ?").bind(id).fetch_one(&database).await?)
}

#[tauri::command]
async fn save_workflow_edge(
    input: WorkflowEdgeInput,
    state: State<'_, AppState>,
) -> Result<WorkflowEdgeRecord, AppError> {
    let database = pool(&state)?;
    if input.source_node_id == input.target_node_id {
        return Err(AppError::Permission(
            "um workflow não pode conectar um nó a si mesmo".into(),
        ));
    }
    let id = input
        .id
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO workflow_edges (id, workflow_id, source_node_id, target_node_id, label, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET source_node_id=excluded.source_node_id, target_node_id=excluded.target_node_id, label=excluded.label")
        .bind(&id).bind(input.workflow_id).bind(input.source_node_id).bind(input.target_node_id).bind(input.label).bind(&now).execute(&database).await?;
    Ok(sqlx::query_as::<_, WorkflowEdgeRecord>("SELECT id, workflow_id, source_node_id, target_node_id, label, created_at FROM workflow_edges WHERE id = ?").bind(id).fetch_one(&database).await?)
}

#[tauri::command]
async fn list_workflow_graph(
    workflow_id: String,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, AppError> {
    let database = pool(&state)?;
    let nodes = sqlx::query_as::<_, WorkflowNodeRecord>("SELECT id, workflow_id, kind, title, provider, model, role, prompt, context_json, permissions_json, success_criteria, status, attempts, result_json, error, created_at, updated_at FROM workflow_nodes WHERE workflow_id = ? ORDER BY created_at ASC").bind(&workflow_id).fetch_all(&database).await?;
    let edges = sqlx::query_as::<_, WorkflowEdgeRecord>("SELECT id, workflow_id, source_node_id, target_node_id, label, created_at FROM workflow_edges WHERE workflow_id = ? ORDER BY created_at ASC").bind(&workflow_id).fetch_all(&database).await?;
    let runs = sqlx::query_as::<_, WorkflowRunRecord>("SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE workflow_id = ? ORDER BY created_at DESC LIMIT 20").bind(&workflow_id).fetch_all(&database).await?;
    Ok(serde_json::json!({ "nodes": nodes, "edges": edges, "runs": runs }))
}

fn workflow_topological_order(
    nodes: &[WorkflowNodeRecord],
    edges: &[WorkflowEdgeRecord],
) -> Result<Vec<String>, AppError> {
    let node_ids = nodes
        .iter()
        .map(|node| node.id.clone())
        .collect::<std::collections::HashSet<_>>();
    let mut indegree = nodes
        .iter()
        .map(|node| (node.id.clone(), 0usize))
        .collect::<HashMap<_, _>>();
    let mut outgoing = HashMap::<String, Vec<String>>::new();
    for edge in edges {
        if !node_ids.contains(&edge.source_node_id) || !node_ids.contains(&edge.target_node_id) {
            return Err(AppError::Permission(
                "a dependência referencia uma etapa inexistente".into(),
            ));
        }
        *indegree
            .get_mut(&edge.target_node_id)
            .ok_or_else(|| AppError::Permission("dependência de workflow inválida".into()))? += 1;
        outgoing
            .entry(edge.source_node_id.clone())
            .or_default()
            .push(edge.target_node_id.clone());
    }
    let mut ready = nodes
        .iter()
        .filter(|node| indegree.get(&node.id).copied() == Some(0))
        .map(|node| node.id.clone())
        .collect::<Vec<_>>();
    let mut order = Vec::with_capacity(nodes.len());
    while let Some(node_id) = ready.pop() {
        order.push(node_id.clone());
        for target in outgoing.get(&node_id).into_iter().flatten() {
            let degree = indegree
                .get_mut(target)
                .ok_or_else(|| AppError::Permission("dependência de workflow inválida".into()))?;
            *degree -= 1;
            if *degree == 0 {
                ready.push(target.clone());
            }
        }
    }
    if order.len() != nodes.len() {
        return Err(AppError::Permission(
            "o workflow contém um ciclo e não pode ser executado".into(),
        ));
    }
    Ok(order)
}

fn workflow_sandbox(node: &WorkflowNodeRecord) -> Result<String, AppError> {
    let value = serde_json::from_str::<serde_json::Value>(&node.permissions_json)
        .unwrap_or_else(|_| serde_json::json!({}));
    let sandbox = value
        .get("sandbox")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("read-only");
    Ok(validate_agent_sandbox(sandbox)?.to_string())
}

fn workflow_node_matches(node: &WorkflowNodeRecord, terms: &[&str]) -> bool {
    let haystack = format!(
        "{} {} {}",
        node.kind.to_ascii_lowercase(),
        node.title.to_ascii_lowercase(),
        node.role
            .as_deref()
            .unwrap_or_default()
            .to_ascii_lowercase()
    );
    terms.iter().any(|term| haystack.contains(term))
}

fn workflow_node_is_implementation(node: &WorkflowNodeRecord) -> bool {
    workflow_node_matches(node, &["implement", "impl", "coding", "code", "desenvolv"])
}

fn workflow_attempt_range(
    is_implementation: bool,
    node_attempts: i64,
    prior_run_attempt: i64,
    max_attempts: i64,
) -> Option<(i64, i64)> {
    let max_attempts = max_attempts.clamp(1, 5);
    let first = if is_implementation {
        node_attempts.saturating_add(1).max(1)
    } else {
        prior_run_attempt.max(0).saturating_add(1)
    };
    let last = if is_implementation {
        max_attempts
    } else {
        first.saturating_add(max_attempts.saturating_sub(1))
    };
    (first <= last).then_some((first, last))
}

fn workflow_node_is_review_or_qa(node: &WorkflowNodeRecord) -> bool {
    workflow_node_matches(node, &["review", "revis", "qa", "quality", "test", "teste"])
}

fn workflow_feedback_target<'a>(
    failed_node: &WorkflowNodeRecord,
    nodes: &'a [WorkflowNodeRecord],
    edges: &[WorkflowEdgeRecord],
) -> Option<&'a WorkflowNodeRecord> {
    if !workflow_node_is_review_or_qa(failed_node) {
        return None;
    }
    let direct_predecessors = edges
        .iter()
        .filter(|edge| edge.target_node_id == failed_node.id)
        .map(|edge| edge.source_node_id.as_str())
        .collect::<std::collections::HashSet<_>>();
    nodes
        .iter()
        .find(|node| {
            direct_predecessors.contains(node.id.as_str()) && workflow_node_is_implementation(node)
        })
        .or_else(|| {
            nodes
                .iter()
                .find(|node| node.id != failed_node.id && workflow_node_is_implementation(node))
        })
}

#[allow(clippy::too_many_arguments)]
async fn prepare_workflow_feedback_retry(
    database: &SqlitePool,
    workflow: &WorkflowRecord,
    run_id: &str,
    failed_node: &WorkflowNodeRecord,
    nodes: &[WorkflowNodeRecord],
    edges: &[WorkflowEdgeRecord],
    max_attempts: i64,
    manual_step: bool,
    failure: &str,
    failure_attempt: i64,
) -> Result<Option<String>, AppError> {
    let Some(target) = workflow_feedback_target(failed_node, nodes, edges) else {
        return Ok(None);
    };
    let target_attempts =
        sqlx::query_scalar::<_, i64>("SELECT attempts FROM workflow_nodes WHERE id = ?")
            .bind(&target.id)
            .fetch_one(database)
            .await?;
    if target_attempts >= max_attempts {
        return Ok(None);
    }
    let feedback = serde_json::json!({
        "failedNodeId": failed_node.id,
        "failedNodeTitle": failed_node.title,
        "failedNodeRole": failed_node.role,
        "failure": failure,
        "attempt": failure_attempt,
        "nextAction": "corrigir a implementação e executar novamente a revisão/QA",
    });
    let existing_context =
        sqlx::query_scalar::<_, String>("SELECT context_json FROM workflow_nodes WHERE id = ?")
            .bind(&target.id)
            .fetch_one(database)
            .await?;
    let mut context = serde_json::from_str::<serde_json::Value>(&existing_context)
        .unwrap_or_else(|_| serde_json::json!({}));
    if !context.is_object() {
        context = serde_json::json!({});
    }
    context["cactosFeedback"] = feedback.clone();
    let now = Utc::now().to_rfc3339();
    sqlx::query("UPDATE workflow_nodes SET status = 'pending', context_json = ?, result_json = NULL, error = NULL, updated_at = ? WHERE id = ?")
        .bind(serde_json::to_string(&context)?)
        .bind(&now)
        .bind(&target.id)
        .execute(database)
        .await?;
    sqlx::query("UPDATE workflow_nodes SET status = 'pending', attempts = 0, result_json = NULL, error = ?, updated_at = ? WHERE id = ?")
        .bind(serde_json::to_string(&feedback)?)
        .bind(&now)
        .bind(&failed_node.id)
        .execute(database)
        .await?;
    let next_status = if manual_step {
        "awaiting_approval"
    } else {
        "queued"
    };
    sqlx::query("UPDATE workflow_runs SET status = ?, ended_at = NULL WHERE id = ?")
        .bind(next_status)
        .bind(run_id)
        .execute(database)
        .await?;
    sqlx::query("UPDATE workflows SET status = ?, updated_at = ? WHERE id = ?")
        .bind(next_status)
        .bind(&now)
        .bind(&workflow.id)
        .execute(database)
        .await?;
    if manual_step {
        sqlx::query("INSERT INTO workflow_approvals (id, workflow_id, run_id, node_id, status, reason, requested_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
            .bind(Uuid::new_v4().to_string())
            .bind(&workflow.id)
            .bind(run_id)
            .bind(&target.id)
            .bind(format!(
                "A revisão/QA falhou; aprovar nova execução de '{}' com feedback estruturado",
                target.title
            ))
            .bind(&now)
            .execute(database)
            .await?;
    }
    Ok(Some(target.id.clone()))
}

fn spawn_workflow_feedback_retry(
    app: &AppHandle,
    database: &SqlitePool,
    agents: &Arc<Mutex<HashMap<String, AgentSession>>>,
    run_id: &str,
) {
    let app = app.clone();
    let database = database.clone();
    let agents = agents.clone();
    let run_id = run_id.to_string();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = execute_workflow_run(app, database, agents, run_id, false).await {
            tracing::warn!(%error, "retry automático de workflow após feedback falhou");
        }
    });
}

fn workflow_provider_supported(provider: &str) -> bool {
    matches!(provider, "codex" | "claude" | "gemini")
}

static WORKFLOW_RUN_LOCKS: OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> =
    OnceLock::new();

fn workflow_status_after_reconciliation(status: &str) -> Option<&'static str> {
    match status {
        "queued" | "running" | "awaiting_approval" => Some("interrupted"),
        _ => None,
    }
}

fn external_task_result(context_json: &str) -> Result<String, AppError> {
    let task_context = serde_json::from_str::<serde_json::Value>(context_json).map_err(|_| {
        AppError::Permission("o contexto da tarefa externa não é JSON válido".into())
    })?;
    if !task_context.is_object() {
        return Err(AppError::Permission(
            "o contexto da tarefa externa deve ser um objeto JSON".into(),
        ));
    }
    Ok(serde_json::json!({ "type": "external-task", "task": task_context }).to_string())
}

async fn workflow_result_for_session(
    database: &SqlitePool,
    session_id: &str,
) -> Result<String, AppError> {
    let result = sqlx::query_as::<_, (Option<String>, String)>(
        "SELECT content, raw_event FROM agent_messages WHERE session_id = ? AND event_type IN ('result', 'turn.completed', 'item.completed') ORDER BY created_at DESC LIMIT 1",
    )
    .bind(session_id)
    .fetch_optional(database)
    .await?;
    Ok(result
        .map(|(content, raw_event)| {
            serde_json::json!({
                "sessionId": session_id,
                "content": content,
                "event": serde_json::from_str::<serde_json::Value>(&raw_event).unwrap_or_else(|_| serde_json::json!({ "raw": raw_event }))
            })
            .to_string()
        })
        .unwrap_or_else(|| serde_json::json!({ "sessionId": session_id, "status": "completed" }).to_string()))
}

async fn workflow_prompt(
    database: &SqlitePool,
    node: &WorkflowNodeRecord,
    predecessors: &[String],
) -> Result<String, AppError> {
    let mut context = Vec::new();
    for predecessor in predecessors {
        if let Some(result) = sqlx::query_scalar::<_, Option<String>>(
            "SELECT result_json FROM workflow_nodes WHERE id = ?",
        )
        .bind(predecessor)
        .fetch_optional(database)
        .await?
        .flatten()
        {
            context.push(serde_json::json!({ "nodeId": predecessor, "result": result }));
        }
    }
    let configured_context = serde_json::from_str::<serde_json::Value>(&node.context_json)
        .unwrap_or_else(|_| serde_json::json!({}));
    Ok(format!(
        "{}\n\n[CACTOS_WORKFLOW_INSTRUCTIONS]\n{}\n[/CACTOS_WORKFLOW_INSTRUCTIONS]\n\n[CACTOS_WORKFLOW_CONTEXT]\n{}\n[/CACTOS_WORKFLOW_CONTEXT]",
        node.prompt,
        serde_json::json!({
            "role": node.role,
            "model": node.model,
            "successCriteria": node.success_criteria,
        }),
        serde_json::json!({ "configured": configured_context, "predecessors": context })
    ))
}

async fn execute_workflow_run(
    app: AppHandle,
    database: SqlitePool,
    agents: Arc<Mutex<HashMap<String, AgentSession>>>,
    run_id: String,
    manual_step: bool,
) -> Result<(), AppError> {
    // Resume may be requested before the worker that observed the pause has returned.
    // Serialize workers per persisted run so the resumed worker cannot duplicate a stage.
    let locks = WORKFLOW_RUN_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let run_lock = {
        let mut locks = locks
            .lock()
            .map_err(|_| AppError::Terminal("lock de execução do workflow indisponível".into()))?;
        locks
            .entry(run_id.clone())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    };
    let run_guard = run_lock.lock().await;
    let result = execute_workflow_run_inner(
        app.clone(),
        database.clone(),
        agents,
        run_id.clone(),
        manual_step,
    )
    .await;
    if let Err(error) = &result {
        let now = Utc::now().to_rfc3339();
        let run_updated = sqlx::query(
            "UPDATE workflow_runs SET status = 'failed', ended_at = ? WHERE id = ? AND status IN ('queued', 'running', 'awaiting_approval')",
        )
        .bind(&now)
        .bind(&run_id)
        .execute(&database)
        .await
        .map(|query| query.rows_affected() > 0)
        .unwrap_or(false);
        if run_updated {
            let error_message = error.to_string();
            let _ = sqlx::query(
                "UPDATE workflow_nodes SET status = 'failed', error = COALESCE(error, ?), updated_at = ? WHERE id = (SELECT id FROM workflow_nodes WHERE workflow_id = (SELECT workflow_id FROM workflow_runs WHERE id = ?) AND status != 'completed' ORDER BY created_at ASC LIMIT 1)",
            )
            .bind(&error_message)
            .bind(&now)
            .bind(&run_id)
            .execute(&database)
            .await;
            let _ = sqlx::query(
                "UPDATE workflows SET status = 'failed', updated_at = ? WHERE id = (SELECT workflow_id FROM workflow_runs WHERE id = ?)",
            )
            .bind(&now)
            .bind(&run_id)
            .execute(&database)
            .await;
            let _ = app.emit(
                "workflow-event",
                serde_json::json!({
                    "runId": run_id,
                    "status": "failed",
                    "error": error_message
                }),
            );
        }
    }
    drop(run_guard);
    if let Ok(mut locks) = locks.lock() {
        if Arc::strong_count(&run_lock) == 2
            && locks
                .get(&run_id)
                .is_some_and(|registered| Arc::ptr_eq(registered, &run_lock))
        {
            locks.remove(&run_id);
        }
    }
    result
}

async fn execute_workflow_run_inner(
    app: AppHandle,
    database: SqlitePool,
    agents: Arc<Mutex<HashMap<String, AgentSession>>>,
    run_id: String,
    manual_step: bool,
) -> Result<(), AppError> {
    let run = sqlx::query_as::<_, WorkflowRunRecord>(
        "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
    )
    .bind(&run_id)
    .fetch_one(&database)
    .await?;
    let workflow = sqlx::query_as::<_, WorkflowRecord>(
        "SELECT id, project_path, workspace_id, name, mode, status, max_attempts, created_at, updated_at FROM workflows WHERE id = ?",
    )
    .bind(&run.workflow_id)
    .fetch_one(&database)
    .await?;
    let max_attempts = workflow.max_attempts.clamp(1, 5);
    let nodes = sqlx::query_as::<_, WorkflowNodeRecord>(
        "SELECT id, workflow_id, kind, title, provider, model, role, prompt, context_json, permissions_json, success_criteria, status, attempts, result_json, error, created_at, updated_at FROM workflow_nodes WHERE workflow_id = ? ORDER BY created_at ASC",
    )
    .bind(&workflow.id)
    .fetch_all(&database)
    .await?;
    let edges = sqlx::query_as::<_, WorkflowEdgeRecord>(
        "SELECT id, workflow_id, source_node_id, target_node_id, label, created_at FROM workflow_edges WHERE workflow_id = ? ORDER BY created_at ASC",
    )
    .bind(&workflow.id)
    .fetch_all(&database)
    .await?;
    if nodes.is_empty() {
        return Err(AppError::Permission(
            "o workflow precisa de pelo menos uma etapa".into(),
        ));
    }
    let order = workflow_topological_order(&nodes, &edges)?;
    let node_by_id = nodes
        .iter()
        .map(|node| (node.id.as_str(), node))
        .collect::<HashMap<_, _>>();
    let predecessors = edges
        .iter()
        .fold(HashMap::<String, Vec<String>>::new(), |mut map, edge| {
            map.entry(edge.target_node_id.clone())
                .or_default()
                .push(edge.source_node_id.clone());
            map
        });
    let started_at = run.started_at.unwrap_or_else(|| Utc::now().to_rfc3339());
    let claimed = sqlx::query("UPDATE workflow_runs SET status = 'running', started_at = COALESCE(started_at, ?), ended_at = NULL WHERE id = ? AND status IN ('queued', 'awaiting_approval', 'running')")
        .bind(&started_at)
        .bind(&run_id)
        .execute(&database)
        .await?;
    if claimed.rows_affected() != 1 {
        return Ok(());
    }
    sqlx::query("UPDATE workflows SET status = 'running', updated_at = ? WHERE id = ?")
        .bind(&started_at)
        .bind(&workflow.id)
        .execute(&database)
        .await?;

    let mut executed_one = false;
    for node_id in order {
        let current_status =
            sqlx::query_scalar::<_, String>("SELECT status FROM workflow_nodes WHERE id = ?")
                .bind(&node_id)
                .fetch_one(&database)
                .await?;
        if current_status == "completed" {
            continue;
        }
        let run_status =
            sqlx::query_scalar::<_, String>("SELECT status FROM workflow_runs WHERE id = ?")
                .bind(&run_id)
                .fetch_one(&database)
                .await?;
        if matches!(run_status.as_str(), "cancelled" | "paused") {
            return Ok(());
        }
        let node = node_by_id
            .get(node_id.as_str())
            .ok_or_else(|| AppError::Permission("etapa de workflow não encontrada".into()))?;
        let dependency_statuses = sqlx::query_as::<_, (String, String)>(
            "SELECT id, status FROM workflow_nodes WHERE id IN (SELECT source_node_id FROM workflow_edges WHERE target_node_id = ?)",
        )
        .bind(&node.id)
        .fetch_all(&database)
        .await?;
        if dependency_statuses
            .iter()
            .any(|(_, status)| status != "completed")
        {
            sqlx::query("UPDATE workflow_runs SET status = 'failed', ended_at = ? WHERE id = ?")
                .bind(Utc::now().to_rfc3339())
                .bind(&run_id)
                .execute(&database)
                .await?;
            sqlx::query("UPDATE workflows SET status = 'failed', updated_at = ? WHERE id = ?")
                .bind(Utc::now().to_rfc3339())
                .bind(&workflow.id)
                .execute(&database)
                .await?;
            return Err(AppError::Terminal(format!(
                "as dependências da etapa '{}' não foram concluídas",
                node.title
            )));
        }
        if node.kind == "external-task" {
            let result_json = external_task_result(&node.context_json)?;
            let node_run_id = Uuid::new_v4().to_string();
            let now = Utc::now().to_rfc3339();
            if !claim_workflow_node_run(&database, &run_id, &node.id, &node_run_id, 1, &now).await?
            {
                return Ok(());
            }
            sqlx::query("UPDATE workflow_node_runs SET status = 'completed', ended_at = ?, result_json = ? WHERE id = ?")
                .bind(&now).bind(&result_json).bind(&node_run_id).execute(&database).await?;
            sqlx::query("UPDATE workflow_nodes SET status = 'completed', attempts = 1, result_json = ?, error = NULL, updated_at = ? WHERE id = ?")
                .bind(&result_json)
                .bind(&now)
                .bind(&node.id)
                .execute(&database)
                .await?;
        } else {
            let provider = node.provider.clone().ok_or_else(|| {
                AppError::Terminal(format!(
                    "a etapa '{}' não possui agente configurado",
                    node.title
                ))
            })?;
            if !workflow_provider_supported(&provider) {
                return Err(AppError::Terminal(format!(
                    "o adaptador '{}' ainda não possui execução de workflow comprovada",
                    provider
                )));
            }
            let sandbox = workflow_sandbox(node)?;
            if provider == "gemini" && sandbox != "read-only" {
                return Err(AppError::Permission(
                    "o workflow Gemini só pode executar em modo somente leitura".into(),
                ));
            }
            let prompt = workflow_prompt(
                &database,
                node,
                predecessors.get(&node.id).map(Vec::as_slice).unwrap_or(&[]),
            )
            .await?;
            let mut completed = false;
            let is_implementation = workflow_node_is_implementation(node);
            let prior_run_attempt = if is_implementation {
                0
            } else {
                sqlx::query_scalar::<_, i64>(
                    "SELECT COALESCE(MAX(attempt), 0) FROM workflow_node_runs WHERE run_id = ? AND node_id = ?",
                )
                .bind(&run_id)
                .bind(&node.id)
                .fetch_one(&database)
                .await?
            };
            let Some((first_attempt, last_attempt)) = workflow_attempt_range(
                is_implementation,
                node.attempts,
                prior_run_attempt,
                max_attempts,
            ) else {
                return finish_workflow_failure(
                    &database,
                    &workflow,
                    &run_id,
                    AppError::Terminal(format!(
                        "a etapa '{}' excedeu o limite de tentativas",
                        node.title
                    )),
                )
                .await;
            };
            for attempt in first_attempt..=last_attempt {
                let node_run_id = Uuid::new_v4().to_string();
                let now = Utc::now().to_rfc3339();
                if !claim_workflow_node_run(
                    &database,
                    &run_id,
                    &node.id,
                    &node_run_id,
                    attempt,
                    &now,
                )
                .await?
                {
                    return Ok(());
                }
                let session = match start_agent_runtime(
                    app.clone(),
                    provider.clone(),
                    workflow.project_path.clone(),
                    prompt.clone(),
                    sandbox.clone(),
                    None,
                    node.model.clone(),
                    None,
                    None,
                    None,
                    database.clone(),
                    agents.clone(),
                )
                .await
                {
                    Ok(session) => session,
                    Err(error) => {
                        sqlx::query("UPDATE workflow_node_runs SET status = 'failed', error = ?, ended_at = ? WHERE id = ?")
                        .bind(error.to_string())
                        .bind(Utc::now().to_rfc3339())
                        .bind(&node_run_id)
                        .execute(&database)
                        .await?;
                        if attempt >= max_attempts {
                            sqlx::query("UPDATE workflow_nodes SET status = 'failed', error = ?, updated_at = ? WHERE id = ?")
                            .bind(error.to_string())
                            .bind(Utc::now().to_rfc3339())
                            .bind(&node.id)
                            .execute(&database)
                            .await?;
                            return finish_workflow_failure(&database, &workflow, &run_id, error)
                                .await;
                        }
                        continue;
                    }
                };
                sqlx::query("UPDATE workflow_node_runs SET agent_session_id = ? WHERE id = ?")
                    .bind(&session.id)
                    .bind(&node_run_id)
                    .execute(&database)
                    .await?;
                let mut status = String::from("running");
                for _ in 0..(60 * 30) {
                    status = sqlx::query_scalar::<_, String>(
                        "SELECT status FROM agent_sessions WHERE id = ?",
                    )
                    .bind(&session.id)
                    .fetch_one(&database)
                    .await?;
                    if status != "running" {
                        break;
                    }
                    let run_status = sqlx::query_scalar::<_, String>(
                        "SELECT status FROM workflow_runs WHERE id = ?",
                    )
                    .bind(&run_id)
                    .fetch_optional(&database)
                    .await?;
                    if matches!(run_status.as_deref(), Some("cancelled" | "paused")) {
                        if let Ok(sessions) = agents.lock() {
                            if let Some(agent) = sessions.get(&session.id) {
                                let _ = agent.child.lock().map(|mut child| child.kill());
                            }
                        }
                        return Ok(());
                    }
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
                let run_status = sqlx::query_scalar::<_, String>(
                    "SELECT status FROM workflow_runs WHERE id = ?",
                )
                .bind(&run_id)
                .fetch_optional(&database)
                .await?;
                if matches!(run_status.as_deref(), Some("cancelled" | "paused")) {
                    if let Ok(sessions) = agents.lock() {
                        if let Some(agent) = sessions.get(&session.id) {
                            let _ = agent.child.lock().map(|mut child| child.kill());
                        }
                    }
                    return Ok(());
                }
                if status == "running" {
                    if let Ok(sessions) = agents.lock() {
                        if let Some(agent) = sessions.get(&session.id) {
                            let _ = agent.child.lock().map(|mut child| child.kill());
                        }
                    }
                    status = "failed".into();
                }
                if status == "completed" {
                    let result_json = workflow_result_for_session(&database, &session.id).await?;
                    sqlx::query("UPDATE workflow_node_runs SET status = 'completed', result_json = ?, ended_at = ? WHERE id = ?")
                    .bind(&result_json)
                    .bind(Utc::now().to_rfc3339())
                    .bind(&node_run_id)
                    .execute(&database)
                    .await?;
                    sqlx::query("UPDATE workflow_nodes SET status = 'completed', result_json = ?, error = NULL, updated_at = ? WHERE id = ?")
                    .bind(&result_json)
                    .bind(Utc::now().to_rfc3339())
                    .bind(&node.id)
                    .execute(&database)
                    .await?;
                    completed = true;
                    break;
                }
                let error = format!("sessão do agente terminou com estado '{status}'");
                sqlx::query("UPDATE workflow_node_runs SET status = 'failed', error = ?, ended_at = ? WHERE id = ?")
                .bind(&error)
                .bind(Utc::now().to_rfc3339())
                .bind(&node_run_id)
                .execute(&database)
                .await?;
                if attempt >= max_attempts {
                    sqlx::query("UPDATE workflow_nodes SET status = 'failed', error = ?, updated_at = ? WHERE id = ?")
                    .bind(&error)
                    .bind(Utc::now().to_rfc3339())
                    .bind(&node.id)
                    .execute(&database)
                    .await?;
                    if prepare_workflow_feedback_retry(
                        &database,
                        &workflow,
                        &run_id,
                        node,
                        &nodes,
                        &edges,
                        max_attempts,
                        manual_step,
                        &error,
                        attempt,
                    )
                    .await?
                    .is_some()
                    {
                        if manual_step {
                            let _ = app.emit(
                                "workflow-event",
                                serde_json::json!({
                                    "runId": run_id,
                                    "workflowId": workflow.id,
                                    "status": "awaiting_approval",
                                    "nodeId": node.id,
                                    "reason": "review-feedback"
                                }),
                            );
                        } else {
                            spawn_workflow_feedback_retry(&app, &database, &agents, &run_id);
                        }
                        return Ok(());
                    }
                    return finish_workflow_failure(
                        &database,
                        &workflow,
                        &run_id,
                        AppError::Terminal(error),
                    )
                    .await;
                }
            }
            if !completed {
                return finish_workflow_failure(
                    &database,
                    &workflow,
                    &run_id,
                    AppError::Terminal(format!("a etapa '{}' não foi concluída", node.title)),
                )
                .await;
            }
        }
        executed_one = true;
        if manual_step {
            let remaining = sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM workflow_nodes WHERE workflow_id = ? AND status != 'completed'",
            )
            .bind(&workflow.id)
            .fetch_one(&database)
            .await?;
            if remaining > 0 {
                if !set_workflow_awaiting_approval(
                    &database,
                    &workflow,
                    &run_id,
                    &node.id,
                    &format!(
                        "Aprovação necessária após concluir a etapa '{}'",
                        node.title
                    ),
                )
                .await?
                {
                    return Ok(());
                }
                let _ = app.emit(
                    "workflow-event",
                    serde_json::json!({ "runId": run_id, "workflowId": workflow.id, "status": "awaiting_approval", "nodeId": node.id }),
                );
                return Ok(());
            }
        }
    }
    if executed_one || !manual_step {
        if !complete_workflow_run(&database, &workflow.id, &run_id).await? {
            return Ok(());
        }
        let _ = app.emit(
            "workflow-event",
            serde_json::json!({ "runId": run_id, "workflowId": workflow.id, "status": "completed" }),
        );
    }
    Ok(())
}

async fn finish_workflow_failure(
    database: &SqlitePool,
    workflow: &WorkflowRecord,
    run_id: &str,
    error: AppError,
) -> Result<(), AppError> {
    let now = Utc::now().to_rfc3339();
    let mut transaction = database.begin().await?;
    let updated = sqlx::query("UPDATE workflow_runs SET status = 'failed', ended_at = ? WHERE id = ? AND status = 'running'")
        .bind(&now)
        .bind(run_id)
        .execute(&mut *transaction)
        .await?;
    if updated.rows_affected() != 1 {
        transaction.rollback().await?;
        return Ok(());
    }
    sqlx::query("UPDATE workflows SET status = 'failed', updated_at = ? WHERE id = ?")
        .bind(&now)
        .bind(&workflow.id)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Err(error)
}

async fn pause_workflow_run(
    database: &SqlitePool,
    run_id: &str,
) -> Result<WorkflowRunRecord, AppError> {
    let mut connection = database.acquire().await?;
    let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
    let run = sqlx::query_as::<_, WorkflowRunRecord>(
        "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
    )
    .bind(run_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(|| AppError::Terminal("execução de workflow não encontrada".into()))?;
    if run.status != "running" {
        return Err(AppError::Terminal(
            "só é possível pausar um workflow em execução entre etapas".into(),
        ));
    }
    let active_agent_runs: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM workflow_node_runs WHERE run_id = ? AND status = 'executing'",
    )
    .bind(run_id)
    .fetch_one(&mut *transaction)
    .await?;
    let unsafe_nodes: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM workflow_nodes WHERE workflow_id = ? AND status IN ('executing', 'failed')",
    )
    .bind(&run.workflow_id)
    .fetch_one(&mut *transaction)
    .await?;
    let unfinished_nodes: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM workflow_nodes WHERE workflow_id = ? AND status != 'completed'",
    )
    .bind(&run.workflow_id)
    .fetch_one(&mut *transaction)
    .await?;
    if active_agent_runs > 0 || unsafe_nodes > 0 {
        return Err(AppError::Terminal(
            "aguarde a etapa atual terminar; o agente não será interrompido pela pausa".into(),
        ));
    }
    if unfinished_nodes == 0 {
        return Err(AppError::Terminal(
            "o workflow já concluiu todas as etapas".into(),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let updated = sqlx::query(
        "UPDATE workflow_runs SET status = 'paused', ended_at = NULL WHERE id = ? AND status = 'running'",
    )
    .bind(run_id)
    .execute(&mut *transaction)
    .await?;
    if updated.rows_affected() != 1 {
        return Err(AppError::Terminal(
            "o estado do workflow mudou antes da pausa".into(),
        ));
    }
    sqlx::query("UPDATE workflows SET status = 'paused', updated_at = ? WHERE id = ?")
        .bind(&now)
        .bind(&run.workflow_id)
        .execute(&mut *transaction)
        .await?;
    let paused = sqlx::query_as::<_, WorkflowRunRecord>(
        "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
    )
    .bind(run_id)
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(paused)
}

async fn resume_workflow_run(
    database: &SqlitePool,
    run_id: &str,
) -> Result<(WorkflowRecord, WorkflowRunRecord), AppError> {
    let mut connection = database.acquire().await?;
    let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
    let run = sqlx::query_as::<_, WorkflowRunRecord>(
        "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
    )
    .bind(run_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(|| AppError::Terminal("execução de workflow não encontrada".into()))?;
    if run.status != "paused" {
        return Err(AppError::Terminal("a execução não está pausada".into()));
    }
    let workflow = sqlx::query_as::<_, WorkflowRecord>(
        "SELECT id, project_path, workspace_id, name, mode, status, max_attempts, created_at, updated_at FROM workflows WHERE id = ?",
    )
    .bind(&run.workflow_id)
    .fetch_one(&mut *transaction)
    .await?;
    let competing_runs: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM workflow_runs WHERE workflow_id = ? AND id != ? AND status IN ('queued', 'running', 'awaiting_approval', 'paused')",
    )
    .bind(&workflow.id)
    .bind(run_id)
    .fetch_one(&mut *transaction)
    .await?;
    if competing_runs > 0 {
        return Err(AppError::Terminal(
            "já existe outra execução ativa ou pausada para este workflow".into(),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let updated = sqlx::query(
        "UPDATE workflow_runs SET status = 'running', ended_at = NULL WHERE id = ? AND status = 'paused'",
    )
    .bind(run_id)
    .execute(&mut *transaction)
    .await?;
    if updated.rows_affected() != 1 {
        return Err(AppError::Terminal(
            "o estado da execução mudou antes da retomada".into(),
        ));
    }
    sqlx::query("UPDATE workflows SET status = 'running', updated_at = ? WHERE id = ?")
        .bind(&now)
        .bind(&workflow.id)
        .execute(&mut *transaction)
        .await?;
    let resumed = sqlx::query_as::<_, WorkflowRunRecord>(
        "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
    )
    .bind(run_id)
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok((workflow, resumed))
}

async fn claim_workflow_node_run(
    database: &SqlitePool,
    run_id: &str,
    node_id: &str,
    node_run_id: &str,
    attempt: i64,
    now: &str,
) -> Result<bool, AppError> {
    let mut connection = database.acquire().await?;
    let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
    let run_status =
        sqlx::query_scalar::<_, String>("SELECT status FROM workflow_runs WHERE id = ?")
            .bind(run_id)
            .fetch_optional(&mut *transaction)
            .await?;
    if run_status.as_deref() != Some("running") {
        transaction.rollback().await?;
        return Ok(false);
    }
    sqlx::query("INSERT INTO workflow_node_runs (id, run_id, node_id, status, attempt, started_at) VALUES (?, ?, ?, 'executing', ?, ?)")
        .bind(node_run_id)
        .bind(run_id)
        .bind(node_id)
        .bind(attempt)
        .bind(now)
        .execute(&mut *transaction)
        .await?;
    let updated = sqlx::query(
        "UPDATE workflow_nodes SET status = 'executing', attempts = ?, error = NULL, updated_at = ? WHERE id = ? AND status != 'completed'",
    )
    .bind(attempt)
    .bind(now)
    .bind(node_id)
    .execute(&mut *transaction)
    .await?;
    if updated.rows_affected() != 1 {
        transaction.rollback().await?;
        return Ok(false);
    }
    transaction.commit().await?;
    Ok(true)
}

async fn set_workflow_awaiting_approval(
    database: &SqlitePool,
    workflow: &WorkflowRecord,
    run_id: &str,
    node_id: &str,
    reason: &str,
) -> Result<bool, AppError> {
    let mut connection = database.acquire().await?;
    let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
    let run_status =
        sqlx::query_scalar::<_, String>("SELECT status FROM workflow_runs WHERE id = ?")
            .bind(run_id)
            .fetch_optional(&mut *transaction)
            .await?;
    if run_status.as_deref() != Some("running") {
        transaction.rollback().await?;
        return Ok(false);
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE workflow_runs SET status = 'awaiting_approval' WHERE id = ? AND status = 'running'",
    )
    .bind(run_id)
    .execute(&mut *transaction)
    .await?;
    sqlx::query("UPDATE workflows SET status = 'awaiting_approval', updated_at = ? WHERE id = ?")
        .bind(&now)
        .bind(&workflow.id)
        .execute(&mut *transaction)
        .await?;
    sqlx::query("INSERT INTO workflow_approvals (id, workflow_id, run_id, node_id, status, reason, requested_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(&workflow.id)
        .bind(run_id)
        .bind(node_id)
        .bind(reason)
        .bind(&now)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(true)
}

async fn complete_workflow_run(
    database: &SqlitePool,
    workflow_id: &str,
    run_id: &str,
) -> Result<bool, AppError> {
    let mut connection = database.acquire().await?;
    let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
    let now = Utc::now().to_rfc3339();
    let completed = sqlx::query(
        "UPDATE workflow_runs SET status = 'completed', ended_at = ? WHERE id = ? AND status = 'running'",
    )
    .bind(&now)
    .bind(run_id)
    .execute(&mut *transaction)
    .await?;
    if completed.rows_affected() != 1 {
        transaction.rollback().await?;
        return Ok(false);
    }
    sqlx::query("UPDATE workflows SET status = 'completed', updated_at = ? WHERE id = ?")
        .bind(&now)
        .bind(workflow_id)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(true)
}

async fn mark_workflow_cancelled(
    database: &SqlitePool,
    workflow_id: &str,
    run_id: &str,
    now: &str,
) -> Result<bool, AppError> {
    let mut transaction = database.begin().await?;
    let run_update = sqlx::query(
        "UPDATE workflow_runs SET status = 'cancelled', ended_at = ? WHERE id = ? AND status IN ('queued', 'running', 'awaiting_approval', 'paused')",
    )
    .bind(now)
    .bind(run_id)
    .execute(&mut *transaction)
    .await?;
    if run_update.rows_affected() != 1 {
        transaction.rollback().await?;
        return Ok(false);
    }
    sqlx::query("UPDATE workflow_nodes SET status = 'cancelled', updated_at = ? WHERE workflow_id = ? AND status IN ('pending', 'ready', 'executing', 'awaiting_approval')")
        .bind(now)
        .bind(workflow_id)
        .execute(&mut *transaction)
        .await?;
    sqlx::query("UPDATE workflow_node_runs SET status = 'cancelled', ended_at = ? WHERE run_id = ? AND status = 'executing'")
        .bind(now)
        .bind(run_id)
        .execute(&mut *transaction)
        .await?;
    sqlx::query("UPDATE workflow_approvals SET status = 'cancelled', decided_at = ?, decided_by = 'user' WHERE run_id = ? AND status = 'pending'")
        .bind(now)
        .bind(run_id)
        .execute(&mut *transaction)
        .await?;
    sqlx::query("UPDATE workflows SET status = 'cancelled', updated_at = ? WHERE id = ?")
        .bind(now)
        .bind(workflow_id)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(true)
}

#[tauri::command]
async fn start_workflow(
    app: AppHandle,
    workflow_id: String,
    state: State<'_, AppState>,
) -> Result<WorkflowRunRecord, AppError> {
    let database = pool(&state)?;
    let (workflow, run) = reserve_workflow_run(&database, &workflow_id).await?;
    let run_id = run.id.clone();
    if workflow.mode == "automatic" {
        let run_id_for_task = run_id.clone();
        let database_for_task = database.clone();
        let agents = state.agents.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) =
                execute_workflow_run(app, database_for_task, agents, run_id_for_task, false).await
            {
                tracing::warn!(%error, "execução automática de workflow falhou");
            }
        });
    } else {
        let _ = app.emit(
            "workflow-event",
            serde_json::json!({ "runId": run_id, "workflowId": workflow_id, "status": "awaiting_approval" }),
        );
    }
    Ok(run)
}

#[tauri::command]
async fn pause_workflow(
    app: AppHandle,
    run_id: String,
    state: State<'_, AppState>,
) -> Result<WorkflowRunRecord, AppError> {
    let database = pool(&state)?;
    let run = pause_workflow_run(&database, &run_id).await?;
    let _ = app.emit(
        "workflow-event",
        serde_json::json!({ "runId": run.id, "workflowId": run.workflow_id, "status": "paused" }),
    );
    Ok(run)
}

#[tauri::command]
async fn resume_workflow(
    app: AppHandle,
    run_id: String,
    state: State<'_, AppState>,
) -> Result<WorkflowRunRecord, AppError> {
    let database = pool(&state)?;
    let (workflow, run) = resume_workflow_run(&database, &run_id).await?;
    let app_task = app.clone();
    let database_task = database.clone();
    let agents = state.agents.clone();
    let run_id_task = run_id.clone();
    let manual_step = workflow.mode == "manual";
    tauri::async_runtime::spawn(async move {
        if let Err(error) =
            execute_workflow_run(app_task, database_task, agents, run_id_task, manual_step).await
        {
            tracing::warn!(%error, "retomada de workflow falhou");
        }
    });
    let _ = app.emit(
        "workflow-event",
        serde_json::json!({ "runId": run.id, "workflowId": workflow.id, "status": "running" }),
    );
    Ok(run)
}

async fn reserve_workflow_run(
    database: &SqlitePool,
    workflow_id: &str,
) -> Result<(WorkflowRecord, WorkflowRunRecord), AppError> {
    let mut connection = database.acquire().await?;
    let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
    let workflow = sqlx::query_as::<_, WorkflowRecord>(
        "SELECT id, project_path, workspace_id, name, mode, status, max_attempts, created_at, updated_at FROM workflows WHERE id = ?",
    )
    .bind(workflow_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or_else(|| AppError::Terminal("workflow não encontrado".into()))?;
    let existing = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM workflow_runs WHERE workflow_id = ? AND status IN ('queued', 'running', 'awaiting_approval', 'paused')",
    )
    .bind(workflow_id)
    .fetch_one(&mut *transaction)
    .await?;
    if existing > 0 {
        return Err(AppError::Terminal(
            "já existe uma execução ativa para este workflow".into(),
        ));
    }

    let run_id = Uuid::new_v4().to_string();
    let status = if workflow.mode == "manual" {
        "awaiting_approval"
    } else {
        "queued"
    };
    let now = Utc::now().to_rfc3339();
    // O encerramento do app reconcilia execuções ativas como "interrupted".
    // Ao iniciar outra, rearmamos apenas nós interrompidos; o histórico concluído permanece.
    sqlx::query(
        "UPDATE workflow_nodes SET status = 'pending', error = NULL, updated_at = ? WHERE workflow_id = ? AND status = 'interrupted'",
    )
    .bind(&now)
    .bind(workflow_id)
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "INSERT INTO workflow_runs (id, workflow_id, status, created_at) VALUES (?, ?, ?, ?)",
    )
    .bind(&run_id)
    .bind(workflow_id)
    .bind(status)
    .bind(&now)
    .execute(&mut *transaction)
    .await?;
    if workflow.mode == "manual" {
        sqlx::query("INSERT INTO workflow_approvals (id, workflow_id, run_id, status, reason, requested_at) VALUES (?, ?, ?, 'pending', ?, ?)")
            .bind(Uuid::new_v4().to_string())
            .bind(&workflow.id)
            .bind(&run_id)
            .bind("Aprovação necessária para iniciar a próxima etapa do workflow")
            .bind(&now)
            .execute(&mut *transaction)
            .await?;
    }
    sqlx::query("UPDATE workflows SET status = ?, updated_at = ? WHERE id = ?")
        .bind(status)
        .bind(&now)
        .bind(workflow_id)
        .execute(&mut *transaction)
        .await?;
    let run = sqlx::query_as::<_, WorkflowRunRecord>(
        "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
    )
    .bind(&run_id)
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok((workflow, run))
}

#[tauri::command]
async fn approve_workflow_step(
    app: AppHandle,
    run_id: String,
    state: State<'_, AppState>,
) -> Result<WorkflowRunRecord, AppError> {
    let database = pool(&state)?;
    let status = sqlx::query_scalar::<_, String>("SELECT status FROM workflow_runs WHERE id = ?")
        .bind(&run_id)
        .fetch_optional(&database)
        .await?
        .ok_or_else(|| AppError::Terminal("execução de workflow não encontrada".into()))?;
    if status != "awaiting_approval" {
        return Err(AppError::Terminal(
            "a execução não está aguardando aprovação".into(),
        ));
    }
    let decided_at = Utc::now().to_rfc3339();
    let mut transaction = database.begin().await?;
    let claimed_approval = sqlx::query(
        "UPDATE workflow_approvals SET status = 'approved', decided_at = ?, decided_by = 'user' WHERE run_id = ? AND status = 'pending'",
    )
    .bind(&decided_at)
    .bind(&run_id)
    .execute(&mut *transaction)
    .await?;
    let claimed_run = sqlx::query(
        "UPDATE workflow_runs SET status = 'running' WHERE id = ? AND status = 'awaiting_approval'",
    )
    .bind(&run_id)
    .execute(&mut *transaction)
    .await?;
    if claimed_approval.rows_affected() != 1 || claimed_run.rows_affected() != 1 {
        transaction.rollback().await?;
        return Err(AppError::Terminal(
            "a transição manual já foi aprovada ou não está mais disponível".into(),
        ));
    }
    transaction.commit().await?;
    let run = sqlx::query_as::<_, WorkflowRunRecord>(
        "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
    )
    .bind(&run_id)
    .fetch_one(&database)
    .await?;
    let run_id_for_task = run_id.clone();
    let database_for_task = database.clone();
    let agents = state.agents.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) =
            execute_workflow_run(app, database_for_task, agents, run_id_for_task, true).await
        {
            tracing::warn!(%error, "execução manual de workflow falhou");
        }
    });
    Ok(run)
}

#[tauri::command]
async fn cancel_workflow(
    run_id: String,
    state: State<'_, AppState>,
) -> Result<WorkflowRunRecord, AppError> {
    let database = pool(&state)?;
    let run = sqlx::query_as::<_, WorkflowRunRecord>(
        "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
    )
    .bind(&run_id)
    .fetch_optional(&database)
    .await?
    .ok_or_else(|| AppError::Terminal("execução de workflow não encontrada".into()))?;
    if matches!(run.status.as_str(), "completed" | "failed" | "cancelled") {
        return Ok(run);
    }
    let now = Utc::now().to_rfc3339();
    if !mark_workflow_cancelled(&database, &run.workflow_id, &run_id, &now).await? {
        return Ok(sqlx::query_as::<_, WorkflowRunRecord>(
            "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
        )
        .bind(run_id)
        .fetch_one(&database)
        .await?);
    }
    let session_ids = sqlx::query_scalar::<_, String>(
        "SELECT agent_session_id FROM workflow_node_runs WHERE run_id = ? AND status = 'cancelled' AND agent_session_id IS NOT NULL",
    )
    .bind(&run_id)
    .fetch_all(&database)
    .await?;
    if let Ok(sessions) = state.agents.lock() {
        for session_id in session_ids {
            if let Some(session) = sessions.get(&session_id) {
                if let Ok(mut child) = session.child.lock() {
                    let _ = child.kill();
                }
            }
        }
    }
    Ok(sqlx::query_as::<_, WorkflowRunRecord>(
        "SELECT id, workflow_id, status, started_at, ended_at, created_at FROM workflow_runs WHERE id = ?",
    )
    .bind(run_id)
    .fetch_one(&database)
    .await?)
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SetupGitStatus {
    pub git_installed: bool,
    pub git_version: Option<String>,
    /// Identidade global do Git (`git config --global`); nunca credenciais.
    pub user_name: Option<String>,
    pub user_email: Option<String>,
    pub gh_installed: bool,
    /// `gh auth status` local: indica sessão guardada, não consulta dados da conta.
    pub gh_authenticated: bool,
}

fn setup_command_output(program: &str, args: &[&str]) -> Option<String> {
    let mut command = Command::new(program);
    command.args(args);
    let output = run_command_output(&mut command, Duration::from_secs(8)).ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_string())
}

/// Descoberta somente leitura para o onboarding: não altera configuração nem toca a rede de propósito.
#[tauri::command]
async fn setup_git_status() -> Result<SetupGitStatus, AppError> {
    tokio::task::spawn_blocking(|| {
        let git_version = setup_command_output("git", &["--version"]);
        let global = |key: &str| {
            setup_command_output("git", &["config", "--global", "--get", key])
                .filter(|value| !value.is_empty())
        };
        let gh_installed = setup_command_output("gh", &["--version"]).is_some();
        let gh_authenticated = gh_installed
            && Command::new("gh")
                .args(["auth", "status", "--hostname", "github.com"])
                .output()
                .map(|output| output.status.success())
                .unwrap_or(false);
        SetupGitStatus {
            git_installed: git_version.is_some(),
            git_version,
            user_name: global("user.name"),
            user_email: global("user.email"),
            gh_installed,
            gh_authenticated,
        }
    })
    .await
    .map_err(|error| AppError::Terminal(error.to_string()))
}

/// Login público da conta do `gh`. Só deve ser chamado depois que o usuário escolher usar a configuração existente.
#[tauri::command]
async fn setup_github_login() -> Result<Option<String>, AppError> {
    tokio::task::spawn_blocking(|| {
        setup_command_output("gh", &["api", "user", "--jq", ".login"])
            .filter(|login| !login.is_empty() && login.len() < 64)
    })
    .await
    .map_err(|error| AppError::Terminal(error.to_string()))
}

/// Marcos de inicialização enviados pelo frontend (somente nomes fixos, nunca dados do usuário).
#[tauri::command]
fn log_frontend_boot(stage: String, elapsed_ms: u32) {
    const KNOWN: &[&str] = &[
        "html-parsed",
        "react-mounted",
        "runtime-ready",
        "runtime-failed",
        "startup-ready",
    ];
    if KNOWN.contains(&stage.as_str()) {
        info!(target: "cactos::boot", "frontend {stage} +{elapsed_ms}ms");
    }
}

fn window_intersects_monitor(window: (i32, i32, u32, u32), monitor: (i32, i32, u32, u32)) -> bool {
    let (window_x, window_y, window_width, window_height) = window;
    let (monitor_x, monitor_y, monitor_width, monitor_height) = monitor;
    let left = i64::from(window_x).max(i64::from(monitor_x));
    let top = i64::from(window_y).max(i64::from(monitor_y));
    let right = (i64::from(window_x) + i64::from(window_width))
        .min(i64::from(monitor_x) + i64::from(monitor_width));
    let bottom = (i64::from(window_y) + i64::from(window_height))
        .min(i64::from(monitor_y) + i64::from(monitor_height));
    let visible_width = right.saturating_sub(left);
    let visible_height = bottom.saturating_sub(top);

    // Preserve ordinary partially clipped placement, but recover windows that
    // have too little visible area to be grabbed and moved by the user.
    visible_width >= i64::from(window_width.min(120))
        && visible_height >= i64::from(window_height.min(40))
}

fn qa_webview_store_identifier(bundle_identifier: &str) -> [u8; 16] {
    // FNV-1a 128-bit derives a stable WebKit store ID per QA bundle. A shared
    // fixed ID made separate QA app-data directories reuse WebKit localStorage.
    let hash = bundle_identifier.bytes().fold(
        0x6c62_272e_07bb_0142_62b8_2175_6295_c58du128,
        |hash, byte| {
            (hash ^ u128::from(byte)).wrapping_mul(0x0000_0000_0100_0000_0000_0000_0000_013bu128)
        },
    );
    hash.to_be_bytes()
}

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter("cactos_ide=info,cactos=info")
        .with_target(false)
        .compact()
        .init();
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init());
    if let (Some(public_key), Some(_endpoint)) = (
        option_env!("CACTOS_UPDATER_PUBLIC_KEY"),
        option_env!("CACTOS_UPDATER_ENDPOINT"),
    ) {
        let updater = tauri_plugin_updater::Builder::new()
            .pubkey(public_key)
            .build();
        builder = builder.plugin(updater);
    }
    let mut context = tauri::generate_context!();
    #[cfg(debug_assertions)]
    if option_env!("CACTOS_QA_DATA_STORE").is_some() {
        let bundle_identifier = context.config().identifier.clone();
        if let Some(window) = context.config_mut().app.windows.first_mut() {
            // Isola o WKWebsiteDataStore por bundle QA; diretórios separados sem
            // store IDs distintos ainda compartilhavam localStorage no WebKit.
            window.data_store_identifier = Some(qa_webview_store_identifier(&bundle_identifier));
        }
    }
    builder
        .setup(|app| {
            notifications::install(app.handle());
            qa::start(app.handle());
            install_background_tray(app)?;
            let Some(window) = app.get_webview_window("main") else {
                info!(target: "cactos::boot", "main webview window was not created");
                return Ok(());
            };

            // Garante a titlebar integrada (luzes do macOS na mesma faixa da marca) mesmo quando a janela vem de
            // uma config que substituiu `app.windows` (arrays do --config são trocados por inteiro, não mesclados).
            #[cfg(target_os = "macos")]
            {
                let _ = window.set_title_bar_style(tauri::TitleBarStyle::Overlay);
                let _ = window.set_title("");
            }

            let close_window = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = close_window.hide();
                }
            });

            let position = window.outer_position();
            let size = window.outer_size();
            if let (Ok(position), Ok(size)) = (position, size) {
                let monitors = window.available_monitors().unwrap_or_default();
                info!(
                    target: "cactos::boot",
                    "main window geometry at setup ({},{} {}x{}), available monitors: {}",
                    position.x,
                    position.y,
                    size.width,
                    size.height,
                    monitors.len()
                );
                let visible = monitors.iter().any(|monitor| {
                    let monitor_position = monitor.position();
                    let monitor_size = monitor.size();
                    info!(
                        target: "cactos::boot",
                        "monitor geometry ({},{} {}x{})",
                        monitor_position.x,
                        monitor_position.y,
                        monitor_size.width,
                        monitor_size.height
                    );
                    window_intersects_monitor(
                        (position.x, position.y, size.width, size.height),
                        (
                            monitor_position.x,
                            monitor_position.y,
                            monitor_size.width,
                            monitor_size.height,
                        ),
                    )
                });

                if !visible {
                    if let Some(monitor) = window.primary_monitor()? {
                        let monitor_position = monitor.position();
                        let monitor_size = monitor.size();
                        let x = i64::from(monitor_position.x)
                            + (i64::from(monitor_size.width)
                                - i64::from(size.width.min(monitor_size.width)))
                                / 2;
                        let y = i64::from(monitor_position.y)
                            + (i64::from(monitor_size.height)
                                - i64::from(size.height.min(monitor_size.height)))
                                / 2;
                        window.set_position(PhysicalPosition::new(x as i32, y as i32))?;
                        info!(
                            target: "cactos::boot",
                            "main window was outside available monitors; moved to primary monitor"
                        );
                    }
                } else {
                    info!(
                        target: "cactos::boot",
                        "main window intersects an available monitor ({},{} {}x{})",
                        position.x,
                        position.y,
                        size.width,
                        size.height
                    );
                }
            } else {
                info!(target: "cactos::boot", "main window geometry unavailable during setup");
            }
            Ok(())
        })
        .on_page_load(|webview, payload| {
            // Diagnóstico de WebView em branco: registra quando a página começa e termina de carregar.
            let stage = match payload.event() {
                tauri::webview::PageLoadEvent::Started => "started",
                tauri::webview::PageLoadEvent::Finished => "finished",
            };
            info!(
                target: "cactos::boot",
                "webview {} page {stage} ({})",
                webview.label(),
                payload.url().scheme()
            );
        })
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            log_frontend_boot,
            qa::qa_report,
            tenancy::tenancy_list,
            tenancy::tenancy_active,
            tenancy::tenancy_set_active,
            tenancy::tenancy_create_local,
            tenancy::tenancy_rename_local,
            tenancy::tenancy_delete_local,
            tenancy::tenancy_sync,
            tenancy::tenancy_forget,
            tenancy::tenancy_orphans,
            notifications::notification_prefs_get,
            notifications::notification_send_test,
            open_system_notification_settings,
            notifications::notification_entries_list,
            notifications::notification_entry_mark_read,
            notifications::notification_terminal_attention,
            profiles::profile_get,
            orch_commands::flow_templates,
            orch_commands::flow_list,
            orch_commands::flow_save,
            orch_commands::flow_from_template,
            orch_commands::flow_delete,
            orch_commands::flow_duplicate,
            orch_commands::flow_export,
            orch_commands::flow_import,
            orch_commands::flow_run_start,
            orch_commands::flow_runs,
            orch_commands::flow_run_cancel,
            orch_commands::flow_run_decide,
            workspace_context::workspace_memory_list,
            workspace_context::workspace_memory_save,
            workspace_context::workspace_memory_archive,
            secrets::workspace_secret_set,
            secrets::workspace_secret_exists,
            secrets::workspace_secret_delete,
            profiles::profile_set,
            profiles::org_policy_cache,
            notifications::notification_pref_set,
            setup_git_status,
            setup_github_login,
            updater_status,
            platform_info,
            load_cactos_session_token,
            store_cactos_session_token,
            delete_cactos_session_token,
            update_safety,
            initialize_runtime,
            list_projects,
            archive_project,
            touch_project,
            create_project,
            add_existing_project,
            create_remote_project,
            clone_project,
            create_workspace,
            list_workspaces,
            rename_workspace,
            open_in_iterm,
            agent_detection::check_agent_auth,
            agent_detection::clear_agent_executable_override,
            agent_detection::detect_agent_cli,
            agent_detection::probe_executable,
            agent_models::list_agent_models,
            agent_usage::agent_usage,
            agent_activity::scan_agent_processes,
            mcp_hub::mcp_hub_list,
            mcp_hub::mcp_hub_save,
            mcp_hub::mcp_hub_delete,
            mcp_hub::mcp_hub_test,
            mcp_hub::mcp_hub_scan_clients,
            mcp_hub::mcp_hub_import,
            mcp_hub::mcp_hub_sync_preview,
            mcp_hub::mcp_hub_sync_apply,
            mcp_hub::mcp_hub_backups,
            mcp_hub::mcp_hub_restore,
            mcp_inject::mcp_hub_prepare_session,
            mcp_inject::mcp_hub_session_preview,
            mcp_inject::mcp_hub_agent_support,
            mcp_inject::mcp_hub_release_session,
            media::media_save_bytes,
            media::media_import_file,
            media::media_capture_screenshot,
            media::media_preview,
            media::media_export,
            media::media_transcribe,
            media::media_detect_transcriber,
            media::media_detect_model,
            media::media_agent_support,
            media::media_open_privacy_settings,
            media::media_usage,
            media::media_clear,
            media::media_delete,
            checkpoints::checkpoint_create,
            checkpoints::checkpoint_list,
            checkpoints::checkpoint_changes,
            checkpoints::checkpoint_original,
            checkpoints::checkpoint_file_diff,
            checkpoints::checkpoint_restore,
            checkpoints::checkpoint_delete,
            checkpoints::checkpoint_prune,
            checkpoints::checkpoint_overlap,
            checkpoints::git_merge_conflicts,
            browser::browser_probe,
            browser::open_browser_window,
            browser::browser_window_action,
            browser::close_browser_window,
            browser::browser_window_exists,
            browser::browser_embed_sync,
            attachment_info,
            attachment_preview,
            reveal_attachment,
            import_task_attachment,
            delete_task_attachment,
            write_text_export,
            delete_workspace,
            duplicate_workspace,
            list_directory,
            read_file,
            read_project_image,
            write_file,
            create_file,
            agent_write_file,
            watch_project_files,
            unwatch_project_files,
            create_terminal,
            create_agent_login_terminal,
            create_ssh_terminal,
            attach_terminal,
            inspect_vscode_settings,
            start_oauth_callback,
            take_terminal_buffer,
            write_terminal,
            resize_terminal,
            terminate_terminal,
            terminal_set_agent,
            list_terminals,
            start_process,
            agent_execute_command,
            stop_process,
            restart_process,
            list_processes,
            machine_resource_snapshot,
            check_process_health,
            detect_environment,
            set_environment_item_status,
            configure_environment_item,
            start_language_server,
            send_language_server_message,
            stop_language_server,
            start_debug_adapter,
            send_debug_adapter_message,
            stop_debug_adapter,
            detect_remote_agents,
            git_status,
            git_branches,
            git_checkout,
            git_create_branch,
            git_fetch,
            git_pull,
            git_push,
            git_worktrees,
            git_remote_url,
            git_create_worktree,
            git_history,
            github_auth_status,
            github_repositories,
            github_pull_requests,
            github_task_action,
            github_project_task_action,
            list_task_connections,
            list_task_containers,
            list_external_tasks,
            link_external_task,
            upsert_external_tasks,
            disconnect_task_connection,
            sync_github_issues,
            sync_github_projects,
            github_create_pull_request,
            remote_git,
            remote_gh,
            git_diff,
            git_show_file,
            git_stage,
            git_unstage,
            git_commit,
            workspace_tools::search_content,
            workspace_tools::search_file_names,
            workspace_tools::cancel_search,
            workspace_tools::create_directory,
            workspace_tools::rename_path,
            workspace_tools::delete_path,
            workspace_tools::copy_path,
            workspace_tools::reveal_in_file_manager,
            workspace_tools::git_numstat,
            workspace_tools::git_file_diff,
            workspace_tools::git_discard,
            workspace_tools::git_identity,
            workspace_tools::git_refs,
            workspace_tools::git_compare,
            workspace_tools::git_show_file_at,
            workspace_tools::git_check_ignored,
            workspace_tools::git_apply_hunk,
            host_processes::list_listening_ports,
            host_processes::terminate_host_process,
            host_processes::pause_host_process,
            search_project,
            detect_agents,
            get_permission_policy,
            set_permission_profile,
            set_permission_scope,
            list_approvals,
            resolve_approval,
            orch_commands::orch_agents,
            orch_commands::orch_snapshot,
            orch_commands::orch_task_events,
            orch_commands::orch_task_create,
            orch_commands::orch_task_update,
            orch_commands::orch_task_assign,
            orch_commands::orch_task_delete,
            orch_commands::orch_task_start,
            orch_commands::orch_task_cancel,
            orch_commands::orch_adopt_session,
            orch_commands::orch_task_session_history,
            orch_commands::orch_task_replan,
            orch_commands::orch_task_message,
            orch_commands::orch_task_verify,
            orch_commands::orch_task_approve_criterion,
            orch_commands::orch_task_complete,
            orch_commands::orch_task_review,
            orch_commands::orch_task_integrate,
            orch_commands::orch_task_remove_worktree,
            orch_commands::orch_task_suggest,
            orch_commands::orch_memory_save,
            orch_commands::orch_memory_archive,
            orch_commands::orch_memory_history,
            orch_commands::orch_team_save,
            orch_commands::orch_team_delete,
            orch_commands::orch_settings_set,
            orch_commands::orch_plan_start,
            orch_commands::orch_plan_commit,
            orch_commands::orch_plan_discard,
            orch_commands::orch_report,
            start_agent_session,
            resume_agent_session,
            import_cli_session,
            list_agent_sessions,
            list_agent_history,
            stop_agent_session,
            send_agent_message,
            list_agent_messages,
            update_agent_message,
            dispatch_agent_message,
            save_shared_context,
            list_shared_context,
            delete_shared_context,
            save_workspace_panel,
            save_workspace_panels,
            save_workspace_layout,
            list_workspace_panels,
            delete_workspace_panel,
            save_workspace_connection,
            list_workspace_connections,
            delete_workspace_connection,
            load_editor_state,
            save_editor_state,
            list_ssh_connections,
            list_ssh_directories,
            list_ssh_config_hosts,
            save_ssh_connection,
            delete_ssh_connection,
            test_ssh_connection,
            save_workflow,
            list_workflows,
            save_workflow_node,
            save_workflow_edge,
            list_workflow_graph,
            start_workflow,
            pause_workflow,
            resume_workflow,
            approve_workflow_step,
            cancel_workflow
        ])
        .run(context)
        .expect("erro ao executar Cactos IDE");
}

fn install_background_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::{
        image::Image,
        menu::{Menu, MenuItem, PredefinedMenuItem},
        tray::{TrayIconBuilder, TrayIconEvent},
        Manager,
    };

    let open = MenuItem::with_id(app, "open", "Abrir Cactos IDE", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let settings = MenuItem::with_id(app, "settings", "Configurações", true, None::<&str>)?;
    let updates = MenuItem::with_id(
        app,
        "updates",
        "Verificar atualizações…",
        true,
        None::<&str>,
    )?;
    let separator_quit = PredefinedMenuItem::separator(app)?;
    let quit_completely = MenuItem::with_id(
        app,
        "quit-completely",
        "Sair completamente…",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &separator,
            &settings,
            &updates,
            &separator_quit,
            &quit_completely,
            &quit,
        ],
    )?;
    let icon = Image::from_bytes(include_bytes!("../../public/brand/cactos-mark-white.png"))?;
    let app_handle = app.handle().clone();

    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("Cactos IDE está sendo executada em segundo plano")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" | "settings" | "updates" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                match event.id().as_ref() {
                    "settings" => {
                        let _ = app.emit("background-menu-action", "settings");
                    }
                    "updates" => {
                        let _ = app.emit("background-menu-action", "updates");
                    }
                    _ => {}
                }
            }
            "quit" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "quit-completely" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(move |_tray, event| {
            if matches!(event, TrayIconEvent::DoubleClick { .. }) {
                if let Some(window) = app_handle.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        })
        .build(app)?;

    Ok(())
}

#[cfg(test)]
mod tests {

    #[test]
    fn saida_do_pty_nao_corrompe_caractere_multibyte_partido_entre_leituras() {
        let texto = "╭──✦ Gemini ─ação 😀 ╯";
        let bytes = texto.as_bytes();
        // Qualquer ponto de corte, inclusive no meio de `─` (3 bytes) e do emoji (4 bytes).
        for corte in 0..=bytes.len() {
            let mut stream = Utf8Stream::default();
            let mut saida = stream.push(&bytes[..corte]);
            saida.push_str(&stream.push(&bytes[corte..]));
            assert_eq!(saida, texto, "corte em {corte}");
        }
        // Um byte por vez.
        let mut stream = Utf8Stream::default();
        let saida: String = bytes.iter().map(|byte| stream.push(&[*byte])).collect();
        assert_eq!(saida, texto);
        assert!(stream.pending.is_empty());
    }

    #[test]
    fn saida_do_pty_so_substitui_bytes_realmente_invalidos() {
        let mut stream = Utf8Stream::default();
        // 0xFF nunca é UTF-8 válido; o resto deve passar intacto, inclusive um `─` partido depois dele.
        let mut saida = stream.push(&[b'a', 0xFF, b'b', 0xE2, 0x94]);
        saida.push_str(&stream.push(&[0x80, b'c']));
        assert_eq!(saida, "a\u{FFFD}b─c");
        // Início de sequência seguido de byte inválido: o início incompleto vira U+FFFD e o byte seguinte é preservado.
        let mut stream = Utf8Stream::default();
        assert_eq!(stream.push(&[0xE2, b'x']), "\u{FFFD}x");
        assert_eq!(stream.push(&[]), "");
    }

    #[test]
    fn fim_do_pty_nao_descarta_sequencia_utf8_incompleta() {
        let mut stream = Utf8Stream::default();
        assert_eq!(stream.push(&[0xE2, 0x94]), "");
        assert_eq!(stream.finish(), "\u{FFFD}");
        assert_eq!(stream.finish(), "");
    }

    #[test]
    fn terminal_embutido_tem_cores_completas_e_nao_herda_marcadores_de_outra_sessao() {
        let mut command = CommandBuilder::new("sh");
        for (key, value) in [
            ("NO_COLOR", "1"),
            ("FORCE_COLOR", "0"),
            ("CLAUDE_CODE_CHILD_SESSION", "1"),
            ("CLAUDECODE", "1"),
            ("TERM", "dumb"),
            ("MINHA_VARIAVEL", "fica"),
        ] {
            command.env(key, value);
        }
        // O ambiente do processo de teste pode já ter locale (ex.: C.UTF-8 na CI); parte de um app aberto pelo Finder.
        command.env_remove("LANG");
        command.env_remove("LC_CTYPE");
        apply_terminal_environment(&mut command);
        let get = |key: &str| {
            command
                .get_env(key)
                .map(|v| v.to_string_lossy().into_owned())
        };
        assert_eq!(get("TERM").as_deref(), Some("xterm-256color"));
        assert_eq!(get("COLORTERM").as_deref(), Some("truecolor"));
        for removed in [
            "NO_COLOR",
            "FORCE_COLOR",
            "CLAUDE_CODE_CHILD_SESSION",
            "CLAUDECODE",
        ] {
            assert_eq!(get(removed), None, "{removed} não deve chegar ao terminal");
        }
        assert_eq!(
            get("MINHA_VARIAVEL").as_deref(),
            Some("fica"),
            "o resto do ambiente do usuário é preservado"
        );
        assert_eq!(get("LANG").as_deref(), Some("en_US.UTF-8"));
        assert_eq!(get("LC_CTYPE").as_deref(), Some("en_US.UTF-8"));
    }

    use super::*;

    #[test]
    fn mcp_do_claude_vem_antes_de_p_para_nao_engolir_o_prompt() {
        let mcp = vec!["--mcp-config".to_string(), "/tmp/m.json".to_string()];
        for sandbox in ["read-only", "workspace-write"] {
            let args = claude_args_with_mcp(&mcp, sandbox, PermissionMode::Ask, Some("sessao-1"));
            assert_eq!(&args[..2], ["--mcp-config", "/tmp/m.json"]);
            assert_eq!(args[2], "-p", "a flag seguinte encerra o valor variádico");
            let sem = claude_args_with_mcp(&[], sandbox, PermissionMode::Ask, None);
            assert_eq!(sem[0], "-p");
        }
    }

    #[test]
    fn gravacao_recusa_sobrescrever_arquivo_alterado_fora_da_ide() {
        let dir = std::env::temp_dir().join(format!("cactos-guard-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.txt");
        std::fs::write(&file, "versão do agente\n").unwrap();
        // o editor abriu "v1" mas o agente já gravou outra coisa
        let error = check_expected_content(&file, Some("v1\n"), "a.txt").unwrap_err();
        assert!(matches!(&error, AppError::FileConflict(path) if path == "a.txt"));
        assert!(error
            .to_string()
            .starts_with("o arquivo mudou no disco desde que foi aberto"));
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "versão do agente\n",
            "a checagem nunca escreve"
        );
        // disco igual ao que o editor viu: pode gravar
        assert!(check_expected_content(&file, Some("versão do agente\n"), "a.txt").is_ok());
        // sem verificação (chamadas antigas): comportamento anterior
        assert!(check_expected_content(&file, None, "a.txt").is_ok());
        // arquivo apagado por fora: conflito se o editor tinha conteúdo; arquivo novo vazio passa
        std::fs::remove_file(&file).unwrap();
        assert!(matches!(
            check_expected_content(&file, Some("v1\n"), "a.txt"),
            Err(AppError::FileConflict(_))
        ));
        assert!(check_expected_content(&file, Some(""), "a.txt").is_ok());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn imagens_do_codex_vem_antes_das_flags_para_nao_engolir_o_prompt() {
        let images = vec![
            "--image".to_string(),
            "/m/a.png".to_string(),
            "--image".to_string(),
            "/m/b.png".to_string(),
        ];
        let mut start: Vec<String> = [
            "exec",
            "--json",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
        ]
        .map(String::from)
        .to_vec();
        insert_image_args(&mut start, 1, &images);
        start.push("o prompt".into());
        assert_eq!(
            &start[..6],
            ["exec", "--image", "/m/a.png", "--image", "/m/b.png", "--json"]
        );
        assert_eq!(start.last().unwrap(), "o prompt");
        let mut resume: Vec<String> = ["exec", "resume", "--json", "id-1"]
            .map(String::from)
            .to_vec();
        insert_image_args(&mut resume, 2, &images);
        assert_eq!(&resume[..4], ["exec", "resume", "--image", "/m/a.png"]);
        let mut none = vec!["exec".to_string()];
        insert_image_args(&mut none, 1, &[]);
        assert_eq!(none, ["exec"]);
    }

    #[test]
    fn agentes_headless_respeitam_sandbox_e_nao_interpretam_prompt_como_flag() {
        let hostil = "--yolo; rm -rf /";
        for (id, ..) in HEADLESS_AGENTS {
            for sandbox in ["read-only", "workspace-write"] {
                let args =
                    headless_agent_args(id, sandbox, hostil, Some("modelo-1"), false).unwrap();
                assert!(
                    !args.iter().any(|a| [
                        "--yolo",
                        "--force",
                        "--allow-all",
                        "--always-approve",
                        "--dangerously-skip-permissions",
                        "-a",
                        "--trust-all-tools",
                        "--allow-all-paths",
                        "--allow-all-urls",
                        "bypassPermissions"
                    ]
                    .contains(&a.as_str())),
                    "{id} {sandbox}: {args:?}"
                );
                // o prompt só aparece como valor de flag (`--flag=…`) ou depois de `--`
                let posicao = args.iter().position(|a| a.contains(hostil)).unwrap();
                let valor_de_flag = args[posicao].starts_with("--") && args[posicao].contains('=');
                assert!(valor_de_flag || args[posicao - 1] == "--", "{id}: {args:?}");
            }
        }
        assert!(headless_agent_args("claude", "read-only", "x", None, false).is_err());
    }

    #[test]
    fn agentes_headless_mapeiam_leitura_escrita_e_continuacao() {
        let a = |id: &str, sb: &str, resume: bool| {
            headless_agent_args(id, sb, "oi", None, resume).unwrap()
        };
        let tem = |args: &[String], par: &[&str]| {
            args.windows(par.len())
                .any(|w| w.iter().zip(par).all(|(x, y)| x == y))
        };
        assert!(a("copilot", "read-only", false).contains(&"--deny-tool=write".to_string()));
        assert!(!a("copilot", "workspace-write", false).contains(&"--deny-tool=write".to_string()));
        assert!(a("copilot", "workspace-write", false).contains(&"--deny-tool=shell".to_string()));
        assert!(tem(
            &a("cursor-agent", "read-only", false),
            &["--mode", "plan"]
        ));
        assert!(tem(
            &a("cursor-agent", "workspace-write", false),
            &["--sandbox", "enabled"]
        ));
        assert!(a("kiro-cli", "read-only", false).contains(&"--trust-tools=fs_read".to_string()));
        assert!(a("kiro-cli", "workspace-write", false)
            .contains(&"--trust-tools=fs_read,fs_write".to_string()));
        assert!(tem(
            &a("antigravity", "workspace-write", false),
            &["--mode", "accept-edits"]
        ));
        assert!(tem(
            &a("grok", "read-only", false),
            &["--permission-mode", "plan"]
        ));
        assert!(tem(
            &a("grok", "workspace-write", false),
            &["--permission-mode", "acceptEdits"]
        ));
        assert!(a("grok", "read-only", true).contains(&"--continue".to_string()));
        assert!(!a("grok", "read-only", false).contains(&"--continue".to_string()));
        assert!(a("kiro-cli", "read-only", true).contains(&"--resume".to_string()));
        // o schema do front só aceita estas capacidades; qualquer outra invalida a detecção inteira
        for agent in HEADLESS_AGENTS {
            let adapter = headless_adapter(agent.0).unwrap();
            assert!(adapter.capabilities.iter().all(|c| [
                "headless",
                "streaming-events",
                "session-resume",
                "process-cancellation"
            ]
            .contains(&c.as_str())));
        }
        assert!(headless_adapter("copilot").is_some() && headless_adapter("codex").is_none());
        assert!(headless_adapter("cline").is_none());
        assert!(headless_adapter("mistral-vibe").is_none());
    }

    #[test]
    fn strip_ansi_remove_cores_cursor_e_osc() {
        assert_eq!(strip_ansi("\u{1b}[1;32mok\u{1b}[0m texto"), "ok texto");
        assert_eq!(strip_ansi("a\u{1b}]0;titulo\u{7}b\r"), "ab");
        assert_eq!(strip_ansi("\u{1b}[2K\u{1b}[1Gpronto"), "pronto");
        assert_eq!(strip_ansi("sem escapes"), "sem escapes");
    }

    #[test]
    fn detecta_janela_fora_de_todos_os_monitores() {
        assert!(!window_intersects_monitor(
            (35, -966, 1380, 900),
            (0, 0, 1470, 900)
        ));
    }

    #[test]
    fn preserva_janela_visivel_e_monitor_com_origem_negativa() {
        assert!(window_intersects_monitor(
            (35, 33, 1380, 900),
            (0, 0, 1470, 900)
        ));
        assert!(window_intersects_monitor(
            (-1800, 40, 1200, 800),
            (-1920, 0, 1920, 1080)
        ));
    }

    #[test]
    fn trata_janela_quase_inacessivel_como_fora_da_area_util() {
        assert!(!window_intersects_monitor(
            (1450, 880, 1380, 900),
            (0, 0, 1470, 900)
        ));
        assert!(window_intersects_monitor(
            (1330, 820, 1380, 900),
            (0, 0, 1470, 900)
        ));
    }

    #[test]
    fn identifica_store_webkit_qa_por_bundle_sem_compartilhar_estado() {
        let first = qa_webview_store_identifier("dev.cactoside.qa-one");
        assert_eq!(first, qa_webview_store_identifier("dev.cactoside.qa-one"));
        assert_ne!(first, qa_webview_store_identifier("dev.cactoside.qa-two"));
        assert_ne!(
            first,
            qa_webview_store_identifier("dev.workflowide.desktop")
        );
    }

    fn test_root(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("cactos-ide-{name}-{}", Uuid::new_v4()))
    }

    #[test]
    fn qa_path_scope_allows_fixture_and_rejects_outside_paths() {
        let root = test_root("qa-scope");
        let fixture = root.join("fixture");
        let outside = root.join("outside");
        fs::create_dir_all(&fixture).expect("criar fixture QA");
        fs::create_dir_all(&outside).expect("criar pasta externa temporária");

        assert!(qa_path_within_root(&fixture.join("new-project"), &fixture)
            .expect("validar novo projeto no fixture"));
        assert!(qa_path_within_root(&fixture, &fixture).expect("validar raiz do fixture"));
        assert!(!qa_path_within_root(&outside, &fixture).expect("validar pasta fora do fixture"));

        fs::remove_dir_all(root).expect("remover somente a árvore temporária criada pelo teste");
    }

    #[cfg(unix)]
    #[test]
    fn qa_path_scope_resolve_symlinks_before_allowing_project() {
        use std::os::unix::fs::symlink;

        let root = test_root("qa-scope-symlink");
        let fixture = root.join("fixture");
        let outside = root.join("outside");
        fs::create_dir_all(&fixture).expect("criar fixture QA");
        fs::create_dir_all(&outside).expect("criar pasta externa temporária");
        symlink(&outside, fixture.join("escape")).expect("criar symlink temporário");

        assert!(!qa_path_within_root(&fixture.join("escape"), &fixture)
            .expect("canonicalizar symlink QA"));

        fs::remove_dir_all(root).expect("remover somente a árvore temporária criada pelo teste");
    }

    #[test]
    fn plataforma_reporta_so_e_arquitetura_do_binario_nativo() {
        let platform = platform_info();
        assert_eq!(platform.os, std::env::consts::OS);
        assert_eq!(platform.architecture, std::env::consts::ARCH);
    }

    #[cfg(unix)]
    #[test]
    fn pty_local_executa_shell_interativo_em_diretorio_com_espacos() {
        let root = test_root("pty with spaces");
        fs::create_dir_all(&root).expect("criar projeto temporário");
        let root = fs::canonicalize(root).expect("normalizar caminho do projeto temporário");
        let script = "read input; printf 'CACTOS_PTY:%s:%s\\n' \"$input\" \"$PWD\"";
        let mut pty = spawn_terminal_pty("/bin/sh", &["-c".into(), script.into()], &root, 24, 80)
            .expect("abrir PTY local real");
        pty.master
            .resize(PtySize {
                rows: 40,
                cols: 120,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("redimensionar PTY");

        let (output_sender, output_receiver) = std::sync::mpsc::channel();
        let mut reader = pty.reader;
        std::thread::spawn(move || {
            let mut output = String::new();
            let result = reader.read_to_string(&mut output).map(|_| output);
            let _ = output_sender.send(result);
        });
        let mut writer = pty.writer;
        writer
            .write_all(b"entrada-de-qa\n")
            .expect("escrever no stdin do PTY");
        writer.flush().expect("flush do stdin do PTY");
        drop(writer);

        let output = output_receiver
            .recv_timeout(Duration::from_secs(5))
            .expect("PTY deve terminar sem travar")
            .expect("ler saída do PTY");
        let status = pty.child.wait().expect("aguardar shell do PTY");
        assert!(status.success(), "shell terminou com {status}");
        assert!(
            output.contains(&format!("CACTOS_PTY:entrada-de-qa:{}", root.display())),
            "saída do PTY não continha o marcador e cwd esperado: {output:?}"
        );
        fs::remove_dir_all(root).expect("remover projeto temporário");
    }

    #[cfg(unix)]
    #[test]
    fn pty_reporta_codigo_de_saida_zero_e_nao_zero() {
        let root = test_root("pty exit codes");
        fs::create_dir_all(&root).expect("criar projeto temporário");
        let root = fs::canonicalize(root).expect("normalizar diretório temporário");

        for expected_code in [0, 7] {
            let pty = spawn_terminal_pty(
                "/bin/sh",
                &["-c".into(), format!("exit {expected_code}")],
                &root,
                24,
                80,
            )
            .expect("iniciar processo de teste no PTY");
            let mut reader = pty.reader;
            let mut output = Vec::new();
            reader
                .read_to_end(&mut output)
                .expect("drenar saída do PTY");
            let child = Arc::new(Mutex::new(pty.child));
            assert_eq!(terminal_exit_code(&child), Some(expected_code));
        }

        fs::remove_dir_all(root).expect("remover projeto temporário");
    }

    #[cfg(windows)]
    #[test]
    fn pty_windows_conpty_executa_cmd_interativo_em_diretorio_com_espacos() {
        let root = test_root("pty with spaces");
        fs::create_dir_all(&root).expect("criar projeto temporário");
        let mut pty = spawn_terminal_pty(
            &default_shell(),
            &[
                "/Q".into(),
                "/D".into(),
                "/V:ON".into(),
                "/C".into(),
                "set /p input= & echo CACTOS_PTY:!input!".into(),
            ],
            &root,
            24,
            80,
        )
        .expect("abrir ConPTY local real");
        pty.master
            .resize(PtySize {
                rows: 40,
                cols: 120,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("redimensionar ConPTY");

        let (output_sender, output_receiver) = std::sync::mpsc::channel();
        let mut reader = pty.reader;
        std::thread::spawn(move || {
            let mut output = String::new();
            let result = reader.read_to_string(&mut output).map(|_| output);
            let _ = output_sender.send(result);
        });
        let mut writer = pty.writer;
        writer
            .write_all(b"entrada-de-qa\r\n")
            .expect("escrever no stdin do ConPTY");
        writer.flush().expect("flush do stdin do ConPTY");
        drop(writer);

        let output = output_receiver
            .recv_timeout(Duration::from_secs(10))
            .expect("ConPTY deve terminar sem travar")
            .expect("ler saída do ConPTY");
        let status = pty.child.wait().expect("aguardar cmd do ConPTY");
        assert!(status.success(), "cmd terminou com {status}");
        assert!(
            output.contains("CACTOS_PTY:entrada-de-qa"),
            "saída do ConPTY não continha o marcador esperado: {output:?}"
        );
        fs::remove_dir_all(root).expect("remover projeto temporário");
    }

    #[test]
    fn cofre_de_sessao_separa_bundle_qa_da_instalacao_e_valida_tokens() {
        assert_ne!(
            session_keyring_service("dev.cactoside.qa"),
            session_keyring_service("dev.workflowide.desktop")
        );
        assert_eq!(
            session_keyring_service("dev.cactoside.qa"),
            "dev.cactoside.qa.cactos-session"
        );
        assert!(validate_session_token("opaque-token_base64url").is_ok());
        assert!(validate_session_token("").is_err());
        assert!(validate_session_token("token\nmalformed").is_err());
        assert!(validate_session_token(&"x".repeat(MAX_SESSION_TOKEN_BYTES + 1)).is_err());
    }

    #[test]
    fn descobre_cline_e_vibe_com_nomes_posix_e_extensoes_windows_sem_executa_los() {
        let root = test_root("agent-cli-paths");
        fs::create_dir_all(&root).expect("criar PATH temporário");
        let cline = root.join("cline.EXE");
        let vibe = root.join("vibe.CMD");
        fs::write(&cline, "fixture").expect("criar fixture cline");
        fs::write(&vibe, "fixture").expect("criar fixture vibe");

        let path = Some(root.as_os_str().to_owned());
        let pathext = Some(std::ffi::OsString::from(".COM;.EXE;.BAT;.CMD"));
        assert_eq!(
            resolve_executable_path_with("cline", path.clone(), pathext.clone()).as_deref(),
            Some(cline.as_path())
        );
        assert_eq!(
            resolve_executable_path_with("vibe", path.clone(), pathext.clone()).as_deref(),
            Some(vibe.as_path())
        );

        // macOS/Linux: resolução sem extensão via PATH; nenhuma fixture é iniciada.
        let posix_cline = root.join("cline");
        let posix_vibe = root.join("vibe");
        fs::write(&posix_cline, "fixture").expect("criar fixture POSIX cline");
        fs::write(&posix_vibe, "fixture").expect("criar fixture POSIX vibe");
        assert_eq!(
            resolve_executable_path_with("cline", path.clone(), None).as_deref(),
            Some(posix_cline.as_path())
        );
        assert_eq!(
            resolve_executable_path_with("vibe", path, None).as_deref(),
            Some(posix_vibe.as_path())
        );
        fs::remove_dir_all(root).expect("remover PATH temporário");
    }

    #[test]
    fn catalogo_de_deteccao_marca_cline_e_vibe_disponiveis_sem_declarar_adapter_de_chat() {
        for (id, executable) in [("cline", "cline"), ("mistral-vibe", "vibe")] {
            let spec = ENVIRONMENT_TOOL_CATALOG
                .iter()
                .find(|spec| spec.id == id)
                .expect("agente no catálogo Rust");
            assert_eq!(spec.category, "agent");
            assert_eq!(spec.executable, executable);
            assert_eq!(spec.compatibility, "detected-only");

            let installed = environment_item_from_spec(
                *spec,
                "local",
                None,
                "2026-12-07T00:00:00Z",
                Some((
                    format!("/fixture/{executable}"),
                    Some("1.0.0".into()),
                    false,
                )),
                false,
            );
            let expected_path = format!("/fixture/{executable}");
            assert_eq!(installed.path.as_deref(), Some(expected_path.as_str()));
            assert_eq!(installed.status, "detected");

            let missing = environment_item_from_spec(
                *spec,
                "local",
                None,
                "2026-12-07T00:00:00Z",
                None,
                false,
            );
            assert_eq!(missing.path, None);
            assert_eq!(missing.compatibility, "unavailable");
        }
    }

    #[test]
    fn resolve_executavel_aplica_pathext_dentro_de_cada_diretorio_path() {
        let root = test_root("pathext");
        fs::create_dir_all(&root).expect("criar diretório de teste");
        let executable = root.join("cactos-test-tool.CMD");
        fs::write(&executable, "@echo off\r\n").expect("criar executável de teste");

        let resolved = resolve_executable_path_with(
            "cactos-test-tool",
            Some(root.as_os_str().to_owned()),
            Some(std::ffi::OsString::from(".COM;.EXE;.BAT;.CMD")),
        );

        assert_eq!(resolved.as_deref(), Some(executable.as_path()));
        fs::remove_dir_all(root).expect("remover diretório de teste");
    }

    #[test]
    fn descoberta_de_cline_e_vibe_respeita_path_e_pathext_sem_instalar_agentes() {
        let root = test_root("cline-vibe-discovery");
        fs::create_dir_all(&root).expect("criar diretório de teste");
        let cline = root.join("cline");
        let vibe = root.join("vibe");
        fs::write(&cline, "fixture").expect("criar fixture Cline");
        fs::write(&vibe, "fixture").expect("criar fixture Vibe");
        let path = Some(root.as_os_str().to_owned());
        assert_eq!(
            resolve_executable_path_with("cline", path.clone(), None).as_deref(),
            Some(cline.as_path())
        );
        assert_eq!(
            resolve_executable_path_with("vibe", path, None).as_deref(),
            Some(vibe.as_path())
        );
        fs::remove_file(&cline).expect("remover fixture POSIX Cline");
        fs::remove_file(&vibe).expect("remover fixture POSIX Vibe");

        let cline_cmd = root.join("cline.CMD");
        let vibe_cmd = root.join("vibe.CMD");
        fs::write(&cline_cmd, "@echo off\r\n").expect("criar shim Cline de teste");
        fs::write(&vibe_cmd, "@echo off\r\n").expect("criar shim Vibe de teste");
        let path = Some(root.as_os_str().to_owned());
        let pathext = Some(std::ffi::OsString::from(".COM;.EXE;.BAT;.CMD"));
        assert_eq!(
            resolve_executable_path_with("cline", path.clone(), pathext.clone()).as_deref(),
            Some(cline_cmd.as_path())
        );
        assert_eq!(
            resolve_executable_path_with("vibe", path, pathext).as_deref(),
            Some(vibe_cmd.as_path())
        );
        fs::remove_dir_all(root).expect("remover diretório de teste");
    }

    #[test]
    fn limita_replay_de_saida_do_terminal_sem_corromper_utf8() {
        let buffer = Arc::new(Mutex::new(String::new()));
        append_terminal_output(&buffer, &"a".repeat(TERMINAL_REPLAY_LIMIT + 32));
        append_terminal_output(&buffer, "🙂");
        let output = buffer.lock().expect("buffer de terminal").clone();
        assert!(output.len() <= TERMINAL_REPLAY_LIMIT + 4);
        assert!(output.ends_with("🙂"));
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
    fn criar_arquivo_recusa_sobrescrita_e_retorna_conflito_claro() {
        let root = test_root("create-file-conflict");
        fs::create_dir_all(&root).expect("criar raiz QA");
        let relative_path = "arquivo com espaços.md";
        create_local_project_file(root.to_str().unwrap(), relative_path)
            .expect("criar arquivo descartável");
        fs::write(root.join(relative_path), "conteúdo preservado").unwrap();

        let error = create_local_project_file(root.to_str().unwrap(), relative_path)
            .expect_err("não sobrescrever arquivo existente");
        assert!(matches!(error, AppError::FileExists(path) if path == relative_path));
        assert_eq!(
            fs::read_to_string(root.join(relative_path)).unwrap(),
            "conteúdo preservado"
        );
        fs::remove_dir_all(root).expect("remover somente raiz QA criada pelo teste");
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
    fn interpreta_status_git_nul_sem_aspas_e_renames() {
        let status =
            parse_git_status("## main\0?? QA Pause Test.md\0R  novo nome.md\0nome antigo.md\0");
        assert_eq!(status.branch, "main");
        assert_eq!(status.changes.len(), 2);
        assert_eq!(status.changes[0].path, "QA Pause Test.md");
        assert_eq!(status.changes[1].path, "novo nome.md");
        assert_eq!(status.changes[1].index_status, "R");
    }

    #[test]
    fn interpreta_branch_em_repositorio_sem_commits() {
        let status = parse_git_status("## No commits yet on main\0?? QA Pause Test.md\0");
        assert_eq!(status.branch, "main");
        assert_eq!(status.changes[0].path, "QA Pause Test.md");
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
    fn valida_configuracao_manual_de_executavel_e_argumentos() {
        let current_executable = std::env::current_exe().expect("executável de teste");
        let current_executable = current_executable.to_string_lossy();
        assert!(validate_manual_executable_path(&current_executable, false).is_ok());
        assert!(validate_manual_executable_path("agent com espaço", true).is_err());
        assert!(
            validate_manual_arguments(&["--format=json".into(), "arquivo com espaço".into()])
                .is_ok()
        );
        assert!(validate_manual_arguments(&["linha\ninválida".into()]).is_err());
    }

    #[test]
    fn override_manual_de_agente_recalcula_instalacao_e_versao() {
        let current_executable = std::env::current_exe().expect("executável de teste");
        let mut adapter = agent_adapter_definition(
            "manual-test",
            "test",
            "Agente manual",
            "agente-inexistente",
            &["headless"],
            "test",
        );
        apply_manual_agent_executable(
            &mut adapter,
            current_executable.to_string_lossy().into_owned(),
        );

        assert!(adapter.installed);
        assert_eq!(adapter.integration_type, "cli-manual");
        assert_eq!(adapter.detection_method, "caminho configurado pelo usuário");
    }

    #[test]
    fn monta_comando_de_agente_remoto_com_quoting_seguro() {
        let command = remote_agent_command(
            "ssh://conn-1/var/lib/cactos project",
            "claude",
            &["--print".into(), "prompt com 'aspas'".into()],
        )
        .expect("montar comando remoto");
        assert_eq!(
            command,
            "cd '/var/lib/cactos project' && exec 'claude' '--print' 'prompt com '\"'\"'aspas'\"'\"''"
        );
    }

    #[test]
    fn monta_processo_remoto_com_pid_isolado_e_quoting_seguro() {
        let command = remote_process_command(
            "ssh://conn-1/var/lib/cactos project",
            "pnpm",
            &["dev".into(), "--host 127.0.0.1".into()],
        )
        .expect("montar processo remoto");
        assert!(command.contains("printf '__CACTOS_REMOTE_PID__%s\\n' \"$$\""));
        assert!(command.contains("exec 'pnpm' 'dev' '--host 127.0.0.1'"));
    }

    #[test]
    fn monta_consulta_de_projects_v2_no_host_remoto() {
        let command = remote_gh_command("projects", &[]).expect("consulta GraphQL remota");
        assert!(command.starts_with("gh api graphql -f 'query="));
        assert!(command.contains("projectsV2(first: 50, after: null)"));
        assert!(command.contains("fieldValues(first: 30)"));
        assert!(github_projects_query(Some("cursor-1")).contains("after: \"cursor-1\""));
        assert!(github_project_items_query("PVTI_project", Some("cursor-2"))
            .contains("node(id: \"PVTI_project\")"));
    }

    #[test]
    fn monta_mutation_segura_de_status_do_projects_v2() {
        let query = github_project_status_lookup_query("PVT_project", Some("cursor-1"));
        assert!(query.contains("node(id: \"PVT_project\")"));
        assert!(query.contains("options { id name }"));
        assert!(query.contains("after: \"cursor-1\""));

        let mutation = github_project_status_mutation_query(
            "PVT_project",
            "PVTI_item",
            "PVTSSF_field",
            "option-1",
        );
        assert!(mutation.contains("updateProjectV2ItemFieldValue"));
        assert!(mutation.contains("singleSelectOptionId: \"option-1\""));

        let fields = vec![serde_json::json!({
            "id": "PVTSSF_field",
            "name": "Status",
            "options": [{"id": "option-1", "name": "In Progress"}]
        })];
        assert_eq!(
            github_project_status_option(&fields, "in progress"),
            Some(("PVTSSF_field".into(), "option-1".into()))
        );
        assert_eq!(
            github_project_id_from_container("github-project:acct:PVT_project")
                .expect("id do project"),
            "PVT_project"
        );
        let remote = remote_gh_command(
            "project-status",
            &[
                "github-project:acct:PVT_project".into(),
                "PVTI_item".into(),
                "In Progress".into(),
            ],
        )
        .expect("comando remoto de status");
        assert!(remote.starts_with("python3 -c "));
        assert!(remote.contains("PROJECT_ID = \"PVT_project\""));
        assert!(remote.contains("REQUESTED_STATUS = \"In Progress\""));
        assert!(remote_gh_command(
            "project-status",
            &[
                "github-project:acct:PVT_project".into(),
                "bad id".into(),
                "Done".into()
            ]
        )
        .is_err());
    }

    #[test]
    fn monta_pagina_de_issues_github_no_host_remoto_com_limite() {
        let command = remote_gh_command("issues-page", &["2".into()]).expect("página remota");
        assert!(command.contains("repos/{owner}/{repo}/issues?state=all&per_page=100&page=2"));
        assert!(remote_gh_command("issues-page", &["21".into()]).is_err());
    }

    #[test]
    fn monta_health_check_remoto_apenas_para_loopback_e_porta_validada() {
        let command = remote_health_check_command(3000);
        assert!(command.contains("nc -z -w 1 127.0.0.1 3000"));
        assert!(!command.contains("localhost:3000"));
    }

    #[test]
    fn pagina_endpoint_de_issues_github_sem_interpolacao_de_shell() {
        assert_eq!(
            github_issues_endpoint("acme/cactos", 2),
            "repos/acme/cactos/issues?state=all&per_page=100&page=2&sort=updated"
        );
        assert!(github_issues_endpoint("acme/cactos", 2).contains("per_page=100"));
    }

    #[test]
    fn interpreta_snapshot_remoto_sem_diretorios_gerados() {
        let snapshot = parse_remote_file_snapshot(
            "10\t/var/www/app/src/main.ts\n11\t/var/www/app/node_modules/pkg/index.js\n12\t/var/www/other.txt\n",
            "/var/www/app",
        );
        assert_eq!(snapshot.get("src/main.ts"), Some(&"10".to_string()));
        assert!(!snapshot.contains_key("node_modules/pkg/index.js"));
        assert!(!snapshot.contains_key("../other.txt"));
    }

    #[test]
    fn captura_pid_remoto_apenas_do_marcador_controlado() {
        let pid = Arc::new(Mutex::new(None));
        assert!(!capture_remote_process_pid("saída normal\n", &pid));
        assert!(!capture_remote_process_pid(
            "__CACTOS_REMOTE_PID__não-numérico\n",
            &pid
        ));
        assert!(capture_remote_process_pid(
            "__CACTOS_REMOTE_PID__4242\n",
            &pid
        ));
        assert_eq!(*pid.lock().unwrap(), Some(4242));
    }

    #[test]
    fn detecta_stack_e_tarefas_sem_executar_manifesto() {
        let manifests = HashMap::from([
            (
                "package.json".to_string(),
                r#"{"dependencies":{"react":"^19.0.0","vite":"^7.0.0"},"scripts":{"dev":"vite","test":"vitest"}}"#.to_string(),
            ),
            ("tsconfig.json".to_string(), "{}".to_string()),
        ]);
        let (stacks, tasks) = detect_project_profile(
            &manifests,
            "local:/tmp/project",
            Some("/tmp/project"),
            "now",
        );
        assert!(stacks.iter().any(|stack| stack.name == "React"));
        assert!(stacks.iter().any(|stack| stack.name == "TypeScript"));
        assert!(tasks.iter().any(|task| task.command == "npm run test"));
        assert!(tasks.iter().any(|task| task.command == "npm install"));
    }

    #[test]
    fn detecta_projetos_dotnet_por_manifestos_locais_e_remotos() {
        let root = test_root("dotnet-manifests");
        fs::create_dir_all(&root).expect("criar diretório de teste");
        fs::write(root.join("Cactos App.csproj"), "<Project />").expect("criar projeto .NET local");
        fs::write(root.join("Cactos.sln"), "solution").expect("criar solução .NET local");

        let local_manifests = collect_local_manifests(&root);
        assert!(local_manifests.contains_key("Cactos App.csproj"));
        let (local_stacks, local_tasks) =
            detect_project_profile(&local_manifests, "local:test", Some("/tmp/test"), "now");
        assert!(local_stacks.iter().any(|stack| stack.name == ".NET"));
        assert!(local_tasks.iter().any(|task| task.command == "dotnet test"));

        let remote_command = remote_project_manifest_command();
        assert!(remote_command.contains("./*.sln"));
        assert!(remote_command.contains("./*.csproj"));
        let remote_manifests =
            collect_remote_manifests("CACTOS_FILE:Cactos App.csproj\n<Project />\nCACTOS_END\n");
        let (remote_stacks, remote_tasks) = detect_project_profile(
            &remote_manifests,
            "ssh:test",
            Some("ssh://connection/work/app"),
            "now",
        );
        assert!(remote_stacks.iter().any(|stack| stack.name == ".NET"));
        assert!(remote_tasks
            .iter()
            .any(|task| task.command == "dotnet build"));

        fs::remove_dir_all(root).expect("remover diretório de teste");
    }

    #[test]
    fn detecta_variantes_de_configuracao_vite_e_next_sem_executa_las() {
        let root = test_root("js-configs");
        fs::create_dir_all(&root).expect("criar diretório de teste");
        fs::write(root.join("vite.config.mts"), "export default {}")
            .expect("criar configuração Vite");
        fs::write(root.join("next.config.mjs"), "export default {}")
            .expect("criar configuração Next.js");

        let local_manifests = collect_local_manifests(&root);
        let (local_stacks, _) =
            detect_project_profile(&local_manifests, "local:test", Some("/tmp/test"), "now");
        assert!(local_stacks.iter().any(|stack| stack.name == "Vite"));
        assert!(local_stacks.iter().any(|stack| stack.name == "Next.js"));

        let command = remote_project_manifest_command();
        assert!(command.contains("./vite.config.*"));
        assert!(command.contains("./next.config.*"));
        let remote_manifests = collect_remote_manifests(
            "CACTOS_FILE:vite.config.cjs\nmodule.exports = {}\nCACTOS_END\nCACTOS_FILE:next.config.ts\nexport default {}\nCACTOS_END\n",
        );
        let (remote_stacks, _) = detect_project_profile(
            &remote_manifests,
            "ssh:test",
            Some("ssh://connection/work/app"),
            "now",
        );
        assert!(remote_stacks.iter().any(|stack| stack.name == "Vite"));
        assert!(remote_stacks.iter().any(|stack| stack.name == "Next.js"));

        fs::remove_dir_all(root).expect("remover diretório de teste");
    }

    #[test]
    fn aceita_escopo_de_persistencia_remoto_sem_canonicalizar_host_local() {
        let path = project_scope_path("ssh://conn-1/var/lib/cactos").expect("escopo remoto");
        assert_eq!(path, "ssh://conn-1/var/lib/cactos");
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

    #[tokio::test]
    async fn detect_environment_persiste_e_rele_a_coluna_opcional_de_projeto() {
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
        let item = EnvironmentItemRecord {
            id: "git".into(),
            environment_key: "local:/tmp/cactos-qa/project".into(),
            project_path: Some("/tmp/cactos-qa/project".into()),
            category: "tooling".into(),
            name: "Git".into(),
            executable: Some("git".into()),
            path: Some("/usr/bin/git".into()),
            version: Some("git version 2.50.0".into()),
            source: "PATH".into(),
            status: "detected".into(),
            compatibility: "supported".into(),
            capabilities_json: "[\"version\",\"source-control\"]".into(),
            metadata_json: "{}".into(),
            detected_at: "2026-10-26T00:00:00Z".into(),
            updated_at: "2026-10-26T00:00:00Z".into(),
        };

        let persisted = persist_environment_items(&database, &[item])
            .await
            .expect("persistir e consultar ferramentas do projeto");

        assert_eq!(persisted.len(), 1);
        assert_eq!(
            persisted[0].project_path.as_deref(),
            Some("/tmp/cactos-qa/project")
        );
        assert_eq!(
            persisted[0].capabilities_json,
            "[\"version\",\"source-control\"]"
        );
    }

    #[test]
    fn restringe_parametros_das_sessoes_gemini_read_only() {
        let start = gemini_args("read-only", PermissionMode::Ask, None);
        let resume = gemini_args("read-only", PermissionMode::Ask, Some("session-1"));

        assert!(start
            .windows(2)
            .any(|pair| pair[0] == "--approval-mode" && pair[1] == "plan"));
        assert!(start.iter().any(|argument| argument == "--output-format"));
        // Regressão: `-p` solto antes de outras flags quebra o Gemini CLI 0.65; o prompt vai em `--prompt=<texto>`.
        assert!(!start.iter().any(|argument| argument == "-p"));
        assert_eq!(gemini_prompt_arg("-x diga OK"), "--prompt=-x diga OK");
        assert!(!start.iter().any(|argument| argument == "-r"));
        assert!(resume
            .windows(2)
            .any(|pair| pair[0] == "-r" && pair[1] == "session-1"));
        assert!(resume
            .windows(2)
            .any(|pair| pair[0] == "--approval-mode" && pair[1] == "plan"));
    }

    #[test]
    fn seleciona_modelo_como_argumento_estruturado_e_rejeita_identificadores_invalidos() {
        let mut args = vec!["exec".to_string()];
        append_model_arg(
            &mut args,
            validate_agent_model(Some("claude-sonnet-4-5".into()))
                .unwrap()
                .as_deref(),
        );
        assert_eq!(args, ["exec", "--model", "claude-sonnet-4-5"]);
        assert!(validate_agent_model(Some("modelo com espaços".into())).is_err());
        assert!(validate_agent_model(Some("--help".into())).is_err());
        assert_eq!(validate_agent_model(Some("  ".into())).unwrap(), None);
    }

    #[test]
    fn restringe_ferramentas_das_sessoes_claude_read_only() {
        let start = claude_args("read-only", PermissionMode::Ask, None);
        let resume = claude_args("read-only", PermissionMode::Ask, Some("session-1"));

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
    fn esforco_vira_flag_so_em_claude_e_codex() {
        let mut args = Vec::new();
        append_effort_arg(&mut args, "claude", Some("high")).unwrap();
        append_effort_arg(&mut args, "gemini", Some("high")).unwrap();
        append_effort_arg(&mut args, "codex", None).unwrap();
        assert_eq!(args, ["--effort", "high"]);
        assert!(append_effort_arg(&mut args, "codex", Some("x\" y")).is_err());
    }

    #[test]
    fn configura_host_de_permissoes_para_claude_workspace_write() {
        let args = claude_args("workspace-write", PermissionMode::Ask, None);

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
        let trello_metadata_columns: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pragma_table_info('external_tasks') WHERE name IN ('list_name', 'labels_json', 'checklists_json')",
        )
        .fetch_one(&database)
        .await
        .expect("verificar colunas de metadados Trello");
        assert_eq!(trello_metadata_columns, 3);
        let tables: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('agents', 'agent_messages', 'agent_sessions', 'projects', 'editor_states', 'terminals', 'git_worktrees', 'processes', 'permissions', 'approvals', 'audit_events', 'message_bus_messages', 'shared_context', 'claude_permission_requests', 'ssh_connections', 'workflow_approvals', 'workflow_edges', 'workflow_node_runs', 'workflow_nodes', 'workflow_runs', 'workflows', 'task_connections', 'task_links', 'external_tasks', 'task_containers', 'environment_item_configs') ORDER BY name",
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
                "environment_item_configs",
                "external_tasks",
                "git_worktrees",
                "message_bus_messages",
                "permissions",
                "processes",
                "projects",
                "shared_context",
                "ssh_connections",
                "task_connections",
                "task_containers",
                "task_links",
                "terminals",
                "workflow_approvals",
                "workflow_edges",
                "workflow_node_runs",
                "workflow_nodes",
                "workflow_runs",
                "workflows"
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
        let terminal_columns: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('terminals') ORDER BY cid")
                .fetch_all(&database)
                .await
                .expect("listar colunas de terminais");
        assert!(terminal_columns
            .iter()
            .any(|column| column == "workspace_id"));
        assert!(terminal_columns.iter().any(|column| column == "exit_code"));
        for (id, workspace_id) in [
            ("terminal-w1", Some("workspace-1")),
            ("terminal-w2", Some("workspace-2")),
            ("terminal-legacy", None),
        ] {
            sqlx::query("INSERT INTO terminals (id, project_path, workspace_id, cwd, shell, status, created_at) VALUES (?, '/tmp/terminal-scope', ?, '/tmp/terminal-scope', 'zsh', 'running', ?)")
                .bind(id)
                .bind(workspace_id)
                .bind(Utc::now().to_rfc3339())
                .execute(&database)
                .await
                .expect("inserir sessão de terminal");
        }
        let scoped_ids: Vec<String> = sqlx::query_scalar("SELECT id FROM terminals WHERE project_path = ? AND ((? IS NULL AND workspace_id IS NULL) OR workspace_id = ? OR (? IS NOT NULL AND workspace_id IS NULL)) ORDER BY id")
            .bind("/tmp/terminal-scope")
            .bind("workspace-1")
            .bind("workspace-1")
            .bind("workspace-1")
            .fetch_all(&database)
            .await
            .expect("listar sessões do workspace");
        assert_eq!(scoped_ids, ["terminal-legacy", "terminal-w1"]);
        let external_tasks_schema: String = sqlx::query_scalar(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'external_tasks'",
        )
        .fetch_one(&database)
        .await
        .expect("ler schema do cache de tarefas");
        assert!(!external_tasks_schema.contains("UNIQUE(provider, connection_id, external_id)"));
        let external_task_indexes: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM pragma_index_list('external_tasks') ORDER BY name",
        )
        .fetch_all(&database)
        .await
        .expect("listar índices do cache de tarefas");
        assert!(external_task_indexes
            .iter()
            .any(|name| name == "idx_external_tasks_scope"));
    }

    #[tokio::test]
    async fn carrega_historico_do_chat_isolado_por_projeto_e_ignora_eventos_sem_conteudo() {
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
        for (session_id, project_path) in [
            ("session-history", "/tmp/chat-project"),
            ("session-other", "/tmp/other-project"),
        ] {
            sqlx::query("INSERT INTO agent_sessions (id, agent_id, project_path, cwd, status, sandbox, created_at, started_at) VALUES (?, 'codex', ?, ?, 'completed', 'read-only', ?, ?)")
                .bind(session_id)
                .bind(project_path)
                .bind(project_path)
                .bind(&now)
                .bind(&now)
                .execute(&database)
                .await
                .expect("inserir sessão");
        }
        sqlx::query("INSERT INTO agent_messages (id, session_id, role, event_type, content, raw_event, created_at) VALUES ('history-user', 'session-history', 'user', 'message', 'pergunta persistida', '{}', ?), ('history-agent', 'session-history', 'agent', 'result', 'resposta persistida', '{}', ?), ('history-empty', 'session-history', 'agent', 'progress', NULL, '{}', ?), ('other-secret', 'session-other', 'agent', 'result', 'não deve aparecer', '{}', ?)")
            .bind(&now)
            .bind(&now)
            .bind(&now)
            .bind(&now)
            .execute(&database)
            .await
            .expect("inserir histórico");

        let history = load_agent_history(&database, "/tmp/chat-project", "session-history")
            .await
            .expect("carregar histórico");
        // Eventos sem texto (ferramentas, raciocínio) também voltam, na ordem de gravação.
        assert_eq!(history.len(), 3);
        assert_eq!(history[0].content.as_deref(), Some("pergunta persistida"));
        assert_eq!(history[1].content.as_deref(), Some("resposta persistida"));
        let listed = list_agent_sessions_in(&database, "/tmp/chat-project")
            .await
            .expect("listar sessões");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].preview.as_deref(), Some("pergunta persistida"));
        assert!(
            load_agent_history(&database, "/tmp/other-project", "session-history")
                .await
                .expect("consultar projeto diferente")
                .is_empty()
        );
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
        let (executable, args) = parse_process_command(
            r#""/tmp/Projeto com espaço/bin/dev" --label "ambiente local" 'com aspas'"#,
        )
        .unwrap();
        assert_eq!(executable, "/tmp/Projeto com espaço/bin/dev");
        assert_eq!(args, ["--label", "ambiente local", "com aspas"]);
        let (executable, args) = parse_process_command(r#"tool caminho\ com\ espaço"#).unwrap();
        assert_eq!(executable, "tool");
        assert_eq!(args, ["caminho com espaço"]);
        let (executable, args) =
            parse_process_command(r#""C:\Program Files\Cactos\dev.exe" --root C:\workspace"#)
                .unwrap();
        assert_eq!(executable, r#"C:\Program Files\Cactos\dev.exe"#);
        assert_eq!(args, ["--root", r#"C:\workspace"#]);
        assert_eq!(
            detect_process_port("ready at http://localhost:4173/"),
            Some(4173)
        );
        assert_eq!(detect_process_port("listening on port 3000"), Some(3000));
        assert_eq!(detect_process_port("sem servidor"), None);
        assert!(parse_process_command("").is_err());
        assert!(parse_process_command("tool 'sem fechar").is_err());
        assert!(parse_process_command("tool \"sem fechar").is_err());
    }

    #[test]
    fn executa_comandos_git_em_projeto_temporario() {
        let root = test_root("git");
        fs::create_dir_all(&root).expect("criar projeto temporário");
        let project_path = root.to_str().expect("caminho UTF-8");
        run_git(project_path, &["init", "-b", "main"]).expect("inicializar git");
        run_git(
            project_path,
            &["config", "user.email", "cactos-ide@test.invalid"],
        )
        .expect("configurar email de teste");
        run_git(project_path, &["config", "user.name", "Cactos IDE Test"])
            .expect("configurar nome de teste");
        fs::write(root.join("README.md"), "# teste\n").expect("criar arquivo");
        fs::write(root.join("QA Pause Test.md"), "arquivo com espaços\n")
            .expect("criar arquivo com espaços");

        let initial = parse_git_status(
            &run_git(project_path, &["status", "--porcelain=v1", "-z", "-b"])
                .expect("consultar status inicial"),
        );
        assert_eq!(initial.branch, "main");
        assert!(initial
            .changes
            .iter()
            .any(|change| change.path == "QA Pause Test.md"));
        run_git(project_path, &["add", "--", "QA Pause Test.md"])
            .expect("adicionar arquivo com espaços ao stage");
        let staged = parse_git_status(
            &run_git(project_path, &["status", "--porcelain=v1", "-z", "-b"])
                .expect("consultar stage do arquivo com espaços"),
        );
        assert!(staged
            .changes
            .iter()
            .any(|change| { change.path == "QA Pause Test.md" && change.index_status == "A" }));
        unstage_git_path(project_path, "QA Pause Test.md")
            .expect("remover do índice sem apagar o arquivo");
        let unstaged = parse_git_status(
            &run_git(project_path, &["status", "--porcelain=v1", "-z", "-b"])
                .expect("consultar arquivo após unstage"),
        );
        assert!(unstaged
            .changes
            .iter()
            .any(|change| { change.path == "QA Pause Test.md" && change.index_status == "?" }));
        assert!(root.join("QA Pause Test.md").is_file());
        run_git(project_path, &["add", "--", "QA Pause Test.md"])
            .expect("adicionar novamente o arquivo de teste");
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
        fs::write(root.join("README.md"), "# alteração staged\n")
            .expect("modificar arquivo rastreado");
        run_git(project_path, &["add", "--", "README.md"]).expect("stagear alteração rastreada");
        unstage_git_path(project_path, "README.md").expect("remover alteração do stage");
        let tracked_unstaged = parse_git_status(
            &run_git(project_path, &["status", "--porcelain=v1", "-z", "-b"])
                .expect("consultar alteração rastreada após unstage"),
        );
        assert!(tracked_unstaged.changes.iter().any(|change| {
            change.path == "README.md"
                && change.index_status == " "
                && change.worktree_status == "M"
        }));
        run_git(project_path, &["restore", "--", "README.md"])
            .expect("restaurar fixture temporária");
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
            &run_git(project_path, &["status", "--porcelain=v1", "-z", "-b"])
                .expect("consultar status final"),
        );
        assert!(clean.changes.is_empty());
        fs::remove_dir_all(root).expect("limpar projeto temporário");
    }

    #[test]
    fn terminal_global_executa_pwd_fora_de_projetos_com_ctrl_c_e_resize() {
        use std::sync::mpsc;
        let root = test_root("global-terminal");
        fs::create_dir_all(&root).unwrap();
        let cwd = fs::canonicalize(&root).unwrap();
        let shell = default_shell();
        #[cfg(not(windows))]
        let arguments = vec!["-l".to_string()];
        #[cfg(windows)]
        let arguments = Vec::new();
        let mut pty = spawn_terminal_pty(&shell, &arguments, &cwd, 24, 80).expect("abrir PTY");
        let (sender, receiver) = mpsc::channel::<String>();
        let mut reader = pty.reader;
        std::thread::spawn(move || {
            let mut buffer = [0_u8; 4096];
            while let Ok(size) = reader.read(&mut buffer) {
                if size == 0
                    || sender
                        .send(String::from_utf8_lossy(&buffer[..size]).into_owned())
                        .is_err()
                {
                    break;
                }
            }
        });
        let wait_for = |needle: &str| {
            let mut seen = String::new();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
            while std::time::Instant::now() < deadline {
                if let Ok(chunk) = receiver.recv_timeout(std::time::Duration::from_millis(200)) {
                    seen.push_str(&chunk);
                    if seen.contains(needle) {
                        return seen;
                    }
                }
            }
            panic!("não apareceu {needle:?}; saída: {seen:?}");
        };
        pty.writer.write_all(b"pwd\n").unwrap();
        pty.writer.flush().unwrap();
        wait_for(cwd.to_str().unwrap());
        // Redimensionar o PTY e interromper um comando longo com Ctrl+C.
        pty.master
            .resize(PtySize {
                rows: 40,
                cols: 120,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("resize");
        pty.writer.write_all(b"sleep 30\n").unwrap();
        pty.writer.flush().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(400));
        pty.writer.write_all(&[3]).unwrap();
        pty.writer.write_all(b"echo ctrl-c-ok\n").unwrap();
        pty.writer.flush().unwrap();
        wait_for("ctrl-c-ok");
        let _ = pty.child.kill();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn setup_git_status_le_o_ambiente_sem_alterar_nada() {
        let expected = Command::new("git")
            .arg("--version")
            .output()
            .map(|output| output.status.success())
            .unwrap_or(false);
        let status = tauri::async_runtime::block_on(setup_git_status()).expect("leitura");
        assert_eq!(status.git_installed, expected);
        assert_eq!(status.git_version.is_some(), expected);
        // Sem gh instalado nunca pode haver sessão autenticada.
        assert!(status.gh_installed || !status.gh_authenticated);
    }

    #[test]
    fn marcos_de_boot_desconhecidos_sao_ignorados_sem_panico() {
        log_frontend_boot("html-parsed".into(), 12);
        log_frontend_boot("dado-do-usuario".into(), 1);
    }

    #[tokio::test]
    async fn canvases_renomeiam_duplicam_e_excluem_sem_tocar_em_outros_projetos() {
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
        for project in ["p1", "p2"] {
            sqlx::query("INSERT INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(project).bind(project).bind(format!("/tmp/{project}")).bind(&now).bind(&now).execute(&database).await.unwrap();
        }
        let add = |id: &'static str, project: &'static str, name: &'static str| {
            let database = database.clone();
            let now = now.clone();
            async move {
                sqlx::query("INSERT INTO workspaces (id, project_id, name, layout, created_at, updated_at) VALUES (?, ?, ?, '{}', ?, ?)").bind(id).bind(project).bind(name).bind(&now).bind(&now).execute(&database).await.unwrap();
            }
        };
        add("w1", "p1", "Canvas 1").await;
        add("w2", "p1", "Canvas 2").await;
        add("w3", "p2", "Canvas 1").await;
        for (panel, workspace) in [("a", "w1"), ("b", "w1")] {
            sqlx::query("INSERT INTO workspace_panels (id, workspace_id, kind, title, x, y, width, height, data, updated_at) VALUES (?, ?, 'note', 'n', 1, 2, 3, 4, '{}', ?)").bind(panel).bind(workspace).bind(&now).execute(&database).await.unwrap();
        }
        sqlx::query("INSERT INTO workspace_connections (id, workspace_id, source_panel_id, target_panel_id, label) VALUES ('c', 'w1', 'a', 'b', 'liga')").execute(&database).await.unwrap();

        // renomear: valida, recusa duplicado no mesmo projeto, aceita o mesmo nome em outro projeto
        assert!(rename_workspace_in(&database, "w1", "   ").await.is_err());
        assert!(rename_workspace_in(&database, "w1", &"x".repeat(61))
            .await
            .is_err());
        assert!(
            rename_workspace_in(&database, "w1", "canvas 2")
                .await
                .is_err(),
            "duplicado ignorando caixa"
        );
        assert_eq!(
            rename_workspace_in(&database, "w1", "  Planejamento ")
                .await
                .unwrap()
                .name,
            "Planejamento"
        );
        assert!(rename_workspace_in(&database, "w3", "Planejamento")
            .await
            .is_ok());
        assert!(rename_workspace_in(&database, "nao-existe", "X")
            .await
            .is_err());

        // duplicar: novos IDs, conexão remapeada para os painéis novos
        let copy = duplicate_workspace_in(&database, "w1", "Planejamento (cópia)")
            .await
            .unwrap();
        assert_ne!(copy.id, "w1");
        let panels: Vec<(String,)> =
            sqlx::query_as("SELECT id FROM workspace_panels WHERE workspace_id = ?")
                .bind(&copy.id)
                .fetch_all(&database)
                .await
                .unwrap();
        assert_eq!(panels.len(), 2);
        assert!(panels.iter().all(|(id,)| id != "a" && id != "b"));
        let links: Vec<(String, String)> = sqlx::query_as("SELECT source_panel_id, target_panel_id FROM workspace_connections WHERE workspace_id = ?").bind(&copy.id).fetch_all(&database).await.unwrap();
        assert_eq!(links.len(), 1);
        assert!(
            panels.iter().any(|(id,)| *id == links[0].0)
                && panels.iter().any(|(id,)| *id == links[0].1)
        );

        // excluir: remove só o canvas escolhido com painéis e conexões
        delete_workspace_in(&database, "w1").await.unwrap();
        let left: Vec<(String,)> = sqlx::query_as("SELECT id FROM workspaces ORDER BY id")
            .fetch_all(&database)
            .await
            .unwrap();
        assert!(
            !left.iter().any(|(id,)| id == "w1")
                && left.iter().any(|(id,)| id == "w2" || id == "w3")
        );
        let orphan: (i64,) =
            sqlx::query_as("SELECT COUNT(*) FROM workspace_panels WHERE workspace_id = 'w1'")
                .fetch_one(&database)
                .await
                .unwrap();
        assert_eq!(orphan.0, 0);
        let kept: (i64,) =
            sqlx::query_as("SELECT COUNT(*) FROM workspace_panels WHERE workspace_id = ?")
                .bind(&copy.id)
                .fetch_one(&database)
                .await
                .unwrap();
        assert_eq!(kept.0, 2, "a cópia continua intacta");
    }

    #[tokio::test]
    async fn salva_paineis_em_lote_de_forma_atomica_e_valida_entradas() {
        let database = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .unwrap();
        sqlx::migrate!().run(&database).await.unwrap();
        let now = Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p', 'P', '/tmp/p', ?, ?)").bind(&now).bind(&now).execute(&database).await.unwrap();
        sqlx::query("INSERT INTO workspaces (id, project_id, name, layout, created_at, updated_at) VALUES ('w', 'p', 'W', '{}', ?, ?)").bind(&now).bind(&now).execute(&database).await.unwrap();
        let panel = |id: &str, x: f64, w: f64| WorkspacePanelInput {
            id: id.into(),
            workspace_id: "w".into(),
            kind: "note".into(),
            title: format!("Painel {id}"),
            x,
            y: 2.0,
            width: w,
            height: 100.0,
            data: serde_json::json!({"texto": "oi"}),
        };

        save_panels_in(&database, &[panel("a", 1.0, 300.0), panel("b", 2.0, 320.0)])
            .await
            .unwrap();
        // atualização: título, posição e tamanho persistem
        let mut renamed = panel("a", 50.0, 480.0);
        renamed.title = "Renomeado".into();
        save_panels_in(&database, &[renamed]).await.unwrap();
        let row: (String, f64, f64) =
            sqlx::query_as("SELECT title, x, width FROM workspace_panels WHERE id = 'a'")
                .fetch_one(&database)
                .await
                .unwrap();
        assert_eq!(row, ("Renomeado".to_string(), 50.0, 480.0));

        // lote com um item inválido não grava nenhum
        let bad = save_panels_in(
            &database,
            &[panel("c", 1.0, 300.0), panel("d", f64::NAN, 300.0)],
        )
        .await;
        assert!(bad.is_err());
        let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM workspace_panels")
            .fetch_one(&database)
            .await
            .unwrap();
        assert_eq!(count.0, 2, "o lote inválido não deixa painéis parciais");
        let mut huge = panel("e", 1.0, 1.0);
        huge.data = serde_json::json!({"blob": "x".repeat(600 * 1024)});
        assert!(save_panels_in(&database, &[huge]).await.is_err());
        assert!(save_panels_in(&database, &[panel("f", 1.0, -5.0)])
            .await
            .is_err());

        // layout versionado: JSON válido, limite e canvas existente
        save_layout_in(
            &database,
            "w",
            r#"{"version":2,"viewport":{"x":1,"y":2,"zoom":0.5}}"#,
        )
        .await
        .unwrap();
        let layout: (String,) = sqlx::query_as("SELECT layout FROM workspaces WHERE id = 'w'")
            .fetch_one(&database)
            .await
            .unwrap();
        assert!(layout.0.contains("\"zoom\":0.5"));
        assert!(save_layout_in(&database, "w", "{quebrado").await.is_err());
        assert!(save_layout_in(&database, "nao-existe", "{}").await.is_err());
    }

    #[test]
    fn anexos_informam_metadados_geram_miniatura_so_de_imagem_real_e_tratam_ausencia() {
        let root = test_root("anexos");
        fs::create_dir_all(&root).unwrap();
        let png = root.join("a.png");
        fs::write(&png, [0x89, b'P', b'N', b'G', 1, 2, 3]).unwrap();
        let fake = root.join("fake.png");
        fs::write(&fake, "isto não é um png").unwrap();
        let text = root.join("nota.txt");
        fs::write(&text, "segredo").unwrap();

        let info = attachment_info_for(png.to_str().unwrap()).unwrap();
        assert!(info.exists && info.is_image && info.mime == "image/png" && info.size == 7);
        let preview = attachment_preview_for(png.to_str().unwrap())
            .unwrap()
            .expect("miniatura");
        assert!(preview.starts_with("data:image/png;base64,"));
        assert_eq!(
            attachment_preview_for(fake.to_str().unwrap()).unwrap(),
            None,
            "assinatura não confere"
        );
        assert_eq!(
            attachment_preview_for(text.to_str().unwrap()).unwrap(),
            None,
            "texto nunca é lido"
        );
        let missing = attachment_info_for(root.join("sumiu.pdf").to_str().unwrap()).unwrap();
        assert!(!missing.exists && missing.mime == "application/pdf");
        assert!(attachment_info_for("relativo/arquivo.png").is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn imagem_do_projeto_pode_ser_pre_visualizada_sem_permitir_escape_da_raiz() {
        let root = test_root("project-image-preview");
        fs::create_dir_all(root.join("frontend/public")).unwrap();
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        fs::write(root.join("frontend/public/favicon-32x32.png"), png).unwrap();

        let preview = project_image_preview_local(
            root.to_str().unwrap(),
            "frontend/public/favicon-32x32.png",
        )
        .unwrap()
        .expect("prévia PNG");
        assert!(preview.starts_with("data:image/png;base64,"));
        assert!(project_image_preview_local(root.to_str().unwrap(), "../fora.png").is_err());
        assert!(
            project_image_preview_local(root.to_str().unwrap(), "frontend/public/ausente.png")
                .is_err()
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn exportacao_de_texto_so_grava_md_ou_txt_em_pasta_existente() {
        let root = test_root("export-texto");
        fs::create_dir_all(&root).unwrap();
        let ok = root.join("nota.md");
        write_text_export(ok.to_string_lossy().into_owned(), "# oi".into())
            .await
            .unwrap();
        assert_eq!(fs::read_to_string(&ok).unwrap(), "# oi");
        assert!(write_text_export(
            root.join("x.sh").to_string_lossy().into_owned(),
            "echo".into()
        )
        .await
        .is_err());
        assert!(write_text_export(
            root.join("faltando/x.md").to_string_lossy().into_owned(),
            "a".into()
        )
        .await
        .is_err());
        assert!(write_text_export("relativo.md".into(), "a".into())
            .await
            .is_err());
        assert!(write_text_export(
            ok.to_string_lossy().into_owned(),
            "x".repeat(2 * 1024 * 1024 + 1)
        )
        .await
        .is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn cli_de_agente_inicia_no_pty_mesmo_com_espaco_e_aspas_no_caminho() {
        use std::os::unix::fs::PermissionsExt;
        use std::sync::mpsc;
        let root = test_root("agente-pty");
        let dir = root.join("pasta com espaço e o'brien");
        fs::create_dir_all(&dir).unwrap();
        let cli = dir.join("fake-agent");
        fs::write(
            &cli,
            "#!/bin/sh\necho AGENTE-INTERATIVO-OK:$PWD\nread linha\necho ECO:$linha\n",
        )
        .unwrap();
        fs::set_permissions(&cli, fs::Permissions::from_mode(0o755)).unwrap();
        let cwd = fs::canonicalize(&root).unwrap();
        let shell = default_shell();
        let mut pty =
            spawn_terminal_pty(&shell, &["-l".to_string()], &cwd, 24, 80).expect("abrir PTY");
        let (sender, receiver) = mpsc::channel::<String>();
        let mut reader = pty.reader;
        std::thread::spawn(move || {
            let mut buffer = [0_u8; 4096];
            while let Ok(size) = reader.read(&mut buffer) {
                if size == 0
                    || sender
                        .send(String::from_utf8_lossy(&buffer[..size]).into_owned())
                        .is_err()
                {
                    break;
                }
            }
        });
        let wait_for = |needle: &str| {
            let mut seen = String::new();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
            while std::time::Instant::now() < deadline {
                if let Ok(chunk) = receiver.recv_timeout(std::time::Duration::from_millis(200)) {
                    seen.push_str(&chunk);
                    if seen.contains(needle) {
                        return seen;
                    }
                }
            }
            panic!("não apareceu {needle:?}; saída: {seen:?}");
        };
        // Mesma citação POSIX de `agentLaunchLine` (shell-command.ts).
        let quoted = format!("'{}'", cli.to_string_lossy().replace('\'', "'\\''"));
        pty.writer
            .write_all(format!("{quoted}\r").as_bytes())
            .unwrap();
        pty.writer.flush().unwrap();
        wait_for("AGENTE-INTERATIVO-OK");
        // A CLI é interativa de verdade: recebe teclado pelo PTY.
        pty.writer.write_all(b"ola-agente\r").unwrap();
        pty.writer.flush().unwrap();
        wait_for("ECO:ola-agente");
        let _ = pty.child.kill();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn valida_a_branch_base_do_worktree_e_expoe_o_remote_origin() {
        let root = test_root("worktree-base");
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
        fs::write(root.join("README.md"), "# base\n").expect("criar arquivo");
        run_git(project_path, &["add", "--", "README.md"]).expect("stage");
        run_git(project_path, &["commit", "-m", "base"]).expect("commit");

        assert_eq!(resolve_worktree_base(project_path, None).unwrap(), None);
        assert_eq!(
            resolve_worktree_base(project_path, Some("  ")).unwrap(),
            None
        );
        let current = run_git(project_path, &["branch", "--show-current"])
            .expect("branch atual")
            .trim()
            .to_string();
        assert_eq!(
            resolve_worktree_base(project_path, Some(&current)).unwrap(),
            Some(current.clone())
        );
        assert!(resolve_worktree_base(project_path, Some("nao-existe")).is_err());
        assert!(resolve_worktree_base(project_path, Some("--upload-pack=x")).is_err());
        assert!(resolve_worktree_base(project_path, Some("com espaço")).is_err());

        let remote = tauri::async_runtime::block_on(git_remote_url(
            project_path.to_string(),
            crate::gate_state(),
        ))
        .expect("consultar remote sem origin");
        assert_eq!(remote, None);
        run_git(
            project_path,
            &["remote", "add", "origin", "https://github.com/acme/app.git"],
        )
        .expect("adicionar origin");
        let remote = tauri::async_runtime::block_on(git_remote_url(
            project_path.to_string(),
            crate::gate_state(),
        ))
        .expect("consultar remote com origin");
        assert_eq!(remote.as_deref(), Some("https://github.com/acme/app.git"));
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

    #[test]
    fn valida_referencia_de_projeto_remoto_e_bloqueia_traversal() {
        let parsed = parse_remote_project_path("ssh://connection-1/var/www/cactos")
            .expect("analisar referência SSH")
            .expect("referência remota");
        assert_eq!(parsed, ("connection-1".into(), "/var/www/cactos".into()));
        assert!(parse_remote_project_path("ssh://connection-1/var/www/\napp").is_err());
        assert!(validate_remote_relative_path("../segredo").is_err());
        assert!(validate_remote_relative_path("src/main.rs").is_ok());
    }

    #[test]
    fn importa_apenas_aliases_ssh_explicitos_sem_ler_chaves() {
        let hosts = parse_ssh_config_hosts("Host *\n  User global\nHost qa-vps\n  HostName qa.example.test\n  User deploy\n  Port 2222\n  IdentityFile ~/.ssh/id_qa\nHost qa-backup qa-second\n  HostName backup.example.test\nHost qa-*\n  HostName ignored.example.test\nMatch host qa-vps\n  HostName override.example.test\n");
        assert_eq!(hosts.len(), 3);
        assert_eq!(hosts[0].alias, "qa-vps");
        assert_eq!(hosts[0].host, "qa.example.test");
        assert_eq!(hosts[0].username.as_deref(), Some("deploy"));
        assert_eq!(hosts[0].port, Some(2222));
        assert_eq!(hosts[1].alias, "qa-backup");
        assert_eq!(hosts[2].alias, "qa-second");
        assert_eq!(hosts[1].username, None);
    }

    #[cfg(unix)]
    #[test]
    fn guarda_caminhos_remotos_contra_symlink_e_preserva_caminhos_com_espacos() {
        use std::os::unix::fs::symlink;

        let root = std::env::temp_dir().join(format!("cactos ide 'ssh-qa'-{}", Uuid::new_v4()));
        let outside = test_root("ssh-qa-outside");
        fs::create_dir_all(root.join("dir with spaces")).expect("criar diretório interno");
        fs::create_dir_all(&outside).expect("criar diretório fora da raiz");
        fs::write(root.join("dir with spaces/file.txt"), "interno").expect("criar arquivo");
        fs::write(outside.join("secret.txt"), "fora").expect("criar arquivo externo");
        symlink(&outside, root.join("escape")).expect("criar symlink de escape");

        let project = format!("ssh://qa{}", root.display());
        let safe = remote_path_guard_command(&project, "dir with spaces/file.txt")
            .expect("gerar guarda para caminho válido");
        let safe_result = Command::new("sh")
            .arg("-c")
            .arg(format!(
                "{safe} && test -f {}",
                shell_quote(root.join("dir with spaces/file.txt").to_str().unwrap())
            ))
            .status()
            .expect("executar validação local POSIX");
        assert!(safe_result.success());

        let glob_result = Command::new("sh")
            .arg("-c")
            .arg(format!(
                "{safe} && for item in {}/*; do printf '%s\\n' \"$item\"; done",
                shell_quote(root.to_str().unwrap())
            ))
            .output()
            .expect("executar listagem POSIX com glob");
        assert!(glob_result.status.success());
        assert!(String::from_utf8_lossy(&glob_result.stdout).contains("dir with spaces"));

        let escaped = remote_path_guard_command(&project, "escape/secret.txt")
            .expect("gerar guarda para symlink");
        let escaped_result = Command::new("sh")
            .arg("-c")
            .arg(escaped)
            .status()
            .expect("executar validação de symlink");
        assert_eq!(escaped_result.code(), Some(73));
        assert!(remote_path_guard_command(&project, "../secret.txt").is_err());

        fs::remove_dir_all(root).expect("limpar projeto QA criado pelo teste");
        fs::remove_dir_all(outside).expect("limpar diretório QA externo criado pelo teste");
    }

    #[test]
    fn terminal_ssh_forca_pty_sem_herdar_modo_nao_interativo() {
        let connection = SshConnectionRecord {
            id: "ssh-1".into(),
            name: "Servidor de teste".into(),
            host: "example.test".into(),
            port: 22,
            username: "dev".into(),
            identity_file: None,
            forward_agent: 0,
            created_at: String::new(),
            updated_at: String::new(),
        };
        let args = ssh_terminal_args(&connection);
        assert_eq!(args.first().map(String::as_str), Some("-tt"));
        assert!(args.iter().any(|argument| argument == "RequestTTY=force"));
        assert!(!args.iter().any(|argument| argument == "RequestTTY=no"));
    }

    #[test]
    fn argumentos_ssh_terminam_opcoes_antes_do_destino() {
        let connection = SshConnectionRecord {
            id: "ssh-1".into(),
            name: "Servidor de teste".into(),
            host: "example.test".into(),
            port: 22,
            username: "-oProxyCommand=payload".into(),
            identity_file: None,
            forward_agent: 0,
            created_at: String::new(),
            updated_at: String::new(),
        };

        let args = ssh_base_args(&connection);
        let separator = args
            .iter()
            .position(|argument| argument == "--")
            .expect("terminador de opções");
        assert_eq!(separator + 2, args.len());
        assert_eq!(args[separator + 1], "-oProxyCommand=payload@example.test");
    }

    #[test]
    fn listagem_ssh_de_pastas_valida_caminho_e_nao_lista_arquivos() {
        let home = ssh_directory_list_command("").unwrap();
        assert!(home.starts_with("cd 2>/dev/null"));
        assert!(home.contains("[ -d \"$item\" ]"));
        assert!(home.contains("./.[!.]*"));
        let quoted = ssh_directory_list_command("/srv/projeto 'qa'").unwrap();
        assert!(quoted.contains("cd '/srv/projeto '\"'\"'qa'\"'\"''"));
        assert!(ssh_directory_list_command("relativo").is_err());
        assert!(ssh_directory_list_command("/srv/linha\nnova").is_err());
    }

    #[test]
    fn restringe_operacoes_git_remotas_a_argumentos_validados() {
        assert_eq!(
            remote_git_command("status", &[]).unwrap(),
            "git status --porcelain=v1 -z -b"
        );
        let command = remote_git_command("checkout", &["feature/test".into()]).unwrap();
        assert_eq!(command, "git switch 'feature/test'");
        assert!(remote_git_command("checkout", &["feature branch".into()]).is_err());
        assert!(remote_git_command("shell", &[]).is_err());
        let command = remote_git_command("commit", &["mensagem 'segura'".into()]).unwrap();
        assert!(command.contains("git commit -m"));
        assert!(command.contains("'\"'\"'"));
    }

    #[test]
    fn valida_url_e_destino_de_clone_sem_sobrescrever() {
        assert_eq!(
            validate_clone_url("https://github.com/cactos/ide.git").unwrap(),
            "https://github.com/cactos/ide.git"
        );
        assert!(validate_clone_url("file:///tmp/repo").is_err());
        assert!(validate_clone_url("https://github.com/cactos/repo.git\n--config").is_err());
        let parent = test_root("clone-parent");
        fs::create_dir_all(&parent).expect("criar pai temporário");
        let target = parent.join("new-repo");
        let (resolved, name) = clone_target(target.to_str().expect("caminho UTF-8")).unwrap();
        assert!(resolved.ends_with("new-repo"));
        assert_eq!(name, "new-repo");
        fs::create_dir_all(&target).expect("criar destino existente");
        assert!(clone_target(target.to_str().expect("caminho UTF-8")).is_err());
        fs::remove_dir_all(parent).expect("limpar clone temporário");
    }

    fn workflow_test_node(id: &str) -> WorkflowNodeRecord {
        WorkflowNodeRecord {
            id: id.into(),
            workflow_id: "workflow-1".into(),
            kind: "agent".into(),
            title: id.into(),
            provider: Some("codex".into()),
            model: None,
            role: None,
            prompt: "teste".into(),
            context_json: "{}".into(),
            permissions_json: "{\"sandbox\":\"read-only\"}".into(),
            success_criteria: String::new(),
            status: "pending".into(),
            attempts: 0,
            result_json: None,
            error: None,
            created_at: "now".into(),
            updated_at: "now".into(),
        }
    }

    #[test]
    fn ordena_workflow_por_dependencias_e_rejeita_ciclo() {
        let nodes = vec![
            workflow_test_node("a"),
            workflow_test_node("b"),
            workflow_test_node("c"),
        ];
        let edge = |id: &str, source: &str, target: &str| WorkflowEdgeRecord {
            id: id.into(),
            workflow_id: "workflow-1".into(),
            source_node_id: source.into(),
            target_node_id: target.into(),
            label: None,
            created_at: "now".into(),
        };
        let order =
            workflow_topological_order(&nodes, &[edge("ab", "a", "b"), edge("bc", "b", "c")])
                .expect("ordenar DAG");
        assert_eq!(order, vec!["a", "b", "c"]);
        assert!(
            workflow_topological_order(&nodes, &[edge("ab", "a", "b"), edge("ba", "b", "a")])
                .is_err()
        );
    }

    #[test]
    fn workflow_reconhece_adaptadores_com_execucao_comprovada() {
        assert!(workflow_provider_supported("codex"));
        assert!(workflow_provider_supported("claude"));
        assert!(workflow_provider_supported("gemini"));
        assert!(!workflow_provider_supported("cursor"));
        assert!(!workflow_provider_supported("desconhecido"));
    }

    #[tokio::test]
    async fn tentativas_de_revisao_permitem_novos_ciclos_sem_colidir_no_historico() {
        let database = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .expect("abrir SQLite temporário");
        sqlx::migrate!()
            .run(&database)
            .await
            .expect("aplicar migrations temporárias");
        let now = Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO workflows (id, project_path, workspace_id, name, created_at, updated_at) VALUES ('workflow-retry', '/tmp/qa', 'workspace-qa', 'Retry QA', ?, ?)")
            .bind(&now)
            .bind(&now)
            .execute(&database)
            .await
            .expect("criar workflow");
        sqlx::query("INSERT INTO workflow_runs (id, workflow_id, status, created_at) VALUES ('run-retry', 'workflow-retry', 'running', ?)")
            .bind(&now)
            .execute(&database)
            .await
            .expect("criar execução");
        sqlx::query("INSERT INTO workflow_nodes (id, workflow_id, kind, title, created_at, updated_at) VALUES ('review-qa', 'workflow-retry', 'qa', 'Revisão QA', ?, ?)")
            .bind(&now)
            .bind(&now)
            .execute(&database)
            .await
            .expect("criar etapa QA");

        let mut attempt_history = Vec::new();
        for _cycle in 0..2 {
            let prior_attempt: i64 = sqlx::query_scalar("SELECT COALESCE(MAX(attempt), 0) FROM workflow_node_runs WHERE run_id='run-retry' AND node_id='review-qa'")
                .fetch_one(&database)
                .await
                .expect("ler última tentativa");
            let (first, last) = workflow_attempt_range(false, 0, prior_attempt, 2)
                .expect("cada ciclo de revisão deve receber tentativas únicas");
            for attempt in first..=last {
                let id = format!("review-run-{attempt}");
                sqlx::query("INSERT INTO workflow_node_runs (id, run_id, node_id, status, attempt, started_at) VALUES (?, 'run-retry', 'review-qa', 'failed', ?, ?)")
                    .bind(id)
                    .bind(attempt)
                    .bind(&now)
                    .execute(&database)
                    .await
                    .expect("gravar tentativa sem violar UNIQUE(run_id, node_id, attempt)");
                attempt_history.push(attempt);
            }
        }

        assert_eq!(attempt_history, vec![1, 2, 3, 4]);
        assert_eq!(workflow_attempt_range(true, 0, 0, 2), Some((1, 2)));
        assert_eq!(workflow_attempt_range(true, 1, 0, 2), Some((2, 2)));
        assert_eq!(workflow_attempt_range(true, 2, 0, 2), None);
    }

    #[tokio::test]
    async fn cancela_workflow_atomicamente_antes_de_encerrar_a_sessao_do_agente() {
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
        sqlx::query("INSERT INTO workflows (id, project_path, workspace_id, name, mode, status, created_at, updated_at) VALUES ('workflow-1', '/tmp/qa', 'workspace-1', 'QA', 'automatic', 'running', ?, ?)")
            .bind(&now)
            .bind(&now)
            .execute(&database)
            .await
            .unwrap();
        sqlx::query("INSERT INTO workflow_nodes (id, workflow_id, kind, title, status, created_at, updated_at) VALUES ('node-1', 'workflow-1', 'implementation', 'Implementar', 'executing', ?, ?)")
            .bind(&now)
            .bind(&now)
            .execute(&database)
            .await
            .unwrap();
        sqlx::query("INSERT INTO workflow_runs (id, workflow_id, status, created_at) VALUES ('run-1', 'workflow-1', 'running', ?)")
            .bind(&now)
            .execute(&database)
            .await
            .unwrap();
        sqlx::query("INSERT INTO workflow_node_runs (id, run_id, node_id, status, attempt, agent_session_id, started_at) VALUES ('node-run-1', 'run-1', 'node-1', 'executing', 1, 'agent-session-1', ?)")
            .bind(&now)
            .execute(&database)
            .await
            .unwrap();
        sqlx::query("INSERT INTO workflow_approvals (id, workflow_id, run_id, status, reason, requested_at) VALUES ('approval-1', 'workflow-1', 'run-1', 'pending', 'continuação', ?)")
            .bind(&now)
            .execute(&database)
            .await
            .unwrap();

        assert!(
            mark_workflow_cancelled(&database, "workflow-1", "run-1", &now)
                .await
                .unwrap()
        );
        assert!(
            !mark_workflow_cancelled(&database, "workflow-1", "run-1", &now)
                .await
                .unwrap()
        );

        let run_status: String =
            sqlx::query_scalar("SELECT status FROM workflow_runs WHERE id = 'run-1'")
                .fetch_one(&database)
                .await
                .unwrap();
        let node_status: String =
            sqlx::query_scalar("SELECT status FROM workflow_nodes WHERE id = 'node-1'")
                .fetch_one(&database)
                .await
                .unwrap();
        let node_run_status: String =
            sqlx::query_scalar("SELECT status FROM workflow_node_runs WHERE id = 'node-run-1'")
                .fetch_one(&database)
                .await
                .unwrap();
        let approval_status: String =
            sqlx::query_scalar("SELECT status FROM workflow_approvals WHERE id = 'approval-1'")
                .fetch_one(&database)
                .await
                .unwrap();
        let workflow_status: String =
            sqlx::query_scalar("SELECT status FROM workflows WHERE id = 'workflow-1'")
                .fetch_one(&database)
                .await
                .unwrap();

        assert_eq!(run_status, "cancelled");
        assert_eq!(node_status, "cancelled");
        assert_eq!(node_run_status, "cancelled");
        assert_eq!(approval_status, "cancelled");
        assert_eq!(workflow_status, "cancelled");
    }

    #[tokio::test]
    async fn duas_solicitacoes_concorrentes_reservam_uma_unica_execucao_de_workflow() {
        let root = test_root("workflow start concurrency");
        fs::create_dir(&root).expect("criar diretório temporário exclusivo");
        let database_path = root.join("workflow.sqlite3");
        let database = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(&database_path)
                    .create_if_missing(true)
                    .foreign_keys(true)
                    .busy_timeout(Duration::from_secs(5)),
            )
            .await
            .expect("abrir banco temporário compartilhado");
        sqlx::migrate!()
            .run(&database)
            .await
            .expect("aplicar migrations no banco temporário");
        let now = Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO workflows (id, project_path, workspace_id, name, mode, status, created_at, updated_at) VALUES ('workflow-race', '/tmp/qa', 'workspace-1', 'Concorrência QA', 'manual', 'draft', ?, ?)")
            .bind(&now)
            .bind(&now)
            .execute(&database)
            .await
            .expect("criar workflow QA");

        let (first, second) = tokio::join!(
            reserve_workflow_run(&database, "workflow-race"),
            reserve_workflow_run(&database, "workflow-race"),
        );
        assert_eq!(usize::from(first.is_ok()) + usize::from(second.is_ok()), 1);
        assert_eq!(
            usize::from(first.is_err()) + usize::from(second.is_err()),
            1
        );
        let active_runs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workflow_runs WHERE workflow_id = 'workflow-race' AND status IN ('queued', 'running', 'awaiting_approval')")
            .fetch_one(&database)
            .await
            .expect("contar execuções ativas");
        let pending_approvals: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workflow_approvals WHERE workflow_id = 'workflow-race' AND status = 'pending'")
            .fetch_one(&database)
            .await
            .expect("contar aprovações pendentes");
        assert_eq!(active_runs, 1);
        assert_eq!(pending_approvals, 1);

        database.close().await;
        fs::remove_dir_all(root).expect("remover somente diretório QA criado pelo teste");
    }

    #[tokio::test]
    async fn pausa_e_retoma_workflow_apenas_em_limites_seguros() {
        let database = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .expect("abrir SQLite isolado em memória");
        sqlx::migrate!()
            .run(&database)
            .await
            .expect("aplicar migrations no banco descartável");
        let now = Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO workflows (id, project_path, workspace_id, name, mode, status, created_at, updated_at) VALUES ('workflow-pause', '/tmp/qa', 'workspace-qa', 'Pausa QA', 'automatic', 'running', ?, ?)")
            .bind(&now).bind(&now).execute(&database).await.unwrap();
        sqlx::query("INSERT INTO workflow_nodes (id, workflow_id, kind, title, status, created_at, updated_at) VALUES ('node-pause', 'workflow-pause', 'implementation', 'Etapa pendente', 'pending', ?, ?)")
            .bind(&now).bind(&now).execute(&database).await.unwrap();
        sqlx::query("INSERT INTO workflow_runs (id, workflow_id, status, started_at, created_at) VALUES ('run-pause', 'workflow-pause', 'running', ?, ?)")
            .bind(&now).bind(&now).execute(&database).await.unwrap();

        let paused = pause_workflow_run(&database, "run-pause")
            .await
            .expect("pausar entre etapas sem agente ativo");
        assert_eq!(paused.status, "paused");
        let (workflow, resumed) = resume_workflow_run(&database, "run-pause")
            .await
            .expect("retomar a mesma execução persistida");
        assert_eq!(workflow.id, "workflow-pause");
        assert_eq!(resumed.id, "run-pause");
        assert_eq!(resumed.status, "running");

        assert!(claim_workflow_node_run(
            &database,
            "run-pause",
            "node-pause",
            "node-run-pause",
            1,
            &Utc::now().to_rfc3339(),
        )
        .await
        .expect("reservar etapa para o teste"));
        let pause_error = pause_workflow_run(&database, "run-pause")
            .await
            .expect_err("não interromper agente em execução");
        assert!(pause_error.to_string().contains("não será interrompido"));
        let status: String =
            sqlx::query_scalar("SELECT status FROM workflow_runs WHERE id = 'run-pause'")
                .fetch_one(&database)
                .await
                .unwrap();
        assert_eq!(status, "running");
        database.close().await;
    }

    #[test]
    fn reconcilia_execucao_ativa_como_interrompida_sem_alterar_historico() {
        assert_eq!(
            workflow_status_after_reconciliation("queued"),
            Some("interrupted")
        );
        assert_eq!(
            workflow_status_after_reconciliation("running"),
            Some("interrupted")
        );
        assert_eq!(
            workflow_status_after_reconciliation("awaiting_approval"),
            Some("interrupted")
        );
        assert_eq!(workflow_status_after_reconciliation("completed"), None);
        assert_eq!(workflow_status_after_reconciliation("failed"), None);
    }

    #[tokio::test]
    async fn reconcilia_sessoes_de_agente_e_expira_aprovacoes_pendentes_no_reinicio() {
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
        let created_at = Utc::now().to_rfc3339();
        let reconciled_at = (Utc::now() + chrono::Duration::seconds(1)).to_rfc3339();
        for (id, status) in [
            ("agent-running", "running"),
            ("agent-completed", "completed"),
            ("agent-cancelled", "cancelled"),
        ] {
            sqlx::query("INSERT INTO agent_sessions (id, agent_id, project_path, cwd, status, sandbox, created_at, started_at) VALUES (?, 'claude', '/tmp/qa', '/tmp/qa', ?, 'workspace-write', ?, ?)")
                .bind(id)
                .bind(status)
                .bind(&created_at)
                .bind(&created_at)
                .execute(&database)
                .await
                .expect("criar sessão descartável");
        }
        sqlx::query("INSERT INTO approvals (id, project_path, session_id, action, target, reason, status, requested_at) VALUES ('approval-pending', '/tmp/qa', 'agent-running', 'claude.tool.write', '/tmp/qa/file.txt', 'confirmação pendente', 'pending', ?)")
            .bind(&created_at)
            .execute(&database)
            .await
            .expect("criar aprovação descartável");
        sqlx::query("INSERT INTO claude_permission_requests (approval_id, session_id, request_id, tool_name, tool_input, status, created_at) VALUES ('approval-pending', 'agent-running', 'request-1', 'Write', '{}', 'pending', ?)")
            .bind(&created_at)
            .execute(&database)
            .await
            .expect("criar solicitação descartável");

        assert_eq!(
            reconcile_agent_sessions(&database, &reconciled_at)
                .await
                .expect("reconciliar agentes"),
            1
        );
        assert_eq!(expire_claude_approvals(&database, None).await.unwrap(), 1);
        let running_status: String =
            sqlx::query_scalar("SELECT status FROM agent_sessions WHERE id = 'agent-running'")
                .fetch_one(&database)
                .await
                .unwrap();
        let ended_at: Option<String> =
            sqlx::query_scalar("SELECT ended_at FROM agent_sessions WHERE id = 'agent-running'")
                .fetch_one(&database)
                .await
                .unwrap();
        let approval_status: String =
            sqlx::query_scalar("SELECT status FROM approvals WHERE id = 'approval-pending'")
                .fetch_one(&database)
                .await
                .unwrap();
        let request_status: String = sqlx::query_scalar(
            "SELECT status FROM claude_permission_requests WHERE approval_id = 'approval-pending'",
        )
        .fetch_one(&database)
        .await
        .unwrap();
        let completed_status: String =
            sqlx::query_scalar("SELECT status FROM agent_sessions WHERE id = 'agent-completed'")
                .fetch_one(&database)
                .await
                .unwrap();
        let cancelled_status: String =
            sqlx::query_scalar("SELECT status FROM agent_sessions WHERE id = 'agent-cancelled'")
                .fetch_one(&database)
                .await
                .unwrap();
        assert_eq!(running_status, "interrupted");
        assert_eq!(ended_at.as_deref(), Some(reconciled_at.as_str()));
        assert_eq!(approval_status, "expired");
        assert_eq!(request_status, "expired");
        assert_eq!(completed_status, "completed");
        assert_eq!(cancelled_status, "cancelled");
        assert_eq!(
            reconcile_agent_sessions(&database, &reconciled_at)
                .await
                .expect("reconciliação idempotente"),
            0
        );
    }

    #[test]
    fn workflow_de_revisao_encontra_implementador_predecessor() {
        let mut implementation = workflow_test_node("implementation");
        implementation.kind = "implementation".into();
        implementation.role = Some("implementador".into());
        let mut review = workflow_test_node("review");
        review.kind = "review".into();
        review.role = Some("revisor".into());
        let edge = WorkflowEdgeRecord {
            id: "implementation-review".into(),
            workflow_id: "workflow-1".into(),
            source_node_id: implementation.id.clone(),
            target_node_id: review.id.clone(),
            label: None,
            created_at: "now".into(),
        };

        let nodes = vec![implementation, review.clone()];
        let edges = vec![edge];
        let target = workflow_feedback_target(&review, &nodes, &edges)
            .expect("encontrar etapa de implementação");
        assert_eq!(target.id, "implementation");
    }

    #[test]
    fn cache_de_tarefa_externa_separa_projeto_e_workspace() {
        let first = external_task_cache_id("github", "github-cli:alice", "42", "project-a", None);
        let second = external_task_cache_id(
            "github",
            "github-cli:alice",
            "42",
            "project-a",
            Some("workspace-b"),
        );
        let third = external_task_cache_id("github", "github-cli:alice", "42", "project-b", None);

        assert_ne!(first, second);
        assert_ne!(first, third);
        assert_ne!(second, third);
        assert_eq!(
            first,
            external_task_cache_id("github", "github-cli:alice", "42", "project-a", None)
        );
    }

    #[test]
    fn external_task_vira_contexto_persistido_sem_aceitar_json_arbitrario() {
        let result = external_task_result(r#"{"taskId":"42","provider":"github"}"#)
            .expect("contexto externo válido");
        assert!(result.contains("external-task"));
        assert!(result.contains("github"));
        assert!(external_task_result("[]").is_err());
        assert!(external_task_result("não-json").is_err());
    }

    #[test]
    fn rejeita_dependencia_de_workflow_para_no_inexistente() {
        let nodes = vec![workflow_test_node("a")];
        let edge = WorkflowEdgeRecord {
            id: "invalid".into(),
            workflow_id: "workflow-1".into(),
            source_node_id: "a".into(),
            target_node_id: "missing".into(),
            label: None,
            created_at: "now".into(),
        };
        assert!(workflow_topological_order(&nodes, &[edge]).is_err());
    }

    #[test]
    fn limpa_jsonc_sem_corromper_strings_unicode() {
        let json = strip_jsonc_comments(
            r#"{
              // comentário
              "editor.fontFamily": "Fira Code, 苹",
              "editor.tabSize": 4,
            }"#,
        );
        let parsed: serde_json::Value = serde_json::from_str(&json).expect("JSONC válido");
        assert_eq!(parsed["editor.fontFamily"], "Fira Code, 苹");
        assert_eq!(parsed["editor.tabSize"], 4);
    }

    #[test]
    fn declara_suporte_de_linguagem_sem_prometer_lsp_ausente() {
        let empty = language_supports_from_items(&[], false);
        let rust = empty.iter().find(|item| item.id == "rust").expect("Rust");
        assert_eq!(rust.status, "syntax-only");
        assert_eq!(rust.syntax, "monaco-built-in");
        assert!(!rust
            .capabilities
            .iter()
            .any(|capability| capability == "diagnostics"));

        let detected = EnvironmentItemRecord {
            id: "rust-analyzer".into(),
            environment_key: "local".into(),
            project_path: None,
            category: "language-server".into(),
            name: "rust-analyzer".into(),
            executable: Some("rust-analyzer".into()),
            path: Some("/usr/local/bin/rust-analyzer".into()),
            version: Some("rust-analyzer 1.0".into()),
            source: "PATH".into(),
            status: "detected".into(),
            compatibility: "detected-only".into(),
            capabilities_json: "[]".into(),
            metadata_json: "{}".into(),
            detected_at: "now".into(),
            updated_at: "now".into(),
        };
        let rust = language_supports_from_items(&[detected], false)
            .into_iter()
            .find(|item| item.id == "rust")
            .expect("Rust com servidor");
        assert_eq!(rust.status, "lsp-available");
        assert_eq!(
            rust.language_server_version.as_deref(),
            Some("rust-analyzer 1.0")
        );
        assert!(rust
            .capabilities
            .iter()
            .any(|capability| capability == "navigation"));
    }

    #[test]
    fn interpreta_framing_json_rpc_do_lsp_sem_truncar_frames() {
        let body = br#"{"jsonrpc":"2.0","id":7,"result":{"capabilities":{}}}"#;
        let mut buffer = format!("Content-Length: {}\r\n\r\n", body.len()).into_bytes();
        buffer.extend_from_slice(body);
        let message = take_protocol_frame(&mut buffer)
            .expect("frame completo")
            .expect("JSON válido");
        assert_eq!(message["id"], 7);
        assert!(buffer.is_empty());

        let mut partial = format!("Content-Length: {}\r\n\r\n", body.len()).into_bytes();
        partial.extend_from_slice(&body[..body.len() - 1]);
        assert!(take_protocol_frame(&mut partial).is_none());
        assert_eq!(
            language_server_spec("typescript").map(|(_, args)| args),
            Some(vec!["--stdio".into()])
        );
        assert!(language_server_spec("sql").is_none());
    }

    #[test]
    fn classifica_adaptadores_dap_sem_prometer_transporte_nao_implementado() {
        assert!(debug_adapter_spec("delve").is_err());
        assert!(debug_adapter_spec("codelldb").is_err());
        assert!(debug_adapter_spec("adapter-inexistente").is_err());
    }

    #[test]
    fn valida_caminho_de_adapter_retornado_pelo_host_remoto() {
        assert_eq!(
            remote_command_path("/opt/python/bin/python3\n", "Python com debugpy").unwrap(),
            "/opt/python/bin/python3"
        );
        assert!(remote_command_path("\n", "netcoredbg").is_err());
        assert!(remote_command_path("/tmp/adapter\u{0}\n", "netcoredbg").is_err());
    }

    /// Tentativas de acesso entre Workspaces pelos comandos Tauri reais (com o gate de verdade).
    #[test]
    fn comandos_recusam_acesso_entre_workspaces_e_papeis_insuficientes() {
        let state = gate_state();
        let db = pool(&state).unwrap();
        tauri::async_runtime::block_on(async {
            tenancy::sync(
                &db,
                &[
                    tenancy::RemoteWorkspace {
                        id: "v".into(),
                        kind: "organization".into(),
                        name: "Viewer".into(),
                        role: "VIEWER".into(),
                    },
                    tenancy::RemoteWorkspace {
                        id: "d".into(),
                        kind: "organization".into(),
                        name: "Dev".into(),
                        role: "DEVELOPER".into(),
                    },
                ],
            )
            .await
            .unwrap();
            for (path, tenant) in [("/qa/viewer-proj", "org:v"), ("/qa/dev-proj", "org:d")] {
                sqlx::query("INSERT INTO projects (id, name, path, created_at, updated_at, tenant_id) VALUES (?, ?, ?, 'x', 'x', ?)")
                    .bind(path).bind(path).bind(path).bind(tenant).execute(&db).await.unwrap();
            }
            sqlx::query("INSERT INTO ssh_connections (id, name, host, username, created_at, updated_at, tenant_id) VALUES ('s-v','s','h','u','x','x','org:v')")
                .execute(&db).await.unwrap();
        });
        let denied = |r: Result<(), AppError>| matches!(r, Err(AppError::Permission(_)));
        // VIEWER não escreve, não cria arquivo nem executa.
        assert!(denied(tauri::async_runtime::block_on(write_file(
            "/qa/viewer-proj".into(),
            "a.txt".into(),
            "x".into(),
            None,
            state.clone()
        ))));
        assert!(denied(tauri::async_runtime::block_on(create_file(
            "/qa/viewer-proj".into(),
            "b.txt".into(),
            state.clone()
        ))));
        assert!(denied(tauri::async_runtime::block_on(
            workspace_tools::delete_path("/qa/viewer-proj".into(), "a.txt".into(), state.clone())
        )));
        // Em um Workspace de DEVELOPER, a escrita passa pelo gate (falha depois, por o diretório não existir — não por permissão).
        let r = tauri::async_runtime::block_on(write_file(
            "/qa/dev-proj".into(),
            "a.txt".into(),
            "x".into(),
            None,
            state.clone(),
        ));
        assert!(
            !matches!(r, Err(AppError::Permission(ref m)) if m.contains("papel")),
            "{r:?}"
        );
        // Caminho de projeto que não está em nenhum Workspace do usuário cai no Pessoal e não herda papel de organização.
        // Conexão SSH de outro Workspace não pode ser usada por um projeto de DEVELOPER.
        let conn = tauri::async_runtime::block_on(tenancy::require_connection_access(
            &db,
            "s-v",
            "DEVELOPER",
            Some("/qa/dev-proj"),
        ));
        assert!(conn.is_err());
    }
}
