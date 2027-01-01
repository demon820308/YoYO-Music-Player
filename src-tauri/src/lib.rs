mod ai_theme;
mod align;
mod downloads;
mod library;
mod lyric_proxy;
mod navidrome;
mod public_sources;
mod server;
mod sidecar;
mod updater;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use crate::align::AlignManager;
use crate::library::{
    app_data_dir, is_audio_file, probe_audio_info, save_store, scan_folder, scan_single_file,
    LibraryStore,
};
use crate::sidecar::{path_eq, strip_verbatim_prefix, SidecarHandle};

struct SharedStore(Arc<Mutex<LibraryStore>>);
struct SharedSidecar(Arc<Mutex<Option<SidecarHandle>>>);
struct SharedPort(Mutex<u16>);

const ISLAND_CANVAS_W: f64 = 524.0;
const ISLAND_CANVAS_H: f64 = 170.0;
const ISLAND_PAD: f64 = 28.0;
const ISLAND_DEFAULT_W: f64 = 268.0;
const ISLAND_DEFAULT_H: f64 = 42.0;

#[derive(serde::Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct IslandDock {
    near_bottom: bool,
    align: &'static str,
}

#[derive(Clone, Copy)]
struct IslandHitState {
    vis_w: f64,
    vis_h: f64,
    dock: IslandDock,
    keep_interactive: bool,
    hovered: bool,
    poller_started: bool,
}

impl Default for IslandHitState {
    fn default() -> Self {
        Self {
            vis_w: ISLAND_DEFAULT_W,
            vis_h: ISLAND_DEFAULT_H,
            dock: IslandDock {
                near_bottom: false,
                align: "center",
            },
            keep_interactive: false,
            hovered: false,
            poller_started: false,
        }
    }
}

struct SharedIslandHit(Arc<Mutex<IslandHitState>>);

fn island_visual_offset(vis_w: f64, vis_h: f64, dock: IslandDock) -> (f64, f64) {
    let ox = match dock.align {
        "left" => ISLAND_PAD,
        "right" => (ISLAND_CANVAS_W - ISLAND_PAD - vis_w).max(ISLAND_PAD),
        _ => ((ISLAND_CANVAS_W - vis_w) / 2.0).max(ISLAND_PAD),
    };
    let oy = if dock.near_bottom {
        (ISLAND_CANVAS_H - ISLAND_PAD - vis_h).max(ISLAND_PAD)
    } else {
        ISLAND_PAD
    };
    (ox, oy)
}

fn show_main_hide_island(app: &AppHandle) {
    if let Ok(mut st) = app.state::<SharedIslandHit>().0.lock() {
        st.hovered = false;
        st.keep_interactive = false;
    }
    if let Some(island) = app.get_webview_window("island") {
        let _ = island.set_ignore_cursor_events(true);
        let _ = island.hide();
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn is_island_supported() -> bool {
    cfg!(not(target_os = "linux"))
}

#[cfg(not(target_os = "linux"))]
fn start_island_hit_loop(app: AppHandle, hit_state: Arc<Mutex<IslandHitState>>) {
    {
        let mut st = hit_state.lock().unwrap();
        if st.poller_started {
            return;
        }
        st.poller_started = true;
    }

    // Native cursor hit-test over a fixed transparent canvas: zero OS window resizing on hover,
    // full click-through outside the visible island pill.
    std::thread::spawn(move || {
        let mut ignoring = true;
        let mut outside_since: Option<Instant> = None;
        let mut last_win_pos: Option<(i32, i32)> = None;
        let mut last_moved_at = Instant::now() - Duration::from_secs(10);

        loop {
            let Some(island) = app.get_webview_window("island") else {
                if let Ok(mut st) = hit_state.lock() {
                    st.poller_started = false;
                }
                break;
            };
            if !island.is_visible().unwrap_or(false) {
                if !ignoring {
                    let _ = island.set_ignore_cursor_events(true);
                    ignoring = true;
                }
                outside_since = None;
                last_win_pos = None;
                std::thread::sleep(Duration::from_millis(120));
                continue;
            }

            if let (Ok(cursor), Ok(win_pos), Ok(scale)) = (
                island.cursor_position(),
                island.inner_position(),
                island.scale_factor(),
            ) {
                let cur_pos = (win_pos.x, win_pos.y);
                if last_win_pos != Some(cur_pos) {
                    if last_win_pos.is_some() {
                        last_moved_at = Instant::now();
                    }
                    last_win_pos = Some(cur_pos);
                }
                let recently_moved = last_moved_at.elapsed() < Duration::from_millis(260);

                let st = *hit_state.lock().unwrap();
                let (ox, oy) = island_visual_offset(st.vis_w, st.vis_h, st.dock);
                let lx = (cursor.x - win_pos.x as f64) / scale;
                let ly = (cursor.y - win_pos.y as f64) / scale;
                let pad = if st.hovered { 6.0 } else { 2.0 };
                let inside = lx >= ox - pad
                    && lx <= ox + st.vis_w + pad
                    && ly >= oy - pad
                    && ly <= oy + st.vis_h + pad;

                if inside || st.keep_interactive || recently_moved {
                    outside_since = None;
                    if ignoring {
                        let _ = island.set_ignore_cursor_events(false);
                        ignoring = false;
                    }
                    if inside && !st.hovered {
                        if let Ok(mut guard) = hit_state.lock() {
                            guard.hovered = true;
                        }
                        let _ = island.emit("island-hover", true);
                    }
                } else {
                    if !ignoring {
                        let _ = island.set_ignore_cursor_events(true);
                        ignoring = true;
                    }
                    if st.hovered {
                        let since = *outside_since.get_or_insert_with(Instant::now);
                        if since.elapsed() >= Duration::from_millis(200) {
                            if let Ok(mut guard) = hit_state.lock() {
                                guard.hovered = false;
                            }
                            outside_since = None;
                            let _ = island.emit("island-hover", false);
                        }
                    }
                }
            }

            std::thread::sleep(Duration::from_millis(16));
        }
    });
}

#[cfg(not(target_os = "linux"))]
fn island_top_center_pos(app: &AppHandle) -> Option<tauri::PhysicalPosition<i32>> {
    let mon = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    let scale = mon.scale_factor();
    let area = mon.work_area();
    let top_offset = 10.0;
    let px = area.position.x + ((area.size.width as f64 - ISLAND_CANVAS_W * scale) / 2.0).round() as i32;
    let py = area.position.y + ((top_offset - ISLAND_PAD) * scale).round() as i32;
    Some(tauri::PhysicalPosition::new(px, py))
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
async fn open_island(app: AppHandle, always_on_top: Option<bool>) -> Result<IslandDock, String> {
    let pin = always_on_top.unwrap_or(true);
    let port = *app.state::<SharedPort>().0.lock().unwrap();
    if port == 0 {
        return Err("本地服务尚未就绪".to_string());
    }

    let top_center = IslandDock {
        near_bottom: false,
        align: "center",
    };
    let target_pos = island_top_center_pos(&app);
    let hit_arc = app.state::<SharedIslandHit>().0.clone();
    let dock = if let Some(existing) = app.get_webview_window("island") {
        {
            let mut st = hit_arc.lock().unwrap();
            st.hovered = false;
            st.keep_interactive = false;
            st.dock = top_center;
        }
        let _ = existing.set_always_on_top(pin);
        let _ = existing.set_ignore_cursor_events(true);
        let _ = existing.emit("island-dock", top_center);
        let _ = existing.emit("island-hover", false);
        if let Some(pos) = target_pos {
            let _ = existing.set_position(pos);
        }
        let _ = existing.show();
        top_center
    } else {
        let url: tauri::Url = format!("http://127.0.0.1:{port}/island.html")
            .parse()
            .map_err(|e| format!("灵动岛地址无效: {e}"))?;

        let win = tauri::WebviewWindowBuilder::new(&app, "island", tauri::WebviewUrl::External(url))
            .title("YoYO Music Island")
            .inner_size(ISLAND_CANVAS_W, ISLAND_CANVAS_H)
            .decorations(false)
            .transparent(true)
            .always_on_top(pin)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .focused(false)
            .build()
            .map_err(|e| format!("创建灵动岛窗口失败: {e}"))?;

        if let Some(pos) = target_pos {
            let _ = win.set_position(pos);
        }
        let _ = win.set_ignore_cursor_events(true);

        let app_clone = app.clone();
        win.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                show_main_hide_island(&app_clone);
            }
        });

        start_island_hit_loop(app.clone(), hit_arc.clone());
        {
            let mut st = hit_arc.lock().unwrap();
            st.dock = top_center;
        }
        top_center
    };

    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }
    Ok(dock)
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn open_island(_app: AppHandle, _always_on_top: Option<bool>) -> Result<IslandDock, String> {
    Err("Linux 不支持灵动岛模式".to_string())
}

#[tauri::command]
fn close_island(app: AppHandle) {
    show_main_hide_island(&app);
}

#[tauri::command]
fn set_island_always_on_top(app: AppHandle, on: bool) -> Result<(), String> {
    if let Some(island) = app.get_webview_window("island") {
        island
            .set_always_on_top(on)
            .map_err(|e| format!("设置置顶失败: {e}"))?;
    }
    Ok(())
}

// Updates logical hit-test bounds inside the fixed transparent canvas (no OS window resize).
#[tauri::command]
fn resize_island(
    app: AppHandle,
    width: f64,
    height: f64,
    anchor_center_x: bool,
) -> Result<IslandDock, String> {
    let hit = app.state::<SharedIslandHit>();
    let (dock, hovered) = {
        let mut st = hit.0.lock().unwrap();
        st.vis_w = width.clamp(180.0, ISLAND_CANVAS_W - ISLAND_PAD * 2.0);
        st.vis_h = height.clamp(36.0, ISLAND_CANVAS_H - ISLAND_PAD * 2.0);
        st.keep_interactive = anchor_center_x;
        (st.dock, st.hovered)
    };
    if hovered && width < 400.0 {
        if let Some(island) = app.get_webview_window("island") {
            let _ = island.emit("island-hover", true);
        }
    }
    Ok(dock)
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn snap_island_to_edge(app: AppHandle) -> Result<IslandDock, String> {
    let hit = app.state::<SharedIslandHit>();
    let Some(island) = app.get_webview_window("island") else {
        return Ok(hit.0.lock().unwrap().dock);
    };
    let (Ok(Some(mon)), Ok(pos)) = (island.current_monitor(), island.inner_position()) else {
        return Ok(hit.0.lock().unwrap().dock);
    };
    let scale = mon.scale_factor();
    let area = mon.work_area();
    let threshold = (72.0 * scale).round();
    let margin = (4.0 * scale).round();

    let (vis_w, vis_h, old_dock) = {
        let st = hit.0.lock().unwrap();
        (st.vis_w, st.vis_h, st.dock)
    };
    let (old_ox, old_oy) = island_visual_offset(vis_w, vis_h, old_dock);
    let vis_pw = vis_w * scale;
    let vis_ph = vis_h * scale;

    let vis_left = pos.x as f64 + old_ox * scale;
    let vis_top = pos.y as f64 + old_oy * scale;
    let vis_right = vis_left + vis_pw;
    let vis_bottom = vis_top + vis_ph;

    let min_x = area.position.x as f64;
    let min_y = area.position.y as f64;
    let max_x = (area.position.x + area.size.width as i32) as f64;
    let max_y = (area.position.y + area.size.height as i32) as f64;
    let area_mid_y = min_y + area.size.height as f64 / 2.0;

    let (align, target_vis_left) = if (vis_left - min_x) <= threshold {
        ("left", min_x + margin)
    } else if (max_x - vis_right) <= threshold {
        ("right", (max_x - margin - vis_pw).max(min_x))
    } else {
        (
            "center",
            vis_left.clamp(min_x + margin, (max_x - margin - vis_pw).max(min_x)),
        )
    };

    let (near_bottom, target_vis_top) = if (vis_top - min_y) <= threshold {
        (false, min_y + margin)
    } else if (max_y - vis_bottom) <= threshold {
        (true, (max_y - margin - vis_ph).max(min_y))
    } else {
        let nb = (vis_top + vis_ph / 2.0) > area_mid_y;
        (
            nb,
            vis_top.clamp(min_y + margin, (max_y - margin - vis_ph).max(min_y)),
        )
    };

    let new_dock = IslandDock { near_bottom, align };
    let (new_ox, new_oy) = island_visual_offset(vis_w, vis_h, new_dock);
    let nx = (target_vis_left - new_ox * scale).round() as i32;
    let ny = (target_vis_top - new_oy * scale).round() as i32;

    {
        let mut st = hit.0.lock().unwrap();
        st.dock = new_dock;
    }

    if nx != pos.x || ny != pos.y {
        let _ = island.set_position(tauri::PhysicalPosition::new(nx, ny));
    }
    Ok(new_dock)
}

#[cfg(target_os = "linux")]
#[tauri::command]
fn snap_island_to_edge(_app: AppHandle) -> Result<IslandDock, String> {
    Ok(IslandDock {
        near_bottom: false,
        align: "center",
    })
}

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

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("路径为空".to_string());
    }
    let raw = PathBuf::from(trimmed);
    if !raw.exists() {
        return Err("文件或文件夹不存在".to_string());
    }
    let clean = std::fs::canonicalize(&raw)
        .map(sidecar::strip_verbatim_prefix)
        .unwrap_or(raw);

    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer.exe");
        if clean.is_dir() {
            cmd.arg(&clean);
        } else {
            cmd.arg(format!("/select,{}", clean.display()));
        }
        cmd.spawn()
            .map_err(|e| format!("打开资源管理器失败: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        if !clean.is_dir() {
            cmd.arg("-R");
        }
        cmd.arg(&clean);
        cmd.spawn()
            .map_err(|e| format!("打开 Finder 失败: {e}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let target = if clean.is_dir() {
            clean.as_path()
        } else {
            clean.parent().unwrap_or(clean.as_path())
        };
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("打开文件管理器失败: {e}"))?;
        return Ok(());
    }
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("仅允许打开 https 外部链接".to_string());
    }
    let parsed = url::Url::parse(trimmed).map_err(|e| format!("无效链接: {e}"))?;
    let safe_url = parsed.as_str();

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(safe_url)
            .spawn()
            .map_err(|e| format!("打开浏览器失败: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(safe_url)
            .spawn()
            .map_err(|e| format!("打开浏览器失败: {e}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(safe_url)
            .spawn()
            .map_err(|e| format!("打开浏览器失败: {e}"))?;
        return Ok(());
    }
}

fn resolve_resource_dirs(app: &AppHandle) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    if let Ok(res_dir) = app.path().resource_dir() {
        let fe = res_dir.join("frontend");
        let imm = res_dir.join("assets").join("immersive");
        let sc = res_dir.join("sidecar").join("music-bridge.cjs");
        if fe.join("index.html").is_file()
            && imm.join("index.html").is_file()
            && imm.join("assets").is_dir()
            && sc.is_file()
        {
            return Ok((fe, imm, sc));
        }
        #[cfg(not(debug_assertions))]
        {
            return Err(format!(
                "应用资源目录不完整（{}），请重新安装或完整解压后再启动",
                res_dir.display()
            ));
        }
    }
    #[cfg(debug_assertions)]
    {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        Ok((
            root.join("frontend"),
            root.join("assets").join("immersive"),
            root.join("sidecar").join("music-bridge.cjs"),
        ))
    }
    #[cfg(not(debug_assertions))]
    {
        Err("无法定位应用资源目录，请重新安装或完整解压后再启动".to_string())
    }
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
                show_main_hide_island(app);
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
                show_main_hide_island(app);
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
            let clean = strip_verbatim_prefix(std::fs::canonicalize(&path).unwrap_or(path.clone()))
                .to_string_lossy()
                .to_string();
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
        if !store.folders.iter().any(|x| path_eq(x, &f)) {
            store.folders.push(f);
        }
    }
    for f in new_files {
        if !store.standalone_files.iter().any(|x| path_eq(x, &f)) {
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
    let sidecar_slot: Arc<Mutex<Option<SidecarHandle>>> = Arc::new(Mutex::new(None));
    let sidecar_slot_setup = sidecar_slot.clone();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_hide_island(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(SharedStore(store.clone()))
        .manage(SharedSidecar(sidecar_slot))
        .manage(SharedPort(Mutex::new(0)))
        .manage(SharedIslandHit(Arc::new(Mutex::new(IslandHitState::default()))))
        .manage(align_manager.clone())
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            pick_audio_files,
            pick_lx_script,
            reveal_in_explorer,
            open_external_url,
            is_island_supported,
            open_island,
            close_island,
            set_island_always_on_top,
            resize_island,
            snap_island_to_edge
        ])
        .setup(move |app| {
            if let Err(err) = setup_tray(app.handle()) {
                eprintln!("tray setup skipped/failed: {err}");
            }
            let (fe_dir, imm_dir, sidecar_script) = resolve_resource_dirs(app.handle())
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::NotFound, e))?;
            let sidecar_dir = sidecar_script
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_else(|| PathBuf::from("."));
            let sidecar_handle = sidecar::start_sidecar(sidecar_script, app_data_dir());
            *sidecar_slot_setup.lock().unwrap() = sidecar_handle;

            let port = tauri::async_runtime::block_on(server::start_server(
                fe_dir,
                imm_dir,
                sidecar_dir,
                store.clone(),
                align_manager.clone(),
                sidecar_slot_setup.clone(),
            ))
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;

            *app.state::<SharedPort>().0.lock().unwrap() = port;

            if let Some(win) = app.get_webview_window("main") {
                let url = format!("http://127.0.0.1:{port}/")
                    .parse()
                    .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;
                win.navigate(url)?;
            }

            let app_bg = app.handle().clone();
            let store_bg = store.clone();
            std::thread::spawn(move || {
                let missing: Vec<(String, String, f64)> = store_bg
                    .lock()
                    .map(|s| {
                        s.tracks
                            .iter()
                            .filter(|t| t.source == "local" && t.audio.is_none())
                            .filter_map(|t| {
                                t.file_path
                                    .as_ref()
                                    .map(|fp| (t.id.clone(), fp.clone(), t.duration))
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                if missing.is_empty() {
                    return;
                }
                let mut probed = Vec::with_capacity(missing.len());
                for (id, fp, dur) in missing {
                    let p = std::path::Path::new(&fp);
                    if p.is_file() {
                        probed.push((id, probe_audio_info(p, dur)));
                    }
                }
                if probed.is_empty() {
                    return;
                }
                let mut changed = false;
                if let Ok(mut s) = store_bg.lock() {
                    for (id, info) in probed {
                        if let Some(t) = s.tracks.iter_mut().find(|x| x.id == id && x.audio.is_none()) {
                            t.audio = Some(info);
                            changed = true;
                        }
                    }
                    if changed {
                        let _ = save_store(&s);
                    }
                }
                if changed {
                    let _ = app_bg.emit("library-updated", ());
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { .. } if window.label() == "main" => {
                let app = window.app_handle();
                cleanup_children(app);
                app.exit(0);
            }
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

#[cfg(test)]
mod island_tests {
    use super::*;

    #[test]
    fn visual_offset_anchors_all_edges() {
        let top_center = IslandDock { near_bottom: false, align: "center" };
        assert_eq!(island_visual_offset(268.0, 42.0, top_center), (128.0, 28.0));
        assert_eq!(island_visual_offset(468.0, 50.0, top_center), (28.0, 28.0));

        let bottom_left = IslandDock { near_bottom: true, align: "left" };
        assert_eq!(island_visual_offset(268.0, 42.0, bottom_left), (28.0, 100.0));
        assert_eq!(island_visual_offset(468.0, 114.0, bottom_left), (28.0, 28.0));

        let bottom_right = IslandDock { near_bottom: true, align: "right" };
        assert_eq!(island_visual_offset(268.0, 42.0, bottom_right), (228.0, 100.0));
        assert_eq!(island_visual_offset(468.0, 50.0, bottom_right), (28.0, 92.0));
    }
}
