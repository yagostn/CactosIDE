//! Uso/cota dos agentes para a barra de status.
//!
//! **Codex**: a própria CLI grava, em cada sessão (`$CODEX_HOME/sessions/AAAA/MM/DD/rollout-*.jsonl`), eventos
//! `token_count` com `rate_limits` (janela de 5 h e semanal). Lemos SOMENTE esses números do arquivo mais recente:
//! nenhuma mensagem, nenhum token de login e nenhuma rede. Sem sessão recente, não há dado (nada é estimado).
//!
//! **Claude**: não grava limites em disco; só com consentimento explícito (ver abaixo). **Gemini**: sem fonte
//! validada ainda (retorna `None`).
//!
//! **Antigravity**: a própria CLI informa a cota com `agy usage` (linhas `grupo⇥janela⇥restante%⇥reinício`).

use super::*;
use std::io::{Read, Seek, SeekFrom};

const TAIL_BYTES: u64 = 768 * 1024;
const MAX_FILES: usize = 6;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    /// "5h", "sem" ou o tamanho em minutos/horas.
    pub label: String,
    pub window_minutes: u64,
    pub used_percent: f64,
    /// Epoch em segundos em que a janela zera.
    pub resets_at: Option<i64>,
}

/// Contagem de tokens lida de um evento oficial. Ausente quando a fonte não traz esses campos.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageMeters {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cached_input_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
    /// `sessao-local` não é a cota da conta: é o acumulado do arquivo de sessão mais recente.
    pub scope: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentUsage {
    pub agent_id: String,
    pub windows: Vec<UsageWindow>,
    pub source: String,
    /// Quando a CLI registrou o dado (epoch s); pode ser antigo.
    pub observed_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meters: Option<UsageMeters>,
}

fn meter_u64(value: &serde_json::Value, key: &str) -> Option<u64> {
    let raw = value.get(key)?;
    raw.as_u64()
        .or_else(|| raw.as_i64().filter(|n| *n >= 0).map(|n| n as u64))
}

/// Só números do objeto `total_token_usage`. O restante da linha (texto da conversa) é ignorado.
fn meters_from_payload(payload: &serde_json::Value) -> Option<UsageMeters> {
    let usage = payload.get("info")?.get("total_token_usage")?;
    let meters = UsageMeters {
        input_tokens: meter_u64(usage, "input_tokens"),
        output_tokens: meter_u64(usage, "output_tokens"),
        cached_input_tokens: meter_u64(usage, "cached_input_tokens"),
        total_tokens: meter_u64(usage, "total_tokens"),
        scope: "sessao-local".into(),
    };
    (meters.input_tokens.is_some()
        || meters.output_tokens.is_some()
        || meters.cached_input_tokens.is_some()
        || meters.total_tokens.is_some())
    .then_some(meters)
}

fn window_label(minutes: u64) -> String {
    match minutes {
        300 => "5h".into(),
        10080 => "sem".into(),
        m if m % 1440 == 0 => format!("{}d", m / 1440),
        m if m % 60 == 0 => format!("{}h", m / 60),
        m => format!("{m}min"),
    }
}

fn parse_window(value: &serde_json::Value, now: i64) -> Option<UsageWindow> {
    let minutes = value.get("window_minutes")?.as_u64()?;
    let resets_at = value.get("resets_at").and_then(|v| v.as_i64());
    let used = value.get("used_percent")?.as_f64()?;
    // Janela que já virou: o percentual gravado é da janela anterior.
    let used = if resets_at.is_some_and(|reset| reset <= now) {
        0.0
    } else {
        used.clamp(0.0, 100.0)
    };
    Some(UsageWindow {
        label: window_label(minutes),
        window_minutes: minutes,
        used_percent: used,
        resets_at,
    })
}

/// Último evento `token_count` com `rate_limits` do texto de um rollout.
pub(crate) fn codex_usage_from_text(text: &str, now: i64) -> Option<AgentUsage> {
    for line in text.lines().rev() {
        if !line.contains("\"rate_limits\"") {
            continue;
        }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue; // primeira linha do trecho pode estar cortada
        };
        let limits = value.get("payload")?.get("rate_limits");
        let Some(limits) = limits.filter(|l| l.is_object()) else {
            continue;
        };
        if limits
            .get("limit_id")
            .and_then(|v| v.as_str())
            .is_some_and(|id| id != "codex")
        {
            continue;
        }
        let windows: Vec<UsageWindow> = ["primary", "secondary"]
            .iter()
            .filter_map(|key| limits.get(*key).and_then(|w| parse_window(w, now)))
            .collect();
        if windows.is_empty() {
            continue;
        }
        let observed_at = value
            .get("timestamp")
            .and_then(|v| v.as_str())
            .and_then(|ts| chrono::DateTime::parse_from_rfc3339(ts).ok())
            .map(|dt| dt.timestamp());
        let meters = value.get("payload").and_then(meters_from_payload);
        return Some(AgentUsage {
            agent_id: "codex".into(),
            windows,
            source: "Sessões locais do Codex CLI (somente rate_limits)".into(),
            observed_at,
            meters,
        });
    }
    None
}

fn recent_rollouts(root: &Path) -> Vec<PathBuf> {
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    let sorted_dirs = |dir: &Path| -> Vec<PathBuf> {
        let mut dirs: Vec<PathBuf> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .collect();
        dirs.sort();
        dirs.reverse();
        dirs
    };
    'years: for year in sorted_dirs(root) {
        for month in sorted_dirs(&year) {
            for day in sorted_dirs(&month) {
                for entry in std::fs::read_dir(&day).into_iter().flatten().flatten() {
                    let path = entry.path();
                    let is_rollout =
                        path.file_name()
                            .and_then(|name| name.to_str())
                            .is_some_and(|name| {
                                name.starts_with("rollout-") && name.ends_with(".jsonl")
                            });
                    if is_rollout {
                        if let Ok(modified) = entry.metadata().and_then(|m| m.modified()) {
                            files.push((modified, path));
                        }
                    }
                }
                if files.len() >= MAX_FILES {
                    break 'years;
                }
            }
        }
    }
    files.sort_by_key(|entry| std::cmp::Reverse(entry.0));
    files
        .into_iter()
        .map(|(_, path)| path)
        .take(MAX_FILES)
        .collect()
}

fn read_tail(path: &Path) -> Option<String> {
    let mut file = std::fs::File::open(path).ok()?;
    let length = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(length.saturating_sub(TAIL_BYTES)))
        .ok()?;
    let mut bytes = Vec::new();
    file.take(TAIL_BYTES).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

pub(crate) fn codex_usage_from_root(root: &Path, now: i64) -> Option<AgentUsage> {
    recent_rollouts(root)
        .iter()
        .filter_map(|path| read_tail(path))
        .find_map(|text| codex_usage_from_text(&text, now))
}

fn codex_sessions_root() -> Option<PathBuf> {
    let base = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| vscode_home_directory().map(|home| home.join(".codex")))?;
    Some(base.join("sessions"))
}

// ---------------------------------------------------------------------------------------------------------
// Claude Code — SOMENTE com consentimento explícito do usuário na IDE.
//
// Lê a credencial que o próprio Claude Code guardou (Keychain do macOS, que mostra o aviso do sistema; ou
// `~/.claude/.credentials.json`) e consulta o endpoint de uso da Anthropic. O token nunca é gravado, logado nem
// passado em argumentos de processo (vai por stdin ao curl) e não é renovado aqui: se expirou, pedimos para abrir
// o Claude Code. Só os percentuais e horários voltam para a interface.
// ---------------------------------------------------------------------------------------------------------

const CLAUDE_USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";

/// Token OAuth de acesso a partir do JSON de credenciais do Claude Code; recusa expirado ou com caracteres estranhos.
pub(crate) fn claude_token_from_credentials(json: &str, now_ms: i64) -> Result<String, String> {
    let value: serde_json::Value = serde_json::from_str(json)
        .map_err(|_| "Credencial do Claude Code ilegível.".to_string())?;
    let oauth = value
        .get("claudeAiOauth")
        .ok_or_else(|| "O Claude Code não está logado com conta Claude (OAuth).".to_string())?;
    let token = oauth
        .get("accessToken")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "O Claude Code não está logado com conta Claude (OAuth).".to_string())?;
    if let Some(expires) = oauth.get("expiresAt").and_then(|v| v.as_i64()) {
        if expires <= now_ms {
            return Err(
                "O login do Claude Code expirou. Abra o Claude Code uma vez para renová-lo.".into(),
            );
        }
    }
    let valid = !token.is_empty()
        && token.len() <= 4096
        && token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._~+/=-".contains(c));
    valid
        .then(|| token.to_string())
        .ok_or_else(|| "Credencial do Claude Code em formato inesperado.".to_string())
}

fn claude_window(
    value: Option<&serde_json::Value>,
    label: &str,
    minutes: u64,
) -> Option<UsageWindow> {
    let value = value?;
    let used = value.get("utilization")?.as_f64()?;
    let resets_at = value
        .get("resets_at")
        .and_then(|v| v.as_str())
        .and_then(|text| chrono::DateTime::parse_from_rfc3339(text).ok())
        .map(|dt| dt.timestamp());
    Some(UsageWindow {
        label: label.into(),
        window_minutes: minutes,
        used_percent: used.clamp(0.0, 100.0),
        resets_at,
    })
}

/// Resposta do endpoint de uso: `five_hour` e `seven_day` com `utilization` (0–100) e `resets_at` (ISO).
pub(crate) fn claude_usage_from_body(body: &str, now: i64) -> Option<AgentUsage> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    let windows: Vec<UsageWindow> = [
        claude_window(value.get("five_hour"), "5h", 300),
        claude_window(value.get("seven_day"), "sem", 10080),
    ]
    .into_iter()
    .flatten()
    .map(|mut window| {
        if window.resets_at.is_some_and(|reset| reset <= now) {
            window.used_percent = 0.0;
        }
        window
    })
    .collect();
    (!windows.is_empty()).then(|| AgentUsage {
        agent_id: "claude".into(),
        windows,
        source: "API de uso da conta Claude (consentimento do usuário)".into(),
        observed_at: Some(now),
        meters: None,
    })
}

fn read_claude_credentials() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("security")
            .args([
                "find-generic-password",
                "-s",
                "Claude Code-credentials",
                "-w",
            ])
            .stdin(Stdio::null())
            .output()
            .map_err(|_| "Não foi possível consultar o Keychain.".to_string())?;
        if output.status.success() {
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        } else {
            Err("Acesso ao Keychain negado ou credencial do Claude Code não encontrada.".into())
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let path = vscode_home_directory()
            .map(|home| home.join(".claude").join(".credentials.json"))
            .ok_or_else(|| "Pasta pessoal não encontrada.".to_string())?;
        std::fs::read_to_string(path)
            .map_err(|_| "Credencial do Claude Code não encontrada.".to_string())
    }
}

fn fetch_claude_usage(token: &str) -> Result<String, String> {
    // O token vai por stdin (config do curl), nunca em argv, onde outros processos poderiam vê-lo.
    let config = format!(
        "url = \"{CLAUDE_USAGE_URL}\"\nheader = \"Authorization: Bearer {token}\"\nheader = \"anthropic-beta: oauth-2025-04-20\"\nheader = \"Accept: application/json\"\nwrite-out = \"\\n%{{http_code}}\"\n"
    );
    let mut child = Command::new("curl")
        .args(["-sS", "--max-time", "10", "-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "curl indisponível neste computador.".to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        stdin
            .write_all(config.as_bytes())
            .map_err(|_| "Falha ao consultar o uso.".to_string())?;
    }
    let output = child
        .wait_with_output()
        .map_err(|_| "Falha ao consultar o uso.".to_string())?;
    let text = String::from_utf8_lossy(&output.stdout).into_owned();
    let (body, status) = text.rsplit_once('\n').unwrap_or(("", ""));
    match status.trim() {
        "200" => Ok(body.to_string()),
        "401" | "403" => {
            Err("A Anthropic recusou a credencial (login expirado ou sem permissão de uso).".into())
        }
        "429" => Err("Muitas consultas de uso; tente de novo em instantes.".into()),
        "" => Err("Sem conexão com a API de uso da Anthropic.".into()),
        code => Err(format!("A API de uso respondeu HTTP {code}.")),
    }
}

fn claude_usage_now() -> Result<AgentUsage, String> {
    let now = Utc::now();
    let credentials = read_claude_credentials()?;
    let token = claude_token_from_credentials(&credentials, now.timestamp_millis())?;
    let body = fetch_claude_usage(&token)?;
    claude_usage_from_body(&body, now.timestamp())
        .ok_or_else(|| "Resposta de uso inesperada.".to_string())
}

/// Saída de `agy usage`. A CLI informa o que RESTA; a interface mostra o que foi usado.
pub(crate) fn antigravity_usage_from_text(text: &str, now: i64) -> Option<AgentUsage> {
    let mut first_group: Option<&str> = None;
    let windows: Vec<UsageWindow> = text
        .lines()
        .filter_map(|line| {
            let mut fields = line.split('\t').map(str::trim);
            let (group, name, remaining) = (fields.next()?, fields.next()?, fields.next()?);
            let remaining: f64 = remaining.strip_suffix('%')?.parse().ok()?;
            let (label, minutes) = if name.starts_with("Five Hour") {
                ("5h", 300)
            } else if name.starts_with("Weekly") {
                ("sem", 10080)
            } else {
                return None;
            };
            // Só os demais grupos de modelos levam o nome, para não repetir "5h" sem contexto.
            let label = if *first_group.get_or_insert(group) == group {
                label.to_string()
            } else {
                format!("{label} {}", group.trim_end_matches(" Models"))
            };
            let resets_at = fields
                .next()
                .and_then(|text| chrono::DateTime::parse_from_rfc3339(text).ok())
                .map(|date| date.timestamp());
            Some(UsageWindow {
                label,
                window_minutes: minutes,
                used_percent: (100.0 - remaining).clamp(0.0, 100.0),
                resets_at,
            })
        })
        .collect();
    (!windows.is_empty()).then(|| AgentUsage {
        agent_id: "antigravity".into(),
        windows,
        source: "Comando oficial `agy usage`".into(),
        observed_at: Some(now),
        meters: None,
    })
}

fn antigravity_usage_now() -> Result<Option<AgentUsage>, String> {
    let Some(executable) = resolve_executable_path("agy") else {
        return Ok(None);
    };
    let mut child = Command::new(executable)
        .arg("usage")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Não foi possível executar o agy.".to_string())?;
    let deadline = Instant::now() + Duration::from_secs(20);
    while child
        .try_wait()
        .map_err(|error| error.to_string())?
        .is_none()
    {
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("O agy demorou demais para informar o uso.".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let output = child
        .wait_with_output()
        .map_err(|error| error.to_string())?;
    antigravity_usage_from_text(
        &String::from_utf8_lossy(&output.stdout),
        Utc::now().timestamp(),
    )
    .map(Some)
    .ok_or_else(|| "O agy não informou o uso (entre na conta pelo próprio agy).".to_string())
}

/// `consent`: o usuário autorizou, na IDE, o uso da credencial do Claude Code para esta consulta.
#[tauri::command]
pub(crate) async fn agent_usage(
    agent_id: String,
    consent: bool,
) -> Result<Option<AgentUsage>, AppError> {
    match agent_id.as_str() {
        "codex" => tokio::task::spawn_blocking(|| {
            codex_sessions_root()
                .and_then(|root| codex_usage_from_root(&root, Utc::now().timestamp()))
        })
        .await
        .map_err(|error| AppError::Terminal(error.to_string())),
        "claude" => {
            if !consent {
                return Err(AppError::Permission("consent_required".into()));
            }
            tokio::task::spawn_blocking(claude_usage_now)
                .await
                .map_err(|error| AppError::Terminal(error.to_string()))?
                .map(Some)
                .map_err(AppError::Terminal)
        }
        "antigravity" => tokio::task::spawn_blocking(antigravity_usage_now)
            .await
            .map_err(|error| AppError::Terminal(error.to_string()))?
            .map_err(AppError::Terminal),
        _ => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uso_do_antigravity_converte_restante_em_usado() {
        let text = "Gemini Models\tWeekly Limit Remaining\t97%\t2026-12-13T18:08:48Z\nGemini Models\tFive Hour Limit Remaining\t94%\t2026-12-07T21:19:08Z\nOther Models\tFive Hour Limit Remaining\t50%\t-\n";
        let usage = antigravity_usage_from_text(text, 0).expect("uso");
        let seen: Vec<_> = usage
            .windows
            .iter()
            .map(|window| (window.label.as_str(), window.used_percent))
            .collect();
        assert_eq!(seen, [("sem", 3.0), ("5h", 6.0), ("5h Other", 50.0)]);
        assert!(antigravity_usage_from_text("sem login", 0).is_none());
    }

    const NOW: i64 = 1_793_000_000;
    fn event(ts: &str, primary: f64, reset: i64) -> String {
        format!(
            r#"{{"timestamp":"{ts}","type":"event_msg","payload":{{"type":"token_count","rate_limits":{{"limit_id":"codex","primary":{{"used_percent":{primary},"window_minutes":300,"resets_at":{reset}}},"secondary":{{"used_percent":8.0,"window_minutes":10080,"resets_at":{}}}}}}}}}"#,
            reset + 100_000
        )
    }

    #[test]
    fn usa_o_ultimo_evento_com_janelas_de_5h_e_semanal() {
        let text = format!(
            "{}\n{}\n{{\"x\":1}}\n",
            event("2026-10-26T22:00:00Z", 10.0, NOW + 600),
            event("2026-10-26T22:05:00Z", 17.0, NOW + 1000)
        );
        let usage = codex_usage_from_text(&text, NOW).unwrap();
        assert_eq!(usage.windows.len(), 2);
        assert_eq!(
            (
                usage.windows[0].label.as_str(),
                usage.windows[0].used_percent
            ),
            ("5h", 17.0)
        );
        assert_eq!(usage.windows[0].resets_at, Some(NOW + 1000));
        assert_eq!(usage.windows[1].label, "sem");
        assert!(usage.observed_at.is_some());
    }

    #[test]
    fn janela_que_ja_virou_volta_a_zero() {
        let usage =
            codex_usage_from_text(&event("2026-10-26T22:00:00Z", 55.0, NOW - 10), NOW).unwrap();
        assert_eq!(usage.windows[0].used_percent, 0.0);
        assert_eq!(usage.windows[1].used_percent, 8.0);
    }

    #[test]
    fn sem_rate_limits_ou_linha_cortada_nao_inventa_dados() {
        assert!(codex_usage_from_text("{\"type\":\"event_msg\"}\nlixo", NOW).is_none());
        let cut = format!("ado\":1}}\n{}", event("2026-10-26T22:00:00Z", 3.0, NOW + 5));
        assert_eq!(
            codex_usage_from_text(&cut, NOW).unwrap().windows[0].used_percent,
            3.0
        );
        let other = r#"{"payload":{"rate_limits":{"limit_id":"outro","primary":{"used_percent":1,"window_minutes":300,"resets_at":1}}}}"#;
        assert!(codex_usage_from_text(other, NOW).is_none());
    }

    #[test]
    fn le_so_o_rollout_mais_recente_da_arvore_de_sessoes() {
        let root = std::env::temp_dir().join(format!("cactos-usage-{}", uuid::Uuid::new_v4()));
        let old = root.join("2026/10/25");
        let new = root.join("2026/10/26");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(
            old.join("rollout-a.jsonl"),
            event("2026-10-25T10:00:00Z", 90.0, NOW + 10),
        )
        .unwrap();
        std::fs::write(
            new.join("rollout-b.jsonl"),
            event("2026-10-26T10:00:00Z", 22.0, NOW + 20),
        )
        .unwrap();
        std::fs::write(new.join("outro.txt"), "ignorado").unwrap();
        let usage = codex_usage_from_root(&root, NOW).unwrap();
        assert_eq!(usage.windows[0].used_percent, 22.0);
        assert!(codex_usage_from_root(&root.join("nao-existe"), NOW).is_none());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rotulos_de_janela() {
        assert_eq!(window_label(300), "5h");
        assert_eq!(window_label(10080), "sem");
        assert_eq!(window_label(1440), "1d");
        assert_eq!(window_label(120), "2h");
        assert_eq!(window_label(45), "45min");
    }

    #[test]
    fn token_do_claude_so_se_valido_e_nao_expirado() {
        let ok = r#"{"claudeAiOauth":{"accessToken":"sk-ant-oat01-abc.DEF_123","expiresAt":2000}}"#;
        assert_eq!(
            claude_token_from_credentials(ok, 1000).unwrap(),
            "sk-ant-oat01-abc.DEF_123"
        );
        assert!(claude_token_from_credentials(ok, 3000)
            .unwrap_err()
            .contains("expirou"));
        assert!(claude_token_from_credentials("{}", 0)
            .unwrap_err()
            .contains("OAuth"));
        assert!(claude_token_from_credentials("lixo", 0).is_err());
        let injected = r#"{"claudeAiOauth":{"accessToken":"abc\"\nurl = \"file:///etc/passwd"}}"#;
        assert!(claude_token_from_credentials(injected, 0)
            .unwrap_err()
            .contains("inesperado"));
    }

    #[test]
    fn resposta_de_uso_do_claude_vira_duas_janelas() {
        let body = r#"{"five_hour":{"utilization":6.0,"resets_at":"2026-10-26T23:00:00+00:00"},"seven_day":{"utilization":28.5,"resets_at":"2026-11-01T10:00:00+00:00"},"seven_day_opus":null}"#;
        let now = chrono::DateTime::parse_from_rfc3339("2026-10-26T20:00:00+00:00")
            .unwrap()
            .timestamp();
        let usage = claude_usage_from_body(body, now).unwrap();
        assert_eq!(usage.windows.len(), 2);
        assert_eq!(
            (
                usage.windows[0].label.as_str(),
                usage.windows[0].used_percent
            ),
            ("5h", 6.0)
        );
        assert_eq!(usage.windows[1].used_percent, 28.5);
        assert!(usage.windows[0].resets_at.unwrap() > now);
        let past = chrono::DateTime::parse_from_rfc3339("2026-10-27T00:00:00+00:00")
            .unwrap()
            .timestamp();
        assert_eq!(
            claude_usage_from_body(body, past).unwrap().windows[0].used_percent,
            0.0
        );
        assert!(claude_usage_from_body("{}", now).is_none());
        assert!(claude_usage_from_body("lixo", now).is_none());
        assert!(usage.meters.is_none());
    }

    #[test]
    fn tokens_do_codex_so_entram_quando_o_evento_traz_os_numeros() {
        let with_tokens = format!(
            r#"{{"timestamp":"2026-10-26T22:05:00Z","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":10,"cached_input_tokens":4,"output_tokens":3,"total_tokens":17}}}},"rate_limits":{{"limit_id":"codex","primary":{{"used_percent":17.0,"window_minutes":300,"resets_at":{}}}}},"prompt":"nao-copiar-este-texto"}}}}"#,
            NOW + 1000
        );
        let usage = codex_usage_from_text(&with_tokens, NOW).unwrap();
        let meters = usage.meters.clone().unwrap();
        assert_eq!(meters.total_tokens, Some(17));
        assert_eq!(meters.cached_input_tokens, Some(4));
        assert_eq!(meters.scope, "sessao-local");
        let json = serde_json::to_string(&usage).unwrap();
        assert!(!json.contains("nao-copiar-este-texto"));
        assert!(
            codex_usage_from_text(&event("2026-10-26T22:00:00Z", 10.0, NOW + 600), NOW)
                .unwrap()
                .meters
                .is_none()
        );
    }
}
