# 测试环境

使用 Node.js 22.18 或更高版本，并通过 `npm ci` 从 `package-lock.json` 安装 Remotion、React 和 Playwright。测试在 macOS 上验证，CI 也使用 macOS，以覆盖 CLI 调用系统打开器的行为。

```sh
mkdir -p "$HOME/tmp"
export TMPDIR="$HOME/tmp"
npm ci
npm run typecheck
npm run build
npx playwright install chromium
npm test
```

已安装匹配的 Chromium 时，可以直接执行测试。测试使用项目依赖中的 `playwright`。

## 构建与夹具

CLI 和打包测试读取 `dist/`，运行前需构建。测试从 `test/fixtures/` 创建隔离副本，也会用真实 CLI 打开仓库内的 `examples/review-animation/`。自动化用例使用独立审阅输出目录，手工审阅的反馈写入被审工程的 `review/`。

临时夹具、日志和截图放在 `~/tmp/` 下。测试设施会清理它创建的临时目录。排查失败时可以用 `VIBE_TEST_KEEP_TMP=1` 保留现场。构建、缓存和模块边界见[架构文档](../doc/architecture.md)，套件和用例入口见[测试复现指南](README.md)。
