# v0.3.0 独立验收记录（R9-ASPECT / R10-NAV）

> 角色：独立测试与验证 Worker（C）复归。本轮只修正 `test/e2e/nav.test.ts` 的 3 处测试自身笔误、跑全量验证、写本文与索引；**未修改 `src/`**，未提交、未打标签、未推送。
> 依据：[实现设计 §11 验收清单](ui-nav-and-aspect-design.md#11-验收清单阶段-4-全量验证逐条核对)、[需求规格 §8](REQUIREMENTS.md#8-v1-范围r8与-v030-范围扩展)、[红测留证](release-v0.3.0-tdd-evidence.md)、[发布流程 §2](release-process.md)。
> 记录日期：2026-12-02。基线提交：`b6469d9`（v0.2.0 封板）。运行环境：Node.js v26.13.1。

---

## 0. 结论

**通过。** 全量 `601 / 601` 通过，0 失败、0 跳过、0 待办；`typecheck` 与 `build` 均退出码 0。

- 红测阶段登记的全部失败用例（§[红测留证 §3](release-v0.3.0-tdd-evidence.md#3-失败清单原始摘录)）现已全部转绿。
- 全量 601 项 = v0.2.0 的 515 项 + 本版新增/改写的 86 项；v0.2.0 部分除 `R8-SCOPE-01` 按 [实现设计 §3.7](ui-nav-and-aspect-design.md#37-兼容与-r8-scope-01-口径演进) 改写为 `R9-ASPECT-01` 外，其余保持通过。
- 本轮修正的 3 处**测试自身笔误**（N-E04 / N-E28 / N-E30）不放宽任何契约断言，逐条说明见 §3。
- `git status --short` 中无 `examples/` 改动、无真实 `review/` 改动、无临时文件残留。

---

## 1. 全量命令与计数

隔离：`TMPDIR="$HOME/tmp"`；夹具复制到 `~/tmp` 唯一目录，`--review-dir` 用 `mkdtemp`，服务 `port: 0`，浏览器 headless，交互只用真实鼠标键盘。

| 命令 | 退出码 | tests / pass / fail / cancelled / skipped / todo |
| --- | --- | --- |
| `npm run typecheck` | 0 | —（无诊断） |
| `npm run build` | 0 | —（`tsc` + 复制 `preview/`、`ui/` 到 `dist/`） |
| `TMPDIR="$HOME/tmp" npm test` | 0 | 601 / 601 / 0 / 0 / 0 / 0 |
| `TMPDIR="$HOME/tmp" npm run test:unit` | 0 | 226 / 226 / 0 / 0 / 0 / 0 |
| `TMPDIR="$HOME/tmp" npm run test:integration` | 0 | 207 / 207 / 0 / 0 / 0 / 0 |
| `TMPDIR="$HOME/tmp" npm run test:e2e` | 0 | 168 / 168 / 0 / 0 / 0 / 0 |

分层之和 226 + 207 + 168 = 601，与全量一致；三层各自单独运行同样 0 失败 0 跳过。

### 1.1 本版新增用例（86 项）

| 层 | 文件 | 项数 |
| --- | --- | --- |
| 单元 | `test/unit/composition.test.ts` | 9 |
| 单元 | `test/unit/timeline-nav.test.ts` | 11 |
| 单元 | `test/unit/timeline-label-validate.test.ts` | 6 |
| 单元 | `test/unit/word-gap-pad.test.ts` | 2 |
| 集成 | `test/integration/composition-size.test.ts` | 7 |
| 集成 | `test/integration/timeline-label.test.ts` | 4 |
| E2E | `test/e2e/aspect.test.ts` | 11 |
| E2E | `test/e2e/aspect-invalid.test.ts` | 4 |
| E2E | `test/e2e/nav.test.ts` | 31 |
| E2E | `test/e2e/nav-outline-invalid.test.ts` | 1 |
| E2E | `test/e2e/render.test.ts` 中 `R9-ASPECT-01`（改写，原 `R8-SCOPE-01`） | ±0（口径演进，不增项） |
| **合计** | | **86** |

515 + 86 = 601，与全量计数吻合。

---

## 2. R9-ASPECT / R10-NAV 逐项验收矩阵

对照[实现设计 §11](ui-nav-and-aspect-design.md#11-验收清单阶段-4-全量验证逐条核对) 的 11 条，逐条给出结论与实测证据。

### 2.1 R9-ASPECT

| # | 验收要求 | 结论 | 实测证据（全部 `✔`） |
| --- | --- | --- | --- |
| 1 | R9-ASPECT-01：任意画幅可切换、播放、点选、保存；切换后 `frame=0`、`playing=false`、草稿与选中意见清空 | **通过** | `R9-ASPECT-01`（3:4 可选可渲染并落盘）、`A-E01`（6 个选项全可选、无「仅支持 16:9」）、`A-E02`、`A-E03`（9:16 / 1:1 / 21:9 / 4:3 切换后帧归零、舞台比例 ±0.02、标记文本出现）、`A-E05`、`A-E06`、`A-E11`（切合成后点选关闭、无选中意见） |
| 2 | R9-ASPECT-02：非法尺寸前端置灰不可选、不参与默认挑选；`PUT /api/compositions` 400 且状态不变；非法声明不白屏 | **通过** | `A-U01`、`A-U02`、`A-U02b`、`A-U03`、`A-U04`（非法项先剔除）、`A-U05`、`A-I01`、`A-I02`、`A-I03`（整批 400 且 meta 不变）、`A-I04b`（非整数 400）、`A-E07`（程序化选择被拦截）、`A-E13`（option 数 2、合法合成可渲染、`render-error-banner` 可见）、`A-E14`（兜底下仍可点选落盘）、`A-E15`（崩溃可归因到 `validateDimension`） |
| 3 | R9-ASPECT-03：`min-width:0` / `overflow:hidden`；1000×700 下 21:9 不挤出面板、无横向滚动；容差按缩放比且不误命中远处文字 | **通过** | 源码核对 `src/ui/styles.css:173-189`：`.main` 含 `min-width:0; min-height:0`，`.stage` 含 `flex:1 1 auto; min-width:0; min-height:0; overflow:hidden`。用例 `A-U09`、`A-U10`、`A-E04`（面板右边界 ≤ 视口、`scrollWidth ≤ clientWidth`）、`A-E08`（低缩放词间隙仍命中）、`A-E09`（高缩放下探针点不命中 text）、`A-E10`（极小元素框 ≥ 8px 且 `data-min-clamped=true`，落盘 bbox 仍为 4） |
| 4 | R9-ASPECT-04：三处默认挑选收敛为一个共享函数；无 `-16x9` 也选出非 `Scene-`；旧数据字节不变 | **通过** | 源码核对：`src/server/compositions.ts:29` 转发 `../shared/composition.ts`，`src/server/index.ts:271`、`src/ui/App.tsx:210` 均直接调用共享 `pickDefaultComposition`，本地实现已删除。用例 `A-U04`、`A-U05`、`A-I05`、`A-I06`、`A-E02`（`Scene-Nav-Intro` 声明在最前仍选 `Nav-Main-16x9`）；旧 `feedback.json`/`feedback.md` 零迁移由既有 `legacy.test.ts`、`ledger*.test.ts` 等保持通过佐证 |

### 2.2 R10-NAV

| # | 验收要求 | 结论 | 实测证据（全部 `✔`） |
| --- | --- | --- | --- |
| 5 | R10-NAV-01：导航可折叠/展开，双 Tab 可切换，折叠不改变播放与选中 | **通过** | `N-E01`（`data-collapsed` / `aria-expanded` 双向，折叠前后帧与意见数不变）、`N-E02`（双 Tab `aria-selected` 状态机） |
| 6 | R10-NAV-02：多级 `<Folder>` 树嵌套与排序；搜索只过滤合成并保留祖先；徽章覆盖各画幅与回退；底部摘要含宽高/比例/fps/时长 | **通过** | `N-E03`（`Vertical` 与 `Vertical/Social` 两级，方图在 Social 下）、`N-E04`（同级 folder 在合成之前 + 根级与各 folder 内 `localeCompare(numeric)` 排序，见 §3.1 修正）、`N-E05`（搜索保留祖先并强制展开、`nav-empty`）、`N-E06`（清空搜索恢复手动折叠）、`N-E07`（`1:1` / `9:16` / `21:9` / `4:3` / `16:9`）、`N-E08`（`1920×1080 · 16:9 · 30fps · 10.0s（300f）`）、`N-E09`（导航点击与 `<select>` 同步、`data-active`、比例、帧归零） |
| 7 | R10-NAV-03：大纲按幕分组（含空幕、未分幕组）；帧范围、角标、搜索、点击 `seekTo(start)`、实时高亮；无表/表无效分别降级 | **通过** | `N-U01`…`N-U05`、`N-E10`（2 幕 + 末尾未分幕组，幕 1 含 S1/S2）、`N-E11`（闭区间 `0–89` / `0–59` / `60–89` / `250–269`）、`N-E12`（label 回退：`开场` / `第 2 幕` / `信标` / `S2`）、`N-E13`（点 S3 与幕 2 均到 90 且暂停）、`N-E14`（播放跨帧后高亮切到 S2）、`N-E15`（大纲搜索）、`N-E16`（`outline-empty[data-reason=none]`）、`N-E17`（`outline-empty[data-reason=invalid]` 且含错误片段，见 `test/e2e/nav-outline-invalid.test.ts`） |
| 8 | R10-NAV-04：面包屑 5 种帧状态文案正确；四个跳转按钮边界表与禁用条件符合 §4.6 | **通过** | `N-U06`…`N-U10`（边界表，含幕间空隙与镜头外同构规则）、`N-E18`（开场/信标、第 2 幕/S3、第 2 幕/镜头外、未分幕/X1、无时间轴/—）、`N-E19`（首帧上一幕禁用、下一幕 90、末幕禁用、幕内回本幕首）、`N-E20`（下一镜 60、270→250、250→210）、`N-E21`（无表四按钮禁用且 `title` 含「无可用时间轴」） |
| 9 | R10-NAV-05：双轨可点跳起帧、播放头跨轨、拖拽与意见刻度保留；无表回退单轨不报错 | **通过** | `N-E22`（2 幕块 + 5 镜块，点块跳 90 / 210）、`N-E23`（`left:30%`、`width:40%`）、`N-E24`（**保护性**：旧拖拽轨点 50% 仍自由跳 150±6）、`N-E25`（**保护性**：`.timeline__mark` 仍只选意见并跳锚点帧）、`N-E26`（无表无新增轨、旧轨仍可跳帧）、`N-E27`（播放头高度覆盖 `timeline__stack`） |
| 10 | R10-NAV-06：`label` 可选、校验符合 §4.8、旧文件零迁移、回退文案正确；「仅看当前镜头」与 Tab/只看需复核取交集、无当前镜头时禁用且不生效 | **通过** | `N-U11`…`N-U16`（缺失不补字段、合法原样保留、空串/纯空格/非字符串/超 80 拒绝、多桶致命、旧文件兼容）、`N-I01`…`N-I04`（meta 透传、MD 不泄漏、空串启动退出码 1、旧文件无 label 键）、`N-E12`、`N-E28`（S1 的 2 条可见 / S3 的 1 条被过滤，见 §3.2）、`N-E29`（与「只看需复核」交集为 0 条）、`N-E30`（镜头外禁用且不生效，见 §3.3）、`N-E31`（切合成重置） |
| 11 | 全量：三条命令 0 失败 0 跳过；v0.2.0 的 515 项除 `R8-SCOPE-01` 口径改写外全部保持通过 | **通过** | §1 表格；`R2-COMP-01…10`、`R3-PICK-*`、`R4-COORD-02`、`R5`/`R6`、`timeline.test.ts`、`ledger.test.ts`、`example-review.test.ts`、`example-act2-edges.test.ts`、`jsx-anchor.test.ts`、`resolution-*`、`api/security/acceptance` 等全部 `✔` |

### 2.3 红测转绿核对

| 红测组（[证据 §3](release-v0.3.0-tdd-evidence.md#3-失败清单原始摘录)） | 基线失败形态 | 现状 |
| --- | --- | --- |
| A-U01…A-U08 | `ERR_MODULE_NOT_FOUND`（`src/shared/composition.ts` 不存在） | 全部 `✔` |
| A-U09…A-U10 | `wordGapPadPx` 缺导出 | 全部 `✔` |
| N-U01…N-U10 | `ERR_MODULE_NOT_FOUND`（`src/shared/timeline-nav.ts` 不存在） | 全部 `✔` |
| N-U12…N-U15 | `label` 被丢弃 / 非法值静默接受 | 全部 `✔` |
| A-I01、A-I02、A-I03、A-I04b | 期望 400，实际 200 | 全部 `✔` |
| N-I01、N-I03 | `label` 不透传；空串 label 不致命 | 全部 `✔` |
| A-E01、A-E03…A-E06、A-E10、A-E11、R9-ASPECT-01 | 旧 16:9 门禁拦截 | 全部 `✔` |
| A-E09 | 容差未校正，远处点误命中 | `✔` |
| A-E13、A-E07、A-E14 | 非法尺寸渲染期抛错 → 白屏 | 全部 `✔` |
| N-E01…N-E31（除保护性用例）、N-E17 | 新增 `data-testid` 不存在 | 全部 `✔` |

红测阶段即为阳性对照的用例（`N-U11`、`N-U16`、`A-I04`、`A-I05`、`A-I06`、`N-I02`、`N-I04`、`A-E02`、`A-E08`、`A-E12`、`A-E15`、`N-E24`、`N-E25`、`N-E32`、`R2-COMP-01…10`）本轮保持 `✔`。

---

## 3. 3 处测试自身笔误的修正说明

开发 Worker B 严格遵守「不改 `test/`」，3 处失败经总指挥核实为**测试自身笔误**，由本轮修正。全部只改测试代码的判定方式或清理顺序，**未改动任何契约断言**。

### 3.1 N-E04：全局扁平序 → 同级作用域序

- **原缺陷**：用 `nav-folder, nav-composition` 的全局扁平文档序，断言「最后一个 folder 早于第一个合成」。
  该断言与 N-E03 固定的多级嵌套矛盾——`Vertical/Social` 内的 `Nav-Square-1x1` 必然夹在 `Vertical` 与根级 `Wide` 两个 folder 行之间。
- **修正**：按[实现设计 §4.3](ui-nav-and-aspect-design.md#43-合成目录tab)「**同级内**先 folder、后合成」改为逐作用域校验：
  1. 根级：所有 folder 行必须排在任何根级合成之前（保留原意，但只在根级作用域内判定）；
  2. 根级合成按 `localeCompare('zh-Hans-CN', {numeric: true})` 排序，期望 `Nav-Classic-4x3`、`Nav-Main-16x9`、`Scene-Nav-Intro`；
  3. 每个 folder 的直接子合成同样按该比较器排序（新增，覆盖 `Vertical/Social` 等非根级作用域）。
- **未放宽**：folder 先于合成、同级按名称排序这两条断言都保留，且覆盖范围从「全局」细化为「逐级」，比原来更严格。
- 实现侧结构核对：`src/ui/NavPanel.tsx` 的 `buildRows` 用 `collator.compare` 排 folder 与合成，根级合成追加在 folder 行之后。

### 3.2 N-E28：UTF-16 码位排序 → 统一 `localeCompare`

- **原缺陷**：`texts.sort()` 走 JS 默认 UTF-16 码位序（`乙` U+4E59 < `甲` U+7532），与手写期望 `['S1-甲', 'S1-乙']` 不一致。
- **修正**：两侧都用 `new Intl.Collator('zh-Hans-CN')` 排序后比较，消除比较器口径差异。
- **未放宽**：仍断言过滤后恰为 S1 的这两条（S3 的 `S3-丙` 必须被排除），只是把「集合相等」的比较方式从码位序改为与产品一致的本地化序。

### 3.3 N-E30：对 disabled 勾选框 `uncheck()` 超时

- **原缺陷**：断言完 `frame=280`（镜头外）勾选框 `disabled` 且过滤不生效后，直接 `await filter.uncheck()`。Playwright 对 disabled 元素会等到超时（30s）才失败。
- **修正**：先 `gotoFrame(e, 0)` 回到 S1 内，断言勾选框恢复可用，再 `uncheck()`。
- **未放宽**：核心断言（镜头外 `disabled === true`、`title` 含「当前帧不在任何镜头内」、意见数回到 2 即过滤不生效）原样保留；新增的「回到镜头内恢复可用」是对 §4.9「勾选状态保留、回到镜头内自动恢复生效」的正向补充。

---

## 4. 只读边界与仓库状态

| 检查 | 结果 |
| --- | --- |
| `src/` 改动 | 本轮零改动（`git status --short src/` 的条目全部来自开发 Worker B 的实现，本轮未新增） |
| `examples/` 改动 | 无（`git status --short examples/` 为空） |
| 真实 `review/` 改动 | 无（`git status --short` 中无 `review/` 路径） |
| 临时文件残留 | 无（无 `.tmp/`、无 `*.log`、无 `node_modules` 变更；测试临时目录均在 `~/tmp` 且进程退出时清理） |
| 本轮修改文件 | 仅 `test/e2e/nav.test.ts`（3 处笔误）、`doc/release-v0.3.0-acceptance.md`（新建）、`doc/README.md`（索引登记） |
| 提交 / 标签 / 推送 | 均未执行 |

---

## 5. 验收结论

**给出通过回执。**

- `npm run typecheck`、`npm run build`、`TMPDIR="$HOME/tmp" npm test` 三条命令退出码均为 0，全量 **601 / 601** 通过，**0 失败、0 跳过、0 待办**。
- [实现设计 §11](ui-nav-and-aspect-design.md#11-验收清单阶段-4-全量验证逐条核对) 的 11 条验收项逐条通过（§2）。
- 红测留证登记的失败用例全部转绿（§2.3）；3 处测试自身笔误已修正且未放宽契约（§3）。
- 仓库无越界改动、无临时文件残留（§4）。

剩余动作（不属于本 Worker 职责）：由总指挥在 `dev` 上完成唯一一次封板提交，并在[项目开发台账](work-log.md)登记封板记录。
