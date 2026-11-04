//! Checkpoints e controle de conflitos sobre Git, sem tocar no histórico do usuário.
//!
//! Um checkpoint é um *snapshot* do diretório de trabalho (arquivos rastreados + novos, respeitando `.gitignore`):
//! uma árvore Git gravada com um índice TEMPORÁRIO (`GIT_INDEX_FILE`) e referenciada por `refs/cactos/checkpoints/<id>`.
//! Não cria branch, não faz commit no histórico, não altera o índice nem os arquivos do usuário. Restaurar é uma
//! operação explícita que sempre cria antes um checkpoint "antes de restaurar" (então o restore também é desfazível).
//!
//! Conflitos: `git merge-tree --write-tree` simula o merge de duas branches/worktrees SEM mexer em nada e lista os
//! arquivos em conflito; `overlap` cruza os arquivos alterados por duas tarefas.

use super::*;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const REF_PREFIX: &str = "refs/cactos/checkpoints";
/// Arquivos maiores que isto não entram no snapshot (ficam listados como excluídos).
const MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;
const MAX_CHANGES: usize = 2000;
const MAX_TEXT_BYTES: usize = 2 * 1024 * 1024;
const MAX_DIFF_BYTES: usize = 200 * 1024;
const MAX_CHECKPOINTS: usize = 500;

fn fail(message: impl Into<String>) -> AppError {
    AppError::Git(message.into())
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    pub id: String,
    pub label: String,
    pub reason: String,
    pub created_at: String,
    pub agent_id: Option<String>,
    pub task_id: Option<String>,
    pub commit: String,
    /// HEAD no momento do snapshot (None em repositório sem commits).
    pub base_commit: Option<String>,
    /// Arquivos grandes demais que ficaram de fora do snapshot.
    pub excluded: Vec<String>,
    /// Criado automaticamente (antes de uma sessão de agente ou de uma restauração).
    pub auto: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointResult {
    pub checkpoint: Checkpoint,
    /// O diretório de trabalho já era idêntico ao último checkpoint: nenhum novo foi criado.
    pub deduplicated: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub path: String,
    /// "modified" | "added" (existe agora, não existia no checkpoint) | "deleted" (existia, sumiu).
    pub status: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RestoreReport {
    /// Checkpoint criado automaticamente antes de restaurar (desfaz esta restauração).
    pub pre_checkpoint_id: String,
    pub restored: usize,
    pub removed: usize,
    /// Arquivos criados depois do checkpoint e mantidos (você não pediu para removê-los).
    pub kept_new: usize,
}

// ---------------------------------------------------------------------------------------------------------------
// Git de baixo nível
// ---------------------------------------------------------------------------------------------------------------

struct Repo {
    root: PathBuf,
    git_dir: PathBuf,
}

fn git(
    repo: &Repo,
    args: &[&str],
    env: &[(&str, &str)],
    input: Option<&[u8]>,
) -> Result<Vec<u8>, AppError> {
    let mut command = Command::new("git");
    command
        .current_dir(&repo.root)
        .args(args)
        .env("LC_ALL", "C")
        .env("GIT_OPTIONAL_LOCKS", "0");
    for (key, value) in env {
        command.env(key, value);
    }
    command
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| fail(format!("não foi possível executar o git: {error}")))?;
    if let Some(bytes) = input {
        use std::io::Write;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(bytes)?;
        }
    }
    let output = child.wait_with_output()?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(fail(format!(
            "git {} falhou: {}",
            args.first().unwrap_or(&""),
            stderr.lines().next().unwrap_or("sem detalhes")
        )));
    }
    Ok(output.stdout)
}

fn git_text(repo: &Repo, args: &[&str], env: &[(&str, &str)]) -> Result<String, AppError> {
    Ok(String::from_utf8_lossy(&git(repo, args, env, None)?)
        .trim()
        .to_string())
}

/// O projeto precisa ser a raiz de um repositório Git (checkpoints são por árvore de trabalho/worktree).
fn open_repo(project_path: &str) -> Result<Repo, AppError> {
    if project_path.starts_with("ssh://") {
        return Err(fail(
            "checkpoints ainda não estão disponíveis para projetos em hosts SSH",
        ));
    }
    let root = project_root(project_path)?;
    let probe = Repo {
        root: root.clone(),
        git_dir: root.clone(),
    };
    let top = git_text(&probe, &["rev-parse", "--show-toplevel"], &[]).map_err(|_| {
        fail("checkpoints exigem um repositório Git: rode `git init` neste projeto")
    })?;
    let top = std::fs::canonicalize(top)?;
    if top != std::fs::canonicalize(&root)? {
        return Err(fail(
            "o projeto precisa ser a raiz do repositório Git para criar checkpoints",
        ));
    }
    let git_dir = git_text(&probe, &["rev-parse", "--absolute-git-dir"], &[])?;
    Ok(Repo {
        root,
        git_dir: PathBuf::from(git_dir),
    })
}

fn valid_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    bytes.len() == 22
        && bytes[8] == b'T'
        && bytes[15] == b'-'
        && bytes[..8].iter().all(u8::is_ascii_digit)
        && bytes[9..15].iter().all(u8::is_ascii_digit)
        && bytes[16..]
            .iter()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
}

/// Caminho relativo seguro dentro do projeto (sem `..`, sem absoluto, sem `.git`).
fn safe_relative(path: &str) -> Result<&str, AppError> {
    let p = Path::new(path);
    let bad = path.is_empty()
        || p.is_absolute()
        || path.contains('\0')
        || p.components().any(|c| {
            matches!(
                c,
                std::path::Component::ParentDir
                    | std::path::Component::Prefix(_)
                    | std::path::Component::RootDir
            )
        })
        || p.components().any(|c| c.as_os_str() == ".git");
    if bad {
        return Err(fail(format!("caminho inválido: {path}")));
    }
    Ok(path)
}

struct TempIndex(PathBuf);
impl TempIndex {
    fn new(repo: &Repo) -> Self {
        Self(
            repo.git_dir
                .join(format!("cactos-index-{}", Uuid::new_v4().simple())),
        )
    }
    fn path(&self) -> String {
        self.0.display().to_string()
    }
}
impl Drop for TempIndex {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn has_head(repo: &Repo) -> bool {
    git(
        repo,
        &["rev-parse", "--verify", "-q", "HEAD^{commit}"],
        &[],
        None,
    )
    .is_ok()
}

fn nul_list(bytes: &[u8]) -> Vec<String> {
    bytes
        .split(|b| *b == 0)
        .filter(|s| !s.is_empty())
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .collect()
}

/// Arquivos novos ou modificados acima do limite de tamanho (não entram no snapshot).
fn oversized(repo: &Repo) -> Result<Vec<String>, AppError> {
    let mut candidates = nul_list(&git(
        repo,
        &["ls-files", "-o", "--exclude-standard", "-z"],
        &[],
        None,
    )?);
    candidates.extend(nul_list(&git(repo, &["ls-files", "-m", "-z"], &[], None)?));
    let mut big: BTreeSet<String> = BTreeSet::new();
    for path in candidates {
        if let Ok(meta) = std::fs::symlink_metadata(repo.root.join(&path)) {
            if meta.is_file() && meta.len() > MAX_FILE_BYTES {
                big.insert(path);
            }
        }
    }
    Ok(big.into_iter().collect())
}

/// Grava a árvore do diretório de trabalho atual com um índice temporário (nada do usuário é alterado).
fn snapshot_tree(repo: &Repo) -> Result<(String, Vec<String>), AppError> {
    let index = TempIndex::new(repo);
    let env = [("GIT_INDEX_FILE", index.path())];
    let env_ref: Vec<(&str, &str)> = env.iter().map(|(k, v)| (*k, v.as_str())).collect();
    if has_head(repo) {
        git(repo, &["read-tree", "HEAD"], &env_ref, None)?;
    }
    let excluded = oversized(repo)?;
    let mut args: Vec<String> = vec!["add".into(), "-A".into(), "--".into(), ".".into()];
    args.extend(
        excluded
            .iter()
            .map(|path| format!(":(exclude,literal){path}")),
    );
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    git(repo, &arg_refs, &env_ref, None)?;
    let tree = git_text(repo, &["write-tree"], &env_ref)?;
    Ok((tree, excluded))
}

// ---------------------------------------------------------------------------------------------------------------
// Metadados (no corpo da mensagem do commit do snapshot)
// ---------------------------------------------------------------------------------------------------------------

fn one_line(value: &str, max: usize) -> String {
    value
        .chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect::<String>()
        .trim()
        .to_string()
}

fn encode_message(checkpoint: &Checkpoint) -> String {
    let mut lines = vec![
        format!("cactos checkpoint: {}", checkpoint.label),
        String::new(),
        "Cactos-Checkpoint: 1".to_string(),
        format!("Cactos-Id: {}", checkpoint.id),
        format!("Cactos-Created: {}", checkpoint.created_at),
        format!("Cactos-Reason: {}", checkpoint.reason),
        format!("Cactos-Auto: {}", checkpoint.auto),
    ];
    if let Some(agent) = &checkpoint.agent_id {
        lines.push(format!("Cactos-Agent: {agent}"));
    }
    if let Some(task) = &checkpoint.task_id {
        lines.push(format!("Cactos-Task: {task}"));
    }
    if let Some(base) = &checkpoint.base_commit {
        lines.push(format!("Cactos-Base: {base}"));
    }
    if !checkpoint.excluded.is_empty() {
        lines.push(format!(
            "Cactos-Excluded: {}",
            serde_json::to_string(&checkpoint.excluded).unwrap_or_default()
        ));
    }
    lines.join("\n")
}

fn decode_message(commit: &str, message: &str) -> Option<Checkpoint> {
    let mut lines = message.lines();
    let label = lines
        .next()?
        .strip_prefix("cactos checkpoint: ")?
        .to_string();
    let mut checkpoint = Checkpoint {
        id: String::new(),
        label,
        reason: String::new(),
        created_at: String::new(),
        agent_id: None,
        task_id: None,
        commit: commit.to_string(),
        base_commit: None,
        excluded: vec![],
        auto: false,
    };
    let mut marked = false;
    for line in lines {
        let Some((key, value)) = line.split_once(": ") else {
            continue;
        };
        match key {
            "Cactos-Checkpoint" => marked = value == "1",
            "Cactos-Id" => checkpoint.id = value.to_string(),
            "Cactos-Created" => checkpoint.created_at = value.to_string(),
            "Cactos-Reason" => checkpoint.reason = value.to_string(),
            "Cactos-Auto" => checkpoint.auto = value == "true",
            "Cactos-Agent" => checkpoint.agent_id = Some(value.to_string()),
            "Cactos-Task" => checkpoint.task_id = Some(value.to_string()),
            "Cactos-Base" => checkpoint.base_commit = Some(value.to_string()),
            "Cactos-Excluded" => {
                checkpoint.excluded = serde_json::from_str(value).unwrap_or_default()
            }
            _ => {}
        }
    }
    (marked && valid_id(&checkpoint.id)).then_some(checkpoint)
}

// ---------------------------------------------------------------------------------------------------------------
// Operações
// ---------------------------------------------------------------------------------------------------------------

pub(crate) fn list(project_path: &str) -> Result<Vec<Checkpoint>, AppError> {
    let repo = open_repo(project_path)?;
    list_in(&repo)
}

fn list_in(repo: &Repo) -> Result<Vec<Checkpoint>, AppError> {
    let raw = git(
        repo,
        &[
            "for-each-ref",
            "--format=%(objectname)%00%(contents)%01",
            REF_PREFIX,
        ],
        &[],
        None,
    )?;
    let text = String::from_utf8_lossy(&raw);
    let mut items: Vec<Checkpoint> = text
        .split('\u{1}')
        .filter_map(|entry| {
            let entry = entry.trim_start_matches('\n');
            let (commit, message) = entry.split_once('\0')?;
            decode_message(commit, message)
        })
        .collect();
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    items.truncate(MAX_CHECKPOINTS);
    Ok(items)
}

fn find(repo: &Repo, id: &str) -> Result<Checkpoint, AppError> {
    if !valid_id(id) {
        return Err(fail("identificador de checkpoint inválido"));
    }
    list_in(repo)?
        .into_iter()
        .find(|item| item.id == id)
        .ok_or_else(|| fail("checkpoint não encontrado"))
}

pub(crate) fn create(
    project_path: &str,
    label: &str,
    reason: &str,
    agent_id: Option<&str>,
    task_id: Option<&str>,
    auto: bool,
) -> Result<CheckpointResult, AppError> {
    let repo = open_repo(project_path)?;
    create_in(&repo, label, reason, agent_id, task_id, auto)
}

fn create_in(
    repo: &Repo,
    label: &str,
    reason: &str,
    agent_id: Option<&str>,
    task_id: Option<&str>,
    auto: bool,
) -> Result<CheckpointResult, AppError> {
    let (tree, excluded) = snapshot_tree(repo)?;
    // Idêntico ao checkpoint mais recente: não acumula snapshots repetidos.
    if let Some(latest) = list_in(repo)?.into_iter().next() {
        let latest_tree = git_text(
            repo,
            &["rev-parse", &format!("{}^{{tree}}", latest.commit)],
            &[],
        )?;
        if latest_tree == tree {
            return Ok(CheckpointResult {
                checkpoint: latest,
                deduplicated: true,
            });
        }
    }
    let now = Utc::now();
    let id = format!(
        "{}-{}",
        now.format("%Y%m%dT%H%M%S"),
        &Uuid::new_v4().simple().to_string()[..6]
    );
    let label = one_line(label, 120);
    let checkpoint = Checkpoint {
        id: id.clone(),
        label: if label.is_empty() {
            "Checkpoint".into()
        } else {
            label
        },
        reason: one_line(reason, 200),
        created_at: now.to_rfc3339(),
        agent_id: agent_id.map(|a| one_line(a, 64)).filter(|a| !a.is_empty()),
        task_id: task_id.map(|t| one_line(t, 64)).filter(|t| !t.is_empty()),
        commit: String::new(),
        base_commit: if has_head(repo) {
            Some(git_text(repo, &["rev-parse", "HEAD"], &[])?)
        } else {
            None
        },
        excluded,
        auto,
    };
    let message = encode_message(&checkpoint);
    let identity = [
        ("GIT_AUTHOR_NAME", "Cactos IDE"),
        ("GIT_AUTHOR_EMAIL", "checkpoints@cactos.local"),
        ("GIT_COMMITTER_NAME", "Cactos IDE"),
        ("GIT_COMMITTER_EMAIL", "checkpoints@cactos.local"),
    ];
    let mut args = vec!["commit-tree", tree.as_str()];
    if let Some(base) = &checkpoint.base_commit {
        args.extend(["-p", base.as_str()]);
    }
    args.extend(["-m", message.as_str()]);
    let commit = git_text(repo, &args, &identity)?;
    git(
        repo,
        &["update-ref", &format!("{REF_PREFIX}/{id}"), &commit],
        &[],
        None,
    )?;
    Ok(CheckpointResult {
        checkpoint: Checkpoint {
            commit,
            ..checkpoint
        },
        deduplicated: false,
    })
}

/// O que mudou entre o checkpoint e o diretório de trabalho de agora.
pub(crate) fn changes(project_path: &str, id: &str) -> Result<Vec<Change>, AppError> {
    let repo = open_repo(project_path)?;
    let checkpoint = find(&repo, id)?;
    changes_in(&repo, &checkpoint)
}

fn changes_in(repo: &Repo, checkpoint: &Checkpoint) -> Result<Vec<Change>, AppError> {
    let (now_tree, _) = snapshot_tree(repo)?;
    let raw = git(
        repo,
        &[
            "diff-tree",
            "-r",
            "--no-renames",
            "--name-status",
            "-z",
            &checkpoint.commit,
            &now_tree,
        ],
        &[],
        None,
    )?;
    let parts = nul_list(&raw);
    let mut out = Vec::new();
    for pair in parts.chunks(2) {
        let [status, path] = pair else { continue };
        let status = match status.as_str() {
            "A" => "added",
            "D" => "deleted",
            _ => "modified",
        };
        out.push(Change {
            path: path.clone(),
            status: status.into(),
        });
        if out.len() >= MAX_CHANGES {
            break;
        }
    }
    out.sort();
    Ok(out)
}

/// Conteúdo do arquivo no checkpoint (texto UTF-8 até 2 MiB). `None` = não existia ou não é texto.
pub(crate) fn original(
    project_path: &str,
    id: &str,
    path: &str,
) -> Result<Option<String>, AppError> {
    let repo = open_repo(project_path)?;
    let checkpoint = find(&repo, id)?;
    let path = safe_relative(path)?;
    let Ok(bytes) = git(
        &repo,
        &["show", &format!("{}:{path}", checkpoint.commit)],
        &[],
        None,
    ) else {
        return Ok(None);
    };
    if bytes.len() > MAX_TEXT_BYTES {
        return Err(fail(
            "arquivo grande demais para comparar (limite de 2 MiB)",
        ));
    }
    Ok(String::from_utf8(bytes).ok())
}

/// Diff unificado do arquivo: checkpoint → diretório de trabalho (limitado a 200 KiB).
pub(crate) fn file_diff(project_path: &str, id: &str, path: &str) -> Result<String, AppError> {
    let repo = open_repo(project_path)?;
    let checkpoint = find(&repo, id)?;
    let path = safe_relative(path)?;
    let (now_tree, _) = snapshot_tree(&repo)?;
    let bytes = git(
        &repo,
        &[
            "diff",
            "--no-color",
            "--no-renames",
            &checkpoint.commit,
            &now_tree,
            "--",
            path,
        ],
        &[],
        None,
    )?;
    let mut text = String::from_utf8_lossy(&bytes).into_owned();
    if text.len() > MAX_DIFF_BYTES {
        text.truncate(MAX_DIFF_BYTES);
        text.push_str("\n… diff truncado …\n");
    }
    Ok(text)
}

/// Restaura arquivos do checkpoint. Antes, cria um checkpoint "antes de restaurar" (desfaz a restauração).
/// `paths`: só estes arquivos (padrão: todos os que mudaram). `remove_new`: apaga também os criados depois.
pub(crate) fn restore(
    project_path: &str,
    id: &str,
    paths: Option<&[String]>,
    remove_new: bool,
) -> Result<RestoreReport, AppError> {
    let repo = open_repo(project_path)?;
    let checkpoint = find(&repo, id)?;
    let all = changes_in(&repo, &checkpoint)?;
    let selected: Vec<Change> = match paths {
        None => all,
        Some(wanted) => {
            for path in wanted {
                safe_relative(path)?;
            }
            let wanted: BTreeSet<&str> = wanted.iter().map(String::as_str).collect();
            all.into_iter()
                .filter(|change| wanted.contains(change.path.as_str()))
                .collect()
        }
    };
    let pre = create_in(
        &repo,
        &format!("Antes de restaurar “{}”", checkpoint.label),
        "pre-restore",
        None,
        None,
        true,
    )?;
    let to_write: Vec<&Change> = selected.iter().filter(|c| c.status != "added").collect();
    if !to_write.is_empty() {
        let index = TempIndex::new(&repo);
        let env = [("GIT_INDEX_FILE", index.path())];
        let env_ref: Vec<(&str, &str)> = env.iter().map(|(k, v)| (*k, v.as_str())).collect();
        git(&repo, &["read-tree", &checkpoint.commit], &env_ref, None)?;
        let mut input = Vec::new();
        for change in &to_write {
            input.extend_from_slice(change.path.as_bytes());
            input.push(0);
        }
        git(
            &repo,
            &["checkout-index", "-f", "-z", "--stdin"],
            &env_ref,
            Some(&input),
        )?;
    }
    let mut removed = 0;
    let mut kept_new = 0;
    for change in selected.iter().filter(|c| c.status == "added") {
        if !remove_new {
            kept_new += 1;
            continue;
        }
        let target = repo.root.join(safe_relative(&change.path)?);
        if std::fs::symlink_metadata(&target)
            .map(|m| m.is_file() || m.file_type().is_symlink())
            .unwrap_or(false)
            && std::fs::remove_file(&target).is_ok()
        {
            removed += 1;
            // remove diretórios que ficaram vazios, sem subir além do projeto
            let mut dir = target.parent().map(Path::to_path_buf);
            while let Some(current) = dir {
                if current == repo.root || std::fs::remove_dir(&current).is_err() {
                    break;
                }
                dir = current.parent().map(Path::to_path_buf);
            }
        }
    }
    Ok(RestoreReport {
        pre_checkpoint_id: pre.checkpoint.id,
        restored: to_write.len(),
        removed,
        kept_new,
    })
}

pub(crate) fn delete(project_path: &str, id: &str) -> Result<(), AppError> {
    let repo = open_repo(project_path)?;
    find(&repo, id)?;
    git(
        &repo,
        &["update-ref", "-d", &format!("{REF_PREFIX}/{id}")],
        &[],
        None,
    )?;
    Ok(())
}

/// Mantém só os `keep` checkpoints mais recentes. Devolve quantos foram removidos.
pub(crate) fn prune(project_path: &str, keep: usize) -> Result<usize, AppError> {
    let repo = open_repo(project_path)?;
    let mut removed = 0;
    for old in list_in(&repo)?.into_iter().skip(keep.max(1)) {
        git(
            &repo,
            &["update-ref", "-d", &format!("{REF_PREFIX}/{}", old.id)],
            &[],
            None,
        )?;
        removed += 1;
    }
    Ok(removed)
}

// ---------------------------------------------------------------------------------------------------------------
// Conflitos
// ---------------------------------------------------------------------------------------------------------------

fn valid_ref(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && !name.starts_with('-')
        && !name.contains("..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "/._-@".contains(c))
}

/// Simula o merge de `theirs` em `ours` (branches, tags ou SHAs) e lista os arquivos em conflito, sem alterar nada.
pub(crate) fn merge_conflicts(
    project_path: &str,
    ours: &str,
    theirs: &str,
) -> Result<Vec<String>, AppError> {
    if !valid_ref(ours) || !valid_ref(theirs) {
        return Err(fail("referência Git inválida"));
    }
    let repo = open_repo(project_path)?;
    let output = Command::new("git")
        .current_dir(&repo.root)
        .args([
            "merge-tree",
            "--write-tree",
            "--name-only",
            "--no-messages",
            ours,
            theirs,
        ])
        .stdin(Stdio::null())
        .output()?;
    match output.status.code() {
        Some(0) => Ok(vec![]),
        Some(1) if !output.stdout.is_empty() => {
            let text = String::from_utf8_lossy(&output.stdout);
            let mut names: Vec<String> = text
                .lines()
                .skip(1)
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(String::from)
                .collect();
            names.sort();
            names.dedup();
            Ok(names)
        }
        _ => Err(fail(format!(
            "não foi possível simular o merge: {}",
            String::from_utf8_lossy(&output.stderr)
                .lines()
                .next()
                .unwrap_or("erro")
        ))),
    }
}

/// Arquivos alterados por AMBAS as tarefas (possível sobrescrita silenciosa se rodarem na mesma árvore).
pub(crate) fn overlap(a: &[Change], b: &[Change]) -> Vec<String> {
    let in_a: BTreeSet<&str> = a.iter().map(|c| c.path.as_str()).collect();
    let mut shared: Vec<String> = b
        .iter()
        .filter(|c| in_a.contains(c.path.as_str()))
        .map(|c| c.path.clone())
        .collect();
    shared.sort();
    shared.dedup();
    shared
}

// ---------------------------------------------------------------------------------------------------------------
// Comandos Tauri
// ---------------------------------------------------------------------------------------------------------------

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| AppError::Terminal("tarefa de checkpoint interrompida".into()))?
}

#[tauri::command]
pub(crate) async fn checkpoint_create(
    project_path: String,
    label: String,
    reason: String,
    agent_id: Option<String>,
    task_id: Option<String>,
    auto: bool,
    __tenancy_state: State<'_, AppState>,
) -> Result<CheckpointResult, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    blocking(move || {
        create(
            &project_path,
            &label,
            &reason,
            agent_id.as_deref(),
            task_id.as_deref(),
            auto,
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn checkpoint_list(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<Checkpoint>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    blocking(move || list(&project_path)).await
}

#[tauri::command]
pub(crate) async fn checkpoint_changes(
    project_path: String,
    id: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<Change>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    blocking(move || changes(&project_path, &id)).await
}

#[tauri::command]
pub(crate) async fn checkpoint_original(
    project_path: String,
    id: String,
    path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Option<String>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    blocking(move || original(&project_path, &id, &path)).await
}

#[tauri::command]
pub(crate) async fn checkpoint_file_diff(
    project_path: String,
    id: String,
    path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    blocking(move || file_diff(&project_path, &id, &path)).await
}

/// A UI só chama depois da confirmação explícita do usuário.
#[tauri::command]
pub(crate) async fn checkpoint_restore(
    project_path: String,
    id: String,
    paths: Option<Vec<String>>,
    remove_new: bool,
    __tenancy_state: State<'_, AppState>,
) -> Result<RestoreReport, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    blocking(move || restore(&project_path, &id, paths.as_deref(), remove_new)).await
}

#[tauri::command]
pub(crate) async fn checkpoint_delete(
    project_path: String,
    id: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    blocking(move || delete(&project_path, &id)).await
}

#[tauri::command]
pub(crate) async fn checkpoint_prune(
    project_path: String,
    keep: usize,
    __tenancy_state: State<'_, AppState>,
) -> Result<usize, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    blocking(move || prune(&project_path, keep)).await
}

/// Arquivos alterados desde AMBOS os checkpoints (ex.: o ponto de partida de duas tarefas): risco de sobrescrita mútua.
#[tauri::command]
pub(crate) async fn checkpoint_overlap(
    project_path: String,
    first: String,
    second: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<String>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    blocking(move || {
        Ok(overlap(
            &changes(&project_path, &first)?,
            &changes(&project_path, &second)?,
        ))
    })
    .await
}

#[tauri::command]
pub(crate) async fn git_merge_conflicts(
    project_path: String,
    ours: String,
    theirs: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<String>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    blocking(move || merge_conflicts(&project_path, &ours, &theirs)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sh(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .current_dir(dir)
            .args(args)
            .env("GIT_AUTHOR_NAME", "t")
            .env("GIT_AUTHOR_EMAIL", "t@t")
            .env("GIT_COMMITTER_NAME", "t")
            .env("GIT_COMMITTER_EMAIL", "t@t")
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn repo(label: &str) -> PathBuf {
        let dir = std::fs::canonicalize(std::env::temp_dir())
            .unwrap()
            .join(format!("cactos-ckpt-{label}-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        sh(&dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join(".gitignore"), "ignorado.log\nnode_modules/\n").unwrap();
        std::fs::write(dir.join("a.txt"), "linha 1\nlinha 2\n").unwrap();
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/lib.rs"), "fn main() {}\n").unwrap();
        sh(&dir, &["add", "-A"]);
        sh(&dir, &["commit", "-q", "-m", "inicial"]);
        dir
    }

    fn p(dir: &Path) -> String {
        dir.display().to_string()
    }

    #[test]
    fn checkpoint_nao_altera_branch_indice_historico_nem_arquivos() {
        let d = repo("intacto");
        std::fs::write(d.join("a.txt"), "editado\n").unwrap();
        std::fs::write(d.join("novo.txt"), "novo\n").unwrap();
        sh(&d, &["add", "a.txt"]); // a.txt staged, novo.txt untracked
        let before = (
            sh(&d, &["status", "--porcelain=v1"]),
            sh(&d, &["rev-parse", "HEAD"]),
            sh(&d, &["branch", "--list"]),
            sh(&d, &["log", "--oneline"]),
        );
        let result = create(
            &p(&d),
            "Meu ponto",
            "teste",
            Some("claude"),
            Some("t-1"),
            false,
        )
        .unwrap();
        assert!(!result.deduplicated);
        assert_eq!(result.checkpoint.label, "Meu ponto");
        assert_eq!(
            (
                result.checkpoint.agent_id.as_deref(),
                result.checkpoint.task_id.as_deref(),
                result.checkpoint.auto
            ),
            (Some("claude"), Some("t-1"), false)
        );
        assert_eq!(
            result.checkpoint.base_commit.as_deref(),
            Some(before.1.as_str())
        );
        let after = (
            sh(&d, &["status", "--porcelain=v1"]),
            sh(&d, &["rev-parse", "HEAD"]),
            sh(&d, &["branch", "--list"]),
            sh(&d, &["log", "--oneline"]),
        );
        assert_eq!(
            before, after,
            "status (incl. o que está em stage), HEAD, branches e log ficam idênticos"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("a.txt")).unwrap(),
            "editado\n"
        );
        assert!(!sh(&d, &["for-each-ref", "refs/cactos/checkpoints"]).is_empty());
        assert!(
            !sh(&d, &["branch", "-a"]).contains("cactos"),
            "não aparece como branch"
        );
        assert_eq!(
            std::fs::read_dir(d.join(".git"))
                .unwrap()
                .filter_map(Result::ok)
                .filter(|e| e.file_name().to_string_lossy().starts_with("cactos-index"))
                .count(),
            0,
            "índice temporário removido"
        );
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn snapshot_inclui_novos_e_modificados_e_respeita_gitignore() {
        let d = repo("conteudo");
        std::fs::write(d.join("a.txt"), "v2\n").unwrap();
        std::fs::write(d.join("novo.txt"), "novo\n").unwrap();
        std::fs::write(d.join("ignorado.log"), "segredo\n").unwrap();
        std::fs::create_dir_all(d.join("node_modules/x")).unwrap();
        std::fs::write(d.join("node_modules/x/i.js"), "x").unwrap();
        let cp = create(&p(&d), "c", "r", None, None, false)
            .unwrap()
            .checkpoint;
        let files = sh(&d, &["ls-tree", "-r", "--name-only", &cp.commit]);
        let names: Vec<&str> = files.lines().collect();
        assert!(
            names.contains(&"a.txt")
                && names.contains(&"novo.txt")
                && names.contains(&"src/lib.rs"),
            "{names:?}"
        );
        assert!(
            !names.contains(&"ignorado.log")
                && !names.iter().any(|n| n.starts_with("node_modules")),
            "{names:?}"
        );
        assert_eq!(sh(&d, &["show", &format!("{}:a.txt", cp.commit)]), "v2");
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn identico_ao_ultimo_nao_duplica_e_lista_ordenada_com_metadados() {
        let d = repo("dedupe");
        let first = create(&p(&d), "um", "a", None, None, false).unwrap();
        let again = create(&p(&d), "dois", "b", None, None, false).unwrap();
        assert!(again.deduplicated && again.checkpoint.id == first.checkpoint.id);
        std::fs::write(d.join("a.txt"), "mudou\n").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let second = create(
            &p(&d),
            "dois\nlinha extra",
            "motivo\tcom tab",
            Some("codex"),
            None,
            true,
        )
        .unwrap();
        assert!(!second.deduplicated);
        let listed = list(&p(&d)).unwrap();
        assert_eq!(
            listed.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
            [second.checkpoint.id.as_str(), first.checkpoint.id.as_str()],
            "mais recente primeiro"
        );
        assert_eq!(
            listed[0].label, "doislinha extra",
            "quebras de linha do rótulo são removidas"
        );
        assert!(listed[0].auto && listed[0].agent_id.as_deref() == Some("codex"));
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn mudancas_desde_o_checkpoint_e_conteudo_original_para_comparar() {
        let d = repo("mudancas");
        let cp = create(&p(&d), "base", "r", None, None, false)
            .unwrap()
            .checkpoint;
        std::fs::write(d.join("a.txt"), "linha 1\nlinha 2 EDITADA\n").unwrap();
        std::fs::remove_file(d.join("src/lib.rs")).unwrap();
        std::fs::write(d.join("novo.txt"), "oi\n").unwrap();
        std::fs::write(d.join("ignorado.log"), "x").unwrap();
        let found = changes(&p(&d), &cp.id).unwrap();
        assert_eq!(
            found,
            vec![
                Change {
                    path: "a.txt".into(),
                    status: "modified".into()
                },
                Change {
                    path: "novo.txt".into(),
                    status: "added".into()
                },
                Change {
                    path: "src/lib.rs".into(),
                    status: "deleted".into()
                },
            ]
        );
        assert_eq!(
            original(&p(&d), &cp.id, "a.txt").unwrap().as_deref(),
            Some("linha 1\nlinha 2\n")
        );
        assert_eq!(
            original(&p(&d), &cp.id, "src/lib.rs").unwrap().as_deref(),
            Some("fn main() {}\n")
        );
        assert_eq!(
            original(&p(&d), &cp.id, "novo.txt").unwrap(),
            None,
            "não existia no checkpoint"
        );
        let diff = file_diff(&p(&d), &cp.id, "a.txt").unwrap();
        assert!(
            diff.contains("-linha 2\n") && diff.contains("+linha 2 EDITADA"),
            "{diff}"
        );
        assert!(file_diff(&p(&d), &cp.id, "src/lib.rs")
            .unwrap()
            .contains("-fn main() {}"));
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn restaurar_devolve_arquivos_mantem_os_novos_e_cria_checkpoint_de_desfazer() {
        let d = repo("restaurar");
        let cp = create(&p(&d), "base", "r", None, None, false)
            .unwrap()
            .checkpoint;
        std::fs::write(d.join("a.txt"), "ESTRAGADO\n").unwrap();
        std::fs::remove_file(d.join("src/lib.rs")).unwrap();
        std::fs::write(d.join("novo.txt"), "criado depois\n").unwrap();
        sh(&d, &["add", "a.txt"]); // o que está em stage não pode ser perdido de vista
        let staged_before = sh(&d, &["diff", "--cached", "--name-only"]);
        let report = restore(&p(&d), &cp.id, None, false).unwrap();
        assert_eq!(
            (report.restored, report.removed, report.kept_new),
            (2, 0, 1)
        );
        assert_eq!(
            std::fs::read_to_string(d.join("a.txt")).unwrap(),
            "linha 1\nlinha 2\n"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("src/lib.rs")).unwrap(),
            "fn main() {}\n"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("novo.txt")).unwrap(),
            "criado depois\n",
            "arquivo novo é mantido por padrão"
        );
        assert_eq!(
            sh(&d, &["diff", "--cached", "--name-only"]),
            staged_before,
            "o índice real não é tocado"
        );
        // o checkpoint "antes de restaurar" guarda o estado estragado e desfaz a restauração
        let undo = list(&p(&d))
            .unwrap()
            .into_iter()
            .find(|c| c.id == report.pre_checkpoint_id)
            .unwrap();
        assert!(
            undo.auto
                && undo.reason == "pre-restore"
                && undo.label.starts_with("Antes de restaurar")
        );
        assert_eq!(
            sh(&d, &["show", &format!("{}:a.txt", undo.commit)]),
            "ESTRAGADO"
        );
        let back = restore(&p(&d), &undo.id, None, false).unwrap();
        assert!(back.restored >= 1);
        assert_eq!(
            std::fs::read_to_string(d.join("a.txt")).unwrap(),
            "ESTRAGADO\n"
        );
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn restaurar_so_alguns_arquivos_e_opcionalmente_remover_os_criados_depois() {
        let d = repo("parcial");
        let cp = create(&p(&d), "base", "r", None, None, false)
            .unwrap()
            .checkpoint;
        std::fs::write(d.join("a.txt"), "X\n").unwrap();
        std::fs::write(d.join("src/lib.rs"), "Y\n").unwrap();
        std::fs::create_dir_all(d.join("pasta/sub")).unwrap();
        std::fs::write(d.join("pasta/sub/novo.txt"), "n\n").unwrap();
        let report = restore(
            &p(&d),
            &cp.id,
            Some(&["a.txt".to_string(), "pasta/sub/novo.txt".to_string()]),
            true,
        )
        .unwrap();
        assert_eq!(
            (report.restored, report.removed, report.kept_new),
            (1, 1, 0)
        );
        assert_eq!(
            std::fs::read_to_string(d.join("a.txt")).unwrap(),
            "linha 1\nlinha 2\n"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("src/lib.rs")).unwrap(),
            "Y\n",
            "arquivo fora da seleção não é tocado"
        );
        assert!(
            !d.join("pasta").exists(),
            "pastas que ficaram vazias são removidas"
        );
        assert!(d.join("src").exists());
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn caminhos_perigosos_e_ids_invalidos_sao_recusados() {
        let d = repo("seguranca");
        let cp = create(&p(&d), "base", "r", None, None, false)
            .unwrap()
            .checkpoint;
        for bad in [
            "../fora.txt",
            "/etc/passwd",
            ".git/config",
            "a/../../x",
            "",
            "a\0b",
        ] {
            assert!(original(&p(&d), &cp.id, bad).is_err(), "{bad:?}");
            assert!(
                restore(&p(&d), &cp.id, Some(&[bad.to_string()]), true).is_err(),
                "{bad:?}"
            );
        }
        for bad in [
            "",
            "../x",
            "20260101T000000-zzzzzz",
            "x; rm -rf /",
            "20260101T000000-abcdef0",
        ] {
            assert!(
                changes(&p(&d), bad).is_err() && delete(&p(&d), bad).is_err(),
                "{bad:?}"
            );
        }
        assert!(changes(&p(&d), "20260101T000000-abcdef")
            .unwrap_err()
            .to_string()
            .contains("não encontrado"));
        // nada foi apagado por engano
        assert!(d.join("a.txt").exists() && d.join(".git").exists());
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn remover_e_podar_checkpoints_nao_tocam_nos_arquivos() {
        let d = repo("podar");
        let mut ids = Vec::new();
        for i in 0..4 {
            std::fs::write(d.join("a.txt"), format!("v{i}\n")).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(1100));
            ids.push(
                create(&p(&d), &format!("cp{i}"), "r", None, None, false)
                    .unwrap()
                    .checkpoint
                    .id,
            );
        }
        delete(&p(&d), &ids[0]).unwrap();
        assert_eq!(list(&p(&d)).unwrap().len(), 3);
        assert_eq!(prune(&p(&d), 2).unwrap(), 1);
        let left: Vec<String> = list(&p(&d)).unwrap().into_iter().map(|c| c.id).collect();
        assert_eq!(
            left,
            [ids[3].clone(), ids[2].clone()],
            "ficam os mais recentes"
        );
        assert_eq!(std::fs::read_to_string(d.join("a.txt")).unwrap(), "v3\n");
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn arquivos_gigantes_ficam_de_fora_e_sao_avisados() {
        let d = repo("grande");
        let big = std::fs::File::create(d.join("dump.bin")).unwrap();
        big.set_len(MAX_FILE_BYTES + 1).unwrap();
        std::fs::write(d.join("pequeno.txt"), "ok\n").unwrap();
        let cp = create(&p(&d), "c", "r", None, None, false)
            .unwrap()
            .checkpoint;
        assert_eq!(cp.excluded, ["dump.bin"]);
        let names = sh(&d, &["ls-tree", "-r", "--name-only", &cp.commit]);
        assert!(names.contains("pequeno.txt") && !names.contains("dump.bin"));
        assert_eq!(
            list(&p(&d)).unwrap()[0].excluded,
            ["dump.bin"],
            "o aviso sobrevive à listagem"
        );
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn so_funciona_na_raiz_de_um_repositorio_git() {
        let d = std::fs::canonicalize(std::env::temp_dir())
            .unwrap()
            .join(format!("cactos-ckpt-sem-git-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&d).unwrap();
        assert!(create(&p(&d), "x", "y", None, None, false)
            .unwrap_err()
            .to_string()
            .contains("git init"));
        let r = repo("subpasta");
        let sub = r.join("src");
        assert!(create(&p(&sub), "x", "y", None, None, false)
            .unwrap_err()
            .to_string()
            .contains("raiz do repositório"));
        assert!(create("ssh://vps/home/app", "x", "y", None, None, false)
            .unwrap_err()
            .to_string()
            .contains("SSH"));
        std::fs::remove_dir_all(d).ok();
        std::fs::remove_dir_all(r).ok();
    }

    #[test]
    fn repositorio_sem_commits_tambem_pode_ter_checkpoint() {
        let d = std::fs::canonicalize(std::env::temp_dir())
            .unwrap()
            .join(format!("cactos-ckpt-vazio-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&d).unwrap();
        sh(&d, &["init", "-q", "-b", "main"]);
        std::fs::write(d.join("a.txt"), "primeiro\n").unwrap();
        let cp = create(&p(&d), "no começo", "r", None, None, false)
            .unwrap()
            .checkpoint;
        assert_eq!(cp.base_commit, None);
        std::fs::write(d.join("a.txt"), "estragado\n").unwrap();
        restore(&p(&d), &cp.id, None, false).unwrap();
        assert_eq!(
            std::fs::read_to_string(d.join("a.txt")).unwrap(),
            "primeiro\n"
        );
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn simula_merge_e_lista_conflitos_sem_tocar_no_repositorio() {
        let d = repo("merge");
        sh(&d, &["checkout", "-q", "-b", "agente-a"]);
        std::fs::write(d.join("a.txt"), "linha 1 (A)\nlinha 2\n").unwrap();
        std::fs::write(d.join("so-a.txt"), "a\n").unwrap();
        sh(&d, &["add", "-A"]);
        sh(&d, &["commit", "-q", "-m", "a"]);
        sh(&d, &["checkout", "-q", "main"]);
        sh(&d, &["checkout", "-q", "-b", "agente-b"]);
        std::fs::write(d.join("a.txt"), "linha 1 (B)\nlinha 2\n").unwrap();
        std::fs::write(d.join("so-b.txt"), "b\n").unwrap();
        sh(&d, &["add", "-A"]);
        sh(&d, &["commit", "-q", "-m", "b"]);
        sh(&d, &["checkout", "-q", "main"]);
        let before = (
            sh(&d, &["status", "--porcelain=v1"]),
            sh(&d, &["rev-parse", "HEAD"]),
            sh(&d, &["branch", "--list"]),
        );
        assert_eq!(
            merge_conflicts(&p(&d), "agente-a", "agente-b").unwrap(),
            ["a.txt"]
        );
        assert_eq!(
            merge_conflicts(&p(&d), "main", "agente-a").unwrap(),
            Vec::<String>::new()
        );
        assert_eq!(
            (
                sh(&d, &["status", "--porcelain=v1"]),
                sh(&d, &["rev-parse", "HEAD"]),
                sh(&d, &["branch", "--list"])
            ),
            before,
            "a simulação não altera nada"
        );
        for bad in ["--output=x", "a..b", "x; rm", "", "-h"] {
            assert!(merge_conflicts(&p(&d), bad, "main").is_err(), "{bad:?}");
        }
        assert!(merge_conflicts(&p(&d), "main", "branch-inexistente").is_err());
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn cruza_arquivos_alterados_por_duas_tarefas() {
        let c = |path: &str, status: &str| Change {
            path: path.into(),
            status: status.into(),
        };
        let a = vec![
            c("a.txt", "modified"),
            c("b.txt", "added"),
            c("c.txt", "deleted"),
        ];
        let b = vec![
            c("b.txt", "modified"),
            c("c.txt", "modified"),
            c("d.txt", "added"),
        ];
        assert_eq!(overlap(&a, &b), ["b.txt", "c.txt"]);
        assert!(overlap(&a, &[]).is_empty());
        assert!(overlap(&[], &b).is_empty());
    }
}
