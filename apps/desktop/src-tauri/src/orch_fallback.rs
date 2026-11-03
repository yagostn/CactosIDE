//! Fallback automático entre agentes: quando uma tarefa falha, tenta OUTRO agente compatível — somente se for seguro repetir.
//!
//! Regras (cada uma tem teste):
//! - desligado por padrão (`OrchSettings.auto_fallback`);
//! - nunca em tarefa de escrita (o agente pode ter deixado alterações parciais) nem em tarefa marcada como irreversível;
//! - limite de tentativas e nunca volta a um agente já tentado (sem loops);
//! - só agentes instalados, orquestráveis, permitidos pela política do Workspace do projeto, ordenados pelo Smart Router.

use crate::orch_engine::{start_task, AgentRunner, StartOptions};
use crate::orch_model::{suggest_assignee, Candidate, Task};
use crate::orch_store::*;
use crate::{profiles, router, tenancy, AppError};
use sqlx::SqlitePool;
use std::collections::HashMap;

pub const MAX_ATTEMPTS: i64 = 3;

#[derive(Debug, PartialEq)]
pub enum Refusal {
    Disabled,
    Irreversible,
    WritesNeedReview,
    AttemptLimit,
    NoCompatibleAgent,
}

impl Refusal {
    fn text(&self) -> &'static str {
        match self {
            Refusal::Disabled => "fallback desligado",
            Refusal::Irreversible => "ação marcada como irreversível: não é repetida automaticamente",
            Refusal::WritesNeedReview => "tarefa com escrita pode ter deixado alterações parciais: revisão do usuário necessária",
            Refusal::AttemptLimit => "limite de tentativas atingido",
            Refusal::NoCompatibleAgent => "nenhum outro agente compatível e permitido está disponível",
        }
    }
}

/// Decisão pura: pode repetir esta tarefa com outro agente?
pub fn precheck(
    enabled: bool,
    sandbox: &str,
    attempts: i64,
    irreversible: bool,
) -> Result<(), Refusal> {
    if !enabled {
        return Err(Refusal::Disabled);
    }
    if irreversible {
        return Err(Refusal::Irreversible);
    }
    if sandbox != "read-only" {
        return Err(Refusal::WritesNeedReview);
    }
    if attempts >= MAX_ATTEMPTS {
        return Err(Refusal::AttemptLimit);
    }
    Ok(())
}

pub async fn mark_irreversible(
    db: &SqlitePool,
    task_id: &str,
    value: bool,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO orch_task_flags (task_id, irreversible) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET irreversible = excluded.irreversible")
        .bind(task_id).bind(value as i64).execute(db).await?;
    Ok(())
}

async fn flags(db: &SqlitePool, task_id: &str) -> Result<(bool, Vec<String>), AppError> {
    let row: Option<(i64, String)> =
        sqlx::query_as("SELECT irreversible, tried_agents FROM orch_task_flags WHERE task_id = ?")
            .bind(task_id)
            .fetch_optional(db)
            .await?;
    Ok(row
        .map(|(i, t)| (i != 0, serde_json::from_str(&t).unwrap_or_default()))
        .unwrap_or((false, vec![])))
}

/// Tenta o fallback para uma tarefa que acabou de falhar. Devolve `true` se outra sessão foi iniciada.
pub async fn try_fallback<R: AgentRunner>(
    db: &SqlitePool,
    runner: &R,
    task: &Task,
    reason: &str,
) -> Result<bool, AppError> {
    let settings = get_settings(db, &task.project_path).await?;
    let (irreversible, mut tried) = flags(db, &task.id).await?;
    let refuse = |why: Refusal| async move {
        if why != Refusal::Disabled {
            let _ = add_event(
                db,
                &task.project_path,
                Some(&task.id),
                "task.fallback_refused",
                "supervisor",
                &format!("Sem fallback: {}", why.text()),
                serde_json::json!({ "reason": reason }),
            )
            .await;
        }
        Ok::<bool, AppError>(false)
    };
    if let Err(why) = precheck(
        settings.auto_fallback,
        &task.sandbox,
        i64::from(task.attempts),
        irreversible,
    ) {
        return refuse(why).await;
    }
    let Some(failed_agent) = task.assignee.clone() else {
        return refuse(Refusal::NoCompatibleAgent).await;
    };
    if !tried.contains(&failed_agent) {
        tried.push(failed_agent.clone());
    }
    let profile = profiles::effective_for_project(db, &task.project_path).await?;
    let candidates: Vec<Candidate> = runner
        .agents()
        .await
        .into_iter()
        .filter(|a| !tried.contains(&a.id))
        .map(|a| Candidate {
            id: a.id,
            installed: a.installed,
            orchestrable: a.orchestrable,
            can_write: a.capabilities.write,
        })
        .collect();
    let tenant = tenancy::project_tenant(db, &task.project_path).await?;
    let history = router::agent_history(db, &tenant.id).await?;
    let base = suggest_assignee(
        &format!("{} {}", task.title, task.description),
        false,
        &candidates,
        &HashMap::new(),
        &[],
    );
    let Some(next) = router::rank(base, &history, &profile).into_iter().next() else {
        return refuse(Refusal::NoCompatibleAgent).await;
    };
    sqlx::query("INSERT INTO orch_task_flags (task_id, tried_agents) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET tried_agents = excluded.tried_agents")
        .bind(&task.id).bind(serde_json::to_string(&tried)?).execute(db).await?;
    assign_task(db, &task.id, Some(&next.agent_id), "supervisor").await?;
    // Sessão nova no outro agente: nunca retomar a sessão do agente que falhou.
    sqlx::query("UPDATE orch_tasks SET session_id = NULL WHERE id = ?")
        .bind(&task.id)
        .execute(db)
        .await?;
    add_event(
        db,
        &task.project_path,
        Some(&task.id),
        "task.fallback",
        "supervisor",
        &format!("Fallback: {failed_agent} falhou ({reason}); tentando {}", next.agent_id),
        serde_json::json!({ "from": failed_agent, "to": next.agent_id, "attempt": task.attempts + 1, "tried": tried }),
    )
    .await?;
    match start_task(db, runner, &task.id, StartOptions::default(), "supervisor").await {
        Ok(_) => Ok(true),
        Err(error) => {
            add_event(
                db,
                &task.project_path,
                Some(&task.id),
                "task.fallback_refused",
                "supervisor",
                &format!("Fallback não iniciou: {error}"),
                serde_json::json!({}),
            )
            .await?;
            Ok(false)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orch_engine::fake::{Behavior, FakeRunner};
    use crate::orch_engine::reconcile;
    use crate::orch_store::tests::{input, memory_db};
    use crate::orch_store::{OrchSettings, TaskInput};

    fn project() -> String {
        let dir = std::fs::canonicalize(std::env::temp_dir())
            .unwrap()
            .join(format!("cactos-fb-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        for args in [
            vec!["init", "-q", "-b", "main"],
            vec![
                "-c",
                "user.email=a@b",
                "-c",
                "user.name=t",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                "i",
            ],
        ] {
            std::process::Command::new("git")
                .current_dir(&dir)
                .args(args)
                .output()
                .unwrap();
        }
        dir.display().to_string()
    }

    async fn enable(db: &SqlitePool, project: &str, on: bool) {
        let settings = OrchSettings {
            auto_fallback: on,
            ..OrchSettings::default()
        };
        set_settings(db, project, settings).await.unwrap();
    }

    async fn new_task(db: &SqlitePool, p: &str, sandbox: &str, agent: &str) -> Task {
        create_task(
            db,
            p,
            TaskInput {
                assignee: Some(agent.into()),
                sandbox: Some(sandbox.into()),
                ..input("Analisar")
            },
            "task",
            None,
            "user",
        )
        .await
        .unwrap()
    }

    fn failing(runner: &FakeRunner, agents: &[&str]) {
        for agent in agents {
            runner.behave(
                agent,
                Behavior::Fail {
                    after: 1,
                    error: "quebrou".into(),
                },
            );
        }
    }

    async fn events(db: &SqlitePool, task: &str, p: &str, kind: &str) -> usize {
        list_events(db, p, Some(task), 200)
            .await
            .unwrap()
            .iter()
            .filter(|e| e.kind == kind)
            .count()
    }

    #[test]
    fn precheck_recusa_desligado_irreversivel_escrita_e_limite() {
        assert_eq!(
            precheck(false, "read-only", 1, false),
            Err(Refusal::Disabled)
        );
        assert_eq!(
            precheck(true, "read-only", 1, true),
            Err(Refusal::Irreversible)
        );
        assert_eq!(precheck(true, "read-only", 1, false), Ok(()));
        assert_eq!(
            precheck(true, "read-only", 3, false),
            Err(Refusal::AttemptLimit)
        );
        assert_eq!(
            precheck(true, "workspace-write", 1, false),
            Err(Refusal::WritesNeedReview)
        );
    }

    #[tokio::test]
    async fn falha_leva_a_outro_agente_sem_repetir_nenhum_e_respeita_o_limite() {
        let db = memory_db().await;
        let p = project();
        enable(&db, &p, true).await;
        let runner = FakeRunner::new();
        failing(&runner, &["claude", "codex", "gemini", "grok"]);
        let t = new_task(&db, &p, "read-only", "claude").await;
        start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        for _ in 0..6 {
            reconcile(&db, &runner, &p).await.unwrap();
        }
        let started: Vec<String> = runner
            .started()
            .iter()
            .map(|r| r.agent_id.clone())
            .collect();
        assert_eq!(
            started.len() as i64,
            MAX_ATTEMPTS,
            "no máximo {MAX_ATTEMPTS} tentativas: {started:?}"
        );
        let unique: std::collections::HashSet<_> = started.iter().collect();
        assert_eq!(
            unique.len(),
            started.len(),
            "nenhum agente se repete: {started:?}"
        );
        let last = get_task(&db, &t.id).await.unwrap();
        assert_eq!(last.status, "failed");
        assert_eq!(events(&db, &t.id, &p, "task.fallback").await, 2);
        assert_eq!(
            events(&db, &t.id, &p, "task.fallback_refused").await,
            1,
            "o limite fica registrado"
        );
    }

    #[tokio::test]
    async fn fallback_conclui_com_o_segundo_agente_e_respeita_a_politica_do_workspace() {
        let db = memory_db().await;
        let p = project();
        enable(&db, &p, true).await;
        // Política: só claude e grok. Codex e gemini (que estariam à frente na ordenação) são ignorados.
        sqlx::query("INSERT INTO orchestration_profiles (tenant_id, data, updated_at) VALUES ('personal', ?, 'x')")
            .bind(r#"{"allowedAgents":["claude","grok"]}"#).execute(&db).await.unwrap();
        let runner = FakeRunner::new();
        failing(&runner, &["claude"]);
        let t = new_task(&db, &p, "read-only", "claude").await;
        start_task(&db, &runner, &t.id, StartOptions::default(), "user")
            .await
            .unwrap();
        reconcile(&db, &runner, &p).await.unwrap();
        let started: Vec<String> = runner
            .started()
            .iter()
            .map(|r| r.agent_id.clone())
            .collect();
        assert_eq!(started, vec!["claude", "grok"]);
        let after = get_task(&db, &t.id).await.unwrap();
        assert_eq!(
            (after.status.as_str(), after.assignee.as_deref()),
            ("running", Some("grok"))
        );
    }

    #[tokio::test]
    async fn nunca_repete_escrita_nem_acao_irreversivel_nem_com_fallback_desligado() {
        let db = memory_db().await;
        let p = project();
        let runner = FakeRunner::new();
        failing(&runner, &["claude"]);
        for (label, sandbox, on, irreversible) in [
            ("escrita", "workspace-write", true, false),
            ("irreversível", "read-only", true, true),
            ("desligado", "read-only", false, false),
        ] {
            enable(&db, &p, on).await;
            let t = new_task(&db, &p, sandbox, "claude").await;
            if irreversible {
                mark_irreversible(&db, &t.id, true).await.unwrap();
            }
            let before = runner.started().len();
            // Escrita real exige aprovação; aqui só interessa o caminho de falha, então iniciamos como leitura e forçamos o modo.
            sqlx::query("UPDATE orch_tasks SET sandbox = 'read-only' WHERE id = ?")
                .bind(&t.id)
                .execute(&db)
                .await
                .unwrap();
            start_task(&db, &runner, &t.id, StartOptions::default(), "user")
                .await
                .unwrap();
            sqlx::query("UPDATE orch_tasks SET sandbox = ? WHERE id = ?")
                .bind(sandbox)
                .bind(&t.id)
                .execute(&db)
                .await
                .unwrap();
            reconcile(&db, &runner, &p).await.unwrap();
            assert_eq!(
                runner.started().len(),
                before + 1,
                "{label}: só a tentativa original"
            );
            assert_eq!(
                get_task(&db, &t.id).await.unwrap().status,
                "failed",
                "{label}"
            );
        }
    }
}
