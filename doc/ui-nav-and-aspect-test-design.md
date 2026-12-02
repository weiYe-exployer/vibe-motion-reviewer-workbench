# 任意画幅与左侧导航测试设计（R9-ASPECT / R10-NAV，v0.3.0）

> 状态：**已按 §10.1 冻结裁决校准（v0.3.0 阶段 2，2026-12-02）**。U1–U13 已全部裁决，本文只保留裁决一侧的口径；红测代码与原始失败证据见 [release-v0.3.0-tdd-evidence.md](release-v0.3.0-tdd-evidence.md)。
> 依据：[需求规格 §8](REQUIREMENTS.md#8-v1-范围r8与-v030-范围扩展)、[实现设计](ui-nav-and-aspect-design.md)、[发布流程](release-process.md)、[项目开发台账](work-log.md)、[测试复现指南](../test/README.md)、[既有测试设计](feedback-resolution-and-anchors-test-design.md)。
> 用例编号中的 `A-` 对应 R9-ASPECT，`N-` 对应 R10-NAV。凡标注「改写」的用例属于**需求口径变更**，必须在阶段 2 与红测同时落位，不得以跳过或放宽断言代替。

---

## 0. 结论摘要

1. **可先红后绿的用例分三层**：纯函数（`node --test`，无 DOM）、服务端集成（进程内 `startServer` + 真实 HTTP/磁盘）、浏览器 E2E（Playwright 真实鼠标键盘）。绝大多数新增契约可以先用单测钉死，E2E 只覆盖「必须看到画面与点击」的部分。
2. **v0.2.0 的 515 项中只有 `R8-SCOPE-01` 一项必须改写口径**（实现设计 §3.7），其余靠「新增 DOM 用新 testid、不改旧选择器」保证不动。本文 §7 给出逐条保护性用例，用来证明改写没有顺手放宽其它断言。
3. **新增独立夹具 `test/fixtures/aspect-nav/`**：同时含 16:9、3:4、9:16、1:1、21:9 与一个非法尺寸合成，以及两级 `<Folder>` 目录。既有 `test/fixtures/e2e` 只有 16:9 与 3:4，覆盖不了 9:16 / 1:1 / 21:9 / 多级目录 / `label`。
4. **点选精度必须用「缩放比差异」来测**，不能只在默认视口测一次：同一合成坐标在 1000×700 与 1900×1100 下的命中结果必须一致，且「远离文字 1em 处」必须不命中。
5. **导航测试的核心风险是「新 UI 抢走旧交互」**，因此每个新增可点击区域都配一条「既有行为不变」的负向用例（点轨道仍自由跳帧、点刻度仍只选意见、播放不被导航高亮打断）。
6. **未定项 U1–U13 已按 [实现设计 §10.1](ui-nav-and-aspect-design.md#101-指挥官裁决2026-12-02已冻结) 冻结**；本文 §6 保留双向对照仅作历史留档，实际断言只取冻结口径一侧（§6 首列），备选列不写成断言。

---

## 1. 设计原则

| 原则 | 落地方式 |
| --- | --- |
| 只断言可观察契约 | 断言只落在：纯函数返回值、HTTP 状态码与响应体、`feedback.json` 字节、`feedback.md` 文本、浏览器可见文本/属性/几何。不断言组件内部 state 名、不断言 React 树结构。 |
| 每个用例对应一个具体失败模式 | 每条用例写明「防的失败」，不写只走成功路径的用例。 |
| 负向与正向成对 | 每类新增能力（可选画幅、可点击块、过滤、折叠）都配一条「不该发生」的用例。 |
| DOM 只认 `data-testid` 与 `aria-*` | 新增元素必须带 testid；既有选择器保持原语义（实现设计 §6.2）。不使用 `nth-child` 定位新增元素。 |
| 复用仓库既有设施 | `test/support/fixtures.ts`、`--review-dir`、`--port 0`、`~/tmp` 唯一目录；不新建第二套临时目录策略。 |
| 几何一律实测 | 舞台坐标用 `boundingBox()` 与 `data-composition-width` 换算（既有 `stage()`/`at()`），不硬编码像素。 |
| 时间轴类断言用半开区间 | 帧区间一律 `[start, start+duration)`，边界用例取 `start-1 / start / start+duration-1 / start+duration` 四个点。 |

---

## 2. 隔离与运行约束（强制）

| 约束 | 做法 | 原因 |
| --- | --- | --- |
| 不写真实 `review/` | 一律 `--review-dir ~/tmp/vr-<name>-<随机>`（`mkdtemp`） | `examples/review-animation/review/` 是用户实际工作区 |
| 不改仓库内夹具与示例 | 运行时复制到 `~/tmp` 唯一目录；改时间轴只改副本 | 夹具只读 |
| 不占用户预览端口 | `--port 0` 或显式空闲端口 | 4400 可能是用户正开着的预览 |
| 不自动拉起浏览器 | 集成层 `--no-open`；E2E 由 Playwright 直连 | 避免弹窗干扰 |
| 临时文件只在 `~/tmp` | `TMPDIR="$HOME/tmp"`；禁用 `/tmp`、`/private/tmp` | 用户级与仓库约定 |
| 只清理本进程目录 | 由 `test/support/fixtures.ts` 统一跟踪；`VIBE_TEST_KEEP_TMP=1` 保留 | 不误删他人数据 |
| 无 console error | 每个 E2E 文件末尾断言 `e.errors` 为空 | 需求 §10-8 |

---

## 3. 新增夹具 `test/fixtures/aspect-nav/`

### 3.1 合成清单

| 合成 ID | 宽×高 | fps | 帧数 | Folder 路径 | 用途 |
| --- | --- | --- | --- | --- | --- |
| `Nav-Main-16x9` | 1920×1080 | 30 | 300 | 根 | 默认合成、主流程 |
| `Nav-Portrait-9x16` | 1080×1920 | 30 | 120 | `Vertical` | 竖屏、徽章 `9:16` |
| `Nav-Square-1x1` | 1000×1000 | 30 | 90 | `Vertical / Social` | 两级目录、徽章 `1:1` |
| `Nav-Ultra-21x9` | 2560×1080 | 30 | 150 | `Wide` | 超宽、溢出防护、徽章 `21:9` |
| `Nav-Classic-4x3` | 1440×1080 | 30 | 90 | 根 | 约分徽章 `4:3` |
| `Scene-Nav-Intro` | 1920×1080 | 30 | 60 | 根 | 默认挑选的 `Scene-` 排除项 |

**要点**：`Scene-` 合成声明顺序**放在最前**，用来证明「非 `Scene-` 优先」不是靠声明顺序碰巧成立。

**非法尺寸单独一个夹具**：`0×0` 会让 Remotion 在渲染期抛 `TypeError`（实现设计 F19），React 即使在错误边界捕获后仍会输出 `console.error`（F21），边界无法消除。若把它放进主夹具，`aspect.test.ts` 的「无 console error」断言就永远不成立。因此拆成两个夹具：

| 夹具 | 内容 | 用途 |
| --- | --- | --- |
| `test/fixtures/aspect-nav/` | 上表 6 个**尺寸合法**的合成 + 时间轴 | `aspect.test.ts`、`nav.test.ts` 全部用例；保持「零 console error」 |
| `test/fixtures/aspect-invalid/` | 1 个合法 `Ok-16x9` + 1 个 `Broken-0x0`（声明在最前） | 仅 `aspect-invalid.test.ts` 的 A-E13…A-E15；断言「不白屏 + 合法合成可用 + 崩溃可归因」 |

**为什么不合并**：错误边界是**兜底**，不是常规路径。把它混进主夹具会让「零 console error」这条需求 §10-8 的验收线变得无法断言，等于用夹具设计掩盖真实缺陷来源。

### 3.2 时间轴

`test/fixtures/aspect-nav/timeline.json` 只覆盖 `Nav-Main-16x9`：

```json
{
  "version": 1,
  "compositions": {
    "Nav-Main-16x9": {
      "version": 1,
      "fps": 30,
      "acts": [
        {"actId": 1, "start": 0, "durationInFrames": 90, "label": "开场"},
        {"actId": 2, "start": 90, "durationInFrames": 210}
      ],
      "shots": [
        {"shotId": "S1", "start": 0, "durationInFrames": 60, "actId": 1, "label": "信标"},
        {"shotId": "S2", "start": 60, "durationInFrames": 30, "actId": 1},
        {"shotId": "S3", "start": 90, "durationInFrames": 120, "actId": 2},
        {"shotId": "S4", "start": 210, "durationInFrames": 40, "actId": 2},
        {"shotId": "X1", "start": 250, "durationInFrames": 20, "actId": null}
      ]
    }
  }
}
```

覆盖点：

- 幕 1 有 label、幕 2 无 label（回退 `第 2 幕`）。
- 镜头 S1 有 label、S2/S3/S4 无 label（回退 shotId）。
- `X1` 的 `actId === null` → 末尾「未分幕」组。
- 幕 2 区间 `[90,300)`，S4 结束于 250，`X1` 到 270；`270–299` 是**镜头外空隙**，用于跳镜边界与面包屑「镜头外」。
- 幕 1 `[0,90)` 与 S1+S2 完全覆盖，无空隙；幕 2 有 `270–299` 空隙，用于「幕内但镜头外」。

### 3.3 画面内容

`Nav-Main-16x9` 复用 `test/fixtures/e2e` 的 Rich 结构（SVG `<text>`+`<tspan>`、`<circle>`、`<rect>`、`<Img>`、全屏背景、`opacity:0` 叠层），并把 `AT` 坐标表复制到本夹具的测试辅助 `nav-helpers.ts` 中（`title`、`titleGap`、`circle`、`rect`、`img`）。

其余画幅各放一个居中 `<div>` 文本与一个 SVG 圆形，供渲染与点选断言：

| 合成 | 标记文本 | 点选目标（合成坐标） |
| --- | --- | --- |
| `Nav-Portrait-9x16` | `PORTRAIT-NAV` | 中心圆 `(540, 960)`，半径 80 |
| `Nav-Square-1x1` | `SQUARE-NAV` | 中心圆 `(500, 500)`，半径 80 |
| `Nav-Ultra-21x9` | `ULTRA-NAV` | 中心圆 `(1280, 540)`，半径 80 |
| `Nav-Classic-4x3` | `CLASSIC-NAV` | 中心圆 `(720, 540)`，半径 80 |
| `Scene-Nav-Intro` | `SCENE-NAV` | 中心圆 `(960, 540)`，半径 80 |

标记文本用于 A-E03 的「切换后画面确实是该合成」断言；中心圆用于 A-E05 的跨画幅点选落盘。主夹具中**没有**非法尺寸合成。

---

## 4. 分层用例

### 4.1 单元（`test/unit/`）

#### 4.1.1 `composition.test.ts`（新建）

| 编号 | 断言 | 防的失败 |
| --- | --- | --- |
| A-U01 | `isValidCompositionSize(1920,1080)===true`；`(720,960)`、`(1000,1000)`、`(2560,1080)` 均为 `true` | 门禁残留（只放行 16:9） |
| A-U02 | `(0,1080)`、`(1080,0)`、`(-1,1080)`、`(NaN,1080)`、`(Infinity,1080)`、`(undefined,1080)`、`('1920',1080)`、`(1920.5,1080)` 均为 `false`，`reason` 分别为 `non-positive`/`not-finite`/`missing`/`not-integer` | 非法尺寸放行导致 `scale = Infinity/NaN`，或非整数尺寸触发 Remotion 渲染期崩溃 |
| A-U03 | `compositionOptionState({width:0,height:0})` → `{disabled:true, reason:'non-positive', suffix:'（尺寸非法：必须为正）'}`；`{width:1920.5,height:1080}` → `suffix:'（尺寸非法：非整数）'`；合法项 `suffix===''` 且 `disabled===false` | 前端两处各写一份禁用逻辑而漂移 |
| A-U04 | `pickDefaultComposition` 六组输入见实现设计 §3.3 表格，逐行断言 | 默认合成仍绑 `-16x9` 或选了 `Scene-` |
| A-U05 | 全为非法尺寸 → `null`；空数组 → `null` | 空工程崩溃 |
| A-U06 | `aspectBadge`：`1920×1080→'16:9'`、`1080×1920→'9:16'`、`720×960→'3:4'`、`1440×1080→'4:3'`、`1000×1000→'1:1'`、`2560×1080→'21:9'`（64:27 超出约分上限，比值在 21:9 的 2% 内）、`1601×1000→'1.60:1'`、`0×1080→'—'` | 徽章算错或对非法尺寸抛错 |
| A-U07 | `aspectBadge(1921,1081)` 不崩溃，返回 `'16:9'`（2% 容差内） | 非整数尺寸走约分分支除零/异常 |
| A-U08 | `formatCompositionSummary`：`1920×1080/30fps/390 → '1920×1080 · 16:9 · 30fps · 13.0s（390f）'`；`fps=0` 时不含 `s（` 段 | 摘要格式漂移 |
| A-U09 | `wordGapPadPx(48, 0.5)===8.4`、`(48,1)===16.8`、`(48,2)===33.6`（`0.35×48×scale`，容差 1e-9） | 容差未按缩放比校正（R9-ASPECT-03 核心） |
| A-U10 | `wordGapPadPx(48,0)===0`、`(48,-1)===0`、`(48,NaN)===0`、`(0,1)===0`、`(NaN,1)===0` | 零/负缩放产生 `-0` 或 `NaN` 容差，导致「命中一切」 |

#### 4.1.2 `timeline-nav.test.ts`（新建）

| 编号 | 断言 | 防的失败 |
| --- | --- | --- |
| N-U01 | `actLabel({actId:1,…,label:'开场'})==='开场'`；无 label → `'第 1 幕'`；`label:'  '` 不会出现在合法数据里（由校验拒绝），但 `actLabel` 对空串仍回退 | 回退文案缺失 |
| N-U02 | `shotLabel` 同构：有 label 用 label，无则 shotId | 同上 |
| N-U03 | `shotAtFrame` 半开区间：`0→S1`、`59→S1`、`60→S2`、`89→S2`、`90→S3`、`270→null`、`299→null` | 边界差一帧 |
| N-U04 | `actAtFrame`：`0→幕1`、`89→幕1`、`90→幕2`、`299→幕2` | 同上 |
| N-U05 | `groupShotsByAct`：输出 `[{幕1,[S1,S2]},{幕2,[S3,S4]},{null,[X1]}]`；空幕仍输出；`actId===null` 组在末尾；无未分幕镜头时不含该组 | 未分幕镜头丢失或被排到幕前 |
| N-U06 | `prevActTarget`：`frame=0→null`、`45→0`、`90→0`、`389→90`（末幕回本幕首） | 边界表（实现设计 §4.6）实现偏差 |
| N-U07 | `nextActTarget`：`0→90`、`45→90`、`90→null`、`389→null` | 末幕不越界 |
| N-U08 | 幕间空隙：acts `[0,90)`、`[100,200)`，`frame=95` → `prev=0`、`next=100` | 空隙处按钮失效或跳错 |
| N-U09 | `prevShotTarget`/`nextShotTarget` 在 `frame=270`（X1 之后）：按 §4.6 同构规则 `prev=250`（X1 起点）、`next=null`；`frame=250`（X1 起点）→ `prev=210`（S4 起点） | 镜头外无法回到最近区间起点；规则与跳幕不一致 |
| N-U10 | `table===null` 时四个跳转函数全部返回 `null` | 无表时按钮可点并跳到 0 |

#### 4.1.3 `validate.test.ts`（追加）

| 编号 | 断言 | 防的失败 |
| --- | --- | --- |
| N-U11 | `label` 缺失 → `ok:true` 且 `value.acts[0]` 无 `label` 键（`'label' in act === false`） | 给旧数据补空字段，改变落盘/投影形状 |
| N-U12 | `label:'开场'` → 原样保留（含首尾空格时不 trim） | 静默改写用户数据 |
| N-U13 | `label:''`、`'   '`、`123`、`null`、`{}` → `ok:false`，`path` 为 `acts[i].label` / `shots[i].label`，消息含「非空字符串」 | 非法 label 放行后 UI 显示空白 |
| N-U14 | `label` 长度 80 → 通过；81 → 失败，消息含「80」 | 超长撑破 240px 导航 |
| N-U15 | `validateTimelineFile` 中某桶 label 非法 → 整体 `ok:false` 且 issue 带 `compositionId` | V0 失败未被识别为致命 |
| N-U16 | 既有用例（`TIMELINE` 常量无 label）全部仍通过 | 新增字段破坏旧契约 |

### 4.2 集成（`test/integration/`）

#### 4.2.1 `composition-size.test.ts`（新建）

| 编号 | 步骤 | 断言 | 防的失败 |
| --- | --- | --- | --- |
| A-I01 | `PUT /api/compositions` 含 `{width:0}` | `400`，`error` 含 `合成尺寸非法` 与合成 id | 服务端放行 0 宽（缩放 `Infinity`） |
| A-I02 | 同上，`{width:NaN}`（JSON 里用 `null` 或字符串模拟，见下） | `400`，`error` 含 `非有限数` | `NaN` 经 JSON 变 `null` 后 `typeof !== 'number'` 的旧校验已能拦；新增用例确保错误文案仍可定位 |
| A-I03 | 含一个合法 + 一个非法合成 | `400`，且 `GET /api/meta` 的 `compositions` **与请求前一致**（整批拒绝，无部分写入） | 半批写入导致 UI 与 meta 不一致 |
| A-I04 | 全部合法（`1920×1080`、`1080×1920`、`2560×1080`） | `200`，`timelines`/`timelineSource` 正常返回 | 新校验误伤合法画幅 |
| A-I04b | 含非整数尺寸 `{width:1920.5}` | `400`，`error` 含 `合成尺寸非法` | 非整数绕过服务端校验 |
| A-I05 | `GET /api/meta` 的 `defaultCompositionId` | 注册 `[Scene-X, Main-9x16]` 后为 `Main-9x16` | 服务端默认挑选未收敛 |
| A-I06 | 注册 `[Only-3x4]`（720×960） | `defaultCompositionId === 'Only-3x4'` | 默认挑选仍要求 16:9 |

> `NaN`/`Infinity` 在 JSON 中无法表达，A-I02 通过 `POST` 原始字符串体（`{"width":null}` / `{"width":"NaN"}`）覆盖「非 number」路径；`Infinity` 由前端 `Number.POSITIVE_INFINITY` 场景在 A-U02 单测覆盖。

#### 4.2.2 `timeline-label.test.ts`（新建）

| 编号 | 步骤 | 断言 | 防的失败 |
| --- | --- | --- | --- |
| N-I01 | 启动服务，`timeline.json` 含 `label` | `GET /api/meta` 的 `timelines[id].acts[0].label === '开场'` | 服务端剥掉未知字段 |
| N-I02 | 同上 | `feedback.md` 分组标题仍为 `## {compositionId} · {shotId} · N 条`，不含 `开场` | label 泄漏进投影 |
| N-I03 | 启动时 `label:''` | 进程退出码 `1`，stderr 含 `acts[0].label` | 非法 label 被静默接受 |
| N-I04 | 旧 `timeline.json`（无 label） | 启动成功，`timelines[id]` 的 act 无 `label` 键 | 兼容性回归 |

### 4.3 E2E（`test/e2e/`）

新增三个文件，避免与既有文件共享浏览器状态：

- `test/e2e/aspect.test.ts`：画幅、布局、点选精度、默认合成（夹具 `aspect-nav`，尺寸全合法）。
- `test/e2e/nav.test.ts`：导航、面包屑、跳幕/跳镜、双轨、镜头过滤（夹具 `aspect-nav`）。
- `test/e2e/aspect-invalid.test.ts`：非法尺寸兜底（夹具 `aspect-invalid`，A-E07、A-E13…A-E15）。

前两者共用 `test/e2e/nav-helpers.ts`（新建），基于 `openE2E` 扩展：打开 `test/fixtures/aspect-nav`，等待 `[data-testid=nav]` 出现，提供 `gotoFrame`（沿用既有「点轨道 + 方向键收敛」）与 `stage()`/`at()`。`aspect-invalid.test.ts` 用独立的小型打开函数，不等待 `nav`（该夹具只有 2 个合成、无目录层级）。

#### 4.3.1 `aspect.test.ts`

| 编号 | 用例 | 断言 | 防的失败 |
| --- | --- | --- | --- |
| A-E01 | 合成列表 | 主夹具 `<select>` 有 6 个 option，全部 `disabled===false`，无「仅支持 16:9」文案 | 门禁残留 || A-E02 | 默认合成 | 初始 `composition-select` 的 `value==='Nav-Main-16x9'`（不是声明在最前的 `Scene-Nav-Intro`） | 默认挑选仍按声明顺序 |
| A-E03 | 切到 3:4 / 9:16 / 1:1 / 21:9 | 每次切换后：`frame-readout` 为 `0`、舞台 `width/height` 比例与合成一致（容差 0.02）、`document.body.innerText` 含该合成的标记文本 | 画幅切换白屏或比例错 |
| A-E04 | 21:9 溢出防护 | 视口 1000×700 下切到 `Nav-Ultra-21x9`：`notes-panel` 的 `box.x + box.width <= 1000`，且 `document.scrollingElement.scrollWidth <= clientWidth` | `.stage` 撑破布局、面板被挤出 |
| A-E05 | 点选 + 落盘（9:16） | 切到 `Nav-Portrait-9x16`，开启点选，点中心圆 `(540,960)` → 保存 → `feedback.json` 中该条 `compositionId==='Nav-Portrait-9x16'`，`fingerprint.bbox` 落在 `[0,1080]×[0,1920]` 内 | 非 16:9 下点选坐标错 |
| A-E06 | 不同画幅隔离 | 在 9:16 存 1 条、切到 1:1 存 1 条 → 两个 `compositionId` 各自 1 条，互不串扰；切回 9:16 只看到自己的 1 条 | 切合成未重置或列表未按合成过滤 |
| A-E07 | 非法尺寸不可选（独立夹具） | 在 `aspect-invalid` 夹具中 `selectOption('Broken-0x0')` 后 `value` 仍为 `Ok-16x9`；`btn-pick` 的 `disabled` 状态不变 | 程序化选择绕过禁用 |
| A-E08 | 词间隙在低缩放下仍命中 | 视口 1000×700，点标题词间隙 `AT.titleGap` → 保存 → `fingerprint.tagName === 'text'` | 容差缩小后词缝穿透到背景 |
| A-E09 | 高缩放下不误命中远处文字 | 视口 1900×1100，取标题文字矩形上方 `1.2 × 渲染字号` 处的空白点 → 点选 → 结果不是该 `<text>`（应为 `no-element` 或其它元素） | 容差未校正导致远处文字被误命中 |
| A-E10 | 选中框最小可读 | 在 21:9 合成里选一个合成坐标 `4×4` 的元素 → `.pick-selected` 的 `boundingBox()` 宽高均 `>= 8`，且 `data-min-clamped==='true'`；落盘 `bbox.width` 仍为 4 | 极小元素选中框不可见或落盘被篡改 |
| A-E11 | 切合成重置交互态 | 开启点选并选中一条意见 → 切换合成 → `btn-pick` 的 `aria-pressed==='false'`、`note-item.note--active` 数量为 0 | 跨画幅残留选中导致误操作 |
| A-E12 | 无 console error | 主夹具 `e.errors` 为空 | 需求 §10-8 |
| A-E13 | 非法尺寸合成不拖垮工作台（独立夹具） | `aspect-invalid` 夹具页面正常加载：`composition-select` 出现、option 数 2、`Ok-16x9` 可选中并渲染 `OK-MARK`、`render-error-banner` 可见且含 `声明非法` | Remotion 渲染期抛错导致整页白屏（实现设计 F19/F20） |
| A-E14 | 合法合成在崩溃兜底下仍可点选（独立夹具） | A-E13 状态下开启点选并点 `Ok-16x9` 的标题 → 保存成功、`feedback.json` 有 1 条 | 错误边界吞掉子树后 `CompositionManager` 失效 |
| A-E15 | 崩溃来源可归因（独立夹具） | A-E13 状态下 `e.errors` 中每一条都包含 `must be positive` 或 `must be an integer`，且不含 `src/ui/` 代码栈 | 工作台自身在非法尺寸路径上抛错，被误当作被审工程问题 |

#### 4.3.2 `nav.test.ts`

| 编号 | 用例 | 断言 | 防的失败 |
| --- | --- | --- | --- |
| N-E01 | 导航存在与折叠 | `[data-testid=nav]` 可见；点 `nav-toggle` → `data-collapsed==='true'` 且 `nav` 不可见、`aria-expanded==='false'`；再点 → 恢复。折叠前后 `frame-readout` 与 `note-item` 数量不变 | 折叠丢失播放位置或意见 |
| N-E02 | 双 Tab 切换 | 默认 `nav-tab-compositions` 的 `aria-selected==='true'`；点 `nav-tab-outline` → 大纲可见、目录隐藏；切回恢复 | Tab 状态机错乱 |
| N-E03 | 目录树多级嵌套 | 存在 `nav-folder[data-folder-path='Vertical']` 与 `nav-folder[data-folder-path='Vertical/Social']`；`Nav-Square-1x1` 位于 `Vertical/Social` 下 | 多级 folder 只渲染一级 |
| N-E04 | 目录排序 | 根级合成顺序为 `Nav-Classic-4x3`、`Nav-Main-16x9`、`Scene-Nav-Intro`（`localeCompare('zh-Hans-CN', {numeric:true})`，已用 Node 实测）；根级 folder（`Vertical`、`Wide`）全部排在合成之前 | 排序不稳定或 folder 与合成混排 |
| N-E05 | 目录搜索 | 输入 `portrait` → 只剩 `Nav-Portrait-9x16`，其祖先 `Vertical` 可见且展开；输入 `zzz` → `nav-empty` 可见 | 搜索不保留祖先或不过滤 |
| N-E06 | 搜索清空恢复折叠态 | 手动折叠 `Vertical` → 搜索 `square`（强制展开）→ 清空搜索 → `Vertical` 回到折叠 | 搜索覆盖用户折叠状态且不恢复 |
| N-E07 | 画幅徽章 | 展开全部 folder 后按渲染顺序取 `nav-composition` 的 `nav-aspect-badge` 文本：`Vertical/Social` 内 `Nav-Square-1x1`→`1:1`，`Vertical` 内 `Nav-Portrait-9x16`→`9:16`，`Wide` 内 `Nav-Ultra-21x9`→`21:9`，根级 `Nav-Classic-4x3`→`4:3`、`Nav-Main-16x9`→`16:9`、`Scene-Nav-Intro`→`16:9` | 徽章算法错，或 folder/合成混排 |
| N-E08 | 底部摘要 | 当前 `Nav-Main-16x9` 时 `nav-summary` 文本匹配 `/1920×1080 · 16:9 · 30fps · 10\.0s（300f）/` | 摘要缺段或格式漂移 |
| N-E09 | 目录点击切合成 | 点 `nav-composition[data-composition-id='Nav-Ultra-21x9']` → `select` 值同步、`data-active==='true'`、舞台比例 ≈ 21:9、帧回到 0 | 两条切换路径行为不一致 |
| N-E10 | 大纲结构 | 切到大纲 Tab：2 个幕节点 + 1 个「未分幕」组；幕 1 展开含 `S1`、`S2`；末尾组含 `X1`；不存在空幕节点 | 未分幕镜头丢失或凭空多出空幕 |
| N-E11 | 大纲帧范围 | `outline-act[data-act-id='1']` 的 range 文本为 `0–89`；`S1` 为 `0–59`、`S2` 为 `60–89`、`X1` 为 `250–269` | 闭区间差一帧 |
| N-E12 | 大纲 label 回退 | 幕 1 显示 `开场`；幕 2 显示 `第 2 幕`；`S1` 显示 `信标`；`S2` 显示 `S2` | 回退文案缺失 |
| N-E13 | 点击幕/镜头跳帧 | 点 `outline-shot[data-shot-id='S3']` → `frame-readout==='90'` 且暂停；点幕 2 → `90` | 跳转未用 `seekTo(start)` |
| N-E14 | 播放时实时高亮 | 跳到 0 → 播放 → 等到帧 `>60` → `outline-shot[data-shot-id='S2']` 的 `data-current==='true'`，`S1` 为 `false` | 高亮不随帧更新 |
| N-E15 | 大纲搜索 | 输入 `S3` → 只显示 `S3` 及其父幕；输入 `开场` → 幕 1 及其全部镜头可见 | 搜索口径与目录不一致 |
| N-E16 | 无时间轴降级 | 切到 `Nav-Portrait-9x16` 再切大纲 Tab → `outline-empty[data-reason='none']` 可见，无 `outline-act` | 无表时崩溃或空白 |
| N-E17 | 时间轴无效降级 | 用 `timeline.json` 副本把幕 2 的 `durationInFrames` 改到越界 → 重载 → `outline-empty[data-reason='invalid']` 且含错误片段 | 表无效与无表混为一谈 |
| N-E18 | 面包屑 5 态 | `frame=0` → act `开场`、shot `信标`；`frame=95` → act `第 2 幕`、shot `S3`；`frame=280`（幕内镜头外）→ act `第 2 幕`、shot `镜头外`；切到无表合成 → act `无时间轴`、shot `—`；`X1` 内（`frame=255`）→ act `未分幕`、shot `X1` | 面包屑与派生函数不一致 |
| N-E19 | 跳幕边界 | `frame=0` → `btn-prev-act` 禁用、`btn-next-act` 可用；点后者 → `90`；此时 `btn-next-act` 禁用；`frame=45` 点 `btn-prev-act` → `0` | 边界表实现偏差 |
| N-E20 | 跳镜边界 | `frame=0` 点 `btn-next-shot` → `60`；`frame=270` 点 `btn-prev-shot` → `210`；`frame=250`（X1 起点）点 `btn-prev-shot` → `210` | 空隙处跳错 |
| N-E21 | 无表时跳转禁用 | 切到 `Nav-Portrait-9x16` → 四个按钮 `disabled===true`，`title` 含 `无可用时间轴` | 无表时按钮可点并跳到 0 |
| N-E22 | 双轨存在与点击 | `timeline-act` 数量 2、`timeline-shot-block` 数量 5；点 `timeline-act[data-act-id='2']` → 帧 `90`；点 `timeline-shot-block[data-shot-id='S4']` → 帧 `210` | 双轨未渲染或跳错 |
| N-E23 | 双轨位置比例 | `timeline-act[data-act-id='2']` 的 `style` 含 `left: 30%`（90/300）；`S3` 的 `left: 30%`、`width: 40%` | 比例算错 |
| N-E24 | 旧轨道仍自由跳帧 | 在 `[data-testid=timeline-track]` 的 50% 处点击 → 帧 `150 ± 6`；**不是** 90 或 210 | 旧色带被改成按钮（风险 R1） |
| N-E25 | 意见刻度仍只选意见 | 存一条帧 60 的意见 → 点 `.timeline__mark` → 该意见 `note--active`，帧为 60；点另一位置不改变选中 | 双轨抢走刻度点击 |
| N-E26 | 无表回退单轨 | 切到 `Nav-Portrait-9x16` → 无 `timeline-act` / `timeline-shot-block`，`timeline-track` 仍可点跳帧 | 降级时报错或轨道消失 |
| N-E27 | 播放头跨轨 | `timeline__head` 的 `boundingBox().height` 覆盖三行（`>= timeline__stack` 高度 − 2） | 播放头只在一行内 |
| N-E28 | 仅看当前镜头过滤 | 在 `frame=0`（S1）存 2 条、`frame=90`（S3）存 1 条 → 勾选 `note-only-shot` → 只剩 S1 的 2 条；取消勾选 → 3 条 | 过滤未生效或未叠加 |
| N-E29 | 与只看需复核叠加 | S1 的 2 条中 1 条被置为 `fixed`（走 `/complete`）→ 同时勾选两个勾选框 → 只剩需要复核的 1 条 | 两个过滤是覆盖而非交集 |
| N-E30 | 无当前镜头时禁用 | `frame=280`（镜头外）→ `note-only-shot` 的 `disabled===true`，且即使此前勾选也显示全部意见 | 镜头外过滤生效导致列表空 |
| N-E31 | 切换合成重置过滤 | 勾选 `note-only-shot` 后切到 `Nav-Ultra-21x9` → 勾选框 `checked===false` | 跨合成误过滤 |
| N-E32 | 无 console error | `e.errors` 为空 | 需求 §10-8 |

---

## 5. 需求 → 用例映射与验收矩阵

### 5.1 R9-ASPECT

| 需求 | 验收标准 | 用例 | 层 | 优先级 |
| --- | --- | --- | --- | --- |
| R9-ASPECT-01 解除 16:9 门禁 | 任意正有限宽高可切换、播放、点选、保存 | A-E01、A-E03、A-E05、A-E06、A-E11 | E2E | P0 |
| R9-ASPECT-02 非法尺寸防御 | 只拦 `<=0`/非有限/非整数；前后端双向；渲染期不白屏 | A-U01、A-U02、A-U03、A-I01…A-I04b、A-E01、A-E07、A-E13、A-E14 | 单测 + 集成 + E2E | P0 |
| R9-ASPECT-03 布局与点选精度 | `min-width:0`/`overflow:hidden`；容差按缩放比 | A-U09、A-U10、A-E04、A-E08、A-E09、A-E10 | 单测 + E2E | P0 |
| R9-ASPECT-04 默认合成与兼容 | 非 `Scene-` 优先、不强绑 `-16x9`；旧数据零迁移 | A-U04、A-U05、A-I05、A-I06、A-E02、A-E06 | 单测 + 集成 + E2E | P0 |

### 5.2 R10-NAV

| 需求 | 验收标准 | 用例 | 层 | 优先级 |
| --- | --- | --- | --- | --- |
| R10-NAV-01 可折叠双 Tab | 折叠/展开、双 Tab、不改变播放与选中 | N-E01、N-E02 | E2E | P0 |
| R10-NAV-02 合成目录树 | 多级 folder、搜索、徽章、底部摘要 | N-E03…N-E09 | E2E | P0 |
| R10-NAV-03 分幕/分镜大纲 | 分组、范围、角标、搜索、点击跳转、实时高亮、无表降级 | N-U01…N-U05、N-E10…N-E17 | 单测 + E2E | P0 |
| R10-NAV-04 面包屑与跳幕/跳镜 | 5 态面包屑、边界表、无表禁用 | N-U06…N-U10、N-E18…N-E21 | 单测 + E2E | P0 |
| R10-NAV-05 底部双轨 | 双轨可点跳起帧、保留拖拽/刻度/播放头、无表回退 | N-E22…N-E27 | E2E | P0 |
| R10-NAV-06 可选 label 与镜头筛选 | label 校验/兼容/回退；过滤叠加与禁用 | N-U11…N-U16、N-I01…N-I04、N-E12、N-E28…N-E31 | 单测 + 集成 + E2E | P0 |

---

## 6. 未定项对应的测试分叉（历史留档，已裁决）

阶段 1 已按 [实现设计 §10.1](ui-nav-and-aspect-design.md#101-指挥官裁决2026-12-02已冻结) 全部裁决并冻结；下表左列（暂定口径）即最终口径，**已全部落成断言**，右列备选不写断言。保留此表只为说明「为什么没选另一侧」。

| 未定项 | 若选暂定口径 | 若选备选 |
| --- | --- | --- |
| U1 双轨实现位置 | 保留 N-E24（旧轨道自由跳帧）；新增行独立 testid | 需改写 N-E24 与 `example-review`/`ledger`/`jsx-anchor`/`example-act2-edges` 的 `gotoFrame`，改为点击 `timeline-shot-block` 后方向键收敛；`timeline.test.ts` 的跳帧断言改为「点镜轨跳起点」 |
| U2 折叠持久化 | N-E01 断言重载后 `data-collapsed==='false'` | 追加「折叠 → 重载 → 仍折叠」用例 |
| U3 合成级意见与镜头过滤 | N-E28 追加「合成级意见在勾选后隐藏」 | 改为「合成级意见仍可见」 |
| U4 当前幕强制展开 | N-E14 后追加「手动折叠当前幕 → 播放跨幕前不自动展开」 | 改为「播放跨幕后自动展开」 |
| U5 大纲自动滚动 | 不断言滚动位置（只断言 `data-current`） | 追加 `scrollTop` 变化断言 |
| U6 角标计数口径 | 追加「改时间轴后角标不变」 | 改为「改时间轴后角标按派生值变化」 |
| U7 徽章近似 | A-U06 的 `2560×1080→21:9` 与 `1920×817→2.35:1` 保留 | 若只做约分，`2560×1080→64:27`，`1920×817→1920:817`，A-U06 相应改写 |
| U8 非法尺寸注册策略 | A-I01…A-I03 断言整批 400 | 改为断言「200 + warnings 含 `invalid-composition` + 合法项已注册」 |
| U9 快捷键 | 不测 | 追加键盘用例 |
| U10 导航宽度 | N-E04 前不测宽度 | 追加 `nav` 宽 240px 与拖拽持久化用例 |
| U11 label 上限 | N-U14 断言 81 失败 | 改为断言 81 截断且原值保留 |
| U12 未分幕位置 | N-U05 / N-E10 断言末尾 | 改为断言置顶 |
| U13 渲染期崩溃兜底 | 保留 A-E13 / A-E14 / A-E15（有错误边界，独立 `aspect-invalid` 夹具）；主夹具保持零 console error | 无错误边界：`aspect-invalid` 夹具的 A-E13 改为「CLI 启动时拒绝该工程并给出可读错误」（需同时改 `bin` 与集成层，范围扩大）；A-E14 / A-E15 删除 |

---

## 7. v0.2.0 回归保护清单

改写 `R8-SCOPE-01` 时，下列用例必须**逐条仍通过**，用来证明「改的是范围口径，不是放宽断言」。

| 既有用例 | 文件 | 本次必须保持 |
| --- | --- | --- |
| `R2-COMP-01` 三个合成列出 | `render.test.ts` | option 数量与 value 集合不变 |
| `R2-COMP-02` 主合成渲染 | `render.test.ts` | 舞台比例 ≈ 16:9 |
| `R2-COMP-03…09` 播放/逐帧/边界/读out | `render.test.ts` | 全部不变 |
| `R2-COMP-10` 点选模式下点时间轴仍跳帧 | `render.test.ts` | 旧轨道可点，帧 ≈ 150 |
| `R3-PICK-*` 点选命中链 | `pick.test.ts` | 含词间隙、透明层、80% 背景、`data-review-id`、resize 不漂移 |
| `R4-COORD-02` resize 后同一意见指向同一位置 | `pick.test.ts` | 不变 |
| `R5`/`R6` 意见保存与重载 | `notes.test.ts` | 不变 |
| 时间轴交互 | `timeline.test.ts` | 空白轨道点击、拖拽释放、刻度点击、←/→ 单帧、Shift 15 帧 |
| 台账全链路 | `ledger.test.ts` | 含 `.timeline__shot` 的 title 与 left% 断言 |
| 两幕示例 | `example-review.test.ts` | 含 `option` 文案 `/1920×1080/`、`/390f/`、`.timeline__shot` 两条带 |
| 第二幕描边 | `example-act2-edges.test.ts` | 含缩小舞台后点选、`.transport__hint` |
| JSX 精确定位 | `jsx-anchor.test.ts` | 含实例区分、重建后复核 |
| 定位两态 UI | `resolution-status.test.ts` / `resolution-draft.test.ts` | 含 `note-tab-history`、`.timeline__mark` / `[data-testid=timeline-note]` |
| 服务端契约 | `api.test.ts`、`security.test.ts`、`acceptance.test.ts` | 含 `defaultCompositionId`、Host/Origin、源码零写入 |

**保护性断言（新增，用于证明没被误伤）**：

| 编号 | 断言 |
| --- | --- |
| G-01 | `example-review.test.ts` 的 `option` 文案仍匹配 `/{id} · {w}×{h} · {n}f/` |
| G-02 | `timeline.test.ts` 的「点轨道 50% → 帧 150 ± 2」仍通过 |
| G-03 | `.timeline__shot` 仍为 `div` 且 `pointer-events` 计算值为 `none` |
| G-04 | `.topbar__readout` 仍含 `30fps` 与 `/ 390` |
| G-05 | `[data-testid=transport]` 仍包含「播放/暂停」按钮且 `.transport__hint` 可读取 |

---

## 8. 红测留证要求

按[既有测试设计 §9.3](feedback-resolution-and-anchors-test-design.md#93-可回溯红测记录格式2026-12-01) 的格式留证，每条红测必须包含：

| 字段 | 要求 |
| --- | --- |
| 候选摘要 | 运行前对改动文件做 `sha256sum` 再取 `sha256`；写明是否含文档、是否排除本轮记录文件 |
| 命令 | 完整可复跑命令（含 `TMPDIR`、套件 glob、`--port 0`、`--review-dir` 约定） |
| 计数 | `tests / pass / fail / cancelled / skipped / todo` 与退出码 |
| 失败清单 | 逐条列出用例编号与 `expected` vs `actual` 关键片段 |
| 原始输出摘录 | 每类失败至少一段断言消息与堆栈首行 |
| 证据性质 | 标注「历史回执」或「可回放证据」；只有后者计入验收 |
| 阳性对照 | 同批运行中通过的保护性用例编号（§7），证明修复未误伤 |

**红阶段预期**（阶段 2 红测执行时应看到的现象）：

| 用例组 | 未实现时的失败形态 |
| --- | --- |
| A-U01…A-U10 | `TypeError: isValidCompositionSize is not a function`（模块不存在） |
| A-I01…A-I04b | `PUT /api/compositions` 返回 `200`（期望 400） |
| N-U11…N-U16 | `label` 被校验器丢弃，`'label' in act === false` 断言失败 |
| N-I01…N-I04 | `label` 不在 `/api/meta` 响应中 |
| A-E01 | `Portrait` 选项 `disabled === true`（期望 false） |
| A-E04 | `scrollWidth > clientWidth` |
| A-E08 / A-E09 | 词间隙穿透或远处文字误命中 |
| A-E13 / A-E14 | `waitForSelector('[data-testid=composition-select]')` 超时（白屏），`e.errors` 含 `must be positive` |
| N-E01…N-E32 | 找不到 `[data-testid=nav]`（`waitForSelector` 超时） |

---

## 9. 运行与复现

```sh
cd /path/to/vibe-motion-reviewer-workbench
mkdir -p "$HOME/tmp"
export TMPDIR="$HOME/tmp"

npm run typecheck
npm run build

# 分层
npm run test:unit
npm run test:integration
npm run test:e2e

# 全量（验收口径）
TMPDIR="$HOME/tmp" npm test
```

**验收判据**：`typecheck` 与 `build` 通过；全量 `0 失败 / 0 跳过`；既有 515 项中除 `R8-SCOPE-01` 按实现设计 §3.7 改写外全部保持通过；新增用例全部通过。

---

## 10. 自查记录

| 项 | 结论 |
| --- | --- |
| 覆盖 R9-ASPECT-01…04 | §5.1 每项至少 4 条用例，含正向与负向 |
| 覆盖 R10-NAV-01…06 | §5.2 每项至少 2 条用例，含降级与边界 |
| 不破坏 515 项 | §7 逐文件列保护项；新增 DOM 全部使用新 testid |
| DOM 标识稳定 | 新增 testid 清单见实现设计 §6.1；既有选择器零改动（§6.2） |
| 未定项 | §6 已按 §10.1 冻结裁决收敛为单侧口径，断言不冲突 |
| 红测可回放 | §8 规定候选摘要、命令、计数、失败清单与阳性对照 |
| 隔离 | §2 全部复用既有 `test/support/fixtures.ts` 与 `--review-dir` |
