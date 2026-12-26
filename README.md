<div align="center">

![YoYO Music](./docs/hero-motion.svg)

# YoYO Music

**基于 Tauri v2 与 Folia 渲染器的独立沉浸式桌面音乐播放器**

[![Release](https://img.shields.io/github/v/release/demon820308/YoYO-Music-Player?style=flat-square&color=818cf8)](https://github.com/demon820308/YoYO-Music-Player/releases)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-38bdf8?style=flat-square)](https://github.com/demon820308/YoYO-Music-Player/releases)
[![License](https://img.shields.io/badge/license-MIT-f472b6?style=flat-square)](#许可证)

</div>

---

## ✨ 主要特性

- **沉浸式视觉渲染**：内置 Folia 渲染器，支持多种动态视觉主题、律动背景与歌词舞台效果。
- **本地曲库管理**：支持添加文件夹、单文件导入与窗口拖拽导入；自动解析常见音频格式（`mp3` / `flac` / `wav` / `m4a` / `ogg` / `opus` / `aac` / `wma`）的标签、封面与同目录歌词。
- **在线音乐聚合**：支持多平台在线搜索、扫码登录与歌单浏览。
- **Navidrome 接入**：支持连接自建 Navidrome（Subsonic API）服务器，在线串流曲库与歌词。
- **AI 视觉主题**：支持对接兼容接口或本地模型生成个性化视觉主题配置。
- **离线歌词对齐**：内置基于 ONNX Runtime（`ort`）的强制对齐能力，可选加载本地 `mms_fa_int8.onnx` 模型生成逐字/逐句时间戳歌词。
- **系统集成**：系统托盘、无边框自定义标题栏与 Media Session 媒体键同步。

---

## 📥 下载与安装

前往 [GitHub Releases](https://github.com/demon820308/YoYO-Music-Player/releases) 下载对应平台安装包：

### Windows
- **安装版（推荐）**：下载 `*_x64-setup.exe`（NSIS 安装器），按提示完成安装。
- **便携版**：下载 `*_x64-portable.zip`，解压到任意目录后直接运行 `yoyo-music.exe`。

### macOS
1. 下载 `*.dmg` 并打开，将 **`YoYO Music.app`** 拖入 `应用程序`（`/Applications`）文件夹。
2. 由于当前版本暂未进行 Apple 签名与公证，首次打开若提示 **“已损坏，无法打开”** 或 **“无法验证开发者”**，请在终端执行以下命令移除隔离属性后再启动：

```bash
xattr -cr "/Applications/YoYO Music.app"
```

### Linux
- **AppImage**：下载 `*.AppImage`，赋予执行权限后直接运行：
  ```bash
  chmod +x YoYO-Music*.AppImage
  ./YoYO-Music*.AppImage
  ```
- **Debian / Ubuntu**：下载 `*.deb`，使用包管理器安装：
  ```bash
  sudo apt install ./YoYO-Music*.deb
  ```

---

## ⚙️ 运行依赖与说明

- **Node.js**：在线音乐聚合依赖本地 `node` 运行 sidecar 服务。如需使用在线音乐功能，请确保系统已安装 Node.js（macOS 上同时支持探测 Homebrew / MacPorts 的常见安装路径）。
- **离线歌词对齐模型（可选）**：如需使用离线自动对齐，可将 `mms_fa_int8.onnx` 放置于应用数据目录的 `models/` 子目录，或通过环境变量 `YOYO_ALIGN_MODEL` 指定模型路径。

---

## 🛠️ 本地开发与构建

### 前置条件
- Rust（stable）
- Node.js 20+
- Linux 需额外安装 WebKitGTK 与相关开发依赖：`libwebkit2gtk-4.1-dev`、`libssl-dev`、`libayatana-appindicator3-dev`、`librsvg2-dev`、`patchelf`、`pkg-config`

### 安装 sidecar 依赖
```bash
cd sidecar
npm ci
```

### 运行与打包
```bash
# 开发模式（需已安装 @tauri-apps/cli 或 tauri-cli）
cargo tauri dev

# 构建发布包
cargo tauri build
```

推送 `v*` 标签会自动触发 [GitHub Actions](https://github.com/demon820308/YoYO-Music-Player/actions) 构建 Windows（NSIS + 便携 `.zip`）、macOS（`.dmg` / `.app`）和 Linux（`.AppImage` / `.deb`）产物并发布至 Release。

---

## 许可证

本项目基于 [MIT](https://opensource.org/licenses/MIT) 协议开源。
