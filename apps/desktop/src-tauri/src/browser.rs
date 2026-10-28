//! Navegador do Canvas: validação de URL, sonda de incorporação e janelas de WebView reais com perfil de armazenamento.
//!
//! Páginas externas NUNCA recebem acesso ao IPC do app: as janelas criadas aqui têm rótulo `browser-*`
//! e a capability padrão só cobre a janela `main`. O armazenamento (cookies, localStorage) é separado por
//! perfil: `isolated` (um por painel), `workspace` (um por canvas) ou `global` (um para todos os navegadores).

use super::*;
use tauri::webview::WebviewBuilder;
use tauri::{LogicalPosition, LogicalSize, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const PROBE_TIMEOUT_SECS: &str = "8";

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserProbe {
    pub final_url: String,
    pub status: Option<u16>,
    /// `true` só quando as respostas não proíbem ser exibidas em um iframe.
    pub embeddable: bool,
    pub reason: Option<String>,
}

fn is_loopback_or_local(host: &str) -> bool {
    let host = host
        .trim_matches(|c| c == '[' || c == ']')
        .to_ascii_lowercase();
    host == "localhost"
        || host.ends_with(".localhost")
        || host == "127.0.0.1"
        || host == "::1"
        || host.ends_with(".local")
}

/// Aceita só http/https. http apenas para loopback/`.local` (servidores de desenvolvimento); credenciais na URL são recusadas.
pub(crate) fn validate_browser_url(raw: &str) -> Result<Url, AppError> {
    let trimmed = raw.trim();
    if trimmed.len() > 2048
        || trimmed.chars().any(char::is_control)
        || raw.trim_matches(' ').chars().any(char::is_control)
    {
        return Err(AppError::Permission("URL inválida.".into()));
    }
    let url = Url::parse(trimmed).map_err(|_| {
        AppError::Permission(
            "URL inválida. Use um endereço completo, como https://exemplo.com.".into(),
        )
    })?;
    let host = url
        .host_str()
        .ok_or_else(|| AppError::Permission("A URL precisa de um host.".into()))?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::Permission(
            "URLs com usuário e senha embutidos não são permitidas.".into(),
        ));
    }
    match url.scheme() {
        "https" => Ok(url),
        "http" if is_loopback_or_local(host) => Ok(url),
        "http" => Err(AppError::Permission(
            "http só é permitido para localhost; use https.".into(),
        )),
        other => Err(AppError::Permission(format!(
            "O esquema “{other}:” não é permitido (somente https, ou http em localhost)."
        ))),
    }
}

fn header_values<'a>(block: &'a str, name: &str) -> Vec<&'a str> {
    block
        .lines()
        .filter_map(|line| line.split_once(':'))
        .filter(|(key, _)| key.trim().eq_ignore_ascii_case(name))
        .map(|(_, value)| value.trim())
        .collect()
}

/// Última resposta (após redirecionamentos) de uma saída `curl -D -`.
pub(crate) fn last_response_block(headers: &str) -> &str {
    headers
        .split("\r\n\r\n")
        .map(str::trim)
        .filter(|block| block.starts_with("HTTP/"))
        .last()
        .unwrap_or("")
}

/// Decide se a página pode ser exibida em iframe a partir de X-Frame-Options e CSP `frame-ancestors`.
pub(crate) fn embeddability(block: &str) -> (bool, Option<String>) {
    for value in header_values(block, "x-frame-options") {
        let lowered = value.to_ascii_lowercase();
        if lowered.contains("deny")
            || lowered.contains("sameorigin")
            || lowered.contains("allow-from")
        {
            return (
                false,
                Some(format!(
                    "O site proíbe ser incorporado (X-Frame-Options: {value})."
                )),
            );
        }
    }
    for policy in header_values(block, "content-security-policy") {
        for directive in policy.split(';') {
            let directive = directive.trim();
            if let Some(sources) = directive.strip_prefix("frame-ancestors") {
                let sources = sources.trim().to_ascii_lowercase();
                let open = sources
                    .split_whitespace()
                    .any(|source| source == "*" || source == "https:" || source == "http:");
                if !open {
                    return (false, Some("O site proíbe ser incorporado (Content-Security-Policy: frame-ancestors).".into()));
                }
            }
        }
    }
    (true, None)
}

fn parse_status(block: &str) -> Option<u16> {
    block
        .lines()
        .next()?
        .split_whitespace()
        .nth(1)?
        .parse()
        .ok()
}

/// Verifica, sem abrir a página, se ela aceita ser exibida em iframe. Usa o `curl` do sistema com tempo e tamanho limitados.
#[tauri::command]
pub(crate) async fn browser_probe(url: String) -> Result<BrowserProbe, AppError> {
    let target = validate_browser_url(&url)?;
    tokio::task::spawn_blocking(move || {
        let mut command = Command::new("curl");
        command
            .args([
                "-sS",
                "-L",
                "--max-redirs",
                "5",
                "--max-time",
                PROBE_TIMEOUT_SECS,
                "--proto",
                "=http,https",
                "--proto-redir",
                "=http,https",
                "-r",
                "0-1023",
                "-o",
                "/dev/null",
                "-D",
                "-",
                "-w",
                "\n%{url_effective}",
            ])
            .arg(target.as_str());
        #[cfg(windows)]
        let mut command = {
            let mut windows = Command::new("curl");
            windows
                .args([
                    "-sS",
                    "-L",
                    "--max-redirs",
                    "5",
                    "--max-time",
                    PROBE_TIMEOUT_SECS,
                    "--proto",
                    "=http,https",
                    "--proto-redir",
                    "=http,https",
                    "-r",
                    "0-1023",
                    "-o",
                    "NUL",
                    "-D",
                    "-",
                    "-w",
                    "\n%{url_effective}",
                ])
                .arg(target.as_str());
            windows
        };
        let output =
            run_command_output(&mut command, Duration::from_secs(12)).map_err(|error| {
                AppError::Permission(format!("Não foi possível consultar o site: {error}"))
            })?;
        if !output.status.success() {
            let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(AppError::Permission(if detail.is_empty() {
                "O site não respondeu.".into()
            } else {
                format!("O site não respondeu: {detail}")
            }));
        }
        let text = String::from_utf8_lossy(&output.stdout)
            .replace("\r\n", "\n")
            .replace('\n', "\r\n");
        let (headers, final_url) = match text.rsplit_once("\r\n") {
            Some((headers, last)) => (headers.to_string(), last.trim().to_string()),
            None => (text.clone(), target.to_string()),
        };
        let block = last_response_block(&format!("{headers}\r\n\r\n")).to_string();
        let (embeddable, reason) = embeddability(&block);
        Ok(BrowserProbe {
            final_url: if final_url.is_empty() {
                target.to_string()
            } else {
                final_url
            },
            status: parse_status(&block),
            embeddable,
            reason,
        })
    })
    .await
    .map_err(|error| AppError::Terminal(error.to_string()))?
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum StorageProfile {
    Isolated,
    Workspace,
    Global,
}

fn sanitize_label(raw: &str) -> Result<String, AppError> {
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(64)
        .collect();
    if clean.is_empty() {
        return Err(AppError::Permission(
            "Identificador de navegador inválido.".into(),
        ));
    }
    Ok(format!("browser-{clean}"))
}

/// Chave estável do perfil: mesmo painel/canvas ⇒ mesmo armazenamento; perfis diferentes nunca se misturam.
pub(crate) fn profile_key(profile: StorageProfile, node_id: &str, workspace_id: &str) -> String {
    match profile {
        StorageProfile::Isolated => format!("isolated:{node_id}"),
        StorageProfile::Workspace => format!("workspace:{workspace_id}"),
        StorageProfile::Global => "global".to_string(),
    }
}

pub(crate) fn profile_identifier(key: &str) -> [u8; 16] {
    *Uuid::new_v5(
        &Uuid::NAMESPACE_URL,
        format!("cactos-ide-browser:{key}").as_bytes(),
    )
    .as_bytes()
}

fn navigation_allowed(url: &Url) -> bool {
    match url.scheme() {
        "https" => true,
        "http" => url.host_str().is_some_and(is_loopback_or_local),
        "about" => url.as_str() == "about:blank",
        _ => false,
    }
}

/// Abre (ou foca) uma janela de WebView real com o perfil de armazenamento escolhido.
#[tauri::command]
pub(crate) async fn open_browser_window(
    app: AppHandle,
    node_id: String,
    workspace_id: String,
    title: String,
    url: String,
    profile: StorageProfile,
) -> Result<String, AppError> {
    let target = validate_browser_url(&url)?;
    let label = sanitize_label(&node_id)?;
    if let Some(existing) = app.get_webview_window(&label) {
        existing
            .navigate(target)
            .map_err(|error| AppError::Terminal(error.to_string()))?;
        let _ = existing.set_focus();
        return Ok(label);
    }
    let key = profile_key(profile, &node_id, &workspace_id);
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(target))
        .title(if title.trim().is_empty() {
            "Navegador".to_string()
        } else {
            title.chars().take(80).collect()
        })
        .inner_size(1100.0, 780.0)
        .on_navigation(navigation_allowed);
    #[cfg(target_os = "macos")]
    {
        builder = builder.data_store_identifier(profile_identifier(&key));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let base = app
            .path()
            .app_data_dir()
            .map_err(|error| AppError::InvalidProjectPath(error.to_string()))?;
        let directory = base.join("browser-profiles").join(
            profile_identifier(&key)
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>(),
        );
        std::fs::create_dir_all(&directory)?;
        builder = builder.data_directory(directory);
    }
    let window = builder.build().map_err(|error| {
        AppError::Terminal(format!(
            "não foi possível abrir a janela do navegador: {error}"
        ))
    })?;
    let notifier = app.clone();
    let closed_label = label.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = notifier.emit("browser-window-closed", closed_label.clone());
        }
    });
    Ok(label)
}

/// Navegação do navegador do painel: voltar, avançar, recarregar ou ir para outra URL validada.
#[tauri::command]
pub(crate) async fn browser_window_action(
    app: AppHandle,
    node_id: String,
    action: String,
    url: Option<String>,
) -> Result<(), AppError> {
    let window = app
        .get_webview(&embed_label(&node_id)?)
        .or_else(|| {
            sanitize_label(&node_id)
                .ok()
                .and_then(|l| app.get_webview(&l))
        })
        .ok_or_else(|| AppError::Permission("O navegador não está aberto.".into()))?;
    match action.as_str() {
        "back" => window.eval("history.back()"),
        "forward" => window.eval("history.forward()"),
        "reload" => window.eval("location.reload()"),
        "navigate" => window.navigate(validate_browser_url(&url.unwrap_or_default())?),
        "focus" => window.set_focus(),
        _ => {
            return Err(AppError::Permission(
                "Ação de navegador desconhecida.".into(),
            ))
        }
    }
    .map_err(|error| AppError::Terminal(error.to_string()))
}

#[tauri::command]
pub(crate) async fn close_browser_window(app: AppHandle, node_id: String) -> Result<(), AppError> {
    if let Some(embedded) = app.get_webview(&embed_label(&node_id)?) {
        let _ = embedded.close();
    }
    let label = sanitize_label(&node_id)?;
    if let Some(window) = app.get_webview_window(&label) {
        window
            .destroy()
            .map_err(|error| AppError::Terminal(error.to_string()))?;
    }
    Ok(())
}

/// Zoom atual de cada WebView embutido; reaplicado quando a página termina de carregar (o WebKit o perde ao navegar).
static EMBED_ZOOM: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, f64>>> =
    std::sync::LazyLock::new(Default::default);

fn clamp_zoom(zoom: f64) -> f64 {
    if zoom.is_finite() {
        zoom.clamp(0.05, 5.0)
    } else {
        1.0
    }
}

fn remember_zoom(label: &str, zoom: f64) {
    if let Ok(mut map) = EMBED_ZOOM.lock() {
        map.insert(label.to_string(), zoom);
    }
}

fn embed_label(raw: &str) -> Result<String, AppError> {
    Ok(sanitize_label(raw)?.replacen("browser-", "browser-embed-", 1))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbedBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub zoom: f64,
    pub visible: bool,
}

/// Cria/posiciona/mostra/oculta o WebView embutido no painel. Fica sem capability: a página externa não acessa o IPC.
#[tauri::command]
pub(crate) async fn browser_embed_sync(
    app: AppHandle,
    node_id: String,
    workspace_id: String,
    url: String,
    profile: StorageProfile,
    bounds: EmbedBounds,
) -> Result<(), AppError> {
    let label = embed_label(&node_id)?;
    let fail = |error: tauri::Error| AppError::Terminal(error.to_string());
    let usable = bounds.visible && bounds.width >= 40.0 && bounds.height >= 40.0;
    if let Some(webview) = app.get_webview(&label) {
        if !usable {
            return webview.hide().map_err(fail);
        }
        webview
            .set_bounds(tauri::Rect {
                position: LogicalPosition::new(bounds.x, bounds.y).into(),
                size: LogicalSize::new(bounds.width, bounds.height).into(),
            })
            .map_err(fail)?;
        remember_zoom(&label, clamp_zoom(bounds.zoom));
        let _ = webview.set_zoom(clamp_zoom(bounds.zoom));
        return webview.show().map_err(fail);
    }
    if !usable {
        return Ok(());
    }
    let target = validate_browser_url(&url)?;
    let window = app
        .get_window("main")
        .ok_or_else(|| AppError::Permission("Janela principal indisponível.".into()))?;
    let notifier = app.clone();
    let event_label = label.clone();
    let mut builder =
        WebviewBuilder::new(&label, WebviewUrl::External(target)).on_navigation(move |next| {
            let allowed = navigation_allowed(next);
            if allowed {
                let _ = notifier.emit(
                    "browser-navigated",
                    serde_json::json!({ "label": event_label, "url": next.as_str() }),
                );
            }
            allowed
        });
    let key = profile_key(profile, &node_id, &workspace_id);
    #[cfg(target_os = "macos")]
    {
        builder = builder.data_store_identifier(profile_identifier(&key));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let base = app
            .path()
            .app_data_dir()
            .map_err(|error| AppError::InvalidProjectPath(error.to_string()))?;
        let directory = base.join("browser-profiles").join(
            profile_identifier(&key)
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>(),
        );
        std::fs::create_dir_all(&directory)?;
        builder = builder.data_directory(directory);
    }
    let webview = window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(fail)?;
    remember_zoom(&label, clamp_zoom(bounds.zoom));
    let _ = webview.set_zoom(clamp_zoom(bounds.zoom));
    Ok(())
}

#[tauri::command]
pub(crate) async fn browser_window_exists(
    app: AppHandle,
    node_id: String,
) -> Result<bool, AppError> {
    Ok(app.get_webview_window(&sanitize_label(&node_id)?).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valida_esquemas_credenciais_e_http_somente_local() {
        assert!(validate_browser_url("https://exemplo.com/a?b=1").is_ok());
        assert!(validate_browser_url("http://localhost:3000").is_ok());
        assert!(validate_browser_url("http://127.0.0.1:8080/x").is_ok());
        assert!(validate_browser_url("http://meu-app.local").is_ok());
        for bad in [
            "http://exemplo.com",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,<b>x",
            "ftp://x.com",
            "https://user:senha@x.com",
            "",
            "exemplo.com",
            "https://",
            "vbscript:x",
            "https://a.com/\n",
        ] {
            assert!(
                validate_browser_url(bad).is_err(),
                "deveria recusar {bad:?}"
            );
        }
        assert!(validate_browser_url(&format!("https://x.com/{}", "a".repeat(3000))).is_err());
    }

    #[test]
    fn decide_incorporacao_por_xfo_e_csp() {
        let open = "HTTP/2 200\r\ncontent-type: text/html";
        assert_eq!(embeddability(open), (true, None));
        assert!(!embeddability("HTTP/2 200\r\nX-Frame-Options: DENY").0);
        assert!(!embeddability("HTTP/1.1 200 OK\r\nx-frame-options: SAMEORIGIN").0);
        assert!(
            !embeddability(
                "HTTP/2 200\r\ncontent-security-policy: default-src 'self'; frame-ancestors 'none'"
            )
            .0
        );
        assert!(
            !embeddability(
                "HTTP/2 200\r\nContent-Security-Policy: frame-ancestors 'self' https://a.com"
            )
            .0
        );
        assert!(embeddability("HTTP/2 200\r\nContent-Security-Policy: frame-ancestors *").0);
        assert!(embeddability("HTTP/2 200\r\nContent-Security-Policy: default-src 'self'").0);
    }

    #[test]
    fn usa_a_ultima_resposta_apos_redirecionamentos() {
        let raw = "HTTP/1.1 301 Moved\r\nlocation: https://b.com\r\n\r\nHTTP/2 200\r\nx-frame-options: DENY\r\n\r\n";
        let block = last_response_block(raw);
        assert_eq!(parse_status(block), Some(200));
        assert!(!embeddability(block).0);
    }

    #[test]
    fn perfis_de_armazenamento_nunca_se_misturam() {
        let a = profile_identifier(&profile_key(StorageProfile::Isolated, "n1", "w1"));
        let b = profile_identifier(&profile_key(StorageProfile::Isolated, "n2", "w1"));
        let w1 = profile_identifier(&profile_key(StorageProfile::Workspace, "n1", "w1"));
        let w1b = profile_identifier(&profile_key(StorageProfile::Workspace, "n9", "w1"));
        let w2 = profile_identifier(&profile_key(StorageProfile::Workspace, "n1", "w2"));
        let g1 = profile_identifier(&profile_key(StorageProfile::Global, "n1", "w1"));
        let g2 = profile_identifier(&profile_key(StorageProfile::Global, "n2", "w2"));
        assert_ne!(a, b, "isolado: um perfil por painel");
        assert_eq!(w1, w1b, "workspace: painéis do mesmo canvas compartilham");
        assert_ne!(w1, w2, "workspaces diferentes não compartilham");
        assert_eq!(g1, g2, "global: todos compartilham");
        assert_ne!(a, w1);
        assert_ne!(w1, g1);
    }

    #[test]
    fn rotulos_de_janela_sao_saneados() {
        assert_eq!(
            sanitize_label("panel-abc_123/../x").unwrap(),
            "browser-panel-abc123x"
        );
        assert!(sanitize_label("///").is_err());
        assert!(navigation_allowed(&Url::parse("https://a.com").unwrap()));
        assert!(!navigation_allowed(
            &Url::parse("file:///etc/passwd").unwrap()
        ));
        assert!(!navigation_allowed(
            &Url::parse("http://exemplo.com").unwrap()
        ));
    }
}
