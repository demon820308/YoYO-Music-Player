// Matrix × Oracle Bone Script (甲骨矩阵) immersive lyric visualizer.
// Ghostly Matrix green Oracle Bone code rain + large right-to-left vertical
// antique bronze-gold lyric columns that cascade down, drift, and dissolve
// back into Oracle Bone glyphs.

// 64 stylized Shang-dynasty Oracle Bone pictograms in normalized [-1, 1] space.
// Each glyph is an array of polylines: [ [ [x, y], ... ], ... ].
export const ORACLE_GLYPHS = [
  // 日 (sun)
  [[[-0.55, -0.7], [0.55, -0.7], [0.68, 0], [0.55, 0.7], [-0.55, 0.7], [-0.68, 0], [-0.55, -0.7]], [[-0.14, 0], [0.14, 0]]],
  // 月 (crescent moon)
  [[[0.35, -0.82], [-0.28, -0.58], [-0.5, 0], [-0.28, 0.58], [0.35, 0.82]], [[0.35, -0.82], [0.05, -0.35], [0.02, 0.35], [0.35, 0.82]], [[-0.2, -0.1], [0.02, -0.1]]],
  // 山 (three jagged peaks)
  [[[-0.82, 0.72], [-0.82, -0.12], [-0.45, 0.38], [0, -0.82], [0.45, 0.38], [0.82, -0.12], [0.82, 0.72]], [[-0.86, 0.72], [0.86, 0.72]]],
  // 水 (flowing river + droplets)
  [[[0, -0.86], [-0.22, -0.35], [0.22, 0.25], [0, 0.86]], [[-0.62, -0.55], [-0.46, -0.32]], [[-0.68, 0.15], [-0.48, 0.42]], [[0.62, -0.55], [0.46, -0.32]], [[0.68, 0.15], [0.48, 0.42]]],
  // 火 (flames)
  [[[-0.68, 0.78], [-0.25, 0.22], [0, -0.82], [0.25, 0.22], [0.68, 0.78]], [[-0.78, -0.12], [-0.42, 0.32]], [[0.78, -0.12], [0.42, 0.32]]],
  // 木 (tree: branches + trunk + roots)
  [[[0, -0.84], [0, 0.84]], [[-0.74, -0.52], [0, -0.12], [0.74, -0.52]], [[-0.72, 0.68], [0, 0.2], [0.72, 0.68]]],
  // 林 (grove)
  [[[-0.45, -0.78], [-0.45, 0.78]], [[-0.86, -0.42], [-0.45, -0.1], [-0.08, -0.42]], [[-0.82, 0.62], [-0.45, 0.24], [-0.1, 0.62]], [[0.45, -0.78], [0.45, 0.78]], [[0.08, -0.42], [0.45, -0.1], [0.86, -0.42]], [[0.1, 0.62], [0.45, 0.24], [0.82, 0.62]]],
  // 人 (standing profile)
  [[[0.12, -0.82], [-0.12, -0.18], [-0.52, 0.84]], [[-0.08, -0.25], [0.56, 0.32]]],
  // 大 (outstretched arms & legs)
  [[[0, -0.84], [0, 0.12]], [[-0.82, -0.26], [0, -0.42], [0.82, -0.26]], [[-0.66, 0.84], [0, 0.12], [0.66, 0.84]]],
  // 天 (sky / great figure with head)
  [[[-0.26, -0.86], [0.26, -0.86], [0.26, -0.54], [-0.26, -0.54], [-0.26, -0.86]], [[0, -0.54], [0, 0.18]], [[-0.78, -0.18], [0, -0.32], [0.78, -0.18]], [[-0.62, 0.84], [0, 0.18], [0.62, 0.84]]],
  // 王 (sovereign axe/three tiers)
  [[[-0.64, -0.72], [0.64, -0.72]], [[-0.5, -0.05], [0.5, -0.05]], [[-0.78, 0.74], [0.78, 0.74]], [[0, -0.72], [0, 0.74]]],
  // 中 (flagpole & streamers)
  [[[0, -0.88], [0, 0.88]], [[-0.44, -0.38], [0.44, -0.38], [0.44, 0.32], [-0.44, 0.32], [-0.44, -0.38]], [[0, -0.88], [0.48, -0.68]], [[0, 0.88], [-0.48, 0.68]]],
  // 目 (eye)
  [[[-0.82, 0], [-0.36, -0.48], [0.36, -0.48], [0.82, 0], [0.36, 0.48], [-0.36, 0.48], [-0.82, 0]], [[-0.22, -0.34], [-0.22, 0.34]], [[0.22, -0.34], [0.22, 0.34]], [[-0.08, 0], [0.08, 0]]],
  // 口 (mouth)
  [[[-0.68, -0.42], [-0.52, 0.48], [0, 0.66], [0.52, 0.48], [0.68, -0.42]], [[-0.68, -0.42], [0, -0.22], [0.68, -0.42]]],
  // 心 (heart chamber)
  [[[0, -0.78], [-0.54, -0.26], [-0.42, 0.56], [0.1, 0.82], [0.56, 0.36], [0.44, -0.38], [0, -0.78]], [[0, -0.48], [0, 0.32]], [[-0.28, -0.08], [0.24, 0.14]]],
  // 雨 (rain from sky)
  [[[-0.82, -0.76], [0.82, -0.76]], [[-0.72, -0.42], [0.72, -0.42]], [[-0.5, -0.14], [-0.5, 0.14]], [[0, -0.14], [0, 0.14]], [[0.5, -0.14], [0.5, 0.14]], [[-0.5, 0.44], [-0.5, 0.72]], [[0, 0.44], [0, 0.72]], [[0.5, 0.44], [0.5, 0.72]]],
  // 雷 (thunder spirals)
  [[[-0.78, -0.68], [0.78, -0.68]], [[0, -0.68], [-0.28, -0.12], [0.28, 0.12], [0, 0.76]], [[-0.68, -0.18], [-0.36, -0.18], [-0.36, 0.18], [-0.68, 0.18], [-0.68, -0.04]], [[0.68, -0.18], [0.36, -0.18], [0.36, 0.18], [0.68, 0.18], [0.68, -0.04]]],
  // 电 (lightning bolt)
  [[[0.24, -0.86], [-0.34, -0.24], [0.32, 0.06], [-0.22, 0.62], [0.38, 0.84]], [[-0.64, -0.32], [-0.34, -0.24]], [[0.66, 0.16], [0.32, 0.06]]],
  // 云 (curling cloud)
  [[[-0.72, -0.66], [0.72, -0.66]], [[-0.54, -0.26], [0.54, -0.26]], [[0, -0.26], [-0.56, 0.24], [0.46, 0.24], [0.62, 0.66], [-0.14, 0.78]]],
  // 星 (three stars + sprout)
  [[[-0.52, -0.78], [-0.24, -0.78], [-0.24, -0.48], [-0.52, -0.48], [-0.52, -0.78]], [[0.24, -0.78], [0.52, -0.78], [0.52, -0.48], [0.24, -0.48], [0.24, -0.78]], [[-0.14, -0.36], [0.14, -0.36], [0.14, -0.08], [-0.14, -0.08], [-0.14, -0.36]], [[0, -0.08], [0, 0.78]], [[-0.48, 0.24], [0, 0.44], [0.48, 0.24]], [[-0.68, 0.78], [0.68, 0.78]]],
  // 川 (three streams)
  [[[-0.58, -0.82], [-0.72, -0.2], [-0.46, 0.3], [-0.6, 0.82]], [[0, -0.82], [-0.14, -0.2], [0.14, 0.3], [0, 0.82]], [[0.58, -0.82], [0.44, -0.2], [0.7, 0.3], [0.56, 0.82]]],
  // 泉 (spring water)
  [[[-0.42, -0.82], [0.42, -0.82], [0.52, -0.28], [0, -0.08], [-0.52, -0.28], [-0.42, -0.82]], [[0, -0.08], [-0.16, 0.4], [0.14, 0.84]], [[-0.52, 0.24], [-0.34, 0.66]], [[0.52, 0.24], [0.34, 0.66]]],
  // 光 (fire above kneeling person)
  [[[-0.48, -0.22], [0, -0.84], [0.48, -0.22]], [[-0.68, -0.54], [-0.34, -0.28]], [[0.68, -0.54], [0.34, -0.28]], [[-0.16, -0.14], [-0.16, 0.44], [-0.58, 0.82]], [[0.14, -0.14], [0.14, 0.56], [0.66, 0.76]]],
  // 明 (sun & moon)
  [[[-0.78, -0.46], [-0.22, -0.46], [-0.22, 0.38], [-0.78, 0.38], [-0.78, -0.46]], [[-0.58, -0.04], [-0.42, -0.04]], [[0.66, -0.68], [0.22, -0.34], [0.16, 0.24], [0.62, 0.68]], [[0.66, -0.68], [0.46, 0], [0.62, 0.68]]],
  // 龙 (coiled dragon with crest)
  [[[-0.36, -0.84], [0.06, -0.58], [0.44, -0.82]], [[-0.56, -0.42], [0.32, -0.42], [0.32, -0.08], [-0.46, -0.08]], [[0.32, -0.24], [0.68, 0.16], [0.26, 0.56], [-0.52, 0.44], [-0.24, 0.84], [0.66, 0.82]]],
  // 龟 (tortoise shell)
  [[[0, -0.84], [0, -0.52]], [[-0.52, -0.52], [0.52, -0.52], [0.68, 0.08], [0.46, 0.66], [-0.46, 0.66], [-0.68, 0.08], [-0.52, -0.52]], [[0, -0.52], [0, 0.66]], [[-0.58, 0.06], [0.58, 0.06]], [[-0.78, -0.32], [-0.52, -0.22]], [[0.78, -0.32], [0.52, -0.22]], [[0, 0.66], [0, 0.88]]],
  // 鱼 (fish)
  [[[0, -0.84], [-0.48, -0.22], [-0.42, 0.32], [0, 0.56], [0.42, 0.32], [0.48, -0.22], [0, -0.84]], [[-0.36, -0.04], [0.36, -0.04]], [[0, -0.42], [0, 0.56]], [[0, 0.56], [-0.46, 0.86], [0, 0.72], [0.46, 0.86], [0, 0.56]]],
  // 鸟 (bird)
  [[[0.06, -0.84], [0.34, -0.58], [0.16, -0.24], [0.48, 0.12], [0.12, 0.52], [-0.46, 0.58], [-0.72, 0.22], [-0.14, -0.18], [0.06, -0.84]], [[0.34, -0.58], [0.66, -0.52]], [[-0.08, 0.54], [-0.24, 0.86]], [[0.2, 0.5], [0.36, 0.86]]],
  // 鹿 (antlered deer)
  [[[-0.58, -0.82], [-0.24, -0.46], [0.24, -0.46], [0.58, -0.82]], [[-0.24, -0.82], [-0.24, -0.46]], [[0.24, -0.82], [0.24, -0.46]], [[-0.46, -0.46], [0.46, -0.46], [0.52, 0.26], [-0.46, 0.26], [-0.46, -0.46]], [[-0.38, 0.26], [-0.52, 0.84]], [[0.38, 0.26], [0.52, 0.84]]],
  // 马 (horse head & mane)
  [[[-0.46, -0.78], [0.28, -0.78], [0.58, -0.36], [0.24, -0.22], [0.24, 0.42], [-0.46, 0.42], [-0.46, -0.78]], [[-0.72, -0.54], [-0.46, -0.54]], [[-0.72, -0.18], [-0.46, -0.18]], [[-0.42, 0.42], [-0.58, 0.84]], [[0.18, 0.42], [0.36, 0.84]], [[0.48, 0.36], [0.74, 0.72]]],
  // 羊 (ram horns)
  [[[-0.74, -0.54], [-0.46, -0.82], [0, -0.46], [0.46, -0.82], [0.74, -0.54]], [[0, -0.46], [0, 0.84]], [[-0.56, 0], [0.56, 0]], [[-0.44, 0.44], [0.44, 0.44]]],
  // 舟 (boat)
  [[[-0.42, -0.82], [0.42, -0.82], [0.52, 0.38], [0.28, 0.82], [-0.28, 0.82], [-0.52, 0.38], [-0.42, -0.82]], [[-0.46, -0.22], [0.46, -0.22]], [[-0.46, 0.26], [0.46, 0.26]]],
  // 车 (chariot: axle + two wheels + box)
  [[[0, -0.86], [0, 0.86]], [[-0.78, 0], [0.78, 0]], [[-0.36, -0.32], [0.36, -0.32], [0.36, 0.32], [-0.36, 0.32], [-0.36, -0.32]], [[-0.84, -0.42], [-0.68, -0.42], [-0.68, 0.42], [-0.84, 0.42]], [[0.68, -0.42], [0.84, -0.42], [0.84, 0.42], [0.68, 0.42]]],
  // 门 (double gate)
  [[[-0.74, 0.84], [-0.74, -0.78], [-0.14, -0.78], [-0.14, 0.18]], [[-0.74, -0.28], [-0.14, -0.28]], [[0.74, 0.84], [0.74, -0.78], [0.14, -0.78], [0.14, 0.18]], [[0.74, -0.28], [0.14, -0.28]]],
  // 户 (single door)
  [[[-0.48, 0.84], [-0.48, -0.78], [0.52, -0.78], [0.52, 0.18], [-0.48, 0.18]], [[-0.48, -0.32], [0.52, -0.32]]],
  // 网 (net)
  [[[-0.76, 0.78], [-0.76, -0.72], [0.76, -0.72], [0.76, 0.78]], [[-0.72, -0.68], [0.72, 0.72]], [[0.72, -0.68], [-0.72, 0.72]], [[0, -0.72], [0, 0.78]]],
  // 戈 (dagger-axe)
  [[[-0.1, -0.84], [-0.1, 0.84]], [[-0.78, -0.34], [0.72, -0.34]], [[-0.1, -0.34], [0.54, 0.48]], [[-0.56, -0.54], [-0.56, -0.14]]],
  // 弓 (bow)
  [[[-0.24, -0.84], [0.46, -0.52], [-0.12, 0], [0.46, 0.52], [-0.24, 0.84]], [[-0.24, -0.84], [-0.24, 0.84]]],
  // 矢 (arrow)
  [[[0, -0.86], [0, 0.76]], [[-0.42, -0.36], [0, -0.86], [0.42, -0.36]], [[-0.48, 0.32], [0.48, 0.32]], [[-0.36, 0.84], [0, 0.62], [0.36, 0.84]]],
  // 鼎 (ritual bronze tripod)
  [[[-0.62, -0.76], [-0.62, -0.44]], [[0.62, -0.76], [0.62, -0.44]], [[-0.72, -0.44], [0.72, -0.44], [0.62, 0.32], [-0.62, 0.32], [-0.72, -0.44]], [[-0.44, 0.32], [-0.66, 0.84]], [[0, 0.32], [0, 0.84]], [[0.44, 0.32], [0.66, 0.84]]],
  // 玉 (strung jade)
  [[[0, -0.84], [0, 0.84]], [[-0.64, -0.56], [0.64, -0.56]], [[-0.54, 0], [0.54, 0]], [[-0.68, 0.58], [0.68, 0.58]]],
  // 贝 (cowrie shell)
  [[[0, -0.82], [-0.56, -0.26], [-0.46, 0.48], [0.46, 0.48], [0.56, -0.26], [0, -0.82]], [[-0.48, -0.06], [0.48, -0.06]], [[-0.36, 0.48], [-0.58, 0.84]], [[0.36, 0.48], [0.58, 0.84]]],
  // 册 (bamboo slips)
  [[[-0.62, -0.74], [-0.62, 0.74]], [[-0.2, -0.82], [-0.2, 0.82]], [[0.22, -0.74], [0.22, 0.74]], [[0.64, -0.82], [0.64, 0.82]], [[-0.82, -0.14], [0.82, 0.14]], [[-0.82, 0.24], [0.82, -0.04]]],
  // 文 (inscribed pattern)
  [[[0, -0.84], [0, -0.52]], [[-0.74, -0.46], [0.74, -0.46]], [[-0.52, -0.46], [0.52, 0.82]], [[0.52, -0.46], [-0.52, 0.82]], [[-0.22, 0.02], [0.22, 0.02]]],
  // 乐 (music: silk strings on wooden frame)
  [[[-0.62, -0.72], [-0.34, -0.42], [-0.62, -0.12], [-0.34, -0.12]], [[0.62, -0.72], [0.34, -0.42], [0.62, -0.12], [0.34, -0.12]], [[0, -0.82], [0, 0.82]], [[-0.72, 0.18], [0.72, 0.18]], [[-0.58, 0.8], [0, 0.22], [0.58, 0.8]]],
  // 舞 (dancer with plumes)
  [[[0, -0.76], [0, 0.24]], [[-0.78, -0.34], [0.78, -0.34]], [[-0.78, -0.34], [-0.64, 0.18]], [[-0.52, -0.34], [-0.38, 0.18]], [[0.78, -0.34], [0.64, 0.18]], [[0.52, -0.34], [0.38, 0.18]], [[-0.52, 0.82], [0, 0.24], [0.52, 0.82]]],
  // 音 (sound from mouth)
  [[[-0.36, -0.82], [0.36, -0.82]], [[0, -0.82], [0, -0.32]], [[-0.72, -0.32], [0.72, -0.32]], [[-0.54, 0.04], [-0.42, 0.72], [0.42, 0.72], [0.54, 0.04], [-0.54, 0.04]], [[-0.26, 0.36], [0.26, 0.36]]],
  // 声 (stone chime)
  [[[-0.68, -0.22], [0, -0.78], [0.68, -0.22]], [[-0.56, 0.04], [0.56, 0.04]], [[-0.42, 0.04], [-0.56, 0.74]], [[0.42, 0.04], [0.56, 0.74]], [[0, 0.22], [0, 0.82]]],
  // 道 / 行 (crossroads)
  [[[-0.76, -0.78], [-0.34, -0.28], [-0.76, 0.22]], [[-0.34, -0.28], [-0.34, 0.82]], [[0.76, -0.78], [0.34, -0.28], [0.76, 0.22]], [[0.34, -0.28], [0.34, 0.82]]],
  // 永 (eternal flowing water)
  [[[0, -0.86], [-0.14, -0.22], [0.14, 0.32], [0, 0.86]], [[-0.68, -0.44], [-0.12, -0.18]], [[0.68, -0.44], [0.12, -0.18]], [[-0.66, 0.56], [-0.08, 0.22]], [[0.66, 0.56], [0.08, 0.22]]],
  // 生 (sprouting grass)
  [[[0, -0.82], [0, 0.76]], [[-0.62, -0.36], [0, 0.06], [0.62, -0.36]], [[-0.74, 0.76], [0.74, 0.76]]],
  // 止 (footprint)
  [[[0, -0.82], [0, 0.68]], [[-0.56, -0.24], [-0.56, 0.68]], [[0, -0.12], [0.56, -0.12]], [[-0.76, 0.68], [0.76, 0.68]]],
  // 又 (three-fingered hand)
  [[[-0.64, -0.58], [0, -0.12], [0.64, -0.66]], [[0, -0.82], [0, -0.12], [-0.18, 0.84]]],
  // 竹 (drooping bamboo)
  [[[-0.44, -0.78], [-0.44, 0.82]], [[-0.82, -0.14], [-0.44, -0.56], [-0.08, -0.14]], [[0.44, -0.78], [0.44, 0.82]], [[0.08, -0.14], [0.44, -0.56], [0.82, -0.14]]],
  // 禾 (grain stalk)
  [[[0.44, -0.82], [0, -0.56], [0, 0.82]], [[-0.64, -0.26], [0.64, -0.26]], [[-0.58, 0.62], [0, 0.08], [0.58, 0.62]]],
  // 子 (child)
  [[[-0.28, -0.84], [0.28, -0.84], [0.28, -0.44], [-0.28, -0.44], [-0.28, -0.84]], [[0, -0.44], [0, 0.84]], [[-0.68, -0.22], [0, 0.04], [0.68, -0.22]]],
  // 女 (kneeling figure)
  [[[-0.18, -0.82], [0.36, -0.24], [-0.42, 0.62], [0.56, 0.82]], [[-0.64, -0.24], [0.64, -0.24]]],
  // 皿 (ritual vessel)
  [[[-0.76, -0.44], [-0.56, 0.42], [0.56, 0.42], [0.76, -0.44], [-0.76, -0.44]], [[-0.36, 0.42], [-0.48, 0.78]], [[0.36, 0.42], [0.48, 0.78]], [[-0.78, 0.78], [0.78, 0.78]]],
  // 卜 (oracle divination crack)
  [[[0, -0.86], [0, 0.86]], [[0, -0.12], [0.68, -0.56]]],
  // 占 (divination crack + mouth)
  [[[0, -0.86], [0, -0.02]], [[0, -0.52], [0.56, -0.78]], [[-0.56, 0.06], [-0.42, 0.78], [0.42, 0.78], [0.56, 0.06], [-0.56, 0.06]]],
  // 兆 (paired oracle cracks)
  [[[-0.16, -0.84], [-0.16, 0.84]], [[-0.16, -0.26], [-0.72, -0.58]], [[-0.16, 0.24], [-0.72, 0.56]], [[0.16, -0.84], [0.16, 0.84]], [[0.16, -0.26], [0.72, -0.58]], [[0.16, 0.24], [0.72, 0.56]]],
  // 风 (wind crest)
  [[[-0.48, -0.78], [0.48, -0.78], [0.62, 0.46], [0.84, 0.8]], [[-0.48, -0.78], [-0.56, 0.48], [-0.76, 0.8]], [[-0.24, -0.34], [0.24, -0.34], [0, 0.48], [-0.24, -0.34]]],
  // 犬 (hound)
  [[[-0.46, -0.74], [-0.16, -0.46], [0.56, -0.46], [0.72, -0.76]], [[-0.16, -0.46], [-0.16, 0.42], [-0.56, 0.84]], [[0.36, -0.46], [0.36, 0.42], [0.68, 0.84]], [[-0.16, 0.04], [0.36, 0.04]]],
  // 虫 (serpent)
  [[[0, -0.82], [-0.36, -0.48], [0, -0.14], [0.36, -0.48], [0, -0.82]], [[0, -0.14], [-0.28, 0.28], [0.28, 0.58], [-0.16, 0.84]]],
];

let cachedPaths = null;

function getGlyphPaths() {
  if (cachedPaths) return cachedPaths;
  if (typeof Path2D !== "function") return null;
  cachedPaths = ORACLE_GLYPHS.map((strokes) => {
    const p = new Path2D();
    for (const pts of strokes) {
      if (!pts.length) continue;
      p.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i += 1) {
        p.lineTo(pts[i][0], pts[i][1]);
      }
    }
    return p;
  });
  return cachedPaths;
}

function drawOracleGlyph(ctx, glyphIdx, cx, cy, halfSize, color, lineWidth, alpha = 1) {
  if (alpha <= 0.01) return;
  const idx = ((glyphIdx % ORACLE_GLYPHS.length) + ORACLE_GLYPHS.length) % ORACLE_GLYPHS.length;
  const paths = getGlyphPaths();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(halfSize, halfSize);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth / halfSize;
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
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

const INLINE_WORD_TIME_RE = /<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g;

function lineStartOf(item) {
  const v = item?.startTime ?? item?.t ?? item?.time;
  return Number.isFinite(v) ? v : NaN;
}

function lineTextOf(item) {
  return String(item?.fullText ?? item?.text ?? "").replace(INLINE_WORD_TIME_RE, "").trim();
}

export function findActiveLyricIndex(lines, currentTime) {
  if (!Array.isArray(lines) || !lines.length) return -1;
  const t = Number(currentTime || 0) + 0.08;
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lineStartOf(lines[i]) <= t) idx = i;
    else break;
  }
  return idx;
}

function findAuxLyricAt(auxLines, lineTime) {
  if (!Array.isArray(auxLines) || !auxLines.length || !Number.isFinite(lineTime)) return "";
  let best = "";
  let bestDiff = 0.65;
  for (let i = 0; i < auxLines.length; i += 1) {
    const diff = Math.abs(lineStartOf(auxLines[i]) - lineTime);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = lineTextOf(auxLines[i]);
    }
  }
  return best;
}

function resolveSubtitleText(line, state) {
  if (!line || state.showTranslation === false) return "";
  const mode = state.subtitleContentMode || "translation";
  if (mode === "none") return "";
  const lt = lineStartOf(line);
  const trans = String(line.translation || "").trim() || findAuxLyricAt(state.tlyrics, lt);
  const roman = String(line.romanization || "").trim() || findAuxLyricAt(state.rlyrics, lt);
  if (mode === "romanization") return roman;
  if (mode === "both") return trans || roman;
  return trans;
}

function buildTokenWordTimings(words, lineStart) {
  if (!Array.isArray(words) || !words.length || !Number.isFinite(lineStart)) return null;
  const charTimings = [];
  for (const w of words) {
    const wt = String(w?.text || "").replace(/\s+/g, "");
    if (!wt) continue;
    const s = Number.isFinite(w.startTime) ? Math.max(0, w.startTime - lineStart) : 0;
    const e = Number.isFinite(w.endTime) ? Math.max(s + 0.08, w.endTime - lineStart) : s + 0.28;
    const chars = Array.from(wt);
    const step = (e - s) / Math.max(1, chars.length);
    for (let i = 0; i < chars.length; i += 1) {
      charTimings.push({ start: s + i * step, end: s + (i + 1) * step });
    }
  }
  return charTimings.length ? charTimings : null;
}

const PASS_THROUGH_RE = /^[\s,.;:!?'"()[\]{}<>·—–\-~，。、；：！？「」『』（）【】《》…]$/;
const ASCII_WORD_RE = /^[A-Za-z0-9'’-]+$/;

// Tokenize lyric into vertical tokens: CJK single chars + contiguous ASCII words (rotated 90°).
export function tokenizeVerticalLyric(text) {
  const clean = String(text || "").trim();
  if (!clean) return [];
  const tokens = [];
  const re = /([A-Za-z0-9'’-]+)|(\s+)|(.)/gu;
  let m;
  while ((m = re.exec(clean)) !== null) {
    if (m[2]) {
      // Collapse whitespace into a compact pause gap only between tokens
      if (tokens.length && !tokens[tokens.length - 1].isSpace) {
        tokens.push({ text: " ", rotated: false, units: 0.42, isSpace: true });
      }
    } else if (m[1]) {
      const word = m[1];
      tokens.push({
        text: word,
        rotated: word.length > 1,
        units: Math.max(1, word.length * 0.54),
        isSpace: false,
      });
    } else if (m[3]) {
      tokens.push({
        text: m[3],
        rotated: false,
        units: PASS_THROUGH_RE.test(m[3]) ? 0.65 : 1,
        isSpace: false,
      });
    }
  }
  while (tokens.length && tokens[tokens.length - 1].isSpace) tokens.pop();
  return tokens;
}

// Split tokens into balanced vertical columns (col[0] = rightmost, col[1] = next left, ...).
export function splitLyricColumns(text, maxUnitsPerCol = 8) {
  const tokens = tokenizeVerticalLyric(text);
  if (!tokens.length) return [];

  const totalUnits = tokens.reduce((acc, t) => acc + t.units, 0);
  if (totalUnits <= maxUnitsPerCol) return [tokens];

  const colCount = Math.max(2, Math.min(4, Math.ceil(totalUnits / maxUnitsPerCol)));
  const targetUnits = totalUnits / colCount;

  const cols = [];
  let cur = [];
  let curUnits = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (cur.length === 0 && tok.isSpace) continue;

    if (curUnits + tok.units > targetUnits * 1.12 && cols.length < colCount - 1 && cur.length > 0) {
      while (cur.length && cur[cur.length - 1].isSpace) cur.pop();
      if (cur.length) cols.push(cur);
      cur = tok.isSpace ? [] : [tok];
      curUnits = tok.isSpace ? 0 : tok.units;
    } else {
      cur.push(tok);
      curUnits += tok.units;
    }
  }
  while (cur.length && cur[cur.length - 1].isSpace) cur.pop();
  if (cur.length) cols.push(cur);
  return cols;
}

// Deterministic per-token decode stage for vertical "Oracle Bone -> Modern Script" cascade.
// Returns: { stage: "waiting" | "decoding" | "locked", flash: 0..1, dropOffset: 0..1, glyphIdx: number }
export function computeCharDecodeState(tokenText, slotIndex, totalSlots, elapsedSec, lineSeed = 0, wordTiming = null) {
  const ch = String(tokenText || "");
  const n = Math.max(1, totalSlots);
  let start;
  let decodeDuration;
  if (wordTiming && Number.isFinite(wordTiming.start)) {
    decodeDuration = Math.max(0.16, Math.min(0.32, (wordTiming.end - wordTiming.start) * 0.72 || 0.22));
    start = Math.max(0, wordTiming.start - decodeDuration * 0.65);
  } else {
    const stagger = Math.min(0.068, 0.72 / n);
    decodeDuration = 0.28;
    start = slotIndex * stagger;
  }
  const lockAt = start + decodeDuration;

  if (!ch || PASS_THROUGH_RE.test(ch)) {
    const arrived = elapsedSec >= start;
    return {
      stage: arrived ? "locked" : "waiting",
      flash: 0,
      dropOffset: arrived ? 0 : 1,
      glyphIdx: 0,
    };
  }

  const baseSeed = (lineSeed * 31 + slotIndex * 17 + ch.charCodeAt(0)) & 0x7fffffff;
  if (elapsedSec < start) {
    const slowTick = Math.floor(Math.max(0, elapsedSec) * 6);
    return {
      stage: "waiting",
      flash: 0,
      dropOffset: 1,
      glyphIdx: (baseSeed + slowTick) % ORACLE_GLYPHS.length,
    };
  }
  if (elapsedSec < lockAt) {
    const progress = (elapsedSec - start) / decodeDuration;
    const fastTick = Math.floor((elapsedSec - start) * 24);
    const easeOut = 1 - Math.pow(1 - progress, 3);
    return {
      stage: "decoding",
      flash: progress,
      dropOffset: 1 - easeOut,
      glyphIdx: (baseSeed + fastTick * 7) % ORACLE_GLYPHS.length,
    };
  }
  const settle = Math.max(0, 1 - (elapsedSec - lockAt) / 0.36);
  return {
    stage: "locked",
    flash: settle,
    dropOffset: 0,
    glyphIdx: baseSeed % ORACLE_GLYPHS.length,
  };
}

const LAYER_SPECS = [
  // Far layer: subtle, dense, deep jade
  { density: 0.52, minSize: 11, maxSize: 14, minSpeed: 85, maxSpeed: 150, tailMin: 9, tailMax: 16, alpha: 0.34, stroke: 1.05, headGlow: 0 },
  // Mid layer: classic ghostly emerald rain
  { density: 0.34, minSize: 16, maxSize: 20, minSpeed: 175, maxSpeed: 295, tailMin: 11, tailMax: 20, alpha: 0.6, stroke: 1.35, headGlow: 6 },
  // Near layer: crisp foreground Oracle Bone drops
  { density: 0.14, minSize: 21, maxSize: 26, minSpeed: 280, maxSpeed: 460, tailMin: 8, tailMax: 14, alpha: 0.82, stroke: 1.6, headGlow: 11 },
];

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function randInt(max) {
  return Math.floor(Math.random() * max);
}

export function createMatrixOracleVisualizer(getState) {
  let canvas = null;
  let ctx = null;
  let hostDoc = null;
  let hostWin = null;
  let rafId = 0;
  let resizeObserver = null;
  let running = false;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let lastTs = 0;

  let streams = [];
  let cracks = [];
  let lyricDrops = [];
  let bokehMotes = [];
  let sprites = null;
  let smoothBass = 0;
  let smoothVocal = 0;
  let smoothPower = 0;
  let prevBass = 0;
  let crackCooldown = 0;
  let lineFlash = 0;

  let activeKey = "";
  let lastTrackId = "";
  let lastAudioTime = 0;
  let lineSeed = 1;
  let lastSide = 1; // alternates left (-1) and right (+1) across the middle band

  function createGlowSprite(doc, innerRgba, midRgba, size = 96) {
    const c = doc.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d");
    if (!g) return c;
    const half = size * 0.5;
    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, innerRgba);
    grad.addColorStop(0.36, midRgba);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function createStarSprite(doc, coreRgba, rayRgba, size = 96) {
    const c = doc.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d");
    if (!g) return c;
    const half = size * 0.5;
    g.translate(half, half);
    const cg = g.createRadialGradient(0, 0, 0, 0, 0, half * 0.42);
    cg.addColorStop(0, coreRgba);
    cg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = cg;
    g.beginPath();
    g.arc(0, 0, half * 0.42, 0, Math.PI * 2);
    g.fill();
    for (let i = 0; i < 2; i += 1) {
      g.save();
      g.rotate((i * Math.PI) / 2);
      const rg = g.createLinearGradient(-half, 0, half, 0);
      rg.addColorStop(0, "rgba(255,255,255,0)");
      rg.addColorStop(0.42, rayRgba);
      rg.addColorStop(0.5, coreRgba);
      rg.addColorStop(0.58, rayRgba);
      rg.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = rg;
      g.beginPath();
      g.moveTo(-half, 0);
      g.quadraticCurveTo(0, -half * 0.045, half, 0);
      g.quadraticCurveTo(0, half * 0.045, -half, 0);
      g.closePath();
      g.fill();
      g.restore();
    }
    return c;
  }

  function buildLumiereSprites(doc) {
    sprites = {
      goldHalo: createGlowSprite(doc, "rgba(255, 224, 146, 0.92)", "rgba(218, 162, 58, 0.34)", 96),
      emeraldHalo: createGlowSprite(doc, "rgba(118, 255, 186, 0.88)", "rgba(32, 224, 128, 0.28)", 96),
      goldStar: createStarSprite(doc, "rgba(255, 248, 214, 0.98)", "rgba(244, 198, 96, 0.68)", 96),
      bokehEmerald: createGlowSprite(doc, "rgba(148, 255, 200, 0.82)", "rgba(36, 220, 126, 0.24)", 64),
      bokehGold: createGlowSprite(doc, "rgba(255, 232, 166, 0.85)", "rgba(220, 168, 68, 0.26)", 64),
    };
  }

  function buildMotes() {
    if (!width || !height) return;
    bokehMotes = Array.from({ length: 28 }, (_, i) => {
      const depth = Math.random();
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        radius: 2.5 + depth * depth * 9.5,
        vx: rand(-14, 10) * (0.4 + depth),
        vy: rand(12, 34) * (0.45 + depth),
        phase: rand(0, Math.PI * 2),
        twinkleFreq: rand(1.1, 2.5),
        isGold: i % 3 === 0,
      };
    });
  }

  function computeOracleCamera(t, reducedMotion) {
    if (reducedMotion) return { zoom: 1, dx: 0, dy: 0, rot: 0 };
    return {
      zoom: 1.012 + Math.sin(t * 0.23) * 0.015 + smoothPower * 0.014,
      dx: Math.sin(t * 0.18 + 0.5) * 14 + Math.cos(t * 0.11) * 6,
      dy: Math.cos(t * 0.15 + 0.2) * 8,
      rot: Math.sin(t * 0.12) * 0.006,
    };
  }

  function computeOracleBeams(t) {
    const boost = 1 + smoothBass * 0.45 + lineFlash * 0.65;
    const len = Math.hypot(width, height) * 1.18;
    const specs = [
      { ox: 0.22, angle: 1.24, spread: 0.10, speed: 0.24, phase: 0.4, gain: 0.88, gold: false },
      { ox: 0.50, angle: 1.48, spread: 0.14, speed: 0.19, phase: 1.9, gain: 1.12, gold: true },
      { ox: 0.78, angle: 1.78, spread: 0.11, speed: 0.27, phase: 3.3, gain: 0.92, gold: false },
      { ox: 0.64, angle: 1.64, spread: 0.08, speed: 0.31, phase: 4.8, gain: 0.76, gold: true },
    ];
    return specs.map((s) => {
      const angle = s.angle + Math.sin(t * s.speed + s.phase) * 0.07;
      const pulse = 0.72 + 0.28 * Math.sin(t * (s.speed * 1.7) + s.phase);
      return {
        ox: width * s.ox,
        oy: -height * 0.08,
        dx: Math.cos(angle),
        dy: Math.sin(angle),
        spread: s.spread,
        len,
        intensity: s.gain * pulse * boost,
        gold: s.gold,
      };
    });
  }

  function sampleOracleBeam(x, y, beams) {
    let sum = 0;
    for (let i = 0; i < beams.length; i += 1) {
      const b = beams[i];
      const vx = x - b.ox;
      const vy = y - b.oy;
      const along = vx * b.dx + vy * b.dy;
      if (along <= 0 || along > b.len) continue;
      const perp = Math.abs(-vx * b.dy + vy * b.dx);
      const halfW = 34 + along * Math.tan(b.spread);
      if (perp >= halfW) continue;
      const radial = 1 - perp / halfW;
      const axial = 1 - along / b.len;
      sum += radial * radial * axial * b.intensity;
    }
    return Math.max(0, Math.min(1.25, sum));
  }

  function drawOracleBeams(beams) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let i = 0; i < beams.length; i += 1) {
      const b = beams[i];
      const ex = b.ox + b.dx * b.len;
      const ey = b.oy + b.dy * b.len;
      const nx = -b.dy;
      const ny = b.dx;
      const nearW = 24;
      const farW = b.len * Math.tan(b.spread);
      const a0 = Math.min(0.24, 0.095 * b.intensity);
      const g = ctx.createLinearGradient(b.ox, b.oy, ex, ey);
      if (b.gold) {
        g.addColorStop(0, `rgba(244, 198, 96, ${(a0 * 0.95).toFixed(3)})`);
        g.addColorStop(0.45, `rgba(74, 232, 148, ${(a0 * 0.45).toFixed(3)})`);
      } else {
        g.addColorStop(0, `rgba(56, 245, 148, ${(a0 * 1.05).toFixed(3)})`);
        g.addColorStop(0.45, `rgba(24, 186, 104, ${(a0 * 0.45).toFixed(3)})`);
      }
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(b.ox + nx * nearW, b.oy + ny * nearW);
      ctx.lineTo(ex + nx * farW, ey + ny * farW);
      ctx.lineTo(ex - nx * farW, ey - ny * farW);
      ctx.lineTo(b.ox - nx * nearW, b.oy - ny * nearW);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawBokehMotes(dt, t, beams, paused) {
    if (!sprites || !bokehMotes.length) return;
    const speedMul = paused ? 0.25 : 1 + smoothPower * 0.5;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < bokehMotes.length; i += 1) {
      const m = bokehMotes[i];
      m.x += (m.vx + Math.sin(t * 0.5 + m.phase) * 8) * speedMul * dt;
      m.y += m.vy * speedMul * dt;
      if (m.y > height + 30) {
        m.y = -24;
        m.x = Math.random() * width;
      }
      if (m.x < -30) m.x = width + 30;
      if (m.x > width + 30) m.x = -30;

      const beam = sampleOracleBeam(m.x, m.y, beams);
      const twinkle = 0.48 + 0.52 * Math.sin(t * m.twinkleFreq + m.phase);
      const alpha = (0.1 + beam * 0.52) * twinkle;
      if (alpha < 0.025) continue;
      const r = m.radius * (1 + beam * 0.4);
      ctx.globalAlpha = Math.min(0.85, alpha);
      ctx.drawImage(m.isGold ? sprites.bokehGold : sprites.bokehEmerald, m.x - r, m.y - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  function buildStreams() {
    streams = [];
    if (!width || !height) return;
    const baseCols = Math.max(18, Math.min(72, Math.floor(width / 24)));
    for (let layerIdx = 0; layerIdx < LAYER_SPECS.length; layerIdx += 1) {
      const spec = LAYER_SPECS[layerIdx];
      const count = Math.max(4, Math.round(baseCols * spec.density));
      for (let i = 0; i < count; i += 1) {
        const size = rand(spec.minSize, spec.maxSize);
        const tailLen = Math.round(rand(spec.tailMin, spec.tailMax));
        const glyphs = new Uint8Array(tailLen);
        for (let k = 0; k < tailLen; k += 1) glyphs[k] = randInt(ORACLE_GLYPHS.length);
        streams.push({
          layerIdx,
          spec,
          x: ((i + Math.random() * 0.85) / count) * width,
          y: rand(-height * 0.9, height * 1.1),
          size,
          stepY: size * 1.24,
          speed: rand(spec.minSpeed, spec.maxSpeed),
          tailLen,
          glyphs,
          mutateTimer: rand(0.06, 0.24),
        });
      }
    }
  }

  function spawnCrack() {
    if (!width || !height) return;
    const sideX = Math.random() < 0.5 ? rand(0.08, 0.28) : rand(0.72, 0.92);
    const sideY = rand(0.16, 0.78);
    const ox = sideX * width;
    const oy = sideY * height;
    const len = rand(52, 118);
    const dir = sideX < 0.5 ? 1 : -1;
    const segs = [];
    segs.push([ox, oy - len * 0.55, ox + rand(-4, 4), oy + len * 0.55]);
    const branchY = oy + rand(-len * 0.18, len * 0.18);
    const bx = ox + dir * rand(len * 0.45, len * 0.85);
    const by = branchY + rand(-len * 0.42, -len * 0.12);
    segs.push([ox, branchY, bx, by]);
    if (Math.random() < 0.55) {
      segs.push([bx * 0.5 + ox * 0.5, branchY * 0.5 + by * 0.5, bx + dir * rand(14, 28), by + rand(12, 32)]);
    }
    cracks.push({ segs, life: 1, decay: rand(0.65, 1.05) });
    if (cracks.length > 6) cracks.shift();
  }

  function spawnLyricDrop(mainText, subText, nowSec, lineStart = NaN, words = null) {
    // Mark all currently active drops as exiting so they accelerate downward & dissolve.
    for (const d of lyricDrops) {
      if (d.phase === "active") {
        d.phase = "exiting";
        d.exitElapsed = 0;
        d.exitSpeed = 34;
      }
    }

    const isNarrow = width < 640;
    const fontSize = Math.round(Math.max(32, Math.min(isNarrow ? 42 : 56, Math.min(width * 0.052, height * 0.072))));
    const cellStep = fontSize * 1.16;
    const colGap = fontSize * 1.46;
    const usableH = Math.max(260, height * 0.58);
    const maxUnits = Math.max(5, Math.min(9, Math.floor(usableH / cellStep)));

    const cols = splitLyricColumns(mainText || "· · ·", maxUnits);
    const colCount = cols.length;
    const subCols = subText ? splitLyricColumns(subText, Math.max(9, maxUnits + 4)) : [];
    const totalColSpan = (colCount - 1) * colGap + (subCols.length ? fontSize * 0.95 : 0);

    // Alternate left & right within the middle band (22%..78%) for organic rain-column rhythm.
    lastSide = -lastSide;
    const marginX = Math.max(fontSize * 1.1, width * 0.14);
    const minRightX = marginX + totalColSpan;
    const maxRightX = width - marginX;

    let rightColX;
    if (maxRightX <= minRightX + 12) {
      rightColX = width * 0.5 + totalColSpan * 0.5;
    } else {
      const midRightX = width * 0.5 + totalColSpan * 0.5;
      const spread = Math.min(width * 0.22, (maxRightX - minRightX) * 0.45);
      const target = lastSide > 0
        ? midRightX + rand(spread * 0.25, spread)
        : midRightX - rand(spread * 0.25, spread);
      rightColX = Math.max(minRightX, Math.min(maxRightX, target));
    }

    const charTimings = buildTokenWordTimings(words, lineStart);
    let charCursor = 0;

    // Build column geometry (col 0 = rightmost, flowing right-to-left) with subtle organic vertical stagger.
    let slotCursor = 0;
    let maxColHeight = 0;
    const layoutCols = cols.map((tokens, colIdx) => {
      const staggerY = colIdx === 0 ? 0 : rand(10, 34) + (colIdx % 2 === 1 ? 14 : 4);
      let yAcc = staggerY;
      const items = [];
      for (const tok of tokens) {
        const slotH = tok.units * cellStep;
        if (!tok.isSpace) {
          const nonWsLen = Array.from(String(tok.text || "").replace(/\s+/g, "")).length;
          let wordTiming = null;
          if (charTimings && nonWsLen > 0 && charCursor < charTimings.length) {
            const startEntry = charTimings[charCursor];
            const endEntry = charTimings[Math.min(charTimings.length - 1, charCursor + nonWsLen - 1)];
            wordTiming = { start: startEntry.start, end: endEntry.end };
          }
          charCursor += nonWsLen;
          items.push({
            tok,
            relY: yAcc + slotH * 0.5,
            slotIdx: slotCursor,
            wordTiming,
          });
          slotCursor += 1;
        }
        yAcc += slotH;
      }
      if (yAcc > maxColHeight) maxColHeight = yAcc;
      return {
        x: rightColX - colIdx * colGap,
        staggerY,
        colHeight: yAcc,
        items,
      };
    });

    // Optional translation / artist side-note (旁批夹注) tucked to the left of the last main column.
    let subLayout = null;
    if (subCols.length) {
      const subFontSize = Math.round(fontSize * 0.38);
      const subStep = subFontSize * 1.24;
      const subX = rightColX - (colCount - 1) * colGap - fontSize * 0.92;
      if (subX > 24) {
        let yAcc = 18;
        const subItems = [];
        for (const tok of subCols[0]) {
          const h = tok.units * subStep;
          if (!tok.isSpace) {
            subItems.push({ tok, relY: yAcc + h * 0.5 });
          }
          yAcc += h;
        }
        subLayout = { x: subX, fontSize: subFontSize, items: subItems };
      }
    }

    // Start in the upper-middle zone so the drop has generous vertical runway to drift downward.
    const idealTop = Math.max(
      height * 0.12,
      Math.min(height * 0.28, (height * 0.78 - maxColHeight) * 0.42),
    );
    const startY = idealTop + rand(-14, 18);

    const minX = rightColX - (colCount - 1) * colGap - fontSize;
    const maxX = rightColX + fontSize;

    lineSeed = (lineSeed * 1664525 + 1013904223) >>> 0;
    lyricDrops.push({
      phase: "active",
      enterTs: nowSec,
      lineStart,
      hasWordTimings: Boolean(charTimings),
      seed: lineSeed,
      fontSize,
      cellStep,
      totalSlots: Math.max(1, slotCursor),
      y: startY,
      maxColHeight,
      minX,
      maxX,
      cols: layoutCols,
      sub: subLayout,
      exitElapsed: 0,
      exitSpeed: 0,
      alpha: 1,
    });

    if (lyricDrops.length > 4) {
      lyricDrops.splice(0, lyricDrops.length - 4);
    }
  }

  function syncSize() {
    if (!canvas || !hostWin) return;
    const w = Math.max(1, hostWin.innerWidth || hostDoc?.documentElement?.clientWidth || 1280);
    const h = Math.max(1, hostWin.innerHeight || hostDoc?.documentElement?.clientHeight || 720);
    const nextDpr = Math.min(hostWin.devicePixelRatio || 1, 2);
    if (w === width && h === height && nextDpr === dpr) return;
    width = w;
    height = h;
    dpr = nextDpr;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildStreams();
    // Re-layout active lyric on significant viewport resize
    activeKey = "";
    lyricDrops = [];
  }

  function drawBackground() {
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      Math.min(width, height) * 0.04,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.74,
    );
    const glowG = Math.round(20 + smoothBass * 26 + smoothPower * 12);
    const glowB = Math.round(13 + smoothBass * 14);
    grad.addColorStop(0, `rgb(4, ${glowG}, ${glowB})`);
    grad.addColorStop(0.58, "rgb(2, 10, 7)");
    grad.addColorStop(1, "rgb(1, 5, 4)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  function drawCracks(dt) {
    for (let i = cracks.length - 1; i >= 0; i -= 1) {
      const c = cracks[i];
      c.life -= dt * c.decay;
      if (c.life <= 0) {
        cracks.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = c.life * 0.22;
      ctx.strokeStyle = "#2cff96";
      ctx.shadowColor = "rgba(32, 255, 140, 0.55)";
      ctx.shadowBlur = 10;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of c.segs) {
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawCodeRain(dt, paused, reducedMotion) {
    const speedFactor = reducedMotion ? 0.22 : (paused ? 0.14 : 1 + smoothBass * 1.15 + smoothPower * 0.45);
    const activeDrop = lyricDrops.find((d) => d.phase === "active");

    for (const s of streams) {
      s.y += s.speed * speedFactor * dt;
      s.mutateTimer -= dt * (paused ? 0.25 : 1);
      if (s.mutateTimer <= 0) {
        s.mutateTimer = rand(0.04, 0.14);
        const idx = randInt(s.tailLen);
        s.glyphs[idx] = randInt(ORACLE_GLYPHS.length);
      }
      if (s.y - s.tailLen * s.stepY > height + 40) {
        s.y = rand(-height * 0.45, -24);
        s.x = rand(12, width - 12);
      }

      // Gently yield brightness only behind the active vertical lyric column's actual x-band.
      let laneDim = 1;
      if (activeDrop && s.x >= activeDrop.minX - 28 && s.x <= activeDrop.maxX + 28) {
        laneDim = 0.42;
      }

      const half = s.size * 0.44;
      for (let k = 0; k < s.tailLen; k += 1) {
        const gy = s.y - k * s.stepY;
        if (gy < -s.size || gy > height + s.size) continue;

        const ratio = 1 - k / s.tailLen;
        let color;
        let alpha = s.spec.alpha * Math.pow(ratio, 1.45) * laneDim;
        if (k === 0) {
          color = "#dcffeb";
          alpha = Math.min(0.95, s.spec.alpha * 1.15 * laneDim);
        } else if (k === 1) {
          color = "#4dff9e";
        } else if (s.layerIdx === 0) {
          color = "#0d663b";
        } else if (s.layerIdx === 1) {
          color = "#00b85c";
        } else {
          color = "#1ee882";
        }

        if (k === 0 && s.spec.headGlow > 0) {
          ctx.save();
          ctx.shadowColor = "rgba(42, 255, 148, 0.7)";
          ctx.shadowBlur = s.spec.headGlow + smoothBass * 6;
          drawOracleGlyph(ctx, s.glyphs[k], s.x, gy, half, color, s.spec.stroke, alpha);
          ctx.restore();
        } else {
          drawOracleGlyph(ctx, s.glyphs[k], s.x, gy, half, color, s.spec.stroke, alpha);
        }
      }
    }
  }

  function drawVerticalToken(tok, x, y, fontSize, fillStyle, shadowColor, shadowBlur, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    if (tok.rotated) {
      ctx.rotate(Math.PI * 0.5);
      ctx.font = `600 ${Math.round(fontSize * 0.72)}px "Georgia", "Times New Roman", serif`;
    } else {
      ctx.font = `600 ${fontSize}px "Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", "SimSun", Georgia, serif`;
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Crisp dark ink halo behind the character so it floats cleanly over the rain without a box
    ctx.shadowColor = "rgba(1, 7, 4, 0.92)";
    ctx.shadowBlur = 14;
    ctx.fillStyle = "rgba(1, 7, 4, 0.72)";
    ctx.fillText(tok.text, 0, 0);

    // Burnished antique bronze-gold pass
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = shadowBlur;
    ctx.fillStyle = fillStyle;
    ctx.fillText(tok.text, 0, 0);
    ctx.restore();
  }

  function drawUpcomingPhantom(nextText, nowSec) {
    if (!nextText || !width || !height) return;
    const cols = splitLyricColumns(nextText, 9);
    if (!cols.length) return;
    const fs = Math.round(Math.max(20, Math.min(30, height * 0.038)));
    const stepY = fs * 1.18;
    const phantomSide = -lastSide;
    const anchorX = width * 0.5 + phantomSide * Math.min(280, width * 0.28);
    const startY = height * 0.34 + Math.sin(nowSec * 0.5) * 6;
    const colGap = fs * 1.45;
    for (let c = 0; c < Math.min(2, cols.length); c += 1) {
      const colX = anchorX - c * colGap;
      let y = startY;
      for (const tok of cols[c]) {
        if (!tok.isSpace) {
          drawVerticalToken(
            tok,
            colX,
            y,
            fs,
            "rgba(116, 214, 152, 0.30)",
            "rgba(42, 224, 132, 0.22)",
            6,
            0.34,
          );
        }
        y += stepY * (tok.rotated ? Math.max(1.0, tok.units * 0.72) : tok.units);
      }
    }
  }

  function drawLyricDrops(nowSec, state, dt, paused, reducedMotion, beams) {
    const lines = Array.isArray(state.lyrics) ? state.lyrics : [];
    const curTime = Number(state.currentTime || 0);
    const trackId = String(state.trackId || "");

    if (trackId !== lastTrackId || curTime < lastAudioTime - 1.5) {
      lastTrackId = trackId;
      activeKey = "";
      lyricDrops = [];
    }
    lastAudioTime = curTime;

    const activeIdx = Number.isInteger(state.currentLineIndex) && state.currentLineIndex < lines.length
      ? state.currentLineIndex
      : findActiveLyricIndex(lines, curTime);

    let mainText = "";
    let subText = "";
    let key = "";
    let activeLine = null;

    if (activeIdx >= 0 && lines[activeIdx]) {
      activeLine = lines[activeIdx];
      mainText = lineTextOf(activeLine);
      subText = resolveSubtitleText(activeLine, state);
      key = `L:${trackId}:${activeIdx}:${mainText}:${subText}`;
    } else if (!lines.length || activeIdx < 0) {
      mainText = String(state.title || "YoYO Music").trim();
      subText = String(state.artist || "").trim();
      key = `T:${trackId}:${mainText}`;
    }

    if (key !== activeKey && width > 0 && height > 0) {
      activeKey = key;
      if (mainText) {
        lineFlash = 1;
        const words = state.isWordByWord && Array.isArray(activeLine?.words) ? activeLine.words : null;
        spawnLyricDrop(mainText, subText, nowSec, activeLine ? lineStartOf(activeLine) : NaN, words);
      } else {
        for (const d of lyricDrops) {
          if (d.phase === "active") {
            d.phase = "exiting";
            d.exitElapsed = 0;
            d.exitSpeed = 34;
          }
        }
      }
    }

    // Subtle Lumiere-style spatial anticipation: faint upcoming line floating across the opposite side.
    if (activeIdx >= 0 && activeIdx + 1 < lines.length) {
      const nextText = lineTextOf(lines[activeIdx + 1]);
      if (nextText) drawUpcomingPhantom(nextText, nowSec);
    }

    for (let i = lyricDrops.length - 1; i >= 0; i -= 1) {
      const drop = lyricDrops[i];

      if (drop.phase === "active") {
        // Gentle continuous downward drift while active; softens near lower safe zone so long lines stay visible.
        const bottomEdge = drop.y + drop.maxColHeight;
        const softLimit = height * 0.84;
        const roomFactor = bottomEdge < softLimit
          ? 1
          : Math.max(0.08, 1 - (bottomEdge - softLimit) / Math.max(80, height * 0.2));
        const baseDrift = reducedMotion ? 2.5 : (paused ? 2.2 : 12 + smoothVocal * 8 + smoothBass * 10);
        drop.y += baseDrift * roomFactor * dt;
      } else {
        // Exiting lyric accelerates downward and dissolves back into Oracle Bone glyphs.
        drop.exitElapsed += dt;
        const accel = reducedMotion ? 48 : 185 + smoothBass * 120;
        drop.exitSpeed = Math.min(230, drop.exitSpeed + accel * dt);
        drop.y += drop.exitSpeed * dt;
        drop.alpha = Math.max(0, 1 - drop.exitElapsed / 1.45);
        if (drop.alpha <= 0.01 || drop.y > height + drop.fontSize * 2) {
          lyricDrops.splice(i, 1);
          continue;
        }
      }

      const elapsed = Math.max(0, nowSec - drop.enterTs);
      const fs = drop.fontSize;

      let spotX = 0;
      let spotY = 0;
      let spotWeight = 0;

      // Render main right-to-left vertical columns
      for (const col of drop.cols) {
        // Faint vertical jade-gold spine shimmer while cascading in
        if (drop.phase === "active" && elapsed < 1.1) {
          const spineAlpha = Math.max(0, (1 - elapsed / 1.1) * 0.22);
          const sg = ctx.createLinearGradient(col.x, drop.y + col.staggerY - 24, col.x, drop.y + col.colHeight + 24);
          sg.addColorStop(0, "rgba(40, 255, 148, 0)");
          sg.addColorStop(0.5, `rgba(232, 182, 82, ${spineAlpha.toFixed(3)})`);
          sg.addColorStop(1, "rgba(40, 255, 148, 0)");
          ctx.strokeStyle = sg;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(col.x, drop.y + col.staggerY - 24);
          ctx.lineTo(col.x, drop.y + col.colHeight + 24);
          ctx.stroke();
        }

        for (const item of col.items) {
          const cy = drop.y + item.relY;
          if (cy < -fs * 1.5 || cy > height + fs * 1.5) continue;

          if (drop.phase === "exiting") {
            const fragThreshold = 0.25 + ((item.slotIdx * 0.17) % 0.55);
            if (drop.exitElapsed > fragThreshold) {
              const tick = Math.floor(drop.exitElapsed * 18);
              const gIdx = (drop.seed + item.slotIdx * 13 + tick * 5) % ORACLE_GLYPHS.length;
              const colr = drop.exitElapsed > fragThreshold + 0.25 ? "#28e882" : "#c89b46";
              if (sprites) {
                const er = fs * 0.9;
                ctx.save();
                ctx.globalCompositeOperation = "lighter";
                ctx.globalAlpha = drop.alpha * 0.22;
                ctx.drawImage(sprites.emeraldHalo, col.x - er, cy - er, er * 2, er * 2);
                ctx.restore();
              }
              drawOracleGlyph(ctx, gIdx, col.x, cy, fs * 0.36, colr, 1.85, drop.alpha * 0.78);
            } else {
              drawVerticalToken(
                item.tok,
                col.x,
                cy,
                fs,
                "rgba(182, 142, 74, 0.85)",
                "rgba(148, 114, 52, 0.35)",
                8,
                drop.alpha * 0.85,
              );
            }
            continue;
          }

          const decodeElapsed = drop.hasWordTimings && Number.isFinite(drop.lineStart)
            ? Math.max(0, curTime - drop.lineStart)
            : elapsed;
          const dec = computeCharDecodeState(
            item.tok.text,
            item.slotIdx,
            drop.totalSlots,
            decodeElapsed,
            drop.seed,
            drop.hasWordTimings ? item.wordTiming : null,
          );
          const beamLight = sampleOracleBeam(col.x, cy, beams);

          if (dec.stage === "waiting") {
            if (item.slotIdx === 0 || elapsed > Math.max(0, item.slotIdx * Math.min(0.068, 0.72 / drop.totalSlots) - 0.16)) {
              drawOracleGlyph(ctx, dec.glyphIdx, col.x, cy - fs * 0.45, fs * 0.34, "#2cff96", 1.7, 0.42);
            }
          } else if (dec.stage === "decoding") {
            const fallY = cy - dec.dropOffset * fs * 0.95;
            const isGold = dec.flash >= 0.52;
            const color = isGold ? "#ffe6a6" : "#62ffb0";
            spotX += col.x;
            spotY += fallY;
            spotWeight += 1;
            if (sprites) {
              const hr = fs * (1.25 + dec.flash * 0.45);
              ctx.save();
              ctx.globalCompositeOperation = "lighter";
              ctx.globalAlpha = 0.28 + dec.flash * 0.32;
              ctx.drawImage(isGold ? sprites.goldHalo : sprites.emeraldHalo, col.x - hr, fallY - hr, hr * 2, hr * 2);
              ctx.restore();
            }
            drawOracleGlyph(ctx, dec.glyphIdx, col.x, fallY, fs * (0.38 + dec.flash * 0.06), color, 2.2, 0.98);
          } else {
            // Locked modern character in burnished antique bronze-gold + Lumiere additive bloom & 4-point star glint!
            if (dec.flash > 0.05) {
              spotX += col.x * dec.flash;
              spotY += cy * dec.flash;
              spotWeight += dec.flash;
            }
            if (sprites && (dec.flash > 0.04 || beamLight > 0.22)) {
              const hr = fs * (1.2 + dec.flash * 0.55 + beamLight * 0.25);
              ctx.save();
              ctx.globalCompositeOperation = "lighter";
              ctx.globalAlpha = Math.min(0.72, 0.12 + dec.flash * 0.42 + beamLight * 0.22);
              ctx.drawImage(sprites.goldHalo, col.x - hr, cy - hr, hr * 2, hr * 2);
              ctx.restore();
            }

            const grad = ctx.createLinearGradient(col.x, cy - fs * 0.52, col.x, cy + fs * 0.52);
            if (dec.flash > 0.02 || beamLight > 0.45) {
              grad.addColorStop(0, "#fff9de");
              grad.addColorStop(0.48, "#f8d886");
              grad.addColorStop(1, "#cc943a");
            } else {
              grad.addColorStop(0, "#f5da98");
              grad.addColorStop(0.48, "#dba94e");
              grad.addColorStop(1, "#a67428");
            }
            const glowAlpha = 0.34 + smoothVocal * 0.30 + dec.flash * 0.40 + beamLight * 0.25;
            const glowBlur = 10 + smoothVocal * 10 + dec.flash * 14;
            drawVerticalToken(
              item.tok,
              col.x,
              cy,
              fs,
              grad,
              `rgba(232, 180, 78, ${Math.min(0.95, glowAlpha).toFixed(3)})`,
              glowBlur,
              drop.alpha,
            );

            // Razor-thin 4-point bronze-gold star sparkle on decode lock peak
            if (sprites && dec.flash > 0.14 && !item.tok.isSpace) {
              const starSize = fs * (0.62 + dec.flash * 0.58);
              const sx = col.x + ((item.slotIdx % 2 === 0 ? 1 : -1) * fs * 0.26);
              const sy = cy - fs * 0.28;
              ctx.save();
              ctx.translate(sx, sy);
              ctx.rotate((1 - dec.flash) * 0.55 + item.slotIdx * 0.3);
              ctx.globalCompositeOperation = "lighter";
              ctx.globalAlpha = Math.min(0.95, dec.flash * 1.15 * drop.alpha);
              ctx.drawImage(sprites.goldStar, -starSize * 0.5, -starSize * 0.5, starSize, starSize);
              ctx.restore();
            }
          }
        }
      }

      // Broad warm-gold gliding spotlight pool following the active decode head
      if (sprites && drop.phase === "active" && spotWeight > 0.05) {
        const sx = spotX / spotWeight;
        const sy = spotY / spotWeight;
        const sr = fs * 3.0;
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        ctx.globalAlpha = 0.18 * drop.alpha;
        ctx.drawImage(sprites.goldHalo, sx - sr, sy - sr, sr * 2, sr * 2);
        ctx.restore();
      }

      // Render side-note translation / artist column (旁批夹注) to the left of main columns
      if (drop.sub && drop.alpha > 0.05) {
        const subAlpha = drop.phase === "active"
          ? Math.min(0.72, Math.max(0, (elapsed - 0.18) * 1.4) * 0.72)
          : drop.alpha * 0.55;
        if (subAlpha > 0.02) {
          const sfs = drop.sub.fontSize;
          for (const item of drop.sub.items) {
            const sy = drop.y + item.relY;
            if (sy < -sfs || sy > height + sfs) continue;
            drawVerticalToken(
              item.tok,
              drop.sub.x,
              sy,
              sfs,
              "rgba(208, 178, 114, 0.85)",
              "rgba(196, 152, 68, 0.28)",
              6,
              subAlpha,
            );
          }
        }
      }
    }
  }

  function drawScanlinesAndVignette() {
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.13)";
    for (let y = 0; y < height; y += 3) {
      ctx.fillRect(0, y, width, 1);
    }
    const vig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.48,
      Math.min(width, height) * 0.3,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.74,
    );
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, "rgba(0, 5, 3, 0.6)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  function frameLoop(ts) {
    if (!running || !ctx) return;
    const nowSec = ts * 0.001;
    const dt = lastTs ? Math.min(0.05, Math.max(0.001, (ts - lastTs) * 0.001)) : 0.016;
    lastTs = ts;

    syncSize();
    const state = getState() || {};
    const energy = state.energy || {};
    const paused = Boolean(state.paused);
    const reducedMotion = Boolean(hostWin?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

    const targetBass = paused ? 0 : Number(energy.bass || 0);
    const targetVocal = paused ? 0 : Number(energy.vocal || 0);
    const targetPower = paused ? 0 : Number(energy.power || 0);
    const lerp = Math.min(1, dt * 10);
    smoothBass += (targetBass - smoothBass) * lerp;
    smoothVocal += (targetVocal - smoothVocal) * lerp;
    smoothPower += (targetPower - smoothPower) * lerp;

    crackCooldown = Math.max(0, crackCooldown - dt);
    if (!paused && !reducedMotion && targetBass > 0.52 && targetBass - prevBass > 0.12 && crackCooldown <= 0) {
      spawnCrack();
      crackCooldown = 0.75;
    }
    prevBass = targetBass;

    lineFlash = Math.max(0, lineFlash - dt * 1.7);
    const cam = computeOracleCamera(nowSec, reducedMotion);
    const beams = computeOracleBeams(nowSec);

    drawBackground();
    drawOracleBeams(beams);
    drawCracks(dt);
    drawCodeRain(dt, paused, reducedMotion);
    drawBokehMotes(dt, nowSec, beams, paused);

    ctx.save();
    ctx.translate(width * 0.5 + cam.dx, height * 0.5 + cam.dy);
    ctx.rotate(cam.rot);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-width * 0.5, -height * 0.5);
    drawLyricDrops(nowSec, state, dt, paused, reducedMotion, beams);
    ctx.restore();

    drawScanlinesAndVignette();

    rafId = hostWin.requestAnimationFrame(frameLoop);
  }

  function start(targetDoc) {
    if (!targetDoc || !targetDoc.body) return false;
    if (running && hostDoc === targetDoc && canvas && targetDoc.body.contains(canvas)) {
      return true;
    }
    stop();

    hostDoc = targetDoc;
    hostWin = targetDoc.defaultView || window;

    canvas = hostDoc.createElement("canvas");
    canvas.id = "yoyo-matrix-oracle-canvas";
    canvas.setAttribute("aria-hidden", "true");
    Object.assign(canvas.style, {
      position: "fixed",
      inset: "0",
      width: "100%",
      height: "100%",
      zIndex: "25",
      pointerEvents: "none",
      display: "block",
    });
    hostDoc.body.appendChild(canvas);
    ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      stop();
      return false;
    }

    if (!sprites) buildLumiereSprites(hostDoc);
    width = 0;
    height = 0;
    lastTs = 0;
    activeKey = "";
    lineFlash = 0;
    lyricDrops = [];
    cracks = [];
    syncSize();
    buildMotes();

    if (typeof hostWin.ResizeObserver === "function") {
      resizeObserver = new hostWin.ResizeObserver(() => syncSize());
      resizeObserver.observe(hostDoc.documentElement);
    }

    running = true;
    rafId = hostWin.requestAnimationFrame(frameLoop);
    return true;
  }

  function stop() {
    running = false;
    if (rafId && hostWin) {
      try {
        hostWin.cancelAnimationFrame(rafId);
      } catch {}
    }
    rafId = 0;
    if (resizeObserver) {
      try {
        resizeObserver.disconnect();
      } catch {}
      resizeObserver = null;
    }
    if (canvas && canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    canvas = null;
    ctx = null;
    hostDoc = null;
    hostWin = null;
  }

  return {
    start,
    stop,
    isRunning: () => running,
  };
}
