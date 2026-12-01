# 意见两态、Agent 完成回执与定义级定位 · 实现设计

> 角色：实现设计（只出方案，不改产品代码、测试、被审示例或真实反馈，不运行构建与测试）。
> 状态：**已重启，待红测后派发实现**。原 §15 D1–D6 已由协调裁决收口（见 §15 与[已确认决策](feedback-resolution-and-anchors.md#协调裁决以本条为准解决实现设计-15-与测试设计-9-的未定项)）。本文是实现契约，不含代码。
> 依据：[已确认决策](feedback-resolution-and-anchors.md)、[需求规格 §6.6–6.7](REQUIREMENTS.md)、[台账实现设计](feedback-ledger-design.md)、[精确 JSX 标注](jsx-source-annotations-plan.md)、[架构](architecture.md)、[项目开发台账](work-log.md)、[README](../README.md)、[AGENTS](../AGENTS.md)。
> 技能说明：本机未安装 `writing-plans` 技能（已核对 `~/.claude/skills`、`~/.claude/plugins`、`~/.claude/plans`）。本文按该技能的等价纪律撰写：目标与非目标 → 已核实事实 → 架构与契约 → 分阶段计划 → 验收门槛 → 风险与裁决收口。

---

## 0. 摘要

1. **两态**：`open`（未修正）与 `fixed`（已修改）。Agent 按原意见 ID 提交完成回执，系统自动置 `fixed`，日常流程不再需要人工确认，也没有单独的待复核步骤；`verified` / `rejected` 保留为**旧历史可读**，`withdrawn` / `superseded` 维持台账终态。
2. **完成回执是独立意图端点** `POST /api/feedback/:id/complete`，`expectedRevision` **必填**。本轮不提供离线直写：Agent 通过**运行中工作台的本地 HTTP 端点**提交，文档给出可复现命令。
3. **手动重开是独立意图端点** `POST /api/feedback/:id/reopen`，只对 `fixed` 生效，要求 `expectedRevision`。`STATUS_TRANSITIONS` 与 `validateStatusTransition` **不新增 `fixed → open`**，重开与撤回、替代一样属于「专用意图」，不走普通 POST 状态流转。
4. **定位与处理状态解耦**：定位判定是读时计算，**不写盘、不改状态、不触发完成**。`fixed` 及终态意见停用默认源码定位，只读展示原锚点。
5. **定义身份分层**：`definitionId`（`file:line:col`）只是快路径候选键，**行号不是身份**，也不得覆盖可见重复与歧义。身份证据只有两类：**元素自身稳定身份**（`data-review-id` / React key）与**定义内容**（原始切片哈希 / 规范化内容键）。局部上下文（`contextKey`）只作约束与消歧，不能独自续认语义已改变的定义。解析结果分 `exact / moved / edited / ambiguous / unresolved / structure-unavailable / build-unavailable` 七态，其中 `edited` 再用 `change: 'format-only' | 'content-changed'` 区分「仅格式变化」与「真实内容变化」。
6. **实例与定义分开**：一处定义可生成多个实例（齿轮 16 齿）。候选计数只统计**定义**，绝不把实例数当成歧义；实例身份只认元素自身 `data-review-id` 与 React key（`cssPath` 与祖先共享 `data-review-id` 都不是身份，后者只作容器线索）。
7. **旧反馈零迁移**：所有既有锚点都没有内容键与上下文键，仍可用「键命中 + 原始切片哈希」做 `exact` / `moved`；结构层不可用时报 `structure-unavailable`，不误判为「源码已改」。
8. **示例 390 帧问题不并入本变更**：`example-review` / `jsx-anchor` / `example-act2-edges` / `ledger` 四个既有 E2E 硬编码 600 帧与「第二幕从 300 起」，与已改为 390 帧的示例不一致。本变更改用**独立夹具**验证，并把这一基线差异**单列**留证；不接手被叫停的动画验收任务、不改示例源码。

---

## 1. 目标与非目标

### 1.1 目标

| # | 目标 | 对应已确认决策 |
| --- | --- | --- |
| G1 | Agent 以原 ID + 起始版本提交完成回执，系统置 `fixed` 并留摘要与版本证据 | 决策 1 |
| G2 | 审阅者可手动把 `fixed` 重新打开为 `open`，历史留痕 | 决策 1 |
| G3 | 处理状态与定位有效性分别判定，定位变化不触发完成 | 决策 2 |
| G4 | 以定义而非行号定位；定义变化但身份可确认时注明变化，歧义时提示重新点选 | 决策 3 |
| G5 | 历史意见与新建草稿彻底分离，旧指纹与旧帧不进入草稿 | 决策 4 |
| G6 | 撤回、显式替代、删除门禁、交接、原子写入与回环安全边界全部保持不变 | 台账 R6-LEDGER |
| G7 | Agent 可在无离线写能力下，经运行中工作台的本地 HTTP 端点完成回执，并拿到可复现命令 | 协调裁决 |

### 1.2 非目标

- 不做源码编辑、不做属性面板、不做跨文件重构追踪、不做 Git 历史比对。
- 不新增持久化文件；`feedback.json` 仍是唯一真值，`feedback.md` 仍是派生投影。
- 不做运行期实例复核（不在解析时渲染合成去比对 DOM 实例）；本版实例只做「存储值 + 风险标注」。
- 不实现「显式重新定位」端点（仍为提案，见 [台账设计 §20](feedback-ledger-design.md)）。重新点选产生**新意见**，历史锚只读。
- 不迁移、不批量补写旧意见字段。
- 不改动 `examples/review-animation` 的源码与时间轴，不改动四个既有示例 E2E。
- **不新增 CLI 离线直写子命令**（协调裁决：本轮复用运行中工作台的本地 HTTP 端点，离线直写另议）。

---

## 2. 已核实事实

以下均来自当前 `dev` 工作区（含未提交改动）的只读核对。

| # | 事实 | 核对位置 |
| --- | --- | --- |
| F1 | 状态枚举 6 值，状态机 `open → fixed → verified \| rejected`，`withdrawn` / `superseded` 为终态且无出边 | `src/shared/types.ts:81`、`src/shared/validate.ts:93` |
| F2 | 没有 `fixed → open`，也没有任何完成回执端点；Agent 只能借普通 `POST` 改 `status` | `src/shared/validate.ts:93`、`src/server/index.ts:318` |
| F3 | 普通 `POST` 的 `expectedRevision` 是**可选**乐观并发；缺省即覆盖 | `src/server/api.ts:366`、`src/shared/validate.ts:483` |
| F4 | 台账字段由服务端生成，客户端提交即 400；读回保留未知顶层字段 | `src/shared/validate.ts:66`、`src/shared/validate.ts:696` |
| F5 | 写入是「持锁 → 读 → 改 → 同目录 tmp + fsync → rename → 投影 MD」，MD 失败不回滚 JSON | `src/server/feedback-store.ts:202`、`src/server/feedback-store.ts:141` |
| F6 | 写请求要求 `Origin` 与本次 `Host` 同源且为回环，请求体上限 1MB | `src/server/api.ts:83`、`src/server/api.ts:138` |
| F7 | 待办导出只有两处：`GET /api/feedback?view=todo` 与 `GET /api/feedback/handoff.md`，两者都只按 `status === 'open'` 过滤 | `src/server/index.ts:392`、`src/shared/ledger.ts:16` |
| F8 | 交接是单条显式动作，`handoff` 单调；删除门禁与撤回门禁都在 `src/shared/ledger.ts` | `src/server/ledger.ts:57`、`src/shared/ledger.ts:87` |
| F9 | 精确锚点存在 `fingerprint.jsxAnchor`，键为 `definitionId = file:line:col`，带原始切片 `sourceSha256` 与实例线索 | `src/shared/types.ts:31`、`src/shared/jsx-manifest.ts:111` |
| F10 | 读时复核 `classifyJsxAnchor` 只在**同一个键**上比哈希；键消失即 `unresolved`，行号漂移无法追踪 | `src/shared/jsx-manifest.ts:145` |
| F11 | manifest 只有 `version: 1` 与 `definitions`，**没有**结构指纹，也没有完整性摘要 | `src/shared/jsx-manifest.ts:28`、`src/server/jsx-manifest.ts:247` |
| F12 | manifest 由构建期只读 AST 扫描生成，与 bundle 同目录，`isCompleteBundle` 只判存在性 | `src/server/bundle.ts:61`、`src/server/bundle.ts:253` |
| F13 | 实例优先级为「元素自身 `data-review-id` > React key > cssPath」，祖先 id 只进 `fingerprint.dataReviewId`（`cssPath` 仅在创建时存储；新规则下不再作身份） | `src/ui/jsx-anchor.ts:59`、`src/ui/fingerprint.ts:366` |
| F14 | **选中历史意见会把它的指纹写进新建草稿**（决策 4 点名的问题） | `src/ui/App.tsx:247`、`src/ui/App.tsx:253` |
| F15 | 点击意见总是无条件跳到 `absoluteFrame`，不判断帧锚是否已失效 | `src/ui/NotesPanel.tsx:346`、`src/ui/App.tsx:253` |
| F16 | 示例已改为第一幕 90 帧、第二幕 300 帧、合计 390 帧，时间轴同步为 `A1 [0,90)` / `A2 [90,390)` | `examples/review-animation/src/index.tsx`、`examples/review-animation/timeline.json` |
| F17 | 四个既有 E2E 仍按 600 帧、`ACT1_END=300`、第二幕从 300 起算 | `test/e2e/example-review.test.ts:32`、`test/e2e/jsx-anchor.test.ts:37`、`test/e2e/example-act2-edges.test.ts:29`、`test/e2e/ledger.test.ts:22` |
| F18 | 测试夹具 `test/fixtures/e2e` 为 300 帧单合成，未受示例改动影响；夹具复制到 `~/tmp` 唯一目录 | `test/e2e/helpers.ts:21`、`test/support/fixtures.ts:70` |

**推论**

- 由 F2 + F3：完成回执必须**新增专用端点**并强制 `expectedRevision`，否则「拒绝以旧版本关闭」无法成立。
- 由 F10 + F11：跨行号追踪必须给 manifest 增加**位置无关**的内容键与局部上下文键；解析顺序为「快路径取候选（不单独判身份）→ 同字节 → 同规范化内容 → 仅自身稳定身份可续认」。
- 由 F14 + F15：决策 4 是**现有缺陷修复**，不是新功能；实现必须同时改选择与跳帧两条路径。
- 由 F16 + F17：任何依赖示例帧数的验证都必须换夹具或从元数据推导，不能沿用旧常量。

---

## 3. 术语与判定口径（唯一）

| 术语 | 定义 |
| --- | --- |
| **未修正** | `status === 'open'` |
| **已修改** | `status === 'fixed'`（Agent 回执写入；无需人工确认，直接移出待办） |
| **旧历史可读** | `verified` / `rejected`：不再承担日常必经复核，仅作为历史结论可查 |
| **终态** | `withdrawn` / `superseded`：维持台账终态，冻结 |
| **完成回执** | Agent 提交的 `{expectedRevision, summary, verification}`，服务端写入 `agentReceipt` 与 `history` |
| **起始版本** | Agent 开始处理时看到的 `revision`，由回执的 `expectedRevision` 声明并由服务端校验 |
| **手动重开** | 审阅者把 `fixed` 改回 `open` 的专用意图 |
| **定义** | 源码中一处 JSX 宿主元素（`rect` / `g` / `circle` / `text` / `div` …） |
| **实例** | 同一定义在运行期生成的一个具体 DOM/SVG 节点 |
| **稳定身份** | 与行号、列号、缩进无关的匹配依据：元素自身稳定标识（`data-review-id` / React key）或定义内容（原始切片哈希 / 规范化内容键）。局部上下文键只是约束，不是身份 |
| **原锚点** | `fingerprint.jsxAnchor` 与 `frameAnchor` 的落盘值，任何解析都不得改写 |
| **待修复交接导出** | `GET /api/feedback?view=todo` 与 `GET /api/feedback/handoff.md` |

---

## 4. 处理状态：两态、完成回执与手动重开

### 4.1 状态机增补（不修改通用状态机）

```
创建            open ──普通 POST（审阅者）──────────▶ fixed      ← 兼容保留
                     └─ POST /:id/complete（Agent）──▶ fixed      ← 新增，强制 expectedRevision
fixed ──POST /:id/reopen（审阅者）──▶ open                        ← 新增，专用意图
fixed ──普通 POST（审阅者）──▶ verified | rejected                ← 兼容保留，非日常必经
终态 ──任意──▶ 409
```

- **日常流程到 `fixed` 即结束**：没有强制的「待复核」步骤，也没有单独的人工确认。`fixed → verified | rejected` 仅作为旧工作流的兼容入口保留，日常 UI 不引导。

- `STATUS_TRANSITIONS`（`src/shared/validate.ts:93`）**保持原样**：`open: ['fixed']`，`fixed: ['verified','rejected']`。
- `complete` 与 `reopen` 和 `withdraw` / `supersede` 同类：**专用端点直接写状态**，不经 `validateStatusTransition`。这样既满足决策 1 的「手动重开」，又不把 `fixed → open` 暴露给普通 POST（[台账设计 §5](feedback-ledger-design.md) 的审定结论继续成立）。
- 审阅者仍可用普通 POST 把 `open` 改成 `fixed`（兼容手工场景）。该路径**不**要求 `expectedRevision`，其陈旧写入风险由审阅者自身承担；「拒绝旧版本关闭」的保证只覆盖 Agent 的 `complete` 端点。这一点在 §15 D3 记录为已裁决的兼容保留。

### 4.2 完成回执契约

**端点**：`POST /api/feedback/:id/complete`

```ts
type CompleteInput = {
  expectedRevision: number;      // 必填，非负安全整数（Number.isSafeInteger 且 >= 0）
  summary: string;               // 必填，非空（trim 后），≤ 4000 字符
  verification?: string | null;  // 可选，≤ 2000 字符，记录执行过的校验
};
```

**旧通用状态 API 兼容**：普通 `POST /api/feedback` 仍可把 `open` 改 `fixed`（审阅者手工路径），**不走 Agent 回执**。日常 UI 必须明确区分：`complete` 端点写 `agentReceipt` 与 `by:'agent'` 事件，普通 POST 不写这两样。两条路径的语义边界写进 UI 文案与文档。

**纯函数**（`src/server/ledger.ts`）：

```ts
completeNote(
  notes: readonly Note[],
  id: string,
  options: {expectedRevision: number; summary: string; verification: string | null; now: string},
): LedgerResult;
```

**判定顺序（固定，任一失败即原文件字节不变）**

1. `id` 不存在 → 404 `NOT_FOUND`。
2. `expectedRevision` 缺失 / 非整数 / 负数 / 超出安全整数 → **400**（不是 409：这是值域错误）。
3. `summary` 空或超长 → 400；`verification` 超长 → 400。
4. `note.revision !== expectedRevision` → 409 `REVISION_CONFLICT`，错误信息带「实际第 k 版；请重新读取意见后再提交」。**重复或并发完成时，后到的写入即在此返回 409**（先到者已把 `revision` 加一）。
5. `status !== 'open'` → 409 `NOT_OPEN`（含 `fixed`、`verified`、`superseded`、`withdrawn`）。
6. 通过：写入
   - `status = 'fixed'`、`updatedAt = now`、`revision = 旧 revision + 1`、`verifiedAt = null`；
   - `agentReply = summary`；若旧 `agentReply` 非空且不同，追加 `edited` 事件（`field: 'agentReply'`，带 `before` / `after`）；
   - `agentReceipt = {at: now, revision: 新 revision, fromRevision: expectedRevision, summary, verification}`；
   - `history += {kind: 'status', by: 'agent', from: 'open', to: 'fixed', note: summary}`；
   - **不动** `handoff`、`fingerprint`、`frameAnchor`、`createdAt`、`supersedes` / `supersededBy` / `recurrenceOf`。

> **完成不以交接或定位可用为前提**（协调裁决）。`handoff == null` 与定位失效（`ambiguous` / `unresolved` / `build-unavailable`）都**不阻止**完成；读取导出也不自动写入 `handoff`。原 §4.5 的 `NOT_HANDED_OFF` 门禁取消。

**为什么不新增事件类型**：`LedgerEventKind` 是枚举，新增值会让旧版本读到文件即按 Q3 报错（fail-loud）。复用 `kind: 'status'` + `by: 'agent'` 即可表达同一事实，旧版本仍能读取。

**为什么 `agentReceipt` 与 `agentReply` 并存**：`agentReply` 是既有展示字段（UI 与 MD 已在用），`agentReceipt` 是审计记录，携带 `fromRevision` ——「Agent 声称开始处理时的版本」是本次新增的核心证据，必须落盘。两者内容相同但职责不同。

### 4.3 手动重开契约

**端点**：`POST /api/feedback/:id/reopen`

```ts
type ReopenInput = {expectedRevision: number; reason?: string};
```

| 条件 | 结果 |
| --- | --- |
| `expectedRevision` 缺失 / 非整数 / 负数 → 400 | 值域错误 |
| `status !== 'fixed'` | 409 `NOT_FIXED`（`verified` / `rejected` 属于冻结，另给 409 `FROZEN` 文案） |
| `expectedRevision` 不等于当前 | 409 `REVISION_CONFLICT` |
| 通过 | `status = 'open'`、`updatedAt`、`revision + 1`、`history += {kind:'status', by:'reviewer', from:'fixed', to:'open', note: reason}` |

- **保留** `handoff`、`agentReply`、`agentReceipt`、锚点与所有关联字段。重开不是撤销完成事实，只是把意见放回待办。
- 重开后意见重新进入 `?view=todo` 与 `handoff.md`（§4.5）。
- 重开后锚点仍受「已交接锁定」约束：普通编辑不能改原帧与指纹（`wasHandedOff` 为真）。
- `verified` / `rejected` / `withdrawn` / `superseded` 不可重开：终态语义不变。

### 4.4 与既有台账语义的关系

| 语义 | 本变更后的行为 |
| --- | --- |
| 交接 | 不变。`complete` 不清除、不刷新 `handoff`；`handoff.md` 读取仍不记交接；完成与重开**都不以交接为前提** |
| 撤回 | 不变。`fixed` 仍可撤回（曾交接时）；撤回为终态，不可再完成或重开 |
| 显式替代 | 不变。替代要求双方 `open`；`fixed` 不能被替代，也不能作为接替方 |
| 删除门禁 | 不变。`fixed` 一律不可删；旧 `open` 仍按「交接状态未知」禁止删除 |
| 复发 | 不变。只接受新建时指向 `verified`；`fixed` 不是复发目标 |
| 冻结 | 不变。仅 `verified` 冻结；`complete` 不写 `frozen` |
| 修订历史 | 不变。已交接后的正文修订仍追加 `edited`；`complete` 额外追加 `status`（agent） |

### 4.5 待修复交接导出的成员判定

**成员只由 `status` 决定，与定位状态、交接状态、Agent 回执无关。**

| status | `?view=todo` | `handoff.md` | `?view=review` | `?view=history` |
| --- | --- | --- | --- | --- |
| `open` | ✓ | ✓ | ✗ | ✗ |
| `fixed` | ✗ | ✗ | ✓（可查看，非必经步骤） | ✗ |
| `verified` / `rejected` / `withdrawn` / `superseded` | ✗ | ✗ | ✗ | ✓ |

- **移出时机**：`complete` 成功的那一刻（同一原子提交内）即移出；`reopen` 成功即移回。
- 交接本身**不**移出：未完成的 `open` 仍留在待办与交接导出里。
- 定位失效、定义变化、歧义、构建不可用**都不移出**，也不改变状态（决策 2）。
- `fixed` 不在 Agent 导出里是刻意的：Agent 的待办只包含「仍需改代码」的意见。
- **`fixed` 没有强制的待复核环节**（协调裁决）：`?view=review` 只是可选的查看入口，日常流程在完成回执写入后即结束。`verified` / `rejected` 作为旧历史可读，不再是必经节点。

> **裁决**：`complete` **不要求** `handoff != null`（原 §4.5 的 `NOT_HANDED_OFF` 门禁取消）。理由：完成是 Agent 对「已按意见改完」的事实陈述，与是否走过交接通道无关；定位失效同样不阻止完成。`handoff.md` 可读到未交接的 `open` 意见，也能直接完成——「读到即可完成」。

---

## 5. 定义级定位

### 5.1 为什么行号不能当身份

`definitionId` 是 `file:line:col`，`sourceSha256` 是**该元素源码原始切片**的哈希。二者性质不同：

- 行号是**位置**：上方插入一行、格式化、移动组件都会变。用它做身份，可识别的元素会失去定位。
- 切片哈希是**内容**：元素源码字节不变则哈希不变，与位置无关。移动或整体缩进不改内容时仍可追踪；内容一改哈希就变，正好对应「定义已变化」。

因此：**键用于快路径，哈希用于身份，行号只用于显示。**

### 5.2 manifest v2

```ts
type JsxDefinition = {
  file: string;                 // 项目相对，正斜杠
  tagName: string;              // 小写宿主标签
  start: {line: number; column: number};  // 1-based
  end: {line: number; column: number};
  sourceSha256: string;         // 原始切片字节（不折叠空白）——已有
  contentKey: string;           // sha256(AST 规范化、语义字面量不变的切片)  ——新增
  contextKey: string;           // sha256(局部上下文指纹)    ——新增
  scopeKey: string;             // sha256(稳定来源范围证据)  ——新增，见 §5.2.1
};

type JsxManifest = {version: 2; definitions: Record<string, JsxDefinition>};
```

| 键 | 计算口径 | 稳定性 | 用途 |
| --- | --- | --- | --- |
| `definitionId` | `${file}:${line}:${column}`（不变） | 低（随行号漂移） | **仅快路径候选**；不得单独充当身份，也不得覆盖可见重复 |
| `sourceSha256` | 原始切片字节（不变） | 高（内容不变即不变） | 精确判定、`moved` 追踪 |
| `contentKey` | 切片经 **AST 规范化**、**保持语义字面量**后取 sha256（仅折叠格式空白，不改写属性值/文本字面量） | 高（格式化不影响，语义变化仍反映） | 证明「同一内容」：`moved`（字节相同）与「仅格式变化」（字节不同但规范化内容相同） |
| `contextKey` | **局部上下文指纹**：祖先宿主标签链 + 父元素规范化属性 + 兄弟元素规范化签名（标签 + 属性 + 文本）。**不含**该元素自身内容、不含兄弟序号、不含 `data-review-id` | 中（兄弟增删 / 父属性变化会变） | **只作约束与消歧**；不单独证明身份 |
| `scopeKey` | **稳定来源范围证据**：项目相对文件 + 命名组件/函数作用域 + 必要的祖先结构（见 §5.2.1）。**不含**行号、父元素展示属性、兄弟序号、无关兄弟签名 | 高（无关兄弟增删 / 父展示属性变化不影响） | 快路径正向条件、匿名作用域的安全降级判定 |

#### 5.2.1 稳定来源范围证据（`scopeKey`）

第二轮验收 §8.6 指出：把 `contextKey`（含父属性与兄弟签名）用作快路径的正向条件，会让「同一父元素下新增无关兄弟」或「父元素新增展示属性」把**一字节未改**的元素误报为「源码已变」。因此区分两个键：

| 键 | 包含 | 不包含 | 角色 |
| --- | --- | --- | --- |
| `contextKey`（消歧用） | 祖先标签链、父属性、兄弟签名 | 自身内容、兄弟序号、`data-review-id` | **只作约束与消歧**（第 2、3 步） |
| `scopeKey`（范围证据） | 项目相对文件、命名组件/函数作用域、必要的祖先结构（可含稳定 `key` / `data-review-id`） | 行号、父元素**展示属性**、兄弟序号、无关兄弟的增删 | 快路径正向条件与安全降级判定 |

**展示属性**指与定位无关、由样式或可访问性引入的属性（如纯展示 `className`、`role`、`aria-*`、`style` 中与布局无关的部分）；判定清单在实现中固定，不得按用例临时调整。**匿名作用域**（无命名组件、无稳定祖先）没有可用 `scopeKey`，走 §5.3 第 1 步的安全降级。

**候选摘要**：新建锚点时在锚点里记录「可比范围（同 `scopeKey`）内同标签同字节候选数」。该记录用于读时区分「原范围内仍唯一」与「原范围内本就有重复」，也用于红测与验收的可核对性；它是**创建时快照**，读时不回写。

**`contentKey` 的规范化口径**（协调裁决）：只做 AST 层的格式规范化——折叠连续空白、忽略缩进与换行、保持属性顺序按 AST 语义、**不改写任何字符串/数值字面量**。这样「只改格式」与「改语义」被清晰区分：前者 `contentKey` 不变，后者变化。

**证据分层（协调裁决）**：定位身份的证据只有两类，强弱不同。

| 证据 | 能证明什么 | 不能证明什么 |
| --- | --- | --- |
| **元素自身稳定身份**（`data-review-id` / React `key`） | 定义身份；内容变了仍可续认，判 `edited`（真实内容变化） | 实例是否仍存在（本版不复核实例） |
| **定义内容**（`sourceSha256` / `contentKey`） | 内容未变即身份未变：`moved`（字节相同）、`edited` 的「仅格式变化」 | 内容变了就无法证明「还是同一个」 |
| **局部上下文**（`contextKey`） | 缩小候选、消歧 | **不能**续认语义已改变的定义；不能替代上面两类 |

因此：**没有可信且唯一的元素自身稳定身份时，只能用「原始或规范化定义内容 + 说明充分的作用域」共同证明移动或格式变化；局部上下文只作约束和消歧。** 语义已改变（内容不同）的定义，只有元素自身稳定身份能续认。

**`contextKey` 为什么不是「祖先标签链」**：纯标签链太弱，连消歧都不足。但把它增强为父属性 + 兄弟签名也**只增强约束力，不改变证据等级**——它永远不能独自把「内容已改变」的候选续认成 `edited`。

- **不含该元素自身内容**：否则上下文与被判定的定义内容相关，会形成循环证据。
- **不含兄弟序号**：序号在插入兄弟时整体位移，正是要避免的脆弱性。
- **退化为纯标签链时**：仍可用于消歧，但约束力更弱；不足以为任何升级提供依据。

**版本处理**：`readManifest` 接受 `version: 1` 与 `2`。v1 视为「无内容键与上下文键」——解析只走 §5.3 的第 1、2 层，其余层报 `structure-unavailable`。这样旧缓存不会让整个工作台降级为不可用，也不会把「没有结构信息」误报成「源码已改」。

**畸形 manifest 一律按不可用处理**（2026-12-01 验收后裁决）：根不是对象、`version` 不是 `1` 或 `2`、`definitions` 缺失或不是对象，服务端 `readManifest` 都返回 `null`，由解析层报 `build-unavailable`；不抛错、不把半成品当可用。v1 与 v2 都必须走同一条安全读取路径，不得只放行其中一个。

### 5.3 解析算法（有序，纯函数）

输入：存储的 `JsxAnchor`（可能没有 `contentKey` / `contextKey`）+ 当前 manifest（可能为 `null`）。

```
0. manifest 为 null / 版本不支持 / definitions 非对象
     → build-unavailable

1. 快路径（仅候选，不作身份证明）
   def = manifest.definitions[anchor.definitionId]
   若 def 存在 && def.tagName === anchor.tagName && def.sourceSha256 === anchor.sourceSha256
     且满足「唯一性」之一：
       (a) 当前 manifest 中满足 (tagName, sourceSha256) 的定义**只有 def 一个**，
           且 def.scopeKey === anchor.scopeKey（或旧锚无 scopeKey 时按 §5.3.1 兼容规则），
           且 anchor.sameScopeCandidates <= 1（创建时原范围内就唯一；见 §5.3.1）；或
       (b) anchor 带有元素自身稳定身份（data-review-id / react-key），且 def 未被其否定，
           且该稳定标识在**全 manifest**（不分标签）内只出现一次
     → exact
   否则（存在其它同标签同字节定义，或同名稳定标识跨标签重复，或作用域不可比，且无自身稳定身份）
     → 不判 exact，继续第 2 步（快路径不得覆盖可见重复与歧义）

   ★ 快路径只用 scopeKey 判范围，**不得**用 contextKey：无关兄弟增删、父元素展示属性变化
     不改变 scopeKey，因此不判「源码已变」；原同构目标被删后余项占回同键的情形，
     由锚点记录的候选摘要（创建时同范围内同字节候选数 > 1）识别，见 §5.3.1。

2. 内容层：同字节
   candidates = 所有满足 sourceSha256 === anchor.sourceSha256 && tagName === anchor.tagName 的定义
   1 个  → 若该候选与 anchor 的 scopeKey 可比（同文件且同稳定作用域）→ moved；
           否则 → unresolved（全局唯一但跨组件/跨文件不可比，不得续认）
   >1 个 → 用 scope 消歧（见「scope 用法」）
             恰好剩 1 个 → moved（内容 + 作用域共同证明）
             否则 → ambiguous
   0 个  → 继续

3. 规范化内容层：仅格式变化
   若 anchor.contentKey 存在：
     candidates = 所有满足 contentKey === anchor.contentKey && tagName === anchor.tagName 的定义
     1 个  → 若该候选与 anchor 的 scopeKey 可比（同文件且同稳定作用域）→ edited（**仅格式变化**：规范化内容相同、原始字节不同；
              文案须写明「仅格式/空白变化，内容未变」）；否则 → unresolved
     >1 个 → 用 scope 消歧：恰好剩 1 个 → edited（仅格式变化）；否则 ambiguous
     0 个  → 继续

4. 内容已变化层：只有元素自身稳定身份能续认
   ★ 本层**禁止**用 contextKey 续认；contextKey 只可约束/消歧，不可作为证据
   4a. 若 anchor 有元素自身稳定身份（自身 data-review-id 或 React key）：
         ownCandidates = 当前 manifest 中「自身稳定标识 === anchor 的稳定标识」的定义
                         **不按标签过滤**
         1 个  → edited（**真实内容变化**：内容已改、但元素自身稳定身份唯一确认仍是原定义；
                          文案须写明「定义内容已变化」，不得写成「仅格式变化」）
         >1 个 → ambiguous（自身稳定身份重复，**跨标签同名也算**）
         0 个  → 继续
         ★ 裸 React key（无 data-review-id）不进入本层：只能在已知定义且作用域可确认时作实例线索，
           不能单独证明跨定义身份或内容变化；此时按 4b 处理。
   4b. 无自身稳定身份（或 4a 无候选）：
         scopeCandidates = 所有满足 contextKey === anchor.contextKey && tagName === anchor.tagName 的定义
         scopeCandidates 恰好 1 个 → unresolved（「定义内容已变化，且无元素自身稳定身份，
                                                无法确认仍是原定义」；禁用跳转）
         >1 个 → ambiguous（候选定义内容不同而上下文相同，须禁用跳转）
         0 个 / contextKey 缺失 → 继续

5. 若 anchor 没有任何结构键（contentKey / contextKey 都缺失，即旧锚点）
     → structure-unavailable（旧意见无跨行号证据，提示重新点选）

6. → unresolved（有结构键但无任何候选：定义已删除）

### 5.3.1 候选摘要与旧锚兼容

**新建锚点**在写入时记录两项创建时快照，供读时判定使用，读时不回写：

| 字段 | 内容 | 用途 |
| --- | --- | --- |
| `scopeKey` | 稳定来源范围证据（§5.2.1） | 快路径范围判定 |
| `sameScopeCandidates` | 创建时同 `scopeKey` 内、同标签同字节的候选数 | 识别「原同构目标」与「余项占位」 |

**同构剩余项不续认**：若 `sameScopeCandidates > 1`（创建时就是多个同构实例之一），即使读时同键同字节且范围内只剩一个，也**不得**判 `exact` / `moved`；判 `unresolved`（或 `ambiguous`）并禁用动作。这条正是「删到只剩一个、余项回到同一旧位置」的防线。

**旧锚（无 `scopeKey` / 无 `sameScopeCandidates`）的兼容**：

- 不补写、不回写文件字节，不因此无条件放松防误定位。
- **仅历史兼容的精准命中**：同时满足「同键 + 同字节 + 全 manifest 同标签同字节唯一 + 同文件」时，只作**信息展示**（「该定义在当前构建可定位」），**不提供**跳转与复制；任一不满足即降级为不可用。
- 旧锚无 `sameScopeCandidates` 时不得推断「原范围内唯一」，因此不进入快路径 `exact`；需要升级为可跳转，只能由用户重新点选生成新锚点。
```

**scope 用法（约束与消歧，不是证据）**：第 2、3 步的多候选可以用 `contextKey` 收窄；收窄到 1 个即「内容证据 + 说明充分的作用域」共同证明移动 / 格式变化。收窄不到 1 个一律 `ambiguous`。第 4 步**禁止**用同一手段升级——上下文相同而内容不同，恰恰是「原元素被替换为同标签、同上下文的新元素」的形态。

**跨组件 / 跨文件的唯一同内容候选不得单独续认**（2026-12-01 验收后裁决）：第 2 步在候选唯一时也必须同时满足「说明充分的作用域」——至少同文件，且父属性与兄弟签名可比。只有「全 manifest 范围内唯一同字节」而作用域不可比（不同文件、不同组件、父属性不可比）时，归 `unresolved`，不得判 `moved` 并跳转。

**第 4b 步为什么即使唯一候选也不判 `edited`**（协调裁决 + 富上下文反例）：

| 反例 | 场景 | 若误判 `edited` 的后果 |
| --- | --- | --- |
| 富上下文删除 / 替换 | 原 `<rect fill="red" x="10"/>` 被删；同一 `<g transform=…>`、同一兄弟签名下新增 `<rect fill="blue" x="10"/>`。父属性、兄弟签名、祖先链、标签全部相同 | 唯一候选被当成「编辑后的原定义」，跳到一个**新元素**上 |
| 富上下文替换（同结构） | 原元素被替换为同标签、同属性集但不同取值的元素，父与兄弟未变 | 同上；上下文越富越像，越容易误认 |
| 删除目标但同类仍有剩余 | 原 `<rect>` 被删，兄弟 `<rect>` 仍在同一祖先下 | 同上 |
| 重复 `id` | 两个宿主元素带相同 `data-review-id`，**不论标签是否相同** | 自身身份也不唯一 |
| 退化上下文 | 父无属性、无兄弟，`contextKey` 只剩标签链 | 与「删除后同位置出现新元素」不可区分 |

结论：`edited` 只在**元素自身稳定身份可确认**，或**规范化内容相同（仅格式变化）且候选唯一**时成立。语义已改变的定义，缺少自身稳定身份时一律不可续认——归 `unresolved` 或 `ambiguous`，并禁用跳转。

**`file:line` 快路径的边界**：`definitionId` 是位置，不是身份。它只用于取候选；当 manifest 中存在其它同标签同字节定义时，单凭键命中不得判 `exact`，必须回到内容层消歧（第 1 步 (a)/(b)）。

**快路径与作用域的边界（第二轮裁决 J，统一 L-22）**：

| 情形 | 快路径 | 结果 |
| --- | --- | --- |
| 同键、同字节、`scopeKey` 相同、原范围内唯一（`sameScopeCandidates === 1`） | 可用 | `exact`；无关兄弟增删 / 父展示属性变化不影响 |
| 同键、同字节，但原范围内本就有多个同构候选（`sameScopeCandidates > 1`） | 不可用 | `unresolved` / `ambiguous`，禁用动作（余项占位不续认） |
| 同键、同字节，但存在同标签同字节的其它定义 | 不可用 | 回内容层消歧；原有歧义未消除即禁用动作 |
| 同名稳定标识跨标签重复 | 不可用 | `ambiguous`，禁用动作 |
| 允许的信息展示 | — | 必须附可核对的作用域证据；无证据不展示为当前定位 |

**状态语义与呈现**

`edited` 是同一枚举值，但必须用 `change` 判别子区分两种文案——二者对审阅者的含义完全不同，不得混用一句「定义已变化」。

| status | `change` 判别子 | 含义 | 当前文件与行号 | 跳转 |
| --- | --- | --- | --- | --- |
| `exact` | — | 同键同哈希，且候选唯一 | 显示（等于原位置） | 允许 |
| `moved` | — | 内容字节未变，位置变化 | 显示新位置，注明「行号已变化，内容未变」 | 允许 |
| `edited` | `format-only` | **仅格式 / 空白变化**：规范化内容相同、原始字节不同 | 显示新位置，注明「仅格式变化，内容未变」 | 允许 |
| `edited` | `content-changed` | **真实内容变化**：元素自身稳定身份唯一确认，内容已改 | 显示新位置，注明「定义内容已变化」 | 允许（决策 3） |
| `ambiguous` | — | 多个候选无法唯一确认（含「内容不同而上下文相同」） | 不显示当前行号 | **禁用**，提示重新点选 |
| `unresolved` | — | 无候选，或内容已变但缺自身稳定身份 | 不显示 | **禁用**，提示「源码定位已失效，相关代码可能已修改」 |
| `structure-unavailable` | — | 旧锚点无内容证据，无法跨行号追踪 | 不显示 | **禁用**，提示「该意见创建于定义指纹上线前，无法跨行号追踪；请重新点选」 |
| `build-unavailable` | — | manifest 缺失 / 损坏 / 版本不支持 | 不显示 | **禁用**，提示「当前构建缺少源码定义表，定位暂不可用」 |

**格式变化与真实内容变化必须分开呈现**：

- `format-only` 只说明「排版动了」，不得暗示代码语义被修改，也不得触发任何「需复核内容」的提示。
- `content-changed` 说明语义已改，但只有元素自身稳定身份确认时才出现。
- 两者都**不**改变处理状态（决策 2）。

**格式或行移不判失效**：仅格式变化（`contentKey` 不变）与纯行号移动（`sourceSha256` 不变）分别走第 3 步与第 2 步，**不**判为失效，**也不**标作内容修改。

**关键约束**

- 解析结果**只在内存与响应里**，绝不写回 `feedback.json`。
- `edited` 允许跳转，但**不**自动跳；由用户显式点击「查看当前定义」。
- `ambiguous` / `unresolved` / `structure-unavailable` / `build-unavailable` 一律禁用旧位置跳转（决策 2）。
- `moved` / `edited` 只影响显示，不影响处理状态（决策 2）。
- **manifest 缺失时显示「暂不可用」**，可保留原位置为历史，**禁止**当成当前位置（`build-unavailable` 行）。

### 5.4 实例、共享祖先 id 与歧义

**定义与实例分开计数**。一处定义（如齿轮的 `<rect>`）生成 16 个实例，这**不是** 16 个候选定义；§5.3 的候选计数只遍历 manifest 的定义表。

**实例证据不足时的展示与动作**（2026-12-01 验收后裁决）：只有 `cssPath`、或根本没有实例证据时，**可信定义可以作为信息展示**（可写「当前构建可定位该定义」），但必须同时显示「实例按创建时记录，未在当前构建复核」与「需重新点选」；**禁用**「复制当前源码位置」与源码跳转，**不得点亮任何其它实例**。定义可定位不等于实例可定位——这条不因定义状态是 `exact` 而放宽。

| 线索 | 来源 | 稳定性 | 角色 |
| --- | --- | --- | --- |
| 元素自身 `data-review-id` | DOM | 高（需被审工程显式提供） | 实例身份，`instanceRisk = 'none'`；**同名出现在不同标签上也判重复** |
| React `key`（`data-vibe-key`） | 构建期 shim | 中（数组重排会变） | 实例线索，`instanceRisk = 'reorder'`；**仅在已知定义且作用域可确认时使用**，不单独证明跨定义身份或内容变化 |
| `cssPath` | DOM 路径 | 低（兄弟增删会变） | **只作存储线索，不参与身份判定**（协调裁决禁止用 `cssPath` 定义身份）；仅作诊断展示 |
| 祖先 `data-review-id` | DOM | — | **只作所属容器线索**，进 `fingerprint.dataReviewId`，不进 `instance` |

- **共享祖先 id 不得冒充定义身份，也不得冒充实例身份**。齿轮 `<g data-review-id="act2-gear">` 下 16 个齿若用祖先 id 当实例，会塌缩成同一条（[精确 JSX 标注 §4.3](jsx-source-annotations-plan.md) 已裁定）。
- **`cssPath` 与旧行号都不是身份**（协调裁决）：二者只用于显示或诊断。实例身份只认元素自身 `data-review-id` 与 React `key`；两者都缺即视为「无法确认实例」。
- **定义可定位 ≠ 实例可定位**（协调裁决）：§5.3 只能确认「定义在哪」，不能确认「第 7 个齿还是第 7 个齿」。若实例线索无法唯一确认，**不得点亮别的实例，也不得使用旧跳转**——宁可不点亮，不猜。
- **本版不做运行期实例复核**：因此 `instance.verification` 恒为 `'stored-only'`，UI 必须如实显示「实例按创建时记录，未在当前构建复核」。该提示是**阻塞项修复的一部分**：`instance.ambiguous` 必须被 UI 与 Markdown 投影消费，不能只算不用。
- **歧义触发条件**（任一成立即提示重新点选，且不点亮任何实例、禁用复制与跳转）：
  1. §5.3 返回 `ambiguous`（含跨标签同名 `data-review-id`）；
  2. `instance == null`（创建时就没有可区分线索，或仅有 `cssPath`）；
  3. `instanceRisk === 'reorder'` 且定义状态为 `edited` 且 `change === 'content-changed'`（结构变了，React key 语义大概率也变了）。
- 歧义**不**改变意见状态，也**不**阻止复核或完成；它只影响定位展示与跳转。

### 5.5 构建不可用、旧反馈、迁移与误匹配

| 场景 | 行为 |
| --- | --- |
| manifest 缺失 / 损坏 / 版本不支持 | `build-unavailable`；显示原锚点只读；不跳转；不报错、不阻塞审阅 |
| 缓存命中但 manifest 为 v1 | 结构层不可用，同键 / 同哈希层仍工作 |
| 生产构建无 `source` 参数 | 不会生成精确锚点（既有行为）；已有锚点仍按 §5.3 解析 |
| 旧意见（无 `contentKey` / `contextKey`） | 走第 1、2 层；找不到时 `structure-unavailable`，**不**误判为 `unresolved` |
| 迁移 | **无**。不批量补字段、不改旧文件字节；只有新建意见写入内容键与上下文键 |
| 误匹配 | 只有唯一候选才升级为 `moved` / `edited`；多候选一律 `ambiguous` 并禁用跳转；`contextKey` 相同而定义内容不同时禁用跳转 |
| 被审源码 | 全程只读；解析只读 manifest，不读源码、不写任何文件 |

**「旧反馈」的兼容底线**：旧意见在本次变更后仍能原样读取，ID、状态、锚点、文件字节不变；解析层对它只是**少一个能力**，不是报错。

### 5.6 读时视图模型：定义 / 实例 / 当前行号 / 原帧 / 草稿

五类信息必须分开存放与渲染，不得互相覆盖。

```ts
type DefinitionStatus =
  | 'exact'
  | 'moved'
  | 'edited'
  | 'ambiguous'
  | 'unresolved'
  | 'structure-unavailable'
  | 'build-unavailable';

/** 仅当 status === 'edited' 出现，文案必须据此区分。 */
type EditedChange = 'format-only' | 'content-changed';

type AnchorResolution = {
  definition: {
    status: DefinitionStatus;
    /** 仅 status === 'edited' 时出现；undefined 表示非 edited。 */
    change?: EditedChange;
    stored: {definitionId; file; tagName; start; end; sourceSha256};
    current: {definitionId; file; tagName; start; end; sourceSha256} | null;
    candidateCount?: number;
    reason?: string;
  };
  instance: {
    stored: JsxAnchorInstance | null;
    risk: 'none' | 'reorder';
    verification: 'stored-only';
    ambiguous: boolean;
  };
  /** 仅显示用；不参与身份判定，也不写盘。 */
  currentLocation: {file: string; line: number; column: number} | null;
  jump: 'allowed' | 'confirm' | 'disabled';
};

type FrameResolution = {
  stored: FrameAnchor;          // 原帧，永远展示
  derived: FrameAnchor;         // 按当前时间轴重算（失败时为原值）
  outcome: AnchorOutcome;       // 复用 src/shared/frame-anchor.ts:140
  autoJump: boolean;            // 仅非 error 级为 true
};
```

| 信息 | 来源 | 是否落盘 | 渲染位置 |
| --- | --- | --- | --- |
| 定位的定义 | `fingerprint.jsxAnchor` + manifest | 是（原值只读） | 意见详情「原定义」 |
| 实例 | `jsxAnchor.instance` | 是（原值只读） | 意见详情「实例（创建时）」 |
| 当前行号 | §5.3 解析结果 | **否** | 意见详情「当前定义」（仅在 `exact` / `moved` / `edited` 出现；`edited` 依 `change` 区分文案） |
| 原帧 | `frameAnchor` | 是（原值只读） | 意见详情「原帧」，始终显示 |
| 草稿 | 点选 / 当前帧 | 否（提交时才落盘） | 新建面板，**与选中意见无关** |

**按状态区分呈现**

| status | 原定义 / 实例 | 当前定义（跳转） | 原帧 |
| --- | --- | --- | --- |
| `open` | 显示 | 按 §5.3 允许 / 禁用 | 显示；`autoJump` 见下 |
| `fixed` / 终态 | 显示（只读，历史详情） | **默认不显示跳转入口**（决策 2：已修改意见停用默认源码定位） | 显示为历史帧 |

**帧的自动跳转规则**（修复 F15）

- `outcome` 为 error 级（`shot-missing` / `frame-outside-shot` / `table-absent-for-real-anchor` / `table-invalid`）→ **不自动跳帧**，显示「原帧已失效：原第 N 帧（原镜头 A1）」，并提供显式「仍要跳到第 N 帧」。
- `outcome` 为 info 级（`composition-level` / `frame-in-gap` / `adoptable`）或 `exact` → 允许自动跳，并标注锚定级别。
- 决策 4 要求：未修正意见的原帧离开原镜头时，不得自动跳到另一幕而让人以为那是原目标。

**草稿分离**（修复 F14）

- 选中历史意见只设置 `selectedNoteId`，**不**写 `draftFingerprint` / `draftJsxAnchor`。
- 新建草稿只由「点选画面」或「当前帧整帧意见」产生；切换合成、按 Esc、保存成功后清空。
- 选中历史意见时，新建面板显示「已选中历史意见（只读）；点选画面或按 Esc 可新建」，保存按钮在产生新草稿前禁用。
- 旧指纹、旧实例、旧帧**都不得**进入新建请求体。

---

## 6. 数据契约

### 6.1 类型增补（全部可选，旧文件零迁移）

```ts
type AgentReceipt = {
  at: string;            // ISO 8601
  revision: number;      // 完成后的 revision
  fromRevision: number;  // Agent 声明的起始版本
  summary: string;
  verification: string | null;
};

type JsxAnchor = {
  // …既有字段不变…
  contentKey?: string;   // 64 位小写十六进制；旧锚点没有
  contextKey?: string;   // 同上
};

type Note = {
  // …既有字段不变…
  agentReceipt?: AgentReceipt | null;
};
```

- `agentReceipt` 缺失 / 显式 `null` / 对象三态保真，与既有 `handoff` / `frozen` 一致。
- `contentKey` / `contextKey` 只由服务端从 manifest 填充；客户端提交即 400。
- 新增禁止注入字段：`agentReceipt`（加入 `CLIENT_FORBIDDEN_FIELDS`，`src/shared/validate.ts:66`）。

### 6.2 落盘示例

```json
{
  "id": "6f0c…",
  "status": "fixed",
  "revision": 4,
  "createdAt": "2026-12-01T02:00:00.000Z",
  "updatedAt": "2026-12-01T03:20:00.000Z",
  "agentReply": "已把信标内圈改成红色并补了脉冲环，逐帧核对过 0/7/15 帧。",
  "agentReceipt": {
    "at": "2026-12-01T03:20:00.000Z",
    "revision": 4,
    "fromRevision": 3,
    "summary": "已把信标内圈改成红色并补了脉冲环，逐帧核对过 0/7/15 帧。",
    "verification": "npm run typecheck"
  },
  "handoff": {"firstAt": "2026-12-01T02:02:00.000Z", "lastAt": "2026-12-01T02:02:00.000Z", "revision": 2, "channel": "manual"},
  "fingerprint": {
    "tagName": "circle",
    "cssPath": "svg:nth-child(1) > g:nth-child(2) > circle:nth-child(3)",
    "jsxAnchor": {
      "definitionId": "src/Act1.tsx:96:9",
      "file": "src/Act1.tsx",
      "tagName": "circle",
      "start": {"line": 96, "column": 9},
      "end": {"line": 96, "column": 62},
      "sourceSha256": "…",
      "contentKey": "…",
      "contextKey": "…",
      "instance": {"kind": "react-key", "value": "2"},
      "instanceRisk": "reorder",
      "precision": "element"
    }
  },
  "history": [
    {"at": "2026-12-01T02:00:00.000Z", "kind": "created", "by": "reviewer"},
    {"at": "2026-12-01T02:02:00.000Z", "kind": "handoff", "by": "reviewer"},
    {"at": "2026-12-01T03:20:00.000Z", "kind": "status", "by": "agent", "from": "open", "to": "fixed", "note": "已把信标内圈改成红色并补了脉冲环，逐帧核对过 0/7/15 帧。"}
  ]
}
```

---

## 7. API 契约

### 7.1 端点

| 方法 / 路径 | 用途 | 客户端可提交 | 服务端强制 |
| --- | --- | --- | --- |
| `POST /api/feedback/:id/complete` | Agent 完成回执 | `expectedRevision`（必填）、`summary`、`verification?` | §4.2 全部判定；写入 `agentReceipt` 与 `status`（agent）事件 |
| `POST /api/feedback/:id/reopen` | 审阅者手动重开 | `expectedRevision`（必填）、`reason?` | 仅 `fixed`；终态 409 |
| `POST /api/feedback`（既有） | 审阅者通用编辑 / 手工 `open → fixed` | 既有字段；`expectedRevision` 可选 | 不变；**不写** `agentReceipt` / `by:'agent'` |
| 既有端点 | 不变 | 不变 | 不变 |

`?view=` 与 `handoff.md` 的过滤逻辑**不改**（F7）。新端点复用既有 Host / Origin / 1MB 校验与 `mutateNotes` 原子提交。

### 7.2 状态码与错误码

| 码 | 场景 | `code` |
| --- | --- | --- |
| 400 | `expectedRevision` 缺失/非整数/负数/超安全整数；`summary` 空或超长；`verification` 超长；提交禁止字段 | `INVALID_INPUT` / `CLIENT_FORBIDDEN_FIELD` |
| 403 | 非同源 / 非回环 Host | — |
| 404 | 意见不存在 | `NOT_FOUND` |
| 409 | 版本不一致（含重复 / 并发完成的后到写入） | `REVISION_CONFLICT` |
| 409 | 状态不是 `open` | `NOT_OPEN` |
| 409 | 状态不是 `fixed` | `NOT_FIXED` |
| 409 | 终态不可重开 | `FROZEN` |
| 413 | 请求体超限 | — |

新增 `code` 值：`NOT_FIXED`。其余沿用 [台账设计 §14.2](feedback-ledger-design.md)。**不再有 `NOT_HANDED_OFF`**（协调裁决取消交接门禁）。

---

## 8. Agent 接入：本地 HTTP 端点与可复现命令

> **协调裁决**：本轮**不新增 CLI 离线直写子命令**，也不提供 `vibe-review agent complete`。Agent 通过**运行中工作台**的本地 HTTP 端点提交完成回执。离线直写另议。

### 8.1 前提

- 工作台已由审阅者启动并监听回环地址（`vibe-review` 打印的地址）。
- Agent 使用该地址与意见 ID 提交；服务端仍强制 Host / Origin / 1MB / 原子提交，与浏览器同一条路径。
- 完成**不要求**事先交接，也**不要求**定位可用。

### 8.2 可复现命令

```sh
# 1) 读取意见（含当前 revision）
curl -s "http://127.0.0.1:<port>/api/feedback" | jq '.[] | select(.id == "<id>") | {id, status, revision}'

# 2) 提交完成回执（Origin 必须与本次 Host 同源且为回环）
curl -s -X POST "http://127.0.0.1:<port>/api/feedback/<id>/complete" \
  -H "Origin: http://127.0.0.1:<port>" \
  -H "Content-Type: application/json" \
  --data '{"expectedRevision": 3, "summary": "已把信标内圈改成红色并补了脉冲环", "verification": "npm run typecheck"}'
```

- 成功返回新 `status`（`fixed`）与新 `revision`；`409 REVISION_CONFLICT` 表示版本已变，需重新读取。
- 端点、状态码与错误码见 §7。

### 8.3 边界

1. Agent 只走 HTTP，不写文件、不读被审源码、不碰 `review/`。
2. 工作台未运行或端口不是回环地址时不提供其它写通道；离线直写属于另议范围。
3. 手动重开是审阅者在浏览器里的动作，不提供 Agent 命令。

---

## 9. 原子性与并发

- `complete` / `reopen` 都是**单条记录**的纯计算 + 一次原子提交，复用 `mutateNotes`（`src/server/feedback-store.ts:202`）。
- 校验全部在写盘前完成；任何失败 → 原文件字节不变，无残留 tmp。
- 并发：两个 Agent 同时完成同一条 → 先到者改 `revision`，后到者 `expectedRevision` 不符 → 409，不覆盖。
- **重复完成**：同一 `expectedRevision` 连续提交两次，第一次成功（`revision + 1`），第二次因版本不符 → 409；不产生第二条回执。
- 重开与完成并发 → 同样由 `revision` 判定，后到者 409。
- MD 投影失败不回滚 JSON，下次读取自愈（既有行为不变）。

---

## 10. 写入路径与依赖顺序

### 10.1 实现阶段可写文件

| 阶段 | 文件 | 改动 |
| --- | --- | --- |
| 1 | `src/shared/types.ts` | `DefinitionStatus`、`EditedChange`、`AnchorResolution`（含 `definition.change`）、`FrameResolution`、`AgentReceipt`、`CompleteInput`、`ReopenInput`；`JsxAnchor.contentKey?` / `contextKey?`；`Note.agentReceipt?` |
| 1 | `src/shared/jsx-manifest.ts` | `contentKeyOf()`、`contextKeyOf()`、`resolveDefinition()`、`resolveAnchor()`；`classifyJsxAnchor` 保留为兼容包装 |
| 1 | `src/server/jsx-manifest.ts` | 扫描器输出 v2 字段；`readManifest` 接受 v1 / v2 |
| 1 | `src/shared/validate.ts` | 校验 `agentReceipt`、可选结构键；`CLIENT_FORBIDDEN_FIELDS` 增加 `agentReceipt` |
| 2 | `src/ui/useNotes.ts` | 暴露 `resolutionOf(note)` 与 `frameResolutionOf(note)` |
| 2 | `src/ui/App.tsx` | 选中意见不再写草稿；跳帧按 `autoJump` 门控；按状态传定位呈现 |
| 2 | `src/ui/NotesPanel.tsx` | 原定义 / 实例 / 当前定义 / 原帧分区渲染；跳转按钮三态；重开按钮 |
| 2 | `src/ui/styles.css` | 定位状态徽标 |
| 3 | `src/shared/ledger.ts` | `canCompleteNote()`、`canReopenNote()` |
| 3 | `src/server/ledger.ts` | `completeNote()`、`reopenNote()` |
| 3 | `src/server/api.ts` | 两个新端点的输入解析与错误映射 |
| 3 | `src/server/index.ts` | 路由 `/complete`、`/reopen` |
| 4 | `README.md` | Agent 接入章节：本地 HTTP 端点、可复现 `curl` 命令、`expectedRevision` 语义 |
| 5 | `src/shared/feedback-md.ts` | `- 完成回执：` 与 `- 重新打开：` 行（仅在存在时输出） |
| 5 | `doc/REQUIREMENTS.md`、`doc/architecture.md`、`doc/work-log.md`、`doc/README.md` | 需求状态、接口表、台账记录与索引 |
| 6 | `test/fixtures/anchor-resolution/`（新增） | 独立夹具：可移动 / 可编辑 / 同构兄弟 / 共享祖先 id / 删除但同类剩余 / 重复 id |
| 6 | `test/unit/anchor-resolution.test.ts`、`test/integration/complete-reopen.test.ts`、`test/e2e/anchor-resolution.test.ts`（新增） | 见 §12 |

**不得写入**：`examples/review-animation/**`、任何 `review/feedback.*`、四个既有示例 E2E（`test/e2e/example-review.test.ts`、`test/e2e/jsx-anchor.test.ts`、`test/e2e/example-act2-edges.test.ts`、`test/e2e/ledger.test.ts`）、`bin/vibe-review.mjs`（本轮不加 CLI 子命令）。

### 10.2 依赖顺序（先红后绿）

先落**失败测试**（红），再写实现转绿。测试与实现的依赖顺序如下：

```
红阶段（先写、先失败）
   ├── 单元：七态解析、contentKey/contextKey、祖先链不证明身份的反例
   ├── 集成：complete / reopen 判定与状态码、并发 409、字节不变
   └── E2E：草稿分离、跳转门控、fixed 停用定位、帧不误跳
绿阶段（实现）
   阶段 1（类型 + 纯函数 + manifest v2）
      ├── 阶段 2（UI 读时呈现）        ← 依赖 1 的解析结果
      └── 阶段 3（服务端意图）          ← 依赖 1 的类型
             └── 阶段 4（Agent 接入文档 / 端点联调）
                    └── 阶段 5（投影 + 文档）
   阶段 6（夹具与验证）随红阶段先行，验收在 2–5 之后
```

- **红测先行的边界**：红测只能断言本文已冻结的契约（七态、状态码、字节不变、草稿隔离）。契约未定处不写红测。
- 先定数据与判定，再做端点，最后做 UI 与投影；Agent 接入始终复用服务端端点，不另写一套规则。

---

## 11. 分阶段计划与验收门槛

| 阶段 | 内容 | 验收门槛（全部满足才进入下一阶段） |
| --- | --- | --- |
| **P0（红）** | 先提交失败测试 | §12.3 全部新增用例先以「红」状态落库；能运行并失败（不是语法错误或跳过）；不修改旧示例 E2E |
| **P1** | 内容键与上下文键、manifest v2、七态解析、类型与校验 | `npm run typecheck` 通过；单元测试覆盖 §5.3 七态、`edited.change` 判别、`contentKey` 规范化、局部上下文不得独自续认（含富上下文替换）与「不改写原值」；v1 manifest 与无结构键的旧锚点降级为 `structure-unavailable`；旧 `feedback.json` 字节不变 |
| **P2** | 读时视图模型、草稿分离、帧跳转门控、定位分区渲染 | 在 `test/fixtures/e2e`（300 帧，未改动）上：选中意见后草稿为空；`ambiguous` / `unresolved` 无跳转入口；error 级帧锚不自动跳；`fixed` 不显示跳转入口；无 console error / pageerror |
| **P3** | `complete` / `reopen` 纯函数、端点、禁止字段 | 集成测试覆盖 §4.2 / §4.3 全部判定与状态码；`expectedRevision` 缺失为 400、陈旧为 409、重复/并发后到为 409；`handoff == null` 与定位失效均不阻止完成；失败时 JSON 字节不变、无残留 tmp；既有台账测试全部通过 |
| **P4** | Agent 本地 HTTP 接入与文档 | 用 §8.2 的 `curl` 命令对运行中的工作台跑通成功、404、409、400；与浏览器同一条端点产生一致的落盘结果；不新增 CLI 子命令 |
| **P5** | MD 投影与文档 | MD 幂等（同输入两次渲染字节相同）；无回执的旧意见输出与 v1 等价；`doc/work-log.md` 更新需求状态 |
| **P6** | 独立夹具与隔离验证 | §12 全部新用例转绿；四个旧示例 E2E 文件未被修改；在 work-log **单列**其 390 / 600 基线差异 |

---

## 12. 验证安排（含 390 帧问题的处理）

### 12.1 为什么不碰旧示例 E2E

示例已由用户改为 390 帧（第一幕 90、第二幕 300），而四个既有 E2E（`example-review`、`jsx-anchor`、`example-act2-edges`、`ledger`）仍按 600 帧与「第二幕从 300 起」编写（F17）。这属于**示例改动带来的既有基线差异**，与本次功能无关。

本变更的处理：

1. **不改**这四个旧 E2E，也不把示例改回 600 帧（示例改动是用户内容）。
2. **不依赖**示例验证任何新能力。
3. 在 `doc/work-log.md` **单列**一条基线差异记录：「旧示例套件 390 / 600 帧常量差异」，不并入本版通过口径；交由独立授权任务处理（可选做法：从 `/api/meta` 与 `timeline.json` 推导常量，或恢复示例时长）。

### 12.2 独立夹具 `test/fixtures/anchor-resolution/`

一个最小 Remotion 工程（单合成、无外部资源），刻意包含：

| 场景 | 夹具构造 | 验证点 |
| --- | --- | --- |
| 行号漂移 | 元素上方插入注释行 | `moved`：切片哈希不变、行号变化 |
| 格式化 | 只改缩进与换行 | `edited` + `format-only`（`contentKey` 不变）：注明「仅格式变化，内容未变」 |
| 定义修改 | 改属性值，**且元素自身稳定身份（`data-review-id` / key）唯一** | `edited` + `content-changed`：`sourceSha256` 变化、身份由自身标识确认 |
| 定义修改但无自身身份 | 改属性值，无 `data-review-id`、无 key，父属性与兄弟签名不变 | **不得**判 `edited`；唯一候选 → `unresolved`，多候选 → `ambiguous`，均禁用跳转 |
| 富上下文删除 / 替换 | 删除原 `<rect>`，在同一父属性、同一兄弟签名下新增同标签 `<rect>`（属性取值不同） | **不得**判 `edited`；`unresolved` / `ambiguous`，禁用跳转 |
| 富上下文替换（同属性集） | 原元素被替换为同标签、同属性集不同取值的元素，父与兄弟未变 | 同上 |
| 快路径重复 | manifest 中存在另一个同标签同字节定义，且 `definitionId` 仍命中 | **不得**因键命中判 `exact`；回内容层，多候选 → `ambiguous` |
| 同构兄弟 | 两个完全相同的兄弟元素 | `ambiguous`，禁用跳转 |
| 共享祖先 id | `<g data-review-id>` 包多个同构子元素 | 实例可区分；祖先 id 不进 `instance` |
| 删除但同类剩余 | 删除目标元素，同祖先下仍有同类 `<rect>` | 唯一候选也**不得**判 `edited`；应 `structure-unavailable` 或 `unresolved`，禁用跳转 |
| 重复 id | 两个宿主元素带相同 `data-review-id` | 身份不唯一 → `ambiguous`，禁用跳转 |
| 组件移动 | 元素移到同项目另一文件 | 同哈希跨文件命中且候选唯一 → `moved`；多命中 → `ambiguous` |
| 元素删除 | 删除该元素且无同类 | `unresolved` |
| manifest 缺失 | 直接调用解析函数并传 `null` | `build-unavailable` |
| 旧锚点 | 无 `contentKey` / `contextKey` 的锚点 | `structure-unavailable`，不是 `unresolved` |

这些用例全部是**纯函数**测试（解析输入为 manifest + 锚点对象），不需要浏览器、不需要构建、不占用端口。

### 12.3 分层用例

| 层 | 文件 | 覆盖 |
| --- | --- | --- |
| 单元 | `test/unit/anchor-resolution.test.ts` | §5.3 七态、`edited` 的 `format-only` / `content-changed` 判别、候选唯一性、`contentKey` 规范化、`contextKey` 不得独自续认（含富上下文删除/替换反例）、快路径不得覆盖重复、实例不参与候选计数、旧锚点降级 |
| 单元 | `test/unit/ledger.test.ts`（扩展现有） | `canCompleteNote` / `canReopenNote` 真值表（含未交接可完成、定位失效可完成） |
| 集成 | `test/integration/complete-reopen.test.ts` | 完成/重开的全部状态码、重复与并发 409、字节不变、原子性、`view` 与 `handoff.md` 成员变化 |
| 集成 | `test/integration/feedback.test.ts`（仅追加用例） | 旧文件读取后 `agentReceipt` 缺失仍合法；禁止字段 400 |
| E2E | `test/e2e/anchor-resolution.test.ts` | 在 `test/fixtures/e2e` 上验证草稿分离、跳转门控、`fixed` 停用定位、无 console error |
| HTTP | `test/integration/complete-reopen.test.ts`（同一文件） | §8.2 端点路径的成功 / 404 / 409 / 400；不新增 CLI 子命令用例 |

**帧常量来源**：新 E2E 一律从 `/api/meta` 的 `compositions[].durationInFrames` 与 `timeline.json` 读取，**不硬编码 300 / 390 / 600**。

### 12.4 运行约束

```sh
mkdir -p "$HOME/tmp"
npm run typecheck
npm run build
TMPDIR="$HOME/tmp" npm test
```

- 临时目录只用 `~/tmp`；E2E 用 `--port 0`；一律 `--review-dir ~/tmp/vr-*`。
- 不碰 `examples/review-animation/review/`，不接管已运行预览，不结束他人进程。

---

## 13. 兼容与迁移矩阵

| 场景 | 行为 |
| --- | --- |
| v1 / v0.2.0 旧意见（无 `agentReceipt`） | 原样可读；字段缺失合法；不补写 |
| 旧意见无 `contentKey` / `contextKey` | 解析走 `exact` / `moved`，其余 `structure-unavailable` |
| 旧 manifest（v1） | 结构层不可用，其余不变 |
| 旧版本工作台读取新文件 | `agentReceipt` 是未知字段，按既有策略保留并回写；`status` 仍只有 6 个值，不触发 fail-loud |
| `withdrawn` / `superseded` | 不变；旧版本仍 fail-loud（既有决定） |
| `--force-reset` | 行为不变 |
| 未知字段 | 读回保留（`src/shared/validate.ts:696`） |
| 迁移 | **无** |

---

## 14. 风险

| # | 风险 | 影响 | 对策 |
| --- | --- | --- | --- |
| R1 | 定义内容在「整段被复制到别处」时可能多命中 | 误判为 `moved` | 多候选一律 `ambiguous`；只允许唯一候选升级 |
| R2 | 局部上下文（父属性 + 兄弟签名）被当成身份证据 | 原元素被替换为同标签新元素时误判 `edited` 并跳错 | `contextKey` **只作约束与消歧**，永不独自续认；内容已变且无自身稳定身份一律 `unresolved` / `ambiguous` 并禁用跳转 |
| R2b | `file:line` 快路径命中掩盖可见重复 | 误判 `exact` | 键命中仅取候选；存在同标签同字节其它定义时不得判 `exact` |
| R3 | 完成不要求交接，Agent 可能对未交接意见直接完成 | 与旧「先交接」习惯不同 | 这是协调裁决的明确口径：完成是事实陈述，与交接无关；文档与 UI 明示 |
| R4 | 普通 POST 仍可把 `open` 改 `fixed` | 「拒绝旧版本」只覆盖 `complete` | 保留兼容；UI 明确区分两条路径（`complete` 写回执，普通 POST 不写） |
| R5 | `agentReply` 被回执覆盖 | 旧回复只在 `edited` 事件里 | 回执写入前先追加 `edited`（含 before / after） |
| R6 | 四个旧示例 E2E 在 390 帧下失败 | 全量 `npm test` 不绿 | 明确为既有基线差异，单列留证，另立授权任务；本变更验证不依赖示例 |
| R7 | 本版不复核实例 | 同构实例可能指向错的那个 | UI 如实标注「实例未在当前构建复核」；实例无法确认时不点亮、不跳转 |
| R8 | 红测先行但契约若后续再变 | 红测需返工 | 红测只断言本文已冻结契约；契约变更时同步改红测 |

---

## 15. 协调裁决与偏差收口（原 D1–D6 已裁决）

以下偏差已由协调者裁决，实现与测试按「裁决」列执行。

| # | 偏差 | 裁决 | 与既有文档的关系 |
| --- | --- | --- | --- |
| D1 | 新增 `fixed → open` 的手动重开 | **采纳**：`POST /api/feedback/:id/reopen` 专用端点，要求 `expectedRevision`，保留回执与历史，旧终态仍冻结。通用状态机 `STATUS_TRANSITIONS` 不变 | 以更新的已确认决策 1 为准；[台账设计 §5](feedback-ledger-design.md)「不新增 `fixed → open`」由专用端点化解，冲突面最小 |
| D2 | `complete` 是否要求 `handoff != null` | **裁决：不要求**。完成不以交接或定位可用为前提；读取不自动交接；取消 `NOT_HANDED_OFF` | 决策 1 未规定；「读到即可完成」 |
| D3 | 普通 POST 仍允许审阅者 `open → fixed` 且 `expectedRevision` 可选 | **保留兼容**，但日常 UI 明确区分：`complete` 走 Agent 回执，普通 POST 不走。Agent 路径强制 `expectedRevision` | 决策 1 的「拒绝旧版本关闭」覆盖 Agent 路径；普通 POST 由审阅者自担陈旧风险 |
| D4 | 新增 `agentReceipt` 字段而非只写 `history` | **采纳**：复用 `status`（agent）事件保证旧版本可读，另加 `agentReceipt` 承载 `fromRevision` 审计证据 | 台账设计未列该字段，属兼容新增 |
| D5 | manifest 升到 v2 | **采纳**：`readManifest` 双版本兼容；v1 只降级结构层，不阻塞审阅 | 旧缓存不使工作台不可用 |
| D6 | 示例 390 帧导致四个既有 E2E 失效 | **单列**为基线差异，不并入本版通过口径；不改旧验收任务；另立授权适配任务 | 与本次功能无关 |

**实施路径与依赖**：先红（P0 落失败测试）→ 绿（P1 类型/解析 → P2 UI 读时 → P3 端点 → P4 Agent 接入 → P5 投影文档 → P6 隔离验证）。红测只断言本表已冻结的契约；契约未定处不写红测。Agent 本轮只走运行中工作台的本地 HTTP 端点，离线直写另议。

### 15.1 验收后裁决（2026-12-01，独立验收 §4.2–4.4）

独立验收在自动化全绿的前提下，发现两处阻塞与若干观察项。裁决以[已确认决策 · 验收后裁决](feedback-resolution-and-anchors.md#验收后裁决2026-12-01)为准，本设计已同步到 §5.2、§5.3、§5.4 的正文。

| # | 事项 | 裁决 | 落点 |
| --- | --- | --- | --- |
| V1 | 仅 `cssPath` / 无实例证据时仍点亮当前定位并允许跳转 | 定义可作**信息**展示；必须提示「实例未复核」与「重新点选」；**禁用**复制与跳转，不点亮任何实例；`instance.ambiguous` 必须被 UI 与 Markdown 消费 | §5.4 歧义触发条件、§5.4 展示口径 |
| V2 | 不同标签上的同名 `data-review-id` 不判重复 | **跨标签同名也算重复**，判 `ambiguous`；重复检测与 `identityAgrees` 均不按标签过滤；快路径不得覆盖 | §5.3 第 1、4a 步，§5.4 线索表 |
| V3 | 跨作用域唯一同字节候选直接判 `moved` 并跳转 | 全局唯一但作用域不可比（跨文件/跨组件）→ `unresolved`；`moved` 需内容 + 可比作用域 | §5.3 第 2 步 |
| V4 | 裸 React key 未作为身份证据 | key 仅在已知定义且作用域可确认时作**实例线索**；不能单独证明跨定义身份或内容变化 | §5.3 第 4a 步，§5.4 线索表 |
| V5 | 服务端 `readManifest` 拒绝 `version: 2` | 必须安全兼容 v1/v2；畸形对象一律 `null` | §5.2 版本处理 |
| V6 | 旧通用 API 与人工旧复核的兼容边界 | 保留兼容、旧数据可读、旧入口可点；**日常完成不强制人工复核**，两条路径 UI 可区分 | [已确认决策 · 验收后裁决 F](feedback-resolution-and-anchors.md#f-旧路径兼容) |

**验证安排**：先补独立失败测试（红），再修复，最后全量复验；三步顺序与拟验证用例见[发布流程 §6.6](release-process.md#66-验收后修复与复验顺序)与[测试设计 §9.1](feedback-resolution-and-anchors-test-design.md#91-验收后补测用例2026-12-01)。修复与复验是否通过以实际执行为准，本文不预写结论。

### 15.2 第二轮验收后裁决（2026-12-01，复验 §8.6–8.7）

复验记录见[v0.2.0 独立全量验收记录 §8](release-v0.2.0-acceptance.md#8-复验修复后候选2026-12-01)。裁决以[已确认决策 · 第二轮验收后裁决](feedback-resolution-and-anchors.md#第二轮验收后裁决2026-12-01)为准，本设计已同步到 §5.2.1、§5.3、§5.3.1。

| # | 事项 | 裁决 | 落点 |
| --- | --- | --- | --- |
| W1 | 快路径用 `contextKey` 作正向条件，无关兄弟新增 / 父展示属性变化使未变元素误报「源码已变」 | 引入 `scopeKey`（稳定来源范围证据）作快路径范围条件；`contextKey` 只作消歧；无关兄弟与父展示属性变化不影响 | §5.2.1、§5.3 第 1 步 |
| W2 | 新锚点未记录原范围候选情况，无法区分「原唯一」与「原多实例之一」 | 新建锚点记录 `scopeKey` 与 `sameScopeCandidates` 候选摘要，读时不回写 | §5.3.1 |
| W3 | 同构目标删到只剩一个、余项占回同键时可能被续认 | `sameScopeCandidates > 1` 时即使读时唯一也不判 `exact` / `moved`，禁用动作 | §5.3.1 |
| W4 | 匿名 / 重复作用域无可靠范围证据 | 安全降级为 `unresolved` / `ambiguous`，禁用动作并说明证据 | §5.2.1、§5.3 第 1 步 |
| W5 | 旧锚可能被无条件放松 | 旧锚不补写、不回写；「同键 + 同字节 + 全表唯一 + 同文件」只作信息展示，不提供跳转复制 | §5.3.1 |
| W6 | L-22 措辞与实现不一致 | 统一为：有重复时快路径不得判 `exact`，原有歧义未消除即禁用动作，信息展示须有可核对作用域证据 | §5.3 快路径边界表、[测试设计 L-22](feedback-resolution-and-anchors-test-design.md#64-定位有效性l) |
| W7 | 红测留证不可复核 | 按[测试设计 §9.3](feedback-resolution-and-anchors-test-design.md#93-可回溯红测记录格式2026-12-01)的格式记录；旧缺证不得伪造，区分历史工作者回执与可回放证据 | 测试设计 §9.3 |

**实现选项取舍**：见[已确认决策 · 实现选项](feedback-resolution-and-anchors.md#l-实现选项取舍2026-12-01)。本设计只登记口径，选定项待裁决确认后落实现。

---

## 16. 验收清单

实现完成后逐条核对，全部通过才算交付。

1. Agent 以原 ID + 正确 `expectedRevision` 完成 → `status='fixed'`、`agentReceipt.fromRevision` 等于提交值、`handoff` 未变。
2. 以陈旧 `expectedRevision` 完成 → 409 `REVISION_CONFLICT`，`feedback.json` 字节不变。
3. **未交接**意见完成 → 成功（不再返回 `NOT_HANDED_OFF`）；定位失效意见完成 → 成功；`fixed` / 终态完成 → 409 `NOT_OPEN`。
4. **重复 / 并发**完成：先到者成功，后到者 409，不产生第二条回执。
5. 审阅者重开 `fixed` → `open`，`agentReceipt` 与 `handoff` 保留，意见回到 `?view=todo` 与 `handoff.md`；重开要求 `expectedRevision`。
6. 重开 `verified` / `rejected` / `withdrawn` / `superseded` → 409，状态不变。
7. 完成与重开均不改变 `fingerprint` 与 `frameAnchor`；定位解析不写盘。
8. `moved` / `edited` 显示当前文件与行号并注明变化；`ambiguous` / `unresolved` / `structure-unavailable` / `build-unavailable` 无跳转入口。
9. **反例**：删除目标但同类仍有剩余 → 即使唯一候选也不判 `edited`；相同定义候选、重复 `id` → `ambiguous`，不点亮、不跳转。
10. 仅格式变化 / 仅行号移动 → 不判失效，也不标作内容修改；`edited` 的 `format-only` 与 `content-changed` 文案明确区分。
11. **富上下文反例**：删除原元素后在同一父属性、同一兄弟签名下新增同标签元素 → 不得判 `edited`，`unresolved` / `ambiguous` 且禁用跳转。
12. **无自身稳定身份**时改属性值 → 不得判 `edited`；唯一候选 `unresolved`，多候选 `ambiguous`。
13. **快路径**：manifest 存在另一同标签同字节定义时，`definitionId` 命中不得单独判 `exact`，须回内容层消歧。
14. `contextKey` 相同而候选定义内容不同 → 禁用跳转（`ambiguous`）。
15. 旧意见（无结构键）可读、可完成、可重开；解析报 `structure-unavailable` 而非 `unresolved`。
16. manifest 缺失 → `build-unavailable`，显示「暂不可用」，不把原位置当成当前位置。
17. 选中历史意见后新建草稿为空；旧指纹、旧实例、旧帧不进入新建请求。
18. error 级帧锚不自动跳帧，显示原帧与原镜头；`fixed` 意见不显示源码跳转入口。
19. 齿轮同帧两个齿：定义唯一、实例可区分、祖先 `act2-gear` 不进 `instance`；实例无法确认时不点亮。
20. §8.2 的 `curl` 命令对运行中的工作台跑通成功 / 404 / 409 / 400；不新增 CLI 子命令。
21. 全部写端点仍校验 Host / Origin / 1MB；新增字段（`agentReceipt` / `contentKey` / `contextKey`）客户端提交即 400。
22. `feedback.md` 幂等；无回执的旧意见输出与 v1 等价。
23. 被审源码零写入；`git diff <示例>/src` 为空。
24. 四个旧示例 E2E 未被修改，390 / 600 基线差异已单列记入 `doc/work-log.md`。
25. **实例证据不足**（仅 `cssPath` / 无实例）：定义可作信息展示，同时出现「实例未复核」与「重新点选」，无复制、无跳转、不点亮其它实例（V1）。
26. **跨标签同名 `data-review-id`**：原定义未变与内容已改两种情形都判 `ambiguous`，快路径命中不得判 `exact`（V2）。
27. **跨作用域唯一同字节候选**：不得单独判 `moved` 并跳转；作用域不可比时 `unresolved`（V3）。
28. **裸 React key**：不单独证明跨定义身份或内容变化；仅在已知定义且作用域可确认时作实例线索（V4）。
29. **manifest 版本**：`readManifest` 对 v1、v2 都接受；畸形对象返回 `null`，解析报 `build-unavailable`（V5）。
30. **旧路径兼容**：旧通用状态 API 与人工 `verified` / `rejected` 仍可用；日常 `/complete` 不强制人工复核，两条路径 UI 可区分（V6）。

---

## 17. 文档落地

本文件只定义实现契约。实施时需同步：

- `README.md`：Agent 接入章节增加 `complete` / `reopen` 端点与可复现 `curl` 命令，并说明两态流程。
- `doc/REQUIREMENTS.md` §6.7：把「实现后」的措辞改为已实现条目与验收依据。
- `doc/architecture.md`：状态机、定位解析七态、Agent HTTP 接入。
- `doc/work-log.md`：需求状态、验收记录、390 / 600 基线差异单列。
- `doc/README.md`：索引本文件与验收设计。

以上均属实施阶段的写入，本设计任务不改动它们。
