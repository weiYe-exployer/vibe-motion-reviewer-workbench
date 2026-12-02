# v0.4.0 独立验收记录（R11-REMOTION-NATIVE）

> 角色：独立测试与验证 Worker（C）复归。本轮修正测试自身笔误、跑全量验证、写本文与索引；**未修改 `src/` 与 `bin/`**，未提交、未打标签、未推送。
> 依据：[系统设计 §15 验收清单](remotion-native-timeline-design.md#15-验收清单步骤-4-全量验证逐条核对)、[需求规格 §8.3](REQUIREMENTS.md#83-复用-remotion-原生序列与播控能力r11-remotion-nativev040-已确认待实现)、[测试设计](remotion-native-timeline-test-design.md)、[红测留证](release-v0.4.0-tdd-evidence.md)、[发布流程 §2](release-process.md)。
> 记录日期：2026-12-02。基线提交：`58df1aa`（v0.3.0 封板）。运行环境：Node.js v26.13.1。

---

## 0. 结论

**通过。** 全量 `649 / 649` 通过，0 失败、0 跳过、0 待办；`npm run typecheck` 与 `npm run build` 均退出码 0。

- 红测阶段登记的全部失败用例（[红测留证 §3](release-v0.4.0-tdd-evidence.md#3-失败清单原始摘录)）现已全部转绿。
- 本轮修正 6 处**测试自身笔误**（全部为期望值/等待方式错误，未放宽任何契约断言），逐条说明见 §3。
- 另新增 2 条验收用例（`S-E18` 刷新稳定性、`S-E19` 折叠与角标）补齐 §15 第 4、5 条的显式证据。
- `git status --short` 中无 `examples/review-animation/src/` 改动、无 `examples/review-animation/timeline.json` 改动、无真实 `review/` 改动、无 `.tmp/` 残留。

---

## 1. 全量命令与计数

隔离：`TMPDIR="$HOME/tmp"`；夹具复制到 `~/tmp` 唯一目录，`--review-dir` 用 `mkdtemp`，服务 `port: 0`，浏览器 headless，交互只用真实鼠标键盘。

| 命令 | 退出码 | tests / pass / fail / cancelled / skipped / todo |
| --- | --- | --- |
| `npm run typecheck` | 0 | —（无诊断） |
| `npm run build` | 0 | —（`tsc` + 复制 `preview/`、`ui/` 到 `dist/`） |
| `TMPDIR="$HOME/tmp" npm test` | 0 | 649 / 649 / 0 / 0 / 0 / 0 |

分层口径（单独跑同口径，见 §1.1）：

| 层 | 文件数 | 计数 |
| --- | --- | --- |
| 单元 `test/unit/*.test.ts` | 15 | 231 |
| 集成 `test/integration/*.test.ts` | 19 | 208 |
| E2E `test/e2e/*.test.ts` | 17 | 210 |

三层之和 231 + 208 + 210 = 649，与全量一致；三层分别单独运行同样 0 失败 0 跳过（单元 231/231、集成 208/208、E2E 210/210）。

### 1.1 本版新增/演进/退役用例

| 处置 | 文件 | 说明 |
| --- | --- | --- |
| 新增 | `test/unit/sequence-tree.test.ts` | 28 例（窗口实测表、结构键、压平、命中路径、阶梯、分轨） |
| 新增 | `test/unit/sequence-anchor.test.ts` | 15 例（`seq:` 前缀、六态、旧锚点零迁移） |
| 新增 | `test/unit/sequence-nav.test.ts` | 7 例（组/段两级边界、去重、空目录） |
| 新增 | `test/e2e/sequence-tree.test.ts` | 21 例（S-E01…S-E19，含本轮新增 S-E18/S-E19） |
| 新增 | `test/e2e/player-controls.test.ts` | 12 例（倍速、循环、区间、静音） |
| 新增 | `test/e2e/sequence-timeline.test.ts` | 7 例（多轨、深度收敛、回退单轨） |
| 新增 | `test/fixtures/sequences/` | `Seq-Nested` 480 帧 + `Seq-Plain` 90 帧 |
| 演进 | `test/unit/md.test.ts`、`test/unit/validate.test.ts` | `timelines` → `compositionFps`；§6.3 新锚点口径 |
| 演进 | `test/integration/api.test.ts`、`audit-regressions.test.ts`、`cli.test.ts`、`composition-size.test.ts`、`helpers.ts`、`fixtures-selftest.test.ts`、`complete-reopen.test.ts` | meta/health 去 timeline、锚点校验重写、CLI 废弃提示、夹具自检 |
| 演进 | `test/e2e/nav.test.ts`、`timeline.test.ts`、`notes.test.ts`、`example-review.test.ts`、`example-act2-edges.test.ts`、`jsx-anchor.test.ts`、`ledger.test.ts`、`resolution-draft.test.ts`、`aspect-invalid.test.ts`、`helpers.ts`、`anchor-helpers.ts`、`nav-helpers.ts` | 序列树口径、锚点断言改 `seq:`、去 `timeline.json` |
| 退役 | `test/unit/frame.test.ts`、`timeline-nav.test.ts`、`timeline-label-validate.test.ts`、`test/integration/timeline-label.test.ts`、`test/e2e/nav-outline-invalid.test.ts`、`test/fixtures/aspect-nav/timeline.json`、`test/fixtures/aspect-invalid/timeline.json` | 随 `timeline.json` 与幕/镜概念退役 |

---

## 2. §15 验收清单逐项矩阵

对照[系统设计 §15](remotion-native-timeline-design.md#15-验收清单步骤-4-全量验证逐条核对) 的 23 条，逐条给出结论与实测证据。

### 2.1 R11-SEQ-01 序列树采集

| # | 验收要求 | 结论 | 实测证据 |
| --- | --- | --- | --- |
| 1 | 3 层嵌套 + `<Series>` + 隐藏 + 1 帧 + 条件渲染，扫描后大纲完整、层级与源码一致 | **通过** | `S-E03`（10 个可见结构键全出现）、`S-E03b`（隐藏自身不出现、子节点上移）、`S-E04`（`data-depth` 0/1/2 与源码一致） |
| 2 | 不传配置、不引入 `@remotion/studio`、被审 `src/` 零改动 | **通过** | 依赖仅 `remotion` / `@remotion/player`（`package.json` 精确锁定 4.0.544）；`git status --short examples/review-animation/src/` 为空；`test/integration/jsx-package.test.ts` 保持通过 |
| 3 | `showInTimeline={false}` 不出现，其子节点上移 | **通过** | `S-E03b`（`Hidden#0` 不在大纲、`Hidden#0/HiddenChild#0` 的 `data-depth=0`）、`S-U17`（单测压平与 `hiddenAncestors`） |
| 4 | 刷新后结构键不变、行数稳定 | **通过** | `S-E18`（刷新前后 `data-sequence-key` 集合逐一相等）、`S-U16c`（注册表顺序变化不改变键） |

### 2.2 R11-SEQ-02 大纲 / 面包屑 / 跳段

| # | 验收要求 | 结论 | 实测证据 |
| --- | --- | --- | --- |
| 5 | 折叠/展开、帧范围、角标、搜索、实时高亮、点击 `seekTo(absFrom)` | **通过** | `S-E19`（折叠/展开、`outline-count` = `1/1`）、`S-E05`（闭区间帧范围）、`S-E09`（名称与结构键搜索）、`S-E08`（命中路径每层高亮 + 最内层唯一）、`S-E07`（点击跳起帧并暂停） |
| 6 | `breadcrumb-path` 随帧变化，嵌套 `A / B / C`，无序列 `—` | **通过** | `S-E10`（帧 30 → `Act1 / Scene / Beat`、`data-path=Act1#0/Scene#0/Beat#0`；帧 180 → `—`）、`S-E10b`（旧 `breadcrumb-act/shot` 不再渲染） |
| 7 | 组/段边界符合 §4.3 | **通过** | `S-E11`（首组禁用、0→130→190、组内回 0、380→420、420 末组禁用）、`S-E12`（段阶梯 30→130→190→265→300→340→420、首末禁用）、`S-E13`（零序列四按钮禁用且 `title` 说明）、`S-U35…S-U38`（纯函数边界）、`N-E19…N-E21` |

### 2.3 R11-SEQ-03 多轨时间轴

| # | 验收要求 | 结论 | 实测证据 |
| --- | --- | --- | --- |
| 8 | 序列块可点跳转；深度 > 2 收敛第 3 行；整栈 ≤ 46px | **通过** | `T-E01`（3 行）、`T-E02`（`Beat` 落在 `data-depth=2` 行）、`T-E03`（`ShotB` left 70.8% / width 12.5%、`Act1` width 25%）、`T-E04`（点块跳 340、pointerdown 不拖拽）、`T-E05`（整栈 ≤ 46px） |
| 9 | 自由拖拽轨、刻度、跨轨播放头与 v0.3.0 一致 | **通过** | `N-E24`、`N-E25`、`N-E27`、`timeline.test.ts` 全部 10 例、`T-E05` |
| 10 | 零序列回退单轨，无时间轴提示 | **通过** | `T-E07`（无序列行、轨道仍可跳帧、正文无 `timeline.json` 与「无可用时间轴」）、`N-E26`、`S-E14`（`outline-empty[data-reason=no-sequences]`） |

### 2.4 R11-SEQ-04 帧锚点与过滤

| # | 验收要求 | 结论 | 实测证据 |
| --- | --- | --- | --- |
| 11 | 新建写入 `shotId="seq:<key>"`、`actId=null`、`shotRelativeFrame=abs-absFrom` | **通过** | `S-E15`（帧 30 → `seq:Act1#0/Scene#0/Beat#0`、相对帧 0）、`example-review.test.ts` 边界 89/90 锚点断言 |
| 12 | 无序列/间隙写合成级哨兵锚 | **通过** | `S-E16`（帧 180 → `shotId=Seq-Nested`、相对帧 180）、`S-I06` |
| 13 | 旧 `feedback.json` 字节不变、可读、不标需复核 | **通过** | `D-03`（旧锚点可读可选中、显示帧 150 与 A1、无「需复核」）、`notes.test.ts`「序列结构变化 → 原生锚点需复核；旧锚点不误判」、`S-U26`、`MD-04b`、`jsx-anchor.test.ts` A5 旧意见读取 |
| 14 | 「仅看当前序列」按最内层过滤、无命中禁用 | **通过** | `N-E28`（按落盘键分组过滤）、`N-E29`（与「只看需复核」交集为 0）、`N-E30`（零序列时禁用且不生效）、`N-E31`（切合成重置） |

### 2.5 R11-SEQ-05 `timeline.json` 退役

| # | 验收要求 | 结论 | 实测证据 |
| --- | --- | --- | --- |
| 15 | 主路径不读 `timeline.json`；存在时无提示条 | **通过** | `S-I07`（非法 JSON 也照常启动、不写回）、`notes.test.ts`「非法 `timeline.json` 不影响新建」、`S-E14`/`T-E07`（无提示文案） |
| 16 | `--timeline <不存在路径>` 正常启动、退出码 0、stderr 一次性废弃提示 | **通过** | `R1 --timeline 任意值`（服务可用、`stderr` 恰含一次「自 v0.4.0 起被忽略」、`stdout` 无废弃字样）、`R1-CLI-09`（`--help` 该行标注废弃） |
| 17 | 不传 `--timeline` 行为一致 | **通过** | `R1 未指定端口`、`R1-CLI-16`、`example-review.test.ts` / `ledger.test.ts` / `jsx-anchor.test.ts` 均不传 `--timeline` |

### 2.6 R11-PLAYER-01…03 播控

| # | 验收要求 | 结论 | 实测证据 |
| --- | --- | --- | --- |
| 18 | 倍速 0.5/1/1.5/2 生效 | **通过** | `P-E01`（选项与默认 1x）、`P-E02`（0.5x 明显慢于 1x、2x 明显快于 1x）、`P-E03`（切倍速不改帧）、`P-E11`（切合成保留倍速） |
| 19 | 全局循环末尾回绕；区间锁定 `[in,out]` 内循环；清除回全片 | **通过** | `P-E04`（`aria-pressed`、末帧回绕）、`P-E05`（提示含 340/399/ShotB）、`P-E06`（解锁后提示清空）、`P-E09`（跳区间外保留锁 + `data-stale`） |
| 20 | 1 帧序列/`duration=1` 下锁定被拒且不抛错 | **通过** | `P-E07`（Beat `[30,31)` 拒绝锁定、提示「不足 2 帧」、无 console error） |
| 21 | 静音切换 `isMuted()`、`aria-pressed` 与图标同步 | **通过** | `P-E10`（默认 `aria-pressed=true`、🔊/🔇 双向） |

### 2.7 回归

| # | 验收要求 | 结论 | 实测证据 |
| --- | --- | --- | --- |
| 22 | 点选、JSX 定位、台账、任意画幅、`--review-dir` 隔离不回归 | **通过** | `pick.test.ts`、`jsx-anchor.test.ts`、`resolution-*.test.ts`、`anchor-resolution.test.ts`、`ledger*.test.ts`、`aspect*.test.ts`、`acceptance.test.ts`、`security.test.ts`、`legacy.test.ts`、`partial-failure.test.ts`、`regressions.test.ts`、`cache-isolation.test.ts` 全部 `✔` |
| 23 | 三条命令全绿、0 失败 0 跳过、无 console error | **通过** | §1 表格；`S-E17`、`P-E12`、`A-E12`、`N-E32` 与各 E2E 文件的「零 console error」用例 |

---

## 3. 测试自身笔误的修正说明

开发 Worker B 严格遵守「不改 `test/`」。下列 6 处失败经核验**均属测试自身笔误**，由本轮修正；全部只改期望值或等待方式，**未放宽任何契约断言**。

### 3.1 `S-E05`：`Fast` 窗口算错

- **原缺陷**：期望 `130–179`，把 `durationInFrames=50` 当成了绝对帧长。
- **事实**：`TSequence.duration` 是**父时钟长度**；`playbackRate=2` 时 `duration = 50 / 2 = 25`，绝对窗口 `[130, 155)`，闭区间 `130–154`。Chromium 实测与单测 `S-U02` 一致。
- **修正**：期望改 `130–154`；同步修正夹具与 helper 里两处过时注释。
- **未放宽**：仍断言精确闭区间字符串。

### 3.2 `S-E08` / `S-E10` / `S-E15`：跳到 `Beat` 不可见的帧

- **原缺陷**：三条都 `gotoFrame(35)`，但夹具 `Beat` 是 1 帧 `[30,31)`，帧 35 时它已不可见（`S-E05` 自己也断言 `30–30`）。
- **修正**：改为帧 `30`；`S-E15` 的期望相对帧随之改为 `0`。
- **未放宽**：高亮层级、面包屑路径、锚点键与 `actId=null` 断言原样保留。

### 3.3 `S-E11` / `S-E12`：组/段阶梯漏算 `Conditional` 与顶层叶序列

- **原缺陷**：`S-E11` 在帧 380 断言「末组禁用」，但 `Conditional [420,440)` 仍是下一组；`S-E12` 把段阶梯写成 `30 → 265`，漏掉顶层无子序列的 `Fast 130` / `Trimmed 190`。
- **修正**：与单测 `S-U36`/`S-U36b` 对齐——组阶梯 `0/130/190/265/300/420`，段阶梯 `30/130/190/265/300/340/420`；末组/末段禁用断言移到 `420`。
- **未放宽**：首末禁用、组内/段内回起点、逐跳起点断言全部保留且更完整。

### 3.4 `example-review.test.ts`：`cpSync` 过滤器误伤示例目录

- **原缺陷**：`filter: (src) => !src.includes('/review')` 命中了目录名 `review-animation` 本身，副本变空目录，后续 `readFile` 报 `ENOENT`。
- **修正**：改为按 `path.basename(src)` 只排除 `node_modules` 与 `review` 两个目录名。
- **未放宽**：该用例仍断言「序列改名 → 需人工复核、原键与绝对帧保留、落盘值不变」。

### 3.5 `R1 未指定端口`：分支 A 自锁

- **原缺陷**：分支 A 中第一实例 `a` 已占用 4400，测试随后又调 `tryHold4400()` 想「自己占住 4400」，必然 `EADDRINUSE` → `tryHold4400` 返回 `null` → 断言「本应空闲，测试自建阻塞失败」。
- **修正**：在 `tryHold4400()` 之前先关闭第一实例（它已验证过默认端口与可用性），再占住 4400 启动第二实例，断言回退。
- **未放宽**：两条分支的核心契约（空闲时默认 4400 / 占用时回退且服务可用）都保留；仍只读观察外部占用，**不 kill 任何用户进程**。

### 3.6 `S-E19`（本轮新增）：角标误设为「向祖先累计」

- **原缺陷**：初稿断言 `Act1#0` 也显示 `1/1`。
- **事实**：设计 §4.1 只规定「每行意见角标 `open/all`」，实现按**结构键**统计（`countsByKey.get(node.key)`），不向祖先累计；`legacyNotes` 另计「未归属」行。
- **修正**：断言 `Act1#0` 无角标、`Beat#0` 为 `1/1`。
- **说明**：这是本轮新增用例的口径修正，不是产品缺陷。

---

## 4. 红测转绿核对

| 红测组（[证据 §3](release-v0.4.0-tdd-evidence.md#3-失败清单原始摘录)） | 基线失败形态 | 现状 |
| --- | --- | --- |
| `S-U01…S-U22`、`S-U23…S-U26`、`S-U35…S-U38` | `ERR_MODULE_NOT_FOUND`（三个新共享模块不存在） | 全部 `✔` |
| `S-V02`、`S-V03`、`S-V04` | 新校验口径未实现（应拒绝却放行） | 全部 `✔` |
| `MD 补充：fps 兜底链` | MD 仍按 `timelines` 取 fps | `✔` |
| `HTTP-01`、`HTTP-07`、`PUT /api/compositions`、`A-I04` | meta/health 仍暴露 timeline 字段 | 全部 `✔` |
| `S-I02`、`S-I04`、`S-I05`、`AUDIT-C2`、`AUDIT-C3` | 锚点校验仍查时间轴表 | 全部 `✔` |
| `S-I07`、`R11-SEQ-05 E2E` | 仍读 `timeline.json`，非法 JSON 启动失败 | 全部 `✔` |
| `R1 --timeline 任意值`、`R1-CLI-09` | CLI 无废弃提示、`--help` 未标注 | 全部 `✔` |
| `R1 未指定端口` | `assertServiceUsable` 仍要求 `timelineBinding` | `✔` |
| `S-E*`、`P-E*`、`T-E*`、`N-E02`、`N-E10…N-E31`、时间轴新增 3 例 | 新增 `data-testid` 不存在 | 全部 `✔` |
| `D-03`、`R11-SEQ-04 E2E` | 旧锚点仍被判「需复核」 | 全部 `✔` |

红测阶段即为阳性对照的用例（`S-V05`、`MD-04b`、`AUDIT-C1/C4/C5`、`S-I01/I03/I06`、`S-E16/S-E17`、`T-E05/E06/E07`、`N-E01/E03…E09/E24/E25/E27`、`timeline.test.ts` 10 例、`P-E12`）本轮保持 `✔`。

---

## 5. 只读边界与仓库状态

| 检查 | 结果 |
| --- | --- |
| `src/` / `bin/` 改动 | 本轮零改动（`git status --short src bin` 的条目全部来自开发 Worker B） |
| `examples/review-animation/src/` 改动 | 无（`git status --short examples/review-animation/src/` 为空） |
| `examples/review-animation/timeline.json` 改动 | 无（文件保留在磁盘，未读未写） |
| 真实 `review/` 改动 | 无（`examples/review-animation/review/` 在 `.git/info/exclude` 内，`git status` 无路径） |
| `.tmp/` 残留 | 无（仓库根无 `.tmp/`） |
| 临时文件 | 全部在 `~/tmp`，测试进程退出时清理；`VIBE_TEST_KEEP_TMP=1` 可保留 |
| 本轮修改文件 | 仅 `test/e2e/sequence-tree.test.ts`、`test/e2e/example-review.test.ts`、`test/integration/cli.test.ts`、`test/fixtures/sequences/src/index.tsx`、`test/e2e/sequence-helpers.ts`（注释）、`doc/release-v0.4.0-acceptance.md`（新建）、`doc/README.md`（索引） |
| 提交 / 标签 / 推送 | 均未执行 |

---

## 6. 验收结论

**给出通过回执。**

- `npm run typecheck`、`npm run build`、`TMPDIR="$HOME/tmp" npm test` 三条命令退出码均为 0，全量 **649 / 649** 通过，**0 失败、0 跳过、0 待办**。
- [系统设计 §15](remotion-native-timeline-design.md#15-验收清单步骤-4-全量验证逐条核对) 的 23 条验收项逐条通过（§2）。
- 红测留证登记的失败用例全部转绿（§4）；6 处测试自身笔误已修正且未放宽契约（§3）。
- 仓库无越界改动、无临时文件残留（§5）。

剩余动作（不属于本 Worker 职责）：由总指挥在 `dev` 上完成唯一一次封板提交，并在[项目开发台账](work-log.md)登记封板记录。
