//! Presença local de CLIs de agentes, sem ler prompts, arquivos ou credenciais.
//!
//! A consulta usa só o nome do executável (`ps` no Unix, imagem do `tasklist` no Windows).
//! A linha de comando completa nunca sai deste módulo: serve apenas para reconhecer
//! `node …/claude` e é descartada. Processos que a Cactos não iniciou não são encerrados.

use super::{AppError, AppState};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::State;

const MAX_NAMES: usize = 40;
const CACHE_TTL_MS: u128 = 8_000;
const RUNTIMES: &[&str] = &["node", "nodejs", "bun", "deno"];

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentProcessMatch {
    pub executable: String,
    pub external: u32,
    pub integrated: u32,
    pub owned: u32,
    pub paused: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentProcessScan {
    pub available: bool,
    pub reason: Option<String>,
    pub observed_at: i64,
    pub method: String,
    pub matches: Vec<AgentProcessMatch>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Origin {
    Owned,
    Integrated,
    External,
    /// Descendente direto do próprio app que não é sessão nem terminal (ex.: `claude auth status`). Nunca conta.
    Helper,
}

struct TableRow {
    pid: u32,
    ppid: u32,
    paused: bool,
    hits: Vec<String>,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn strip_ext(name: &str) -> &str {
    for ext in [".exe", ".cmd", ".bat"] {
        if let Some(rest) = name.strip_suffix(ext) {
            return rest;
        }
    }
    name
}

fn basename(token: &str) -> String {
    let name = token.rsplit(['/', '\\']).next().unwrap_or(token);
    strip_ext(&name.to_ascii_lowercase()).to_string()
}

/// Nome simples aceito para comparação. Caminhos e metacaracteres são recusados.
fn valid_scan_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && !value.contains(['/', '\\'])
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+'))
}

fn normalize_names(raw: &[String]) -> Vec<String> {
    let mut names = Vec::new();
    for value in raw.iter().take(MAX_NAMES) {
        let base = basename(value.trim());
        if valid_scan_name(&base) && !names.iter().any(|known: &String| known == &base) {
            names.push(base);
        }
    }
    names.sort();
    names
}

fn interesting_basenames(command: &str) -> Vec<String> {
    let mut parts = command.split_whitespace();
    let Some(argv0) = parts.next() else {
        return Vec::new();
    };
    let mut hits = vec![basename(argv0)];
    if RUNTIMES.contains(&hits[0].as_str()) {
        if let Some(script) = parts.next() {
            if !script.starts_with('-') {
                hits.push(basename(script));
            }
        }
    }
    hits
}

/// `pid ppid stat command…` — o comando não é preservado.
fn parse_ps_table(output: &str) -> Vec<TableRow> {
    output
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let pid = fields.next()?.parse().ok()?;
            let ppid = fields.next()?.parse().ok()?;
            let stat = fields.next()?.to_string();
            let command = fields.collect::<Vec<_>>().join(" ");
            if command.is_empty() {
                return None;
            }
            Some(TableRow {
                pid,
                ppid,
                paused: stat.starts_with('T'),
                hits: interesting_basenames(&command),
            })
        })
        .collect()
}

/// CSV do `tasklist /FO CSV /NH`: só o nome da imagem, sem linha de comando.
#[cfg_attr(not(windows), allow(dead_code))]
fn parse_tasklist_csv(output: &str) -> Vec<TableRow> {
    output
        .lines()
        .filter_map(|line| {
            let mut columns = Vec::new();
            let mut current = String::new();
            let mut quoted = false;
            for ch in line.chars() {
                match ch {
                    '"' => quoted = !quoted,
                    ',' if !quoted => {
                        columns.push(std::mem::take(&mut current));
                    }
                    _ => current.push(ch),
                }
            }
            columns.push(current);
            let image = columns.first()?.trim();
            if image.is_empty() {
                return None;
            }
            let pid = columns.get(1)?.trim().replace('.', "").parse().ok()?;
            Some(TableRow {
                pid,
                ppid: 0,
                paused: false,
                hits: vec![basename(image)],
            })
        })
        .collect()
}

fn origin_of(
    pid: u32,
    parents: &HashMap<u32, u32>,
    owned: &HashSet<u32>,
    integrated: &HashSet<u32>,
    app_pid: u32,
) -> Origin {
    let mut current = pid;
    for _ in 0..12 {
        if owned.contains(&current) {
            return Origin::Owned;
        }
        if integrated.contains(&current) {
            return Origin::Integrated;
        }
        // Processo lançado pelo próprio app (verificação de login, `--version`): não é atividade de agente.
        if app_pid != 0 && current == app_pid {
            return Origin::Helper;
        }
        let Some(parent) = parents.get(&current).copied() else {
            break;
        };
        if parent == 0 || parent == current {
            break;
        }
        current = parent;
    }
    Origin::External
}

#[cfg(test)]
fn match_rows(
    rows: &[TableRow],
    names: &[String],
    owned: &HashSet<u32>,
    integrated: &HashSet<u32>,
) -> Vec<AgentProcessMatch> {
    match_rows_for_app(rows, names, owned, integrated, 0)
}

/// `app_pid` é o processo da própria IDE: descendentes diretos dele que não pertencem a uma sessão/terminal são auxiliares
/// (consultas de status das CLIs) e não contam como execução de agente, nem "externa".
fn match_rows_for_app(
    rows: &[TableRow],
    names: &[String],
    owned: &HashSet<u32>,
    integrated: &HashSet<u32>,
    app_pid: u32,
) -> Vec<AgentProcessMatch> {
    if names.is_empty() {
        return Vec::new();
    }
    let parents: HashMap<u32, u32> = rows.iter().map(|row| (row.pid, row.ppid)).collect();
    let mut matches: Vec<AgentProcessMatch> = names
        .iter()
        .map(|name| AgentProcessMatch {
            executable: name.clone(),
            external: 0,
            integrated: 0,
            owned: 0,
            paused: 0,
        })
        .collect();
    for row in rows {
        let Some(name) = names
            .iter()
            .find(|name| row.hits.iter().any(|hit| hit == *name))
        else {
            continue;
        };
        let Some(slot) = matches.iter_mut().find(|slot| &slot.executable == name) else {
            continue;
        };
        if row.paused {
            slot.paused += 1;
            continue;
        }
        match origin_of(row.pid, &parents, owned, integrated, app_pid) {
            Origin::Helper => {}
            Origin::Owned => slot.owned += 1,
            Origin::Integrated => slot.integrated += 1,
            Origin::External => slot.external += 1,
        }
    }
    matches.retain(|slot| slot.external + slot.integrated + slot.owned + slot.paused > 0);
    matches
}

fn cactos_roots(state: &AppState) -> (HashSet<u32>, HashSet<u32>) {
    let mut owned = HashSet::new();
    let mut integrated = HashSet::new();
    if let Ok(agents) = state.agents.lock() {
        for session in agents.values() {
            if let Ok(child) = session.child.lock() {
                owned.insert(child.id());
            }
        }
    }
    if let Ok(processes) = state.processes.lock() {
        for process in processes.values() {
            if let Ok(child) = process.child.lock() {
                integrated.insert(child.id());
            }
        }
    }
    if let Ok(terminals) = state.terminals.lock() {
        for terminal in terminals.values() {
            if let Ok(child) = terminal.child.lock() {
                if let Some(pid) = child.process_id() {
                    integrated.insert(pid);
                }
            }
        }
    }
    (owned, integrated)
}

struct CachedScan {
    at: Instant,
    key: String,
    scan: AgentProcessScan,
}

fn cache() -> &'static Mutex<Option<CachedScan>> {
    static CACHE: OnceLock<Mutex<Option<CachedScan>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn unavailable(method: &str, reason: &str) -> AgentProcessScan {
    AgentProcessScan {
        available: false,
        reason: Some(reason.into()),
        observed_at: now_secs(),
        method: method.into(),
        matches: Vec::new(),
    }
}

#[cfg(unix)]
fn capture_table() -> Result<Vec<TableRow>, String> {
    let output = std::process::Command::new("ps")
        .args(["-axww", "-o", "pid=,ppid=,stat=,command="])
        .output()
        .map_err(|error| format!("ps indisponível: {error}"))?;
    if !output.status.success() {
        return Err("ps não listou os processos.".into());
    }
    Ok(parse_ps_table(&String::from_utf8_lossy(&output.stdout)))
}

#[cfg(windows)]
fn capture_table() -> Result<Vec<TableRow>, String> {
    let output = std::process::Command::new("tasklist")
        .args(["/FO", "CSV", "/NH"])
        .output()
        .map_err(|error| format!("tasklist indisponível: {error}"))?;
    if !output.status.success() {
        return Err("tasklist não listou os processos.".into());
    }
    Ok(parse_tasklist_csv(&String::from_utf8_lossy(&output.stdout)))
}

#[cfg(not(any(unix, windows)))]
fn capture_table() -> Result<Vec<TableRow>, String> {
    Err("Este sistema não tem uma fonte de processos suportada.".into())
}

fn method_name() -> &'static str {
    #[cfg(unix)]
    {
        "ps-name"
    }
    #[cfg(windows)]
    {
        "tasklist-image"
    }
    #[cfg(not(any(unix, windows)))]
    {
        "unavailable"
    }
}

/// `force` ignora o cache de 8 s. Nomes inválidos são ignorados; nada é executado além de `ps`/`tasklist`.
#[tauri::command]
pub(crate) async fn scan_agent_processes(
    executables: Vec<String>,
    force: bool,
    state: State<'_, AppState>,
) -> Result<AgentProcessScan, AppError> {
    let names = normalize_names(&executables);
    if names.is_empty() {
        return Ok(AgentProcessScan {
            available: true,
            reason: None,
            observed_at: now_secs(),
            method: "skipped".into(),
            matches: Vec::new(),
        });
    }
    let key = names.join("\n");
    if !force {
        if let Ok(guard) = cache().lock() {
            if let Some(cached) = guard.as_ref() {
                if cached.key == key && cached.at.elapsed().as_millis() < CACHE_TTL_MS {
                    return Ok(cached.scan.clone());
                }
            }
        }
    }
    let (owned, integrated) = cactos_roots(&state);
    let method = method_name();
    let rows = tokio::task::spawn_blocking(capture_table)
        .await
        .map_err(|error| AppError::Terminal(error.to_string()))?;
    let scan = match rows {
        Ok(rows) => AgentProcessScan {
            available: true,
            reason: None,
            observed_at: now_secs(),
            method: method.into(),
            matches: match_rows_for_app(&rows, &names, &owned, &integrated, std::process::id()),
        },
        Err(reason) => unavailable(method, &reason),
    };
    if scan.available {
        if let Ok(mut guard) = cache().lock() {
            *guard = Some(CachedScan {
                at: Instant::now(),
                key,
                scan: scan.clone(),
            });
        }
    }
    Ok(scan)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(line: &str) -> TableRow {
        parse_ps_table(line).into_iter().next().unwrap()
    }

    #[test]
    fn reconhece_cli_direta_empacotada_em_node_e_ignora_o_resto_da_linha() {
        let table = "\
300 1 S /usr/local/bin/node /opt/homebrew/bin/claude SEGREDO-NAO-VAZAR\n\
301 1 S /usr/local/bin/codex\n\
302 1 S /bin/echo claude esta no texto\n";
        let rows = parse_ps_table(table);
        let matches = match_rows(
            &rows,
            &["claude".into(), "codex".into()],
            &HashSet::new(),
            &HashSet::new(),
        );
        assert_eq!(
            matches
                .iter()
                .find(|m| m.executable == "claude")
                .unwrap()
                .external,
            1
        );
        assert_eq!(
            matches
                .iter()
                .find(|m| m.executable == "codex")
                .unwrap()
                .external,
            1
        );
        let json = serde_json::to_string(&matches).unwrap();
        assert!(!json.contains("SEGREDO"));
        assert!(!json.contains("esta no texto"));
        assert!(row("302 1 S /bin/echo claude")
            .hits
            .iter()
            .all(|hit| hit != "claude"));
    }

    #[test]
    fn separa_processo_da_ide_processo_externo_e_pausado() {
        let table = "\
100 1 S /Applications/Cactos.app/cactos\n\
200 100 S /bin/zsh\n\
300 200 S /usr/local/bin/claude\n\
400 1 S /usr/local/bin/gemini\n\
500 1 T /usr/local/bin/codex\n\
600 1 S /usr/local/bin/claude\n";
        let rows = parse_ps_table(table);
        let mut integrated = HashSet::new();
        integrated.insert(100);
        let mut owned = HashSet::new();
        owned.insert(600);
        let matches = match_rows(
            &rows,
            &["claude".into(), "gemini".into(), "codex".into()],
            &owned,
            &integrated,
        );
        let claude = matches.iter().find(|m| m.executable == "claude").unwrap();
        assert_eq!(
            (claude.integrated, claude.owned, claude.external),
            (1, 1, 0)
        );
        assert_eq!(
            matches
                .iter()
                .find(|m| m.executable == "gemini")
                .unwrap()
                .external,
            1
        );
        assert_eq!(
            matches
                .iter()
                .find(|m| m.executable == "codex")
                .unwrap()
                .paused,
            1
        );
    }

    #[test]
    fn processo_que_saiu_nao_permanece_e_nome_invalido_e_recusado() {
        let rows = parse_ps_table("10 1 S /usr/bin/vim\n");
        assert!(match_rows(&rows, &["claude".into()], &HashSet::new(), &HashSet::new()).is_empty());
        assert!(!valid_scan_name("../claude"));
        assert!(!valid_scan_name("claude;rm"));
        assert!(
            normalize_names(&["/usr/bin/Claude.EXE".into(), "claude".into(), "a b".into()])
                .eq(&["claude".to_string()])
        );
    }

    #[test]
    fn tasklist_so_usa_o_nome_da_imagem() {
        let csv = "\"claude.exe\",\"4321\",\"Console\",\"1\",\"20.000 K\"\n\"node.exe\",\"9\",\"Console\",\"1\",\"1 K\"\n";
        let rows = parse_tasklist_csv(csv);
        let matches = match_rows(&rows, &["claude".into()], &HashSet::new(), &HashSet::new());
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].executable, "claude");
        assert!(
            match_rows(&rows, &["node".into()], &HashSet::new(), &HashSet::new())
                .iter()
                .any(|item| item.executable == "node")
        );
        assert!(!serde_json::to_string(&matches).unwrap().contains("20.000"));
    }

    #[test]
    fn vinte_nomes_em_milhares_de_linhas_continuam_baratos() {
        let mut table = String::new();
        for pid in 1..3000 {
            table.push_str(&format!("{pid} 1 S /usr/bin/sleep {pid}\n"));
        }
        table.push_str("4000 1 S /usr/local/bin/claude\n");
        let names: Vec<String> = (0..20)
            .map(|n| format!("agent{n}"))
            .chain(["claude".into()])
            .collect();
        let started = Instant::now();
        let matches = match_rows(
            &parse_ps_table(&table),
            &names,
            &HashSet::new(),
            &HashSet::new(),
        );
        assert!(started.elapsed().as_millis() < 200);
        assert_eq!(matches.len(), 1);
    }

    #[test]
    fn processo_auxiliar_lancado_pelo_proprio_app_nao_conta_como_execucao_externa() {
        // pid 100 = IDE; 101 = `claude auth status` lançado por ela; 300 = claude de um terminal externo (pai 1);
        // 200 = terminal da IDE e 201 = claude dentro dele (integrado).
        let table = "100 1 S /Applications/Cactos IDE.app/Contents/MacOS/cactos-ide\n101 100 S /Users/x/.local/bin/claude auth status\n200 100 S /bin/zsh\n201 200 S /Users/x/.local/bin/claude\n300 1 S /Users/x/.local/bin/claude";
        let rows = parse_ps_table(table);
        let integrated: HashSet<u32> = [200].into_iter().collect();
        let with_app =
            match_rows_for_app(&rows, &["claude".into()], &HashSet::new(), &integrated, 100);
        assert_eq!(
            (
                with_app[0].external,
                with_app[0].integrated,
                with_app[0].owned
            ),
            (1, 1, 0)
        );
        // sem conhecer o pid do app (comportamento antigo) o auxiliar viraria um falso "externo"
        let legacy = match_rows(&rows, &["claude".into()], &HashSet::new(), &integrated);
        assert_eq!(legacy[0].external, 2);
        // só o auxiliar rodando: nenhuma atividade
        let only_helper = parse_ps_table("100 1 S /Applications/Cactos IDE.app/Contents/MacOS/cactos-ide\n101 100 S /Users/x/.local/bin/codex login status");
        assert!(match_rows_for_app(
            &only_helper,
            &["codex".into()],
            &HashSet::new(),
            &HashSet::new(),
            100
        )
        .is_empty());
    }
}
