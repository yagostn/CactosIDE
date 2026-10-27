//! Voz e mídia: armazenamento seguro de anexos (imagens e áudio), captura de tela, transcrição local, exportação
//! e entrega de imagens aos agentes conforme a capacidade real de cada CLI.
//!
//! Princípios:
//! - O tipo de um arquivo vem da **assinatura** (magic bytes), nunca do nome ou do que o front declara.
//! - Só arquivos dentro das pastas de mídia (`<dados do app>/media` ou `<projeto>/.cactos/media`) são listados,
//!   pré-visualizados, exportados, apagados ou enviados a um agente.
//! - Nada sai da máquina daqui: transcrição só com motor local configurado; capturas e áudio ficam em disco (0600).
//! - Nenhum agente recebe imagem se a CLI dele não tem um mecanismo verificado (ver `agent_image_delivery`).

use super::*;
use base64::Engine;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

const MEDIA_DIR: &str = "media";
const PROJECT_MEDIA: [&str; 2] = [".cactos", "media"];
/// Teto absoluto, independente da preferência do usuário.
const HARD_MAX_BYTES: usize = 50 * 1024 * 1024;
const PREVIEW_MAX_BYTES: u64 = 16 * 1024 * 1024;
const TRANSCRIBE_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MediaFile {
    pub path: String,
    pub name: String,
    pub mime: String,
    /// "image" | "audio"
    pub kind: String,
    pub size: u64,
}

fn denied(message: impl Into<String>) -> AppError {
    AppError::Permission(message.into())
}

// ---------------------------------------------------------------------------------------------------------------
// Tipos e assinaturas
// ---------------------------------------------------------------------------------------------------------------

/// Tipo real do conteúdo, pelos primeiros bytes. Só o que a IDE sabe tratar.
pub(crate) fn detect_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        Some("audio/wav")
    } else {
        None
    }
}

fn kind_of(mime: &str) -> &'static str {
    if mime.starts_with("audio/") {
        "audio"
    } else {
        "image"
    }
}

fn extension_of(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => "wav",
    }
}

fn sanitize_hint(hint: Option<&str>) -> String {
    let cleaned: String = hint
        .unwrap_or("midia")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    if cleaned.is_empty() {
        "midia".into()
    } else {
        cleaned
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Armazenamento
// ---------------------------------------------------------------------------------------------------------------

fn create_private_dir(path: &Path) -> Result<(), AppError> {
    std::fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

#[cfg(unix)]
fn write_private(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(bytes)?;
    Ok(())
}

#[cfg(not(unix))]
fn write_private(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    file.write_all(bytes)?;
    Ok(())
}

/// Pasta onde novas mídias são gravadas. "project" exige um projeto local; "app" usa os dados do aplicativo.
pub(crate) fn storage_root(
    data_dir: &Path,
    project_path: Option<&str>,
    storage: &str,
) -> Result<PathBuf, AppError> {
    match storage {
        "project" => {
            let project = project_path
                .filter(|p| !p.starts_with("ssh://") && Path::new(p).is_dir())
                .ok_or_else(|| denied("para guardar anexos no projeto, abra um projeto local"))?;
            let mut root = PathBuf::from(project);
            for part in PROJECT_MEDIA {
                root.push(part);
            }
            Ok(root)
        }
        "app" => Ok(data_dir.join(MEDIA_DIR)),
        _ => Err(denied("local de armazenamento inválido")),
    }
}

/// O caminho está numa pasta de mídia da Cactos? (resolve `..` e links antes de comparar)
pub(crate) fn is_media_path(data_dir: &Path, path: &Path) -> bool {
    let Ok(canonical) = std::fs::canonicalize(path) else {
        return false;
    };
    if !canonical.is_file() {
        return false;
    }
    if let Ok(app_root) = std::fs::canonicalize(data_dir.join(MEDIA_DIR)) {
        if canonical.starts_with(&app_root) {
            return true;
        }
    }
    let parts: Vec<_> = canonical
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    parts
        .windows(2)
        .any(|pair| pair[0] == PROJECT_MEDIA[0] && pair[1] == PROJECT_MEDIA[1])
}

pub(crate) fn save_bytes(
    root: &Path,
    bytes: &[u8],
    max_bytes: usize,
    hint: Option<&str>,
) -> Result<MediaFile, AppError> {
    let limit = max_bytes.min(HARD_MAX_BYTES);
    if bytes.is_empty() {
        return Err(denied("o arquivo está vazio"));
    }
    if bytes.len() > limit {
        return Err(denied(format!(
            "o arquivo tem {:.1} MB e o limite configurado é {:.1} MB",
            bytes.len() as f64 / 1_048_576.0,
            limit as f64 / 1_048_576.0
        )));
    }
    let mime = detect_mime(bytes)
        .ok_or_else(|| denied("formato não suportado (use PNG, JPEG, GIF, WebP ou WAV)"))?;
    create_private_dir(root)?;
    let name = format!(
        "{}-{}-{}.{}",
        sanitize_hint(hint),
        Utc::now().format("%Y%m%d-%H%M%S"),
        &Uuid::new_v4().simple().to_string()[..6],
        extension_of(mime)
    );
    let path = root.join(&name);
    write_private(&path, bytes)?;
    Ok(MediaFile {
        path: path.display().to_string(),
        name,
        mime: mime.into(),
        kind: kind_of(mime).into(),
        size: bytes.len() as u64,
    })
}

/// Copia um arquivo escolhido pelo usuário para a pasta de mídia, validando o conteúdo (não o nome).
pub(crate) fn import_file(
    root: &Path,
    source: &Path,
    max_bytes: usize,
) -> Result<MediaFile, AppError> {
    let meta = std::fs::metadata(source).map_err(|_| denied("arquivo não encontrado"))?;
    if !meta.is_file() {
        return Err(denied("o caminho não é um arquivo"));
    }
    let limit = max_bytes.min(HARD_MAX_BYTES);
    if meta.len() as usize > limit {
        return Err(denied("o arquivo excede o limite configurado"));
    }
    let bytes = std::fs::read(source)?;
    let stem = source.file_stem().and_then(|s| s.to_str());
    save_bytes(root, &bytes, max_bytes, stem)
}

// ---------------------------------------------------------------------------------------------------------------
// Captura de tela
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum CapturePlan {
    /// Executa o programa; o resultado é o arquivo `out` (ausente = usuário cancelou).
    Run(Vec<String>),
    /// O sistema abre a ferramenta própria e a imagem vai para a área de transferência (o usuário cola com Ctrl+V).
    Clipboard(Vec<String>),
}

/// Comandos candidatos (em ordem de preferência) para capturar a tela em cada sistema. Função pura e testável.
pub(crate) fn capture_candidates(
    os: &str,
    mode: &str,
    out: &Path,
) -> Result<Vec<CapturePlan>, AppError> {
    let out = out.display().to_string();
    let strings = |items: &[&str]| items.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let plans = match (os, mode) {
        ("macos", "screen") => vec![CapturePlan::Run(strings(&["screencapture", "-x", "-t", "png", &out]))],
        ("macos", "region") => vec![CapturePlan::Run(strings(&["screencapture", "-i", "-s", "-x", "-t", "png", &out]))],
        ("macos", "window") => vec![CapturePlan::Run(strings(&["screencapture", "-i", "-w", "-x", "-t", "png", &out]))],
        ("windows", "screen") => vec![CapturePlan::Run(vec![
            "powershell".into(),
            "-NoProfile".into(),
            "-NonInteractive".into(),
            "-Command".into(),
            format!(
                "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save('{}',[System.Drawing.Imaging.ImageFormat]::Png)",
                out.replace('\'', "''")
            ),
        ])],
        ("windows", "region") | ("windows", "window") => vec![CapturePlan::Clipboard(strings(&["explorer.exe", "ms-screenclip:"]))],
        ("linux", "screen") => vec![
            CapturePlan::Run(strings(&["grim", &out])),
            CapturePlan::Run(strings(&["gnome-screenshot", "-f", &out])),
            CapturePlan::Run(strings(&["spectacle", "-b", "-n", "-f", "-o", &out])),
            CapturePlan::Run(strings(&["scrot", &out])),
            CapturePlan::Run(strings(&["import", "-window", "root", &out])),
        ],
        ("linux", "region") => vec![
            CapturePlan::Run(strings(&["gnome-screenshot", "-a", "-f", &out])),
            CapturePlan::Run(strings(&["spectacle", "-b", "-n", "-r", "-o", &out])),
            CapturePlan::Run(strings(&["scrot", "-s", &out])),
            CapturePlan::Run(strings(&["import", &out])),
        ],
        ("linux", "window") => vec![
            CapturePlan::Run(strings(&["gnome-screenshot", "-w", "-f", &out])),
            CapturePlan::Run(strings(&["spectacle", "-b", "-n", "-a", "-o", &out])),
            CapturePlan::Run(strings(&["scrot", "-u", &out])),
        ],
        (_, "screen" | "region" | "window") => return Err(denied("captura de tela não suportada neste sistema")),
        _ => return Err(denied("modo de captura inválido (use screen, region ou window)")),
    };
    Ok(plans)
}

fn program_exists(program: &str) -> bool {
    if program.contains(['/', '\\']) {
        return Path::new(program).exists();
    }
    let Some(paths) = std::env::var_os("PATH") else {
        return false;
    };
    let extensions: &[&str] = if cfg!(windows) {
        &["", ".exe", ".cmd", ".bat"]
    } else {
        &[""]
    };
    std::env::split_paths(&paths).any(|dir| {
        extensions
            .iter()
            .any(|ext| dir.join(format!("{program}{ext}")).is_file())
    })
}

#[derive(Debug)]
pub(crate) enum CaptureOutcome {
    Captured(MediaFile),
    Cancelled,
    /// A ferramenta do sistema foi aberta; a imagem chegará pela área de transferência.
    ClipboardTool,
}

pub(crate) fn run_capture(
    os: &str,
    mode: &str,
    root: &Path,
    max_bytes: usize,
    exists: &dyn Fn(&str) -> bool,
) -> Result<CaptureOutcome, AppError> {
    let out = std::env::temp_dir().join(format!("cactos-captura-{}.png", Uuid::new_v4().simple()));
    let plans = capture_candidates(os, mode, &out)?;
    execute_capture(&out, plans, mode, root, max_bytes, exists)
}

/// Executa o primeiro plano cuja ferramenta existe. Separado de `run_capture` para testar com ferramentas falsas.
pub(crate) fn execute_capture(
    out: &Path,
    plans: Vec<CapturePlan>,
    mode: &str,
    root: &Path,
    max_bytes: usize,
    exists: &dyn Fn(&str) -> bool,
) -> Result<CaptureOutcome, AppError> {
    create_private_dir(root)?;
    let plan = plans
        .into_iter()
        .find(|plan| match plan {
            CapturePlan::Run(command) | CapturePlan::Clipboard(command) => exists(&command[0]),
        })
        .ok_or_else(|| denied("nenhuma ferramenta de captura de tela foi encontrada neste sistema (no Linux, instale grim, gnome-screenshot, spectacle, scrot ou ImageMagick)"))?;
    match plan {
        CapturePlan::Clipboard(command) => {
            Command::new(&command[0])
                .args(&command[1..])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|error| {
                    denied(format!(
                        "não foi possível abrir a ferramenta de captura: {error}"
                    ))
                })?;
            Ok(CaptureOutcome::ClipboardTool)
        }
        CapturePlan::Run(command) => {
            let output = Command::new(&command[0])
                .args(&command[1..])
                .stdin(Stdio::null())
                .output()
                .map_err(|error| {
                    denied(format!("não foi possível iniciar {}: {error}", command[0]))
                })?;
            let bytes = std::fs::read(out);
            let _ = std::fs::remove_file(out);
            match bytes {
                Ok(bytes) if !bytes.is_empty() => {
                    save_bytes(root, &bytes, max_bytes, Some("captura")).map(CaptureOutcome::Captured)
                }
                // sem arquivo: em modos interativos é cancelamento (Esc); em tela inteira, falha (ex.: permissão negada)
                _ if output.status.success() || mode != "screen" => Ok(CaptureOutcome::Cancelled),
                _ => Err(denied(format!(
                    "a captura falhou: {} (verifique a permissão de gravação de tela do sistema para a Cactos IDE)",
                    String::from_utf8_lossy(&output.stderr).trim()
                ))),
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Transcrição local (whisper.cpp)
// ---------------------------------------------------------------------------------------------------------------

fn valid_executable(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 512
        && !path.contains(['\0', '\n', '\r', ';', '|', '&', '$', '`', '<', '>'])
}

/// Procura um motor de transcrição local conhecido no PATH e nos locais usuais do Homebrew.
pub(crate) fn detect_transcriber(exists: &dyn Fn(&str) -> bool) -> Option<String> {
    [
        "whisper-cli",
        "whisper-cpp",
        "/opt/homebrew/bin/whisper-cli",
        "/usr/local/bin/whisper-cli",
    ]
    .into_iter()
    .find(|candidate| exists(candidate))
    .map(String::from)
}

/// Procura um modelo `ggml-*.bin` nas pastas usuais. Prefere os maiores/mais precisos que ainda são leves:
/// small > base > tiny > qualquer outro (ordem alfabética). Só aceita arquivos reais com tamanho plausível.
pub(crate) fn detect_model(dirs: &[PathBuf]) -> Option<String> {
    let rank = |name: &str| {
        ["ggml-small", "ggml-base", "ggml-tiny"]
            .iter()
            .position(|prefix| name.starts_with(prefix))
            .unwrap_or(3)
    };
    let mut found: Vec<(usize, String, PathBuf)> = Vec::new();
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            let plausible = std::fs::metadata(&path)
                .map(|m| m.is_file() && m.len() > 10_000_000)
                .unwrap_or(false);
            if name.starts_with("ggml-") && name.ends_with(".bin") && plausible {
                found.push((rank(&name), name, path));
            }
        }
    }
    found.sort();
    found
        .into_iter()
        .next()
        .map(|(_, _, path)| path.to_string_lossy().into_owned())
}

fn model_dirs() -> Vec<PathBuf> {
    let Some(home) = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
    else {
        return Vec::new();
    };
    vec![
        home.join("Library/Application Support/Cactos IDE/models"),
        home.join(".local/share/Cactos IDE/models"),
        home.join(".cache/whisper.cpp"),
        home.join(".cache/whisper"),
        home.join("whisper.cpp/models"),
        PathBuf::from("/opt/homebrew/share/whisper-cpp/models"),
        PathBuf::from("/usr/local/share/whisper-cpp/models"),
    ]
}

fn language_code(language: &str) -> String {
    let code = language
        .split(['-', '_'])
        .next()
        .unwrap_or("auto")
        .to_ascii_lowercase();
    if code.len() == 2 && code.chars().all(|c| c.is_ascii_lowercase()) || code == "auto" {
        code
    } else {
        "auto".into()
    }
}

/// Executa `whisper-cli -m <modelo> -f <wav> -l <idioma> -nt -np` e devolve o texto. Só áudio WAV da pasta de mídia.
pub(crate) fn transcribe(
    executable: &str,
    model: &str,
    wav: &Path,
    language: &str,
    timeout: Duration,
) -> Result<String, AppError> {
    if !valid_executable(executable) || !program_exists(executable) {
        return Err(denied(
            "executável do motor de transcrição inválido ou não encontrado",
        ));
    }
    let model_path = Path::new(model);
    if !model_path.is_file()
        || !matches!(
            model_path.extension().and_then(|e| e.to_str()),
            Some("bin" | "gguf")
        )
    {
        return Err(denied(
            "modelo de transcrição inválido (esperado um arquivo .bin ou .gguf existente)",
        ));
    }
    let header = std::fs::read(wav).map_err(|_| denied("áudio não encontrado"))?;
    if detect_mime(&header[..header.len().min(16)]) != Some("audio/wav") {
        return Err(denied("a transcrição local aceita apenas áudio WAV"));
    }
    let mut child = Command::new(executable)
        .args(["-m", model, "-f"])
        .arg(wav)
        .args(["-l", &language_code(language), "-nt", "-np"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| {
            denied(format!(
                "não foi possível iniciar o motor de transcrição: {error}"
            ))
        })?;
    let deadline = std::time::Instant::now() + timeout;
    loop {
        match child.try_wait()? {
            Some(_) => break,
            None if std::time::Instant::now() > deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(denied("a transcrição excedeu o tempo limite"));
            }
            None => std::thread::sleep(Duration::from_millis(50)),
        }
    }
    let output = child.wait_with_output()?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        return Err(denied(format!(
            "o motor de transcrição falhou: {}",
            detail
                .lines()
                .rev()
                .find(|line| !line.trim().is_empty())
                .unwrap_or("sem detalhes")
        )));
    }
    let text = String::from_utf8_lossy(&output.stdout[..output.stdout.len().min(1_000_000)])
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if text.is_empty() {
        return Err(denied("nenhuma fala reconhecida no áudio"));
    }
    Ok(text)
}

// ---------------------------------------------------------------------------------------------------------------
// Entrega de imagens aos agentes
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentMediaSupport {
    pub agent_id: String,
    /// "flag" (--image), "prompt-path" (caminho no prompt), "prompt-at" (@caminho) ou "none".
    pub image: String,
    pub note: String,
}

/// Capacidade real de cada agente receber imagens em sessões iniciadas pela Cactos (verificado em `--help` quando
/// há flag; para os que leem o arquivo por ferramenta, depende do modelo da conta). Nenhum agente recebe áudio.
pub(crate) fn agent_image_delivery(agent_id: &str) -> (&'static str, &'static str) {
    match agent_id {
        "codex" => ("flag", "codex exec --image <arquivo>"),
        "claude" => (
            "prompt-path",
            "o Claude Code lê o arquivo de imagem pelo caminho indicado no prompt",
        ),
        "gemini" => (
            "prompt-at",
            "o Gemini CLI inclui o arquivo referenciado por @caminho",
        ),
        _ => (
            "none",
            "esta CLI não tem um mecanismo de imagem verificado pela Cactos",
        ),
    }
}

pub(crate) fn agent_media_support() -> Vec<AgentMediaSupport> {
    [
        "codex",
        "claude",
        "gemini",
        "copilot",
        "cursor-agent",
        "kiro-cli",
        "antigravity",
        "grok",
    ]
    .into_iter()
    .map(|id| {
        let (image, note) = agent_image_delivery(id);
        AgentMediaSupport {
            agent_id: id.into(),
            image: image.into(),
            note: note.into(),
        }
    })
    .collect()
}

/// Valida as imagens (dentro das pastas de mídia, assinatura de imagem) e devolve os caminhos canônicos.
pub(crate) fn validate_images(data_dir: &Path, paths: &[String]) -> Result<Vec<PathBuf>, AppError> {
    if paths.len() > 10 {
        return Err(denied("no máximo 10 imagens por mensagem"));
    }
    paths
        .iter()
        .map(|raw| {
            let path = PathBuf::from(raw);
            if !path.is_absolute() || !is_media_path(data_dir, &path) {
                return Err(denied(
                    "só imagens da pasta de mídia da Cactos podem ser enviadas aos agentes",
                ));
            }
            let canonical = std::fs::canonicalize(&path)?;
            let mut head = [0u8; 16];
            use std::io::Read;
            let read = std::fs::File::open(&canonical)?.read(&mut head)?;
            if !detect_mime(&head[..read]).is_some_and(|m| m.starts_with("image/")) {
                return Err(denied("o arquivo anexado não é uma imagem válida"));
            }
            Ok(canonical)
        })
        .collect()
}

/// Como as imagens entram na sessão: argumentos extras (flag) e/ou texto acrescentado ao prompt.
#[derive(Debug)]
pub(crate) struct ImageDelivery {
    pub args: Vec<String>,
    pub prompt_suffix: String,
}

pub(crate) fn deliver_images(
    agent_id: &str,
    images: &[PathBuf],
) -> Result<ImageDelivery, AppError> {
    if images.is_empty() {
        return Ok(ImageDelivery {
            args: vec![],
            prompt_suffix: String::new(),
        });
    }
    let list = |prefix: &str| {
        images
            .iter()
            .map(|p| format!("{prefix}{}", p.display()))
            .collect::<Vec<_>>()
            .join("\n")
    };
    match agent_image_delivery(agent_id).0 {
        "flag" => Ok(ImageDelivery {
            args: images.iter().flat_map(|p| ["--image".to_string(), p.display().to_string()]).collect(),
            prompt_suffix: String::new(),
        }),
        "prompt-path" => Ok(ImageDelivery {
            args: vec![],
            prompt_suffix: format!("\n\nImagens anexadas (abra e analise cada arquivo):\n{}", list("- ")),
        }),
        "prompt-at" => Ok(ImageDelivery { args: vec![], prompt_suffix: format!("\n\nImagens anexadas:\n{}", list("@")) }),
        _ => Err(denied(format!(
            "este agente ({agent_id}) não tem suporte verificado a imagens: remova os anexos ou troque de agente"
        ))),
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Comandos Tauri
// ---------------------------------------------------------------------------------------------------------------

fn data_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, AppError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| AppError::InvalidProjectPath(error.to_string()))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| AppError::Terminal("tarefa de mídia interrompida".into()))?
}

fn limit_bytes(max_mb: Option<u32>) -> usize {
    (max_mb.unwrap_or(10).clamp(1, 50) as usize) * 1024 * 1024
}

/// Salva bytes (colar imagem, gravação de áudio) na pasta de mídia. O tipo vem da assinatura.
#[tauri::command]
pub(crate) async fn media_save_bytes(
    app: AppHandle,
    data_base64: String,
    hint: Option<String>,
    project_path: Option<String>,
    storage: String,
    max_mb: Option<u32>,
) -> Result<MediaFile, AppError> {
    let dir = data_dir(&app)?;
    blocking(move || {
        if data_base64.len() > HARD_MAX_BYTES * 4 / 3 + 16 {
            return Err(denied("o arquivo excede o limite absoluto"));
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data_base64.as_bytes())
            .map_err(|_| denied("dados inválidos"))?;
        let root = storage_root(&dir, project_path.as_deref(), &storage)?;
        save_bytes(&root, &bytes, limit_bytes(max_mb), hint.as_deref())
    })
    .await
}

/// Copia um arquivo escolhido (seletor ou arrastar e soltar) para a pasta de mídia, validando o conteúdo.
#[tauri::command]
pub(crate) async fn media_import_file(
    app: AppHandle,
    path: String,
    project_path: Option<String>,
    storage: String,
    max_mb: Option<u32>,
) -> Result<MediaFile, AppError> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let root = storage_root(&dir, project_path.as_deref(), &storage)?;
        import_file(&root, Path::new(&path), limit_bytes(max_mb))
    })
    .await
}

/// Captura a tela. `Ok(None)` = cancelado pelo usuário; `clipboard: true` = ferramenta do sistema aberta (cole a imagem).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureResult {
    pub file: Option<MediaFile>,
    pub clipboard: bool,
}

#[tauri::command]
pub(crate) async fn media_capture_screenshot(
    app: AppHandle,
    mode: String,
    project_path: Option<String>,
    storage: String,
    max_mb: Option<u32>,
) -> Result<CaptureResult, AppError> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let root = storage_root(&dir, project_path.as_deref(), &storage)?;
        let os = if cfg!(target_os = "macos") {
            "macos"
        } else if cfg!(windows) {
            "windows"
        } else {
            "linux"
        };
        Ok(
            match run_capture(
                os,
                &mode,
                &root,
                limit_bytes(max_mb).max(20 * 1024 * 1024),
                &program_exists,
            )? {
                CaptureOutcome::Captured(file) => CaptureResult {
                    file: Some(file),
                    clipboard: false,
                },
                CaptureOutcome::Cancelled => CaptureResult {
                    file: None,
                    clipboard: false,
                },
                CaptureOutcome::ClipboardTool => CaptureResult {
                    file: None,
                    clipboard: true,
                },
            },
        )
    })
    .await
}

/// Miniatura (data URL) de uma mídia da pasta da Cactos. Áudio e arquivos de fora da pasta nunca são lidos.
#[tauri::command]
pub(crate) async fn media_preview(
    app: AppHandle,
    path: String,
) -> Result<Option<String>, AppError> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let path = PathBuf::from(&path);
        if !is_media_path(&dir, &path) {
            return Err(denied(
                "a pré-visualização só vale para mídias da pasta da Cactos",
            ));
        }
        let meta = std::fs::metadata(&path)?;
        if meta.len() > PREVIEW_MAX_BYTES {
            return Ok(None);
        }
        let bytes = std::fs::read(&path)?;
        Ok(detect_mime(&bytes).map(|mime| {
            format!(
                "data:{mime};base64,{}",
                base64::engine::general_purpose::STANDARD.encode(&bytes)
            )
        }))
    })
    .await
}

/// Copia uma mídia da pasta da Cactos para um destino escolhido pelo usuário (salvar como). Não sobrescreve sem pedir.
#[tauri::command]
pub(crate) async fn media_export(
    app: AppHandle,
    source: String,
    destination: String,
    overwrite: bool,
) -> Result<(), AppError> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let source = PathBuf::from(&source);
        if !is_media_path(&dir, &source) {
            return Err(denied("só mídias da pasta da Cactos podem ser exportadas"));
        }
        let destination = PathBuf::from(&destination);
        if !destination.is_absolute() || destination.file_name().is_none() {
            return Err(denied("destino inválido"));
        }
        if destination.exists() && !overwrite {
            return Err(AppError::FileExists(destination.display().to_string()));
        }
        if destination.parent().is_some_and(|p| !p.is_dir()) {
            return Err(denied("a pasta de destino não existe"));
        }
        std::fs::copy(&source, &destination)?;
        Ok(())
    })
    .await
}

/// Transcreve um áudio WAV gravado, com o motor local configurado. Nada é enviado à rede.
#[tauri::command]
pub(crate) async fn media_transcribe(
    app: AppHandle,
    path: String,
    language: String,
    executable: String,
    model: String,
) -> Result<String, AppError> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let path = PathBuf::from(&path);
        if !is_media_path(&dir, &path) {
            return Err(denied(
                "só áudios gravados pela Cactos podem ser transcritos",
            ));
        }
        transcribe(&executable, &model, &path, &language, TRANSCRIBE_TIMEOUT)
    })
    .await
}

/// Apaga UMA mídia da pasta da Cactos (ex.: gravação já transcrita). Idempotente; nunca toca em arquivos de fora.
#[tauri::command]
pub(crate) async fn media_delete(app: AppHandle, path: String) -> Result<bool, AppError> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let path = PathBuf::from(&path);
        if !path.exists() {
            return Ok(false);
        }
        if !is_media_path(&dir, &path) {
            return Err(denied("só mídias da pasta da Cactos podem ser apagadas"));
        }
        std::fs::remove_file(&path)?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub(crate) fn media_detect_transcriber() -> Option<String> {
    detect_transcriber(&program_exists)
}

/// Modelo de transcrição já instalado no computador (nada é baixado).
#[tauri::command]
pub(crate) fn media_detect_model() -> Option<String> {
    detect_model(&model_dirs())
}

#[tauri::command]
pub(crate) fn media_agent_support() -> Vec<AgentMediaSupport> {
    agent_media_support()
}

/// Abre o painel de privacidade do sistema para o usuário conceder microfone/gravação de tela.
#[tauri::command]
pub(crate) fn media_open_privacy_settings(kind: String) -> Result<(), AppError> {
    let target = match (std::env::consts::OS, kind.as_str()) {
        ("macos", "microphone") => "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
        ("macos", "screen") => "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
        ("windows", "microphone") => "ms-settings:privacy-microphone",
        ("windows", "screen") => "ms-settings:privacy",
        _ => return Err(denied("este sistema não tem um atalho para essa permissão; abra as configurações de privacidade manualmente")),
    };
    let program = if cfg!(windows) { "explorer" } else { "open" };
    Command::new(program)
        .arg(target)
        .spawn()
        .map_err(|e| denied(format!("não foi possível abrir as configurações: {e}")))?;
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaUsage {
    pub files: usize,
    pub bytes: u64,
    pub path: String,
}

fn dir_usage(root: &Path) -> (usize, u64) {
    let mut files = 0;
    let mut bytes = 0;
    if let Ok(read) = std::fs::read_dir(root) {
        for entry in read.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    files += 1;
                    bytes += meta.len();
                }
            }
        }
    }
    (files, bytes)
}

#[tauri::command]
pub(crate) async fn media_usage(app: AppHandle) -> Result<MediaUsage, AppError> {
    let dir = data_dir(&app)?.join(MEDIA_DIR);
    blocking(move || {
        let (files, bytes) = dir_usage(&dir);
        Ok(MediaUsage {
            files,
            bytes,
            path: dir.display().to_string(),
        })
    })
    .await
}

/// Apaga TODAS as mídias da pasta do aplicativo (a UI pede confirmação antes). Mídias em projetos não são tocadas.
#[tauri::command]
pub(crate) async fn media_clear(app: AppHandle) -> Result<usize, AppError> {
    let dir = data_dir(&app)?.join(MEDIA_DIR);
    blocking(move || {
        let mut removed = 0;
        if let Ok(read) = std::fs::read_dir(&dir) {
            for entry in read.flatten() {
                if entry.metadata().map(|m| m.is_file()).unwrap_or(false)
                    && std::fs::remove_file(entry.path()).is_ok()
                {
                    removed += 1;
                }
            }
        }
        Ok(removed)
    })
    .await
}

/// Resolve e valida as imagens de uma sessão de agente. Usado por start/resume do chat.
pub(crate) fn images_for_session<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    agent_id: &str,
    images: &Option<Vec<String>>,
) -> Result<ImageDelivery, AppError> {
    let Some(images) = images.as_ref().filter(|list| !list.is_empty()) else {
        return Ok(ImageDelivery {
            args: vec![],
            prompt_suffix: String::new(),
        });
    };
    let dir = data_dir(app)?;
    deliver_images(agent_id, &validate_images(&dir, images)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, b'I', b'H', b'D', b'R', 1, 2,
        3, 4,
    ];
    const JPG: &[u8] = &[
        0xFF, 0xD8, 0xFF, 0xE0, 0, 16, b'J', b'F', b'I', b'F', 0, 1, 1, 0, 0, 1,
    ];
    const WAV: &[u8] = b"RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80\x3e\x00\x00\x00\x7d\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00";

    fn dir(label: &str) -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("cactos-media-{label}-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn tipo_vem_da_assinatura_e_so_aceita_o_que_a_ide_trata() {
        assert_eq!(detect_mime(PNG), Some("image/png"));
        assert_eq!(detect_mime(JPG), Some("image/jpeg"));
        assert_eq!(detect_mime(b"GIF89a....."), Some("image/gif"));
        assert_eq!(
            detect_mime(b"RIFF\x00\x00\x00\x00WEBPVP8 "),
            Some("image/webp")
        );
        assert_eq!(detect_mime(WAV), Some("audio/wav"));
        for bad in [
            &b"#!/bin/sh\nrm -rf /"[..],
            b"<svg onload=alert(1)>",
            b"%PDF-1.7",
            b"MZ\x90\x00",
            b"",
            b"PK\x03\x04",
        ] {
            assert_eq!(detect_mime(bad), None, "{bad:?}");
        }
        assert_eq!(detect_mime(b"RIFF\x00\x00\x00\x00AVI LIST"), None);
    }

    #[test]
    fn salva_com_nome_seguro_permissao_privada_e_limites() {
        let d = dir("salvar");
        let root = d.join("media");
        let file = save_bytes(&root, PNG, 1024, Some("../../etc/passwd; x")).unwrap();
        assert_eq!(
            (file.mime.as_str(), file.kind.as_str(), file.size),
            ("image/png", "image", PNG.len() as u64)
        );
        assert!(Path::new(&file.path).starts_with(&root), "{}", file.path);
        assert!(
            file.name.starts_with("etcpasswdx-") && file.name.ends_with(".png"),
            "{}",
            file.name
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&file.path).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(
                std::fs::metadata(&root).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
        assert_eq!(
            save_bytes(&root, WAV, 1024, Some("voz")).unwrap().kind,
            "audio"
        );
        assert!(save_bytes(&root, &[], 1024, None).is_err());
        assert!(save_bytes(&root, b"#!/bin/sh\n", 1024, None)
            .unwrap_err()
            .to_string()
            .contains("formato não suportado"));
        let big = [PNG, &vec![0u8; 2048][..]].concat();
        assert!(save_bytes(&root, &big, 1024, None)
            .unwrap_err()
            .to_string()
            .contains("limite"));
        // dois salvamentos no mesmo segundo nunca colidem
        let a = save_bytes(&root, PNG, 1024, Some("x")).unwrap();
        let b = save_bytes(&root, PNG, 1024, Some("x")).unwrap();
        assert_ne!(a.path, b.path);
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn importa_validando_o_conteudo_e_nao_o_nome() {
        let d = dir("importar");
        let root = d.join("media");
        let fake = d.join("foto.png");
        std::fs::write(&fake, b"#!/bin/sh\necho oi\n").unwrap();
        assert!(
            import_file(&root, &fake, 1 << 20).is_err(),
            "script renomeado para .png é recusado"
        );
        let real = d.join("tela.dat");
        std::fs::write(&real, JPG).unwrap();
        let imported = import_file(&root, &real, 1 << 20).unwrap();
        assert_eq!(imported.mime, "image/jpeg");
        assert!(imported.name.starts_with("tela-") && imported.name.ends_with(".jpg"));
        assert!(import_file(&root, &d, 1 << 20).is_err(), "diretório");
        assert!(import_file(&root, &d.join("nao-existe.png"), 1 << 20).is_err());
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn so_pastas_de_midia_sao_reconhecidas_inclusive_contra_traversal_e_links() {
        let d = dir("raiz");
        let app_root = d.join("media");
        let file = save_bytes(&app_root, PNG, 1 << 20, None).unwrap();
        assert!(is_media_path(&d, Path::new(&file.path)));
        // projeto: <projeto>/.cactos/media
        let project = d.join("proj");
        std::fs::create_dir_all(&project).unwrap();
        let root = storage_root(&d, Some(project.to_str().unwrap()), "project").unwrap();
        assert!(root.ends_with(".cactos/media") || root.ends_with(".cactos\\media"));
        let in_project = save_bytes(&root, PNG, 1 << 20, None).unwrap();
        assert!(is_media_path(&d, Path::new(&in_project.path)));
        // fora
        let outside = d.join("segredo.png");
        std::fs::write(&outside, PNG).unwrap();
        assert!(!is_media_path(&d, &outside));
        assert!(
            !is_media_path(&d, &app_root.join("../segredo.png")),
            "traversal com .."
        );
        assert!(!is_media_path(&d, &app_root), "diretório não é mídia");
        assert!(!is_media_path(&d, &app_root.join("nao-existe.png")));
        #[cfg(unix)]
        {
            let link = app_root.join("atalho.png");
            std::os::unix::fs::symlink(&outside, &link).unwrap();
            assert!(
                !is_media_path(&d, &link),
                "link simbólico para fora da pasta"
            );
        }
        assert!(storage_root(&d, None, "project").is_err());
        assert!(storage_root(&d, Some("ssh://vps/app"), "project").is_err());
        assert!(storage_root(&d, Some("/nao/existe"), "project").is_err());
        assert!(storage_root(&d, None, "nuvem").is_err());
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn comandos_de_captura_por_sistema_e_modo() {
        let out = Path::new("/tmp/x.png");
        let first = |os: &str, mode: &str| capture_candidates(os, mode, out).unwrap().remove(0);
        assert_eq!(
            first("macos", "screen"),
            CapturePlan::Run(
                ["screencapture", "-x", "-t", "png", "/tmp/x.png"]
                    .map(String::from)
                    .to_vec()
            )
        );
        assert_eq!(
            first("macos", "region"),
            CapturePlan::Run(
                ["screencapture", "-i", "-s", "-x", "-t", "png", "/tmp/x.png"]
                    .map(String::from)
                    .to_vec()
            )
        );
        assert_eq!(
            first("macos", "window"),
            CapturePlan::Run(
                ["screencapture", "-i", "-w", "-x", "-t", "png", "/tmp/x.png"]
                    .map(String::from)
                    .to_vec()
            )
        );
        assert_eq!(
            first("windows", "region"),
            CapturePlan::Clipboard(
                ["explorer.exe", "ms-screenclip:"]
                    .map(String::from)
                    .to_vec()
            )
        );
        let CapturePlan::Run(win) = first("windows", "screen") else {
            panic!()
        };
        assert_eq!(win[0], "powershell");
        assert!(
            win.last().unwrap().contains("CopyFromScreen")
                && win.last().unwrap().contains("'/tmp/x.png'")
        );
        let CapturePlan::Run(quoted) =
            capture_candidates("windows", "screen", Path::new("C:\\a'b\\x.png"))
                .unwrap()
                .remove(0)
        else {
            panic!()
        };
        assert!(
            quoted.last().unwrap().contains("a''b"),
            "aspas simples escapadas no PowerShell"
        );
        assert!(capture_candidates("linux", "region", out).unwrap().len() >= 3);
        assert!(capture_candidates("linux", "screen", out).unwrap().len() >= 4);
        assert!(capture_candidates("freebsd", "screen", out).is_err());
        assert!(capture_candidates("macos", "tudo; rm -rf /", out).is_err());
    }

    #[test]
    fn captura_sem_ferramenta_explica_o_que_instalar() {
        let d = dir("captura-nada");
        let none = run_capture("linux", "region", &d.join("m"), 1 << 20, &|_| false);
        assert!(none
            .err()
            .unwrap()
            .to_string()
            .contains("nenhuma ferramenta de captura"));
        std::fs::remove_dir_all(d).ok();
    }

    #[cfg(unix)]
    fn fake_tool(dir: &Path, name: &str, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[test]
    #[cfg(unix)]
    fn captura_executa_a_ferramenta_salva_a_imagem_trata_cancelamento_e_falha() {
        let d = dir("captura-fake");
        let root = d.join("media");
        let out = d.join("saida.png");
        let writes_png = fake_tool(&d, "grava", "last=\"\"; for a in \"$@\"; do last=\"$a\"; done; printf '\\211PNG\\r\\n\\032\\n\\000\\000\\000\\rIHDR' > \"$last\"");
        let run = |tool: &Path, mode: &str| {
            let plans = vec![CapturePlan::Run(vec![
                tool.display().to_string(),
                out.display().to_string(),
            ])];
            execute_capture(&out, plans, mode, &root, 1 << 20, &|_| true)
        };
        let CaptureOutcome::Captured(file) = run(&writes_png, "screen").unwrap() else {
            panic!("deveria capturar")
        };
        assert_eq!(file.mime, "image/png");
        assert!(file.name.starts_with("captura-") && Path::new(&file.path).starts_with(&root));
        assert!(!out.exists(), "o temporário da captura é removido");
        // Esc no seletor: sem arquivo e sem erro
        let cancelled = fake_tool(&d, "cancela", "exit 1");
        assert!(matches!(
            run(&cancelled, "region").unwrap(),
            CaptureOutcome::Cancelled
        ));
        // tela inteira sem arquivo = falha (ex.: permissão negada), com o motivo
        let denied_tool = fake_tool(&d, "nega", "echo 'sem permissão' >&2; exit 1");
        assert!(run(&denied_tool, "screen")
            .unwrap_err()
            .to_string()
            .contains("permissão de gravação de tela"));
        // a primeira ferramenta instalada vence; a ausente é pulada
        let plans = vec![
            CapturePlan::Run(vec!["inexistente-xyz".into(), out.display().to_string()]),
            CapturePlan::Run(vec![
                writes_png.display().to_string(),
                out.display().to_string(),
            ]),
        ];
        let used = writes_png.display().to_string();
        assert!(matches!(
            execute_capture(&out, plans, "screen", &root, 1 << 20, &|p| p == used).unwrap(),
            CaptureOutcome::Captured(_)
        ));
        // ferramenta que escreve algo que não é imagem é recusada
        let garbage = fake_tool(
            &d,
            "lixo",
            "last=\"\"; for a in \"$@\"; do last=\"$a\"; done; echo '#!/bin/sh' > \"$last\"",
        );
        assert!(run(&garbage, "screen")
            .unwrap_err()
            .to_string()
            .contains("formato não suportado"));
        // Windows região: só abre a ferramenta do sistema e avisa que a imagem vem pela área de transferência
        let opener = fake_tool(&d, "abre", "exit 0");
        let plans = vec![CapturePlan::Clipboard(vec![opener.display().to_string()])];
        assert!(matches!(
            execute_capture(&out, plans, "region", &root, 1 << 20, &|_| true).unwrap(),
            CaptureOutcome::ClipboardTool
        ));
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    #[cfg(unix)]
    fn transcricao_local_executa_o_motor_configurado_com_argumentos_fixos() {
        let d = dir("whisper");
        let root = d.join("media");
        let wav = save_bytes(&root, WAV, 1 << 20, Some("voz")).unwrap();
        let model = d.join("ggml-base.bin");
        std::fs::write(&model, b"modelo").unwrap();
        // motor falso: confere os argumentos e imprime o texto
        let engine = fake_tool(
            &d,
            "whisper-cli",
            r#"[ "$1" = "-m" ] && [ "$3" = "-f" ] && [ "$5" = "-l" ] && [ "$6" = "pt" ] && [ "$7" = "-nt" ] && [ "$8" = "-np" ] || { echo "args inesperados: $*" >&2; exit 3; }
echo "  olá mundo  "
echo ""
echo "segunda frase" "#,
        );
        let text = transcribe(
            engine.to_str().unwrap(),
            model.to_str().unwrap(),
            Path::new(&wav.path),
            "pt-BR",
            Duration::from_secs(10),
        )
        .unwrap();
        assert_eq!(text, "olá mundo segunda frase");
        // idioma inválido vira "auto"; nunca vai para a linha de comando sem validar
        assert_eq!(language_code("pt-BR"), "pt");
        assert_eq!(language_code("EN_us"), "en");
        assert_eq!(language_code("auto"), "auto");
        assert_eq!(language_code("x; rm -rf /"), "auto");
        // falhas claras
        let failing = fake_tool(&d, "falha", "echo 'modelo corrompido' >&2; exit 2");
        let error = transcribe(
            failing.to_str().unwrap(),
            model.to_str().unwrap(),
            Path::new(&wav.path),
            "pt",
            Duration::from_secs(10),
        )
        .unwrap_err();
        assert!(error.to_string().contains("modelo corrompido"), "{error}");
        let silent = fake_tool(&d, "mudo", "exit 0");
        assert!(transcribe(
            silent.to_str().unwrap(),
            model.to_str().unwrap(),
            Path::new(&wav.path),
            "pt",
            Duration::from_secs(10)
        )
        .unwrap_err()
        .to_string()
        .contains("nenhuma fala"));
        let slow = fake_tool(&d, "lento", "sleep 5");
        assert!(transcribe(
            slow.to_str().unwrap(),
            model.to_str().unwrap(),
            Path::new(&wav.path),
            "pt",
            Duration::from_millis(300)
        )
        .unwrap_err()
        .to_string()
        .contains("tempo limite"));
        // entradas inválidas
        assert!(transcribe(
            "x; rm -rf /",
            model.to_str().unwrap(),
            Path::new(&wav.path),
            "pt",
            Duration::from_secs(1)
        )
        .is_err());
        assert!(transcribe(
            engine.to_str().unwrap(),
            d.join("modelo.txt").to_str().unwrap(),
            Path::new(&wav.path),
            "pt",
            Duration::from_secs(1)
        )
        .is_err());
        let png = save_bytes(&root, PNG, 1 << 20, None).unwrap();
        assert!(transcribe(
            engine.to_str().unwrap(),
            model.to_str().unwrap(),
            Path::new(&png.path),
            "pt",
            Duration::from_secs(1)
        )
        .unwrap_err()
        .to_string()
        .contains("apenas áudio WAV"));
        // detecção
        assert_eq!(
            detect_transcriber(&|p| p == "whisper-cpp"),
            Some("whisper-cpp".into())
        );
        assert_eq!(detect_transcriber(&|_| false), None);
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn detecta_modelo_instalado_prefere_small_depois_base_e_ignora_arquivos_falsos() {
        let d = dir("modelos");
        let (a, b) = (d.join("a"), d.join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        assert_eq!(
            detect_model(&[a.clone(), b.clone(), d.join("nao-existe")]),
            None
        );
        let big = vec![0u8; 11_000_000];
        std::fs::write(a.join("ggml-tiny.bin"), &big).unwrap();
        std::fs::write(a.join("ggml-base.en.bin"), vec![0u8; 100]).unwrap(); // pequeno demais: não é um modelo
        std::fs::write(a.join("notas.bin"), &big).unwrap(); // nome fora do padrão
        std::fs::create_dir_all(a.join("ggml-medium.bin")).unwrap(); // pasta, não arquivo
        assert!(detect_model(std::slice::from_ref(&a))
            .unwrap()
            .ends_with("ggml-tiny.bin"));
        std::fs::write(b.join("ggml-base.bin"), &big).unwrap();
        assert!(detect_model(&[a.clone(), b.clone()])
            .unwrap()
            .ends_with("ggml-base.bin"));
        std::fs::write(b.join("ggml-small.bin"), &big).unwrap();
        assert!(detect_model(&[a, b]).unwrap().ends_with("ggml-small.bin"));
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn imagens_para_agentes_so_de_pastas_de_midia_e_so_para_cli_com_suporte() {
        let d = dir("agentes");
        let root = d.join("media");
        let image = save_bytes(&root, PNG, 1 << 20, Some("tela")).unwrap();
        let audio = save_bytes(&root, WAV, 1 << 20, Some("voz")).unwrap();
        let outside = d.join("fora.png");
        std::fs::write(&outside, PNG).unwrap();
        let ok = validate_images(&d, std::slice::from_ref(&image.path)).unwrap();
        assert_eq!(ok.len(), 1);
        assert!(
            validate_images(&d, &[outside.display().to_string()]).is_err(),
            "fora da pasta de mídia"
        );
        assert!(validate_images(&d, std::slice::from_ref(&audio.path))
            .unwrap_err()
            .to_string()
            .contains("não é uma imagem"));
        assert!(validate_images(&d, &["relativo.png".into()]).is_err());
        assert!(
            validate_images(&d, &vec![image.path.clone(); 11]).is_err(),
            "limite de 10"
        );
        let codex = deliver_images("codex", &ok).unwrap();
        assert_eq!(
            codex.args,
            ["--image".to_string(), ok[0].display().to_string()]
        );
        assert!(codex.prompt_suffix.is_empty());
        let claude = deliver_images("claude", &ok).unwrap();
        assert!(
            claude.args.is_empty()
                && claude
                    .prompt_suffix
                    .contains(&format!("- {}", ok[0].display()))
        );
        let gemini = deliver_images("gemini", &ok).unwrap();
        assert!(gemini
            .prompt_suffix
            .contains(&format!("@{}", ok[0].display())));
        for agent in [
            "copilot",
            "cursor-agent",
            "kiro-cli",
            "antigravity",
            "grok",
            "desconhecido",
        ] {
            assert!(
                deliver_images(agent, &ok)
                    .unwrap_err()
                    .to_string()
                    .contains("não tem suporte verificado"),
                "{agent}"
            );
            assert!(
                deliver_images(agent, &[]).is_ok(),
                "sem imagens nunca bloqueia: {agent}"
            );
        }
        let support = agent_media_support();
        assert_eq!(
            support
                .iter()
                .find(|s| s.agent_id == "codex")
                .unwrap()
                .image,
            "flag"
        );
        assert_eq!(support.iter().filter(|s| s.image == "none").count(), 5);
        std::fs::remove_dir_all(d).ok();
    }

    /// NATIVO (macOS): captura a tela inteira com o `screencapture` real. Requer sessão gráfica desbloqueada e a
    /// permissão de gravação de tela. Rodar com: `cargo test --lib native_screencapture -- --ignored`.
    #[test]
    #[ignore = "nativo: exige sessão gráfica e permissão de gravação de tela"]
    #[cfg(target_os = "macos")]
    fn native_screencapture_real_salva_png_valido() {
        let d = dir("native-shot");
        let outcome = run_capture(
            "macos",
            "screen",
            &d.join("media"),
            50 << 20,
            &program_exists,
        )
        .expect("captura");
        let CaptureOutcome::Captured(file) = outcome else {
            panic!("a captura foi cancelada ou falhou")
        };
        assert_eq!(file.mime, "image/png");
        assert!(
            file.size > 1000,
            "PNG real tem mais que alguns bytes: {}",
            file.size
        );
        assert!(is_media_path(&d, Path::new(&file.path)));
        std::fs::remove_dir_all(d).ok();
    }
}
