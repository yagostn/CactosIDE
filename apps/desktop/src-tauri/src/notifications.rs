//! Notificações nativas (Tauri) ligadas aos eventos REAIS do orquestrador (`orch_events`).
//!
//! - Só eventos relevantes viram notificação; eventos internos rotineiros (contexto enviado, memória, worktree…) nunca.
//! - Preferência por Workspace e por tipo; padrão do código quando não há linha.
//! - Não notifica enquanto a janela principal está em foco, exceto pedidos de aprovação.
//! - macOS/Windows/Linux via `tauri-plugin-notification`; no Linux depende de um daemon de notificações da sessão.

use crate::{tenancy, AppError};
use serde::Serialize;
use sqlx::SqlitePool;
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

static APP: OnceLock<AppHandle> = OnceLock::new();

pub fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

/// Tipos configuráveis e se vêm ligados por padrão.
pub const KINDS: [(&str, bool); 5] = [
    ("run_cancelled", true),
    ("run_completed", true),
    ("agent_error", true),
    ("approval_needed", true),
    ("task_blocked", true),
];

/// Evento do orquestrador -> tipo de notificação. `None` = evento interno, nunca notifica.
pub fn kind_for_event(event_kind: &str) -> Option<&'static str> {
    match event_kind {
        "task.done" => Some("run_completed"),
        "task.failed" | "task.start_failed" => Some("agent_error"),
        "task.review" => Some("approval_needed"),
        "conflict.detected" => Some("task_blocked"),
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

/// "Execução concluída" só quando não resta tarefa ativa no projeto (evita uma notificação por tarefa).
async fn project_has_active_tasks(db: &SqlitePool, project_path: &str) -> Result<bool, AppError> {
    let count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM orch_tasks WHERE project_path = ? AND status IN ('pending','planned','running','review')",
    )
    .bind(project_path)
    .fetch_one(db)
    .await?;
    Ok(count > 0)
}

pub fn dispatch(db: SqlitePool, project_path: String, event_kind: String, message: String) {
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
        if let Err(error) = deliver(&app, &db, &project_path, kind, &event_kind, &message).await {
            // Notificações podem estar indisponíveis (permissão negada, sem daemon no Linux): nunca derrubam a orquestração.
            tracing::warn!(%error, kind, "notificação nativa não enviada");
        }
    });
}

async fn deliver(
    app: &AppHandle,
    db: &SqlitePool,
    project_path: &str,
    kind: &str,
    event_kind: &str,
    message: &str,
) -> Result<(), AppError> {
    let tenant = tenancy::project_tenant(db, project_path).await?;
    if !is_enabled(db, &tenant.id, kind).await? {
        return Ok(());
    }
    if kind == "run_completed" && project_has_active_tasks(db, project_path).await? {
        return Ok(());
    }
    let focused = app
        .get_webview_window("main")
        .and_then(|window| window.is_focused().ok())
        .unwrap_or(false);
    if focused && kind != "approval_needed" {
        return Ok(());
    }
    let (title, fallback) = match (kind, event_kind) {
        ("run_completed", _) => (
            "Execução concluída",
            "Todas as tarefas do projeto terminaram.",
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
    app.notification()
        .builder()
        .title(format!("{title} — {} · {project}", tenant.name))
        .body(body)
        .show()
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPref {
    event: String,
    enabled: bool,
}

/// Envia uma notificação de teste e devolve o erro REAL do sistema quando não for possível (permissão, daemon ausente…).
#[tauri::command]
pub(crate) async fn notification_send_test(app: AppHandle) -> Result<(), AppError> {
    app.notification()
        .builder()
        .title("Cactos IDE")
        .body("Notificações nativas funcionando.")
        .show()
        .map_err(|error| {
            AppError::Terminal(format!("o sistema não aceitou a notificação: {error}"))
        })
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
        assert_eq!(kind_for_event("task.done"), Some("run_completed"));
        assert_eq!(kind_for_event("task.failed"), Some("agent_error"));
        assert_eq!(kind_for_event("task.review"), Some("approval_needed"));
        assert_eq!(kind_for_event("conflict.detected"), Some("task_blocked"));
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
    async fn execucao_concluida_espera_nao_haver_tarefa_ativa() {
        let db = db().await;
        let insert = |id: &'static str, status: &'static str| {
            let db = db.clone();
            async move {
                sqlx::query("INSERT INTO orch_tasks (id, project_path, title, status, created_at, updated_at) VALUES (?, '/p', 't', ?, 'x', 'x')")
                    .bind(id).bind(status).execute(&db).await.unwrap();
            }
        };
        insert("a", "done").await;
        insert("b", "running").await;
        assert!(project_has_active_tasks(&db, "/p").await.unwrap());
        sqlx::query("UPDATE orch_tasks SET status='done' WHERE id='b'")
            .execute(&db)
            .await
            .unwrap();
        assert!(!project_has_active_tasks(&db, "/p").await.unwrap());
    }
}
