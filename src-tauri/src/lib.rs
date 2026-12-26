mod ai_theme;
mod align;
mod library;
mod lyric_proxy;
mod navidrome;
mod server;
mod sidecar;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use crate::align::AlignManager;
use crate::library::{
    app_data_dir, is_audio_file, save_store, scan_folder, scan_single_file, LibraryStore,
};
use crate::sidecar::SidecarHandle;

struct SharedStore(Arc<Mutex<LibraryStore>>);
struct SharedSidecar(Mutex<Option<SidecarHandle>>);

fn cleanup_children(app: &AppHandle) {
    app.state::<AlignManager>().cancel();
    if let Some(sc) = app.state::<SharedSidecar>().0.lock().unwrap().take() {
        sc.stop();
    }
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
async fn pick_audio_files(app: AppHandle) -> Vec<String> {
    app.dialog()
        .file()
        .add_filter(
            "Audio",
            &["mp3", "flac", "wav", "m4a", "ogg", "opus", "aac", "wma"],
        )
        .blocking_pick_files()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
        .collect()
}

#[tauri::command]
async fn pick_lx_script(app: AppHandle) -> Result<Option<serde_json::Value>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("LX Custom Source", &["js", "txt", "json"])
        .blocking_pick_file()
        .and_then(|p| p.into_path().ok());
    let Some(path) = picked else {
        return Ok(None);
    };
    let meta = std::fs::metadata(&path).map_err(|e| format!("读取脚本信息失败: {e}"))?;
    if meta.len() > 2 * 1024 * 1024 {
        return Err("脚本超过 2 MB 上限".to_string());
    }
    let code = std::fs::read_to_string(&path).map_err(|e| format!("读取脚本内容失败: {e}"))?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("source.js")
        .to_string();
    Ok(Some(serde_json::json!({
        "fileName": file_name,
        "code": code
    })))
}

fn resolve_resource_dirs(app: &AppHandle) -> (PathBuf, PathBuf, PathBuf) {
    if let Ok(res_dir) = app.path().resource_dir() {
        let fe = res_dir.join("frontend");
        let imm = res_dir.join("assets").join("immersive");
        let sc = res_dir.join("sidecar").join("music-bridge.cjs");
        if fe.join("index.html").is_file()
            && imm.join("index.html").is_file()
            && imm.join("assets").is_dir()
            && sc.is_file()
        {
            return (fe, imm, sc);
        }
    }
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    (
        root.join("frontend"),
        root.join("assets").join("immersive"),
        root.join("sidecar").join("music-bridge.cjs"),
    )
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "显示窗口", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("YoYO Music")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
            "quit" => {
                cleanup_children(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

fn import_dropped_paths(store_arc: Arc<Mutex<LibraryStore>>, paths: Vec<PathBuf>) -> Option<String> {
    let mut first_track_id: Option<String> = None;
    let mut scanned_tracks = Vec::new();
    let mut new_folders = Vec::new();
    let mut new_files = Vec::new();

    for path in paths {
        if path.is_dir() {
            let clean = std::fs::canonicalize(&path)
                .unwrap_or(path.clone())
                .to_string_lossy()
                .to_string();
            let clean = clean.strip_prefix(r"\\?\").unwrap_or(&clean).to_string();
            let tracks = scan_folder(std::path::Path::new(&clean));
            if first_track_id.is_none() {
                first_track_id = tracks.first().map(|t| t.id.clone());
            }
            scanned_tracks.extend(tracks);
            new_folders.push(clean);
        } else if path.is_file() && is_audio_file(&path) {
            if let Some(t) = scan_single_file(&path, None) {
                if first_track_id.is_none() {
                    first_track_id = Some(t.id.clone());
                }
                if let Some(fp) = &t.file_path {
                    new_files.push(fp.clone());
                }
                scanned_tracks.push(t);
            }
        }
    }

    if scanned_tracks.is_empty() && new_folders.is_empty() {
        return None;
    }
    let mut store = store_arc.lock().unwrap();
    for f in new_folders {
        if !store.folders.iter().any(|x| x.eq_ignore_ascii_case(&f)) {
            store.folders.push(f);
        }
    }
    for f in new_files {
        if !store
            .standalone_files
            .iter()
            .any(|x| x.eq_ignore_ascii_case(&f))
        {
            store.standalone_files.push(f);
        }
    }
    store.upsert_tracks(scanned_tracks);
    let _ = save_store(&store);
    first_track_id
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let store = server::init_store();
    let align_manager = AlignManager::new();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(SharedStore(store.clone()))
        .manage(SharedSidecar(Mutex::new(None)))
        .manage(align_manager.clone())
        .invoke_handler(tauri::generate_handler![pick_folder, pick_audio_files, pick_lx_script])
        .setup(move |app| {
            let _ = setup_tray(app.handle());
            let (fe_dir, imm_dir, sidecar_script) = resolve_resource_dirs(app.handle());
            let sidecar_dir = sidecar_script
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_else(|| PathBuf::from("."));
            let sidecar_handle = sidecar::start_sidecar(sidecar_script, app_data_dir());
            let sidecar_port = sidecar_handle.as_ref().map(|h| h.port).unwrap_or(0);
            *app.state::<SharedSidecar>().0.lock().unwrap() = sidecar_handle;

            let port = tauri::async_runtime::block_on(server::start_server(
                fe_dir,
                imm_dir,
                sidecar_dir,
                store.clone(),
                align_manager.clone(),
                sidecar_port,
            ))
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;

            if let Some(win) = app.get_webview_window("main") {
                let url = format!("http://127.0.0.1:{port}/")
                    .parse()
                    .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;
                win.navigate(url)?;
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                let app = window.app_handle().clone();
                let store = app.state::<SharedStore>().0.clone();
                let dropped = paths.clone();
                std::thread::spawn(move || {
                    if let Some(first_id) = import_dropped_paths(store, dropped) {
                        let _ = app.emit("library-dropped", first_id);
                    }
                });
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while building YoYO Music");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            cleanup_children(app_handle);
        }
    });
}
