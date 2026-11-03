//! Perfis de orquestração por Workspace com herança de políticas.
//!
//! A política da organização (vinda da API) é um PISO: o perfil local só pode restringir mais, nunca afrouxar.
//! `effective` combina os dois e é usado pelos executores (início de agente, limite de concorrência).

use crate::{tenancy, AppError};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Profile {
    /// Vazio = todos os agentes permitidos.
    pub allowed_agents: Vec<String>,
    pub max_concurrency: Option<usize>,
    pub require_approval_for_sensitive: bool,
    /// Prefixos de diretório onde nenhum agente pode rodar.
    pub restricted_dirs: Vec<String>,
}

impl Default for Profile {
    fn default() -> Self {
        Self {
            allowed_agents: vec![],
            max_concurrency: None,
            require_approval_for_sensitive: true,
            restricted_dirs: vec![],
        }
    }
}

/// Combina piso da organização e perfil local: sempre o mais restritivo.
pub fn effective(org: Option<&Profile>, local: &Profile) -> Profile {
    let Some(org) = org else {
        return local.clone();
    };
    let allowed_agents = match (
        org.allowed_agents.is_empty(),
        local.allowed_agents.is_empty(),
    ) {
        (true, _) => local.allowed_agents.clone(),
        (false, true) => org.allowed_agents.clone(),
        (false, false) => local
            .allowed_agents
            .iter()
            .filter(|agent| org.allowed_agents.contains(agent))
            .cloned()
            .collect(),
    };
    // Interseção vazia entre duas listas não vazias significaria "todos": nesse caso nega todos.
    let allowed_agents = if !org.allowed_agents.is_empty()
        && !local.allowed_agents.is_empty()
        && allowed_agents.is_empty()
    {
        vec!["\u{0}nenhum".to_string()]
    } else {
        allowed_agents
    };
    let max_concurrency = match (org.max_concurrency, local.max_concurrency) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };
    let mut restricted_dirs = org.restricted_dirs.clone();
    for dir in &local.restricted_dirs {
        if !restricted_dirs.contains(dir) {
            restricted_dirs.push(dir.clone());
        }
    }
    Profile {
        allowed_agents,
        max_concurrency,
        require_approval_for_sensitive: org.require_approval_for_sensitive
            || local.require_approval_for_sensitive,
        restricted_dirs,
    }
}

impl Profile {
    pub fn allows_agent(&self, provider: &str) -> bool {
        self.allowed_agents.is_empty() || self.allowed_agents.iter().any(|a| a == provider)
    }

    pub fn allows_dir(&self, path: &str) -> bool {
        let path = std::path::Path::new(path);
        !self.restricted_dirs.iter().any(|dir| path.starts_with(dir))
    }
}

async fn load(db: &SqlitePool, table: &str, tenant_id: &str) -> Result<Option<Profile>, AppError> {
    let sql = format!("SELECT data FROM {table} WHERE tenant_id = ?");
    let data: Option<String> = sqlx::query_scalar(&sql)
        .bind(tenant_id)
        .fetch_optional(db)
        .await?;
    Ok(data.and_then(|d| serde_json::from_str(&d).ok()))
}

/// Perfil efetivo do Workspace dono do projeto (não do ativo): processos de uma organização seguem as regras dela.
pub async fn effective_for_project(
    db: &SqlitePool,
    project_path: &str,
) -> Result<Profile, AppError> {
    let tenant = tenancy::project_tenant(db, project_path).await?;
    let local = load(db, "orchestration_profiles", &tenant.id)
        .await?
        .unwrap_or_default();
    let org = if tenant.kind == "organization" {
        // Organização sem política em cache => padrão seguro (aprovação para ações sensíveis ligada).
        Some(
            load(db, "org_policies", &tenant.id)
                .await?
                .unwrap_or_default(),
        )
    } else {
        None
    };
    Ok(effective(org.as_ref(), &local))
}

/// Gate dos executores: agente permitido e diretório não restrito.
pub async fn require_agent_allowed(
    db: &SqlitePool,
    project_path: &str,
    provider: &str,
) -> Result<Profile, AppError> {
    let profile = effective_for_project(db, project_path).await?;
    if !profile.allows_agent(provider) {
        return Err(AppError::Permission(format!(
            "o agente {provider} não é permitido pela política deste Workspace"
        )));
    }
    if !profile.allows_dir(project_path) {
        return Err(AppError::Permission(
            "o diretório do projeto é restrito pela política deste Workspace".into(),
        ));
    }
    Ok(profile)
}

#[tauri::command]
pub(crate) async fn profile_get(
    tenant_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Profile, AppError> {
    Ok(
        load(&crate::pool(&state)?, "orchestration_profiles", &tenant_id)
            .await?
            .unwrap_or_default(),
    )
}

/// Salva o perfil local. Em organizações exige ADMIN; o piso da organização continua valendo (ver `effective`).
#[tauri::command]
pub(crate) async fn profile_set(
    tenant_id: String,
    profile: Profile,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Profile, AppError> {
    let db = crate::pool(&state)?;
    let tenant = tenancy::list(&db)
        .await?
        .into_iter()
        .find(|t| t.id == tenant_id)
        .ok_or_else(|| AppError::Permission("Workspace indisponível".into()))?;
    let need = if tenant.kind == "organization" { 2 } else { 1 };
    if tenancy::role_rank(&tenant.role).unwrap_or(0) < need {
        return Err(AppError::Permission(
            "papel sem permissão para alterar o perfil".into(),
        ));
    }
    let profile = Profile {
        max_concurrency: profile.max_concurrency.map(|n| n.clamp(1, 16)),
        ..profile
    };
    sqlx::query("INSERT INTO orchestration_profiles (tenant_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
        .bind(&tenant_id).bind(serde_json::to_string(&profile)?).bind(Utc::now().to_rfc3339()).execute(&db).await?;
    Ok(profile)
}

/// Cache local da política da organização buscada na API (o frontend chama após sincronizar).
#[tauri::command]
pub(crate) async fn org_policy_cache(
    remote_org_id: String,
    policy: Profile,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), AppError> {
    let db = crate::pool(&state)?;
    let tenant_id = format!("org:{remote_org_id}");
    let known =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM tenants WHERE id = ? AND available = 1")
            .bind(&tenant_id)
            .fetch_one(&db)
            .await?;
    if known == 0 {
        return Err(AppError::Permission("Workspace indisponível".into()));
    }
    sqlx::query("INSERT INTO org_policies (tenant_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
        .bind(tenant_id).bind(serde_json::to_string(&policy)?).bind(Utc::now().to_rfc3339()).execute(&db).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(agents: &[&str], conc: Option<usize>, dirs: &[&str], approval: bool) -> Profile {
        Profile {
            allowed_agents: agents.iter().map(|s| s.to_string()).collect(),
            max_concurrency: conc,
            require_approval_for_sensitive: approval,
            restricted_dirs: dirs.iter().map(|s| s.to_string()).collect(),
        }
    }

    #[test]
    fn configuracao_local_nao_enfraquece_a_politica_da_organizacao() {
        let org = p(&["claude", "codex"], Some(2), &["/segredos"], true);
        // Local tenta liberar gemini, subir concorrência e desligar a aprovação.
        let local = p(&["claude", "gemini"], Some(8), &[], false);
        let eff = effective(Some(&org), &local);
        assert_eq!(eff.allowed_agents, vec!["claude"]);
        assert_eq!(eff.max_concurrency, Some(2));
        assert!(eff.require_approval_for_sensitive);
        assert_eq!(eff.restricted_dirs, vec!["/segredos"]);
        assert!(!eff.allows_agent("gemini"));
        assert!(!eff.allows_dir("/segredos/app"));
        assert!(eff.allows_dir("/segredosx"));
    }

    #[test]
    fn local_pode_restringir_mais_e_listas_disjuntas_negam_tudo() {
        let org = p(&["claude", "codex"], None, &[], false);
        let local = p(&["codex"], Some(1), &["/x"], true);
        let eff = effective(Some(&org), &local);
        assert_eq!(eff.allowed_agents, vec!["codex"]);
        assert_eq!(eff.max_concurrency, Some(1));
        assert!(eff.require_approval_for_sensitive);
        let disjoint = effective(Some(&org), &p(&["gemini"], None, &[], false));
        assert!(!disjoint.allows_agent("claude") && !disjoint.allows_agent("gemini"));
    }

    #[test]
    fn organizacao_sem_restricao_deixa_o_perfil_local_valer() {
        let eff = effective(
            Some(&Profile::default()),
            &p(&["claude"], Some(3), &[], false),
        );
        assert_eq!(eff.allowed_agents, vec!["claude"]);
        assert_eq!(eff.max_concurrency, Some(3));
    }

    #[tokio::test]
    async fn executores_aplicam_a_politica_do_workspace_do_projeto_inclusive_o_teto_de_concorrencia(
    ) {
        use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
        let db = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(SqliteConnectOptions::new().filename(":memory:"))
            .await
            .unwrap();
        sqlx::migrate!().run(&db).await.unwrap();
        tenancy::sync(
            &db,
            &[tenancy::RemoteWorkspace {
                id: "a".into(),
                kind: "organization".into(),
                name: "A".into(),
                role: "DEVELOPER".into(),
            }],
        )
        .await
        .unwrap();
        for (path, tenant) in [("/org/app", "org:a"), ("/pessoal/app", "personal")] {
            sqlx::query("INSERT INTO projects (id, name, path, created_at, updated_at, tenant_id) VALUES (?, ?, ?, 'x', 'x', ?)")
                .bind(path).bind(path).bind(path).bind(tenant).execute(&db).await.unwrap();
        }
        let policy = p(&["claude"], Some(2), &[], true);
        sqlx::query("INSERT INTO org_policies VALUES ('org:a', ?, 'x')")
            .bind(serde_json::to_string(&policy).unwrap())
            .execute(&db)
            .await
            .unwrap();

        assert!(require_agent_allowed(&db, "/org/app", "claude")
            .await
            .is_ok());
        assert!(require_agent_allowed(&db, "/org/app", "gemini")
            .await
            .is_err());
        // O Pessoal não herda a política da organização.
        assert!(require_agent_allowed(&db, "/pessoal/app", "gemini")
            .await
            .is_ok());

        // Projeto da organização pede 8 simultâneas; o teto da política corta para 2.
        crate::orch_store::set_settings(
            &db,
            "/org/app",
            crate::orch_store::OrchSettings {
                max_concurrent: 8,
                max_per_agent: 4,
                auto_dispatch: false,
                auto_assign: false,
                auto_fallback: false,
            },
        )
        .await
        .unwrap();
        let got = crate::orch_store::get_settings(&db, "/org/app")
            .await
            .unwrap();
        assert_eq!((got.max_concurrent, got.max_per_agent), (2, 2));
    }
}
