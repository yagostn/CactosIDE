//! Smart Router: reordena as sugestões de responsável usando o HISTÓRICO REAL de tarefas do Workspace
//! (concluídas x falhas e duração) e respeitando a política do Workspace. Nada de ranking inventado:
//! com menos de `MIN_SAMPLES` execuções o histórico não pesa, e a sugestão diz isso.

use crate::{orch_model::Suggestion, profiles::Profile, AppError};
use chrono::DateTime;
use sqlx::{Row, SqlitePool};
use std::collections::HashMap;

pub const MIN_SAMPLES: u32 = 3;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct History {
    pub done: u32,
    pub failed: u32,
    pub total_ms: i64,
    pub timed: u32,
}

impl History {
    pub fn samples(&self) -> u32 {
        self.done + self.failed
    }
    pub fn success_rate(&self) -> Option<f64> {
        (self.samples() >= MIN_SAMPLES).then(|| self.done as f64 / self.samples() as f64)
    }
    pub fn avg_minutes(&self) -> Option<f64> {
        (self.timed > 0).then(|| self.total_ms as f64 / self.timed as f64 / 60_000.0)
    }
}

/// Histórico por agente apenas dos projetos do MESMO Workspace (nunca mistura organizações).
pub async fn agent_history(
    db: &SqlitePool,
    tenant_id: &str,
) -> Result<HashMap<String, History>, AppError> {
    let rows = sqlx::query(
        "SELECT t.assignee, t.status, t.started_at, t.ended_at FROM orch_tasks t \
         JOIN projects p ON p.path = t.project_path \
         WHERE p.tenant_id = ? AND t.assignee IS NOT NULL AND t.status IN ('done','failed')",
    )
    .bind(tenant_id)
    .fetch_all(db)
    .await?;
    let mut out: HashMap<String, History> = HashMap::new();
    for row in rows {
        let agent: String = row.get("assignee");
        let status: String = row.get("status");
        let entry = out.entry(agent).or_default();
        if status == "done" {
            entry.done += 1;
        } else {
            entry.failed += 1;
        }
        let start: Option<String> = row.get("started_at");
        let end: Option<String> = row.get("ended_at");
        if let (Some(start), Some(end)) = (start, end) {
            if let (Ok(a), Ok(b)) = (
                DateTime::parse_from_rfc3339(&start),
                DateTime::parse_from_rfc3339(&end),
            ) {
                let ms = (b - a).num_milliseconds();
                if ms >= 0 {
                    entry.total_ms += ms;
                    entry.timed += 1;
                }
            }
        }
    }
    Ok(out)
}

/// Aplica política (remove agentes proibidos) e histórico (-3..+3 pontos por taxa de sucesso real).
pub fn rank(
    mut suggestions: Vec<Suggestion>,
    history: &HashMap<String, History>,
    profile: &Profile,
) -> Vec<Suggestion> {
    suggestions.retain(|s| profile.allows_agent(&s.agent_id));
    for suggestion in &mut suggestions {
        match history.get(&suggestion.agent_id) {
            Some(h) if h.success_rate().is_some() => {
                let rate = h.success_rate().unwrap_or(0.0);
                suggestion.score += (rate * 6.0).round() as i64 - 3;
                let time = h
                    .avg_minutes()
                    .map(|m| format!(", tempo médio {m:.1} min"))
                    .unwrap_or_default();
                suggestion.reasons.push(format!(
                    "histórico real: {}/{} concluídas{time}",
                    h.done,
                    h.samples()
                ));
            }
            Some(h) => suggestion.reasons.push(format!(
                "histórico insuficiente ({} execução(ões))",
                h.samples()
            )),
            None => suggestion
                .reasons
                .push("sem histórico neste Workspace".into()),
        }
    }
    suggestions.sort_by(|a, b| b.score.cmp(&a.score).then(a.agent_id.cmp(&b.agent_id)));
    suggestions
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(id: &str, score: i64) -> Suggestion {
        Suggestion {
            agent_id: id.into(),
            score,
            reasons: vec![],
        }
    }

    #[test]
    fn historico_reordena_so_com_amostra_suficiente_e_respeita_a_politica() {
        let mut history = HashMap::new();
        history.insert(
            "claude".to_string(),
            History {
                done: 1,
                failed: 5,
                total_ms: 0,
                timed: 0,
            },
        );
        history.insert(
            "codex".to_string(),
            History {
                done: 5,
                failed: 0,
                total_ms: 600_000,
                timed: 5,
            },
        );
        history.insert(
            "gemini".to_string(),
            History {
                done: 1,
                failed: 0,
                total_ms: 0,
                timed: 0,
            },
        );
        let ranked = rank(
            vec![s("claude", 5), s("codex", 4), s("gemini", 4), s("outro", 9)],
            &history,
            &Profile::default(),
        );
        assert_eq!(ranked[0].agent_id, "outro");
        let codex = ranked.iter().find(|x| x.agent_id == "codex").unwrap();
        assert_eq!(codex.score, 7);
        assert!(codex
            .reasons
            .iter()
            .any(|r| r.contains("5/5") && r.contains("2.0 min")));
        let claude = ranked.iter().find(|x| x.agent_id == "claude").unwrap();
        assert_eq!(claude.score, 5 + 1 - 3);
        let gemini = ranked.iter().find(|x| x.agent_id == "gemini").unwrap();
        assert_eq!(gemini.score, 4, "amostra pequena não altera a nota");
        assert!(gemini.reasons[0].contains("insuficiente"));

        let restricted = Profile {
            allowed_agents: vec!["codex".into()],
            ..Profile::default()
        };
        let only = rank(vec![s("claude", 9), s("codex", 1)], &history, &restricted);
        assert_eq!(only.len(), 1);
        assert_eq!(only[0].agent_id, "codex");
    }

    #[tokio::test]
    async fn historico_vem_so_do_workspace_pedido() {
        use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
        let db = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(SqliteConnectOptions::new().filename(":memory:"))
            .await
            .unwrap();
        sqlx::migrate!().run(&db).await.unwrap();
        for (path, tenant) in [("/a", "personal"), ("/b", "org:x")] {
            sqlx::query("INSERT INTO projects (id,name,path,created_at,updated_at,tenant_id) VALUES (?,?,?,'x','x',?)")
                .bind(path).bind(path).bind(path).bind(tenant).execute(&db).await.unwrap();
        }
        for (i, (path, status)) in [
            ("/a", "done"),
            ("/a", "failed"),
            ("/b", "done"),
            ("/b", "done"),
        ]
        .iter()
        .enumerate()
        {
            sqlx::query("INSERT INTO orch_tasks (id, project_path, title, status, assignee, started_at, ended_at, created_at, updated_at) VALUES (?, ?, 't', ?, 'codex', '2026-01-01T00:00:00Z', '2026-01-01T00:02:00Z', 'x', 'x')")
                .bind(format!("t{i}")).bind(path).bind(status).execute(&db).await.unwrap();
        }
        let personal = agent_history(&db, "personal").await.unwrap();
        assert_eq!((personal["codex"].done, personal["codex"].failed), (1, 1));
        assert_eq!(personal["codex"].avg_minutes(), Some(2.0));
        let org = agent_history(&db, "org:x").await.unwrap();
        assert_eq!((org["codex"].done, org["codex"].failed), (2, 0));
    }
}
