# 原生序列与播控测试设计（R11-REMOTION-NATIVE，v0.4.0）

> 状态：**已按冻结系统设计落地（v0.4.0 步骤 2，2026-12-02）**。
> 契约依据：[系统设计](remotion-native-timeline-design.md)（§3–§10、§14.1 裁决 U1–U10）、
> [需求规格 §8.3](REQUIREMENTS.md#83-复用-remotion-原生序列与播控能力r11-remotion-nativev040-已确认待实现)、
> [发布流程 §2](release-process.md)、[测试复现指南](../test/README.md)。
> 本文只描述**测什么、在哪测、怎么判**；红测失败证据见
> [v0.4.0 红测留证](release-v0.4.0-tdd-evidence.md)。

---

## 0. 摘要

1. 需求覆盖：`R11-SEQ-01…05` + `R11-PLAYER-01…03` 共 8 条，全部有新增用例，且每条都能在**未改 `src/`** 的基线上真实失败。
2. 新增 6 个测试文件（3 单测 + 3 E2E），退役 5 个旧文件，演进 11 个旧文件，新增 1 套夹具、删除 2 份 `timeline.json`。
3. 窗口公式以系统设计 §3.5 的**浏览器实测表**为准（13/13 采样）；设计 §3.5 伪代码在 `trim` 上与实测表不一致（见 §6.1），测试只断言实测值。
4. 原生锚点采用 `shotId = "seq:" + 结构键`、`actId = null`（裁决 U3/U4），`feedback.json` 零迁移。
5. 夹具刻意**不用 `<AbsoluteFill>`**（`sequences`）；`aspect-nav` 保留它，因此涉及该夹具的断言按**显示名/键后缀**匹配，不硬编码父链。
6. 全部用例按 §10.5 的要求在**扫描完成**后断言，不依赖时序运气。

---

## 1. 覆盖矩阵

### 1.1 单元（`test/unit/`）

| 文件 | 用例 | 覆盖 |
| --- | --- | --- |
| `sequence-tree.test.ts`（新） | S-U01…S-U22 | §3.5 实测窗口表 13 组（含 1 帧、深层、分数帧、Series 两段）、合成截断、`localOf` 与 `getCurrentFrame` 同源、`visibleAt` 半开区间、结构键（转义/序号/稳定/200 上限）、隐藏节点压平、媒体不进链、`hitPath` 重叠取后开始者、`sortNodes` 逐级作用域、`ladder`、`groupByDepth`、组/段两级跳转、空目录 |
| `sequence-anchor.test.ts`（新） | S-U23…S-U26 | `seq:` 前缀与分流、`anchorFromSequence`（命中/哨兵/越界/超长）、六态判定（`exact`/`frame-outside-sequence`/`sequence-moved`/`sequence-missing`/`pending`/`catalog-unavailable`）、旧锚点只读、`actId` 混写读时不改写 |
| `sequence-nav.test.ts`（新） | S-U35…S-U38 | 组/段目标列表、边界（首末禁用、组内回本组、段内回本段、1 帧段独立）、空目录、同起点去重 |
| `validate.test.ts`（演进） | 保留 note/anchor/fingerprint 形状校验；新增 S-V01…S-V05 | §6.3 可离线判定口径：帧非负整数、`shotId` ≤ 200、`shotRelativeFrame ≤ absoluteFrame`、原生锚点 `actId`/`actRelativeFrame` 必须 null、旧锚点保留 act 语义 |
| `md.test.ts`（演进） | MD-01…MD-08 + 补充 + 回归 | `timelines` → `compositionFps`；分组直接用落盘 `shotId`；组序「合成注册顺序 → 首帧 → shotId」；fps 兜底链；旧锚点原样分组且不标需复核 |

### 1.2 集成（`test/integration/`）

| 文件 | 用例 | 覆盖 |
| --- | --- | --- |
| `api.test.ts`（演进） | HTTP-01/07 改口径；新增 S-I01…S-I07 | `/api/health` 只含 `{ok}`；`/api/meta` 无 4 个 timeline 键；原生锚点创建成功；`actId` 混写 → 400；旧锚点照常创建；相对帧越界 → 400；`shotId` 超长 → 400；合成级哨兵锚可创建；`timeline.json` 非法也不读不写 |
| `audit-regressions.test.ts`（演进） | AUDIT-A/D 保留；C 段重写为 AUDIT-C1…C5 | 旧锚点不校验镜头、原生锚点 `actId`/`actRelativeFrame` 必须 null、帧范围仍校验、合法原生锚点不被误伤 |
| `cli.test.ts`（演进） | R1-CLI-09、`--timeline` 用例改写 | `--help` 的 `--timeline` 行标注「已废弃」；`--timeline <不存在路径>` → 服务正常启动、退出码 0、stderr 恰好一次废弃提示、不读文件 |
| `composition-size.test.ts`（演进） | A-I04 改口径 | 合法画幅不误伤；响应不再回显 `timelines`/`timelineSource` |
| `helpers.ts`（演进） | — | 删除 `timeline` 选项；新增 `makeNativeAnchor` |
| `fixtures-selftest.test.ts`（演进） | 新增 1 例 | `sequences` 夹具齐全；`aspect-nav`/`aspect-invalid` 不再带 `timeline.json` |

### 1.3 E2E（`test/e2e/`）

| 文件 | 用例 | 覆盖 |
| --- | --- | --- |
| `sequence-tree.test.ts`（新） | S-E01…S-E19 | 扫描遮罩与跳过、完整树（含 1 帧/条件渲染/Series）、隐藏压平、层级、帧范围、显示名、点击跳转、实时高亮、搜索、面包屑路径、退役断言点、组/段跳转、零序列空态、原生锚点落盘、间隙哨兵、刷新后结构键稳定、折叠与意见角标、零 error |
| `player-controls.test.ts`（新） | P-E01…P-E12 | 倍速选项与生效、切倍速不改帧、全局循环、区间锁定/清除、1 帧拒绝、无命中禁用、跳到区间外 `data-stale`、静音默认值与切换、切合成保留倍速、零 error |
| `sequence-timeline.test.ts`（新） | T-E01…T-E07 | 三行多轨、块渲染与深度收敛、位置比例、点击跳转、pointerdown 不拖拽、整栈 ≤ 46px、播放头跨行、旧色带退役、零序列回退单轨 |
| `nav.test.ts`（大改） | N-E01…N-E32 | N-E01…N-E09 目录树保留；N-E10…N-E32 改为序列树口径（结构/帧范围/显示名/跳转/高亮/搜索/空态/面包屑/组段边界/多轨/回退/过滤/交集/禁用/重置/零 error） |
| `timeline.test.ts`（保留 + 增补） | 10 例保留；新增 3 例 | 自由拖拽/刻度/键盘语义不变；新增序列块点击、pointerdown 不拖拽、播放头跨行 |
| `aspect-invalid.test.ts`（演进） | 4 例保留 | 删除复制 `timeline.json` 的两行；非法尺寸兜底不变 |
| `example-review.test.ts`（演进） | 12 例 | 序列块替代旧色带；锚点断言改 `^seq:.*Act1-深海浮游#0$`；「时间轴副本变更」改为「序列结构变化（副本改名）」 |
| `example-act2-edges.test.ts`（演进） | 保留 | 删除 `timelineSource`；描边点选断言不变 |
| `jsx-anchor.test.ts`（演进） | 保留 | 删除 `timelineSource` 与改副本 `timeline.json` 分支；JSX 定位断言不变 |
| `ledger.test.ts`（演进） | 保留 | 删除 `timelineSource`；`.timeline__shot` 断言改序列块；锚点断言改 `seq:` 正则 |
| `notes.test.ts`（演进） | 4 例保留 + 新增 2 例 | 3 个「写/删/改 `timeline.json`」用例退役；新增「序列结构变化 → 原生锚点需复核 + 旧锚点不误判」「非法 `timeline.json` 不影响新建」 |
| `resolution-draft.test.ts`（演进） | D-01…D-06 | D-03 由「帧锚失效」改为「旧锚点零迁移可读、不判失效」 |
| `anchor-helpers.ts` / `nav-helpers.ts` / `helpers.ts`（演进） | — | 删除 `timeline.json` 写入与 `timeline-banner` 等待；改为等 `sequence-scan` 消失 |
| `nav-outline-invalid.test.ts`（退役） | — | 依赖「时间轴无效」状态，随 `timeline.json` 退役 |

---

## 2. 夹具约定

### 2.1 `test/fixtures/sequences/`（新增）

两个合成，源码 `src/index.tsx`：

| 合成 | 规格 | 用途 |
| --- | --- | --- |
| `Seq-Nested` | 1920×1080，30fps，480 帧 | 3 层嵌套 + `<Series>` + 隐藏 + 1 帧 + 条件渲染 + `playbackRate=2` + `trimBefore` |
| `Seq-Plain` | 1280×720，30fps，90 帧 | 零 `<Sequence>`，验证空态与回退单轨 |

绝对窗口（与 `sequence-helpers.ts` 的常量表一一对应）：

| 结构键 | 窗口 | 验证点 |
| --- | --- | --- |
| `Act1#0` | `[0,120)` | 顶层 |
| `Act1#0/Scene#0` | `[20,80)` | 第二层 |
| `Act1#0/Scene#0/Beat#0` | `[30,31)` | 1 帧序列 + 第三层 |
| `Fast#0` | `[130,180)` | `playbackRate=2`（父时钟 50） |
| `Trimmed#0` | `[190,250)` | `trimBefore=20` 不移动窗口 |
| `Hidden#0/HiddenChild#0` | `[265,285)` | 隐藏父被压平，子节点 `depth=0` |
| `Acts#0` | `[300,400)` | `<Series>` |
| `Acts#0/ShotA#0` | `[300,340)` | Series 第一段 |
| `Acts#0/ShotB#0` | `[340,400)` | Series 第二段 |
| `Conditional#0` | `[420,440)` | `f >= 420` 条件渲染 |

**刻意不用 `<AbsoluteFill>`**：它会注册成隐式序列（设计 F8/R2），混进大纲会让「序列行数量」断言失去区分力。可点选元素都带 `data-review-id`，坐标表见 `sequence-helpers.ts` 的 `AT`。

### 2.2 既有夹具

| 夹具 | 处置 | 说明 |
| --- | --- | --- |
| `aspect-nav` | 保留（删 `timeline.json`） | 6 个合法尺寸合成 + 两级 Folder；主合成含两个**平级** `Hero`/`Pic`。根是 `<AbsoluteFill>`，因此该夹具的断言按显示名/键后缀匹配 |
| `aspect-invalid` | 保留（删 `timeline.json`） | `Broken-0x0` + `Ok-16x9` |
| `e2e` | 保留 | 3 个平级 `<Sequence>`，覆盖「平级无嵌套」回退路径 |
| `mini` / `anchor-resolution` | 保留 | 无 `<Sequence>`，覆盖合成级锚点与旧锚点 |

---

## 3. 关键断言口径

### 3.1 扫描

- 遮罩 `[data-testid=sequence-scan]` 文案含「正在扫描序列」；结束后节点消失。
- 跳过后界面可用（播控/点选不禁用），大纲可渲染。
- 等待工具统一用「1.5s 出现窗口 + 消失等待」，避免基线（完全没有扫描节点）被拖成 30s 超时。

### 3.2 序列树

- 结构键断言用**精确匹配**（`sequences` 夹具没有隐式父链）。
- `aspect-nav`/示例工程的断言用**显示名或键后缀**（隐式 `<AbsoluteFill>` 父链不写死）。
- 帧范围一律闭区间 `absFrom–(absFrom+absDuration-1)`。
- 深度 `data-depth` 按**可见祖先**计算（隐藏父被压平后子节点为 0）。

### 3.3 导航

- 组 = 顶层序列起点（去重）；段 = 叶序列起点（去重）。
- 上一组/段：组内回本组起点，起点回上一组，首组禁用。
- 下一组/段：下一个起点，末组禁用。
- 同起点（`Hero`/`Pic` 都是 0）去重后只有一个目标，因此「下一组/下一段」禁用。

### 3.4 锚点

- 新建：`shotId = "seq:" + key`，`shotRelativeFrame = abs - absFrom`，`actId = actRelativeFrame = null`。
- 无命中：`shotId = compositionId`，`shotRelativeFrame = absoluteFrame`。
- 旧锚点：只读展示，不参与序列校验，不标需复核。
- 六态：只有 `error` 级（`frame-outside-sequence` / `sequence-missing`）允许 `needsReview`；`pending` 期间绝不判 error。

### 3.5 播控

- 倍速白名单 0.5/1/1.5/2，默认 1；切倍速不改帧、不改变播放状态。
- 区间锁定：`inFrame = absFrom`，`outFrame = min(absFrom+absDuration-1, duration-1)`；`absDuration < 2` 拒绝并提示。
- 锁定期间跳到区间外：保留锁 + `data-stale="true"`（裁决 U8）。
- 静音：默认 `aria-pressed=true`（裁决 U6），图标 🔇/🔊 同步。

### 3.6 排序与本地化

- 目录树排序按**逐级作用域**校验（根级 + 每个 folder 的直接子级），不是全局扁平序。
- 中文排序统一用 `Intl.Collator('zh-Hans-CN', {numeric: true})`。
- 不对 `disabled` 的 checkbox 调用 `uncheck()`（会等 30s 超时）；先断言 `isChecked() === false`。

---

## 4. 隔离与运行

```sh
mkdir -p "$HOME/tmp"
TMPDIR="$HOME/tmp" node --test "test/unit/sequence-tree.test.ts" "test/unit/sequence-anchor.test.ts" "test/unit/sequence-nav.test.ts"
TMPDIR="$HOME/tmp" node --test "test/integration/api.test.ts" "test/integration/audit-regressions.test.ts" "test/integration/cli.test.ts"
TMPDIR="$HOME/tmp" node --test "test/e2e/sequence-tree.test.ts" "test/e2e/player-controls.test.ts" "test/e2e/sequence-timeline.test.ts"
```

- 夹具复制到 `~/tmp/vr-<name>-<随机>`，review 目录 `mkdtemp` 唯一命名，服务 `port: 0`，浏览器 headless。
- 交互只用真实鼠标与键盘，不派发合成事件。
- 示例工程只读；改源码的用例一律先复制到 `~/tmp` 再改副本。

---

## 5. 需求 → 用例映射

| 需求 | 单测 | 集成 | E2E |
| --- | --- | --- | --- |
| R11-SEQ-01 | S-U01…S-U22 | — | S-E01…S-E04、S-E15 |
| R11-SEQ-02 | S-U35…S-U38 | — | S-E05…S-E13、N-E02、N-E10…N-E21 |
| R11-SEQ-03 | S-U19b、S-U20 | — | T-E01…T-E07、N-E22…N-E27、时间轴新增 3 例 |
| R11-SEQ-04 | S-U23…S-U26、S-V01…S-V05 | S-I01…S-I07、AUDIT-C1…C5 | S-E15、S-E16、N-E28…N-E31、notes 新增 2 例 |
| R11-SEQ-05 | MD-01…MD-08 | HTTP-01/07、R1 `--timeline`、A-I04、fixtures-selftest | S-E14、S-E17、T-E06、T-E07、N-E16、notes 新增 2 例 |
| R11-PLAYER-01 | — | — | P-E01…P-E03、P-E11 |
| R11-PLAYER-02 | — | — | P-E04…P-E09 |
| R11-PLAYER-03 | — | — | P-E10 |

---

## 6. 口径说明

### 6.1 窗口公式：以实测表为准

系统设计 §3.5 的伪代码写 `a = pA + (n.from - n.trim) / pr`，对**根级 trim 序列**会得出 `[0,90)`（`from=10, trim=20` 时 `a = -10` 被 `max(pA, a)` 拉回 0）；而 §3.5 的实测表与浏览器采样都是 `[10,110)`。两者矛盾时以实测表为准（§10.5 明确要求「必须包含 §3.5 的 8 组实测样例」）：

- 窗口起点只由 `from` 决定，`trim` 只平移**局部时钟**（F10）；
- 因此正确表达式是 `a = pA + n.from / pr`，`trim` 只影响 `localOf`。

测试 `S-U04`/`S-U05`/`S-U06` 直接锁定这一口径；实现若按伪代码写会红。

### 6.2 隐式 `<AbsoluteFill>` 序列

`<AbsoluteFill>` 会注册成 `displayName = '<AbsoluteFill>'` 的序列（F8/R2），并进入大纲。测试分两类处理：

- `sequences` 夹具不用它 → 精确键断言；
- `aspect-nav` / 示例工程用它 → 显示名/后缀断言，并在 N-E12 显式断言「隐式序列名保留」。

### 6.3 重叠序列

`aspect-nav` 的 `Hero` 与 `Pic` 完全重叠。设计 §3.7 规定「兄弟重叠取 `absFrom` 较大者」，同起点时没有「较大者」，因此测试只要求：

- 两个都高亮（`data-current="true"`）；
- 最内层标记**唯一**（`data-current-innermost` 只有一个）。

具体选谁由实现决定，不在测试里写死。

### 6.4 播控时序容差

倍速用例只验证「0.5x 明显慢于 1x、2x 明显快于 1x」，按比例给容差（0.8 / 1.2），不断言精确帧数——墙钟抖动与起播延迟不可控。

### 6.5 旧锚点与「需复核」

时间轴退役后，`S11`/`A1` 这类历史镜头名**必然**在序列树里找不到。若按「找不到就需复核」处理，会把全部历史意见误判成损坏。测试 `S-U26`、`MD-04b`、`notes` 新增用例、`resolution-draft` D-03 从四个层面锁定「旧锚点不误判」。
