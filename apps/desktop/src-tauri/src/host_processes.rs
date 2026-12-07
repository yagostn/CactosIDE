//! Descoberta de portas TCP em escuta e encerramento seguro de processos do host local.
//!
//! Princípios: somente leitura por padrão; encerrar exige o PID *e* a assinatura do processo
//! (início + linha de comando) observada pela interface, evitando reuso de PID; processos de
//! sistema, de outros usuários e a própria IDE (e seus ancestrais) são sempre protegidos.

use super::AppError;
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ListeningPort {
    pub pid: u32,
    pub process_name: String,
    pub command: String,
    pub user: String,
    pub protocol: String,
    pub address: String,
    pub port: u16,
    pub started_at: Option<String>,
    pub uptime: Option<String>,
    pub cwd: Option<String>,
    /// Identifica este processo específico (início + comando) para validar o PID no encerramento.
    pub signature: String,
    /// Processo suspenso (SIGSTOP): continua vivo, mantém memória e portas, mas não responde.
    pub paused: bool,
    pub owned_by_current_user: bool,
    /// Motivo pelo qual o encerramento é bloqueado; `None` quando permitido.
    pub protected_reason: Option<String>,
    /// Conexões abertas nesta porta no momento da leitura.
    pub connections: u32,
    /// Programas locais do outro lado dessas conexões.
    pub clients: Vec<String>,
    /// Aplicativo que deu origem ao processo (ancestral mais próximo que é um `.app`).
    pub launched_by: Option<String>,
}

/// De `lsof -sTCP:ESTABLISHED -F pcn`: por (pid, porta local), quantas conexões chegam e de quais programas locais.
pub(crate) fn parse_connections(output: &str) -> HashMap<(u32, u16), (u32, Vec<String>)> {
    let (mut pid, mut command) = (0u32, String::new());
    let mut ends = Vec::new();
    for line in output.lines() {
        match line.split_at_checked(1) {
            Some(("p", value)) => pid = value.parse().unwrap_or(0),
            Some(("c", value)) => command = value.to_string(),
            Some(("n", value)) => {
                let Some((local, remote)) = value.split_once("->") else {
                    continue;
                };
                if let (Some((_, local)), Some((_, remote))) =
                    (split_address_port(local), split_address_port(remote))
                {
                    ends.push((pid, command.clone(), local, remote));
                }
            }
            _ => {}
        }
    }
    let mut result: HashMap<(u32, u16), (u32, Vec<String>)> = HashMap::new();
    for (pid, _, local, remote) in &ends {
        let entry = result.entry((*pid, *local)).or_default();
        entry.0 += 1;
        if let Some((_, client, _, _)) = ends
            .iter()
            .find(|(_, _, from, to)| from == remote && to == local)
        {
            if !entry.1.contains(client) {
                entry.1.push(client.clone());
            }
        }
    }
    result
}

/// "/Applications/Orca.app/Contents/..." -> "Orca".
pub(crate) fn app_name(command: &str) -> Option<String> {
    if !command.starts_with('/') {
        return None;
    }
    let bundle = &command[..command.find(".app/")?];
    bundle.rsplit('/').next().map(ToString::to_string)
}

/// Sobe a árvore de processos (pid -> (pai, comando)) até achar quem é um aplicativo.
#[cfg(unix)]
fn launcher(table: &HashMap<u32, (u32, String)>, pid: u32, ide_pid: u32) -> Option<String> {
    let mut current = pid;
    for _ in 0..32 {
        let (parent, command) = table.get(&current)?;
        if current == ide_pid && current != pid {
            return Some("Cactos IDE".into());
        }
        if let Some(name) = app_name(command) {
            return Some(name);
        }
        if *parent <= 1 {
            return None;
        }
        current = *parent;
    }
    None
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminateOutcome {
    pub signal: String,
    pub still_running: bool,
}

/// Uma conexão em escuta extraída de `lsof -F`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RawListener {
    pub pid: u32,
    pub command: String,
    pub user: String,
    pub address: String,
    pub port: u16,
}

/// Interpreta a saída `lsof -nP -iTCP -sTCP:LISTEN -F pcLn`.
pub(crate) fn parse_lsof_listeners(output: &str) -> Vec<RawListener> {
    let mut listeners = Vec::new();
    let (mut pid, mut command, mut user) = (None::<u32>, String::new(), String::new());
    for line in output.lines() {
        let Some(tag) = line.chars().next() else {
            continue;
        };
        let value = &line[tag.len_utf8()..];
        match tag {
            'p' => {
                pid = value.parse().ok();
                command.clear();
                user.clear();
            }
            'c' => command = value.to_string(),
            'L' => user = value.to_string(),
            'n' => {
                let Some(pid) = pid else { continue };
                let Some((address, port)) = split_address_port(value) else {
                    continue;
                };
                let listener = RawListener {
                    pid,
                    command: command.clone(),
                    user: user.clone(),
                    address,
                    port,
                };
                if !listeners.contains(&listener) {
                    listeners.push(listener);
                }
            }
            _ => {}
        }
    }
    listeners
}

/// "*:3000", "127.0.0.1:5173", "[::1]:8080" -> (endereço, porta).
pub(crate) fn split_address_port(name: &str) -> Option<(String, u16)> {
    let name = name.split(" (").next()?.trim();
    let (address, port) = name.rsplit_once(':')?;
    let port = port.parse().ok()?;
    let address = match address {
        "*" => "0.0.0.0".to_string(),
        other => other
            .trim_start_matches('[')
            .trim_end_matches(']')
            .to_string(),
    };
    Some((address, port))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PsEntry {
    pub pid: u32,
    pub uid: u32,
    pub ppid: u32,
    /// Código de estado do `ps` (ex.: `S`, `R`, `T` = suspenso).
    pub stat: String,
    pub etime: String,
    pub started: String,
    pub command: String,
}

/// Interpreta `ps -ww -o pid=,ppid=,uid=,stat=,etime=,lstart=,command=` (lstart ocupa 5 campos).
pub(crate) fn parse_ps(output: &str) -> Vec<PsEntry> {
    output
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let pid = fields.next()?.parse().ok()?;
            let ppid = fields.next()?.parse().ok()?;
            let uid = fields.next()?.parse().ok()?;
            let stat = fields.next()?.to_string();
            let etime = fields.next()?.to_string();
            let started = (0..5)
                .map(|_| fields.next())
                .collect::<Option<Vec<_>>>()?
                .join(" ");
            let command = fields.collect::<Vec<_>>().join(" ");
            Some(PsEntry {
                pid,
                uid,
                ppid,
                stat,
                etime,
                started,
                command,
            })
        })
        .collect()
}

pub(crate) fn signature(entry: &PsEntry) -> String {
    format!("{}|{}", entry.started, entry.command)
}

const PROTECTED_PATH_PREFIXES: &[&str] = &[
    "/System/",
    "/usr/libexec/",
    "/usr/sbin/",
    "/usr/bin/",
    "/sbin/",
    "/bin/",
    "/Library/Apple/",
    "/lib/systemd/",
    "/usr/lib/systemd/",
];
const PROTECTED_NAMES: &[&str] = &[
    "launchd",
    "systemd",
    "init",
    "WindowServer",
    "loginwindow",
    "ControlCenter",
    "rapportd",
    "sharingd",
    "Finder",
    "Dock",
    "sshd",
    "mDNSResponder",
    "airplayd",
    "cupsd",
];

/// `Some(motivo)` quando o encerramento deve ser bloqueado.
pub(crate) fn protection_reason(
    entry: &PsEntry,
    process_name: &str,
    current_uid: u32,
    ide_pid: u32,
    ide_ancestors: &[u32],
) -> Option<String> {
    if entry.pid <= 1 {
        return Some("Processo essencial do sistema.".into());
    }
    if entry.pid == ide_pid {
        return Some("Esta é a própria Cactos IDE.".into());
    }
    if ide_ancestors.contains(&entry.pid) {
        return Some("Processo que iniciou a Cactos IDE.".into());
    }
    if entry.uid != current_uid {
        return Some("Pertence a outro usuário; a IDE não tem permissão para encerrá-lo.".into());
    }
    let executable = entry.command.split_whitespace().next().unwrap_or("");
    if PROTECTED_PATH_PREFIXES
        .iter()
        .any(|prefix| executable.starts_with(prefix))
        || PROTECTED_NAMES.contains(&process_name)
    {
        return Some("Processo do sistema operacional.".into());
    }
    None
}

fn current_uid() -> u32 {
    #[cfg(unix)]
    {
        // SAFETY: getuid não tem pré-condições e não falha.
        unsafe { libc::getuid() }
    }
    #[cfg(not(unix))]
    {
        0
    }
}

#[cfg(unix)]
fn run_tool(program: &str, args: &[&str]) -> Result<String, AppError> {
    let output = std::process::Command::new(program)
        .args(args)
        .output()
        .map_err(|error| AppError::Terminal(format!("{program} indisponível: {error}")))?;
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[cfg(unix)]
fn ps_for(pids: &[u32]) -> Result<Vec<PsEntry>, AppError> {
    if pids.is_empty() {
        return Ok(Vec::new());
    }
    let list = pids
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    Ok(parse_ps(&run_tool(
        "ps",
        &[
            "-ww",
            "-o",
            "pid=,ppid=,uid=,stat=,etime=,lstart=,command=",
            "-p",
            &list,
        ],
    )?))
}

#[cfg(unix)]
fn ancestors_of_current() -> Vec<u32> {
    let mut ancestors = Vec::new();
    let mut pid = std::process::id();
    for _ in 0..32 {
        let Ok(entries) = ps_for(&[pid]) else { break };
        let Some(entry) = entries.first() else { break };
        if entry.ppid <= 1 || ancestors.contains(&entry.ppid) {
            break;
        }
        ancestors.push(entry.ppid);
        pid = entry.ppid;
    }
    ancestors
}

#[cfg(unix)]
fn cwd_for(pids: &[u32]) -> HashMap<u32, String> {
    let mut map = HashMap::new();
    if pids.is_empty() {
        return map;
    }
    let list = pids
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let Ok(output) = run_tool("lsof", &["-nP", "-a", "-d", "cwd", "-p", &list, "-Fpn"]) else {
        return map;
    };
    let mut pid = None;
    for line in output.lines() {
        match line.split_at_checked(1) {
            Some(("p", value)) => pid = value.parse::<u32>().ok(),
            Some(("n", value)) => {
                if let Some(pid) = pid {
                    map.insert(pid, value.to_string());
                }
            }
            _ => {}
        }
    }
    map
}

fn short_name(command: &str, fallback: &str) -> String {
    let executable = command.split_whitespace().next().unwrap_or("");
    let name = executable.rsplit('/').next().unwrap_or("");
    if name.is_empty() {
        fallback.to_string()
    } else {
        name.to_string()
    }
}

#[cfg(unix)]
pub(crate) fn discover_listening_ports() -> Result<Vec<ListeningPort>, AppError> {
    let raw = parse_lsof_listeners(&run_tool(
        "lsof",
        &["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcLn"],
    )?);
    let mut pids = raw.iter().map(|listener| listener.pid).collect::<Vec<_>>();
    pids.sort_unstable();
    pids.dedup();
    let details = ps_for(&pids)?
        .into_iter()
        .map(|entry| (entry.pid, entry))
        .collect::<HashMap<_, _>>();
    let cwds = cwd_for(&pids);
    // Detalhes extras: se falharem, a lista de portas continua funcionando.
    let connections = parse_connections(
        &run_tool("lsof", &["-nP", "-iTCP", "-sTCP:ESTABLISHED", "-F", "pcn"]).unwrap_or_default(),
    );
    let table: HashMap<u32, (u32, String)> =
        run_tool("ps", &["-A", "-ww", "-o", "pid=,ppid=,command="])
            .unwrap_or_default()
            .lines()
            .filter_map(|line| {
                let (pid, rest) = line.trim().split_once(char::is_whitespace)?;
                let (ppid, command) = rest.trim_start().split_once(char::is_whitespace)?;
                Some((
                    pid.parse().ok()?,
                    (ppid.parse().ok()?, command.trim().to_string()),
                ))
            })
            .collect();
    let uid = current_uid();
    let ide_pid = std::process::id();
    let ancestors = ancestors_of_current();
    let mut ports = raw
        .into_iter()
        .filter_map(|listener| {
            let entry = details.get(&listener.pid)?;
            // O caminho de um `.app` pode ter espaços; nesse caso o nome vem do pacote.
            let name = app_name(&entry.command)
                .unwrap_or_else(|| short_name(&entry.command, &listener.command));
            let (open, clients) = connections
                .get(&(listener.pid, listener.port))
                .cloned()
                .unwrap_or_default();
            Some(ListeningPort {
                connections: open,
                clients,
                launched_by: launcher(&table, listener.pid, ide_pid),
                pid: listener.pid,
                protected_reason: protection_reason(entry, &name, uid, ide_pid, &ancestors),
                process_name: name,
                command: entry.command.clone(),
                user: listener.user,
                protocol: "TCP".into(),
                address: listener.address,
                port: listener.port,
                started_at: Some(entry.started.clone()),
                uptime: Some(entry.etime.clone()),
                cwd: cwds.get(&listener.pid).cloned(),
                signature: signature(entry),
                paused: entry.stat.starts_with('T'),
                owned_by_current_user: entry.uid == uid,
            })
        })
        .collect::<Vec<_>>();
    ports.sort_by_key(|port| (port.port, port.pid));
    Ok(ports)
}

#[cfg(not(unix))]
pub(crate) fn discover_listening_ports() -> Result<Vec<ListeningPort>, AppError> {
    Err(AppError::Terminal(
        "A descoberta de portas ainda não está disponível neste sistema operacional.".into(),
    ))
}

/// Encerra um processo após revalidar PID, assinatura e proteções.
/// `force = false` envia SIGTERM (encerramento gracioso); `force = true` envia SIGKILL.
#[cfg(unix)]
pub(crate) fn terminate(
    pid: u32,
    expected_signature: &str,
    force: bool,
) -> Result<TerminateOutcome, AppError> {
    let Some(entry) = ps_for(&[pid])?.into_iter().next() else {
        return Err(AppError::Permission("O processo não existe mais.".into()));
    };
    if signature(&entry) != expected_signature {
        return Err(AppError::Permission(
            "O PID agora pertence a outro processo; atualize a lista antes de encerrar.".into(),
        ));
    }
    let name = short_name(&entry.command, "");
    if let Some(reason) = protection_reason(
        &entry,
        &name,
        current_uid(),
        std::process::id(),
        &ancestors_of_current(),
    ) {
        return Err(AppError::Permission(reason));
    }
    let (signal, label) = if force {
        (libc::SIGKILL, "KILL")
    } else {
        (libc::SIGTERM, "TERM")
    };
    // SAFETY: PID validado acima (assinatura, dono e proteções); kill apenas envia um sinal.
    let result = unsafe { libc::kill(pid as libc::pid_t, signal) };
    if result != 0 {
        return Err(AppError::Permission(format!(
            "Não foi possível enviar o sinal: {}",
            std::io::Error::last_os_error()
        )));
    }
    // Um processo suspenso só trata o SIGTERM depois de retomado.
    if !force && entry.stat.starts_with('T') {
        // SAFETY: mesmo PID validado acima.
        unsafe { libc::kill(pid as libc::pid_t, libc::SIGCONT) };
    }
    let mut still_running = true;
    for _ in 0..15 {
        std::thread::sleep(std::time::Duration::from_millis(100));
        // SAFETY: sinal 0 apenas testa a existência do processo.
        if unsafe { libc::kill(pid as libc::pid_t, 0) } != 0 {
            still_running = false;
            break;
        }
        // Zumbis ainda respondem a kill(0): consideramos encerrado se o ps não o lista mais com o mesmo comando.
        if ps_for(&[pid])
            .map(|found| found.first().map(signature) != Some(expected_signature.to_string()))
            .unwrap_or(false)
        {
            still_running = false;
            break;
        }
    }
    Ok(TerminateOutcome {
        signal: label.into(),
        still_running,
    })
}

/// Valida PID + assinatura + proteções e devolve a entrada atual do processo.
#[cfg(unix)]
fn guarded_entry(pid: u32, expected_signature: &str) -> Result<PsEntry, AppError> {
    let Some(entry) = ps_for(&[pid])?.into_iter().next() else {
        return Err(AppError::Permission("O processo não existe mais.".into()));
    };
    if signature(&entry) != expected_signature {
        return Err(AppError::Permission(
            "O PID agora pertence a outro processo; atualize a lista antes de continuar.".into(),
        ));
    }
    let name = short_name(&entry.command, "");
    if let Some(reason) = protection_reason(
        &entry,
        &name,
        current_uid(),
        std::process::id(),
        &ancestors_of_current(),
    ) {
        return Err(AppError::Permission(reason));
    }
    Ok(entry)
}

/// Pausa (SIGSTOP) ou retoma (SIGCONT). Diferente de encerrar: o processo continua vivo e mantém as portas.
#[cfg(unix)]
pub(crate) fn set_paused(
    pid: u32,
    expected_signature: &str,
    pause: bool,
) -> Result<bool, AppError> {
    let entry = guarded_entry(pid, expected_signature)?;
    let paused_now = entry.stat.starts_with('T');
    if pause == paused_now {
        return Ok(paused_now);
    }
    let signal = if pause { libc::SIGSTOP } else { libc::SIGCONT };
    // SAFETY: PID validado por guarded_entry; kill apenas envia um sinal de controle de job.
    if unsafe { libc::kill(pid as libc::pid_t, signal) } != 0 {
        return Err(AppError::Permission(format!(
            "Não foi possível enviar o sinal: {}",
            std::io::Error::last_os_error()
        )));
    }
    for _ in 0..20 {
        std::thread::sleep(std::time::Duration::from_millis(50));
        if let Some(current) = ps_for(&[pid])?.into_iter().next() {
            if current.stat.starts_with('T') == pause {
                return Ok(pause);
            }
        }
    }
    Err(AppError::Permission(
        "O sistema não confirmou a mudança de estado do processo.".into(),
    ))
}

#[cfg(not(unix))]
pub(crate) fn set_paused(_pid: u32, _signature: &str, _pause: bool) -> Result<bool, AppError> {
    Err(AppError::Permission(
        "Pausar processos ainda não está disponível neste sistema operacional.".into(),
    ))
}

#[cfg(not(unix))]
pub(crate) fn terminate(
    _pid: u32,
    _signature: &str,
    _force: bool,
) -> Result<TerminateOutcome, AppError> {
    Err(AppError::Permission(
        "O encerramento de processos ainda não está disponível neste sistema operacional.".into(),
    ))
}

#[tauri::command]
pub(crate) async fn list_listening_ports() -> Result<Vec<ListeningPort>, AppError> {
    tokio::task::spawn_blocking(discover_listening_ports)
        .await
        .map_err(|error| AppError::Terminal(error.to_string()))?
}

#[tauri::command]
pub(crate) async fn terminate_host_process(
    pid: u32,
    signature: String,
    force: bool,
) -> Result<TerminateOutcome, AppError> {
    tokio::task::spawn_blocking(move || terminate(pid, &signature, force))
        .await
        .map_err(|error| AppError::Terminal(error.to_string()))?
}

#[tauri::command]
pub(crate) async fn pause_host_process(
    pid: u32,
    signature: String,
    pause: bool,
) -> Result<bool, AppError> {
    tokio::task::spawn_blocking(move || set_paused(pid, &signature, pause))
        .await
        .map_err(|error| AppError::Terminal(error.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conta_conexoes_por_porta_e_identifica_o_cliente() {
        let found = parse_connections(
            "p10\ncnode\nn127.0.0.1:5173->127.0.0.1:60000\np20\ncBrave\nn127.0.0.1:60000->127.0.0.1:5173\n",
        );
        assert_eq!(found[&(10, 5173)], (1, vec!["Brave".to_string()]));
        assert_eq!(
            app_name("/Applications/Orca.app/Contents/MacOS/Orca --x").as_deref(),
            Some("Orca")
        );
        assert_eq!(app_name("/usr/local/bin/node vite"), None);
        assert_eq!(
            app_name("/Users/x/Library/Application Support/Figma/FigmaAgent.app/Contents/MacOS/figma_agent").as_deref(),
            Some("FigmaAgent")
        );
    }

    #[test]
    fn interpreta_lsof_com_ipv4_ipv6_e_curinga() {
        let output = "p123\ncnode\nLyago\nn*:3000\nn127.0.0.1:5173\nn[::1]:8080\np456\ncpostgres\nLyago\nn*:5432\nn*:5432\n";
        let listeners = parse_lsof_listeners(output);
        assert_eq!(listeners.len(), 4);
        assert_eq!(listeners[0].address, "0.0.0.0");
        assert_eq!(listeners[1].port, 5173);
        assert_eq!(listeners[2].address, "::1");
        assert_eq!(listeners[3].command, "postgres");
        assert_eq!(
            split_address_port("*:80 (LISTEN)"),
            Some(("0.0.0.0".into(), 80))
        );
        assert_eq!(split_address_port("sem-porta"), None);
    }

    #[test]
    fn interpreta_ps_com_lstart_de_cinco_campos_e_comando_com_espacos() {
        let output = "  812     1   501 Ss 01:02:03 Mon Oct 26 09:56:12 2026 /usr/local/bin/node server.js --port 3000\n";
        let entries = parse_ps(output);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].stat, "Ss");
        assert_eq!(entries[0].started, "Mon Oct 26 09:56:12 2026");
        assert_eq!(
            entries[0].command,
            "/usr/local/bin/node server.js --port 3000"
        );
        assert_eq!(
            signature(&entries[0]),
            "Mon Oct 26 09:56:12 2026|/usr/local/bin/node server.js --port 3000"
        );
    }

    fn entry(pid: u32, uid: u32, command: &str) -> PsEntry {
        PsEntry {
            pid,
            uid,
            ppid: 100,
            stat: "S".into(),
            etime: "00:01".into(),
            started: "x".into(),
            command: command.into(),
        }
    }

    #[test]
    fn protege_sistema_ide_ancestrais_e_outros_usuarios() {
        let name = |c: &str| short_name(c, "");
        let reason = |e: &PsEntry| protection_reason(e, &name(&e.command), 501, 900, &[800]);
        assert!(reason(&entry(1, 0, "/sbin/launchd")).is_some());
        assert!(reason(&entry(900, 501, "/Applications/Cactos.app/x")).is_some());
        assert!(reason(&entry(800, 501, "/bin/zsh")).is_some());
        assert!(reason(&entry(300, 0, "/usr/local/bin/node a.js")).is_some());
        assert!(reason(&entry(
            301,
            501,
            "/System/Library/CoreServices/ControlCenter"
        ))
        .is_some());
        assert!(reason(&entry(302, 501, "/Applications/Foo.app/ControlCenter")).is_some());
        assert!(reason(&entry(303, 501, "/usr/local/bin/node server.js")).is_none());
        assert!(reason(&entry(304, 501, "/Users/a/.nvm/bin/python3 -m http.server")).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn detecta_a_porta_do_proprio_processo_como_protegida() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("abrir porta");
        let port = listener.local_addr().unwrap().port();
        let ports = discover_listening_ports().expect("descobrir portas");
        let own = ports
            .iter()
            .find(|candidate| candidate.pid == std::process::id() && candidate.port == port)
            .expect("a porta do teste deve aparecer");
        assert_eq!(own.address, "127.0.0.1");
        assert!(
            own.protected_reason.is_some(),
            "a própria IDE deve ser protegida"
        );
        let error =
            terminate(own.pid, &own.signature, false).expect_err("não pode encerrar a si mesmo");
        assert!(error.to_string().contains("própria Cactos IDE"));
    }

    #[cfg(unix)]
    #[test]
    fn encerra_somente_o_servidor_descartavel_e_rejeita_assinatura_antiga() {
        use std::io::{BufRead, BufReader};
        let script = "import socket,time\ns=socket.socket()\ns.bind(('127.0.0.1',0))\ns.listen()\nprint(s.getsockname()[1],flush=True)\ntime.sleep(60)";
        let Ok(mut child) = std::process::Command::new("python3")
            .args(["-c", script])
            .stdout(std::process::Stdio::piped())
            .spawn()
        else {
            eprintln!("python3 indisponível; teste ignorado");
            return;
        };
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        let port: u16 = line.trim().parse().expect("porta do servidor");
        let found = discover_listening_ports()
            .expect("descobrir portas")
            .into_iter()
            .find(|candidate| candidate.pid == child.id() && candidate.port == port)
            .expect("o servidor descartável deve aparecer");
        assert!(
            found.protected_reason.is_none(),
            "{:?}",
            found.protected_reason
        );

        let stale =
            terminate(found.pid, "outra|assinatura", false).expect_err("assinatura divergente");
        assert!(stale.to_string().contains("outro processo"));
        assert!(
            child.try_wait().unwrap().is_none(),
            "o processo não pode ter sido encerrado"
        );

        let outcome = terminate(found.pid, &found.signature, false).expect("encerrar com SIGTERM");
        assert_eq!(outcome.signal, "TERM");
        let _ = child.wait();
        assert!(
            !discover_listening_ports()
                .unwrap()
                .iter()
                .any(|candidate| candidate.pid == found.pid && candidate.port == port),
            "a porta deve ser liberada"
        );
    }

    #[cfg(unix)]
    #[test]
    fn pausa_e_retoma_sem_encerrar_e_encerra_um_processo_pausado() {
        use std::io::{BufRead, BufReader};
        let script = "import socket,time\ns=socket.socket()\ns.bind(('127.0.0.1',0))\ns.listen()\nprint(s.getsockname()[1],flush=True)\ntime.sleep(60)";
        let Ok(mut child) = std::process::Command::new("python3")
            .args(["-c", script])
            .stdout(std::process::Stdio::piped())
            .spawn()
        else {
            eprintln!("python3 indisponível; teste ignorado");
            return;
        };
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        let port: u16 = line.trim().parse().unwrap();
        let pid = child.id();
        let find = || {
            discover_listening_ports()
                .unwrap()
                .into_iter()
                .find(|c| c.pid == pid && c.port == port)
        };
        let found = find().expect("servidor deve aparecer");
        assert!(!found.paused);

        assert!(set_paused(found.pid, &found.signature, true).unwrap());
        let paused = find().expect("pausado continua com a porta aberta");
        assert!(paused.paused, "deve ser reportado como pausado");
        assert!(child.try_wait().unwrap().is_none(), "pausar não encerra");
        assert!(
            set_paused(found.pid, "outra|assinatura", false).is_err(),
            "assinatura divergente é recusada"
        );
        assert!(paused.protected_reason.is_none());

        assert!(!set_paused(found.pid, &found.signature, false).unwrap());
        assert!(!find().expect("retomado").paused);

        // Encerrar um processo pausado: o SIGTERM é entregue depois do SIGCONT.
        set_paused(found.pid, &found.signature, true).unwrap();
        let outcome = terminate(found.pid, &found.signature, false).expect("encerrar pausado");
        assert_eq!(outcome.signal, "TERM");
        let _ = child.wait();
        assert!(find().is_none(), "a porta deve ser liberada");
    }

    #[cfg(unix)]
    #[test]
    fn nao_pausa_a_propria_ide_nem_processos_de_sistema() {
        let own = ps_for(&[std::process::id()]).unwrap().remove(0);
        let error = set_paused(own.pid, &signature(&own), true).expect_err("própria IDE");
        assert!(error.to_string().contains("própria Cactos IDE"));
        let init = ps_for(&[1]).unwrap().remove(0);
        assert!(set_paused(1, &signature(&init), true).is_err());
    }
}
