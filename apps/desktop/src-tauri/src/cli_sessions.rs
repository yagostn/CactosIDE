//! Acha a conversa mais recente que a CLI interativa gravou para uma pasta, para continuá-la no Chat.

use std::{
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    time::SystemTime,
};

fn config_home(variable: &str, fallback: &str) -> Option<PathBuf> {
    std::env::var_os(variable)
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(fallback)))
}

pub fn latest(agent_id: &str, cwd: &str) -> Option<String> {
    match agent_id {
        "claude" => latest_claude(&config_home("CLAUDE_CONFIG_DIR", ".claude")?, cwd),
        "codex" => latest_codex(&config_home("CODEX_HOME", ".codex")?, cwd),
        _ => None,
    }
}

fn jsonl_files(dir: &Path, depth: u8, found: &mut Vec<(SystemTime, PathBuf)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if depth > 0 {
                jsonl_files(&path, depth - 1, found);
            }
        } else if path
            .extension()
            .is_some_and(|extension| extension == "jsonl")
        {
            if let Ok(modified) = entry.metadata().and_then(|meta| meta.modified()) {
                found.push((modified, path));
            }
        }
    }
}

fn newest_first(dir: &Path, depth: u8) -> Vec<PathBuf> {
    let mut found = Vec::new();
    jsonl_files(dir, depth, &mut found);
    found.sort_by_key(|entry| std::cmp::Reverse(entry.0));
    found.into_iter().map(|(_, path)| path).collect()
}

fn latest_claude(home: &Path, cwd: &str) -> Option<String> {
    // O Claude Code nomeia a pasta do projeto trocando tudo que não é letra ou número por "-".
    let folder: String = cwd
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let newest = newest_first(&home.join("projects").join(folder), 0)
        .into_iter()
        .next()?;
    newest.file_stem()?.to_str().map(ToString::to_string)
}

fn latest_codex(home: &Path, cwd: &str) -> Option<String> {
    // sessions/AAAA/MM/DD/rollout-*.jsonl; a primeira linha descreve a sessão.
    newest_first(&home.join("sessions"), 3)
        .into_iter()
        .take(300)
        .find_map(|path| {
            let mut line = String::new();
            BufReader::new(fs::File::open(path).ok()?)
                .read_line(&mut line)
                .ok()?;
            let meta: serde_json::Value = serde_json::from_str(&line).ok()?;
            let payload = meta.get("payload")?;
            // Subagentes gravam `source` como objeto e não são a conversa do usuário.
            if payload.get("cwd")?.as_str()? != cwd
                || payload.get("source").is_some_and(|v| v.is_object())
            {
                return None;
            }
            payload.get("id")?.as_str().map(ToString::to_string)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acha_a_conversa_da_pasta_em_cada_cli() {
        let home = std::env::temp_dir().join(format!("cactos-cli-{}", uuid::Uuid::new_v4()));
        let claude = home.join("projects").join("-tmp-meu-projeto");
        let codex = home.join("sessions/2026/12/07");
        fs::create_dir_all(&claude).unwrap();
        fs::create_dir_all(&codex).unwrap();
        fs::write(claude.join("abc.jsonl"), "{}").unwrap();
        fs::write(
            codex.join("rollout-a.jsonl"),
            "{\"payload\":{\"id\":\"cx-1\",\"cwd\":\"/tmp/meu projeto\",\"source\":\"cli\"}}\n",
        )
        .unwrap();
        assert_eq!(
            latest_claude(&home, "/tmp/meu projeto").as_deref(),
            Some("abc")
        );
        assert_eq!(
            latest_codex(&home, "/tmp/meu projeto").as_deref(),
            Some("cx-1")
        );
        assert_eq!(latest_codex(&home, "/tmp/outro"), None);
        fs::remove_dir_all(home).unwrap();
    }
}
