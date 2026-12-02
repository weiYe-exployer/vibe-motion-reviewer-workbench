# review-animation · 审阅工作台示例项目

一个**自包含**的 Remotion 示例工程，专门用来演示与验证审阅工作台：
逐帧看片 → 点选元素 → 把意见钉到「帧 + 元素 + 源码位置」。

工程内有两个合成：

| 合成 ID | 画幅 | 内容 |
|---|---|---|
| `ReviewDemo-16x9` | 1920×1080（16:9） | 两幕：深海浮游 / 机械剖面（本文 §1–§6 详述） |
| `ReviewDemo-3x4` | 1080×1440（3:4 竖屏） | 三幕：开场标题 / 核心指标 / 收束（见 §9） |

默认打开 `ReviewDemo-16x9`（非 `Scene-` 优先 + `-16x9` 次序提示），可在顶部合成下拉切换到竖屏合成。

题材为原创（深海浮游 / 机械剖面 / 竖屏数据卡片），与任何外部项目无关。

---

## 1. 规格

| 项 | 值 |
|---|---|
| 合成 ID | `ReviewDemo-16x9` |
| 画幅 | 1920×1080（16:9） |
| 帧率 | 30 fps |
| 总帧数 | 390（13 秒） |
| 第一幕 | `[0, 90)` — 深海浮游，冷色，3 秒 |
| 第二幕 | `[90, 390)` — 机械剖面，暖色，10 秒 |
| 依赖 | 仅仓库根 `node_modules` 的 `remotion` / `react`，无外部素材、无网络 |

第一幕 3 秒、第二幕 10 秒，合计 13 秒。两段 `Sequence` **互不重叠**（`[0,90)` 与 `[90,390)`）；
幕间是「**淡出至黑，再从黑淡入**」——第一幕最后 12 帧自己淡到全黑，
第二幕开头 12 帧从全黑淡入，**不是**两幕同时可见的交叉淡化。

**两幕观感刻意不同**，便于一眼确认「确实换幕了」：

| | 第一幕 | 第二幕 |
|---|---|---|
| 底色 | 深蓝渐变 + 径向辉光 | 近黑 + 工程网格 |
| 主体 | 56 个漂移发光粒子 | 16 齿旋转齿轮 |
| 运动 | 粒子正弦漂移 + 扬声器式脉冲信标 + 流动色条 | 齿轮匀速旋转 + 指针往复扫动 + 弹簧淡入说明块 |
| 色系 | 青蓝 / 薄荷 / 琥珀点缀（信标内圈为红） | 橙 / 金 |

两幕内部都随帧变化（见 §5 的可区别证据）。

---

## 2. 目录

```
examples/review-animation/
├── package.json      # 仅声明 name/private/type，无依赖（复用仓库根 node_modules）
├── tsconfig.json     # 独立 typecheck
├── timeline.json     # v0.3.0 遗留文件：v0.4.0 起工作台不再读取（保留在磁盘）
└── src/
    ├── index.tsx          # registerRoot + 两个 Composition
    ├── Act1.tsx           # 16:9 第一幕
    ├── Act2.tsx           # 16:9 第二幕
    ├── ReviewDemo3x4.tsx  # 3:4 竖屏合成（三幕 Series）
    └── random.ts          # 固定 seed 的确定性伪随机（mulberry32）
```

**为什么没有自己的 `node_modules`**：Node 的模块解析会从 `examples/review-animation/src` 逐级向上找到仓库根的 `node_modules`，所以不需要额外安装，也不需要软链。

---

## 3. 启动

```sh
# 在仓库根执行
npm ci
npm run build

node bin/vibe-review.mjs examples/review-animation --no-open
```

- 意见保存在示例工程的 `review/feedback.json` 和 `review/feedback.md`。
- 序列树来自源码里的两个 `<Sequence>`：`Act1-深海浮游` `[0,90)`、`Act2-机械剖面` `[90,390)`。
- `timeline.json` 与 `--timeline` 自 v0.4.0 起退役：文件保留在磁盘但不被读取，`--timeline` 只打印一次废弃提示后忽略。
- 要验证「序列结构变化 → 需人工复核」时，把示例复制到 `~/tmp` 再改副本源码（仓库内示例只读）：

> ```sh
> cp -R examples/review-animation ~/tmp/review-animation-check
> node bin/vibe-review.mjs ~/tmp/review-animation-check
> ```

打开后：

| 操作 | 结果 |
|---|---|
| 合成下拉 | `ReviewDemo-16x9 · 1920×1080 · 390f`（默认）与 `ReviewDemo-3x4 · 1080×1440 · 300f` |
| 时间轴 | 两条原生序列块（`Act1-深海浮游` 0–89 / `Act2-机械剖面` 90–389） |
| 拖到 ~45 帧 | 第一幕：深蓝、粒子、脉冲信标 |
| 拖到 ~240 帧 | 第二幕：黑底、齿轮、指针 |
| 按 `E` 或点「点选」 | 进入点选模式，悬停出现高亮框 |

---

## 4. 序列与锚定契约

序列窗口由源码 `<Sequence>` 推导（`<AbsoluteFill>` 是隐式包装，锚点时被压缩掉）：

| 序列 | 绝对窗口 |
|---|---|
| `Act1-深海浮游` | `[0, 90)` |
| `Act2-机械剖面` | `[90, 390)` |

据此，原生锚定预期（`shotId` 以结构键结尾，前缀为隐式 `<AbsoluteFill>` 链）：

| 绝对帧 | shotId | shotRelativeFrame | actId | actRelativeFrame |
|---|---|---|---|---|
| 60 | `seq:…/Act1-深海浮游#0` | 60 | `null` | `null` |
| 89 | `seq:…/Act1-深海浮游#0` | 89 | `null` | `null` |
| 90 | `seq:…/Act2-机械剖面#0` | 0 | `null` | `null` |
| 240 | `seq:…/Act2-机械剖面#0` | 150 | `null` | `null` |

旧版 `timeline.json` 的 `A1` / `A2` 锚点仍可读，只读展示绝对帧与原镜头名，不标「需复核」。

---

## 5. 可区别的可见证据

同一幕内不同帧必须不同，两幕必须明显不同：

| 检查 | 方法 | 实测 |
|---|---|---|
| 第一幕在动 | 截取帧 20 与帧 60 的舞台图，比较字节 | **不同** ✔ |
| 第二幕在动 | 截取帧 120 与帧 180 | **不同** ✔ |
| 两幕不同 | 帧 45 是深蓝粒子场，帧 240 是黑底齿轮 | 肉眼可辨 ✔ |
| 齿轮确实转 | 帧 90 与帧 240 的齿轮齿位角度差约 120° | 可见 ✔ |
| 指针确实扫 | 帧 90 指针在左、帧 240 在正上、帧 389 在右 | 可见 ✔ |
| 信标在脉冲 | 帧 0 与帧 7（同一拍的前后半）外圈半径差约 20% | 可见 ✔ |

补充：第一幕标题在帧 0 已是 35% 不透明（不是全透明），打开工作台默认停在第 0 帧也能看到标题。

---

## 6. 稳定的 E2E 目标

所有目标位置固定、互不遮挡，并带 `data-review-id`（点选后指纹里的 `dataReviewId` 可直接断言）。

### 第一幕（推荐在帧 20–80 之间）

| 目标 | 合成坐标（点击点） | 期望指纹 |
|---|---|---|
| 信标 | (1520, 330) | `tagName: circle`，`dataReviewId: act1-beacon`，`sourceLocation.file` 以 `src/Act1.tsx` 结尾 |
| 洋流色条 | (320, 400) | `tagName: rect`，`dataReviewId: act1-current-bar` |
| 标题文字 | (420, 160) | `tagName: text`，`text` 含「深海浮游」 |
| 全屏背景 | (960, 900) | 不产生元素指纹（80% 背景被跳过） |

> **信标（`act1-beacon`）的元素次序是契约**：`<g data-review-id="act1-beacon">` 内前三个
> `<circle>` 依次是外圈光晕、中间琥珀圆、内圈。内圈已按批注改为红色（`#ff3b30`），
> 但三个圆的位置与次序不变，旧意见的 `css-path` 实例（如 `circle:nth-child(1)`、
> `circle:nth-child(3)`）仍然命中同一个元素。扬声器式脉冲所需的声波环**追加在三个圆之后**，
> 不会挤占已有 `nth-child` 序号。
>
> 脉冲节奏：每 15 帧（0.5 秒）一拍，整幕 3 秒共 6 拍。外圈半径按 `1 + 0.2·e^(−5p)·cos(2πp)`
> 快速外推再收回（`p` 为拍内相位），另有 3 个描边声波环以 1/3 拍错相外扩淡出。
> 全部由 `useCurrentFrame()` 推导，无 `Math.random`、无音频，同一帧渲染结果固定。

### 第二幕（推荐在帧 240 附近）

| 目标 | 合成坐标 | 期望指纹 |
|---|---|---|
| 齿轮 | (760, 540) | `tagName: circle`，`dataReviewId: act2-gear`，`sourceLocation.file` 以 `src/Act2.tsx` 结尾 |
| 齿轮外圈描边 | (956, 540) | `tagName: circle`，`dataReviewId: act2-gear`，`attributes.stroke: #ff9a3c` |
| 齿轮齿尖 | 按帧换算，见下 | `tagName: rect`，`dataReviewId: act2-gear`，`attributes.fill: #ff9a3c` |
| 表盘外圈描边 | (1360, 252) | `tagName: circle`，`dataReviewId: act2-gauge-rim`，`attributes.fill: none` |
| 指针 | (1360, 349) | `tagName: rect`，`dataReviewId: act2-needle` |
| 说明块文字 | (1470, 935) | `tagName: text`，`text` 含「齿轮 16 齿」 |
| 全屏背景 | (960, 1000) | 不产生元素指纹 |

> **指针的点击点会随帧变化**：指针在扫动。帧 240 时它指正上方，点击 (1360, 349) 稳定命中；其它帧需按角度换算，或改用齿轮/说明块作为目标。
>
> **表盘/齿轮的外圈只有描边（`fill:none`）**：必须点在描边带上才命中，点在空心内部会落到背景
> （被 80% 全屏背景规则拒绝）。表盘外圈半径 168、描边宽 3，帧 240 时点正上方 (1360, 252) 稳定。
> 齿轮齿尖随旋转移动：第 i 个齿的中心在 `(760 + sin(θ)·218, 540 − cos(θ)·218)`，
> 其中 `θ = (帧 − 90)/30·24° + i·22.5°`（第二幕帧号从 90 起算，每帧转 0.8°）。

### 源码定位

点选后会得到 `sourceLocation`，实测：

```
第一幕任意元素 → src/Act1.tsx:152:4
第二幕任意元素 → src/Act2.tsx:120:4
```

这两个位置是该幕组件的 `<AbsoluteFill>` 起点（`_remotionInternalStack` 解析结果），
也就是「这个元素属于哪个文件、大致在哪一行」。配合指纹里的 `dataReviewId`、
`cssPath` 与 `bbox`，足以让 Agent 精确定位到具体元素。

---

## 7. 类型检查

示例有独立 `tsconfig.json`，不影响仓库根的 `npm run typecheck`：

```sh
npx tsc --noEmit -p examples/review-animation/tsconfig.json
```

---

## 8. 限制

1. **不导出 MP4**：本示例只用于工作台预览与审阅验证，没有 render 脚本。
2. **指针点击点随帧变化**：见 §6 注。
3. **不使用 `@remotion/three` 或任何 3D**：保持依赖最小，只依赖 `remotion` + `react`。
4. **`public/` 为空**：没有图片/音频素材，所有画面由 SVG + HTML 生成。
5. **示例不参与根测试套件**：`test/` 下的夹具是独立的 `test/fixtures/`，两者互不影响。

---

## 9. 竖屏合成 `ReviewDemo-3x4`

用同一份示例工程验证「任意画幅 + 竖屏自适应舞台 + 原生序列树 + 元素点选」。
在顶部合成下拉里切到 `ReviewDemo-3x4` 即可，无需额外参数。

| 项 | 值 |
|---|---|
| 合成 ID | `ReviewDemo-3x4` |
| 画幅 | 1080×1440（精确 3:4 竖屏） |
| 帧率 | 30 fps |
| 总帧数 | 300（10 秒） |
| 依赖 | 同上，无新增 npm 依赖、无外部素材、无网络 |

结构用 Remotion 原生 `<Series>` 组织，序列树里会出现 `<Series>` 节点和三个具名子序列：

| 序列 | 绝对窗口 | 内容 |
|---|---|---|
| `3x4-开场标题` | `[0, 90)` | 中轴呼吸光柱 + 旋转虚线环 + 弹簧上浮标题 |
| `3x4-核心指标` | `[90, 210)` | 环形进度 + 递增百分比 + 五组柱状对比 |
| `3x4-收束` | `[210, 300)` | 旋转菱形标记 + 扫描线 + 收束标语 |

稳定点选目标（`data-review-id`，合成坐标）：

| 目标 | 合成坐标 | 期望指纹 |
|---|---|---|
| 中轴光柱 | (540, 500) | `dataReviewId: p3x4-beam`，`tagName: rect` |
| 旋转虚线环 | (330, 372) | `dataReviewId: p3x4-ring`，`tagName: circle`（外圈半径固定，任意帧都命中） |
| 主标题 | (540, 720) | `dataReviewId: p3x4-title`，`text` 含「竖屏叙事」 |
| 副标题 | (540, 830) | `dataReviewId: p3x4-subtitle`，`text` 含「1080×1440」 |
| 环形进度 | (540, 170) | `dataReviewId: p3x4-ring-progress`（第二幕，帧 ≥ 90） |
| 指标数值 | (540, 370) | `dataReviewId: p3x4-metric-value`，`text` 含 `%` |
| 柱状单根 | (684, 1000) | `dataReviewId: p3x4-bar-3`（第四根，琥珀色）；五根中心 x 依次 252 / 396 / 540 / 684 / 828 |
| 收束标记 | (540, 520) | `dataReviewId: p3x4-outro-mark`（第三幕，帧 ≥ 210） |
| 收束标题 | (540, 760) | `dataReviewId: p3x4-outro-title`，`text` 含「保持节奏」 |

> 第二幕圆环只有 16px 描边，数值文字已收在环内，不会盖住描边；进度弧随帧增长，
> 帧 150 时已接近满环，因此环上任意一点都会命中 `p3x4-ring-progress`。
> 未绘制段（如帧 95 的环底部）才命中底色轨道 `p3x4-ring-track`。

> 画面中所有坐标都是竖屏合成坐标；工作台舞台按画幅等比缩放，点选时按
> `data-composition-width` 换算，与 16:9 合成一致。
