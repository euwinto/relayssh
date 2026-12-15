import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { relaunch } from "@tauri-apps/plugin-process";
import { check as checkUpdater, type Update } from "@tauri-apps/plugin-updater";
import type {
  CommandSnippet,
  ConnectRequest,
  ConnectResult,
  HostProfile,
  SftpListResult,
  SshClosedEvent,
  SwitchUserPreset,
  TerminalHistoryEntry,
  UpsertProfileInput,
  UpsertSnippetInput,
  VncBridgeInfo,
} from "./types";

const PREVIEW_PROFILES_KEY = "relayssh_preview_profiles_v1";
const PREVIEW_SNIPPETS_KEY = "relayssh_preview_snippets_v1";
const PREVIEW_HISTORY_KEY = "relayssh_preview_history_v1";

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window &&
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
}

function readPreviewList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writePreviewList<T>(key: string, items: T[]): void {
  localStorage.setItem(key, JSON.stringify(items));
}

export async function listProfiles(): Promise<HostProfile[]> {
  if (!isTauriRuntime()) {
    return readPreviewList<HostProfile>(PREVIEW_PROFILES_KEY).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }
  return invoke<HostProfile[]>("list_profiles");
}

export async function saveProfile(input: UpsertProfileInput): Promise<HostProfile> {
  if (!isTauriRuntime()) {
    const profiles = readPreviewList<HostProfile>(PREVIEW_PROFILES_KEY);
    const id = input.id || crypto.randomUUID();
    const existing = profiles.find((p) => p.id === id);
    const resolvedSecret =
      input.saved_secret && input.saved_secret.length > 0
        ? input.saved_secret
        : input.keep_existing_secret
          ? (existing?.saved_secret ?? null)
          : null;
    const protocol = input.protocol ?? existing?.protocol ?? "ssh";
    const next: HostProfile = {
      id,
      name:
        input.name.trim() ||
        (protocol === "vnc"
          ? `VNC ${input.host}:${input.port}`
          : `${input.username}@${input.host}`),
      protocol,
      host: input.host.trim(),
      port: input.port,
      username: input.username.trim(),
      auth_type: input.auth_type,
      private_key_path: input.private_key_path?.trim() || null,
      tag: input.tag?.trim() || null,
      saved_secret: resolvedSecret,
      switch_users: input.switch_users ?? existing?.switch_users ?? [],
      last_connected_at: existing?.last_connected_at ?? null,
    };
    const updated = existing
      ? profiles.map((p) => (p.id === id ? next : p))
      : [...profiles, next];
    writePreviewList(PREVIEW_PROFILES_KEY, updated);
    return next;
  }
  return invoke<HostProfile>("save_profile", { input });
}

export async function saveHostSwitchUsers(
  profileId: string,
  switchUsers: SwitchUserPreset[]
): Promise<HostProfile> {
  if (!isTauriRuntime()) {
    const profiles = readPreviewList<HostProfile>(PREVIEW_PROFILES_KEY);
    const existing = profiles.find((p) => p.id === profileId);
    if (!existing) throw new Error("Host profile not found.");
    const next: HostProfile = { ...existing, switch_users: switchUsers };
    writePreviewList(
      PREVIEW_PROFILES_KEY,
      profiles.map((p) => (p.id === profileId ? next : p))
    );
    return next;
  }
  return invoke<HostProfile>("save_host_switch_users", {
    profileId,
    switchUsers,
  });
}

export async function deleteProfile(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    const filtered = readPreviewList<HostProfile>(PREVIEW_PROFILES_KEY).filter(
      (p) => p.id !== id
    );
    writePreviewList(PREVIEW_PROFILES_KEY, filtered);
    return;
  }
  return invoke<void>("delete_profile", { id });
}

export async function listSnippets(): Promise<CommandSnippet[]> {
  if (!isTauriRuntime()) {
    return readPreviewList<CommandSnippet>(PREVIEW_SNIPPETS_KEY).sort((a, b) =>
      a.label.localeCompare(b.label)
    );
  }
  return invoke<CommandSnippet[]>("list_snippets");
}

export async function saveSnippet(
  input: UpsertSnippetInput
): Promise<CommandSnippet> {
  if (!isTauriRuntime()) {
    const snippets = readPreviewList<CommandSnippet>(PREVIEW_SNIPPETS_KEY);
    const id = input.id || crypto.randomUUID();
    const existing = snippets.find((s) => s.id === id);
    const next: CommandSnippet = {
      id,
      label: input.label.trim(),
      command: input.command.trim(),
      auto_enter: input.auto_enter,
      category: input.category?.trim() || null,
    };
    const updated = existing
      ? snippets.map((s) => (s.id === id ? next : s))
      : [...snippets, next];
    writePreviewList(PREVIEW_SNIPPETS_KEY, updated);
    return next;
  }
  return invoke<CommandSnippet>("save_snippet", { input });
}

export async function deleteSnippet(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    const filtered = readPreviewList<CommandSnippet>(PREVIEW_SNIPPETS_KEY).filter(
      (s) => s.id !== id
    );
    writePreviewList(PREVIEW_SNIPPETS_KEY, filtered);
    return;
  }
  return invoke<void>("delete_snippet", { id });
}

export async function listTerminalHistory(
  host?: string | null,
  port?: number | null,
  username?: string | null
): Promise<TerminalHistoryEntry[]> {
  if (!isTauriRuntime()) {
    return readPreviewList<TerminalHistoryEntry>(PREVIEW_HISTORY_KEY).filter((e) => {
      if (host && e.host.toLowerCase() !== host.trim().toLowerCase()) return false;
      if (port && e.port !== port) return false;
      if (username && e.username !== username.trim()) return false;
      return true;
    });
  }
  return invoke<TerminalHistoryEntry[]>("list_terminal_history", {
    host: host ?? null,
    port: port ?? null,
    username: username ?? null,
  });
}

export async function recordTerminalHistory(
  host: string,
  port: number,
  username: string,
  command: string
): Promise<TerminalHistoryEntry> {
  if (!isTauriRuntime()) {
    const items = readPreviewList<TerminalHistoryEntry>(PREVIEW_HISTORY_KEY);
    const now = Math.floor(Date.now() / 1000);
    const cleanCmd = command.trim();
    if (
      items[0] &&
      items[0].host.toLowerCase() === host.trim().toLowerCase() &&
      items[0].port === port &&
      items[0].username === username.trim() &&
      items[0].command === cleanCmd
    ) {
      items[0].executed_at = now;
      writePreviewList(PREVIEW_HISTORY_KEY, items);
      return items[0];
    }
    const next: TerminalHistoryEntry = {
      id: crypto.randomUUID(),
      host: host.trim(),
      port,
      username: username.trim(),
      command: cleanCmd,
      executed_at: now,
    };
    writePreviewList(PREVIEW_HISTORY_KEY, [next, ...items].slice(0, 2000));
    return next;
  }
  return invoke<TerminalHistoryEntry>("record_terminal_history", {
    host,
    port,
    username,
    command,
  });
}

export async function clearTerminalHistory(
  host?: string | null,
  port?: number | null,
  username?: string | null
): Promise<void> {
  if (!isTauriRuntime()) {
    const remaining = readPreviewList<TerminalHistoryEntry>(PREVIEW_HISTORY_KEY).filter(
      (e) => {
        const matchHost = !host || e.host.toLowerCase() === host.trim().toLowerCase();
        const matchPort = !port || e.port === port;
        const matchUser = !username || e.username === username.trim();
        return !(matchHost && matchPort && matchUser);
      }
    );
    writePreviewList(PREVIEW_HISTORY_KEY, remaining);
    return;
  }
  return invoke<void>("clear_terminal_history", {
    host: host ?? null,
    port: port ?? null,
    username: username ?? null,
  });
}

export async function resetKnownHost(host: string, port: number): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("reset_known_host", { host, port });
}

export async function connectSsh(
  req: ConnectRequest,
  onOutputBytes: (bytes: Uint8Array) => void
): Promise<ConnectResult> {
  if (!isTauriRuntime()) {
    throw new Error(
      "Desktop SSH engine is unavailable in browser preview. Launch the Tauri desktop app with 'npm run tauri dev' to open live SSH sessions."
    );
  }
  const onOutput = new Channel<ArrayBuffer>();
  onOutput.onmessage = (buf) => {
    onOutputBytes(new Uint8Array(buf));
  };
  return invoke<ConnectResult>("connect_ssh", { req, onOutput });
}

export async function sendSshInput(sessionId: string, data: Uint8Array): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("send_ssh_input", data, {
    headers: { "x-session-id": sessionId },
  });
}

export async function resizeSshPty(
  sessionId: string,
  cols: number,
  rows: number
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("resize_ssh_pty", { sessionId, cols, rows });
}

export async function disconnectSsh(sessionId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("disconnect_ssh", { sessionId });
}

export async function sftpListDir(
  sessionId: string,
  path: string | null
): Promise<SftpListResult> {
  if (!isTauriRuntime()) {
    throw new Error("SFTP requires an active desktop SSH session.");
  }
  return invoke<SftpListResult>("sftp_list_dir", { sessionId, path });
}

export async function sftpCreateDir(sessionId: string, path: string): Promise<void> {
  return invoke<void>("sftp_create_dir", { sessionId, path });
}

export async function sftpRemoveEntry(
  sessionId: string,
  path: string,
  isDir: boolean
): Promise<void> {
  return invoke<void>("sftp_remove_entry", { sessionId, path, isDir });
}

export async function sftpRenameEntry(sessionId: string, oldPath: string, newPath: string): Promise<void> {
  return invoke<void>("sftp_rename_entry", { sessionId, oldPath, newPath });
}

export async function sftpLoginAs(sessionId: string, username: string, authType: "password" | "key", password: string | null, privateKeyPath: string | null, passphrase: string | null): Promise<string> {
  return invoke<string>("sftp_login_as", { sessionId, username, authType, password, privateKeyPath, passphrase });
}

export async function sftpDownloadFile(
  sessionId: string,
  remotePath: string,
  localPath: string
): Promise<number> {
  return invoke<number>("sftp_download_file", {
    sessionId,
    remotePath,
    localPath,
  });
}

export async function sftpUploadFile(
  sessionId: string,
  localPath: string,
  remotePath: string
): Promise<number> {
  return invoke<number>("sftp_upload_file", {
    sessionId,
    localPath,
    remotePath,
  });
}

export async function sftpReadTextFile(
  sessionId: string,
  remotePath: string
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("Remote file editing requires an active desktop SSH session.");
  }
  return invoke<string>("sftp_read_text_file", { sessionId, remotePath });
}

export async function sftpWriteTextFile(
  sessionId: string,
  remotePath: string,
  content: string
): Promise<number> {
  if (!isTauriRuntime()) {
    throw new Error("Remote file saving requires an active desktop SSH session.");
  }
  return invoke<number>("sftp_write_text_file", {
    sessionId,
    remotePath,
    content,
  });
}

export async function pickLocalFile(title: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    throw new Error("Native file picker requires the Tauri desktop window. Type the path manually.");
  }
  const selected = await openDialog({
    title,
    multiple: false,
    directory: false,
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickSaveFile(defaultFileName: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    throw new Error("Native save dialog requires the Tauri desktop window.");
  }
  return saveDialog({
    title: "Save remote file",
    defaultPath: defaultFileName,
  });
}

export async function onSshClosed(
  handler: (event: SshClosedEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<SshClosedEvent>("ssh-closed", (e) => handler(e.payload));
}

export type AppUpdateHandle = Update;

export async function checkForAppUpdate(): Promise<AppUpdateHandle | null> {
  if (!isTauriRuntime()) {
    throw new Error(
      "Auto-update is only available in the installed RelaySSH desktop app."
    );
  }
  return checkUpdater();
}

export async function relaunchApp(): Promise<void> {
  if (!isTauriRuntime()) return;
  await relaunch();
}

export async function openVncBridge(
  host: string,
  port: number,
  profileId: string | null
): Promise<VncBridgeInfo> {
  if (!isTauriRuntime()) {
    throw new Error(
      "Desktop VNC engine is unavailable in browser preview. Launch the Tauri desktop app to open live VNC sessions."
    );
  }
  return invoke<VncBridgeInfo>("open_vnc_bridge", {
    host,
    port,
    profileId,
  });
}

export async function closeVncBridge(bridgeId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("close_vnc_bridge", { bridgeId });
}
