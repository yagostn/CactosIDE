//! Ferramentas do painel direito: busca por nome/conteúdo, operações de arquivo e extras do Git.
//!
//! Tudo roda localmente (ou, para projetos SSH, no próprio host via SSH): nenhum conteúdo de
//! arquivo é enviado a serviços externos.

use super::*;
use regex::{Regex, RegexBuilder};
use std::sync::Arc;

const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const DEFAULT_MAX_RESULTS: usize = 500;
const HARD_MAX_RESULTS: usize = 2000;

// ───────────────────────── busca ─────────────────────────

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub include_hidden: Option<bool>,
    #[serde(default)]
    pub respect_gitignore: Option<bool>,
    #[serde(default)]
    pub max_results: Option<usize>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContentMatch {
    pub path: String,
    pub line: usize,
    /// Posição do trecho dentro de `preview`, em unidades UTF-16 (como o JavaScript indexa).
    pub column: usize,
    pub length: usize,
    pub preview: String,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ContentSearchOutcome {
    pub matches: Vec<ContentMatch>,
    pub files_scanned: usize,
    pub skipped_binary: usize,
    pub skipped_large: usize,
    pub skipped_encoding: usize,
    pub truncated: bool,
    pub cancelled: bool,
    pub remote: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NameMatch {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NameSearchOutcome {
    pub matches: Vec<NameMatch>,
    pub truncated: bool,
    pub cancelled: bool,
}

const ALWAYS_SKIPPED_DIRS: &[&str] = &[".git", ".ssh", ".aws", ".gnupg", "node_modules"];
const DEFAULT_SKIPPED_DIRS: &[&str] = &[
    "target",
    "dist",
    "build",
    ".next",
    ".venv",
    "__pycache__",
    ".cache",
];

pub(crate) fn is_sensitive_file(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.starts_with(".env")
        || lower.ends_with(".pem")
        || lower.ends_with(".key")
        || lower.ends_with(".p12")
        || lower.ends_with(".pfx")
        || matches!(
            lower.as_str(),
            "id_rsa" | "id_ed25519" | "id_ecdsa" | "id_dsa" | ".npmrc" | ".netrc" | "credentials"
        )
}

/// Decide se um caminho relativo entra na busca de conteúdo.
pub(crate) fn path_is_searchable(
    relative: &str,
    include_hidden: bool,
    skip_build_dirs: bool,
) -> bool {
    let components = relative.split('/').collect::<Vec<_>>();
    let Some((file, directories)) = components.split_last() else {
        return false;
    };
    if is_sensitive_file(file) {
        return false;
    }
    directories.iter().all(|directory| {
        !ALWAYS_SKIPPED_DIRS.contains(directory)
            && !(skip_build_dirs && DEFAULT_SKIPPED_DIRS.contains(directory))
            && (include_hidden || !directory.starts_with('.'))
    }) && (include_hidden || !file.starts_with('.'))
}

fn build_matcher(query: &str, options: &SearchOptions) -> Result<Regex, AppError> {
    let mut pattern = if options.regex {
        query.to_string()
    } else {
        regex::escape(query)
    };
    if options.whole_word {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    RegexBuilder::new(&pattern)
        .case_insensitive(!options.case_sensitive)
        .size_limit(1 << 20)
        .build()
        .map_err(|error| {
            AppError::Search(
                error
                    .to_string()
                    .lines()
                    .last()
                    .unwrap_or("expressão inválida")
                    .trim()
                    .to_string(),
            )
        })
}

/// Monta o trecho exibido (≤ 240 caracteres) e a posição do match em UTF-16.
pub(crate) fn make_preview(line: &str, start: usize, end: usize) -> (String, usize, usize) {
    let leading = line.len() - line.trim_start().len();
    let base = leading.min(start);
    let visible = &line[base..];
    let match_chars = line[base..start].chars().count();
    let (skip_chars, prefix) = if match_chars > 120 {
        (match_chars - 60, "…")
    } else {
        (0, "")
    };
    let mut preview = String::from(prefix);
    preview.extend(visible.chars().skip(skip_chars).take(240));
    let before = line[base..start]
        .chars()
        .skip(skip_chars)
        .collect::<String>();
    let column = prefix.encode_utf16().count() + before.encode_utf16().count();
    let length = line[start..end].encode_utf16().count();
    (preview, column, length)
}

fn list_candidate_files(root: &Path, options: &SearchOptions, cancel: &AtomicBool) -> Vec<String> {
    let include_hidden = options.include_hidden.unwrap_or(true);
    let respect_gitignore = options.respect_gitignore.unwrap_or(true);
    let mut files = Vec::new();
    if respect_gitignore && root.join(".git").exists() {
        let output = Command::new("git")
            .args([
                "ls-files",
                "-z",
                "--cached",
                "--others",
                "--exclude-standard",
            ])
            .current_dir(root)
            .output();
        if let Ok(output) = output {
            if output.status.success() {
                for path in String::from_utf8_lossy(&output.stdout).split('\0') {
                    if !path.is_empty() && path_is_searchable(path, include_hidden, false) {
                        files.push(path.to_string());
                    }
                }
                files.sort();
                files.dedup();
                return files;
            }
        }
    }
    walk_files(root, root, include_hidden, cancel, &mut files);
    files.sort();
    files
}

fn walk_files(
    root: &Path,
    directory: &Path,
    include_hidden: bool,
    cancel: &AtomicBool,
    files: &mut Vec<String>,
) {
    if cancel.load(Ordering::Relaxed) || files.len() > 200_000 {
        return;
    }
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        let relative = relative.to_string_lossy().replace('\\', "/");
        if file_type.is_dir() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if ALWAYS_SKIPPED_DIRS.contains(&name.as_str())
                || DEFAULT_SKIPPED_DIRS.contains(&name.as_str())
                || (!include_hidden && name.starts_with('.'))
            {
                continue;
            }
            walk_files(root, &path, include_hidden, cancel, files);
        } else if file_type.is_file() && path_is_searchable(&relative, include_hidden, true) {
            files.push(relative);
        }
    }
}

pub(crate) fn search_local_content(
    root: &Path,
    query: &str,
    options: &SearchOptions,
    cancel: &AtomicBool,
) -> Result<ContentSearchOutcome, AppError> {
    let matcher = build_matcher(query, options)?;
    let limit = options
        .max_results
        .unwrap_or(DEFAULT_MAX_RESULTS)
        .clamp(1, HARD_MAX_RESULTS);
    let mut outcome = ContentSearchOutcome::default();
    for relative in list_candidate_files(root, options, cancel) {
        if cancel.load(Ordering::Relaxed) {
            outcome.cancelled = true;
            break;
        }
        let path = root.join(&relative);
        let Ok(metadata) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        if metadata.len() > MAX_FILE_BYTES {
            outcome.skipped_large += 1;
            continue;
        }
        let Ok(bytes) = fs::read(&path) else { continue };
        outcome.files_scanned += 1;
        if bytes.iter().take(8000).any(|byte| *byte == 0) {
            outcome.skipped_binary += 1;
            continue;
        }
        let Ok(content) = String::from_utf8(bytes) else {
            outcome.skipped_encoding += 1;
            continue;
        };
        for (index, line) in content.lines().enumerate() {
            for found in matcher.find_iter(line).take(20) {
                if found.as_str().is_empty() {
                    continue;
                }
                let (preview, column, length) = make_preview(line, found.start(), found.end());
                outcome.matches.push(ContentMatch {
                    path: relative.clone(),
                    line: index + 1,
                    column,
                    length,
                    preview,
                });
                if outcome.matches.len() >= limit {
                    outcome.truncated = true;
                    return Ok(outcome);
                }
            }
        }
    }
    Ok(outcome)
}

/// Pontuação de correspondência por nome/caminho; `None` quando não casa.
pub(crate) fn name_score(path: &str, query: &str) -> Option<u32> {
    let path_lower = path.to_lowercase();
    let query_lower = query.trim().to_lowercase();
    if query_lower.is_empty() {
        return None;
    }
    let name = path_lower.rsplit('/').next().unwrap_or(&path_lower);
    if name == query_lower {
        return Some(0);
    }
    if name.starts_with(&query_lower) {
        return Some(1);
    }
    if name.contains(&query_lower) {
        return Some(2);
    }
    if path_lower.contains(&query_lower) {
        return Some(3);
    }
    // Subsequência ("scpt" casa "src/components/Panel.tsx").
    let mut remaining = query_lower.chars();
    let mut wanted = remaining.next();
    for character in path_lower.chars() {
        if Some(character) == wanted {
            wanted = remaining.next();
            if wanted.is_none() {
                return Some(4);
            }
        }
    }
    None
}

pub(crate) fn search_local_names(
    root: &Path,
    query: &str,
    options: &SearchOptions,
    cancel: &AtomicBool,
) -> NameSearchOutcome {
    let include_hidden = options.include_hidden.unwrap_or(true);
    let mut scored = Vec::new();
    let candidates = {
        // Para nomes, arquivos sensíveis também aparecem (o conteúdo nunca é lido).
        let mut all = options.clone();
        all.include_hidden = Some(include_hidden);
        list_candidate_files(root, &all, cancel)
    };
    for path in candidates {
        if cancel.load(Ordering::Relaxed) {
            return NameSearchOutcome {
                cancelled: true,
                ..Default::default()
            };
        }
        if let Some(score) = name_score(&path, query) {
            scored.push((score, path));
        }
    }
    scored.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then(a.1.len().cmp(&b.1.len()))
            .then(a.1.cmp(&b.1))
    });
    let limit = options
        .max_results
        .unwrap_or(200)
        .clamp(1, HARD_MAX_RESULTS);
    let truncated = scored.len() > limit;
    NameSearchOutcome {
        matches: scored
            .into_iter()
            .take(limit)
            .map(|(_, path)| NameMatch {
                name: path.rsplit('/').next().unwrap_or(&path).to_string(),
                path,
            })
            .collect(),
        truncated,
        cancelled: false,
    }
}

fn register_search(
    state: &State<'_, AppState>,
    search_id: &str,
) -> Result<Arc<AtomicBool>, AppError> {
    let token = Arc::new(AtomicBool::new(false));
    state
        .searches
        .lock()
        .map_err(|_| AppError::Search("registro de buscas indisponível".into()))?
        .insert(search_id.to_string(), token.clone());
    Ok(token)
}

fn unregister_search(state: &State<'_, AppState>, search_id: &str) {
    if let Ok(mut searches) = state.searches.lock() {
        searches.remove(search_id);
    }
}

#[tauri::command]
pub(crate) async fn search_content(
    project_path: String,
    query: String,
    options: SearchOptions,
    search_id: String,
    state: State<'_, AppState>,
) -> Result<ContentSearchOutcome, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    if query.is_empty() || query.len() > 500 {
        return Ok(ContentSearchOutcome::default());
    }
    if parse_remote_project_path(&project_path)?.is_some() {
        return search_remote_content(&project_path, &query, &options, &state).await;
    }
    let root = project_root(&project_path)?;
    let token = register_search(&state, &search_id)?;
    let worker = token.clone();
    let result =
        tokio::task::spawn_blocking(move || search_local_content(&root, &query, &options, &worker))
            .await
            .map_err(|error| AppError::Search(error.to_string()))?;
    unregister_search(&state, &search_id);
    result
}

#[tauri::command]
pub(crate) async fn search_file_names(
    project_path: String,
    query: String,
    options: SearchOptions,
    search_id: String,
    state: State<'_, AppState>,
) -> Result<NameSearchOutcome, AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "VIEWER").await?;
    if query.trim().is_empty() {
        return Ok(NameSearchOutcome::default());
    }
    if parse_remote_project_path(&project_path)?.is_some() {
        let command = "find . -type f -not -path '*/.git/*' -not -path '*/node_modules/*' -not -path '*/target/*' 2>/dev/null | head -n 20000";
        let output = run_remote_command(&pool(&state)?, &project_path, command).await?;
        let mut scored = output
            .lines()
            .map(|line| line.trim_start_matches("./").to_string())
            .filter_map(|path| name_score(&path, &query).map(|score| (score, path)))
            .collect::<Vec<_>>();
        scored.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.len().cmp(&b.1.len())));
        let truncated = scored.len() > 200;
        return Ok(NameSearchOutcome {
            matches: scored
                .into_iter()
                .take(200)
                .map(|(_, path)| NameMatch {
                    name: path.rsplit('/').next().unwrap_or(&path).to_string(),
                    path,
                })
                .collect(),
            truncated,
            cancelled: false,
        });
    }
    let root = project_root(&project_path)?;
    let token = register_search(&state, &search_id)?;
    let worker = token.clone();
    let outcome =
        tokio::task::spawn_blocking(move || search_local_names(&root, &query, &options, &worker))
            .await
            .map_err(|error| AppError::Search(error.to_string()))?;
    unregister_search(&state, &search_id);
    Ok(outcome)
}

#[tauri::command]
pub(crate) async fn cancel_search(
    search_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    if let Some(token) = state
        .searches
        .lock()
        .map_err(|_| AppError::Search("registro de buscas indisponível".into()))?
        .get(&search_id)
    {
        token.store(true, Ordering::Relaxed);
    }
    Ok(())
}

/// Busca remota via `grep` no próprio host; o conteúdo nunca sai do host para a IDE além dos trechos exibidos.
async fn search_remote_content(
    project_path: &str,
    query: &str,
    options: &SearchOptions,
    state: &State<'_, AppState>,
) -> Result<ContentSearchOutcome, AppError> {
    let matcher = build_matcher(query, options).ok();
    let limit = options
        .max_results
        .unwrap_or(DEFAULT_MAX_RESULTS)
        .clamp(1, HARD_MAX_RESULTS);
    let mut flags = String::from("-rnIH");
    if !options.case_sensitive {
        flags.push('i');
    }
    if options.whole_word {
        flags.push('w');
    }
    flags.push(if options.regex { 'E' } else { 'F' });
    let excludes = "--exclude-dir=.git --exclude-dir=node_modules --exclude-dir=target --exclude-dir=.ssh --exclude-dir=.aws --exclude-dir=.gnupg --exclude='.env*' --exclude='*.pem' --exclude='*.key' --exclude='id_rsa*'";
    let command = format!(
        "grep {flags} {excludes} -m 100 -e {} -- . 2>/dev/null | head -n {}",
        shell_quote(query),
        limit + 1
    );
    let output = run_remote_command(&pool(state)?, project_path, &command).await?;
    let mut outcome = ContentSearchOutcome {
        remote: true,
        ..Default::default()
    };
    for line in output.lines() {
        let mut parts = line.splitn(3, ':');
        let (Some(path), Some(number), Some(text)) = (parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        let Ok(number) = number.parse::<usize>() else {
            continue;
        };
        let (start, end) = matcher
            .as_ref()
            .and_then(|regex| regex.find(text))
            .map(|found| (found.start(), found.end()))
            .unwrap_or((0, 0));
        let (preview, column, length) = make_preview(text, start, end);
        outcome.matches.push(ContentMatch {
            path: path.trim_start_matches("./").to_string(),
            line: number,
            column,
            length,
            preview,
        });
    }
    if outcome.matches.len() > limit {
        outcome.matches.truncate(limit);
        outcome.truncated = true;
    }
    Ok(outcome)
}

// ───────────────────────── operações de arquivo ─────────────────────────

/// Resolve uma entrada existente ou futura sem seguir o último componente (links não são atravessados).
pub(crate) fn entry_path(
    project_path: &str,
    relative_path: &str,
) -> Result<(PathBuf, PathBuf), AppError> {
    let relative = relative_path.trim_matches('/');
    if relative.is_empty() || relative == "." {
        return Err(AppError::InvalidProjectPath(
            "o caminho não pode ser a raiz do projeto".into(),
        ));
    }
    validate_remote_relative_path(relative)?;
    let root = project_root(project_path)?;
    let candidate = root.join(relative);
    let parent = candidate
        .parent()
        .ok_or_else(|| AppError::InvalidProjectPath(relative.to_string()))?;
    let canonical_parent = fs::canonicalize(parent)?;
    if !canonical_parent.starts_with(&root) {
        return Err(AppError::InvalidProjectPath(relative.to_string()));
    }
    let name = candidate
        .file_name()
        .ok_or_else(|| AppError::InvalidProjectPath(relative.to_string()))?;
    Ok((root, canonical_parent.join(name)))
}

fn is_git_internal(relative_path: &str) -> bool {
    relative_path.trim_matches('/').split('/').next() == Some(".git")
}

pub(crate) fn make_directory(project_path: &str, relative_path: &str) -> Result<(), AppError> {
    if is_git_internal(relative_path) {
        return Err(AppError::Permission(
            "a pasta .git é gerenciada pelo Git".into(),
        ));
    }
    let (_, target) = entry_path(project_path, relative_path)?;
    match fs::create_dir(&target) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            Err(AppError::FileExists(relative_path.to_string()))
        }
        Err(error) => Err(error.into()),
    }
}

pub(crate) fn move_entry(project_path: &str, from: &str, to: &str) -> Result<(), AppError> {
    if is_git_internal(from) || is_git_internal(to) {
        return Err(AppError::Permission(
            "a pasta .git é gerenciada pelo Git".into(),
        ));
    }
    let (_, source) = entry_path(project_path, from)?;
    let (_, target) = entry_path(project_path, to)?;
    if fs::symlink_metadata(&source).is_err() {
        return Err(AppError::InvalidProjectPath(from.to_string()));
    }
    if fs::symlink_metadata(&target).is_ok() {
        return Err(AppError::FileExists(to.to_string()));
    }
    if target.starts_with(&source) {
        return Err(AppError::InvalidProjectPath(
            "não é possível mover uma pasta para dentro dela mesma".into(),
        ));
    }
    fs::rename(source, target)?;
    Ok(())
}

pub(crate) fn remove_entry(project_path: &str, relative_path: &str) -> Result<(), AppError> {
    if is_git_internal(relative_path) {
        return Err(AppError::Permission(
            "a pasta .git não pode ser excluída pela IDE".into(),
        ));
    }
    let (_, target) = entry_path(project_path, relative_path)?;
    let metadata = fs::symlink_metadata(&target)?;
    if metadata.is_dir() {
        fs::remove_dir_all(target)?;
    } else {
        fs::remove_file(target)?;
    }
    Ok(())
}

fn copy_recursive(source: &Path, target: &Path, skipped_links: &mut usize) -> Result<(), AppError> {
    let metadata = fs::symlink_metadata(source)?;
    if metadata.file_type().is_symlink() {
        *skipped_links += 1;
        return Ok(());
    }
    if metadata.is_dir() {
        fs::create_dir(target)?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            copy_recursive(
                &entry.path(),
                &target.join(entry.file_name()),
                skipped_links,
            )?;
        }
    } else {
        fs::copy(source, target)?;
    }
    Ok(())
}

pub(crate) fn copy_entry(project_path: &str, from: &str, to: &str) -> Result<usize, AppError> {
    if is_git_internal(from) || is_git_internal(to) {
        return Err(AppError::Permission(
            "a pasta .git é gerenciada pelo Git".into(),
        ));
    }
    let (_, source) = entry_path(project_path, from)?;
    let (_, target) = entry_path(project_path, to)?;
    if fs::symlink_metadata(&source).is_err() {
        return Err(AppError::InvalidProjectPath(from.to_string()));
    }
    if fs::symlink_metadata(&target).is_ok() {
        return Err(AppError::FileExists(to.to_string()));
    }
    if target.starts_with(&source) {
        return Err(AppError::InvalidProjectPath(
            "não é possível copiar uma pasta para dentro dela mesma".into(),
        ));
    }
    let mut skipped_links = 0;
    copy_recursive(&source, &target, &mut skipped_links)?;
    Ok(skipped_links)
}

fn remote_guard(project_path: &str, relative: &str) -> Result<String, AppError> {
    remote_path_guard_command(project_path, relative)
}

fn remote_quoted(project_path: &str, relative: &str) -> Result<String, AppError> {
    let (_, path) = remote_path_for_file(project_path, relative)?;
    Ok(shell_quote(&path))
}

async fn audit(
    state: &State<'_, AppState>,
    project_path: &str,
    action: &str,
    target: &str,
    details: serde_json::Value,
) {
    if let Ok(database) = pool(state) {
        audit_user_operation(&database, project_path, action, target, details).await;
    }
}

#[tauri::command]
pub(crate) async fn create_directory(
    project_path: String,
    relative_path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        if is_git_internal(&relative_path) {
            return Err(AppError::Permission(
                "a pasta .git é gerenciada pelo Git".into(),
            ));
        }
        let command = format!(
            "{} && mkdir {}",
            remote_guard(&project_path, &relative_path)?,
            remote_quoted(&project_path, &relative_path)?
        );
        run_remote_command(&pool(&state)?, &project_path, &command).await?;
    } else {
        make_directory(&project_path, &relative_path)?;
    }
    audit(
        &state,
        &project_path,
        "directory.create",
        &relative_path,
        serde_json::json!({}),
    )
    .await;
    Ok(())
}

#[tauri::command]
pub(crate) async fn rename_path(
    project_path: String,
    from: String,
    to: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        if is_git_internal(&from) || is_git_internal(&to) {
            return Err(AppError::Permission(
                "a pasta .git é gerenciada pelo Git".into(),
            ));
        }
        let (source, target) = (
            remote_quoted(&project_path, &from)?,
            remote_quoted(&project_path, &to)?,
        );
        let command = format!(
            "{} && {} && test -e {source} && ! test -e {target} && mv -- {source} {target}",
            remote_guard(&project_path, &from)?,
            remote_guard(&project_path, &to)?,
        );
        run_remote_command(&pool(&state)?, &project_path, &command).await?;
    } else {
        move_entry(&project_path, &from, &to)?;
    }
    audit(
        &state,
        &project_path,
        "path.rename",
        &from,
        serde_json::json!({ "to": to }),
    )
    .await;
    Ok(())
}

#[tauri::command]
pub(crate) async fn delete_path(
    project_path: String,
    relative_path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access_sensitive(
        &crate::pool(&state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        if is_git_internal(&relative_path) || relative_path.trim_matches('/').is_empty() {
            return Err(AppError::Permission(
                "este caminho não pode ser excluído pela IDE".into(),
            ));
        }
        let target = remote_quoted(&project_path, &relative_path)?;
        let command = format!(
            "{} && if [ -d {target} ] && [ ! -L {target} ]; then rm -r -- {target}; else rm -- {target}; fi",
            remote_guard(&project_path, &relative_path)?
        );
        run_remote_command(&pool(&state)?, &project_path, &command).await?;
    } else {
        remove_entry(&project_path, &relative_path)?;
    }
    audit(
        &state,
        &project_path,
        "path.delete",
        &relative_path,
        serde_json::json!({}),
    )
    .await;
    Ok(())
}

#[tauri::command]
pub(crate) async fn copy_path(
    project_path: String,
    from: String,
    to: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        if is_git_internal(&from) || is_git_internal(&to) {
            return Err(AppError::Permission(
                "a pasta .git é gerenciada pelo Git".into(),
            ));
        }
        let (source, target) = (
            remote_quoted(&project_path, &from)?,
            remote_quoted(&project_path, &to)?,
        );
        let command = format!(
            "{} && {} && test -e {source} && ! test -e {target} && cp -R -- {source} {target}",
            remote_guard(&project_path, &from)?,
            remote_guard(&project_path, &to)?,
        );
        run_remote_command(&pool(&state)?, &project_path, &command).await?;
    } else {
        copy_entry(&project_path, &from, &to)?;
    }
    audit(
        &state,
        &project_path,
        "path.copy",
        &from,
        serde_json::json!({ "to": to }),
    )
    .await;
    Ok(())
}

#[tauri::command]
pub(crate) async fn reveal_in_file_manager(
    project_path: String,
    relative_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    if parse_remote_project_path(&project_path)?.is_some() {
        return Err(AppError::Permission(
            "Revelar no gerenciador de arquivos só funciona em projetos locais.".into(),
        ));
    }
    let (_, target) = if relative_path.trim().is_empty() {
        let root = project_root(&project_path)?;
        (root.clone(), root)
    } else {
        safe_project_path(&project_path, &relative_path, false)?
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg("-R").arg(&target);
        command
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("explorer");
        command.arg(format!("/select,{}", target.display()));
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(if target.is_dir() {
            target.clone()
        } else {
            target.parent().unwrap_or(&target).to_path_buf()
        });
        command
    };
    command.spawn().map_err(AppError::Io)?;
    Ok(())
}

// ───────────────────────── Git extras ─────────────────────────

fn ensure_local_git(project_path: &str) -> Result<(), AppError> {
    if parse_remote_project_path(project_path)?.is_some() {
        return Err(AppError::Git(
            "este recurso Git ainda não está disponível em projetos SSH".into(),
        ));
    }
    Ok(())
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitNumstat {
    pub path: String,
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
    pub binary: bool,
}

/// Interpreta `git diff --numstat -z` (renomes vêm como `add\tdel\t\0old\0new\0`).
pub(crate) fn parse_numstat(output: &str) -> Vec<GitNumstat> {
    let mut tokens = output.split('\0').peekable();
    let mut entries = Vec::new();
    while let Some(record) = tokens.next() {
        if record.is_empty() {
            continue;
        }
        let mut fields = record.splitn(3, '\t');
        let (Some(added), Some(deleted), Some(path)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        let path = if path.is_empty() {
            let _old = tokens.next();
            tokens.next().unwrap_or("").to_string()
        } else {
            path.to_string()
        };
        if path.is_empty() {
            continue;
        }
        let binary = added == "-" && deleted == "-";
        entries.push(GitNumstat {
            path,
            additions: added.parse().ok(),
            deletions: deleted.parse().ok(),
            binary,
        });
    }
    entries
}

#[tauri::command]
pub(crate) async fn git_numstat(
    project_path: String,
    staged: bool,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<GitNumstat>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    ensure_local_git(&project_path)?;
    let args: &[&str] = if staged {
        &["diff", "--cached", "--numstat", "-z", "--no-ext-diff"]
    } else {
        &["diff", "--numstat", "-z", "--no-ext-diff"]
    };
    Ok(parse_numstat(&run_git(&project_path, args)?))
}

#[tauri::command]
pub(crate) async fn git_file_diff(
    project_path: String,
    path: String,
    staged: bool,
    __tenancy_state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    ensure_local_git(&project_path)?;
    let path = validate_git_path(&path)?;
    if staged {
        run_git(
            &project_path,
            &["diff", "--cached", "--no-ext-diff", "--", path],
        )
    } else {
        run_git(&project_path, &["diff", "--no-ext-diff", "--", path])
    }
}

#[tauri::command]
pub(crate) async fn git_discard(
    project_path: String,
    path: String,
    untracked: bool,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access_sensitive(
        &crate::pool(&state)?,
        &project_path,
        "DEVELOPER",
    )
    .await?;
    ensure_local_git(&project_path)?;
    let path = validate_git_path(&path)?;
    if untracked {
        run_git(&project_path, &["clean", "-f", "-d", "--", path])?;
    } else {
        run_git(&project_path, &["restore", "--worktree", "--", path])?;
    }
    audit(
        &state,
        &project_path,
        "git.discard",
        path,
        serde_json::json!({ "untracked": untracked }),
    )
    .await;
    Ok(())
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitIdentity {
    pub name: Option<String>,
    pub email: Option<String>,
}

#[tauri::command]
pub(crate) async fn git_identity(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<GitIdentity, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    ensure_local_git(&project_path)?;
    let read = |key: &str| {
        run_git(&project_path, &["config", "--get", key])
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    };
    Ok(GitIdentity {
        name: read("user.name"),
        email: read("user.email"),
    })
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitRef {
    pub name: String,
    pub kind: String,
}

pub(crate) fn parse_refs(output: &str) -> Vec<GitRef> {
    output
        .lines()
        .filter_map(|line| {
            let (full, short) = line.split_once('\t')?;
            let kind = if full.starts_with("refs/heads/") {
                "branch"
            } else if full.starts_with("refs/remotes/") {
                if full.ends_with("/HEAD") {
                    return None;
                }
                "remote"
            } else if full.starts_with("refs/tags/") {
                "tag"
            } else {
                return None;
            };
            Some(GitRef {
                name: short.to_string(),
                kind: kind.into(),
            })
        })
        .collect()
}

#[tauri::command]
pub(crate) async fn git_refs(
    project_path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<GitRef>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    ensure_local_git(&project_path)?;
    let output = run_git(
        &project_path,
        &[
            "for-each-ref",
            "--format=%(refname)\t%(refname:short)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ],
    )?;
    Ok(parse_refs(&output))
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitComparedFile {
    pub path: String,
    pub status: String,
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitComparison {
    pub base: String,
    pub merge_base: String,
    pub files: Vec<GitComparedFile>,
}

/// Interpreta `git diff --name-status -z` (renomes/cópias trazem dois caminhos).
pub(crate) fn parse_name_status(output: &str) -> Vec<(String, String)> {
    let mut tokens = output.split('\0');
    let mut entries = Vec::new();
    while let Some(status) = tokens.next() {
        if status.is_empty() {
            continue;
        }
        let letter = status.chars().next().unwrap_or('M');
        let path = if matches!(letter, 'R' | 'C') {
            let _old = tokens.next();
            tokens.next()
        } else {
            tokens.next()
        };
        if let Some(path) = path.filter(|path| !path.is_empty()) {
            entries.push((letter.to_string(), path.to_string()));
        }
    }
    entries
}

#[tauri::command]
pub(crate) async fn git_compare(
    project_path: String,
    base: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<GitComparison, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    ensure_local_git(&project_path)?;
    let base = resolve_worktree_base(&project_path, Some(&base))?
        .ok_or_else(|| AppError::Git("informe a referência base".into()))?;
    let merge_base = run_git(&project_path, &["merge-base", base.as_str(), "HEAD"])
        .map_err(|_| AppError::Git("não há ancestral comum entre a base e o HEAD".into()))?
        .trim()
        .to_string();
    let range = format!("{merge_base}..HEAD");
    let status = parse_name_status(&run_git(
        &project_path,
        &["diff", "--name-status", "-z", range.as_str()],
    )?);
    let numstat = parse_numstat(&run_git(
        &project_path,
        &["diff", "--numstat", "-z", range.as_str()],
    )?);
    let files = status
        .into_iter()
        .map(|(status, path)| {
            let counts = numstat.iter().find(|entry| entry.path == path);
            GitComparedFile {
                additions: counts.and_then(|entry| entry.additions),
                deletions: counts.and_then(|entry| entry.deletions),
                path,
                status,
            }
        })
        .collect();
    Ok(GitComparison {
        base,
        merge_base,
        files,
    })
}

#[tauri::command]
pub(crate) async fn git_show_file_at(
    project_path: String,
    rev: String,
    path: String,
    __tenancy_state: State<'_, AppState>,
) -> Result<String, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    ensure_local_git(&project_path)?;
    let path = validate_git_path(&path)?;
    let rev = validate_git_branch(&rev)?;
    let spec = format!("{rev}:{path}");
    run_git(&project_path, &["show", spec.as_str()])
}

const MAX_PATCH_BYTES: usize = 256 * 1024;

/// Valida um patch de UM arquivo (um trecho) antes de aplicá-lo ao índice. Devolve o caminho alvo.
pub(crate) fn validate_hunk_patch(patch: &str) -> Result<String, AppError> {
    if patch.len() > MAX_PATCH_BYTES {
        return Err(AppError::Git("o trecho excede o limite de 256 KiB".into()));
    }
    if patch.contains('\0') || patch.contains("GIT binary patch") {
        return Err(AppError::Git("patches binários não são suportados".into()));
    }
    let headers = patch
        .lines()
        .filter(|line| line.starts_with("diff --git "))
        .collect::<Vec<_>>();
    let [header] = headers.as_slice() else {
        return Err(AppError::Git(
            "o patch deve conter exatamente um arquivo".into(),
        ));
    };
    let rest = header.trim_start_matches("diff --git ");
    let (old, new) = rest
        .split_once(" b/")
        .and_then(|(old, new)| {
            old.strip_prefix("a/")
                .map(|old| (old.to_string(), new.to_string()))
        })
        .ok_or_else(|| AppError::Git("cabeçalho de patch inválido".into()))?;
    if old != new {
        return Err(AppError::Git(
            "renomeações não podem ser aplicadas por trecho".into(),
        ));
    }
    validate_git_path(&new)?;
    for line in patch.lines() {
        let forbidden = [
            "rename ",
            "copy ",
            "new file mode",
            "deleted file mode",
            "old mode",
            "new mode",
        ];
        if forbidden.iter().any(|prefix| line.starts_with(prefix)) {
            return Err(AppError::Git(
                "somente alterações de conteúdo podem ser aplicadas por trecho".into(),
            ));
        }
    }
    if !patch.lines().any(|line| line.starts_with("@@ ")) {
        return Err(AppError::Git("o patch não contém trechos".into()));
    }
    Ok(new)
}

fn run_git_with_input(project_path: &str, args: &[&str], input: &str) -> Result<String, AppError> {
    use std::io::Write;
    let root = project_root(project_path)?;
    let mut child = Command::new("git")
        .args(args)
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(input.as_bytes())?;
    }
    let output = child.wait_with_output()?;
    if !output.status.success() {
        return Err(AppError::Git(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Aplica (`stage`) ou reverte (`unstage`) um único trecho no índice; o arquivo de trabalho não é alterado.
pub(crate) fn apply_hunk_to_index(
    project_path: &str,
    patch: &str,
    unstage: bool,
) -> Result<String, AppError> {
    let path = validate_hunk_patch(patch)?;
    let mut args = vec!["apply", "--cached", "--recount", "--whitespace=nowarn"];
    if unstage {
        args.push("--reverse");
    }
    args.push("-");
    run_git_with_input(project_path, &args, patch)?;
    Ok(path)
}

#[tauri::command]
pub(crate) async fn git_apply_hunk(
    project_path: String,
    patch: String,
    unstage: bool,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    crate::tenancy::require_project_access(&crate::pool(&state)?, &project_path, "DEVELOPER")
        .await?;
    ensure_local_git(&project_path)?;
    let path = apply_hunk_to_index(&project_path, &patch, unstage)?;
    audit(
        &state,
        &project_path,
        if unstage {
            "git.unstage.hunk"
        } else {
            "git.stage.hunk"
        },
        &path,
        serde_json::json!({}),
    )
    .await;
    Ok(())
}

/// Quais dos caminhos informados são ignorados pelo .gitignore.
#[tauri::command]
pub(crate) async fn git_check_ignored(
    project_path: String,
    paths: Vec<String>,
    __tenancy_state: State<'_, AppState>,
) -> Result<Vec<String>, AppError> {
    crate::tenancy::require_project_access(
        &crate::pool(&__tenancy_state)?,
        &project_path,
        "VIEWER",
    )
    .await?;
    if paths.is_empty() || parse_remote_project_path(&project_path)?.is_some() {
        return Ok(Vec::new());
    }
    let root = project_root(&project_path)?;
    if !root.join(".git").exists() {
        return Ok(Vec::new());
    }
    let mut child = Command::new("git")
        .args(["check-ignore", "-z", "--stdin"])
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        let input = paths
            .iter()
            .filter(|path| !path.contains('\0'))
            .cloned()
            .collect::<Vec<_>>()
            .join("\0");
        let _ = stdin.write_all(input.as_bytes());
    }
    let output = child.wait_with_output()?;
    Ok(String::from_utf8_lossy(&output.stdout)
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_string)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_project(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("cactos-tools-{name}-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).expect("criar projeto");
        fs::canonicalize(&root).expect("canonicalizar")
    }

    fn git(root: &Path, args: &[&str]) {
        let status = Command::new("git")
            .args(args)
            .current_dir(root)
            .output()
            .expect("git");
        assert!(
            status.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&status.stderr)
        );
    }

    fn init_repo(root: &Path) {
        git(root, &["init", "-q", "-b", "main"]);
        git(root, &["config", "user.email", "qa@test.invalid"]);
        git(root, &["config", "user.name", "QA"]);
    }

    #[test]
    fn filtra_caminhos_sensiveis_ocultos_e_de_build() {
        assert!(path_is_searchable("src/app.ts", false, true));
        assert!(!path_is_searchable(".env", true, true));
        assert!(!path_is_searchable("config/.env.local", true, true));
        assert!(!path_is_searchable("keys/server.pem", true, true));
        assert!(!path_is_searchable("node_modules/x/index.js", true, true));
        assert!(!path_is_searchable(".git/config", true, true));
        assert!(!path_is_searchable("target/debug/a.rs", true, true));
        assert!(path_is_searchable("target/a.rs", true, false));
        assert!(path_is_searchable(".github/workflows/ci.yml", true, true));
        assert!(!path_is_searchable(".github/workflows/ci.yml", false, true));
    }

    #[test]
    fn calcula_trecho_com_posicao_utf16_e_janela_para_linhas_longas() {
        let (preview, column, length) = make_preview("    const café = 1;", 10, 15);
        assert_eq!(preview, "const café = 1;");
        let units = preview.encode_utf16().collect::<Vec<_>>();
        assert_eq!(
            String::from_utf16(&units[column..column + length]).unwrap(),
            "café"
        );
        let long = format!("{}needle{}", "a".repeat(300), "b".repeat(300));
        let (preview, column, length) = make_preview(&long, 300, 306);
        assert!(preview.starts_with('…') && preview.chars().count() <= 241);
        let units = preview.encode_utf16().collect::<Vec<_>>();
        assert_eq!(
            String::from_utf16(&units[column..column + length]).unwrap(),
            "needle"
        );
    }

    #[test]
    fn pontua_nomes_por_exato_prefixo_trecho_caminho_e_subsequencia() {
        assert_eq!(name_score("src/App.tsx", "app.tsx"), Some(0));
        assert_eq!(name_score("src/AppShell.tsx", "app"), Some(1));
        assert_eq!(name_score("src/MyApp.tsx", "app"), Some(2));
        assert_eq!(name_score("src/app/index.ts", "app/in"), Some(3));
        assert_eq!(name_score("src/components/Panel.tsx", "scpt"), Some(4));
        assert_eq!(name_score("src/a.ts", "zzz"), None);
    }

    #[test]
    fn busca_conteudo_literal_regex_palavra_e_caixa_ignorando_binarios_e_segredos() {
        let root = temp_project("search");
        init_repo(&root);
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(
            root.join("src/a.ts"),
            "const Needle = 1;\nlet needles = 2;\n// NEEDLE\n",
        )
        .unwrap();
        fs::write(root.join("README.md"), "needle\n").unwrap();
        fs::write(root.join(".env"), "needle=segredo\n").unwrap();
        fs::write(root.join("bin.dat"), b"needle\0\x01\x02").unwrap();
        fs::write(root.join("latin1.txt"), b"needle \xe9\n").unwrap();
        fs::write(root.join(".gitignore"), "ignored.txt\n").unwrap();
        fs::write(root.join("ignored.txt"), "needle\n").unwrap();
        let cancel = AtomicBool::new(false);
        let search = |query: &str, options: SearchOptions| {
            search_local_content(&root, query, &options, &cancel).unwrap()
        };

        let all = search("needle", SearchOptions::default());
        let paths = all
            .matches
            .iter()
            .map(|m| m.path.as_str())
            .collect::<Vec<_>>();
        assert!(paths.contains(&"src/a.ts") && paths.contains(&"README.md"));
        assert!(!paths.contains(&".env"), "segredos não são lidos");
        assert!(!paths.contains(&"ignored.txt"), "respeita .gitignore");
        assert_eq!(all.skipped_binary, 1);
        assert_eq!(all.skipped_encoding, 1);
        assert_eq!(
            all.matches.iter().filter(|m| m.path == "src/a.ts").count(),
            3
        );

        let sensitive = search(
            "Needle",
            SearchOptions {
                case_sensitive: true,
                ..Default::default()
            },
        );
        assert_eq!(
            sensitive
                .matches
                .iter()
                .filter(|m| m.path == "src/a.ts")
                .count(),
            1
        );
        let whole = search(
            "needle",
            SearchOptions {
                whole_word: true,
                ..Default::default()
            },
        );
        assert!(whole
            .matches
            .iter()
            .filter(|m| m.path == "src/a.ts")
            .all(|m| m.line != 2));
        let regex = search(
            r"need\w+ =",
            SearchOptions {
                regex: true,
                ..Default::default()
            },
        );
        assert_eq!(
            regex
                .matches
                .iter()
                .filter(|m| m.path == "src/a.ts")
                .count(),
            2
        );
        let literal = search("a.b", SearchOptions::default());
        assert!(literal.matches.is_empty());
        let error = search_local_content(
            &root,
            "(",
            &SearchOptions {
                regex: true,
                ..Default::default()
            },
            &cancel,
        );
        assert!(matches!(error, Err(AppError::Search(_))));

        let limited = search(
            "needle",
            SearchOptions {
                max_results: Some(1),
                ..Default::default()
            },
        );
        assert!(limited.truncated && limited.matches.len() == 1);
        let aborted = AtomicBool::new(true);
        assert!(
            search_local_content(&root, "needle", &SearchOptions::default(), &aborted)
                .unwrap()
                .cancelled
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn busca_nomes_com_espacos_e_ocultos() {
        let root = temp_project("names");
        fs::create_dir_all(root.join(".github/workflows")).unwrap();
        fs::write(root.join(".github/workflows/ci.yml"), "x").unwrap();
        fs::write(root.join("Meu Arquivo.md"), "x").unwrap();
        let cancel = AtomicBool::new(false);
        let outcome = search_local_names(&root, "meu arq", &SearchOptions::default(), &cancel);
        assert_eq!(
            outcome.matches.first().map(|m| m.path.as_str()),
            Some("Meu Arquivo.md")
        );
        let hidden = search_local_names(&root, "ci.yml", &SearchOptions::default(), &cancel);
        assert_eq!(
            hidden.matches.first().map(|m| m.path.as_str()),
            Some(".github/workflows/ci.yml")
        );
        let without = search_local_names(
            &root,
            "ci.yml",
            &SearchOptions {
                include_hidden: Some(false),
                ..Default::default()
            },
            &cancel,
        );
        assert!(without.matches.is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn operacoes_de_arquivo_respeitam_o_escopo_e_nao_sobrescrevem() {
        let root = temp_project("files");
        let project = root.to_str().unwrap();
        make_directory(project, "pasta com espaço").unwrap();
        assert!(matches!(
            make_directory(project, "pasta com espaço"),
            Err(AppError::FileExists(_))
        ));
        fs::write(root.join("pasta com espaço/a.txt"), "conteúdo").unwrap();
        copy_entry(project, "pasta com espaço", "copia").unwrap();
        assert_eq!(
            fs::read_to_string(root.join("copia/a.txt")).unwrap(),
            "conteúdo"
        );
        assert!(matches!(
            copy_entry(project, "pasta com espaço", "copia"),
            Err(AppError::FileExists(_))
        ));
        assert!(copy_entry(project, "copia", "copia/dentro").is_err());
        move_entry(project, "copia/a.txt", "b.txt").unwrap();
        assert!(root.join("b.txt").exists() && !root.join("copia/a.txt").exists());
        assert!(
            move_entry(project, "b.txt", "pasta com espaço/a.txt").is_err(),
            "não sobrescreve"
        );
        assert!(move_entry(project, "b.txt", "../fora.txt").is_err());
        assert!(entry_path(project, "").is_err());
        assert!(entry_path(project, "../x").is_err());
        assert!(make_directory(project, ".git/x").is_err());
        remove_entry(project, "copia").unwrap();
        assert!(!root.join("copia").exists());
        assert!(remove_entry(project, ".git").is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn excluir_remove_o_link_e_nunca_o_alvo_externo() {
        let root = temp_project("links");
        let outside = temp_project("outside");
        fs::write(outside.join("segredo.txt"), "x").unwrap();
        std::os::unix::fs::symlink(&outside, root.join("atalho")).unwrap();
        let project = root.to_str().unwrap();
        remove_entry(project, "atalho").unwrap();
        assert!(!root.join("atalho").exists());
        assert!(
            outside.join("segredo.txt").exists(),
            "o alvo do link deve permanecer"
        );
        std::os::unix::fs::symlink(&outside, root.join("atalho2")).unwrap();
        assert!(
            entry_path(project, "atalho2/segredo.txt").is_err(),
            "não atravessa links para fora"
        );
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn interpreta_numstat_name_status_e_refs() {
        let numstat = parse_numstat(
            "3\t1\tsrc/a b.ts\0-\t-\timg.png\0 5\t0\t\0old.ts\0new.ts\0".trim_start(),
        );
        assert_eq!(
            numstat[0],
            GitNumstat {
                path: "src/a b.ts".into(),
                additions: Some(3),
                deletions: Some(1),
                binary: false
            }
        );
        assert!(numstat[1].binary && numstat[1].additions.is_none());
        assert_eq!(numstat[2].path, "new.ts");
        let status = parse_name_status("M\0a.ts\0R100\0old.ts\0new.ts\0A\0c d.ts\0");
        assert_eq!(
            status,
            vec![
                ("M".into(), "a.ts".into()),
                ("R".into(), "new.ts".into()),
                ("A".into(), "c d.ts".into())
            ]
        );
        let refs = parse_refs("refs/heads/main\tmain\nrefs/remotes/origin/HEAD\torigin\nrefs/remotes/origin/main\torigin/main\nrefs/tags/v1\tv1\n");
        assert_eq!(
            refs.iter().map(|r| r.kind.as_str()).collect::<Vec<_>>(),
            vec!["branch", "remote", "tag"]
        );
    }

    #[test]
    fn fluxo_git_numstat_comparacao_descarte_amend_e_identidade() {
        let root = temp_project("git-flow");
        init_repo(&root);
        let project = root.to_str().unwrap();
        fs::write(root.join("a.txt"), "1\n2\n").unwrap();
        fs::write(root.join("com espaço.txt"), "x\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "base"]);
        git(&root, &["switch", "-q", "-c", "feature"]);
        fs::write(root.join("a.txt"), "1\n2\n3\n4\n").unwrap();
        git(&root, &["commit", "-qam", "feature"]);

        let comparison = tauri::async_runtime::block_on(git_compare(
            project.to_string(),
            "main".into(),
            crate::gate_state(),
        ))
        .unwrap();
        assert_eq!(comparison.files.len(), 1);
        assert_eq!(
            (comparison.files[0].additions, comparison.files[0].deletions),
            (Some(2), Some(0))
        );
        assert!(tauri::async_runtime::block_on(git_compare(
            project.to_string(),
            "nao-existe".into(),
            crate::gate_state()
        ))
        .is_err());
        assert!(tauri::async_runtime::block_on(git_compare(
            project.to_string(),
            "--output=x".into(),
            crate::gate_state()
        ))
        .is_err());
        let original = tauri::async_runtime::block_on(git_show_file_at(
            project.to_string(),
            comparison.merge_base.clone(),
            "a.txt".into(),
            crate::gate_state(),
        ))
        .unwrap();
        assert_eq!(original, "1\n2\n");

        fs::write(root.join("a.txt"), "mudou\n").unwrap();
        fs::write(root.join("com espaço.txt"), "y\ny\n").unwrap();
        let unstaged = tauri::async_runtime::block_on(git_numstat(
            project.to_string(),
            false,
            crate::gate_state(),
        ))
        .unwrap();
        assert!(unstaged.iter().any(|e| e.path == "com espaço.txt"
            && e.additions == Some(2)
            && e.deletions == Some(1)));
        git(&root, &["add", "a.txt"]);
        let staged = tauri::async_runtime::block_on(git_numstat(
            project.to_string(),
            true,
            crate::gate_state(),
        ))
        .unwrap();
        assert_eq!(staged.len(), 1);
        let diff = tauri::async_runtime::block_on(git_file_diff(
            project.to_string(),
            "a.txt".into(),
            true,
            crate::gate_state(),
        ))
        .unwrap();
        assert!(diff.contains("+mudou"));

        // Descartar restaura o arquivo e limpa somente o caminho informado.
        fs::write(root.join("novo.txt"), "u").unwrap();
        fs::write(root.join("outro.txt"), "u").unwrap();
        run_git_discard(project, "com espaço.txt", false);
        assert_eq!(
            fs::read_to_string(root.join("com espaço.txt")).unwrap(),
            "x\n"
        );
        run_git_discard(project, "novo.txt", true);
        assert!(!root.join("novo.txt").exists() && root.join("outro.txt").exists());

        let identity =
            tauri::async_runtime::block_on(git_identity(project.to_string(), crate::gate_state()))
                .unwrap();
        assert_eq!(identity.email.as_deref(), Some("qa@test.invalid"));
        let refs =
            tauri::async_runtime::block_on(git_refs(project.to_string(), crate::gate_state()))
                .unwrap();
        assert!(refs.iter().any(|r| r.name == "main" && r.kind == "branch"));

        // Amend: permitido sem upstream; bloqueado quando o commit já foi enviado.
        assert!(ensure_amend_allowed(project).is_ok());
        let remote = temp_project("remote");
        git(&remote, &["init", "-q", "--bare", "-b", "feature"]);
        git(
            &root,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        git(&root, &["push", "-q", "-u", "origin", "feature"]);
        assert!(ensure_amend_allowed(project)
            .unwrap_err()
            .to_string()
            .contains("já foi enviado"));
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(remote).unwrap();
    }

    #[test]
    fn stage_e_unstage_por_trecho_atualizam_somente_o_indice() {
        let root = temp_project("hunks");
        init_repo(&root);
        let project = root.to_str().unwrap();
        let original = (1..=30).map(|n| format!("linha {n}\n")).collect::<String>();
        fs::write(root.join("a b.txt"), &original).unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "base"]);
        let modified = original
            .replace("linha 2\n", "linha 2 alterada\n")
            .replace("linha 28\n", "linha 28 alterada\n");
        fs::write(root.join("a b.txt"), &modified).unwrap();

        let diff = run_git(project, &["diff", "--no-ext-diff", "--", "a b.txt"]).unwrap();
        let header_end = diff.find("@@ ").unwrap();
        let (header, body) = diff.split_at(header_end);
        let second = body[3..].find("@@ ").map(|i| i + 3).expect("dois trechos");
        let hunk1 = format!("{header}{}", &body[..second]);
        let hunk2 = format!("{header}{}", &body[second..]);

        apply_hunk_to_index(project, &hunk1, false).unwrap();
        let staged = run_git(project, &["diff", "--cached", "--no-ext-diff"]).unwrap();
        assert!(staged.contains("+linha 2 alterada") && !staged.contains("linha 28 alterada"));
        assert_eq!(
            fs::read_to_string(root.join("a b.txt")).unwrap(),
            modified,
            "o arquivo de trabalho não muda"
        );
        let unstaged = run_git(project, &["diff", "--no-ext-diff"]).unwrap();
        assert!(unstaged.contains("+linha 28 alterada") && !unstaged.contains("linha 2 alterada"));

        apply_hunk_to_index(project, &hunk1, true).unwrap();
        assert!(run_git(project, &["diff", "--cached"])
            .unwrap()
            .trim()
            .is_empty());
        apply_hunk_to_index(project, &hunk2, false).unwrap();
        let both = run_git(project, &["diff", "--cached", "--no-ext-diff"]).unwrap();
        assert!(both.contains("+linha 28 alterada") && !both.contains("linha 2 alterada"));
        // Reaplicar o mesmo trecho falha com erro real do Git (não corrompe o índice).
        assert!(apply_hunk_to_index(project, &hunk2, false).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    /// Fluxo de QA em repositório descartável com disco e Git reais (equivale ao roteiro manual da janela).
    #[test]
    fn fluxo_de_qa_em_repositorio_descartavel() {
        let root = temp_project("qa-fluxo");
        init_repo(&root);
        let project = root.to_str().unwrap();
        fs::create_dir_all(root.join(".github/workflows")).unwrap();
        fs::write(
            root.join(".github/workflows/ci.yml"),
            "name: ci\non: push\n",
        )
        .unwrap();
        fs::write(root.join("README.md"), "# Projeto QA\n").unwrap();
        fs::write(root.join(".gitignore"), "ignorado/\n").unwrap();
        fs::create_dir_all(root.join("ignorado")).unwrap();
        fs::write(root.join("ignorado/x.txt"), "agulha\n").unwrap();

        // 1. expandir .github/workflows (cada nível é uma listagem sob demanda)
        let level1 = fs::read_dir(root.join(".github")).unwrap().count();
        let level2: Vec<_> = fs::read_dir(root.join(".github/workflows"))
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!((level1, level2), (1, vec!["ci.yml".to_string()]));

        // 2. pesquisar arquivos e conteúdo (respeitando .gitignore)
        let cancel = AtomicBool::new(false);
        let names = search_local_names(&root, "ci", &SearchOptions::default(), &cancel);
        assert!(names
            .matches
            .iter()
            .any(|m| m.path == ".github/workflows/ci.yml"));
        let content =
            search_local_content(&root, "push", &SearchOptions::default(), &cancel).unwrap();
        assert!(content
            .matches
            .iter()
            .any(|m| m.path == ".github/workflows/ci.yml" && m.line == 2));
        let hidden =
            search_local_content(&root, "agulha", &SearchOptions::default(), &cancel).unwrap();
        assert!(
            hidden.matches.is_empty(),
            "arquivo ignorado não entra na busca"
        );

        // 3. criar, renomear, salvar
        make_directory(project, "docs").unwrap();
        fs::write(root.join("docs/nota.md"), "primeira versão\n").unwrap();
        move_entry(project, "docs/nota.md", "docs/nota-renomeada.md").unwrap();
        assert!(
            !root.join("docs/nota.md").exists() && root.join("docs/nota-renomeada.md").exists()
        );
        fs::write(root.join("docs/nota-renomeada.md"), "versão salva\n").unwrap();

        // 4. alterações, stage, unstage e commit
        git(&root, &["add", ".github", "README.md", ".gitignore"]);
        git(&root, &["commit", "-qm", "base"]);
        fs::write(root.join("README.md"), "# Projeto QA\nlinha nova\n").unwrap();
        let status = run_git(project, &["status", "--porcelain=v1"]).unwrap();
        assert!(status.contains(" M README.md") && status.contains("?? docs/"));
        git(&root, &["add", "README.md"]);
        assert!(run_git(project, &["status", "--porcelain=v1"])
            .unwrap()
            .contains("M  README.md"));
        git(&root, &["restore", "--staged", "README.md"]);
        assert!(run_git(project, &["status", "--porcelain=v1"])
            .unwrap()
            .contains(" M README.md"));
        git(&root, &["add", "README.md", "docs"]);
        git(&root, &["commit", "-qm", "feat: segunda versão"]);
        let log = run_git(project, &["log", "--format=%s"]).unwrap();
        assert_eq!(
            log.lines().collect::<Vec<_>>(),
            vec!["feat: segunda versão", "base"]
        );
        assert!(run_git(project, &["status", "--porcelain=v1"])
            .unwrap()
            .trim()
            .is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rejeita_patches_perigosos_ou_fora_do_escopo() {
        let ok = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n";
        assert_eq!(validate_hunk_patch(ok).unwrap(), "src/a.ts");
        assert!(validate_hunk_patch(&ok.replace("src/a.ts", "../fora.ts")).is_err());
        assert!(
            validate_hunk_patch(&format!("{ok}{ok}")).is_err(),
            "dois arquivos"
        );
        assert!(
            validate_hunk_patch("diff --git a/x b/y\n@@ -1 +1 @@\n").is_err(),
            "renomeação"
        );
        assert!(validate_hunk_patch(
            "diff --git a/x b/x\nnew file mode 100644\n@@ -0,0 +1 @@\n+a\n"
        )
        .is_err());
        assert!(
            validate_hunk_patch("diff --git a/x b/x\n--- a/x\n+++ b/x\n").is_err(),
            "sem trechos"
        );
        assert!(validate_hunk_patch(&"x".repeat(300_000)).is_err());
        assert!(validate_hunk_patch("lixo").is_err());
    }

    fn run_git_discard(project: &str, path: &str, untracked: bool) {
        // Reproduz exatamente os argumentos de `git_discard` sem precisar do estado do Tauri.
        let path = validate_git_path(path).unwrap();
        if untracked {
            run_git(project, &["clean", "-f", "-d", "--", path]).unwrap();
        } else {
            run_git(project, &["restore", "--worktree", "--", path]).unwrap();
        }
    }
}
