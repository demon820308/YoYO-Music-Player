---
name: lyric-visualizer-studio
description: Design and build high-craft immersive lyric visualizers for MusicPlayre, distilled from all 59 Folia styles (18 native + 40 mod styles + random). Use whenever creating a new custom lyric visualizer, upgrading/redesigning an existing visualizer (such as matrix-oracle or peach-blossom), or cloning/blending any Folia/mod visual archetype (kinetic typography, 3D/isometric scenes, print/letterpress, pop collage, spectral light beams, particle etching, etc.).
---

# Lyric Visualizer Studio (MusicPlayre 沉浸式歌词样式工坊)

用于为 MusicPlayre 创作、重构与注册**电影级沉浸式歌词可视化样式**（基于对 Folia 59 套完整样式体系的实测提炼）。

## 1. 何时使用本 Skill

- 用户要求**新建一个歌词样式**（例如“做一个烟雨江南风格”、“做一个电蚀刻痕/活字印刷/巨幕/黑胶风格”）。
- 用户要求**重构或提升现有自定义样式**（如 `matrix-oracle.js`、`peach-blossom.js`）。
- 需要从 59 种已验证流派中挑选题材、混合技法或对齐 Folia 视觉水准。

> 完整 59 个样式清单与各流派配方见 [references/style-catalog.md](references/style-catalog.md)（按需查阅，不要一次性背诵全部）。

---

## 2. 「文字怎么动才高级」五大铁律（防廉价底线）

**严禁退化成“纯 Canvas 2D + 固定静态底图 + 居中一行字干巴巴切换”的廉价屏保！** 新建任何样式必须落实以下 5 条原则：

1. **三层极致字号反差（Scale Hierarchy & Depth）**
   - 绝不只画一层字。标配三层结构：
     - **1x 底部静默兜底字幕**：正下方小字号、低存在感双行文本（当前句 + 翻译/下句），彻底解决“动效激进但看不清词”的问题。
     - **2x–3x 前景主唱词**：高反差、非对称坐标落位，支持横竖混排（中文短句纵排主列 + 横排副词；英文短虚词竖叠）。
     - **4x–5x 背景巨型装饰字**：极细描边空心线稿大字或矢量图腾，低透明压在背景层拉开海报级纵深。
2. **彻底解放文字位置（Kinetic Camera / Free Stage）**
   - 文字不得死锁在屏幕正中 `(0.5, 0.46)`。
   - **运镜流派**（商籁/字潮/巨幕/云阶）：建立持久化 2D/2.5D 世界空间，摄影机随切句/切词真实平移、缩放、微倾角追焦，旧句留在世界原位随镜头扫出并虚化。
   - **光影/氛围流派**（绘光/雾笺/星潮）：每句在非对称电影构图区落位并随风漂移，旧句在退场期间与新句空间交错。
3. **用“微破坏”替代整体刚性平移（Micro-Variation）**
   - 进场：青红水平 RGB 裂光合焦（2–7px 收敛）、斜切三角遮罩入场、弹性定格拉伸（settle-stretch）。
   - 唱中：逐字辉光擦除（Karaoke Bloom）、锐利四角星芒爆闪 + 单字独立 Y 轴/微旋转声波微抖。
   - 退场：解体为单个独立字符离散飘散，并拖出细丝状垂直/斜向运动残影线条（`trails` / `崩解`）。
4. **精密几何锚点与取景感（HUD & Vector Anchors）**
   - 适度加入极细 `1px` 虚实取景框、四角 L 形画框、斜向小箭头（`↗ ↙`）、双弧词间切换轨迹线与锚点光斑、旋转双六边形准星或侧边竖排极简等宽标签，避免文字“干飘在黑屏上”。
5. **GPU 材质耦合与暗场留白（WebGL Shader + Materiality）**
   - 优先使用 **WebGL 片段着色器 + 高清离屏 2D 排版画布合成**（保留平滑 Canvas 2D 降级）。
   - 背景必须通过**暗场压暗（`darkField 0.65–0.75`）+ 流体/半调网点/体积烟雾/颗粒**退居二线，保持 50%–65% 呼吸留白。
   - **动态封面取色**：从快照的 `coverUrl` 异步采样提取主色与辅色，按 `themeColorMix`（约 30%–40%）融入主题色系，让每首歌拥有专属色调；同时兼容 `isDaylight` 日光/暗色双模式。

---

## 3. 创作工作流（新建一个样式的标准步骤）

### Step 1：定流派与配方
从 [references/style-catalog.md](references/style-catalog.md) 的 5 大流派中确定 1 个主基调 + 1 个点缀机制：
- **A. 强运镜与动态排版**（商籁 / 字潮 / 巨幕 / 云阶 / 活字印刷 / 波普网点）
- **B. 光学光影与烟雾粒子**（绘光 / 花火 / 雾笺 / 镜台 / 电蚀刻痕 / 霜花结晶 / 星潮）
- **C. 3D 空间与场景叙事**（町景 / 烟雨江南 / CSS 立方体 / 非欧传送门 / 黑色电影 / 落日公路）
- **D. 平面拼贴与几何反相**（凝彩 / 隐喻 / 回环 / 莫奈）
- **E. 拟物载体与创意交互**（黑胶唱片 / Go Code / 52Hz / 跳一跳 / 已发送）

### Step 2：实现独立前端模块 `frontend/<style-id>.js`
- 导出工厂函数：`export function create<StyleName>Visualizer(getSnapshot) { return { start(doc), stop() }; }`
- **挂载规范**：
  - 在 `doc.body` 创建全屏 `<canvas>`：`position: fixed; inset: 0; width: 100%; height: 100%; zIndex: 25; pointerEvents: none;`（确保不遮挡 Folia 底部控制栏且不拦截鼠标右键/点击）。
  - `stop()` 必须完整清理 `requestAnimationFrame`、`resize` 监听、WebGL Texture/Program/Buffer 与 DOM `<canvas>`，严禁内存或上下文泄漏。
- **输入快照契约**（来自 `frontend/app.js` 的 `getCustomVisualizerSnapshot()`）：
  ```js
  {
    trackId, title, artist, coverUrl,
    currentTime, offsetMs, paused,
    energy: { power, bass, lowMid, mid, vocal, treble, active, spectrum },
    lyrics,            // [{ startTime, fullText/text, words?: [{ startTime, endTime, text }] }]
    currentLineIndex,  // 可选：Folia 精确行索引
    isWordByWord,
    isDaylight,        // boolean | undefined（自动适配日夜模式）
    showTranslation,
    subtitleContentMode, // "translation" | "romaji"
    tlyrics, rlyrics,
  }
  ```
- **避让安全区**：主视觉重心保持在 `y ∈ [0.16h, 0.78h]`，底部留出 Folia 胶囊控制条空间。

### Step 3：接入项目（仅 2 个文件）
1. **`frontend/app.js`**：
   - 顶部 `import { create<StyleName>Visualizer } from "./<style-id>.js";`
   - 在 `VISUALIZER_MODES` 数组中增加 `{ mode: "<style-id>", label: "中文名", sub: "English" }`
   - 在 `CUSTOM_VISUALIZERS` 对象中注册 `[ "<style-id>" ]: create<StyleName>Visualizer(getCustomVisualizerSnapshot)`
2. **`src-tauri/src/server.rs`**：
   - 在 axum 路由中添加 `.route("/<style-id>.js", get(serve_<style_id>_js))`
   - 对应 handler：`serve_file_bytes(&state.frontend_dir.join("<style-id>.js"), "no-cache")`

> 注意：如果新建的是仅覆盖现有样式（`matrix-oracle.js` / `peach-blossom.js`），无需改动 `server.rs`。

### Step 4：验证清单（必跑）
1. **语法与模块自检**：
   - `node --check frontend/<style-id>.js` 及 `node --check frontend/app.js`
   - Node ESM 断言校验工厂函数导出及核心纯函数（时间轴定位、分词/折行、逐字进度）
2. **若改了 `src-tauri/src/server.rs`**：
   - 执行 `cargo check --manifest-path src-tauri/Cargo.toml`
3. **GLSL 陷阱自查**：
   - 严禁在 JS 模板字符串写的 GLSL 注释中出现反引号（`` ` ``）或未转义 `${}`！
   - WebGL 失败时必须优雅降级到 Canvas 2D，不得抛未捕获异常。
