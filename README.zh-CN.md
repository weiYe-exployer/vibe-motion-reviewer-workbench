# vibe-motion-reviewer-workbench

[English](README.md) | 简体中文

**面向 AI 协作时代的 Remotion 动画审阅工作台。**

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Node.js >= 22.18](https://img.shields.io/badge/node-%3E%3D22.18-brightgreen.svg)
![Remotion 4.0.544](https://img.shields.io/badge/remotion-4.0.544-0b84ff.svg)
![Tests: 655 passing](https://img.shields.io/badge/tests-655%20passing-brightgreen.svg)

## 这个项目是做什么的？（为什么不是 Remotion Studio）

当你用 AI 编程助手（Claude Code、Codex、Cursor 等）制作和精调 Remotion 动画时，**最痛的环节往往不是生成初稿，而是“精细修改时很难准确告诉 AI 改哪里”**：

> *“大概第 4 秒的时候，左边那个小齿轮转得有点快，右边卡片的描边再亮一点……”*

靠自然语言描述，AI 只能靠猜——猜你说的是哪一帧、哪一个 SVG/HTML 实例、对应哪一行 JSX 代码，结果经常改偏或反复返工。

**`vibe-motion-reviewer-workbench` 不是用来替代 Remotion Studio 的，而是一个专为审视与反馈打造的轻量工作台**：它直接复用 Remotion 原生播放与序列树能力，让你在画面上**直接点选问题元素**，自动把审阅意见精确钉到 **帧号 + 序列位置 + 元素实例 + JSX 源码起止行列**，再一键交接给 AI Agent 精准修改。

| 维度 | Remotion Studio | `vibe-motion-reviewer-workbench` |
| --- | --- | --- |
| **核心定位** | 动画开发、预览与视频渲染工具 | **动画审视与 AI 精准修改交接工作台** |
| **提修改意见的方式** | 肉眼看帧，再靠自然语言在对话框里描述 | **画面上直接点选任意 HTML/SVG 元素**，自动生成帧号 + 实例指纹 + JSX `文件:行:列` |
| **交付产物** | 导出的视频成片 | 结构化 `review/feedback.json` + 交接版 `review/feedback.md` + Agent 完成回执 HTTP API |
| **源码安全边界** | 完整 Studio 环境 | 仅绑定 `127.0.0.1`，对被审工程源码 **100% 只读** |

## 实机效果预览

![审阅工作台实机操作演示](https://raw.githubusercontent.com/weiYe-exployer/vibe-motion-reviewer-workbench/main/assets/workbench-demo.gif)

| 16:9 逐帧点选、原生序列大纲与精确 JSX 锚定 | 3:4 竖屏任意画幅适配与合成目录树 |
| :---: | :---: |
| ![16:9 元素点选与精确 JSX 源码定位](https://raw.githubusercontent.com/weiYe-exployer/vibe-motion-reviewer-workbench/main/assets/workbench-16x9-picking.png) | ![3:4 竖屏画幅与合成目录树](https://raw.githubusercontent.com/weiYe-exployer/vibe-motion-reviewer-workbench/main/assets/workbench-3x4-portrait.png) |

## 核心亮点

- **任意画幅**：支持审阅 16:9、3:4、9:16、1:1、21:9 及自定义尺寸的合成。舞台按画幅等比缩放，点选仍按合成坐标精确命中元素。
- **Remotion 原生序列树**：左侧导航直接从 Remotion 运行时注册表读取 `<Sequence>`、`<Series>` 与 `<AbsoluteFill>`，不需要任何配置文件。隐式 `<AbsoluteFill>` 与媒体包装节点（`<Img>`、`<Video>`、`<Audio>`）默认自动压平，大纲、面包屑和多轨时间轴只呈现真正的分镜。
- **原生播控**：倍速（0.5x / 1x / 1.5x / 2x）、全局循环、按当前序列锁定区间循环与静音，均委托给 `@remotion/player`。
- **精确元素点选**：识别可见的 HTML 与 SVG 节点，包括 `<text>` / `<tspan>`。每条意见保存元素指纹（标签、`data-review-id`、CSS 路径、包围盒）。
- **定义级源码定位**：从点选元素定位回 JSX 定义（项目相对路径与起止行列），并区分同一定义生成的多个实例。
- **两态意见台账**：`open`（未修正）与 `fixed`（已修改）。Agent 通过完成回执关闭意见，审阅者可重开。修订历史、交接、替代、撤回与复发关联都保存在 `feedback.json`。
- **面向 Agent 的 HTTP API**：分视图读取、待办交接文档、完成回执与重开，并通过 `expectedRevision` 做乐观并发校验。
- **本地只读安全边界**：服务只绑定 `127.0.0.1`，写请求校验 `Host` 与 `Origin`，拦截路径与符号链接穿越，从不写入被审工程的源码。

## 新手快速上手指南

**环境前提：**
- **Node.js 22.18 或更高版本**
- 一个已有的 **Remotion** 动画工程（已安装项目自身依赖）

不需要克隆本仓库、也不需要手动编译，按你的使用习惯任选一种方式即可开始：

### 方式一：让 AI Agent 一键安装并使用（最推荐，和 Remotion Skills 一样简单）

在任意 Remotion 工程里，直接把本仓库链接发给 **Codex、Claude Code、Cursor 或 Antigravity** 并说一句：

> **“按 `https://github.com/weiYe-exployer/vibe-motion-reviewer-workbench` 在当前项目安装审阅工作台和技能”**

也可以自己执行这两条安装命令：

```sh
# 1. 在当前 Remotion 项目安装工作台开发依赖（自动复用项目已有的 Remotion 4.x，不重复下载）
npm install -D vibe-motion-reviewer-workbench

# 2. 全局安装 Agent 技能（跨项目共用，不污染当前项目的 git status）
npx skills add weiYe-exployer/vibe-motion-reviewer-workbench -g
```

**Claude Code 插件市场安装（第 2 步的替代方式）：**

```text
/plugin marketplace add weiYe-exployer/vibe-motion-reviewer-workbench
/plugin install remotion-reviewer
```

**日常使用三步闭环（在任意 Remotion 工程里）：**
1. 对 AI 说：**“帮我打开审阅工作台，我要审一下这个动画”** → AI 自动运行 `npx vibe-review <项目目录>`（直接命中本地 `node_modules/.bin/vibe-review`，秒启动、不重复下 Remotion 依赖）并把本地链接发给你；
2. 打开浏览器，通过左侧原生序列树或底部时间轴跳到目标镜头，按 `E`（或点「点选」），直接点击画面上的问题元素，写下修改意见并保存；
3. 回到对话框对 AI 说：**“读取待修复的审阅意见并按要求修改代码”** → AI 自动读取精确到帧号、元素实例和 JSX `文件:行:列` 的意见，改完源码并自检后，自动调用回执接口把意见置为「已修改」。

### 方式二：命令行直接使用（免克隆）

**免安装直接运行（适合尝鲜）：**

```sh
npx -y vibe-motion-reviewer-workbench /path/to/your-remotion-project
```

*（首次运行 `npx` 会下载并缓存 `@remotion/bundler` 等依赖，大约需要几十秒，缓存后再次启动会快很多。）*

**全局安装（适合高频日常使用，启动更快）：**

```sh
npm install -g vibe-motion-reviewer-workbench
vibe-review /path/to/your-remotion-project
```

启动后自动打开浏览器。每条保存的意见都会自动写入被审项目的 `<项目目录>/review/feedback.json` 与 `review/feedback.md`，可直接交给任意 AI 助手处理。

### 方式三：体验内置示例工程（从源码运行）

手头暂时没有 Remotion 工程？直接克隆仓库运行内置的双画幅示例即可体验全部功能：

```sh
git clone https://github.com/weiYe-exployer/vibe-motion-reviewer-workbench.git
cd vibe-motion-reviewer-workbench
npm ci
npm run build
node bin/vibe-review.mjs examples/review-animation
```

| 合成 ID | 画幅 | 内容 |
| --- | --- | --- |
| `ReviewDemo-16x9` | 1920×1080，390 帧 @30fps | 两幕：深海浮游 / 机械剖面 |
| `ReviewDemo-3x4` | 1080×1440，300 帧 @30fps | 用 `<Series>` 组织的三幕：开场标题 / 核心指标 / 收束 |

默认打开 `ReviewDemo-16x9`，可在左侧「合成目录」或顶部下拉框一键切换到 `ReviewDemo-3x4` 竖屏合成。点选目标见[示例说明](examples/review-animation/README.md)。

**常用快捷键**：`Space` 播放/暂停，`←` / `→` ±1 帧，`Shift` + 方向键 ±15 帧，`E` 切换点选模式，`Esc` 退出点选。

## 实现原理（How It Works）

传统改动画靠自然语言描述（“第 4 秒左边那个小齿轮”），AI 只能靠猜；本工作台的核心思路是：**在完全不改动被审项目源码的前提下，把你在画面上的一次点击，翻译成 AI 可以直接定位并修改的结构化代码上下文**。

```text
  [1] 只读构建期源码映射                   [2] 画面点击精确命中
      JSX dev-runtime shim + Babel AST        视口坐标 → 合成逻辑坐标
      生成 JSX 定义表（file:line:col）         HTML/SVG 命中 + 元素指纹
                     │                                     │
                     └──────────────┬──────────────────────┘
                                    ▼
  [3] 结构化落盘（review/feedback.json + review/feedback.md）
      合成 ID + 精确帧号 + 原生 <Sequence> + 元素实例指纹 + JSX 起止行列
                                    │
                                    ▼
  [4] AI 读取待办 → 精准修改目标 JSX → POST /api/feedback/:id/complete 回执
```

1. **构建期只读 JSX 定义提取（不改源码一字节）**
   启动预览时，工作台在独立本地缓存中打包被审 Remotion 工程，并通过自定义 JSX dev-runtime shim 与 Babel AST 扫描生成一份 **JSX 定义表（JSX Definition Manifest）**，把每个渲染节点映射回项目相对路径的 `file`、`startLine:startCol`、`endLine:endCol` 及稳定作用域证据，**整个过程对被审源码 100% 只读**。
2. **直接复用 Remotion 原生运行时（零配置）**
   工作台不另造时间轴格式，而是直接复用 `@remotion/player` 与 Remotion 内部运行时注册表：通过 `CompositionManager` 读取任意画幅合成与多级 `<Folder>` 目录树，通过 `TimelineSequenceObserverContext` 采集原生 `<Series>` / `<Sequence>` 序列树（自动压平 `<AbsoluteFill>` 与媒体包装壳）。
3. **画面点选与多实例消歧**
   开启点选模式（`E`）后，点击画面上任意可见的 HTML 或 SVG 节点（`<circle>`、`<path>`、`<rect>`、`<text>`、`<tspan>` 等），命中层会将点击坐标换算到合成逻辑坐标系、自动跳过全屏背景，并采集完整的**元素指纹**（`tag`、`data-review-id`、`cssPath`、合成坐标 `bbox`、文本预览与同作用域候选摘要）。即使同一行 JSX 经 `.map()` 渲染出多个同构元素，也能准确区分你点的是哪一个实例。
4. **结构化信息交接给 AI，并在读时自动复核**
   每条意见原子写入 `<项目>/review/feedback.json`（唯一真值），同时派生出人机可读的 `review/feedback.md` 与 `GET /api/feedback/handoff.md`。下面是一次点击后，AI 实际拿到的结构化上下文示例：

```json
{
  "id": "n_01",
  "status": "open",
  "revision": 1,
  "compositionId": "ReviewDemo-16x9",
  "frameAnchor": {
    "absoluteFrame": 150,
    "fps": 30,
    "shotId": "seq:<AbsoluteFill>#0/Act2-机械剖面#0",
    "shotRelativeFrame": 60
  },
  "fingerprint": {
    "tag": "circle",
    "bbox": { "x": 470, "y": 330, "width": 300, "height": 300 },
    "cssPath": "svg:nth-child(1) > g:nth-child(4) > circle:nth-child(1)"
  },
  "jsxAnchor": {
    "file": "src/Act2.tsx",
    "startLine": 29,
    "startCol": 7,
    "endLine": 29,
    "endCol": 90
  },
  "text": "主齿轮旋转节奏略快，建议调慢 15% 并增强高光描边对比度"
}
```

AI 根据这份结构化信息直接定位到 `src/Act2.tsx:29:7` 修改并校验后，带着开始处理时读到的 `expectedRevision` 调用 `POST /api/feedback/:id/complete` 提交完成回执，意见即变为 `fixed` 并移出待办。

### 核心机制

- **读时 JSX 锚点校验（七态解析）** — 源码位置不是一次性写死，而是每次加载预览时基于最新构建的 JSX 定义表**读时重算**，自动区分「未变（`exact`）」「已移动（`moved`）」「仅格式变化（`formatted`）」「定义已变化（`edited`）」「需重新点选（`ambiguous`）」「定位失效（`unresolved`）」与「构建不可用（`build-unavailable`）」。同父下增删无关兄弟或修改展示属性不会误判源码已变；歧义或失效锚点安全降级，绝不误导 AI 改错行，同时永久保留原始锚点供追溯。
- **原子写入的两态台账与乐观并发** — `review/feedback.json` 采用加锁临时文件原子替换写入，`review/feedback.md` 始终由 JSON 全量派生。意见采用 `open` ↔ `fixed` 两态流转，完整支持单条显式交接、修订前后历史、冲突意见显式替代、撤回、复发关联以及严格的删除门禁（已交接或已有回执的意见不可静默删除）。Agent 完成回执（`/complete`）与重开（`/reopen`）强制校验 `expectedRevision`，遇到审阅者中途改需求直接返回 `409 REVISION_CONFLICT`。
- **Remotion 原生序列全帧发现与隐式包装压平** — 由于 Remotion 的 `<Sequence>` 与 `<Series>` 子节点按「挂载即注册」生效，切换合成时工作台会执行一次可跳过的受控快速扫描并持续合并实时快照，确保多层 `<Series>`、1 帧序列与条件渲染序列都能完整发现；默认将 `<AbsoluteFill>` 与媒体节点（`<Img>` / `<Video>` / `<Audio>`）按透明壳压平，并用稳定结构键（`seq:<结构键>`）替代 Remotion 每次挂载随机生成的 `id`。
- **任意画幅逻辑坐标系与防白屏隔离** — 元素包围盒统一存为合成逻辑像素坐标，不依赖 16:9 比例；文本词间隙命中容差随舞台缩放比线性校正，极小元素选中框自动钳制最小 8px 可见尺寸。在 `CompositionManagerProvider` 与被审 `<Root>` 之间内置 `RootBoundary` 错误边界，被审工程中某个合成尺寸声明非法时不会导致整个工作台白屏，其余合法合成照常审阅。
- **回环安全与源码只读边界** — 服务仅监听 `127.0.0.1`，所有写接口校验 `Host` 与 `Origin` 防御 DNS rebinding 与跨站写入；严格拦截 `../`、路径与符号链接穿越，保证反馈文件绝不落入被审源码目录，对被审动画源码全程 100% 只读。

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
| `--entry <path>` | 依次查找 `src/index.{tsx,ts,jsx,js}`，之后尝试从 Remotion 配置读取字面量入口。 | 使用指定的 Remotion 入口文件。 |
| `--timeline <path>` | 已废弃，忽略。 | 已废弃，忽略；启动后向 stderr 打印一次废弃提示。 |
| `-h`、`--help` | 正常处理启动参数。 | 打印帮助并退出，可省略项目目录。 |

显式传入的相对路径以运行命令时所在的目录为基准。正式审阅使用项目内的 `review/` 时，请省略 `--review-dir` 并确认环境中没有设置 `VIBE_REVIEW_DIR`。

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

写入接口校验 `Host`、`Origin` 与请求体大小。台账字段由服务端生成，客户端提交会被拒绝；读回时保留未知字段，避免版本回退丢数据。

### Agent 完成回执

完成**不以交接或定位可用为前提**。

- `expectedRevision` 必填（非负安全整数），是 Agent 开始处理时读到的版本；服务端据此拒绝「以旧版本关闭后来修改的要求」。
- `summary` 必填（修改摘要），`verification` 可选（执行过的校验）。
- 重复或并发提交时后到的写入返回 `409 REVISION_CONFLICT`，不产生第二条回执，也不改原文件字节。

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

旧通用状态接口 `POST /api/feedback` 仍可手工把 `open` 改为 `fixed`，但**不写** Agent 回执，也不要求 `expectedRevision`；日常 Agent 路径请使用 `/complete`。

## 反馈与序列

- `review/feedback.json` 是结构化反馈，也是台账的唯一真值。每条意见包含合成与帧锚点、内容和状态；有元素标注时也包含元素指纹；台账还记录修订号、交接、替代、撤回、复发关联和事件历史。
- `review/feedback.md` 从 JSON 全量派生，包含可复制的源码位置、实例线索和意见。顶部计数区分待修复、待复核和历史。
- 序列树直接来自 Remotion 运行时注册表，不需要配置文件：切换合成后工作台会逐帧扫描一次以发现全部序列，之后用实时快照持续补齐。隐式 `<AbsoluteFill>` 与媒体包装节点按透明壳压平，子序列上移一层，窗口与局部时钟不变。
- 新建意见的原生锚点写成 `shotId = "seq:" + 结构键`、`shotRelativeFrame = 帧 - 序列起点`、`actId = null`。`seq:` 前缀让新旧锚点在读时无歧义分流；旧 `feedback.json`（`A1`、`S11` 等历史镜头名）零迁移，只读展示、不标「需复核」。
- `timeline.json` 与 `--timeline` 自 v0.4.0 起退役：文件原样留在磁盘、不读不写；`--timeline` 仍被解析但只打印一次废弃提示后忽略。
- 精确定位是**读时计算**：工作台用当前构建的定义表重新确认目标，区分「未变」「已移动」「仅格式变化」「定义已变化」「需重新点选」「定位失效」「构建不可用」。原位置、定义、实例与原帧始终作为历史保留，解析结果不写回文件。
- 已修改与历史意见停用默认源码定位，只读展示原锚点。选中既有意见只选中该记录，不会把旧指纹带入新建草稿。

## 台账与交接

- 页面提供待修复、待复核、历史和全部四种视图，可叠加「只看需复核」。选中意见会跳到原帧并显示复核原因。
- 交接只有一种方式：单条显式确认。读取列表、生成或读取 Markdown、复制文本都不会把意见标记为已交接。
- 已交接的意见仍可编辑措辞和验收要求，修订前后值与时间保留在 JSON 历史中；原帧与元素指纹不能由普通编辑改动。
- 删除仅适用于新版本创建、可确认未交接、仍待修复且未被其它意见引用的意见。缺少台账来源的旧意见在交接状态未知时禁止删除，可改用撤回取消。
- 撤回适用于曾交接的待修复或待复核意见，撤回后为终态并保留记录。已验证、已驳回、已撤回、已替代的记录不可编辑或删除。
- 冲突意见需由审阅者显式替代：两条意见都保留，旧项标记为已替代并可查到接替者。
- 已验证意见复发时新建意见并关联原意见；待办只包含仍待修复的意见。

## 架构与目录结构

```text
.
├── .github/       GitHub Actions 持续集成与社区模板
├── bin/           命令行入口
├── dist/          npm run build 生成的运行文件
├── doc/           需求、架构、设计、测试设计和技术调研
├── examples/      可独立启动的 Remotion 审阅示例
├── scripts/       构建辅助脚本
├── src/
│   ├── server/    工程解析、预览构建、HTTP 与持久化
│   ├── preview/   浏览器预览入口与开发期 JSX 源码元数据绑定
│   ├── ui/        合成导航、播放器、时间轴、点选与意见面板
│   └── shared/    类型、校验、帧与坐标计算、锚点、Markdown 投影
└── test/          单元、集成、浏览器端到端测试与仓库内夹具
```

- 服务用 Remotion 的 development webpack 配置构建被审工程，让 JSX 定义携带源码元数据，支撑定义级定位。
- 序列树来自 `@remotion/player` 的 `TimelineSequenceObserverContext`；切换合成时扫描一次，之后持续合并实时快照。
- 原生锚点写成 `shotId = "seq:" + 结构键`、`shotRelativeFrame = 帧 - 序列起点`；旧 `A1` / `S11` 锚点只读展示，不标「需复核」。
- 源码定位读时计算、不写回，结论分 `exact`、`moved`、`formatted`、`edited`、`ambiguous`、`unresolved`、`structure-unavailable`、`build-unavailable`。
- 完整的模块与数据契约见[架构文档](doc/architecture.md)。

## 兼容与版本

- `feedback.json` 保持顶层数组，旧意见原样可读，原 ID、状态与锚点不变。
- 新增的 `withdrawn`、`superseded` 是终态。旧版本工作台读到这两个状态会明确报错并保留原文件，不做静默降级。
- 当前版本为 `v0.4.0`，见[独立验收记录](doc/release-v0.4.0-acceptance.md)与[封板记录](doc/work-log.md#v040-封板记录)。

## 开发与测试

```sh
npm run typecheck
npm run build
mkdir -p "$HOME/tmp"
TMPDIR="$HOME/tmp" npx playwright install chromium
TMPDIR="$HOME/tmp" npm test
```

可用 `npm run test:unit`、`npm run test:integration` 或 `npm run test:e2e` 复跑指定套件。全量套件当前为 **655 项测试**。夹具、隔离方式与 4400 端口契约见[测试指南](test/README.md)。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 开发环境、检查命令和变更说明。 |
| [AGENTS.md](AGENTS.md) | 适用于本仓库的维护约定。 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更记录（Keep a Changelog 风格）。 |
| [SECURITY.md](SECURITY.md) | 本地安全模型与漏洞报告方式。 |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Contributor Covenant v2.1 行为准则。 |
| [doc/README.md](doc/README.md) | 需求、架构、设计决策、测试设计和技术调研索引。 |
| [doc/work-log.md](doc/work-log.md) | 项目开发台账：需求进度、验收记录和待定事项。 |
| [test/README.md](test/README.md) | 测试命令、夹具和覆盖范围。 |

## 许可证

本项目以 [MIT License](LICENSE) 发布。

项目依赖 [Remotion](https://www.remotion.dev)，其许可证为两档制：个人、小型及非营利组织可免费使用，较大规模的营利组织需购买公司许可证。商业使用前请阅读 [Remotion 许可证](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md)。其它依赖项的许可由各自的软件包说明。
