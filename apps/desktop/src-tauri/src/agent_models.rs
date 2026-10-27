//! Modelos selecionáveis por agente. As CLIs não têm um comando "listar modelos", então:
//! - **Codex**: lê o cache que a própria CLI mantém (`$CODEX_HOME/models_cache.json`), só os visíveis.
//! - **Claude Code / Gemini**: catálogo curado (aliases documentados + IDs conhecidos) marcado como tal.
//!
//! Nada é executado e nenhuma credencial é lida. O ID escolhido continua sendo validado antes de virar `--model`.

use super::*;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentModel {
    pub id: String,
    pub label: String,
    /// `cli-cache` (lido da CLI) ou `catalog` (lista curada do Cactos).
    pub source: &'static str,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentModelList {
    pub agent_id: String,
    pub models: Vec<AgentModel>,
    /// Texto honesto sobre a origem da lista.
    pub source_note: String,
}

fn model(id: &str, label: &str, source: &'static str, note: Option<&str>) -> AgentModel {
    AgentModel {
        id: id.into(),
        label: label.into(),
        source,
        note: note.map(Into::into),
    }
}

fn valid_model_id(value: &str) -> bool {
    let mut chars = value.chars();
    value.len() <= 100
        && chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '-'))
}

/// Modelos com `visibility = "list"` do cache do Codex, na ordem em que a CLI os grava.
pub(crate) fn codex_models_from_cache(json: &str) -> Vec<AgentModel> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return Vec::new();
    };
    let items = value
        .get("models")
        .and_then(|models| models.as_array())
        .or_else(|| value.as_array());
    items
        .into_iter()
        .flatten()
        .filter(|item| item.get("visibility").and_then(|v| v.as_str()) == Some("list"))
        .filter_map(|item| {
            let slug = item.get("slug")?.as_str()?;
            if !valid_model_id(slug) {
                return None;
            }
            let label = item
                .get("display_name")
                .and_then(|v| v.as_str())
                .unwrap_or(slug);
            let note = item
                .get("description")
                .and_then(|v| v.as_str())
                .map(|text| text.chars().take(120).collect::<String>());
            Some(AgentModel {
                id: slug.into(),
                label: label.into(),
                source: "cli-cache",
                note,
            })
        })
        .collect()
}

fn codex_cache_path() -> Option<PathBuf> {
    let base = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| vscode_home_directory().map(|home| home.join(".codex")))?;
    Some(base.join("models_cache.json"))
}

fn claude_catalog() -> Vec<AgentModel> {
    let c = "catalog";
    vec![
        model(
            "opus",
            "Opus (mais recente)",
            c,
            Some("Alias da CLI: modelo mais capaz"),
        ),
        model(
            "sonnet",
            "Sonnet (mais recente)",
            c,
            Some("Alias da CLI: equilíbrio entre custo e qualidade"),
        ),
        model(
            "haiku",
            "Haiku (mais recente)",
            c,
            Some("Alias da CLI: mais rápido e barato"),
        ),
        model("claude-fable-5-1", "Fable 5.1", c, None),
        model("claude-opus-5-5", "Opus 5.5", c, None),
        model("claude-sonnet-5-5", "Sonnet 5.5", c, None),
        model("claude-haiku-5-5", "Haiku 5.5", c, None),
        model("claude-opus-4-8", "Opus 4.8", c, None),
        model("claude-sonnet-4-6", "Sonnet 4.6", c, None),
    ]
}

fn gemini_catalog() -> Vec<AgentModel> {
    let c = "catalog";
    vec![
        model(
            "gemini-3.1-pro-preview",
            "Gemini 3.1 Pro (preview)",
            c,
            None,
        ),
        model("gemini-3-pro-preview", "Gemini 3 Pro (preview)", c, None),
        model(
            "gemini-3-flash-preview",
            "Gemini 3 Flash (preview)",
            c,
            None,
        ),
        model("gemini-2.5-pro", "Gemini 2.5 Pro", c, None),
        model("gemini-2.5-flash", "Gemini 2.5 Flash", c, None),
        model("gemini-2.5-flash-lite", "Gemini 2.5 Flash-Lite", c, None),
    ]
}

pub(crate) fn models_for(agent_id: &str, codex_cache: Option<&str>) -> Option<AgentModelList> {
    let (models, source_note) = match agent_id {
        "codex" => {
            let from_cli = codex_cache.map(codex_models_from_cache).unwrap_or_default();
            if from_cli.is_empty() {
                (
                    Vec::new(),
                    "O Codex CLI ainda não gravou a lista de modelos (abra o Codex uma vez). Você pode digitar um ID.".to_string(),
                )
            } else {
                (from_cli, "Lista lida do cache do próprio Codex CLI.".to_string())
            }
        }
        "claude" => (
            claude_catalog(),
            "O Claude Code não lista modelos pela CLI; esta é a lista do Cactos (aliases documentados + IDs conhecidos). Se um ID não existir na sua conta, a CLI recusará.".to_string(),
        ),
        "gemini" => (
            gemini_catalog(),
            "O Gemini CLI não lista modelos; esta é a lista do Cactos baseada nos IDs da CLI instalada. Prévias podem exigir acesso.".to_string(),
        ),
        "copilot" | "cursor-agent" | "kiro-cli" | "antigravity" | "grok" => (
            Vec::new(),
            "Este agente usa o modelo padrão da própria conta. Para outro modelo, use as configurações do agente no terminal.".to_string(),
        ),
        _ => return None,
    };
    Some(AgentModelList {
        agent_id: agent_id.into(),
        models,
        source_note,
    })
}

#[tauri::command]
pub(crate) async fn list_agent_models(agent_id: String) -> Result<AgentModelList, AppError> {
    let cache = codex_cache_path().and_then(|path| {
        // Cache da própria CLI: pequeno; ignora arquivos absurdos.
        let metadata = std::fs::metadata(&path).ok()?;
        (metadata.len() <= 512 * 1024)
            .then(|| std::fs::read_to_string(path).ok())
            .flatten()
    });
    models_for(&agent_id, cache.as_deref())
        .ok_or_else(|| AppError::Permission("Agente sem lista de modelos.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CACHE: &str = r#"{"models":[
      {"slug":"gpt-6-sol","display_name":"GPT-6-Sol","visibility":"list","description":"rápido"},
      {"slug":"gpt-reserve","display_name":"Reserve","visibility":"hide"},
      {"slug":"gpt 5; rm -rf","display_name":"mau","visibility":"list"},
      {"slug":"gpt-5.6-luna","visibility":"list"}]}"#;

    #[test]
    fn agentes_headless_nao_inventam_modelos() {
        for id in ["copilot", "cursor-agent", "kiro-cli", "antigravity", "grok"] {
            let list = models_for(id, None).expect(id);
            assert!(list.models.is_empty() && !list.source_note.is_empty());
        }
        assert!(models_for("desconhecido", None).is_none());
    }

    #[test]
    fn codex_so_lista_modelos_visiveis_e_com_id_valido() {
        let models = codex_models_from_cache(CACHE);
        assert_eq!(
            models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
            ["gpt-6-sol", "gpt-5.6-luna"]
        );
        assert_eq!(models[0].label, "GPT-6-Sol");
        assert_eq!(models[0].note.as_deref(), Some("rápido"));
        assert_eq!(models[1].label, "gpt-5.6-luna");
        assert!(models.iter().all(|m| m.source == "cli-cache"));
    }

    #[test]
    fn cache_invalido_ou_ausente_nao_inventa_modelos() {
        assert!(codex_models_from_cache("lixo").is_empty());
        let none = models_for("codex", None).unwrap();
        assert!(none.models.is_empty());
        assert!(none.source_note.contains("ainda não gravou"));
    }

    #[test]
    fn claude_e_gemini_usam_catalogo_marcado_como_curado() {
        for id in ["claude", "gemini"] {
            let list = models_for(id, None).unwrap();
            assert!(!list.models.is_empty());
            assert!(list
                .models
                .iter()
                .all(|m| m.source == "catalog" && valid_model_id(&m.id)));
            assert!(list.source_note.contains("lista do Cactos"));
        }
        assert!(models_for("claude", None)
            .unwrap()
            .models
            .iter()
            .any(|m| m.id == "opus"));
    }

    #[test]
    fn agentes_sem_adaptador_de_chat_sao_recusados() {
        assert!(models_for("opencode", None).is_none());
        assert!(models_for("../x", None).is_none());
    }
}
