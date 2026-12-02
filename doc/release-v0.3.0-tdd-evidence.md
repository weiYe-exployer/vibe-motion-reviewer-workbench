# v0.3.0 红测留证记录（R9-ASPECT / R10-NAV）

> 角色：独立测试与验证 Worker（C）。本阶段只写测试、夹具与本文；**未修改 `src/` 任何业务代码**，未提交、未打标签。
> 契约依据：[实现设计 §10.1 冻结裁决](ui-nav-and-aspect-design.md#101-指挥官裁决2026-12-02已冻结)、[需求规格 §8](REQUIREMENTS.md#8-v1-范围r8与-v030-范围扩展)、[测试设计](ui-nav-and-aspect-test-design.md)、[发布流程 §2](release-process.md)。
> 记录日期：2026-12-02。基线：`dev` 工作区（含步骤 1 设计文档，`src/` 仍为 v0.2.0 实现）。

---

## 0. 结论

新增/改写的 12 个测试文件在**当前未修改 `src/` 的基线上真实失败**，失败原因全部与冻结契约一致：

| 失败形态 | 命中用例 |
| --- | --- |
| 模块不存在（`ERR_MODULE_NOT_FOUND` / 缺导出） | `A-U01…A-U08`、`N-U01…N-U10`、`A-U09…A-U10` |
| 校验器丢弃未知字段 / 静默接受非法值 | `N-U12…N-U15`、`N-I01`、`N-I03` |
| 服务端放行非法尺寸（期望 400，实际 200） | `A-I01`、`A-I02`、`A-I03`、`A-I04b` |
| 旧 16:9 门禁拦截（选项 `disabled` + 「v1 仅支持 16:9」） | `A-E01`、`A-E03…A-E06`、`A-E10`、`A-E11`、`N-E16`、`N-E21`、`N-E26`、`R9-ASPECT-01` |
| 无错误边界 → 非法尺寸合成渲染期抛错 → 整页白屏 | `A-E13`、`A-E07`、`A-E14` |
| 容差未按缩放比校正 → 远处文字误命中 | `A-E09` |
| 新增 `data-testid` 不存在（`nav` / `nav-*` / `outline-*` / `breadcrumb-*` / `btn-*-act` / `timeline-act` / `note-only-shot`） | `N-E01…N-E31`（除三条保护性用例）、`N-E17` |

同批**通过**的阳性对照（§5）证明：① 改写 `R8-SCOPE-01` 没有顺手放宽既有断言；② 新增导航尚未实现时，旧拖拽轨与意见刻度的语义未被破坏。

---

## 1. 候选摘要

| 项 | 值 |
| --- | --- |
| 分支 | `dev` |
| 基线提交 | `b6469d9`（v0.2.0 封板） |
| 改动/新增文件数 | 27（`git ls-files -m` + `git ls-files -o --exclude-standard`，**排除本记录文件**） |
| 有序文件摘要 | 对上述 27 个文件按路径排序取 `shasum -a 256`，再对结果取 `shasum -a 256`：`14dc52d11473b622a79351358d02fd7ab4cbdfc9e8436b3dde2a17d627739b57` |

复核命令（仓库根目录执行；摘要随工作区内容变化）：

```sh
git rev-parse HEAD
{ git ls-files -m; git ls-files -o --exclude-standard; } | sort -u \
  | grep -v '^doc/release-v0.3.0-tdd-evidence.md$' > ~/tmp/v030-files.txt
xargs shasum -a 256 < ~/tmp/v030-files.txt | shasum -a 256
```

> 摘要排除本记录文件，便于在补写本文时仍能比对同一份代码/测试状态。工作区未提交，无法由 `git` 单独还原。

红测文件哈希（运行前后不变）：

| 文件 | sha256 |
| --- | --- |
| `test/unit/composition.test.ts` | `ad504ac41687bf508e1eb3ead2b45fe2eb5dacf6da937bd9509dcf8e11b7abc9` |
| `test/unit/timeline-nav.test.ts` | `095917bcaf92719069b1e4a4d9f75dafd5d63e080e232aa872e172e72a3e73ec` |
| `test/unit/timeline-label-validate.test.ts` | `36cdd558cd708fee9e1ae41c6f73b6521582f260ee8afb2abcd49240daa5ffd4` |
| `test/unit/word-gap-pad.test.ts` | `574696dbb3a05bf9f597615db8ed7e2050f8e3e83526920e38618eff2f11ab91` |
| `test/integration/composition-size.test.ts` | `a3877e26ccac747c9db9899148ec8c39e2399e77acaee4c0c75e82e4d116e2fd` |
| `test/integration/timeline-label.test.ts` | `bdd9e2dbdfbf07c66dc4356510b5fdd29be808a92754ebdbd56b4861b8e74987` |
| `test/e2e/aspect.test.ts` | `7a59f96cb56651e05f0f8aef778e347b14d8e3313fd1d13030aa722224efec76` |
| `test/e2e/aspect-invalid.test.ts` | `721c2d47f0c128d0b13145ae37563e5cb242e7fc1b6fa28d8d88a5d5ca6e3aae` |
| `test/e2e/nav.test.ts` | `d14b9b17231258838e3c2b266ea288d9e3009dd93623e62dfb492884dbeb76e4` |
| `test/e2e/nav-outline-invalid.test.ts` | `4b5d250fce5b869ebcde96e9b090e08c351c3e6886197db0af17d7b6a2a43291` |
| `test/e2e/nav-helpers.ts` | `a65251d144b4c8b446b57426305eb7736e526cf52315862aad023f1a3ab25b72` |
| `test/e2e/render.test.ts`（改写 R8-SCOPE-01） | `14a0ff5d876a4d7e1400a524159517ce5de848f6f4ebec5326b7bdff406106cb` |

---

## 2. 命令与计数

隔离：`TMPDIR="$HOME/tmp"`；夹具复制到 `~/tmp` 唯一目录，`--review-dir` 用 `mkdtemp`，服务 `port: 0`，浏览器 headless，交互只用真实鼠标键盘。

| 命令 | 退出码 | tests / pass / fail / cancelled / skipped / todo |
| --- | --- | --- |
| `node --test "test/unit/*.test.ts"`（全量单测） | 1 | 207 / 200 / 7 / 0 / 0 / 0 |
| `node --test test/unit/composition.test.ts` | 1 | 1 / 0 / 1 / 0 / 0 / 0（模块不存在，整文件失败） |
| `node --test test/unit/timeline-nav.test.ts` | 1 | 1 / 0 / 1 / 0 / 0 / 0（模块不存在） |
| `node --test test/unit/timeline-label-validate.test.ts` | 1 | 6 / 2 / 4 / 0 / 0 / 0 |
| `node --test test/unit/word-gap-pad.test.ts` | 1 | 1 / 0 / 1 / 0 / 0 / 0（缺导出） |
| `node --test test/integration/composition-size.test.ts` | 1 | 7 / 3 / 4 / 0 / 0 / 0 |
| `node --test test/integration/timeline-label.test.ts` | 1 | 4 / 2 / 2 / 0 / 0 / 0 |
| `node --test test/e2e/aspect.test.ts` | 1 | 11 / 3 / 8 / 0 / 0 / 0 |
| `node --test test/e2e/aspect-invalid.test.ts` | 1 | 4 / 1 / 3 / 0 / 0 / 0 |
| `node --test test/e2e/nav.test.ts` | 1 | 31 / 3 / 28 / 0 / 0 / 0 |
| `node --test test/e2e/nav-outline-invalid.test.ts` | 1 | 1 / 0 / 1 / 0 / 0 / 0 |
| `node --test test/e2e/render.test.ts` | 1 | 12 / 11 / 1 / 0 / 0 / 0 |

单元层 7 条失败 = 3 个整文件（模块/导出不存在）+ 4 条 `label` 校验断言；其余 200 条为既有 v0.2.0 单测，全部保持通过。

> 说明：`timeline-label.test.ts` 的 `N-I03` 用 45s 上限的子进程超时。基线把空串 `label` 静默接受、服务正常启动，用例主动结束进程并断言「不得仍在运行」，因此单条耗时约 45s（见 §3.3）。

---

## 3. 失败清单（原始摘录）

### 3.1 单元：模块/导出不存在

```
✖ test/unit/composition.test.ts
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../src/shared/composition.ts'
  imported from .../test/unit/composition.test.ts
```

```
✖ test/unit/timeline-nav.test.ts
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../src/shared/timeline-nav.ts'
```

```
✖ test/unit/word-gap-pad.test.ts
SyntaxError: The requested module '../../src/ui/fingerprint.ts'
  does not provide an export named 'wordGapPadPx'
```

### 3.2 单元：`label` 校验

| 编号 | 断言消息 | 期望 / 实际 |
| --- | --- | --- |
| N-U12 | `不得静默 trim` | 期望 `' 开场 '`；实际 `undefined`（字段被校验器丢弃） |
| N-U13 | `acts label="" 应被拒绝` | 期望 `ok=false`；实际 `ok=true` |
| N-U14 | `81 字符应拒绝` | 期望 `ok=false`；实际 `ok=true` |
| N-U15 | `validateTimelineFile` 整体失败 | 期望 `ok=false`；实际 `ok=true` |

```
✖ N-U12 label 合法：原样保留（含首尾空格不 trim、不改写）
  AssertionError [ERR_ASSERTION]: 不得静默 trim
  + actual - expected
  + undefined
  - ' 开场 '
✖ N-U13 label 空串/纯空格/非字符串：拒绝，path 与消息可定位
  AssertionError [ERR_ASSERTION]: acts label="" 应被拒绝
  true !== false
```

### 3.3 集成：服务端尺寸校验与 label

| 编号 | 断言消息 | 期望 / 实际 |
| --- | --- | --- |
| A-I01 | `PUT /api/compositions 含 0 宽` | 期望 `400`；实际 `200`（`{"ok":true,...}`） |
| A-I02 | 负尺寸 / `null` / `'NaN'` / `'Infinity'` | 期望 `400`；实际 `200` |
| A-I03 | 合法 + 非法混合 | 期望 `400`；实际 `200`（整批写入） |
| A-I04b | `1920.5` 非整数 | 期望 `400`；实际 `200` |
| N-I01 | `/api/meta` 透传 `label` | 期望 `'开场'`；实际 `undefined` |
| N-I03 | 空串 label 致命退出 | 期望退出码 `1`；实际服务照常启动（进程未退出） |

```
✖ A-I01 PUT /api/compositions 含 0 宽 → 400 且文案含合成 id 与冻结口径
  AssertionError [ERR_ASSERTION]: 期望 400，实际 200：
  {"ok":true,"timelines":{},"timelineSource":{},"timelineErrors":{},"warnings":[],"timelineBinding":"ok"}
✖ N-I03 启动时 label 为空串 → 退出码 1，stderr 指向 acts[0].label
  AssertionError [ERR_ASSERTION]: 非法 label 未致命：服务照常启动，进程未退出
  审阅工作台已启动：http://127.0.0.1:54821
```

### 3.4 E2E：画幅门禁与布局

| 编号 | 断言消息 | 期望 / 实际 |
| --- | --- | --- |
| A-E01 | `Nav-Classic-4x3 仍被禁用` | 期望 `disabled=false`；实际 `true`，文案含「（v1 仅支持 16:9）」 |
| A-E03 | `Nav-Portrait-9x16 仍被禁用` | 同上 |
| A-E04 | `Nav-Ultra-21x9 仍被禁用`（1000×700 溢出防护前置失败） | 同上 |
| A-E05 | `Nav-Portrait-9x16 仍被禁用` | 同上 |
| A-E06 | 切合成超时 | 选项禁用，`selectOption` 无法选中 |
| A-E10 | `Nav-Ultra-21x9 仍被禁用` | 同上 |
| A-E11 | 切合成超时 | 同上 |
| R9-ASPECT-01 | `Portrait-3x4 仍被禁用` | 期望 `disabled=false`；实际 `true` |

```
✖ A-E01 合成列表：6 个选项全部可选，无「仅支持 16:9」文案
  AssertionError [ERR_ASSERTION]: Nav-Classic-4x3 仍被禁用：
  Nav-Classic-4x3 · 1440×1080 · 90f（v1 仅支持 16:9）
✖ R9-ASPECT-01 非 16:9 合成可选、可渲染，并可保存独立意见
  AssertionError [ERR_ASSERTION]: Portrait-3x4 仍被禁用：
  Portrait-3x4 · 720×960 · 120f（v1 仅支持 16:9）
```

### 3.5 E2E：点选精度

```
✖ A-E09 容差按缩放比校正：未校正容差内的远处点不得命中 text
  AssertionError [ERR_ASSERTION]: 距文字顶部 37.3px（校正容差 32.6px）仍误命中 text
```

该用例先用真实 DOM 量出「未校正容差 `0.35×120=42px`」与「校正容差 `0.35×120×0.776≈32.6px`」，
取中点 `37.3px` 作为探针距离；基线按屏幕像素常量命中，契约要求不命中。断言还先校验
`baselinePad > correctedPad + 5`，缩放比变化导致两者接近时用例直接失败而非静默失去区分力。

### 3.6 E2E：非法尺寸渲染期崩溃（白屏）

```
✖ A-E13 非法尺寸合成不拖垮工作台
  AssertionError [ERR_ASSERTION]: 页面白屏：[data-testid=composition-select] 未出现。
  errors=["pageerror: TypeError: The \"width\" prop in <Composition id=\"Broken-0x0\">
  must be positive, but got 0."]
✖ A-E07 程序化选择非法尺寸合成被拦截
  page.selectOption: Timeout 30000ms exceeded. waiting for locator('[data-testid=composition-select]')
✖ A-E14 崩溃兜底下合法合成仍可点选并落盘
  page.selectOption: Timeout 30000ms exceeded. waiting for locator('[data-testid=composition-select]')
```

`A-E15`（崩溃来源可归因）在基线上**通过**：错误确实来自被审工程的 `validateDimension`，
不含 `src/ui/` 代码栈。它是阳性对照，同时为步骤 3 之后保持成立。

### 3.7 E2E：左侧导航与分轨（全部为「节点不存在」）

```
✖ N-E01 导航可折叠/展开
  Error: 未找到 [data-testid=nav]：左侧导航尚未实现（R10-NAV-01）
✖ N-E22 双轨存在与点击
  Error: 未找到 [data-testid=nav]：左侧导航尚未实现（R10-NAV-01）
✖ N-E28 仅看当前镜头
  Error: 未找到 [data-testid=note-only-shot]：「仅看当前镜头」过滤尚未实现（R10-NAV-06）
✖ N-E17 时间轴绑定失败降级
  Error: 未找到 [data-testid=nav]：左侧导航尚未实现（R10-NAV-01）
✖ N-E16 / N-E21 / N-E26（需先切到无时间轴合成）
  Error: 合成 Nav-Portrait-9x16 仍被禁用（R9-ASPECT-01 门禁未解除）
```

其中 `N-E16`、`N-E21`、`N-E26` 的前置条件是「切到无 timeline 的 9:16 合成」，
基线因 16:9 门禁无法切过去，失败原因归入 §3.4 的门禁，而不是导航缺失。

---

## 4. 用例与需求映射

| 需求 | 用例 |
| --- | --- |
| R9-ASPECT-01 | A-E01、A-E02、A-E03、A-E05、A-E06、A-E11、R9-ASPECT-01 |
| R9-ASPECT-02 | A-U01、A-U02、A-U03、A-I01…A-I04b、A-E07、A-E13、A-E14、A-E15 |
| R9-ASPECT-03 | A-U09、A-U10、A-E04、A-E08、A-E09、A-E10 |
| R9-ASPECT-04 | A-U04、A-U05、A-I05、A-I06、A-E02、A-E06 |
| R10-NAV-01 | N-E01、N-E02 |
| R10-NAV-02 | N-E03…N-E09 |
| R10-NAV-03 | N-U01…N-U05、N-E10…N-E17 |
| R10-NAV-04 | N-U06…N-U10、N-E18…N-E21 |
| R10-NAV-05 | N-E22…N-E27 |
| R10-NAV-06 | N-U11…N-U16、N-I01…N-I04、N-E12、N-E28…N-E31 |

---

## 5. 阳性对照（同批通过，证明未误伤既有契约）

| 编号 | 层 | 保护的行为 | 基线结果 |
| --- | --- | --- | --- |
| N-U11 | U | `label` 缺失时校验通过且不补空字段 | 通过 |
| N-U16 | U | 旧 `timeline.json`（无 label）仍通过 | 通过 |
| A-I04 | I | 合法画幅（16:9 / 9:16 / 21:9）不被新校验误伤 | 通过 |
| A-I05 / A-I06 | I | `defaultCompositionId` 非 `Scene-` 优先、3:4 也能被选中 | 通过 |
| N-I02 | I | `feedback.md` 分组标题不含 `label` | 通过 |
| N-I04 | I | 旧时间轴启动成功、桶内无 `label` 键 | 通过 |
| A-E02 | E | 默认合成选中 `Nav-Main-16x9`（不因 `Scene-` 声明在前而错选） | 通过 |
| A-E08 | E | 低缩放（1000×700）下点词间隙仍命中 `text` | 通过 |
| A-E12 | E | 主夹具全程零 console error | 通过 |
| A-E15 | E | 崩溃错误可归因到 `validateDimension`，不含 `src/ui/` 代码栈 | 通过 |
| N-E24 | E | 旧拖拽轨点 50% 仍自由跳到 150±6（不是块起点） | 通过 |
| N-E25 | E | `.timeline__mark` 仍只选中意见并跳到锚点帧 | 通过 |
| N-E32 | E | 导航夹具全程零 console error | 通过 |
| `R2-COMP-01…10` | E | `render.test.ts` 其余 11 条既有断言全部通过 | 通过 |

`N-E24`、`N-E25` 是**风险 R1 的保护性用例**：实现双轨后仍须通过，否则说明把旧色带改成了按钮。

---

## 6. 测试口径说明（供实现侧对齐）

1. **`prevShotTarget` 在镜头外空隙**：按实现设计 §4.6 的「同构规则」——`i === -1` 时取
   「`start` 小于当前帧的最后一个区间起点」。主夹具 `frame=270`（X1 `[250,270)` 之后）因此返回 **250**，
   `frame=250` 才返回 210。测试设计初稿写的 `270 → 210` 与该规则不一致，已按 §4.6 校准（§7）。
2. **`A-E09` 的探针距离**：不写死像素，而是从 DOM 实测字号与舞台缩放比后取两种容差的中点，
   并先断言两者差距 > 5px；这样在任意窗口尺寸下都保持区分力。
3. **`A-E13` 的控制台口径**：按 §3.1.1 / U13 冻结，含非法尺寸的独立夹具**豁免**「零 console error」，
   改为逐条断言「错误来自 `validateDimension` 且不含 `src/ui/` 代码栈」（A-E15）。
4. **`N-E30` 不在镜头空隙新建意见**：既有服务端契约要求新建锚点落在真实镜头内
   （`checkNewAnchor`），因此该用例只在 S1 / S3 各建一条，再把当前帧移到 280 验证「禁用且不生效」。
5. **`N-E29` 的交集语义**：两条待处理意见的帧锚都能精确派生（`needsReview=false`），
   因此「仅看当前镜头 + 只看需复核」的交集应为 **0 条**；若是覆盖语义则仍为 2 条。
6. **`N-E04` 的排序断言**：`localeCompare('zh-Hans-CN', {numeric: true})` 下根级合成为
   `Nav-Classic-4x3`、`Nav-Main-16x9`、`Scene-Nav-Intro`（已用 Node 实测）；folder 全部排在合成之前。
7. **夹具拆分**：`aspect-nav`（6 个合法尺寸合成，保持零 console error）与
   `aspect-invalid`（`Broken-0x0` + `Ok-16x9`）分开，理由同 §3.1.1。

---

## 7. 对测试设计文档的同步修订

按任务书要求，`doc/ui-nav-and-aspect-test-design.md` 已按 §10.1 冻结裁决校准：

| 位置 | 修订 |
| --- | --- |
| 文首状态 | 「测试设计稿」→「已按 §10.1 冻结裁决校准（v0.3.0 阶段 2）」 |
| §0 第 6 条 | 由「裁决前不写成断言」改为「已冻结，只取裁决一侧」 |
| §4.1.2 N-U09 | `frame=270` 的期望由 `prev=210` 改为 `prev=250`（X1 起点），并补 `frame=250 → 210`；与实现设计 §4.6 同构规则一致 |
| §6 标题与引言 | 标注为「历史留档，已裁决」；明确左列即最终口径、右列不写断言 |
| §10 自查表 | 「双向分叉、不预设结论」→「已收敛为单侧口径」 |

`A-U09` / `A-U10` 原属 `composition.test.ts`，实现时拆到独立文件 `test/unit/word-gap-pad.test.ts`，
避免「一个模块缺失导致整个单测文件无法加载」掩盖 `wordGapPadPx` 的独立失败原因。

---

## 8. 只读边界与隔离

- 本轮只写 `test/unit/`、`test/integration/`、`test/e2e/`、`test/fixtures/aspect-nav/`、
  `test/fixtures/aspect-invalid/`、`doc/ui-nav-and-aspect-test-design.md` 与本文件。
- `git status --short src/` 为空：`src/` 零改动。
- 所有浏览器运行在 `~/tmp` 的独立夹具副本上，`--review-dir` 唯一命名，服务 `port: 0`；
  未接管任何已运行预览，只结束本任务创建的进程；未写 `/tmp` 或 `/private/tmp`。
- 未修改被审示例工程 `examples/review-animation/review/`。
- 未提交、未打标签、未推送。
