use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum HostProtocol {
    #[default]
    Ssh,
    Vnc,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AuthType {
    Password,
    Key,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SwitchMethod {
    Sudo,
    Su,
    SshTab,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SwitchUserPreset {
    pub id: String,
    pub label: String,
    pub target_user: String,
    pub method: SwitchMethod,
    #[serde(default)]
    pub saved_password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HostProfile {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub protocol: HostProtocol,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: AuthType,
    pub private_key_path: Option<String>,
    pub tag: Option<String>,
    #[serde(default)]
    pub saved_secret: Option<String>,
    #[serde(default)]
    pub switch_users: Vec<SwitchUserPreset>,
    pub last_connected_at: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpsertProfileInput {
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub protocol: HostProtocol,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: AuthType,
    pub private_key_path: Option<String>,
    pub tag: Option<String>,
    #[serde(default)]
    pub saved_secret: Option<String>,
    #[serde(default)]
    pub keep_existing_secret: bool,
    #[serde(default)]
    pub switch_users: Option<Vec<SwitchUserPreset>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandSnippet {
    pub id: String,
    pub label: String,
    pub command: String,
    #[serde(default = "default_auto_enter")]
    pub auto_enter: bool,
    pub category: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpsertSnippetInput {
    pub id: Option<String>,
    pub label: String,
    pub command: String,
    #[serde(default = "default_auto_enter")]
    pub auto_enter: bool,
    pub category: Option<String>,
}

fn default_auto_enter() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TerminalHistoryEntry {
    pub id: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub command: String,
    pub executed_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum HostTrustStatus {
    Trusted,
    NewlyTrusted,
    Mismatch { expected: String, actual: String },
}

fn app_config_dir() -> Result<PathBuf, String> {
    let base = dirs::config_dir()
        .ok_or_else(|| "Could not resolve OS configuration directory".to_string())?;
    Ok(base.join("relayssh"))
}

fn profiles_path() -> Result<PathBuf, String> {
    Ok(app_config_dir()?.join("profiles.json"))
}

fn known_hosts_path() -> Result<PathBuf, String> {
    Ok(app_config_dir()?.join("known_hosts.json"))
}

fn snippets_path() -> Result<PathBuf, String> {
    Ok(app_config_dir()?.join("snippets.json"))
}

fn history_path() -> Result<PathBuf, String> {
    Ok(app_config_dir()?.join("history.json"))
}

fn read_json_or_default<T: DeserializeOwned + Default>(path: &Path) -> Result<T, String> {
    if !path.exists() {
        return Ok(T::default());
    }
    let raw = fs::read_to_string(path)
        .map_err(|err| format!("Failed to read {}: {err}", path.display()))?;
    if raw.trim().is_empty() {
        return Ok(T::default());
    }
    serde_json::from_str(&raw)
        .map_err(|err| format!("Invalid JSON in {}: {err}", path.display()))
}

fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create directory {}: {err}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(value)
        .map_err(|err| format!("Failed to serialize data: {err}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, json)
        .map_err(|err| format!("Failed to write {}: {err}", tmp_path.display()))?;
    fs::rename(&tmp_path, path)
        .map_err(|err| format!("Failed to save {}: {err}", path.display()))
}

fn unix_timestamp_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn normalize_optional(value: Option<String>) -> Option<String> {
    value
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn load_profiles_from(path: &Path) -> Result<Vec<HostProfile>, String> {
    let mut profiles: Vec<HostProfile> = read_json_or_default(path)?;
    profiles.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(profiles)
}

pub fn save_profile_to(path: &Path, input: UpsertProfileInput) -> Result<HostProfile, String> {
    let host = input.host.trim().to_string();
    let username = input.username.trim().to_string();
    let name = input.name.trim().to_string();

    if host.is_empty() {
        return Err("Host address is required.".to_string());
    }
    if input.protocol == HostProtocol::Ssh && username.is_empty() {
        return Err("Username is required.".to_string());
    }
    if input.port == 0 {
        return Err("Port must be between 1 and 65535.".to_string());
    }

    let key_path = normalize_optional(input.private_key_path);
    if input.protocol == HostProtocol::Ssh && input.auth_type == AuthType::Key && key_path.is_none() {
        return Err("Private key path is required for key authentication.".to_string());
    }

    let display_name = if name.is_empty() {
        if input.protocol == HostProtocol::Vnc {
            format!("VNC {host}:{}", input.port)
        } else {
            format!("{username}@{host}")
        }
    } else {
        name
    };

    let mut profiles: Vec<HostProfile> = read_json_or_default(path)?;
    let target_id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());

    let existing = profiles.iter().find(|p| p.id == target_id);
    let existing_last_connected = existing.and_then(|p| p.last_connected_at);
    let resolved_secret = match input.saved_secret {
        Some(secret) if !secret.is_empty() => Some(secret),
        _ if input.keep_existing_secret => existing.and_then(|p| p.saved_secret.clone()),
        _ => None,
    };
    let resolved_switch_users = input
        .switch_users
        .unwrap_or_else(|| existing.map(|p| p.switch_users.clone()).unwrap_or_default());

    let profile = HostProfile {
        id: target_id.clone(),
        name: display_name,
        protocol: input.protocol,
        host,
        port: input.port,
        username,
        auth_type: input.auth_type,
        private_key_path: key_path,
        tag: normalize_optional(input.tag),
        saved_secret: resolved_secret,
        switch_users: resolved_switch_users,
        last_connected_at: existing_last_connected,
    };

    if let Some(slot) = profiles.iter_mut().find(|p| p.id == target_id) {
        *slot = profile.clone();
    } else {
        profiles.push(profile.clone());
    }

    write_json_atomic(path, &profiles)?;
    Ok(profile)
}

pub fn delete_profile_from(path: &Path, id: &str) -> Result<(), String> {
    let mut profiles: Vec<HostProfile> = read_json_or_default(path)?;
    let before = profiles.len();
    profiles.retain(|p| p.id != id);
    if profiles.len() == before {
        return Err("Host profile not found.".to_string());
    }
    write_json_atomic(path, &profiles)
}

pub fn mark_profile_connected(id: &str) {
    if let Ok(path) = profiles_path() {
        if let Ok(mut profiles) = read_json_or_default::<Vec<HostProfile>>(&path) {
            if let Some(profile) = profiles.iter_mut().find(|p| p.id == id) {
                profile.last_connected_at = Some(unix_timestamp_secs());
                let _ = write_json_atomic(&path, &profiles);
            }
        }
    }
}

pub fn host_key_id(host: &str, port: u16) -> String {
    format!("{}:{port}", host.trim().to_lowercase())
}

pub fn check_or_record_host_key_at(
    path: &Path,
    host: &str,
    port: u16,
    fingerprint: &str,
) -> Result<HostTrustStatus, String> {
    let key = host_key_id(host, port);
    let mut known: HashMap<String, String> = read_json_or_default(path)?;
    match known.get(&key) {
        Some(expected) if expected == fingerprint => Ok(HostTrustStatus::Trusted),
        Some(expected) => Ok(HostTrustStatus::Mismatch {
            expected: expected.clone(),
            actual: fingerprint.to_string(),
        }),
        None => {
            known.insert(key, fingerprint.to_string());
            write_json_atomic(path, &known)?;
            Ok(HostTrustStatus::NewlyTrusted)
        }
    }
}

pub fn reset_known_host_at(path: &Path, host: &str, port: u16) -> Result<(), String> {
    let key = host_key_id(host, port);
    let mut known: HashMap<String, String> = read_json_or_default(path)?;
    known.remove(&key);
    write_json_atomic(path, &known)
}

pub fn check_or_record_host_key(
    host: &str,
    port: u16,
    fingerprint: &str,
) -> Result<HostTrustStatus, String> {
    let path = known_hosts_path()?;
    check_or_record_host_key_at(&path, host, port, fingerprint)
}

#[tauri::command]
pub fn list_profiles() -> Result<Vec<HostProfile>, String> {
    let path = profiles_path()?;
    load_profiles_from(&path)
}

#[tauri::command]
pub fn save_profile(input: UpsertProfileInput) -> Result<HostProfile, String> {
    let path = profiles_path()?;
    save_profile_to(&path, input)
}

pub fn save_host_switch_users_at(
    path: &Path,
    profile_id: &str,
    switch_users: Vec<SwitchUserPreset>,
) -> Result<HostProfile, String> {
    let mut profiles: Vec<HostProfile> = read_json_or_default(path)?;
    let slot = profiles
        .iter_mut()
        .find(|p| p.id == profile_id)
        .ok_or_else(|| "Host profile not found.".to_string())?;
    slot.switch_users = switch_users;
    let updated = slot.clone();
    write_json_atomic(path, &profiles)?;
    Ok(updated)
}

#[tauri::command]
pub fn save_host_switch_users(
    profile_id: String,
    switch_users: Vec<SwitchUserPreset>,
) -> Result<HostProfile, String> {
    let path = profiles_path()?;
    save_host_switch_users_at(&path, &profile_id, switch_users)
}

#[tauri::command]
pub fn delete_profile(id: String) -> Result<(), String> {
    let path = profiles_path()?;
    delete_profile_from(&path, &id)
}

#[tauri::command]
pub fn reset_known_host(host: String, port: u16) -> Result<(), String> {
    let path = known_hosts_path()?;
    reset_known_host_at(&path, &host, port)
}

pub fn load_snippets_from(path: &Path) -> Result<Vec<CommandSnippet>, String> {
    let mut snippets: Vec<CommandSnippet> = read_json_or_default(path)?;
    snippets.sort_by(|a, b| a.label.to_lowercase().cmp(&b.label.to_lowercase()));
    Ok(snippets)
}

pub fn save_snippet_to(path: &Path, input: UpsertSnippetInput) -> Result<CommandSnippet, String> {
    let label = input.label.trim().to_string();
    let command = input.command.trim().to_string();

    if label.is_empty() {
        return Err("Command label is required.".to_string());
    }
    if command.is_empty() {
        return Err("Command text is required.".to_string());
    }

    let mut snippets: Vec<CommandSnippet> = read_json_or_default(path)?;
    let target_id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let snippet = CommandSnippet {
        id: target_id.clone(),
        label,
        command,
        auto_enter: input.auto_enter,
        category: normalize_optional(input.category),
    };

    if let Some(slot) = snippets.iter_mut().find(|s| s.id == target_id) {
        *slot = snippet.clone();
    } else {
        snippets.push(snippet.clone());
    }

    write_json_atomic(path, &snippets)?;
    Ok(snippet)
}

pub fn delete_snippet_from(path: &Path, id: &str) -> Result<(), String> {
    let mut snippets: Vec<CommandSnippet> = read_json_or_default(path)?;
    let before = snippets.len();
    snippets.retain(|s| s.id != id);
    if snippets.len() == before {
        return Err("Command snippet not found.".to_string());
    }
    write_json_atomic(path, &snippets)
}

#[tauri::command]
pub fn list_snippets() -> Result<Vec<CommandSnippet>, String> {
    let path = snippets_path()?;
    load_snippets_from(&path)
}

#[tauri::command]
pub fn save_snippet(input: UpsertSnippetInput) -> Result<CommandSnippet, String> {
    let path = snippets_path()?;
    save_snippet_to(&path, input)
}

#[tauri::command]
pub fn delete_snippet(id: String) -> Result<(), String> {
    let path = snippets_path()?;
    delete_snippet_from(&path, &id)
}

const MAX_HISTORY_ENTRIES: usize = 2000;

fn matches_history_scope(
    entry: &TerminalHistoryEntry,
    host: Option<&str>,
    port: Option<u16>,
    username: Option<&str>,
) -> bool {
    if let Some(h) = host {
        if !entry.host.eq_ignore_ascii_case(h.trim()) {
            return false;
        }
    }
    if let Some(p) = port {
        if entry.port != p {
            return false;
        }
    }
    if let Some(u) = username {
        if entry.username != u.trim() {
            return false;
        }
    }
    true
}

pub fn load_history_from(
    path: &Path,
    host: Option<&str>,
    port: Option<u16>,
    username: Option<&str>,
) -> Result<Vec<TerminalHistoryEntry>, String> {
    let entries: Vec<TerminalHistoryEntry> = read_json_or_default(path)?;
    Ok(entries
        .into_iter()
        .filter(|e| matches_history_scope(e, host, port, username))
        .collect())
}

pub fn record_history_to(
    path: &Path,
    host: &str,
    port: u16,
    username: &str,
    command: &str,
) -> Result<TerminalHistoryEntry, String> {
    let clean_host = host.trim();
    let clean_user = username.trim();
    let clean_cmd = command.trim();

    if clean_host.is_empty() || clean_user.is_empty() || clean_cmd.is_empty() {
        return Err("Host, username, and command are required for history.".to_string());
    }

    let mut entries: Vec<TerminalHistoryEntry> = read_json_or_default(path)?;
    let now = unix_timestamp_secs();

    if let Some(first) = entries.first_mut() {
        if first.host.eq_ignore_ascii_case(clean_host)
            && first.port == port
            && first.username == clean_user
            && first.command == clean_cmd
        {
            first.executed_at = now;
            let updated = first.clone();
            write_json_atomic(path, &entries)?;
            return Ok(updated);
        }
    }

    let item = TerminalHistoryEntry {
        id: Uuid::new_v4().to_string(),
        host: clean_host.to_string(),
        port,
        username: clean_user.to_string(),
        command: clean_cmd.to_string(),
        executed_at: now,
    };

    entries.insert(0, item.clone());
    if entries.len() > MAX_HISTORY_ENTRIES {
        entries.truncate(MAX_HISTORY_ENTRIES);
    }

    write_json_atomic(path, &entries)?;
    Ok(item)
}

pub fn clear_history_at(
    path: &Path,
    host: Option<&str>,
    port: Option<u16>,
    username: Option<&str>,
) -> Result<(), String> {
    let mut entries: Vec<TerminalHistoryEntry> = read_json_or_default(path)?;
    entries.retain(|e| !matches_history_scope(e, host, port, username));
    write_json_atomic(path, &entries)
}

#[tauri::command]
pub fn list_terminal_history(
    host: Option<String>,
    port: Option<u16>,
    username: Option<String>,
) -> Result<Vec<TerminalHistoryEntry>, String> {
    let path = history_path()?;
    load_history_from(
        &path,
        host.as_deref().filter(|s| !s.trim().is_empty()),
        port,
        username.as_deref().filter(|s| !s.trim().is_empty()),
    )
}

#[tauri::command]
pub async fn record_terminal_history(
    host: String,
    port: u16,
    username: String,
    command: String,
) -> Result<TerminalHistoryEntry, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = history_path()?;
        record_history_to(&path, &host, port, &username, &command)
    })
    .await
    .map_err(|err| format!("Failed saving terminal history: {err}"))?
}

#[tauri::command]
pub fn clear_terminal_history(
    host: Option<String>,
    port: Option<u16>,
    username: Option<String>,
) -> Result<(), String> {
    let path = history_path()?;
    clear_history_at(
        &path,
        host.as_deref().filter(|s| !s.trim().is_empty()),
        port,
        username.as_deref().filter(|s| !s.trim().is_empty()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("relayssh_test_{}_{name}.json", Uuid::new_v4()))
    }

    #[test]
    fn profile_crud_roundtrip() {
        let path = temp_file("profiles");
        let saved = save_profile_to(
            &path,
            UpsertProfileInput {
                id: None,
                name: "Prod App".into(),
                protocol: HostProtocol::Ssh,
                host: "10.0.0.12".into(),
                port: 22,
                username: "deploy".into(),
                auth_type: AuthType::Key,
                private_key_path: Some("~/.ssh/id_ed25519".into()),
                tag: Some("Production".into()),
                saved_secret: Some("passphrase123".into()),
                keep_existing_secret: false,
                switch_users: None,
            },
        )
        .expect("save should succeed");
        assert_eq!(saved.saved_secret.as_deref(), Some("passphrase123"));

        let with_users = save_host_switch_users_at(
            &path,
            &saved.id,
            vec![SwitchUserPreset {
                id: "u1".into(),
                label: "Root".into(),
                target_user: "root".into(),
                method: SwitchMethod::Sudo,
                saved_password: Some("sudopw".into()),
            }],
        )
        .expect("save switch users should succeed");
        assert_eq!(with_users.switch_users.len(), 1);

        let updated = save_profile_to(
            &path,
            UpsertProfileInput {
                id: Some(saved.id.clone()),
                name: "Prod App Renamed".into(),
                protocol: HostProtocol::Ssh,
                host: "10.0.0.12".into(),
                port: 2222,
                username: "deploy".into(),
                auth_type: AuthType::Key,
                private_key_path: Some("~/.ssh/id_ed25519".into()),
                tag: Some("Production".into()),
                saved_secret: None,
                keep_existing_secret: true,
                switch_users: None,
            },
        )
        .expect("update keeping secret should succeed");
        assert_eq!(updated.saved_secret.as_deref(), Some("passphrase123"));
        assert_eq!(updated.switch_users.len(), 1);

        let all = load_profiles_from(&path).expect("load should succeed");
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].id, saved.id);
        assert_eq!(all[0].name, "Prod App Renamed");

        delete_profile_from(&path, &saved.id).expect("delete should succeed");
        let after = load_profiles_from(&path).expect("load after delete");
        assert!(after.is_empty());

        let vnc = save_profile_to(
            &path,
            UpsertProfileInput {
                id: None,
                name: "Office Win11".into(),
                protocol: HostProtocol::Vnc,
                host: "192.168.1.50".into(),
                port: 5900,
                username: String::new(),
                auth_type: AuthType::Password,
                private_key_path: None,
                tag: Some("Windows".into()),
                saved_secret: Some("vncpass".into()),
                keep_existing_secret: false,
                switch_users: None,
            },
        )
        .expect("vnc profile without username should succeed");
        assert_eq!(vnc.protocol, HostProtocol::Vnc);
        assert_eq!(vnc.port, 5900);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn snippet_crud_roundtrip() {
        let path = temp_file("snippets");
        let saved = save_snippet_to(
            &path,
            UpsertSnippetInput {
                id: None,
                label: "Disk Space".into(),
                command: "df -h".into(),
                auto_enter: true,
                category: Some("System".into()),
            },
        )
        .expect("save snippet");
        assert_eq!(saved.command, "df -h");

        let list = load_snippets_from(&path).expect("load snippets");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].label, "Disk Space");

        delete_snippet_from(&path, &saved.id).expect("delete snippet");
        let after = load_snippets_from(&path).expect("load after delete");
        assert!(after.is_empty());
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn known_hosts_tofu_and_mismatch() {
        let path = temp_file("known_hosts");
        let first = check_or_record_host_key_at(&path, "example.com", 22, "SHA256:abc")
            .expect("first trust");
        assert_eq!(first, HostTrustStatus::NewlyTrusted);

        let second = check_or_record_host_key_at(&path, "example.com", 22, "SHA256:abc")
            .expect("repeat trust");
        assert_eq!(second, HostTrustStatus::Trusted);

        let mismatch = check_or_record_host_key_at(&path, "example.com", 22, "SHA256:xyz")
            .expect("mismatch check");
        assert_eq!(
            mismatch,
            HostTrustStatus::Mismatch {
                expected: "SHA256:abc".into(),
                actual: "SHA256:xyz".into(),
            }
        );

        reset_known_host_at(&path, "example.com", 22).expect("reset known host");
        let after_reset = check_or_record_host_key_at(&path, "example.com", 22, "SHA256:xyz")
            .expect("re-trust after reset");
        assert_eq!(after_reset, HostTrustStatus::NewlyTrusted);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn history_per_user_filtering_and_clear() {
        let path = temp_file("history");
        record_history_to(&path, "10.0.0.1", 22, "ubuntu", "ls -la").expect("rec 1");
        record_history_to(&path, "10.0.0.1", 22, "ubuntu", "ls -la").expect("dedup 1");
        record_history_to(&path, "10.0.0.1", 22, "root", "systemctl status nginx").expect("rec 2");
        record_history_to(&path, "10.0.0.2", 22, "ubuntu", "df -h").expect("rec 3");

        let ubuntu_srv1 = load_history_from(&path, Some("10.0.0.1"), Some(22), Some("ubuntu"))
            .expect("load ubuntu");
        assert_eq!(ubuntu_srv1.len(), 1);
        assert_eq!(ubuntu_srv1[0].command, "ls -la");

        let root_srv1 = load_history_from(&path, Some("10.0.0.1"), Some(22), Some("root"))
            .expect("load root");
        assert_eq!(root_srv1.len(), 1);
        assert_eq!(root_srv1[0].command, "systemctl status nginx");

        clear_history_at(&path, Some("10.0.0.1"), Some(22), Some("ubuntu"))
            .expect("clear ubuntu");
        let after_clear = load_history_from(&path, None, None, None).expect("load all");
        assert_eq!(after_clear.len(), 2);
        let _ = fs::remove_file(&path);
    }
}
