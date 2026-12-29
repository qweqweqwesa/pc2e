#![recursion_limit="512"]
use tauri::{Manager, Emitter};
use tauri_plugin_dialog::DialogExt;
mod windows_update;
mod audio_convert;
mod arcade;
mod arcade_keys;
mod boot;
mod bundled_media;
mod optional_engines;
mod core;
mod firebase;
mod ipod;
mod media;
mod media_store;

mod low_power;
mod local_share;
mod music;
mod music_actions;
mod music_collections;
mod music_edit;
mod music_maintenance;
mod music_offline;
mod music_sources;
mod session;
mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    storage::prepare_environment().expect("앱 임시 폴더를 준비하지 못했습니다.");
    tauri::Builder::default()
        .manage(boot::StartupWindow::default())
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if !app.state::<boot::StartupWindow>().is_ready() { return; }
            low_power::show(app);
            if let Some(window) = app.get_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let result = (|| -> Result<(), Box<dyn std::error::Error>> {
                app.manage(music_sources::SourceState::default());
                app.manage(music_collections::CollectionsState::default());
                app.manage(music_collections::ExternalState::default());
                app.manage(music_edit::EditState::default());
                app.manage(music_actions::ActionState::default());
                app.manage(audio_convert::ConvertState::default());
                app.manage(music_maintenance::MaintenanceState::default());
                app.manage(ipod::IpodState::default());
                app.manage(optional_engines::EngineState::default());
                app.manage(media::MediaState::default());
                core::setup(app)?;
                arcade::setup(app)?;
                firebase::setup(app)?;
                session::setup(app)?;
                music::setup(app)?;
                media::setup(app)?;
                low_power::setup(app)?;
                Ok(())
            })();
            app.manage(boot::BootState(std::sync::Mutex::new((
                result.err().map(|e| e.to_string()).unwrap_or_default(),
                false,
            ))));
            let owner = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(30));
                if owner.state::<boot::StartupWindow>().is_ready() { return; }
                let close = owner.clone();
                owner.dialog()
                    .message("아카이브 화면을 열지 못했습니다. 확인을 누른 뒤 다시 실행하세요.")
                    .title("아카이브 시작 오류")
                    .show(move |_| {
                        if !close.state::<boot::StartupWindow>().is_ready() {
                            if let Some(window) = close.get_window("main") { let _ = window.close(); }
                        }
                    });
            });
            Ok(())
        })
        .invoke_handler({
            move |invoke: tauri::ipc::Invoke| {
                if invoke.message.webview_ref().label() == "ipod-player"
                    && !invoke.message.command().starts_with("ipod_")
                {
                    invoke
                        .resolver
                        .reject("미니플레이어는 재생 제어 명령만 사용할 수 있습니다.");
                    return true;
                }
                if invoke
                    .message
                    .webview_ref()
                    .label()
                    .starts_with("browser-content-")
                {
                    invoke
                        .resolver
                        .reject("외부 웹페이지는 앱 명령을 호출할 수 없습니다.");
                    return true;
                }
                if !invoke.message.command().starts_with("core_boot_") {
                    let owner = invoke.message.webview_ref().app_handle().clone();
                    if let Some(status) = owner.try_state::<boot::BootState>() {
                        if let Ok(value) = status.0.lock() {
                            if !value.0.is_empty() {
                                invoke
                                    .resolver
                                    .reject("앱 시작에 실패했습니다. 복구 화면을 확인하세요.");
                                return true;
                            }
                        }
                    }
                }
                let handler: fn(tauri::ipc::Invoke) -> bool = tauri::generate_handler![
                    windows_update::manage_installation,
                    local_share::lan_addresses,
                    local_share::lan_offer,
                    local_share::lan_state,
                    local_share::lan_stop,
                    low_power::power_config,
                    low_power::process_sample,
                    low_power::startup_tray,
                    low_power::power_park,
                    low_power::power_enter,
                    low_power::power_leave,
                    optional_engines::engine_download_status,
                    optional_engines::engine_download_install,
                    optional_engines::engine_download_cancel,

                    arcade::arcade_read,
                    arcade::arcade_write,
                    ipod::ipod_get,
                    ipod::ipod_publish,
                    ipod::ipod_action,
                    media::media_command,

                    music_offline::music_offline_store,
                    music_collections::music_collections,
                    music_collections::music_external_scan,
                    music_collections::music_external_read,
                    music_collections::music_external_prepare,
                    music_collections::music_external_import,
                    music_collections::music_missing_files,
                    music_collections::music_folder_reconnect,
                    music_sources::music_sources,
                    music_sources::music_source_read,
                    music_maintenance::music_maintenance_start,
                    music_maintenance::music_maintenance_status,
                    audio_convert::music_convert_start,
                    audio_convert::music_convert_status,
                    music_actions::music_actions_load,
                    music_actions::music_actions_save,
                    music_edit::music_tag_inspect,
                    music_edit::music_tag_apply,
                    music_edit::music_tag_history,
                    music_edit::music_tag_restore,
                    music::music_export_playlist,
                    music::music_library_settings,
                    music::music_choose_library,
                    music::music_reset_library,
                    music::music_import_begin,
                    music::music_import_finish,
                    music::music_import_abort,
                    music::music_track_source,
                    music::music_reveal_track,
                    music::music_remove_track,
                    session::session_load,
                    session::session_store,
                    session::session_clear,
                    session::session_forget,
                    session::session_sync_enabled,
                    session::session_set_sync,
                    boot::core_boot_status,
                    boot::core_boot_reveal,
                    boot::core_boot_backups,
                    boot::core_boot_restore,
                    boot::core_boot_diagnostic,
                    core::core_status,
                    core::core_backups,
                    core::core_restore,
                    core::core_resume_sync,
                    core::core_draft,
                    core::core_read_workspace,
                    core::core_private_checkpoint,
                    core::core_session,
                    core::core_authenticate,
                    core::core_sign_out,
                    core::core_patch,
                    core::core_journal_completion,
                    core::core_note_pin_target,
                    core::core_search_matches,
                    core::core_journal_statistics,
                    core::core_journal_csv,
                    core::core_sync_quarantine,
                    core::core_sync_pending,
                    core::core_sync_remember_write,
                    core::core_sync_ack,
                    core::core_sync_receive,
                    core::core_sync_conflicts,
                    core::core_sync_resolve,
                    core::core_list,
                    core::core_music_history,
                    core::core_put,

                    core::core_journal_selection,
                    core::core_journal_conflict_copy,
                    core::core_remove,
                    core::core_note_versions,
                    core::core_backup,
                    firebase::firebase_config_status,
                    firebase::firebase_begin_google,
                    firebase::firebase_finish_google,
                    firebase::firebase_cancel_google
                ];
                handler(invoke)
            }
        })
        .on_window_event(|window, event| {
            if window.label() == "main"
                && matches!(event, tauri::WindowEvent::CloseRequested { .. })
                && (music_maintenance::closing(window.app_handle()) || audio_convert::closing(window.app_handle()))
            {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                }
                return;
            }
            if window.label() == "main" && window.app_handle().get_window("ipod-player").is_some() {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            if window.label() == "ipod-player" && matches!(event, tauri::WindowEvent::Destroyed) {
                let _ = window.app_handle().emit_to("main", "ipod:closed", ());
                if let Some(w) = window.app_handle().get_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }

            if matches!(event, tauri::WindowEvent::Destroyed) {
                if window.label() == "main" {
                    media::release(window.app_handle());
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("아카이브를 시작하지 못했습니다.");
}
