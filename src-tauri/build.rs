fn main() {
    println!("cargo:rerun-if-changed=../frontend");
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "pick_folder",
                "pick_audio_files",
                "pick_lx_script",
                "reveal_in_explorer",
                "open_external_url",
                "is_island_supported",
                "open_island",
                "close_island",
                "set_island_always_on_top",
                "resize_island",
                "snap_island_to_edge",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
