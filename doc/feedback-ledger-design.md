# 台账式意见管理实现设计（R6-LEDGER，v0.2.0）

> 状态：**已实现并通过验收**（2026-12-01）。首轮独立版本回归与最终独立 QA 均为 416 项通过、0 失败、0 跳过，typecheck 与 build 通过，含 `expectedRevision` 显式 `null` 等值域边界；并发与原子性边界已收口。仍在 `dev` 分支，尚未提交或发布，软件包版本未变。本文是实现契约，不含代码与测试。
> 依据：[README](../README.md)、[AGENTS](../AGENTS.md)、[需求规格 §6.6](REQUIREMENTS.md#66-台账式意见管理r6-ledgerv020)、[项目开发台账](work-log.md)、[测试设计](feedback-ledger-test-design.md)、[架构](architecture.md)、[设计决策](OPEN-QUESTIONS.md)。

---

## 0. 审定结论摘要

1. **本批只实现已确认的 R6-LEDGER-01…07，以及满足它们所需的现有工作台 UI。** 视图与「只看需复核」属于满足 R6-LEDGER-06 的最小 UI，已交付；独立复核工作流、复制交接、显式重新定位、页面重建等仍属提案，见 §20。
2. **台账字段内嵌现有 `Note`，`feedback.json` 保持顶层数组。** 新字段可选，旧文件原样可读；JSON 是唯一真值，`feedback.md` 仍是派生投影。
3. **新增两个终态 `withdrawn`（已撤回）与 `superseded`（已替代）。** 状态机保持 `open → fixed → verified | rejected`，**不新增 `fixed → open`**。
4. **交接只有一种方式：单条显式确认** `POST /api/feedback/:id/handoff`，`channel` 固定 `manual`。**读取列表、生成/读取 `feedback.md`、复制文本都不记交接。** 批量交接、剪贴板自动确认留作提案。
5. **删除是保守门禁。** 只有「新版本创建（服务端 `created` 事件为证）+ 可确认未交接 + `open` + 未被引用」才允许物理删除；**无台账来源证据的旧 `open` 在交接状态未知时一律禁止物理删除，只允许撤回以取消**；有 Agent 回复、状态变化或持久事件证据者同样禁止删除。
6. **替代是显式动作，双方必须 `open`、同合成、不同 ID；旧项只能被替代一次；接替方不得已有不同前任；禁止覆盖关系与成环；不自动判定「同一元素」。**
7. **撤回允许曾交接的 `open` 或 `fixed`；撤回是终态。** 其余历史（`verified`/`rejected`/`superseded`/`withdrawn`）不可编辑、不可删除。
8. **冻结直接按 `status === 'verified'` 保护**，旧 `verified` 不要求补写快照；实现会在 `fixed → verified` 时写一份快照供追溯，但保护逻辑不依赖它。
9. **已交接后改验收保留修订前后值与时间，不裁剪 JSON 历史；已交接后原帧与指纹不可由普通编辑改动。** 新建且未交接的意见保留 v1 的指纹编辑行为。
10. **错误码分工**：值域无效与非法状态转换沿用 **400**；历史/状态冲突用 **409**。台账字段由服务端生成，客户端不能注入；读回时保留未知的落盘字段。
11. **机器/Agent 入口**：`GET /api/feedback?view=todo|review|history`，以及只读 `GET /api/feedback/handoff.md`（仅 `open`）。默认 `GET /api/feedback` 仍返回全量，保持兼容。
12. 新写端点复用统一 Host / Origin / 体积校验；临时文件只用 `~/tmp`；E2E 用 `--port 0` 或空闲端口并隔离 review 目录。

---

## 1. 范围

| 事项 | 来源 | 本批状态 |
| --- | --- | --- |
| R6-LEDGER-01 编辑未完成意见沿用 ID | 需求 §6.6 | **已审定，实现** |
| R6-LEDGER-02 修复、复核与冻结 | 需求 §6.6 | **已审定，实现** |
| R6-LEDGER-03 新问题新 ID、复发关联已验证项 | 需求 §6.6 | **已审定，实现** |
| R6-LEDGER-04 冲突意见显式替代 | 需求 §6.6 | **已审定，实现** |
| R6-LEDGER-05 删除与撤回 | 需求 §6.6 | **已审定，实现** |
| R6-LEDGER-06 待办与历史 | 需求 §6.6 | **已审定，实现** |
| R6-LEDGER-07 持久化与兼容 | 需求 §6.6 | **已审定，实现** |
| 工作台 UI（交接、撤回、替代、复发、视图切换、删除门禁提示） | 支撑上述条目 | **已审定，实现最小范围**（§17） |
| 复核队列筛选 | work-log 提案 | 提案，见 §20 |
| 复制单条交接内容 | work-log 提案 | 提案，见 §20（**复制不记交接**） |
| 显式重新定位 | work-log 提案 | 提案，见 §20 |
| 审阅页手动重新构建 | work-log 提案（P1） | 提案，见 §20 |
| 批量交接、剪贴板自动确认 | 本文原提案 | 提案，见 §20 |

不在范围：多画幅、MCP、多人协作、云端、导出视频。被审源码只读；写入面只有 review 目录（R7 / Q17）。

---

## 2. 现状事实

| # | 事实 | 核对位置 |
| --- | --- | --- |
| F1 | 状态枚举 4 值，状态机 `open → fixed → verified \| rejected`，`verified`/`rejected` 终态；删除不受状态限制 | `src/shared/types.ts:73`、`src/shared/validate.ts:45`、`src/server/api.ts:234`、`src/server/index.ts:451` |
| F2 | `feedback.json` 顶层是数组，逐条 `validateNote`；任一条不合规即判旧/不兼容并拒绝启动 | `src/server/feedback-store.ts:78`、`src/server/index.ts:105` |
| F3 | 更新保留原 `frameAnchor`，但 `fingerprint` 随请求替换（含 `jsxAnchor`） | `src/server/api.ts:279`、`src/server/api.ts:329`、`test/integration/jsx-anchor-persist.test.ts:177` |
| F4 | 校验器**只重建已知字段**，未声明字段在读回时被丢弃 | `src/shared/validate.ts:483` |
| F5 | 写入为「持锁 → 读 → 改 → 原子 rename JSON → 投影 MD」；MD 失败不回滚 JSON | `src/server/feedback-store.ts:202`、`src/server/feedback-store.ts:244` |
| F6 | 写请求要求同源 `Origin` 且与本次 `Host` 一致；请求体上限 1MB | `src/server/api.ts:77`、`src/server/api.ts:132` |
| F7 | MD 是纯函数投影：按 `(compositionId, shotId)` 分组、首行 `src=<sha256(JSON)>`、每条 `- 状态：<枚举>` | `src/shared/feedback-md.ts:55`、`src/shared/feedback-md.ts:156` |
| F8 | 锚点复核是读时计算，绝不回写 | `src/shared/frame-anchor.ts:183`、`src/shared/jsx-manifest.ts:145` |
| F9 | 现有删除用例都构造「open 且从未交接」的意见 | `test/integration/feedback.test.ts:79`、`test/e2e/notes.test.ts:120` |
| F10 | 仓库中没有交接、替代、撤回、修订历史、复发关联的任何字段或端点 | `grep -rn "handoff\|交接\|ledger" src bin` 无结果 |

**推论**

- 由 F2 + F4：新增字段必须进入校验器；同时**读路径要保留未知落盘字段**（§14.3），否则版本回退会丢数据。
- 由 F3：已交接后「指纹随请求替换」必须被拦下（§7.3），否则 Agent 拿到的定位会被静默改掉。
- 由 F9：删除门禁收紧后现有用例仍应通过；它们构造的正是「新版本创建、未交接、open、未引用」。
- 由 F10：交接与台账必须从零建立，不存在可复用的历史数据。

---

## 3. 术语与判定（唯一口径）

| 术语 | 定义 |
| --- | --- |
| **待修复** | `status === 'open'` |
| **待复核** | `status === 'fixed'` |
| **历史** | `status ∈ {verified, rejected, withdrawn, superseded}` |
| **已交接** | `handoff != null`（服务端写入，单调） |
| **台账来源** | `history` 中存在服务端生成的 `created` 事件 |
| **可确认未交接** | 台账来源成立，且 `handoff == null`、`agentReply == null`、`history` 只有 `created`/`edited` |
| **交接状态未知** | 无台账来源，且 `handoff == null`、`agentReply == null`、`status === 'open'` |
| **曾交接** | `handoff != null` 或 `agentReply != null` 或 `status !== 'open'` 或存在 `handoff`/`status` 事件 |
| **冻结** | `status === 'verified'`（按状态保护，不依赖快照） |
| **终态** | `verified / rejected / withdrawn / superseded` |

> **为什么用派生而不是只看 `handoff`**：升级前交给 Agent 的 v1 意见没有 `handoff` 字段。只看该字段会把它们判成未交接进而允许删除——正是需求要求避免的事故。因此按保守方向：**没有台账来源证据的旧 `open` 视为交接状态未知，禁止物理删除**；`agentReply`、非 `open` 状态、持久事件同样视为曾交接。
>
> **台账来源只能由服务端 `created` 事件证明**：后续普通编辑**不得**追加 `created`，也不得删除既有事件。这样旧记录永远不会被编辑「洗白」成可确认未交接。

### 3.1 删除门禁真值表

| 台账来源 | handoff | agentReply | status | 被引用 | 允许物理删除 |
| --- | --- | --- | --- | --- | --- |
| 有 | 无 | null | open | 否 | **是**（UI 二次确认） |
| 有 | 无 | null | open | 是 | 否（409） |
| 有 | 有 | 任意 | 任意 | 任意 | 否（409，改用撤回） |
| 有 | 无 | 有 | open | 任意 | 否（409，改用撤回） |
| 有 | 无 | null | fixed/终态 | 任意 | 否（409） |
| 无 | 无 | null | open | 任意 | 否（409，交接状态未知；允许撤回以取消） |
| 无 | 任意 | 任意 | 任意 | 任意 | 否（409） |

「被引用」= 其它意见的 `supersedes`、`supersededBy`、`recurrenceOf` 指向它。

---

## 4. 数据模型

### 4.1 类型

```ts
type NoteStatus =
  | 'open' | 'fixed' | 'verified' | 'rejected'   // v1
  | 'withdrawn' | 'superseded';                  // v0.2.0 新增终态

type HandoffRecord = {
  firstAt: string;          // 首次交接时间，单调
  lastAt: string;           // 最近一次交接时间
  revision: number;         // 交接时的 revision
  channel: 'manual' | 'copy' | 'export';  // 本批只写 manual，其余为读取兼容
};

type LedgerEvent = {
  at: string;               // ISO 8601
  kind:
    | 'created'             // 仅服务端在新建时写一次
    | 'edited'              // 已交接/交接状态未知时的正文或验收修订
    | 'handoff'
    | 'status'
    | 'relocated'           // 预留；本批无重新定位端点
    | 'superseded'
    | 'withdrawn'
    | 'recurrence';
  by: 'reviewer' | 'agent' | 'migration';
  from?: string;            // status：旧状态
  to?: string;              // status：新状态
  field?: string;           // edited 的被改字段
  before?: string;
  after?: string;
  note?: string;
};

type FrozenSnapshot = {
  at: string;
  revision: number;
  text: string;
  severity: NoteSeverity;
  category: NoteCategory;
  frameAnchor: FrameAnchor;
  fingerprint: ElementFingerprint | null;
};

type Note = {
  // …v1 字段保持不变…
  revision?: number;                  // 每次写 +1；缺省视为 0
  handoff?: HandoffRecord | null;
  history?: LedgerEvent[];
  supersededBy?: string | null;       // 旧记录 → 接替者
  supersedes?: string | null;         // 新记录 → 被替代者
  withdrawnAt?: string | null;
  recurrenceOf?: string | null;       // 复发 → 已验证旧条目
  frozen?: FrozenSnapshot | null;     // fixed → verified 时写入，仅供追溯
};
```

**取舍**：内嵌 `Note` 与 R6-LEDGER-07 一致，替代可一次 rename 原子提交；单独 `ledger.json` 会造成两条真值且无法原子；改顶层为 `{version, notes}` 会破坏数组契约与 Q3 判定。

`verifiedAt` 不变式保持：当且仅当 `status === 'verified'` 时非 null；新增终态一律 null。

### 4.2 落盘示例

```json
[
  {
    "id": "6f0c…",
    "status": "superseded",
    "createdAt": "2026-12-01T02:00:00.000Z",
    "updatedAt": "2026-12-01T02:10:00.000Z",
    "compositionId": "ReviewDemo-16x9",
    "frameAnchor": {"absoluteFrame": 420, "shotId": "A2", "shotRelativeFrame": 120, "actId": 2, "actRelativeFrame": 120},
    "fingerprint": {"…": "…"},
    "category": "motion", "text": "齿轮转速偏快", "severity": "normal",
    "agentReply": null, "verifiedAt": null,
    "revision": 3,
    "handoff": {"firstAt": "2026-12-01T02:02:00.000Z", "lastAt": "2026-12-01T02:02:00.000Z", "revision": 1, "channel": "manual"},
    "supersededBy": "a91d…",
    "history": [
      {"at": "2026-12-01T02:00:00.000Z", "kind": "created", "by": "reviewer"},
      {"at": "2026-12-01T02:02:00.000Z", "kind": "handoff", "by": "reviewer"},
      {"at": "2026-12-01T02:10:00.000Z", "kind": "superseded", "by": "reviewer", "to": "a91d…"}
    ]
  }
]
```

---

## 5. 状态机

| 从 | 到 | 触发 | 说明 |
| --- | --- | --- | --- |
| open | fixed | `POST /api/feedback` 带 `status` | 追加 `status` 事件 |
| fixed | verified | 同上 | 写 `verifiedAt`；此后按状态冻结 |
| fixed | rejected | 同上 | `verifiedAt=null` |
| open | superseded | `POST /api/feedback/:id/supersede` | 仅替代旧项 |
| open / fixed | withdrawn | `POST /api/feedback/:id/withdraw` | 需曾交接，或交接状态未知的旧 `open` |
| 终态 | — | 任意 | 409 |

- **不新增 `fixed → open`**（总指挥审定）。复核不通过只能 `rejected`；重开须另立需求。
- 同值 no-op 合法（只改正文不改状态不被拒），但终态记录的任何字段变化一律 409。
- 非法转换（如 `open → verified`、`verified → open`）返回 **400**，与 v1 一致。

---

## 6. 交接

### 6.1 唯一入口

`POST /api/feedback/:id/handoff`，请求体 `{channel: "manual"}`。`channel` 必须显式为 `manual`，缺失或其它值返回 400。

| 动作 | 记交接 |
| --- | --- |
| 单条显式确认（用户点击该意见的「交接」按钮） | **是** |
| 读取 `GET /api/feedback`、`?view=` | 否 |
| 生成或读取 `feedback.md`、`handoff.md` | 否 |
| 复制单条文本（提案） | 否 |
| 浏览、选中、跳帧 | 否 |

### 6.2 规则

- 只允许 `status === 'open'`；`fixed` 或终态返回 409。
- 写入 `handoff = {firstAt: now, lastAt: now, revision, channel: 'manual'}` 与 `handoff` 事件；**不改变 `status`**。
- 重复交接只更新 `lastAt` 与 `revision`，`firstAt` 不变。
- `handoff` 一经写入**永不清除**：状态流转、编辑、替代、撤回都不清除。
- 交接是「曾交接」的充分证据，使删除门禁失效（§3.1）。

---

## 7. 修订与历史

### 7.1 何时记录

| 场景 | 记录 |
| --- | --- |
| 可确认未交接的 `open` 编辑正文/严重度/分类 | 只更新 `updatedAt`、`revision`，不追加历史（保持 v1 轻量行为） |
| 已交接或交接状态未知的 `open`/`fixed` 编辑 | 追加 `edited`，保存 `field` 与 `before`/`after` 及时间（R6-LEDGER-01） |
| 任意状态流转 | 追加 `status`（`from`/`to`/`at`） |
| 交接 / 替代 / 撤回 / 复发 | 追加对应事件 |
| 新建 | 服务端追加 `created` |

- **不自动裁剪 JSON 历史**（审定）。历史随意见保留。
- `before`/`after` 只存被改字段的文本值，不存整条快照。
- 客户端不能提交 `history`；服务端不能把 `created` 追加到旧记录（§3）。

### 7.2 冻结

- 冻结条件就是 `status === 'verified'`，**按状态保护**；不为旧 `verified` 补写快照。
- 实现上 `fixed → verified` 会写一份 `frozen` 快照（正文、严重度、分类、帧锚点、指纹）便于追溯，但保护逻辑不依赖它：没有快照的旧 `verified` 一样冻结。
- 对终态记录的任何字段变更请求（含 `agentReply`）返回 409 `FROZEN`；同值 no-op 允许。
- 读取时不比对快照，因此不存在「冻结漂移」检测；直接改 JSON 属于人工越权，服务不负责回写。

### 7.3 已交接后的锚点锁

- 已交接（`handoff != null`）后，普通 `POST /api/feedback` **不得**改变 `frameAnchor` 或 `fingerprint`；检测到变化返回 409 `ANCHOR_LOCKED`，并说明本版不支持显式重新定位（§20）。
- 未交接的新建意见保留 v1 行为：`frameAnchor` 恒保留，`fingerprint` 随请求替换。
- 交接状态未知的旧 `open`：保守按已交接处理，普通编辑不得改锚点。

---

## 8. 修复与复核

```
建意见 (open)
  └─ 显式交接（仍 open）
       └─ Agent 修复 → fixed（待复核）
            ├─ 人工通过 → verified（终态，冻结）
            └─ 人工驳回 → rejected（终态）
```

- Agent 只能 `open → fixed`；跳过 `fixed` 直接 `verified` 返回 400。
- 「待复核」= `fixed`。复核通过不因锚点漂移被阻止，但 UI 必须显示复核提示；漂移信息来自读时判定，不写回。
- 复核不通过只能 `rejected`；无回退。

---

## 9. 替代

### 9.1 约束（审定）

1. 旧项 A 与新项 B 都存在、**ID 不同**、`status` 都是 `open`、`compositionId` 相同。
2. A 只能被替代一次：`A.supersededBy` 必须为空，且 A 不是终态。
3. **B 不得已有不同前任**：`B.supersedes` 必须为空。
4. **禁止覆盖关系或成环**：A 不能已经是 B 的后继；链只能向前延伸。
5. **不自动判定同一元素**：创建新意见、指纹相同、时间相近都不触发替代；替代只能由 `POST /api/feedback/:id/supersede` 显式发起。

### 9.2 一次提交写两条

```
A.status = 'superseded'
A.supersededBy = B.id
A.history += {kind:'superseded', to:B.id}
B.supersedes = A.id
B.history += {kind:'superseded', from:A.id}
```

两条记录都保留各自 ID 与正文，不合并、不复制。替代不改变双方的 `handoff`。

### 9.3 失败与并发

- 全部校验在写盘前完成；任何失败 → 原文件字节不变（复用 F5 的 tmp → fsync → rename）。
- **禁止**用两次普通 `POST` 实现替代。
- 可选 `expectedRevision`；不一致返回 409 `REVISION_CONFLICT`。
- 冲突分类：A/B 状态不符或已被替代 → 409；ID 相同、不同合成、B 已有前任 → 409；字段缺失/类型错误 → 400。

---

## 10. 删除与撤回

| 操作 | 端点 | 前置 | 结果 |
| --- | --- | --- | --- |
| 永久删除 | `DELETE /api/feedback/:id` | §3.1 真值表全绿 | 从数组移除并同步 MD；返回被删对象 |
| 撤回 | `POST /api/feedback/:id/withdraw` | `status ∈ {open, fixed}` 且（曾交接 或 交接状态未知） | `withdrawn`、`withdrawnAt`、追加 `withdrawn` 事件；记录保留 |
| 拒绝 | 同上 | 其余情况 | 409 `NOT_DELETABLE` / `NOT_WITHDRAWABLE`，附下一步建议 |

- 撤回是终态：不可再交接、替代、编辑或删除；不可被 `recurrenceOf` 引用。
- 可确认未交接的 `open` 不能撤回（应直接删除），返回 409 并提示删除。
- 已验证、已驳回、已替代记录不可撤回、不可删除。
- 删除是真删除，不做墓碑；安全性由门禁而非回收站保证。

---

## 11. 复发

- 只在**新建**时接受 `recurrenceOf`；目标必须存在且 `status === 'verified'`。
- 新意见用服务端生成的新 ID；不复制正文、不改原记录。
- 目标不存在 → 400（无效引用）；目标存在但非 `verified` → 409（状态冲突）。
- 链 A→B→C 合法；因目标必须是已验证终态、新意见必为新 ID，结构上不可能成环。
- 原记录受 §3.1 引用检查保护，不会被删除导致链断。

---

## 12. 视图与筛选

| 视图 | 集合 | 入口 |
| --- | --- | --- |
| 全量（默认） | 全部 | `GET /api/feedback` |
| `todo` | `status === 'open'` | `GET /api/feedback?view=todo` |
| `review` | `status === 'fixed'` | `GET /api/feedback?view=review` |
| `history` | `verified / rejected / withdrawn / superseded` | `GET /api/feedback?view=history` |

- 未知 `view` → 400。缺省保持全量，现有调用与测试不变。
- 判定收敛到 `src/shared/ledger.ts` 纯函数（`isTodo` / `isReviewQueue` / `isHistory` / `canDeleteNote` / `canWithdrawNote` / `wasHandedOff` / `hasLedgerProvenance` / `isReferenced`），服务端、UI、Markdown 三处共用。
- 锚点「需复核」是读时计算，不作为查询条件；UI 在已取回列表上过滤。

---

## 13. Markdown 与机器入口

### 13.1 全量 `feedback.md`

仍是全量派生文档。**实现最终保持 v1 的标题层级**（分组 `##`、条目 `###`），台账状态由顶部计数行与每条 `- 状态：<枚举>` 行体现，避免破坏既有断言与既有版式：

```
# 审阅意见
> 共 N 条意见：待修复 A · 待复核 B · 历史 C。

## <compositionId> · <shotId> · n 条
### 1. [severity][category] 标题
- 帧：…
- 状态：open
- ID：`…`
- 修订：第 k 版          ← 仅 revision > 0
- 交接：<firstAt>（manual）← 仅存在 handoff
- …
```

- 计数行是唯一新增的顶层变化；分组、排序与条目字段保持 v1 语义。
- 台账行（修订、交接、替代、撤回、复发、冻结）只在对应字段存在时出现；旧意见输出与 v1 内容等价。
- 纯函数、无时钟、无随机数；`|` 与换行仍走 `escapeMdInline`（`src/shared/feedback-md.ts:21`）。
- 按状态过滤用 §12 的 `view` 参数或 `handoff.md`，不靠 MD 分区。

### 13.2 交接文档 `handoff.md`

- `GET /api/feedback/handoff.md`：**只读**，只含 `open` 意见，`Content-Type: text/markdown`。
- 标题 `# 待办交接`，首行 `<!-- vibe-review src=<sha256(JSON)> -->` 供核对来源。
- 每条带完整定位与「⚠ 需复核」标注（同 v1 的锚点判定文案）。
- **不落盘为第二个文件**，避免与 `feedback.md` 形成两条真值；每次请求由当前 JSON 现算。
- 读取该端点**不记交接**。

---

## 14. API 契约与信任边界

### 14.1 端点

| 方法 / 路径 | 用途 | 客户端可提交 | 服务端强制 |
| --- | --- | --- | --- |
| `GET /api/feedback?view=` | 全量或按状态筛选 | — | `view` 白名单 |
| `GET /api/feedback/handoff.md` | 只读交接文档（仅 open） | — | 不写任何文件 |
| `POST /api/feedback` | 新建 / 编辑 / 状态流转 / 新建时复发关联 | 既有字段、`status?`、`recurrenceOf?`、`expectedRevision?` | 新建恒 `open`；生成 `created`；拒绝台账字段；已交接锁定锚点 |
| `POST /api/feedback/:id/handoff` | 单条显式交接 | `{channel: 'manual'}` | 仅 `open`；`channel` 必须为 `manual`；单调 |
| `POST /api/feedback/:id/supersede` | 显式替代 | `{by, expectedRevision?}` | §9 全部约束 |
| `POST /api/feedback/:id/withdraw` | 撤回 | `{expectedRevision?}` | §10 |
| `DELETE /api/feedback/:id` | 删除 | `{expectedRevision?}` | §3.1 |

### 14.2 状态码

| 码 | 场景 |
| --- | --- |
| 400 | 值域无效、非法状态转换、混合意图、禁止字段、无效引用（目标不存在）、非法 `view`、非法 `channel` |
| 403 | 非同源 / 非回环 Host |
| 404 | 目标意见不存在 |
| 409 | 冻结、删除门禁、交接状态不符、撤回不可用、已被替代、B 已有前任、锚点已锁、版本冲突 |
| 413 | 请求体超限 |

409 响应体统一 `{error, code}`，`code ∈ {FROZEN, IMMUTABLE, NOT_DELETABLE, NOT_WITHDRAWABLE, NOT_OPEN, ALREADY_SUPERSEDED, PREDECESSOR_CONFLICT, ANCHOR_LOCKED, REVISION_CONFLICT, INVALID_REFERENCE}`，便于 UI 给出下一步。

### 14.3 信任边界

- **所有写端点**复用现有拦截：Host 回环、`Origin` 与本次 Host 一致、1MB 上限（F6）；新端点不得绕开。
- **服务端生成**：`id`（新建时）、`createdAt`、`updatedAt`、`verifiedAt`、`revision`、`handoff`、`history`、`supersededBy`、`supersedes`、`withdrawnAt`。
- **客户端禁止注入**：上述任一字段出现在请求体 → 400 `CLIENT_FORBIDDEN_FIELD`（静默忽略会让调用方误以为生效）。
- **保留未知落盘字段**：读路径保留未识别的键，写路径原样带回，避免版本回退丢字段；未知字段不参与任何判定。
- `jsxAnchor` 的文件/范围/哈希只来自构建期 manifest（`buildJsxAnchor`，`src/shared/jsx-manifest.ts:111`）；客户端只提交 `definitionId` + 实例。
- 路径参数 `id` 只解码一次；非法编码 400，不抛 500。
- 引用完整性在服务端校验，不做「先写后修」。
- 只写 `<review>/`，不新增 sidecar，不写被审源码。

---

## 15. 执行顺序与原子性

单个请求只表达一种意图；校验顺序固定，避免半途失败：

```
Host / Origin
 → 体积 / JSON 解析
 → schema 校验（含禁止字段）
 → 目标存在性
 → 冻结检查（终态仅允许 no-op）
 → 意图互斥（status / handoff / supersede / withdraw 至多一种）
 → 状态转换合法性
 → 锚点锁检查（已交接禁止普通编辑改锚）
 → 引用校验（by / recurrenceOf）
 → 构造新记录（history / revision / handoff）
 → 一次原子提交 JSON
 → 投影 MD（失败不回滚，下次读取自愈）
```

| 组合 | 允许 | 说明 |
| --- | --- | --- |
| 编辑正文 + 状态流转 | 是 | v1 行为，追加 `status` 事件 |
| 编辑正文 + 交接 | 否 | 先编辑，再单独交接 |
| 交接 + 替代 / 撤回 | 否 | 各自独立请求 |
| 替代 + 状态流转 | 否 | 400 混合意图 |
| 批量任何操作 | 本批不做 | 见 §20 |

---

## 16. 兼容与迁移

| 场景 | 行为 |
| --- | --- |
| v1 意见（无台账字段） | 原样可读；ID、状态、锚点、文件字节不变；`revision` 视为 0；`handoff` 视为无 |
| 旧 `open`（无台账来源） | **交接状态未知**：禁止物理删除，允许撤回以取消 |
| 旧意见已有 `agentReply` 或非 `open` | 视为曾交接：禁止删除，允许撤回（限 `open`/`fixed`） |
| v1 之前的异构 schema | 维持 Q3：拒绝启动、提示 `--force-reset`、原件字节不变 |
| 首次写某条旧意见 | 只给该条补 `revision`/`history`，不批量重写其它条，**不补 `created`** |
| 新版本写入后旧版本读取 | 降级不受支持：旧版遇到 `withdrawn`/`superseded` 会按 Q3 报错并保留原件（fail-loud） |
| 未知字段（更高版本写入） | 读回保留并原样回写（§14.3） |
| `--force-reset` | 行为不变：备份到 `~/tmp` 并校验字节后才清空 |

不新增迁移命令、不批量补字段、不改旧文件；可选的启动提示（「N 条旧意见按交接状态未知处理」）只打印，不写盘。

---

## 17. UI 范围（已交付）

| 元素 | 实际行为 |
| --- | --- |
| 视图切换 | 待修复 / 待复核 / 历史 / 全部四个页签，默认全部；叠加「只看需复核」开关。 |
| 交接按钮 | 仅未交接的 `open` 意见显示；调用单条交接端点，`manual`。 |
| 撤回按钮 | 仅 `canWithdrawNote` 通过时显示；二次确认后调用撤回端点。 |
| 替代按钮 | 在 `open` 意见上从同合成其它 `open` 意见中选接替方，二次确认后调用替代端点。 |
| 复发入口 | 新建表单提供「复发关联（可选）」，候选仅限已验证意见。 |
| 编辑入口 | 仅 `open` / `fixed` 可编辑；终态不显示编辑按钮。 |
| 删除按钮 | 仅 `canDeleteNote` 通过时显示；其余情况不渲染，避免误点。 |
| 台账信息 | 展示修订号、交接、替代、撤回、复发、冻结；只读。 |

未在 UI 提供：批量交接、剪贴板自动确认、重新定位、页面重建（§20）。

---

## 18. 实施顺序

| 阶段 | 内容 | 门槛 |
| --- | --- | --- |
| 1 | 类型、校验器（含未知字段保留与禁止注入）、状态枚举、`ledger.ts` 判定、`created` 事件 | 旧文件字节不变；typecheck / build |
| 2 | 交接、删除门禁、撤回 | §3.1 全表可测；现有删除用例仍通过 |
| 3 | 修订历史、终态冻结、锚点锁 | 已交接编辑留痕；终态写请求 409 |
| 4 | 替代、复发 | 替代原子；同元素独立意见共存 |
| 5 | 视图筛选、`feedback.md` 计数行、`handoff.md` | MD 幂等；`view` 白名单；handoff.md 只读 |
| 6 | UI 最小范围 | 与端点行为一致；无 console error |

先做数据与判定，再做端点，最后做 UI 与投影，避免前端先定口径、后端反复改。

---

## 19. 测试契约

本文不新增测试代码。已落地的用例复用现有隔离设施，编号与[测试设计](feedback-ledger-test-design.md)对齐。

### 19.1 必测契约

| 契约 | 断言面 |
| --- | --- |
| 编辑沿用原 ID，`createdAt` 不变 | JSON |
| 已交接后编辑保留前后值与时间 | `history[].before/after/at` |
| `fixed` 不自动 `verified`；终态写请求 409 | API + JSON |
| 同元素独立意见共存，不自动替代 | JSON 两条共存 |
| 替代两条记录一次原子提交，失败字节不变 | 注入 rename 失败 |
| 已交接不可删、可撤回；可确认未交接可删 | DELETE 200/409 |
| 旧 `open`（交接状态未知）删除 409、撤回 200 | DELETE / withdraw |
| 有 `agentReply` 的旧意见删除 409 | DELETE |
| 待办只含 `open`；`view` 三态正确 | `?view=` 与 `handoff.md` |
| 复发只能关联已验证 | POST 409/400 |
| 新端点同源校验 | 伪造 Host/Origin 403 |
| 被审源码零写入 | 目录哈希 |

### 19.2 契约用例（已落地）

| 编号 | 场景 | 期望 |
| --- | --- | --- |
| H-01 | 单条交接后 DELETE | `handoff.channel='manual'`；DELETE 409 |
| H-02 | 读取列表 / 生成 MD / 复制文本 | **不产生** `handoff` |
| H-03 | 重复交接 | `firstAt` 不变，`lastAt` 更新 |
| H-04 | 旧意见有 `agentReply`、无 `handoff` | DELETE 409 |
| H-05 | 旧 `open` 无任何证据 | DELETE 409；withdraw 200 |
| H-06 | 新版本创建、未交接、open、未引用 | DELETE 200（现有行为） |
| H-07 | 已交接后普通 POST 改锚点 | 409 `ANCHOR_LOCKED` |
| H-08 | 未交接新意见普通 POST 改指纹 | 成功（v1 兼容） |
| H-09 | 复发指向未验证 / 不存在 | 409 / 400 |
| H-10 | 旧项再次替代 / 接替方已有前任 | 409 |
| H-11 | 撤回 `open`/`fixed` 已交接意见 | 200；终态后不可编辑、不可删 |
| H-12 | 直接改 JSON 追加未知字段 | 读回保留，不被服务丢弃 |

### 19.3 已同步调整的现有用例（已落地）

- `test/unit/validate.test.ts`：枚举断言加入 `withdrawn` / `superseded`，状态机断言补两个终态无出边。
- `test/e2e/jsx-anchor.test.ts`：`mdBlock` 改为按 `#{3,4}` 切块，兼容两种标题层级。
- `test/unit/md.test.ts`：**未改**。实现最终保持 v1 的 `##` 分组 / `###` 条目版式，台账状态由顶部计数行与每条 `- 状态：` 行体现，因此原有分块断言继续成立（见 `src/shared/feedback-md.ts`）。
- 新增用例：`test/unit/ledger.test.ts`、`test/integration/ledger.test.ts`、`test/integration/ledger-atomic.test.ts`、`test/integration/ledger-revision.test.ts`、`test/e2e/ledger.test.ts`，覆盖 §19.1 与 §19.2 的契约。

### 19.4 运行约束

```sh
mkdir -p "$HOME/tmp"
npm run typecheck
npm run build
TMPDIR="$HOME/tmp" npm test
```

- 临时文件只用 `~/tmp`；E2E 用 `--port 0` 或空闲端口。
- 一律 `--review-dir ~/tmp/vr-ledger-<随机>`，禁止碰 `examples/review-animation/review/` 等真实反馈。
- 不主动结束占用 4400 的进程，不自动拉起浏览器。

---

## 20. 交付边界：已实现与仍为提案

| 事项 | 状态 | 说明 |
| --- | --- | --- |
| 台账视图与「只看需复核」 | **已交付** | 待修复 / 待复核 / 历史 / 全部四个页签，叠加锚点复核过滤；服务端 `?view=` 同口径。 |
| 独立复核工作流 | 提案 | 按原因分组、批量处理等；不改变待办定义。 |
| 复制单条交接内容 | 提案 | **复制不记交接**；若日后要记，需重新审定。 |
| 批量交接 | 提案 | 本批只允许单条 `manual`。 |
| 剪贴板自动确认 | 提案 | 与「显式确认」冲突，需产品验证。 |
| 显式重新定位 | 提案 | 本批已交接意见锚点锁定，普通编辑改锚 409。 |
| 页面内手动重建（P1） | 提案 | 与台账解耦，绝不写 `feedback.json`。 |
| 历史裁剪 | 提案 | 本批明确**不裁剪**。 |

---

## 21. 仍待产品验证

| # | 事项 | 现状 | 影响 |
| --- | --- | --- | --- |
| 1 | 撤回后是否需要重开路径 | 本批撤回为终态 | 如需重开，走新建 + `recurrenceOf` |
| 2 | 交接是否需要在 `fixed` 上可用 | 本批仅 `open` | 影响「补交修改」场景 |
| 3 | 复制文本是否应记交接 | 本批明确不记 | 复制后仍可删除；与「避免删掉曾交付反馈」存在张力 |
| 4 | `feedback.md` 是否按状态分区 | 实现保持 v1 版式，只加计数行 | 过滤走 `view` / `handoff.md`；如需分区再单独立项 |
| 5 | 未知字段保留的边界 | 本批保留并回写 | 需确认是否对未知字段做长度/类型上限 |

---

## 22. 验收

首轮独立版本回归与最终独立 QA 均为 416 项通过、0 失败、0 跳过，`npm run typecheck` 与 `npm run build` 通过；`expectedRevision` 显式 `null` 等值域边界包含在内，并发与原子性边界已收口。以下场景由真实 CLI 与 Playwright 输入覆盖：

1. 第一幕建意见 → 单条交接 → Agent 标 `fixed` → 人工 `verified` → 终态不可编辑、不可删除。
2. 第二幕同元素两条独立意见共存；显式替代后只有后一条进入待办，前一条在历史中可查且不可删。
3. 已交接意见撤回后退出待办、记录保留；新版本创建且未交接的误建意见可删除；旧 `open` 删除被拒、可撤回。
4. 已验证意见复发：新 ID 关联原 ID，待办只含新问题。
5. `GET /api/feedback?view=todo|review|history` 与 `handoff.md` 集合正确；读取与生成 MD 不产生交接。
6. 全程 `git diff <示例>/src` 为空；`feedback.json` 始终合法；`feedback.md` 重复渲染字节相同。

复现方式见[测试复现指南](../test/README.md)。
