//! Workspaces (tenants) no desktop: Pessoal + organizações sincronizadas da API.
//!
//! - O Workspace ativo só decide o que a UI **lista**; processos e agentes em execução não são tocados na troca.
//! - A autorização dos executores usa o tenant **do projeto** (não o ativo): uma tarefa de uma organização
//!   continua com o papel da organização de origem e nunca herda o papel do ambiente para o qual o usuário trocou.
//! - O papel é um cache do que a API informou; a API segue como autoridade (ver docs/architecture/WORKSPACES.md).

use crate::AppError;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

#[cfg(test)]
pub const PERSONAL: &str = "personal";

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Tenant {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub remote_org_id: Option<String>,
    pub role: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWorkspace {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub role: String,
}

pub fn role_rank(role: &str) -> Option<u8> {
    match role {
        "VIEWER" => Some(0),
        "DEVELOPER" => Some(1),
        "ADMIN" => Some(2),
        "OWNER" => Some(3),
        _ => None,
    }
}

pub async fn list(db: &SqlitePool) -> Result<Vec<Tenant>, AppError> {
    Ok(sqlx::query_as::<_, Tenant>(
        "SELECT id, kind, name, remote_org_id, role FROM tenants WHERE available = 1 \
         ORDER BY kind = 'personal' DESC, name COLLATE NOCASE",
    )
    .fetch_all(db)
    .await?)
}

/// Tenant ativo. Se o registrado deixou de existir/estar disponível, volta ao Pessoal.
pub async fn active(db: &SqlitePool) -> Result<Tenant, AppError> {
    let tenant = sqlx::query_as::<_, Tenant>(
        "SELECT t.id, t.kind, t.name, t.remote_org_id, t.role FROM tenants t \
         JOIN tenancy_state s ON s.key = 'active_tenant' AND s.value = t.id WHERE t.available = 1",
    )
    .fetch_optional(db)
    .await?;
    match tenant {
        Some(tenant) => Ok(tenant),
        None => Ok(sqlx::query_as::<_, Tenant>(
            "SELECT id, kind, name, remote_org_id, role FROM tenants WHERE id = 'personal'",
        )
        .fetch_one(db)
        .await?),
    }
}

pub async fn active_id(db: &SqlitePool) -> Result<String, AppError> {
    Ok(active(db).await?.id)
}

pub async fn set_active(db: &SqlitePool, id: &str) -> Result<Tenant, AppError> {
    let found =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM tenants WHERE id = ? AND available = 1")
            .bind(id)
            .fetch_one(db)
            .await?;
    if found == 0 {
        return Err(AppError::Permission(
            "Workspace indisponível para este usuário".into(),
        ));
    }
    sqlx::query("INSERT INTO tenancy_state (key, value) VALUES ('active_tenant', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(id)
        .execute(db)
        .await?;
    active(db).await
}

/// Substitui o conjunto de organizações pelo que a API devolveu. Lista vazia (sem sessão) deixa só o Pessoal.
/// Linhas de organizações que sumiram ficam ocultas, não apagadas: os dados voltam se o usuário reentrar.
pub async fn sync(db: &SqlitePool, remote: &[RemoteWorkspace]) -> Result<Vec<Tenant>, AppError> {
    let mut tx = db.begin().await?;
    sqlx::query("UPDATE tenants SET available = 0 WHERE kind = 'organization'")
        .execute(&mut *tx)
        .await?;
    let now = Utc::now().to_rfc3339();
    for item in remote.iter().filter(|item| item.kind == "organization") {
        if role_rank(&item.role).is_none() || item.id.is_empty() || item.id.len() > 64 {
            continue;
        }
        let id = format!("org:{}", item.id);
        sqlx::query(
            "INSERT INTO tenants (id, kind, name, remote_org_id, role, available, updated_at) \
             VALUES (?, 'organization', ?, ?, ?, 1, ?) \
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role, available = 1, updated_at = excluded.updated_at",
        )
        .bind(&id)
        .bind(item.name.chars().take(80).collect::<String>())
        .bind(&item.id)
        .bind(&item.role)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    list(db).await
}

/// Tenant ao qual o projeto pertence. Caminho não registrado pertence ao Pessoal.
pub async fn project_tenant(db: &SqlitePool, project_path: &str) -> Result<Tenant, AppError> {
    let tenant = sqlx::query_as::<_, Tenant>(
        "SELECT t.id, t.kind, t.name, t.remote_org_id, t.role FROM projects p \
         JOIN tenants t ON t.id = p.tenant_id WHERE p.path = ?",
    )
    .bind(project_path)
    .fetch_optional(db)
    .await?;
    match tenant {
        Some(tenant) => Ok(tenant),
        None => {
            let registered =
                sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM projects WHERE path = ?")
                    .bind(project_path)
                    .fetch_one(db)
                    .await?;
            if registered > 0 {
                // Projeto aponta para um tenant inexistente: nega em vez de assumir Pessoal.
                return Err(AppError::Permission(
                    "Workspace do projeto indisponível".into(),
                ));
            }
            Ok(sqlx::query_as::<_, Tenant>(
                "SELECT id, kind, name, remote_org_id, role FROM tenants WHERE id = 'personal'",
            )
            .fetch_one(db)
            .await?)
        }
    }
}

/// Tenant ativo, exigindo papel que possa criar recursos (DEVELOPER+).
pub async fn active_for_create(db: &SqlitePool) -> Result<Tenant, AppError> {
    let tenant = active(db).await?;
    if role_rank(&tenant.role).unwrap_or(0) < 1 {
        return Err(AppError::Permission(format!(
            "papel {} não pode criar recursos no Workspace {}",
            tenant.role, tenant.name
        )));
    }
    Ok(tenant)
}

/// Executores: o papel do projeto no SEU Workspace precisa atingir `minimum`, e o Workspace precisa estar disponível.
pub async fn require_project_access(
    db: &SqlitePool,
    project_path: &str,
    minimum: &str,
) -> Result<Tenant, AppError> {
    let tenant = project_tenant(db, project_path).await?;
    let available = sqlx::query_scalar::<_, i64>("SELECT available FROM tenants WHERE id = ?")
        .bind(&tenant.id)
        .fetch_one(db)
        .await?;
    if available == 0 {
        return Err(AppError::Permission(format!(
            "você não tem mais acesso ao Workspace {}",
            tenant.name
        )));
    }
    let have = role_rank(&tenant.role).unwrap_or(0);
    let need = role_rank(minimum).unwrap_or(3);
    if have < need {
        return Err(AppError::Permission(format!(
            "papel {} no Workspace {} não permite esta ação (mínimo {minimum})",
            tenant.role, tenant.name
        )));
    }
    Ok(tenant)
}

#[tauri::command]
pub(crate) async fn tenancy_list(
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<Tenant>, AppError> {
    list(&crate::pool(&state)?).await
}

#[tauri::command]
pub(crate) async fn tenancy_active(
    state: tauri::State<'_, crate::AppState>,
) -> Result<Tenant, AppError> {
    active(&crate::pool(&state)?).await
}

#[tauri::command]
pub(crate) async fn tenancy_set_active(
    tenant_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Tenant, AppError> {
    set_active(&crate::pool(&state)?, &tenant_id).await
}

#[tauri::command]
pub(crate) async fn tenancy_sync(
    workspaces: Vec<RemoteWorkspace>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<Tenant>, AppError> {
    sync(&crate::pool(&state)?, &workspaces).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    async fn db() -> SqlitePool {
        let db = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(":memory:")
                    .foreign_keys(true),
            )
            .await
            .unwrap();
        sqlx::migrate!().run(&db).await.unwrap();
        db
    }

    fn org(id: &str, role: &str) -> RemoteWorkspace {
        RemoteWorkspace {
            id: id.into(),
            kind: "organization".into(),
            name: format!("Org {id}"),
            role: role.into(),
        }
    }

    async fn add_project(db: &SqlitePool, path: &str, tenant: &str) {
        sqlx::query("INSERT INTO projects (id, name, path, created_at, updated_at, tenant_id) VALUES (?, ?, ?, 'x', 'x', ?)")
            .bind(path).bind(path).bind(path).bind(tenant).execute(db).await.unwrap();
    }

    #[tokio::test]
    async fn sem_sessao_so_existe_o_pessoal_e_nao_da_para_ativar_organizacao() {
        let db = db().await;
        sync(&db, &[]).await.unwrap();
        let tenants = list(&db).await.unwrap();
        assert_eq!(tenants.len(), 1);
        assert_eq!(tenants[0].id, PERSONAL);
        assert!(set_active(&db, "org:a").await.is_err());
    }

    #[tokio::test]
    async fn backfill_da_migration_coloca_dados_antigos_no_pessoal() {
        let db = db().await;
        // Linha escrita como o código anterior à 0023 escrevia (sem tenant_id).
        sqlx::query("INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p','P','/p','x','x')")
            .execute(&db).await.unwrap();
        sqlx::query("INSERT INTO ssh_connections (id, name, host, username, created_at, updated_at) VALUES ('s','S','h','u','x','x')")
            .execute(&db).await.unwrap();
        let t: String = sqlx::query_scalar("SELECT tenant_id FROM projects WHERE id='p'")
            .fetch_one(&db)
            .await
            .unwrap();
        let s: String = sqlx::query_scalar("SELECT tenant_id FROM ssh_connections WHERE id='s'")
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!((t.as_str(), s.as_str()), (PERSONAL, PERSONAL));
        assert_eq!(active_id(&db).await.unwrap(), PERSONAL);
    }

    #[tokio::test]
    async fn troca_de_workspace_e_persistida_e_perda_de_acesso_volta_ao_pessoal() {
        let db = db().await;
        sync(&db, &[org("a", "ADMIN")]).await.unwrap();
        assert_eq!(set_active(&db, "org:a").await.unwrap().role, "ADMIN");
        assert_eq!(active_id(&db).await.unwrap(), "org:a");
        // O usuário saiu da organização (ou fez logout): cai para o Pessoal, dados preservados.
        sync(&db, &[]).await.unwrap();
        assert_eq!(active_id(&db).await.unwrap(), PERSONAL);
        sync(&db, &[org("a", "VIEWER")]).await.unwrap();
        assert_eq!(list(&db).await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn executor_usa_o_papel_do_workspace_do_projeto_e_nao_o_ativo() {
        let db = db().await;
        sync(&db, &[org("a", "VIEWER"), org("b", "OWNER")])
            .await
            .unwrap();
        add_project(&db, "/pessoal", PERSONAL).await;
        add_project(&db, "/orgA", "org:a").await;
        add_project(&db, "/orgB", "org:b").await;
        // O ativo é a org B (OWNER), mas o projeto da org A continua só leitura.
        set_active(&db, "org:b").await.unwrap();
        assert!(require_project_access(&db, "/orgA", "DEVELOPER")
            .await
            .is_err());
        assert!(require_project_access(&db, "/orgA", "VIEWER").await.is_ok());
        assert!(require_project_access(&db, "/orgB", "DEVELOPER")
            .await
            .is_ok());
        assert!(require_project_access(&db, "/pessoal", "OWNER")
            .await
            .is_ok());
        // Perdeu acesso à org B: nem o executor de um projeto dela roda mais.
        sync(&db, &[org("a", "VIEWER")]).await.unwrap();
        assert!(require_project_access(&db, "/orgB", "VIEWER")
            .await
            .is_err());
    }

    #[tokio::test]
    async fn sync_ignora_papeis_e_ids_invalidos() {
        let db = db().await;
        sync(&db, &[org("x", "SUPERUSER"), org("", "OWNER")])
            .await
            .unwrap();
        assert_eq!(list(&db).await.unwrap().len(), 1);
    }
}
