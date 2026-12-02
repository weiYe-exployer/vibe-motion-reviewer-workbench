# 测试复现指南（仓库内可复建）

> 面向任何拿到本仓库的人：从零复跑全部测试，不需要仓库外的夹具或缓存。

## 1. 安装与运行

```sh
cd /path/to/vibe-motion-reviewer-workbench

mkdir -p "$HOME/tmp"
export TMPDIR="$HOME/tmp"
npm ci
npm run build
npm run typecheck
npx playwright install chromium

# 一条命令跑全部三层（npm script 已含显式 glob，避免 helpers.ts 被当成测试文件）
npm test

# 或分套件
npm run test:unit
npm run test:integration
npm run test:e2e
```

> **4400 端口与本机并行预览**：`test/integration/cli.test.ts` 的默认端口用例会**只读探测** 4400，
> 按实际状态分支，两条分支都断言真实契约（不跳过、不停别人的进程）：
> - 4400 空闲 → 断言默认端口就是 4400；再由测试自建第二实例占住 4400，断言回退。
> - 4400 已被占用（例如用户自己开着的预览）→ 断言回退到非 4400，且 `/api/health`、`/api/meta` 可用。
>
> 探测与启动之间的竞争窗口也已覆盖：探测到空闲但实例没拿到 4400 时，走「已被占用」分支断言回退，
> 用例通过 `t.diagnostic` 打印本轮实际走了哪条分支。

## 2. 夹具：全部在仓库内，运行时复制

| 夹具 | 源（仓库内） | 用途 |
|---|---|---|
| `mini` | `test/fixtures/mini/` | 集成测试：1 合成 1920×1080×90f，无外部资源 |
| `e2e` | `test/fixtures/e2e/` | E2E：3 合成，主合成含 SVG / `<text>`+`<tspan>` / `<Img>` / 100% 全屏背景 / `opacity:0` 叠层 / `data-review-id` / 3 个平级 `<Sequence>` |
| `sequences` | `test/fixtures/sequences/` | v0.4.0 原生序列树：`Seq-Nested`（3 层嵌套 + `<Series>` + 隐藏 + 1 帧 + 条件渲染 + `playbackRate=2` + `trimBefore`，480 帧）与 `Seq-Plain`（零序列，90 帧） |
| `aspect-nav` | `test/fixtures/aspect-nav/` | 任意画幅 + 目录树：6 个合法尺寸合成、两级 `<Folder>`；主合成含 `Hero`/`Pic` 两个平级 `<Sequence>`（已不再带 `timeline.json`） |
| `aspect-invalid` | `test/fixtures/aspect-invalid/` | 非法尺寸兜底：`Broken-0x0` + `Ok-16x9`（已不再带 `timeline.json`） |
| 示例 | `examples/review-animation/` | 两幕真实动画（第一幕 3 秒 90 帧、第二幕 10 秒 300 帧，共 390 帧）。**由 `test/e2e/example-review.test.ts` 通过真实 CLI 打开验收**（源文件只读；`timeline.json` 保留在磁盘但工作台不再读取） |

**不依赖任何仓库外目录。** 每次测试运行：

1. `test/support/fixtures.ts` 把 `test/fixtures/<name>` 复制到 `<home>/tmp/vr-<name>-<随机>`；
2. 每个 review-dir 用 `mkdtemp` 建唯一目录，不预删固定路径；
3. 进程退出时只清理本进程创建的目录（`VIBE_TEST_KEEP_TMP=1` 可保留）。

临时根目录由 `os.homedir()` 推导为 `<home>/tmp`，**不回退 `/tmp`**；home 无法确定时直接报错。

## 3. 环境变量

| 变量 | 作用 |
|---|---|
| `TMPDIR` | 仅 E2E 需要显式设为 `<home>/tmp`（Playwright/Chromium 的临时文件落点） |
| `VIBE_TEST_KEEP_TMP=1` | 保留本次测试创建的临时目录，便于排查 |

## 4. 分层说明

### 4.1 单元（`test/unit/`）

纯函数：坐标换算、CSS 路径、帧锚定、Markdown 渲染、校验/状态机、路径安全。无 DOM、无网络、无文件系统依赖。

JSX 精确标注相关的两组：
| 文件 | 覆盖 |
|---|---|
| `jsx-manifest.test.ts` | 定义键 `file:line:col` 与解析互逆、非法键拒绝、路径安全（绝对/`..`/`node_modules`/反斜杠）、`buildJsxAnchor` 只信 manifest（键不自洽/缺定义→null）、`classifyJsxAnchor` 四态（precise / stale / unresolved / container）与「不改写已存值」、实例风险、展示文本 |
| `jsx-anchor-fields.test.ts` | `fingerprint.jsxAnchor` schema（行列 ≥1、sha256 64 位小写、枚举）、旧 note 缺字段兼容、`validateNote` 往返保留、`NoteInput.jsxAnchorInput` 只收 `definitionId`+实例（客户端声称的文件/哈希被丢弃）、`feedback.md` 投影精确路径/范围/实例且无锚点时不输出 |

### 4.2 集成（`test/integration/`）

进程内 `startServer()` + 真实 HTTP + 真实磁盘：

| 文件 | 覆盖 |
|---|---|
| `cli.test.ts` | 参数、退出码、入口发现、端口（默认 4400 / 占用时回退，兼容本机并行预览）、单实例锁、review-dir 边界 |
| `security.test.ts` | Host/Origin、路径穿越（明文/编码/反斜杠/NUL/双重编码）、源码零写入 |
| `feedback.test.ts` | CRUD、原子写、MD 同步、并发、状态机、历史越界可关闭 |
| `api.test.ts` | HTTP 契约、§6.3 新锚点写入口径、`timeline.json` 不读不写 |
| `legacy.test.ts` | Q3 旧数据、`--force-reset` 备份与失败保留原件 |
| `partial-failure.test.ts` | MD 写失败不影响 JSON、自愈、并发无半截文件 |
| `audit-regressions.test.ts` | MD 正文篡改自愈、新锚点校验口径（旧锚点不查镜头、原生锚点 actId 必须 null、帧范围）、同源 |
| `regressions.test.ts` | 非入口 import 改动生效、缓存缺首页/bundle、非法编码 4xx、浏览器打开替身 |
| `cache-isolation.test.ts` | 不同 `--entry` 缓存隔离、同入口命中缓存、缓存不落被审项目 |
| `fixtures-selftest.test.ts` | 夹具源在仓库内、临时目录来自 `os.homedir()`、副本独立 |
| `acceptance.test.ts` | CLI 冷启动 ≤5s、增删改查后源码字节不变 |
| `jsx-manifest.test.ts` | `GET /api/jsx-manifest` 定义表与项目相对路径、只读（同源写 405 / 无 Origin 403 / 伪造 Host 403）、扫描零写入、manifest 与 bundle 同目录并纳入 `isCompleteBundle`、命中缓存时 manifest 一致、改非入口源码后键整体位移并重建、缓存不落被审项目 |
| `jsx-anchor-persist.test.ts` | 客户端只送 `definitionId` → 服务端从 manifest 补齐并写入**现有 feedback.json**（无 sidecar）、伪造/越界定义不落精确锚点、编辑回显指纹不改写锚点、改选其它元素时旧锚点不残留、旧反馈照常读且文件字节不变、删除后 JSON/MD 同步 |
| `jsx-package.test.ts` | 打包/安装链路：`@babel/parser` 为生产依赖、`files` 覆盖 `dist`、`dist` 内含扫描器/共享纯函数/浏览器侧 shim、shim 走 alias 且复制产物无 `.ts` 说明符 |

### 4.3 E2E（`test/e2e/`）

Playwright chromium（项目 devDependency，`from 'playwright'`）：

| 文件 | 覆盖 |
|---|---|
| `render.test.ts` | 合成列表、任意画幅可选与渲染（R9-ASPECT-01）、播放、逐帧、时间轴跳帧、边界 |
| `pick.test.ts` | 点选命中链、词间隙、80% 背景、透明层下选可见目标、组合坐标、resize 不漂移 |
| `notes.test.ts` | 整帧/元素意见保存重载、源码位置展示、状态机、删除、帧锚定复核提示 |
| `timeline.test.ts` | 真实鼠标/键盘输入：空白轨道点击跳帧、两端不越界、拖动释放后鼠标移动不再改帧、意见刻度可点选且不挪播放头、聚焦轨道一次 ←/→ 走一帧、快速连按不丢步不振荡、Shift 走 15 帧、输入框内方向键不跳帧；序列块点击跳段、pointerdown 不触发自由拖拽、播放头跨行 |
| `sequence-tree.test.ts` | 原生序列树：扫描遮罩与跳过、完整树（1 帧/条件渲染/Series）、隐藏压平、帧范围、显示名、点击跳转、实时高亮、搜索、面包屑、组/段跳转、零序列空态、原生锚点落盘 |
| `player-controls.test.ts` | 倍速 0.5/1/1.5/2、全局循环、区间锁定与清除、1 帧拒绝、无命中禁用、跳到区间外 `data-stale`、静音切换 |
| `sequence-timeline.test.ts` | 多轨 3 行、块渲染与深度收敛、位置比例、点击跳转、pointerdown 不拖拽、整栈 ≤ 46px、零序列回退单轨 |
| `example-review.test.ts` | **真实示例项目**（`examples/review-animation`，ReviewDemo-16x9）：用 CLI 打开；1920×1080/30fps/390 帧（A1 90 + A2 300）、两幕半开边界与锚定边界 89/90、每幕随帧变化、跨幕跳转、两幕点选与源码定位、两幕意见落盘重载、时间轴副本变更后的复核提示、两幕截图 |
| `example-act2-edges.test.ts` | **第二幕描边/齿尖点选回归**（同一示例项目，真实鼠标）：表盘外圈 `fill:none` 描边多角度可点中、齿轮外缘描边、两个不同齿的齿尖、换帧后按新角度可点中、缩小舞台（1100×760）后仍可点中；负向——表盘内部空心与两齿之间空白不误选、全屏背景不产生指纹；不回退——齿轮中心、指针（并验证帧 520 同坐标不再命中，证明指针随帧扫动） |
| `jsx-anchor.test.ts` | **JSX 精确标注**（真实 CLI + 真实鼠标，`jsx-anchor-support.ts` 为宽容读取层）：同一帧两个齿共享同一 `<rect>` 定义（路径/起止/源码哈希相同）但实例（react-key 0 vs 5）、bbox、cssPath 可区分；路径为 `src/Act2.tsx` 项目相对；JSON 与 MD 双通道给出精确位置；重载保持；被审源码零写入；无锚点旧意见照常读（容器回退）；`~/tmp` 独立副本改 JSX 后重建 → 徽标「源码已变」+「需复核」，`feedback.json` 字节不变、原位置与实例保留；UI 徽标显示「精确 JSX」 |

## 5. 关键约定

1. **真实夹具只读。** 所有写入走 `<home>/tmp/vr-*` 唯一目录；测试从不触碰用户真实项目。
2. **`--force-reset` 只在临时副本上测。**
3. **浏览器自动打开用 PATH 替身观测**（`regressions.test.ts` 在唯一目录放假 `open` 脚本），不依赖真实 GUI。
4. **不硬编码缓存根**：测试通过实现导出的 `bundleCacheDir()` 取路径。
5. **示例项目只读**：`example-review.test.ts` 通过 `--review-dir` 把写入指向 `~/tmp` 唯一目录；v0.4.0 起不再传 `--timeline`（时间轴已退役），需要改源码的用例一律先复制到 `~/tmp` 再改副本。
6. **JSX 精确锚点与标注同生共死**：`fingerprint.jsxAnchor` 与原指纹一起写进现有 `feedback.json`，**没有 sidecar**；`feedback.md` 从 JSON 派生投影，不另存一份。客户端只提交 `definitionId` + 实例，文件/起止/源码哈希一律由服务端按构建期 manifest 补齐（`jsx-anchor-persist.test.ts` 覆盖伪造与越界）。读时用 `sourceSha256` 复核，不一致只提示「需复核」，**绝不改写已存值**。
7. **JSX 测试的字段读取集中在 `test/e2e/jsx-anchor-support.ts`**：它同时接受 `fingerprint.jsxAnchor` 与 `data-vibe-src` 退路，字段拼写若有调整只改这一处，用例不动。
8. **时间轴交互一律用真实输入**：跳帧用 `page.mouse.click` 点轨道、点刻度用 `locator.click`、方向键用 `page.keyboard.press`。**不派发** `dispatchEvent(new PointerEvent(...))`——合成事件会绕过命中测试与 React 事件系统，正好掩盖「刻度挡住轨道」和「拖拽态没结束」两类缺陷。`timeline.test.ts` 覆盖其中四类：空白轨道点击、拖动释放后鼠标移动、刻度点选、一次方向键一帧（含 Shift ±15）。

## 6. 手工看效果 / 手工验收

测试套件不需要仓库外项目。想手工确认「两幕确实不同、点选确实能钉到元素」时，
用仓库自带的示例：

```sh
node bin/vibe-review.mjs examples/review-animation
```

- 手工审阅意见保存在示例工程的 `review/`。自动化测试使用独立的临时输出目录。
- 第一幕 `[0, 90)`：深蓝粒子场；第二幕 `[90, 390)`：黑底齿轮。
- 稳定的点选目标、坐标与期望指纹见
  [`examples/review-animation/README.md`](../examples/review-animation/README.md) §6。

测试环境与浏览器安装说明见 [ENVIRONMENT.md](ENVIRONMENT.md)。
