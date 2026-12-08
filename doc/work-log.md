# 项目开发台账

| 项目 | 当前记录 |
| --- | --- |
| 更新时间 | 2026-12-08 |
| 版本 | 软件包 `0.4.3`（`package.json` 与 `package-lock.json` 根版本已同步），需求基线 v1 + `v0.2.0` + `v0.3.0` + `v0.4.0` 增量 |
| 开发阶段 | `v0.4.0` 已通过独立全量验收并在 `dev` 封板。 |
| 交付内容 | 本地审阅 CLI、浏览器工作台、两幕 Remotion 示例、自动化测试和项目文档。 |
| 发布情况 | `v0.4.0` 封板记录见下。软件包设为私有；项目已采用 MIT 协议并补齐开源社区文档（LICENSE、双语文档、CHANGELOG、SECURITY、CODE_OF_CONDUCT、Issue/PR 模板）。 |

## 需求进度

R1–R8 沿用[需求规格](REQUIREMENTS.md)中的编号。**已实现**表示仓库已有对应实现并列出验证入口。**待定**表示尚未确认是否安排。**暂缓**表示已决定留到后续评估。

| 编号 | 需求 | 当前状态 | 交付范围与验证入口 |
| --- | --- | --- | --- |
| R1 | 启动与 CLI | 已实现 | 自动发现入口、启动本地服务并打开浏览器。见 [CLI 测试](../test/integration/cli.test.ts)和[缓存隔离测试](../test/integration/cache-isolation.test.ts)。 |
| R2 | 渲染与播放 | 已实现 | 发现合成、播放暂停、逐帧与时间轴跳转、显示帧号和时间码。见[渲染测试](../test/e2e/render.test.ts)和[时间轴测试](../test/e2e/timeline.test.ts)。 |
| R3 | 元素点选 | 已实现 | 识别可见 HTML 与 SVG 节点，保存元素指纹和可获取的源码位置。见[点选测试](../test/e2e/pick.test.ts)和[示例 SVG 边缘回归](../test/e2e/example-act2-edges.test.ts)。 |
| R4 | 坐标系 | 已实现 | 包围盒存为合成坐标，窗口缩放后保持定位。见[坐标测试](../test/unit/coord.test.ts)。 |
| R5 | 帧锚定 | 已实现 | 根据时间轴关联绝对帧、镜头和幕。镜头变更时提示复核并保留原锚点。见[帧锚定测试](../test/unit/frame.test.ts)和[两幕示例测试](../test/e2e/example-review.test.ts)。 |
| R6 | 意见与持久化 | 已实现 | 支持新增、编辑、删除和状态流转。反馈 JSON 随被审工程留存，并生成 Markdown。见[持久化测试](../test/integration/feedback.test.ts)和[意见交互测试](../test/e2e/notes.test.ts)。 |
| R7 | 本地安全与源码保护 | 已实现 | 仅监听回环地址，校验 Host、Origin 和读写路径，审阅过程只读访问被审源码。见[安全测试](../test/integration/security.test.ts)和[验收测试](../test/integration/acceptance.test.ts)。 |
| R8 | v1 范围 | 已实现 | 本地单机审阅、16:9 合成、整帧意见和文件交接。其他比例的合成仍会列出，并标明无法审阅。见[渲染测试](../test/e2e/render.test.ts)。 |
| R3 扩展 | 精确 JSX 标注 | 已实现 | 保存 JSX 定义的文件和起止行列，记录实例线索，源码变化后提示复核。精确定位依赖开发构建。见[实施记录](jsx-source-annotations-plan.md)和[端到端测试](../test/e2e/jsx-anchor.test.ts)。 |
| R6-LEDGER | 台账式意见管理 | 已实现并通过本版独立验收 | 编辑沿用原 ID；修复后待复核，验证通过即冻结（此为兼容流程。日常流程由 Agent 完成回执标为「已修改」）；新问题新 ID，复发关联已验证旧条目；冲突意见显式替代；未交接误建可删除，已交接可撤回；待办、待复核、历史分视图，`handoff.md` 只含待修复。见[实现设计](feedback-ledger-design.md)、[集成测试](../test/integration/ledger.test.ts)、[原子性测试](../test/integration/ledger-atomic.test.ts)、[修订与并发测试](../test/integration/ledger-revision.test.ts)、[端到端测试](../test/e2e/ledger.test.ts)和[判定单测](../test/unit/ledger.test.ts)。 |
| R6-RESOLUTION | 意见两态与定义级定位 | 已实现并通过本版独立验收 | `open`=未修正 / `fixed`=已修改，日常无强制人工确认；Agent 经 `POST /api/feedback/:id/complete` 以原 ID + 必填 `expectedRevision` 提交完成回执，重复/并发后到 409；审阅者经 `POST /api/feedback/:id/reopen` 重开，保留回执与历史。定位按七态读时计算，以元素自身稳定标识与内容证据判定，祖先链不证明身份；定位失效不阻止完成、不改状态。UI 上原定义与实例收进「历史锚点」折叠详情，失效/已修改不呈现为当前定位，也不提供复制入口；唯一确认时提供「复制当前源码位置」并写入剪贴板。见[已确认决策](feedback-resolution-and-anchors.md#协调裁决以本条为准解决实现设计-15-与测试设计-9-的未定项)、[实现设计](feedback-resolution-and-anchors-design.md)、[测试设计](feedback-resolution-and-anchors-test-design.md)。 |
| R9-ASPECT | 任意画幅支持（v0.3.0） | 已实现并通过本版独立验收 | 解除 16:9 画幅门禁，支持任意正有限整数宽高画幅（16:9/3:4/9:16/1:1/21:9 等）的渲染、点选、标注回显与意见隔离；补齐 `.main`/`.stage` 溢出防护、文本点选容差缩放校正、极小选中框 8px 可见钳制、非法尺寸前后端防线与 `RootBoundary` 防白屏兜底。见[实现设计](ui-nav-and-aspect-design.md)、[独立验收记录](release-v0.3.0-acceptance.md)。 |
| R10-NAV | 左侧导航与分幕分镜直选（v0.3.0） | 已实现并通过本版独立验收 | 参考 Remotion Studio 左侧可折叠导航栏（合成目录树 / 分幕分镜大纲双 Tab）、顶栏面包屑与画幅徽章、播控跳幕/跳镜、底部双轨可点击时间轴（保留原拖拽轨与意见刻度）、`timeline.json` 可选 `label` 显示名与右侧「仅看当前镜头」过滤。见[实现设计](ui-nav-and-aspect-design.md)、[独立验收记录](release-v0.3.0-acceptance.md)。 |
| R11-REMOTION-NATIVE | 复用 Remotion 原生序列与播控（v0.4.0） | 已实现并通过本版独立验收 | 保持轻量审阅壳子，平滑退役自建 `timeline.json` 主路径；经 `PlayerInternals.TimelineSequenceObserverContext` 采集 Remotion 原生序列树（受控扫描+持续合并）驱动左侧大纲、顶栏路径面包屑、多轨时间轴、组/段跳段与 `seq:` 前缀零迁移 `frameAnchor`，并接入 `@remotion/player` 原生倍速、循环、区间循环与静音控制。见[系统设计](remotion-native-timeline-design.md)、[独立验收记录](release-v0.4.0-acceptance.md)。 |

## 验收与交付记录

- **刷新页面按需重建（2026-12-08）**：
  - 在 `src/server/index.ts` 新增 `ensureFreshBundle()`：浏览器请求 `GET /` 或 `GET /index.html` 时按需比对 `bundleCacheDir(state.project)`（基于源文件 `mtimeMs`/`size` 的 `projectHash`）。源码未变直接零开销返回；源码变动时合并并发请求执行一次 `buildBundle()`，成功后原子切换 `bundleDir` 与 `jsxManifest` 并刷新 `feedback.md` 投影；构建失败时保留上次可用预览并挂 `rebuild-failed` warning。
  - `src/server/static.ts` 为 `bundleDir` 静态产物返回 `Cache-Control: no-store`，防止浏览器刷新命中旧 `bundle.js`；`src/ui/App.tsx` 新增 `rebuild-error-banner` 展示重建失败原因，修复源码再次刷新后自动清除。
  - 新增 E2E 回归 [refresh-rebuild.test.ts](../test/e2e/refresh-rebuild.test.ts)（覆盖未改命中缓存、改源码免重启刷新生效、语法错误保留旧预览并展示横幅、修复后自动恢复）。
  - 验证：`npm run typecheck`、`npm run build` 退出码 0；全量 `TMPDIR="$HOME/tmp" npm test` 660 / 660 通过、0 失败、0 跳过。
- **多音轨播放与时间轴全栈拖拽修复（2026-12-03）**：
  - 将 `Stage.tsx` 中 `<Player numberOfSharedAudioTags>` 由 `24` 调整为 `0`（禁用固定数量共享 `<audio>` 池上限），并补充可读的 `errorFallback`，解决同帧挂载 >24 条 `<Audio>` 的合成崩溃黑屏（仅显示默认 `⚠️`）问题；新增仓库内夹具 [many-audio](../test/fixtures/many-audio/src/index.tsx) 与 E2E 回归 [audio-pool.test.ts](../test/e2e/audio-pool.test.ts)。
  - 将 `Timeline.tsx` 的自由拖拽扩展到整条时间轴栈（`.timeline__stack`、序列行空白与序列块）：序列块按下不动保持原「单点跳块起点」语义，水平拖动超过 4px 阈值后切入自由拖拽并抑制随后的合成 `click`，避免松手回弹；新增序列块水平拖拽回归于 [timeline.test.ts](../test/e2e/timeline.test.ts)。
  - 验证：`npm run typecheck`、`npm run build` 退出码 0；全量 `TMPDIR="$HOME/tmp" npm test` 657 / 657 通过、0 失败、0 跳过。
- **v1 核心链路**已覆盖 CLI 启动、播放、标注和持久化。仓库内的[两幕示例](../examples/review-animation/README.md)可用于手工复现，也纳入端到端测试。
- **精确 JSX 标注**已覆盖同一定义的实例区分、落盘后重载、兼容旧标注，以及源码变化后的复核提示。
- **台账式意见管理（R6-LEDGER）**：首轮独立版本回归与最终独立 QA 均为 416 项通过、0 失败、0 跳过；typecheck 与 build 通过，其中包含 `expectedRevision` 显式 `null` 等值域边界。并发与原子性边界（乐观并发、替代两条记录一次提交、写失败原状态保留）已收口。复跑方法见[测试指南](../test/README.md)。
- **意见两态与定义级定位（R6-RESOLUTION）**：实现完成，初始专项红测全部转绿，随后经多轮独立验收修正定位边界。

- **v0.2.0 独立全量验收（2026-12-01）**：[验收记录](release-v0.2.0-acceptance.md)第一轮给出自动化全绿（468 通过 / 0 失败 / 0 跳过），但读审与浏览器探针发现两处契约偏差并**不给出通过回执**：(1) 实例只有 `cssPath` / 无实例证据时仍显示当前定位并允许跳转；(2) 不同标签上的同名 `data-review-id` 不判重复。另有三项观察项已裁决。修复与复验顺序见[发布流程 §6.6](release-process.md#66-验收后修复与复验顺序)。
- **第二轮复验（2026-12-01，修复后候选）**：[记录 §8](release-v0.2.0-acceptance.md#8-复验修复后候选2026-12-01)显示两处原否决已修复并有独立浏览器证据；`npm test` 485 通过 / 0 失败 / 0 跳过（退出码 0），专项 69 通过，旧四组 390 帧回归 14/11/9/6 均 0 失败；裁决 C / E 与 L-06、L-08、L-10…L-24（L-22 措辞除外）满足。但新增两项阻塞：(1) **§8.6 快路径作用域过度收紧**——字节未变的元素，只要同父新增无关兄弟或父元素新增展示属性，就被判 `unresolved` 并显示「源码已变」、停用跳转，影响所有无 `data-review-id` 的元素；(2) **§8.7 红测留证不可复核**——仓库与 `~/tmp` 中找不到 V 用例在未修复实现上失败的记录。**结论：暂不封板。**
- **第二轮裁决与修复方案**：已入档[第二轮验收后裁决 G–L](feedback-resolution-and-anchors.md#第二轮验收后裁决2026-12-01)（`scopeKey` 稳定来源范围证据、`sameScopeCandidates` 候选摘要、同构剩余项不续认、旧锚只作信息展示、L-22 口径统一）与[发布流程 §6.7–6.8](release-process.md#67-第二轮修复方案与可验收标准)（方案要点、A1–A8 可验收标准、待修与后续门槛）。红测记录格式见[测试设计 §9.3](feedback-resolution-and-anchors-test-design.md#93-可回溯红测记录格式2026-12-01)。
- **此前 L08-02 失败归因更正**：曾记为「仍按旧的『标已修 → 已验证』流程断言，与两态口径冲突」。独立验收在最终隔离快照上实测该用例**通过**，其先前失败来自 600 → 390 的帧基线（`TOTAL` 已校准为 390），不是状态语义冲突。原归因有误，以本条为准。
- **基线校准回执**：四个 E2E 与两份文档已按 390 帧（A1 90 / A2 300）校准，最终隔离快照上相关用例全绿（`example-review` 14、`example-act2-edges` 11、`jsx-anchor` 9、`ledger` 6，均 0 失败）；独立验收另在 `~/tmp` 副本上核对合成文案为 `ReviewDemo-16x9 · 1920×1080 · 390f`、初始帧 0、控制台 0 错误。最终独立验收确认通过。
- **等待 Markdown 投影竞态**：`feedback.md` 与 `feedback.json` 是两次独立原子写。`test/e2e/ledger.test.ts` 的 L08-02 曾因「JSON 已落盘、MD 尚未追平」而断言失败；现用例通过 `waitForMarkdown` 等待投影出现 `状态：verified` 后再断言，未放宽任何口径，超时即失败。
- **定位展示口径**：原定义与实例在 UI 上收进标成「历史锚点」的折叠详情；已修改、历史终态与未修正但定位失效/歧义/构建不可用时，不把原位置渲染成当前定位，也不提供复制入口。唯一确认且未修正时提供「复制当前源码位置」，实际写入剪贴板并显示「已复制」。`feedback.md` 与 `handoff.md` 同样区分「当前定义」与「原位置仅作历史记录」。

## 基线差异（单列，不并入本版通过口径）

以下记录旧示例套件在校准前使用的帧数。本版已校准并复验四组回归。

| 项 | 示例现状 | 旧测试假设 | 影响 |
| --- | --- | --- | --- |
| 合成总帧 | 390 帧（A1 90 + A2 300） | `TOTAL = 600` | 规格与镜头带断言失败 |
| 幕边界 | A1 `[0,90)`、A2 `[90,390)` | `ACT1_END = 300`、第二幕从 300 起 | 幕归属、跳转、齿轮角坐标用例失败 |
| 涉及文件 | — | [`example-review`](../test/e2e/example-review.test.ts)、[`jsx-anchor`](../test/e2e/jsx-anchor.test.ts)、[`example-act2-edges`](../test/e2e/example-act2-edges.test.ts)、[`ledger`](../test/e2e/ledger.test.ts) 四个 E2E；[`test/README.md`](../test/README.md)、[`TEST-DESIGN.md`](TEST-DESIGN.md) 两份文档 | 本版已校准并复验 |

**基线校准状态**：四个 E2E 与两份文档已按 390 帧（A1 90 / A2 300）校准，工作区可见。最终隔离快照上相关用例全绿（`example-review` 14、`example-act2-edges` 11、`jsx-anchor` 9、`ledger` 6，均 0 失败）；独立验收在 `~/tmp` 副本核对合成文案 `ReviewDemo-16x9 · 1920×1080 · 390f`、初始帧 0、控制台 0 错误。该基线经最终独立复验确认。新增验收一律使用独立夹具（`test/fixtures/anchor-resolution/`），帧常量从 `/api/meta` 与 `timeline.json` 推导，不硬编码 300/390/600。

## 待定与暂缓事项

| 事项 | 当前状态 | 依赖或下一步 |
| --- | --- | --- |
| 公开发布与许可证 | 已采用 MIT | 根目录 `LICENSE` 为 MIT（2026，vibe-motion-reviewer-workbench contributors），`package.json` 增加 `license` 与 `keywords`；开源社区文档已补齐。软件包仍为 `private`，公开发行渠道待维护方确认。 |
| 外部时间轴适配器 | 暂缓 | 当前使用按合成 ID 分组的时间轴文件。后续如有适配需求，按[时间轴设计决策 Q13](OPEN-QUESTIONS.md#q13-幕从何而来)评估。 |
| 多画幅、MCP、多人协作、云端与导出 | v1 范围外 | 后续有明确需求时，在[需求规格](REQUIREMENTS.md)中单独立项。 |

## v0.4.0 封板记录

- 封板日期为 2026-12-02，分支为 `dev`。本版唯一提交标题为 `v0.4.0 封板复用Remotion原生序列与播控能力`。
- 已交付 R11-SEQ-01…05 与 R11-PLAYER-01…03：彻底移除主路径对自建 `timeline.json` 的依赖（CLI `--timeline` 平滑废弃提示且退出码 0、旧 `feedback.json` 零迁移只读兼容），改由 `@remotion/player` 原生 `TimelineSequenceObserverContext` 采集多级 `<Series>` / `<Sequence>` 树驱动左侧大纲、顶栏路径面包屑、多轨时间轴、组/段跳转与 `seq:` 帧锚点，并接入原生倍速（0.5x/1x/1.5x/2x）、循环、区间锁定循环与静音控制。
- [独立验收记录](release-v0.4.0-acceptance.md)通过全部 23 条验收清单：`npm run typecheck`、`npm run build` 退出码 0；全量 `TMPDIR="$HOME/tmp" npm test` 649 / 649 通过、0 失败、0 跳过（单测 231、集成 208、E2E 210）。
- [红测留证](release-v0.4.0-tdd-evidence.md)记录未改动 `src/` 基线上的完整原始失败证据；实现阶段严格遵守不改 `test/` 规则，6 处测试自身笔误由独立测试角色复归修正并记录于验收报告 §3。

## v0.3.0 封板记录

- 封板日期为 2026-12-02，分支为 `dev`。本版唯一提交标题为 `v0.3.0 封板任意画幅支持与左侧导航直选`。
- 已交付任意画幅支持（R9-ASPECT-01…04）与参考 Remotion Studio 的左侧可折叠导航及分幕/分镜头直选（R10-NAV-01…06），并采用精简 4 步 / 3 Worker 流水线（见[发布流程 §2](release-process.md)）。
- [独立验收记录](release-v0.3.0-acceptance.md)通过全部 11 条验收清单：`npm run typecheck`、`npm run build` 退出码 0；全量 `TMPDIR="$HOME/tmp" npm test` 601 / 601 通过、0 失败、0 跳过（单测 226、集成 207、E2E 168，其中本版新增 86 项，v0.2.0 既有 515 项除 `R8-SCOPE-01` 口径演进为 `R9-ASPECT-01` 外全部保持通过）。
- [红测留证](release-v0.3.0-tdd-evidence.md)记录未改动 `src/` 基线上的完整原始失败证据与文件哈希；实现阶段严格遵守不改 `test/` 规则，3 处测试自身笔误由独立测试角色复归修正并记录于验收报告 §3。

## v0.2.0 封板记录

- 封板日期为 2026-12-01，分支为 `dev`。本版唯一提交标题为 `v0.2.0 封板意见台账与定义级定位`。
- 已交付台账式意见管理（R6-LEDGER）和意见两态与定义级定位（R6-RESOLUTION）。日常完成由 Agent 回执驱动，手动重开保留历史。定位仅在证据充分时开放操作，重复候选和证据不足时安全降级。
- [最终独立复验 §10](release-v0.2.0-acceptance.md#10-最终复验a6-修复后候选2026-12-01)通过 A1–A8，类型检查、构建通过，全量 515 项通过、0 失败、0 跳过，定位专项 64 项通过。四组 390 帧回归分别为 14 / 11 / 9 / 6 项通过。
- [红测证据](release-v0.2.0-tdd-evidence.md)记录复现命令、原始失败摘录与候选摘要。第一轮 V 用例只有历史回执，缺可回放的原始日志。
- 原定义移动的同时出现另一组件的同字节孪生时，仍会提示歧义。最终复验后仅整理封板文档，代码、测试、示例和软件包清单与已验收快照一致。

## 下一版候选事项

| 优先级 | 事项 | 范围 |
| --- | --- | --- |
| P0 | 复制单条意见交接内容 | 复制意见正文、合成、帧与可信源码位置。位置不可用时明确提示。复制本身不改变交接状态。 |
| P0 | 显式重新定位 | 用户核对新旧锚点并确认，沿用原意见 ID，保留原锚点与历史。 |
| P1 | 审阅页手动重新构建 | 在页面触发构建并更新预览与定位。失败时保留上次成功的预览。 |
| 待定 | 复核队列 | 独立的按原因分组与批量处理工作流。须先核对与两态流程的关系。 |

## 更新约定

需求范围、实现状态或验收结论变化时，更新对应条目和更新时间。新增事项记录范围、状态和验收依据。开展中的事项按实际情况补充负责人、依赖或阻塞项。发布或阶段验收后补记版本与验证结果。
