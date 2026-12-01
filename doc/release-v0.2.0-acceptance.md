# v0.2.0 独立全量验收记录

> 角色：独立验收（非实现者）。只读产品、源码与仓库测试；本轮唯一写入是本文档。临时脚本与输出放在 `~/tmp`。
> 依据：[AGENTS](../AGENTS.md)、[README](../README.md)、[发布流程](release-process.md)、[需求规格 §6.6–6.7](REQUIREMENTS.md)、[意见处理与元素定义定位](feedback-resolution-and-anchors.md)、[实现设计](feedback-resolution-and-anchors-design.md)、[测试设计](feedback-resolution-and-anchors-test-design.md)、[台账](work-log.md)、[测试复现指南](../test/README.md)。
> 结论日期：2026-12-01。

---

## 0. 结论

**验收不通过（存在可复现的契约偏差，构成验收阻塞）。**

自动化命令全部通过：`npm run typecheck` 与 `npm run build` 退出码 0，`TMPDIR="$HOME/tmp" npm test` 为 **468 通过 / 0 失败 / 0 跳过**（退出码 0），52 条 R6-RESOLUTION 专项用例 **52 通过**。但独立读审与 `~/tmp` 探针发现两处与已冻结裁决（[协调裁决 §定义级定位安全口径](feedback-resolution-and-anchors.md#协调裁决以本条为准解决实现设计-15-与测试设计-9-的未定项)）不一致的行为，且都能在真实浏览器中复现：

1. **实例无法确认时仍点亮当前定位并允许跳转**（决策 2、实现设计 §5.4「歧义触发条件」第 2 条）。
2. **不同标签上的同名稳定标识不被判为重复**，并据此把「定义内容已变化」续认为 `edited`（裁决要求标识「可信、唯一」；实现设计「重复 id」一行未限定同标签）。

按[发布流程 §2.1](release-process.md#21-强制规则)，失败必须修复并复验，不能以「全量命令通过」代替已确认语义的逐条核对。因此本记录**不给出通过回执**，也不宣称封板。

---

## 1. 候选快照（可复核）

| 项 | 值 |
| --- | --- |
| 分支 | `dev` |
| 基线提交 | `0baa8c1`（v0.1.0 封板提交） |
| 工作区（验收开始时，未含本文档） | 30 个已跟踪文件被修改、26 个未跟踪文件；`git status --porcelain` 共 53 条 |
| 版本 | `package.json` 与 `package-lock.json` 根 `version` 均为 `0.2.0` |
| 远端 | `git remote -v` 无输出（未配置远程） |

复核命令（同一候选树两次执行结果一致，运行前后各执行一次）：

```sh
git rev-parse HEAD
git status --porcelain=v1 | wc -l
{ git ls-files -m; git ls-files -o --exclude-standard; } | sort -u | xargs sha256sum | sha256sum
```

本记录对应的候选树内容摘要为 `b84c13e8a924b113b00f06b70cc5a4f82f9bcf79144f1e7224ec435123cd34dd`：对上述 56 个改动/新增文件的 `sha256sum` 输出再取 `sha256`，**不含本文档**（本文件是本轮唯一新增的产物，写完后复核时需把它从清单里排除）。验收命令执行前后该摘要相同，说明测试与探针没有改动候选树。

被审示例与真实反馈的字节在验收前后一致：

```sh
sha256sum -c <(sha256sum examples/review-animation/src/*.tsx examples/review-animation/timeline.json)
sha256sum examples/review-animation/review/feedback.json
```

示例源码与时间轴全部 `OK`；`review/feedback.json` 为 `37517e5f…b570`，时间戳未变。未提交、未打标签、未推送。

---

## 2. 全量命令与计数

命令与[发布流程 §6.2](release-process.md#62-全量命令可复现)一致，`TMPDIR` 指向 `$HOME/tmp`。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm run typecheck` | 0 | 无诊断输出 |
| `npm run build` | 0 | 生成 `dist/`，复制 `preview/` 与 `ui/` |
| `npx playwright install chromium` | 0 | 浏览器已就绪 |
| `npm test` | 0 | **tests 468 / pass 468 / fail 0 / cancelled 0 / skipped 0 / todo 0**，用时约 49.3 s |

分套件计数（同一次候选树）：

| 套件 | 用例数 |
| --- | --- |
| `test/unit/*.test.ts` | 164 |
| `test/integration/*.test.ts` | 196 |
| `test/e2e/*.test.ts` | 108 |

52 条 R6-RESOLUTION 专项用例单独复跑：

```sh
node --test test/unit/anchor-resolution.test.ts test/integration/complete-reopen.test.ts \
  test/e2e/anchor-resolution.test.ts test/e2e/resolution-status.test.ts test/e2e/resolution-draft.test.ts
```

结果：**tests 52 / pass 52 / fail 0 / skipped 0**，退出码 0。分文件为单元 12、集成 22、E2E 5 + 7 + 6。

补充核对：`npm ci --dry-run` 退出码 0，锁文件可复现安装。

---

## 3. 390 帧基线核对（独立留证）

在 `~/tmp` 的示例副本（源码与时间轴从仓库复制，`node_modules` 软链复用）上启动独立服务（端口 0、独立 `--review-dir`），在真实浏览器中读取：

| 项 | 实测 |
| --- | --- |
| 合成选项文案 | `ReviewDemo-16x9 · 1920×1080 · 390f` |
| 帧读数 | `0`（初始帧） |
| 控制台错误 | 0 |

仓库内四个 E2E 已按 390 帧校准（`TOTAL = 390`、`ACT1_FRAMES = 90`），相关用例全部通过，包括「合成规格为 … 390 帧」「时间轴两条镜头带为 A1 90 帧、A2 300 帧（0–90 / 90–390）」「锚定边界 89 属于 A1、90 属于 A2」。`test/README.md` 与 `doc/TEST-DESIGN.md` 的 390 / 90 / 300 描述与实现一致。

**与台账记录的差异**：台账与发布流程把上一轮唯一失败项 `test/e2e/ledger.test.ts` 的 L08-02 归因为「仍按旧的『标已修 → 已验证』流程断言，与两态口径冲突」。实测该用例仍然走「交接 → 标已修 → 已验证」的旧流程，并且**通过**；它此前的失败来自 600 → 390 的帧基线（`TOTAL` 已校准为 390），不是状态语义冲突。该归因与实际证据不符，建议在封板记录中更正。此差异不改变「0 失败」的计数，但影响验收依据的准确性。

本轮未重启此前被用户停止的动画验收任务，也未使用其历史结论。

---

## 4. 独立读审与探针验证

### 4.1 已验证符合契约的部分

| 场景 | 方法 | 结果 |
| --- | --- | --- |
| 完成回执基本路径 | 进程内服务 + 真实 HTTP | 未交接的 `open` 可直接完成：`200`、`status=fixed`、`revision+1`、`createdAt` 不变、写入 `agentReceipt` |
| 陈旧版本完成 | 同上 | `409 REVISION_CONFLICT`，`feedback.json` 字节不变，仍为 `open` |
| 重复完成 | 同一版本连续提交；8 路并发 | 后到者全部 `409`；只有 1 条回执、1 条 `status` 事件，最终 `revision=2` |
| 完成与编辑并发 | 同时发出 | 恰一方 `200`、另一方 `409`，JSON 合法，无残留临时文件 |
| 已完成再完成 | — | `409 NOT_OPEN`，不回到待办 |
| 重开 | `POST /:id/reopen` | `fixed → open`、`revision+1`、保留回执与 `agentReply`；未修正再重开 `409 NOT_FIXED` |
| 终态冻结 | `withdrawn` 后重开 / 完成 | 均 `409 FROZEN` / `NOT_OPEN`，状态与字节不变 |
| 回执值域 | 缺 `summary`、缺 `expectedRevision`、负数、小数、空白摘要 | 全部 `400 INVALID_INPUT`，状态不变 |
| 同源校验 | 跨源 `Origin`、伪造 `Host` | 均 `403` |
| 原子写失败 | 将 review 目录临时置为只读后完成 | `500`，`feedback.json` 字节不变，状态仍 `open`，无 `.tmp` 残留；恢复后可重试成功 |
| 旧数据零迁移 | 构造 v1 旧记录（含未知字段）后启动 | 读取后文件字节不变；未知字段在读回时保留；`todo` 只含旧 `open` |
| 未知状态 fail-loud | 构造未知 `status` 后启动 | 明确报错并保留原件，未按待办处理 |
| 删除 / 撤回门禁 | 旧 `open`（无台账来源） | 删除 `409 NOT_DELETABLE`；撤回 `200` 并置 `withdrawn` |
| 替代 | 两条 `open` 显式替代 | 旧项 `superseded` 且带 `supersededBy`，新项带 `supersedes`，旧项退出待办；替代后删除被引用方 `409` |
| 定位七态（纯函数） | 真实扫描器 + `resolveAnchor` | 行移 `moved`、仅格式变化 `formatted/format-only`、manifest 缺失 `build-unavailable`、旧锚点无结构键 `structure-unavailable`（内容不变时仍 `exact`/`moved`）、同构兄弟 `ambiguous`、重复 id（同标签）`ambiguous`、删除后同类剩余 `unresolved`、富上下文替换 `unresolved`、快路径重复 `ambiguous`、同上下文不同内容多候选 `ambiguous` |
| 解析只读 | 比较调用前后的锚点 JSON | 完全一致，不改写已存锚点 |

### 4.2 发现 1（阻塞）：实例无法确认时仍显示当前定位并允许跳转

**契约**：[实现设计 §5.4](feedback-resolution-and-anchors-design.md) 的「歧义触发条件」第 2 条规定 `instance == null`（含仅有 `cssPath`）即提示重新点选且不点亮任何实例；[协调裁决](feedback-resolution-and-anchors.md#协调裁决以本条为准解决实现设计-15-与测试设计-9-的未定项)写明「定义可定位**不等于**实例可以定位；实例无法确认时，**不得点亮别的实例**或使用旧跳转」。

**实测**：只有 `css-path` 实例线索的元素（夹具中共享祖先下的 `<rect>`，无 `data-review-id`、无 `key`），保存后重新加载，条目显示 `精确 JSX`、`当前定义` 与跳转/复制入口，没有「重新点选」提示；控制台无错误。纯函数层同时给出 `definition.status = exact`、`jump = allowed`，而 `instance.ambiguous = true`。

**根因（读审）**：`src/shared/jsx-manifest.ts:251` 只把 `instance.ambiguous` 算出来，`resolveAnchor` 的 `jump` 仅由定义状态决定；`src/ui/NotesPanel.tsx:784` 的 `jumpAllowed` 只判 `resolution.jump === 'allowed'`，从不读 `instance.ambiguous`。全仓库没有一处使用该字段。同一节还要求「UI 必须如实显示『实例按创建时记录，未在当前构建复核』」，`instance.verification` 在 UI 与 `feedback.md` 中也都没有呈现。

**更严重的同源表现（浏览器实测）**：在独立夹具副本中先锚定两个源码完全相同的兄弟 `<circle>` 之一，然后删除被锚定的那个定义、保留另一个，重启工作台后该条目显示 **`已移动`**，并提供跳转到**剩下的那个兄弟**的位置——正是裁决禁止的「点亮别的实例」。纯函数同样返回 `moved` + `jump: allowed`，`instance.ambiguous` 仍为 `true`。

**影响**：审阅者会把意见当成仍然有效并跳到另一个元素；定位失效的提示被掩盖。该行为不在任何现有用例中：L-01 用的是带 `data-review-id` 的元素，L-04 用的是两个同构兄弟（在定义层就判 `ambiguous`），因此「唯一定义 + 仅 `cssPath` 实例」这条路径无人覆盖。

### 4.3 发现 2（阻塞）：不同标签上的同名稳定标识不被判为重复

**契约**：[实现设计](feedback-resolution-and-anchors-design.md) 的「重复 id」一行写「两个宿主元素带相同 `data-review-id` → 身份不唯一 → `ambiguous`」，未限定同标签；裁决要求使用「**可信、唯一**的元素自身稳定标识」。

**实测**（真实扫描器 + `resolveAnchor`，并在浏览器中复现）：

- 原 `<circle data-review-id="anchors-stable" …>` 完全不变，另在别处新增 `<rect data-review-id="anchors-stable" …>`：结果为 **`exact`**，跳转可用，浏览器显示 `精确 JSX`，没有任何重复或冲突提示。
- 原 `<circle>` 内容已改（`fill` 变化），同时 `<rect>` 带同一个 `data-review-id`：结果为 **`edited` + `content-changed`**，并指向 `<circle>`，即用「并不唯一的标识」确认了身份。
- 对照：同标签重复 id（两个 `<circle>` 同 id）正确返回 `ambiguous`。

**根因（读审）**：`src/shared/jsx-manifest.ts:277` 的重复检测是 `defs.filter((d) => sameTag(d) && d.stableId === stableId)`，把不同标签的同一个 id 排除在「重复」之外；`identityAgrees`（第 296 行）同样按同标签过滤。结果是跨标签的同名标识既不算重复，也不阻止它被当作唯一身份。

**说明**：设计文本没有显式写出「跨标签也算重复」，但裁决的「唯一」与设计「重复 id」一行都不支持按标签放宽；实现选择的是更宽松的一侧，且没有在文档中登记这一取舍。

### 4.4 观察项（不单独构成阻塞，但需要裁决）

1. **跨作用域唯一同字节候选会被判为 `moved` 并跳转。** 对没有自身稳定标识的元素，删除原定义后，若构建中另一处（不同文件、不同父属性）存在字节完全相同的定义，纯函数返回 `moved` + `jump: allowed` 并指向新位置。实现设计 §5.3 第 2 步与「组件移动」一行明确允许「同哈希跨文件命中且候选唯一 → `moved`」，因此**未超出书面设计**；但裁决同时要求「内容 + 说明充分的作用域」共同证明移动，而第 2 步在候选唯一时并不检查 `contextKey`。这两条口径需要裁决方明确以哪一条为准。
2. **React `key` 没有作为身份证据。** 设计把 React key 与 `data-review-id` 并列为元素自身稳定标识，但扫描器只把字面量 `data-review-id` 写入 `stableId`（`src/server/jsx-manifest.ts:208`、`233`）；`key="hero"` 的元素在内容变化后返回 `unresolved`，无法判 `edited`。该偏差偏安全（宁可不点亮），但属于未实现的设计能力，也没有任何用例覆盖。
3. **`readManifest` 拒绝 `version: 2`。** `src/server/jsx-manifest.ts:456` 只接受 `version === 1`，而共享层 `lookupDefinition`/`resolveAnchor` 接受 1 与 2，设计写明「`readManifest` 接受 `version: 1` 与 `2`」。当前写入的 manifest 恒为 `version: 1`，运行期无影响；属于实现与设计的窄化。
4. **测试设计矩阵与落地用例的覆盖差。** 测试设计列出 67 条用例，本轮实际落地 52 条；`S-01`、`H-01…H-06`、`P-01…P-07` 等由既有套件以不同编号覆盖（台账、交接导出、源码零写入），但 `L-06`、`L-08`、`L-10…L-24` 中的多数没有独立用例。裁决点名必须覆盖的四类反例中，「删除但同类剩余」「相同定义候选」「重复 id（同标签）」「共享祖先」已由单元 R-05…R-08 覆盖；「富上下文删除/替换」「无自身身份的内容变化」「快路径重复」「同上下文不同内容」仅由本轮探针验证，没有进入仓库用例。发现 1 恰好落在这一覆盖空档里。
5. **UI 仍保留 `已验证` / `已驳回` 入口**（`src/ui/NotesPanel.tsx:451`），因此 L08-02 的旧流程断言仍能通过。这与「日常两态、无强制人工确认」不冲突（两态路径 `/complete` 独立可用），但说明「旧历史可读」与「旧流程仍可点击」在界面上没有区分。

---

## 5. 只读边界与隔离

- 产品源码、测试、夹具、示例与真实 `review/` 均未修改；候选树摘要与示例哈希在验收前后一致（见 §1）。
- 所有探针在 `~/tmp` 的独立副本上运行：示例副本与夹具副本各自建目录，`review` 目录用 `mkdtemp` 唯一命名，服务一律 `port: 0`，浏览器 headless，交互只用 `page.mouse` / `page.fill` 等真实输入。
- 未读取或修改 `examples/review-animation/review/` 的实际反馈；未重启、未停止任何既有预览（验收期间本机 4400 端口存在用户自己的监听，未触碰）。
- 未提交、未打标签、未推送；仓库无远程。

---

## 6. 复现要点

```sh
mkdir -p "$HOME/tmp"
export TMPDIR="$HOME/tmp"
npm ci
npm run typecheck
npm run build
npx playwright install chromium
npm test
```

- 52 条专项：见 §2 的 `node --test` 命令。
- 发现 1：用真实扫描器为「共享祖先下的无标识 `<rect>`」建锚点，或在独立夹具副本里删除被锚定的同构兄弟后重启，读取条目上的徽标、`当前定义` 与跳转入口；也可直接调用 `resolveAnchor({anchor, manifest})` 检查 `jump` 与 `instance.ambiguous` 是否一致。
- 发现 2：对同一份源码调用 `scanFile` 建 manifest，让一个 `<circle data-review-id="x">` 与一个 `<rect data-review-id="x">` 共存，再对 circle 的锚点调用 `resolveAnchor`，观察返回 `exact` / `edited` 而非 `ambiguous`。

---

## 7. 验收结论

| 条件 | 结果 |
| --- | --- |
| §6.2 全量命令 0 失败、0 跳过 | **满足**（468 / 0 / 0） |
| §6.3 390 帧基线独立核对 | **满足**，但与台账记录的失败归因不符（见 §3） |
| §6.4 兼容性（旧数据、未知字段、未知状态、终态、源码字节） | **满足** |
| 两态与完成回执、重开、并发、原子性 | **满足** |
| 定义级定位安全口径（裁决逐条） | **不满足**：发现 1、发现 2 |
| 不修改源码/测试/断言/示例，不提交推送 | **满足** |

结论：**验收不通过，存在验收阻塞**。阻塞项为 §4.2 与 §4.3，均给出可复现步骤与契约出处；修复后须重跑全量命令与 52 条专项，并补上覆盖「唯一定义 + 仅 `cssPath` 实例」与「跨标签同名稳定标识」的用例（按阶段 4–6 的独立测试与实现分工，本轮不代写）。§4.4 的观察项需由裁决方确认口径后再决定是否进入本版。

---

## 8. 复验（修复后候选，2026-12-01）

> 本节在保留上文 §0–§7 原否决证据的前提下新增，不回改旧结论。角色仍为非实现方独立复验；本轮唯一写入仍是本文件，探针与输出放在 `~/tmp`。

### 8.1 候选快照

| 项 | 值 |
| --- | --- |
| 分支 / 基线提交 | `dev` / `0baa8c1` |
| 工作区（复验开始时） | 30 个已跟踪文件被修改；`git status --porcelain` 共 53 条（含未跟踪目录条目） |
| 改动文件清单 | 30 个已跟踪 + 26 个未跟踪文件，共 56 个 |
| 内容摘要 | `63fc9559f9154995b4af8b5645be21bd8bd9a180cdde8919bdc334595bc23cbc`（对上述 56 个文件的 `sha256sum` 输出再取 `sha256`，**不含本文档**） |
| 版本 | `package.json` / `package-lock.json` 根 `version` 仍为 `0.2.0` |
| 远端 | `git remote -v` 无输出 |

相对上一轮验收，内容发生变化的文件为：`src/shared/jsx-manifest.ts`、`src/shared/feedback-md.ts`、`src/server/jsx-manifest.ts`、`src/ui/NotesPanel.tsx`、`test/unit/anchor-resolution.test.ts`、`test/e2e/anchor-resolution.test.ts`、`test/e2e/anchor-helpers.ts`、`test/support/anchor-resolution.ts`、`test/fixtures/anchor-resolution/src/index.tsx`，以及若干文档。示例工程源码与时间轴字节未变，`review/feedback.json` 仍为 `37517e5f…b570`、时间戳未变。

复核命令：

```sh
git rev-parse HEAD
git status --porcelain=v1 | wc -l
{ git ls-files -m; git ls-files -o --exclude-standard; } | sort -u | grep -v 'doc/release-v0.2.0-acceptance.md' | xargs sha256sum | sha256sum
```

### 8.2 全量命令与计数

`TMPDIR="$HOME/tmp"`，命令与[发布流程 §6.2](release-process.md#62-全量命令可复现)一致。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm run typecheck` | 0 | 无诊断 |
| `npm run build` | 0 | 生成 `dist/` |
| `npm test` | 0 | **tests 485 / pass 485 / fail 0 / cancelled 0 / skipped 0 / todo 0**，用时约 53.9 s |

分套件：单元 174、集成 196、E2E 115。相对上一轮 468 项，新增 17 项（V 用例）。

专项复跑（5 个文件）：`node --test test/unit/anchor-resolution.test.ts test/integration/complete-reopen.test.ts test/e2e/anchor-resolution.test.ts test/e2e/resolution-status.test.ts test/e2e/resolution-draft.test.ts` → **69 通过 / 0 失败 / 0 跳过**，退出码 0（单元 22、集成 22、E2E 12 + 7 + 6）。

旧四组 390 帧回归单独复跑：`example-review` 14/14、`example-act2-edges` 11/11、`jsx-anchor` 9/9、`ledger` 6/6，均 0 失败。

仓库内 V 用例共 17 条（单元 10、E2E 7，含 V-02b / V-02c 与阳性对照 V-10 / V-11），全量运行中全部通过。

### 8.3 两处原否决的复核

**发现 1（实例无法确认时仍点亮）——已修复。** 独立浏览器探针（真实鼠标、夹具副本到 `~/tmp`、独立 `--review-dir`、`--port 0`）在只得到 `css-path` 实例线索的元素上保存并重载后测得：不显示「当前定义」、无跳转/复制按钮、出现「实例按创建时记录，未在当前构建复核」与「需重新点选」提示，控制台 0 错误。纯函数层 `instance.ambiguous = true` 时 `jump` 一律为 `disabled`，`NotesPanel`（`instanceUnconfirmed`）与 `feedback-md.ts` 都消费了该字段。

**发现 2（跨标签同名 `data-review-id` 不判重复）——已修复。** 在副本里让 `<circle data-review-id="anchors-stable">` 与 `<rect data-review-id="anchors-stable">` 共存后重启，浏览器显示「需重新点选」、无「精确 JSX」徽标、无跳转；circle 内容同时改动时也不判「定义内容已变化」。重复检测已改为全 manifest 范围（`src/shared/jsx-manifest.ts` 的 `sameIdAnywhere`），快路径命中不再覆盖跨标签重复。

### 8.4 裁决 C / E 的独立核对

| 裁决 | 探针 | 结果 |
| --- | --- | --- |
| C 无稳定标识不得跨组件续认 | 删除原定义，另一文件放唯一同字节定义 | `unresolved`、`jump=disabled`，提示作用域不可比 |
| C 同上，同文件但父属性不同 | 同文件换父属性后放同字节定义 | `unresolved`、`jump=disabled` |
| E 服务端 manifest 兼容 | `readManifest` 读 v1 / v2 / v3 / 缺 `definitions` / `definitions` 为数组 / `null` / 字符串根 | v1、v2 可用；其余全部 `null`，不抛错 |
| E 解析层畸形 manifest | `resolveAnchor` 传 `definitions: []`、`null`、字符串、`version: 3`、`null` 根、数组根 | 一律 `build-unavailable`，`jump=disabled`，不抛错 |

### 8.5 L-06 / L-08 / L-10…L-24 的逐项核对

纯函数探针使用产品真实扫描器 `scanFile` 与 `resolveAnchor`；浏览器证据用真实鼠标。下表「依据」列为实际观察到的事实。

| 用例 | 依据 | 结果 |
| --- | --- | --- |
| L-06 历史终态不提供当前定位 | `src/ui/useNotes.ts` 在 `note.status !== 'open'` 时直接返回 `null`；S-05 / L-02 / F-03 用例通过 | 满足 |
| L-08 仅格式变化 | 单元 R-03 通过；探针 `formatted` + `change=format-only`；带 `data-review-id` 时 `jump=allowed`，仅 `cssPath` 时按裁决 A 禁用跳转 | 满足 |
| L-10 同定义 3 实例 | 定义唯一 → `exact`；`react-key` 实例在定义 `exact` 时 `instance.ambiguous=false` | 满足 |
| L-11 实例无 key / 无 id | 定义 `exact`，但 `instance.ambiguous=true`、`jump=disabled` | 满足（裁决 A） |
| L-12 共享祖先 id 下两子元素 | 两条定义各自 `exact`；实例仅 `cssPath` 时 `jump=disabled`，不串位 | 满足 |
| L-13 manifest 缺失 | `build-unavailable`、`jump=disabled`、保留原位置为历史 | 满足 |
| L-14 内容变化 + 唯一自身 id | `edited` + `content-changed`、`jump=allowed` | 满足 |
| L-15 源码零写入 | `jsx-anchor.test.ts` 的 JSX-A4 与 `acceptance.test.ts` 的 `hashTree` 用例通过；本轮示例与夹具字节前后一致 | 满足 |
| L-16 删除目标但同类剩余 | `unresolved`、`jump=disabled`，不判 `edited` | 满足 |
| L-17 重复 id（同标签） | `ambiguous`、`jump=disabled` | 满足 |
| L-18 仅祖先链 + 同标签唯一候选 | `unresolved`、`jump=disabled` | 满足 |
| L-19 仅 `cssPath` 线索 | 定义可认出，`jump=disabled` + 实例未复核提示 | 满足 |
| L-20 富上下文替换 | `unresolved`、`jump=disabled` | 满足 |
| L-21 无自身身份改属性 | `unresolved`、`jump=disabled` | 满足 |
| L-22 快路径重复（同标签同字节） | 不判 `exact`；按 §5.3 第 2 步用 `contextKey` 收窄到 1 个后判 `moved`，实例为 `cssPath` 时 `jump=disabled` | 与算法一致；与[测试设计 L-22](feedback-resolution-and-anchors-test-design.md#64-定位有效性l)「多候选 → ambiguous」的措辞不一致，需口径统一（行为安全，不误跳） |
| L-23 同上下文不同内容多候选 | `ambiguous`、`jump=disabled` | 满足 |
| L-24 两种 `edited` 文案 | 格式变化 → `formatted/format-only`；内容变化 → `edited/content-changed` | 满足 |

同作用域行移与纯格式按任务要求单独复核：带 `data-review-id` 的元素行移为 `moved`、纯格式为 `formatted/format-only`，两者 `jump=allowed`；无自身标识的元素同样得到 `moved` / `formatted`，但按裁决 A 禁用跳转。均不判失效。

### 8.6 新发现：快路径被作用域条件过度收紧，未变元素被误报「源码已变」

**现象（纯函数 + 真实浏览器均可复现）**：一个元素本身**一字节未改**、`definitionId` 仍命中、且全 manifest 中同标签同字节定义唯一，只要在同一父元素下新增任意一个无关兄弟，`resolveAnchor` 就返回 `unresolved`（理由「内容相同但作用域不可比…」），浏览器显示徽标「源码已变」与「需重新点选」，并停用跳转。父元素新增一个属性（如 `role="img"`）得到同样结果。删除该兄弟后恢复 `exact`。

**受影响面**：没有自身 `data-review-id` 的元素（即 React key 与 `cssPath` 两类，占点选目标的多数）。带 `data-review-id` 的元素因身份已确认不受影响。

**契约出处**：[实现设计 §5.3](feedback-resolution-and-anchors-design.md#53-解析算法有序纯函数) 第 1 步 (a) 规定「当前 manifest 中满足 (tagName, sourceSha256) 的定义只有 def 一个 → `exact`」，并未附加作用域条件；作用域可比只出现在第 2、3 步。当前实现在第 1 步额外要求 `keyed.contextKey === anchor.contextKey`（`src/shared/jsx-manifest.ts` 的 `scopeAgrees`），把「同键 + 同字节 + 全表唯一」这一最强证据降级为 `unresolved`。

**为什么会出现**：修复 V-03（删除被锚定的同构兄弟、余项占回同一键）必须区分「原元素仍在」与「余项占位」，而二者在 manifest 里同键同字节，只能靠 `contextKey`（兄弟签名）区分。该手段对 V-03 正确，但对「无关兄弟新增」同样生效，形成过度收紧。

**影响**：审阅者在同一父元素下新增任何元素或改父属性后，原本未变的意见会被标成「源码已变」，并失去跳转。这是相对修复前的行为回退（修复前判 `exact`），也与「行移/格式不判失效」的取向相反。

**建议**：由裁决方确认第 1 步是否需要作用域条件。若维持现状，应在设计与测试中显式登记「同父新增兄弟会使无自身标识的意见降级」，并补一条用例；若不接受，需要把「原定义仍在同键」与「余项占位」用更强的证据（如定义内容以外的稳定线索）区分，而不是对所有同父变化一律降级。本轮只报告，不改实现与断言。

### 8.7 红测留证的可得性

任务前置称「独立红测 15 失败已留证」。本轮在仓库文档与 `~/tmp` 中检索 V 用例的失败记录（关键词：`V-0`、`15 失败`、`fail 15`、失败日志），**未找到可复核的红测失败证据**：仓库里只有[测试设计 §9.1](feedback-resolution-and-anchors-test-design.md#91-验收后补测用例2026-12-01)「必须先失败并留证」的要求与 V 用例本身，没有记录未修复实现上实际失败的条数与输出；`~/tmp` 中亦无对应日志。因此「先红后绿」的第一步只能按文档要求采信，无法由本轮独立复核。建议把红测输出与当时候选摘要一并入档。

### 8.8 复验结论与建议

| 条件 | 结果 |
| --- | --- |
| §6.2 全量命令 0 失败、0 跳过 | **满足**（485 / 0 / 0） |
| 两处原否决（§4.2 / §4.3） | **已修复并有独立浏览器证据** |
| 裁决 C / E | **满足** |
| 旧四组 390 帧回归 | **满足**（14 / 11 / 9 / 6，均 0 失败） |
| 同作用域行移 / 纯格式 / 真实剪贴板 / 历史兼容 | **满足** |
| L-06、L-08、L-10…L-24 | 除 L-22 措辞待统一外均满足；L-22 行为安全 |
| 未变元素在无关兄弟新增 / 父属性变化后的定位 | **不满足**：§8.6 的误报「源码已变」 |
| 红测留证可复核 | **无法复核**（§8.7） |
| 只读边界（不改源码/测试/示例、不写真实反馈、不接管预览、不提交推送） | **满足** |

**建议：暂不封板。** 两处原否决与裁决 A–F 已按复验证据修复，全量命令与专项全绿；但 §8.6 是修复引入的行为回退，影响没有 `data-review-id` 的多数元素，属于可复现的契约偏差，需要裁决后修正或显式登记，并按 §6.6 重跑复验。§8.7 的红测证据缺口也应补齐后再进入封板审计。

### 8.9 复现要点（本轮）

```sh
mkdir -p "$HOME/tmp"; export TMPDIR="$HOME/tmp"
npm run typecheck && npm run build && npm test
node --test test/unit/anchor-resolution.test.ts test/integration/complete-reopen.test.ts \
  test/e2e/anchor-resolution.test.ts test/e2e/resolution-status.test.ts test/e2e/resolution-draft.test.ts
```

§8.6：对一段源码调用 `scanFile` 建 manifest，为无 `data-review-id` 的元素（`react-key` 或 `cssPath` 实例）建锚点；在**同一父元素**下追加一个无关兄弟后重新扫描并调用 `resolveAnchor`，观察返回 `unresolved` 而非 `exact`；移除该兄弟后恢复 `exact`。浏览器路径：在 `~/tmp` 夹具副本上点选保存 → 在同一 `<svg>` 末尾追加一个元素 → 重启查看，条目显示「源码已变」。

---

## 9. 第三轮复验（第二轮修复后候选，2026-12-01）

> 本节在保留 §0–§8 历史结论的前提下追加，不回改旧否决与旧复验记录。角色仍为非实现方；本轮唯一写入仍是本文件，探针与输出放在 `~/tmp`。

### 9.1 候选快照与快照校验过程

| 项 | 值 |
| --- | --- |
| 分支 / 基线提交 | `dev` / `0baa8c1`（`git log` 仍只有这一条提交） |
| 工作区 | `git status --porcelain` 共 55 条；改动/新增文件共 58 个（含两份验收/红测记录） |
| 内容摘要 | `5197a100ec0f41b88eec033fe87246949cf15fceac0a1fa5bb096168f51144e4` |
| 摘要口径 | 对 57 个改动/新增文件按路径排序取 `sha256sum`，再对结果取 `sha256`，**排除本文件**（记录本身在写入后必然变化，故不纳入） |
| 版本 | `package.json` / `package-lock.json` 根 `version` 仍为 `0.2.0` |
| 远端 | `git remote -v` 无输出 |

校验过程（运行前后各执行一次，结果一致）：

```sh
git rev-parse HEAD
{ git ls-files -m; git ls-files -o --exclude-standard; } | sort -u | grep -v 'doc/release-v0.2.0-acceptance.md' > ~/tmp/vr-round3/files.txt
xargs sha256sum < ~/tmp/vr-round3/files.txt | sha256sum
```

运行前为 `5197a100…`，全部命令与探针结束后重算仍为 `5197a100…`，说明本轮未改动候选树。示例工程 `src/*.tsx`、`timeline.json` 与 `review/feedback.json`（`37517e5f…b570`）字节均未变。

### 9.2 全量命令与计数

隔离：`TMPDIR="$HOME/tmp"`；夹具复制到 `~/tmp`，`--review-dir` 用 `mkdtemp` 唯一命名，服务 `port: 0`，浏览器 headless，交互只用真实鼠标键盘。

| 命令 | 退出码 | 计数（tests / pass / fail / cancelled / skipped） |
| --- | --- | --- |
| `npm run typecheck` | 0 | —（无诊断） |
| `npm run build` | 0 | —（生成 `dist/`） |
| `npm test` | 0 | 501 / 501 / 0 / 0 / 0（约 49.6 s） |

分套件：单元 186、集成 196、E2E 119。定位专项：

```sh
node --test test/unit/anchor-resolution.test.ts test/e2e/anchor-resolution.test.ts
```

→ 50 / 50 / 0，退出码 0（单元 34、E2E 16）。另跑 `test/integration/complete-reopen.test.ts` 22、`resolution-status` 7、`resolution-draft` 6，均 0 失败。

旧四组 390 帧回归单独复跑：`example-review` 14/14、`example-act2-edges` 11/11、`jsx-anchor` 9/9、`ledger` 6/6，均 0 失败。

### 9.3 红测证据的来源与可读性

证据目录 `~/tmp/vr-tdd-evidence-round2/` 可读，内容与[红测记录](release-v0.2.0-tdd-evidence.md) §2–§3 一致：

| 检查项 | 实测 |
| --- | --- |
| `head.txt` | `0baa8c1410c5d78847ee291aecf9742462d920b0`，与当前基线提交一致 |
| `hashes.txt` 摘要 | `4665e3ec…4be6`，与红测记录 §1 登记值一致；57 条、路径已排序 |
| `unit.log` | 34 / 29 / 5，失败为 R-10、W-01、W-02、W-05、W-06，含断言消息与堆栈首行 |
| `e2e-w.log` | 4 / 1 / 3，失败为 W-01、W-02、W-06 |
| `anchor-suite.log` | 50 / 42 / 8，即单元与 E2E 合并结果 |
| 测试文件是否被事后修改 | `test/unit/anchor-resolution.test.ts` 在 `hashes.txt` 中为 `cbae2712…`，与当前文件哈希**相同**，说明红测后未改断言 |
| 实现是否在红测后改动 | `src/shared/jsx-manifest.ts` 在 `hashes.txt` 中为 `bca59b3d…`，当前为 `abcff70e…`，且文件 mtime（09:24）晚于日志（08:57–08:58），与「先红后修」顺序一致 |

**缺口（照实标注）**：

1. 红测记录 §2 表格登记了全量 `npm test` 为 501 / 493 / 8，但该目录**只保留** `unit.log`、`e2e-w.log`、`anchor-suite.log`，**没有**全量运行的日志。8 条失败可由 `anchor-suite.log`（50 / 42 / 8）与两份分套件日志互相印证，但「全量 501 项」这一数字本身无法由留存日志直接回放。
2. 第一轮 V 用例的红测日志在仓库与 `~/tmp` 中仍然**不存在**（`grep "✖ V-0" ~/tmp` 无命中）。红测记录 §5 已按 §9.3 登记为「历史工作者回执，缺可回放证据」，本轮维持该判断，不把文档档案当成执行证据。

### 9.4 §6.7 A1–A8 逐条核对

纯函数用产品真实扫描器 `scanFile` + `resolveAnchor`；浏览器为独立 `~/tmp` 夹具副本 + 真实鼠标。凡已有等价证据的，引用具体测试或探针，不重复造数。

| 标准 | 依据 | 结果 |
| --- | --- | --- |
| A1 无关兄弟增删、父展示属性变化不降级 | 单元 W-01/W-02/W-03、E2E W-01/W-02 通过；探针：`exact` + `jump=allowed`；浏览器条目显示「精确 JSX / 当前定义」且跳转可用、无「源码已变」；仅 `cssPath` 实例时定义仍 `exact`，按 A 禁用跳转 | 满足 |
| A2 纯格式重排仍判仅格式变化 | 单元 W-08 通过；探针 `formatted` + `change=format-only`；浏览器徽标「仅格式变化」、当前定义可见、跳转可用 | 满足 |
| A3 同构余项占回同键不判 exact/moved | 单元 W-04 通过；探针 `unresolved` + `jump=disabled`；浏览器徽标「源码已变」并给出「创建时该范围存在多个同构实例…请重新点选」，无跳转 | 满足 |
| A4 匿名 / 重复作用域安全降级 | 单元 W-05 通过；探针：匿名箭头与匿名函数声明均 `scopeKey` 缺失 → `unresolved`，提示缺稳定作用域证据 | 满足 |
| A5 旧锚只作信息展示、不补写 | 单元 W-06/W-07 通过；探针：旧锚「同键 + 同字节 + 全表唯一 + 同文件」→ `exact` 且 `infoOnly=true`、`jump=disabled`；全表重复 → `ambiguous`；跨文件 → `unresolved`；浏览器徽标「旧锚：定义可定位」、无复制/跳转、`feedback.json` 字节不变；Markdown 输出「该定义在当前构建可定位…但不作为当前定位」 | 满足 |
| A6 L-22 语义与实现一致 | 单元 W-09 通过（同上下文孪生 → `ambiguous`）；同标签同字节另一处 → `ambiguous` + `jump=disabled`；同 `g` 内新增同字节 → `ambiguous`。**但见 §9.5**：孪生位于另一组件且父结构不同时，返回 `moved` + `jump=allowed` | **部分不满足**（§9.5） |
| A7 跨文件/跨组件不续认、实例不明禁用、跨标签重复拒绝、裸 key 仅作线索 | 探针：跨文件同字节 → `unresolved`；跨标签同名 id → `ambiguous`；动态 `data-review-id` + 内容变化 → `unresolved`；裸 React key + 内容变化 → `unresolved`；仅 `cssPath` → `jump=disabled` + 实例未复核提示；V-01/V-04/V-07/V-08 通过 | 满足 |
| A8 全量 0 失败、红测按 §9.3 留证 | 全量 501 / 0 / 0；红测部分可复核，见 §9.3 的两项缺口 | 命令满足；证据**部分可复核** |

### 9.5 发现：原目标未变却报「已移动 / 行号已变化」，并在重复候选仍在时允许跳转

**复现（纯函数，产品真实扫描器）**：

1. 建锚点：命名组件 `Panel` 内 `<div><span key={1} className="label">hi</span></div>`，实例 `react-key=1`。此时 `scopeKey` 有值、`sameScopeCandidates=1`。
2. 在**同文件另一命名组件** `Beta` 内加入字节完全相同的 `<span key={1} className="label">hi</span>`，但父结构不同（`<section><p>…</p></section>`）。
3. 原 `Panel` 里的目标**一字节未改**、`definitionId` 仍命中。

实测：`resolveAnchor` 返回 `moved`、`jump=allowed`，`currentLocation` 指向**原位置**（同文件同行）；Markdown 写成「当前定义：`src/Anchors.tsx:3:5`（行号已变化，内容未变）」。

**浏览器实测**（独立副本、真实鼠标）：保存后追加 `Beta` 组件，重启后条目显示徽标「已移动」与「当前定义 `src/index.tsx:33:11`」，并提供「复制当前源码位置」；控制台 0 错误。

**问题**：

- 位置并未变化，`moved` 与「行号已变化」的文案与实际不符（设计 §5.3 第 2 步把 `moved` 定义为「内容字节相同，只是位置变了」）。
- 裁决 J 要求「只要重复候选仍在，即使内容证据指向其一，也不得跳转或复制」。此处 manifest 中确实还有一处同标签同字节定义，实现却允许跳转与复制。
- 归因：快路径因 `globallyUnique=false` 被跳过；第 2 步用 `contextKey` 收窄到原候选后直接判 `moved`，既没判 `exact`（位置未变），也没按 J 保留歧义。

**影响范围**：仅在「另一组件 + 父结构不同」的孪生出现时触发；孪生同父结构（W-09 用例）与另一文件分别正确判 `ambiguous` / `unresolved`。跳转目标本身是正确位置，不会跳到别的元素，因此**不是误跳**，但状态与文案错误、且在重复存在时放开了动作。

**是否阻塞**：§6.7 A6 明确要求「L-22 语义与实现一致」，而本条与 J 的「重复候选仍在即禁用动作」相冲突，且 UI/Markdown 给出事实错误的「已移动 / 行号已变化」。按 D6/D9（自动化全绿不等于验收通过、必须逐条核对冻结口径），本轮判定为**阻塞项**，需裁决后修正；不涉及数据损坏。

**覆盖缺口**：现有 W-09 只覆盖「孪生与目标父结构相同」的情形，未覆盖「另一组件 + 父结构不同」的孪生，因此 501 全绿没有暴露本条。

### 9.6 其余独立探针结论（未落到 E2E 的部分）

| 场景 | 结果 |
| --- | --- |
| W-04 同构余项（浏览器） | 徽标「源码已变」，理由「创建时该范围存在多个同构实例…」，无当前定义、无跳转；符合 A3 |
| W-09 重复（纯函数 + 浏览器） | 同上下文孪生 → `ambiguous`、无跳转；浏览器徽标「需重新点选」；符合 A6 的主路径 |
| 纯格式（浏览器） | 徽标「仅格式变化」，当前定义可见、跳转可用；符合 A2 |
| 旧锚 infoOnly（浏览器 + Markdown） | 徽标「旧锚：定义可定位」；无复制/跳转；`feedback.json` 字节不变；Markdown 不写「当前定义」；符合 A5 |
| 跨组件同字节（浏览器） | 删除原目标后另一组件放同字节 → 徽标「源码已变」，无跳转；符合 A7 |
| 稳定标识 + 无关兄弟 + 真实剪贴板 | 徽标「精确 JSX」，跳转按钮可用，点击后剪贴板为 `src/index.tsx:29:9`、状态「已复制」；符合 A1 与阳性保护 |
| 父属性变体（`role` / `className` / `style`） | 均保持 `exact`；仅父标签名改变（`div`→`section`）降级为 `unresolved`，属结构变化，可接受 |
| 新字段读写往返 | `scopeKey` / `sameScopeCandidates` 通过 `validateNote` 往返保留；旧锚无这些键仍可读；`sameScopeCandidates=-1` 被拒绝 |
| 第一轮锚兼容 | 带 `stableId` 的第一轮锚 → `exact` + 可跳转；无 `stableId`、无 `scopeKey` 的第一轮锚 → 按「缺稳定作用域证据」降级 `unresolved`（安全方向，但属行为变化，建议在设计里显式登记） |

### 9.7 结论与建议

| 条件 | 结果 |
| --- | --- |
| A1 无关兄弟 / 父展示属性不降级 | 满足 |
| A2 纯格式 | 满足 |
| A3 同构余项 | 满足 |
| A4 匿名 / 重复作用域降级 | 满足 |
| A5 旧锚信息展示 | 满足 |
| A6 L-22 语义一致 | **部分不满足**（§9.5） |
| A7 跨组件 / 实例 / 跨标签 / 裸 key | 满足 |
| A8 全量 0 失败 + 红测留证 | 命令满足；红测证据部分可复核（§9.3） |

**建议：仍不封板。** 第二轮 §8.6 的误报「源码已变」已修复，A1–A5、A7 与全量命令均通过，红测证据较上一轮明显改善（可回放的分套件日志、测试文件哈希未变、实现哈希在红测后改变，顺序自洽）。但 §9.5 是新的可复现契约偏差，直接违反 A6 与裁决 J，且 UI/Markdown 文案与实际位置不符；§9.3 的全量红测日志与第一轮 V 证据仍是缺口。修正 §9.5、补齐全量红测日志后，可按 §6.6 再复验。

### 9.8 复现要点

```sh
mkdir -p "$HOME/tmp"; export TMPDIR="$HOME/tmp"
npm run typecheck && npm run build && npm test
node --test test/unit/anchor-resolution.test.ts test/e2e/anchor-resolution.test.ts
```

§9.5：用 `scanFile` 为 `Panel` 内的 `span` 建锚点（`react-key=1`），再在另一命名组件 `Beta` 中用**不同父结构**（`section > p`）放入字节完全相同的 `span`，调用 `resolveAnchor`，观察返回 `moved` + `jump=allowed` 且 `currentLocation` 等于原位置；浏览器路径：保存后追加该组件并重启，条目显示「已移动 / 行号已变化」并带复制按钮。

§9.3：`sha256sum ~/tmp/vr-tdd-evidence-round2/hashes.txt` 应为 `4665e3ec…4be6`；对照 `hashes.txt` 中测试文件哈希与当前文件哈希相同、实现文件哈希不同。

---

## 10. 最终复验（A6 修复后候选，2026-12-01）

> 本节在保留 §0–§9 全部历史证据的前提下追加，不改前三轮结论。角色仍为非实现方；本轮唯一写入仍是本文件，探针与输出放在 `~/tmp`。

### 10.1 候选快照与快照校验

| 项 | 值 |
| --- | --- |
| 分支 / 基线提交 | `dev` / `0baa8c1`（`git log` 仍只有这一条提交） |
| 工作区 | `git status --porcelain` 共 55 条；改动/新增文件 57 个（不含本文件） |
| 内容摘要 | `dff99bee2fdb3a7fb97d6d3dc74910d171e94604a494f855885d0264f1a6230f` |
| 摘要口径 | 57 个文件按路径排序取 `sha256sum` 再取 `sha256`，**排除本文件** |
| 版本 | `package.json` 与 `package-lock.json`（根与 `packages[""]`）均为 `0.2.0`；`lockfileVersion` 3，225 个包条目；依赖与 devDependencies 与 §9 一致，未改 |
| 运行时 | Node v26.13.1、npm 11.20.0（`engines.node >= 22.18`） |
| 远端 | `git remote -v` 无输出 |

校验过程：运行前与全部探针结束后各算一次，均为 `dff99bee…`，说明本轮未改动候选树。示例 `src/*.tsx`、`timeline.json` 哈希全部 `OK`，`review/feedback.json` 仍为 `37517e5f…b570`、时间戳未变；用户自己的 4400 预览未被触碰。

关键文件哈希（用于与红测快照对照）：

| 文件 | sha256 |
| --- | --- |
| `test/unit/anchor-resolution.test.ts` | `52b904de…68ca` |
| `test/e2e/anchor-resolution.test.ts` | `14db0cef…f2b8` |
| `test/support/anchor-resolution.ts` | `393ff1ef…0d7b` |
| `src/shared/jsx-manifest.ts`（当前） | `f6068139…3091` |

### 10.2 红测日志与候选摘要的对应关系

证据目录 `~/tmp/vr-tdd-evidence-round3-20261201094904/` 可读，与[红测记录 §9–§13](release-v0.2.0-tdd-evidence.md#9-候选摘要)逐项对上：

| 检查 | 实测 |
| --- | --- |
| `head.txt` | `0baa8c14…20b0`，与当前基线提交一致 |
| `files.txt` | 58 行（含红测记录文件） |
| `hashes.txt` 摘要 | `75c4cd62…1c1e`，与红测记录 §9 登记值一致 |
| 三个红测文件哈希 | 与当前文件**逐字节相同**，说明红测后未改断言 |
| 红测时实现哈希 | `abcff70e…f416`；当前为 `f6068139…3091`，**不同**，且 `src/shared/jsx-manifest.ts` 的修改时间晚于全部红测日志（日志 17:49–17:51，实现更晚），顺序为「先红后修」 |
| 全量日志 | `npm-test.log` 与 `npm-test-final.log` 均在，均为 515 / 512 / 3，失败恰为 X-01、X-12、X-13 |
| 分套件日志 | `unit.log` 46 / 44 / 2（X-01、X-12）；`e2e-x.log` 2 / 1 / 1（X-13）；与全量 3 条失败一致 |

本轮同命令复跑，测试数量不变、失败转绿：单元 46 / 46 / 0、`--test-name-pattern="X-1[34]"` 2 / 2 / 0、全量 515 / 515 / 0。**上一轮 §9.3 的「全量红测日志未留存」缺口已由 `npm-test.log` / `npm-test-final.log` 补齐。**

仍然存在的历史缺口（照实标注，不伪造）：第一轮 V 用例在未修复实现上的失败日志在仓库与 `~/tmp` 中依旧不存在（`grep "✖ V-0" ~/tmp` 无命中）。该缺口已由[测试设计 §9.3](feedback-resolution-and-anchors-test-design.md#93-可回溯红测记录格式2026-12-01)裁定登记为「历史工作者回执，缺可回放证据」，**属历史档案问题，不是本轮新增门槛**，也不影响本轮可回放的 X 红测证据。

### 10.3 命令、退出码与计数

隔离：`TMPDIR="$HOME/tmp"`；夹具复制到 `~/tmp`，`--review-dir` 用 `mkdtemp` 唯一命名，服务 `port: 0`，浏览器 headless，交互只用真实鼠标键盘。

| 命令 | 退出码 | tests / pass / fail / cancelled / skipped / todo |
| --- | --- | --- |
| `npm run typecheck` | 0 | —（无诊断） |
| `npm run build` | 0 | —（生成 `dist/`） |
| `npm test` | 0 | 515 / 515 / 0 / 0 / 0 / 0（约 56.8 s） |
| `node --test test/unit/anchor-resolution.test.ts test/e2e/anchor-resolution.test.ts` | 0 | 64 / 64 / 0 / 0 / 0 |

分套件：单元 198、集成 196、E2E 121。旧四组 390 帧回归：`example-review` 14/14、`example-act2-edges` 11/11、`jsx-anchor` 9/9、`ledger` 6/6，均 0 失败。

X 用例 14 条、V 用例 18 条在本次全量运行中全部 `✔`。

### 10.4 §9.5 的复核：解析层、Markdown、真实浏览器三处均阻断

| 面 | 方法 | 结果 |
| --- | --- | --- |
| 解析层 | 真实扫描器建锚（`react-key=1`），另一命名组件用 `section > p` 放同字节 `span`，原目标一字节未改 | `ambiguous`、`jump=disabled`、无 `currentLocation`，理由「重复候选未消除」 |
| Markdown | 同一锚点渲染 `feedback.md` | 输出「当前构建可定位该定义，但实例按创建时记录、未在当前构建复核，需重新点选」；**无**「行号已变化」，**无**「- 当前定义：」 |
| 真实浏览器 | `~/tmp` 夹具副本、真实鼠标点选保存 → 追加 `Beta` 组件 → 重启 | 徽标「需重新点选」；**无**「已移动」、**无**「行号已变化」、**无**「当前定义」、**无**复制按钮；pageerror 0 |

对照阳性：同一范围真实行移仍判 `moved` 并允许跳转/复制（X-07 / X-14，浏览器实测「已移动」+ 复制可用）；纯格式仍判 `formatted` 且可跳转（X-08）；唯一自身 `data-review-id` 仍 `exact` 且复制到剪贴板的路径与落盘锚点一致（`src/index.tsx:29:9`，状态「已复制」）。

### 10.5 X-01…X-14 与 A1–A8 逐条核对

| 用例 | 场景 | 实测 |
| --- | --- | --- |
| X-01 | 异组件 × 不同父 × 同字节孪生 | `ambiguous`，禁用动作 |
| X-02 | 同组件 × 同父 × 同字节孪生 | `ambiguous` |
| X-03 | 同组件 × 不同父 × 同字节孪生 | `ambiguous` |
| X-04 | 异组件 × 同父 × 同字节孪生 | `ambiguous` |
| X-05 | 异组件 × 不同父 × 格式化孪生 | `exact`（位置未变），可跳转 |
| X-06 | 同组件 × 不同父 × 格式化孪生 | `exact`（位置未变） |
| X-07 | 真实行移 | `moved`，位置确实变化，可跳转 |
| X-08 | 真实纯格式 | `formatted` + `format-only`，可跳转 |
| X-09 | 唯一自身 `data-review-id` | `exact`，可跳转 |
| X-10 | 删除原目标后异组件同字节 | `unresolved`，禁用动作 |
| X-11 | 删除原目标后异组件格式化同语义 | `unresolved` |
| X-12 | X-01 的 Markdown 投影 | 不写「行号已变化 / 当前定义」 |
| X-13 | X-01 的浏览器可见行为 | 不显示「已移动」，无复制/跳转 |
| X-14 | 真实行移的浏览器行为 | 显示「已移动」且可复制 |

| 标准 | 依据 | 结果 |
| --- | --- | --- |
| A1 无关兄弟 / 父展示属性变化不降级 | W-01…W-03、X-02…X-06 通过；探针：新增兄弟、父加 `role` / `className` / `style` 均 `exact` 且可跳转 | 满足 |
| A2 纯格式仍判仅格式变化 | W-08、X-08 通过；浏览器徽标「仅格式变化」，可跳转 | 满足 |
| A3 同构余项占回同键不续认 | W-04 通过；探针 `unresolved`；浏览器提示「创建时该范围存在多个同构实例」 | 满足 |
| A4 匿名 / 重复作用域安全降级 | W-05 通过；匿名箭头与匿名函数声明均缺 `scopeKey` → `unresolved` | 满足 |
| A5 旧锚只作信息展示、不回写 | W-06 / W-07 通过；探针 `infoOnly=true` 且 `jump=disabled`，重复时 `ambiguous`、跨文件 `unresolved`；真实 HTTP 读旧 `feedback.json` 字节不变；旧意见校验与读回均保留原 id/status | 满足 |
| A6 L-22 语义与实现一致 | W-09、X-01…X-06、X-12、X-13 通过；§10.4 三面复核 | 满足 |
| A7 跨文件/组件不续认、实例不明禁用、跨标签重复、裸 key | V-01 / V-04 / V-07 / V-08 通过；探针：跨文件同字节 `unresolved`、跨标签同名 id `ambiguous`、动态 id + 内容变化 `unresolved` | 满足 |
| A8 全量 0 失败、红测按 §9.3 留证 | 515 / 0 / 0；X 红测有命令、计数、原始摘录与前后哈希；第一轮 V 缺档按历史回执登记、未伪造 | 满足（历史缺口已按裁定归档） |

### 10.6 兼容与回归

| 项 | 结果 |
| --- | --- |
| 390 帧基线（`~/tmp` 副本 + 真实浏览器） | 合成文案 `ReviewDemo-16x9 · 1920×1080 · 390f`；镜头带 `A1 · 90f`、`A2 · 300f`；console error 0 |
| 旧数据零迁移 | 旧 `feedback.json` 读取后字节不变，原 id/status 保留；旧意见仍进入 `handoff.md` |
| 新字段往返 | `scopeKey` / `sameScopeCandidates` 经 `validateNote` 往返保留；旧锚缺这些键仍可读 |
| 读时不回写 | `resolveAnchor` 调用前后锚点 JSON 完全一致 |
| 实际行移 / 纯格式 / 唯一 id / 真实复制 | 全部可用，见 §10.4 阳性对照 |
| 被审源码 | 示例与夹具字节前后一致，未写入 |
| 提交 / 推送 | 未提交、未打标签、未推送（仓库无远程） |

### 10.7 结论

**通过。**

| 门槛（[发布流程 §6.5](release-process.md#65-完成条件)） | 状态 |
| --- | --- |
| 1. §5.1 需求验收通过，红测→实现→独立验收闭环 | 满足：R6-LEDGER 前轮 416 项；R6-RESOLUTION 三轮红测（V → W → X）均有可回放证据，本轮全绿 |
| 2. §6.2 全量命令 0 失败、0 跳过 | 满足：515 / 0 / 0，退出码 0 |
| 3. §6.3 390 帧基线独立记录 | 满足：独立副本 + 真实浏览器核对 |
| 4. §6.4 兼容性逐项有证据 | 满足：§10.6 |
| 5. 封板记录与唯一提交 | **待阶段 7 执行**（指挥官职责，本轮不代做） |
| 6. 未纳入提案、未推送 | 满足 |
| 7. §6.7 A1–A8 全部满足 | 满足：§10.5 |

依据：§9.5 的 A6 偏差在解析层、Markdown、真实浏览器三处均已阻断且不再误报「已移动」；X-01…X-14 与 A1–A8 全部满足；全量 515 项 0 失败 0 跳过；红测日志与候选摘要的对应关系成立（测试文件哈希未变、实现哈希在红测后变化、时间顺序自洽）。

如实标注的两点，均不构成本轮阻塞：

1. **第一轮 V 红测日志仍缺档**。已由测试设计 §9.3 裁定为「历史工作者回执，缺可回放证据」，属历史档案问题；本轮 X 红测与第二轮 W 红测均有可回放证据，未以文档档案冒充执行。
2. **保守行为（非缺陷）**：真实行移同时存在异组件同字节孪生时判 `ambiguous` 而非 `moved`，原目标纯格式且存在异组件同字节孪生时判 `unresolved`。两者都符合裁决 J「重复候选仍在即禁用动作」，方向安全，仅减少可用定位、不会误跳；若后续希望提高可用性，需另行裁决，不作为本版门槛。

建议：进入阶段 7，由指挥官按 §4 审计后于 `dev` 做唯一一次封板提交，并在[台账](work-log.md#验收与交付记录)写入封板记录（版本标识 + 本节标题 + 日期互指）。

### 10.8 复现要点

```sh
mkdir -p "$HOME/tmp"; export TMPDIR="$HOME/tmp"
npm run typecheck && npm run build && npm test
node --test test/unit/anchor-resolution.test.ts test/e2e/anchor-resolution.test.ts
```

- 快照校验：`{ git ls-files -m; git ls-files -o --exclude-standard; } | sort -u | grep -v 'doc/release-v0.2.0-acceptance.md' | xargs sha256sum | sha256sum` → `dff99bee…`。
- 红测对照：`sha256sum ~/tmp/vr-tdd-evidence-round3-20261201094904/hashes.txt` → `75c4cd62…`；该目录 `red-test-hashes.txt` 与当前测试文件一致，`hashes.txt` 中 `src/shared/jsx-manifest.ts` 为 `abcff70e…`（当前 `f6068139…`）。
- §9.5 复现：为命名组件内 `react-key` 元素建锚，再在另一命名组件用 `section > p` 放同字节元素；`resolveAnchor` 应返回 `ambiguous` + `jump=disabled`，Markdown 不写「行号已变化」，浏览器不显示「已移动」且无复制按钮。
