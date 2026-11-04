//! Execução única entre Chat, Canvas e Terminal.
//!
//! O Chat continua abrindo a sessão de agente pelo runtime existente. Em vez de criar um segundo motor ou uma
//! segunda sessão, a sessão é ADOTADA como tarefa do orquestrador (`created_by = 'chat'`, `session_id` apontando
//! para `agent_sessions`). A partir daí o `reconcile` existente acompanha estado, cancelamento, erro e
//! notificações, e Canvas/Terminal leem a mesma tarefa.

use sqlx::SqlitePool;

use crate::orch_model::Task;
use crate::orch_store::{add_event, create_task, get_task, now, TaskInput};
use crate::AppError;

pub(crate) const CHAT_ORIGIN: &str = "chat";

fn clip(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        flat
    } else {
        format!("{}…", flat.chars().take(max).collect::<String>())
    }
}

/// Registra (ou reabre) a tarefa que representa uma sessão iniciada no Chat. Idempotente por `session_id`.
pub(crate) async fn adopt_session(
    db: &SqlitePool,
    project_path: &str,
    session_id: &str,
    prompt: &str,
) -> Result<Task, AppError> {
    let session = sqlx::query_as::<_, (String, String, String)>(
        "SELECT agent_id, sandbox, status FROM agent_sessions WHERE id = ? AND project_path = ?",
    )
    .bind(session_id)
    .bind(project_path)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::Permission("sessão não encontrada neste projeto".into()))?;
    let (agent_id, sandbox, _status) = session;

    if let Some(existing) =
        sqlx::query_scalar::<_, String>("SELECT id FROM orch_tasks WHERE session_id = ? LIMIT 1")
            .bind(session_id)
            .fetch_optional(db)
            .await?
    {
        let task = get_task(db, &existing).await?;
        // Nova mensagem na mesma conversa: a tarefa volta a "em execução" (só tarefas nascidas no Chat).
        if task.created_by == CHAT_ORIGIN && task.status != "running" {
            let stamp = now();
            sqlx::query("UPDATE orch_tasks SET status = 'running', ended_at = NULL, error = NULL, started_at = ?, updated_at = ? WHERE id = ?")
                .bind(&stamp)
                .bind(&stamp)
                .bind(&task.id)
                .execute(db)
                .await?;
            add_event(
                db,
                project_path,
                Some(&task.id),
                "task.running",
                CHAT_ORIGIN,
                "Conversa retomada no Chat",
                serde_json::json!({ "from": task.status, "sessionId": session_id }),
            )
            .await?;
            return get_task(db, &task.id).await;
        }
        return Ok(task);
    }

    let title = clip(prompt, 120);
    let title = if title.is_empty() {
        "Conversa do Chat".to_string()
    } else {
        title
    };
    let task = create_task(
        db,
        project_path,
        TaskInput {
            title,
            description: clip(prompt, 4000),
            assignee: Some(agent_id),
            priority: None,
            depends_on: vec![],
            files: vec![],
            criteria: vec![],
            sandbox: Some(sandbox),
            isolation: None,
            model: None,
        },
        "task",
        None,
        CHAT_ORIGIN,
    )
    .await?;
    let stamp = now();
    // Conversa não tem critério manual de aceite: o resultado é a própria resposta.
    sqlx::query("UPDATE orch_tasks SET status = 'running', session_id = ?, criteria = '[]', attempts = 1, started_at = ?, updated_at = ? WHERE id = ?")
        .bind(session_id)
        .bind(&stamp)
        .bind(&stamp)
        .bind(&task.id)
        .execute(db)
        .await?;
    add_event(
        db,
        project_path,
        Some(&task.id),
        "task.running",
        CHAT_ORIGIN,
        "Execução iniciada no Chat",
        serde_json::json!({ "from": "planned", "sessionId": session_id }),
    )
    .await?;
    get_task(db, &task.id).await
}

/// Conclusão de uma tarefa do Chat: vai direto a "concluída" (sem passar por revisão, que geraria notificação de
/// aprovação e uma memória por resposta).
pub(crate) async fn finish_chat_task(
    db: &SqlitePool,
    task: &Task,
    final_message: Option<String>,
) -> Result<(), AppError> {
    let stamp = now();
    let result = final_message
        .filter(|text| !text.trim().is_empty())
        .map(|text| clip(&text, 4000));
    sqlx::query("UPDATE orch_tasks SET status = 'done', result = ?, ended_at = ?, updated_at = ? WHERE id = ? AND status = 'running'")
        .bind(&result)
        .bind(&stamp)
        .bind(&stamp)
        .bind(&task.id)
        .execute(db)
        .await?;
    add_event(
        db,
        &task.project_path,
        Some(&task.id),
        "task.done",
        "supervisor",
        "Resposta do agente concluída",
        serde_json::json!({ "from": "running", "origin": CHAT_ORIGIN }),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orch_store::tests::memory_db;

    const P: &str = "/work/chat";

    async fn session(db: &SqlitePool, id: &str, project: &str) {
        sqlx::query("INSERT INTO agent_sessions (id, agent_id, project_path, cwd, status, sandbox, created_at, started_at) VALUES (?, 'codex', ?, ?, 'running', 'read-only', 't', 't')")
            .bind(id)
            .bind(project)
            .bind(project)
            .execute(db)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn adota_a_sessao_do_chat_como_tarefa_sem_duplicar() {
        let db = memory_db().await;
        session(&db, "s1", P).await;
        let a = adopt_session(&db, P, "s1", "Explique o projeto")
            .await
            .unwrap();
        assert_eq!(a.status, "running");
        assert_eq!(a.session_id.as_deref(), Some("s1"));
        assert_eq!(a.created_by, CHAT_ORIGIN);
        assert_eq!(a.assignee.as_deref(), Some("codex"));
        assert!(a.criteria.is_empty());
        let b = adopt_session(&db, P, "s1", "Explique o projeto")
            .await
            .unwrap();
        assert_eq!(a.id, b.id, "idempotente por sessão");
        let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM orch_tasks")
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(total, 1);
    }

    #[tokio::test]
    async fn recusa_sessao_de_outro_projeto() {
        let db = memory_db().await;
        session(&db, "s1", "/work/outro").await;
        assert!(adopt_session(&db, P, "s1", "oi").await.is_err());
        assert!(adopt_session(&db, P, "inexistente", "oi").await.is_err());
    }

    #[tokio::test]
    async fn conclui_e_reabre_ao_continuar_a_conversa() {
        let db = memory_db().await;
        session(&db, "s1", P).await;
        let task = adopt_session(&db, P, "s1", "oi").await.unwrap();
        finish_chat_task(&db, &task, Some("olá".into()))
            .await
            .unwrap();
        let done = get_task(&db, &task.id).await.unwrap();
        assert_eq!(done.status, "done");
        assert_eq!(done.result.as_deref(), Some("olá"));
        let reopened = adopt_session(&db, P, "s1", "outra pergunta").await.unwrap();
        assert_eq!(reopened.id, task.id);
        assert_eq!(reopened.status, "running");
        assert!(reopened.ended_at.is_none());
    }

    #[tokio::test]
    async fn nao_reabre_tarefa_que_nao_nasceu_no_chat() {
        let db = memory_db().await;
        session(&db, "s2", P).await;
        let created = create_task(
            &db,
            P,
            crate::orch_store::tests::input("do orquestrador"),
            "task",
            None,
            "user",
        )
        .await
        .unwrap();
        sqlx::query("UPDATE orch_tasks SET status = 'done', session_id = 's2' WHERE id = ?")
            .bind(&created.id)
            .execute(&db)
            .await
            .unwrap();
        let again = adopt_session(&db, P, "s2", "oi").await.unwrap();
        assert_eq!(again.status, "done");
    }
}
