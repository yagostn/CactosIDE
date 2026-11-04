//! Contexto compartilhado em nível de Workspace (políticas, convenções, decisões válidas para todos os projetos do Workspace).
//!
//! Reaproveita `orch_memory` (versionamento, arquivamento e seleção por tamanho já existentes): as entradas do
//! Workspace ficam sob o escopo `workspace:<tenant_id>` no lugar do caminho de um projeto. Um projeto só enxerga o
//! contexto do SEU Workspace, e só ADMIN (em organização) altera — um agente nunca amplia o próprio contexto.

use crate::orch_model::MemoryEntry;
use crate::orch_store::{archive_memory, list_memory, save_memory, MemoryInput};
use crate::{tenancy, AppError};
use sqlx::SqlitePool;

pub fn scope_for(tenant_id: &str) -> String {
    format!("workspace:{tenant_id}")
}

/// Memórias que um agente de `project_path` recebe: contexto do Workspace do projeto + contexto do próprio projeto.
pub async fn memory_for_task(
    db: &SqlitePool,
    project_path: &str,
) -> Result<Vec<MemoryEntry>, AppError> {
    let tenant = tenancy::project_tenant(db, project_path).await?;
    let mut all = list_memory(db, &scope_for(&tenant.id)).await?;
    all.extend(list_memory(db, project_path).await?);
    Ok(all)
}

async fn authorize(db: &SqlitePool, tenant_id: &str, write: bool) -> Result<(), AppError> {
    let tenant = tenancy::list(db)
        .await?
        .into_iter()
        .find(|t| t.id == tenant_id)
        .ok_or_else(|| AppError::Permission("Workspace indisponível".into()))?;
    if write {
        let need = if tenant.kind == "organization" { 2 } else { 1 };
        if tenancy::role_rank(&tenant.role).unwrap_or(0) < need {
            return Err(AppError::Permission(
                "alterar o contexto do Workspace exige papel ADMIN".into(),
            ));
        }
    }
    Ok(())
}

pub async fn list(db: &SqlitePool, tenant_id: &str) -> Result<Vec<MemoryEntry>, AppError> {
    authorize(db, tenant_id, false).await?;
    list_memory(db, &scope_for(tenant_id)).await
}

pub async fn save(
    db: &SqlitePool,
    tenant_id: &str,
    input: MemoryInput,
    author: &str,
) -> Result<MemoryEntry, AppError> {
    authorize(db, tenant_id, true).await?;
    save_memory(db, &scope_for(tenant_id), input, author).await
}

pub async fn archive(db: &SqlitePool, tenant_id: &str, key: &str) -> Result<(), AppError> {
    authorize(db, tenant_id, true).await?;
    archive_memory(db, &scope_for(tenant_id), key, "user").await
}

#[tauri::command]
pub(crate) async fn workspace_memory_list(
    tenant_id: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<MemoryEntry>, AppError> {
    list(&crate::pool(&state)?, &tenant_id).await
}

#[tauri::command]
pub(crate) async fn workspace_memory_save(
    tenant_id: String,
    input: MemoryInput,
    state: tauri::State<'_, crate::AppState>,
) -> Result<MemoryEntry, AppError> {
    save(&crate::pool(&state)?, &tenant_id, input, "user").await
}

#[tauri::command]
pub(crate) async fn workspace_memory_archive(
    tenant_id: String,
    key: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), AppError> {
    archive(&crate::pool(&state)?, &tenant_id, &key).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orch_store::tests::memory_db;
    use crate::tenancy::{sync, RemoteWorkspace};

    fn org(id: &str, role: &str) -> RemoteWorkspace {
        RemoteWorkspace {
            id: id.into(),
            kind: "organization".into(),
            name: id.into(),
            role: role.into(),
        }
    }
    fn input(title: &str) -> MemoryInput {
        MemoryInput {
            key: None,
            kind: "decision".into(),
            title: title.into(),
            content: "usar pnpm".into(),
            tags: vec![],
            task_id: None,
            pinned: false,
        }
    }

    #[tokio::test]
    async fn projeto_so_recebe_contexto_do_proprio_workspace_e_so_admin_escreve() {
        let db = memory_db().await;
        sync(&db, &[org("a", "ADMIN"), org("b", "VIEWER")])
            .await
            .unwrap();
        for (path, tenant) in [("/a", "org:a"), ("/b", "org:b"), ("/p", "personal")] {
            sqlx::query("INSERT INTO projects (id, name, path, created_at, updated_at, tenant_id) VALUES (?, ?, ?, 'x', 'x', ?)")
                .bind(path).bind(path).bind(path).bind(tenant).execute(&db).await.unwrap();
        }
        save(&db, "org:a", input("Convenção da Aja"), "user")
            .await
            .unwrap();
        save(&db, "personal", input("Minha preferência"), "user")
            .await
            .unwrap();
        // VIEWER não escreve contexto do Workspace.
        assert!(save(&db, "org:b", input("x"), "user").await.is_err());
        let titles = |v: Vec<MemoryEntry>| v.into_iter().map(|m| m.title).collect::<Vec<_>>();
        assert_eq!(
            titles(memory_for_task(&db, "/a").await.unwrap()),
            vec!["Convenção da Aja"]
        );
        assert_eq!(
            titles(memory_for_task(&db, "/p").await.unwrap()),
            vec!["Minha preferência"]
        );
        assert!(
            memory_for_task(&db, "/b").await.unwrap().is_empty(),
            "a org B não vê a org A"
        );
        // Sem acesso ao Workspace (saiu da organização): nem listar.
        sync(&db, &[org("b", "VIEWER")]).await.unwrap();
        assert!(list(&db, "org:a").await.is_err());
        // Versionamento e arquivamento reaproveitados.
        let first = save(&db, "personal", input("Versão 1"), "user")
            .await
            .unwrap();
        let v2 = save(
            &db,
            "personal",
            MemoryInput {
                key: Some(first.key.clone()),
                ..input("Versão 2")
            },
            "user",
        )
        .await
        .unwrap();
        assert_eq!(v2.version, first.version + 1);
        archive(&db, "personal", &first.key).await.unwrap();
        assert!(!titles(memory_for_task(&db, "/p").await.unwrap())
            .iter()
            .any(|t| t.starts_with("Versão")));
    }
}
