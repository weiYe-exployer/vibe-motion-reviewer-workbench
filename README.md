# vibe-motion-reviewer-workbench

本地 Remotion 审阅工作台。播放或逐帧查看合成，点选画面元素，把意见绑定到帧号、元素实例和源码位置，再将反馈文件交给 Agent 修改。

- 支持审阅任意画幅合成（16:9、9:16、4:3、1:1、21:9 及自定义尺寸）、播放暂停、逐帧导航和时间轴跳转；左侧导航提供合成目录与**原生序列树**大纲（层级、帧范围、实时高亮、组/段跳转）。
- 播控支持倍速（0.5x / 1x / 1.5x / 2x）、全局循环、按当前序列锁定区间循环与静音。
- 支持整帧意见、元素意见和修订复核。支持从 HTML 或 SVG 节点定位到 JSX 定义，并区分同一定义生成的多个实例。
- 正式反馈默认保存在被审工程的 `review/`。审阅过程只读访问动画源码。

## 快速开始

需要 Node.js 22.18 或更高版本。在项目根目录运行以下命令。

```sh
npm ci
npm run build
node bin/vibe-review.mjs examples/review-animation
```

CLI 会打印实际的本地地址并打开浏览器。示例有两幕：第一幕 3 秒、第二幕 10 秒，共 13 秒（390 帧 @30fps），使用仓库内的源码和依赖。预览界面选定合成后，可以拖动时间轴、点击「点选」以定位元素，或直接添加整帧意见。示例详情见[两幕动画](examples/review-animation/README.md)。

审阅自己的工程时，传入该工程目录。

```sh
node bin/vibe-review.mjs /path/to/remotion-project
```

## 反馈与序列

- `review/feedback.json` 是结构化反馈，也是台账的唯一真值。每条意见包含合成与帧锚点、内容和状态；有元素标注时也包含元素指纹；台账还记录修订号、交接、替代、撤回、复发关联和事件历史。
- `review/feedback.md` 从 JSON 全量派生，包含可复制的源码位置、实例线索和意见。顶部计数区分待修复、待复核和历史。
- 序列树直接来自 Remotion 运行时注册表（`<Sequence>` / `<Series>` / `<AbsoluteFill>`），不需要任何配置文件：切换合成后工作台会逐帧扫描一次以发现全部序列，之后用实时快照持续补齐。
- 新建意见的原生锚点写成 `shotId = "seq:" + 结构键`、`shotRelativeFrame = 帧 - 序列起点`、`actId = null`。`seq:` 前缀让新旧锚点在读时无歧义分流；旧 `feedback.json`（`A1`、`S11` 等历史镜头名）零迁移，只读展示、不标「需复核」。
- `timeline.json` 与 `--timeline` 自 v0.4.0 起退役：文件原样留在磁盘、不读不写；`--timeline` 仍被解析但只打印一次废弃提示后忽略。
- 精确 JSX 定位可用时会保存项目相对路径及起止行列。定位是**读时计算**：工作台用当前构建的定义表重新确认目标，区分「未变」「已移动」「仅格式变化」「定义已变化」「需重新点选」「定位失效」「构建不可用」。原位置、定义、实例与原帧始终作为历史保留，解析结果不写回文件。
- 新建锚点会一并记录稳定作用域证据与创建时同构候选摘要，用于读时区分「原范围内唯一」与「原本就有多个同构实例」。同一父元素下新增或删除无关兄弟、父元素新增展示属性（如 `role`、展示用 `className`）不会把字节未变的元素判成「源码已变」；匿名组件、缺稳定作用域证据或创建时即多实例之一的旧/新锚会安全降级，只说明可核对的作用域证据，不提供跳转与复制。旧锚（上线结构指纹之前）即使同键同字节精准命中，也只作信息展示。
- 已修改与历史意见停用默认源码定位，只读展示原锚点。选中既有意见只选中该记录，不会把旧指纹带入新建草稿；原生锚点所在序列消失或帧越出窗口时提示需人工复核，且不改写落盘值。

## 台账与交接

- 页面提供待修复、待复核、历史和全部四种视图，可叠加「只看需复核」。选中意见会跳到原帧并显示复核原因。
- 交接只有一种方式：单条显式确认。读取列表、生成或读取 Markdown、复制文本都不会把意见标记为已交接。
- 已交接的意见仍可编辑措辞和验收要求，修订前后值与时间保留在 JSON 历史中；原帧与元素指纹不能由普通编辑改动。
- 删除仅适用于新版本创建、可确认未交接、仍待修复且未被其它意见引用的意见。缺少台账来源的旧意见在交接状态未知时禁止删除，可改用撤回取消。有 Agent 回复、状态变化或历史事件证据的意见同样不能删除。
- 撤回适用于曾交接的待修复或待复核意见，撤回后为终态并保留记录。已验证、已驳回、已撤回、已替代的记录不可编辑或删除。
- 冲突意见需由审阅者显式替代：两条意见都保留，旧项标记为已替代并可查到接替者。创建新意见、指纹相同或创建时间相近都不会自动替代。
- 已验证意见复发时新建意见并关联原意见；待办只包含仍待修复的意见。

## 机器与 Agent 入口

| 入口 | 内容 |
| --- | --- |
| `GET /api/feedback` | 全量意见，兼容原有调用。 |
| `GET /api/feedback?view=todo` | 仅待修复（`open`）。 |
| `GET /api/feedback?view=review` | 仅待复核（`fixed`）。 |
| `GET /api/feedback?view=history` | 已验证、已驳回、已撤回、已替代。 |
| `GET /api/feedback/handoff.md` | 只读待办交接文档，仅含待修复意见。 |
| `POST /api/feedback/:id/complete` | Agent 完成回执：置「已修改」，写回执与历史。 |
| `POST /api/feedback/:id/reopen` | 审阅者手动重开：只做 `fixed → open`，保留回执。 |

写入接口校验 Host、Origin 与请求体大小。台账字段由服务端生成，客户端提交会被拒绝；读回时保留未知字段，避免版本回退丢数据。

### Agent 完成回执

日常流程不再需要人工确认：Agent 按原意见 ID 改完代码后提交完成回执，意见即置为「已修改」并移出待办。完成**不以交接或定位可用为前提**。

- `expectedRevision` 必填（非负安全整数），是 Agent 开始处理时读到的版本；服务端据此拒绝「以旧版本关闭后来修改的要求」。
- `summary` 必填（修改摘要），`verification` 可选（执行过的校验）。
- 重复或并发提交时后到的写入返回 `409 REVISION_CONFLICT`，不产生第二条回执，也不改原文件字节。
- 定位失效、定义变化、歧义都不阻止完成，也不改变状态。

```sh
# 1) 读取意见与当前版本
curl -s "http://127.0.0.1:<port>/api/feedback" \
  | jq '.[] | select(.id == "<id>") | {id, status, revision}'

# 2) 提交完成回执（Origin 必须与本次 Host 同源且为回环）
curl -s -X POST "http://127.0.0.1:<port>/api/feedback/<id>/complete" \
  -H "Origin: http://127.0.0.1:<port>" \
  -H "Content-Type: application/json" \
  --data '{"expectedRevision": 3, "summary": "已把信标内圈改成红色并补了脉冲环", "verification": "npm run typecheck"}'
```

成功返回新 `status`（`fixed`）与新 `revision`；`409` 表示版本已变，需重新读取后再提交。审阅者可在界面里把已修改意见重新打开；重开同样要求 `expectedRevision`，并保留回执与历史。

旧通用状态接口 `POST /api/feedback` 仍可手工把 `open` 改为 `fixed`，但**不写** Agent 回执，也不要求 `expectedRevision`；日常 Agent 路径请使用 `/complete`。

## 兼容与版本

- `feedback.json` 保持顶层数组，旧意见原样可读，原 ID、状态与锚点不变。
- 新增的 `withdrawn`、`superseded` 是终态。旧版本工作台读到这两个状态会明确报错并保留原文件，不做静默降级。
- 当前封板版本为 `v0.2.0`，见[独立验收记录](doc/release-v0.2.0-acceptance.md)与[封板记录](doc/work-log.md#v020-封板记录)。

## 命令行参数

用法为 `vibe-review <项目目录> [选项]`。直接在仓库运行时，用 `node bin/vibe-review.mjs` 启动。

| 参数 | 省略时的默认行为 | 显式指定时的行为 |
| --- | --- | --- |
| `<项目目录>` | 必填，无默认值。 | 审阅指定的 Remotion 工程。 |
| `--port <n>` | 在 `127.0.0.1` 上先尝试端口 `4400`，若已被占用则由系统分配空闲端口。 | 使用指定端口，端口冲突时退出。`--port 0` 直接请求系统分配空闲端口。 |
| `--force` | 在缓存有效时复用已构建的预览。 | 忽略缓存，重新构建预览。 |
| `--no-open` | 打印预览地址并尝试打开默认浏览器。 | 打印预览地址，供手动打开。 |
| `--review-dir <path>` | 使用 `VIBE_REVIEW_DIR`，未设置时使用 `<项目目录>/review/`。 | 覆盖环境变量和默认位置，用于隔离测试或独立验收。 |
| `--force-reset` | 遇到不兼容的 `feedback.json` 时，保留原文件并停止启动。 | 遇到不兼容的反馈时，先备份并校验，再初始化空反馈。备份写入 `~/tmp/`。 |
| `--entry <path>` | 依次查找 `src/index.tsx`、`src/index.ts`、`src/index.jsx`、`src/index.js`，之后尝试从 Remotion 配置读取字面量入口。 | 使用指定的 Remotion 入口文件。 |
| `--timeline <path>` | 已废弃，忽略。 | 已废弃，忽略；启动后向 stderr 打印一次废弃提示。 |
| `-h`、`--help` | 正常处理启动参数。 | 打印帮助并退出，可省略项目目录。 |

显式传入的相对路径以运行命令时所在的目录为基准。正式审阅使用项目内的 `review/` 时，请省略 `--review-dir` 并确认环境中没有设置 `VIBE_REVIEW_DIR`。

## 目录结构

```text
.
├── .github/       GitHub Actions 持续集成配置
├── bin/           命令行入口
├── dist/          npm run build 生成的运行文件
├── doc/           需求、架构、设计、测试设计和技术调研
├── examples/      可独立启动的 Remotion 审阅示例
├── node_modules/  npm ci 安装的依赖
├── scripts/       构建辅助脚本
├── src/           工作台源码
└── test/          自动化测试、夹具和复现指南
```

## 开发与贡献

```sh
npm run typecheck
npm run build
mkdir -p "$HOME/tmp"
TMPDIR="$HOME/tmp" npx playwright install chromium
TMPDIR="$HOME/tmp" npm test
```

| 文档 | 内容 |
| --- | --- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 开发环境、检查命令和变更说明。 |
| [AGENTS.md](AGENTS.md) | 适用于本仓库的维护约定。 |
| [项目文档索引](doc/README.md) | 需求、架构、设计决策、测试设计和技术调研。 |
| [项目开发台账](doc/work-log.md) | 查看需求进度、验收记录和待定事项。 |
| [测试复现指南](test/README.md) | 测试命令、夹具和覆盖范围。 |

## 许可证

当前项目尚未声明许可证。依赖项的许可由各自的软件包说明。
