//! Entrega dos MCPs do Hub às sessões de agentes, SEM alterar as configurações globais dos agentes.
//!
//! Cada agente tem um adaptador que traduz os servidores autorizados para o mecanismo **por sessão** que a própria CLI
//! oferece (verificado em `--help`): Claude Code recebe `--mcp-config <arquivo 0600>` e o Codex recebe overrides
//! `-c mcp_servers.<nome>.*`. Agentes sem mecanismo por sessão (Gemini, Copilot, Cursor, Kiro, Grok, Antigravity…)
//! continuam na matriz como "manual" e o motivo é mostrado ao usuário. Novo agente = novo adaptador em `ADAPTERS`.
//!
//! Regras de seleção (aplicadas antes de qualquer adaptador): o servidor precisa estar ativo, autorizado para o agente,
//! no ambiente local, no escopo do projeto ativo e, em sessões somente leitura, marcado como permitido nelas.
//! Segredos nunca vão para a linha de comando digitada num terminal; só o processo iniciado pela Cactos (chat) pode
//! receber valores por variável de ambiente.

use super::*;
use crate::mcp_hub::{
    claude_json_entry, hub_dir, load_servers, resolve_for_client, secrets_for, toml_quote,
    McpServer, Resolved, SecretStore, SkippedItem,
};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const SESSION_DIR: &str = "mcp-sessions";
/// Rede de segurança: arquivos de sessão esquecidos (ex.: app encerrado à força) somem depois de 2 h.
const SESSION_FILE_MAX_AGE: std::time::Duration = std::time::Duration::from_secs(2 * 3600);
/// Na partida do app, qualquer arquivo com mais de 1 min é de uma execução anterior (nenhuma sessão sobrevive ao app).
const STARTUP_MAX_AGE: std::time::Duration = std::time::Duration::from_secs(60);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRequest {
    pub agent_id: String,
    pub project_path: Option<String>,
    /// "read-only" | "workspace-write" | "terminal" (agente em terminal: ele gerencia as próprias permissões).
    pub sandbox: String,
    /// "process": a Cactos inicia o processo (pode usar variáveis de ambiente). "terminal": linha digitada no shell
    /// (só argumentos, nunca segredos).
    pub delivery: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionPlan {
    pub agent_id: String,
    /// Existe entrega por sessão para este agente?
    pub supported: bool,
    pub how: String,
    pub injected: Vec<String>,
    /// Autorizados para o agente, mas bloqueados por regra (com motivo).
    pub skipped: Vec<SkippedItem>,
    /// Fora do escopo desta sessão (outro projeto/ambiente): só diagnóstico.
    pub out_of_scope: Vec<SkippedItem>,
}

/// Arquivos temporários de uma sessão (podem conter segredos resolvidos). São apagados quando o valor é descartado:
/// ao fim do processo do agente (chat), ao liberar o "lease" (terminal/Canvas) ou em qualquer erro no caminho.
#[derive(Default)]
pub(crate) struct SessionFiles(Vec<PathBuf>);

impl SessionFiles {
    pub(crate) fn paths(&self) -> &[PathBuf] {
        &self.0
    }
}

impl Drop for SessionFiles {
    fn drop(&mut self) {
        remove_files(&self.0);
    }
}

pub(crate) fn remove_files(paths: &[PathBuf]) {
    for path in paths {
        let _ = std::fs::remove_file(path);
    }
}

pub(crate) struct Injection {
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub plan: SessionPlan,
    pub files: SessionFiles,
}

pub(crate) struct BuildContext<'a> {
    pub session_dir: &'a Path,
    pub delivery: &'a str,
    /// false: apenas planeja (não cria arquivos).
    pub write: bool,
}

#[derive(Default)]
pub(crate) struct Built {
    pub files: Vec<PathBuf>,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub injected: Vec<String>,
    pub skipped: Vec<SkippedItem>,
}

pub(crate) trait AgentMcpAdapter: Sync {
    fn agent_id(&self) -> &'static str;
    fn how(&self) -> &'static str;
    fn build(&self, ctx: &BuildContext, servers: &[Resolved]) -> Result<Built, AppError>;
}

// ---------------------------------------------------------------------------------------------------------------
// Seleção
// ---------------------------------------------------------------------------------------------------------------

fn skipped(server: &McpServer, reason: &str) -> SkippedItem {
    SkippedItem {
        name: server.name.clone(),
        reason: reason.into(),
    }
}

pub(crate) struct Selection<'a> {
    pub included: Vec<&'a McpServer>,
    pub blocked: Vec<SkippedItem>,
    pub out_of_scope: Vec<SkippedItem>,
}

pub(crate) fn select_servers<'a>(
    servers: &'a [McpServer],
    request: &SessionRequest,
) -> Selection<'a> {
    let mut selection = Selection {
        included: vec![],
        blocked: vec![],
        out_of_scope: vec![],
    };
    let remote_project = request
        .project_path
        .as_deref()
        .is_some_and(|path| path.starts_with("ssh://"));
    for server in servers
        .iter()
        .filter(|s| s.agents.iter().any(|a| a == &request.agent_id))
    {
        if !server.enabled {
            selection.blocked.push(skipped(server, "desativado"));
        } else if remote_project {
            selection.blocked.push(skipped(server, "o projeto está num host SSH: a entrega de MCP a agentes remotos ainda não é suportada"));
        } else if server.environment != "local" {
            selection
                .out_of_scope
                .push(skipped(server, "pertence a outro ambiente (host SSH)"));
        } else if server.scope == "project"
            && server.project_path.as_deref() != request.project_path.as_deref()
        {
            selection
                .out_of_scope
                .push(skipped(server, "é de outro projeto"));
        } else if request.sandbox == "read-only" && !server.allow_read_only {
            selection.blocked.push(skipped(
                server,
                "sessão somente leitura: ative “Permitir em sessões somente leitura” neste MCP",
            ));
        } else {
            selection.included.push(server);
        }
    }
    selection
}

// ---------------------------------------------------------------------------------------------------------------
// Adaptadores
// ---------------------------------------------------------------------------------------------------------------

/// Cria o diretório de sessões com permissão 0700 (só o dono lê/lista).
fn create_private_dir(path: &Path) -> Result<(), AppError> {
    std::fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

#[cfg(unix)]
fn write_private(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(bytes)?;
    Ok(())
}

#[cfg(not(unix))]
fn write_private(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    std::fs::write(path, bytes)?;
    Ok(())
}

/// Claude Code: `--mcp-config <arquivo>` (JSON no formato `.mcp.json`). Não usa `--strict-mcp-config`: os MCPs que o
/// usuário já tem no Claude continuam valendo. O arquivo tem permissão 0600 e é removido por limpeza periódica.
struct ClaudeAdapter;

impl AgentMcpAdapter for ClaudeAdapter {
    fn agent_id(&self) -> &'static str {
        "claude"
    }
    fn how(&self) -> &'static str {
        "--mcp-config com arquivo temporário (0600), sem alterar ~/.claude.json"
    }
    fn build(&self, ctx: &BuildContext, servers: &[Resolved]) -> Result<Built, AppError> {
        let mut built = Built::default();
        if servers.is_empty() {
            return Ok(built);
        }
        let entries: serde_json::Map<String, serde_json::Value> = servers
            .iter()
            .map(|resolved| (resolved.server.name.clone(), claude_json_entry(resolved)))
            .collect();
        let path = if ctx.write {
            create_private_dir(ctx.session_dir)?;
            let path = ctx
                .session_dir
                .join(format!("claude-{}.json", Uuid::new_v4().simple()));
            write_private(
                &path,
                serde_json::to_string(&serde_json::json!({ "mcpServers": entries }))?.as_bytes(),
            )?;
            built.files.push(path.clone());
            path.display().to_string()
        } else {
            "<arquivo temporário>".to_string()
        };
        // Variádico: o Claude consome argumentos até a próxima flag. Quem monta a linha deve posicionar isto antes de
        // outra flag ou no fim (nunca antes do prompt posicional).
        built.args = vec!["--mcp-config".into(), path];
        built.injected = servers
            .iter()
            .map(|resolved| resolved.server.name.clone())
            .collect();
        Ok(built)
    }
}

/// Codex: overrides `-c mcp_servers.<nome>.<campo>=<TOML>` (verificado com `codex mcp get -c …`). Segredos de stdio
/// não são entregues (iriam em argv); token Bearer de servidor HTTP vai por variável de ambiente (só no processo
/// iniciado pela Cactos) referenciada por `bearer_token_env_var`.
struct CodexAdapter;

fn codex_override(name: &str, field: &str, value: &str) -> [String; 2] {
    ["-c".into(), format!("mcp_servers.{name}.{field}={value}")]
}

fn toml_inline_table(entries: &BTreeMap<String, String>) -> String {
    let items: Vec<String> = entries
        .iter()
        .map(|(key, value)| {
            let bare = key
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
            format!(
                "{} = {}",
                if bare { key.clone() } else { toml_quote(key) },
                toml_quote(value)
            )
        })
        .collect();
    format!("{{{}}}", items.join(", "))
}

fn codex_token_env_name(server_name: &str) -> String {
    format!(
        "CACTOS_MCP_{}_TOKEN",
        server_name.to_ascii_uppercase().replace('-', "_")
    )
}

impl AgentMcpAdapter for CodexAdapter {
    fn agent_id(&self) -> &'static str {
        "codex"
    }
    fn how(&self) -> &'static str {
        "overrides -c mcp_servers.* por sessão, sem alterar ~/.codex/config.toml"
    }
    fn build(&self, ctx: &BuildContext, servers: &[Resolved]) -> Result<Built, AppError> {
        let mut built = Built::default();
        for resolved in servers {
            let server = &resolved.server;
            let name = &server.name;
            let has_secrets = !server.secret_keys.is_empty();
            if server.transport == "http" {
                let mut env_var: Option<(String, String)> = None;
                if has_secrets {
                    let bearer = (server.secret_keys.len() == 1
                        && server.secret_keys[0].eq_ignore_ascii_case("authorization"))
                    .then(|| resolved.headers.get(&server.secret_keys[0]))
                    .flatten()
                    .and_then(|value| {
                        value
                            .strip_prefix("Bearer ")
                            .or_else(|| value.strip_prefix("bearer "))
                    });
                    match (bearer, ctx.delivery) {
                        (Some(token), "process") => {
                            env_var = Some((codex_token_env_name(name), token.to_string()))
                        }
                        (Some(_), _) => {
                            built.skipped.push(skipped(server, "o token Bearer só pode ser entregue quando a Cactos inicia o processo (chat); em terminal ele ficaria visível na linha de comando"));
                            continue;
                        }
                        (None, _) => {
                            built.skipped.push(skipped(server, "o Codex só aceita segredo de MCP HTTP como token Bearer (cabeçalho Authorization)"));
                            continue;
                        }
                    }
                }
                built.args.extend(codex_override(
                    name,
                    "url",
                    &toml_quote(server.url.as_deref().unwrap_or("")),
                ));
                let plain: BTreeMap<String, String> = server.headers.clone();
                if !plain.is_empty() {
                    built.args.extend(codex_override(
                        name,
                        "http_headers",
                        &toml_inline_table(&plain),
                    ));
                }
                if let Some((var, token)) = env_var {
                    built.args.extend(codex_override(
                        name,
                        "bearer_token_env_var",
                        &toml_quote(&var),
                    ));
                    built.env.insert(var, token);
                }
            } else {
                if has_secrets {
                    built.skipped.push(skipped(server, "o Codex só receberia segredos de MCP stdio em argumentos (visíveis a outros processos); sincronize com o Codex ou use um servidor HTTP com token Bearer"));
                    continue;
                }
                built.args.extend(codex_override(
                    name,
                    "command",
                    &toml_quote(server.command.as_deref().unwrap_or("")),
                ));
                let args: Vec<String> = server.args.iter().map(|arg| toml_quote(arg)).collect();
                built.args.extend(codex_override(
                    name,
                    "args",
                    &format!("[{}]", args.join(", ")),
                ));
                if !server.env.is_empty() {
                    built
                        .args
                        .extend(codex_override(name, "env", &toml_inline_table(&server.env)));
                }
            }
            built.injected.push(name.clone());
        }
        Ok(built)
    }
}

static CLAUDE: ClaudeAdapter = ClaudeAdapter;
static CODEX: CodexAdapter = CodexAdapter;
/// Registro de adaptadores: acrescentar um agente = implementar `AgentMcpAdapter` e listá-lo aqui.
static ADAPTERS: [&dyn AgentMcpAdapter; 2] = [&CLAUDE, &CODEX];

pub(crate) fn adapter_for(agent_id: &str) -> Option<&'static dyn AgentMcpAdapter> {
    ADAPTERS
        .iter()
        .copied()
        .find(|adapter| adapter.agent_id() == agent_id)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSupport {
    pub agent_id: String,
    pub supported: bool,
    pub how: String,
}

pub(crate) fn agent_support() -> Vec<AgentSupport> {
    ADAPTERS
        .iter()
        .map(|adapter| AgentSupport {
            agent_id: adapter.agent_id().into(),
            supported: true,
            how: adapter.how().into(),
        })
        .collect()
}

// ---------------------------------------------------------------------------------------------------------------
// Preparação da sessão
// ---------------------------------------------------------------------------------------------------------------

fn validate_request(request: &SessionRequest) -> Result<(), AppError> {
    let id_ok = !request.agent_id.is_empty()
        && request.agent_id.len() <= 64
        && request
            .agent_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-');
    if !id_ok
        || !matches!(
            request.sandbox.as_str(),
            "read-only" | "workspace-write" | "terminal"
        )
        || !matches!(request.delivery.as_str(), "process" | "terminal")
    {
        return Err(AppError::Permission("pedido de sessão MCP inválido".into()));
    }
    Ok(())
}

/// Na partida do app: apaga arquivos de sessão de execuções anteriores.
pub(crate) fn wipe_stale_session_files(data_dir: &Path) {
    cleanup_older_than(&data_dir.join(SESSION_DIR), STARTUP_MAX_AGE);
}

/// Rede de segurança periódica (a cada preparo de sessão).
pub(crate) fn cleanup_session_files(dir: &Path) {
    cleanup_older_than(dir, SESSION_FILE_MAX_AGE);
}

fn cleanup_older_than(dir: &Path, max_age: std::time::Duration) {
    let Ok(read) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in read.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age > max_age);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

pub(crate) fn prepare(
    dir: &Path,
    store: &dyn SecretStore,
    request: &SessionRequest,
    write: bool,
) -> Result<Injection, AppError> {
    validate_request(request)?;
    let servers = load_servers(dir)?;
    let selection = select_servers(&servers, request);
    let mut plan = SessionPlan {
        agent_id: request.agent_id.clone(),
        supported: false,
        how: "sem entrega por sessão: configure o MCP no próprio agente".into(),
        injected: vec![],
        skipped: selection.blocked.clone(),
        out_of_scope: selection.out_of_scope.clone(),
    };
    let Some(adapter) = adapter_for(&request.agent_id) else {
        // Agente sem mecanismo por sessão: tudo que estava autorizado e elegível fica como "manual".
        plan.skipped.extend(selection.included.iter().map(|s| {
            skipped(
                s,
                "este agente não tem entrega por sessão; configure no próprio agente",
            )
        }));
        return Ok(Injection {
            args: vec![],
            env: BTreeMap::new(),
            plan,
            files: SessionFiles::default(),
        });
    };
    plan.supported = true;
    plan.how = adapter.how().into();
    let session_dir = dir.join(SESSION_DIR);
    if write {
        cleanup_session_files(&session_dir);
    }
    let resolved: Vec<Resolved> = selection
        .included
        .iter()
        .map(|server| resolve_for_client(store, server))
        .collect();
    let built = adapter.build(
        &BuildContext {
            session_dir: &session_dir,
            delivery: &request.delivery,
            write,
        },
        &resolved,
    )?;
    plan.injected = built.injected;
    plan.skipped.extend(built.skipped);
    Ok(Injection {
        args: built.args,
        env: built.env,
        plan,
        files: SessionFiles(built.files),
    })
}

/// Texto curto para o chat/terminal explicando o que foi (ou não) entregue.
pub(crate) fn plan_notice(plan: &SessionPlan) -> Option<String> {
    if plan.injected.is_empty() && plan.skipped.is_empty() {
        return None;
    }
    let mut parts = Vec::new();
    if !plan.injected.is_empty() {
        parts.push(format!(
            "MCPs disponibilizados a esta sessão: {}.",
            plan.injected.join(", ")
        ));
    }
    for item in &plan.skipped {
        parts.push(format!(
            "Não disponibilizado “{}”: {}.",
            item.name, item.reason
        ));
    }
    Some(parts.join(" "))
}

/// Entrega para um processo que a Cactos inicia (chat). Nunca falha a sessão: erro vira aviso e a sessão segue sem MCP.
pub(crate) fn prepare_for_process<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    agent_id: &str,
    project_path: &str,
    sandbox: &str,
) -> Injection {
    let request = SessionRequest {
        agent_id: agent_id.into(),
        project_path: Some(project_path.into()),
        sandbox: sandbox.into(),
        delivery: "process".into(),
    };
    let result = hub_dir(app).and_then(|dir| prepare(&dir, &secrets_for(app), &request, true));
    result.unwrap_or_else(|error| Injection {
        args: vec![],
        env: BTreeMap::new(),
        files: SessionFiles::default(),
        plan: SessionPlan {
            agent_id: agent_id.into(),
            skipped: vec![SkippedItem {
                name: "MCP Hub".into(),
                reason: format!("falha ao preparar os MCPs ({error}); a sessão segue sem eles"),
            }],
            ..Default::default()
        },
    })
}

// ---------------------------------------------------------------------------------------------------------------
// Comandos Tauri
// ---------------------------------------------------------------------------------------------------------------

static LEASES: Mutex<Vec<(String, SessionFiles)>> = Mutex::new(Vec::new());

fn register_lease(files: SessionFiles) -> Option<String> {
    if files.paths().is_empty() {
        return None;
    }
    let id = format!("lease-{}", &Uuid::new_v4().simple().to_string()[..12]);
    LEASES.lock().ok()?.push((id.clone(), files));
    Some(id)
}

/// Libera (apaga) os arquivos de uma sessão de terminal. Idempotente.
pub(crate) fn release_lease(id: &str) -> bool {
    let Ok(mut leases) = LEASES.lock() else {
        return false;
    };
    let before = leases.len();
    leases.retain(|(lease, _)| lease != id);
    leases.len() != before
}

fn valid_lease(id: &str) -> bool {
    id.strip_prefix("lease-")
        .is_some_and(|rest| rest.len() == 12 && rest.chars().all(|c| c.is_ascii_hexdigit()))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedSession {
    /// Identificador para liberar os arquivos temporários quando a sessão do terminal terminar.
    pub lease: Option<String>,
    /// Argumentos a acrescentar à linha de lançamento do agente (nunca contêm segredos).
    pub args: Vec<String>,
    pub plan: SessionPlan,
}

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| AppError::Terminal("tarefa de entrega de MCP interrompida".into()))?
}

/// Prepara os MCPs para um agente aberto numa aba/painel de terminal (entrega sempre "terminal": sem segredos em argv).
#[tauri::command]
pub(crate) async fn mcp_hub_prepare_session(
    app: AppHandle,
    request: SessionRequest,
) -> Result<PreparedSession, AppError> {
    let dir = hub_dir(&app)?;
    let store = secrets_for(&app);
    let request = SessionRequest {
        delivery: "terminal".into(),
        ..request
    };
    blocking(move || {
        let injection = prepare(&dir, &store, &request, true)?;
        Ok(PreparedSession {
            lease: register_lease(injection.files),
            args: injection.args,
            plan: injection.plan,
        })
    })
    .await
}

/// Pré-visualização para a UI: o que seria entregue (sem criar arquivos nem ler valores secretos para fora).
#[tauri::command]
pub(crate) async fn mcp_hub_session_preview(
    app: AppHandle,
    request: SessionRequest,
) -> Result<SessionPlan, AppError> {
    let dir = hub_dir(&app)?;
    let store = secrets_for(&app);
    blocking(move || Ok(prepare(&dir, &store, &request, false)?.plan)).await
}

/// Apaga os arquivos temporários de uma sessão de terminal/Canvas (chamado quando o PTY termina ou o painel fecha).
#[tauri::command]
pub(crate) fn mcp_hub_release_session(lease: String) -> Result<bool, AppError> {
    if !valid_lease(&lease) {
        return Err(AppError::Permission(
            "identificador de sessão MCP inválido".into(),
        ));
    }
    Ok(release_lease(&lease))
}

#[tauri::command]
pub(crate) fn mcp_hub_agent_support() -> Vec<AgentSupport> {
    agent_support()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp_hub::upsert_server;
    use std::cell::RefCell;
    use std::path::PathBuf;
    use std::sync::Mutex as StdMutex;

    #[derive(Default)]
    struct MemSecrets(StdMutex<RefCell<BTreeMap<String, String>>>);
    impl SecretStore for MemSecrets {
        fn get(&self, id: &str, key: &str) -> Option<String> {
            self.0
                .lock()
                .unwrap()
                .borrow()
                .get(&format!("{id}:{key}"))
                .cloned()
        }
        fn set(&self, id: &str, key: &str, value: &str) -> Result<(), AppError> {
            self.0
                .lock()
                .unwrap()
                .borrow_mut()
                .insert(format!("{id}:{key}"), value.into());
            Ok(())
        }
        fn delete(&self, id: &str, key: &str) {
            self.0
                .lock()
                .unwrap()
                .borrow_mut()
                .remove(&format!("{id}:{key}"));
        }
    }

    fn dir(label: &str) -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("cactos-inject-{label}-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    fn server(name: &str, transport: &str, agents: &[&str]) -> McpServer {
        McpServer {
            id: String::new(),
            name: name.into(),
            transport: transport.into(),
            command: (transport == "stdio").then(|| "npx".into()),
            args: if transport == "stdio" {
                vec!["-y".into(), "pacote \"x\"".into()]
            } else {
                vec![]
            },
            env: BTreeMap::new(),
            url: (transport == "http").then(|| "https://mcp.exemplo.com/mcp".into()),
            headers: BTreeMap::new(),
            secret_keys: vec![],
            scope: "global".into(),
            project_path: None,
            environment: "local".into(),
            agents: agents.iter().map(|a| a.to_string()).collect(),
            enabled: true,
            allow_read_only: false,
            origin: "manual".into(),
            last_test: None,
        }
    }

    fn request(agent: &str, sandbox: &str, delivery: &str) -> SessionRequest {
        SessionRequest {
            agent_id: agent.into(),
            project_path: Some("/work/app".into()),
            sandbox: sandbox.into(),
            delivery: delivery.into(),
        }
    }

    fn add(
        dir: &Path,
        store: &MemSecrets,
        server: McpServer,
        secrets: &[(&str, &str)],
    ) -> McpServer {
        upsert_server(
            dir,
            store,
            server,
            secrets
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
        )
        .unwrap()
    }

    #[test]
    fn selecao_respeita_agente_ambiente_projeto_estado_e_somente_leitura() {
        let mut all = vec![];
        let mut ok = server("ok", "stdio", &["claude"]);
        ok.allow_read_only = true;
        let off = McpServer {
            enabled: false,
            ..server("desligado", "stdio", &["claude"])
        };
        let other_agent = server("so-codex", "stdio", &["codex"]);
        let remote = McpServer {
            environment: "ssh:vps".into(),
            ..server("remoto", "stdio", &["claude"])
        };
        let mine = McpServer {
            scope: "project".into(),
            project_path: Some("/work/app".into()),
            allow_read_only: true,
            ..server("deste-projeto", "stdio", &["claude"])
        };
        let theirs = McpServer {
            scope: "project".into(),
            project_path: Some("/work/outro".into()),
            ..server("de-outro", "stdio", &["claude"])
        };
        let writes = server("escreve", "stdio", &["claude"]);
        all.extend([ok, off, other_agent, remote, mine, theirs, writes]);
        let names =
            |items: &[SkippedItem]| items.iter().map(|i| i.name.clone()).collect::<Vec<_>>();

        let rw = select_servers(&all, &request("claude", "workspace-write", "process"));
        assert_eq!(
            rw.included
                .iter()
                .map(|s| s.name.as_str())
                .collect::<Vec<_>>(),
            ["ok", "deste-projeto", "escreve"]
        );
        assert_eq!(names(&rw.blocked), ["desligado"]);
        assert_eq!(names(&rw.out_of_scope), ["remoto", "de-outro"]);

        let ro = select_servers(&all, &request("claude", "read-only", "process"));
        assert_eq!(
            ro.included
                .iter()
                .map(|s| s.name.as_str())
                .collect::<Vec<_>>(),
            ["ok", "deste-projeto"]
        );
        assert!(ro
            .blocked
            .iter()
            .any(|b| b.name == "escreve" && b.reason.contains("somente leitura")));

        let term = select_servers(&all, &request("claude", "terminal", "terminal"));
        assert_eq!(
            term.included.len(),
            3,
            "agente em terminal gerencia as próprias permissões"
        );

        let mut remote_project = request("claude", "workspace-write", "process");
        remote_project.project_path = Some("ssh://vps/home/app".into());
        let remote = select_servers(&all, &remote_project);
        assert!(remote.included.is_empty());
        assert!(remote.blocked.iter().any(|b| b.reason.contains("host SSH")));
    }

    #[test]
    fn claude_recebe_arquivo_temporario_0600_com_segredos_resolvidos_e_args_sem_segredo() {
        let d = dir("claude");
        let store = MemSecrets::default();
        let mut github = server("github", "http", &["claude"]);
        github.headers.insert("X-Modo".into(), "leitura".into());
        add(
            &d,
            &store,
            github,
            &[("Authorization", "Bearer ghp_FICTICIO123")],
        );
        let mut fs = server("fs", "stdio", &["claude"]);
        fs.env.insert("ROOT".into(), "/tmp".into());
        add(&d, &store, fs, &[("API_KEY", "chave-ficticia-9")]);
        add(&d, &store, server("so-codex", "stdio", &["codex"]), &[]);

        let injection =
            prepare(&d, &store, &request("claude", "terminal", "terminal"), true).unwrap();
        assert_eq!(injection.args[0], "--mcp-config");
        assert_eq!(injection.args.len(), 2);
        assert!(
            !injection.args.concat().contains("ghp_FICTICIO123")
                && !injection.args.concat().contains("chave-ficticia-9")
        );
        assert!(injection.env.is_empty());
        assert_eq!(injection.plan.injected, ["github", "fs"]);
        let file = PathBuf::from(&injection.args[1]);
        assert!(file.starts_with(d.join(SESSION_DIR)));
        let json: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(json["mcpServers"]["github"]["type"], "http");
        assert_eq!(
            json["mcpServers"]["github"]["headers"]["Authorization"],
            "Bearer ghp_FICTICIO123"
        );
        assert_eq!(json["mcpServers"]["github"]["headers"]["X-Modo"], "leitura");
        assert_eq!(
            json["mcpServers"]["fs"]["env"]["API_KEY"],
            "chave-ficticia-9"
        );
        assert!(json["mcpServers"].get("so-codex").is_none());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        // prévia não cria arquivo
        let before = std::fs::read_dir(d.join(SESSION_DIR)).unwrap().count();
        let preview = prepare(
            &d,
            &store,
            &request("claude", "terminal", "terminal"),
            false,
        )
        .unwrap();
        assert_eq!(
            std::fs::read_dir(d.join(SESSION_DIR)).unwrap().count(),
            before
        );
        assert_eq!(preview.args[1], "<arquivo temporário>");
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn codex_recebe_overrides_formato_verificado_e_nunca_segredo_em_argv() {
        let d = dir("codex");
        let store = MemSecrets::default();
        let mut plain = server("fs", "stdio", &["codex"]);
        plain.env.insert("MODO".into(), "ro \"x\"".into());
        add(&d, &store, plain, &[]);
        add(&d, &store, server("web", "http", &["codex"]), &[]);
        add(
            &d,
            &store,
            server("secreto-stdio", "stdio", &["codex"]),
            &[("API_KEY", "chave-ficticia-9")],
        );
        add(
            &d,
            &store,
            server("gh", "http", &["codex"]),
            &[("Authorization", "Bearer ghp_FICTICIO123")],
        );
        add(
            &d,
            &store,
            server("outro-header", "http", &["codex"]),
            &[("X-Api-Key", "k-ficticia-1")],
        );

        let process = prepare(
            &d,
            &store,
            &request("codex", "workspace-write", "process"),
            true,
        )
        .unwrap();
        let joined = process.args.join(" ");
        assert!(joined.contains(r#"mcp_servers.fs.command="npx""#));
        assert!(joined.contains(r#"mcp_servers.fs.args=["-y", "pacote \"x\""]"#));
        assert!(joined.contains(r#"mcp_servers.fs.env={MODO = "ro \"x\""}"#));
        assert!(joined.contains(r#"mcp_servers.web.url="https://mcp.exemplo.com/mcp""#));
        assert!(joined.contains(r#"mcp_servers.gh.bearer_token_env_var="CACTOS_MCP_GH_TOKEN""#));
        assert_eq!(
            process.env.get("CACTOS_MCP_GH_TOKEN").map(String::as_str),
            Some("ghp_FICTICIO123")
        );
        for secret in ["ghp_FICTICIO123", "chave-ficticia-9", "k-ficticia-1"] {
            assert!(!joined.contains(secret), "{secret} em argv");
        }
        assert!(process.args.chunks(2).all(|pair| pair[0] == "-c"));
        assert_eq!(process.plan.injected, ["fs", "web", "gh"]);
        let reasons: Vec<&str> = process
            .plan
            .skipped
            .iter()
            .map(|s| s.reason.as_str())
            .collect();
        assert!(
            reasons.iter().any(|r| r.contains("argumentos (visíveis"))
                && reasons.iter().any(|r| r.contains("token Bearer"))
        );

        // em terminal o token Bearer também é recusado (não pode ir na linha digitada) e não há variáveis de ambiente
        let terminal =
            prepare(&d, &store, &request("codex", "terminal", "terminal"), true).unwrap();
        assert!(terminal.env.is_empty());
        assert!(!terminal.plan.injected.contains(&"gh".to_string()));
        assert!(terminal.plan.skipped.iter().any(|s| s.name == "gh"
            && s.reason
                .contains("só pode ser entregue quando a Cactos inicia o processo")));
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn agente_sem_adaptador_fica_manual_com_motivo_e_nada_e_gravado() {
        let d = dir("manual");
        let store = MemSecrets::default();
        add(&d, &store, server("fs", "stdio", &["gemini"]), &[]);
        let injection =
            prepare(&d, &store, &request("gemini", "terminal", "terminal"), true).unwrap();
        assert!(injection.args.is_empty() && injection.env.is_empty());
        assert!(!injection.plan.supported);
        assert!(injection
            .plan
            .skipped
            .iter()
            .any(|s| s.name == "fs" && s.reason.contains("não tem entrega por sessão")));
        assert!(!d.join(SESSION_DIR).exists());
        assert!(agent_support().iter().all(|s| s.supported) && agent_support().len() == 2);
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn pedidos_invalidos_sao_recusados_e_aviso_resume_o_plano() {
        let d = dir("invalido");
        let store = MemSecrets::default();
        for bad in [
            SessionRequest {
                agent_id: "x; rm".into(),
                ..request("claude", "terminal", "terminal")
            },
            SessionRequest {
                sandbox: "full".into(),
                ..request("claude", "terminal", "terminal")
            },
            SessionRequest {
                delivery: "pty".into(),
                ..request("claude", "terminal", "terminal")
            },
        ] {
            assert!(prepare(&d, &store, &bad, false).is_err());
        }
        let plan = SessionPlan {
            injected: vec!["github".into()],
            skipped: vec![SkippedItem {
                name: "fs".into(),
                reason: "desativado".into(),
            }],
            ..Default::default()
        };
        assert_eq!(
            plan_notice(&plan).unwrap(),
            "MCPs disponibilizados a esta sessão: github. Não disponibilizado “fs”: desativado."
        );
        assert!(plan_notice(&SessionPlan::default()).is_none());
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn limpeza_remove_so_arquivos_antigos() {
        let d = dir("limpeza");
        let fresh = d.join("novo.json");
        let old = d.join("velho.json");
        std::fs::write(&fresh, "{}").unwrap();
        std::fs::write(&old, "{}").unwrap();
        let file = std::fs::File::options().write(true).open(&old).unwrap();
        file.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(13 * 3600))
            .unwrap();
        cleanup_session_files(&d);
        assert!(fresh.exists() && !old.exists());
        std::fs::remove_dir_all(d).ok();
    }

    /// NATIVO: a CLI real do Codex interpreta os overrides gerados (`codex mcp get` é somente leitura e não grava nada).
    /// Rodar com: `cargo test --lib native_codex -- --ignored`.
    #[test]
    #[ignore = "nativo: usa a CLI codex instalada (somente leitura)"]
    fn native_codex_real_entende_os_overrides_gerados() {
        if Command::new("codex").arg("--version").output().is_err() {
            eprintln!("codex indisponível: ignorado");
            return;
        }
        let d = dir("native-codex");
        let store = MemSecrets::default();
        let mut stdio = server("sonda-stdio", "stdio", &["codex"]);
        stdio.env.insert("MODO".into(), "x".into());
        add(&d, &store, stdio, &[]);
        let mut web = server("sonda-web", "http", &["codex"]);
        web.headers.insert("X-Teste".into(), "1".into());
        add(&d, &store, web, &[]);
        add(
            &d,
            &store,
            server("sonda-token", "http", &["codex"]),
            &[("Authorization", "Bearer FICTICIO-TOKEN-1")],
        );
        let injection = prepare(
            &d,
            &store,
            &request("codex", "workspace-write", "process"),
            true,
        )
        .unwrap();
        assert_eq!(
            injection.plan.injected,
            ["sonda-stdio", "sonda-web", "sonda-token"]
        );
        let get = |name: &str| {
            let output = Command::new("codex")
                .args(["mcp", "get", name])
                .args(&injection.args)
                .output()
                .unwrap();
            String::from_utf8_lossy(&output.stdout).into_owned()
                + &String::from_utf8_lossy(&output.stderr)
        };
        let stdio_out = get("sonda-stdio");
        assert!(
            stdio_out.contains("transport: stdio")
                && stdio_out.contains("command: npx")
                && stdio_out.contains("MODO"),
            "{stdio_out}"
        );
        let web_out = get("sonda-web");
        assert!(
            web_out.contains("streamable_http")
                && web_out.contains("https://mcp.exemplo.com/mcp")
                && web_out.contains("X-Teste"),
            "{web_out}"
        );
        let token_out = get("sonda-token");
        assert!(
            token_out.contains("bearer_token_env_var: CACTOS_MCP_SONDA_TOKEN_TOKEN")
                && !token_out.contains("FICTICIO-TOKEN-1"),
            "{token_out}"
        );
        std::fs::remove_dir_all(d).ok();
    }

    // ---- ciclo de vida dos arquivos temporários ----

    #[test]
    fn arquivo_de_sessao_e_apagado_ao_descartar_e_o_diretorio_e_privado() {
        let d = dir("ciclo");
        let store = MemSecrets::default();
        add(
            &d,
            &store,
            server("fs", "stdio", &["claude"]),
            &[("API_KEY", "chave-ficticia-9")],
        );
        let injection = prepare(
            &d,
            &store,
            &request("claude", "workspace-write", "process"),
            true,
        )
        .unwrap();
        let file = PathBuf::from(&injection.args[1]);
        assert!(file.exists() && injection.files.paths() == [file.clone()]);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(d.join(SESSION_DIR))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
        }
        drop(injection.files); // fim do processo do agente (watcher) ou erro no caminho
        assert!(
            !file.exists(),
            "o arquivo com segredos deve sumir ao encerrar a sessão"
        );
        // erro depois do preparo (ex.: falha ao iniciar o processo) também apaga, sem ninguém chamar nada
        let again = prepare(
            &d,
            &store,
            &request("claude", "workspace-write", "process"),
            true,
        )
        .unwrap();
        let path = PathBuf::from(&again.args[1]);
        let failing = || -> Result<(), AppError> {
            let _guard = again.files;
            Err(AppError::Terminal("falha ao iniciar".into()))
        };
        assert!(failing().is_err());
        assert!(!path.exists());
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn lease_de_terminal_libera_o_arquivo_uma_vez_e_recusa_ids_invalidos() {
        let d = dir("lease");
        let store = MemSecrets::default();
        add(
            &d,
            &store,
            server("fs", "stdio", &["claude"]),
            &[("API_KEY", "chave-ficticia-9")],
        );
        let injection =
            prepare(&d, &store, &request("claude", "terminal", "terminal"), true).unwrap();
        let file = PathBuf::from(&injection.args[1]);
        let lease = register_lease(injection.files).expect("há arquivo, há lease");
        assert!(valid_lease(&lease) && file.exists());
        assert!(release_lease(&lease));
        assert!(!file.exists(), "liberar o lease apaga o arquivo");
        assert!(!release_lease(&lease), "idempotente");
        assert!(
            register_lease(SessionFiles::default()).is_none(),
            "sem arquivo não há lease"
        );
        for bad in [
            "",
            "lease-",
            "lease-../../x",
            "lease-ZZZZZZZZZZZZ",
            "outro-0123456789ab",
            "lease-0123456789abc",
        ] {
            assert!(!valid_lease(bad), "{bad}");
        }
        assert!(mcp_hub_release_session("../../etc/passwd".into()).is_err());
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn partida_do_app_apaga_so_arquivos_de_execucoes_anteriores() {
        let d = dir("partida");
        let sessions = d.join(SESSION_DIR);
        std::fs::create_dir_all(&sessions).unwrap();
        let fresh = sessions.join("claude-novo.json");
        let stale = sessions.join("claude-antigo.json");
        std::fs::write(&fresh, "{}").unwrap();
        std::fs::write(&stale, "{\"segredo\":\"x\"}").unwrap();
        std::fs::File::options()
            .write(true)
            .open(&stale)
            .unwrap()
            .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(300))
            .unwrap();
        wipe_stale_session_files(&d);
        assert!(fresh.exists() && !stale.exists());
        wipe_stale_session_files(&d.join("nao-existe")); // sem diretório: não falha
        std::fs::remove_dir_all(d).ok();
    }

    // ---- permissões por agente ----

    #[test]
    fn matriz_de_permissoes_por_agente_nunca_entrega_mcp_nao_autorizado() {
        let d = dir("matriz");
        let store = MemSecrets::default();
        add(&d, &store, server("so-claude", "stdio", &["claude"]), &[]);
        add(&d, &store, server("so-codex", "stdio", &["codex"]), &[]);
        add(
            &d,
            &store,
            server("ambos", "http", &["claude", "codex"]),
            &[],
        );
        add(&d, &store, server("so-gemini", "stdio", &["gemini"]), &[]);
        add(&d, &store, server("ninguem", "stdio", &[]), &[]);
        let injected = |agent: &str, sandbox: &str, delivery: &str| -> Vec<String> {
            let mut names = prepare(&d, &store, &request(agent, sandbox, delivery), false)
                .unwrap()
                .plan
                .injected;
            names.sort();
            names
        };
        for delivery in ["process", "terminal"] {
            assert_eq!(
                injected("claude", "workspace-write", delivery),
                ["ambos", "so-claude"]
            );
            assert_eq!(
                injected("codex", "workspace-write", delivery),
                ["ambos", "so-codex"]
            );
        }
        // agentes sem adaptador nunca recebem nada, mesmo autorizados
        assert!(injected("gemini", "workspace-write", "process").is_empty());
        assert!(injected("copilot", "terminal", "terminal").is_empty());
        // somente leitura: nenhum MCP (nenhum foi marcado como permitido)
        assert!(injected("claude", "read-only", "process").is_empty());
        let gemini = prepare(
            &d,
            &store,
            &request("gemini", "workspace-write", "process"),
            false,
        )
        .unwrap();
        assert!(gemini
            .plan
            .skipped
            .iter()
            .any(|s| s.name == "so-gemini" && s.reason.contains("não tem entrega por sessão")));
        assert!(gemini
            .plan
            .skipped
            .iter()
            .all(|s| s.name != "so-claude" && s.name != "ninguem"));
        // pedido de um agente nunca vaza o plano de outro
        let claude_plan = prepare(
            &d,
            &store,
            &request("claude", "workspace-write", "process"),
            false,
        )
        .unwrap()
        .plan;
        assert!(
            claude_plan.out_of_scope.is_empty()
                && !claude_plan.injected.contains(&"so-codex".to_string())
        );
        std::fs::remove_dir_all(d).ok();
    }

    // ---- integração com servidores MCP locais (reais) ----

    use crate::mcp_hub::tests::{fake_http, node_available, FAKE_STDIO};

    /// Reconstrói um servidor a partir de uma entrada do `--mcp-config` do Claude, como o próprio Claude faria.
    fn server_from_claude_entry(
        name: &str,
        entry: &serde_json::Value,
        secret_keys: &[&str],
    ) -> (McpServer, BTreeMap<String, String>) {
        let strings = |value: &serde_json::Value| -> BTreeMap<String, String> {
            value
                .as_object()
                .map(|o| {
                    o.iter()
                        .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string())))
                        .collect()
                })
                .unwrap_or_default()
        };
        let http = entry["type"] == "http";
        let mut server = server(name, if http { "http" } else { "stdio" }, &["claude"]);
        server.command = entry["command"].as_str().map(String::from);
        server.args = entry["args"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        server.url = entry["url"].as_str().map(String::from);
        let (secrets, plain): (BTreeMap<_, _>, BTreeMap<_, _>) = strings(if http {
            &entry["headers"]
        } else {
            &entry["env"]
        })
        .into_iter()
        .partition(|(key, _)| secret_keys.contains(&key.as_str()));
        if http {
            server.headers = plain
        } else {
            server.env = plain
        }
        (server, secrets)
    }

    #[test]
    fn integracao_claude_o_arquivo_entregue_inicia_servidores_reais_stdio_e_http() {
        if !node_available() {
            eprintln!("node indisponível: ignorado");
            return;
        }
        let d = dir("int-claude");
        let store = MemSecrets::default();
        let (url, seen) = fake_http(true);
        let mut local = server("local", "stdio", &["claude"]);
        local.command = Some("node".into());
        local.args = vec!["-e".into(), FAKE_STDIO.into()];
        local.env.insert("MODO".into(), "integracao".into());
        add(&d, &store, local, &[("API_KEY", "chave-ficticia-int")]);
        let mut web = server("web", "http", &["claude"]);
        web.url = Some(url);
        add(
            &d,
            &store,
            web,
            &[("Authorization", "Bearer token-http-123")],
        );

        let injection = prepare(
            &d,
            &store,
            &request("claude", "workspace-write", "process"),
            true,
        )
        .unwrap();
        assert_eq!(injection.plan.injected, ["local", "web"]);
        let config: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&injection.args[1]).unwrap()).unwrap();
        // 1) stdio: o comando, os argumentos e o segredo chegam ao processo exatamente como o agente os usaria
        let (local_server, local_env) =
            server_from_claude_entry("local", &config["mcpServers"]["local"], &["API_KEY"]);
        let result = crate::mcp_hub::test_server(
            &local_server,
            &local_env,
            std::time::Duration::from_secs(15),
        );
        assert!(result.ok, "{}", result.message);
        assert_eq!(
            result
                .tools
                .iter()
                .map(|t| t.name.as_str())
                .collect::<Vec<_>>(),
            ["eco", "soma"]
        );
        let log = crate::mcp_hub::test_server(
            &local_server,
            &local_env,
            std::time::Duration::from_secs(15),
        )
        .log
        .join("\n");
        assert!(
            log.contains("MODO=integracao")
                && log.contains("••••")
                && !log.contains("chave-ficticia-int"),
            "{log}"
        );
        // 2) HTTP: o cabeçalho Authorization do arquivo autentica no servidor real (sem ele o servidor dá 401)
        let (web_server, web_headers) =
            server_from_claude_entry("web", &config["mcpServers"]["web"], &["Authorization"]);
        let result = crate::mcp_hub::test_server(
            &web_server,
            &web_headers,
            std::time::Duration::from_secs(15),
        );
        assert!(result.ok, "{}", result.message);
        assert_eq!(result.server_name.as_deref(), Some("http-falso"));
        assert!(seen
            .lock()
            .unwrap()
            .iter()
            .all(|head| head.contains("Authorization: Bearer token-http-123")));
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn integracao_codex_os_overrides_entregues_iniciam_servidores_reais_e_o_token_chega_por_ambiente(
    ) {
        if !node_available() {
            eprintln!("node indisponível: ignorado");
            return;
        }
        let d = dir("int-codex");
        let store = MemSecrets::default();
        let (url, seen) = fake_http(true);
        let mut local = server("local", "stdio", &["codex"]);
        local.command = Some("node".into());
        local.args = vec!["-e".into(), FAKE_STDIO.into()];
        local.env.insert("MODO".into(), "integracao".into());
        add(&d, &store, local, &[]);
        let mut web = server("web", "http", &["codex"]);
        web.url = Some(url);
        add(
            &d,
            &store,
            web,
            &[("Authorization", "Bearer token-http-123")],
        );

        let injection = prepare(
            &d,
            &store,
            &request("codex", "workspace-write", "process"),
            true,
        )
        .unwrap();
        assert_eq!(injection.plan.injected, ["local", "web"]);
        // o Codex lê cada `-c chave=valor` como TOML: reconstruímos a mesma configuração
        let toml_text: String = injection
            .args
            .chunks(2)
            .map(|pair| pair[1].replacen('=', " = ", 1))
            .collect::<Vec<_>>()
            .join("\n");
        let table: toml::Table = toml_text
            .parse()
            .unwrap_or_else(|e| panic!("{e}\n{toml_text}"));
        let servers = table["mcp_servers"].as_table().unwrap();
        let local_cfg = servers["local"].as_table().unwrap();
        let mut local_server = server("local", "stdio", &["codex"]);
        local_server.command = local_cfg["command"].as_str().map(String::from);
        local_server.args = local_cfg["args"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str().map(String::from))
            .collect();
        local_server.env = local_cfg["env"]
            .as_table()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string()))
            .collect();
        let result = crate::mcp_hub::test_server(
            &local_server,
            &BTreeMap::new(),
            std::time::Duration::from_secs(15),
        );
        assert!(result.ok, "{}", result.message);
        assert!(result.log.join("\n").contains("MODO=integracao"));
        // HTTP: o Codex lê o token da variável apontada por `bearer_token_env_var` (que só existe no processo)
        let web_cfg = servers["web"].as_table().unwrap();
        let var = web_cfg["bearer_token_env_var"].as_str().unwrap();
        assert!(!toml_text.contains("token-http-123"));
        let mut web_server = server("web", "http", &["codex"]);
        web_server.url = web_cfg["url"].as_str().map(String::from);
        let header = BTreeMap::from([(
            "Authorization".to_string(),
            format!("Bearer {}", injection.env[var]),
        )]);
        let result =
            crate::mcp_hub::test_server(&web_server, &header, std::time::Duration::from_secs(15));
        assert!(result.ok, "{}", result.message);
        assert!(!seen.lock().unwrap().is_empty());
        std::fs::remove_dir_all(d).ok();
    }
}
