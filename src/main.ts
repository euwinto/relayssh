import "@fontsource/archivo/400.css";
import "@fontsource/archivo/500.css";
import "@fontsource/archivo/600.css";
import "@fontsource/archivo/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";

import RFB from "@novnc/novnc";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import {
  checkForAppUpdate,
  clearTerminalHistory,
  closeVncBridge,
  connectSsh,
  deleteProfile,
  deleteSnippet,
  disconnectSsh,
  isTauriRuntime,
  listProfiles,
  listSnippets,
  listTerminalHistory,
  onSshClosed,
  openVncBridge,
  pickLocalFile,
  pickSaveFile,
  recordTerminalHistory,
  relaunchApp,
  resetKnownHost,
  resizeSshPty,
  saveHostSwitchUsers,
  saveProfile,
  saveSnippet,
  sendSshInput,
  sftpCreateDir,
  sftpDownloadFile,
  sftpListDir,
  sftpReadTextFile,
  sftpRemoveEntry,
  sftpRenameEntry,
  sftpLoginAs,
  sftpUploadFile,
  sftpWriteTextFile,
  type AppUpdateHandle,
} from "./api";
import type {
  AuthType,
  CommandSnippet,
  ConnectRequest,
  HostProfile,
  HostProtocol,
  SftpEntry,
  SwitchMethod,
  SwitchUserPreset,
  TerminalHistoryEntry,
} from "./types";

interface SftpEditorState {
  path: string;
  status: "loading" | "ready" | "error";
  content: string;
  savedContent: string;
  saving: boolean;
  error: string | null;
  saveMessage: string | null;
}

interface SftpState {
  status: "idle" | "loading" | "ready" | "error";
  cwd: string;
  entries: SftpEntry[];
  error: string | null;
  busyMessage: string | null;
  editor: SftpEditorState | null;
}

interface SessionState {
  id: string;
  label: string;
  host: string;
  port: number;
  username: string;
  effectiveUser: string;
  profileId: string | null;
  fingerprint: string;
  connected: boolean;
  disconnectReason: string | null;
  mode: "terminal" | "sftp";
  terminal: Terminal;
  fitAddon: FitAddon;
  termWrapper: HTMLDivElement;
  resizeObserver: ResizeObserver;
  lastRequest: ConnectRequest;
  pendingSuPassword: string | null;
  lineBuffer: string;
  lastOutputTail: string;
  findOpen: boolean;
  findQuery: string;
  findMatchIndex: number;
  sftp: SftpState;
}

interface VncSessionState {
  id: string;
  bridgeId: string | null;
  host: string;
  port: number;
  label: string;
  profileId: string | null;
  password: string | null;
  status: "connecting" | "connected" | "disconnected" | "error";
  statusMessage: string | null;
  scaleViewport: boolean;
  viewOnly: boolean;
  viewportEl: HTMLDivElement;
  rfb: RFB | null;
}

type ModalState =
  | null
  | { kind: "profile"; editing: HostProfile | null }
  | { kind: "snippet"; editing: CommandSnippet | null; prefillCommand?: string }
  | { kind: "auth-prompt"; profile: HostProfile; error: string | null; busy: boolean }
  | {
      kind: "host-mismatch";
      expected: string;
      actual: string;
      pendingReq: ConnectRequest;
      busy: boolean;
    }
  | { kind: "new-folder"; sessionId: string; cwd: string; busy: boolean; error: string | null }
  | { kind: "new-file"; sessionId: string; cwd: string; error: string | null }
  | { kind: "discard-editor"; sessionId: string; busy: boolean }
  | { kind: "switch-user"; sessionId: string }
  | {
      kind: "clear-history";
      host: string | null;
      port: number | null;
      username: string | null;
      busy: boolean;
    }
  | { kind: "delete-profile"; profile: HostProfile; busy: boolean }
  | { kind: "delete-snippet"; snippet: CommandSnippet; busy: boolean }
  | { kind: "delete-sftp"; sessionId: string; entry: SftpEntry; busy: boolean }
  | {
      kind: "app-update";
      status: "checking" | "up-to-date" | "available" | "downloading" | "error";
      update: AppUpdateHandle | null;
      downloadedBytes: number;
      totalBytes: number | null;
      error: string | null;
    }
  | {
      kind: "vnc-password";
      sessionId: string;
      error: string | null;
    };

interface AppState {
  profilesStatus: "loading" | "ready" | "error";
  profilesError: string | null;
  profiles: HostProfile[];
  profileFilter: string;
  snippetsStatus: "loading" | "ready" | "error";
  snippetsError: string | null;
  snippets: CommandSnippet[];
  snippetFilter: string;
  historyStatus: "loading" | "ready" | "error";
  historyError: string | null;
  history: TerminalHistoryEntry[];
  historyFilter: string;
  historyUserFilter: string;
  railTab: "hosts" | "commands" | "history";
  sessionDrawerTab: "commands" | "history";
  showSessionSnippets: boolean;
  sessions: Map<string, SessionState>;
  vncSessions: Map<string, VncSessionState>;
  sessionOrder: string[];
  activeView: "connect" | string;
  railCollapsed: boolean;
  mobileDrawerOpen: boolean;
  connecting: boolean;
  connectError: string | null;
  availableUpdate: AppUpdateHandle | null;
  modal: ModalState;
  quickForm: {
    protocol: HostProtocol;
    host: string;
    port: string;
    username: string;
    authType: AuthType;
    password: string;
    privateKeyPath: string;
    passphrase: string;
    saveToHosts: boolean;
    saveSecret: boolean;
    profileName: string;
    profileTag: string;
  };
}

const state: AppState = {
  profilesStatus: "loading",
  profilesError: null,
  profiles: [],
  profileFilter: "",
  snippetsStatus: "loading",
  snippetsError: null,
  snippets: [],
  snippetFilter: "",
  historyStatus: "loading",
  historyError: null,
  history: [],
  historyFilter: "",
  historyUserFilter: "",
  railTab: "hosts",
  sessionDrawerTab: "commands",
  showSessionSnippets: true,
  sessions: new Map(),
  vncSessions: new Map(),
  sessionOrder: [],
  activeView: "connect",
  railCollapsed: false,
  mobileDrawerOpen: false,
  connecting: false,
  connectError: null,
  availableUpdate: null,
  modal: null,
  quickForm: {
    protocol: "ssh",
    host: "",
    port: "22",
    username: "",
    authType: "password",
    password: "",
    privateKeyPath: "",
    passphrase: "",
    saveToHosts: false,
    saveSecret: false,
    profileName: "",
    profileTag: "",
  },
};

const appRoot = document.getElementById("app") as HTMLDivElement;
const liveAnnouncer = document.createElement("div");
liveAnnouncer.className = "sr-only";
liveAnnouncer.setAttribute("aria-live", "polite");
liveAnnouncer.setAttribute("aria-atomic", "true");
document.body.appendChild(liveAnnouncer);

let lastTriggerElement: HTMLElement | null = null;
let releaseFocusTrap: (() => void) | null = null;

function announce(message: string): void {
  liveAnnouncer.textContent = "";
  requestAnimationFrame(() => {
    liveAnnouncer.textContent = message;
  });
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgIcon(pathD: string, size = 16): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "square");
  svg.setAttribute("stroke-linejoin", "miter");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", pathD);
  svg.appendChild(path);
  return svg;
}

function wrapPasswordInput(
  input: HTMLInputElement,
  fieldLabel = "password"
): HTMLElement {
  const wrap = el("div", "password-field-wrap");
  const toggleBtn = el("button", "btn btn-secondary btn-sm password-toggle-btn");
  toggleBtn.type = "button";

  const renderToggle = () => {
    const visible = input.type === "text";
    toggleBtn.replaceChildren();
    toggleBtn.setAttribute("aria-pressed", String(visible));
    toggleBtn.setAttribute(
      "aria-label",
      visible ? `Hide ${fieldLabel}` : `Show ${fieldLabel}`
    );
    const iconPath = visible
      ? "M17.94 17.94A10.94 10.94 0 0 1 12 20C7 20 2.73 16.89 1 12c.73-2.06 1.98-3.88 3.6-5.28M9.9 4.24A10.94 10.94 0 0 1 12 4c5 0 9.27 3.11 11 8a11.05 11.05 0 0 1-2.16 3.19M1 1l22 22"
      : "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z";
    toggleBtn.appendChild(svgIcon(iconPath, 14));
    toggleBtn.appendChild(el("span", undefined, visible ? "Hide" : "Show"));
  };

  renderToggle();
  toggleBtn.addEventListener("click", () => {
    input.type = input.type === "password" ? "text" : "password";
    renderToggle();
    input.focus();
  });

  wrap.appendChild(input);
  wrap.appendChild(toggleBtn);
  return wrap;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${idx === 0 ? value : value.toFixed(1)} ${units[idx]}`;
}

function formatTimestamp(unixSecs: number | null): string {
  if (!unixSecs) return "N/A";
  const date = new Date(unixSecs * 1000);
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parentPosixPath(cwd: string): string {
  if (!cwd || cwd === "/") return "/";
  const trimmed = cwd.replace(/\/+$/, "");
  const idx = trimmed.lastIndexOf("/");
  if (idx <= 0) return "/";
  return trimmed.slice(0, idx);
}

function joinPosixPath(base: string, name: string): string {
  if (!base || base === "/") return `/${name.replace(/^\/+/, "")}`;
  return `${base.replace(/\/+$/, "")}/${name.replace(/^\/+/, "")}`;
}

function parseErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "Unexpected error occurred.";
}

function parseHostMismatch(
  message: string
): { expected: string; actual: string } | null {
  if (!message.startsWith("HOST_KEY_MISMATCH|")) return null;
  const parts = message.split("|");
  const expected = parts[1]?.replace(/^expected=/, "") ?? "unknown";
  const actual = parts[2]?.replace(/^actual=/, "") ?? "unknown";
  return { expected, actual };
}

function trapFocus(container: HTMLElement, onEscape: () => void): () => void {
  const selector =
    'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
  const focusables = Array.from(
    container.querySelectorAll<HTMLElement>(selector)
  );
  if (focusables.length > 0) {
    focusables[0].focus();
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      onEscape();
      return;
    }
    if (e.key !== "Tab" || focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  container.addEventListener("keydown", onKeydown);
  return () => container.removeEventListener("keydown", onKeydown);
}

function openModal(modal: ModalState, trigger?: HTMLElement | null): void {
  lastTriggerElement = trigger ?? (document.activeElement as HTMLElement | null);
  state.modal = modal;
  render();
}

function closeModal(): void {
  if (releaseFocusTrap) {
    releaseFocusTrap();
    releaseFocusTrap = null;
  }
  state.modal = null;
  render();
  if (lastTriggerElement && document.contains(lastTriggerElement)) {
    lastTriggerElement.focus();
  }
  lastTriggerElement = null;
}

async function loadSavedProfiles(): Promise<void> {
  state.profilesStatus = "loading";
  state.profilesError = null;
  render();
  try {
    state.profiles = await listProfiles();
    state.profilesStatus = "ready";
  } catch (err) {
    state.profilesStatus = "error";
    state.profilesError = parseErrorMessage(err);
  }
  render();
}

async function loadSavedSnippets(): Promise<void> {
  state.snippetsStatus = "loading";
  state.snippetsError = null;
  render();
  try {
    state.snippets = await listSnippets();
    state.snippetsStatus = "ready";
  } catch (err) {
    state.snippetsStatus = "error";
    state.snippetsError = parseErrorMessage(err);
  }
  render();
}

async function loadTerminalHistory(): Promise<void> {
  state.historyStatus = "loading";
  state.historyError = null;
  render();
  try {
    state.history = await listTerminalHistory(null, null, null);
    state.historyStatus = "ready";
  } catch (err) {
    state.historyStatus = "error";
    state.historyError = parseErrorMessage(err);
  }
  render();
}

function looksLikePasswordPrompt(tail: string): boolean {
  return /(?:password|passphrase|pin|verification code)\s*:\s*$/i.test(
    tail.trimEnd()
  );
}

async function recordSessionCommand(
  session: SessionState,
  rawCommand: string
): Promise<void> {
  const cmd = rawCommand.trim();
  if (!cmd) return;
  try {
    const saved = await recordTerminalHistory(
      session.host,
      session.port,
      session.effectiveUser,
      cmd
    );
    const top = state.history[0];
    if (top && top.id === saved.id) {
      state.history[0] = saved;
    } else {
      state.history = [saved, ...state.history].slice(0, 2000);
    }
    state.historyStatus = "ready";
    renderHistoryListsOnly();
  } catch {
    // Do not interrupt interactive shell if history persistence fails
  }
}

function captureTypedCommandForHistory(
  session: SessionState,
  data: string
): void {
  let i = 0;
  while (i < data.length) {
    const ch = data[i];
    if (ch === "\x1b") {
      // Skip ANSI escape sequences (arrows, function keys, etc.)
      if (data[i + 1] === "[" || data[i + 1] === "O") {
        i += 2;
        while (i < data.length && !/[A-Za-z~]/.test(data[i])) {
          i += 1;
        }
        i += 1;
      } else {
        i += 2;
      }
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      const candidate = session.lineBuffer;
      session.lineBuffer = "";
      if (
        session.pendingSuPassword === null &&
        !looksLikePasswordPrompt(session.lastOutputTail)
      ) {
        void recordSessionCommand(session, candidate);
      }
      i += 1;
      continue;
    }
    if (ch === "\x7f" || ch === "\b") {
      session.lineBuffer = session.lineBuffer.slice(0, -1);
      i += 1;
      continue;
    }
    if (ch === "\x03" || ch === "\x15") {
      // Ctrl+C or Ctrl+U clears the pending input line
      session.lineBuffer = "";
      i += 1;
      continue;
    }
    if (ch.charCodeAt(0) >= 32) {
      session.lineBuffer += ch;
    }
    i += 1;
  }
}

function collectTerminalMatches(
  session: SessionState,
  query: string
): Array<{ row: number; col: number }> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const buf = session.terminal.buffer.active;
  const matches: Array<{ row: number; col: number }> = [];
  for (let row = 0; row < buf.length; row++) {
    const line = buf.getLine(row);
    if (!line) continue;
    const text = line.translateToString(true).toLowerCase();
    let idx = text.indexOf(q);
    while (idx !== -1) {
      matches.push({ row, col: idx });
      idx = text.indexOf(q, idx + Math.max(1, q.length));
    }
  }
  return matches;
}

function jumpToTerminalMatch(
  session: SessionState,
  direction: 1 | -1 | 0
): { total: number; current: number } {
  const matches = collectTerminalMatches(session, session.findQuery);
  if (matches.length === 0) {
    session.findMatchIndex = -1;
    session.terminal.clearSelection();
    return { total: 0, current: 0 };
  }
  if (direction === 0 || session.findMatchIndex < 0) {
    session.findMatchIndex = matches.length - 1;
  } else {
    session.findMatchIndex =
      (session.findMatchIndex + direction + matches.length) % matches.length;
  }
  const hit = matches[session.findMatchIndex];
  session.terminal.scrollToLine(Math.max(0, hit.row - 3));
  session.terminal.select(hit.col, hit.row, session.findQuery.trim().length);
  return { total: matches.length, current: session.findMatchIndex + 1 };
}

const STARTER_SNIPPETS: Array<{
  label: string;
  command: string;
  auto_enter: boolean;
  category: string;
}> = [
  { label: "Disk Usage", command: "df -h", auto_enter: true, category: "System" },
  { label: "Memory Usage", command: "free -m", auto_enter: true, category: "System" },
  { label: "Listening Ports", command: "ss -tulpn", auto_enter: true, category: "Network" },
  { label: "Docker Containers", command: "docker ps", auto_enter: true, category: "Docker" },
  { label: "Recent Logs", command: "journalctl -n 50 --no-pager", auto_enter: true, category: "Logs" },
];

async function loadStarterSnippets(): Promise<void> {
  try {
    for (const item of STARTER_SNIPPETS) {
      await saveSnippet(item);
    }
    await loadSavedSnippets();
    announce("Loaded starter SSH commands.");
  } catch (err) {
    state.snippetsStatus = "error";
    state.snippetsError = parseErrorMessage(err);
    render();
  }
}

const sharedTextEncoder = new TextEncoder();
const sharedTextDecoder = new TextDecoder();

function handleSessionOutput(session: SessionState, bytes: Uint8Array): void {
  session.terminal.write(bytes);

  const tailSlice = bytes.length > 160 ? bytes.subarray(bytes.length - 160) : bytes;
  const textChunk = sharedTextDecoder.decode(tailSlice);
  session.lastOutputTail = (session.lastOutputTail + textChunk).slice(-160);

  if (
    session.pendingSuPassword !== null &&
    /password\s*:/i.test(session.lastOutputTail)
  ) {
    const pw = session.pendingSuPassword;
    session.pendingSuPassword = null;
    void sendSshInput(session.id, sharedTextEncoder.encode(`${pw}\r`));
  }
}

async function runSnippetInSession(
  session: SessionState,
  snippet: CommandSnippet
): Promise<void> {
  if (!session.connected) return;
  const payload = snippet.auto_enter ? `${snippet.command}\r` : snippet.command;
  await sendSshInput(session.id, sharedTextEncoder.encode(payload));
  if (snippet.auto_enter) {
    void recordSessionCommand(session, snippet.command);
  } else {
    session.lineBuffer = snippet.command;
  }
  session.terminal.focus();
  announce(
    snippet.auto_enter
      ? `Executed command ${snippet.label}`
      : `Inserted command ${snippet.label}`
  );
}

function getSessionProfile(session: SessionState): HostProfile | null {
  if (session.profileId) {
    const byId = state.profiles.find((p) => p.id === session.profileId);
    if (byId) return byId;
  }
  return (
    state.profiles.find(
      (p) => p.host === session.host && p.port === session.port
    ) ?? null
  );
}

function shellEscapeSingleQuotes(value: string): string {
  return value.replace(/'/g, "'\\''");
}

async function executeSwitchUser(
  session: SessionState,
  preset: {
    label: string;
    target_user: string;
    method: SwitchMethod;
    saved_password: string | null;
  },
  trigger?: HTMLElement | null
): Promise<void> {
  const target = preset.target_user.trim() || "root";

  if (preset.method === "ssh_tab") {
    const tempProfile: HostProfile = {
      id: session.profileId ?? "",
      name: `${preset.label} (${target})`,
      host: session.host,
      port: session.port,
      username: target,
      auth_type: preset.saved_password ? "password" : session.lastRequest.auth_type,
      private_key_path: preset.saved_password
        ? null
        : session.lastRequest.private_key_path,
      tag: null,
      saved_secret: preset.saved_password,
      switch_users: [],
      last_connected_at: null,
    };
    if (preset.saved_password) {
      await openSshSession(
        {
          host: session.host,
          port: session.port,
          username: target,
          auth_type: "password",
          password: preset.saved_password,
          private_key_path: null,
          passphrase: null,
          cols: 100,
          rows: 30,
          profile_id: session.profileId,
        },
        "quick"
      );
    } else {
      openModal(
        { kind: "auth-prompt", profile: tempProfile, error: null, busy: false },
        trigger
      );
    }
    return;
  }

  if (!session.connected) return;
  const escapedTarget = shellEscapeSingleQuotes(target);

  if (preset.method === "sudo") {
    if (preset.saved_password) {
      const escapedPw = shellEscapeSingleQuotes(preset.saved_password);
      const cmd = ` printf '%s\\n' '${escapedPw}' | sudo -S -v && sudo -iu '${escapedTarget}'\r`;
      await sendSshInput(session.id, sharedTextEncoder.encode(cmd));
    } else {
      const cmd = `sudo -iu '${escapedTarget}'\r`;
      await sendSshInput(session.id, sharedTextEncoder.encode(cmd));
    }
  } else {
    if (preset.saved_password) {
      session.pendingSuPassword = preset.saved_password;
      setTimeout(() => {
        if (session.pendingSuPassword === preset.saved_password) {
          session.pendingSuPassword = null;
        }
      }, 6000);
    }
    const cmd = `su - '${escapedTarget}'\r`;
    await sendSshInput(session.id, sharedTextEncoder.encode(cmd));
  }

  session.effectiveUser = target;
  session.terminal.focus();
  announce(`Switching user to ${target}`);
  render();
}

async function openRemoteFileEditor(
  session: SessionState,
  remotePath: string,
  isNewFile: boolean
): Promise<void> {
  if (isNewFile) {
    session.sftp.editor = {
      path: remotePath,
      status: "ready",
      content: "",
      savedContent: "",
      saving: false,
      error: null,
      saveMessage: "New file (not saved to server yet).",
    };
    render();
    return;
  }

  session.sftp.editor = {
    path: remotePath,
    status: "loading",
    content: "",
    savedContent: "",
    saving: false,
    error: null,
    saveMessage: null,
  };
  render();

  try {
    const content = await sftpReadTextFile(session.id, remotePath);
    if (session.sftp.editor && session.sftp.editor.path === remotePath) {
      session.sftp.editor.status = "ready";
      session.sftp.editor.content = content;
      session.sftp.editor.savedContent = content;
    }
  } catch (err) {
    if (session.sftp.editor && session.sftp.editor.path === remotePath) {
      session.sftp.editor.status = "error";
      session.sftp.editor.error = parseErrorMessage(err);
    }
  }
  render();
}

async function saveRemoteFileEditor(session: SessionState): Promise<boolean> {
  const editor = session.sftp.editor;
  if (!editor || editor.status !== "ready" || editor.saving) return false;

  editor.saving = true;
  editor.error = null;
  editor.saveMessage = null;
  render();

  try {
    const bytes = await sftpWriteTextFile(
      session.id,
      editor.path,
      editor.content
    );
    editor.saving = false;
    editor.savedContent = editor.content;
    editor.saveMessage = `Saved ${formatBytes(bytes)} to server.`;
    announce(`Saved ${editor.path}`);
    render();
    return true;
  } catch (err) {
    editor.saving = false;
    editor.error = parseErrorMessage(err);
    render();
    return false;
  }
}

async function connectSavedProfile(
  profile: HostProfile,
  trigger: HTMLElement
): Promise<void> {
  if ((profile.protocol ?? "ssh") === "vnc") {
    await openVncSession({
      host: profile.host,
      port: profile.port,
      password: profile.saved_secret ?? null,
      profileId: profile.id,
      label: profile.name || `VNC ${profile.host}:${profile.port}`,
    });
    return;
  }

  if (profile.saved_secret) {
    state.connecting = true;
    state.connectError = null;
    render();
    const ok = await openSshSession(
      {
        host: profile.host,
        port: profile.port,
        username: profile.username,
        auth_type: profile.auth_type,
        password: profile.auth_type === "password" ? profile.saved_secret : null,
        private_key_path:
          profile.auth_type === "key" ? profile.private_key_path : null,
        passphrase: profile.auth_type === "key" ? profile.saved_secret : null,
        cols: 100,
        rows: 30,
        profile_id: profile.id,
      },
      "quick"
    );
    if (!ok && state.connectError && !state.modal) {
      const errMsg = state.connectError;
      state.connectError = null;
      openModal(
        { kind: "auth-prompt", profile, error: errMsg, busy: false },
        trigger
      );
    }
    return;
  }

  openModal(
    { kind: "auth-prompt", profile, error: null, busy: false },
    trigger
  );
}

function createTerminalSession(
  sessionId: string,
  req: ConnectRequest,
  fingerprint: string
): SessionState {
  const termWrapper = el("div", "terminal-host");
  const terminal = new Terminal({
    cursorBlink: true,
    fontFamily: '"IBM Plex Mono", "Cascadia Mono", Consolas, monospace',
    fontSize: 13,
    lineHeight: 1.35,
    scrollback: 2500,
    smoothScrollDuration: 0,
    theme: {
      background: "#0A0C0E",
      foreground: "#F3F4F6",
      cursor: "#FF7A3D",
      cursorAccent: "#0E1013",
      selectionBackground: "rgba(255, 122, 61, 0.28)",
      black: "#15181D",
      brightBlack: "#667182",
      red: "#FF6B6B",
      brightRed: "#FF8787",
      green: "#2DD486",
      brightGreen: "#5FE3A5",
      yellow: "#F4BF4F",
      brightYellow: "#FFD166",
      blue: "#63A4FF",
      brightBlue: "#8ABBFF",
      magenta: "#D68FFF",
      brightMagenta: "#E3B0FF",
      cyan: "#4CD4CB",
      brightCyan: "#7AE5DE",
      white: "#D4DAE3",
      brightWhite: "#FFFFFF",
    },
  });

  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);

  terminal.onData((data) => {
    const active = state.sessions.get(sessionId);
    if (!active || !active.connected) return;
    void sendSshInput(sessionId, sharedTextEncoder.encode(data)).catch((err) => {
      console.error("Failed sending SSH input:", err);
    });
    captureTypedCommandForHistory(active, data);
  });

  terminal.onResize(({ cols, rows }) => {
    const active = state.sessions.get(sessionId);
    if (!active || !active.connected) return;
    void resizeSshPty(sessionId, cols, rows);
  });

  let fitScheduled = false;
  const resizeObserver = new ResizeObserver(() => {
    if (fitScheduled) return;
    fitScheduled = true;
    requestAnimationFrame(() => {
      fitScheduled = false;
      if (
        state.activeView === sessionId &&
        state.sessions.get(sessionId)?.mode === "terminal" &&
        termWrapper.clientWidth > 0 &&
        termWrapper.clientHeight > 0
      ) {
        fitAddon.fit();
      }
    });
  });

  const session: SessionState = {
    id: sessionId,
    label: `${req.username}@${req.host}`,
    host: req.host,
    port: req.port,
    username: req.username,
    effectiveUser: req.username,
    profileId: req.profile_id,
    fingerprint,
    connected: true,
    disconnectReason: null,
    mode: "terminal",
    terminal,
    fitAddon,
    termWrapper,
    resizeObserver,
    lastRequest: req,
    pendingSuPassword: null,
    lineBuffer: "",
    lastOutputTail: "",
    findOpen: false,
    findQuery: "",
    findMatchIndex: -1,
    sftp: {
      status: "idle",
      cwd: "",
      entries: [],
      error: null,
      busyMessage: null,
      editor: null,
    },
  };

  return session;
}

async function openSshSession(
  req: ConnectRequest,
  source: "quick" | "profile"
): Promise<boolean> {
  if (source === "quick") {
    state.connecting = true;
    state.connectError = null;
    render();
  }

  try {
    const earlyOutputQueue: Uint8Array[] = [];
    let createdSession: SessionState | null = null;
    const result = await connectSsh(req, (bytes) => {
      if (createdSession) {
        handleSessionOutput(createdSession, bytes);
      } else {
        earlyOutputQueue.push(bytes);
      }
    });
    const session = createTerminalSession(
      result.session_id,
      req,
      result.fingerprint
    );
    createdSession = session;
    state.sessions.set(session.id, session);
    state.sessionOrder.push(session.id);
    for (const chunk of earlyOutputQueue) {
      handleSessionOutput(session, chunk);
    }
    earlyOutputQueue.length = 0;
    state.activeView = session.id;
    state.mobileDrawerOpen = false;

    if (source === "quick") {
      state.connecting = false;
      state.connectError = null;
      state.quickForm.password = "";
      state.quickForm.passphrase = "";
    }

    announce(`Connected to ${session.label}`);
    void loadSavedProfiles();
    render();

    requestAnimationFrame(() => {
      if (!session.termWrapper.hasChildNodes()) {
        session.terminal.open(session.termWrapper);
        session.resizeObserver.observe(session.termWrapper);
      }
      session.fitAddon.fit();
      session.terminal.focus();
      void resizeSshPty(
        session.id,
        session.terminal.cols,
        session.terminal.rows
      );
    });

    return true;
  } catch (err) {
    const message = parseErrorMessage(err);
    const mismatch = parseHostMismatch(message);
    if (mismatch) {
      if (source === "quick") state.connecting = false;
      openModal({
        kind: "host-mismatch",
        expected: mismatch.expected,
        actual: mismatch.actual,
        pendingReq: req,
        busy: false,
      });
      return false;
    }

    if (source === "quick") {
      state.connecting = false;
      state.connectError = message;
      render();
    } else if (state.modal?.kind === "auth-prompt") {
      state.modal.busy = false;
      state.modal.error = message;
      render();
    }
    return false;
  }
}

async function attachVncRfb(
  session: VncSessionState,
  wsUrl: string
): Promise<void> {
  if (session.rfb) {
    try {
      session.rfb.disconnect();
    } catch {
      // ignore disconnect errors
    }
    session.rfb = null;
  }
  session.viewportEl.replaceChildren();
  const rfb = new RFB(session.viewportEl, wsUrl, {
    credentials: session.password ? { password: session.password } : undefined,
  });
  rfb.scaleViewport = session.scaleViewport;
  rfb.viewOnly = session.viewOnly;
  rfb.background = "#0A0C0E";
  rfb.focusOnClick = true;

  rfb.addEventListener("connect", () => {
    session.status = "connected";
    session.statusMessage = null;
    announce(`Connected to VNC desktop ${session.label}`);
    render();
    requestAnimationFrame(() => rfb.focus());
  });

  rfb.addEventListener("disconnect", (ev) => {
    const detail = (ev as CustomEvent<{ clean?: boolean }>).detail;
    const bridgeId = session.bridgeId;
    session.bridgeId = null;
    session.rfb = null;
    if (bridgeId) {
      void closeVncBridge(bridgeId);
    }
    if (session.status !== "error") {
      session.status = "disconnected";
      session.statusMessage = detail?.clean
        ? "Remote desktop session closed."
        : "Remote desktop connection lost.";
    }
    render();
  });

  rfb.addEventListener("credentialsrequired", () => {
    openModal({ kind: "vnc-password", sessionId: session.id, error: null });
  });

  rfb.addEventListener("securityfailure", (ev) => {
    const detail = (ev as CustomEvent<{ reason?: string }>).detail;
    session.status = "error";
    session.statusMessage = detail?.reason || "VNC authentication failed.";
    render();
  });

  session.rfb = rfb;
}

async function openVncSession(opts: {
  host: string;
  port: number;
  password: string | null;
  profileId: string | null;
  label: string;
}): Promise<boolean> {
  state.connecting = true;
  state.connectError = null;
  render();

  try {
    const bridge = await openVncBridge(opts.host, opts.port, opts.profileId);
    const id = `vnc:${bridge.bridge_id}`;
    const session: VncSessionState = {
      id,
      bridgeId: bridge.bridge_id,
      host: bridge.host,
      port: bridge.port,
      label: opts.label,
      profileId: opts.profileId,
      password: opts.password,
      status: "connecting",
      statusMessage: "Handshaking with VNC server...",
      scaleViewport: true,
      viewOnly: false,
      viewportEl: el("div", "vnc-viewport"),
      rfb: null,
    };

    state.vncSessions.set(id, session);
    state.sessionOrder.push(id);
    state.activeView = id;
    state.mobileDrawerOpen = false;
    state.connecting = false;
    state.connectError = null;
    state.quickForm.password = "";

    void loadSavedProfiles();
    render();
    await attachVncRfb(session, bridge.ws_url);
    return true;
  } catch (err) {
    state.connecting = false;
    state.connectError = parseErrorMessage(err);
    state.activeView = "connect";
    render();
    return false;
  }
}

async function reconnectVncSession(session: VncSessionState): Promise<void> {
  if (session.bridgeId) {
    void closeVncBridge(session.bridgeId);
    session.bridgeId = null;
  }
  session.status = "connecting";
  session.statusMessage = "Reconnecting to VNC server...";
  render();

  try {
    const bridge = await openVncBridge(
      session.host,
      session.port,
      session.profileId
    );
    session.bridgeId = bridge.bridge_id;
    await attachVncRfb(session, bridge.ws_url);
  } catch (err) {
    session.status = "error";
    session.statusMessage = parseErrorMessage(err);
    render();
  }
}

async function closeSessionTab(sessionId: string): Promise<void> {
  const vncSession = state.vncSessions.get(sessionId);
  if (vncSession) {
    if (vncSession.rfb) {
      try {
        vncSession.rfb.disconnect();
      } catch {
        // ignore
      }
      vncSession.rfb = null;
    }
    if (vncSession.bridgeId) {
      void closeVncBridge(vncSession.bridgeId);
    }
    state.vncSessions.delete(sessionId);
    state.sessionOrder = state.sessionOrder.filter((id) => id !== sessionId);
    if (state.activeView === sessionId) {
      state.activeView =
        state.sessionOrder[state.sessionOrder.length - 1] ?? "connect";
    }
    announce(`Closed VNC session ${vncSession.label}`);
    render();
    return;
  }

  const session = state.sessions.get(sessionId);
  if (!session) return;

  if (session.connected) {
    try {
      await disconnectSsh(sessionId);
    } catch {
      // Best-effort disconnect on tab close
    }
  }

  session.resizeObserver.disconnect();
  session.terminal.dispose();
  state.sessions.delete(sessionId);
  state.sessionOrder = state.sessionOrder.filter((id) => id !== sessionId);

  if (state.activeView === sessionId) {
    state.activeView =
      state.sessionOrder[state.sessionOrder.length - 1] ?? "connect";
  }
  announce(`Closed session ${session.label}`);
  render();
}

async function refreshSftpDir(
  session: SessionState,
  targetPath: string | null
): Promise<void> {
  session.sftp.status = "loading";
  session.sftp.error = null;
  render();

  try {
    const listing = await sftpListDir(session.id, targetPath);
    session.sftp.cwd = listing.cwd;
    session.sftp.entries = listing.entries;
    session.sftp.status = "ready";
  } catch (err) {
    session.sftp.status = "error";
    session.sftp.error = parseErrorMessage(err);
  }
  render();
}

function buildHeader(): HTMLElement {
  const header = el("header", "studio-header");

  const mobileMenuBtn = el("button", "btn btn-secondary btn-sm");
  mobileMenuBtn.type = "button";
  mobileMenuBtn.setAttribute(
    "aria-label",
    state.railCollapsed ? "Show saved hosts panel" : "Hide saved hosts panel"
  );
  mobileMenuBtn.setAttribute(
    "aria-expanded",
    String(
      window.innerWidth <= 860 ? state.mobileDrawerOpen : !state.railCollapsed
    )
  );
  mobileMenuBtn.appendChild(svgIcon("M3 6h18M3 12h18M3 18h18", 16));
  const menuText = el("span", undefined, "Hosts");
  mobileMenuBtn.appendChild(menuText);
  mobileMenuBtn.addEventListener("click", () => {
    if (window.innerWidth <= 860) {
      state.mobileDrawerOpen = !state.mobileDrawerOpen;
    } else {
      state.railCollapsed = !state.railCollapsed;
    }
    render();
    requestAnimationFrame(() => {
      const current = state.sessions.get(state.activeView);
      if (current && current.mode === "terminal") {
        current.fitAddon.fit();
      }
    });
  });
  header.appendChild(mobileMenuBtn);

  const lockup = el("div", "brand-lockup");
  lockup.appendChild(el("span", "brand-mark"));
  const title = el("h1", "brand-title", "RelaySSH");
  lockup.appendChild(title);
  header.appendChild(lockup);

  const tablist = el("div", "session-tabs");
  tablist.setAttribute("role", "tablist");
  tablist.setAttribute("aria-label", "Open workspaces");

  const connectWrap = el(
    "div",
    `session-tab-wrap ${state.activeView === "connect" ? "is-active" : ""}`
  );
  const connectTab = el("button", "session-tab-btn", "Quick Connect");
  connectTab.type = "button";
  connectTab.setAttribute("role", "tab");
  connectTab.setAttribute("aria-selected", String(state.activeView === "connect"));
  connectTab.tabIndex = state.activeView === "connect" ? 0 : -1;
  connectTab.addEventListener("click", () => {
    state.activeView = "connect";
    render();
  });
  connectWrap.appendChild(connectTab);
  tablist.appendChild(connectWrap);

  for (const sid of state.sessionOrder) {
    const session = state.sessions.get(sid);
    const vncSession = state.vncSessions.get(sid);
    if (!session && !vncSession) continue;
    const isActive = state.activeView === sid;

    const wrap = el("div", `session-tab-wrap ${isActive ? "is-active" : ""}`);
    const tabBtn = el("button", "session-tab-btn");
    tabBtn.type = "button";
    tabBtn.setAttribute("role", "tab");
    tabBtn.setAttribute("aria-selected", String(isActive));
    tabBtn.tabIndex = isActive ? 0 : -1;

    const isConnected = session
      ? session.connected
      : vncSession?.status === "connected";
    const labelText = session ? session.label : vncSession!.label;

    const dot = el(
      "span",
      `status-dot ${isConnected ? "is-ok" : "is-err"}`
    );
    tabBtn.appendChild(dot);
    if (vncSession) {
      tabBtn.appendChild(el("span", "protocol-pill", "VNC"));
    }
    tabBtn.appendChild(el("span", undefined, labelText));
    tabBtn.addEventListener("click", () => {
      state.activeView = sid;
      render();
      if (session && session.mode === "terminal") {
        requestAnimationFrame(() => {
          session.fitAddon.fit();
          session.terminal.focus();
        });
      } else if (vncSession?.rfb) {
        requestAnimationFrame(() => vncSession.rfb?.focus());
      }
    });

    const closeBtn = el("button", "session-tab-close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", `Close session ${labelText}`);
    closeBtn.appendChild(svgIcon("M18 6L6 18M6 6l12 12", 14));
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void closeSessionTab(sid);
    });

    wrap.appendChild(tabBtn);
    wrap.appendChild(closeBtn);
    tablist.appendChild(wrap);
  }

  tablist.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const tabs = Array.from(
      tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    );
    const idx = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (idx === -1) return;
    e.preventDefault();
    const nextIdx =
      e.key === "ArrowRight"
        ? (idx + 1) % tabs.length
        : (idx - 1 + tabs.length) % tabs.length;
    tabs[nextIdx].focus();
    tabs[nextIdx].click();
  });

  header.appendChild(tablist);

  const actions = el("div", "header-actions");
  const updateBtn = el("button", "btn btn-secondary btn-sm update-btn");
  updateBtn.type = "button";
  updateBtn.setAttribute(
    "aria-label",
    state.availableUpdate
      ? `Update available: version ${state.availableUpdate.version}`
      : "Check for updates"
  );
  if (state.availableUpdate) {
    updateBtn.appendChild(el("span", "update-badge-dot"));
  }
  updateBtn.appendChild(
    el(
      "span",
      undefined,
      state.availableUpdate ? `v${state.availableUpdate.version}` : "Updates"
    )
  );
  updateBtn.addEventListener("click", (e) => {
    void openUpdateModal(e.currentTarget as HTMLElement);
  });
  actions.appendChild(updateBtn);

  const newHostBtn = el("button", "btn btn-secondary btn-sm", "New Host");
  newHostBtn.type = "button";
  newHostBtn.addEventListener("click", (e) => {
    openModal(
      { kind: "profile", editing: null },
      e.currentTarget as HTMLElement
    );
  });
  actions.appendChild(newHostBtn);
  header.appendChild(actions);

  return header;
}

function buildHostRail(): HTMLElement {
  const rail = el("aside", "host-rail");
  rail.setAttribute("aria-label", "Saved SSH hosts and commands");

  const top = el("div", "rail-top");
  const railSwitch = el("div", "segmented-control");
  const hostsTabBtn = el("button", "segmented-btn", "Hosts");
  hostsTabBtn.type = "button";
  hostsTabBtn.setAttribute("aria-pressed", String(state.railTab === "hosts"));
  hostsTabBtn.addEventListener("click", () => {
    state.railTab = "hosts";
    render();
  });

  const cmdsTabBtn = el("button", "segmented-btn", "Commands");
  cmdsTabBtn.type = "button";
  cmdsTabBtn.setAttribute("aria-pressed", String(state.railTab === "commands"));
  cmdsTabBtn.addEventListener("click", () => {
    state.railTab = "commands";
    render();
  });

  const histTabBtn = el("button", "segmented-btn", "History");
  histTabBtn.type = "button";
  histTabBtn.setAttribute("aria-pressed", String(state.railTab === "history"));
  histTabBtn.addEventListener("click", () => {
    state.railTab = "history";
    render();
  });

  railSwitch.appendChild(hostsTabBtn);
  railSwitch.appendChild(cmdsTabBtn);
  railSwitch.appendChild(histTabBtn);
  top.appendChild(railSwitch);

  const headingRow = el("div", "rail-heading-row");
  if (state.railTab === "hosts") {
    headingRow.appendChild(el("h2", "rail-heading", "Saved Hosts"));
    const addBtn = el("button", "btn btn-primary btn-sm", "Add");
    addBtn.type = "button";
    addBtn.setAttribute("aria-label", "Add new SSH host profile");
    addBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "profile", editing: null },
        e.currentTarget as HTMLElement
      );
    });
    headingRow.appendChild(addBtn);
    top.appendChild(headingRow);

    const filterWrap = el("div", "field-group");
    const filterLabel = el("label", "sr-only", "Filter saved hosts");
    filterLabel.htmlFor = "host-filter-input";
    const filterInput = el("input", "input");
    filterInput.id = "host-filter-input";
    filterInput.type = "search";
    filterInput.placeholder = "Filter by name, host, or tag...";
    filterInput.value = state.profileFilter;
    filterInput.addEventListener("input", () => {
      state.profileFilter = filterInput.value;
      renderHostListOnly();
    });
    filterWrap.appendChild(filterLabel);
    filterWrap.appendChild(filterInput);
    top.appendChild(filterWrap);
    rail.appendChild(top);

    const listWrap = el("div", "host-list-wrap");
    listWrap.id = "host-list-wrap";
    populateHostList(listWrap);
    rail.appendChild(listWrap);
  } else if (state.railTab === "commands") {
    headingRow.appendChild(el("h2", "rail-heading", "Quick Commands"));
    const addCmdBtn = el("button", "btn btn-primary btn-sm", "Add");
    addCmdBtn.type = "button";
    addCmdBtn.setAttribute("aria-label", "Add new quick command");
    addCmdBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "snippet", editing: null },
        e.currentTarget as HTMLElement
      );
    });
    headingRow.appendChild(addCmdBtn);
    top.appendChild(headingRow);

    const filterWrap = el("div", "field-group");
    const filterLabel = el("label", "sr-only", "Filter saved commands");
    filterLabel.htmlFor = "rail-snippet-filter";
    const filterInput = el("input", "input");
    filterInput.id = "rail-snippet-filter";
    filterInput.type = "search";
    filterInput.placeholder = "Filter commands...";
    filterInput.value = state.snippetFilter;
    filterInput.addEventListener("input", () => {
      state.snippetFilter = filterInput.value;
      renderSnippetListsOnly();
    });
    filterWrap.appendChild(filterLabel);
    filterWrap.appendChild(filterInput);
    top.appendChild(filterWrap);
    rail.appendChild(top);

    const listWrap = el("div", "snippet-list-wrap");
    listWrap.id = "rail-snippet-list";
    populateSnippetList(listWrap, null);
    rail.appendChild(listWrap);
  } else {
    headingRow.appendChild(el("h2", "rail-heading", "Terminal History"));
    const clrBtn = el("button", "btn btn-danger btn-sm", "Clear");
    clrBtn.type = "button";
    clrBtn.disabled = state.history.length === 0;
    clrBtn.addEventListener("click", (e) => {
      openModal(
        {
          kind: "clear-history",
          host: null,
          port: null,
          username: state.historyUserFilter || null,
          busy: false,
        },
        e.currentTarget as HTMLElement
      );
    });
    headingRow.appendChild(clrBtn);
    top.appendChild(headingRow);

    appendHistoryFilterControls(top, null, "rail");
    rail.appendChild(top);

    const listWrap = el("div", "snippet-list-wrap");
    listWrap.id = "rail-history-list";
    populateHistoryList(listWrap, null);
    rail.appendChild(listWrap);
  }

  return rail;
}

function populateHostList(container: HTMLElement): void {
  container.replaceChildren();

  if (state.profilesStatus === "loading") {
    const box = el("div", "state-box");
    box.appendChild(el("p", "state-title", "Loading saved hosts..."));
    box.appendChild(
      el("p", "state-desc", "Reading host profiles from local configuration.")
    );
    container.appendChild(box);
    return;
  }

  if (state.profilesStatus === "error") {
    const box = el("div", "state-box is-error");
    box.setAttribute("role", "alert");
    box.appendChild(el("p", "state-title", "Failed to load saved hosts"));
    box.appendChild(
      el("p", "state-desc", state.profilesError ?? "Unknown storage error.")
    );
    const retry = el("button", "btn btn-secondary btn-sm", "Retry");
    retry.type = "button";
    retry.addEventListener("click", () => void loadSavedProfiles());
    box.appendChild(retry);
    container.appendChild(box);
    return;
  }

  const query = state.profileFilter.trim().toLowerCase();
  const filtered = state.profiles.filter((p) => {
    if (!query) return true;
    return (
      p.name.toLowerCase().includes(query) ||
      p.host.toLowerCase().includes(query) ||
      p.username.toLowerCase().includes(query) ||
      (p.tag ?? "").toLowerCase().includes(query)
    );
  });

  if (state.profiles.length === 0) {
    const box = el("div", "state-box");
    box.appendChild(el("p", "state-title", "No saved hosts yet"));
    box.appendChild(
      el(
        "p",
        "state-desc",
        "Save frequently used SSH servers here, or start a one-off session with Quick Connect."
      )
    );
    const createBtn = el("button", "btn btn-primary btn-sm", "Create Host");
    createBtn.type = "button";
    createBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "profile", editing: null },
        e.currentTarget as HTMLElement
      );
    });
    box.appendChild(createBtn);
    container.appendChild(box);
    return;
  }

  if (filtered.length === 0) {
    const box = el("div", "state-box");
    box.appendChild(el("p", "state-title", "No matching hosts"));
    box.appendChild(
      el("p", "state-desc", `No saved host matches "${state.profileFilter}".`)
    );
    const clearBtn = el("button", "btn btn-secondary btn-sm", "Clear Filter");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => {
      state.profileFilter = "";
      render();
    });
    box.appendChild(clearBtn);
    container.appendChild(box);
    return;
  }

  for (const profile of filtered) {
    const isVnc = (profile.protocol ?? "ssh") === "vnc";
    const card = el("article", "host-card");
    const head = el("div", "host-card-head");
    head.appendChild(el("h3", "host-name", profile.name));
    const headTags = el("div", "row-actions");
    if (isVnc) {
      headTags.appendChild(el("span", "protocol-pill", "VNC"));
    }
    if (profile.tag) {
      headTags.appendChild(el("span", "host-tag", profile.tag));
    }
    if (headTags.childElementCount > 0) {
      head.appendChild(headTags);
    }
    card.appendChild(head);

    card.appendChild(
      el(
        "p",
        "host-endpoint",
        isVnc
          ? `${profile.host}:${profile.port} (VNC desktop)`
          : `${profile.username}@${profile.host}:${profile.port} (${profile.auth_type})`
      )
    );
    if (profile.saved_secret) {
      card.appendChild(
        el(
          "span",
          "saved-secret-pill",
          isVnc || profile.auth_type === "password"
            ? "Password saved (1-click connect)"
            : "Passphrase saved (1-click connect)"
        )
      );
    }

    const sshTabUsers = profile.switch_users.filter(
      (u) => u.method === "ssh_tab"
    );
    if (sshTabUsers.length > 0) {
      const multiRow = el("div", "host-card-actions");
      for (const u of sshTabUsers) {
        const uBtn = el(
          "button",
          "btn btn-secondary btn-sm",
          `Login as ${u.target_user}`
        );
        uBtn.type = "button";
        uBtn.addEventListener("click", (e) => {
          void connectSavedProfile(
            {
              ...profile,
              username: u.target_user,
              auth_type: u.saved_password ? "password" : profile.auth_type,
              saved_secret: u.saved_password ?? profile.saved_secret,
            },
            e.currentTarget as HTMLElement
          );
        });
        multiRow.appendChild(uBtn);
      }
      card.appendChild(multiRow);
    }

    const actions = el("div", "host-card-actions");
    const connectBtn = el("button", "btn btn-primary btn-sm", "Connect");
    connectBtn.type = "button";
    connectBtn.addEventListener("click", (e) => {
      void connectSavedProfile(profile, e.currentTarget as HTMLElement);
    });

    const editBtn = el("button", "btn btn-secondary btn-sm", "Edit");
    editBtn.type = "button";
    editBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "profile", editing: profile },
        e.currentTarget as HTMLElement
      );
    });

    const delBtn = el("button", "btn btn-danger btn-sm", "Delete");
    delBtn.type = "button";
    delBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "delete-profile", profile, busy: false },
        e.currentTarget as HTMLElement
      );
    });

    actions.appendChild(connectBtn);
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);
    card.appendChild(actions);
    container.appendChild(card);
  }
}

function renderHostListOnly(): void {
  const wrap = document.getElementById("host-list-wrap");
  if (wrap) {
    populateHostList(wrap);
  }
}

function populateSnippetList(
  container: HTMLElement,
  activeSession: SessionState | null
): void {
  container.replaceChildren();

  if (state.snippetsStatus === "loading") {
    const box = el("div", "state-box");
    box.appendChild(el("p", "state-title", "Loading commands..."));
    box.appendChild(
      el("p", "state-desc", "Reading saved quick commands from local configuration.")
    );
    container.appendChild(box);
    return;
  }

  if (state.snippetsStatus === "error") {
    const box = el("div", "state-box is-error");
    box.setAttribute("role", "alert");
    box.appendChild(el("p", "state-title", "Failed to load commands"));
    box.appendChild(
      el("p", "state-desc", state.snippetsError ?? "Unknown storage error.")
    );
    const retry = el("button", "btn btn-secondary btn-sm", "Retry");
    retry.type = "button";
    retry.addEventListener("click", () => void loadSavedSnippets());
    box.appendChild(retry);
    container.appendChild(box);
    return;
  }

  if (state.snippets.length === 0) {
    const box = el("div", "state-box");
    box.appendChild(el("p", "state-title", "No saved commands yet"));
    box.appendChild(
      el(
        "p",
        "state-desc",
        "Save SSH commands you run often so you can click to run or paste them directly in any terminal."
      )
    );
    const actRow = el("div", "host-card-actions");
    const addBtn = el("button", "btn btn-primary btn-sm", "Add Command");
    addBtn.type = "button";
    addBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "snippet", editing: null },
        e.currentTarget as HTMLElement
      );
    });
    const starterBtn = el(
      "button",
      "btn btn-secondary btn-sm",
      "Load Linux Starters"
    );
    starterBtn.type = "button";
    starterBtn.addEventListener("click", () => void loadStarterSnippets());
    actRow.appendChild(addBtn);
    actRow.appendChild(starterBtn);
    box.appendChild(actRow);
    container.appendChild(box);
    return;
  }

  const query = state.snippetFilter.trim().toLowerCase();
  const filtered = state.snippets.filter((s) => {
    if (!query) return true;
    return (
      s.label.toLowerCase().includes(query) ||
      s.command.toLowerCase().includes(query) ||
      (s.category ?? "").toLowerCase().includes(query)
    );
  });

  if (filtered.length === 0) {
    const box = el("div", "state-box");
    box.appendChild(el("p", "state-title", "No matching commands"));
    box.appendChild(
      el("p", "state-desc", `No command matches "${state.snippetFilter}".`)
    );
    const clearBtn = el("button", "btn btn-secondary btn-sm", "Clear Filter");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => {
      state.snippetFilter = "";
      render();
    });
    box.appendChild(clearBtn);
    container.appendChild(box);
    return;
  }

  for (const snippet of filtered) {
    const item = el("article", "snippet-item");

    const runBtn = el("button", "snippet-run-btn");
    runBtn.type = "button";
    const isRunnable = Boolean(activeSession && activeSession.connected);
    if (activeSession && !activeSession.connected) {
      runBtn.disabled = true;
    }

    const labelRow = el("div", "snippet-label-row");
    labelRow.appendChild(el("span", "snippet-label", snippet.label));
    labelRow.appendChild(
      el("span", "snippet-mode-tag", snippet.auto_enter ? "Run" : "Paste")
    );
    runBtn.appendChild(labelRow);
    runBtn.appendChild(el("code", "snippet-cmd", snippet.command));

    if (activeSession) {
      runBtn.setAttribute(
        "aria-label",
        `${snippet.auto_enter ? "Run" : "Paste"} command ${snippet.label}: ${snippet.command}`
      );
      runBtn.addEventListener("click", () => {
        if (isRunnable && activeSession) {
          void runSnippetInSession(activeSession, snippet);
        }
      });
    } else {
      runBtn.setAttribute("aria-label", `Edit command ${snippet.label}`);
      runBtn.addEventListener("click", (e) => {
        openModal(
          { kind: "snippet", editing: snippet },
          e.currentTarget as HTMLElement
        );
      });
    }
    item.appendChild(runBtn);

    const actions = el("div", "snippet-actions");
    if (snippet.category) {
      actions.appendChild(el("span", "host-tag", snippet.category));
    } else {
      actions.appendChild(el("span", undefined, ""));
    }
    const btns = el("div", "row-actions");
    const editBtn = el("button", "btn btn-secondary btn-sm", "Edit");
    editBtn.type = "button";
    editBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "snippet", editing: snippet },
        e.currentTarget as HTMLElement
      );
    });
    const delBtn = el("button", "btn btn-danger btn-sm", "Delete");
    delBtn.type = "button";
    delBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "delete-snippet", snippet, busy: false },
        e.currentTarget as HTMLElement
      );
    });
    btns.appendChild(editBtn);
    btns.appendChild(delBtn);
    actions.appendChild(btns);

    item.appendChild(actions);
    container.appendChild(item);
  }
}

function renderSnippetListsOnly(): void {
  const railWrap = document.getElementById("rail-snippet-list");
  if (railWrap) {
    populateSnippetList(railWrap, null);
  }
  const sessionWrap = document.getElementById("session-snippet-list");
  const activeSession =
    state.activeView !== "connect"
      ? (state.sessions.get(state.activeView) ?? null)
      : null;
  if (sessionWrap && activeSession) {
    populateSnippetList(sessionWrap, activeSession);
  }
}

function getFilteredHistory(activeSession: SessionState | null): TerminalHistoryEntry[] {
  const query = state.historyFilter.trim().toLowerCase();
  const userFilter = state.historyUserFilter.trim();

  return state.history.filter((entry) => {
    if (
      activeSession &&
      (entry.host.toLowerCase() !== activeSession.host.toLowerCase() ||
        entry.port !== activeSession.port)
    ) {
      return false;
    }
    if (userFilter && entry.username !== userFilter) {
      return false;
    }
    if (!query) return true;
    return (
      entry.command.toLowerCase().includes(query) ||
      entry.username.toLowerCase().includes(query) ||
      entry.host.toLowerCase().includes(query)
    );
  });
}

function appendHistoryFilterControls(
  container: HTMLElement,
  activeSession: SessionState | null,
  prefix: string
): void {
  const scopedBase = activeSession
    ? state.history.filter(
        (e) =>
          e.host.toLowerCase() === activeSession.host.toLowerCase() &&
          e.port === activeSession.port
      )
    : state.history;

  const userSet = new Set<string>();
  if (activeSession) {
    userSet.add(activeSession.username);
    userSet.add(activeSession.effectiveUser);
  }
  for (const item of scopedBase) {
    userSet.add(item.username);
  }
  const users = Array.from(userSet).sort((a, b) => a.localeCompare(b));

  const userGrp = el("div", "field-group");
  const userLbl = el("label", "sr-only", "Filter history by user");
  userLbl.htmlFor = `${prefix}-history-user`;
  const userSel = el("select", "select input-mono");
  userSel.id = `${prefix}-history-user`;
  const allOpt = el(
    "option",
    undefined,
    activeSession ? "All users (this host)" : "All users (all hosts)"
  );
  allOpt.value = "";
  allOpt.selected = state.historyUserFilter === "";
  userSel.appendChild(allOpt);
  for (const u of users) {
    const opt = el("option", undefined, `User: ${u}`);
    opt.value = u;
    opt.selected = state.historyUserFilter === u;
    userSel.appendChild(opt);
  }
  userSel.addEventListener("change", () => {
    state.historyUserFilter = userSel.value;
    renderHistoryListsOnly();
  });
  userGrp.appendChild(userLbl);
  userGrp.appendChild(userSel);
  container.appendChild(userGrp);

  const searchGrp = el("div", "field-group");
  const searchLbl = el("label", "sr-only", "Find in terminal history");
  searchLbl.htmlFor = `${prefix}-history-filter`;
  const searchInp = el("input", "input");
  searchInp.id = `${prefix}-history-filter`;
  searchInp.type = "search";
  searchInp.placeholder = "Find command in history...";
  searchInp.value = state.historyFilter;
  searchInp.addEventListener("input", () => {
    state.historyFilter = searchInp.value;
    renderHistoryListsOnly();
  });
  searchGrp.appendChild(searchLbl);
  searchGrp.appendChild(searchInp);
  container.appendChild(searchGrp);
}

function populateHistoryList(
  container: HTMLElement,
  activeSession: SessionState | null
): void {
  container.replaceChildren();

  if (state.historyStatus === "loading") {
    const box = el("div", "state-box");
    box.appendChild(el("p", "state-title", "Loading terminal history..."));
    box.appendChild(
      el("p", "state-desc", "Reading per-user command history from local storage.")
    );
    container.appendChild(box);
    return;
  }

  if (state.historyStatus === "error") {
    const box = el("div", "state-box is-error");
    box.setAttribute("role", "alert");
    box.appendChild(el("p", "state-title", "Failed to load terminal history"));
    box.appendChild(
      el("p", "state-desc", state.historyError ?? "Unknown storage error.")
    );
    const retry = el("button", "btn btn-secondary btn-sm", "Retry");
    retry.type = "button";
    retry.addEventListener("click", () => void loadTerminalHistory());
    box.appendChild(retry);
    container.appendChild(box);
    return;
  }

  const scopedTotal = state.history.filter(
    (e) =>
      !activeSession ||
      (e.host.toLowerCase() === activeSession.host.toLowerCase() &&
        e.port === activeSession.port)
  );

  if (scopedTotal.length === 0) {
    const box = el("div", "state-box");
    box.appendChild(el("p", "state-title", "No terminal history yet"));
    box.appendChild(
      el(
        "p",
        "state-desc",
        activeSession
          ? `Commands run by ${activeSession.effectiveUser} or other users on ${activeSession.host} will appear here automatically.`
          : "Run commands in any SSH session and they will be recorded per server and user here."
      )
    );
    container.appendChild(box);
    return;
  }

  const filtered = getFilteredHistory(activeSession);
  if (filtered.length === 0) {
    const box = el("div", "state-box");
    box.appendChild(el("p", "state-title", "No matching history"));
    box.appendChild(
      el("p", "state-desc", "No recorded command matches the active user or text filter.")
    );
    const clearBtn = el("button", "btn btn-secondary btn-sm", "Reset Filters");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => {
      state.historyFilter = "";
      state.historyUserFilter = "";
      render();
    });
    box.appendChild(clearBtn);
    container.appendChild(box);
    return;
  }

  for (const entry of filtered) {
    const item = el("article", "snippet-item");

    const meta = el("div", "history-meta-row");
    meta.appendChild(
      el(
        "span",
        undefined,
        activeSession
          ? entry.username
          : `${entry.username}@${entry.host}:${entry.port}`
      )
    );
    meta.appendChild(el("span", undefined, formatTimestamp(entry.executed_at)));
    item.appendChild(meta);

    item.appendChild(el("code", "snippet-cmd", entry.command));

    const actions = el("div", "row-actions");
    if (activeSession) {
      const runBtn = el("button", "btn btn-primary btn-sm", "Run");
      runBtn.type = "button";
      runBtn.disabled = !activeSession.connected;
      runBtn.addEventListener("click", async () => {
        if (!activeSession.connected) return;
        await sendSshInput(
          activeSession.id,
          sharedTextEncoder.encode(`${entry.command}\r`)
        );
        void recordSessionCommand(activeSession, entry.command);
        activeSession.terminal.focus();
      });
      actions.appendChild(runBtn);

      const pasteBtn = el("button", "btn btn-secondary btn-sm", "Paste");
      pasteBtn.type = "button";
      pasteBtn.disabled = !activeSession.connected;
      pasteBtn.addEventListener("click", async () => {
        if (!activeSession.connected) return;
        await sendSshInput(
          activeSession.id,
          sharedTextEncoder.encode(entry.command)
        );
        activeSession.lineBuffer = entry.command;
        activeSession.terminal.focus();
      });
      actions.appendChild(pasteBtn);
    }

    const saveBtn = el("button", "btn btn-secondary btn-sm", "Save");
    saveBtn.type = "button";
    saveBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "snippet", editing: null, prefillCommand: entry.command },
        e.currentTarget as HTMLElement
      );
    });
    actions.appendChild(saveBtn);

    item.appendChild(actions);
    container.appendChild(item);
  }
}

function renderHistoryListsOnly(): void {
  const railWrap = document.getElementById("rail-history-list");
  if (railWrap) {
    populateHistoryList(railWrap, null);
  }
  const sessionWrap = document.getElementById("session-history-list");
  const activeSession =
    state.activeView !== "connect"
      ? (state.sessions.get(state.activeView) ?? null)
      : null;
  if (sessionWrap && activeSession) {
    populateHistoryList(sessionWrap, activeSession);
  }
}

function buildSnippetDrawer(session: SessionState): HTMLElement {
  const drawer = el("aside", "snippet-drawer");
  drawer.setAttribute("aria-label", "Quick SSH commands and terminal history");

  const profile = getSessionProfile(session);
  if (profile && profile.switch_users.length > 0) {
    const userHead = el("div", "snippet-drawer-head");
    const uRow = el("div", "rail-heading-row");
    uRow.appendChild(el("h2", "rail-heading", "Switch User"));
    const manageBtn = el("button", "btn btn-secondary btn-sm", "Manage");
    manageBtn.type = "button";
    manageBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "switch-user", sessionId: session.id },
        e.currentTarget as HTMLElement
      );
    });
    uRow.appendChild(manageBtn);
    userHead.appendChild(uRow);

    const uActions = el("div", "host-card-actions");
    for (const preset of profile.switch_users) {
      const btn = el(
        "button",
        "btn btn-secondary btn-sm",
        `${preset.label} (${preset.method === "ssh_tab" ? "Tab" : preset.method})`
      );
      btn.type = "button";
      btn.disabled = preset.method !== "ssh_tab" && !session.connected;
      btn.addEventListener("click", (e) => {
        void executeSwitchUser(session, preset, e.currentTarget as HTMLElement);
      });
      uActions.appendChild(btn);
    }
    userHead.appendChild(uActions);
    drawer.appendChild(userHead);
  }

  const head = el("div", "snippet-drawer-head");
  const drawerSwitch = el("div", "segmented-control");
  const cmdTab = el("button", "segmented-btn", "Commands");
  cmdTab.type = "button";
  cmdTab.setAttribute(
    "aria-pressed",
    String(state.sessionDrawerTab === "commands")
  );
  cmdTab.addEventListener("click", () => {
    state.sessionDrawerTab = "commands";
    render();
  });

  const histTab = el("button", "segmented-btn", "History");
  histTab.type = "button";
  histTab.setAttribute(
    "aria-pressed",
    String(state.sessionDrawerTab === "history")
  );
  histTab.addEventListener("click", () => {
    state.sessionDrawerTab = "history";
    render();
  });
  drawerSwitch.appendChild(cmdTab);
  drawerSwitch.appendChild(histTab);
  head.appendChild(drawerSwitch);

  if (state.sessionDrawerTab === "commands") {
    const row = el("div", "rail-heading-row");
    row.appendChild(el("h2", "rail-heading", "Quick Commands"));
    const addBtn = el("button", "btn btn-primary btn-sm", "Add");
    addBtn.type = "button";
    addBtn.setAttribute("aria-label", "Add new quick command");
    addBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "snippet", editing: null },
        e.currentTarget as HTMLElement
      );
    });
    row.appendChild(addBtn);
    head.appendChild(row);

    const filterWrap = el("div", "field-group");
    const filterLabel = el("label", "sr-only", "Filter quick commands");
    filterLabel.htmlFor = "session-snippet-filter";
    const filterInput = el("input", "input");
    filterInput.id = "session-snippet-filter";
    filterInput.type = "search";
    filterInput.placeholder = "Filter commands...";
    filterInput.value = state.snippetFilter;
    filterInput.addEventListener("input", () => {
      state.snippetFilter = filterInput.value;
      renderSnippetListsOnly();
    });
    filterWrap.appendChild(filterLabel);
    filterWrap.appendChild(filterInput);
    head.appendChild(filterWrap);
    drawer.appendChild(head);

    const listWrap = el("div", "snippet-list-wrap");
    listWrap.id = "session-snippet-list";
    populateSnippetList(listWrap, session);
    drawer.appendChild(listWrap);
  } else {
    const row = el("div", "rail-heading-row");
    row.appendChild(el("h2", "rail-heading", "Command History"));
    const clrBtn = el("button", "btn btn-danger btn-sm", "Clear");
    clrBtn.type = "button";
    clrBtn.disabled = state.history.length === 0;
    clrBtn.addEventListener("click", (e) => {
      openModal(
        {
          kind: "clear-history",
          host: session.host,
          port: session.port,
          username: state.historyUserFilter || null,
          busy: false,
        },
        e.currentTarget as HTMLElement
      );
    });
    row.appendChild(clrBtn);
    head.appendChild(row);

    appendHistoryFilterControls(head, session, "session");
    drawer.appendChild(head);

    const listWrap = el("div", "snippet-list-wrap");
    listWrap.id = "session-history-list";
    populateHistoryList(listWrap, session);
    drawer.appendChild(listWrap);
  }

  return drawer;
}

function buildQuickConnectStage(): HTMLElement {
  const stage = el("div", "connect-stage");
  const layout = el("div", "connect-layout");

  const isVnc = state.quickForm.protocol === "vnc";
  const intro = el("div", "stage-intro");
  intro.appendChild(
    el("h2", "stage-heading", isVnc ? "Open a VNC Remote Desktop" : "Open an SSH Session")
  );
  intro.appendChild(
    el(
      "p",
      "stage-copy",
      isVnc
        ? "Connect directly to a Windows or Linux VNC server (TightVNC, TigerVNC, UltraVNC) inside a RelaySSH tab."
        : "Connect directly to a remote host using password or private key authentication. Active sessions support both interactive shell and SFTP file transfer."
    )
  );
  layout.appendChild(intro);

  const card = el("div", "panel-card");
  const form = el("form");
  form.noValidate = true;

  if (state.connectError) {
    const errBox = el("div", "state-box is-error");
    errBox.setAttribute("role", "alert");
    errBox.style.marginBottom = "16px";
    errBox.appendChild(el("p", "state-title", "Connection failed"));
    errBox.appendChild(el("p", "state-desc", state.connectError));
    card.appendChild(errBox);
  }

  const grid = el("div", "form-grid");

  // Protocol Switch (SSH / SFTP vs VNC Desktop)
  const protoGroup = el("div", "field-group field-full");
  protoGroup.appendChild(el("span", "field-label", "Connection Protocol"));
  const protoSeg = el("div", "segmented-control");
  const sshProtoBtn = el("button", "segmented-btn", "SSH / SFTP");
  sshProtoBtn.type = "button";
  sshProtoBtn.setAttribute("aria-pressed", String(!isVnc));
  sshProtoBtn.addEventListener("click", () => {
    if (state.quickForm.protocol === "ssh") return;
    state.quickForm.protocol = "ssh";
    if (state.quickForm.port === "5900") state.quickForm.port = "22";
    state.connectError = null;
    render();
  });
  const vncProtoBtn = el("button", "segmented-btn", "VNC Desktop");
  vncProtoBtn.type = "button";
  vncProtoBtn.setAttribute("aria-pressed", String(isVnc));
  vncProtoBtn.addEventListener("click", () => {
    if (state.quickForm.protocol === "vnc") return;
    state.quickForm.protocol = "vnc";
    if (state.quickForm.port === "22") state.quickForm.port = "5900";
    state.connectError = null;
    render();
  });
  protoSeg.appendChild(sshProtoBtn);
  protoSeg.appendChild(vncProtoBtn);
  protoGroup.appendChild(protoSeg);
  grid.appendChild(protoGroup);

  // Host
  const hostGroup = el("div", "field-group");
  const hostLabel = el("label", "field-label", "Host / IP Address");
  hostLabel.htmlFor = "qc-host";
  const hostInput = el("input", "input input-mono");
  hostInput.id = "qc-host";
  hostInput.type = "text";
  hostInput.required = true;
  hostInput.placeholder = isVnc
    ? "192.168.1.50 or windows-pc.local"
    : "192.168.1.25 or server.example.com";
  hostInput.value = state.quickForm.host;
  hostInput.addEventListener("input", () => {
    state.quickForm.host = hostInput.value;
  });
  hostGroup.appendChild(hostLabel);
  hostGroup.appendChild(hostInput);
  grid.appendChild(hostGroup);

  // Port
  const portGroup = el("div", "field-group");
  const portLabel = el("label", "field-label", isVnc ? "VNC Port" : "SSH Port");
  portLabel.htmlFor = "qc-port";
  const portInput = el("input", "input input-mono");
  portInput.id = "qc-port";
  portInput.type = "number";
  portInput.min = "1";
  portInput.max = "65535";
  portInput.required = true;
  portInput.value = state.quickForm.port;
  portInput.addEventListener("input", () => {
    state.quickForm.port = portInput.value;
  });
  portGroup.appendChild(portLabel);
  portGroup.appendChild(portInput);
  grid.appendChild(portGroup);

  if (isVnc) {
    const vncPwGroup = el("div", "field-group field-full");
    const vncPwLabel = el("label", "field-label", "VNC Password (optional)");
    vncPwLabel.htmlFor = "qc-password";
    const vncPwInput = el("input", "input");
    vncPwInput.id = "qc-password";
    vncPwInput.type = "password";
    vncPwInput.placeholder = "Leave empty if VNC server has no password";
    vncPwInput.value = state.quickForm.password;
    vncPwInput.addEventListener("input", () => {
      state.quickForm.password = vncPwInput.value;
    });
    vncPwGroup.appendChild(vncPwLabel);
    vncPwGroup.appendChild(wrapPasswordInput(vncPwInput, "VNC password"));
    grid.appendChild(vncPwGroup);
  } else {
  // Username
  const userGroup = el("div", "field-group");
  const userLabel = el("label", "field-label", "Username");
  userLabel.htmlFor = "qc-username";
  const userInput = el("input", "input input-mono");
  userInput.id = "qc-username";
  userInput.type = "text";
  userInput.required = true;
  userInput.placeholder = "ubuntu";
  userInput.value = state.quickForm.username;
  userInput.addEventListener("input", () => {
    state.quickForm.username = userInput.value;
  });
  userGroup.appendChild(userLabel);
  userGroup.appendChild(userInput);
  grid.appendChild(userGroup);

  // Auth Method Segmented Switch
  const authGroup = el("div", "field-group");
  authGroup.appendChild(el("span", "field-label", "Authentication Method"));
  const seg = el("div", "segmented-control");
  const pwBtn = el("button", "segmented-btn", "Password");
  pwBtn.type = "button";
  pwBtn.setAttribute(
    "aria-pressed",
    String(state.quickForm.authType === "password")
  );
  pwBtn.addEventListener("click", () => {
    state.quickForm.authType = "password";
    render();
  });

  const keyBtn = el("button", "segmented-btn", "Private Key");
  keyBtn.type = "button";
  keyBtn.setAttribute(
    "aria-pressed",
    String(state.quickForm.authType === "key")
  );
  keyBtn.addEventListener("click", () => {
    state.quickForm.authType = "key";
    render();
  });
  seg.appendChild(pwBtn);
  seg.appendChild(keyBtn);
  authGroup.appendChild(seg);
  grid.appendChild(authGroup);

  if (state.quickForm.authType === "password") {
    const pwGroup = el("div", "field-group field-full");
    const pwLabel = el("label", "field-label", "Password");
    pwLabel.htmlFor = "qc-password";
    const pwInput = el("input", "input");
    pwInput.id = "qc-password";
    pwInput.type = "password";
    pwInput.placeholder = "Enter SSH password";
    pwInput.value = state.quickForm.password;
    pwInput.addEventListener("input", () => {
      state.quickForm.password = pwInput.value;
    });
    pwGroup.appendChild(pwLabel);
    pwGroup.appendChild(wrapPasswordInput(pwInput, "SSH password"));
    grid.appendChild(pwGroup);
  } else {
    const keyGroup = el("div", "field-group field-full");
    const keyLabel = el("label", "field-label", "Private Key File Path");
    keyLabel.htmlFor = "qc-key-path";
    const keyRow = el("div", "input-with-btn");
    const keyInput = el("input", "input input-mono");
    keyInput.id = "qc-key-path";
    keyInput.type = "text";
    keyInput.placeholder = "~/.ssh/id_ed25519";
    keyInput.value = state.quickForm.privateKeyPath;
    keyInput.addEventListener("input", () => {
      state.quickForm.privateKeyPath = keyInput.value;
    });

    const browseBtn = el("button", "btn btn-secondary", "Browse");
    browseBtn.type = "button";
    browseBtn.addEventListener("click", async () => {
      try {
        const picked = await pickLocalFile("Select SSH Private Key");
        if (picked) {
          state.quickForm.privateKeyPath = picked;
          keyInput.value = picked;
        }
      } catch (err) {
        state.connectError = parseErrorMessage(err);
        render();
      }
    });
    keyRow.appendChild(keyInput);
    keyRow.appendChild(browseBtn);
    keyGroup.appendChild(keyLabel);
    keyGroup.appendChild(keyRow);
    grid.appendChild(keyGroup);

    const passGroup = el("div", "field-group field-full");
    const passLabel = el(
      "label",
      "field-label",
      "Key Passphrase (leave empty if unencrypted)"
    );
    passLabel.htmlFor = "qc-passphrase";
    const passInput = el("input", "input");
    passInput.id = "qc-passphrase";
    passInput.type = "password";
    passInput.placeholder = "Optional passphrase";
    passInput.value = state.quickForm.passphrase;
    passInput.addEventListener("input", () => {
      state.quickForm.passphrase = passInput.value;
    });
    passGroup.appendChild(passLabel);
    passGroup.appendChild(wrapPasswordInput(passInput, "key passphrase"));
    grid.appendChild(passGroup);
  }
  }

  // Save to Hosts checkbox
  const saveCheckGroup = el("div", "field-group field-full");
  const saveLabel = el("label", "checkbox-row");
  const saveCheckbox = el("input");
  saveCheckbox.type = "checkbox";
  saveCheckbox.checked = state.quickForm.saveToHosts;
  saveCheckbox.addEventListener("change", () => {
    state.quickForm.saveToHosts = saveCheckbox.checked;
    render();
  });
  saveLabel.appendChild(saveCheckbox);
  saveLabel.appendChild(
    el("span", undefined, "Save this host profile for quick reuse")
  );
  saveCheckGroup.appendChild(saveLabel);
  grid.appendChild(saveCheckGroup);

  if (state.quickForm.saveToHosts) {
    const pNameGroup = el("div", "field-group");
    const pNameLabel = el("label", "field-label", "Profile Label");
    pNameLabel.htmlFor = "qc-profile-name";
    const pNameInput = el("input", "input");
    pNameInput.id = "qc-profile-name";
    pNameInput.type = "text";
    pNameInput.placeholder = "Production API";
    pNameInput.value = state.quickForm.profileName;
    pNameInput.addEventListener("input", () => {
      state.quickForm.profileName = pNameInput.value;
    });
    pNameGroup.appendChild(pNameLabel);
    pNameGroup.appendChild(pNameInput);
    grid.appendChild(pNameGroup);

    const pTagGroup = el("div", "field-group");
    const pTagLabel = el("label", "field-label", "Environment Tag (optional)");
    pTagLabel.htmlFor = "qc-profile-tag";
    const pTagInput = el("input", "input");
    pTagInput.id = "qc-profile-tag";
    pTagInput.type = "text";
    pTagInput.placeholder = "Production";
    pTagInput.value = state.quickForm.profileTag;
    pTagInput.addEventListener("input", () => {
      state.quickForm.profileTag = pTagInput.value;
    });
    pTagGroup.appendChild(pTagLabel);
    pTagGroup.appendChild(pTagInput);
    grid.appendChild(pTagGroup);

    const saveSecGroup = el("div", "field-group field-full");
    const saveSecLabel = el("label", "checkbox-row");
    const saveSecBox = el("input");
    saveSecBox.type = "checkbox";
    saveSecBox.checked = state.quickForm.saveSecret;
    saveSecBox.addEventListener("change", () => {
      state.quickForm.saveSecret = saveSecBox.checked;
    });
    saveSecLabel.appendChild(saveSecBox);
    saveSecLabel.appendChild(
      el(
        "span",
        undefined,
        "Also save password or key passphrase locally for 1-click connect"
      )
    );
    saveSecGroup.appendChild(saveSecLabel);
    grid.appendChild(saveSecGroup);
  }

  form.appendChild(grid);

  const actions = el("div", "form-actions");
  actions.style.marginTop = "20px";

  const clearBtn = el("button", "btn btn-secondary", "Reset Form");
  clearBtn.type = "button";
  clearBtn.disabled = state.connecting;
  clearBtn.addEventListener("click", () => {
    state.quickForm = {
      protocol: state.quickForm.protocol,
      host: "",
      port: state.quickForm.protocol === "vnc" ? "5900" : "22",
      username: "",
      authType: "password",
      password: "",
      privateKeyPath: "",
      passphrase: "",
      saveToHosts: false,
      saveSecret: false,
      profileName: "",
      profileTag: "",
    };
    state.connectError = null;
    render();
  });

  const submitBtn = el(
    "button",
    "btn btn-primary",
    state.connecting ? "Connecting..." : isVnc ? "Connect VNC" : "Connect SSH"
  );
  submitBtn.type = "submit";
  submitBtn.disabled = state.connecting;

  actions.appendChild(clearBtn);
  actions.appendChild(submitBtn);
  form.appendChild(actions);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const host = state.quickForm.host.trim();
    const username = state.quickForm.username.trim();
    const port = Number.parseInt(state.quickForm.port, 10);

    if (!host) {
      state.connectError = "Host address is required.";
      render();
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      state.connectError = "Port must be an integer between 1 and 65535.";
      render();
      return;
    }
    if (!isVnc && !username) {
      state.connectError = "Username is required.";
      render();
      return;
    }
    if (
      !isVnc &&
      state.quickForm.authType === "key" &&
      !state.quickForm.privateKeyPath.trim()
    ) {
      state.connectError = "Private key path is required for key login.";
      render();
      return;
    }

    let profileId: string | null = null;
    if (state.quickForm.saveToHosts) {
      const secretToSave = state.quickForm.saveSecret
        ? isVnc || state.quickForm.authType === "password"
          ? state.quickForm.password
          : state.quickForm.passphrase
        : "";
      try {
        const saved = await saveProfile({
          name:
            state.quickForm.profileName.trim() ||
            (isVnc ? `VNC ${host}:${port}` : `${username}@${host}`),
          protocol: state.quickForm.protocol,
          host,
          port,
          username: isVnc ? "" : username,
          auth_type: isVnc ? "password" : state.quickForm.authType,
          private_key_path:
            !isVnc && state.quickForm.authType === "key"
              ? state.quickForm.privateKeyPath.trim()
              : null,
          tag: state.quickForm.profileTag.trim() || null,
          saved_secret: secretToSave || null,
          keep_existing_secret: false,
        });
        profileId = saved.id;
        await loadSavedProfiles();
      } catch (err) {
        state.connectError = parseErrorMessage(err);
        render();
        return;
      }
    }

    if (isVnc) {
      await openVncSession({
        host,
        port,
        password: state.quickForm.password || null,
        profileId,
        label: state.quickForm.profileName.trim() || `VNC ${host}:${port}`,
      });
      return;
    }

    await openSshSession(
      {
        host,
        port,
        username,
        auth_type: state.quickForm.authType,
        password:
          state.quickForm.authType === "password"
            ? state.quickForm.password
            : null,
        private_key_path:
          state.quickForm.authType === "key"
            ? state.quickForm.privateKeyPath.trim()
            : null,
        passphrase:
          state.quickForm.authType === "key" && state.quickForm.passphrase
            ? state.quickForm.passphrase
            : null,
        cols: 100,
        rows: 30,
        profile_id: profileId,
      },
      "quick"
    );
  });

  card.appendChild(form);
  layout.appendChild(card);
  stage.appendChild(layout);
  return stage;
}

function buildActiveSessionStage(session: SessionState): HTMLElement {
  const view = el("div", "session-view");

  const toolbar = el("div", "session-toolbar");
  const meta = el("div", "session-meta");

  const statusBadge = el("span", "status-badge");
  statusBadge.appendChild(
    el("span", `status-dot ${session.connected ? "is-ok" : "is-err"}`)
  );
  statusBadge.appendChild(
    el("span", undefined, session.connected ? "Connected" : "Disconnected")
  );
  meta.appendChild(statusBadge);
  meta.appendChild(
    el(
      "span",
      "session-endpoint",
      session.effectiveUser !== session.username
        ? `${session.username}@${session.host}:${session.port} (as ${session.effectiveUser})`
        : `${session.username}@${session.host}:${session.port}`
    )
  );
  meta.appendChild(
    el("span", "session-fingerprint", session.fingerprint)
  );
  toolbar.appendChild(meta);

  const controls = el("div", "session-controls");
  const modeSwitch = el("div", "segmented-control");

  const termModeBtn = el("button", "segmented-btn", "Terminal");
  termModeBtn.type = "button";
  termModeBtn.setAttribute("aria-pressed", String(session.mode === "terminal"));
  termModeBtn.addEventListener("click", () => {
    session.mode = "terminal";
    render();
    requestAnimationFrame(() => {
      session.fitAddon.fit();
      session.terminal.focus();
    });
  });

  const sftpModeBtn = el("button", "segmented-btn", "SFTP Files");
  sftpModeBtn.type = "button";
  sftpModeBtn.setAttribute("aria-pressed", String(session.mode === "sftp"));
  sftpModeBtn.disabled = !session.connected;
  sftpModeBtn.addEventListener("click", () => {
    session.mode = "sftp";
    render();
    if (session.sftp.status === "idle") {
      void refreshSftpDir(session, null);
    }
  });
  modeSwitch.appendChild(termModeBtn);
  modeSwitch.appendChild(sftpModeBtn);
  controls.appendChild(modeSwitch);

  if (session.mode === "terminal") {
    const switchUserBtn = el("button", "btn btn-secondary btn-sm", "Switch User");
    switchUserBtn.type = "button";
    switchUserBtn.addEventListener("click", (e) => {
      openModal(
        { kind: "switch-user", sessionId: session.id },
        e.currentTarget as HTMLElement
      );
    });
    controls.appendChild(switchUserBtn);

    const cmdsToggleBtn = el("button", "btn btn-secondary btn-sm", "Drawer");
    cmdsToggleBtn.type = "button";
    cmdsToggleBtn.setAttribute("aria-pressed", String(state.showSessionSnippets));
    cmdsToggleBtn.addEventListener("click", () => {
      state.showSessionSnippets = !state.showSessionSnippets;
      render();
      requestAnimationFrame(() => {
        session.fitAddon.fit();
        session.terminal.focus();
      });
    });
    controls.appendChild(cmdsToggleBtn);

    const findBtn = el("button", "btn btn-secondary btn-sm", "Find");
    findBtn.type = "button";
    findBtn.setAttribute("aria-pressed", String(session.findOpen));
    findBtn.addEventListener("click", () => {
      session.findOpen = !session.findOpen;
      render();
      if (session.findOpen) {
        requestAnimationFrame(() => {
          document.getElementById(`term-find-input-${session.id}`)?.focus();
        });
      } else {
        session.terminal.clearSelection();
        session.terminal.focus();
      }
    });
    controls.appendChild(findBtn);

    const clearTermBtn = el("button", "btn btn-secondary btn-sm", "Clear");
    clearTermBtn.type = "button";
    clearTermBtn.addEventListener("click", () => {
      session.terminal.clear();
      session.terminal.focus();
    });
    controls.appendChild(clearTermBtn);
  }

  if (session.connected) {
    const disconnectBtn = el("button", "btn btn-danger btn-sm", "Disconnect");
    disconnectBtn.type = "button";
    disconnectBtn.addEventListener("click", async () => {
      await disconnectSsh(session.id);
      session.connected = false;
      session.disconnectReason = "Disconnected by user.";
      render();
    });
    controls.appendChild(disconnectBtn);
  }

  toolbar.appendChild(controls);
  view.appendChild(toolbar);

  if (session.mode === "terminal") {
    const split = el(
      "div",
      `terminal-split ${state.showSessionSnippets ? "has-snippets" : ""}`
    );
    const termPanel = el("div", "terminal-panel");
    if (session.findOpen) {
      const findBar = el("div", "term-find-bar");
      const fLbl = el("label", "sr-only", "Find in terminal output");
      fLbl.htmlFor = `term-find-input-${session.id}`;
      const fInp = el("input", "input input-mono");
      fInp.id = `term-find-input-${session.id}`;
      fInp.type = "search";
      fInp.placeholder = "Find text in terminal buffer...";
      fInp.value = session.findQuery;

      const countSpan = el("span", "term-find-count", "0 / 0");
      const updateCountDisplay = (dir: 1 | -1 | 0) => {
        const res = jumpToTerminalMatch(session, dir);
        countSpan.textContent = `${res.current} / ${res.total}`;
      };

      fInp.addEventListener("input", () => {
        session.findQuery = fInp.value;
        updateCountDisplay(0);
      });
      fInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          updateCountDisplay(e.shiftKey ? -1 : 1);
        } else if (e.key === "Escape") {
          e.preventDefault();
          session.findOpen = false;
          session.terminal.clearSelection();
          render();
          session.terminal.focus();
        }
      });

      const prevBtn = el("button", "btn btn-secondary btn-sm", "Prev");
      prevBtn.type = "button";
      prevBtn.addEventListener("click", () => updateCountDisplay(-1));

      const nextBtn = el("button", "btn btn-secondary btn-sm", "Next");
      nextBtn.type = "button";
      nextBtn.addEventListener("click", () => updateCountDisplay(1));

      const closeFindBtn = el("button", "btn btn-secondary btn-sm", "Close");
      closeFindBtn.type = "button";
      closeFindBtn.addEventListener("click", () => {
        session.findOpen = false;
        session.terminal.clearSelection();
        render();
        session.terminal.focus();
      });

      findBar.appendChild(fLbl);
      findBar.appendChild(fInp);
      findBar.appendChild(countSpan);
      findBar.appendChild(prevBtn);
      findBar.appendChild(nextBtn);
      findBar.appendChild(closeFindBtn);
      termPanel.appendChild(findBar);

      if (session.findQuery.trim()) {
        requestAnimationFrame(() => updateCountDisplay(0));
      }
    }
    termPanel.appendChild(session.termWrapper);
    split.appendChild(termPanel);

    if (state.showSessionSnippets) {
      split.appendChild(buildSnippetDrawer(session));
    }
    view.appendChild(split);

    if (!session.connected) {
      const bar = el("div", "terminal-disconnected-bar");
      bar.appendChild(
        el(
          "span",
          "state-desc",
          session.disconnectReason ?? "SSH session ended."
        )
      );
      const closeBtn = el("button", "btn btn-secondary btn-sm", "Close Tab");
      closeBtn.type = "button";
      closeBtn.addEventListener("click", () => void closeSessionTab(session.id));
      bar.appendChild(closeBtn);
      view.appendChild(bar);
    }
  } else {
    view.appendChild(buildSftpPanel(session));
  }

  return view;
}

function buildSftpEditorPanel(session: SessionState): HTMLElement {
  const editor = session.sftp.editor!;
  const wrap = el("div", "sftp-editor");
  const isDirty = editor.content !== editor.savedContent;

  const bar = el("div", "sftp-editor-bar");
  const info = el("div", "sftp-editor-info");

  const backBtn = el("button", "btn btn-secondary btn-sm", "Back to Files");
  backBtn.type = "button";
  backBtn.addEventListener("click", (e) => {
    if (isDirty) {
      openModal(
        { kind: "discard-editor", sessionId: session.id, busy: false },
        e.currentTarget as HTMLElement
      );
      return;
    }
    const cwd = session.sftp.cwd;
    session.sftp.editor = null;
    void refreshSftpDir(session, cwd || ".");
  });
  info.appendChild(backBtn);

  info.appendChild(el("span", "sftp-editor-path", editor.path));

  const stateBadge = el("span", "status-badge");
  stateBadge.appendChild(
    el("span", `status-dot ${isDirty ? "is-err" : "is-ok"}`)
  );
  stateBadge.appendChild(
    el("span", undefined, isDirty ? "Modified" : "Saved")
  );
  info.appendChild(stateBadge);

  const linesCount =
    editor.content.length === 0 ? 0 : editor.content.split("\n").length;
  const metaSpan = el(
    "span",
    "sftp-editor-meta",
    `${linesCount} lines, ${editor.content.length} chars`
  );
  info.appendChild(metaSpan);
  bar.appendChild(info);

  const actions = el("div", "row-actions");
  const reloadBtn = el("button", "btn btn-secondary btn-sm", "Reload");
  reloadBtn.type = "button";
  reloadBtn.disabled = editor.status === "loading" || editor.saving;
  reloadBtn.addEventListener("click", () => {
    void openRemoteFileEditor(session, editor.path, false);
  });
  actions.appendChild(reloadBtn);

  const saveBtn = el(
    "button",
    "btn btn-primary btn-sm",
    editor.saving ? "Saving..." : "Save (Ctrl+S)"
  );
  saveBtn.type = "button";
  saveBtn.disabled =
    editor.status !== "ready" || editor.saving || (!isDirty && editor.savedContent.length > 0);
  saveBtn.addEventListener("click", () => {
    void saveRemoteFileEditor(session);
  });
  actions.appendChild(saveBtn);
  bar.appendChild(actions);
  wrap.appendChild(bar);

  if (editor.error) {
    const errBox = el("div", "state-box is-error");
    errBox.setAttribute("role", "alert");
    errBox.appendChild(el("p", "state-title", "File editor error"));
    errBox.appendChild(el("p", "state-desc", editor.error));
    wrap.appendChild(errBox);
  } else if (editor.saveMessage) {
    const okBox = el("div", "state-box");
    okBox.appendChild(el("p", "state-desc", editor.saveMessage));
    wrap.appendChild(okBox);
  }

  if (editor.status === "loading") {
    const loadingBox = el("div", "state-box");
    loadingBox.appendChild(el("p", "state-title", "Opening remote file..."));
    loadingBox.appendChild(
      el("p", "state-desc", `Reading ${editor.path} over SFTP.`)
    );
    wrap.appendChild(loadingBox);
    return wrap;
  }

  if (editor.status === "error") {
    const retryRow = el("div", "host-card-actions");
    const retryBtn = el("button", "btn btn-secondary btn-sm", "Retry");
    retryBtn.type = "button";
    retryBtn.addEventListener("click", () => {
      void openRemoteFileEditor(session, editor.path, false);
    });
    retryRow.appendChild(retryBtn);
    wrap.appendChild(retryRow);
    return wrap;
  }

  const label = el("label", "sr-only", `Editing ${editor.path}`);
  label.htmlFor = `sftp-editor-area-${session.id}`;
  const textarea = el("textarea", "sftp-editor-textarea");
  textarea.id = `sftp-editor-area-${session.id}`;
  textarea.spellcheck = false;
  textarea.value = editor.content;
  textarea.addEventListener("input", () => {
    const prevDirty = editor.content !== editor.savedContent;
    editor.content = textarea.value;
    editor.saveMessage = null;
    const nowDirty = editor.content !== editor.savedContent;
    const lines =
      editor.content.length === 0 ? 0 : editor.content.split("\n").length;
    metaSpan.textContent = `${lines} lines, ${editor.content.length} chars`;
    if (prevDirty !== nowDirty) {
      const dot = stateBadge.querySelector(".status-dot");
      const text = stateBadge.querySelector("span:last-child");
      if (dot) dot.className = `status-dot ${nowDirty ? "is-err" : "is-ok"}`;
      if (text) text.textContent = nowDirty ? "Modified" : "Saved";
      saveBtn.disabled = editor.saving || (!nowDirty && editor.savedContent.length > 0);
    }
  });
  textarea.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void saveRemoteFileEditor(session);
    }
  });

  wrap.appendChild(label);
  wrap.appendChild(textarea);
  return wrap;
}

function buildSftpPanel(session: SessionState): HTMLElement {
  const panel = el("div", "sftp-panel");
  const sftp = session.sftp;

  if (sftp.editor) {
    panel.appendChild(buildSftpEditorPanel(session));
    return panel;
  }

  const bar = el("div", "sftp-bar");
  const upBtn = el("button", "btn btn-secondary btn-sm", "Up");
  upBtn.type = "button";
  upBtn.disabled = sftp.status === "loading" || !sftp.cwd || sftp.cwd === "/";
  upBtn.addEventListener("click", () => {
    void refreshSftpDir(session, parentPosixPath(sftp.cwd));
  });
  bar.appendChild(upBtn);

  const pathForm = el("form", "sftp-path-form");
  const pathLabel = el("label", "sr-only", "Remote directory path");
  pathLabel.htmlFor = `sftp-path-${session.id}`;
  const pathInput = el("input", "input input-mono");
  pathInput.id = `sftp-path-${session.id}`;
  pathInput.type = "text";
  pathInput.value = sftp.cwd;
  pathInput.placeholder = "/home/user";

  const goBtn = el("button", "btn btn-secondary btn-sm", "Open");
  goBtn.type = "submit";
  goBtn.disabled = sftp.status === "loading";
  pathForm.appendChild(pathLabel);
  pathForm.appendChild(pathInput);
  pathForm.appendChild(goBtn);
  pathForm.addEventListener("submit", (e) => {
    e.preventDefault();
    void refreshSftpDir(session, pathInput.value.trim() || ".");
  });
  bar.appendChild(pathForm);

  const refreshBtn = el("button", "btn btn-secondary btn-sm", "Refresh");
  refreshBtn.type = "button";
  refreshBtn.disabled = sftp.status === "loading";
  refreshBtn.addEventListener("click", () => {
    void refreshSftpDir(session, sftp.cwd || ".");
  });
  bar.appendChild(refreshBtn);

  const fileUserBtn = el("button", "btn btn-secondary btn-sm", "SFTP Login As");
  fileUserBtn.type = "button";
  fileUserBtn.addEventListener("click", async () => {
    const username = window.prompt("SFTP account username (the server must allow SSH login)");
    if (!username?.trim()) return;
    const useKey = window.confirm("Use an SSH private key? Choose Cancel to use a password.");
    let password: string | null = null;
    let privateKeyPath: string | null = null;
    let passphrase: string | null = null;
    if (useKey) {
      privateKeyPath = await pickLocalFile("Select SSH Private Key");
      if (!privateKeyPath) return;
      passphrase = window.prompt("Private key passphrase (leave empty if none)");
      if (passphrase === null) return;
    } else {
      password = window.prompt(`SSH password for ${username.trim()}`);
      if (password === null) return;
    }
    try {
      await sftpLoginAs(session.id, username.trim(), useKey ? "key" : "password", password, privateKeyPath, passphrase);
      session.sftp.cwd = "";
      await refreshSftpDir(session, null);
      announce(`SFTP connected as ${username.trim()}`);
    } catch (err) {
      session.sftp.error = parseErrorMessage(err);
      render();
    }
  });
  bar.appendChild(fileUserBtn);

  const mkdirBtn = el("button", "btn btn-secondary btn-sm", "New Folder");
  mkdirBtn.type = "button";
  mkdirBtn.disabled = sftp.status !== "ready";
  mkdirBtn.addEventListener("click", (e) => {
    openModal(
      {
        kind: "new-folder",
        sessionId: session.id,
        cwd: sftp.cwd,
        busy: false,
        error: null,
      },
      e.currentTarget as HTMLElement
    );
  });
  bar.appendChild(mkdirBtn);

  const newFileBtn = el("button", "btn btn-secondary btn-sm", "New File");
  newFileBtn.type = "button";
  newFileBtn.disabled = sftp.status !== "ready";
  newFileBtn.addEventListener("click", (e) => {
    openModal(
      {
        kind: "new-file",
        sessionId: session.id,
        cwd: sftp.cwd,
        error: null,
      },
      e.currentTarget as HTMLElement
    );
  });
  bar.appendChild(newFileBtn);

  const uploadBtn = el("button", "btn btn-primary btn-sm", "Upload File");
  uploadBtn.type = "button";
  uploadBtn.disabled = sftp.status !== "ready" || Boolean(sftp.busyMessage);
  uploadBtn.addEventListener("click", async () => {
    try {
      const localPath = await pickLocalFile("Select file to upload");
      if (!localPath) return;
      const parts = localPath.split(/[\\/]/);
      const fileName = parts[parts.length - 1];
      if (!fileName) return;
      const remotePath = joinPosixPath(sftp.cwd, fileName);
      sftp.busyMessage = `Uploading ${fileName}...`;
      render();
      const bytes = await sftpUploadFile(session.id, localPath, remotePath);
      sftp.busyMessage = null;
      announce(`Uploaded ${fileName} (${formatBytes(bytes)})`);
      await refreshSftpDir(session, sftp.cwd);
    } catch (err) {
      sftp.busyMessage = null;
      sftp.error = parseErrorMessage(err);
      sftp.status = "error";
      render();
    }
  });
  bar.appendChild(uploadBtn);
  panel.appendChild(bar);

  if (sftp.busyMessage) {
    const busyBox = el("div", "state-box");
    busyBox.appendChild(el("p", "state-title", sftp.busyMessage));
    panel.appendChild(busyBox);
  }

  if (sftp.status === "loading") {
    const loadingBox = el("div", "state-box");
    loadingBox.appendChild(el("p", "state-title", "Loading directory listing..."));
    loadingBox.appendChild(
      el("p", "state-desc", "Fetching entries over SFTP subsystem.")
    );
    panel.appendChild(loadingBox);
    return panel;
  }

  if (sftp.status === "error") {
    const errBox = el("div", "state-box is-error");
    errBox.setAttribute("role", "alert");
    errBox.appendChild(el("p", "state-title", "SFTP operation failed"));
    errBox.appendChild(
      el("p", "state-desc", sftp.error ?? "Unable to read remote directory.")
    );
    const retryBtn = el("button", "btn btn-secondary btn-sm", "Retry");
    retryBtn.type = "button";
    retryBtn.addEventListener("click", () => {
      void refreshSftpDir(session, sftp.cwd || null);
    });
    errBox.appendChild(retryBtn);
    panel.appendChild(errBox);
    return panel;
  }

  if (sftp.entries.length === 0) {
    const emptyBox = el("div", "state-box");
    emptyBox.appendChild(el("p", "state-title", "Directory is empty"));
    emptyBox.appendChild(
      el(
        "p",
        "state-desc",
        `No files or folders exist in ${sftp.cwd || "/"}. Upload a file or create a subfolder.`
      )
    );
    panel.appendChild(emptyBox);
    return panel;
  }

  const wrap = el("div", "sftp-table-wrap");
  const table = el("table", "sftp-table");
  const thead = el("thead");
  const headRow = el("tr");
  for (const col of ["Name", "Type", "Size", "Permissions", "Modified", "Actions"]) {
    headRow.appendChild(el("th", undefined, col));
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = el("tbody");
  for (const entry of sftp.entries) {
    const tr = el("tr");

    const nameTd = el("td");
    if (entry.kind === "dir") {
      const dirBtn = el("button", "sftp-dir-btn", `${entry.name}/`);
      dirBtn.type = "button";
      dirBtn.addEventListener("click", () => {
        void refreshSftpDir(session, entry.path);
      });
      nameTd.appendChild(dirBtn);
    } else {
      nameTd.appendChild(el("span", "sftp-file-name", entry.name));
    }
    tr.appendChild(nameTd);

    tr.appendChild(el("td", "mono-cell", entry.kind));
    tr.appendChild(
      el("td", "mono-cell", entry.kind === "dir" ? "-" : formatBytes(entry.size))
    );
    tr.appendChild(el("td", "mono-cell", entry.permissions));
    tr.appendChild(el("td", "mono-cell", formatTimestamp(entry.modified)));

    const actTd = el("td");
    const rowActions = el("div", "row-actions");
    const renameBtn = el("button", "btn btn-secondary btn-sm", "Rename");
    renameBtn.type = "button";
    renameBtn.addEventListener("click", async () => {
      const nextName = window.prompt("New file or folder name", entry.name)?.trim();
      if (!nextName || nextName === entry.name || nextName.includes("/")) return;
      try {
        const parentPath = sftp.cwd.endsWith("/") ? sftp.cwd.slice(0, -1) : sftp.cwd;
        const nextPath = `${parentPath}/${nextName}`;
        await sftpRenameEntry(session.id, entry.path, nextPath);
        await refreshSftpDir(session, sftp.cwd);
      } catch (err) {
        sftp.error = parseErrorMessage(err);
        render();
      }
    });
    rowActions.appendChild(renameBtn);
    if (entry.kind === "file") {
      const editFileBtn = el("button", "btn btn-primary btn-sm", "Edit");
      editFileBtn.type = "button";
      editFileBtn.addEventListener("click", () => {
        void openRemoteFileEditor(session, entry.path, false);
      });
      rowActions.appendChild(editFileBtn);

      const dlBtn = el("button", "btn btn-secondary btn-sm", "Download");
      dlBtn.type = "button";
      dlBtn.addEventListener("click", async () => {
        try {
          const savePath = await pickSaveFile(entry.name);
          if (!savePath) return;
          sftp.busyMessage = `Downloading ${entry.name}...`;
          render();
          const bytes = await sftpDownloadFile(session.id, entry.path, savePath);
          sftp.busyMessage = null;
          announce(`Downloaded ${entry.name} (${formatBytes(bytes)})`);
          render();
        } catch (err) {
          sftp.busyMessage = null;
          sftp.error = parseErrorMessage(err);
          sftp.status = "error";
          render();
        }
      });
      rowActions.appendChild(dlBtn);
    }

    const delBtn = el("button", "btn btn-danger btn-sm", "Delete");
    delBtn.type = "button";
    delBtn.addEventListener("click", (e) => {
      openModal(
        {
          kind: "delete-sftp",
          sessionId: session.id,
          entry,
          busy: false,
        },
        e.currentTarget as HTMLElement
      );
    });
    rowActions.appendChild(delBtn);

    actTd.appendChild(rowActions);
    tr.appendChild(actTd);
    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  wrap.appendChild(table);
  panel.appendChild(wrap);
  return panel;
}

function buildModal(): HTMLElement | null {
  if (!state.modal) return null;

  const backdrop = el("div", "modal-backdrop");
  const card = el("div", "modal-card");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.setAttribute("aria-labelledby", "modal-title");

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeModal();
  });

  const modal = state.modal;

  if (modal.kind === "profile") {
    const editing = modal.editing;
    let protocol: HostProtocol = editing?.protocol ?? "ssh";
    let name = editing?.name ?? "";
    let host = editing?.host ?? "";
    let port = String(editing?.port ?? (protocol === "vnc" ? 5900 : 22));
    let username = editing?.username ?? "";
    let authType: AuthType = editing?.auth_type ?? "password";
    let keyPath = editing?.private_key_path ?? "";
    let tag = editing?.tag ?? "";
    let newSecret = "";
    let clearSavedSecret = false;
    let formError: string | null = null;
    let saving = false;

    const renderProfileModalBody = () => {
      card.replaceChildren();
      const header = el("div", "modal-header");
      const h2 = el(
        "h2",
        "modal-title",
        editing ? "Edit Host Profile" : "New Host Profile"
      );
      h2.id = "modal-title";
      const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
      closeBtn.type = "button";
      closeBtn.addEventListener("click", closeModal);
      header.appendChild(h2);
      header.appendChild(closeBtn);
      card.appendChild(header);

      if (formError) {
        const errBox = el("div", "state-box is-error");
        errBox.setAttribute("role", "alert");
        errBox.tabIndex = -1;
        errBox.appendChild(el("p", "state-title", "Could not save profile"));
        errBox.appendChild(el("p", "state-desc", formError));
        card.appendChild(errBox);
        requestAnimationFrame(() => errBox.focus());
      }

      const form = el("form");
      form.noValidate = true;
      const grid = el("div", "form-grid");

      const makeInput = (
        id: string,
        labelText: string,
        value: string,
        placeholder: string,
        onInput: (val: string) => void,
        type = "text",
        mono = false,
        full = false
      ) => {
        const grp = el("div", `field-group ${full ? "field-full" : ""}`);
        const lbl = el("label", "field-label", labelText);
        lbl.htmlFor = id;
        const inp = el("input", `input ${mono ? "input-mono" : ""}`);
        inp.id = id;
        inp.type = type;
        inp.value = value;
        inp.placeholder = placeholder;
        inp.addEventListener("input", () => onInput(inp.value));
        grp.appendChild(lbl);
        grp.appendChild(inp);
        return grp;
      };

      const isVncProfile = protocol === "vnc";
      const pGrp = el("div", "field-group field-full");
      pGrp.appendChild(el("span", "field-label", "Protocol"));
      const pSeg = el("div", "segmented-control");
      const pSshBtn = el("button", "segmented-btn", "SSH / SFTP");
      pSshBtn.type = "button";
      pSshBtn.setAttribute("aria-pressed", String(!isVncProfile));
      pSshBtn.addEventListener("click", () => {
        protocol = "ssh";
        if (port === "5900") port = "22";
        renderProfileModalBody();
      });
      const pVncBtn = el("button", "segmented-btn", "VNC Desktop");
      pVncBtn.type = "button";
      pVncBtn.setAttribute("aria-pressed", String(isVncProfile));
      pVncBtn.addEventListener("click", () => {
        protocol = "vnc";
        if (port === "22") port = "5900";
        renderProfileModalBody();
      });
      pSeg.appendChild(pSshBtn);
      pSeg.appendChild(pVncBtn);
      pGrp.appendChild(pSeg);
      grid.appendChild(pGrp);

      grid.appendChild(
        makeInput("mp-name", "Profile Name", name, isVncProfile ? "Office Windows PC" : "Production Web", (v) => {
          name = v;
        })
      );
      grid.appendChild(
        makeInput("mp-tag", "Tag (optional)", tag, isVncProfile ? "Windows" : "Production", (v) => {
          tag = v;
        })
      );
      grid.appendChild(
        makeInput(
          "mp-host",
          "Host / IP",
          host,
          isVncProfile ? "192.168.1.50" : "10.0.1.15",
          (v) => {
            host = v;
          },
          "text",
          true
        )
      );
      grid.appendChild(
        makeInput(
          "mp-port",
          "Port",
          port,
          isVncProfile ? "5900" : "22",
          (v) => {
            port = v;
          },
          "number",
          true
        )
      );
      if (!isVncProfile) {
      grid.appendChild(
        makeInput(
          "mp-user",
          "Username",
          username,
          "ubuntu",
          (v) => {
            username = v;
          },
          "text",
          true,
          true
        )
      );

      const authGrp = el("div", "field-group field-full");
      authGrp.appendChild(el("span", "field-label", "Authentication Method"));
      const seg = el("div", "segmented-control");
      const pwBtn = el("button", "segmented-btn", "Password");
      pwBtn.type = "button";
      pwBtn.setAttribute("aria-pressed", String(authType === "password"));
      pwBtn.addEventListener("click", () => {
        authType = "password";
        renderProfileModalBody();
      });
      const keyBtn = el("button", "segmented-btn", "Private Key");
      keyBtn.type = "button";
      keyBtn.setAttribute("aria-pressed", String(authType === "key"));
      keyBtn.addEventListener("click", () => {
        authType = "key";
        renderProfileModalBody();
      });
      seg.appendChild(pwBtn);
      seg.appendChild(keyBtn);
      authGrp.appendChild(seg);
      grid.appendChild(authGrp);

      if (authType === "key") {
        const keyGrp = el("div", "field-group field-full");
        const keyLbl = el("label", "field-label", "Private Key Path");
        keyLbl.htmlFor = "mp-key";
        const row = el("div", "input-with-btn");
        const keyInp = el("input", "input input-mono");
        keyInp.id = "mp-key";
        keyInp.type = "text";
        keyInp.placeholder = "~/.ssh/id_ed25519";
        keyInp.value = keyPath;
        keyInp.addEventListener("input", () => {
          keyPath = keyInp.value;
        });
        const browse = el("button", "btn btn-secondary", "Browse");
        browse.type = "button";
        browse.addEventListener("click", async () => {
          try {
            const picked = await pickLocalFile("Select SSH Private Key");
            if (picked) {
              keyPath = picked;
              keyInp.value = picked;
            }
          } catch (err) {
            formError = parseErrorMessage(err);
            renderProfileModalBody();
          }
        });
        row.appendChild(keyInp);
        row.appendChild(browse);
        keyGrp.appendChild(keyLbl);
        keyGrp.appendChild(row);
        grid.appendChild(keyGrp);
      }
      }

      const secGrp = el("div", "field-group field-full");
      const secLbl = el(
        "label",
        "field-label",
        isVncProfile
          ? "Saved VNC Password (optional)"
          : authType === "password"
            ? "Saved Password (optional)"
            : "Saved Key Passphrase (optional)"
      );
      secLbl.htmlFor = "mp-secret";
      const secInp = el("input", "input");
      secInp.id = "mp-secret";
      secInp.type = "password";
      secInp.value = newSecret;
      secInp.placeholder = editing?.saved_secret
        ? "Saved locally (leave blank to keep existing)"
        : "Leave blank to prompt when connecting";
      secInp.addEventListener("input", () => {
        newSecret = secInp.value;
      });
      secGrp.appendChild(secLbl);
      secGrp.appendChild(
        wrapPasswordInput(
          secInp,
          authType === "password" ? "saved password" : "saved key passphrase"
        )
      );
      grid.appendChild(secGrp);

      if (editing?.saved_secret) {
        const clrGrp = el("div", "field-group field-full");
        const clrLbl = el("label", "checkbox-row");
        const clrBox = el("input");
        clrBox.type = "checkbox";
        clrBox.checked = clearSavedSecret;
        clrBox.addEventListener("change", () => {
          clearSavedSecret = clrBox.checked;
        });
        clrLbl.appendChild(clrBox);
        clrLbl.appendChild(
          el("span", undefined, "Clear saved password / passphrase")
        );
        clrGrp.appendChild(clrLbl);
        grid.appendChild(clrGrp);
      }

      form.appendChild(grid);
      const actions = el("div", "form-actions");
      actions.style.marginTop = "16px";
      const cancelBtn = el("button", "btn btn-secondary", "Cancel");
      cancelBtn.type = "button";
      cancelBtn.disabled = saving;
      cancelBtn.addEventListener("click", closeModal);
      const saveBtn = el(
        "button",
        "btn btn-primary",
        saving ? "Saving..." : "Save Host"
      );
      saveBtn.type = "submit";
      saveBtn.disabled = saving;
      actions.appendChild(cancelBtn);
      actions.appendChild(saveBtn);
      form.appendChild(actions);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const parsedPort = Number.parseInt(port, 10);
        if (!host.trim()) {
          formError = "Host address is required.";
          renderProfileModalBody();
          return;
        }
        if (!isVncProfile && !username.trim()) {
          formError = "Username is required.";
          renderProfileModalBody();
          return;
        }
        if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
          formError = "Port must be between 1 and 65535.";
          renderProfileModalBody();
          return;
        }
        if (!isVncProfile && authType === "key" && !keyPath.trim()) {
          formError = "Private key path is required for key authentication.";
          renderProfileModalBody();
          return;
        }

        saving = true;
        renderProfileModalBody();
        try {
          await saveProfile({
            id: editing?.id,
            name:
              name.trim() ||
              (isVncProfile
                ? `VNC ${host.trim()}:${parsedPort}`
                : `${username.trim()}@${host.trim()}`),
            protocol,
            host: host.trim(),
            port: parsedPort,
            username: isVncProfile ? "" : username.trim(),
            auth_type: isVncProfile ? "password" : authType,
            private_key_path:
              !isVncProfile && authType === "key" ? keyPath.trim() : null,
            tag: tag.trim() || null,
            saved_secret: newSecret.length > 0 ? newSecret : null,
            keep_existing_secret: Boolean(
              editing?.saved_secret && !clearSavedSecret && newSecret.length === 0
            ),
          });
          await loadSavedProfiles();
          closeModal();
        } catch (err) {
          saving = false;
          formError = parseErrorMessage(err);
          renderProfileModalBody();
        }
      });

      card.appendChild(form);
    };

    renderProfileModalBody();
  } else if (modal.kind === "auth-prompt") {
    const profile = modal.profile;
    let secret = "";
    let rememberSecret = false;

    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", `Connect to ${profile.name}`);
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    card.appendChild(
      el(
        "p",
        "host-endpoint",
        `${profile.username}@${profile.host}:${profile.port}`
      )
    );

    if (modal.error) {
      const errBox = el("div", "state-box is-error");
      errBox.setAttribute("role", "alert");
      errBox.appendChild(el("p", "state-title", "Authentication or connection error"));
      errBox.appendChild(el("p", "state-desc", modal.error));
      card.appendChild(errBox);
    }

    const form = el("form");
    const grp = el("div", "field-group");
    const lbl = el(
      "label",
      "field-label",
      profile.auth_type === "password"
        ? "SSH Password"
        : "Private Key Passphrase (leave empty if unencrypted)"
    );
    lbl.htmlFor = "auth-secret-input";
    const inp = el("input", "input");
    inp.id = "auth-secret-input";
    inp.type = "password";
    inp.placeholder =
      profile.auth_type === "password" ? "Enter password" : "Optional passphrase";
    inp.addEventListener("input", () => {
      secret = inp.value;
    });
    grp.appendChild(lbl);
    grp.appendChild(
      wrapPasswordInput(
        inp,
        profile.auth_type === "password" ? "SSH password" : "key passphrase"
      )
    );
    form.appendChild(grp);

    const remGrp = el("div", "field-group");
    remGrp.style.marginTop = "10px";
    const remLbl = el("label", "checkbox-row");
    const remBox = el("input");
    remBox.type = "checkbox";
    remBox.checked = rememberSecret;
    remBox.addEventListener("change", () => {
      rememberSecret = remBox.checked;
    });
    remLbl.appendChild(remBox);
    remLbl.appendChild(
      el(
        "span",
        undefined,
        profile.auth_type === "password"
          ? "Save password locally for 1-click connect"
          : "Save passphrase locally for 1-click connect"
      )
    );
    remGrp.appendChild(remLbl);
    form.appendChild(remGrp);

    const actions = el("div", "form-actions");
    actions.style.marginTop = "16px";
    const cancelBtn = el("button", "btn btn-secondary", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.disabled = modal.busy;
    cancelBtn.addEventListener("click", closeModal);
    const goBtn = el(
      "button",
      "btn btn-primary",
      modal.busy ? "Connecting..." : "Open Session"
    );
    goBtn.type = "submit";
    goBtn.disabled = modal.busy;
    actions.appendChild(cancelBtn);
    actions.appendChild(goBtn);
    form.appendChild(actions);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      modal.busy = true;
      modal.error = null;
      render();
      const ok = await openSshSession(
        {
          host: profile.host,
          port: profile.port,
          username: profile.username,
          auth_type: profile.auth_type,
          password: profile.auth_type === "password" ? secret : null,
          private_key_path:
            profile.auth_type === "key" ? profile.private_key_path : null,
          passphrase:
            profile.auth_type === "key" && secret ? secret : null,
          cols: 100,
          rows: 30,
          profile_id: profile.id,
        },
        "profile"
      );
      if (ok) {
        if (rememberSecret && secret.length > 0) {
          await saveProfile({
            id: profile.id,
            name: profile.name,
            host: profile.host,
            port: profile.port,
            username: profile.username,
            auth_type: profile.auth_type,
            private_key_path: profile.private_key_path,
            tag: profile.tag,
            saved_secret: secret,
            keep_existing_secret: false,
          });
          await loadSavedProfiles();
        }
        closeModal();
      }
    });

    card.appendChild(form);
  } else if (modal.kind === "snippet") {
    const editing = modal.editing;
    let label = editing?.label ?? "";
    let command = editing?.command ?? modal.prefillCommand ?? "";
    let category = editing?.category ?? "";
    let autoEnter = editing?.auto_enter ?? true;
    let formError: string | null = null;
    let saving = false;

    const renderSnippetModalBody = () => {
      card.replaceChildren();
      const header = el("div", "modal-header");
      const h2 = el(
        "h2",
        "modal-title",
        editing ? "Edit Quick Command" : "New Quick Command"
      );
      h2.id = "modal-title";
      const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
      closeBtn.type = "button";
      closeBtn.addEventListener("click", closeModal);
      header.appendChild(h2);
      header.appendChild(closeBtn);
      card.appendChild(header);

      if (formError) {
        const errBox = el("div", "state-box is-error");
        errBox.setAttribute("role", "alert");
        errBox.tabIndex = -1;
        errBox.appendChild(el("p", "state-title", "Could not save command"));
        errBox.appendChild(el("p", "state-desc", formError));
        card.appendChild(errBox);
        requestAnimationFrame(() => errBox.focus());
      }

      const form = el("form");
      form.noValidate = true;
      const grid = el("div", "form-grid");

      const lblGrp = el("div", "field-group");
      const lblLbl = el("label", "field-label", "Button Label");
      lblLbl.htmlFor = "ms-label";
      const lblInp = el("input", "input");
      lblInp.id = "ms-label";
      lblInp.type = "text";
      lblInp.value = label;
      lblInp.placeholder = "Restart Nginx";
      lblInp.addEventListener("input", () => {
        label = lblInp.value;
      });
      lblGrp.appendChild(lblLbl);
      lblGrp.appendChild(lblInp);
      grid.appendChild(lblGrp);

      const catGrp = el("div", "field-group");
      const catLbl = el("label", "field-label", "Category (optional)");
      catLbl.htmlFor = "ms-category";
      const catInp = el("input", "input");
      catInp.id = "ms-category";
      catInp.type = "text";
      catInp.value = category;
      catInp.placeholder = "Web Server";
      catInp.addEventListener("input", () => {
        category = catInp.value;
      });
      catGrp.appendChild(catLbl);
      catGrp.appendChild(catInp);
      grid.appendChild(catGrp);

      const cmdGrp = el("div", "field-group field-full");
      const cmdLbl = el("label", "field-label", "SSH Command");
      cmdLbl.htmlFor = "ms-command";
      const cmdInp = el("input", "input input-mono");
      cmdInp.id = "ms-command";
      cmdInp.type = "text";
      cmdInp.value = command;
      cmdInp.placeholder = "sudo systemctl restart nginx";
      cmdInp.addEventListener("input", () => {
        command = cmdInp.value;
      });
      cmdGrp.appendChild(cmdLbl);
      cmdGrp.appendChild(cmdInp);
      grid.appendChild(cmdGrp);

      const runGrp = el("div", "field-group field-full");
      const runLbl = el("label", "checkbox-row");
      const runBox = el("input");
      runBox.type = "checkbox";
      runBox.checked = autoEnter;
      runBox.addEventListener("change", () => {
        autoEnter = runBox.checked;
      });
      runLbl.appendChild(runBox);
      runLbl.appendChild(
        el("span", undefined, "Run immediately (send Enter after command)")
      );
      runGrp.appendChild(runLbl);
      grid.appendChild(runGrp);

      form.appendChild(grid);
      const actions = el("div", "form-actions");
      actions.style.marginTop = "16px";
      const cancelBtn = el("button", "btn btn-secondary", "Cancel");
      cancelBtn.type = "button";
      cancelBtn.disabled = saving;
      cancelBtn.addEventListener("click", closeModal);
      const saveBtn = el(
        "button",
        "btn btn-primary",
        saving ? "Saving..." : "Save Command"
      );
      saveBtn.type = "submit";
      saveBtn.disabled = saving;
      actions.appendChild(cancelBtn);
      actions.appendChild(saveBtn);
      form.appendChild(actions);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!label.trim()) {
          formError = "Button label is required.";
          renderSnippetModalBody();
          return;
        }
        if (!command.trim()) {
          formError = "SSH command text is required.";
          renderSnippetModalBody();
          return;
        }
        saving = true;
        renderSnippetModalBody();
        try {
          await saveSnippet({
            id: editing?.id,
            label: label.trim(),
            command: command.trim(),
            auto_enter: autoEnter,
            category: category.trim() || null,
          });
          await loadSavedSnippets();
          closeModal();
        } catch (err) {
          saving = false;
          formError = parseErrorMessage(err);
          renderSnippetModalBody();
        }
      });

      card.appendChild(form);
    };

    renderSnippetModalBody();
  } else if (modal.kind === "delete-snippet") {
    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "Delete Quick Command");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    card.appendChild(
      el(
        "p",
        "state-desc",
        `Remove command "${modal.snippet.label}" (${modal.snippet.command})?`
      )
    );

    const actions = el("div", "form-actions");
    const cancelBtn = el("button", "btn btn-secondary", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", closeModal);
    const delBtn = el(
      "button",
      "btn btn-danger",
      modal.busy ? "Deleting..." : "Delete Command"
    );
    delBtn.type = "button";
    delBtn.disabled = modal.busy;
    delBtn.addEventListener("click", async () => {
      modal.busy = true;
      render();
      await deleteSnippet(modal.snippet.id);
      await loadSavedSnippets();
      closeModal();
    });
    actions.appendChild(cancelBtn);
    actions.appendChild(delBtn);
    card.appendChild(actions);
  } else if (modal.kind === "host-mismatch") {
    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "Host Key Verification Failed");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    card.appendChild(
      el(
        "p",
        "state-desc",
        `The SSH host key for ${modal.pendingReq.host}:${modal.pendingReq.port} does not match the previously trusted fingerprint. Only accept if the server was intentionally rebuilt.`
      )
    );

    const expBox = el("div", "fingerprint-box");
    expBox.textContent = `Trusted:  ${modal.expected}\nReceived: ${modal.actual}`;
    card.appendChild(expBox);

    const actions = el("div", "form-actions");
    const cancelBtn = el("button", "btn btn-secondary", "Abort Connection");
    cancelBtn.type = "button";
    cancelBtn.disabled = modal.busy;
    cancelBtn.addEventListener("click", closeModal);

    const trustBtn = el(
      "button",
      "btn btn-danger",
      modal.busy ? "Updating..." : "Trust New Key & Retry"
    );
    trustBtn.type = "button";
    trustBtn.disabled = modal.busy;
    trustBtn.addEventListener("click", async () => {
      modal.busy = true;
      render();
      await resetKnownHost(modal.pendingReq.host, modal.pendingReq.port);
      const req = modal.pendingReq;
      closeModal();
      await openSshSession(req, "quick");
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(trustBtn);
    card.appendChild(actions);
  } else if (modal.kind === "new-folder") {
    let folderName = "";
    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "Create Remote Folder");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    if (modal.error) {
      const errBox = el("div", "state-box is-error");
      errBox.setAttribute("role", "alert");
      errBox.appendChild(el("p", "state-desc", modal.error));
      card.appendChild(errBox);
    }

    const form = el("form");
    const grp = el("div", "field-group");
    const lbl = el("label", "field-label", `Folder name inside ${modal.cwd}`);
    lbl.htmlFor = "new-folder-name";
    const inp = el("input", "input input-mono");
    inp.id = "new-folder-name";
    inp.type = "text";
    inp.placeholder = "releases";
    inp.addEventListener("input", () => {
      folderName = inp.value;
    });
    grp.appendChild(lbl);
    grp.appendChild(inp);
    form.appendChild(grp);

    const actions = el("div", "form-actions");
    actions.style.marginTop = "16px";
    const cancelBtn = el("button", "btn btn-secondary", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", closeModal);
    const createBtn = el(
      "button",
      "btn btn-primary",
      modal.busy ? "Creating..." : "Create Folder"
    );
    createBtn.type = "submit";
    createBtn.disabled = modal.busy;
    actions.appendChild(cancelBtn);
    actions.appendChild(createBtn);
    form.appendChild(actions);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!folderName.trim()) {
        modal.error = "Folder name is required.";
        render();
        return;
      }
      modal.busy = true;
      modal.error = null;
      render();
      try {
        await sftpCreateDir(
          modal.sessionId,
          joinPosixPath(modal.cwd, folderName.trim())
        );
        const sess = state.sessions.get(modal.sessionId);
        closeModal();
        if (sess) await refreshSftpDir(sess, modal.cwd);
      } catch (err) {
        modal.busy = false;
        modal.error = parseErrorMessage(err);
        render();
      }
    });
    card.appendChild(form);
  } else if (modal.kind === "new-file") {
    let fileName = "";
    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "Create & Edit Remote File");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    if (modal.error) {
      const errBox = el("div", "state-box is-error");
      errBox.setAttribute("role", "alert");
      errBox.appendChild(el("p", "state-desc", modal.error));
      card.appendChild(errBox);
    }

    const form = el("form");
    const grp = el("div", "field-group");
    const lbl = el("label", "field-label", `File name inside ${modal.cwd}`);
    lbl.htmlFor = "new-file-name";
    const inp = el("input", "input input-mono");
    inp.id = "new-file-name";
    inp.type = "text";
    inp.placeholder = ".env";
    inp.addEventListener("input", () => {
      fileName = inp.value;
    });
    grp.appendChild(lbl);
    grp.appendChild(inp);
    form.appendChild(grp);

    const actions = el("div", "form-actions");
    actions.style.marginTop = "16px";
    const cancelBtn = el("button", "btn btn-secondary", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", closeModal);
    const createBtn = el("button", "btn btn-primary", "Open Editor");
    createBtn.type = "submit";
    actions.appendChild(cancelBtn);
    actions.appendChild(createBtn);
    form.appendChild(actions);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const trimmed = fileName.trim();
      if (!trimmed || trimmed.includes("/")) {
        modal.error = "Enter a valid file name without slashes.";
        render();
        return;
      }
      const sess = state.sessions.get(modal.sessionId);
      const targetPath = joinPosixPath(modal.cwd, trimmed);
      closeModal();
      if (sess) {
        await openRemoteFileEditor(sess, targetPath, true);
      }
    });
    card.appendChild(form);
  } else if (modal.kind === "discard-editor") {
    const sess = state.sessions.get(modal.sessionId);
    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "Unsaved File Changes");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    card.appendChild(
      el(
        "p",
        "state-desc",
        `Save your changes to "${sess?.sftp.editor?.path ?? "remote file"}" before returning to the file list?`
      )
    );

    const actions = el("div", "form-actions");
    const cancelBtn = el("button", "btn btn-secondary", "Keep Editing");
    cancelBtn.type = "button";
    cancelBtn.disabled = modal.busy;
    cancelBtn.addEventListener("click", closeModal);

    const discardBtn = el("button", "btn btn-danger", "Discard Changes");
    discardBtn.type = "button";
    discardBtn.disabled = modal.busy;
    discardBtn.addEventListener("click", () => {
      closeModal();
      if (sess) {
        const cwd = sess.sftp.cwd;
        sess.sftp.editor = null;
        void refreshSftpDir(sess, cwd || ".");
      }
    });

    const saveCloseBtn = el(
      "button",
      "btn btn-primary",
      modal.busy ? "Saving..." : "Save & Close"
    );
    saveCloseBtn.type = "button";
    saveCloseBtn.disabled = modal.busy;
    saveCloseBtn.addEventListener("click", async () => {
      if (!sess) {
        closeModal();
        return;
      }
      modal.busy = true;
      render();
      const saved = await saveRemoteFileEditor(sess);
      closeModal();
      if (saved) {
        const cwd = sess.sftp.cwd;
        sess.sftp.editor = null;
        await refreshSftpDir(sess, cwd || ".");
      }
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(discardBtn);
    actions.appendChild(saveCloseBtn);
    card.appendChild(actions);
  } else if (modal.kind === "switch-user") {
    const sess = state.sessions.get(modal.sessionId);
    let targetUser = "root";
    let method: SwitchMethod = "sudo";
    let password = "";
    let presetLabel = "";
    let formError: string | null = null;
    let formSuccess: string | null = null;
    let busy = false;

    const renderSwitchUserBody = () => {
      card.replaceChildren();
      const profile = sess ? getSessionProfile(sess) : null;

      const header = el("div", "modal-header");
      const h2 = el("h2", "modal-title", "Switch User / Multi-User");
      h2.id = "modal-title";
      const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
      closeBtn.type = "button";
      closeBtn.addEventListener("click", closeModal);
      header.appendChild(h2);
      header.appendChild(closeBtn);
      card.appendChild(header);

      if (!sess) {
        card.appendChild(el("p", "state-desc", "Session is no longer open."));
        return;
      }

      if (formError) {
        const errBox = el("div", "state-box is-error");
        errBox.setAttribute("role", "alert");
        errBox.tabIndex = -1;
        errBox.appendChild(el("p", "state-desc", formError));
        card.appendChild(errBox);
        requestAnimationFrame(() => errBox.focus());
      } else if (formSuccess) {
        const okBox = el("div", "state-box");
        okBox.setAttribute("role", "status");
        okBox.appendChild(el("p", "state-desc", formSuccess));
        card.appendChild(okBox);
      }

      const savedSection = el("div", "field-group");
      savedSection.appendChild(
        el(
          "span",
          "field-label",
          profile
            ? `Saved Switch Users for ${profile.name}`
            : `Saved Switch Users for ${sess.host}:${sess.port}`
        )
      );

      if (profile && profile.switch_users.length > 0) {
        for (const preset of profile.switch_users) {
          const item = el("div", "snippet-item");
          const row = el("div", "snippet-label-row");
          row.appendChild(
            el("span", "snippet-label", `${preset.label} (${preset.target_user})`)
          );
          const badges = el("div", "row-actions");
          if (preset.saved_password) {
            badges.appendChild(el("span", "snippet-mode-tag", "Password saved"));
          }
          badges.appendChild(
            el(
              "span",
              "snippet-mode-tag",
              preset.method === "ssh_tab" ? "New SSH Tab" : preset.method
            )
          );
          row.appendChild(badges);
          item.appendChild(row);

          const actRow = el("div", "row-actions");
          const useBtn = el("button", "btn btn-primary btn-sm", "Switch");
          useBtn.type = "button";
          useBtn.disabled = preset.method !== "ssh_tab" && !sess.connected;
          useBtn.addEventListener("click", async () => {
            closeModal();
            await executeSwitchUser(sess, preset, null);
          });

          const removeBtn = el("button", "btn btn-danger btn-sm", "Remove");
          removeBtn.type = "button";
          removeBtn.disabled = busy;
          removeBtn.addEventListener("click", async () => {
            busy = true;
            formError = null;
            formSuccess = null;
            renderSwitchUserBody();
            try {
              const next = profile.switch_users.filter((u) => u.id !== preset.id);
              await saveHostSwitchUsers(profile.id, next);
              await loadSavedProfiles();
              busy = false;
              formSuccess = `Removed "${preset.label}" from Switch Users.`;
              renderSwitchUserBody();
            } catch (err) {
              busy = false;
              formError = parseErrorMessage(err);
              renderSwitchUserBody();
            }
          });
          actRow.appendChild(useBtn);
          actRow.appendChild(removeBtn);
          item.appendChild(actRow);
          savedSection.appendChild(item);
        }
      } else {
        savedSection.appendChild(
          el(
            "p",
            "state-desc",
            "No saved Switch Users yet. Add a user below, then click Switch whenever you want to change user."
          )
        );
      }
      card.appendChild(savedSection);

      const form = el("form", "switch-user-divider");
      form.noValidate = true;
      const addHeading = el("span", "field-label", "Add Switch User");
      addHeading.style.display = "block";
      addHeading.style.marginBottom = "10px";
      form.appendChild(addHeading);

      const grid = el("div", "form-grid");

      const plGrp = el("div", "field-group field-full");
      const plLbl = el("label", "field-label", "Button Label (optional)");
      plLbl.htmlFor = "su-preset-label";
      const plInp = el("input", "input");
      plInp.id = "su-preset-label";
      plInp.type = "text";
      plInp.value = presetLabel;
      plInp.placeholder = `e.g. Root, Deploy, Admin (defaults to username)`;
      plInp.addEventListener("input", () => {
        presetLabel = plInp.value;
      });
      plGrp.appendChild(plLbl);
      plGrp.appendChild(plInp);
      grid.appendChild(plGrp);

      const uGrp = el("div", "field-group");
      const uLbl = el("label", "field-label", "Target Username");
      uLbl.htmlFor = "su-target-user";
      const uInp = el("input", "input input-mono");
      uInp.id = "su-target-user";
      uInp.type = "text";
      uInp.value = targetUser;
      uInp.placeholder = "root";
      uInp.addEventListener("input", () => {
        targetUser = uInp.value;
      });
      uGrp.appendChild(uLbl);
      uGrp.appendChild(uInp);
      grid.appendChild(uGrp);

      const mGrp = el("div", "field-group");
      const mLbl = el("label", "field-label", "Switch Method");
      mLbl.htmlFor = "su-method";
      const mSel = el("select", "select");
      mSel.id = "su-method";
      for (const opt of [
        { v: "sudo", t: "sudo -iu (current terminal)" },
        { v: "su", t: "su - (current terminal)" },
        { v: "ssh_tab", t: "New SSH Tab as user" },
      ] as Array<{ v: SwitchMethod; t: string }>) {
        const option = el("option", undefined, opt.t);
        option.value = opt.v;
        option.selected = method === opt.v;
        mSel.appendChild(option);
      }
      mSel.addEventListener("change", () => {
        method = mSel.value as SwitchMethod;
      });
      mGrp.appendChild(mLbl);
      mGrp.appendChild(mSel);
      grid.appendChild(mGrp);

      const pwGrp = el("div", "field-group field-full");
      const pwLbl = el(
        "label",
        "field-label",
        "Password (optional, leave empty to type in terminal)"
      );
      pwLbl.htmlFor = "su-password";
      const pwInp = el("input", "input");
      pwInp.id = "su-password";
      pwInp.type = "password";
      pwInp.value = password;
      pwInp.placeholder = "Optional sudo / su / SSH password";
      pwInp.addEventListener("input", () => {
        password = pwInp.value;
      });
      pwGrp.appendChild(pwLbl);
      pwGrp.appendChild(wrapPasswordInput(pwInp, "switch user password"));
      grid.appendChild(pwGrp);

      form.appendChild(grid);
      const actions = el("div", "form-actions");
      actions.style.marginTop = "16px";
      const cancelBtn = el("button", "btn btn-secondary", "Close");
      cancelBtn.type = "button";
      cancelBtn.disabled = busy;
      cancelBtn.addEventListener("click", closeModal);
      const addBtn = el(
        "button",
        "btn btn-primary",
        busy ? "Saving..." : "Add Switch User"
      );
      addBtn.type = "submit";
      addBtn.disabled = busy;
      actions.appendChild(cancelBtn);
      actions.appendChild(addBtn);
      form.appendChild(actions);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const trimmedUser = targetUser.trim();
        if (!trimmedUser) {
          formError = "Target username is required.";
          formSuccess = null;
          renderSwitchUserBody();
          return;
        }
        const preset: SwitchUserPreset = {
          id: crypto.randomUUID(),
          label: presetLabel.trim() || trimmedUser,
          target_user: trimmedUser,
          method,
          saved_password: password.length > 0 ? password : null,
        };

        busy = true;
        formError = null;
        formSuccess = null;
        renderSwitchUserBody();
        try {
          let targetProfile = profile;
          if (!targetProfile) {
            targetProfile = await saveProfile({
              id: undefined,
              name: `${sess.username}@${sess.host}`,
              host: sess.host,
              port: sess.port,
              username: sess.username,
              auth_type: sess.lastRequest.auth_type,
              private_key_path: sess.lastRequest.private_key_path,
              tag: null,
              saved_secret: null,
            });
            sess.profileId = targetProfile.id;
          }
          await saveHostSwitchUsers(targetProfile.id, [
            ...targetProfile.switch_users,
            preset,
          ]);
          await loadSavedProfiles();
          busy = false;
          presetLabel = "";
          targetUser = "";
          password = "";
          formSuccess = `Added "${preset.label}" (${preset.target_user}). Click Switch above to use it.`;
          announce(`Added switch user ${preset.label}`);
          renderSwitchUserBody();
        } catch (err) {
          busy = false;
          formError = parseErrorMessage(err);
          renderSwitchUserBody();
        }
      });

      card.appendChild(form);
    };

    renderSwitchUserBody();
  } else if (modal.kind === "clear-history") {
    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "Clear Terminal History");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    const scopeDesc = modal.username
      ? `for user "${modal.username}"${modal.host ? ` on ${modal.host}:${modal.port}` : ""}`
      : modal.host
        ? `for all users on ${modal.host}:${modal.port}`
        : "across all servers and users";

    card.appendChild(
      el(
        "p",
        "state-desc",
        `Remove recorded terminal command history ${scopeDesc}?`
      )
    );

    const actions = el("div", "form-actions");
    const cancelBtn = el("button", "btn btn-secondary", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.disabled = modal.busy;
    cancelBtn.addEventListener("click", closeModal);

    const clrBtn = el(
      "button",
      "btn btn-danger",
      modal.busy ? "Clearing..." : "Clear History"
    );
    clrBtn.type = "button";
    clrBtn.disabled = modal.busy;
    clrBtn.addEventListener("click", async () => {
      modal.busy = true;
      render();
      await clearTerminalHistory(modal.host, modal.port, modal.username);
      await loadTerminalHistory();
      closeModal();
    });
    actions.appendChild(cancelBtn);
    actions.appendChild(clrBtn);
    card.appendChild(actions);
  } else if (modal.kind === "delete-profile") {
    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "Delete Host Profile");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    card.appendChild(
      el(
        "p",
        "state-desc",
        `Remove "${modal.profile.name}" (${modal.profile.username}@${modal.profile.host}) from saved hosts?`
      )
    );

    const actions = el("div", "form-actions");
    const cancelBtn = el("button", "btn btn-secondary", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", closeModal);
    const delBtn = el(
      "button",
      "btn btn-danger",
      modal.busy ? "Deleting..." : "Delete Host"
    );
    delBtn.type = "button";
    delBtn.disabled = modal.busy;
    delBtn.addEventListener("click", async () => {
      modal.busy = true;
      render();
      await deleteProfile(modal.profile.id);
      await loadSavedProfiles();
      closeModal();
    });
    actions.appendChild(cancelBtn);
    actions.appendChild(delBtn);
    card.appendChild(actions);
  } else if (modal.kind === "delete-sftp") {
    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "Delete Remote Entry");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    card.appendChild(
      el(
        "p",
        "state-desc",
        `Permanently remove ${modal.entry.kind === "dir" ? "directory" : "file"} "${modal.entry.path}" from the remote server?`
      )
    );

    const actions = el("div", "form-actions");
    const cancelBtn = el("button", "btn btn-secondary", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", closeModal);
    const delBtn = el(
      "button",
      "btn btn-danger",
      modal.busy ? "Deleting..." : "Delete Remote Entry"
    );
    delBtn.type = "button";
    delBtn.disabled = modal.busy;
    delBtn.addEventListener("click", async () => {
      modal.busy = true;
      render();
      const sess = state.sessions.get(modal.sessionId);
      try {
        await sftpRemoveEntry(
          modal.sessionId,
          modal.entry.path,
          modal.entry.kind === "dir"
        );
        closeModal();
        if (sess) await refreshSftpDir(sess, sess.sftp.cwd);
      } catch (err) {
        closeModal();
        if (sess) {
          sess.sftp.status = "error";
          sess.sftp.error = parseErrorMessage(err);
          render();
        }
      }
    });
    actions.appendChild(cancelBtn);
    actions.appendChild(delBtn);
    card.appendChild(actions);
  } else if (modal.kind === "app-update") {
    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "RelaySSH Updates");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.disabled = modal.status === "downloading";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    if (modal.status === "checking") {
      card.appendChild(
        el("p", "state-desc", "Checking GitHub Releases for a newer version...")
      );
    } else if (modal.status === "up-to-date") {
      card.appendChild(
        el("p", "state-desc", "RelaySSH is already on the latest version (v0.1.0).")
      );
      const actions = el("div", "form-actions");
      const recheckBtn = el("button", "btn btn-secondary", "Check Again");
      recheckBtn.type = "button";
      recheckBtn.addEventListener("click", () => {
        void runUpdateCheck(modal);
      });
      const okBtn = el("button", "btn btn-primary", "Done");
      okBtn.type = "button";
      okBtn.addEventListener("click", closeModal);
      actions.appendChild(recheckBtn);
      actions.appendChild(okBtn);
      card.appendChild(actions);
    } else if (modal.status === "available" && modal.update) {
      card.appendChild(
        el(
          "p",
          "state-desc",
          `Version ${modal.update.version} is ready to install (current: ${modal.update.currentVersion}).`
        )
      );
      if (modal.update.body) {
        card.appendChild(el("div", "update-notes-box", modal.update.body));
      }
      const actions = el("div", "form-actions");
      const laterBtn = el("button", "btn btn-secondary", "Later");
      laterBtn.type = "button";
      laterBtn.addEventListener("click", closeModal);
      const installBtn = el("button", "btn btn-primary", "Download & Install");
      installBtn.type = "button";
      installBtn.addEventListener("click", () => {
        void installAppUpdate(modal);
      });
      actions.appendChild(laterBtn);
      actions.appendChild(installBtn);
      card.appendChild(actions);
    } else if (modal.status === "downloading") {
      const pct =
        modal.totalBytes && modal.totalBytes > 0
          ? Math.min(100, Math.round((modal.downloadedBytes / modal.totalBytes) * 100))
          : null;
      card.appendChild(
        el(
          "p",
          "state-desc",
          pct !== null
            ? `Downloading update (${pct}%)... RelaySSH will restart automatically once installed.`
            : "Downloading and verifying update package..."
        )
      );
      const wrap = el("div", "update-progress-wrap");
      const track = el("div", "update-progress-track");
      const fill = el("div", "update-progress-fill");
      fill.style.width = `${pct ?? 35}%`;
      track.appendChild(fill);
      wrap.appendChild(track);
      card.appendChild(wrap);
    } else if (modal.status === "error") {
      const errBox = el("div", "alert alert-error", modal.error ?? "Unable to check for updates.");
      errBox.setAttribute("role", "alert");
      card.appendChild(errBox);
      const actions = el("div", "form-actions");
      const retryBtn = el("button", "btn btn-secondary", "Retry");
      retryBtn.type = "button";
      retryBtn.addEventListener("click", () => {
        void runUpdateCheck(modal);
      });
      const closeAction = el("button", "btn btn-primary", "Close");
      closeAction.type = "button";
      closeAction.addEventListener("click", closeModal);
      actions.appendChild(retryBtn);
      actions.appendChild(closeAction);
      card.appendChild(actions);
    }
  } else if (modal.kind === "vnc-password") {
    const vncSess = state.vncSessions.get(modal.sessionId);
    let vncPassword = "";

    const header = el("div", "modal-header");
    const h2 = el("h2", "modal-title", "VNC Password Required");
    h2.id = "modal-title";
    const closeBtn = el("button", "btn btn-secondary btn-sm", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    header.appendChild(h2);
    header.appendChild(closeBtn);
    card.appendChild(header);

    card.appendChild(
      el(
        "p",
        "state-desc",
        vncSess
          ? `Enter the VNC password for ${vncSess.host}:${vncSess.port}.`
          : "VNC session is no longer open."
      )
    );

    if (vncSess) {
      const form = el("form");
      form.noValidate = true;
      const grp = el("div", "field-group");
      const lbl = el("label", "field-label", "VNC Password");
      lbl.htmlFor = "vnc-modal-password";
      const inp = el("input", "input");
      inp.id = "vnc-modal-password";
      inp.type = "password";
      inp.placeholder = "Enter VNC password";
      inp.addEventListener("input", () => {
        vncPassword = inp.value;
      });
      grp.appendChild(lbl);
      grp.appendChild(wrapPasswordInput(inp, "VNC password"));
      form.appendChild(grp);

      const actions = el("div", "form-actions");
      actions.style.marginTop = "16px";
      const cancelBtn = el("button", "btn btn-secondary", "Cancel");
      cancelBtn.type = "button";
      cancelBtn.addEventListener("click", () => {
        closeModal();
        void closeSessionTab(vncSess.id);
      });
      const okBtn = el("button", "btn btn-primary", "Authenticate");
      okBtn.type = "submit";
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      form.appendChild(actions);

      form.addEventListener("submit", (e) => {
        e.preventDefault();
        vncSess.password = vncPassword;
        vncSess.rfb?.sendCredentials({ password: vncPassword });
        closeModal();
      });
      card.appendChild(form);
    }
  }

  backdrop.appendChild(card);
  return backdrop;
}

function buildVncSessionStage(session: VncSessionState): HTMLElement {
  const wrap = el("div", "vnc-stage");

  const toolbar = el("div", "vnc-toolbar");
  const meta = el("div", "vnc-toolbar-meta");
  const dot = el(
    "span",
    `status-dot ${session.status === "connected" ? "is-ok" : "is-err"}`
  );
  meta.appendChild(dot);
  meta.appendChild(el("span", "protocol-pill", "VNC"));
  meta.appendChild(
    el("span", "session-endpoint", `${session.host}:${session.port}`)
  );
  meta.appendChild(
    el(
      "span",
      "host-tag",
      session.status === "connected"
        ? "Connected"
        : session.status === "connecting"
          ? "Connecting..."
          : session.status === "error"
            ? "Error"
            : "Disconnected"
    )
  );
  toolbar.appendChild(meta);

  const actions = el("div", "vnc-toolbar-actions");

  const fitBtn = el(
    "button",
    `btn btn-sm ${session.scaleViewport ? "btn-primary" : "btn-secondary"}`,
    "Fit to Window"
  );
  fitBtn.type = "button";
  fitBtn.setAttribute("aria-pressed", String(session.scaleViewport));
  fitBtn.addEventListener("click", () => {
    session.scaleViewport = !session.scaleViewport;
    if (session.rfb) session.rfb.scaleViewport = session.scaleViewport;
    render();
  });
  actions.appendChild(fitBtn);

  const viewOnlyBtn = el(
    "button",
    `btn btn-sm ${session.viewOnly ? "btn-primary" : "btn-secondary"}`,
    session.viewOnly ? "View Only: On" : "View Only"
  );
  viewOnlyBtn.type = "button";
  viewOnlyBtn.setAttribute("aria-pressed", String(session.viewOnly));
  viewOnlyBtn.addEventListener("click", () => {
    session.viewOnly = !session.viewOnly;
    if (session.rfb) session.rfb.viewOnly = session.viewOnly;
    render();
  });
  actions.appendChild(viewOnlyBtn);

  const cadBtn = el("button", "btn btn-secondary btn-sm", "Ctrl+Alt+Del");
  cadBtn.type = "button";
  cadBtn.disabled = session.status !== "connected";
  cadBtn.addEventListener("click", () => {
    session.rfb?.sendCtrlAltDel();
    session.rfb?.focus();
  });
  actions.appendChild(cadBtn);

  const fsBtn = el("button", "btn btn-secondary btn-sm", "Fullscreen");
  fsBtn.type = "button";
  fsBtn.disabled = session.status !== "connected";
  fsBtn.addEventListener("click", () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void session.viewportEl.requestFullscreen?.();
    }
  });
  actions.appendChild(fsBtn);

  if (session.status === "connected" || session.status === "connecting") {
    const discBtn = el("button", "btn btn-danger btn-sm", "Disconnect");
    discBtn.type = "button";
    discBtn.addEventListener("click", () => {
      session.rfb?.disconnect();
    });
    actions.appendChild(discBtn);
  } else {
    const recBtn = el("button", "btn btn-primary btn-sm", "Reconnect");
    recBtn.type = "button";
    recBtn.addEventListener("click", () => {
      void reconnectVncSession(session);
    });
    actions.appendChild(recBtn);
  }

  toolbar.appendChild(actions);
  wrap.appendChild(toolbar);

  const shell = el("div", "vnc-viewport-shell");
  shell.appendChild(session.viewportEl);

  if (session.status !== "connected") {
    const overlay = el("div", "vnc-overlay-banner");
    const box = el("div", "vnc-overlay-card");
    box.appendChild(
      el(
        "h3",
        "state-title",
        session.status === "connecting"
          ? "Connecting to VNC Desktop..."
          : session.status === "error"
            ? "VNC Connection Error"
            : "VNC Disconnected"
      )
    );
    box.appendChild(
      el(
        "p",
        "state-desc",
        session.statusMessage ??
          "Ensure TightVNC, TigerVNC, or UltraVNC Server is running on the remote Windows machine."
      )
    );
    if (session.status !== "connecting") {
      const btnRow = el("div", "form-actions");
      const retry = el("button", "btn btn-primary btn-sm", "Reconnect");
      retry.type = "button";
      retry.addEventListener("click", () => {
        void reconnectVncSession(session);
      });
      btnRow.appendChild(retry);
      box.appendChild(btnRow);
    }
    overlay.appendChild(box);
    shell.appendChild(overlay);
  }

  wrap.appendChild(shell);
  return wrap;
}

function render(): void {
  if (releaseFocusTrap) {
    releaseFocusTrap();
    releaseFocusTrap = null;
  }

  const fragment = document.createDocumentFragment();
  fragment.appendChild(buildHeader());

  const body = el(
    "div",
    `workspace-body ${state.railCollapsed ? "is-rail-collapsed" : ""} ${
      state.mobileDrawerOpen ? "is-mobile-drawer-open" : ""
    }`
  );

  body.appendChild(buildHostRail());

  const drawerBackdrop = el("div", "drawer-backdrop");
  drawerBackdrop.addEventListener("click", () => {
    state.mobileDrawerOpen = false;
    render();
  });
  body.appendChild(drawerBackdrop);

  const stage = el("main", "workspace-stage");
  stage.id = "workspace-stage";
  stage.tabIndex = -1;

  if (!isTauriRuntime()) {
    const notice = el("div", "preview-notice");
    notice.appendChild(
      el(
        "span",
        undefined,
        "Browser preview mode: host profiles save locally, while live SSH and SFTP require the Tauri desktop window."
      )
    );
    stage.appendChild(notice);
  }

  const activeSession =
    state.activeView !== "connect"
      ? state.sessions.get(state.activeView)
      : undefined;
  const activeVncSession =
    state.activeView !== "connect"
      ? state.vncSessions.get(state.activeView)
      : undefined;

  if (activeSession) {
    stage.appendChild(buildActiveSessionStage(activeSession));
  } else if (activeVncSession) {
    stage.appendChild(buildVncSessionStage(activeVncSession));
  } else {
    stage.appendChild(buildQuickConnectStage());
  }

  body.appendChild(stage);
  fragment.appendChild(body);

  const modalNode = buildModal();
  if (modalNode) {
    fragment.appendChild(modalNode);
  }

  appRoot.replaceChildren(fragment);

  if (modalNode) {
    const card = modalNode.querySelector<HTMLElement>(".modal-card");
    if (card) {
      releaseFocusTrap = trapFocus(card, closeModal);
    }
  }
}

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
    const active = state.sessions.get(state.activeView);
    if (active && active.mode === "terminal" && !state.modal) {
      e.preventDefault();
      active.findOpen = true;
      render();
      requestAnimationFrame(() => {
        document.getElementById(`term-find-input-${active.id}`)?.focus();
      });
    }
    return;
  }
  if (e.key !== "Escape") return;
  if (state.modal) {
    e.preventDefault();
    closeModal();
    return;
  }
  if (state.mobileDrawerOpen) {
    e.preventDefault();
    state.mobileDrawerOpen = false;
    render();
  }
});

async function bootstrap(): Promise<void> {
  render();
  await Promise.all([
    loadSavedProfiles(),
    loadSavedSnippets(),
    loadTerminalHistory(),
  ]);

  await onSshClosed(({ session_id, reason }) => {
    const session = state.sessions.get(session_id);
    if (!session) return;
    session.connected = false;
    session.disconnectReason = reason;
    session.terminal.writeln(`\r\n[Session closed: ${reason}]`);
    announce(`SSH session ${session.label} closed`);
    render();
  });

  if (isTauriRuntime()) {
    setTimeout(() => {
      void checkForAppUpdate()
        .then((update) => {
          if (update) {
            state.availableUpdate = update;
            render();
          }
        })
        .catch(() => {
          // Silent background check: ignore when offline or endpoint is not configured yet
        });
    }, 4000);
  }
}

async function openUpdateModal(trigger: HTMLElement | null): Promise<void> {
  if (state.availableUpdate) {
    openModal(
      {
        kind: "app-update",
        status: "available",
        update: state.availableUpdate,
        downloadedBytes: 0,
        totalBytes: null,
        error: null,
      },
      trigger
    );
    return;
  }

  const modalState: Extract<ModalState, { kind: "app-update" }> = {
    kind: "app-update",
    status: "checking",
    update: null,
    downloadedBytes: 0,
    totalBytes: null,
    error: null,
  };
  openModal(modalState, trigger);
  await runUpdateCheck(modalState);
}

async function runUpdateCheck(
  modalState: Extract<ModalState, { kind: "app-update" }>
): Promise<void> {
  modalState.status = "checking";
  modalState.error = null;
  render();

  try {
    const update = await checkForAppUpdate();
    if (update) {
      state.availableUpdate = update;
      modalState.update = update;
      modalState.status = "available";
      announce(`Update version ${update.version} available`);
    } else {
      state.availableUpdate = null;
      modalState.update = null;
      modalState.status = "up-to-date";
      announce("RelaySSH is up to date");
    }
  } catch (err) {
    modalState.status = "error";
    modalState.error = parseErrorMessage(err);
  }
  render();
}

async function installAppUpdate(
  modalState: Extract<ModalState, { kind: "app-update" }>
): Promise<void> {
  const update = modalState.update;
  if (!update) return;
  modalState.status = "downloading";
  modalState.downloadedBytes = 0;
  modalState.totalBytes = null;
  render();

  try {
    await update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        modalState.totalBytes = event.data.contentLength ?? null;
        render();
      } else if (event.event === "Progress") {
        modalState.downloadedBytes += event.data.chunkLength;
        render();
      } else if (event.event === "Finished") {
        modalState.totalBytes = modalState.downloadedBytes || 1;
        render();
      }
    });
    await relaunchApp();
  } catch (err) {
    modalState.status = "error";
    modalState.error = parseErrorMessage(err);
    render();
  }
}

void bootstrap();
