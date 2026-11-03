//! Ponte de automação de QA — SOMENTE builds de debug (`debug_assertions`) e SOMENTE com `CACTOS_QA=1`.
//!
//! O que faz: abre um servidor HTTP em 127.0.0.1 (porta e token vindos do ambiente) que recebe um trecho de JavaScript,
//! executa-o na webview da própria Cactos IDE e devolve o resultado. O JS roda como a própria interface: tudo o que ele faz
//! passa pelos MESMOS comandos Tauri e pelas MESMAS verificações de permissão da produção (nada aqui as contorna).
//!
//! Em builds de release o servidor nem é compilado e `qa_report` fica inerte. Nunca aponte isto para um app de uso pessoal:
//! use sempre um identificador de app isolado (`--config '{"identifier":"dev.cactoside.qa.x"}'`).

use crate::AppError;

#[cfg(debug_assertions)]
mod bridge {
    use std::collections::HashMap;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::{Arc, Condvar, Mutex, OnceLock};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};

    type Slot = Arc<(Mutex<HashMap<String, (bool, String)>>, Condvar)>;
    pub(super) static RESULTS: OnceLock<Slot> = OnceLock::new();

    pub fn enabled() -> Option<(u16, String)> {
        if std::env::var("CACTOS_QA").ok().as_deref() != Some("1") {
            return None;
        }
        let port = std::env::var("CACTOS_QA_PORT").ok()?.parse().ok()?;
        let token = std::env::var("CACTOS_QA_TOKEN")
            .ok()
            .filter(|t| t.len() >= 16)?;
        Some((port, token))
    }

    pub fn start(app: &AppHandle) {
        let Some((port, token)) = enabled() else {
            return;
        };
        let Ok(listener) = TcpListener::bind(("127.0.0.1", port)) else {
            tracing::warn!(port, "ponte de QA: porta indisponível");
            return;
        };
        let slot: Slot = Arc::new((Mutex::new(HashMap::new()), Condvar::new()));
        let _ = RESULTS.set(slot.clone());
        tracing::warn!(
            port,
            "PONTE DE QA ATIVA (build de debug, CACTOS_QA=1): não use com dados pessoais"
        );
        let app = app.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (app, token, slot) = (app.clone(), token.clone(), slot.clone());
                std::thread::spawn(move || {
                    let _ = handle(stream, &app, &token, &slot);
                });
            }
        });
    }

    fn handle(
        mut stream: TcpStream,
        app: &AppHandle,
        token: &str,
        slot: &Slot,
    ) -> std::io::Result<()> {
        stream.set_read_timeout(Some(Duration::from_secs(10)))?;
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        let head_end = loop {
            let n = stream.read(&mut chunk)?;
            if n == 0 {
                return Ok(());
            }
            buf.extend_from_slice(&chunk[..n]);
            if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break i + 4;
            }
            if buf.len() > 64 * 1024 {
                return Ok(());
            }
        };
        let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
        let header = |name: &str| {
            head.lines().find_map(|l| {
                l.to_ascii_lowercase()
                    .strip_prefix(&format!("{name}:"))
                    .map(|v| v.trim().to_string())
            })
        };
        let reply = |stream: &mut TcpStream, status: &str, body: &str| {
            let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        };
        if header("x-qa-token").as_deref() != Some(&token.to_ascii_lowercase()) {
            reply(&mut stream, "401 Unauthorized", r#"{"error":"token"}"#);
            return Ok(());
        }
        let length: usize = header("content-length")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0)
            .min(1024 * 1024);
        while buf.len() < head_end + length {
            let n = stream.read(&mut chunk)?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
        }
        let code = String::from_utf8_lossy(&buf[head_end..]).to_string();
        let id = format!("qa{}", uuid::Uuid::new_v4().simple());
        let Some(window) = app.get_webview_window("main") else {
            reply(
                &mut stream,
                "503 Service Unavailable",
                r#"{"error":"sem janela"}"#,
            );
            return Ok(());
        };
        // A webview oculta/ocluída reporta visibilityState=hidden e o Canvas descarrega os nós: traz a janela de QA à frente.
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let script = format!(
            "(async()=>{{const __id={id:?};const __rep=(ok,v)=>window.__TAURI_INTERNALS__.invoke('qa_report',{{id:__id,ok,value:v}});try{{const __r=await (async()=>{{{code}\n}})();await __rep(true,JSON.stringify(__r===undefined?null:__r))}}catch(e){{await __rep(false,String((e&&e.stack)||e))}}}})()"
        );
        if window.eval(&script).is_err() {
            reply(
                &mut stream,
                "500 Internal Server Error",
                r#"{"error":"eval"}"#,
            );
            return Ok(());
        }
        let deadline = Instant::now() + Duration::from_secs(120);
        let (lock, cv) = &**slot;
        let mut map = lock.lock().unwrap();
        loop {
            if let Some((ok, value)) = map.remove(&id) {
                let body = format!(
                    r#"{{"ok":{ok},"value":{}}}"#,
                    serde_json::to_string(&value).unwrap_or_else(|_| "null".into())
                );
                reply(&mut stream, "200 OK", &body);
                return Ok(());
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                reply(
                    &mut stream,
                    "504 Gateway Timeout",
                    r#"{"error":"tempo esgotado"}"#,
                );
                return Ok(());
            }
            map = cv.wait_timeout(map, left).unwrap().0;
        }
    }

    pub fn report(id: String, ok: bool, value: String) {
        if let Some(slot) = RESULTS.get() {
            let (lock, cv) = &**slot;
            lock.lock().unwrap().insert(id, (ok, value));
            cv.notify_all();
        }
    }
}

pub fn start(app: &tauri::AppHandle) {
    #[cfg(debug_assertions)]
    bridge::start(app);
    #[cfg(not(debug_assertions))]
    let _ = app;
}

/// Recebe o resultado do JS avaliado pela ponte. Em release (ou sem a ponte ativa) recusa sempre.
#[tauri::command]
pub(crate) fn qa_report(id: String, ok: bool, value: String) -> Result<(), AppError> {
    #[cfg(debug_assertions)]
    {
        if bridge::RESULTS.get().is_some() {
            bridge::report(id, ok, value);
            return Ok(());
        }
    }
    let _ = (id, ok, value);
    Err(AppError::Permission("a ponte de QA não está ativa".into()))
}

#[cfg(test)]
mod tests {
    #[test]
    fn ponte_so_liga_com_flag_porta_e_token_fortes() {
        // Sem CACTOS_QA=1 nada é aberto, e o relatório é recusado.
        #[cfg(debug_assertions)]
        {
            std::env::remove_var("CACTOS_QA");
            assert!(super::bridge::enabled().is_none());
        }
        assert!(super::qa_report("x".into(), true, "y".into()).is_err());
    }
}
