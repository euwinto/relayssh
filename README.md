<div align="center">

<img src="src-tauri/icons/128x128.png" alt="RelaySSH Icon" width="76" height="76" />

# RelaySSH

**Fast native desktop client for SSH, SFTP, and VNC Remote Desktop.**

[Download](https://github.com/euwinto/relayssh/releases/latest) · [Features](#features) · [Install](#download--install) · [VNC Setup](#vnc-remote-desktop) · [Shortcuts](#keyboard-shortcuts) · [Build](#build-from-source)

[![Latest Release](https://img.shields.io/github/v/release/euwinto/relayssh?style=flat-square&color=ff7a3d&label=release)](https://github.com/euwinto/relayssh/releases/latest)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20Ubuntu%20%7C%20macOS-0e1013?style=flat-square)](https://github.com/euwinto/relayssh/releases/latest)
[![Rust + Tauri v2](https://img.shields.io/badge/built%20with-Rust%20%2B%20Tauri%20v2-24292f?style=flat-square&logo=rust&logoColor=ff7a3d)](src-tauri/Cargo.toml)
[![Protocols](https://img.shields.io/badge/protocols-SSH%20%7C%20SFTP%20%7C%20VNC-1f6feb?style=flat-square)](#features)

</div>

---

**RelaySSH** is a lightweight cross-platform desktop remote workspace built with Rust (`russh`, `russh-sftp`, `tokio-tungstenite`) and Tauri v2. Manage saved Linux and Windows servers, run low-latency SSH terminals, edit remote config files like a local editor, switch users without retyping credentials, and open embedded VNC desktops in the same window.

<p align="center">
  <img src="docs/screenshot-main.png" alt="RelaySSH desktop workspace showing saved hosts, SSH/SFTP and VNC Desktop protocol selector, and password visibility toggle" width="100%" />
</p>

## Features

| Area | What it does |
|:--|:--|
| **Low-latency SSH Terminal** | Interactive `xterm.js` tabs backed by native Rust `russh` with `TCP_NODELAY`, raw binary IPC channels, and per-session write coalescing. |
| **SFTP Browser & Inline Editor** | Browse remote folders, upload/download files, create folders or new files, and edit remote text files directly with `Ctrl+S` (no `nano` or `vim` needed). |
| **Embedded VNC Desktop** | Connect to Windows or Linux VNC servers (TightVNC, TigerVNC, UltraVNC, x11vnc) directly inside a RelaySSH tab with Fit to Window, View Only, `Ctrl+Alt+Del`, and Fullscreen. |
| **Saved Hosts & 1-Click Connect** | Store SSH and VNC host profiles locally with optional saved password or key passphrase, environment tags, search filter, and Show/Hide password toggles everywhere. |
| **Multi-User / Switch User** | Save per-server Switch User presets (`sudo -iu`, `su -`, or `New SSH Tab`) inside the Switch User modal and switch accounts in 1 click. |
| **Quick Commands & Per-User History** | Save frequently used shell snippets for 1-click execution, plus automatic per-user command history with user filter and terminal output search (`Ctrl+Shift+F`). |
| **Built-in Auto-Update** | Checks GitHub Releases automatically and installs signed updates directly from the **Updates** button in the header on Windows, Linux (AppImage), and macOS. |

## Download & Install

Download the latest release for your OS from the [Releases](https://github.com/euwinto/relayssh/releases/latest) page.

### Windows (x64)
1. Download `RelaySSH_<version>_x64-setup.exe`.
2. Double-click the installer to install RelaySSH.
3. If Windows SmartScreen shows *"Windows protected your PC"*, click **More info** -> **Run anyway**.
4. Launch **RelaySSH** from the Start Menu.

### Ubuntu / Debian (Linux x64)
- **Option A: `.deb` package (recommended for Ubuntu/Debian)**
  ```bash
  sudo apt install ./RelaySSH_<version>_amd64.deb
  ```
- **Option B: `.AppImage` (portable + supports in-app Auto-Update)**
  ```bash
  chmod +x RelaySSH_<version>_amd64.AppImage
  ./RelaySSH_<version>_amd64.AppImage
  ```

### macOS (Apple Silicon & Intel)
1. Download the `.dmg` for your Mac (`aarch64` for Apple Silicon M1/M2/M3/M4, or `x64` for Intel).
2. Open the `.dmg` and drag **RelaySSH** into **Applications**.
3. On first launch, if macOS Gatekeeper blocks the unsigned app, run once in Terminal:
   ```bash
   xattr -cr /Applications/RelaySSH.app
   ```
   Then open **RelaySSH** normally.

> **Updating RelaySSH:** Open the app and click **Updates** in the top-right bar (an orange dot appears automatically when a new version is published), then click **Download & Install**.

## VNC Remote Desktop

RelaySSH includes a built-in local TCP-to-WebSocket VNC bridge, so no external proxy server is required.

1. On the target machine, run a VNC server (Windows: **TightVNC**, **TigerVNC**, or **UltraVNC**; Linux: **TigerVNC** or **x11vnc**) on port `5900`.
2. Allow TCP port `5900` in the target machine's firewall.
3. In RelaySSH, select **VNC Desktop** in **Quick Connect** or **New Host**, enter the target IP, port `5900`, and VNC password, then click **Connect VNC**.

## Keyboard Shortcuts

| Shortcut | Action |
|:--|:--|
| `Ctrl + Shift + F` | Open terminal output Find bar |
| `Ctrl + S` | Save active file in the inline SFTP editor |
| `Escape` | Close active modal, drawer, or Find bar |
| `Arrow Left / Right` | Switch between open session tabs |

## Tech Stack

- **Backend:** Rust, Tauri v2, `russh`, `russh-sftp`, `tokio`, `tokio-tungstenite`
- **Frontend:** TypeScript, Vite, `@xterm/xterm`, `@novnc/novnc`
- **Packaging & Updates:** NSIS (Windows), `.deb` / `.AppImage` (Ubuntu/Linux), `.dmg` (macOS) + `tauri-plugin-updater` signed releases via GitHub Actions

## Build from Source

### Prerequisites
- [Node.js](https://nodejs.org/) 20+
- [Rust](https://rustup.rs/) stable toolchain
- **Windows:** WebView2 Runtime (built into Windows 10/11)
- **Ubuntu/Debian:** `sudo apt install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`
- **macOS:** Xcode Command Line Tools (`xcode-select --install`)

### Development & Build
```bash
npm install
npm run tauri dev
```

Build a production bundle for your current OS:
```bash
npm run tauri build
```

Run Rust unit tests and frontend typecheck:
```bash
cargo test --manifest-path src-tauri/Cargo.toml
npm run build
```

## Security Notes

- Host profiles, saved credentials, snippets, and command history are stored locally on your machine in your user app data directory.
- SSH host fingerprints use Trust-On-First-Use (TOFU) verification and warn on key mismatch.
- Auto-update packages are cryptographically verified against the public key embedded in `src-tauri/tauri.conf.json`.
