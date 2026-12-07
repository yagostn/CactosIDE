//! Modo de permissão escolhido pelo usuário no chat. É separado do sandbox gravado na sessão
//! (`read-only` | `workspace-write`): ele só decide quanto o agente pode fazer sem perguntar.

use super::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PermissionMode {
    /// Pede aprovação antes de escrever (comportamento padrão do runtime).
    Ask,
    /// Aceita edições de arquivos do projeto; não executa comandos no Claude.
    Edits,
    /// A própria CLI revisa e aprova o que considerar seguro.
    Auto,
    /// Sem aprovações e sem sandbox. Só em projetos locais.
    Full,
}

impl PermissionMode {
    /// Somente leitura sempre vence: nenhum modo amplia uma sessão que não pode escrever.
    pub(crate) fn resolve(
        value: Option<&str>,
        sandbox: &str,
        remote: bool,
    ) -> Result<Self, AppError> {
        let mode = match value.map(str::trim) {
            None | Some("") | Some("ask") => Self::Ask,
            Some("edits") => Self::Edits,
            Some("auto") => Self::Auto,
            Some("full") => Self::Full,
            Some(_) => return Err(AppError::Permission("modo de permissão inválido".into())),
        };
        if sandbox != "workspace-write" {
            return Ok(Self::Ask);
        }
        if remote && mode == Self::Full {
            return Err(AppError::Permission(
                "acesso total só é permitido em projetos locais".into(),
            ));
        }
        Ok(mode)
    }

    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Ask => "ask",
            Self::Edits => "edits",
            Self::Auto => "auto",
            Self::Full => "full",
        }
    }

    /// Só o modo com aprovação conversa com o Claude por stdin para responder pedidos.
    pub(crate) fn claude_host_prompts(self, sandbox: &str) -> bool {
        sandbox == "workspace-write" && self == Self::Ask
    }

    pub(crate) fn gemini_approval(self) -> Option<&'static str> {
        match self {
            Self::Ask => None,
            Self::Edits | Self::Auto => Some("auto_edit"),
            Self::Full => Some("yolo"),
        }
    }

    /// Flags de sandbox do `codex exec` para uma sessão nova.
    pub(crate) fn codex_start_flags(self, sandbox: &str) -> Vec<String> {
        let flags: &[&str] = match self {
            Self::Auto => &["--approve-for-me"],
            Self::Full => &["--dangerously-bypass-approvals-and-sandbox"],
            Self::Ask | Self::Edits => return vec!["--sandbox".into(), sandbox.into()],
        };
        flags.iter().map(ToString::to_string).collect()
    }

    /// `codex exec resume` não aceita `--sandbox`; só o acesso total precisa de flag.
    pub(crate) fn codex_resume_flags(self) -> Vec<String> {
        match self {
            Self::Full => vec!["--dangerously-bypass-approvals-and-sandbox".into()],
            _ => Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn somente_leitura_ignora_o_modo_e_ssh_recusa_acesso_total() {
        let read = PermissionMode::resolve(Some("full"), "read-only", false).unwrap();
        assert_eq!(read, PermissionMode::Ask);
        assert!(PermissionMode::resolve(Some("full"), "workspace-write", true).is_err());
        assert!(PermissionMode::resolve(Some("root"), "workspace-write", false).is_err());
        let none = PermissionMode::resolve(None, "workspace-write", false).unwrap();
        assert_eq!(none, PermissionMode::Ask);
    }

    #[test]
    fn apenas_acesso_total_desliga_o_sandbox() {
        for mode in [
            PermissionMode::Ask,
            PermissionMode::Edits,
            PermissionMode::Auto,
        ] {
            let claude = claude_args("workspace-write", mode, None).join(" ");
            assert!(!claude.contains("bypass") && !claude.contains("dangerously"));
            let codex = mode.codex_start_flags("workspace-write").join(" ");
            assert!(!codex.contains("dangerously"));
        }
        let full = claude_args("workspace-write", PermissionMode::Full, None);
        assert!(full
            .iter()
            .any(|arg| arg == "--dangerously-skip-permissions"));
        let edits = claude_args("workspace-write", PermissionMode::Edits, None).join(" ");
        assert!(edits.contains("acceptEdits") && !edits.contains("Bash"));
        assert!(!edits.contains("--permission-prompt-tool"));
    }
}
