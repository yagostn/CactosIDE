//! Notificações nativas (Tauri) e histórico local ligados a eventos reais de agentes e orquestração.
//!
//! - Só eventos relevantes viram notificação; eventos internos rotineiros (contexto enviado, memória, worktree…) nunca.
//! - Preferência por Workspace e por tipo; padrão do código quando não há linha.
//! - Notificações nativas também são entregues com a janela principal em foco.
//! - macOS usa agendamento nativo no Notification Center; Windows/Linux usam `tauri-plugin-notification`.
//!   No Linux depende de um daemon de notificações da sessão.

use crate::{tenancy, AppError};
use serde::Serialize;
use sqlx::SqlitePool;
use std::sync::OnceLock;
#[cfg(target_os = "macos")]
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

static APP: OnceLock<AppHandle> = OnceLock::new();

/// O backend NSUserNotification do notify-rust só envia de forma confiável quando
/// agenda pelo Notification Center; `wait_for_response` bloqueia esperando o loop
/// principal do macOS e o plugin o executa em uma thread de fundo.
fn send_native_notification(
    app: &AppHandle,
    id: Option<i32>,
    title: &str,
    body: &str,
) -> Result<(), AppError> {
    #[cfg(target_os = "macos")]
    {
        let _ = (app, id);
        let delivery_time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| AppError::Terminal(format!("relógio do sistema inválido: {error}")))?
            .as_secs_f64()
            + 1.0;
        notify_rust::Notification::new()
            .summary(title)
            .body(body)
            // NSUserNotification espera o nome constante do som padrão, não "default".
            .sound_name("NSUserNotificationDefaultSoundName")
            .schedule_raw(delivery_time)
            .map(|_| ())
            .map_err(|error| AppError::Terminal(format!("o macOS recusou a notificação: {error}")))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let builder = app.notification().builder();
        let builder = if let Some(id) = id {
            builder.id(id)
        } else {
            builder
        };
        builder
            .title(title)
            .body(body)
            .sound("default")
            .show()
            .map_err(|error| {
                AppError::Terminal(format!("o sistema recusou a notificação: {error}"))
            })
    }
}

/// Traz a janela principal para a frente junto com o aviso nativo.
fn bring_main_window_forward(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn install(app: &AppHandle) {
    // notify-rust usa Terminal como identidade no modo `tauri dev` por padrão.
    // Isso faz o macOS aplicar as permissões do Terminal, e não as do Cactos IDE.
    // Registre o bundle do app antes de qualquer envio (a identidade é global e definida uma vez).
    #[cfg(target_os = "macos")]
    if let Err(error) = notify_rust::set_application("dev.workflowide.desktop") {
        tracing::warn!(%error, "não foi possível associar notificações ao Cactos IDE");
    }

    let _ = APP.set(app.clone());
    let app_for_click = app.clone();
    if let Err(error) = app.notification().on_action(move |action| {
        if action.action_id() != "tap" {
            return;
        }
        let Some(id) = action.notification().map(|notification| notification.id()) else {
            return;
        };
        let app = app_for_click.clone();
        tauri::async_runtime::spawn(async move {
            let Ok(db) = crate::pool(&app.state::<crate::AppState>()) else {
                return;
            };
            let Ok(Some(entry)) = entry_by_id(&db, i64::from(id)).await else {
                return;
            };
            bring_main_window_forward(&app);
            let _ = mark_read(&db, entry.id).await;
            let _ = app.emit("notification-open", &entry);
        });
    }) {
        tracing::warn!(%error, "clique em notificação não registrado");
    }
}

/// Tipos configuráveis e se vêm ligados por padrão.
pub const KINDS: [(&str, bool); 7] = [
    ("agent_completed", true),
    ("terminal_ended", true),
    ("run_cancelled", true),
    ("run_completed", true),
    ("agent_error", true),
    ("approval_needed", true),
    ("task_blocked", true),
];

/// Evento do orquestrador -> tipo de notificação. `None` = evento interno, nunca notifica.
pub fn kind_for_event(event_kind: &str) -> Option<&'static str> {
    match event_kind {
        "task.done" | "chat.completed" => Some("agent_completed"),
        "terminal.exit" => Some("terminal_ended"),
        "task.failed" | "task.start_failed" | "chat.failed" | "terminal.failed" => {
            Some("agent_error")
        }
        "task.review" | "chat.approval" | "terminal.approval" => Some("approval_needed"),
        "conflict.detected" | "task.blocked" => Some("task_blocked"),
        "task.cancelled" | "flow.cancelled" => Some("run_cancelled"),
        "flow.done" => Some("run_completed"),
        "flow.failed" => Some("agent_error"),
        "flow.approval" => Some("approval_needed"),
        _ => None,
    }
}

fn default_enabled(kind: &str) -> bool {
    KINDS
        .iter()
        .find(|(name, _)| *name == kind)
        .map(|(_, on)| *on)
        .unwrap_or(false)
}

pub async fn is_enabled(db: &SqlitePool, tenant_id: &str, kind: &str) -> Result<bool, AppError> {
    let stored = sqlx::query_scalar::<_, i64>(
        "SELECT enabled FROM notification_prefs WHERE tenant_id = ? AND event = ?",
    )
    .bind(tenant_id)
    .bind(kind)
    .fetch_optional(db)
    .await?;
    Ok(stored
        .map(|value| value != 0)
        .unwrap_or_else(|| default_enabled(kind)))
}

pub fn dispatch(
    db: SqlitePool,
    project_path: String,
    source_key: String,
    task_id: Option<String>,
    session_id: Option<String>,
    event_kind: String,
    message: String,
) {
    // Tarefa bloqueada esperando aprovação de escrita (Permission Engine) também pede a decisão do usuário.
    let kind = if event_kind == "task.blocked" && message.contains("aprovação") {
        Some("approval_needed")
    } else {
        kind_for_event(&event_kind)
    };
    let Some(kind) = kind else {
        return;
    };
    let Some(app) = APP.get().cloned() else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        let delivery = Delivery {
            project_path: &project_path,
            source_key: &source_key,
            task_id: task_id.as_deref(),
            session_id: session_id.as_deref(),
            kind,
            event_kind: &event_kind,
            message: &message,
        };
        if let Err(error) = deliver(&app, &db, delivery).await {
            // Notificações podem estar indisponíveis (permissão negada, sem daemon no Linux): nunca derrubam a orquestração.
            tracing::warn!(%error, kind, "notificação nativa não enviada");
        }
    });
}

/// Dados de uma notificação a entregar (agrupados para manter `deliver` enxuta).
struct Delivery<'a> {
    project_path: &'a str,
    source_key: &'a str,
    task_id: Option<&'a str>,
    session_id: Option<&'a str>,
    kind: &'a str,
    event_kind: &'a str,
    message: &'a str,
}

async fn deliver(app: &AppHandle, db: &SqlitePool, delivery: Delivery<'_>) -> Result<(), AppError> {
    let Delivery {
        project_path,
        source_key,
        task_id,
        session_id,
        kind,
        event_kind,
        message,
    } = delivery;
    // Aprovações de agentes em worktree chegam com o caminho do worktree: a notificação pertence ao projeto de origem
    // (Workspace correto e destino do clique).
    let owner = tenancy::owning_project(db, project_path).await?;
    let project_path = owner.as_str();
    let tenant = tenancy::project_tenant(db, project_path).await?;
    if !is_enabled(db, &tenant.id, kind).await? {
        return Ok(());
    }
    let (title, fallback) = match (kind, event_kind) {
        ("agent_completed", _) => ("Agente concluiu a tarefa", "A solicitação foi concluída."),
        ("terminal_ended", _) => (
            "Sessão CLI encerrada",
            "O terminal do agente foi encerrado.",
        ),
        ("run_completed", _) => (
            "Fluxo concluído",
            "Todos os agentes deste fluxo terminaram.",
        ),
        ("agent_error", _) => ("Erro em um agente", "Uma tarefa falhou."),
        ("approval_needed", _) => ("Aprovação necessária", "Uma tarefa aguarda revisão."),
        ("run_cancelled", _) => ("Execução cancelada", "Uma tarefa foi cancelada."),
        _ => ("Tarefa bloqueada", "Foi detectado um conflito."),
    };
    let project = std::path::Path::new(project_path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let body: String = if message.trim().is_empty() {
        fallback.into()
    } else {
        message.chars().take(180).collect()
    };
    let agent: Option<String> = if let Some(task) = task_id {
        sqlx::query_scalar("SELECT assignee FROM orch_tasks WHERE id = ?")
            .bind(task)
            .fetch_optional(db)
            .await?
            .flatten()
    } else if let Some(session) = session_id {
        if event_kind.starts_with("terminal.") {
            sqlx::query_scalar("SELECT agent_id FROM terminals WHERE id = ?")
                .bind(session)
                .fetch_optional(db)
                .await?
                .flatten()
        } else {
            sqlx::query_scalar("SELECT agent_id FROM agent_sessions WHERE id = ?")
                .bind(session)
                .fetch_optional(db)
                .await?
                .flatten()
        }
    } else {
        None
    };
    let title = format!("{title} — {} · {project}", tenant.name);
    let result = sqlx::query("INSERT OR IGNORE INTO notification_entries (source_key, tenant_id, project_path, task_id, session_id, agent, kind, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(source_key).bind(&tenant.id).bind(project_path).bind(task_id).bind(session_id).bind(&agent)
        .bind(kind).bind(&title).bind(&body).bind(chrono::Utc::now().to_rfc3339()).execute(db).await?;
    if result.rows_affected() == 0 {
        return Ok(());
    }
    let id = result.last_insert_rowid();
    let _ = app.emit("notification-created", id);
    let Ok(native_id) = i32::try_from(id) else {
        return Ok(());
    };
    send_native_notification(app, Some(native_id), &title, &body)?;
    Ok(())
}

/** Somente PTYs explicitamente vinculados a um agente; shells comuns nunca geram aviso. */
pub async fn terminal_exited(
    db: &SqlitePool,
    session_id: &str,
    code: Option<u32>,
) -> Result<(), AppError> {
    let row = sqlx::query_as::<_, (String, Option<String>, String)>(
        "SELECT project_path, agent_id, status FROM terminals WHERE id = ?",
    )
    .bind(session_id)
    .fetch_optional(db)
    .await?;
    let Some((project_path, agent, status)) = row else {
        return Ok(());
    };
    let Some((event_kind, message)) = terminal_exit_event(&status, agent.as_deref(), code) else {
        return Ok(());
    };
    dispatch(
        db.clone(),
        project_path,
        format!("terminal-exit:{session_id}"),
        None,
        Some(session_id.to_string()),
        event_kind.into(),
        message,
    );
    Ok(())
}

#[tauri::command]
pub(crate) async fn notification_terminal_attention(
    session_id: String,
    request_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), AppError> {
    if request_id.len() != 36
        || !request_id
            .chars()
            .all(|ch| ch.is_ascii_hexdigit() || ch == '-')
    {
        return Err(AppError::Permission(
            "identificador de aviso inválido".into(),
        ));
    }
    let db = crate::pool(&state)?;
    let row = sqlx::query_as::<_, (String, Option<String>, String)>(
        "SELECT project_path, agent_id, status FROM terminals WHERE id = ?",
    )
    .bind(&session_id)
    .fetch_optional(&db)
    .await?;
    let Some((project_path, Some(agent), status)) = row else {
        return Ok(());
    };
    if status != "running" {
        return Ok(());
    }
    tenancy::require_project_access(&db, &project_path, "VIEWER").await?;
    dispatch(
        db,
        project_path,
        format!("terminal-prompt:{session_id}:{request_id}"),
        None,
        Some(session_id),
        "terminal.approval".into(),
        format!("{agent} aguarda sua confirmação no terminal."),
    );
    Ok(())
}

fn terminal_exit_event(
    status: &str,
    agent: Option<&str>,
    code: Option<u32>,
) -> Option<(&'static str, String)> {
    let agent = agent.filter(|_| status == "exited")?;
    Some(if code.is_some_and(|value| value != 0) {
        (
            "terminal.failed",
            format!("A sessão CLI de {agent} terminou com erro."),
        )
    } else {
        (
            "terminal.exit",
            format!("A sessão CLI de {agent} terminou."),
        )
    })
}

#[derive(Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct NotificationEntry {
    id: i64,
    source_key: String,
    tenant_id: String,
    project_path: String,
    task_id: Option<String>,
    session_id: Option<String>,
    agent: Option<String>,
    kind: String,
    title: String,
    body: String,
    created_at: String,
    read_at: Option<String>,
}

async fn entry_by_id(db: &SqlitePool, id: i64) -> Result<Option<NotificationEntry>, AppError> {
    Ok(sqlx::query_as("SELECT id, source_key, tenant_id, project_path, task_id, session_id, agent, kind, title, body, created_at, read_at FROM notification_entries WHERE id = ?")
        .bind(id).fetch_optional(db).await?)
}

async fn mark_read(db: &SqlitePool, id: i64) -> Result<(), AppError> {
    sqlx::query("UPDATE notification_entries SET read_at = COALESCE(read_at, ?) WHERE id = ?")
        .bind(chrono::Utc::now().to_rfc3339())
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn notification_entries_list(
    tenant_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<NotificationEntry>, AppError> {
    let db = crate::pool(&state)?;
    Ok(sqlx::query_as("SELECT id, source_key, tenant_id, project_path, task_id, session_id, agent, kind, title, body, created_at, read_at FROM notification_entries WHERE tenant_id = ? ORDER BY id DESC LIMIT 200")
        .bind(tenant_id).fetch_all(&db).await?)
}

#[tauri::command]
pub(crate) async fn notification_entry_mark_read(
    id: i64,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), AppError> {
    let db = crate::pool(&state)?;
    mark_read(&db, id).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPref {
    event: String,
    enabled: bool,
}

/// Envia um teste pelo mesmo caminho nativo dos eventos reais.
#[tauri::command]
pub(crate) async fn notification_send_test(app: AppHandle) -> Result<(), AppError> {
    send_native_notification(
        &app,
        None,
        "Cactos IDE",
        "Este é um teste das notificações do computador.",
    )?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn notification_prefs_get(
    tenant_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<NotificationPref>, AppError> {
    let db = crate::pool(&state)?;
    let mut out = Vec::new();
    for (event, _) in KINDS {
        out.push(NotificationPref {
            event: event.into(),
            enabled: is_enabled(&db, &tenant_id, event).await?,
        });
    }
    Ok(out)
}

#[tauri::command]
pub(crate) async fn notification_pref_set(
    tenant_id: String,
    event: String,
    enabled: bool,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), AppError> {
    if !KINDS.iter().any(|(name, _)| *name == event) {
        return Err(AppError::Permission(
            "tipo de notificação desconhecido".into(),
        ));
    }
    let db = crate::pool(&state)?;
    sqlx::query("INSERT INTO notification_prefs (tenant_id, event, enabled) VALUES (?, ?, ?) ON CONFLICT(tenant_id, event) DO UPDATE SET enabled = excluded.enabled")
        .bind(tenant_id).bind(event).bind(enabled as i64).execute(&db).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    async fn db() -> SqlitePool {
        let db = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(SqliteConnectOptions::new().filename(":memory:"))
            .await
            .unwrap();
        sqlx::migrate!().run(&db).await.unwrap();
        db
    }

    #[test]
    fn so_eventos_relevantes_notificam_e_os_internos_nunca() {
        assert_eq!(kind_for_event("task.done"), Some("agent_completed"));
        assert_eq!(kind_for_event("chat.completed"), Some("agent_completed"));
        assert_eq!(kind_for_event("chat.failed"), Some("agent_error"));
        assert_eq!(kind_for_event("chat.approval"), Some("approval_needed"));
        assert_eq!(kind_for_event("terminal.approval"), Some("approval_needed"));
        assert_eq!(kind_for_event("terminal.exit"), Some("terminal_ended"));
        assert_eq!(kind_for_event("terminal.failed"), Some("agent_error"));
        assert_eq!(kind_for_event("task.failed"), Some("agent_error"));
        assert_eq!(kind_for_event("task.review"), Some("approval_needed"));
        assert_eq!(kind_for_event("conflict.detected"), Some("task_blocked"));
        assert_eq!(kind_for_event("task.blocked"), Some("task_blocked"));
        assert_eq!(kind_for_event("task.cancelled"), Some("run_cancelled"));
        for internal in [
            "context.sent",
            "memory.saved",
            "worktree.created",
            "task.running",
            "criterion.met",
            "settings.changed",
        ] {
            assert_eq!(kind_for_event(internal), None, "{internal}");
        }
    }

    #[tokio::test]
    async fn preferencias_sao_por_workspace_e_por_tipo() {
        let db = db().await;
        assert!(is_enabled(&db, "personal", "agent_error").await.unwrap());
        sqlx::query("INSERT INTO notification_prefs VALUES ('org:a','agent_error',0)")
            .execute(&db)
            .await
            .unwrap();
        assert!(!is_enabled(&db, "org:a", "agent_error").await.unwrap());
        assert!(is_enabled(&db, "org:a", "run_completed").await.unwrap());
        assert!(is_enabled(&db, "personal", "agent_error").await.unwrap());
    }

    #[tokio::test]
    async fn historico_persiste_sem_duplicar_e_marca_como_lido() {
        let db = db().await;
        for _ in 0..2 {
            sqlx::query("INSERT OR IGNORE INTO notification_entries (source_key, tenant_id, project_path, kind, title, body, created_at) VALUES ('event-1', 'personal', '/p', 'agent_error', 'Erro', 'Falhou', '2026-11-04T00:00:00Z')")
                .execute(&db).await.unwrap();
        }
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM notification_entries WHERE source_key = 'event-1'",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(count, 1);
        let id: i64 =
            sqlx::query_scalar("SELECT id FROM notification_entries WHERE source_key = 'event-1'")
                .fetch_one(&db)
                .await
                .unwrap();
        assert!(entry_by_id(&db, id)
            .await
            .unwrap()
            .unwrap()
            .read_at
            .is_none());
        mark_read(&db, id).await.unwrap();
        assert!(entry_by_id(&db, id)
            .await
            .unwrap()
            .unwrap()
            .read_at
            .is_some());
    }

    #[test]
    fn fluxo_concluido_independe_de_outras_tarefas_do_projeto() {
        assert_eq!(kind_for_event("flow.done"), Some("run_completed"));
        assert_eq!(kind_for_event("task.done"), Some("agent_completed"));
    }

    #[test]
    fn terminal_comum_ou_encerrado_manualmente_nao_notifica() {
        assert!(terminal_exit_event("exited", None, Some(0)).is_none());
        assert!(terminal_exit_event("terminated", Some("claude"), Some(0)).is_none());
        assert_eq!(
            terminal_exit_event("exited", Some("claude"), Some(0))
                .unwrap()
                .0,
            "terminal.exit"
        );
        assert_eq!(
            terminal_exit_event("exited", Some("claude"), Some(1))
                .unwrap()
                .0,
            "terminal.failed"
        );
    }
}
