// Matrix × Oracle Bone Script — Authentic Sonnet Edition (甲骨矩阵 · 商籁实测精修版)
// Built directly from observed Folia Sonnet (商籁) architecture:
// 1. 3-tier dramatic scale hierarchy:
//    - 4x–5x ultra-thin outlined giant background typography + monumental Oracle Bone rubbings
//    - 2x–3x high-contrast asymmetric hero words (mixed horizontal & vertical stacking)
//    - 1x quiet pinned dual-line bottom anchor subtitle for effortless readability
// 2. Signature Sonnet kinetic mechanics:
//    - Cyan/Red RGB chromatic-split convergence on word entrance (裂光合焦)
//    - Diagonal triangular mask-reveal & dashed/solid bounding frame with corner arrows (↗ ↙)
//    - Dual-arc dashed/solid trajectory lines + glowing anchor nodes connecting successive word coordinates
//    - Per-character karaoke bloom sweep & brief Oracle Bone glyph flash
// 3. Background & HUD:
//    - WebGL "隐现" (Latent) background: fluid vortex swirl + 2.5px halftone dithering + 35% dark readability veil
//    - Rotating dual-hexagon reticle, hairlines, crosshair, left vertical `[ ORACLE ] SONNET` tag, and cinema L-frame.

export const ORACLE_GLYPHS = [
  // 日
  [[[-0.55, -0.7], [0.55, -0.7], [0.68, 0], [0.55, 0.7], [-0.55, 0.7], [-0.68, 0], [-0.55, -0.7]], [[-0.14, 0], [0.14, 0]]],
  // 月
  [[[0.35, -0.82], [-0.28, -0.58], [-0.5, 0], [-0.28, 0.58], [0.35, 0.82]], [[0.35, -0.82], [0.05, -0.35], [0.02, 0.35], [0.35, 0.82]], [[-0.2, -0.1], [0.02, -0.1]]],
  // 山
  [[[-0.82, 0.72], [-0.82, -0.12], [-0.45, 0.38], [0, -0.82], [0.45, 0.38], [0.82, -0.12], [0.82, 0.72]], [[-0.86, 0.72], [0.86, 0.72]]],
  // 水
  [[[0, -0.86], [-0.22, -0.35], [0.22, 0.25], [0, 0.86]], [[-0.62, -0.55], [-0.46, -0.32]], [[-0.68, 0.15], [-0.48, 0.42]], [[0.62, -0.55], [0.46, -0.32]], [[0.68, 0.15], [0.48, 0.42]]],
  // 火
  [[[-0.68, 0.78], [-0.25, 0.22], [0, -0.82], [0.25, 0.22], [0.68, 0.78]], [[-0.78, -0.12], [-0.42, 0.32]], [[0.78, -0.12], [0.42, 0.32]]],
  // 木
  [[[0, -0.84], [0, 0.84]], [[-0.74, -0.52], [0, -0.12], [0.74, -0.52]], [[-0.72, 0.68], [0, 0.2], [0.72, 0.68]]],
  // 林
  [[[-0.45, -0.78], [-0.45, 0.78]], [[-0.86, -0.42], [-0.45, -0.1], [-0.08, -0.42]], [[-0.82, 0.62], [-0.45, 0.24], [-0.1, 0.62]], [[0.45, -0.78], [0.45, 0.78]], [[0.08, -0.42], [0.45, -0.1], [0.86, -0.42]], [[0.1, 0.62], [0.45, 0.24], [0.82, 0.62]]],
  // 人
  [[[0.12, -0.82], [-0.12, -0.18], [-0.52, 0.84]], [[-0.08, -0.25], [0.56, 0.32]]],
  // 大
  [[[0, -0.84], [0, 0.12]], [[-0.82, -0.26], [0, -0.42], [0.82, -0.26]], [[-0.66, 0.84], [0, 0.12], [0.66, 0.84]]],
  // 天
  [[[-0.26, -0.86], [0.26, -0.86], [0.26, -0.54], [-0.26, -0.54], [-0.26, -0.86]], [[0, -0.54], [0, 0.18]], [[-0.78, -0.18], [0, -0.32], [0.78, -0.18]], [[-0.62, 0.84], [0, 0.18], [0.62, 0.84]]],
  // 王
  [[[-0.64, -0.72], [0.64, -0.72]], [[-0.5, -0.05], [0.5, -0.05]], [[-0.78, 0.74], [0.78, 0.74]], [[0, -0.72], [0, 0.74]]],
  // 中
  [[[0, -0.88], [0, 0.88]], [[-0.44, -0.38], [0.44, -0.38], [0.44, 0.32], [-0.44, 0.32], [-0.44, -0.38]], [[0, -0.88], [0.48, -0.68]], [[0, 0.88], [-0.48, 0.68]]],
  // 目
  [[[-0.82, 0], [-0.36, -0.48], [0.36, -0.48], [0.82, 0], [0.36, 0.48], [-0.36, 0.48], [-0.82, 0]], [[-0.22, -0.34], [-0.22, 0.34]], [[0.22, -0.34], [0.22, 0.34]], [[-0.08, 0], [0.08, 0]]],
  // 口
  [[[-0.68, -0.42], [-0.52, 0.48], [0, 0.66], [0.52, 0.48], [0.68, -0.42]], [[-0.68, -0.42], [0, -0.22], [0.68, -0.42]]],
  // 心
  [[[0, -0.78], [-0.54, -0.26], [-0.42, 0.56], [0.1, 0.82], [0.56, 0.36], [0.44, -0.38], [0, -0.78]], [[0, -0.48], [0, 0.32]], [[-0.28, -0.08], [0.24, 0.14]]],
  // 雨
  [[[-0.82, -0.76], [0.82, -0.76]], [[-0.72, -0.42], [0.72, -0.42]], [[-0.5, -0.14], [-0.5, 0.14]], [[0, -0.14], [0, 0.14]], [[0.5, -0.14], [0.5, 0.14]], [[-0.5, 0.44], [-0.5, 0.72]], [[0, 0.44], [0, 0.72]], [[0.5, 0.44], [0.5, 0.72]]],
  // 雷
  [[[-0.78, -0.68], [0.78, -0.68]], [[0, -0.68], [-0.28, -0.12], [0.28, 0.12], [0, 0.76]], [[-0.68, -0.18], [-0.36, -0.18], [-0.36, 0.18], [-0.68, 0.18], [-0.68, -0.04]], [[0.68, -0.18], [0.36, -0.18], [0.36, 0.18], [0.68, 0.18], [0.68, -0.04]]],
  // 电
  [[[0.24, -0.86], [-0.34, -0.24], [0.32, 0.06], [-0.22, 0.62], [0.38, 0.84]], [[-0.64, -0.32], [-0.34, -0.24]], [[0.66, 0.16], [0.32, 0.06]]],
  // 云
  [[[-0.72, -0.66], [0.72, -0.66]], [[-0.54, -0.26], [0.54, -0.26]], [[0, -0.26], [-0.56, 0.24], [0.46, 0.24], [0.62, 0.66], [-0.14, 0.78]]],
  // 星
  [[[-0.52, -0.78], [-0.24, -0.78], [-0.24, -0.48], [-0.52, -0.48], [-0.52, -0.78]], [[0.24, -0.78], [0.52, -0.78], [0.52, -0.48], [0.24, -0.48], [0.24, -0.78]], [[-0.14, -0.36], [0.14, -0.36], [0.14, -0.08], [-0.14, -0.08], [-0.14, -0.36]], [[0, -0.08], [0, 0.78]], [[-0.48, 0.24], [0, 0.44], [0.48, 0.24]], [[-0.68, 0.78], [0.68, 0.78]]],
  // 川
  [[[-0.58, -0.82], [-0.72, -0.2], [-0.46, 0.3], [-0.6, 0.82]], [[0, -0.82], [-0.14, -0.2], [0.14, 0.3], [0, 0.82]], [[0.58, -0.82], [0.44, -0.2], [0.7, 0.3], [0.56, 0.82]]],
  // 泉
  [[[-0.42, -0.82], [0.42, -0.82], [0.52, -0.28], [0, -0.08], [-0.52, -0.28], [-0.42, -0.82]], [[0, -0.08], [-0.16, 0.4], [0.14, 0.84]], [[-0.52, 0.24], [-0.34, 0.66]], [[0.52, 0.24], [0.34, 0.66]]],
  // 光
  [[[-0.48, -0.22], [0, -0.84], [0.48, -0.22]], [[-0.68, -0.54], [-0.34, -0.28]], [[0.68, -0.54], [0.34, -0.28]], [[-0.16, -0.14], [-0.16, 0.44], [-0.58, 0.82]], [[0.14, -0.14], [0.14, 0.56], [0.66, 0.76]]],
  // 明
  [[[-0.78, -0.46], [-0.22, -0.46], [-0.22, 0.38], [-0.78, 0.38], [-0.78, -0.46]], [[-0.58, -0.04], [-0.42, -0.04]], [[0.66, -0.68], [0.22, -0.34], [0.16, 0.24], [0.62, 0.68]], [[0.66, -0.68], [0.46, 0], [0.62, 0.68]]],
  // 龙
  [[[-0.36, -0.84], [0.06, -0.58], [0.44, -0.82]], [[-0.56, -0.42], [0.32, -0.42], [0.32, -0.08], [-0.46, -0.08]], [[0.32, -0.24], [0.68, 0.16], [0.26, 0.56], [-0.52, 0.44], [-0.24, 0.84], [0.66, 0.82]]],
  // 龟
  [[[0, -0.84], [0, -0.52]], [[-0.52, -0.52], [0.52, -0.52], [0.68, 0.08], [0.46, 0.66], [-0.46, 0.66], [-0.68, 0.08], [-0.52, -0.52]], [[0, -0.52], [0, 0.66]], [[-0.58, 0.06], [0.58, 0.06]], [[-0.78, -0.32], [-0.52, -0.22]], [[0.78, -0.32], [0.52, -0.22]], [[0, 0.66], [0, 0.88]]],
  // 鱼
  [[[0, -0.84], [-0.48, -0.22], [-0.42, 0.32], [0, 0.56], [0.42, 0.32], [0.48, -0.22], [0, -0.84]], [[-0.36, -0.04], [0.36, -0.04]], [[0, -0.42], [0, 0.56]], [[0, 0.56], [-0.46, 0.86], [0, 0.72], [0.46, 0.86], [0, 0.56]]],
  // 鸟
  [[[0.06, -0.84], [0.34, -0.58], [0.16, -0.24], [0.48, 0.12], [0.12, 0.52], [-0.46, 0.58], [-0.72, 0.22], [-0.14, -0.18], [0.06, -0.84]], [[0.34, -0.58], [0.66, -0.52]], [[-0.08, 0.54], [-0.24, 0.86]], [[0.2, 0.5], [0.36, 0.86]]],
  // 鹿
  [[[-0.58, -0.82], [-0.24, -0.46], [0.24, -0.46], [0.58, -0.82]], [[-0.24, -0.82], [-0.24, -0.46]], [[0.24, -0.82], [0.24, -0.46]], [[-0.46, -0.46], [0.46, -0.46], [0.52, 0.26], [-0.46, 0.26], [-0.46, -0.46]], [[-0.38, 0.26], [-0.52, 0.84]], [[0.38, 0.26], [0.52, 0.84]]],
  // 马
  [[[-0.46, -0.78], [0.28, -0.78], [0.58, -0.36], [0.24, -0.22], [0.24, 0.42], [-0.46, 0.42], [-0.46, -0.78]], [[-0.72, -0.54], [-0.46, -0.54]], [[-0.72, -0.18], [-0.46, -0.18]], [[-0.42, 0.42], [-0.58, 0.84]], [[0.18, 0.42], [0.36, 0.84]], [[0.48, 0.36], [0.74, 0.72]]],
  // 羊
  [[[-0.74, -0.54], [-0.46, -0.82], [0, -0.46], [0.46, -0.82], [0.74, -0.54]], [[0, -0.46], [0, 0.84]], [[-0.56, 0], [0.56, 0]], [[-0.44, 0.44], [0.44, 0.44]]],
  // 舟
  [[[-0.42, -0.82], [0.42, -0.82], [0.52, 0.38], [0.28, 0.82], [-0.28, 0.82], [-0.52, 0.38], [-0.42, -0.82]], [[-0.46, -0.22], [0.46, -0.22]], [[-0.46, 0.26], [0.46, 0.26]]],
  // 车
  [[[0, -0.86], [0, 0.86]], [[-0.78, 0], [0.78, 0]], [[-0.36, -0.32], [0.36, -0.32], [0.36, 0.32], [-0.36, 0.32], [-0.36, -0.32]], [[-0.84, -0.42], [-0.68, -0.42], [-0.68, 0.42], [-0.84, 0.42]], [[0.68, -0.42], [0.84, -0.42], [0.84, 0.42], [0.68, 0.42]]],
  // 门
  [[[-0.74, 0.84], [-0.74, -0.78], [-0.14, -0.78], [-0.14, 0.18]], [[-0.74, -0.28], [-0.14, -0.28]], [[0.74, 0.84], [0.74, -0.78], [0.14, -0.78], [0.14, 0.18]], [[0.74, -0.28], [0.14, -0.28]]],
  // 户
  [[[-0.48, 0.84], [-0.48, -0.78], [0.52, -0.78], [0.52, 0.18], [-0.48, 0.18]], [[-0.48, -0.32], [0.52, -0.32]]],
  // 网
  [[[-0.76, 0.78], [-0.76, -0.72], [0.76, -0.72], [0.76, 0.78]], [[-0.72, -0.68], [0.72, 0.72]], [[0.72, -0.68], [-0.72, 0.72]], [[0, -0.72], [0, 0.78]]],
  // 戈
  [[[-0.1, -0.84], [-0.1, 0.84]], [[-0.78, -0.34], [0.72, -0.34]], [[-0.1, -0.34], [0.54, 0.48]], [[-0.56, -0.54], [-0.56, -0.14]]],
  // 弓
  [[[-0.24, -0.84], [0.46, -0.52], [-0.12, 0], [0.46, 0.52], [-0.24, 0.84]], [[-0.24, -0.84], [-0.24, 0.84]]],
  // 矢
  [[[0, -0.86], [0, 0.76]], [[-0.42, -0.36], [0, -0.86], [0.42, -0.36]], [[-0.48, 0.32], [0.48, 0.32]], [[-0.36, 0.84], [0, 0.62], [0.36, 0.84]]],
  // 鼎
  [[[-0.62, -0.76], [-0.62, -0.44]], [[0.62, -0.76], [0.62, -0.44]], [[-0.72, -0.44], [0.72, -0.44], [0.62, 0.32], [-0.62, 0.32], [-0.72, -0.44]], [[-0.44, 0.32], [-0.66, 0.84]], [[0, 0.32], [0, 0.84]], [[0.44, 0.32], [0.66, 0.84]]],
  // 玉
  [[[0, -0.84], [0, 0.84]], [[-0.64, -0.56], [0.64, -0.56]], [[-0.54, 0], [0.54, 0]], [[-0.68, 0.58], [0.68, 0.58]]],
  // 贝
  [[[0, -0.82], [-0.56, -0.26], [-0.46, 0.48], [0.46, 0.48], [0.56, -0.26], [0, -0.82]], [[-0.48, -0.06], [0.48, -0.06]], [[-0.36, 0.48], [-0.58, 0.84]], [[0.36, 0.48], [0.58, 0.84]]],
  // 册
  [[[-0.62, -0.74], [-0.62, 0.74]], [[-0.2, -0.82], [-0.2, 0.82]], [[0.22, -0.74], [0.22, 0.74]], [[0.64, -0.82], [0.64, 0.82]], [[-0.82, -0.14], [0.82, 0.14]], [[-0.82, 0.24], [0.82, -0.04]]],
  // 文
  [[[0, -0.84], [0, -0.52]], [[-0.74, -0.46], [0.74, -0.46]], [[-0.52, -0.46], [0.52, 0.82]], [[0.52, -0.46], [-0.52, 0.82]], [[-0.22, 0.02], [0.22, 0.02]]],
  // 乐
  [[[-0.62, -0.72], [-0.34, -0.42], [-0.62, -0.12], [-0.34, -0.12]], [[0.62, -0.72], [0.34, -0.42], [0.62, -0.12], [0.34, -0.12]], [[0, -0.82], [0, 0.82]], [[-0.72, 0.18], [0.72, 0.18]], [[-0.58, 0.8], [0, 0.22], [0.58, 0.8]]],
  // 舞
  [[[0, -0.76], [0, 0.24]], [[-0.78, -0.34], [0.78, -0.34]], [[-0.78, -0.34], [-0.64, 0.18]], [[-0.52, -0.34], [-0.38, 0.18]], [[0.78, -0.34], [0.64, 0.18]], [[0.52, -0.34], [0.38, 0.18]], [[-0.52, 0.82], [0, 0.24], [0.52, 0.82]]],
  // 音
  [[[-0.36, -0.82], [0.36, -0.82]], [[0, -0.82], [0, -0.32]], [[-0.72, -0.32], [0.72, -0.32]], [[-0.54, 0.04], [-0.42, 0.72], [0.42, 0.72], [0.54, 0.04], [-0.54, 0.04]], [[-0.26, 0.36], [0.26, 0.36]]],
  // 声
  [[[-0.68, -0.22], [0, -0.78], [0.68, -0.22]], [[-0.56, 0.04], [0.56, 0.04]], [[-0.42, 0.04], [-0.56, 0.74]], [[0.42, 0.04], [0.56, 0.74]], [[0, 0.22], [0, 0.82]]],
  // 行
  [[[-0.76, -0.78], [-0.34, -0.28], [-0.76, 0.22]], [[-0.34, -0.28], [-0.34, 0.82]], [[0.76, -0.78], [0.34, -0.28], [0.76, 0.22]], [[0.34, -0.28], [0.34, 0.82]]],
  // 永
  [[[0, -0.86], [-0.14, -0.22], [0.14, 0.32], [0, 0.86]], [[-0.68, -0.44], [-0.12, -0.18]], [[0.68, -0.44], [0.12, -0.18]], [[-0.66, 0.56], [-0.08, 0.22]], [[0.66, 0.56], [0.08, 0.22]]],
  // 生
  [[[0, -0.82], [0, 0.76]], [[-0.62, -0.36], [0, 0.06], [0.62, -0.36]], [[-0.74, 0.76], [0.74, 0.76]]],
  // 止
  [[[0, -0.82], [0, 0.68]], [[-0.56, -0.24], [-0.56, 0.68]], [[0, -0.12], [0.56, -0.12]], [[-0.76, 0.68], [0.76, 0.68]]],
  // 又
  [[[-0.64, -0.58], [0, -0.12], [0.64, -0.66]], [[0, -0.82], [0, -0.12], [-0.18, 0.84]]],
  // 竹
  [[[-0.44, -0.78], [-0.44, 0.82]], [[-0.82, -0.14], [-0.44, -0.56], [-0.08, -0.14]], [[0.44, -0.78], [0.44, 0.82]], [[0.08, -0.14], [0.44, -0.56], [0.82, -0.14]]],
  // 禾
  [[[0.44, -0.82], [0, -0.56], [0, 0.82]], [[-0.64, -0.26], [0.64, -0.26]], [[-0.58, 0.62], [0, 0.08], [0.58, 0.62]]],
  // 子
  [[[-0.28, -0.84], [0.28, -0.84], [0.28, -0.44], [-0.28, -0.44], [-0.28, -0.84]], [[0, -0.44], [0, 0.84]], [[-0.68, -0.22], [0, 0.04], [0.68, -0.22]]],
  // 女
  [[[-0.18, -0.82], [0.36, -0.24], [-0.42, 0.62], [0.56, 0.82]], [[-0.64, -0.24], [0.64, -0.24]]],
  // 皿
  [[[-0.76, -0.44], [-0.56, 0.42], [0.56, 0.42], [0.76, -0.44], [-0.76, -0.44]], [[-0.36, 0.42], [-0.48, 0.78]], [[0.36, 0.42], [0.48, 0.78]], [[-0.78, 0.78], [0.78, 0.78]]],
  // 卜
  [[[0, -0.86], [0, 0.86]], [[0, -0.12], [0.68, -0.56]]],
  // 占
  [[[0, -0.86], [0, -0.02]], [[0, -0.52], [0.56, -0.78]], [[-0.56, 0.06], [-0.42, 0.78], [0.42, 0.78], [0.56, 0.06], [-0.56, 0.06]]],
  // 兆
  [[[-0.16, -0.84], [-0.16, 0.84]], [[-0.16, -0.26], [-0.72, -0.58]], [[-0.16, 0.24], [-0.72, 0.56]], [[0.16, -0.84], [0.16, 0.84]], [[0.16, -0.26], [0.72, -0.58]], [[0.16, 0.24], [0.72, 0.56]]],
  // 风
  [[[-0.48, -0.78], [0.48, -0.78], [0.62, 0.46], [0.84, 0.8]], [[-0.48, -0.78], [-0.56, 0.48], [-0.76, 0.8]], [[-0.24, -0.34], [0.24, -0.34], [0, 0.48], [-0.24, -0.34]]],
  // 犬
  [[[-0.46, -0.74], [-0.16, -0.46], [0.56, -0.46], [0.72, -0.76]], [[-0.16, -0.46], [-0.16, 0.42], [-0.56, 0.84]], [[0.36, -0.46], [0.36, 0.42], [0.68, 0.84]], [[-0.16, 0.04], [0.36, 0.04]]],
  // 虫
  [[[0, -0.82], [-0.36, -0.48], [0, -0.14], [0.36, -0.48], [0, -0.82]], [[0, -0.14], [-0.28, 0.28], [0.28, 0.58], [-0.16, 0.84]]],
];

const CANVAS_ID = "yoyo-matrix-oracle-canvas";
const SERIF_FONT =
  '"Source Han Serif SC", "Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif';
const MONO_FONT =
  '"JetBrains Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, Consolas, monospace';
const INLINE_WORD_TIME_RE = /<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g;
const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

let cachedPaths = null;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeOutExpo(t) {
  const c = clamp(t, 0, 1);
  return c >= 1 ? 1 : 1 - Math.pow(2, -10 * c);
}

function easeOutQuint(t) {
  const c = clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 5);
}

function hashSeed(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function lerpRgb(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function rgbStr(rgb, a = 1) {
  const r = Math.round(clamp(rgb[0], 0, 255));
  const g = Math.round(clamp(rgb[1], 0, 255));
  const b = Math.round(clamp(rgb[2], 0, 255));
  return a >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${clamp(a, 0, 1).toFixed(3)})`;
}

function getGlyphPaths() {
  if (cachedPaths) return cachedPaths;
  if (typeof Path2D !== "function") return null;
  cachedPaths = ORACLE_GLYPHS.map((strokes) => {
    const p = new Path2D();
    for (const pts of strokes) {
      if (!pts.length) continue;
      p.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i += 1) p.lineTo(pts[i][0], pts[i][1]);
    }
    return p;
  });
  return cachedPaths;
}

function drawOracleGlyph(ctx, glyphIdx, cx, cy, halfSize, color, lineWidth, alpha = 1) {
  if (alpha <= 0.004 || halfSize <= 0.5) return;
  const n = Math.floor(Number.isFinite(glyphIdx) ? glyphIdx : 0);
  const idx = ((n % ORACLE_GLYPHS.length) + ORACLE_GLYPHS.length) % ORACLE_GLYPHS.length;
  const paths = getGlyphPaths();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(halfSize, halfSize);
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.6, lineWidth) / halfSize;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (paths) {
    ctx.stroke(paths[idx]);
  } else {
    const strokes = ORACLE_GLYPHS[idx];
    ctx.beginPath();
    for (const pts of strokes) {
      if (!pts.length) continue;
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function lineStartOf(item) {
  const v = item?.startTime ?? item?.t ?? item?.time;
  return Number.isFinite(v) ? v : NaN;
}

function lineTextOf(item) {
  return String(item?.fullText ?? item?.text ?? "").replace(INLINE_WORD_TIME_RE, "").trim();
}

export function findActiveLyricIndex(lines, currentTime) {
  if (!Array.isArray(lines) || !lines.length) return -1;
  const t = Number(currentTime || 0) + 0.06;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const st = lineStartOf(lines[mid]);
    if (Number.isFinite(st) && st <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function tokenizeVerticalLyric(text) {
  const clean = String(text || "").replace(INLINE_WORD_TIME_RE, "").trim();
  if (!clean) return [];
  const tokens = [];
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[A-Za-z0-9]/.test(ch)) {
      let j = i + 1;
      while (j < clean.length && /[A-Za-z0-9''\-]/.test(clean[j])) j += 1;
      tokens.push({ text: clean.slice(i, j), isLatin: true, units: Math.min(2.2, 0.55 * (j - i)) });
      i = j;
    } else {
      tokens.push({ text: ch, isLatin: false, units: 1 });
      i += 1;
    }
  }
  return tokens;
}

export function splitLyricColumns(text, maxUnitsPerCol = 8) {
  const tokens = tokenizeVerticalLyric(text);
  if (!tokens.length) return [];
  const cols = [];
  let cur = [];
  let units = 0;
  for (const tok of tokens) {
    if (cur.length && units + tok.units > maxUnitsPerCol) {
      cols.push(cur);
      cur = [];
      units = 0;
    }
    cur.push(tok);
    units += tok.units;
  }
  if (cur.length) cols.push(cur);
  return cols;
}

export function computeCharDecodeState(
  tokenText,
  slotIndex,
  totalSlots,
  elapsedSec,
  lineSeed = 0,
  wordTiming = null
) {
  const count = Math.max(1, totalSlots);
  let startSec;
  let decodeDur;
  if (wordTiming && Number.isFinite(wordTiming.startOffset)) {
    startSec = Math.max(0, wordTiming.startOffset);
    decodeDur = clamp(Number(wordTiming.duration) || 0.2, 0.12, 0.34);
  } else {
    const stagger = Math.min(0.065, 0.65 / count);
    startSec = slotIndex * stagger;
    decodeDur = 0.2;
  }
  const dt = elapsedSec - startSec;
  if (dt < -0.02) {
    return { phase: "pending", progress: 0, glyphIdx: Math.floor(hashSeed(lineSeed * 31 + slotIndex) * ORACLE_GLYPHS.length) };
  }
  if (dt < decodeDur) {
    const p = clamp((dt + 0.02) / (decodeDur + 0.02), 0, 1);
    const frameStep = Math.floor(Math.max(0, dt) * 18);
    const glyphIdx = Math.floor(hashSeed(lineSeed * 53 + slotIndex * 17 + frameStep) * ORACLE_GLYPHS.length);
    return { phase: "decoding", progress: p, glyphIdx };
  }
  return {
    phase: "settled",
    progress: 1,
    settleAge: dt - decodeDur,
    glyphIdx: Math.floor(hashSeed(lineSeed * 31 + slotIndex) * ORACLE_GLYPHS.length),
  };
}

// Segment phrase into 2-4 asymmetric Sonnet word chunks (English words or rhythmic CJK phrases)
function segmentSonnetChunks(text) {
  const clean = String(text || "").replace(INLINE_WORD_TIME_RE, "").trim();
  if (!clean) return [];
  const byPunct = clean.split(/[，,。！？!?、；;：:\s]+/).filter(Boolean);
  if (byPunct.length >= 2 && byPunct.length <= 5) return byPunct;
  const chars = Array.from(clean);
  if (chars.length <= 4) return [clean];
  const groups = chars.length <= 7 ? 2 : chars.length <= 13 ? 3 : 4;
  const res = [];
  let pos = 0;
  for (let g = 0; g < groups; g += 1) {
    const take = Math.max(1, Math.round((chars.length - pos) / (groups - g)));
    res.push(chars.slice(pos, pos + take).join(""));
    pos += take;
  }
  return res.filter(Boolean);
}

// Build deterministic Sonnet world-space shot choreography with dramatic scale contrast & trajectory nodes
function buildPhraseShot(lineIdx, line, nextLine, baseUnit) {
  const text = lineTextOf(line);
  const start = lineStartOf(line) || 0;
  const nextStart = nextLine && Number.isFinite(lineStartOf(nextLine)) ? lineStartOf(nextLine) : start + 4.0;
  const dur = clamp(nextStart - start, 1.0, 9.0);
  const chunks = segmentSonnetChunks(text);
  const s1 = hashSeed(lineIdx * 19 + 3);
  const s2 = hashSeed(lineIdx * 37 + 11);
  const s3 = hashSeed(lineIdx * 53 + 23);

  // World-space camera anchor moves purposefully across the poster canvas
  const worldX = Math.sin(lineIdx * 1.35) * baseUnit * 0.92 + (lineIdx % 2 === 0 ? 1 : -1) * baseUnit * 0.25;
  const worldY = lineIdx * baseUnit * 0.78 + (s2 - 0.5) * baseUnit * 0.22;

  const isCjk = (text.match(CJK_RE) || []).length >= 2;
  const heroIdx = Math.floor(s3 * chunks.length);
  const shotRot = (s1 - 0.5) * 0.12;

  // Asymmetric coordinate slots within the shot (left-mid, bottom-right, upper-center)
  const slotTemplates = [
    { x: -0.26, y: -0.14 },
    { x: 0.22, y: 0.06 },
    { x: -0.12, y: 0.22 },
    { x: 0.28, y: -0.18 },
    { x: 0.04, y: -0.02 },
  ];

  const items = [];
  const totalLen = Math.max(1, chunks.reduce((a, c) => a + c.length, 0));
  let acc = 0;

  for (let i = 0; i < chunks.length; i += 1) {
    const ch = chunks[i];
    const isHero = i === heroIdx;
    const cs = hashSeed(lineIdx * 71 + i * 29 + 5);
    const startFrac = (acc / totalLen) * 0.72;
    const endFrac = ((acc + ch.length) / totalLen) * 0.92;
    acc += ch.length;

    const slot = slotTemplates[(lineIdx + i) % slotTemplates.length];
    // Short English prepositions (<=3 chars) or CJK hero columns stack vertically (Sonnet signature!)
    const isShortLatinStack = !isCjk && ch.length <= 3 && i !== heroIdx && i % 2 === 1;
    const isCjkVertical = isCjk && (isHero ? lineIdx % 2 === 1 : ch.length <= 4 && i % 2 === 1);
    const vertical = isShortLatinStack || isCjkVertical;

    const fontSize = Math.round(
      clamp(baseUnit * (isHero ? 0.135 : 0.068 + cs * 0.025), isHero ? 52 : 28, isHero ? 148 : 74)
    );

    items.push({
      text: ch,
      isHero,
      vertical,
      framed: isHero || (i === (heroIdx + 1) % chunks.length),
      diagMask: !isHero && i % 2 === 0,
      ox: slot.x * baseUnit + (cs - 0.5) * baseUnit * 0.1,
      oy: slot.y * baseUnit + (hashSeed(lineIdx * 13 + i) - 0.5) * baseUnit * 0.08,
      fontSize,
      startTime: start + startFrac * dur,
      endTime: start + endFrac * dur,
      glyphIdx: Math.floor(hashSeed(lineIdx * 41 + i * 17) * ORACLE_GLYPHS.length),
    });
  }

  // Giant 4.5x hollow outline letter/char for Sonnet background depth (`巨型装饰镂空文字`)
  const giantChar = chunks[heroIdx] ? Array.from(chunks[heroIdx])[0] : "日";

  return {
    lineIdx,
    text,
    start,
    dur,
    worldX,
    worldY,
    shotRot,
    items,
    giantChar,
    landmarkGlyph: Math.abs(lineIdx * 11 + 5) % ORACLE_GLYPHS.length,
    landmarkX: (s2 - 0.5) * baseUnit * 0.7,
    landmarkY: (s3 - 0.5) * baseUnit * 0.4,
  };
}

function detectDaylightMode(doc, snapshot) {
  if (typeof snapshot?.isDaylight === "boolean") return snapshot.isDaylight;
  try {
    const root = doc?.documentElement;
    const theme = root?.dataset?.theme || root?.getAttribute("data-theme") || "";
    if (/light|day/i.test(theme)) return true;
    if (/dark|night/i.test(theme)) return false;
  } catch {}
  return false;
}

function createCoverPaletteSampler() {
  let loadedUrl = "";
  let targetAccent = [218, 180, 122]; // warm gold/bronze
  let targetSecondary = [92, 168, 152]; // celadon jade
  let curAccent = [...targetAccent];
  let curSecondary = [...targetSecondary];

  function sample(url) {
    if (!url || url === loadedUrl) return;
    loadedUrl = url;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 16;
        c.height = 16;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) return;
        g.drawImage(img, 0, 0, 16, 16);
        const data = g.getImageData(0, 0, 16, 16).data;
        let bestSat = -1;
        let bestRgb = null;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          const r = data[i];
          const gr = data[i + 1];
          const b = data[i + 2];
          const mx = Math.max(r, gr, b);
          const mn = Math.min(r, gr, b);
          const lum = (r * 0.299 + gr * 0.587 + b * 0.114) / 255;
          const sat = mx > 0 ? (mx - mn) / mx : 0;
          rSum += r;
          gSum += gr;
          bSum += b;
          count += 1;
          const score = sat * (1 - Math.abs(lum - 0.52) * 1.3);
          if (score > bestSat) {
            bestSat = score;
            bestRgb = [r, gr, b];
          }
        }
        if (bestRgb && bestSat > 0.1) {
          targetAccent = [
            clamp(lerp(bestRgb[0], 228, 0.22), 95, 244),
            clamp(lerp(bestRgb[1], 194, 0.22), 90, 232),
            clamp(lerp(bestRgb[2], 142, 0.22), 80, 224),
          ];
        }
        if (count > 0) {
          targetSecondary = lerpRgb([96, 162, 148], [rSum / count, gSum / count, bSum / count], 0.5);
        }
      } catch {}
    };
    img.src = url;
  }

  function step(dt) {
    const k = 1 - Math.exp(-dt * 2.0);
    curAccent = lerpRgb(curAccent, targetAccent, k);
    curSecondary = lerpRgb(curSecondary, targetSecondary, k);
    return { accent: curAccent, secondary: curSecondary };
  }

  return { sample, step };
}

// WebGL Sonnet compositor: "隐现" (Latent) Fluid Swirl + 2.5px Halftone Dithering +
// 35% dark readability veil + motion fast-blur + cyan/red chromatic bloom.
function createSonnetWebGLCompositor(canvas) {
  const gl =
    canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "high-performance" }) ||
    canvas.getContext("experimental-webgl");
  if (!gl) return null;

  const vsSource = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  const fsSource = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uOverlay;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uEnergy;
    uniform float uFastBlur;
    uniform float uRgbShift;
    uniform float uDaylight;
    uniform vec3 uAccent;
    uniform vec3 uSecondary;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }

    void main() {
      vec2 uv = vUv;
      vec2 px = 1.0 / max(uResolution, vec2(1.0));
      vec2 center = uv - 0.5;
      float dist = length(center);

      // 1. "隐现" (Latent) Fluid Swirl + 2.5px Halftone Dithering background
      float t = uTime * 0.18;
      float ang = dist * 2.4 - t * 0.6;
      mat2 swirl = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
      vec2 sp = swirl * center * 2.2 + vec2(t * 0.4, -t * 0.3);
      float f1 = noise(sp * 2.2);
      float f2 = noise(sp * 4.4 + f1 * 1.4 - t * 0.5);
      float fluid = clamp(f1 * 0.55 + f2 * 0.45, 0.0, 1.0);

      // Ordered dot/halftone 2.5px texture
      vec2 cell = floor(gl_FragCoord.xy / 3.0);
      vec2 cellUv = fract(gl_FragCoord.xy / 3.0) - 0.5;
      float dotR = mix(0.14, 0.42, fluid);
      float halftone = 1.0 - smoothstep(dotR - 0.08, dotR + 0.08, length(cellUv));

      vec3 bg;
      if (uDaylight < 0.5) {
        vec3 base = mix(vec3(0.038, 0.034, 0.036), uAccent * 0.28, fluid);
        base = mix(base, uSecondary * 0.22, f2 * 0.45);
        // Blend 55% halftone grain + 35% readability dark veil
        bg = mix(base, base * (0.72 + halftone * 0.52), 0.55) * (0.65 + uEnergy * 0.12);
      } else {
        vec3 paper = vec3(0.955, 0.942, 0.922);
        vec3 wash = mix(paper, uAccent * 0.35 + vec3(0.62), fluid * 0.32);
        bg = mix(wash, wash * (0.94 + halftone * 0.08), 0.45);
      }

      // 2. Sample kinetic typography overlay with motion fast-blur & cyan/red chromatic shift
      vec2 ca = vec2(uRgbShift * px.x, 0.0);
      vec4 ovC = texture2D(uOverlay, uv);
      float ovR = texture2D(uOverlay, clamp(uv + ca, 0.001, 0.999)).r;
      float ovB = texture2D(uOverlay, clamp(uv - ca, 0.001, 0.999)).b;
      vec3 ovRgb = vec3(ovR, ovC.g, ovB);
      float ovA = max(ovC.a, max(texture2D(uOverlay, clamp(uv + ca, 0.001, 0.999)).a, texture2D(uOverlay, clamp(uv - ca, 0.001, 0.999)).a) * 0.72);

      if (uFastBlur > 0.03) {
        vec2 dir = center * uFastBlur * 0.026;
        vec4 s1 = texture2D(uOverlay, clamp(uv - dir * 0.5, 0.001, 0.999));
        vec4 s2 = texture2D(uOverlay, clamp(uv + dir * 0.5, 0.001, 0.999));
        ovRgb = ovRgb * 0.5 + (s1.rgb + s2.rgb) * 0.25;
        ovA = max(ovA, (s1.a + s2.a) * 0.42);
      }

      // Soft bloom around bright white typography
      vec3 bloom = (
        texture2D(uOverlay, clamp(uv + vec2(4.5, 0.0) * px, 0.001, 0.999)).rgb +
        texture2D(uOverlay, clamp(uv - vec2(4.5, 0.0) * px, 0.001, 0.999)).rgb +
        texture2D(uOverlay, clamp(uv + vec2(0.0, 4.5) * px, 0.001, 0.999)).rgb +
        texture2D(uOverlay, clamp(uv - vec2(0.0, 4.5) * px, 0.001, 0.999)).rgb
      ) * 0.25;

      vec3 col = bg * (1.0 - clamp(ovA, 0.0, 1.0)) + ovRgb;
      if (uDaylight < 0.5) {
        col += bloom * 0.42;
      }

      // Vignette + fine film grain
      float vig = smoothstep(0.42, 1.12, dist * 1.38);
      if (uDaylight < 0.5) {
        col *= 1.0 - vig * 0.55;
      } else {
        col = mix(col, col * vec3(0.93, 0.91, 0.88), vig * 0.3);
      }
      col += vec3((hash(uv * uResolution * 0.5 + fract(uTime * 17.3)) - 0.5) * 0.028);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      gl.deleteShader(s);
      return null;
    }
    return s;
  }

  const vs = compile(gl.VERTEX_SHADER, vsSource);
  const fs = compile(gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const loc = {
    aPos: gl.getAttribLocation(prog, "aPos"),
    uOverlay: gl.getUniformLocation(prog, "uOverlay"),
    uResolution: gl.getUniformLocation(prog, "uResolution"),
    uTime: gl.getUniformLocation(prog, "uTime"),
    uEnergy: gl.getUniformLocation(prog, "uEnergy"),
    uFastBlur: gl.getUniformLocation(prog, "uFastBlur"),
    uRgbShift: gl.getUniformLocation(prog, "uRgbShift"),
    uDaylight: gl.getUniformLocation(prog, "uDaylight"),
    uAccent: gl.getUniformLocation(prog, "uAccent"),
    uSecondary: gl.getUniformLocation(prog, "uSecondary"),
  };

  return {
    render(overlayCanvas, w, h, params) {
      gl.viewport(0, 0, w, h);
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc.aPos);
      gl.vertexAttribPointer(loc.aPos, 2, gl.FLOAT, false, 0, 0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, overlayCanvas);
      gl.uniform1i(loc.uOverlay, 0);
      gl.uniform2f(loc.uResolution, w, h);
      gl.uniform1f(loc.uTime, params.time);
      gl.uniform1f(loc.uEnergy, params.energy);
      gl.uniform1f(loc.uFastBlur, params.fastBlur);
      gl.uniform1f(loc.uRgbShift, params.rgbShift);
      gl.uniform1f(loc.uDaylight, params.daylight ? 1 : 0);
      gl.uniform3f(loc.uAccent, params.accent[0] / 255, params.accent[1] / 255, params.accent[2] / 255);
      gl.uniform3f(loc.uSecondary, params.secondary[0] / 255, params.secondary[1] / 255, params.secondary[2] / 255);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    destroy() {
      try {
        gl.deleteTexture(tex);
        gl.deleteBuffer(buf);
        gl.deleteProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
      } catch {}
    },
  };
}

function drawHexReticle(ctx, cx, cy, r, rot, color, alpha) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = rgbStr(color, alpha);
  ctx.lineWidth = 1;
  for (let ring = 0; ring < 2; ring += 1) {
    const rr = r * (ring === 0 ? 1 : 0.68);
    const a0 = rot * (ring === 0 ? 1 : -1.4);
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = a0 + (i * Math.PI) / 3;
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }
  // Tiny center crosshair
  ctx.beginPath();
  ctx.moveTo(-6, 0);
  ctx.lineTo(6, 0);
  ctx.moveTo(0, -6);
  ctx.lineTo(0, 6);
  ctx.stroke();
  ctx.restore();
}

function drawDualArcTrajectory(ctx, x1, y1, x2, y2, progress, color, alpha) {
  if (progress <= 0.01 || alpha <= 0.01) return;
  const mx = (x1 + x2) * 0.5;
  const my = (y1 + y2) * 0.5;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const nx = -dy * 0.24;
  const ny = dx * 0.24;

  ctx.save();
  // Solid primary arc
  ctx.strokeStyle = rgbStr(color, alpha * 0.62);
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(mx + nx, my + ny, lerp(x1, x2, progress), lerp(y1, y2, progress));
  ctx.stroke();

  // Counter-curved dashed secondary arc
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = rgbStr(color, alpha * 0.38);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(mx - nx * 0.85, my - ny * 0.85, lerp(x1, x2, progress), lerp(y1, y2, progress));
  ctx.stroke();
  ctx.setLineDash([]);

  // Glowing anchor node + pixel square trail at tip
  const tipX = lerp(x1, x2, progress);
  const tipY = lerp(y1, y2, progress);
  ctx.fillStyle = rgbStr(color, alpha * 0.9);
  ctx.beginPath();
  ctx.arc(tipX, tipY, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(tipX - 8, tipY - 2, 3, 3);
  ctx.restore();
}

function findMatchingSubtitle(list, currentTime) {
  if (!Array.isArray(list) || !list.length) return "";
  const idx = findActiveLyricIndex(list, currentTime);
  return idx >= 0 ? lineTextOf(list[idx]) : "";
}

export function createMatrixOracleVisualizer(getState) {
  let hostDoc = null;
  let displayCanvas = null;
  let overlayCanvas = null;
  let overlayCtx = null;
  let fallbackCtx = null;
  let glComp = null;
  let rafId = 0;
  let running = false;
  let lastFrameMs = 0;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let clockSec = 0;
  let resizeHandler = null;

  const paletteSampler = createCoverPaletteSampler();
  const cam = { x: 0, y: 0, zoom: 1, rot: 0, tx: 0, ty: 0, tzoom: 1, trot: 0 };
  const shotCache = new Map();
  let cachedTrackId = "";
  let lastLineIdx = -1;
  let lastChunkIdx = -1;
  let cutPulse = 0;
  let prevBass = 0;
  let beatPulse = 0;
  let smoothEnergy = 0;
  let flashCooldown = 0;
  const oracleCols = [
    { u: 0.075, rows: 7, scale: 0.022, speed: 0.26, seed: 11 },
    { u: 0.16, rows: 8, scale: 0.019, speed: 0.34, seed: 29 },
    { u: 0.245, rows: 6, scale: 0.016, speed: 0.42, seed: 47 },
    { u: 0.755, rows: 6, scale: 0.016, speed: 0.39, seed: 61 },
    { u: 0.84, rows: 8, scale: 0.019, speed: 0.31, seed: 83 },
    { u: 0.925, rows: 7, scale: 0.022, speed: 0.24, seed: 97 },
  ];
  const oracleFlashes = new Map();

  function triggerOracleFlashes(count) {
    for (let n = 0; n < count; n += 1) {
      const ci = Math.floor(Math.random() * oracleCols.length);
      const ri = Math.floor(Math.random() * oracleCols[ci].rows);
      oracleFlashes.set(`${ci}:${ri}`, 1.0);
    }
  }

  function drawOracleParallaxMatrix(ctx, w, h, ink, accent, daylight) {
    const baseUnit = Math.min(w, h);
    const driftX = ((cam.x * 0.35) % 90 + 90) % 90 - 45;
    const driftY = ((cam.y * 0.35) % 120 + 120) % 120 - 60;
    const baseAlpha = daylight ? 0.085 : 0.095;

    ctx.save();
    for (let ci = 0; ci < oracleCols.length; ci += 1) {
      const col = oracleCols[ci];
      const cx = col.u * w - driftX * (col.speed / 0.35);
      const half = Math.max(10, baseUnit * col.scale * 0.5);
      const stepY = h / (col.rows + 1);
      const colOffsetY = -driftY * (col.speed / 0.35) + (ci % 2 === 0 ? -12 : 12);

      // Faint bamboo/bone slip division hairline
      ctx.strokeStyle = rgbStr(ink, daylight ? 0.045 : 0.04);
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(cx + half * 1.65, h * 0.08);
      ctx.lineTo(cx + half * 1.65, h * 0.92);
      ctx.stroke();

      for (let ri = 0; ri < col.rows; ri += 1) {
        const key = `${ci}:${ri}`;
        const flash = oracleFlashes.get(key) || 0;
        const gy = stepY * (ri + 1) + colOffsetY;
        if (gy < -half * 2 || gy > h + half * 2) continue;
        // Slow deterministic glyph rotation on active flash or long idle cycle
        const phase = Math.floor(clockSec * 0.08 + col.seed + ri * 3);
        const glyphIdx = Math.floor(hashSeed(col.seed * 13 + ri * 29 + phase) * ORACLE_GLYPHS.length);
        const breathe = 0.015 * Math.sin(clockSec * 0.9 + col.seed + ri);
        const alpha = clamp(baseAlpha + breathe + flash * 0.34, 0, 0.5);
        const color = flash > 0.08 ? rgbStr(lerpRgb(ink, accent, clamp(flash * 1.35, 0, 1)), 1) : rgbStr(ink, 1);
        drawOracleGlyph(ctx, glyphIdx, cx, gy, half * (1 + flash * 0.14), color, 1.0 + flash * 0.65, alpha);
      }
    }
    ctx.restore();
  }

  function getShot(lyrics, idx) {
    if (idx < 0 || idx >= lyrics.length) return null;
    const baseUnit = Math.min(width || 1280, height || 720);
    const key = `${idx}:${Math.round(baseUnit / 32)}`;
    if (!shotCache.has(key)) {
      shotCache.set(key, buildPhraseShot(idx, lyrics[idx], lyrics[idx + 1] || null, baseUnit));
    }
    return shotCache.get(key);
  }

  function syncSize() {
    if (!hostDoc || !displayCanvas) return;
    const win = hostDoc.defaultView || window;
    const w = Math.max(320, win.innerWidth || 1280);
    const h = Math.max(240, win.innerHeight || 720);
    const nextDpr = Math.min(2, win.devicePixelRatio || 1);
    if (w === width && h === height && nextDpr === dpr) return;
    width = w;
    height = h;
    dpr = nextDpr;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    displayCanvas.width = pw;
    displayCanvas.height = ph;
    displayCanvas.style.width = `${w}px`;
    displayCanvas.style.height = `${h}px`;
    if (overlayCanvas) {
      overlayCanvas.width = pw;
      overlayCanvas.height = ph;
    }
    shotCache.clear();
  }

  function drawSonnetWord(ctx, item, shot, nowTime, alphaMul, colors) {
    const dt = nowTime - item.startTime;
    if (dt < -0.14) return;

    const { ink, accent, daylight } = colors;
    const intro = easeOutQuint(clamp((dt + 0.1) / 0.34, 0, 1));
    const sweep = clamp(dt / Math.max(0.26, item.endTime - item.startTime), 0, 1);
    const fontSize = item.fontSize;
    const chars = Array.from(item.text);

    ctx.save();
    ctx.translate(shot.worldX + item.ox, shot.worldY + item.oy);
    ctx.font = `${item.isHero ? 700 : 500} ${fontSize}px ${SERIF_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    let boxW;
    let boxH;
    if (item.vertical) {
      boxW = fontSize * 1.28;
      boxH = chars.length * fontSize * 1.05 + fontSize * 0.36;
    } else {
      boxW = Math.max(fontSize, ctx.measureText(item.text).width + fontSize * 0.45);
      boxH = fontSize * 1.28;
    }

    // Diagonal triangular mask-reveal on alternating words (Sonnet signature)
    if (item.diagMask && intro < 0.99) {
      ctx.save();
      ctx.beginPath();
      const span = (boxW + boxH) * (0.35 + intro * 0.9);
      ctx.moveTo(-boxW * 0.65, -boxH * 0.65);
      ctx.lineTo(-boxW * 0.65 + span, -boxH * 0.65);
      ctx.lineTo(-boxW * 0.65, -boxH * 0.65 + span);
      ctx.closePath();
      ctx.clip();
    }

    // Dashed/solid viewfinder frame + diagonal corner arrows (↗ ↙) around focal words
    if (item.framed && alphaMul > 0.4) {
      ctx.save();
      const padX = boxW * 0.54 * (1.12 - intro * 0.12);
      const padY = boxH * 0.54 * (1.12 - intro * 0.12);
      ctx.strokeStyle = rgbStr(ink, alphaMul * 0.42 * intro);
      ctx.lineWidth = 1;
      ctx.setLineDash(item.isHero ? [] : [4, 4]);
      ctx.strokeRect(-padX, -padY, padX * 2, padY * 2);
      ctx.setLineDash([]);
      // Diagonal micro corner arrows (↗ / ↙)
      ctx.font = `500 11px ${MONO_FONT}`;
      ctx.fillStyle = rgbStr(accent, alphaMul * 0.72 * intro);
      ctx.fillText("↗", padX + 9, -padY - 9);
      ctx.fillText("↙", -padX - 9, padY + 9);
      ctx.restore();
    }

    // Brief Oracle Bone decode flash on entrance (rapid glyph swap + convergence)
    if (dt >= -0.04 && dt < 0.14) {
      const p = clamp((dt + 0.04) / 0.18, 0, 1);
      const fA = (1 - easeOutExpo(p)) * alphaMul;
      const gHalf = Math.min(boxW, boxH) * (0.52 - 0.14 * easeOutExpo(p));
      const gIdx = p < 0.38 ? (item.glyphIdx + (p < 0.19 ? 17 : 7)) % ORACLE_GLYPHS.length : item.glyphIdx;
      const gShift = (1 - p) * 3.5;
      if (!daylight && gShift > 0.6) {
        drawOracleGlyph(ctx, gIdx, -gShift, 0, gHalf, "rgba(60,238,255,0.7)", 1.5, fA * 0.55);
        drawOracleGlyph(ctx, gIdx, gShift, 0, gHalf, "rgba(255,68,96,0.7)", 1.5, fA * 0.55);
      }
      drawOracleGlyph(ctx, gIdx, 0, 0, gHalf, rgbStr(accent, 0.96), 2.1, fA);
      if (item.vertical && chars.length > 2) {
        drawOracleGlyph(ctx, (gIdx + 23) % ORACLE_GLYPHS.length, 0, -boxH * 0.24, gHalf * 0.58, rgbStr(ink, 0.7), 1.2, fA * 0.55);
        drawOracleGlyph(ctx, (gIdx + 41) % ORACLE_GLYPHS.length, 0, boxH * 0.24, gHalf * 0.58, rgbStr(ink, 0.7), 1.2, fA * 0.55);
      }
    }

    // Cyan/Red horizontal RGB split convergence on word entrance (`裂光合焦`)
    const splitPx = (1 - easeOutExpo(clamp((dt + 0.08) / 0.36, 0, 1))) * (item.isHero ? 7.5 : 4.5);

    const drawTextAt = (ox, oy, color, shadow) => {
      ctx.fillStyle = color;
      if (shadow && !daylight) {
        ctx.shadowColor = rgbStr(accent, 0.45 * alphaMul);
        ctx.shadowBlur = fontSize * 0.32;
      } else {
        ctx.shadowBlur = 0;
      }
      if (item.vertical) {
        const stepY = fontSize * 1.04;
        const startY = -((chars.length - 1) * 0.5) * stepY;
        for (let i = 0; i < chars.length; i += 1) {
          ctx.fillText(chars[i], ox, startY + i * stepY + oy);
        }
      } else {
        ctx.fillText(item.text, ox, 2 + oy);
      }
    };

    if (splitPx > 0.35 && !daylight) {
      drawTextAt(-splitPx, 0, `rgba(60,238,255,${(0.65 * alphaMul).toFixed(3)})`, false);
      drawTextAt(splitPx, 0, `rgba(255,68,96,${(0.65 * alphaMul).toFixed(3)})`, false);
    }

    // Dim base + progressive Karaoke Bloom sweep across the word
    drawTextAt(0, 0, rgbStr(ink, alphaMul * 0.32 * intro), false);
    ctx.save();
    ctx.beginPath();
    if (item.vertical) {
      ctx.rect(-boxW, -boxH * 0.6, boxW * 2, boxH * 1.2 * clamp(sweep + 0.18, 0, 1));
    } else {
      ctx.rect(-boxW * 0.6, -boxH, boxW * 1.2 * clamp(sweep + 0.18, 0, 1), boxH * 2);
    }
    ctx.clip();
    drawTextAt(0, 0, rgbStr(ink, alphaMul * 0.98 * intro), item.isHero);
    ctx.restore();

    if (item.diagMask && intro < 0.99) {
      ctx.restore();
    }
    ctx.restore();
  }

  function drawScene(ctx, w, h, snap, palette, daylight) {
    const accent = palette.accent;
    const secondary = palette.secondary;
    const ink = daylight ? [22, 24, 28] : [250, 248, 244];

    const lyrics = Array.isArray(snap.lyrics) ? snap.lyrics : [];
    const activeIdx = Number.isInteger(snap.currentLineIndex)
      ? snap.currentLineIndex
      : findActiveLyricIndex(lyrics, snap.currentTime);
    const nowTime = Number(snap.currentTime || 0);

    if (snap.trackId !== cachedTrackId) {
      cachedTrackId = snap.trackId || "";
      shotCache.clear();
      lastLineIdx = -1;
      lastChunkIdx = -1;
    }

    const activeShot = getShot(lyrics, activeIdx);
    let focusIdx = 0;
    if (activeShot) {
      for (let i = 0; i < activeShot.items.length; i += 1) {
        if (nowTime >= activeShot.items[i].startTime - 0.08) focusIdx = i;
      }
      const focusItem = activeShot.items[focusIdx] || activeShot.items[0];
      if (activeIdx !== lastLineIdx) {
        lastLineIdx = activeIdx;
        lastChunkIdx = focusIdx;
        cutPulse = 1.0;
      } else if (focusIdx !== lastChunkIdx) {
        lastChunkIdx = focusIdx;
        cutPulse = Math.max(cutPulse, 0.55);
      }

      cam.tx = activeShot.worldX + focusItem.ox * 0.52;
      cam.ty = activeShot.worldY + focusItem.oy * 0.52;
      cam.tzoom = focusItem.isHero ? 1.06 : 1.15;
      cam.trot = activeShot.shotRot;
    } else {
      cam.tx = 0;
      cam.ty = 0;
      cam.tzoom = 1;
      cam.trot = 0;
    }

    // --- Far-field sparse Oracle Bone parallax matrix (behind world stage) ---
    drawOracleParallaxMatrix(ctx, w, h, ink, accent, daylight);

    // --- World-Space Kinetic Camera ---
    ctx.save();
    ctx.translate(w * 0.5, h * 0.45);
    const z = cam.zoom + beatPulse * 0.028;
    ctx.scale(z, z);
    ctx.rotate(cam.rot);
    ctx.translate(-cam.x, -cam.y);

    if (!activeShot) {
      drawOracleGlyph(ctx, 0, 0, 0, Math.min(w, h) * 0.34, rgbStr(accent, 0.14), 1.8, 1);
      const tSize = Math.round(clamp(Math.min(w, h) * 0.072, 34, 72));
      ctx.font = `700 ${tSize}px ${SERIF_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = rgbStr(ink, 0.94);
      ctx.fillText(snap.title || "YoYO Music", 0, 0);
      if (snap.artist) {
        ctx.font = `400 ${Math.round(tSize * 0.34)}px ${SERIF_FONT}`;
        ctx.fillStyle = rgbStr(accent, 0.8);
        ctx.fillText(snap.artist, 0, tSize * 0.85);
      }
    } else {
      const colors = { ink, accent, secondary, daylight };
      const minIdx = Math.max(0, activeIdx - 1);
      const maxIdx = Math.min(lyrics.length - 1, activeIdx + 1);

      for (let i = minIdx; i <= maxIdx; i += 1) {
        const shot = getShot(lyrics, i);
        if (!shot) continue;
        const alphaMul = i === activeIdx ? 1.0 : 0.2;

        // 1. Ultra-giant 4.5x hollow outline background glyph (`巨型装饰镂空文字`)
        const giantSize = Math.round(Math.min(w, h) * 0.52);
        ctx.save();
        ctx.font = `700 ${giantSize}px ${SERIF_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.strokeStyle = rgbStr(ink, (daylight ? 0.09 : 0.085) * alphaMul);
        ctx.lineWidth = 1.25;
        ctx.strokeText(shot.giantChar, shot.worldX + shot.landmarkX * 0.6, shot.worldY + giantSize * 0.14);
        ctx.restore();

        // 2. Monumental Oracle Bone watermark (carved relief double-stroke + cut reveal)
        const isCurrent = i === activeIdx;
        const wmX = shot.worldX - shot.landmarkX * 0.65;
        const wmY = shot.worldY + shot.landmarkY;
        const wmCut = isCurrent ? cutPulse : 0;
        const wmSize = Math.min(w, h) * 0.25 * (1 + wmCut * 0.08);
        const wmAlpha = (daylight ? 0.14 : 0.155) * alphaMul + wmCut * 0.08;
        // Engraved shadow/highlight relief offset
        drawOracleGlyph(
          ctx,
          shot.landmarkGlyph,
          wmX + 1.6,
          wmY + 1.6,
          wmSize,
          daylight ? "rgba(255,255,255,0.55)" : "rgba(0,0,0,0.42)",
          2.0,
          wmAlpha * 0.85
        );
        if (wmCut > 0.12 && !daylight) {
          const split = wmCut * 4.5;
          drawOracleGlyph(ctx, shot.landmarkGlyph, wmX - split, wmY, wmSize, "rgba(60,238,255,0.6)", 1.3, wmCut * 0.26);
          drawOracleGlyph(ctx, shot.landmarkGlyph, wmX + split, wmY, wmSize, "rgba(255,68,96,0.6)", 1.3, wmCut * 0.26);
        }
        drawOracleGlyph(
          ctx,
          shot.landmarkGlyph,
          wmX,
          wmY,
          wmSize,
          rgbStr(accent, 1),
          1.6,
          clamp(wmAlpha, 0, 0.34)
        );
        if (isCurrent) {
          drawOracleGlyph(
            ctx,
            shot.landmarkGlyph,
            wmX - 1.0,
            wmY - 1.0,
            wmSize,
            rgbStr(ink, 1),
            0.85,
            clamp(wmAlpha * 0.32, 0, 0.14)
          );
        }
        if (i === activeIdx) {
          drawHexReticle(
            ctx,
            shot.worldX + shot.landmarkX * 0.85,
            shot.worldY - shot.landmarkY * 0.7,
            Math.min(w, h) * 0.075,
            clockSec * 0.45,
            accent,
            0.28
          );
        }

        // 3. Dual-arc trajectory lines connecting word coordinates (`轨迹线`)
        if (i === activeIdx && shot.items.length > 1) {
          for (let k = 1; k <= focusIdx && k < shot.items.length; k += 1) {
            const prev = shot.items[k - 1];
            const cur = shot.items[k];
            const prog = clamp((nowTime - cur.startTime + 0.15) / 0.35, 0, 1);
            drawDualArcTrajectory(
              ctx,
              shot.worldX + prev.ox,
              shot.worldY + prev.oy,
              shot.worldX + cur.ox,
              shot.worldY + cur.oy,
              prog,
              ink,
              k === focusIdx ? 0.8 : 0.28
            );
          }
        }

        // 4. Foreground asymmetric words
        for (const item of shot.items) {
          drawSonnetWord(ctx, item, shot, nowTime, alphaMul, colors);
        }
      }
    }

    ctx.restore(); // end world camera

    // --- Screen-space HUD: cinema L-frame, left vertical tag `[ ORACLE ] SONNET`, quiet bottom dual-line anchor ---
    const margin = Math.round(Math.min(w, h) * 0.038);
    const arm = Math.round(Math.min(w, h) * 0.02);
    ctx.save();
    ctx.strokeStyle = rgbStr(ink, 0.34);
    ctx.lineWidth = 1;
    for (const [cx, cy, dx, dy] of [
      [margin, margin, 1, 1],
      [w - margin, margin, -1, 1],
      [margin, h - margin, 1, -1],
      [w - margin, h - margin, -1, -1],
    ]) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * arm, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * arm);
      ctx.stroke();
    }

    // Left vertical status tag (`[ THEME ] ORACLE SONNET`)
    ctx.save();
    ctx.translate(margin + 6, h * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `500 10px ${MONO_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = rgbStr(ink, 0.38);
    ctx.fillText(`[ ORACLE ]  SONNET · ${daylight ? "DAYLIGHT" : "MIDNIGHT"}`, 0, 0);
    ctx.restore();

    // Quiet pinned dual-line bottom readability anchor (current lyric + translation/next line)
    if (activeShot) {
      const subSize = Math.round(clamp(Math.min(w, h) * 0.019, 12, 16));
      ctx.font = `400 ${subSize}px ${SERIF_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = rgbStr(ink, 0.56);
      ctx.fillText(activeShot.text, w * 0.5, h * 0.80);

      if (snap.showTranslation !== false) {
        const subList = snap.subtitleContentMode === "romaji" ? snap.rlyrics : snap.tlyrics;
        const subText = findMatchingSubtitle(subList, nowTime);
        if (subText) {
          ctx.fillStyle = rgbStr(accent, 0.52);
          ctx.fillText(subText, w * 0.5, h * 0.80 + subSize * 1.45);
        }
      }
    }
    ctx.restore();
  }

  function renderFrame(nowMs) {
    if (!running || !hostDoc || !displayCanvas) return;
    rafId = (hostDoc.defaultView || window).requestAnimationFrame(renderFrame);

    const dt = lastFrameMs ? clamp((nowMs - lastFrameMs) / 1000, 0.001, 0.05) : 0.016;
    lastFrameMs = nowMs;
    clockSec += dt;

    syncSize();
    const snap = typeof getState === "function" ? getState() || {} : {};
    if (snap.coverUrl) paletteSampler.sample(snap.coverUrl);
    const palette = paletteSampler.step(dt);
    const daylight = detectDaylightMode(hostDoc, snap);

    const energy = snap.energy || {};
    const bass = Number(energy.bass) || 0;
    const bassDelta = Math.max(0, bass - prevBass - 0.045);
    prevBass = lerp(prevBass, bass, 1 - Math.exp(-dt * 9));
    beatPulse = Math.max(beatPulse * Math.exp(-dt * 8.5), clamp(bassDelta * 5.0, 0, 1));
    smoothEnergy = lerp(smoothEnergy, Number(energy.power) || 0, 1 - Math.exp(-dt * 5.5));
    cutPulse *= Math.exp(-dt * 6.0);
    flashCooldown = Math.max(0, flashCooldown - dt);
    if (flashCooldown <= 0 && (bassDelta > 0.075 || cutPulse > 0.85)) {
      triggerOracleFlashes(cutPulse > 0.85 ? 3 : 2);
      flashCooldown = 0.22;
    }
    const flashDecay = Math.exp(-dt * 4.5);
    for (const [k, v] of oracleFlashes) {
      const nv = v * flashDecay;
      if (nv < 0.02) oracleFlashes.delete(k);
      else oracleFlashes.set(k, nv);
    }

    const k = 1 - Math.exp(-dt * 6.5);
    const prevX = cam.x;
    const prevY = cam.y;
    cam.x = lerp(cam.x, cam.tx, k);
    cam.y = lerp(cam.y, cam.ty, k);
    cam.zoom = lerp(cam.zoom, cam.tzoom, k);
    cam.rot = lerp(cam.rot, cam.trot, k);
    const camSpeed = Math.hypot(cam.x - prevX, cam.y - prevY) / Math.max(dt, 0.008);

    if (glComp && overlayCtx && overlayCanvas) {
      overlayCtx.save();
      overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      overlayCtx.clearRect(0, 0, width, height);
      drawScene(overlayCtx, width, height, snap, palette, daylight);
      overlayCtx.restore();

      glComp.render(overlayCanvas, displayCanvas.width, displayCanvas.height, {
        time: clockSec,
        energy: smoothEnergy,
        fastBlur: Math.max(cutPulse * 0.72, clamp(camSpeed / 2200, 0, 0.85)),
        rgbShift: 1.5 + beatPulse * 5.2 + cutPulse * 4.5,
        daylight,
        accent: palette.accent,
        secondary: palette.secondary,
      });
    } else if (fallbackCtx) {
      fallbackCtx.save();
      fallbackCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fallbackCtx.fillStyle = daylight ? "#f3efe8" : "#0b0c0e";
      fallbackCtx.fillRect(0, 0, width, height);
      drawScene(fallbackCtx, width, height, snap, palette, daylight);
      fallbackCtx.restore();
    }
  }

  function start(doc) {
    if (!doc?.body) return;
    if (running && hostDoc === doc && displayCanvas && doc.body.contains(displayCanvas)) return;
    stop();
    hostDoc = doc;

    displayCanvas = doc.createElement("canvas");
    displayCanvas.id = CANVAS_ID;
    Object.assign(displayCanvas.style, {
      position: "fixed",
      inset: "0",
      width: "100%",
      height: "100%",
      zIndex: "25",
      pointerEvents: "none",
      display: "block",
    });
    doc.body.appendChild(displayCanvas);

    glComp = createSonnetWebGLCompositor(displayCanvas);
    if (glComp) {
      overlayCanvas = doc.createElement("canvas");
      overlayCtx = overlayCanvas.getContext("2d");
    } else {
      fallbackCtx = displayCanvas.getContext("2d");
    }

    syncSize();
    const win = doc.defaultView || window;
    resizeHandler = () => syncSize();
    win.addEventListener("resize", resizeHandler);

    running = true;
    lastFrameMs = 0;
    lastLineIdx = -1;
    lastChunkIdx = -1;
    rafId = win.requestAnimationFrame(renderFrame);
  }

  function stop() {
    running = false;
    const win = hostDoc?.defaultView || window;
    if (rafId) {
      try {
        win.cancelAnimationFrame(rafId);
      } catch {}
      rafId = 0;
    }
    if (resizeHandler && win) {
      try {
        win.removeEventListener("resize", resizeHandler);
      } catch {}
      resizeHandler = null;
    }
    if (glComp) {
      glComp.destroy();
      glComp = null;
    }
    if (displayCanvas && displayCanvas.parentNode) {
      displayCanvas.parentNode.removeChild(displayCanvas);
    }
    displayCanvas = null;
    overlayCanvas = null;
    overlayCtx = null;
    fallbackCtx = null;
    hostDoc = null;
    shotCache.clear();
    width = 0;
    height = 0;
  }

  return { start, stop };
}
