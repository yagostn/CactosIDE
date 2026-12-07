//! Detecção rápida e por agente de CLIs de IA para o onboarding e as Configurações.
//!
//! O `detect_environment` completo percorre ~50 ferramentas em série (cada uma com `--version` e até 3 s de
//! tempo limite). Aqui a detecção é **por agente**: o frontend dispara todos ao mesmo tempo e cada resposta
//! chega sozinha. Procurar no PATH não executa nada; só um executável encontrado recebe um `--version`
//! (nunca uma sessão do agente). O resultado fica em cache por alguns minutos.

use super::*;
use std::collections::HashMap;
use std::sync::{Mutex as StdMutex, OnceLock};

const CACHE_TTL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentCliProbe {
    pub item: EnvironmentItemRecord,
    pub elapsed_ms: u64,
    /// Resposta vinda do cache (nenhum processo foi executado).
    pub cached: bool,
}

type CacheEntry = (Instant, EnvironmentItemRecord);

fn cache() -> &'static StdMutex<HashMap<String, CacheEntry>> {
    static CACHE: OnceLock<StdMutex<HashMap<String, CacheEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn agent_spec(agent_id: &str) -> Option<EnvironmentToolSpec> {
    ENVIRONMENT_TOOL_CATALOG
        .iter()
        .copied()
        .find(|spec| spec.category == "agent" && spec.id == agent_id)
}

/// Apenas fluxos de login oficiais; Gemini autentica na primeira execução interativa.
pub(crate) fn login_spec(agent_id: &str) -> Option<(EnvironmentToolSpec, &'static [&'static str])> {
    let args: &'static [&'static str] = match agent_id {
        "claude" => &["auth", "login"],
        "codex" => &["login"],
        "gemini" => &[],
        "copilot" | "cursor-agent" | "grok" | "kiro-cli" => &["login"],
        "cline" => &["auth"],
        "mistral-vibe" => &["--setup"],
        _ => return None,
    };
    Some((agent_spec(agent_id)?, args))
}

/// Núcleo testável: cache → resolução no PATH → `--version` só se encontrado.
fn probe_spec(spec: EnvironmentToolSpec, refresh: bool) -> AgentCliProbe {
    let started = Instant::now();
    if !refresh {
        if let Ok(guard) = cache().lock() {
            if let Some((at, item)) = guard.get(spec.id) {
                if at.elapsed() < CACHE_TTL {
                    return AgentCliProbe {
                        item: item.clone(),
                        elapsed_ms: started.elapsed().as_millis() as u64,
                        cached: true,
                    };
                }
            }
        }
    }
    let now = Utc::now().to_rfc3339();
    let inspection = inspect_executable(spec.executable).map(|(path, version, timed_out)| {
        (path.to_string_lossy().into_owned(), version, timed_out)
    });
    let item = environment_item_from_spec(spec, "local", None, &now, inspection, false);
    if let Ok(mut guard) = cache().lock() {
        guard.insert(spec.id.to_string(), (Instant::now(), item.clone()));
    }
    AgentCliProbe {
        item,
        elapsed_ms: started.elapsed().as_millis() as u64,
        cached: false,
    }
}

/// Detecta UM agente. Persiste o item (para o interruptor habilitar/desabilitar) e devolve o estado já salvo.
#[tauri::command]
pub(crate) async fn detect_agent_cli(
    agent_id: String,
    refresh: bool,
    state: State<'_, AppState>,
) -> Result<AgentCliProbe, AppError> {
    let spec =
        agent_spec(&agent_id).ok_or_else(|| AppError::Permission("Agente desconhecido.".into()))?;
    let mut probe = tokio::task::spawn_blocking(move || probe_spec(spec, refresh))
        .await
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    let database = pool(&state)?;
    let manual_path = sqlx::query_scalar::<_, String>(
        "SELECT executable_path FROM environment_item_configs WHERE environment_key = 'local' AND project_path = '' AND item_id = ?",
    )
    .bind(&agent_id)
    .fetch_optional(&database)
    .await?;
    let saved = persist_environment_items(&database, std::slice::from_ref(&probe.item)).await?;
    if let Some(item) = saved.into_iter().find(|item| item.id == agent_id) {
        probe.item = item;
    }
    if let Some(path) = manual_path {
        let inspection = tokio::task::spawn_blocking(move || inspect_executable(&path))
            .await
            .map_err(|error| AppError::Terminal(error.to_string()))?;
        probe.item.path = inspection
            .as_ref()
            .map(|(path, _, _)| path.to_string_lossy().into_owned());
        probe.item.version = inspection
            .as_ref()
            .and_then(|(_, version, _)| version.clone());
        probe.item.source = "manual".into();
        probe.item.compatibility = match inspection {
            Some((_, _, true)) => "timeout".into(),
            Some(_) => spec.compatibility.into(),
            None => "detection-error".into(),
        };
        sqlx::query("UPDATE environment_items SET path = ?, version = ?, source = 'manual', compatibility = ? WHERE environment_key = 'local' AND project_path = '' AND id = ?")
            .bind(&probe.item.path)
            .bind(&probe.item.version)
            .bind(&probe.item.compatibility)
            .bind(&agent_id)
            .execute(&database)
            .await?;
    }
    Ok(probe)
}

/// Comandos que apenas CONSULTAM o login (só o código de saída é usado; toda a saída é descartada).
/// Lista fechada: o frontend nunca fornece o comando.
fn auth_status_args(agent_id: &str) -> Option<&'static [&'static str]> {
    match agent_id {
        "claude" => Some(&["auth", "status"]),
        "codex" => Some(&["login", "status"]),
        "cursor-agent" => Some(&["status"]),
        "kiro-cli" => Some(&["whoami"]),
        // Listar modelos exige conta conectada.
        "antigravity" => Some(&["models"]),
        _ => None,
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentAuthCheck {
    /// `authenticated` (o comando oficial de status saiu com sucesso), `not-confirmed` ou `unsupported`.
    pub state: &'static str,
}

/// CLIs sem comando de status: confere se há um registro local de login. Nenhum token é lido ou devolvido.
fn local_login(agent_id: &str, home: &Path) -> Option<bool> {
    // O `config.json` do Copilot começa com comentários `//`.
    let json = |file: &str| -> Option<serde_json::Value> {
        let text = std::fs::read_to_string(home.join(file)).ok()?;
        let body = text
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        serde_json::from_str(&body).ok()
    };
    match agent_id {
        "grok" => Some(
            json(".grok/auth.json")
                .is_some_and(|value| value.as_object().is_some_and(|map| !map.is_empty())),
        ),
        "copilot" => Some(json(".copilot/config.json").is_some_and(|value| {
            value["loggedInUsers"]
                .as_array()
                .is_some_and(|users| !users.is_empty())
        })),
        "gemini" => Some(
            home.join(".gemini/oauth_creds.json").is_file()
                || json(".gemini/google_accounts.json")
                    .is_some_and(|value| value["active"].is_string())
                || json(".gemini/settings.json").is_some_and(|value| {
                    matches!(
                        value["security"]["auth"]["selectedType"].as_str(),
                        Some("gemini-api-key" | "vertex-ai")
                    )
                }),
        ),
        _ => None,
    }
}

fn check_auth_blocking(agent_id: &str, configured_path: Option<PathBuf>) -> AgentAuthCheck {
    if let Some(found) =
        std::env::var_os("HOME").and_then(|home| local_login(agent_id, Path::new(&home)))
    {
        return AgentAuthCheck {
            state: if found {
                "authenticated"
            } else {
                "not-confirmed"
            },
        };
    }
    let (Some(args), Some(spec)) = (auth_status_args(agent_id), agent_spec(agent_id)) else {
        return AgentAuthCheck {
            state: "unsupported",
        };
    };
    let Some(path) = configured_path.or_else(|| resolve_executable_path(spec.executable)) else {
        return AgentAuthCheck {
            state: "not-confirmed",
        };
    };
    let Ok(mut child) = Command::new(path)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return AgentAuthCheck {
            state: "not-confirmed",
        };
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return AgentAuthCheck {
                    state: if status.success() {
                        "authenticated"
                    } else {
                        "not-confirmed"
                    },
                }
            }
            // `agy models` consulta a rede e pode demorar mais que um status local.
            Ok(None)
                if started.elapsed()
                    < Duration::from_secs(if agent_id == "antigravity" { 25 } else { 8 }) =>
            {
                std::thread::sleep(Duration::from_millis(40));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return AgentAuthCheck {
                    state: "not-confirmed",
                };
            }
        }
    }
}

/// Ação explícita do usuário ("Verificar login"): roda o comando oficial de status do agente, sem ler tokens.
#[tauri::command]
pub(crate) async fn check_agent_auth(
    agent_id: String,
    state: State<'_, AppState>,
) -> Result<AgentAuthCheck, AppError> {
    let configured_path = sqlx::query_scalar::<_, String>(
        "SELECT executable_path FROM environment_item_configs WHERE environment_key = 'local' AND project_path = '' AND item_id = ?",
    )
    .bind(&agent_id)
    .fetch_optional(&pool(&state)?)
    .await?
    .map(PathBuf::from);
    tokio::task::spawn_blocking(move || check_auth_blocking(&agent_id, configured_path))
        .await
        .map_err(|error| AppError::Terminal(error.to_string()))
}

#[tauri::command]
pub(crate) async fn clear_agent_executable_override(
    agent_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    agent_spec(&agent_id).ok_or_else(|| AppError::Permission("Agente desconhecido.".into()))?;
    let database = pool(&state)?;
    sqlx::query("DELETE FROM environment_item_configs WHERE environment_key = 'local' AND project_path = '' AND item_id = ?")
        .bind(&agent_id)
        .execute(&database)
        .await?;
    sqlx::query("UPDATE environment_items SET path = NULL, source = 'PATH' WHERE environment_key = 'local' AND project_path = '' AND id = ?")
        .bind(&agent_id)
        .execute(&database)
        .await?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------------------
// Agentes PERSONALIZADOS: "Testar conexão". Procurar o executável não roda nada; a verificação de versão só roda
// quando o usuário configurou um argumento de verificação E clicou em testar (`run_check`).
// ---------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExecutableProbe {
    pub found: bool,
    pub path: Option<String>,
    /// Arquivo com permissão de execução (no Windows, qualquer arquivo resolvido).
    pub executable: bool,
    pub version: Option<String>,
    pub check_ran: bool,
    pub check_error: Option<String>,
}

fn safe_probe_token(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && value.chars().all(|c| {
            c.is_ascii_alphanumeric()
                || matches!(c, '.' | '_' | ':' | '=' | '/' | '@' | '+' | ',' | '-')
        })
}

fn valid_probe_executable(value: &str) -> bool {
    !value.is_empty() && value.len() <= 1024 && !value.chars().any(|c| c.is_control())
}

#[cfg(unix)]
fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path)
        .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}
#[cfg(not(unix))]
fn is_executable_file(path: &Path) -> bool {
    path.is_file()
}

pub(crate) fn probe_executable_blocking(
    executable: &str,
    check_args: &[String],
    run_check: bool,
) -> Result<ExecutableProbe, String> {
    if !valid_probe_executable(executable) {
        return Err("Comando executável inválido.".into());
    }
    if check_args.len() > 6 || check_args.iter().any(|arg| !safe_probe_token(arg)) {
        return Err(
            "Argumento de verificação inválido (use só letras, números e . _ : = / @ + , -)."
                .into(),
        );
    }
    let Some(path) = resolve_executable_path(executable) else {
        return Ok(ExecutableProbe::default());
    };
    let mut probe = ExecutableProbe {
        found: true,
        path: Some(path.to_string_lossy().into_owned()),
        executable: is_executable_file(&path),
        ..ExecutableProbe::default()
    };
    if !run_check || check_args.is_empty() || !probe.executable {
        return Ok(probe);
    }
    probe.check_ran = true;
    let spawned = Command::new(&path)
        .args(check_args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn();
    let Ok(mut child) = spawned else {
        probe.check_error = Some("Não foi possível iniciar o executável.".into());
        return Ok(probe);
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < Duration::from_secs(5) => {
                std::thread::sleep(Duration::from_millis(30))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                probe.check_error =
                    Some("A verificação demorou mais de 5 s e foi interrompida.".into());
                return Ok(probe);
            }
        }
    }
    let output = child
        .wait_with_output()
        .map_err(|error| error.to_string())?;
    let text = String::from_utf8_lossy(&output.stdout);
    let first = text
        .lines()
        .chain(
            String::from_utf8_lossy(&output.stderr)
                .lines()
                .collect::<Vec<_>>(),
        )
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|line| line.chars().take(200).collect::<String>());
    if output.status.success() {
        probe.version = first;
    } else {
        probe.check_error = Some(format!(
            "O comando de verificação terminou com erro{}.",
            first.map(|line| format!(": {line}")).unwrap_or_default()
        ));
    }
    Ok(probe)
}

/// Procura (sem executar) e, só se `run_check` e houver argumentos de verificação, executa `<exe> <args>`.
#[tauri::command]
pub(crate) async fn probe_executable(
    executable: String,
    check_args: Vec<String>,
    run_check: bool,
) -> Result<ExecutableProbe, AppError> {
    tokio::task::spawn_blocking(move || {
        probe_executable_blocking(&executable, &check_args, run_check)
    })
    .await
    .map_err(|error| AppError::Terminal(error.to_string()))?
    .map_err(AppError::Permission)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake(id: &'static str, executable: &'static str) -> EnvironmentToolSpec {
        EnvironmentToolSpec {
            id,
            category: "agent",
            name: "Fake",
            executable,
            compatibility: "detected-only",
            capabilities: &["cli-detected"],
        }
    }

    #[test]
    fn agentes_do_catalogo_sao_conhecidos_e_o_resto_e_recusado() {
        for id in [
            "antigravity",
            "grok",
            "cline",
            "mistral-vibe",
            "trae-agent",
            "qwen-code",
            "claude",
            "codex",
            "gemini",
            "opencode",
            "copilot",
            "cursor-agent",
            "kiro-cli",
        ] {
            assert!(agent_spec(id).is_some(), "{id}");
        }
        assert!(agent_spec("git").is_none(), "só categoria agent");
        assert!(agent_spec("rm -rf").is_none());
        assert_eq!(
            agent_spec("claude").unwrap().compatibility,
            "adapter-supported"
        );
        assert_eq!(
            agent_spec("kiro-cli").unwrap().compatibility,
            "detected-only"
        );
        assert_eq!(agent_spec("cline").unwrap().executable, "cline");
        assert_eq!(agent_spec("mistral-vibe").unwrap().executable, "vibe");
    }

    #[test]
    fn login_registrado_no_disco_e_reconhecido() {
        let home = std::env::temp_dir().join(format!("cactos-auth-{}", uuid::Uuid::new_v4()));
        for folder in [".grok", ".copilot", ".gemini"] {
            std::fs::create_dir_all(home.join(folder)).unwrap();
        }
        assert_eq!(local_login("grok", &home), Some(false));
        std::fs::write(home.join(".grok/auth.json"), r#"{"x":{}}"#).unwrap();
        std::fs::write(
            home.join(".copilot/config.json"),
            "// aviso\n{\"loggedInUsers\":[{}]}",
        )
        .unwrap();
        std::fs::write(
            home.join(".gemini/google_accounts.json"),
            r#"{"active":null}"#,
        )
        .unwrap();
        assert_eq!(local_login("grok", &home), Some(true));
        assert_eq!(local_login("copilot", &home), Some(true));
        assert_eq!(local_login("gemini", &home), Some(false));
        assert_eq!(local_login("claude", &home), None);
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn verificacao_de_login_so_usa_comandos_da_lista_fechada() {
        assert_eq!(auth_status_args("claude"), Some(&["auth", "status"][..]));
        assert!(auth_status_args("gemini").is_none());
        assert_eq!(auth_status_args("antigravity"), Some(&["models"][..]));
        assert!(auth_status_args("rm -rf /").is_none());
        assert_eq!(check_auth_blocking("opencode", None).state, "unsupported");
        assert_eq!(check_auth_blocking("../x", None).state, "unsupported");
        assert_eq!(login_spec("claude").unwrap().1, &["auth", "login"]);
        assert_eq!(login_spec("codex").unwrap().1, &["login"]);
        assert!(login_spec("gemini").unwrap().1.is_empty());
        // `agy` não tem subcomando de login: abrir sem argumentos iniciaria uma sessão do agente.
        assert!(login_spec("antigravity").is_none());
        for id in ["copilot", "cursor-agent", "grok", "kiro-cli"] {
            assert_eq!(login_spec(id).unwrap().1, &["login"], "{id}");
        }
        assert_eq!(login_spec("cline").unwrap().1, &["auth"]);
        assert_eq!(login_spec("mistral-vibe").unwrap().1, &["--setup"]);
        assert!(login_spec("rm -rf /").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn sonda_de_agente_personalizado_acha_sem_executar_e_so_verifica_com_autorizacao() {
        let found = probe_executable_blocking("sh", &[], true).unwrap();
        assert!(found.found && found.executable && !found.check_ran && found.version.is_none());
        let not_authorized = probe_executable_blocking("sh", &["--version".into()], false).unwrap();
        assert!(!not_authorized.check_ran);
        let ran = probe_executable_blocking("echo", &["versao-1.2.3".into()], true).unwrap();
        assert!(ran.check_ran);
        assert_eq!(ran.version.as_deref(), Some("versao-1.2.3"));
        let missing = probe_executable_blocking("cactos-nao-existe-xyz", &[], true).unwrap();
        assert!(!missing.found && missing.path.is_none());
    }

    #[test]
    fn sonda_recusa_comando_e_argumentos_inseguros() {
        assert!(probe_executable_blocking("", &[], false).is_err());
        assert!(probe_executable_blocking("a\nb", &[], false).is_err());
        assert!(probe_executable_blocking("sh", &["; rm -rf /".into()], true).is_err());
        assert!(probe_executable_blocking("sh", &["$(id)".into()], true).is_err());
        assert!(probe_executable_blocking("sh", &vec!["a".to_string(); 7], true).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn arquivo_sem_permissao_de_execucao_e_reportado() {
        let path = std::env::temp_dir().join(format!("cactos-noexec-{}", uuid::Uuid::new_v4()));
        std::fs::write(&path, "x").unwrap();
        let probe = probe_executable_blocking(path.to_str().unwrap(), &[], false).unwrap();
        assert!(probe.found && !probe.executable);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn ausente_e_rapido_e_nao_executa_nada() {
        let spec = fake("teste-ausente", "cactos-cli-que-nao-existe-xyz");
        let probe = probe_spec(spec, true);
        assert!(probe.item.path.is_none());
        assert_eq!(probe.item.compatibility, "unavailable");
        assert!(!probe.cached);
        assert!(probe.elapsed_ms < 500, "levou {} ms", probe.elapsed_ms);
    }

    #[cfg(unix)]
    #[test]
    fn encontrado_usa_o_cache_na_segunda_chamada_e_refresh_ignora_o_cache() {
        let spec = fake("teste-sh", "sh");
        let first = probe_spec(spec, true);
        assert!(first.item.path.is_some());
        assert!(!first.cached);
        let second = probe_spec(spec, false);
        assert!(second.cached);
        assert_eq!(second.item.path, first.item.path);
        assert!(second.elapsed_ms <= first.elapsed_ms.max(5));
        assert!(!probe_spec(spec, true).cached);
    }

    /// Medição real nesta máquina: catálogo completo em série (como o detect_environment) × só os agentes em paralelo.
    #[test]
    fn medicao_real_catalogo_completo_em_serie_versus_agentes_em_paralelo() {
        let serial = Instant::now();
        let mut executed = 0;
        for spec in ENVIRONMENT_TOOL_CATALOG {
            if inspect_executable(spec.executable).is_some() {
                executed += 1;
            }
        }
        let serial_ms = serial.elapsed().as_millis();

        let specs: Vec<EnvironmentToolSpec> = ENVIRONMENT_TOOL_CATALOG
            .iter()
            .copied()
            .filter(|spec| spec.category == "agent")
            .collect();
        let parallel = Instant::now();
        let results: Vec<(String, u64, bool)> = std::thread::scope(|scope| {
            let handles: Vec<_> = specs
                .iter()
                .map(|spec| {
                    scope.spawn(move || {
                        let probe = probe_spec(*spec, true);
                        (
                            spec.id.to_string(),
                            probe.elapsed_ms,
                            probe.item.path.is_some(),
                        )
                    })
                })
                .collect();
            handles
                .into_iter()
                .map(|handle| handle.join().unwrap())
                .collect()
        });
        let parallel_ms = parallel.elapsed().as_millis();
        let cached = Instant::now();
        for spec in &specs {
            assert!(probe_spec(*spec, false).cached);
        }
        eprintln!("MEDIÇÃO catálogo completo em série: {serial_ms} ms ({executed} CLIs executadas com --version, {} itens)", ENVIRONMENT_TOOL_CATALOG.len());
        eprintln!(
            "MEDIÇÃO {} agentes em paralelo: {parallel_ms} ms — por agente: {results:?}",
            specs.len()
        );
        eprintln!(
            "MEDIÇÃO segunda leitura (cache): {} µs",
            cached.elapsed().as_micros()
        );
        assert!(parallel_ms <= serial_ms + 50, "paralelo ({parallel_ms} ms) não deve ser pior que o catálogo em série ({serial_ms} ms)");
    }
}
