//! Detecção rápida e por agente de CLIs de IA para o onboarding e as Configurações.
//!
//! O `detect_environment` completo percorre ~50 ferramentas em série (cada uma com `--version` e até 3 s de
//! tempo limite). Aqui a detecção é **por agente**: o frontend dispara todos ao mesmo tempo e cada resposta
//! chega sozinha. Procurar no PATH não executa nada; só um executável encontrado recebe um `--version`
//! (nunca uma sessão do agente). O resultado fica em cache por alguns minutos.

use super::*;
use std::collections::HashMap;
use std::sync::{Mutex as StdMutex, OnceLock};

const CACHE_TTL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentCliProbe {
    pub item: EnvironmentItemRecord,
    pub elapsed_ms: u64,
    /// Resposta vinda do cache (nenhum processo foi executado).
    pub cached: bool,
}

type CacheEntry = (Instant, EnvironmentItemRecord);

fn cache() -> &'static StdMutex<HashMap<String, CacheEntry>> {
    static CACHE: OnceLock<StdMutex<HashMap<String, CacheEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn agent_spec(agent_id: &str) -> Option<EnvironmentToolSpec> {
    ENVIRONMENT_TOOL_CATALOG
        .iter()
        .copied()
        .find(|spec| spec.category == "agent" && spec.id == agent_id)
}

/// Núcleo testável: cache → resolução no PATH → `--version` só se encontrado.
fn probe_spec(spec: EnvironmentToolSpec, refresh: bool) -> AgentCliProbe {
    let started = Instant::now();
    if !refresh {
        if let Ok(guard) = cache().lock() {
            if let Some((at, item)) = guard.get(spec.id) {
                if at.elapsed() < CACHE_TTL {
                    return AgentCliProbe {
                        item: item.clone(),
                        elapsed_ms: started.elapsed().as_millis() as u64,
                        cached: true,
                    };
                }
            }
        }
    }
    let now = Utc::now().to_rfc3339();
    let inspection = inspect_executable(spec.executable).map(|(path, version, timed_out)| {
        (path.to_string_lossy().into_owned(), version, timed_out)
    });
    let item = environment_item_from_spec(spec, "local", None, &now, inspection, false);
    if let Ok(mut guard) = cache().lock() {
        guard.insert(spec.id.to_string(), (Instant::now(), item.clone()));
    }
    AgentCliProbe {
        item,
        elapsed_ms: started.elapsed().as_millis() as u64,
        cached: false,
    }
}

/// Detecta UM agente. Persiste o item (para o interruptor habilitar/desabilitar) e devolve o estado já salvo.
#[tauri::command]
pub(crate) async fn detect_agent_cli(
    agent_id: String,
    refresh: bool,
    state: State<'_, AppState>,
) -> Result<AgentCliProbe, AppError> {
    let spec =
        agent_spec(&agent_id).ok_or_else(|| AppError::Permission("Agente desconhecido.".into()))?;
    let mut probe = tokio::task::spawn_blocking(move || probe_spec(spec, refresh))
        .await
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    let database = pool(&state)?;
    let saved = persist_environment_items(&database, std::slice::from_ref(&probe.item)).await?;
    if let Some(item) = saved.into_iter().find(|item| item.id == agent_id) {
        probe.item = item;
    }
    Ok(probe)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake(id: &'static str, executable: &'static str) -> EnvironmentToolSpec {
        EnvironmentToolSpec {
            id,
            category: "agent",
            name: "Fake",
            executable,
            compatibility: "detected-only",
            capabilities: &["cli-detected"],
        }
    }

    #[test]
    fn os_sete_agentes_do_catalogo_sao_conhecidos_e_o_resto_e_recusado() {
        for id in [
            "claude",
            "codex",
            "gemini",
            "opencode",
            "copilot",
            "cursor-agent",
            "kiro-cli",
        ] {
            assert!(agent_spec(id).is_some(), "{id}");
        }
        assert!(agent_spec("git").is_none(), "só categoria agent");
        assert!(agent_spec("rm -rf").is_none());
        assert_eq!(
            agent_spec("claude").unwrap().compatibility,
            "adapter-supported"
        );
        assert_eq!(
            agent_spec("kiro-cli").unwrap().compatibility,
            "detected-only"
        );
    }

    #[test]
    fn ausente_e_rapido_e_nao_executa_nada() {
        let spec = fake("teste-ausente", "cactos-cli-que-nao-existe-xyz");
        let probe = probe_spec(spec, true);
        assert!(probe.item.path.is_none());
        assert_eq!(probe.item.compatibility, "unavailable");
        assert!(!probe.cached);
        assert!(probe.elapsed_ms < 500, "levou {} ms", probe.elapsed_ms);
    }

    #[cfg(unix)]
    #[test]
    fn encontrado_usa_o_cache_na_segunda_chamada_e_refresh_ignora_o_cache() {
        let spec = fake("teste-sh", "sh");
        let first = probe_spec(spec, true);
        assert!(first.item.path.is_some());
        assert!(!first.cached);
        let second = probe_spec(spec, false);
        assert!(second.cached);
        assert_eq!(second.item.path, first.item.path);
        assert!(second.elapsed_ms <= first.elapsed_ms.max(5));
        assert!(!probe_spec(spec, true).cached);
    }

    /// Medição real nesta máquina: catálogo completo em série (como o detect_environment) × só os agentes em paralelo.
    #[test]
    fn medicao_real_catalogo_completo_em_serie_versus_agentes_em_paralelo() {
        let serial = Instant::now();
        let mut executed = 0;
        for spec in ENVIRONMENT_TOOL_CATALOG {
            if inspect_executable(spec.executable).is_some() {
                executed += 1;
            }
        }
        let serial_ms = serial.elapsed().as_millis();

        let specs: Vec<EnvironmentToolSpec> = ENVIRONMENT_TOOL_CATALOG
            .iter()
            .copied()
            .filter(|spec| spec.category == "agent")
            .collect();
        let parallel = Instant::now();
        let results: Vec<(String, u64, bool)> = std::thread::scope(|scope| {
            let handles: Vec<_> = specs
                .iter()
                .map(|spec| {
                    scope.spawn(move || {
                        let probe = probe_spec(*spec, true);
                        (
                            spec.id.to_string(),
                            probe.elapsed_ms,
                            probe.item.path.is_some(),
                        )
                    })
                })
                .collect();
            handles
                .into_iter()
                .map(|handle| handle.join().unwrap())
                .collect()
        });
        let parallel_ms = parallel.elapsed().as_millis();
        let cached = Instant::now();
        for spec in &specs {
            assert!(probe_spec(*spec, false).cached);
        }
        eprintln!("MEDIÇÃO catálogo completo em série: {serial_ms} ms ({executed} CLIs executadas com --version, {} itens)", ENVIRONMENT_TOOL_CATALOG.len());
        eprintln!(
            "MEDIÇÃO {} agentes em paralelo: {parallel_ms} ms — por agente: {results:?}",
            specs.len()
        );
        eprintln!(
            "MEDIÇÃO segunda leitura (cache): {} µs",
            cached.elapsed().as_micros()
        );
        assert!(parallel_ms <= serial_ms + 50, "paralelo ({parallel_ms} ms) não deve ser pior que o catálogo em série ({serial_ms} ms)");
    }
}
