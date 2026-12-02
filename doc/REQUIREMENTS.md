# vibe-review 需求规格

> 本文是**唯一的需求来源**。测试与实现都必须能追溯到这里的条目。
> 基线：v1.0（2026-11-30）
> v0.2.0 已确认的台账式意见管理需求见 [R6.6](#66-台账式意见管理r6-ledgerv020)。历史设计决策见 [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md)。

---

## 0. 产品定义

### 一句话

`vibe-review <项目目录>` 启动一个**本地审阅工作台**：在浏览器里逐帧查看一个 Remotion 项目的成片，点选画面上的元素，把评审意见精确钉到「帧 + 元素 + 源码位置」，输出成 Agent 可读的文件。

### 它解决什么问题

用 Remotion 写视频时，作者看完成片发现问题，只能对 Agent 说「第三幕那个圆圈偏左了」。Agent 需要猜：哪个圆圈？偏多少？哪一帧？猜测的代价是返工。

本工具把这句话变成结构化数据：帧号、元素指纹、CSS 路径、源码行列、组合坐标包围盒。Agent 拿到后能直接定位到代码里的那一行。

### 它是什么 / 不是什么

| 是 | 不是 |
|---|---|
| 审阅台 | 编辑器 |
| 给审阅者用 | 给作者改代码用 |
| 输出结构化意见文件 | 输出代码变更 |
| 读取被审项目 | 修改被审项目 |
| 与 Remotion Studio 互补 | 替代 Remotion Studio |

### 核心约束

1. **被审项目的源码永不被写入。** 唯一允许写入的位置是 `<项目>/review/`（受控输出目录）。
2. **只监听回环地址。** 绝不监听 `0.0.0.0`。
3. **不需要被审项目改代码。** 不要求项目引入 `Interactive`、`data-review-id` 或任何标记。

---

## 1. 启动与 CLI（R1）

### 1.1 基本行为

- 命令：`vibe-review <project-dir>`
- 解析项目目录，启动本地服务，stdout 打印 `http://127.0.0.1:<port>`
- 默认自动打开系统浏览器

### 1.2 参数

| 参数 | 行为 |
|---|---|
| `--port <n>` | 指定端口。**被占用时报错退出，不静默换端口** ⚠️见 Q1 |
| `--force` | 忽略 bundle 缓存，强制重新打包 |
| `--no-open` | 不自动打开浏览器 |
| `--help` | 打印用法，退出码 0 |
| `--review-dir <path>` | ⚠️ 建议新增，见 Q2 |
| `--force-reset` | ⚠️ 建议新增，见 Q3 |

### 1.3 校验与失败

| 条件 | 期望 |
|---|---|
| 目录不存在 | 退出码 ≠ 0，可读错误 |
| 缺 `package.json` | 退出码 ≠ 0，可读错误 |
| 找不到入口文件 | 退出码 ≠ 0，可读错误 |
| 无参数 | 退出码 ≠ 0，打印用法 |
| 未知参数 | 退出码 ≠ 0，指出未知参数 |
| 传入的是文件而非目录 | 退出码 ≠ 0，可读错误 |

### 1.4 入口发现

按顺序查找：`src/index.tsx`、`src/index.ts`、`src/index.jsx`、`src/index.js`。

⚠️ 见 Q4：Remotion 项目的入口也可能由 `remotion.config.ts` 或 npm script 指定。

### 1.5 监听地址

- 只绑定 `127.0.0.1`
- 必须能用「连接非回环地址被拒」反证，而不是只看日志
- ⚠️ 见 Q5：是否接受 `::1`

---

## 2. 渲染与播放（R2）

- 发现被审项目里的**全部** Composition，可切换
- 选中后在浏览器里渲染出来
- 播放、暂停、逐帧前后移动、点击时间轴跳转到任意帧
- 帧号显示、时间码显示（`mm:ss.ff`）
- 边界：第 0 帧点「上一帧」不越界；最后一帧点「下一帧」不越界

⚠️ 见 Q6：「全部 Composition」是否包含 Folder 内合成、参考合成；v1 只做 16:9 时非 16:9 的合成如何呈现。

---

## 3. 元素点选（R3，核心）

### 3.1 交互

- 有开关进入/退出「点选模式」
- 悬停高亮光标下的元素
- 点击产出一个**元素指纹**
- **选完保持点选模式**，可连续标注多个元素
- 关闭点选模式后，点击画面不产生指纹

### 3.2 元素指纹（字段名已冻结）

```ts
type ElementFingerprint = {
  tagName: string;                    // 'circle' | 'text' | 'img' | 'div' ...
  text: string | null;                // 规范化后的文本内容
  attributes: Record<string, string>; // 至少含 fill / stroke / src / class（存在时）
  cssPath: string;                    // 从舞台根到该元素的 nth-child 路径
  bbox: {x: number; y: number; width: number; height: number};  // 组合坐标
  sourceLocation: {file: string; line: number; column: number} | null;
  dataReviewId: string | null;        // 元素上的 data-review-id（若有）
};
```

> 字段名以本文为准。实现必须对齐，不得自行改名。

### 3.3 负向规则（不可选中）

| 规则 | 说明 |
|---|---|
| 覆盖层自身 | 点选模式叠加的透明命中层不可被选中 |
| 面积 > 画面 80% | 铺满全屏的背景/光晕应被跳过，落到更小的前景元素 |
| 完全透明 | `opacity ≈ 0` 的元素不可被选中 |
| 词间隙穿透 | 点标题两个词之间时，应选中该标题，而非背后的元素 |

⚠️ 见 Q7（80% 的语义与阈值）、Q8（透明的阈值）、Q9（`<tspan>` 的归属粒度）。

### 3.4 源码位置

- 取**最近的 `<Sequence>`** 的源码位置（文件、行、列）
- 取不到时为 `null`，且不得抛错

⚠️ 见 Q10：实现机制未定（source map / 构建期插桩）。

---

## 4. 坐标系（R4）

- **所有存盘坐标都是组合坐标**（如 2560×1440），与浏览器窗口大小无关
- 改变窗口尺寸后，同一条意见指向的画面位置不变
- 包围盒来源与取整规则见 Q11

---

## 5. 帧锚定（R5）

### 5.1 记录内容

一条意见记录**五值**（原文档写「四重」是笔误）：

```ts
{
  absoluteFrame: number;      // 全片绝对帧
  shotId: string;             // 镜头 ID，如 'S11'
  shotRelativeFrame: number;  // 镜头内相对帧
  actId: number | null;       // 幕 ID
  actRelativeFrame: number | null;  // 幕内相对帧
}
```

### 5.2 重算与提示

- 项目改动后，按新的镜头表重算相对帧
- 若绝对帧不再落在记录的镜头内，或该镜头已被删除 → **UI 必须显式提示「需人工复核」**
- **不得静默错位**到别的帧
- 原 `shotId` / 绝对帧必须保留展示，不被覆盖

⚠️ 见 Q12：重算基准（绝对帧 vs 相对帧）、Q13（幕的推导来源）。

---

## 6. 意见与持久化（R6）

### 6.1 数据模型（字段名已冻结）

```ts
type Note = {
  id: string;
  status: 'open' | 'fixed' | 'verified' | 'rejected';
  createdAt: string;          // ISO 8601
  updatedAt: string;
  compositionId: string;
  frameAnchor: {
    absoluteFrame: number;
    shotId: string;
    shotRelativeFrame: number;
    actId: number | null;
    actRelativeFrame: number | null;
  };
  fingerprint: ElementFingerprint | null;  // null = 整帧意见
  category: 'layout' | 'copy' | 'color' | 'motion' | 'timing' | 'other';
  text: string;
  severity: 'blocker' | 'normal' | 'nit';
  agentReply: string | null;
  verifiedAt: string | null;
};
```

### 6.2 操作

- 新增、编辑、删除、列表
- 持久化到 `<项目>/review/feedback.json`
- **每次写入同时重新生成 `<项目>/review/feedback.md`**（人读版）

### 6.3 feedback.md 要求

- 按镜头分组
- 每条含：源码位置、元素描述、CSS 路径、包围盒、意见原文
- 整帧意见（`fingerprint: null`）标注「整帧」，不渲染空的元素描述
- 文本含 `|` 或换行时不得破坏表格结构
- 同一输入渲染两次字节相同（幂等）

### 6.4 状态机

`open` → `fixed` → `verified` | `rejected`

⚠️ 见 Q14：`rejected` 能否从 `open` 来、能否回退、删除是否受状态限制。

### 6.5 健壮性

- 并发写入不损坏 JSON、不丢数据
- 写入必须原子（无半截文件）
- `review/` 不存在时自动创建
- 非法枚举值被拒绝，不落盘

⚠️ 见 Q3：读到旧版/不兼容的 `feedback.json` 时如何处理。

### 6.6 台账式意见管理（R6-LEDGER，v0.2.0）

本节定义下一版要求。6.1 至 6.5 保留为 v1 基线。本节的冻结、撤回和替代规则优先于 v1 的通用编辑与删除规则。

| 编号 | 场景 | 要求 |
| --- | --- | --- |
| R6-LEDGER-01 | 编辑同一条尚未完成的意见 | 沿用原意见 ID。可更正措辞、补充说明或调整同一问题的验收要求。意见交给 Agent 后，验收要求的修订须保留前后内容和时间。 |
| R6-LEDGER-02 | 修复、复核与冻结 | Agent 完成修改后沿用原 ID 标记为 `fixed`（已修复，待人工复核）。人工确认通过后进入 `verified`（已验证），冻结意见正文、验收要求和锚点，保留历史供查阅。 |
| R6-LEDGER-03 | 同一元素出现新问题或旧问题复发 | 每个独立问题使用新的意见 ID，即使指向同一元素也可分别处理。已验证的问题复发时，新意见关联原意见 ID。 |
| R6-LEDGER-04 | 同一问题修复前出现冲突意见 | 由审阅者显式确认后一条替代前一条。两条意见保留各自的 ID，旧意见标记为已替代，并可查到接替的意见。同一元素上可以同时成立的意见各自有效，创建时间和元素身份均不触发自动覆盖。 |
| R6-LEDGER-05 | 删除或撤回 | 尚未交接且误建的意见可永久删除。已交接的意见如需取消执行，标记为已撤回并保留其记录。已验证的冻结记录与已被替代的历史记录须可追溯。 |
| R6-LEDGER-06 | 待办与历史 | 审阅者可查看待修复、待复核及历史记录。Agent 待办和待办交接内容只包含仍有效且待修复的意见。已验证、已拒绝、已撤回、已替代的记录须保留可查询的状态，单独查看历史意见时须标明其状态。 |
| R6-LEDGER-07 | 持久化与兼容 | 台账状态、修订和关联关系随意见写入被审工程的 `review/feedback.json`，`feedback.md` 由 JSON 派生。显式替代须在一次原子提交中完成，失败时保留原状态。旧意见须可读取并保留原 ID、原状态及锚点。 |

交接如何被确认，以及撤回、替代和修订历史的字段形态，在实现设计中确定。

### 6.7 意见两态与定义级定位（v0.2.0 已实现）

[意见处理与元素定义定位](feedback-resolution-and-anchors.md#已确认决策)记录本版要求。6.6 中必须人工确认才能完成的日常流程已由 Agent 的按 ID 完成回执替代：

| 要求 | 说明 |
| --- | --- |
| 两态 | `open` = 未修正，`fixed` = 已修改；完成即移出待办，无强制人工确认，无单独待复核步骤。`verified` / `rejected` 保留为旧历史可读；`withdrawn` / `superseded` 维持终态。 |
| 完成回执 | `POST /api/feedback/:id/complete`：同一意见 ID；`expectedRevision` 必填（非负安全整数），`summary` 非空，`verification` 可选。不以交接或定位可用为前提；重复/并发后到 409；失败不改文件字节。 |
| 手动重开 | `POST /api/feedback/:id/reopen`：只做 `fixed → open`，要求 `expectedRevision`，保留回执与历史；旧终态仍冻结。 |
| 定位与状态分离 | 定位判定是读时计算，不写盘、不改状态；已修改与终态停用默认源码定位。 |
| 定义级定位 | 七态读时解析：`exact` / `moved` / `formatted` / `edited` / `ambiguous` / `unresolved` / `structure-unavailable` / `build-unavailable`；`edited` 用 `change` 区分「仅格式变化」与「定义内容已变化」。身份证据只有元素自身稳定标识与定义内容；局部上下文只作约束与消歧；`file:line` 只作快路径候选。 |
| 草稿隔离 | 选中既有/历史意见只选中记录，旧指纹、旧实例与旧帧不进入新建草稿；帧锚失效不自动跳到另一幕。 |
| 兼容 | 旧意见零迁移，原 ID、原状态、原锚点与文件字节不变；结构键缺失时降级为 `structure-unavailable`，不误判为源码已改。 |

定义级定位规则补充 R3.4；旧源码位置和意见历史继续可查。实现与验收依据见[实现设计](feedback-resolution-and-anchors-design.md)与[测试设计](feedback-resolution-and-anchors-test-design.md)。

---

## 7. 安全（R7）

| 要求 | 说明 |
|---|---|
| Host / Origin 校验 | 拒绝非回环来源（防 DNS rebinding、跨站写） |
| 路径穿越防护 | 拒绝 `../`、URL 编码、反斜杠、符号链接逃逸 |
| 源码不被写入 | 被审项目源码字节不变（用哈希反证） |

⚠️ 见 Q15：无 `Origin` 头的写请求如何处置。

---

## 8. v1 范围（R8）与 v0.3.0 范围扩展

| 做 | 不做 |
|---|---|
| 单画幅 16:9（v1 基线；v0.3.0 起解除，见 §8.1） | 多画幅（v1 范围外；v0.3.0 起支持任意画幅） |
| 文件交接 | MCP |
| 整帧意见 | 多人协作 / 账号 / 云端 |
| 本地单机 | 代码编辑 / 属性面板 / 时间轴剪辑 / 渲染导出 |

### 8.1 任意画幅支持（R9-ASPECT，v0.3.0 已实现）

| 编号 | 场景 | 要求 |
| --- | --- | --- |
| R9-ASPECT-01 | 解除 16:9 门禁 | 移除前端 `isSupportedAspect` 硬拦截、合成选项置灰与点选禁用，支持任意正有限宽高画幅（16:9、3:4、9:16、1:1、21:9、自定义尺寸）的切换、播放、元素点选、标注回显与意见保存。 |
| R9-ASPECT-02 | 非法尺寸防御 | 仅拦截 `width <= 0`、`height <= 0` 或非有限数的非法合成尺寸，防止缩放出现 `NaN`/`Infinity`。 |
| R9-ASPECT-03 | 极端画幅布局与点选精度 | 舞台容器设置 `min-width: 0; overflow: hidden;`，确保超宽画幅（如 21:9）或窄窗口不挤压右侧意见面板；文本点选词间隙容差按当前舞台缩放比校正，避免高缩放比下误命中远处文字。 |
| R9-ASPECT-04 | 默认合成与兼容 | 默认合成优先非 `Scene-` 开头的主合成，不再强绑定 `-16x9` 后缀；既有 `feedback.json`/`feedback.md` 零迁移，不同画幅按 `compositionId` 独立隔离。 |

### 8.2 左侧导航与分幕分镜直选（R10-NAV，v0.3.0 已实现）

不引入复杂底层解析机制，复用 Remotion `CompositionManager` 运行时目录与现有 `timeline.json` 数据：

| 编号 | 场景 | 要求 |
| --- | --- | --- |
| R10-NAV-01 | 左侧可折叠导航栏（双 Tab） | 参考 Remotion Studio 左栏，提供可折叠的左侧导航栏，包含「合成目录」与「分幕 / 分镜」双 Tab，并支持顶栏一键折叠/展开。 |
| R10-NAV-02 | 合成目录树 | 在「合成目录」Tab 展示 `<Folder>` 多级目录树与合成列表，支持关键词搜索过滤；每项显示紧凑画幅徽章（如 `16:9`、`3:4`、`9:16`），底部展示当前合成参数摘要（宽×高、画幅比、fps、时长）。 |
| R10-NAV-03 | 分幕 / 分镜大纲直选 | 在「分幕 / 分镜」Tab 按 `timeline.json` 的 `acts` 与 `shots` 渲染可折叠树形大纲，展示帧范围与意见数量角标，支持关键词搜索；点击任意幕或镜头立即跳至其起帧（`seekTo(start)`）并高亮当前位置。无 `timeline.json` 时明确提示并安全降级。 |
| R10-NAV-04 | 顶栏面包屑与播控跳幕/跳镜 | 顶栏展示当前合成名称、尺寸与画幅徽章及当前所在幕/镜头面包屑；播控栏新增「上一幕 / 下一幕」「上一镜 / 下一镜」快捷按钮。 |
| R10-NAV-05 | 底部双轨可点击时间轴 | 有 `timeline.json` 时升级为「分幕轨 + 分镜轨」双轨，点击任意分幕块或分镜头块直接跳至对应起帧；同时保留拖拽定位、意见刻度标记与播放头。无 `timeline.json` 时回退单轨拖拽，不报错。 |
| R10-NAV-06 | 可选显示名与镜头筛选 | `timeline.json` 的 `Act` 与 `Shot` 支持可选 `label?: string` 显示名（向后兼容旧 `timeline.json`，缺省回退 `第 {actId} 幕` / `{shotId}`）；右侧意见面板新增「仅看当前镜头」过滤勾选框（仅在当前帧命中镜头时生效）。 |

**v0.3.0 完成条件**：R9-ASPECT-01…04 与 R10-NAV-01…06 全部通过独立红测转绿与独立全量验收（`npm run typecheck`、`npm run build`、`TMPDIR="$HOME/tmp" npm test` 0 失败 0 跳过），不破坏 `v0.2.0` 既有台账与定义级定位契约，封板记录入档并在 `dev` 上完成唯一一次封板提交。

### 8.3 复用 Remotion 原生序列与播控能力（R11-REMOTION-NATIVE，v0.4.0 已实现）

保持轻量审阅壳子（元素点选、精确 JSX 锚定、台账与只读安全边界），放弃自建 `timeline.json` 主路径，直接复用 `remotion` 与 `@remotion/player` 原生运行时能力：

| 编号 | 场景 | 要求 |
| --- | --- | --- |
| R11-SEQ-01 | 原生序列树采集 | 通过 Remotion 原生 `SequenceManager`（`SequenceRegistrationContext` / `SequenceManagerProvider` / `useSequenceManagerSequences` 或 `@remotion/player` 内置观察机制）自动采集当前合成中注册的 `<Series>` / `<Series.Sequence>` / `<Sequence>` 树（含绝对起帧、时长、父子层级、`displayName`、`showInTimeline`），任意 Remotion 工程零配置即可使用。 |
| R11-SEQ-02 | 左侧大纲与顶栏面包屑切换为原生序列树 | 左侧「序列 / 分镜」Tab 直接展示 Remotion 原生多级序列树（含折叠/展开、帧范围、意见数量角标、关键词搜索、实时高亮、点击 `seekTo(absFrom)`）；顶栏面包屑展示当前帧命中的序列路径；播控栏「上一段 / 下一段」基于原生序列边界跳转。 |
| R11-SEQ-03 | 底部时间轴多轨原生序列块 | 底部时间轴直接按 Remotion 原生序列树渲染可点击序列条（支持点击跳至序列起帧），同时保留既有自由拖拽轨（`.timeline__track`）、意见刻度（`.timeline__mark`）与跨轨播放头；无 `<Sequence>` 的简单合成自动回退单轨。 |
| R11-SEQ-04 | 帧锚点与镜头过滤对接原生序列 | 新建意见时自动取当前帧命中的最内层可见 `<Sequence>` 标识与相对帧写入 `frameAnchor`（不在任何序列内时回退 `compositionId` + 绝对帧），兼容现有 `feedback.json` / `feedback.md` 契约；右侧「仅看当前镜头/序列」过滤对接原生序列。 |
| R11-SEQ-05 | `timeline.json` 平滑退役 | 移除工作台主路径对 `timeline.json` 的使用与「无 timeline.json」提示条；CLI 传入 `--timeline` 时平滑忽略（打印废弃提示而不异常退出），历史 `feedback.json` 零迁移保持可读。 |
| R11-PLAYER-01 | 倍速播放 | 接入 `@remotion/player` 原生 `playbackRate`，UI 提供倍速切换（`0.5x` / `1x` / `1.5x` / `2x`）。 |
| R11-PLAYER-02 | 循环与区间循环 | 接入 `@remotion/player` 原生 `loop`、`inFrame`、`outFrame`，UI 提供全局循环开关及「锁定当前序列区间循环」开关（支持清除区间回到全片）。 |
| R11-PLAYER-03 | 静音控制 | 接入 `@remotion/player` 原生静音控制（`muted` / `initiallyMuted` / `PlayerRef.mute/unmute`），UI 提供静音切换按钮。 |

**v0.4.0 完成条件**：R11-SEQ-01…05 与 R11-PLAYER-01…03 全部通过独立红测转绿与独立全量验收（`npm run typecheck`、`npm run build`、`TMPDIR="$HOME/tmp" npm test` 0 失败 0 跳过），不破坏既有元素点选、JSX 定位与意见台账核心契约，封板记录入档并在 `dev` 上完成唯一一次封板提交。

---

## 9. HTTP 契约（必须暴露）

| 端点 | 行为 |
|---|---|
| `GET /api/health` | 200，任意 body |
| `GET /api/meta` | `{projectName: string, projectDir: string, ...}` |
| `GET /api/feedback` | `{notes: Note[]}` |
| `POST /api/feedback` | 新建或更新，返回落盘后的 `Note` |
| `DELETE /api/feedback/:id` | 删除；不存在返回 404 |

⚠️ 见 Q16：`id` 由谁生成、客户端带未知 id 时的语义、并发更新策略。

---

## 10. 验收标准

1. `vibe-review <项目>` 一条命令启动，浏览器自动打开
2. 冷启动 ≤ 5 秒
3. **`git diff <项目>/src/` 为空**——被审项目源码一行不改
4. 点选元素稳定命中「最小可见元素」，不串到大容器
5. 意见落盘包含全部指纹字段与五值帧锚定
6. `feedback.md` 里的源码位置可被 Agent 直接打开定位
7. 修改某一幕时长后，其它幕的意见不失效；受影响的那条显式提示复核
8. 无 console error / pageerror
