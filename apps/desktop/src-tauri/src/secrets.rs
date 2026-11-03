//! Cofre de credenciais por Workspace no keyring do sistema (Keychain / Credential Manager / Secret Service).
//!
//! - Cada Workspace tem seu próprio "service" no keyring: o segredo de uma organização nunca é lido com o nome do Pessoal.
//! - O frontend só consegue gravar, consultar existência e apagar; o valor NUNCA volta para o WebView. Quem lê é código Rust
//!   (`read`), usando o Workspace do projeto — não o ativo.
//! - Nada é gravado em SQLite, logs ou variáveis de ambiente globais.

use crate::{tenancy, AppError};

const MAX_SECRET_BYTES: usize = 16 * 1024;

pub fn service_name(bundle_identifier: &str, tenant_id: &str) -> String {
    format!("{bundle_identifier}.cactos-ws.{tenant_id}")
}

pub fn validate_key(key: &str) -> Result<(), AppError> {
    let ok = !key.is_empty()
        && key.len() <= 64
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'));
    ok.then_some(())
        .ok_or_else(|| AppError::Permission("nome de credencial inválido".into()))
}

fn entry(bundle: &str, tenant_id: &str, key: &str) -> Result<keyring::Entry, AppError> {
    validate_key(key)?;
    keyring::Entry::new(&service_name(bundle, tenant_id), key).map_err(|_| AppError::SecureStore)
}

/// Leitura interna (executores). Exige que o Workspace esteja disponível e o papel seja DEVELOPER+.
#[allow(dead_code)] // ainda sem consumidor: adaptadores de provedor usarão ao receber credenciais por Workspace
pub async fn read(
    app: &tauri::AppHandle,
    db: &sqlx::SqlitePool,
    project_path: &str,
    key: &str,
) -> Result<Option<String>, AppError> {
    let tenant = tenancy::require_project_access(db, project_path, "DEVELOPER").await?;
    let bundle = app.config().identifier.clone();
    let key = key.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        match entry(&bundle, &tenant.id, &key)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(AppError::SecureStore),
        }
    })
    .await
    .map_err(|_| AppError::SecureStore)?
}

async fn manageable(db: &sqlx::SqlitePool, tenant_id: &str) -> Result<(), AppError> {
    let tenant = tenancy::list(db)
        .await?
        .into_iter()
        .find(|t| t.id == tenant_id)
        .ok_or_else(|| AppError::Permission("Workspace indisponível".into()))?;
    let need = if tenant.kind == "organization" { 2 } else { 1 };
    if tenancy::role_rank(&tenant.role).unwrap_or(0) < need {
        return Err(AppError::Permission(
            "papel sem permissão para gerenciar credenciais".into(),
        ));
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn workspace_secret_set(
    app: tauri::AppHandle,
    tenant_id: String,
    key: String,
    value: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), AppError> {
    if value.is_empty() || value.len() > MAX_SECRET_BYTES {
        return Err(AppError::SecureStore);
    }
    manageable(&crate::pool(&state)?, &tenant_id).await?;
    let bundle = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        entry(&bundle, &tenant_id, &key)?
            .set_password(&value)
            .map_err(|_| AppError::SecureStore)
    })
    .await
    .map_err(|_| AppError::SecureStore)?
}

#[tauri::command]
pub(crate) async fn workspace_secret_exists(
    app: tauri::AppHandle,
    tenant_id: String,
    key: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<bool, AppError> {
    manageable(&crate::pool(&state)?, &tenant_id).await?;
    let bundle = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        match entry(&bundle, &tenant_id, &key)?.get_password() {
            Ok(_) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(_) => Err(AppError::SecureStore),
        }
    })
    .await
    .map_err(|_| AppError::SecureStore)?
}

#[tauri::command]
pub(crate) async fn workspace_secret_delete(
    app: tauri::AppHandle,
    tenant_id: String,
    key: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), AppError> {
    manageable(&crate::pool(&state)?, &tenant_id).await?;
    let bundle = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        match entry(&bundle, &tenant_id, &key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(AppError::SecureStore),
        }
    })
    .await
    .map_err(|_| AppError::SecureStore)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cada_workspace_tem_service_proprio_e_chaves_sao_validadas() {
        assert_ne!(
            service_name("app", "personal"),
            service_name("app", "org:a")
        );
        assert_ne!(service_name("app", "org:a"), service_name("app", "org:b"));
        assert!(service_name("app", "personal").ends_with(".cactos-ws.personal"));
        for ok in ["github_token", "aws.key-1"] {
            assert!(validate_key(ok).is_ok(), "{ok}");
        }
        for bad in ["", "a b", "../x", "a/b", &"x".repeat(65)] {
            assert!(validate_key(bad).is_err(), "{bad}");
        }
    }

    /// Homologação no keyring REAL do SO (rode com `cargo test --lib keyring_real -- --ignored`).
    /// Prova isolamento entre Workspaces e que a remoção de um não afeta o outro; limpa o que criou.
    #[test]
    #[ignore = "usa o keyring real do sistema operacional"]
    fn keyring_real_isola_segredos_por_workspace() {
        let bundle = format!("dev.cactoside.test-{}", std::process::id());
        let key = "token";
        let a = entry(&bundle, "org:a", key).unwrap();
        let b = entry(&bundle, "org:b", key).unwrap();
        let personal = entry(&bundle, "personal", key).unwrap();
        a.set_password("segredo-a").unwrap();
        b.set_password("segredo-b").unwrap();
        assert_eq!(a.get_password().unwrap(), "segredo-a");
        assert_eq!(b.get_password().unwrap(), "segredo-b");
        assert!(matches!(
            personal.get_password(),
            Err(keyring::Error::NoEntry)
        ));
        a.delete_credential().unwrap();
        assert!(matches!(a.get_password(), Err(keyring::Error::NoEntry)));
        assert_eq!(
            b.get_password().unwrap(),
            "segredo-b",
            "apagar A não toca em B"
        );
        b.delete_credential().unwrap();
    }
}
