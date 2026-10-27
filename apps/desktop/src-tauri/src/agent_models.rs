//! Modelos selecionáveis por agente: cache do Codex, catálogos curados quando a CLI não lista
//! modelos e comandos de listagem oficiais dos agentes headless quando disponíveis.
//!
//! Nada é executado e nenhuma credencial é lida. O ID escolhido continua sendo validado antes de virar `--model`.

use super::*;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentModel {
    pub id: String,
    pub label: String,
    /// `cli-cache`, `cli-list` (consulta explícita à CLI) ou `catalog` (lista curada do Cactos).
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

fn copilot_catalog() -> Vec<AgentModel> {
    // IDs da referência oficial do Copilot CLI; a conta/organização pode restringir modelos.
    let c = "catalog";
    vec![
        model("claude-sonnet-5.5", "Claude Sonnet 5.5", c, None),
        model("claude-opus-5.5", "Claude Opus 5.5", c, None),
        model("claude-haiku-5.5", "Claude Haiku 5.5", c, None),
        model("gpt-6.1-sol", "GPT-6.1 Sol", c, None),
        model("gpt-6-astra", "GPT-6 Astra", c, None),
        model("gpt-5.3-codex", "GPT-5.3 Codex", c, None),
        model("gemini-3.8-flash", "Gemini 3.8 Flash", c, None),
    ]
}

fn kiro_models_from_json(json: &str) -> Vec<AgentModel> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return Vec::new();
    };
    value
        .get("models")
        .and_then(|models| models.as_array())
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let id = item.get("model_id")?.as_str()?;
            if id == "auto" || !valid_model_id(id) {
                return None;
            }
            let label = item
                .get("model_name")
                .and_then(|name| name.as_str())
                .filter(|name| !name.is_empty() && name.len() <= 100)
                .unwrap_or(id);
            Some(model(id, label, "cli-list", None))
        })
        .collect()
}

fn line_models_from_cli(output: &str) -> Vec<AgentModel> {
    let mut models = Vec::new();
    for line in output.lines() {
        let line = line.trim();
        let marked = line.starts_with('*') || line.starts_with('-');
        let rest = line
            .strip_prefix('*')
            .or_else(|| line.strip_prefix('-'))
            .unwrap_or(line)
            .trim();
        let Some(id) = rest.split_whitespace().next() else {
            continue;
        };
        // Algumas versões da CLI imprimem apenas o ID por linha, sem marcador.
        if !marked && !(id.contains('-') || id.contains('.') || id.contains('/')) {
            continue;
        }
        if id == "auto"
            || !valid_model_id(id)
            || models.iter().any(|item: &AgentModel| item.id == id)
        {
            continue;
        }
        let label = rest[id.len()..].trim();
        let label = if label.is_empty() || label == "(default)" || label.len() > 100 {
            id
        } else {
            label
        };
        models.push(model(id, label, "cli-list", None));
    }
    models
}

fn cli_models(agent_id: &str) -> Result<Vec<AgentModel>, AppError> {
    let (executable, args): (&str, &[&str]) = match agent_id {
        "kiro-cli" => ("kiro-cli", &["chat", "--list-models", "--format", "json"]),
        "cursor-agent" => ("cursor-agent", &["--list-models"]),
        "antigravity" => ("agy", &["models"]),
        "grok" => ("grok", &["models"]),
        _ => return Ok(Vec::new()),
    };
    let path = resolve_executable_path(executable)
        .ok_or_else(|| AppError::Terminal("CLI do agente não encontrada".into()))?;
    let output = run_command_output(
        Command::new(path).args(args).stdin(Stdio::null()),
        Duration::from_secs(10),
    )?;
    if !output.status.success() || output.stdout.len() > 128 * 1024 {
        return Err(AppError::Terminal(
            "A CLI não disponibilizou a lista de modelos".into(),
        ));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(if agent_id == "kiro-cli" {
        kiro_models_from_json(&stdout)
    } else {
        line_models_from_cli(&stdout)
    })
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
        "copilot" => (
            copilot_catalog(),
            "Catálogo da documentação oficial do Copilot CLI; a disponibilidade depende da conta e das políticas da organização. A CLI valida o ID ao enviar.".to_string(),
        ),
        "cursor-agent" | "kiro-cli" | "antigravity" | "grok" => (
            Vec::new(),
            "Consultando os modelos disponíveis na CLI deste agente.".to_string(),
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
    let cache = (agent_id == "codex")
        .then(codex_cache_path)
        .flatten()
        .and_then(|path| {
            // Cache da própria CLI: pequeno; ignora arquivos absurdos.
            let metadata = std::fs::metadata(&path).ok()?;
            (metadata.len() <= 512 * 1024)
                .then(|| std::fs::read_to_string(path).ok())
                .flatten()
        });
    let mut list = models_for(&agent_id, cache.as_deref())
        .ok_or_else(|| AppError::Permission("Agente sem lista de modelos.".into()))?;
    if matches!(
        agent_id.as_str(),
        "cursor-agent" | "kiro-cli" | "antigravity" | "grok"
    ) {
        let result = tokio::task::spawn_blocking(move || cli_models(&agent_id))
            .await
            .map_err(|error| AppError::Terminal(error.to_string()))?;
        match result {
            Ok(models) => {
                list.source_note = if models.is_empty() {
                    "A CLI não retornou modelos selecionáveis para esta conta. Você pode informar um ID, mas a CLI pode recusá-lo.".into()
                } else {
                    "Modelos listados pela CLI deste agente para o ambiente atual.".into()
                };
                list.models = models;
            }
            Err(_) => list.source_note = "Não foi possível consultar a CLI (verifique instalação e login). Você pode informar um ID; a CLI valida ao enviar.".into(),
        }
    }
    Ok(list)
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
    fn agentes_headless_nao_inventam_modelos_de_conta() {
        for id in ["cursor-agent", "kiro-cli", "antigravity", "grok"] {
            let list = models_for(id, None).expect(id);
            assert!(list.models.is_empty() && !list.source_note.is_empty());
        }
        let copilot = models_for("copilot", None).unwrap();
        assert!(!copilot.models.is_empty());
        assert!(copilot.models.iter().all(|model| model.source == "catalog"));
        assert!(copilot.source_note.contains("disponibilidade depende"));
        assert!(models_for("desconhecido", None).is_none());
    }

    #[test]
    fn kiro_so_aceita_modelos_reais_e_ids_validos() {
        let models = kiro_models_from_json(
            r#"{"models":[{"model_id":"auto","model_name":"Auto"},{"model_id":"claude-sonnet-5","model_name":"Claude Sonnet 5"},{"model_id":"--unsafe","model_name":"Inseguro"}]}"#,
        );
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].id, "claude-sonnet-5");
        assert_eq!(models[0].label, "Claude Sonnet 5");
        assert_eq!(models[0].source, "cli-list");
    }

    #[test]
    fn listagem_textual_filtra_auto_cabecalho_e_duplicatas() {
        let models = line_models_from_cli("Available models:\n  * grok-4.6 (default)\n  - grok-4.5\n  - grok-4.5\n  - auto\n  - --invalid\n  grok-4.4\n");
        assert_eq!(
            models
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            ["grok-4.6", "grok-4.5", "grok-4.4"]
        );
        assert_eq!(models[0].label, "grok-4.6");
        assert!(models.iter().all(|model| model.source == "cli-list"));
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
