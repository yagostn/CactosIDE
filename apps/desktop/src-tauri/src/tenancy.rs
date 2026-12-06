//! Workspaces (tenants) no desktop: Pessoal, espaços locais e organizações sincronizadas da API.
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

/// Papel de organização em cache só vale para AÇÕES DE ESCRITA por este tempo desde a última sincronização com a API.
/// Passado isso (ex.: rebaixamento ocorrido enquanto offline), escrita é recusada até sincronizar de novo; leitura continua.
pub const ROLE_CACHE_TTL_SECS: i64 = 3600;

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
         ORDER BY id = 'personal' DESC, kind = 'personal' DESC, name COLLATE NOCASE",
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

/// Cria um espaço local isolado do Pessoal, sem conta Cactos ou chamada à API.
pub async fn create_local(db: &SqlitePool, name: &str) -> Result<Tenant, AppError> {
    let clean = name.trim();
    if clean.chars().count() < 2 || clean.chars().count() > 80 {
        return Err(AppError::Permission(
            "Nome deve ter de 2 a 80 caracteres.".into(),
        ));
    }
    let duplicate: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM tenants WHERE kind = 'personal' AND name = ? COLLATE NOCASE",
    )
    .bind(clean)
    .fetch_one(db)
    .await?;
    if duplicate > 0 {
        return Err(AppError::Permission(
            "Já existe um espaço local com este nome.".into(),
        ));
    }
    let id = format!("local:{}", uuid::Uuid::new_v4());
    sqlx::query("INSERT INTO tenants (id, kind, name, remote_org_id, role, available, updated_at) VALUES (?, 'personal', ?, NULL, 'OWNER', 1, ?)")
        .bind(&id)
        .bind(clean)
        .bind(Utc::now().to_rfc3339())
        .execute(db)
        .await?;
    Ok(Tenant {
        id,
        kind: "personal".into(),
        name: clean.into(),
        remote_org_id: None,
        role: "OWNER".into(),
    })
}

/// Renomeia um espaço local sem alterar os projetos e demais dados vinculados a ele.
pub async fn rename_local(
    db: &SqlitePool,
    tenant_id: &str,
    name: &str,
) -> Result<Tenant, AppError> {
    let clean = name.trim();
    if clean.chars().count() < 2 || clean.chars().count() > 80 {
        return Err(AppError::Permission(
            "Nome deve ter de 2 a 80 caracteres.".into(),
        ));
    }
    let tenant = sqlx::query_as::<_, Tenant>(
        "SELECT id, kind, name, remote_org_id, role FROM tenants WHERE id = ?",
    )
    .bind(tenant_id)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::Permission("Espaço local desconhecido".into()))?;
    if tenant.id == "personal" || !tenant.id.starts_with("local:") || tenant.kind != "personal" {
        return Err(AppError::Permission(
            "Somente espaços locais podem ser editados".into(),
        ));
    }
    let duplicate: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM tenants WHERE kind = 'personal' AND name = ? COLLATE NOCASE AND id != ?",
    )
    .bind(clean)
    .bind(tenant_id)
    .fetch_one(db)
    .await?;
    if duplicate > 0 {
        return Err(AppError::Permission(
            "Já existe um espaço local com este nome.".into(),
        ));
    }
    sqlx::query("UPDATE tenants SET name = ?, updated_at = ? WHERE id = ?")
        .bind(clean)
        .bind(Utc::now().to_rfc3339())
        .bind(tenant_id)
        .execute(db)
        .await?;
    Ok(Tenant {
        name: clean.into(),
        ..tenant
    })
}

/// Exclui um espaço local e seus registros da IDE. Os diretórios dos projetos nunca são tocados.
pub async fn delete_local(db: &SqlitePool, tenant_id: &str) -> Result<(), AppError> {
    let tenant = sqlx::query_as::<_, (String, String)>("SELECT id, kind FROM tenants WHERE id = ?")
        .bind(tenant_id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::Permission("Espaço local desconhecido".into()))?;
    if tenant.0 == "personal" || tenant.1 != "personal" {
        return Err(AppError::Permission(
            "Somente espaços locais podem ser excluídos".into(),
        ));
    }

    let mut tx = db.begin().await?;
    let paths: Vec<String> = sqlx::query_scalar("SELECT path FROM projects WHERE tenant_id = ?")
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
    for path in &paths {
        for table in [
            "agent_messages",
            "agent_sessions",
            "approvals",
            "audit_events",
            "environment_item_configs",
            "git_worktrees",
            "message_bus_messages",
            "orch_events",
            "orch_memory",
            "orch_plans",
            "orch_settings",
            "orch_tasks",
            "permissions",
            "processes",
            "shared_context",
            "terminals",
            "workflows",
        ] {
            let sql = if table == "agent_messages" {
                "DELETE FROM agent_messages WHERE session_id IN (SELECT id FROM agent_sessions WHERE project_path = ?)".to_string()
            } else {
                format!("DELETE FROM {table} WHERE project_path = ?")
            };
            sqlx::query(&sql).bind(path).execute(&mut *tx).await?;
        }
        sqlx::query("DELETE FROM flow_runs WHERE project_path = ?")
            .bind(path)
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("DELETE FROM external_tasks WHERE cactos_project_id IN (SELECT id FROM projects WHERE tenant_id = ?)")
        .bind(tenant_id)
        .execute(&mut *tx)
        .await?;
    for sql in [
        "DELETE FROM flows WHERE tenant_id = ?",
        "DELETE FROM flow_runs WHERE tenant_id = ?",
        "DELETE FROM notification_entries WHERE tenant_id = ?",
        "DELETE FROM notification_prefs WHERE tenant_id = ?",
        "DELETE FROM orch_teams WHERE tenant_id = ?",
        "DELETE FROM orchestration_profiles WHERE tenant_id = ?",
        "DELETE FROM projects WHERE tenant_id = ?",
        "DELETE FROM ssh_connections WHERE tenant_id = ?",
        "DELETE FROM orch_memory WHERE project_path = ?",
        "DELETE FROM tenants WHERE id = ?",
    ] {
        if sql.contains("project_path") {
            sqlx::query(sql)
                .bind(format!("workspace:{tenant_id}"))
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query(sql).bind(tenant_id).execute(&mut *tx).await?;
        }
    }
    sqlx::query("INSERT INTO tenancy_state (key, value) VALUES ('active_tenant', 'personal') ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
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

/// Projeto registrado dono do caminho. Um worktree (criado por tarefa do orquestrador ou pelo Git) não é um projeto:
/// pertence ao projeto de origem, registrado em `orch_tasks.worktree_path` ou `git_worktrees.path`. Caminho já
/// registrado como projeto, ou desconhecido, volta inalterado.
pub async fn owning_project(db: &SqlitePool, path: &str) -> Result<String, AppError> {
    let owner: Option<String> = sqlx::query_scalar(
        "SELECT path FROM projects WHERE path = ?1 \
         UNION ALL SELECT p.path FROM git_worktrees w JOIN projects p ON p.path = w.project_path WHERE w.path = ?1 \
         UNION ALL SELECT p.path FROM orch_tasks t JOIN projects p ON p.path = t.project_path WHERE t.worktree_path = ?1 \
         LIMIT 1",
    )
    .bind(path)
    .fetch_optional(db)
    .await?;
    Ok(owner.unwrap_or_else(|| path.to_string()))
}

/// Tenant ao qual o projeto pertence. Caminho não registrado pertence ao Pessoal.
pub async fn project_tenant(db: &SqlitePool, project_path: &str) -> Result<Tenant, AppError> {
    let owner = owning_project(db, project_path).await?;
    let project_path = owner.as_str();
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

/// Operações sensíveis (executar processos/agentes, push, apagar, restaurar) exigem confirmação bem mais recente.
pub const SENSITIVE_TTL_SECS: i64 = 300;

pub fn is_stale_after(synced_at: &str, max_age_secs: i64) -> bool {
    chrono::DateTime::parse_from_rfc3339(synced_at)
        .map(|at| (Utc::now() - at.with_timezone(&Utc)).num_seconds() > max_age_secs)
        .unwrap_or(true)
}

/// Esquece os dados LOCAIS de um Workspace de organização do qual o usuário não faz mais parte: apaga só linhas do
/// banco (projetos, conexões, execuções, perfis). Nunca toca em arquivos do disco nem em dados do Pessoal.
pub async fn forget_workspace(db: &SqlitePool, tenant_id: &str) -> Result<u64, AppError> {
    let tenant =
        sqlx::query_as::<_, (String, i64)>("SELECT kind, available FROM tenants WHERE id = ?")
            .bind(tenant_id)
            .fetch_optional(db)
            .await?
            .ok_or_else(|| AppError::Permission("Workspace desconhecido".into()))?;
    if tenant.0 != "organization" {
        return Err(AppError::Permission(
            "o Workspace Pessoal não pode ser esquecido".into(),
        ));
    }
    if tenant.1 != 0 {
        return Err(AppError::Permission(
            "você ainda tem acesso a este Workspace; saia dele pela conta Cactos antes".into(),
        ));
    }
    let mut tx = db.begin().await?;
    let paths: Vec<String> = sqlx::query_scalar("SELECT path FROM projects WHERE tenant_id = ?")
        .bind(tenant_id)
        .fetch_all(&mut *tx)
        .await?;
    let mut removed = 0u64;
    for path in &paths {
        for table in [
            "orch_tasks",
            "orch_events",
            "orch_memory",
            "orch_plans",
            "orch_settings",
        ] {
            let sql = format!("DELETE FROM {table} WHERE project_path = ?");
            removed += sqlx::query(&sql)
                .bind(path)
                .execute(&mut *tx)
                .await?
                .rows_affected();
        }
    }
    for sql in [
        "DELETE FROM projects WHERE tenant_id = ?",
        "DELETE FROM ssh_connections WHERE tenant_id = ?",
        "DELETE FROM orch_teams WHERE tenant_id = ?",
        "DELETE FROM orchestration_profiles WHERE tenant_id = ?",
        "DELETE FROM org_policies WHERE tenant_id = ?",
        "DELETE FROM notification_prefs WHERE tenant_id = ?",
        "DELETE FROM tenants WHERE id = ?",
    ] {
        removed += sqlx::query(sql)
            .bind(tenant_id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    }
    tx.commit().await?;
    Ok(removed)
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
    require_project_access_within(db, project_path, minimum, ROLE_CACHE_TTL_SECS).await
}

/// Operação sensível: mesma checagem, mas o papel precisa ter sido confirmado pela API nos últimos 5 minutos.
/// Projetos pessoais não dependem da API e seguem funcionando offline.
pub async fn require_project_access_sensitive(
    db: &SqlitePool,
    project_path: &str,
    minimum: &str,
) -> Result<Tenant, AppError> {
    require_project_access_within(db, project_path, minimum, SENSITIVE_TTL_SECS).await
}

/// Comandos com `project_path` opcional. Com caminho: igual a `require_project_access`. Sem caminho (escopo global da
/// máquina): leitura é livre, mas ALTERAR exige papel ADMIN ou maior no Workspace ativo, para que um VIEWER/DEVELOPER de
/// organização não mude executáveis que afetam todos os Workspaces.
pub async fn require_optional_project(
    db: &SqlitePool,
    project_path: Option<&str>,
    minimum: &str,
    mutating: bool,
) -> Result<(), AppError> {
    match project_path {
        Some(path) => require_project_access(db, path, minimum).await.map(|_| ()),
        None if !mutating => Ok(()),
        None => {
            let active = active(db).await?;
            if role_rank(&active.role).unwrap_or(0) < role_rank("ADMIN").unwrap_or(2)
                && active.kind == "organization"
            {
                return Err(AppError::Permission(
                    "alterar a configuração global exige papel ADMIN no Workspace ativo".into(),
                ));
            }
            Ok(())
        }
    }
}

async fn require_project_access_within(
    db: &SqlitePool,
    project_path: &str,
    minimum: &str,
    max_age_secs: i64,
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
    if tenant.kind == "organization" && (need >= 1 || max_age_secs < ROLE_CACHE_TTL_SECS) {
        let synced: String = sqlx::query_scalar("SELECT updated_at FROM tenants WHERE id = ?")
            .bind(&tenant.id)
            .fetch_one(db)
            .await?;
        if is_stale_after(
            &synced,
            if need >= 1 {
                max_age_secs
            } else {
                ROLE_CACHE_TTL_SECS
            },
        ) {
            return Err(AppError::Permission(format!(
                "as permissões do Workspace {} não foram confirmadas recentemente pela conta Cactos; conecte-se para continuar esta ação",
                tenant.name
            )));
        }
    }
    if have < need {
        return Err(AppError::Permission(format!(
            "papel {} no Workspace {} não permite esta ação (mínimo {minimum})",
            tenant.role, tenant.name
        )));
    }
    Ok(tenant)
}

/// Workspace dono de uma conexão SSH.
pub async fn connection_tenant(db: &SqlitePool, connection_id: &str) -> Result<Tenant, AppError> {
    sqlx::query_as::<_, Tenant>(
        "SELECT t.id, t.kind, t.name, t.remote_org_id, t.role FROM ssh_connections c \
         JOIN tenants t ON t.id = c.tenant_id WHERE c.id = ? AND t.available = 1",
    )
    .bind(connection_id)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::Permission("conexão SSH não encontrada".into()))
}

/// Usar uma conexão exige papel mínimo no Workspace dono dela (mesma mensagem para inexistente e de outro Workspace
/// sem acesso, para não revelar ids). Quando `project_path` é um projeto registrado, a conexão precisa ser do mesmo Workspace.
pub async fn require_connection_access(
    db: &SqlitePool,
    connection_id: &str,
    minimum: &str,
    project_path: Option<&str>,
) -> Result<Tenant, AppError> {
    let tenant = connection_tenant(db, connection_id).await?;
    if role_rank(&tenant.role).unwrap_or(0) < role_rank(minimum).unwrap_or(3) {
        return Err(AppError::Permission(format!(
            "papel {} no Workspace {} não permite usar esta conexão",
            tenant.role, tenant.name
        )));
    }
    if let Some(path) = project_path {
        let owner =
            sqlx::query_scalar::<_, String>("SELECT tenant_id FROM projects WHERE path = ?")
                .bind(path)
                .fetch_optional(db)
                .await?;
        if let Some(owner) = owner {
            if owner != tenant.id {
                return Err(AppError::Permission(
                    "a conexão SSH pertence a outro Workspace".into(),
                ));
            }
        }
    }
    Ok(tenant)
}

#[tauri::command]
pub(crate) async fn tenancy_forget(
    tenant_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<u64, AppError> {
    forget_workspace(&crate::pool(&state)?, &tenant_id).await
}

/// Organizações que o usuário perdeu (ocultas) e cujos dados locais ainda existem.
#[tauri::command]
pub(crate) async fn tenancy_orphans(
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<Tenant>, AppError> {
    Ok(sqlx::query_as::<_, Tenant>(
        "SELECT id, kind, name, remote_org_id, role FROM tenants WHERE kind = 'organization' AND available = 0 ORDER BY name",
    )
    .fetch_all(&crate::pool(&state)?)
    .await?)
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
pub(crate) async fn tenancy_create_local(
    name: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Tenant, AppError> {
    create_local(&crate::pool(&state)?, &name).await
}

#[tauri::command]
pub(crate) async fn tenancy_rename_local(
    tenant_id: String,
    name: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Tenant, AppError> {
    rename_local(&crate::pool(&state)?, &tenant_id, &name).await
}

#[tauri::command]
pub(crate) async fn tenancy_delete_local(
    tenant_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), AppError> {
    delete_local(&crate::pool(&state)?, &tenant_id).await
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

    /// Regressão da homologação real: aprovação/notificação de agente em worktree caía no Workspace Pessoal.
    #[tokio::test]
    async fn worktree_pertence_ao_projeto_e_ao_workspace_de_origem_sem_vazar_para_outro() {
        let db = db().await;
        let a = create_local(&db, "Equipe A").await.unwrap();
        let b = create_local(&db, "Equipe B").await.unwrap();
        add_project(&db, "/proj/a", &a.id).await;
        add_project(&db, "/proj/b", &b.id).await;
        sqlx::query("INSERT INTO orch_tasks (id, project_path, title, status, worktree_path, created_at, updated_at) VALUES ('t1', '/proj/a', 't', 'running', '/tmp/a-cactos-1', 'x', 'x')")
            .execute(&db).await.unwrap();
        sqlx::query("INSERT INTO git_worktrees (id, project_path, path, branch, status, created_at) VALUES ('w1', '/proj/b', '/tmp/b-wt', 'x', 'active', 'x')")
            .execute(&db).await.unwrap();

        assert_eq!(
            owning_project(&db, "/tmp/a-cactos-1").await.unwrap(),
            "/proj/a"
        );
        assert_eq!(owning_project(&db, "/tmp/b-wt").await.unwrap(), "/proj/b");
        assert_eq!(owning_project(&db, "/proj/a").await.unwrap(), "/proj/a");
        assert_eq!(
            owning_project(&db, "/desconhecido").await.unwrap(),
            "/desconhecido"
        );
        assert_eq!(
            project_tenant(&db, "/tmp/a-cactos-1").await.unwrap().id,
            a.id
        );
        assert_eq!(project_tenant(&db, "/tmp/b-wt").await.unwrap().id, b.id);
        assert_eq!(
            project_tenant(&db, "/desconhecido").await.unwrap().id,
            PERSONAL
        );
    }

    #[tokio::test]
    async fn espaco_local_persiste_e_continua_apos_sincronizar_organizacoes() {
        let db = db().await;
        let local = create_local(&db, "Equipe A").await.unwrap();
        assert!(local.id.starts_with("local:"));
        assert_eq!(local.kind, "personal");
        set_active(&db, &local.id).await.unwrap();
        sync(&db, &[]).await.unwrap();
        assert_eq!(active(&db).await.unwrap().id, local.id);
        assert_eq!(list(&db).await.unwrap().len(), 2);
        add_project(&db, "/local", &local.id).await;
        set_active(&db, PERSONAL).await.unwrap();
        let personal_projects: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM projects WHERE tenant_id = ?")
                .bind(PERSONAL)
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(personal_projects, 0);
        assert!(create_local(&db, "equipe a").await.is_err());
        assert!(create_local(&db, " ").await.is_err());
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
    async fn conexao_ssh_so_vale_no_workspace_dono_e_com_papel_suficiente() {
        let db = db().await;
        sync(&db, &[org("a", "VIEWER"), org("b", "OWNER")])
            .await
            .unwrap();
        for (id, tenant) in [("s-p", PERSONAL), ("s-a", "org:a"), ("s-b", "org:b")] {
            sqlx::query("INSERT INTO ssh_connections (id, name, host, username, created_at, updated_at, tenant_id) VALUES (?, ?, 'h', 'u', 'x', 'x', ?)")
                .bind(id).bind(id).bind(tenant).execute(&db).await.unwrap();
        }
        add_project(&db, "ssh://s-b/srv", "org:b").await;
        assert!(require_connection_access(&db, "s-p", "DEVELOPER", None)
            .await
            .is_ok());
        assert!(
            require_connection_access(&db, "s-b", "DEVELOPER", Some("ssh://s-b/srv"))
                .await
                .is_ok()
        );
        // VIEWER não executa; projeto da org B não pode usar a conexão da org A nem a pessoal.
        assert!(require_connection_access(&db, "s-a", "DEVELOPER", None)
            .await
            .is_err());
        assert!(
            require_connection_access(&db, "s-a", "VIEWER", Some("ssh://s-b/srv"))
                .await
                .is_err()
        );
        assert!(
            require_connection_access(&db, "s-p", "DEVELOPER", Some("ssh://s-b/srv"))
                .await
                .is_err()
        );
        assert!(
            require_connection_access(&db, "inexistente", "VIEWER", None)
                .await
                .is_err()
        );
        // Perdeu acesso à org B: a conexão dela deixa de ser utilizável.
        sync(&db, &[org("a", "VIEWER")]).await.unwrap();
        assert!(require_connection_access(&db, "s-b", "VIEWER", None)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn papel_em_cache_vencido_bloqueia_escrita_mas_nao_leitura() {
        let db = db().await;
        sync(&db, &[org("a", "OWNER")]).await.unwrap();
        add_project(&db, "/orgA", "org:a").await;
        assert!(require_project_access(&db, "/orgA", "DEVELOPER")
            .await
            .is_ok());
        let old = (Utc::now() - chrono::Duration::seconds(ROLE_CACHE_TTL_SECS + 60)).to_rfc3339();
        sqlx::query("UPDATE tenants SET updated_at = ? WHERE id = 'org:a'")
            .bind(old)
            .execute(&db)
            .await
            .unwrap();
        assert!(require_project_access(&db, "/orgA", "DEVELOPER")
            .await
            .is_err());
        assert!(require_project_access(&db, "/orgA", "VIEWER").await.is_ok());
        // Sincronizar de novo (rebaixado para VIEWER) renova a confirmação e aplica o novo papel.
        sync(&db, &[org("a", "VIEWER")]).await.unwrap();
        assert!(require_project_access(&db, "/orgA", "DEVELOPER")
            .await
            .is_err());
        assert!(require_project_access(&db, "/orgA", "VIEWER").await.is_ok());
    }

    #[tokio::test]
    async fn esquecer_workspace_remove_so_dados_da_organizacao_perdida() {
        let db = db().await;
        sync(&db, &[org("a", "OWNER")]).await.unwrap();
        add_project(&db, "/orgA", "org:a").await;
        add_project(&db, "/pessoal", PERSONAL).await;
        sqlx::query("INSERT INTO orch_tasks (id, project_path, title, created_at, updated_at) VALUES ('t1','/orgA','x','x','x'), ('t2','/pessoal','y','x','x')")
            .execute(&db).await.unwrap();
        // Ainda com acesso, ou o Pessoal: recusa.
        assert!(forget_workspace(&db, "org:a").await.is_err());
        assert!(forget_workspace(&db, PERSONAL).await.is_err());
        sync(&db, &[]).await.unwrap();
        assert!(forget_workspace(&db, "org:a").await.unwrap() > 0);
        let projects: Vec<String> = sqlx::query_scalar("SELECT path FROM projects")
            .fetch_all(&db)
            .await
            .unwrap();
        assert_eq!(projects, vec!["/pessoal"]);
        let tasks: Vec<String> = sqlx::query_scalar("SELECT id FROM orch_tasks")
            .fetch_all(&db)
            .await
            .unwrap();
        assert_eq!(tasks, vec!["t2"]);
        assert_eq!(list(&db).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn sync_ignora_papeis_e_ids_invalidos() {
        let db = db().await;
        sync(&db, &[org("x", "SUPERUSER"), org("", "OWNER")])
            .await
            .unwrap();
        assert_eq!(list(&db).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn operacao_sensivel_exige_confirmacao_recente_mas_projeto_pessoal_segue_offline() {
        let db = db().await;
        sync(&db, &[org("a", "OWNER")]).await.unwrap();
        add_project(&db, "/orgA", "org:a").await;
        add_project(&db, "/pessoal", PERSONAL).await;
        let ten_min_ago = (Utc::now() - chrono::Duration::seconds(600)).to_rfc3339();
        sqlx::query("UPDATE tenants SET updated_at = ? WHERE id = 'org:a'")
            .bind(ten_min_ago)
            .execute(&db)
            .await
            .unwrap();
        assert!(
            require_project_access(&db, "/orgA", "DEVELOPER")
                .await
                .is_ok(),
            "escrita comum vale por 1 h"
        );
        assert!(
            require_project_access_sensitive(&db, "/orgA", "DEVELOPER")
                .await
                .is_err(),
            "sensível exige < 5 min"
        );
        // O Pessoal nunca depende de confirmação da API (offline).
        sqlx::query("UPDATE tenants SET updated_at = '2000-01-01T00:00:00Z' WHERE id = 'personal'")
            .execute(&db)
            .await
            .unwrap();
        assert!(require_project_access_sensitive(&db, "/pessoal", "OWNER")
            .await
            .is_ok());
    }

    #[tokio::test]
    async fn escopo_global_so_e_alteravel_por_admin_em_organizacao() {
        let db = db().await;
        sync(&db, &[org("a", "DEVELOPER"), org("b", "ADMIN")])
            .await
            .unwrap();
        // Leitura global sempre liberada; alteração global no Pessoal liberada.
        assert!(require_optional_project(&db, None, "VIEWER", false)
            .await
            .is_ok());
        assert!(require_optional_project(&db, None, "DEVELOPER", true)
            .await
            .is_ok());
        set_active(&db, "org:a").await.unwrap();
        assert!(require_optional_project(&db, None, "DEVELOPER", false)
            .await
            .is_ok());
        assert!(require_optional_project(&db, None, "DEVELOPER", true)
            .await
            .is_err());
        set_active(&db, "org:b").await.unwrap();
        assert!(require_optional_project(&db, None, "DEVELOPER", true)
            .await
            .is_ok());
        // Com caminho, vale o papel do projeto, não o do ativo.
        add_project(&db, "/orgA", "org:a").await;
        assert!(require_optional_project(&db, Some("/orgA"), "ADMIN", true)
            .await
            .is_err());
    }
}
