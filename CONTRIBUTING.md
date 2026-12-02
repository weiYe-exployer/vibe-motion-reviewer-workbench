# 贡献指南

## 搭建开发环境

使用 `package.json` 中声明的 Node.js 版本范围和仓库的依赖锁文件。在项目根执行以下命令。

```sh
mkdir -p "$HOME/tmp"
export TMPDIR="$HOME/tmp"
npm ci
npm run build
npx playwright install chromium
```

使用[内置示例](examples/review-animation/README.md)手工检查界面。示例包含两个合成：`ReviewDemo-16x9`（1920×1080，390 帧）与 `ReviewDemo-3x4`（1080×1440，300 帧）。涉及意见写入的自动化测试应使用唯一的临时目录，和日常审阅的反馈隔离。

## 验证变更

```sh
npm run typecheck
npm run build
TMPDIR="$HOME/tmp" npm test
```

可以用 `npm run test:unit`、`npm run test:integration` 或 `npm run test:e2e` 复跑指定套件。以 [测试指南](test/README.md) 为准。涉及 CLI 或打包的变更时，在仓库根运行 `TMPDIR="$HOME/tmp" npm pack --dry-run` 检查分发内容。打包步骤会自动生成 `dist/`。

## 提交变更

- 在变更说明里写明要解决的问题、可见行为和验证命令。浏览器问题附上可以在内置示例中复现的合成、帧号和操作。
- 修改反馈字段、路径或 JSX 定位时，检查旧记录读取、编辑、重载和导出，并同步相关契约或架构文档。
- 保持改动范围集中，提交源码、测试和必要文档。实际审阅产生的意见保存在被审工程中，构建产物和运行时锁由工具生成。
- 报告缺陷时，提供 Node.js 和 Remotion 版本、启动参数、预期结果和实际结果。优先使用仓库内示例或可分享的最小复现。
- 版本变更记录写入 [CHANGELOG.md](CHANGELOG.md)。安全相关问题请按 [SECURITY.md](SECURITY.md) 私下报告，不要开公开 issue。参与社区讨论请遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
