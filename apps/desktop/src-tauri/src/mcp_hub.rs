//! MCP Hub: registro central de servidores MCP, teste de handshake real (stdio e Streamable HTTP), importação das
//! configurações do Claude Code e do Codex e sincronização reversível de volta para esses clientes.
//!
//! Princípios:
//! - O registro guarda só dados **não secretos** (`mcp-hub.json`); valores secretos (env/headers) ficam no cofre do SO.
//! - Nada é executado ao listar/visualizar. Um servidor stdio só roda quando o usuário pede "Testar".
//! - Configurações externas (`~/.claude.json`, `~/.codex/config.toml`) são lidas para prévia (segredos mascarados) e
//!   só escritas após confirmação, com backup e restauração.
//! - Servidores de hosts SSH são cadastrados, mas teste/sincronização só existem para o host local (nunca misturamos
//!   executáveis, caminhos ou credenciais locais com remotos).

use super::*;
use std::collections::BTreeMap;
use std::io::{BufRead, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const STORE_FILE: &str = "mcp-hub.json";
const BACKUP_DIR: &str = "mcp-backups";
const PROTOCOL_VERSION: &str = "2025-06-18";
const MAX_SERVERS: usize = 200;
const MAX_TOOLS: usize = 300;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(20);
static STORE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

// ---------------------------------------------------------------------------------------------------------------
// Modelo
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpTestResult {
    pub at: String,
    pub ok: bool,
    pub message: String,
    pub server_name: Option<String>,
    pub server_version: Option<String>,
    pub protocol_version: Option<String>,
    pub tools: Vec<McpToolInfo>,
    pub resources: Option<usize>,
    pub prompts: Option<usize>,
    /// Linhas de log já sanitizadas (segredos mascarados).
    pub log: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    #[serde(default)]
    pub id: String,
    pub name: String,
    /// "stdio" | "http" (Streamable HTTP).
    pub transport: String,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    /// Variáveis de ambiente NÃO secretas.
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub url: Option<String>,
    /// Cabeçalhos HTTP NÃO secretos.
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    /// Nomes (env ou cabeçalho) cujos valores estão no cofre do sistema.
    #[serde(default)]
    pub secret_keys: Vec<String>,
    /// "global" | "project".
    #[serde(default = "default_scope")]
    pub scope: String,
    #[serde(default)]
    pub project_path: Option<String>,
    /// "local" | "ssh:<id>".
    #[serde(default = "default_environment")]
    pub environment: String,
    /// Agentes autorizados a receber este MCP (ids do catálogo de agentes).
    #[serde(default)]
    pub agents: Vec<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Permite entregar este MCP a sessões de agente em modo somente leitura (padrão: não).
    #[serde(default)]
    pub allow_read_only: bool,
    #[serde(default = "default_origin")]
    pub origin: String,
    #[serde(default)]
    pub last_test: Option<McpTestResult>,
}

fn default_scope() -> String {
    "global".into()
}
fn default_environment() -> String {
    "local".into()
}
fn default_true() -> bool {
    true
}
fn default_origin() -> String {
    "manual".into()
}

// ---------------------------------------------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------------------------------------------

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Permission(format!("MCP inválido: {}", message.into()))
}

fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(first) if first.is_ascii_alphanumeric())
        && name.len() <= 48
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn valid_env_key(key: &str) -> bool {
    let mut chars = key.chars();
    matches!(chars.next(), Some(first) if first.is_ascii_alphabetic() || first == '_')
        && key.len() <= 128
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn valid_header_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn clean_value(value: &str) -> bool {
    value.len() <= 8192 && !value.contains(['\r', '\n', '\0'])
}

/// Só HTTPS, ou HTTP para a própria máquina (localhost/127.0.0.1/[::1]); sem credenciais na URL.
pub(crate) fn validate_mcp_url(url: &str) -> Result<(), AppError> {
    if url.len() > 2048 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(invalid("URL malformada"));
    }
    let (secure, rest) = if let Some(rest) = url.strip_prefix("https://") {
        (true, rest)
    } else if let Some(rest) = url.strip_prefix("http://") {
        (false, rest)
    } else {
        return Err(invalid(
            "a URL deve começar com https:// (ou http:// para localhost)",
        ));
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err(invalid("URL sem host válido ou com credenciais embutidas"));
    }
    let host = authority
        .trim_start_matches('[')
        .split([']', ':'])
        .next()
        .unwrap_or("");
    let local = matches!(host, "localhost" | "127.0.0.1" | "::1");
    if !secure && !local {
        return Err(invalid("HTTP sem TLS só é aceito para localhost"));
    }
    Ok(())
}

fn validate_command(command: &str) -> Result<(), AppError> {
    if command.trim().is_empty()
        || command.len() > 512
        || command.contains(['\0', '\n', '\r', ';', '|', '&', '$', '`', '<', '>'])
    {
        return Err(invalid(
            "comando vazio ou com caracteres de shell (informe só o executável; os argumentos vão separados)",
        ));
    }
    Ok(())
}

pub(crate) fn validate_server(server: &McpServer) -> Result<(), AppError> {
    if !valid_name(&server.name) {
        return Err(invalid(
            "nome deve ter 1–48 caracteres (letras, números, _ ou -)",
        ));
    }
    match server.transport.as_str() {
        "stdio" => {
            validate_command(server.command.as_deref().unwrap_or(""))?;
            if server.args.len() > 64
                || server
                    .args
                    .iter()
                    .any(|a| a.len() > 4096 || a.contains('\0'))
            {
                return Err(invalid("argumentos inválidos"));
            }
        }
        "http" => validate_mcp_url(server.url.as_deref().unwrap_or(""))?,
        other => {
            return Err(invalid(format!(
                "transporte '{other}' não suportado (use stdio ou http)"
            )))
        }
    }
    if server.env.len() > 64 || server.headers.len() > 32 {
        return Err(invalid("variáveis/cabeçalhos demais"));
    }
    for (key, value) in &server.env {
        let upper = key.to_ascii_uppercase();
        if upper == "LD_PRELOAD"
            || upper == "DYLD_INSERT_LIBRARIES"
            || upper == "DYLD_LIBRARY_PATH"
            || upper == "LD_LIBRARY_PATH"
        {
            return Err(invalid(format!(
                "a variável {key} injeta código no processo e não é permitida"
            )));
        }
        if !valid_env_key(key) || !clean_value(value) {
            return Err(invalid(format!("variável de ambiente inválida: {key}")));
        }
    }
    for (name, value) in &server.headers {
        if !valid_header_name(name) || !clean_value(value) {
            return Err(invalid(format!("cabeçalho inválido: {name}")));
        }
    }
    for key in &server.secret_keys {
        if !valid_env_key(key) && !valid_header_name(key) {
            return Err(invalid(format!("nome de segredo inválido: {key}")));
        }
    }
    if !matches!(server.scope.as_str(), "global" | "project") {
        return Err(invalid("escopo deve ser global ou project"));
    }
    if server.scope == "project" && server.project_path.as_deref().is_none_or(str::is_empty) {
        return Err(invalid("escopo de projeto exige o caminho do projeto"));
    }
    let remote_ok = server.environment.strip_prefix("ssh:").is_some_and(|id| {
        !id.is_empty()
            && id.len() <= 64
            && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    });
    if server.environment != "local" && !remote_ok {
        return Err(invalid("ambiente deve ser local ou ssh:<id>"));
    }
    if server.agents.len() > 32
        || server.agents.iter().any(|a| {
            a.is_empty()
                || a.len() > 64
                || !a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
    {
        return Err(invalid("lista de agentes inválida"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------------------------
// Cofre de segredos (cofre do SO; em testes, memória)
// ---------------------------------------------------------------------------------------------------------------

pub(crate) trait SecretStore {
    fn get(&self, server_id: &str, key: &str) -> Option<String>;
    fn set(&self, server_id: &str, key: &str, value: &str) -> Result<(), AppError>;
    fn delete(&self, server_id: &str, key: &str);
}

pub(crate) struct KeyringSecrets {
    pub(crate) service: String,
}

impl KeyringSecrets {
    fn entry(&self, server_id: &str, key: &str) -> Result<keyring::Entry, AppError> {
        keyring::Entry::new(&self.service, &format!("{server_id}:{key}"))
            .map_err(|_| AppError::SecureStore)
    }
}

impl SecretStore for KeyringSecrets {
    fn get(&self, server_id: &str, key: &str) -> Option<String> {
        self.entry(server_id, key).ok()?.get_password().ok()
    }
    fn set(&self, server_id: &str, key: &str, value: &str) -> Result<(), AppError> {
        self.entry(server_id, key)?
            .set_password(value)
            .map_err(|_| AppError::SecureStore)
    }
    fn delete(&self, server_id: &str, key: &str) {
        if let Ok(entry) = self.entry(server_id, key) {
            let _ = entry.delete_credential();
        }
    }
}

/// Valores secretos do servidor (env + cabeçalhos) lidos do cofre.
pub(crate) fn resolve_secrets(
    secrets: &dyn SecretStore,
    server: &McpServer,
) -> BTreeMap<String, String> {
    server
        .secret_keys
        .iter()
        .filter_map(|key| {
            secrets
                .get(&server.id, key)
                .map(|value| (key.clone(), value))
        })
        .collect()
}

/// Mascara segredos conhecidos e padrões comuns de credenciais em linhas de log.
pub(crate) fn sanitize_log(line: &str, secret_values: &[String]) -> String {
    let mut out = line.to_string();
    for secret in secret_values.iter().filter(|s| s.len() >= 4) {
        out = out.replace(secret.as_str(), "••••");
    }
    let bearer = regex::Regex::new(r"(?i)(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}").expect("regex");
    out = bearer.replace_all(&out, "$1 ••••").into_owned();
    let pair = regex::Regex::new(
        r"(?i)((?:token|key|secret|password|authorization)[A-Za-z0-9_-]*\s*[=:]\s*)\S+",
    )
    .expect("regex");
    pair.replace_all(&out, "$1••••").into_owned()
}

// ---------------------------------------------------------------------------------------------------------------
// Registro (arquivo JSON atômico)
// ---------------------------------------------------------------------------------------------------------------

pub(crate) fn write_atomic(path: &Path, contents: &[u8]) -> Result<(), AppError> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::InvalidProjectPath(path.display().to_string()))?;
    std::fs::create_dir_all(parent)?;
    let temp = path.with_extension(format!("tmp-{}", Uuid::new_v4().simple()));
    std::fs::write(&temp, contents)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Preserva as permissões do arquivo original (ex.: 0600 em configs de clientes).
        let mode = std::fs::metadata(path)
            .map(|m| m.permissions().mode())
            .unwrap_or(0o600);
        let _ = std::fs::set_permissions(&temp, std::fs::Permissions::from_mode(mode & 0o777));
    }
    std::fs::rename(&temp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&temp);
    })?;
    Ok(())
}

pub(crate) fn load_servers(dir: &Path) -> Result<Vec<McpServer>, AppError> {
    let path = dir.join(STORE_FILE);
    match std::fs::read_to_string(&path) {
        Ok(text) if text.trim().is_empty() => Ok(Vec::new()),
        Ok(text) => Ok(serde_json::from_str(&text)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.into()),
    }
}

fn save_servers(dir: &Path, servers: &[McpServer]) -> Result<(), AppError> {
    write_atomic(
        &dir.join(STORE_FILE),
        serde_json::to_string_pretty(servers)?.as_bytes(),
    )
}

pub(crate) fn new_server_id() -> String {
    format!("mcp-{}", &Uuid::new_v4().simple().to_string()[..10])
}

/// Cria ou atualiza um servidor. `secrets` traz valores NOVOS de segredos (vão ao cofre e nunca ao JSON).
pub(crate) fn upsert_server(
    dir: &Path,
    store: &dyn SecretStore,
    mut server: McpServer,
    secrets: BTreeMap<String, String>,
) -> Result<McpServer, AppError> {
    let _guard = STORE_LOCK.lock().map_err(|_| AppError::SecureStore)?;
    let mut servers = load_servers(dir)?;
    let existing = servers
        .iter()
        .position(|item| item.id == server.id && !server.id.is_empty());
    if existing.is_none() {
        if servers.len() >= MAX_SERVERS {
            return Err(invalid("limite de servidores atingido"));
        }
        server.id = new_server_id();
    }
    for (key, value) in &secrets {
        if !valid_env_key(key) && !valid_header_name(key) {
            return Err(invalid(format!("nome de segredo inválido: {key}")));
        }
        if !clean_value(value) {
            return Err(invalid(format!("valor inválido em {key}")));
        }
    }
    // Segredos nunca ficam no JSON em texto claro.
    for key in secrets.keys() {
        server.env.remove(key);
        server.headers.remove(key);
        if !server.secret_keys.contains(key) {
            server.secret_keys.push(key.clone());
        }
    }
    server.secret_keys.sort();
    server.secret_keys.dedup();
    validate_server(&server)?;
    if servers.iter().any(|item| {
        item.name == server.name
            && item.id != server.id
            && item.environment == server.environment
            && item.scope == server.scope
            && item.project_path == server.project_path
    }) {
        return Err(invalid(format!(
            "já existe um servidor chamado '{}' neste escopo/ambiente",
            server.name
        )));
    }
    for (key, value) in &secrets {
        store.set(&server.id, key, value)?;
    }
    // Segredos removidos da lista deixam o cofre.
    if let Some(index) = existing {
        for key in &servers[index].secret_keys {
            if !server.secret_keys.contains(key) {
                store.delete(&server.id, key);
            }
        }
        servers[index] = server.clone();
    } else {
        servers.push(server.clone());
    }
    save_servers(dir, &servers)?;
    Ok(server)
}

pub(crate) fn remove_server(dir: &Path, store: &dyn SecretStore, id: &str) -> Result<(), AppError> {
    let _guard = STORE_LOCK.lock().map_err(|_| AppError::SecureStore)?;
    let mut servers = load_servers(dir)?;
    let Some(index) = servers.iter().position(|item| item.id == id) else {
        return Err(invalid("servidor não encontrado"));
    };
    let removed = servers.remove(index);
    for key in &removed.secret_keys {
        store.delete(&removed.id, key);
    }
    save_servers(dir, &servers)
}

fn record_test(dir: &Path, id: &str, result: &McpTestResult) -> Result<(), AppError> {
    let _guard = STORE_LOCK.lock().map_err(|_| AppError::SecureStore)?;
    let mut servers = load_servers(dir)?;
    if let Some(server) = servers.iter_mut().find(|item| item.id == id) {
        server.last_test = Some(result.clone());
        save_servers(dir, &servers)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------------------------
// Handshake MCP (JSON-RPC 2.0)
// ---------------------------------------------------------------------------------------------------------------

fn rpc_request(id: u64, method: &str, params: serde_json::Value) -> serde_json::Value {
    serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
}

fn initialize_params() -> serde_json::Value {
    serde_json::json!({
        "protocolVersion": PROTOCOL_VERSION,
        "capabilities": {},
        "clientInfo": { "name": "cactos-ide", "version": env!("CARGO_PKG_VERSION") }
    })
}

/// Transporte abstrato do handshake: envia uma requisição e devolve a resposta com o mesmo id.
trait McpTransport {
    fn request(
        &mut self,
        id: u64,
        method: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, String>;
    fn notify(&mut self, method: &str) -> Result<(), String>;
    fn log(&self) -> Vec<String>;
}

fn rpc_result(response: &serde_json::Value) -> Result<&serde_json::Value, String> {
    if let Some(error) = response.get("error") {
        let message = error
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or("erro do servidor");
        return Err(format!("o servidor respondeu com erro: {message}"));
    }
    response
        .get("result")
        .ok_or_else(|| "resposta sem 'result'".to_string())
}

/// Executa initialize → initialized → tools/resources/prompts (conforme as capacidades declaradas).
fn run_handshake(transport: &mut dyn McpTransport, secret_values: &[String]) -> McpTestResult {
    let mut result = McpTestResult {
        at: Utc::now().to_rfc3339(),
        ..Default::default()
    };
    let outcome = (|| -> Result<(), String> {
        let init = transport.request(1, "initialize", initialize_params())?;
        let init = rpc_result(&init)?;
        result.server_name = init
            .pointer("/serverInfo/name")
            .and_then(|v| v.as_str())
            .map(String::from);
        result.server_version = init
            .pointer("/serverInfo/version")
            .and_then(|v| v.as_str())
            .map(String::from);
        result.protocol_version = init
            .get("protocolVersion")
            .and_then(|v| v.as_str())
            .map(String::from);
        let capabilities = init.get("capabilities").cloned().unwrap_or_default();
        transport.notify("notifications/initialized")?;
        if capabilities.get("tools").is_some() {
            let response = transport.request(2, "tools/list", serde_json::json!({}))?;
            let tools = rpc_result(&response)?
                .get("tools")
                .and_then(|t| t.as_array())
                .cloned()
                .unwrap_or_default();
            result.tools = tools
                .iter()
                .take(MAX_TOOLS)
                .filter_map(|tool| {
                    Some(McpToolInfo {
                        name: tool.get("name")?.as_str()?.to_string(),
                        description: tool
                            .get("description")
                            .and_then(|d| d.as_str())
                            .map(|d| d.chars().take(240).collect()),
                    })
                })
                .collect();
        }
        if capabilities.get("resources").is_some() {
            let response = transport.request(3, "resources/list", serde_json::json!({}))?;
            result.resources = rpc_result(&response)?
                .get("resources")
                .and_then(|r| r.as_array())
                .map(Vec::len);
        }
        if capabilities.get("prompts").is_some() {
            let response = transport.request(4, "prompts/list", serde_json::json!({}))?;
            result.prompts = rpc_result(&response)?
                .get("prompts")
                .and_then(|p| p.as_array())
                .map(Vec::len);
        }
        Ok(())
    })();
    result.ok = outcome.is_ok();
    result.message = match outcome {
        Ok(()) => format!(
            "Handshake concluído: {} ferramenta(s){}{}.",
            result.tools.len(),
            result
                .resources
                .map(|n| format!(", {n} recurso(s)"))
                .unwrap_or_default(),
            result
                .prompts
                .map(|n| format!(", {n} prompt(s)"))
                .unwrap_or_default(),
        ),
        Err(message) => sanitize_log(&message, secret_values),
    };
    result.log = transport
        .log()
        .iter()
        .map(|line| sanitize_log(line, secret_values))
        .collect();
    result
}

// --- stdio ------------------------------------------------------------------------------------------------------

struct StdioTransport {
    child: std::process::Child,
    stdin: std::process::ChildStdin,
    lines: mpsc::Receiver<String>,
    stderr_tail: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
    timeout: Duration,
}

impl StdioTransport {
    fn spawn(
        server: &McpServer,
        secrets: &BTreeMap<String, String>,
        timeout: Duration,
    ) -> Result<Self, String> {
        let command = server.command.as_deref().unwrap_or_default();
        let executable = resolve_executable_path(command).unwrap_or_else(|| PathBuf::from(command));
        let mut process = Command::new(executable);
        let mut search_path = std::env::var_os("PATH")
            .map(|value| std::env::split_paths(&value).collect::<Vec<_>>())
            .unwrap_or_default();
        #[cfg(not(windows))]
        {
            for directory in [
                "/opt/homebrew/bin",
                "/opt/homebrew/sbin",
                "/opt/local/bin",
                "/usr/local/bin",
                "/usr/bin",
                "/bin",
            ] {
                let path = PathBuf::from(directory);
                if path.is_dir() && !search_path.contains(&path) {
                    search_path.push(path);
                }
            }
            if let Some(home) = std::env::var_os("HOME") {
                let home = PathBuf::from(home);
                for directory in [
                    ".local/bin",
                    ".npm-global/bin",
                    ".volta/bin",
                    ".bun/bin",
                    "Library/pnpm",
                ] {
                    let path = home.join(directory);
                    if path.is_dir() && !search_path.contains(&path) {
                        search_path.push(path);
                    }
                }
            }
        }
        // Servidores MCP são extensões de terceiros. Não herdam o ambiente completo da IDE,
        // que pode conter tokens de CI, credenciais de proxy e sockets de autenticação.
        process.env_clear();
        for key in [
            "HOME",
            "USERPROFILE",
            "TMPDIR",
            "TEMP",
            "TMP",
            "SYSTEMROOT",
            "COMSPEC",
            "PATHEXT",
            "LANG",
            "LC_ALL",
        ] {
            if let Some(value) = std::env::var_os(key) {
                process.env(key, value);
            }
        }
        process
            .args(&server.args)
            .env(
                "PATH",
                std::env::join_paths(search_path).unwrap_or_default(),
            )
            .envs(&server.env)
            .envs(secrets)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(dir) = server
            .project_path
            .as_deref()
            .filter(|p| server.scope == "project" && Path::new(p).is_dir())
        {
            process.current_dir(dir);
        }
        let mut child = process
            .spawn()
            .map_err(|error| format!("não foi possível iniciar '{command}': {error}"))?;
        let stdin = child.stdin.take().ok_or("stdin indisponível")?;
        let stdout = child.stdout.take().ok_or("stdout indisponível")?;
        let stderr = child.stderr.take().ok_or("stderr indisponível")?;
        let (sender, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in std::io::BufReader::new(stdout)
                .lines()
                .map_while(Result::ok)
            {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        let stderr_tail = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let tail = stderr_tail.clone();
        std::thread::spawn(move || {
            for line in std::io::BufReader::new(stderr)
                .lines()
                .map_while(Result::ok)
            {
                if let Ok(mut tail) = tail.lock() {
                    tail.push(line.chars().take(400).collect());
                    let excess = tail.len().saturating_sub(30);
                    tail.drain(..excess);
                }
            }
        });
        Ok(Self {
            child,
            stdin,
            lines,
            stderr_tail,
            timeout,
        })
    }

    fn send(&mut self, value: &serde_json::Value) -> Result<(), String> {
        writeln!(self.stdin, "{value}")
            .and_then(|()| self.stdin.flush())
            .map_err(|e| format!("falha ao escrever no servidor: {e}"))
    }
}

impl McpTransport for StdioTransport {
    fn request(
        &mut self,
        id: u64,
        method: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        self.send(&rpc_request(id, method, params))?;
        let deadline = Instant::now() + self.timeout;
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            match self.lines.recv_timeout(remaining) {
                Ok(line) => {
                    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) {
                        if value.get("id").and_then(|v| v.as_u64()) == Some(id)
                            && value.get("method").is_none()
                        {
                            return Ok(value);
                        }
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    return Err(format!("tempo esgotado aguardando '{method}'"))
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err("o servidor encerrou antes de responder".into())
                }
            }
        }
    }
    fn notify(&mut self, method: &str) -> Result<(), String> {
        self.send(&serde_json::json!({ "jsonrpc": "2.0", "method": method }))
    }
    fn log(&self) -> Vec<String> {
        self.stderr_tail
            .lock()
            .map(|tail| tail.clone())
            .unwrap_or_default()
    }
}

impl Drop for StdioTransport {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

// --- Streamable HTTP (via curl, com a configuração por stdin para não expor cabeçalhos no `ps`) ----------------

fn curl_quote(value: &str) -> String {
    format!(
        "\"{}\"",
        value
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\n', "\\n")
            .replace('\r', "\\r")
    )
}

struct HttpResponse {
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
}

fn http_post(
    url: &str,
    headers: &[(String, String)],
    body: &str,
    timeout: Duration,
) -> Result<HttpResponse, String> {
    let mut config = format!(
        "silent\nshow-error\ninclude\nrequest = \"POST\"\nmax-time = {}\nurl = {}\ndata = {}\n",
        timeout.as_secs().max(1),
        curl_quote(url),
        curl_quote(body)
    );
    for (name, value) in headers {
        config.push_str(&format!(
            "header = {}\n",
            curl_quote(&format!("{name}: {value}"))
        ));
    }
    let mut child = Command::new("curl")
        .args(["--config", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("curl indisponível: {error}"))?;
    child
        .stdin
        .take()
        .ok_or("stdin do curl indisponível")?
        .write_all(config.as_bytes())
        .map_err(|e| e.to_string())?;
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&output.stdout).into_owned();
    if text.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "sem resposta do servidor: {}",
            stderr.lines().next().unwrap_or("falha de conexão")
        ));
    }
    parse_http_response(&text)
}

fn parse_http_response(text: &str) -> Result<HttpResponse, String> {
    // Com `include`, respostas intermediárias (100-continue / proxies) podem preceder a final.
    let mut rest = text;
    loop {
        let (head, body) = rest
            .split_once("\r\n\r\n")
            .or_else(|| rest.split_once("\n\n"))
            .ok_or("resposta HTTP malformada")?;
        let mut lines = head.lines();
        let status_line = lines.next().unwrap_or_default();
        let status: u16 = status_line
            .split_whitespace()
            .nth(1)
            .and_then(|s| s.parse().ok())
            .ok_or("status HTTP inválido")?;
        if status == 100 {
            rest = body;
            continue;
        }
        let headers = lines
            .filter_map(|line| line.split_once(':'))
            .map(|(name, value)| (name.trim().to_ascii_lowercase(), value.trim().to_string()))
            .collect();
        return Ok(HttpResponse {
            status,
            headers,
            body: body.to_string(),
        });
    }
}

/// Extrai a resposta JSON-RPC de `application/json` ou de `text/event-stream` (linhas `data:`).
fn extract_rpc_response(response: &HttpResponse, id: u64) -> Result<serde_json::Value, String> {
    let content_type = response
        .headers
        .iter()
        .find(|(n, _)| n == "content-type")
        .map(|(_, v)| v.as_str())
        .unwrap_or("");
    let candidates: Vec<serde_json::Value> = if content_type.contains("text/event-stream") {
        response
            .body
            .lines()
            .filter_map(|line| line.strip_prefix("data:"))
            .filter_map(|data| serde_json::from_str(data.trim()).ok())
            .collect()
    } else {
        serde_json::from_str::<serde_json::Value>(response.body.trim())
            .map(|value| match value {
                serde_json::Value::Array(items) => items,
                other => vec![other],
            })
            .map_err(|_| "o servidor não respondeu JSON-RPC válido".to_string())?
    };
    candidates
        .into_iter()
        .find(|value| value.get("id").and_then(|v| v.as_u64()) == Some(id))
        .ok_or_else(|| "resposta JSON-RPC sem o id esperado".to_string())
}

struct HttpTransport {
    url: String,
    headers: Vec<(String, String)>,
    session: Option<String>,
    timeout: Duration,
    log: Vec<String>,
}

impl HttpTransport {
    fn new(server: &McpServer, secrets: &BTreeMap<String, String>, timeout: Duration) -> Self {
        let mut headers: Vec<(String, String)> = server
            .headers
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        headers.extend(
            secrets
                .iter()
                .filter(|(k, _)| valid_header_name(k))
                .map(|(k, v)| (k.clone(), v.clone())),
        );
        Self {
            url: server.url.clone().unwrap_or_default(),
            headers,
            session: None,
            timeout,
            log: Vec::new(),
        }
    }

    fn post(&mut self, body: &serde_json::Value) -> Result<HttpResponse, String> {
        let mut headers = vec![
            ("Content-Type".to_string(), "application/json".to_string()),
            (
                "Accept".to_string(),
                "application/json, text/event-stream".to_string(),
            ),
            (
                "MCP-Protocol-Version".to_string(),
                PROTOCOL_VERSION.to_string(),
            ),
        ];
        headers.extend(self.headers.clone());
        if let Some(session) = &self.session {
            headers.push(("Mcp-Session-Id".to_string(), session.clone()));
        }
        let response = http_post(&self.url, &headers, &body.to_string(), self.timeout)?;
        self.log.push(format!(
            "POST {} → HTTP {}",
            body.get("method").and_then(|m| m.as_str()).unwrap_or("?"),
            response.status
        ));
        if let Some((_, session)) = response.headers.iter().find(|(n, _)| n == "mcp-session-id") {
            self.session = Some(session.clone());
        }
        match response.status {
            200..=299 => Ok(response),
            401 | 403 => Err(format!(
                "autenticação recusada (HTTP {}): configure o cabeçalho/token do servidor",
                response.status
            )),
            status => Err(format!("o servidor respondeu HTTP {status}")),
        }
    }
}

impl McpTransport for HttpTransport {
    fn request(
        &mut self,
        id: u64,
        method: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        let response = self.post(&rpc_request(id, method, params))?;
        extract_rpc_response(&response, id)
    }
    fn notify(&mut self, method: &str) -> Result<(), String> {
        self.post(&serde_json::json!({ "jsonrpc": "2.0", "method": method }))
            .map(|_| ())
    }
    fn log(&self) -> Vec<String> {
        self.log.clone()
    }
}

/// Testa o servidor (apenas ambiente local). Bloqueante: chame em `spawn_blocking`.
pub(crate) fn test_server(
    server: &McpServer,
    secrets: &BTreeMap<String, String>,
    timeout: Duration,
) -> McpTestResult {
    let secret_values: Vec<String> = secrets.values().cloned().collect();
    if server.environment != "local" {
        return McpTestResult {
            at: Utc::now().to_rfc3339(),
            ok: false,
            message: "Teste remoto ainda não é suportado: este servidor pertence a um host SSH. Teste-o no próprio host.".into(),
            ..Default::default()
        };
    }
    if let Err(error) = validate_server(server) {
        return McpTestResult {
            at: Utc::now().to_rfc3339(),
            ok: false,
            message: error.to_string(),
            ..Default::default()
        };
    }
    match server.transport.as_str() {
        "http" => run_handshake(
            &mut HttpTransport::new(server, secrets, timeout),
            &secret_values,
        ),
        _ => match StdioTransport::spawn(server, secrets, timeout) {
            Ok(mut transport) => run_handshake(&mut transport, &secret_values),
            Err(message) => McpTestResult {
                at: Utc::now().to_rfc3339(),
                ok: false,
                message: sanitize_log(&message, &secret_values),
                ..Default::default()
            },
        },
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Leitura das configurações dos clientes (Claude Code e Codex)
// ---------------------------------------------------------------------------------------------------------------

/// Entrada lida de um cliente, com valores completos (uso interno). A prévia para a UI mascara tudo.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ClientEntry {
    pub client: &'static str,
    pub name: String,
    pub transport: String,
    pub command: Option<String>,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub url: Option<String>,
    pub headers: BTreeMap<String, String>,
    pub scope: String,
    pub project_path: Option<String>,
    /// Itens que não conseguimos representar (ex.: SSE legado, bearer_token_env_var).
    pub notes: Vec<String>,
}

fn string_map(value: Option<&serde_json::Value>) -> BTreeMap<String, String> {
    value
        .and_then(|v| v.as_object())
        .map(|object| {
            object
                .iter()
                .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string())))
                .collect()
        })
        .unwrap_or_default()
}

fn claude_entry(
    name: &str,
    value: &serde_json::Value,
    scope: &str,
    project: Option<&str>,
) -> Option<ClientEntry> {
    let object = value.as_object()?;
    let kind =
        object
            .get("type")
            .and_then(|t| t.as_str())
            .unwrap_or(if object.contains_key("url") {
                "http"
            } else {
                "stdio"
            });
    let mut notes = Vec::new();
    let transport = match kind {
        "stdio" => "stdio",
        "http" => "http",
        "sse" => {
            notes.push("Transporte SSE legado não é importado (use Streamable HTTP, se o servidor oferecer).".to_string());
            "sse"
        }
        other => {
            notes.push(format!("Tipo '{other}' não suportado."));
            "unsupported"
        }
    };
    Some(ClientEntry {
        client: "claude",
        name: name.to_string(),
        transport: transport.into(),
        command: object
            .get("command")
            .and_then(|c| c.as_str())
            .map(String::from),
        args: object
            .get("args")
            .and_then(|a| a.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default(),
        env: string_map(object.get("env")),
        url: object.get("url").and_then(|u| u.as_str()).map(String::from),
        headers: string_map(object.get("headers")),
        scope: scope.into(),
        project_path: project.map(String::from),
        notes,
    })
}

pub(crate) fn read_claude_entries(config: &Path) -> Result<Vec<ClientEntry>, AppError> {
    let text = match std::fs::read_to_string(config) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let root: serde_json::Value = serde_json::from_str(&text)?;
    let mut entries = Vec::new();
    if let Some(servers) = root.get("mcpServers").and_then(|s| s.as_object()) {
        entries.extend(
            servers
                .iter()
                .filter_map(|(name, value)| claude_entry(name, value, "global", None)),
        );
    }
    if let Some(projects) = root.get("projects").and_then(|p| p.as_object()) {
        for (path, project) in projects {
            if let Some(servers) = project.get("mcpServers").and_then(|s| s.as_object()) {
                entries.extend(
                    servers.iter().filter_map(|(name, value)| {
                        claude_entry(name, value, "project", Some(path))
                    }),
                );
            }
        }
    }
    Ok(entries)
}

fn toml_string_map(value: Option<&toml::Value>) -> BTreeMap<String, String> {
    value
        .and_then(|v| v.as_table())
        .map(|table| {
            table
                .iter()
                .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string())))
                .collect()
        })
        .unwrap_or_default()
}

pub(crate) fn read_codex_entries(config: &Path) -> Result<Vec<ClientEntry>, AppError> {
    let text = match std::fs::read_to_string(config) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let root: toml::Table = text
        .parse()
        .map_err(|error| invalid(format!("config.toml do Codex ilegível: {error}")))?;
    let Some(servers) = root.get("mcp_servers").and_then(|s| s.as_table()) else {
        return Ok(Vec::new());
    };
    Ok(servers
        .iter()
        .filter_map(|(name, value)| {
            let table = value.as_table()?;
            let mut notes = Vec::new();
            let url = table.get("url").and_then(|u| u.as_str()).map(String::from);
            if let Some(var) = table.get("bearer_token_env_var").and_then(|v| v.as_str()) {
                notes.push(format!("bearer_token_env_var = {var}: o token não é importado; recadastre o cabeçalho Authorization."));
            }
            if table.contains_key("env_http_headers") {
                notes.push("env_http_headers não é importado.".to_string());
            }
            Some(ClientEntry {
                client: "codex",
                name: name.clone(),
                transport: if url.is_some() { "http" } else { "stdio" }.into(),
                command: table.get("command").and_then(|c| c.as_str()).map(String::from),
                args: table.get("args").and_then(|a| a.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default(),
                env: toml_string_map(table.get("env")),
                url,
                headers: toml_string_map(table.get("http_headers")),
                scope: "global".into(),
                project_path: None,
                notes,
            })
        })
        .collect())
}

fn entry_signature(
    transport: &str,
    command: Option<&str>,
    args: &[String],
    url: Option<&str>,
) -> String {
    match transport {
        "http" => format!("http|{}", url.unwrap_or("").trim_end_matches('/')),
        _ => format!("stdio|{}|{}", command.unwrap_or(""), args.join("\u{1f}")),
    }
}

/// Converte uma entrada do cliente em servidor do hub. TODOS os valores de env/cabeçalhos vão ao cofre.
fn entry_to_server(entry: &ClientEntry) -> (McpServer, BTreeMap<String, String>) {
    let mut secrets: BTreeMap<String, String> = BTreeMap::new();
    secrets.extend(entry.env.clone());
    secrets.extend(entry.headers.clone());
    let server = McpServer {
        id: String::new(),
        name: entry.name.clone(),
        transport: entry.transport.clone(),
        command: entry.command.clone(),
        args: entry.args.clone(),
        env: BTreeMap::new(),
        url: entry.url.clone(),
        headers: BTreeMap::new(),
        secret_keys: secrets.keys().cloned().collect(),
        scope: entry.scope.clone(),
        project_path: entry.project_path.clone(),
        environment: "local".into(),
        agents: vec![entry.client.to_string()],
        enabled: true,
        allow_read_only: false,
        origin: format!("import:{}", entry.client),
        last_test: None,
    };
    (server, secrets)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub imported: Vec<String>,
    pub skipped: Vec<SkippedItem>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SkippedItem {
    pub name: String,
    pub reason: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSelection {
    pub client: String,
    pub name: String,
    pub scope: String,
    #[serde(default)]
    pub project_path: Option<String>,
}

/// Importa as entradas selecionadas (relidas do arquivo do cliente; a UI só envia identificadores).
pub(crate) fn import_entries(
    dir: &Path,
    store: &dyn SecretStore,
    entries: &[ClientEntry],
    selections: &[ImportSelection],
) -> Result<ImportReport, AppError> {
    let mut report = ImportReport {
        imported: Vec::new(),
        skipped: Vec::new(),
    };
    for selection in selections {
        let Some(entry) = entries.iter().find(|e| {
            e.client == selection.client
                && e.name == selection.name
                && e.scope == selection.scope
                && e.project_path == selection.project_path
        }) else {
            report.skipped.push(SkippedItem {
                name: selection.name.clone(),
                reason: "não encontrado no arquivo do cliente".into(),
            });
            continue;
        };
        if !matches!(entry.transport.as_str(), "stdio" | "http") {
            report.skipped.push(SkippedItem {
                name: entry.name.clone(),
                reason: entry
                    .notes
                    .first()
                    .cloned()
                    .unwrap_or_else(|| "transporte não suportado".into()),
            });
            continue;
        }
        let signature = entry_signature(
            &entry.transport,
            entry.command.as_deref(),
            &entry.args,
            entry.url.as_deref(),
        );
        let existing = load_servers(dir)?;
        if let Some(duplicate) = existing.iter().find(|s| {
            s.environment == "local"
                && entry_signature(
                    &s.transport,
                    s.command.as_deref(),
                    &s.args,
                    s.url.as_deref(),
                ) == signature
        }) {
            // Mesmo servidor já cadastrado: só garante que o agente de origem fique autorizado.
            if !duplicate.agents.iter().any(|a| a == entry.client) {
                let mut updated = duplicate.clone();
                updated.agents.push(entry.client.to_string());
                upsert_server(dir, store, updated, BTreeMap::new())?;
                report.skipped.push(SkippedItem {
                    name: entry.name.clone(),
                    reason: format!(
                        "já cadastrado como '{}'; agente {} autorizado nele",
                        duplicate.name, entry.client
                    ),
                });
            } else {
                report.skipped.push(SkippedItem {
                    name: entry.name.clone(),
                    reason: format!("já cadastrado como '{}'", duplicate.name),
                });
            }
            continue;
        }
        let (mut server, secrets) = entry_to_server(entry);
        // Nome já usado por outro servidor diferente: sufixo do cliente.
        if existing.iter().any(|s| {
            s.name == server.name
                && s.scope == server.scope
                && s.project_path == server.project_path
                && s.environment == "local"
        }) {
            server.name = format!("{}-{}", server.name, entry.client);
        }
        match upsert_server(dir, store, server, secrets) {
            Ok(saved) => report.imported.push(saved.name),
            Err(error) => report.skipped.push(SkippedItem {
                name: entry.name.clone(),
                reason: error.to_string(),
            }),
        }
    }
    Ok(report)
}

// ---------------------------------------------------------------------------------------------------------------
// Sincronização com Claude Code / Codex (com backup e reversão)
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub id: String,
    pub client: String,
    pub path: String,
    pub created_at: String,
    /// false: o arquivo não existia (a restauração o remove).
    pub existed: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncPreview {
    pub client: String,
    pub path: String,
    pub exists: bool,
    pub add: Vec<String>,
    pub update: Vec<String>,
    pub skipped: Vec<SkippedItem>,
    /// Valores secretos serão gravados no arquivo do cliente (é assim que esses clientes funcionam).
    pub writes_secrets: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub preview: SyncPreview,
    pub backup: BackupInfo,
}

/// Servidor com valores secretos resolvidos, pronto para serializar no formato do cliente.
pub(crate) struct Resolved {
    pub server: McpServer,
    pub env: BTreeMap<String, String>,
    pub headers: BTreeMap<String, String>,
}

pub(crate) fn resolve_for_client(store: &dyn SecretStore, server: &McpServer) -> Resolved {
    let secrets = resolve_secrets(store, server);
    let mut env = server.env.clone();
    let mut headers = server.headers.clone();
    for (key, value) in secrets {
        // Segredos de servidores HTTP são cabeçalhos; os de stdio, variáveis de ambiente.
        if server.transport == "http" {
            headers.insert(key, value);
        } else {
            env.insert(key, value);
        }
    }
    Resolved {
        server: server.clone(),
        env,
        headers,
    }
}

pub(crate) fn claude_json_entry(resolved: &Resolved) -> serde_json::Value {
    if resolved.server.transport == "http" {
        let mut value = serde_json::json!({ "type": "http", "url": resolved.server.url });
        if !resolved.headers.is_empty() {
            value["headers"] = serde_json::json!(resolved.headers);
        }
        value
    } else {
        let mut value = serde_json::json!({ "type": "stdio", "command": resolved.server.command, "args": resolved.server.args });
        if !resolved.env.is_empty() {
            value["env"] = serde_json::json!(resolved.env);
        }
        value
    }
}

pub(crate) fn toml_quote(value: &str) -> String {
    let mut out = String::from("\"");
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04X}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn toml_key(key: &str) -> String {
    if !key.is_empty()
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        key.to_string()
    } else {
        toml_quote(key)
    }
}

fn codex_block(resolved: &Resolved) -> String {
    let name = toml_key(&resolved.server.name);
    let mut out = format!("[mcp_servers.{name}]\n");
    if resolved.server.transport == "http" {
        out.push_str(&format!(
            "url = {}\n",
            toml_quote(resolved.server.url.as_deref().unwrap_or(""))
        ));
        if !resolved.headers.is_empty() {
            out.push_str(&format!("\n[mcp_servers.{name}.http_headers]\n"));
            for (key, value) in &resolved.headers {
                out.push_str(&format!("{} = {}\n", toml_key(key), toml_quote(value)));
            }
        }
    } else {
        out.push_str(&format!(
            "command = {}\n",
            toml_quote(resolved.server.command.as_deref().unwrap_or(""))
        ));
        let args: Vec<String> = resolved.server.args.iter().map(|a| toml_quote(a)).collect();
        out.push_str(&format!("args = [{}]\n", args.join(", ")));
        if !resolved.env.is_empty() {
            out.push_str(&format!("\n[mcp_servers.{name}.env]\n"));
            for (key, value) in &resolved.env {
                out.push_str(&format!("{} = {}\n", toml_key(key), toml_quote(value)));
            }
        }
    }
    out
}

/// Nome da tabela `[mcp_servers.X]` / `[mcp_servers.X.sub]` de uma linha de cabeçalho (suporta X entre aspas).
fn mcp_table_name(line: &str) -> Option<String> {
    let inner = line.trim().strip_prefix('[')?.strip_suffix(']')?;
    if inner.starts_with('[') {
        return None;
    }
    let rest = inner.trim().strip_prefix("mcp_servers.")?;
    if let Some(quoted) = rest.strip_prefix('"') {
        let mut name = String::new();
        let mut chars = quoted.chars();
        while let Some(c) = chars.next() {
            match c {
                '\\' => name.push(chars.next()?),
                '"' => return Some(name),
                c => name.push(c),
            }
        }
        None
    } else {
        Some(rest.split('.').next()?.trim().to_string())
    }
}

/// Remove as tabelas do servidor `name` do texto TOML, preservando todo o resto byte a byte.
pub(crate) fn remove_codex_tables(text: &str, name: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut skipping = false;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_start();
        if trimmed.starts_with('[') {
            skipping = mcp_table_name(line).as_deref() == Some(name);
        }
        if !skipping {
            out.push_str(line);
        }
    }
    out
}

fn backups_dir(dir: &Path) -> std::path::PathBuf {
    dir.join(BACKUP_DIR)
}

fn make_backup(dir: &Path, client: &str, target: &Path) -> Result<BackupInfo, AppError> {
    let id = format!(
        "{}-{}-{}",
        Utc::now().format("%Y%m%dT%H%M%S"),
        client,
        &Uuid::new_v4().simple().to_string()[..6]
    );
    let folder = backups_dir(dir);
    std::fs::create_dir_all(&folder)?;
    let existed = target.exists();
    if existed {
        std::fs::copy(target, folder.join(format!("{id}.bak")))?;
    }
    let info = BackupInfo {
        id: id.clone(),
        client: client.into(),
        path: target.display().to_string(),
        created_at: Utc::now().to_rfc3339(),
        existed,
    };
    write_atomic(
        &folder.join(format!("{id}.json")),
        serde_json::to_string_pretty(&info)?.as_bytes(),
    )?;
    Ok(info)
}

pub(crate) fn list_backups(dir: &Path) -> Result<Vec<BackupInfo>, AppError> {
    let folder = backups_dir(dir);
    let mut items = Vec::new();
    let Ok(read) = std::fs::read_dir(&folder) else {
        return Ok(items);
    };
    for entry in read.flatten() {
        if entry.path().extension().is_some_and(|e| e == "json") {
            if let Ok(info) =
                serde_json::from_str::<BackupInfo>(&std::fs::read_to_string(entry.path())?)
            {
                items.push(info);
            }
        }
    }
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(items)
}

/// Restaura o arquivo do cliente ao estado anterior à sincronização.
pub(crate) fn restore_backup(dir: &Path, backup_id: &str) -> Result<BackupInfo, AppError> {
    if !backup_id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err(invalid("identificador de backup inválido"));
    }
    let folder = backups_dir(dir);
    let info: BackupInfo = serde_json::from_str(&std::fs::read_to_string(
        folder.join(format!("{backup_id}.json")),
    )?)?;
    let target = Path::new(&info.path);
    if info.existed {
        write_atomic(
            target,
            &std::fs::read(folder.join(format!("{backup_id}.bak")))?,
        )?;
    } else if target.exists() {
        std::fs::remove_file(target)?;
    }
    Ok(info)
}

fn client_agent(client: &str) -> Result<&'static str, AppError> {
    match client {
        "claude" => Ok("claude"),
        "codex" => Ok("codex"),
        _ => Err(invalid(
            "cliente não suportado (apenas claude e codex têm adaptador de configuração)",
        )),
    }
}

/// Planeja a sincronização: quais servidores entram, quais são atualizados e quais são ignorados (e por quê).
pub(crate) fn plan_sync(
    client: &str,
    target: &Path,
    servers: &[McpServer],
    ids: &[String],
) -> Result<SyncPreview, AppError> {
    let agent = client_agent(client)?;
    let current = match client {
        "claude" => read_claude_entries(target)?,
        _ => read_codex_entries(target)?,
    };
    let mut preview = SyncPreview {
        client: client.into(),
        path: target.display().to_string(),
        exists: target.exists(),
        add: vec![],
        update: vec![],
        skipped: vec![],
        writes_secrets: false,
    };
    for id in ids {
        let Some(server) = servers.iter().find(|s| &s.id == id) else {
            preview.skipped.push(SkippedItem {
                name: id.clone(),
                reason: "servidor não encontrado".into(),
            });
            continue;
        };
        let skip = |reason: &str| SkippedItem {
            name: server.name.clone(),
            reason: reason.into(),
        };
        if server.environment != "local" {
            preview.skipped.push(skip(
                "pertence a um host SSH; a sincronização remota não é suportada",
            ));
        } else if !server.enabled {
            preview.skipped.push(skip("desativado"));
        } else if !server.agents.iter().any(|a| a == agent) {
            preview
                .skipped
                .push(skip("este agente não está autorizado na matriz do MCP"));
        } else if server.scope == "project" && client == "codex" {
            preview.skipped.push(skip("o Codex só lê MCPs globais em config.toml; servidores de projeto não são sincronizados"));
        } else {
            let exists = current.iter().any(|e| {
                e.name == server.name
                    && e.scope == server.scope
                    && e.project_path == server.project_path
            });
            if exists {
                preview.update.push(server.name.clone())
            } else {
                preview.add.push(server.name.clone())
            }
            preview.writes_secrets |= !server.secret_keys.is_empty();
        }
    }
    Ok(preview)
}

/// Aplica a sincronização (após confirmação do usuário): backup, edição mínima e escrita atômica.
pub(crate) fn apply_sync(
    dir: &Path,
    store: &dyn SecretStore,
    client: &str,
    target: &Path,
    ids: &[String],
) -> Result<SyncReport, AppError> {
    let _guard = STORE_LOCK.lock().map_err(|_| AppError::SecureStore)?;
    let servers = load_servers(dir)?;
    let preview = plan_sync(client, target, &servers, ids)?;
    let names: Vec<&String> = preview.add.iter().chain(preview.update.iter()).collect();
    if names.is_empty() {
        return Err(invalid(
            "nada a sincronizar (veja os itens ignorados na prévia)",
        ));
    }
    let selected: Vec<Resolved> = servers
        .iter()
        .filter(|s| ids.contains(&s.id) && names.contains(&&s.name))
        .map(|s| resolve_for_client(store, s))
        .collect();
    let backup = make_backup(dir, client, target)?;
    match client {
        "claude" => {
            let mut root: serde_json::Value = match std::fs::read_to_string(target) {
                Ok(text) if !text.trim().is_empty() => serde_json::from_str(&text)?,
                _ => serde_json::json!({}),
            };
            let object = root
                .as_object_mut()
                .ok_or_else(|| invalid("~/.claude.json não é um objeto JSON"))?;
            for resolved in &selected {
                let entry = claude_json_entry(resolved);
                if resolved.server.scope == "project" {
                    let project = resolved.server.project_path.clone().unwrap_or_default();
                    let projects = object
                        .entry("projects")
                        .or_insert_with(|| serde_json::json!({}));
                    let slot = projects
                        .as_object_mut()
                        .ok_or_else(|| invalid("campo projects inválido"))?
                        .entry(project)
                        .or_insert_with(|| serde_json::json!({}));
                    slot.as_object_mut()
                        .ok_or_else(|| invalid("entrada de projeto inválida"))?
                        .entry("mcpServers")
                        .or_insert_with(|| serde_json::json!({}))
                        .as_object_mut()
                        .ok_or_else(|| invalid("mcpServers inválido"))?
                        .insert(resolved.server.name.clone(), entry);
                } else {
                    object
                        .entry("mcpServers")
                        .or_insert_with(|| serde_json::json!({}))
                        .as_object_mut()
                        .ok_or_else(|| invalid("mcpServers inválido"))?
                        .insert(resolved.server.name.clone(), entry);
                }
            }
            write_atomic(target, serde_json::to_string_pretty(&root)?.as_bytes())?;
        }
        _ => {
            let mut text = std::fs::read_to_string(target).unwrap_or_default();
            for resolved in &selected {
                text = remove_codex_tables(&text, &resolved.server.name);
                if !text.is_empty() && !text.ends_with('\n') {
                    text.push('\n');
                }
                if !text.is_empty() && !text.ends_with("\n\n") {
                    text.push('\n');
                }
                text.push_str(&codex_block(resolved));
            }
            // Valida que o resultado continua sendo TOML válido antes de gravar.
            text.parse::<toml::Table>().map_err(|error| {
                invalid(format!("a edição geraria um config.toml inválido: {error}"))
            })?;
            write_atomic(target, text.as_bytes())?;
        }
    }
    Ok(SyncReport { preview, backup })
}

// ---------------------------------------------------------------------------------------------------------------
// Comandos Tauri
// ---------------------------------------------------------------------------------------------------------------

pub(crate) fn hub_dir<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<std::path::PathBuf, AppError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| AppError::InvalidProjectPath(error.to_string()))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

pub(crate) fn secrets_for<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> KeyringSecrets {
    KeyringSecrets {
        service: format!("{}.mcp", app.config().identifier),
    }
}

fn client_config_path(client: &str) -> Result<std::path::PathBuf, AppError> {
    // `CACTOS_MCP_HOME` isola a leitura/escrita dos clientes (QA e testes nativos sem tocar nas configs reais).
    let isolated = std::env::var_os("CACTOS_MCP_HOME").map(std::path::PathBuf::from);
    let home = isolated
        .clone()
        .or_else(vscode_home_directory)
        .ok_or_else(|| AppError::InvalidProjectPath("diretório do usuário indisponível".into()))?;
    match client {
        "claude" => Ok(home.join(".claude.json")),
        "codex" => Ok(match (isolated, std::env::var_os("CODEX_HOME")) {
            (None, Some(codex_home)) => std::path::PathBuf::from(codex_home),
            _ => home.join(".codex"),
        }
        .join("config.toml")),
        _ => Err(invalid("cliente não suportado")),
    }
}

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| AppError::Terminal("tarefa do MCP Hub interrompida".into()))?
}

#[tauri::command]
pub(crate) async fn mcp_hub_list(app: AppHandle) -> Result<Vec<McpServer>, AppError> {
    let dir = hub_dir(&app)?;
    blocking(move || load_servers(&dir)).await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSaveInput {
    pub server: McpServer,
    #[serde(default)]
    pub secrets: BTreeMap<String, String>,
}

#[tauri::command]
pub(crate) async fn mcp_hub_save(
    app: AppHandle,
    input: McpSaveInput,
) -> Result<McpServer, AppError> {
    let dir = hub_dir(&app)?;
    let store = secrets_for(&app);
    blocking(move || upsert_server(&dir, &store, input.server, input.secrets)).await
}

#[tauri::command]
pub(crate) async fn mcp_hub_delete(app: AppHandle, id: String) -> Result<(), AppError> {
    let dir = hub_dir(&app)?;
    let store = secrets_for(&app);
    blocking(move || remove_server(&dir, &store, &id)).await
}

#[tauri::command]
pub(crate) async fn mcp_hub_test(app: AppHandle, id: String) -> Result<McpTestResult, AppError> {
    let dir = hub_dir(&app)?;
    let store = secrets_for(&app);
    blocking(move || {
        let server = load_servers(&dir)?
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| invalid("servidor não encontrado"))?;
        let secrets = resolve_secrets(&store, &server);
        let result = test_server(&server, &secrets, HANDSHAKE_TIMEOUT);
        record_test(&dir, &id, &result)?;
        Ok(result)
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientEntryPreview {
    pub client: String,
    pub name: String,
    pub transport: String,
    pub scope: String,
    pub project_path: Option<String>,
    pub command: Option<String>,
    pub url: Option<String>,
    /// Só os NOMES; os valores nunca saem do backend.
    pub env_keys: Vec<String>,
    pub header_keys: Vec<String>,
    pub notes: Vec<String>,
    /// Já existe no hub (mesmo comando/URL).
    pub already_in_hub: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientScan {
    pub client: String,
    pub path: String,
    pub found: bool,
    pub error: Option<String>,
    pub entries: Vec<ClientEntryPreview>,
}

fn scan_client(dir: &Path, client: &'static str, path: &Path) -> ClientScan {
    let existing = load_servers(dir).unwrap_or_default();
    let read = if client == "claude" {
        read_claude_entries(path)
    } else {
        read_codex_entries(path)
    };
    match read {
        Ok(entries) => ClientScan {
            client: client.into(),
            path: path.display().to_string(),
            found: path.exists(),
            error: None,
            entries: entries
                .iter()
                .map(|e| ClientEntryPreview {
                    client: client.into(),
                    name: e.name.clone(),
                    transport: e.transport.clone(),
                    scope: e.scope.clone(),
                    project_path: e.project_path.clone(),
                    command: e.command.clone(),
                    url: e.url.as_deref().map(|u| sanitize_log(u, &[])),
                    env_keys: e.env.keys().cloned().collect(),
                    header_keys: e.headers.keys().cloned().collect(),
                    notes: e.notes.clone(),
                    already_in_hub: existing.iter().any(|s| {
                        entry_signature(
                            &s.transport,
                            s.command.as_deref(),
                            &s.args,
                            s.url.as_deref(),
                        ) == entry_signature(
                            &e.transport,
                            e.command.as_deref(),
                            &e.args,
                            e.url.as_deref(),
                        )
                    }),
                })
                .collect(),
        },
        Err(error) => ClientScan {
            client: client.into(),
            path: path.display().to_string(),
            found: path.exists(),
            error: Some(error.to_string()),
            entries: vec![],
        },
    }
}

/// Lê (sem modificar) as configurações MCP do Claude Code e do Codex para prévia de importação.
#[tauri::command]
pub(crate) async fn mcp_hub_scan_clients(app: AppHandle) -> Result<Vec<ClientScan>, AppError> {
    let dir = hub_dir(&app)?;
    blocking(move || {
        Ok(vec![
            scan_client(&dir, "claude", &client_config_path("claude")?),
            scan_client(&dir, "codex", &client_config_path("codex")?),
        ])
    })
    .await
}

#[tauri::command]
pub(crate) async fn mcp_hub_import(
    app: AppHandle,
    selections: Vec<ImportSelection>,
) -> Result<ImportReport, AppError> {
    let dir = hub_dir(&app)?;
    let store = secrets_for(&app);
    blocking(move || {
        let mut entries = Vec::new();
        for client in ["claude", "codex"] {
            if selections.iter().any(|s| s.client == client) {
                let path = client_config_path(client)?;
                entries.extend(if client == "claude" {
                    read_claude_entries(&path)?
                } else {
                    read_codex_entries(&path)?
                });
            }
        }
        import_entries(&dir, &store, &entries, &selections)
    })
    .await
}

#[tauri::command]
pub(crate) async fn mcp_hub_sync_preview(
    app: AppHandle,
    client: String,
    ids: Vec<String>,
) -> Result<SyncPreview, AppError> {
    let dir = hub_dir(&app)?;
    blocking(move || {
        plan_sync(
            &client,
            &client_config_path(&client)?,
            &load_servers(&dir)?,
            &ids,
        )
    })
    .await
}

/// Só deve ser chamado após o usuário confirmar a prévia na interface.
#[tauri::command]
pub(crate) async fn mcp_hub_sync_apply(
    app: AppHandle,
    client: String,
    ids: Vec<String>,
) -> Result<SyncReport, AppError> {
    let dir = hub_dir(&app)?;
    let store = secrets_for(&app);
    blocking(move || apply_sync(&dir, &store, &client, &client_config_path(&client)?, &ids)).await
}

#[tauri::command]
pub(crate) async fn mcp_hub_backups(app: AppHandle) -> Result<Vec<BackupInfo>, AppError> {
    let dir = hub_dir(&app)?;
    blocking(move || list_backups(&dir)).await
}

#[tauri::command]
pub(crate) async fn mcp_hub_restore(
    app: AppHandle,
    backup_id: String,
) -> Result<BackupInfo, AppError> {
    let dir = hub_dir(&app)?;
    blocking(move || restore_backup(&dir, &backup_id)).await
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::io::Read;
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex as StdMutex};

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
    impl MemSecrets {
        fn len(&self) -> usize {
            self.0.lock().unwrap().borrow().len()
        }
    }

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("cactos-mcp-{label}-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn stdio(name: &str) -> McpServer {
        McpServer {
            id: String::new(),
            name: name.into(),
            transport: "stdio".into(),
            command: Some("npx".into()),
            args: vec!["-y".into(), "pacote".into()],
            env: BTreeMap::new(),
            url: None,
            headers: BTreeMap::new(),
            secret_keys: vec![],
            scope: "global".into(),
            project_path: None,
            environment: "local".into(),
            agents: vec!["claude".into()],
            enabled: true,
            allow_read_only: false,
            origin: "manual".into(),
            last_test: None,
        }
    }

    fn http(name: &str, url: &str) -> McpServer {
        McpServer {
            transport: "http".into(),
            command: None,
            args: vec![],
            url: Some(url.into()),
            ..stdio(name)
        }
    }

    #[test]
    fn valida_nome_url_comando_e_ambiente() {
        assert!(validate_server(&stdio("github")).is_ok());
        assert!(validate_server(&stdio("-ruim")).is_err());
        assert!(validate_server(&stdio("com espaço")).is_err());
        let mut shell = stdio("x");
        shell.command = Some("npx; rm -rf /".into());
        assert!(validate_server(&shell).is_err());
        shell.command = Some("npx $(id)".into());
        assert!(validate_server(&shell).is_err());
        assert!(validate_server(&http("a", "https://mcp.exemplo.com/mcp")).is_ok());
        assert!(validate_server(&http("a", "http://localhost:3000/mcp")).is_ok());
        assert!(validate_server(&http("a", "http://127.0.0.1:8080")).is_ok());
        assert!(validate_server(&http("a", "http://exemplo.com/mcp")).is_err());
        assert!(validate_server(&http("a", "https://user:senha@exemplo.com/mcp")).is_err());
        assert!(validate_server(&http("a", "ftp://exemplo.com")).is_err());
        assert!(validate_server(&http("a", "https://exemplo.com/a b")).is_err());
        let mut sse = stdio("s");
        sse.transport = "sse".into();
        assert!(validate_server(&sse).is_err());
        let mut env = stdio("e");
        env.env.insert("1INVALIDA".into(), "x".into());
        assert!(validate_server(&env).is_err());
        let mut remote = stdio("r");
        remote.environment = "ssh:minha-vps".into();
        assert!(validate_server(&remote).is_ok());
        remote.environment = "ssh:../x".into();
        assert!(validate_server(&remote).is_err());
        let mut project = stdio("p");
        project.scope = "project".into();
        assert!(validate_server(&project).is_err());
    }

    #[test]
    fn variaveis_que_injetam_codigo_no_carregador_sao_recusadas() {
        for key in [
            "LD_PRELOAD",
            "ld_preload",
            "DYLD_INSERT_LIBRARIES",
            "DYLD_LIBRARY_PATH",
            "LD_LIBRARY_PATH",
        ] {
            let mut server = stdio("x");
            server.env.insert(key.into(), "/tmp/evil.so".into());
            assert!(validate_server(&server).is_err(), "{key}");
        }
        let mut ok = stdio("y");
        ok.env.insert("NODE_ENV".into(), "production".into());
        assert!(validate_server(&ok).is_ok());
    }

    #[test]
    fn segredos_vao_ao_cofre_e_nunca_ao_arquivo() {
        let dir = temp_dir("segredos");
        let store = MemSecrets::default();
        let mut server = stdio("github");
        server.env.insert("MODO".into(), "leitura".into());
        let saved = upsert_server(
            &dir,
            &store,
            server,
            BTreeMap::from([(
                "GITHUB_TOKEN".to_string(),
                "ghp_SUPERSECRETO123".to_string(),
            )]),
        )
        .unwrap();
        let file = std::fs::read_to_string(dir.join(STORE_FILE)).unwrap();
        assert!(!file.contains("ghp_SUPERSECRETO123"));
        assert!(file.contains("GITHUB_TOKEN") && file.contains("secretKeys"));
        assert_eq!(
            store.get(&saved.id, "GITHUB_TOKEN").as_deref(),
            Some("ghp_SUPERSECRETO123")
        );
        // atualizar sem reenviar o segredo mantém o valor do cofre
        let mut edited = saved.clone();
        edited.agents.push("codex".into());
        let again = upsert_server(&dir, &store, edited, BTreeMap::new()).unwrap();
        assert_eq!(again.id, saved.id);
        assert_eq!(
            store.get(&saved.id, "GITHUB_TOKEN").as_deref(),
            Some("ghp_SUPERSECRETO123")
        );
        // nome duplicado no mesmo escopo/ambiente é recusado; em outro escopo/ambiente é aceito
        assert!(upsert_server(&dir, &store, stdio("github"), BTreeMap::new()).is_err());
        let mut remote = stdio("github");
        remote.environment = "ssh:vps".into();
        assert!(upsert_server(&dir, &store, remote, BTreeMap::new()).is_ok());
        // remover apaga os segredos
        remove_server(&dir, &store, &saved.id).unwrap();
        assert_eq!(store.len(), 0);
        assert_eq!(load_servers(&dir).unwrap().len(), 1);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn sanitize_mascara_segredos_conhecidos_e_padroes() {
        let log = sanitize_log(
            "usando ghp_SUPERSECRETO123 com Authorization: Bearer abcdef123456 e API_KEY=zzz999aaa",
            &["ghp_SUPERSECRETO123".into()],
        );
        assert!(
            !log.contains("ghp_SUPERSECRETO123")
                && !log.contains("abcdef123456")
                && !log.contains("zzz999aaa"),
            "{log}"
        );
        assert_eq!(sanitize_log("sem segredo aqui", &[]), "sem segredo aqui");
    }

    pub(crate) fn node_available() -> bool {
        Command::new("node").arg("--version").output().is_ok()
    }

    pub(crate) const FAKE_STDIO: &str = r#"
const rl = require('readline').createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
console.error('iniciando com ' + process.env.API_KEY + ' e MODO=' + process.env.MODO);
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: 'falso', version: '9.9' } } });
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', method: 'notifications/message', params: {} }), send({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'eco', description: 'repete' }, { name: 'soma' }] } });
  else if (m.method === 'resources/list') send({ jsonrpc: '2.0', id: m.id, result: { resources: [{ uri: 'a' }] } });
  else if (m.method === 'prompts/list') send({ jsonrpc: '2.0', id: m.id, result: { prompts: [] } });
});
"#;

    #[test]
    fn handshake_stdio_real_lista_ferramentas_e_mascara_segredos_nos_logs() {
        if !node_available() {
            eprintln!("node indisponível: teste ignorado");
            return;
        }
        let mut server = stdio("falso");
        server.command = Some("node".into());
        server.args = vec!["-e".into(), FAKE_STDIO.into()];
        server.env.insert("MODO".into(), "teste".into());
        let secrets = BTreeMap::from([("API_KEY".to_string(), "chave-ultra-secreta".to_string())]);
        let result = test_server(&server, &secrets, Duration::from_secs(15));
        assert!(result.ok, "{}", result.message);
        assert_eq!(result.server_name.as_deref(), Some("falso"));
        assert_eq!(result.server_version.as_deref(), Some("9.9"));
        assert_eq!(result.protocol_version.as_deref(), Some("2025-06-18"));
        assert_eq!(
            result
                .tools
                .iter()
                .map(|t| t.name.as_str())
                .collect::<Vec<_>>(),
            ["eco", "soma"]
        );
        assert_eq!(result.tools[0].description.as_deref(), Some("repete"));
        assert_eq!((result.resources, result.prompts), (Some(1), Some(0)));
        std::thread::sleep(Duration::from_millis(100));
        let again = test_server(&server, &secrets, Duration::from_secs(15));
        let log = again.log.join("\n");
        assert!(
            log.contains("MODO=teste") && !log.contains("chave-ultra-secreta"),
            "{log}"
        );
    }

    #[test]
    fn handshake_stdio_falhas_claras() {
        let mut missing = stdio("naoexiste");
        missing.command = Some("comando-que-nao-existe-xyz".into());
        let result = test_server(&missing, &BTreeMap::new(), Duration::from_secs(3));
        assert!(
            !result.ok && result.message.contains("não foi possível iniciar"),
            "{}",
            result.message
        );
        if node_available() {
            let mut silent = stdio("mudo");
            silent.command = Some("node".into());
            silent.args = vec!["-e".into(), "setInterval(()=>{},1000)".into()];
            let result = test_server(&silent, &BTreeMap::new(), Duration::from_millis(600));
            assert!(
                !result.ok && result.message.contains("tempo esgotado"),
                "{}",
                result.message
            );
            let mut exits = stdio("sai");
            exits.command = Some("node".into());
            exits.args = vec!["-e".into(), "console.error('boom')".into()];
            let result = test_server(&exits, &BTreeMap::new(), Duration::from_secs(5));
            assert!(
                !result.ok
                    && result.message.contains("encerrou")
                    && result.log.iter().any(|l| l.contains("boom")),
                "{result:?}"
            );
        }
        let mut remote = stdio("remoto");
        remote.environment = "ssh:vps".into();
        let result = test_server(&remote, &BTreeMap::new(), Duration::from_secs(1));
        assert!(!result.ok && result.message.contains("SSH"));
    }

    /// Servidor HTTP mínimo: responde initialize (JSON + sessão), initialized (202) e tools/list (SSE).
    pub(crate) fn fake_http(auth_required: bool) -> (String, Arc<StdMutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/mcp", listener.local_addr().unwrap());
        let seen = Arc::new(StdMutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(6) {
                let Ok(mut stream) = stream else { break };
                stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
                let mut data = Vec::new();
                let mut buffer = [0u8; 4096];
                let (head, body) = loop {
                    let n = stream.read(&mut buffer).unwrap_or(0);
                    if n == 0 {
                        break (String::new(), String::new());
                    }
                    data.extend_from_slice(&buffer[..n]);
                    let text = String::from_utf8_lossy(&data).into_owned();
                    if let Some((head, rest)) = text.split_once("\r\n\r\n") {
                        let length = head
                            .lines()
                            .find_map(|l| {
                                l.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .and_then(|v| v.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        if rest.len() >= length {
                            break (head.to_string(), rest[..length].to_string());
                        }
                    }
                };
                log.lock().unwrap().push(head.clone());
                let message: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
                let authorized =
                    !auth_required || head.contains("Authorization: Bearer token-http-123");
                let id = message.get("id").cloned().unwrap_or_default();
                let reply = |status: &str, headers: &str, payload: String| {
                    format!("HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{payload}", payload.len())
                };
                let response = if !authorized {
                    reply("401 Unauthorized", "", String::new())
                } else {
                    match message.get("method").and_then(|m| m.as_str()) {
                        Some("initialize") => reply("200 OK", "Content-Type: application/json\r\nMcp-Session-Id: sess-1\r\n", serde_json::json!({"jsonrpc":"2.0","id":id,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"http-falso","version":"2.0"}}}).to_string()),
                        Some("notifications/initialized") => reply("202 Accepted", "", String::new()),
                        Some("tools/list") if head.contains("Mcp-Session-Id: sess-1") => reply("200 OK", "Content-Type: text/event-stream\r\n", format!("event: message\ndata: {}\n\n", serde_json::json!({"jsonrpc":"2.0","id":id,"result":{"tools":[{"name":"buscar"}]}}))),
                        _ => reply("400 Bad Request", "", String::new()),
                    }
                };
                stream.write_all(response.as_bytes()).ok();
            }
        });
        (url, seen)
    }

    #[test]
    fn handshake_http_com_sessao_sse_e_cabecalho_secreto() {
        let (url, seen) = fake_http(true);
        let mut server = http("remoto-http", &url);
        server.secret_keys = vec!["Authorization".into()];
        let secrets = BTreeMap::from([(
            "Authorization".to_string(),
            "Bearer token-http-123".to_string(),
        )]);
        let result = test_server(&server, &secrets, Duration::from_secs(10));
        assert!(result.ok, "{}", result.message);
        assert_eq!(result.server_name.as_deref(), Some("http-falso"));
        assert_eq!(
            result
                .tools
                .iter()
                .map(|t| t.name.as_str())
                .collect::<Vec<_>>(),
            ["buscar"]
        );
        let requests = seen.lock().unwrap();
        assert_eq!(requests.len(), 3);
        assert!(
            requests[2].contains("Mcp-Session-Id: sess-1"),
            "a sessão deve ser reenviada"
        );
        assert!(requests[0].contains("Accept: application/json, text/event-stream"));
        let log = result.log.join("\n");
        assert!(!log.contains("token-http-123"));
    }

    #[test]
    fn handshake_http_sem_credencial_explica_o_401() {
        let (url, _) = fake_http(true);
        let result = test_server(
            &http("sem-token", &url),
            &BTreeMap::new(),
            Duration::from_secs(10),
        );
        assert!(
            !result.ok
                && result.message.contains("autenticação recusada")
                && result.message.contains("401"),
            "{}",
            result.message
        );
        let refused = test_server(
            &http("fechado", "http://127.0.0.1:9/mcp"),
            &BTreeMap::new(),
            Duration::from_secs(3),
        );
        assert!(!refused.ok, "{}", refused.message);
    }

    const CLAUDE_JSON: &str = r#"{
  "numStartups": 7,
  "theme": "dark",
  "mcpServers": {
    "github": { "type": "http", "url": "https://api.exemplo.com/mcp", "headers": { "Authorization": "Bearer ghp_SEGREDO999" } },
    "local-fs": { "command": "npx", "args": ["-y", "fs-mcp"], "env": { "ROOT": "/tmp", "API_TOKEN": "tok_ABC123456" } },
    "legado": { "type": "sse", "url": "https://velho.exemplo.com/sse" }
  },
  "projects": { "/work/app": { "allowedTools": [], "mcpServers": { "playwright": { "type": "stdio", "command": "npx", "args": ["@playwright/mcp@latest"] } } } }
}"#;

    const CODEX_TOML: &str = "# minha config\nmodel = \"gpt-5\"\n\n[mcp_servers.context7]\ncommand = \"npx\"\nargs = [\"-y\", \"@upstash/context7-mcp\"]\n\n[mcp_servers.context7.env]\nCONTEXT7_KEY = \"c7-segredo-777\"\n\n[mcp_servers.remoto]\nurl = \"https://mcp.exemplo.com/mcp\"\nbearer_token_env_var = \"REMOTO_TOKEN\"\n\n[profiles.rapido]\nmodel = \"gpt-5-mini\"\n";

    #[test]
    fn le_configuracoes_do_claude_e_do_codex_sem_vazar_valores_na_previa() {
        let dir = temp_dir("scan");
        let claude = dir.join(".claude.json");
        let codex = dir.join("config.toml");
        std::fs::write(&claude, CLAUDE_JSON).unwrap();
        std::fs::write(&codex, CODEX_TOML).unwrap();
        let entries = read_claude_entries(&claude).unwrap();
        assert_eq!(entries.len(), 4);
        let github = entries.iter().find(|e| e.name == "github").unwrap();
        assert_eq!(
            (github.transport.as_str(), github.scope.as_str()),
            ("http", "global")
        );
        assert_eq!(
            entries
                .iter()
                .find(|e| e.name == "legado")
                .unwrap()
                .transport,
            "sse"
        );
        let project = entries.iter().find(|e| e.name == "playwright").unwrap();
        assert_eq!(
            (project.scope.as_str(), project.project_path.as_deref()),
            ("project", Some("/work/app"))
        );
        let codex_entries = read_codex_entries(&codex).unwrap();
        assert_eq!(codex_entries.len(), 2);
        assert!(codex_entries
            .iter()
            .find(|e| e.name == "remoto")
            .unwrap()
            .notes
            .iter()
            .any(|n| n.contains("REMOTO_TOKEN")));
        assert!(read_claude_entries(&dir.join("nao-existe.json"))
            .unwrap()
            .is_empty());
        let scan = scan_client(&dir, "claude", &claude);
        let json = serde_json::to_string(&scan).unwrap();
        for secret in ["ghp_SEGREDO999", "tok_ABC123456"] {
            assert!(!json.contains(secret), "a prévia vazou {secret}");
        }
        assert!(json.contains("API_TOKEN") && json.contains("Authorization"));
        std::fs::write(dir.join("quebrado.toml"), "[mcp_servers\nx=").unwrap();
        assert!(read_codex_entries(&dir.join("quebrado.toml")).is_err());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn importa_com_dedupe_segredos_no_cofre_e_ignora_sse() {
        let dir = temp_dir("import");
        let store = MemSecrets::default();
        let claude = dir.join(".claude.json");
        let codex = dir.join("config.toml");
        std::fs::write(&claude, CLAUDE_JSON).unwrap();
        std::fs::write(&codex, CODEX_TOML).unwrap();
        let mut entries = read_claude_entries(&claude).unwrap();
        entries.extend(read_codex_entries(&codex).unwrap());
        let pick = |client: &str, name: &str, scope: &str, project: Option<&str>| ImportSelection {
            client: client.into(),
            name: name.into(),
            scope: scope.into(),
            project_path: project.map(String::from),
        };
        let selections = vec![
            pick("claude", "github", "global", None),
            pick("claude", "local-fs", "global", None),
            pick("claude", "legado", "global", None),
            pick("claude", "playwright", "project", Some("/work/app")),
            pick("codex", "context7", "global", None),
            pick("claude", "fantasma", "global", None),
        ];
        let report = import_entries(&dir, &store, &entries, &selections).unwrap();
        assert_eq!(
            report.imported,
            ["github", "local-fs", "playwright", "context7"]
        );
        assert_eq!(report.skipped.len(), 2);
        assert!(report
            .skipped
            .iter()
            .any(|s| s.name == "legado" && s.reason.contains("SSE")));
        assert!(report.skipped.iter().any(|s| s.name == "fantasma"));
        let file = std::fs::read_to_string(dir.join(STORE_FILE)).unwrap();
        for secret in ["ghp_SEGREDO999", "tok_ABC123456", "c7-segredo-777", "/tmp"] {
            assert!(!file.contains(secret), "{secret} no arquivo do hub");
        }
        let servers = load_servers(&dir).unwrap();
        let fs = servers.iter().find(|s| s.name == "local-fs").unwrap();
        assert_eq!(
            store.get(&fs.id, "API_TOKEN").as_deref(),
            Some("tok_ABC123456")
        );
        assert_eq!(fs.origin, "import:claude");
        assert_eq!(
            servers
                .iter()
                .find(|s| s.name == "playwright")
                .unwrap()
                .project_path
                .as_deref(),
            Some("/work/app")
        );
        // reimportar não duplica; o mesmo comando vindo do Codex só autoriza o agente
        let again = import_entries(
            &dir,
            &store,
            &entries,
            &[pick("claude", "github", "global", None)],
        )
        .unwrap();
        assert!(again.imported.is_empty() && again.skipped[0].reason.contains("já cadastrado"));
        assert_eq!(load_servers(&dir).unwrap().len(), 4);
        std::fs::remove_dir_all(dir).ok();
    }

    fn seeded_hub(dir: &Path, store: &MemSecrets) -> Vec<String> {
        let mut github = http("github", "https://api.exemplo.com/mcp");
        github.agents = vec!["claude".into(), "codex".into()];
        let a = upsert_server(
            dir,
            store,
            github,
            BTreeMap::from([(
                "Authorization".to_string(),
                "Bearer ghp_NOVO111222".to_string(),
            )]),
        )
        .unwrap();
        let mut fs = stdio("fs");
        fs.agents = vec!["claude".into(), "codex".into()];
        fs.env.insert("ROOT".into(), "/tmp".into());
        let b = upsert_server(dir, store, fs, BTreeMap::new()).unwrap();
        let mut so_codex = stdio("so-codex");
        so_codex.agents = vec!["codex".into()];
        let c = upsert_server(dir, store, so_codex, BTreeMap::new()).unwrap();
        let mut remote = stdio("remoto");
        remote.environment = "ssh:vps".into();
        remote.agents = vec!["claude".into()];
        let d = upsert_server(dir, store, remote, BTreeMap::new()).unwrap();
        let mut off = stdio("desligado");
        off.enabled = false;
        let e = upsert_server(dir, store, off, BTreeMap::new()).unwrap();
        vec![a.id, b.id, c.id, d.id, e.id]
    }

    #[test]
    fn sincroniza_com_o_claude_preservando_o_resto_e_restaura_o_backup() {
        let dir = temp_dir("sync-claude");
        let store = MemSecrets::default();
        let ids = seeded_hub(&dir, &store);
        let target = dir.join(".claude.json");
        std::fs::write(&target, CLAUDE_JSON).unwrap();
        let before = std::fs::read(&target).unwrap();
        let preview = plan_sync("claude", &target, &load_servers(&dir).unwrap(), &ids).unwrap();
        assert_eq!(
            (preview.add.as_slice(), preview.update.as_slice()),
            (
                ["fs".to_string()].as_slice(),
                ["github".to_string()].as_slice()
            )
        );
        assert!(preview.writes_secrets);
        let reasons: Vec<&str> = preview.skipped.iter().map(|s| s.reason.as_str()).collect();
        assert!(
            reasons.iter().any(|r| r.contains("não está autorizado"))
                && reasons.iter().any(|r| r.contains("SSH"))
                && reasons.iter().any(|r| r.contains("desativado"))
        );
        assert_eq!(
            std::fs::read(&target).unwrap(),
            before,
            "a prévia não pode escrever"
        );
        let report = apply_sync(&dir, &store, "claude", &target, &ids).unwrap();
        let root: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&target).unwrap()).unwrap();
        assert_eq!(root["numStartups"], 7);
        assert_eq!(root["theme"], "dark");
        assert_eq!(
            root["mcpServers"]["github"]["headers"]["Authorization"],
            "Bearer ghp_NOVO111222"
        );
        assert_eq!(root["mcpServers"]["fs"]["env"]["ROOT"], "/tmp");
        assert_eq!(root["mcpServers"]["fs"]["type"], "stdio");
        assert!(
            root["mcpServers"]["legado"].is_object(),
            "entradas alheias ficam intactas"
        );
        assert!(root["projects"]["/work/app"]["mcpServers"]["playwright"].is_object());
        assert!(
            root["mcpServers"].get("so-codex").is_none()
                && root["mcpServers"].get("remoto").is_none()
        );
        assert_eq!(list_backups(&dir).unwrap().len(), 1);
        restore_backup(&dir, &report.backup.id).unwrap();
        assert_eq!(
            std::fs::read(&target).unwrap(),
            before,
            "restaurar devolve o arquivo original"
        );
        assert!(restore_backup(&dir, "../../etc/passwd").is_err());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn sincroniza_com_o_codex_editando_so_as_tabelas_do_servidor() {
        let dir = temp_dir("sync-codex");
        let store = MemSecrets::default();
        let ids = seeded_hub(&dir, &store);
        let target = dir.join("config.toml");
        std::fs::write(&target, CODEX_TOML).unwrap();
        let mut servers = load_servers(&dir).unwrap();
        // um servidor já existente no Codex (context7) é atualizado sem tocar no restante
        let mut ctx = stdio("context7");
        ctx.agents = vec!["codex".into()];
        ctx.args = vec!["-y".into(), "@upstash/context7-mcp@2".into()];
        let ctx = upsert_server(
            &dir,
            &store,
            ctx,
            BTreeMap::from([("CONTEXT7_KEY".to_string(), "novo \"valor\"".to_string())]),
        )
        .unwrap();
        servers.push(ctx.clone());
        let mut all_ids = ids.clone();
        all_ids.push(ctx.id.clone());
        let report = apply_sync(&dir, &store, "codex", &target, &all_ids).unwrap();
        assert!(
            report.preview.update.contains(&"context7".to_string())
                && report.preview.add.contains(&"github".to_string())
        );
        let text = std::fs::read_to_string(&target).unwrap();
        assert!(
            text.starts_with("# minha config\nmodel = \"gpt-5\"\n"),
            "comentários e chaves alheias preservados"
        );
        assert!(text.contains("[profiles.rapido]\nmodel = \"gpt-5-mini\""));
        assert!(!text.contains("c7-segredo-777") && text.contains("@upstash/context7-mcp@2"));
        let parsed: toml::Table = text.parse().unwrap();
        let mcp = parsed["mcp_servers"].as_table().unwrap();
        assert_eq!(
            mcp["context7"]["env"]["CONTEXT7_KEY"].as_str(),
            Some("novo \"valor\"")
        );
        assert_eq!(
            mcp["github"]["url"].as_str(),
            Some("https://api.exemplo.com/mcp")
        );
        assert_eq!(
            mcp["github"]["http_headers"]["Authorization"].as_str(),
            Some("Bearer ghp_NOVO111222")
        );
        assert_eq!(mcp["fs"]["command"].as_str(), Some("npx"));
        assert!(
            mcp.contains_key("remoto"),
            "tabelas de outros servidores intactas"
        );
        restore_backup(&dir, &report.backup.id).unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), CODEX_TOML);
        // sem arquivo prévio: cria e a restauração remove
        let novo = dir.join("novo/config.toml");
        let created = apply_sync(&dir, &store, "codex", &novo, &ids).unwrap();
        assert!(novo.exists() && !created.backup.existed);
        restore_backup(&dir, &created.backup.id).unwrap();
        assert!(!novo.exists());
        assert!(apply_sync(&dir, &store, "gemini", &target, &ids).is_err());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn remove_tabelas_do_servidor_inclusive_com_nome_entre_aspas() {
        let text = "a = 1\n[mcp_servers.\"meu.mcp\"]\ncommand = \"x\"\n[mcp_servers.\"meu.mcp\".env]\nK = \"v\"\n[mcp_servers.outro]\ncommand = \"y\"\n[outra]\nz = 2\n";
        assert_eq!(
            remove_codex_tables(text, "meu.mcp"),
            "a = 1\n[mcp_servers.outro]\ncommand = \"y\"\n[outra]\nz = 2\n"
        );
        assert_eq!(remove_codex_tables(text, "outro"), "a = 1\n[mcp_servers.\"meu.mcp\"]\ncommand = \"x\"\n[mcp_servers.\"meu.mcp\".env]\nK = \"v\"\n[outra]\nz = 2\n");
        assert_eq!(remove_codex_tables(text, "inexistente"), text);
    }
}

/// Validação NATIVA (Keychain/cofre real do sistema). Ignorados por padrão; rodar com:
/// `cargo test --lib native_ -- --ignored --test-threads=1`. Usam só segredos FICTÍCIOS e diretórios temporários
/// (`CACTOS_MCP_HOME`), sem tocar nas configurações reais do Claude/Codex.
#[cfg(test)]
mod native_tests {
    use super::*;

    fn tmp(label: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("cactos-native-{label}-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn node_ok() -> bool {
        Command::new("node").arg("--version").output().is_ok()
    }

    #[test]
    #[ignore = "nativo: usa o cofre real do sistema com segredo fictício"]
    fn native_cofre_real_ida_e_volta() {
        let store = KeyringSecrets {
            service: format!("dev.cactoside.qa.mcp-native.{}", Uuid::new_v4().simple()),
        };
        let secret = format!("FICTICIO-{}", Uuid::new_v4().simple());
        assert_eq!(store.get("srv", "API_KEY"), None);
        store
            .set("srv", "API_KEY", &secret)
            .expect("gravar no cofre");
        assert_eq!(
            store.get("srv", "API_KEY").as_deref(),
            Some(secret.as_str())
        );
        store.set("srv", "API_KEY", "novo-valor-ficticio").unwrap();
        assert_eq!(
            store.get("srv", "API_KEY").as_deref(),
            Some("novo-valor-ficticio")
        );
        store.delete("srv", "API_KEY");
        assert_eq!(store.get("srv", "API_KEY"), None);
    }

    #[test]
    #[ignore = "nativo: fluxo completo com cofre real, runtime Tauri de teste e HOME isolado"]
    fn native_fluxo_completo_registro_importacao_sincronizacao() {
        let app = tauri::test::mock_app();
        let handle = app.handle().clone();
        let service = secrets_for(&handle).service;
        assert!(service.ends_with(".mcp"), "serviço do cofre: {service}");
        assert!(
            hub_dir(&handle).unwrap().is_dir(),
            "app_data_dir resolvido pelo runtime"
        );

        let dir = tmp("hub");
        let fake_home = tmp("home");
        std::env::set_var("CACTOS_MCP_HOME", &fake_home);
        assert_eq!(
            client_config_path("claude").unwrap(),
            fake_home.join(".claude.json")
        );
        assert_eq!(
            client_config_path("codex").unwrap(),
            fake_home.join(".codex/config.toml")
        );
        let store = KeyringSecrets {
            service: format!("dev.cactoside.qa.mcp-native.{}", Uuid::new_v4().simple()),
        };
        let secret = format!("FICTICIO-{}", Uuid::new_v4().simple());

        // 1) cadastro com segredo → cofre real; arquivo sem o valor
        let mut server = McpServer {
            id: String::new(),
            name: "falso".into(),
            transport: "stdio".into(),
            command: Some("node".into()),
            args: vec![
                "-e".into(),
                "process.stdin.on('data',()=>{});console.error('chave='+process.env.API_KEY)"
                    .into(),
            ],
            env: BTreeMap::new(),
            url: None,
            headers: BTreeMap::new(),
            secret_keys: vec![],
            scope: "global".into(),
            project_path: None,
            environment: "local".into(),
            agents: vec!["claude".into(), "codex".into()],
            enabled: true,
            allow_read_only: false,
            origin: "manual".into(),
            last_test: None,
        };
        let saved = upsert_server(
            &dir,
            &store,
            server.clone(),
            BTreeMap::from([("API_KEY".to_string(), secret.clone())]),
        )
        .unwrap();
        assert!(!std::fs::read_to_string(dir.join(STORE_FILE))
            .unwrap()
            .contains(&secret));
        assert_eq!(
            store.get(&saved.id, "API_KEY").as_deref(),
            Some(secret.as_str())
        );

        // 2) teste (stdio) usando o segredo do cofre: o processo recebe o valor, o log sai mascarado
        if node_ok() {
            server = saved.clone();
            server.args = vec![
                "-e".into(),
                "console.error('chave='+process.env.API_KEY);setTimeout(()=>{},300)".into(),
            ];
            let secrets = resolve_secrets(&store, &server);
            assert_eq!(secrets.get("API_KEY"), Some(&secret));
            let result = test_server(&server, &secrets, Duration::from_millis(900));
            let log = result.log.join("\n");
            assert!(!log.contains(&secret), "log vazou o segredo: {log}");
        }

        // 3) importação do "Claude" e do "Codex" isolados, com valores indo ao cofre real
        std::fs::write(fake_home.join(".claude.json"), r#"{"theme":"dark","mcpServers":{"ctx":{"command":"npx","args":["-y","ctx"],"env":{"CTX_KEY":"FICTICIO-IMPORTADO-1"}}}}"#).unwrap();
        std::fs::create_dir_all(fake_home.join(".codex")).unwrap();
        std::fs::write(
            fake_home.join(".codex/config.toml"),
            "# config de teste\nmodel = \"x\"\n",
        )
        .unwrap();
        let entries = read_claude_entries(&client_config_path("claude").unwrap()).unwrap();
        let report = import_entries(
            &dir,
            &store,
            &entries,
            &[ImportSelection {
                client: "claude".into(),
                name: "ctx".into(),
                scope: "global".into(),
                project_path: None,
            }],
        )
        .unwrap();
        assert_eq!(report.imported, ["ctx"]);
        let ctx = load_servers(&dir)
            .unwrap()
            .into_iter()
            .find(|s| s.name == "ctx")
            .unwrap();
        assert_eq!(
            store.get(&ctx.id, "CTX_KEY").as_deref(),
            Some("FICTICIO-IMPORTADO-1")
        );

        // 4) sincronização com backup e restauração nos arquivos ISOLADOS
        let ids: Vec<String> = load_servers(&dir)
            .unwrap()
            .iter()
            .map(|s| s.id.clone())
            .collect();
        let codex_path = client_config_path("codex").unwrap();
        let before = std::fs::read(&codex_path).unwrap();
        let sync = apply_sync(&dir, &store, "codex", &codex_path, &ids).unwrap();
        let written = std::fs::read_to_string(&codex_path).unwrap();
        assert!(written.starts_with("# config de teste\nmodel = \"x\"\n"));
        // segredos do cofre são gravados no arquivo do cliente (comportamento documentado); o `ctx`, importado do
        // Claude, só autoriza o Claude e por isso NÃO vai ao Codex.
        assert!(written.contains(&secret) && !written.contains("FICTICIO-IMPORTADO-1"));
        assert!(sync
            .preview
            .skipped
            .iter()
            .any(|s| s.name == "ctx" && s.reason.contains("não está autorizado")));
        restore_backup(&dir, &sync.backup.id).unwrap();
        assert_eq!(std::fs::read(&codex_path).unwrap(), before);
        let claude_path = client_config_path("claude").unwrap();
        let claude_before = std::fs::read(&claude_path).unwrap();
        let claude_sync = apply_sync(&dir, &store, "claude", &claude_path, &ids).unwrap();
        let claude_written = std::fs::read_to_string(&claude_path).unwrap();
        assert!(claude_written.contains(&secret) && claude_written.contains("\"theme\""));
        restore_backup(&dir, &claude_sync.backup.id).unwrap();
        assert_eq!(std::fs::read(&claude_path).unwrap(), claude_before);

        // 5) remoção apaga os segredos do cofre real
        for id in &ids {
            let keys = load_servers(&dir)
                .unwrap()
                .iter()
                .find(|s| &s.id == id)
                .map(|s| s.secret_keys.clone())
                .unwrap_or_default();
            remove_server(&dir, &store, id).unwrap();
            for key in keys {
                assert_eq!(store.get(id, &key), None, "segredo {key} ainda no cofre");
            }
        }
        std::env::remove_var("CACTOS_MCP_HOME");
        std::fs::remove_dir_all(dir).ok();
        std::fs::remove_dir_all(fake_home).ok();
    }
}
