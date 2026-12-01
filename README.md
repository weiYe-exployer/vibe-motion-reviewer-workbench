# vibe-motion-reviewer-workbench

本地 Remotion 审阅工作台。播放或逐帧查看合成，点选画面元素，把意见绑定到帧号、元素实例和源码位置，再将反馈文件交给 Agent 修改。

- 支持审阅 16:9 合成、播放暂停、逐帧导航和时间轴跳转。
- 支持整帧意见、元素意见和修订复核。支持从 HTML 或 SVG 节点定位到 JSX 定义，并区分同一定义生成的多个实例。
- 正式反馈默认保存在被审工程的 `review/`。审阅过程只读访问动画源码。

## 快速开始

需要 Node.js 22.18 或更高版本。在项目根目录运行以下命令。

```sh
npm ci
npm run build
node bin/vibe-review.mjs examples/review-animation \
  --timeline examples/review-animation/timeline.json
```

CLI 会打印实际的本地地址并打开浏览器。示例有两幕、各 10 秒，使用仓库内的源码和依赖。预览界面选定合成后，可以拖动时间轴、点击「点选」以定位元素，或直接添加整帧意见。示例详情见[两幕动画](examples/review-animation/README.md)。

审阅自己的工程时，传入该工程目录。

```sh
node bin/vibe-review.mjs /path/to/remotion-project
```

## 反馈和时间轴

- `review/feedback.json` 是结构化反馈。每条意见包含合成与帧锚点、内容和状态，有元素标注时也包含元素指纹。
- `review/feedback.md` 是从 JSON 生成的交接文档，包含可复制的源码位置、实例线索和意见。
- `review/timeline.json` 可提供镜头和幕的时间边界，格式按合成 ID 分组。用 `--timeline <path>` 可以读取其他位置的时间轴。缺少对应合成的时间轴时，意见仍可锚定合成和绝对帧。仓库提供一份 [timeline.json](examples/review-animation/timeline.json) 示例。
- 精确 JSX 定位可用时会保存项目相对路径及起止行列。源码变更后重新构建，工作台会提示需要复核的标注，并保留原位置。无法取得精确位置时，工作台可使用已有的容器定位。

## 常用选项

| 选项 | 用途 |
| --- | --- |
| `--no-open` | 打印服务地址，供手动打开。 |
| `--port <n>` | 使用指定端口。省略时先试 4400，已占用时选择空闲端口。 |
| `--entry <path>` | 指定 Remotion 入口。 |
| `--timeline <path>` | 指定时间轴文件。 |
| `--force` | 忽略缓存并重新构建预览。 |
| `--review-dir <path>` | 为测试或独立验收指定隔离输出目录。正式审阅使用被审工程内的 `review/`。 |
| `--help` | 列出完整命令行选项。 |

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
