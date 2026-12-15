use crate::profiles::{
    check_or_record_host_key, mark_profile_connected, AuthType, HostTrustStatus,
};
use russh::client;
use russh::keys::{load_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{ChannelMsg, Disconnect};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{mpsc, Mutex};
use uuid::Uuid;

#[derive(Default)]
pub struct SshManager {
    sessions: Arc<RwLock<HashMap<String, Arc<ActiveSession>>>>,
}

enum WriterCmd {
    Data(Vec<u8>),
    Resize(u32, u32),
}

struct ActiveSession {
    handle: Arc<client::Handle<SshHandler>>,
    file_handle: Mutex<Option<Arc<client::Handle<SshHandler>>>>,
    host: String,
    port: u16,
    input_tx: mpsc::UnboundedSender<WriterCmd>,
    sftp: Mutex<Option<Arc<SftpSession>>>,
}

#[derive(Debug, Deserialize)]
pub struct ConnectRequest {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: AuthType,
    pub password: Option<String>,
    pub private_key_path: Option<String>,
    pub passphrase: Option<String>,
    pub cols: u32,
    pub rows: u32,
    pub profile_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ConnectResult {
    pub session_id: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub fingerprint: String,
    pub host_status: HostTrustStatus,
}

#[derive(Debug, Clone, Serialize)]
struct SshClosedEvent {
    session_id: String,
    reason: String,
}

#[derive(Debug, Serialize)]
pub struct SftpEntry {
    pub name: String,
    pub path: String,
    pub kind: String,
    pub size: u64,
    pub modified: Option<u32>,
    pub permissions: String,
}

#[derive(Debug, Serialize)]
pub struct SftpListResult {
    pub cwd: String,
    pub entries: Vec<SftpEntry>,
}

struct HostCheckState {
    fingerprint: String,
    status: HostTrustStatus,
}

struct SshHandler {
    host: String,
    port: u16,
    check_state: Arc<Mutex<Option<HostCheckState>>>,
}

impl client::Handler for SshHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let fingerprint = server_public_key
            .public_key()
            .fingerprint(HashAlg::Sha256)
            .to_string();

        let status = check_or_record_host_key(&self.host, self.port, &fingerprint)
            .unwrap_or_else(|_| HostTrustStatus::NewlyTrusted);

        let allowed = !matches!(status, HostTrustStatus::Mismatch { .. });
        let mut guard = self.check_state.lock().await;
        *guard = Some(HostCheckState {
            fingerprint,
            status,
        });
        Ok(allowed)
    }
}

fn expand_tilde(path_str: &str) -> PathBuf {
    let trimmed = path_str.trim();
    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(trimmed)
}

pub fn join_posix_path(base: &str, child: &str) -> String {
    if base.is_empty() || base == "/" {
        format!("/{}", child.trim_start_matches('/'))
    } else {
        format!(
            "{}/{}",
            base.trim_end_matches('/'),
            child.trim_start_matches('/')
        )
    }
}

impl ActiveSession {
    async fn get_sftp(&self) -> Result<Arc<SftpSession>, String> {
        let mut guard = self.sftp.lock().await;
        if let Some(existing) = guard.as_ref() {
            return Ok(Arc::clone(existing));
        }

        let active_handle = self.file_handle.lock().await.clone().unwrap_or_else(|| Arc::clone(&self.handle));
        let channel = active_handle
            .channel_open_session()
            .await
            .map_err(|err| format!("Failed to open SFTP channel: {err}"))?;

        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|err| format!("Remote server refused SFTP subsystem: {err}"))?;

        let sftp = SftpSession::new(channel.into_stream())
            .await
            .map_err(|err| format!("Failed to initialize SFTP session: {err}"))?;

        let arc = Arc::new(sftp);
        *guard = Some(Arc::clone(&arc));
        Ok(arc)
    }
}


fn get_session(
    manager: &SshManager,
    session_id: &str,
) -> Result<Arc<ActiveSession>, String> {
    let guard = manager
        .sessions
        .read()
        .map_err(|_| "Session registry lock poisoned.".to_string())?;
    guard
        .get(session_id)
        .cloned()
        .ok_or_else(|| "SSH session is not active.".to_string())
}

#[tauri::command]
pub async fn connect_ssh(
    app: AppHandle,
    manager: State<'_, SshManager>,
    req: ConnectRequest,
    on_output: Channel<InvokeResponseBody>,
) -> Result<ConnectResult, String> {
    let host = req.host.trim().to_string();
    let username = req.username.trim().to_string();
    if host.is_empty() {
        return Err("Host address is required.".to_string());
    }
    if username.is_empty() {
        return Err("Username is required.".to_string());
    }
    if req.port == 0 {
        return Err("Port must be between 1 and 65535.".to_string());
    }

    let check_state = Arc::new(Mutex::new(None));
    let handler = SshHandler {
        host: host.clone(),
        port: req.port,
        check_state: Arc::clone(&check_state),
    };

    let config = Arc::new(client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(20)),
        keepalive_max: 3,
        nodelay: true,
        ..Default::default()
    });

    let addr = (host.as_str(), req.port);
    let mut handle = match tokio::time::timeout(
        Duration::from_secs(15),
        client::connect(config, addr, handler),
    )
    .await
    {
        Ok(Ok(handle)) => handle,
        Ok(Err(err)) => {
            if let Some(state) = check_state.lock().await.as_ref() {
                if let HostTrustStatus::Mismatch { expected, actual } = &state.status {
                    return Err(format!(
                        "HOST_KEY_MISMATCH|expected={expected}|actual={actual}"
                    ));
                }
            }
            return Err(format!("Connection failed: {err}"));
        }
        Err(_) => {
            return Err(format!(
                "Connection to {host}:{} timed out after 15 seconds.",
                req.port
            ));
        }
    };

    let trust_snapshot = check_state.lock().await.take().unwrap_or(HostCheckState {
        fingerprint: "unknown".to_string(),
        status: HostTrustStatus::NewlyTrusted,
    });

    match req.auth_type {
        AuthType::Password => {
            let password = req.password.unwrap_or_default();
            let auth_res = handle
                .authenticate_password(username.clone(), password)
                .await
                .map_err(|err| format!("Password authentication error: {err}"))?;
            if !auth_res.success() {
                let _ = handle
                    .disconnect(Disconnect::ByApplication, "Auth failed", "en")
                    .await;
                return Err("Authentication rejected: invalid username or password.".to_string());
            }
        }
        AuthType::Key => {
            let key_raw = req
                .private_key_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "Private key file path is required.".to_string())?;
            let expanded = expand_tilde(key_raw);
            let passphrase = req.passphrase.as_deref().filter(|s| !s.is_empty());
            let secret_key = load_secret_key(&expanded, passphrase).map_err(|err| {
                format!(
                    "Failed to load private key ({}): {err}",
                    expanded.display()
                )
            })?;
            let rsa_hash = handle
                .best_supported_rsa_hash()
                .await
                .map_err(|err| format!("Failed negotiating key hash algorithm: {err}"))?
                .flatten();
            let auth_res = handle
                .authenticate_publickey(
                    username.clone(),
                    PrivateKeyWithHashAlg::new(Arc::new(secret_key), rsa_hash),
                )
                .await
                .map_err(|err| format!("Public key authentication error: {err}"))?;
            if !auth_res.success() {
                let _ = handle
                    .disconnect(Disconnect::ByApplication, "Auth failed", "en")
                    .await;
                return Err("Public key authentication rejected by server.".to_string());
            }
        }
    }

    let channel = handle
        .channel_open_session()
        .await
        .map_err(|err| format!("Failed to open SSH shell channel: {err}"))?;

    let (mut read_half, write_half) = channel.split();
    let cols = req.cols.max(20);
    let rows = req.rows.max(5);

    write_half
        .request_pty(true, "xterm-256color", cols, rows, 0, 0, &[])
        .await
        .map_err(|err| format!("Failed to allocate remote PTY: {err}"))?;

    write_half
        .request_shell(true)
        .await
        .map_err(|err| format!("Failed to start remote shell: {err}"))?;

    let (input_tx, mut input_rx) = mpsc::unbounded_channel::<WriterCmd>();
    let session_id = Uuid::new_v4().to_string();
    let active = Arc::new(ActiveSession {
        handle: Arc::new(handle),
        file_handle: Mutex::new(None),
        host: host.clone(),
        port: req.port,
        input_tx,
        sftp: Mutex::new(None),
    });

    {
        let mut sessions = manager
            .sessions
            .write()
            .map_err(|_| "Session registry lock poisoned.".to_string())?;
        sessions.insert(session_id.clone(), Arc::clone(&active));
    }

    if let Some(profile_id) = req.profile_id.as_deref() {
        mark_profile_connected(profile_id);
    }

    // Dedicated writer task preserves exact keystroke ordering and coalesces buffered input
    tokio::spawn(async move {
        let mut pending: Option<WriterCmd> = None;
        loop {
            let cmd = match pending.take() {
                Some(c) => c,
                None => match input_rx.recv().await {
                    Some(c) => c,
                    None => break,
                },
            };

            match cmd {
                WriterCmd::Data(mut buf) => {
                    while let Ok(next) = input_rx.try_recv() {
                        match next {
                            WriterCmd::Data(more) => buf.extend_from_slice(&more),
                            other => {
                                pending = Some(other);
                                break;
                            }
                        }
                    }
                    if write_half.data_bytes(buf).await.is_err() {
                        break;
                    }
                }
                WriterCmd::Resize(c, r) => {
                    if write_half
                        .window_change(c.max(10), r.max(4), 0, 0)
                        .await
                        .is_err()
                    {
                        break;
                    }
                }
            }
        }
    });

    let sessions_ref = Arc::clone(&manager.sessions);
    let sid_clone = session_id.clone();
    tokio::spawn(async move {
        let mut close_reason = "Remote shell closed.".to_string();
        while let Some(msg) = read_half.wait().await {
            match msg {
                ChannelMsg::Data { data } => {
                    let _ = on_output.send(InvokeResponseBody::Raw(data.to_vec()));
                }
                ChannelMsg::ExtendedData { data, .. } => {
                    let _ = on_output.send(InvokeResponseBody::Raw(data.to_vec()));
                }
                ChannelMsg::ExitStatus { exit_status } => {
                    close_reason = format!("Shell exited with status {exit_status}.");
                }
                ChannelMsg::ExitSignal { signal_name, .. } => {
                    close_reason = format!("Shell terminated by signal {signal_name:?}.");
                }
                ChannelMsg::Eof | ChannelMsg::Close => {
                    break;
                }
                _ => {}
            }
        }

        if let Ok(mut guard) = sessions_ref.write() {
            guard.remove(&sid_clone);
        }
        let _ = app.emit(
            "ssh-closed",
            SshClosedEvent {
                session_id: sid_clone,
                reason: close_reason,
            },
        );
    });

    Ok(ConnectResult {
        session_id,
        host,
        port: req.port,
        username,
        fingerprint: trust_snapshot.fingerprint,
        host_status: trust_snapshot.status,
    })
}

fn decode_json_byte_value(value: &serde_json::Value) -> Result<Vec<u8>, String> {
    match value {
        serde_json::Value::Array(items) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                let byte = item
                    .as_u64()
                    .and_then(|n| u8::try_from(n).ok())
                    .ok_or_else(|| "Invalid byte element in SSH input array.".to_string())?;
                out.push(byte);
            }
            Ok(out)
        }
        serde_json::Value::String(text) => Ok(text.as_bytes().to_vec()),
        _ => Err("Unsupported JSON payload for SSH input.".to_string()),
    }
}

fn extract_input_bytes(body: &InvokeBody) -> Result<Vec<u8>, String> {
    match body {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(serde_json::Value::Object(map)) => map
            .get("data")
            .ok_or_else(|| "Missing data field for SSH input.".to_string())
            .and_then(decode_json_byte_value),
        InvokeBody::Json(value) => decode_json_byte_value(value),
    }
}

#[tauri::command]
pub fn send_ssh_input(
    manager: State<'_, SshManager>,
    request: Request<'_>,
) -> Result<(), String> {
    let session_id = request
        .headers()
        .get("x-session-id")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing x-session-id header.".to_string())?;

    let bytes = extract_input_bytes(request.body())?;
    if bytes.is_empty() {
        return Ok(());
    }

    let session = get_session(&manager, session_id)?;
    session
        .input_tx
        .send(WriterCmd::Data(bytes))
        .map_err(|_| "SSH input channel is closed.".to_string())
}

#[tauri::command]
pub fn resize_ssh_pty(
    manager: State<'_, SshManager>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    let session = get_session(&manager, &session_id)?;
    session
        .input_tx
        .send(WriterCmd::Resize(cols, rows))
        .map_err(|_| "SSH resize channel is closed.".to_string())
}

#[tauri::command]
pub async fn disconnect_ssh(
    manager: State<'_, SshManager>,
    session_id: String,
) -> Result<(), String> {
    let removed = manager
        .sessions
        .write()
        .map_err(|_| "Session registry lock poisoned.".to_string())?
        .remove(&session_id);
    if let Some(session) = removed {
        let _ = session
            .handle
            .disconnect(Disconnect::ByApplication, "User disconnected", "en")
            .await;
    }
    Ok(())
}

#[tauri::command]
pub async fn sftp_list_dir(
    manager: State<'_, SshManager>,
    session_id: String,
    path: Option<String>,
) -> Result<SftpListResult, String> {
    let session = get_session(&manager, &session_id)?;
    let sftp = session.get_sftp().await?;

    let target = path
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| ".".to_string());

    let cwd = sftp
        .canonicalize(target)
        .await
        .map_err(|err| format!("Failed resolving remote path: {err}"))?;

    let read_dir = sftp
        .read_dir(&cwd)
        .await
        .map_err(|err| format!("Failed listing directory {cwd}: {err}"))?;

    let mut entries: Vec<SftpEntry> = read_dir
        .map(|entry| {
            let name = entry.file_name();
            let meta = entry.metadata();
            let ftype = entry.file_type();
            let kind = if ftype.is_dir() {
                "dir"
            } else if ftype.is_symlink() {
                "symlink"
            } else if ftype.is_file() {
                "file"
            } else {
                "other"
            };
            SftpEntry {
                path: join_posix_path(&cwd, &name),
                name,
                kind: kind.to_string(),
                size: meta.len(),
                modified: meta.mtime,
                permissions: meta.permissions().to_string(),
            }
        })
        .collect();

    entries.sort_by(|a, b| {
        let a_dir = a.kind == "dir";
        let b_dir = b.kind == "dir";
        b_dir
            .cmp(&a_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(SftpListResult { cwd, entries })
}

#[tauri::command]
pub async fn sftp_create_dir(
    manager: State<'_, SshManager>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Directory path cannot be empty.".to_string());
    }
    let session = get_session(&manager, &session_id)?;
    let sftp = session.get_sftp().await?;
    sftp.create_dir(trimmed)
        .await
        .map_err(|err| format!("Failed creating directory {trimmed}: {err}"))
}

#[tauri::command]
pub async fn sftp_remove_entry(
    manager: State<'_, SshManager>,
    session_id: String,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    let session = get_session(&manager, &session_id)?;
    let sftp = session.get_sftp().await?;
    if is_dir {
        sftp.remove_dir(&path)
            .await
            .map_err(|err| format!("Failed removing directory {path}: {err}"))
    } else {
        sftp.remove_file(&path)
            .await
            .map_err(|err| format!("Failed removing file {path}: {err}"))
    }
}

#[tauri::command]
pub async fn sftp_rename_entry(
    manager: State<'_, SshManager>, session_id: String, old_path: String, new_path: String,
) -> Result<(), String> {
    let session = get_session(&manager, &session_id)?;
    let sftp = session.get_sftp().await?;
    sftp.rename(&old_path, &new_path).await
        .map_err(|err| format!("Failed renaming {old_path} to {new_path}: {err}"))
}

#[tauri::command]
pub async fn sftp_login_as(
    manager: State<'_, SshManager>, session_id: String, username: String,
    auth_type: AuthType, password: Option<String>, private_key_path: Option<String>, passphrase: Option<String>,
) -> Result<String, String> {
    let session = get_session(&manager, &session_id)?;
    let username = username.trim().to_string();
    if username.is_empty() { return Err("SFTP username is required.".into()); }
    let check_state = Arc::new(Mutex::new(None));
    let handler = SshHandler { host: session.host.clone(), port: session.port, check_state: Arc::clone(&check_state) };
    let config = Arc::new(client::Config { inactivity_timeout: None, keepalive_interval: Some(Duration::from_secs(20)), keepalive_max: 3, nodelay: true, ..Default::default() });
    let addr = (session.host.as_str(), session.port);
    let mut handle = tokio::time::timeout(Duration::from_secs(15), client::connect(config, addr, handler)).await
        .map_err(|_| format!("Connection to {}:{} timed out.", session.host, session.port))?
        .map_err(|e| format!("SFTP account connection failed: {e}"))?;
    match auth_type {
        AuthType::Password => {
            let auth = handle.authenticate_password(username.clone(), password.unwrap_or_default()).await.map_err(|e| format!("SFTP password authentication error: {e}"))?;
            if !auth.success() { return Err("SFTP account authentication rejected. Check username and password.".into()); }
        }
        AuthType::Key => {
            let key_path = private_key_path.as_deref().map(str::trim).filter(|s| !s.is_empty()).ok_or("Private key path is required.")?;
            let expanded = expand_tilde(key_path);
            let key = load_secret_key(&expanded, passphrase.as_deref().filter(|s| !s.is_empty())).map_err(|e| format!("Failed loading private key: {e}"))?;
            let hash = handle.best_supported_rsa_hash().await.map_err(|e| format!("Key negotiation failed: {e}"))?.flatten();
            let auth = handle.authenticate_publickey(username.clone(), PrivateKeyWithHashAlg::new(Arc::new(key), hash)).await.map_err(|e| format!("SFTP key authentication error: {e}"))?;
            if !auth.success() { return Err("SFTP account public key authentication rejected.".into()); }
        }
    }
    if let Some(state) = check_state.lock().await.as_ref() {
        if let HostTrustStatus::Mismatch { expected, actual } = &state.status {
            return Err(format!("HOST_KEY_MISMATCH|expected={expected}|actual={actual}"));
        }
    }
    let handle = Arc::new(handle);
    let channel = handle.channel_open_session().await.map_err(|e| format!("Failed to open SFTP channel: {e}"))?;
    channel.request_subsystem(true, "sftp").await.map_err(|e| format!("Server refused SFTP for {username}: {e}"))?;
    let sftp = Arc::new(SftpSession::new(channel.into_stream()).await.map_err(|e| format!("Failed to initialize SFTP session: {e}"))?);
    *session.file_handle.lock().await = Some(handle);
    *session.sftp.lock().await = Some(sftp);
    Ok(username)
}

#[tauri::command]
pub async fn sftp_download_file(
    manager: State<'_, SshManager>,
    session_id: String,
    remote_path: String,
    local_path: String,
) -> Result<u64, String> {
    let session = get_session(&manager, &session_id)?;
    let sftp = session.get_sftp().await?;

    let mut remote_file = sftp
        .open(&remote_path)
        .await
        .map_err(|err| format!("Failed opening remote file {remote_path}: {err}"))?;

    let mut local_file = tokio::fs::File::create(&local_path)
        .await
        .map_err(|err| format!("Failed creating local file {local_path}: {err}"))?;

    let mut total: u64 = 0;
    let mut buf = vec![0u8; 32 * 1024];
    loop {
        let n = remote_file
            .read(&mut buf)
            .await
            .map_err(|err| format!("Error reading remote file: {err}"))?;
        if n == 0 {
            break;
        }
        local_file
            .write_all(&buf[..n])
            .await
            .map_err(|err| format!("Error writing local file: {err}"))?;
        total += n as u64;
    }

    local_file
        .flush()
        .await
        .map_err(|err| format!("Error flushing local file: {err}"))?;
    let _ = remote_file.shutdown().await;
    Ok(total)
}

#[tauri::command]
pub async fn sftp_upload_file(
    manager: State<'_, SshManager>,
    session_id: String,
    local_path: String,
    remote_path: String,
) -> Result<u64, String> {
    let session = get_session(&manager, &session_id)?;
    let sftp = session.get_sftp().await?;

    let mut local_file = tokio::fs::File::open(&local_path)
        .await
        .map_err(|err| format!("Failed opening local file {local_path}: {err}"))?;

    let mut remote_file = sftp
        .create(&remote_path)
        .await
        .map_err(|err| format!("Failed creating remote file {remote_path}: {err}"))?;

    let mut total: u64 = 0;
    let mut buf = vec![0u8; 32 * 1024];
    loop {
        let n = local_file
            .read(&mut buf)
            .await
            .map_err(|err| format!("Error reading local file: {err}"))?;
        if n == 0 {
            break;
        }
        remote_file
            .write_all(&buf[..n])
            .await
            .map_err(|err| format!("Error writing remote file: {err}"))?;
        total += n as u64;
    }

    remote_file
        .flush()
        .await
        .map_err(|err| format!("Error flushing remote file: {err}"))?;
    let _ = remote_file.shutdown().await;
    Ok(total)
}

const MAX_INLINE_EDIT_BYTES: usize = 2 * 1024 * 1024;

pub fn decode_editable_text(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > MAX_INLINE_EDIT_BYTES {
        return Err(format!(
            "File exceeds the 2 MB inline editor limit ({} bytes). Use Download instead.",
            bytes.len()
        ));
    }
    if bytes.contains(&0) {
        return Err("Binary files cannot be edited inline. Use Download instead.".to_string());
    }
    String::from_utf8(bytes.to_vec())
        .map_err(|_| "File is not valid UTF-8 text. Use Download instead.".to_string())
}

#[tauri::command]
pub async fn sftp_read_text_file(
    manager: State<'_, SshManager>,
    session_id: String,
    remote_path: String,
) -> Result<String, String> {
    let session = get_session(&manager, &session_id)?;
    let sftp = session.get_sftp().await?;

    if let Ok(meta) = sftp.metadata(&remote_path).await {
        if let Some(size) = meta.size {
            if size as usize > MAX_INLINE_EDIT_BYTES {
                return Err(format!(
                    "File exceeds the 2 MB inline editor limit ({size} bytes). Use Download instead."
                ));
            }
        }
    }

    let mut remote_file = sftp
        .open(&remote_path)
        .await
        .map_err(|err| format!("Failed opening remote file {remote_path}: {err}"))?;

    let mut content = Vec::new();
    let mut buf = vec![0u8; 32 * 1024];
    loop {
        let n = remote_file
            .read(&mut buf)
            .await
            .map_err(|err| format!("Error reading remote file: {err}"))?;
        if n == 0 {
            break;
        }
        content.extend_from_slice(&buf[..n]);
        if content.len() > MAX_INLINE_EDIT_BYTES {
            let _ = remote_file.shutdown().await;
            return Err(
                "File exceeds the 2 MB inline editor limit. Use Download instead.".to_string(),
            );
        }
    }

    let _ = remote_file.shutdown().await;
    decode_editable_text(&content)
}

#[tauri::command]
pub async fn sftp_write_text_file(
    manager: State<'_, SshManager>,
    session_id: String,
    remote_path: String,
    content: String,
) -> Result<u64, String> {
    let trimmed = remote_path.trim();
    if trimmed.is_empty() {
        return Err("Remote file path cannot be empty.".to_string());
    }
    let session = get_session(&manager, &session_id)?;
    let sftp = session.get_sftp().await?;

    let mut remote_file = sftp
        .create(trimmed)
        .await
        .map_err(|err| format!("Failed saving remote file {trimmed}: {err}"))?;

    let bytes = content.as_bytes();
    remote_file
        .write_all(bytes)
        .await
        .map_err(|err| format!("Error writing remote file {trimmed}: {err}"))?;

    remote_file
        .flush()
        .await
        .map_err(|err| format!("Error flushing remote file {trimmed}: {err}"))?;
    let _ = remote_file.shutdown().await;
    Ok(bytes.len() as u64)
}

#[cfg(test)]
mod tests {
    use super::{decode_editable_text, extract_input_bytes, join_posix_path, MAX_INLINE_EDIT_BYTES};
    use serde_json::json;
    use tauri::ipc::InvokeBody;

    #[test]
    fn posix_path_joins_cleanly() {
        assert_eq!(join_posix_path("/", "etc"), "/etc");
        assert_eq!(join_posix_path("/home/ubuntu", "app.log"), "/home/ubuntu/app.log");
        assert_eq!(join_posix_path("/home/ubuntu/", "/app.log"), "/home/ubuntu/app.log");
    }

    #[test]
    fn inline_editor_rejects_binary_and_oversized_files() {
        assert_eq!(
            decode_editable_text(b"server { listen 80; }").unwrap(),
            "server { listen 80; }"
        );
        assert!(decode_editable_text(b"abc\0def").is_err());
        let oversized = vec![b'a'; MAX_INLINE_EDIT_BYTES + 1];
        assert!(decode_editable_text(&oversized).is_err());
    }

    #[test]
    fn input_extractor_supports_raw_and_json_fallback() {
        assert_eq!(
            extract_input_bytes(&InvokeBody::Raw(vec![108, 115, 13])).unwrap(),
            vec![108, 115, 13]
        );
        assert_eq!(
            extract_input_bytes(&InvokeBody::Json(json!([108, 115, 13]))).unwrap(),
            vec![108, 115, 13]
        );
        assert_eq!(
            extract_input_bytes(&InvokeBody::Json(json!({ "data": [112, 119, 100] }))).unwrap(),
            vec![112, 119, 100]
        );
    }
}
