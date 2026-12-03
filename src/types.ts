export type HostProtocol = "ssh" | "vnc";

export type AuthType = "password" | "key";

export type SwitchMethod = "sudo" | "su" | "ssh_tab";

export interface SwitchUserPreset {
  id: string;
  label: string;
  target_user: string;
  method: SwitchMethod;
  saved_password: string | null;
}

export interface HostProfile {
  id: string;
  name: string;
  protocol?: HostProtocol;
  host: string;
  port: number;
  username: string;
  auth_type: AuthType;
  private_key_path: string | null;
  tag: string | null;
  saved_secret: string | null;
  switch_users: SwitchUserPreset[];
  last_connected_at: number | null;
}

export interface UpsertProfileInput {
  id?: string;
  name: string;
  protocol?: HostProtocol;
  host: string;
  port: number;
  username: string;
  auth_type: AuthType;
  private_key_path: string | null;
  tag: string | null;
  saved_secret?: string | null;
  keep_existing_secret?: boolean;
  switch_users?: SwitchUserPreset[];
}

export interface CommandSnippet {
  id: string;
  label: string;
  command: string;
  auto_enter: boolean;
  category: string | null;
}

export interface UpsertSnippetInput {
  id?: string;
  label: string;
  command: string;
  auto_enter: boolean;
  category: string | null;
}

export interface TerminalHistoryEntry {
  id: string;
  host: string;
  port: number;
  username: string;
  command: string;
  executed_at: number;
}

export interface ConnectRequest {
  host: string;
  port: number;
  username: string;
  auth_type: AuthType;
  password: string | null;
  private_key_path: string | null;
  passphrase: string | null;
  cols: number;
  rows: number;
  profile_id: string | null;
}

export type HostTrustStatus =
  | "trusted"
  | "newly_trusted"
  | { mismatch: { expected: string; actual: string } };

export interface ConnectResult {
  session_id: string;
  host: string;
  port: number;
  username: string;
  fingerprint: string;
  host_status: HostTrustStatus;
}

export interface SshOutputEvent {
  session_id: string;
  data: number[];
}

export interface SshClosedEvent {
  session_id: string;
  reason: string;
}

export interface SftpEntry {
  name: string;
  path: string;
  kind: "dir" | "file" | "symlink" | "other";
  size: number;
  modified: number | null;
  permissions: string;
}

export interface SftpListResult {
  cwd: string;
  entries: SftpEntry[];
}

export interface VncBridgeInfo {
  bridge_id: string;
  ws_url: string;
  host: string;
  port: number;
}
