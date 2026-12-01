# v0.2.0 红测留证记录（第二轮验收后）

> 角色：独立红测（非实现者）。只写本功能测试、`test/support`、`test/fixtures/anchor-resolution` 与本文件；不改产品、设计、示例或真实反馈，不提交。
> 依据：[第二轮验收后裁决 G–L](feedback-resolution-and-anchors.md#第二轮验收后裁决2026-12-01)、[测试设计 §9.2–9.3](feedback-resolution-and-anchors-test-design.md#92-第二轮验收后补测用例2026-12-01复验-86)、[封板规范 §6.7](release-process.md#67-第二轮修复方案与可验收标准)、[复验记录 §8.6–8.7](release-v0.2.0-acceptance.md#86-新发现快路径被作用域条件过度收紧未变元素被误报源码已变)。
> 记录日期：2026-12-01。

---

## 0. 结论

第二轮补测 W-01…W-10 已落位。在**当前未修复实现**上运行，5 条单元用例与 3 条浏览器用例按预期失败（红），其余 W 护栏与既有 R / V / L 用例通过。失败集中在同一根因：快路径（`definitionId` 命中 + 同字节）额外要求 `contextKey` 一致，把「无关兄弟新增 / 父展示属性变化」误报成「源码已变」，并让缺作用域证据的旧锚仍可跳转。

**历史红测证据（第一轮 V 用例）**：仓库与 `~/tmp` 中均未找到可回放的失败输出，只找到修复**之后**的全绿日志。按[测试设计 §9.3](feedback-resolution-and-anchors-test-design.md#93-可回溯红测记录格式2026-12-01)，该部分登记为「历史工作者回执，缺可回放证据」，不伪造（见 §5）。

---

## 1. 候选摘要

| 项 | 值 |
| --- | --- |
| 分支 | `dev` |
| 基线提交 | `0baa8c1`（v0.1.0 封板提交；本版无中间提交） |
| 改动/新增文件数 | 57（`git ls-files -m` + `git ls-files -o --exclude-standard`，含本文件与全部未提交改动） |
| 有序文件摘要 | 对上述 57 个文件按路径排序取 `sha256sum`，再对结果取 `sha256`：`4665e3ec1c9b880646b2488b37b23ce09c1a8e6fada4e323528ec9fb54864be6` |

复核命令（在仓库根目录执行；摘要随工作区内容变化）：

```sh
git rev-parse HEAD
{ git ls-files -m; git ls-files -o --exclude-standard; } | sort -u > ~/tmp/files.txt
xargs sha256sum < ~/tmp/files.txt > ~/tmp/hashes.txt
sha256sum ~/tmp/hashes.txt
```

> 摘要含文档与本记录文件；仅用于定位同一工作区状态，不宣称是唯一可重建快照（工作区未提交，无法由 `git` 单独还原）。

---

## 2. 命令与计数

隔离：`TMPDIR="$HOME/tmp"`；夹具复制到 `~/tmp`，`--review-dir` 用 `mkdtemp` 唯一命名，服务 `port: 0`，浏览器 headless，交互只用真实鼠标键盘。

| 命令 | 退出码 | 计数（tests / pass / fail / cancelled / skipped） |
| --- | --- | --- |
| `npm run typecheck` | 0 | —（无诊断） |
| `node --test test/unit/anchor-resolution.test.ts` | 1 | 34 / 29 / 5 / 0 / 0 |
| `node --test --test-name-pattern="W-0[126]\|W-13" test/e2e/anchor-resolution.test.ts` | 1 | 4 / 1 / 3 / 0 / 0 |
| `node --test test/unit/anchor-resolution.test.ts test/e2e/anchor-resolution.test.ts` | 1 | 50 / 42 / 8 / 0 / 0 |
| `npm test`（全量） | 1 | 501 / 493 / 8 / 0 / 0 |

全量 8 条失败即本轮新增红测（单元 5、浏览器 3），无其它回归。完整日志保存在 `~/tmp/vr-tdd-evidence-round2/`（`unit.log`、`e2e-w.log`、`anchor-suite.log`）。

---

## 3. 失败清单（原始 TAP 摘录）

### 3.1 单元（`test/unit/anchor-resolution.test.ts`）

| 编号 | 断言消息 | 期望 / 实际 |
| --- | --- | --- |
| R-10 | `旧锚缺作用域证据不得允许跳转（裁决 I）` | 期望 `jump !== 'allowed'`；实际 `exact` + 可跳转 |
| W-01 | `新增无关兄弟：不得因无关变化被误报「源码已变」` | 期望 `status !== 'unresolved'`；实际 `unresolved`（「内容相同但作用域不可比…」） |
| W-02 | `父元素新增展示属性：不得因无关变化被误报「源码已变」` | 期望 `status !== 'unresolved'`；实际 `unresolved` |
| W-05 | `匿名组件作用域：不应被确认为当前定义` | 期望不可确认；实际 `status=exact`（匿名组件被当作可确认作用域） |
| W-06 | `旧锚精准命中：旧锚精准命中不得允许跳转/复制` | 期望 `jump !== 'allowed'`；实际 `status=exact` + 可跳转 |

原始摘录：

```
✖ W-01 同范围新增无关兄弟：目标字节未变仍确认，不误报「源码已变」
  AssertionError [ERR_ASSERTION]: 新增无关兄弟：不得因无关变化被误报「源码已变」
✖ W-05 匿名作用域：安全降级并说明缺作用域证据，不得冒进为可跳转
  AssertionError [ERR_ASSERTION]: 匿名组件作用域：不应被确认为当前定义（status=exact）
✖ W-06 旧锚精准命中（同键 + 同字节 + 全表唯一 + 同文件）：只作信息展示，不得跳转
  AssertionError [ERR_ASSERTION]: 旧锚精准命中：旧锚精准命中不得允许跳转/复制（status=exact）
```

### 3.2 浏览器（`test/e2e/anchor-resolution.test.ts`）

| 编号 | 断言消息 | 期望 / 实际（可见文案摘录） |
| --- | --- | --- |
| W-01 | `无关兄弟新增不得误报「源码已变」` | 期望无「源码已变」；实际条目显示徽标「源码已变」+「内容相同但作用域不可比…」且无跳转 |
| W-02 | `父展示属性变化不得误报「源码已变」` | 同上 |
| W-06 | `旧锚缺作用域证据不得提供跳转/复制` | 期望无跳转/复制；实际 `hasJumpControl === true` |

原始摘录（W-01 实际条目文本，节选）：

```
待处理帧 0A1无关兄弟-…编辑rect原始记录（创建时）src/index.tsx:26
源码已变 实例按创建时记录，未在当前构建复核（需重新点选，原位置仅作历史记录）
内容相同但作用域不可比（另一文件或另一组件），无法确认仍是原定义；请重新点选（需复核）
历史锚点（创建时记录，只读）原定义src/index.tsx:33:11 33:11 – 33:91 · rect 实例 react-key=1
```

> 三处浏览器失败同源：元素自身字节未变、`definitionId` 仍命中，仅因同一 `<svg>` 下新增一个无关 `<rect>` 或给父 `<svg>` 加 `role="img"`，就被判「源码已变」。

---

## 4. 阳性对照（同批通过，证明修复未误伤）

| 编号 | 层 | 保护的行为 |
| --- | --- | --- |
| W-03 | U | 无关兄弟删除后恢复确认，无中间态残留 |
| W-04 | U | 创建时即同构多实例之一，删除被锚定项后余项占回同键也不判 `exact` / `moved` |
| W-07 | U | 旧锚跨文件即不可用 |
| W-08 | U | 纯格式重排仍判「仅格式变化」（`formatted`），不判失效 |
| W-09 | U | 同键同字节但另有一处同标签同字节定义时，快路径不判 `exact` |
| W-10 | U | 读时判定不回写锚点（结构键保持原样） |
| W-11 | U | 自身 `data-review-id` + 无关兄弟新增仍确认并可跳转 |
| W-12 | U | 动态 `data-review-id` 不构成身份，内容变化不判 `edited` |
| W-13 | E | 自身 `data-review-id` + 无关兄弟新增，浏览器仍显示当前定义并可跳转 |
| V-10 | E | 唯一确认 + 未修正时点击「复制当前源码位置」真实写入剪贴板 |
| V-11 | E | 旧通用 `POST` 改状态仍可用，且不写 Agent 回执 |
| R-01…R-09、R-11、R-12 | U | 原有七态与实例判定全部通过 |
| V-01…V-09（除红测外）、L-01…L-09 | U/E | 第一轮 A–F 裁决的既有证据全部通过 |

---

## 5. 历史证据可得性（第一轮 V 用例）

- 任务前置曾称「第一轮 15 失败已留证」。本轮检索仓库文档与 `~/tmp`（关键词 `V-0`、`fail 15`、失败日志），**未找到**第一轮 V 用例在未修复实现上失败的原始输出。
- `~/tmp/vr-reaccept-v020/` 中只有复验**修复后**的日志（`special.log`、`npm-test.log`），其中 V-01…V-11 全部为 `✔`，属修复后的阳性证据，不能当作红测证据。
- 仓库只有一个提交 `0baa8c1`，无中间提交、无 stash，无法由 `git` 还原第一轮未修复快照。
- 结论：第一轮红测按 §9.3 登记为**「历史工作者回执，缺可回放证据」**，不写成已验证事实；本轮 W 红测按 §9.3 格式提供可复跑命令、计数与原始摘录（§2–§3）。

---

## 6. 待修复项（供实现侧，不预判修复结果）

按封板规范 §6.7 的可验收标准，本轮红测对应的待修点：

| 待修 | 红测 | 现状根因（读审 `src/shared/jsx-manifest.ts`） |
| --- | --- | --- |
| 快路径作用域过度收紧 | W-01 / W-02（U+E） | 第 1 步额外要求 `keyed.contextKey === anchor.contextKey`（`scopeAgrees`），把无关兄弟/父展示属性变化降级为 `unresolved` |
| 匿名 / 重复作用域未安全降级 | W-05 | 匿名组件仍被当作可确认作用域，判 `exact` |
| 旧锚缺作用域证据仍可跳转 | W-06（U+E）、R-10 | 旧锚同键同字节走快路径 `exact` + `jump: allowed`，未按裁决 I 降为信息展示 |

---

## 7. 只读边界与隔离

- 本轮只写 `test/unit/anchor-resolution.test.ts`、`test/e2e/anchor-resolution.test.ts`、`test/support/anchor-resolution.ts` 与本文件；产品、设计、示例、真实 `review/` 未改动。
- 所有浏览器运行在 `~/tmp` 的独立夹具副本上，`--review-dir` 唯一命名，服务 `port: 0`；未接管任何已运行预览，只结束本任务创建的进程。
- 未提交、未打标签、未推送。

---

# 追加：第三轮红测留证（2026-12-01，复验 §9.5）

> 触发：[复验 §9.5](release-v0.2.0-acceptance.md#95-发现原目标未变却报已移动--行号已变化并在重复候选仍在时允许跳转)。契约：[裁决 J](feedback-resolution-and-anchors.md#j-l-22-口径统一) 与[封板规范 A6](release-process.md#67-第二轮修复方案与可验收标准)。只加测试与本节；不改产品、设计、示例、真实反馈。

## 8. 结论

§9.5 在**当前未修复实现**上独立复现：原 `Panel` 目标一字节未改、`definitionId` 仍命中，仅因**另一命名组件、不同父结构**出现同字节孪生，`resolveAnchor` 返回 `moved` + `jump=allowed`，`currentLocation` 仍是原位置，Markdown 写「行号已变化，内容未变」，浏览器显示「已移动」并提供「复制当前源码位置」。

新增 X-01…X-14：3 条红测（X-01 单元、X-12 Markdown 单元、X-13 浏览器）按预期失败，其余 X 护栏与阳性全部通过。全量 `515 / 512 / 3`，3 条失败恰为新增红测，无其它回归。

## 9. 候选摘要

| 项 | 值 |
| --- | --- |
| 分支 / 基线提交 | `dev` / `0baa8c1` |
| 改动/新增文件数 | 58（`git ls-files -m` + `git ls-files -o --exclude-standard`） |
| 有序文件摘要 | 对 58 个文件按路径排序取 `sha256sum` 再取 `sha256`：`75c4cd62e16dd8efb51edc302658574f3a3038348cbafa970c507bb39a501c1e`（含本文件与全部未提交改动） |
| 红测文件哈希 | 见下节；运行前后不变 |

红测测试文件 `sha256`：

| 文件 | sha256 |
| --- | --- |
| `test/unit/anchor-resolution.test.ts` | `52b904deed2ffd6b2e169ae5d39399b5fdee094afdda21583d59b8aa156268ca` |
| `test/e2e/anchor-resolution.test.ts` | `14db0cef433aad0fe839d346cde103ed392f634b3b2bd75c445f3d1721fdf2b8` |
| `test/support/anchor-resolution.ts` | `393ff1ef8733f7276e5e0647b1ce26712e63ab034d8f4fc63dee99ca58570d7b` |

复核命令：

```sh
git rev-parse HEAD
{ git ls-files -m; git ls-files -o --exclude-standard; } | sort -u > ~/tmp/files.txt
xargs sha256sum < ~/tmp/files.txt | sha256sum
sha256sum test/unit/anchor-resolution.test.ts test/e2e/anchor-resolution.test.ts test/support/anchor-resolution.ts
```

完整日志目录：`~/tmp/vr-tdd-evidence-round3-20261201094904/`（`typecheck.log`、`build.log`、`unit.log`、`e2e-x.log`、`npm-test.log`、`head.txt`、`files.txt`、`hashes.txt`、`red-test-hashes.txt`）。

## 10. 命令与计数

`TMPDIR="$HOME/tmp"`；夹具复制到 `~/tmp`，`--review-dir` 唯一命名，服务 `port: 0`，headless 浏览器，真实鼠标键盘。

| 命令 | 退出码 | tests / pass / fail / cancelled / skipped / todo |
| --- | --- | --- |
| `npm run typecheck` | 0 | —（无诊断） |
| `npm run build` | 0 | —（生成 `dist/`） |
| `node --test test/unit/anchor-resolution.test.ts` | 1 | 46 / 44 / 2 / 0 / 0 / 0 |
| `node --test --test-name-pattern="X-1[34]" test/e2e/anchor-resolution.test.ts` | 1 | 2 / 1 / 1 / 0 / 0 / 0 |
| `npm test`（全量） | 1 | 515 / 512 / 3 / 0 / 0 / 0 |

## 11. 失败清单（原始 TAP 摘录）

| 编号 | 层 | 断言消息 | 期望 / 实际 |
| --- | --- | --- | --- |
| X-01 | U | `位置未变，不得称「已移动」` | 期望 `status !== 'moved'`；实际 `moved` |
| X-12 | U | `位置未变时 Markdown 不得写「行号已变化」` | 期望不匹配 `/行号已变化/`；实际输出「当前定义：`src/Anchors.tsx:3:5`（行号已变化，内容未变）」 |
| X-13 | E | `位置未变不得显示「已移动」` | 期望不匹配 `/已移动/`；实际条目含「已移动 … 当前定义 src/index.tsx:33:11 复制当前源码位置」 |

原始摘录：

```
✖ X-01 原目标未变、另一命名组件不同父结构出现同字节孪生：不得称「已移动」，重复未消除须禁用动作
  AssertionError [ERR_ASSERTION]: 位置未变，不得称「已移动」
    actual: 'moved'
✖ X-12 Markdown 投影：重复未消除时不得写「行号已变化 / 当前定义」
  AssertionError [ERR_ASSERTION]: 位置未变时 Markdown 不得写「行号已变化」
    actual: '- 当前定义：`src/Anchors.tsx:3:5`（行号已变化，内容未变）'
✖ X-13 原目标未变、另一命名组件不同父结构出现同字节孪生：不得显示「已移动 / 行号已变化」，重复未消除须禁用复制与跳转
  AssertionError [ERR_ASSERTION]: 位置未变不得显示「已移动」
    actual: '…已移动…当前定义src/index.tsx:33:11复制当前源码位置…'
```

## 12. 回归矩阵（同/异组件 × 同/异父 × 同字节/格式化同语义）

| 用例 | 场景 | 期望 | 实测 |
| --- | --- | --- | --- |
| X-01 | 异组件 × 不同父 × 同字节孪生，原目标未变 | 不得 `moved`；重复未消除禁用动作 | **红**：`moved` + 可跳转 |
| X-02 | 同组件 × 同父 × 同字节孪生 | 歧义、禁用 | 通过（`ambiguous`） |
| X-03 | 同组件 × 不同父 × 同字节孪生 | 歧义、禁用 | 通过（`ambiguous`） |
| X-04 | 异组件 × 同父 × 同字节孪生 | 歧义、禁用 | 通过（`ambiguous`） |
| X-05 | 异组件 × 不同父 × 格式化同语义孪生 | 不得 `moved`；内容未变 | 通过（`exact`，位置未变） |
| X-06 | 同组件 × 不同父 × 格式化同语义孪生 | 不得 `moved` | 通过 |
| X-12 | 同上 X-01 的 Markdown 投影 | 不写「行号已变化 / 当前定义」 | **红**：写成「行号已变化」 |
| X-13 | 同 X-01 的浏览器可见行为 | 不显示「已移动」，无复制/跳转 | **红**：显示「已移动」+ 复制按钮 |

## 13. 阳性对照（同批通过，证明修复未误伤）

| 编号 | 层 | 保护的行为 |
| --- | --- | --- |
| X-07 | U | 同一范围真实行移仍判 `moved` 且可跳转 |
| X-08 | U | 同一范围真实纯格式仍判 `formatted`、内容未变、可跳转 |
| X-09 | U | 唯一自身 `data-review-id` 仍确认并可跳转 |
| X-10 | U | 删除原目标后另一组件同字节定义不续认为 `moved` |
| X-11 | U | 删除原目标后格式化同语义定义不续认 |
| X-14 | E | 真实行移浏览器仍显示「已移动」并可复制 |
| 既有 R / V / W / L | U/E | 前几轮全部裁决证据保持通过 |

## 14. 根因（读审，供实现侧）

`src/shared/jsx-manifest.ts` 第 2 步（内容层）：当 `byteMatches.length > 1` 时，用 `narrowByContext`（`contextKey`）收窄到原候选后直接 `return base('moved', …, 'allowed')`。问题有二：

1. 收窄后的候选就是**原位置本身**，位置未变，不应判 `moved`；
2. 收窄只证明「局部上下文相同」，而 manifest 中重复候选仍在，按裁决 J 不得允许跳转/复制。

同组件 / 同父时因 `scopeKey` 不同或走 `ambiguous` 分支而侥幸正确；异组件 + 不同父时 `contextKey` 恰好相同，暴露缺陷。

## 15. 历史证据

本轮未找到可回放的第一轮 V 用例失败输出（同 §5）。本轮 X 红测提供可复跑命令、计数、原始摘录与运行前后文件哈希，属**可回放证据**；历史缺档仍按「历史工作者回执」登记，未伪造。

## 16. 只读边界

只写 `test/unit/anchor-resolution.test.ts`、`test/e2e/anchor-resolution.test.ts`、`test/support/anchor-resolution.ts` 与本文件追加段；产品、设计、示例、真实 `review/` 未改动；未提交、未推送；只结束本任务创建的进程。
