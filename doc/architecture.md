# 架构与运行约定

## 目录与入口

| 路径 | 职责 |
| --- | --- |
| `bin/vibe-review.mjs` | 解析 CLI 参数、启动本地服务并打印地址。 |
| `src/server/` | 解析被审工程和入口、生成预览、处理 HTTP 与持久化。 |
| `src/preview/` | 注册浏览器预览入口，绑定开发期 JSX 源码元数据。 |
| `src/ui/` | 合成选择、播放器、时间轴、画面点选与意见面板。 |
| `src/shared/` | 类型、输入校验、帧与坐标计算、源码锚点和 Markdown 投影。 |
| `examples/review-animation/` | 可独立启动的两幕 Remotion 示例与时间轴。 |
| `test/` | 单元、集成、浏览器端到端测试和仓库内夹具。 |

## 启动与构建

- 启动器依赖 `dist/`。`tsc` 将 Node 代码和共享模块编译为 JS，`scripts/copy-assets.mjs` 将预览与 UI 源码复制到 `dist/`，改写复制产物中的相对 TS/TSX 导入。浏览器侧共享导入只使用无 Node 内置模块依赖的模块。
- Remotion 入口的解析顺序为 `--entry`、`src/index.{tsx,ts,jsx,js}`、`remotion.config.{ts,js,mjs}` 中的字面量入口。服务绑定 `127.0.0.1`。省略端口时先试 4400，再按需选择空闲端口。显式端口冲突会报错。
- 预览使用 Remotion 的 development webpack 配置和 automatic JSX runtime，启用 `jsxDev`、关闭 lazy compilation，使用工作台的入口及首页。合成由浏览器注册后回传给服务端。缓存包含预览、首页和 JSX 定义表，存于 `~/tmp/vibe-review-cache/`。
- Remotion 相关依赖由同一版本线锁定。变更编译器、运行时或生成文件布局时，应验证直接启动、缓存命中、源码变更后的重建和安装包启动。

## 审阅与写入边界

- 正式反馈跟随被审工程，默认目录为 `<project>/review/`。使用 `--review-dir` 或 `VIBE_REVIEW_DIR` 可指定隔离输出，命令行优先。路径校验限制了工程内可写范围，并检查符号链接。
- `feedback.json` 是权威数据。服务锁防止不同实例同时写同一审阅目录，每次修改还持有写锁。服务在目标目录暂存并原子替换 JSON，再生成 Markdown。目标目录内的暂存是为了保证替换发生在同一文件系统。Markdown 写入失败时，后续读取会尝试重新生成。
- 区分仍可读取的旧标注和格式不兼容的旧工作台文件。旧标注可以没有 `fingerprint.jsxAnchor`，也可以没有台账字段。对于不兼容的文件，服务先报错并保留原件，显式 `--force-reset` 会先备份并校验字节，再重建反馈。
- 同源和路径校验保护本地接口。对写入请求，`Origin` 与当前回环服务的 Host 和端口对应。应用通过本地 HTTP 服务只读提供被审工程的 `public/` 资源和预览产物。

## 台账与交接

- 台账字段内嵌在 `Note` 上，`feedback.json` 保持顶层数组。新增字段均可选，旧意见原样可读。读取时保留未识别的落盘字段并原样回写，避免版本回退丢数据；客户端提交台账字段会被拒绝。
- 状态在 v1 四态之外增加两个终态：`withdrawn`（已撤回）与 `superseded`（已替代）。普通状态流转仍是 `open → fixed → verified | rejected`，新终态只由独立端点写入。
- 交接是单条显式动作，服务端写入 `handoff` 与 `handoff` 事件。读取列表、生成或读取 Markdown、复制文本都不写交接。
- 删除门禁要求服务端 `created` 事件证明新版本来源、可确认未交接、仍为 `open` 且未被引用。缺少来源的旧意见在交接状态未知时禁止删除，可撤回取消；有 Agent 回复、状态变化或历史事件证据者同样禁止删除。
- 已交接意见的正文修订追加 `edited` 事件并保留前后值与时间，原帧与指纹由普通编辑锁定。`verified` 按状态冻结，正文、验收要求与锚点不可改；其余终态不可编辑。
- 替代在一条记录上写 `supersededBy`、另一条写 `supersedes`，两条记录在一次原子提交中完成。替代要求双方 `open`、同合成、不同 ID，旧项只能被替代一次，接替方不能已有不同前任，禁止成环。
- 台账判定集中在 `src/shared/ledger.ts` 纯函数，服务端、UI 与 Markdown 共用同一口径。

## 时间轴与源定位

- 时间轴默认从审阅目录读取 `timeline.json`，`--timeline` 可覆盖。格式按合成 ID 分组，镜头和幕使用半开帧区间。服务启动时校验结构，浏览器回传合成信息后校验帧率和长度。镜头锚点与 JSX 锚点都保留原始记录，当前信息与原记录不一致时提示复核。
- 工作台使用浏览器命中栈识别页面节点，再筛选不可见节点、覆盖层和大面积背景。标注的包围盒使用合成坐标，与窗口大小分离。
- 构建时只读解析项目内 JSX/TSX，生成包含项目相对路径、起止行列和原始源码切片 SHA-256 的定义表。开发期 JSX 运行时把定义 ID 和实例线索绑定到宿主元素。提交时由服务端用受信任的定义表补齐 `fingerprint.jsxAnchor`。
- 相同 JSX 定义可以生成多个实例。实例线索按元素自身标记、React key、DOM 路径选择。祖先标记可用于识别所属容器，key 或路径可能因重排而变化。
- 精确定位依赖开发构建。定位数据缺失时，工作台可以使用容器级位置。被审工程自定义 JSX 运行时别名可能与工作台的开发期绑定冲突。技术细节见[精确 JSX 标注](jsx-source-annotations-plan.md)。

## HTTP 接口

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/health` | 服务与时间轴状态。 |
| `GET /api/meta` | 项目、合成和时间轴元数据。 |
| `PUT /api/compositions` | 浏览器注册合成并触发时间轴绑定校验。 |
| `GET /api/jsx-manifest` | 工作台本次预览的 JSX 定义表。 |
| `GET /api/feedback` | 读取意见；`?view=` 取 `todo` / `review` / `history` 按台账状态筛选，缺省返回全量。 |
| `GET /api/feedback/handoff.md` | 只读待办交接文档，仅含待修复（`open`）意见；读取不记交接。 |
| `POST /api/feedback` | 新建或更新意见；新建时可带 `recurrenceOf` 关联已验证意见。 |
| `POST /api/feedback/:id/handoff` | 单条显式交接，本批只接受 `manual`。 |
| `POST /api/feedback/:id/supersede` | 显式替代，请求体带接替意见 `by`。 |
| `POST /api/feedback/:id/withdraw` | 撤回曾交接的待修复或待复核意见。 |
| `POST /api/feedback/:id/complete` | Agent 完成回执：要求 `expectedRevision`，置 `fixed` 并写 `agentReceipt` 与 `status`（agent）事件。 |
| `POST /api/feedback/:id/reopen` | 审阅者手动重开：只做 `fixed → open`，要求 `expectedRevision`，保留回执与历史。 |
| `DELETE /api/feedback/:id` | 按删除门禁删除意见。 |

写接口共用同一套 Host、Origin 与请求体大小校验。台账冲突返回 409 与可诊断 `code`，值域无效与非法状态转换返回 400。完成与重开是**专用意图端点**，直接写状态、不经通用状态机 `STATUS_TRANSITIONS`；普通 `POST /api/feedback` 仍保留手工 `open → fixed`，但不写 `agentReceipt`。

## 意见两态与定义级定位

- 两态投影：`open` = 未修正（待办），`fixed` = 已修改（完成即移出待办，无强制人工确认）。`verified` / `rejected` 保留为旧历史可读，`withdrawn` / `superseded` 维持终态。
- 完成回执 `POST /:id/complete`：`expectedRevision` 必填（非负安全整数）、`summary` 非空、`verification` 可选。不以交接或定位可用为前提；重复/并发后到返回 409 `REVISION_CONFLICT`；任何失败都不改原文件字节。手动重开 `POST /:id/reopen` 只做 `fixed → open`，保留 `agentReceipt` 与历史，旧终态返回 409 `FROZEN`。
- 定义级定位是**读时计算**（`src/shared/jsx-manifest.ts` 的 `resolveAnchor`），不写盘、不改状态。结论七态：`exact` / `moved` / `formatted` / `edited` / `ambiguous` / `unresolved` / `structure-unavailable` / `build-unavailable`，`edited` 用 `change` 区分「仅格式变化」与「定义内容已变化」。
- 身份证据只有两类：元素**自身**稳定标识（`data-review-id`）与定义内容（原始切片哈希 / AST 规范化内容键）。`definitionId`（`file:line:col`）只是快路径候选，存在同标签同字节的其它定义时不得单独判 `exact`；`contextKey`（祖先链 + 父属性 + 兄弟签名）只作约束与消歧，永不独自续认内容已变的定义。
- 定义表在构建期只读扫描时附带 `contentKey`、`contextKey` 与元素自身 `stableId`（可选字段；旧缓存缺失即降级）。旧锚点缺结构键时解析为 `structure-unavailable`，不误判为源码已改。
- 已修改与历史终态停用默认源码定位；UI 把原定义与实例收进标成历史的折叠详情，只有未修正且唯一确认时提供「复制当前源码位置」。`feedback.md` 与 `handoff.md` 同样区分当前定义与原位置。

[产品需求](REQUIREMENTS.md)记录 v1 契约，[设计决策](OPEN-QUESTIONS.md)记录实施中的取舍，[测试指南](../test/README.md)提供当前的复现方式。画面生成和命中判定的背景见 [Remotion 动画与 SVG 点选调研](remotion-act2-picking-research.md)。
