# 项目文档

安装、启动和使用说明见[项目 README](../README.md)。了解当前实现时，先读需求规格和架构文档。

| 文件 | 用途 |
| --- | --- |
| [README.md](README.md) | 本目录的文档索引。 |
| [work-log.md](work-log.md) | 项目开发台账，记录需求划分、当前状态、验收依据和待定事项。 |
| [release-process.md](release-process.md) | 发布流程与版本路线：八阶段流水线、版本档案、封板与唯一提交的追溯方式，以及 `v0.2.0` 的范围、验收要求和完成条件。 |
| [release-v0.2.0-acceptance.md](release-v0.2.0-acceptance.md) | v0.2.0 各轮独立验收及最终通过结论。 |
| [release-v0.2.0-tdd-evidence.md](release-v0.2.0-tdd-evidence.md) | 独立失败用例、复现命令、候选摘要与日志摘录。 |
| [release-v0.3.0-tdd-evidence.md](release-v0.3.0-tdd-evidence.md) | v0.3.0（R9-ASPECT / R10-NAV）独立红测：失败用例清单、复现命令与计数、原始失败摘录、阳性对照与测试口径说明。 |
| [release-v0.3.0-acceptance.md](release-v0.3.0-acceptance.md) | v0.3.0 独立全量验收：三条命令与计数、R9/R10 逐项验收矩阵、3 处测试笔误修正说明与最终通过结论。 |
| [feedback-resolution-and-anchors.md](feedback-resolution-and-anchors.md) | 意见两态、Agent 完成回执和定义级定位的已确认决策、协调裁决及续接记录。 |
| [feedback-resolution-and-anchors-design.md](feedback-resolution-and-anchors-design.md) | 意见两态与定义级定位的实现设计：完成/重开端点契约、七态解析、先红后绿路径与验收清单。 |
| [feedback-resolution-and-anchors-test-design.md](feedback-resolution-and-anchors-test-design.md) | 意见两态与定义级定位的测试设计：用例分层、独立夹具、390/600 基线差异单列与验收矩阵。 |
| [REQUIREMENTS.md](REQUIREMENTS.md) | v1 需求规格，定义审阅功能、反馈数据格式和 HTTP 接口契约。 |
| [architecture.md](architecture.md) | 当前实现说明，覆盖模块职责、预览构建、源码定位和反馈持久化。 |
| [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md) | 记录 v1 设计问题、备选方案、最终决定和核对位置。 |
| [design.md](design.md) | 早期整体设计，供追溯目标、备选方案和实现思路。 |
| [TEST-DESIGN.md](TEST-DESIGN.md) | 记录验收场景、测试分层和预期行为。当前测试命令与夹具见[测试复现指南](../test/README.md)。 |
| [jsx-source-annotations-plan.md](jsx-source-annotations-plan.md) | 精确 JSX 标注的设计决策和实施记录，涵盖定义位置、实例身份和源码变更复核。 |
| [feedback-ledger-design.md](feedback-ledger-design.md) | 台账式意见管理（R6-LEDGER）实现设计：状态与终态、交接、修订历史、替代、撤回、删除门禁、筛选视图、API 契约与测试契约。 |
| [feedback-ledger-test-design.md](feedback-ledger-test-design.md) | 台账式意见管理的测试设计：用例分层、隔离约束与验收矩阵。 |
| [ui-nav-and-aspect-design.md](ui-nav-and-aspect-design.md) | 任意画幅支持（R9-ASPECT）与左侧导航/分幕分镜直选（R10-NAV）的实现设计：尺寸合法性防线与渲染期兜底、默认合成挑选、舞台缩放与点选容差、目录树与大纲数据契约、双轨时间轴、`label` 字段、DOM 契约与待评审未定项。 |
| [ui-nav-and-aspect-test-design.md](ui-nav-and-aspect-test-design.md) | 上述两组的测试设计：独立夹具 `aspect-nav`、单测/集成/E2E 用例矩阵、v0.2.0 回归保护清单、红测留证要求与未定项分叉。 |
| [remotion-native-timeline-design.md](remotion-native-timeline-design.md) | 复用 Remotion 原生序列与播控（R11-REMOTION-NATIVE，v0.4.0）的系统设计：`TSequence` 注册表采集、可见窗口公式与实测样例、结构键与原生锚点（`seq:` 前缀）、左侧大纲/面包屑/跳段/多轨时间轴契约、`timeline.json` 平滑退役、播控三件套、DOM 契约、既有测试演进矩阵与待裁决未定项。 |
| [remotion-native-timeline-test-design.md](remotion-native-timeline-test-design.md) | 上述 v0.4.0 设计的测试设计：单测/集成/E2E 覆盖矩阵、`sequences` 夹具的窗口表与结构键、断言口径（扫描、重叠、旧锚点、播控容差）、需求→用例映射与口径说明。 |
| [release-v0.4.0-tdd-evidence.md](release-v0.4.0-tdd-evidence.md) | v0.4.0（R11-REMOTION-NATIVE）独立红测：失败用例清单、复现命令与计数、原始失败摘录、参考实现自校验与阳性对照。 |
| [release-v0.4.0-acceptance.md](release-v0.4.0-acceptance.md) | v0.4.0 独立全量验收：三条命令与计数、§15 逐项验收矩阵、6 处测试笔误修正说明、红测转绿核对与最终通过结论。 |
| [remotion-act2-picking-research.md](remotion-act2-picking-research.md) | 以示例第二幕的齿轮和表盘说明 Remotion 如何生成画面，以及工作台如何判定 SVG 点选命中。 |
