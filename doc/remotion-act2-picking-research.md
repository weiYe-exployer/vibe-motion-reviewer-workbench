# Remotion 动画原理 · 第二幕齿轮/表盘 · 为什么能在审阅工作台被选中

> 调研基于源码和构建产物。当前的精确 JSX 定位方案见 [实施记录](jsx-source-annotations-plan.md#10-实施记录2026-12-01已落地)。
> 检查版本（SHA-256 前 16 位）：
> - `examples/review-animation/src/Act2.tsx` = `0502f5a0b2487dc4`（含 `data-review-id="act2-gauge-rim"`）
> - `src/ui/fingerprint.ts` = `a410c6b79fff0a0a`（含 `parseFloat` 修复）
> - `src/ui/Stage.tsx` = `e5a957e04a5fd0d1`
> - `src/ui/styles.css` = `98f9859d5d65e70f`
> - `src/shared/geometry.ts` = `d13c85e8d0064d35`
> - `src/ui/source-location.ts` = `32fcbbe324570170`
> - `src/server/bundle.ts` = `26ee944fe21fcace`
> 标注约定：**【实锤】** = 可见源码/构建产物直接证明；**【推断】** = 由源码与规范推导、未在浏览器实测。

---

## 0. 一句话结论

Remotion 的 `<Player>` 把合成渲染成**真实的 DOM/SVG**（不是 canvas、不是 mp4），浏览器因此能对每个 `<circle>/<rect>/<line>/<text>` 做几何命中；工作台在 Player 上盖一层透明命中层，用 `document.elementsFromPoint` 拿到命中栈，再跑一条确定性的筛选链（剔除工作台自身 UI → 剔除低透明度 → 文本命中 → 只留真正画了东西的节点 → 剔除铺满画面 → 取包围盒最小 → 归并 inline 包装），最后生成「指纹」（标签、文本、属性、cssPath、组合坐标 bbox、源码位置、`data-review-id`）。第二幕的齿轮、齿、外圈、刻度、指针、文字全部是 SVG 子节点，所以逐个可选；而「外圈/齿尖难选」有两个不同层次的原因：**纯描边元素曾被 `Number("3px") → NaN` 判成“没画东西”**（已修复，实锤），以及**齿是独立 `<rect>` 节点、选中的是齿而不是齿轮**（结构性粒度，推断用户预期差异）。

---

## 1. Remotion 的工作原理（帧号 → 画面）

### 1.1 合成 = 组件 + 元数据

`<Composition id durationInFrames fps width height component />` 把「一个 React 组件 + 视频元数据」注册成可渲染单元。
本仓库示例：`examples/review-animation/src/index.tsx:66-73`，`ReviewDemo-16x9`，1920×1080，30fps，600 帧。

官方：
- 核心思想（“给一个帧号 + 一块画布，用 React 画出这一帧”）<https://www.remotion.dev/docs/idea>
- `<Composition>` <https://www.remotion.dev/docs/composition>
- `useVideoConfig()` 取 `fps/durationInFrames/width/height` <https://www.remotion.dev/docs/use-video-config>

### 1.2 时间轴：`<Sequence>` 平移子帧号

`index.tsx:50-60` 两段互不重叠的 Sequence：

```tsx
<Sequence from={0}     durationInFrames={300} name="Act1-深海浮游"> <FadeOut><Act1/></FadeOut> </Sequence>
<Sequence from={300}   durationInFrames={300} name="Act2-机械剖面"> <FadeIn ><Act2/></FadeIn > </Sequence>
```

`useCurrentFrame()` 在 Sequence 内返回**相对帧**（官方：<https://www.remotion.dev/docs/use-current-frame>）。因此第二幕内部 `frame = 绝对帧 − 300`；绝对帧 450 ↔ 第二幕局部帧 150。
`<Sequence>` 默认 `layout="absolute-fill"`，会插入一个绝对定位包装 div（`node_modules/remotion/dist/cjs/Sequence.js:588`、`AbsoluteFill.js:48`）。官方：<https://www.remotion.dev/docs/sequence>、<https://www.remotion.dev/docs/timing>。

### 1.3 帧号 → 数值：纯函数驱动

动画不是“播放”，而是**每帧重新求值**：

| 元素 | 源码 | 公式（局部帧 f，fps=30） | 帧 450（f=150） |
|---|---|---|---|
| 齿轮整体旋转 | `Act2.tsx:24` | `rotation = (f/fps)*24 = 0.8f °` | 120° |
| 单齿角度（静态数据） | `Act2.tsx:25` | `i*22.5°` | 不变 |
| 指针扫动 | `Act2.tsx:51-55` | `interpolate(f,[0,300],[-120,120], easeInOut(cubic), clamp)` | 0°（正上） |
| 说明块弹簧 | `Act2.tsx:101` | `spring(f, fps, {damping:200}, durationInFrames:24)` | ≈1 |
| 标题透明度 | `Act2.tsx:122` | `interpolate(f,[0,15],[0.45,1])` | 1 |
| 第二幕淡入 | `index.tsx:39-46` | `interpolate(f,[0,12],[0,1])` | 1 |
| 第一幕淡出 | `index.tsx:29-36` | `interpolate(f,[288,300],[1,0])` | —（第二幕时不可见） |

官方 `interpolate()` <https://www.remotion.dev/docs/interpolate>、`spring()` <https://www.remotion.dev/docs/spring>。

> 细节：指针的 `interpolate` 输入区间到 `fps*10 = 300`，但局部帧最大只有 299，所以整幕结束时停在约 119.6°，差 0.4° 到 120°。属于可忽略的实现细节，但能说明“帧号到数值”是逐帧求值、没有补间状态。

### 1.4 React → HTML/SVG → 浏览器合成

- React 组件 `Gear/Gauge/Caption/Act2` 只是函数，**运行期不存在**；存在的是它们输出的 DOM 节点。
- 第二幕整体是一张 `<svg width=1920 height=1080 viewBox="0 0 1920 1080">`（`Act2.tsx:129`），包在 `<AbsoluteFill>`（`Act2.tsx:128`）里。
- 浏览器把这些节点做布局/绘制/合成；`<g transform="rotate(...)">` 是 SVG 局部坐标系变换，子节点命中与 `getBoundingClientRect` 都会带上它。
- `<Player>` 用 CSS `transform: scale(s)` 把 1920×1080 缩放到容器（`node_modules/@remotion/player/dist/cjs/calculate-scale.js:6-27, 46-70`；`PlayerUI.js:370, 462`）。**这是组合坐标 ≠ 屏幕像素的原因**。官方 Sizing：<https://www.remotion.dev/docs/player/scaling>、`<Player>`：<https://www.remotion.dev/docs/player/player>

### 1.5 成片（与工作台无关的一条路）

正式出片是：headless Chrome 加载 bundle → 设定帧号 → 以合成尺寸截屏得到该帧图片 → ffmpeg 拼成视频。
- `renderFrames()` 逐帧出图（`imageFormat` 默认 jpeg，要透明用 png）<https://www.remotion.dev/docs/renderer/render-frames>
- `renderMedia()` = renderFrames + 编码，推荐 <https://www.remotion.dev/docs/renderer/render-media>
- `stitchFramesToVideo()` 图片序列 → 视频 <https://www.remotion.dev/docs/renderer/stitch-frames-to-video>

**【实锤】** 本工作台**不**调用渲染器：`src/`、`bin/` 中 grep 无 `renderMedia/renderStill/renderFrames`；`src/server/compositions.ts:1` 虽 import `getCompositions`，但文件头注释与 `src/ui/App.tsx:21-25` 明确说明运行时不用它，改从浏览器 `CompositionManager` 收割（`App.tsx:26-82`）。
所以审阅发生在 **Player 的实时 DOM** 上——这正是“可点选”的前提；如果看的是渲染后的 mp4，就只剩像素，没有元素。

---

## 2. 第二幕各元素的形状与动画驱动（逐项）

`Act2.tsx` 结构（行号为当前版本）：

```
Act2 (119)  <AbsoluteFill style={{backgroundColor:'#080604'}}> (128)
            <svg viewBox="0 0 1920 1080"> (129)
              <defs><pattern id="act2-grid">…<path fill="none" stroke="#1c1409" strokeWidth=1/> (131-134)
              <rect 全屏 fill="#080604"/>          (137)  ← 100% 面积，点选跳过
              <rect 全屏 fill="url(#act2-grid)"/>  (138)  ← 100% 面积，点选跳过
              <Gear/>   (141)
              <Gauge/>  (142)
              <g opacity={headingOpacity}> 标题 + 下划线 line (143-148)
              <Caption/> (150)
```

### 2.1 齿轮 `<Gear>`（`Act2.tsx:21-46`）

| 子元素 | 形状 | 填充/描边 | 动画驱动 |
|---|---|---|---|
| 外层 `<g data-review-id="act2-gear">` | 分组容器 | 无自身绘制 | `transform="rotate(0.8f 760 540)"`（24） |
| 齿轮本体 `<circle r=196>` | 实心圆盘 + 10px 外描边 | `fill=#1a1208`（近黑，**不是 none**）+ `stroke=#ff9a3c` | 随父 g 旋转 |
| 16 个 `<rect 44×40 rx=8>`（齿） | 圆角矩形，尖端在 r=224，内端 r=184 | `fill=#ff9a3c`，无描边 | 自身 `transform="rotate(22.5i 760 540)"`；整体再随父 g 旋转 |
| 内环 `<circle r=86>` | 实心圆 + 4px 描边 | `fill=#0e0a05` + `stroke=#ffd489` | 随父 g |
| 轮毂 `<circle r=26>` | 实心圆 | `fill=#ffd489` | 随父 g |

- **动画只有一处**：外层 `<g>` 的 rotate。16 个齿的角度是**静态数据**（`Array.from` 常量），不参与逐帧计算——这就是“数据 vs 动画”的分离：齿的位置是数据标记/常量，旋转是动画。
- 齿尖半径 224 > 外圈外缘 201（196 + 描边 10 的一半），所以齿确实露在外圈之外，点击齿尖**只会命中齿的 `<rect>`**，不会命中外圈圆。

### 2.2 表盘 `<Gauge>`（`Act2.tsx:48-96`）

| 子元素 | 形状 | 填充/描边 | 动画驱动 |
|---|---|---|---|
| 外圈 `<circle r=168 data-review-id="act2-gauge-rim">`（61-69） | **空心圆环**（只有 3px 宽的环带） | `fill="none"` + `stroke=#3a2a16 strokeWidth=3` | 无（静态） |
| 25 条 `<line>`（刻度，71-81） | 16px 短线，每 10° 一条，-120°…+120° | 仅 `stroke`（2px，30° 整倍数处 4px） | 静态，`transform="rotate(angle 1360 420)"` |
| 指针 `<g data-review-id="act2-needle">`（83-89） | 内含 `<rect 16×142 rx=8>` | `fill=#ff9a3c` | `transform="rotate(sweep 1360 420)"`，sweep 由 `interpolate` 驱动 |
| 中心轴 `<circle r=12>`（90） | 实心圆 | `fill=#ff9a3c` | 静态 |
| 文字 `<text>输出扭矩</text>`（91-93） | 文本 | `fill=#c9a063` | 静态 |

> `Act2.tsx:82-83` 注释：“指针用 rect 而不是 line：line 没有面积，命中判定会被跳过；rect 有稳定的包围盒”。**【推断】** 这句在**旧版**判定链下成立（旧版把所有纯描边元素判成“没画东西”，见 §4），修复后 `<line>` 已能通过 `paints()`；但竖直 `<line x1=x2>` 的 `getBoundingClientRect().width` 为 0，包围盒面积 0，会永远成为“最小元素”，高亮框退化成零宽——注释里“稳定包围盒”的说法对 `rect` 仍然成立。检查版本下这句注释已部分过时。

### 2.3 说明块 `<Caption>`（`Act2.tsx:98-117`）

`<g opacity={appear} transform="translate(0 (1-appear)*24)" data-review-id="act2-caption">`，内含底板 `<rect 580×168 rx=12>`（`fill=#150e06 stroke=#4a3418 strokeWidth=2`）与 3 行 `<text>`。
`appear` 由 `spring` 从 0 → 1，所以**开头约 0.8s 内该组 `opacity<0.05`，整块不可选**（见 §5.3）。

### 2.4 文字（`Act2.tsx:144-148, 91-93, 106-113`）

`<text>` 的 `fill` 决定可见性；文本命中走另一条路径（`Range.getClientRects` + 0.35em 词间隙容差），见 §3.3。

---

## 3. 从鼠标屏幕坐标到“工作台指纹”

### 3.1 命中层：为什么事件不会打到项目自己身上

`src/ui/Stage.tsx:231-240`：开启点选时，在 `stage__frame` 内叠一个 `<div class="hit-layer" data-vibe-chrome="true">`，`z-index:10`、`inset:0`、`background:transparent`（`styles.css:253-259`）。点击时 `e.preventDefault(); e.stopPropagation()`（`Stage.tsx:166-167`），项目自身的 onClick 不会触发。
`Stage.tsx:150-173` 的 `handleMove/handleClick` 把 `e.clientX/clientY` 交给 `pickAt`。

### 3.2 坐标：屏幕 → 组合坐标

- 舞台内容框 `stage__frame` 的矩形由 `getBoundingClientRect()` 取（`Stage.tsx:67-72`）；尺寸按宽高比 fit 容器，用浮点（`Stage.tsx:53-65`，`ResizeObserver`）。
- `rectToCompositionBox()`：先减 `stage.left/top`，再乘 `comp.width/stage.width`、`comp.height/stage.height`，逐项 `Math.round`（`src/shared/geometry.ts:76-85`）。
- 反向 `compositionToViewport()` 用于画高亮框（`geometry.ts:58-70`，`Stage.tsx:175-196`）。
- 因为 Player 的缩放是 CSS `transform: scale(s)`，`getBoundingClientRect` 已经包含缩放，所以上述换算与窗口大小无关（R4）。

### 3.3 判定链（`src/ui/fingerprint.ts:41-78`）

1. **在舞台内？** `containsPoint(stageRect)`，否则 `outside-stage`（42-44）。
2. **浏览器命中栈**：`document.elementsFromPoint(x,y)`，按 `!isOwnChrome && isInsideStage` 过滤（46-49）。`isOwnChrome` = `el.closest('[data-vibe-chrome="true"]')`（`Stage.tsx:145`），所以命中层、hover 框、选中框都被剔除。
3. **有效不透明度 ≥ 0.05**（52-55，阈值 `MIN_OPACITY`，38 行）。
4. **文本命中优先**：`findNearText` 用 `TreeWalker(SHOW_TEXT)` 扫舞台内文本节点，`Range.getClientRects()` 逐矩形比较，四周放 `0.35em`（`WORD_GAP_EM`，39 行）容差；命中后 `<tspan>` 归并到最近 `<text>`（`climbToTextRoot`，262-272）。目的：点字缝不穿透到背后元素（57-62，214-253）。
5. **只留“真的画了东西”的节点**：`paints()`（65-66，106-132）。
6. **剔除铺满画面**：包围盒面积 / 组合面积 `> 0.8` 跳过（69-70，`FILLS_FRAME_RATIO`，37 行；`fillsFrame`，201-206）。
7. **取包围盒最小**（不是栈顶），再 `climb()` 穿过纯 inline/contents 包装（73-76，275-285）。

### 3.4 指纹（`fingerprint.ts:80-91`）

```ts
{tagName, text, attributes{fill,stroke,src,href,class}, cssPath, bbox, sourceLocation, dataReviewId}
```

- `tagName`：小写标签名（`circle/rect/line/text/div/img…`）。
- `text`：规范化空白后的 `textContent`（非文本元素为 null，338-340）。
- `cssPath`：从舞台根到元素的 `tag:nth-child(n)` 路径（`geometry.ts:102-112`）。
- `bbox`：组合坐标包围盒（`geometry.ts:76-85`）。
- `sourceLocation`：**沿 React fiber 向上找最近的 `_remotionInternalStack`**，交 `Internals.parseOriginalSourceStack` 解析（`src/ui/source-location.ts:18-61`）。
- `dataReviewId`：自身或最近祖先的 `data-review-id`（351-359）。

### 3.5 源码定位的真实粒度（重要）

Remotion 只给**自己的时间轴组件**（`Sequence`/`AbsoluteFill`/`Track`/`Img`…）注入 `_remotionInternalStack`（`node_modules/remotion/dist/cjs/index.js:158-161`、`AbsoluteFill.js:71`、`enable-sequence-stack-traces.js:10-30`、`create-element-source-proxy.js:5-60`）。
普通 `<circle>/<rect>` **没有**这个 prop，所以从齿轮的圆一路向上，最近带 stack 的 fiber 是 `<AbsoluteFill>`：

**【实锤】** 缓存 bundle 里编译后的 `jsxDEV` 调用带 `fileName/lineNumber/columnNumber`（例如齿 `lineNumber: 31`），但 `_remotionInternalStack` 只挂在 AbsoluteFill 上。
因此 `sourceLocation` 给的是 **`src/Act2.tsx` 的 `<AbsoluteFill>` 行**，不是“第 29 行的 circle”。
`examples/review-animation/README.md:189` 写的 `src/Act2.tsx:120:4` 是旧版行号；当前 `AbsoluteFill` 在 `Act2.tsx:128`，即 **128:4**（旧版 120 → 新版 128，正好是表盘外圈由 1 行拆成 9 行、净增 8 行）。README 该处已过期。

> 推论：工作台给出的“源码位置”是**幕/序列级**锚点；要精确定位到某个齿/某条刻度，靠的是 `dataReviewId + cssPath + bbox` 三者组合，而不是 `sourceLocation`。

---

## 4. 「外圈和齿尖难选」——原因与机制（按证据分级）

### 4.1 外圈（表盘外圈，`fill="none"` 的 3px 环带）—— **实锤：曾被判定为“没画东西”**

修复前的编译产物中，`paints()` 使用以下判断：

```js
const fillOpacity  = Number(style.fillOpacity  || "1");
const hasFill      = fill !== "none" && fill !== "" && fillOpacity > 0;
const strokeWidth  = Number(style.strokeWidth  || "0");   // ← "3px" → NaN
const hasStroke    = stroke !== "none" && stroke !== "" && strokeWidth > 0;  // NaN > 0 === false
```

`getComputedStyle().strokeWidth` 返回**带单位的字符串**（`"3px"`），`Number("3px")` 是 `NaN`，`NaN > 0` 为 `false`。
于是所有**纯描边**节点（`fill="none"` 的圆环、刻度 `line`、`path`、标题下划线）`hasFill=false && hasStroke=false` → `paints()` 返回 false → 在第 5 步被全部剔除 → 最终 `no-element`（“此处没有可选元素”）。
这正好对应第二幕里：

- 表盘外圈 `circle fill="none" stroke=#3a2a16 strokeWidth=3`（`Act2.tsx:61-69`）
- 25 条刻度 `line`（71-81）
- 背景网格 `path fill="none" strokeWidth=1`（134）
- 标题下划线 `line`（147）

**当前版本已修复**：`fingerprint.ts:141-150` 改为 `hasPaintedFill/hasPaintedStroke` + `parseFloat`，源码注释 113-116 行直接写明这个坑（“`Number("3px")` 是 NaN…会让所有纯描边…被判成没画东西而无法点选”）。
修复后的构建产物包含 `hasPaintedStroke()`。示例中的 `Act2.tsx` 也为外圈添加了 `data-review-id="act2-gauge-rim"`，反馈可用该标记识别外圈。

> 如果用户说的“外圈”指**齿轮本体**（`circle r=196`，`fill=#1a1208` 非 none），那它旧版也能选中——因为 `fill` 不是 none。此时“难选”就不是上面的 NaN 问题，而是 §4.2 的粒度/包围盒问题。两种“外圈”都列在这里，供核对。

### 4.2 齿尖（16 个 `<rect>`）—— **推断：不是“点不中”，而是“选中的不是齿轮”**

齿是 `fill=#ff9a3c` 的实心 rect，**不受**上面的描边 bug 影响。它的机制是结构性的：

1. 齿尖在 r=224，露在外圈（外缘 r=201）之外，点击齿尖时命中栈里只有这个 `<rect>`（44×40，带自身 rotate）。
2. 判定链第 7 步取**包围盒最小**，于是选中的是**单个齿**，`tagName = "rect"`，不是齿轮的 `circle`，也不是 `<g>`。
3. `dataReviewId` 沿祖先找到 `<g data-review-id="act2-gear">`，所以**归属**仍然是 `act2-gear`（`fingerprint.ts:351-359`）；但指纹的 `tagName/cssPath/bbox` 都是“一个齿”。
4. 齿被 `rotate(22.5i)` 转过，`getBoundingClientRect()` 返回的是**轴对齐包围盒**（AABB），45° 时约 59×59 而不是 44×40；高亮框（`Stage.tsx:175-196`）画的是这个 AABB，看上去比齿“胖一圈/偏一点”。**（推断：未在浏览器实测）**
5. 同理，点齿与齿之间的暗色盘面会命中 `circle r=196`（因为它有 fill），点内环命中 `circle r=86`，点轮毂命中 `circle r=26`——**同一个 `act2-gear` 下有 3 个同心可点圆 + 16 个可点齿**，粒度比“一个齿轮”细得多。用户若期待“点哪儿都是齿轮”，就会觉得“选得不对/难选”。

另外两个可能叠加的因素（**推断**）：
- 舞台上 1920 宽被缩到约 1000 CSS px 时，齿尖可点区域约 44×40 × 0.52 ≈ 23×21 CSS px，加上 `rx=8` 的圆角，尖端有效区域更小。
- `elementsFromPoint` 通常**不返回 `<g>`**（`<g>` 无自身绘制区域），只返回最深的形状节点与 `<svg>`；所以“齿轮组”永远不会成为指纹主体，只能靠 `nearestReviewId` 体现。**（规范推断，未实测）**

### 4.3 为什么 E2E 没拦住描边回归 —— **实锤**

`test/fixtures/e2e/src/index.tsx` 里**没有任何 `fill="none"` 的 SVG 元素**（grep 结果为空）；`test/e2e/pick.test.ts:102` 只断言“有描边的 rect 的 `stroke` 属性被采集”。也就是说，夹具从未覆盖“纯描边元素可点”，旧判定链因此一路绿灯。

---

## 5. 概念辨析（题目点名的几组）

### 5.1 SVG DOM 节点 / React 组件 / 数据标记

| 层 | 第二幕里的例子 | 作用 | 工作台怎么用 |
|---|---|---|---|
| React 组件 | `Gear`、`Gauge`、`Caption`、`Act2`（`Act2.tsx:21/48/98/119`） | 生成 DOM 的工厂，运行期不存在实例 | 只能通过 `sourceLocation`（fiber 上的 stack）间接看到**最近的 Remotion 时间轴组件**，看不到 `Gear` 本身 |
| SVG DOM 节点 | `<g>`、`<circle>`、`<rect>`、`<line>`、`<text>`、`<path>`、`<pattern>` | 浏览器命中/绘制/包围盒的真实单位 | `tagName`、`cssPath`、`bbox`、`attributes` 都来自它 |
| 数据标记 | `data-review-id="act2-gear" / "act2-gauge-rim" / "act2-needle" / "act2-caption"` | 给“业务语义”贴名字，**不参与命中**，只被读取 | `nearestReviewId()` 向上找最近祖先；没有它也能选，只是 `dataReviewId=null` |

**关键**：`<g data-review-id="act2-gear">` 是**数据标记挂在 DOM 分组上**——它是“齿轮”这个语义的载体，但浏览器不会把 `<g>` 当命中目标；选中任意子节点后靠向上查找把语义补回来。

### 5.2 为什么填充和描边不同

- **几何**：`fill` 涂内部（对 `circle` 是整个圆盘），`stroke` 涂一条以边界为中心的带（宽 `strokeWidth`，内外各一半）。
- **命中**：SVG 默认 `pointer-events: visiblePainted`——填充区 + 描边带可命中，`fill:none` 的内部**不命中**。**（规范，推断）**
- **可见性判定**（`fingerprint.ts:141-150`）：`hasPaintedFill` 要求 `fill!=='none' && fill!=='' && fillOpacity>0`；`hasPaintedStroke` 要求 `stroke!=='none' && strokeWidth>0 && strokeOpacity>0`。任一为真即“画了东西”。
- **有效不透明度**（`effectiveOpacity`，177-199）：沿祖先链**只累乘 `opacity`**（唯一会把描边+填充+子元素整体合成的属性）；再对本元素取 `max(fillOpacity, strokeOpacity)`。所以：
  - 纯描边环（`fill:none`）不会因 `fill-opacity:0` 被误判透明；
  - 空心圆（`fill-opacity:0` + 可见描边）不会被当成实心。
- **历史 bug**：把带单位的 `strokeWidth` 当数字，是“填充能点、描边不能点”的根因（§4.1）。

### 5.3 空心圆内部、低透明度、遮挡

- **空心圆内部**：表盘外圈 `fill="none"` → 环内空白处 `elementsFromPoint` 只拿到全屏背景 rect → 背景面积 100% > 80% 被剔除 → 返回 `only-background`，界面提示“此处只有铺满画面的背景，请选择前景元素”（`App.tsx:217-221`）。对照：齿轮本体 `fill=#1a1208`（近黑但**不是 none**）→ 盘内任意点都能选中 `circle r=196`。这是“填充/描边”最直观的差别。
- **低透明度**：`effectiveOpacity < 0.05` 直接剔除（52-55）。具体到第二幕：
  - `Caption` 的 `spring` 从 0 起，开头约 0.8s 整块不可选（`Act2.tsx:101-104`）；
  - 第二幕 `FadeIn` 在局部帧 0-11 把整体 opacity 从 0 拉到 1（`index.tsx:39-46`），绝对帧 300-311 内第二幕几乎不可选；
  - 第一幕 `FadeOut` 在局部帧 288-299 淡到 0（`index.tsx:29-36`），绝对帧 588-599 不可选；
  - 标题 `headingOpacity` 从 0.45 起（`Act2.tsx:122`）——**0.45 ≥ 0.05，所以可点**，即使视觉上偏暗。
- **遮挡**：SVG 按文档顺序绘制，后画的在上。命中栈按上到下返回，但判定链**不取栈顶**，而是取“可用的最小包围盒”（73-75），所以被大块半透明覆盖层压住的小元素仍可选中；反之，如果上层元素的包围盒更小，就会“抢走”点击。工作台自身覆盖层（命中层、hover、selected）都带 `data-vibe-chrome`，先被剔除（46-48）。

### 5.4 CSS/SVG transform

- **SVG `transform` 属性**：齿轮 `<g rotate>`、齿 `<rect rotate>`、指针 `<g rotate>`、说明块 `<g translate>`、刻度 `<line rotate>`。它改变元素局部坐标系，命中测试与 `getBoundingClientRect` 都会应用。
- **CSS `transform` 属性**：Player 容器 `scale(s)`（`calculate-scale.js:46-70`）；HTML 元素的 `style.transform` 同理。
- 两者都会让 `getBoundingClientRect` 返回**变换后的 AABB**，因此：圆形 → 方形框；旋转 45° 的齿 → 约 59×59 而不是 44×40；`<line>`（竖直）→ 宽 0。
- 工作台不解析 transform 矩阵，只做“视口矩形 ÷ 舞台缩放”，所以**高亮框永远是轴对齐矩形**，不贴合旋转形状。

### 5.5 Canvas / 视频的可选粒度与限制

- 如果目标合成把内容画进 `<canvas>`，或使用 `<Video>/<OffthreadVideo>/<Img>`，DOM 里**只有一个节点**：
  - `paints()` 对 `img/video/canvas` 直接返回 true（`fingerprint.ts:109`），不看样式；
  - `text` 为 null（`isTextBearing`，329-335）；
  - `bbox` 是整块画布/视频；
  - `sourceLocation` 仍只能定位到最近的 Remotion 时间轴组件；
  - **没有任何子元素粒度**——画布内部画了什么，工作台完全不知道。
- 这就是“为什么这个工作台能用”：Remotion 的 DOM/SVG 渲染模式让每个图形都是可命中的节点。一旦内容进了 canvas 或视频，审阅粒度就退化到“整块矩形”。

---

## 6. 完整链路（一图流）

```
鼠标 (clientX, clientY)
  │  hit-layer (z=10, pointer-events:auto) 拦截，preventDefault/stopPropagation
  ▼
Stage.handleClick → pickAt(x, y, ctx)
  │  ctx = {stageRect, comp, stageRoot, isOwnChrome, locateSource}
  ▼
document.elementsFromPoint  ── 浏览器命中测试（CSS px，含 SVG/CSS transform，遵循 pointer-events）
  │  过滤：工作台 chrome、舞台外
  ▼
effectiveOpacity ≥ 0.05  ── 累乘祖先 opacity × 自身 max(fillOpacity, strokeOpacity)
  ▼
findNearText（Range.getClientRects + 0.35em）── 命中则 <tspan>→<text>
  ▼
paints() ── SVG: fill≠none&fillOpacity>0 或 stroke≠none&strokeWidth>0&strokeOpacity>0（parseFloat！）
  ▼
!fillsFrame（bbox 面积 / 合成面积 ≤ 0.8）
  ▼
min bbox（AABB）→ climb(纯 inline 包装)
  ▼
buildFingerprint
  ├ tagName / text / attributes(fill,stroke,src,href,class)
  ├ cssPath（tag:nth-child 路径，相对 stageRoot）
  ├ bbox（组合坐标，Math.round）
  ├ sourceLocation（fiber → _remotionInternalStack → parseOriginalSourceStack）
  └ dataReviewId（自身或最近祖先）
  ▼
App.setDraftFingerprint → 保存 POST /api/feedback → feedback.json / feedback.md + 时间轴刻度
```

---

## 7. 检查版本下仍然存在的边界（供接手方参考，不做修复）

1. `Act2.tsx:82-83` 关于“line 没有面积会被跳过”的注释已部分过时：修复后 `line` 能通过 `paints()`，但竖直 line 的 `bbox.width = 0`，会因“最小面积”被优先选中，高亮框退化。
2. `sourceLocation` 是幕级（`Act2.tsx:128`），`README.md:189` 的 `120:4` 已过期。
3. E2E 夹具无 `fill="none"` 元素，描边回归没有测试保护。
4. 齿轮下 19 个可点节点共享一个 `data-review-id`，指纹的 `tagName` 会随点击位置在 `circle`/`rect` 间跳变；若希望“整齿轮”唯一，需要额外的选择策略（例如按 `data-review-id` 归并），当前判定链没有这一步。
