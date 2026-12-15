mod profiles;
mod ssh;
mod vnc;

use profiles::{
    clear_terminal_history, delete_profile, delete_snippet, list_profiles, list_snippets,
    list_terminal_history, record_terminal_history, reset_known_host, save_host_switch_users,
    save_profile, save_snippet,
};
use ssh::{
    connect_ssh, disconnect_ssh, resize_ssh_pty, send_ssh_input, sftp_create_dir,
    sftp_download_file, sftp_list_dir, sftp_read_text_file, sftp_remove_entry, sftp_rename_entry, sftp_upload_file,
    sftp_write_text_file, sftp_login_as, SshManager,
};
use vnc::{close_vnc_bridge, open_vnc_bridge, VncManager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(SshManager::default())
        .manage(VncManager::default())
        .invoke_handler(tauri::generate_handler![
            list_profiles,
            save_profile,
            save_host_switch_users,
            delete_profile,
            reset_known_host,
            list_snippets,
            save_snippet,
            delete_snippet,
            list_terminal_history,
            record_terminal_history,
            clear_terminal_history,
            connect_ssh,
            send_ssh_input,
            resize_ssh_pty,
            disconnect_ssh,
            open_vnc_bridge,
            close_vnc_bridge,
            sftp_list_dir,
            sftp_create_dir,
            sftp_remove_entry,
            sftp_rename_entry,
            sftp_login_as,
            sftp_download_file,
            sftp_upload_file,
            sftp_read_text_file,
            sftp_write_text_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RelaySSH");
}
