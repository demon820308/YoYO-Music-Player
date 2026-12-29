# Folia 59 套歌词样式完整清单与视觉配方手册

> 实测自 `https://www.bilibili.com/toy/foila`（共 59 项：18 个原生内置 + 40 个 `mod:*` 模组 + 1 个随机模式）。

---

## 一、18 个原生内置样式

| # | 名称 | ID | 核心视觉与动效特征 |
|---|---|---|---|
| 1 | 调谐 | `tune` | 动态排版 + 音频波形/调谐响应 |
| 2 | 商籁 | `sonnet` | 矢量 HUD + 非对称横竖混排 + 青红 RGB 裂光合焦 + 虚实双弧轨迹线 + 4.5x 巨型镂空字 + 虚线取景框/四角箭头 |
| 3 | 凝彩 | `tempera` | 半透明几何圆泡 + 细斜线骨架 + 中心不规则白色反白聚光遮罩（黑白字反相咬合） |
| 4 | 绘光 | `lumiere` | 深邃暗场 (0.75) + 斜穿虹彩光谱光束 + 5 层体积烟雾 + 3.5x 空心线稿幽灵字 + 四角星芒爆闪与微抖 + 单字细丝崩解退场 |
| 5 | 花火 | `hanabi` | 圆弧路径弯曲文字 + 双斜穿胶片齿孔灯带 + 虚线节拍烟花圆环 |
| 6 | 町景 | `machi` | 2.5D 等距夜景建筑，歌词透视映射到屋顶 LED 看板与灯箱，伴随鼓点涟漪与雨雪 |
| 7 | 雾笺 | `nebbia` | 柔雾光斑、宣纸肌理与朦胧景深浮现 |
| 8 | 隐喻 | `metaphor` | 黑白高反差半调网点 + 液态融球（Metaballs）+ 节拍画面反相 |
| 9 | 流光 | `classic` | 词组错落分布 + 景深模糊梯度过渡 |
| 10 | 心象 | `cadenza` | 韵律分块浮现与粒子能量场 |
| 11 | 云阶 | `partita` | 语义切词后 Y 轴 20–100px 阶梯错位，细引导线串联 |
| 12 | 浮名 | `fume` | 轻盈漂浮极简文字与空气留白 |
| 13 | 倾诉 | `tilt` | 倾斜透视排布与镜头景深 |
| 14 | 回环 | `claddagh` | 环形/椭圆轨道对称回环动态 |
| 15 | 莫奈 | `monet` | 杂志画册双栏排版：左侧排字 + 右侧圆角专辑封面插画框 |
| 16 | 群唱 | `cappella` | 对话/气泡式多声部排布与表情微交互 |
| 17 | 镜台 | `diorama` | 居中主词 + 下方派生多列空心线框/点阵残影持续上浮消散 |
| 18 | 静止 | `still` | 静态高可读性基线版 |

---

## 二、40 个模组样式（`mod:*`）按流派分类

### 1. 排版 / 海报 / 印刷类（10 个）
- **提示词** (`mod:visualizer-prompt:prompt`) — AI 终端提示词流式打字与光标质感
- **活字印刷** (`mod:letterpress:letterpress`) — 泛黄纸纹 + 铅字字模格 + 篆刻红印 + 黑底白字反白块带倾角拍打高亮
- **字潮** (`mod:zichao:zichao`) — 3D 透视镜头晃动 + 弹性字号冲入 + 景深模糊 + 2.39:1 宽银幕电影黑边
- **巨幕** (`mod:cinerama:cinerama-screen`) — 中央巨字逐字落位 + 四边绕框跑马灯丝带字幕（±90°/180° 贴边环绕）
- **言叶** (`mod:kotonoha:kotonoha`) — 东方诗意字距与轻盈留白排版
- **文闪** (`mod:wenflash:wenflash`) — 节拍驱动的高对比快闪大字
- **波普网点** (`mod:lizi-561-popart:stage`) — 粗黑白描边漫画星爆框 + CMYK 斜切色块 + 网点印刷 + 角落 BPM 仪表
- **纸页快闪** (`mod:lizi-628-paperflash:stage`) — 翻页纸张拼贴快剪动效
- **运动路径** (`mod:lizi-629-motionpath:stage`) — 歌词沿贝塞尔曲线轨道流动排布
- **已发送** (`mod:lizi-imessage-504:delivered`) — 聊天消息气泡逐条弹出与“已送达”状态

### 2. 3D 空间 / 场景化叙事类（12 个）
- **房间** (`mod:room:room`) — 室内透视空间墙面投影歌词
- **体素街机** (`mod:lizi-563-arcade:stage`) — 像素体素风复古街机场景
- **落日公路** (`mod:lizi-559-highway:stage`) — 合成波落日 + 透视网格高速路前进
- **CSS 立方体** (`mod:lizi-031-cube:stage`) — 3D 透明线框旋转魔方，像素歌词贴面翻转
- **积木字墙** (`mod:lizi-510-blockwall:stage`) — 立体方块砖墙拼砌文字
- **烟雨江南** (`mod:lizi-552-rainpavilion:stage`) — 体素石桥流水 + 乌篷船 + 垂柳雨丝，歌词嵌入桥洞雾气景深
- **隧道远光** (`mod:lizi-582-tunnel:stage`) — 隧道透视穿梭 + 远光光环脉冲
- **黑色电影** (`mod:lizi-604-noir:stage`) — 黑白百叶窗斜切光影，冷峻高反差
- **非欧传送门** (`mod:lizi-614-portal:stage`) — 强发光矩形空间门框 + 中心圆环 + 悬浮光球，歌词锚定门内深处
- **水底教室** (`mod:lizi-617-underwater:stage`) — 水下焦散波纹 + 漂浮气泡 + 蓝绿景深
- **末日高架** (`mod:lizi-621-overpass:stage`) — 废土高架剪影 + 烟尘逆光
- **星轨跟拍** (`mod:lizi-631-startrack:stage`) — 长曝光同心星轨旋转 + 镜头跟拍文字

### 3. 粒子 / 物理材质 / 光影氛围类（11 个）
- **动感波光** (`mod:wave-light:wave-light`) — 液态水波光影折射
- **星潮·银河** (`mod:stardrift:stardrift`) — 拆为独立单字悬浮深空，各自缩放呼吸与光罩明灭
- **糖果飞行** (`mod:candy-flight:candy-flight`) — 明快糖果色弹性飞行粒子
- **甜甜歌词** (`mod:sweet-lyrics:sweet-lyrics`) — 柔和粉彩气泡与弹跳字形
- **电蚀刻痕** (`mod:lizi-067-etch:stage`) — 高能电弧逐字刻写，唱中点伴随白炽辉光与橙红飞溅火花
- **霜花结晶** (`mod:lizi-083-frost:stage`) — 冰晶点阵粒子凝结成字与冷蓝雾气
- **余烬** (`mod:lizi-010-embers:stage`) — 暗火余烬火星升腾 + 炽热边缘光
- **星际歌词** (`mod:lizi-002-starfield:stage`) — 星空穿梭纵深推进
- **粒子歌词** (`mod:lizi-001-particles:stage`) — 纯粒子聚合与炸裂重组文字
- **生物荧光** (`mod:lizi-099-bioluma:stage`) — 深海蓝青生物荧光脉动与有机丝线
- **雷暴云砧** (`mod:lizi-542-thunderhead:stage`) — 积雨云翻涌 + 鼓点闪电照亮轮廓

### 4. UI / 代码 / 拟物载体类（6 个）
- **Go Code** (`mod:go-code-lyrics:editor`) — 语法高亮代码编辑器将歌词渲染成可执行代码
- **IronTime** (`mod:iron-time:iron-time`) — 精密机械仪表/战术 HUD 界面
- **黑胶唱片** (`mod:vinyl-disc:disc`) — 拟物旋转黑胶 + 动态唱臂 + 封面弥散光投影 + 左侧渐隐字幕
- **52Hz** (`mod:visualizer52hz:rings`) — 声呐同心圆环扩散与深海频率刻度
- **跳一跳** (`mod:visualizer-jump:jump-course`) — 节拍跳跃平台小游戏联动歌词
- **MiSide 掉落** (`mod:miside-drop:miside-drop`) — 物理重力掉落碰撞堆叠字符

### 5. 其他（2 个）
- **空白** (`mod:blank:blank`) — 纯背景无字模式
- **随机** (`__random__`) — 自动随机轮换样式

---

## 三、通用高质量背景基底配方（WebGL Shader）

新建样式时优先从以下 3 套经过验证的 WebGL 背景基底选配，避免生硬纯色或死板静态图：
1. **隐现基底（适合排版/海报/HUD 类）**：低频流体漩涡 + `2.5–3px` 半调点阵（Halftone）+ 封面取色 + `35%` 可读性暗场叠色。
2. **绘光基底（适合光影/诗意/粒子类）**：深邃暗场（`darkField 0.75`）+ 5 层 FBM 体积烟雾 + 斜穿虹彩/单色体积光束 + 8 方向加法光学 Bloom。
3. **宣纸/印刷基底（适合国风/活字/杂志类）**：微弱纸纤维噪点 + 极柔和暗角 + 封面色温晕染（日夜双模式自适应）。
