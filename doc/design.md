# vibe-motion-reviewer-workbench · 设计方案

> 早期设计记录。当前实现和维护入口见 [架构与运行约定](architecture.md)。
> 版本：v0.4（2026-11-30）
>
> ⚠️ **字段名以 [REQUIREMENTS.md](REQUIREMENTS.md) 为准。**
> 本文 §5.3 / §5.6 里的旧命名（`tag`/`attrs`/`box`/`source`/`reviewId`、扁平帧字段）
> 已被 `tagName`/`attributes`/`bbox`/`sourceLocation`/`dataReviewId`、`frameAnchor` 嵌套对象取代。
> 本文保留旧名是为了记录当时的推导过程，实现请对齐 REQUIREMENTS.md。
> 定位：Remotion 代码写完之后、交付之前的**审阅工作台**，与 Remotion Studio 互补而非替代。

---

## 1. 背景与目标

### 1.1 现在的问题

当前流程是：

```
npm start（Remotion Studio）→ 看片 → 用语言描述哪里不对 → Agent 改 → 回 Studio 再看
```

断点在**描述**这一环。「第三幕那个圆圈偏左了」这句话里，Agent 需要自己猜：

- 是哪个圆圈？（画面里有 143 个 circle）
- 偏左多少？（3px 还是 30px？）
- 哪一帧？（这一幕有 1250 帧）

猜测的代价是返工。`laojingwei/remotion-studio-mcp` 的文档把这件事说得最直白：

> 用户看完片说「第 3 幕有点怪」，agent 只能猜是哪一帧——这是返工最大的来源。

### 1.2 目标

做一个**独立工具**，在 Remotion 项目开发完成后启动，提供：

| 能力 | 说明 |
|---|---|
| 逐帧审阅 | 帧精确跳转、播放、按幕/按镜定位 |
| 选中画面元素 | 点画面上的任意元素，得到它的身份信息 |
| 记录评审意见 | 意见绑定到「帧 + 元素 + 坐标」，不是一句自然语言 |
| 精确交接给 Agent | 输出带源码位置、元素指纹、包围盒、裁剪图的结构化意见 |
| 闭环 | Agent 改完标「已修」，审阅者复核后标「已验证」 |

**核心价值**：把「哪里不对」从形容词变成坐标。

### 1.3 与 Remotion Studio 的分工

| | Remotion Studio | 本工作台 |
|---|---|---|
| 给谁用 | **作者**（写代码的人） | **审阅者**（提意见的人） |
| 目的 | 改 | 评 |
| 元素交互 | 选中 → 改 props → 写回代码 | 选中 → 写意见 → 交给 Agent |
| 是否需要改 `src/` | 是（要 `Interactive` 才有属性面板） | **否** |
| 输出 | 代码变更 | 结构化意见文件 |

**两者不重叠。** Studio 是编辑器，本工具是审阅台。审阅台不写代码，只写意见。

### 1.4 非目标

明确不做，避免范围膨胀：

- ❌ 不做代码编辑器（不嵌 Monaco）
- ❌ 不做属性面板（不改 props）
- ❌ 不做时间轴剪辑（不拖 `from` / `durationInFrames`）
- ❌ 不做渲染导出（那是 `npm run render` 的事）
- ❌ 不做多人协作 / 账号 / 云端
- ❌ 不替代 Remotion Studio

---

## 2. 核心概念

| 术语 | 定义 |
|---|---|
| **目标项目**（target project） | 被审阅的 Remotion 项目，如 `project/how-we-see` |
| **合成**（composition） | Remotion 的 `<Composition>`，工作台从项目里自动发现 |
| **镜头**（shot） | 审阅用的语义单元，来自时间轴元数据（如 S01…S16） |
| **意见**（note） | 一条评审记录，绑定帧 + 元素 + 文字 |
| **元素指纹**（element fingerprint） | 能唯一定位画面元素的特征集合 |
| **批次**（batch） | 一次「发送给 Agent」的意见集合 |

---

## 3. 用户流程

```
1. 项目里跑 npm run render 出片，或直接跑工作台（不需要先渲染）
2. npx vibe-review ./project/how-we-see
   → 自动 bundle 项目、发现合成、打开 http://localhost:4400
3. 选合成 → 播放/逐帧/拖时间轴 → 停在有问题的那一帧
4. 点「标注元素」→ 鼠标移到画面上，元素高亮 → 点击选中
5. 写意见（分类 + 一句话），落盘
6. 重复 3–5，攒够一批
7. 点「发送给 Agent」→ 生成 review/feedback.md + feedback.json
8. Agent 读文件 → 按源码位置改 → 逐条标「已修」
9. 审阅者复核 → 标「已验证」或「未修好」
```

关键：**第 7 步之前不打扰 Agent**。意见攒成批次，避免逐条打断。

---

## 4. 系统架构

```
┌─────────────────────────────────────────────────────────────┐
│ CLI: npx vibe-review <project-dir>                          │
└──────────────────────────┬──────────────────────────────────┘
                           │
┌──────────────────────────▼──────────────────────────────────┐
│ Node 服务（零依赖 Node http，不用框架）                        │
│                                                              │
│  ├─ 打包器：@remotion/bundler.bundle()                        │
│  │    入口 = 目标项目的 src/index.tsx                         │
│  │    用 webpackOverride 把 entry 数组末位换成我们的 preview   │
│  │    产物缓存在 ~/.cache/vibe-review/<hash>/                 │
│  │                                                           │
│  ├─ 合成发现：@remotion/renderer.getCompositions()            │
│  │    → [{id, width, height, fps, durationInFrames}]          │
│  │                                                           │
│  ├─ 静态服务：/bundle/* /public/*  （带路径穿越防护）           │
│  │                                                           │
│  └─ API：/api/meta /api/feedback /api/feedback/:id/resolve    │
└──────────────────────────┬──────────────────────────────────┘
                           │ HTTP
┌──────────────────────────▼──────────────────────────────────┐
│ 浏览器（同一个 bundle 里跑两件事）                              │
│                                                              │
│  ├─ 目标项目的 Root（项目自己的代码，原样）                     │
│  └─ 工作台 UI（React）                                        │
│       ├─ 舞台：<Player component={选中的合成组件}>             │
│       ├─ 元素命中层：elementsFromPoint + 指纹提取               │
│       ├─ 时间轴：镜头分色 + 意见刻度                           │
│       └─ 意见面板：表单 / 列表 / 批次发送                       │
└─────────────────────────────────────────────────────────────┘
```

### 4.1 为什么复用项目自己的 bundler

不用 esbuild 单独打一份。原因：

1. 项目可能有 `remotion.config.ts` 里的 webpack override（Tailwind、别名等），自己打包会静默丢样式
2. 项目自己的 bundler 会注入 **sequence stack traces**，这是源码定位的前提（见 5.3）
3. 一份 bundle 同时给 Player 用，避免两套构建逻辑

代价：首次打包 3–8 秒。用缓存解决（按项目文件 mtime + 配置 hash）。

### 4.2 为什么不用 `@remotion/sdk` 的 `<Canvas>`

评估过，v1 不采用：

| 项 | `<Canvas>` | `<Player>` + 自建命中 |
|---|---|---|
| 状态 | 官方标注 **experimental**，API 可能随小版本变 | 稳定 |
| 元素级源码定位 | 需要组件用 `Interactive.create()` 包装 | 不需要改项目 |
| 时间轴轨道 | 自动注册 | 需读项目元数据 |
| 与自建命中层 | `showOutlines` 会拦截指针事件，二者冲突 | 完全可控 |

**结论**：v1 用 `<Player>`，我们自己控命中层。`<Canvas>` 留作 v2 的升级路径——如果将来项目愿意引入 `Interactive`，可以切过去拿到精确到字段的定位。

> 这个取舍写在这里是为了避免实现时反复。`src/` 一行不改是硬约束。

---

## 5. 关键技术方案

### 5.1 如何让工作台 UI 和目标项目共处一个 bundle

Remotion 的 webpack `entry` 是一个数组，末位是「渲染什么 UI」：

```js
entry: [fast-refresh, reactScan, setup-environment, setup-sequence-stack-traces,
        setup-studio, userDefinedComponent, react-shim, studioRenderEntry]
```

- `userDefinedComponent` = 目标项目的 `src/index.tsx`，它调用 `registerRoot(...)`
- 末位 `studioRenderEntry` = Studio 自己的 `previewEntry`，内容是 `waitForRoot(Root => render(<Studio/>))`

**做法**：用 `BundlerInternals.webpackConfig()` 直接构造配置，把 `entry` 参数换成我们的文件，并自己传 `environment: 'development'`。

**不能用 `bundle()`**——它把 `environment: 'production'` 写死了（`node_modules/@remotion/bundler/dist/bundle.js:110`），production 下源码定位失效。

```ts
const result = await BundlerInternals.webpackConfig({
  entry: WORKBENCH_ENTRY,
  userDefinedComponent: projectEntry,
  outDir,
  environment: 'development',
  bundlerOverride: (f) => f,
  webpackOverride: (conf) => ({
    ...conf,
    // 关键 1：关掉 lazy compilation，否则产物是 *-lazy-compilation-proxy.bundle.js
    experiments: {...conf.experiments, lazyCompilation: false},
    // 关键 2：强制 jsxDEV，这是源码定位的前提
    module: {...conf.module, rules: conf.module.rules.map(addJsxDevToEsbuildLoader)},
  }),
  enableCaching: false,
  remotionRoot: projectDir,
  poll: null,
  extraPlugins: [],
});
const config = result[1];   // webpackConfig 返回 [hash, config]
await new Promise((res, rej) => webpack(config).run((err, stats) => err ? rej(err) : stats.hasErrors() ? rej(new Error(stats.toString('errors-only'))) : res()));
```

我们的 entry 里：

```tsx
import {Internals} from 'remotion';
Internals.waitForRoot((Root) => {
  (window as any).remotion_enableSequenceStackTraces?.();   // 保险，dev 下已自动开
  createRoot(document.getElementById('__remotion-studio-container')!).render(<WorkbenchApp Root={Root} />);
});
```

**必须自己生成 `index.html`**：dev 模式不产出 HTML。注入 §9 阶段 0 列出的那批 `window.remotion_*` 全局变量，挂载点 id 必须是 `__remotion-studio-container`。

### 5.2 如何从 Root 拿到合成组件

`getCompositions()`（Node 侧）只给**元数据**，不给 React 组件。组件要从浏览器里的 Root 拿。

**已验证可行的做法**：在浏览器里用 `Internals.CompositionManagerProvider` 包住 Root 渲染一次，从 context 里读到 `compositions` 数组，每项都带 `component` 字段（实测 15/15 全是函数）。

```tsx
createRoot(el).render(
  <Internals.CompositionManagerProvider
    onlyRenderComposition={null}
    currentCompositionMetadata={null}
    initialCompositions={[]}
    initialCanvasContent={null}
  >
    <Root />
    <Harvester onDone={...} />   {/* 用 useContext 读 compositions */}
  </Internals.CompositionManagerProvider>,
);
```

> **注意**：这是 Remotion 内部 API，随版本可能变。所有调用集中在 `preview/harvest.ts` 一处，便于替换。降级方案：Node 侧 AST 扫描入口文件提取 `<Composition id component />`，浏览器侧动态 import 组件。

### 5.3 元素识别与源码定位（核心）

这是整个项目的技术核心。分**三级精度**，逐级叠加：

#### 第 1 级：元素指纹（始终可用，零侵入）

点击画面时，从 `document.elementsFromPoint()` 的命中栈里选出**真正承载内容**的节点，提取：

```ts
type ElementFingerprint = {
  tag: string;              // 'circle' | 'path' | 'text' | 'img' | 'div' ...
  text: string | null;      // textContent，如「初级视觉皮层 V1」
  attrs: Record<string, string>;  // fill / stroke / src / class
  cssPath: string;          // 从舞台根到该元素的 nth-child 路径
  boxComposition: Box;      // 组合坐标（2560×1440），不是 CSS 像素
};
```

命中算法**借 Remocn 的判定链**（MIT，重写不搬运）：

| 规则 | 作用 |
|---|---|
| 剔除覆盖层自身 | 命中层是 `elementsFromPoint` 栈顶，必须先排除 |
| `paints()` 判据 | 透明背景 + 无边框 + 无阴影 → 不算画了东西 |
| `nearText()` 词间隙容差 0.35em | 点标题词与词之间不穿透到背后元素 |
| `fillsFrame()` 超 80% 排除 | 不选中铺满画面的背景光晕 |
| `smallestPainter()` 取最小 | 不取栈顶，取**最小**的可见元素 |
| `climb()` 只穿 inline 包装 | 遇到 block 就停，不一路归并到大容器 |

#### 第 2 级：最近 `<Sequence>` 的源码位置（已验证，零侵入）

从选中的 DOM 节点沿 React fiber 向上走，找到最近带 `_remotionInternalStack` 的 `<Sequence>`，解析出源码位置：

```ts
import {Internals} from 'remotion';
const loc = Internals.parseOriginalSourceStack(stack);
// 实测返回 { fileName: './src/index.tsx', line: 81, column: 4 }
```

fiber 的取法（不依赖 React DevTools hook）：

```ts
const key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'));
let fiber = (node as any)[key];
while (fiber) {
  const stack = fiber.memoizedProps?._remotionInternalStack;
  if (stack) return Internals.parseOriginalSourceStack(stack);
  fiber = fiber.return;
}
```

**实测确认**：行号精确对得上源码。`HowWeSee-16x9` → `src/index.tsx:81:4`，正是 `<Composition id="HowWeSee-16x9" ... />` 那一行；`Scene-S*` → `54:6`，正是 `.map()` 里 `<Composition` 的位置。

得到的是**这个镜头（Sequence）的源码位置**，不是元素本身的。但对 Agent 已经足够有用：

> 「`src/episode/OpeningExperiment.tsx:87` 这个 Sequence 里，`svg > g:nth-child(3) > circle:nth-child(7)`，fill `#FFB020`，包围盒 (1216, 829, 81, 81)，文字『4』」

Agent 打开第 87 行，按 CSS 路径和 fill 值就能定位到那个 circle。

**注意 `<Series>` 嵌套**：本项目 `HowWeSeeEpisode` 里有两层 `<Series>`。fiber 向上走时取**最近**的那个 stack，得到的是最内层 Sequence 的位置，这正是我们要的粒度。

#### 第 3 级：精确元素源码位置（可选，需项目配合）

如果目标项目愿意给元素套 `Interactive.create()` 并声明 schema，就能拿到**精确到字段**的位置和可编辑属性。这是 v2 能力，v1 不依赖。

项目也可以选择更轻的配合方式：在关键元素上加 `data-review-id="puzzle-missing"`。工作台读到就带上，零成本提升精度。

#### 精度对比

| 级别 | 项目要改代码吗 | 定位到 | v1 提供 |
|---|---|---|---|
| 1 指纹 | 否 | CSS 路径 + 属性 + 包围盒 | ✅ |
| 2 Sequence | 否 | 文件:行:列（镜头级） | ✅ |
| 3 Interactive | 是（opt-in） | 文件:行:列 + schema 字段 | ❌ v2 |

#### 附加：元素裁剪图

选中时同步渲染该元素的裁剪 PNG（在 Node 侧用 `renderStill` 渲染该帧，再按包围盒裁切，或用 canvas 从舞台截图裁）。这张图进意见，Agent 和人都能一眼确认是哪个东西。

> 成本考虑：`renderStill` 一次约 0.7 秒。只在「保存意见时」触发一次，不跟随鼠标。

### 5.4 坐标系统

**必须区分两套坐标，否则意见会错位**：

| 坐标系 | 用途 | 换算 |
|---|---|---|
| CSS 像素 | 鼠标事件、DOM 包围盒 | 浏览器原生 |
| 组合坐标 | 存进意见、给 Agent | `css * (compositionWidth / stageWidth)` |

意见里**只存组合坐标**，这样预览窗口大小变了、换 16:9 / 3:4 画幅了，意见依然有效。

### 5.5 帧锚定

意见记录**三重帧信息**：

```json
{
  "frame": 4200,              // 绝对帧（全片）
  "shotId": "S09",
  "shotFrame": 183,           // 镜头内相对帧
  "actId": 3,
  "actFrame": 1250            // 幕内相对帧
}
```

**为什么存相对帧**：这是 `remotion-studio-mcp` 踩过的坑——「记幕内帧，别的幕改时长不会让它错位」。我们存三份，任何一层变了都能重新对齐；对不上时在 UI 上明确提示「该意见所在镜头已变更，需人工复核」，而不是静默错位。

### 5.6 数据模型

```ts
type Note = {
  id: string;                    // nanoid
  status: 'open' | 'fixed' | 'verified' | 'rejected';
  createdAt: string;
  updatedAt: string;

  // 位置
  compositionId: string;         // 'HowWeSee-16x9'
  frame: number;
  shotId: string;
  shotFrame: number;
  actId: number | null;
  actFrame: number | null;

  // 元素
  element: {
    tag: string;
    text: string | null;
    attrs: Record<string, string>;
    cssPath: string;
    box: {x: number; y: number; w: number; h: number};  // 组合坐标
    source: {fileName: string; line: number; column: number} | null;
    reviewId: string | null;     // 若项目给了 data-review-id
    cropPath: string | null;     // 裁剪图相对路径
  } | null;                      // null = 整帧意见

  // 内容
  category: 'layout' | 'copy' | 'color' | 'motion' | 'timing' | 'other';
  text: string;                  // 审阅者原话
  severity: 'blocker' | 'normal' | 'nit';

  // 闭环
  agentReply: string | null;
  verifiedAt: string | null;
};
```

存储：`<project>/review/feedback.json`（数组）+ 自动生成的 `feedback.md`（人读）。两个文件都在目标项目里，跟着项目走，可提交 git。

### 5.7 Agent 交接格式

`feedback.md` 按镜头分组，每条给全 Agent 需要的定位信息：

```md
## S09 · 第 4200 帧（02:20.00）· 3 条

### 1. [blocker][layout] 圆圈没套住缺块

- **源码位置**：`src/episode/OpeningExperiment.tsx:87`（该镜头的 Sequence）
- **元素**：`circle` · fill `#FFB020` · stroke `#FFB020`
- **CSS 路径**：`svg > g:nth-child(3) > circle:nth-child(7)`
- **包围盒**：x=1216 y=829 w=81 h=81（组合坐标 2560×1440）
- **裁剪图**：`review/crops/S09-4200-1.png`
- **意见**：圆圈中心比缺块中心偏右 6px，应该套正
```

同时提供 `vibe-review export --json`，输出机器可读版本，供 MCP / 脚本消费。

### 5.8 静态资源与安全

- 只监听 `127.0.0.1`，不监听 `0.0.0.0`
- 写请求校验 `Host` 与 `Origin`，防 DNS rebinding 与跨站调用
- 静态路由做路径穿越防护：`resolved.startsWith(PUBLIC_DIR + sep)`
- 支持 `Range` 请求（视频资源需要）

---

## 6. 界面设计

沿用已在 `project/how-we-see` 验证过的「深碳 + 金色」视觉，但**作为独立工具重新组织**：

```
┌────────────────────────────────────────────────────────────────┐
│ 顶栏：项目名 · 合成下拉 · 镜头/帧/时间码 · 意见计数 · 发送       │
├──────────────────────────────────────┬─────────────────────────┤
│                                      │  [意见][元素][导出]      │
│        舞台（Player + 命中层）        │                         │
│                                      │  当前帧信息             │
│                                      │  选中元素卡片            │
│                                      │  ─────────              │
│                                      │  意见表单               │
│                                      │  ─────────              │
│                                      │  意见列表（按镜头分组）    │
├──────────────────────────────────────┤                         │
│ 控制条：⏮ ◀ ▶ ⏭ · 逐帧 · 速度        │                         │
│ 时间轴：镜头分色 + 意见刻度 + 播放头   │                         │
└──────────────────────────────────────┴─────────────────────────┘
```

关键交互：

| 操作 | 行为 |
|---|---|
| `Space` | 播放 / 暂停 |
| `←` `→` | ±1 帧 |
| `Shift+←/→` | ±15 帧（半秒） |
| `E` | 切换元素点选模式 |
| `N` | 聚焦意见输入框（整帧意见） |
| `Esc` | 退出点选 / 取消选中 |
| `⌘↵` | 保存意见 |
| 点时间轴刻度 | 跳到该意见所在帧 |

**点选模式下的选中行为**：选完**保持模式**，可以连续标注多个元素（这是审片时的真实需要；上一版「选完自动退出」是错的）。

---

## 7. 目录结构

```
vibe-motion-reviewer-workbench/
├── doc/
│   └── design.md             # 本文件
├── README.md
├── package.json              # bin: vibe-review
├── tsconfig.json
├── bin/
│   └── vibe-review.mjs       # CLI 入口
├── src/
│   ├── cli/
│   │   └── start.ts          # 参数解析、启动服务、打开浏览器
│   ├── server/
│   │   ├── index.ts          # http server + 路由
│   │   ├── bundle.ts         # @remotion/bundler 封装 + 缓存
│   │   ├── compositions.ts   # getCompositions 封装
│   │   ├── static.ts         # 静态资源 + 路径防护
│   │   ├── api.ts            # /api/meta /api/feedback
│   │   └── crops.ts          # renderStill + 裁切
│   ├── preview/
│   │   └── entry.tsx         # 替换 webpack entry 末位的运行时
│   ├── ui/
│   │   ├── App.tsx
│   │   ├── Stage.tsx         # Player + 命中层
│   │   ├── hit-test.ts       # 元素命中（Remocn 判定链重写）
│   │   ├── fingerprint.ts    # 指纹 + CSS 路径 + fiber 源码定位
│   │   ├── Timeline.tsx
│   │   ├── NotesPanel.tsx
│   │   └── styles.css
│   └── shared/
│       └── types.ts          # Note / ElementFingerprint / API 类型
└── scripts/
    └── build-ui.mjs          # esbuild 打 UI（供 preview/entry 引用）
```

**与 `project/` 完全解耦**：本目录不 import 任何项目代码，只通过 CLI 参数接收项目路径。反过来，目标项目也不依赖本目录。

---

## 8. 与既有资产的关系

依赖统一在**根目录** `package.json` 安装（遵守工作区约定），本目录的 `package.json` 只声明 `bin` 和脚本。

---

## 9. 实施阶段

### 阶段 0：技术验证 ✅ 已完成（2026-11-30）

全部通过，实测数据如下（目标项目 `project/how-we-see`）：

| 验证项 | 结果 |
|---|---|
| V1 entry 末位替换 | ✅ `webpackOverride` 改 entry 数组末位，成功挂上自建 UI 并拿到 Root |
| V2 stack traces 存在 | ✅ 15/15 合成都有 `_remotionInternalStack` |
| V3 源码位置可解析 | ✅ `parseOriginalSourceStack` 返回 `{fileName, line, column}` |
| V4 合成组件收割 | ✅ 从 `Internals.CompositionManager` 拿到 15 个 `{id → component}`，全部 `typeof component === 'function'` |
| V5 合成元数据 | ✅ `bundle()` + `getCompositions()` 拿到 15 个合成，耗时 1.8s + 0.77s |

**实测出来的五个关键事实**（实现时必须遵守，否则会静默失效）：

1. **`bundle()` 硬编码 `environment: 'production'`**，不能用它。改用 `BundlerInternals.webpackConfig()` 自己传 `environment: 'development'`，再 `webpack(config).run()`。
2. **`webpackConfig()` 返回 `[hash, config]` 二元组**，不是配置对象。取 `result[1]`。
3. **production 模式下 stack 只有 `bundle.js` 行号**。`setup-sequence-stack-traces.js` 把 `enableSequenceStackTraces` 挂在 `window.remotion_enableSequenceStackTraces`，可在渲染前手动调用；但**手动调用也没用**——production 用 `jsx()`，不携带源码位置。
4. **真正的开关是 esbuild 的 `jsxDev: true`**。项目 `tsconfig.json` 写 `"jsx": "react-jsx"`，esbuild 据此编译成 `jsx()`；在 `webpackOverride` 里给 esbuild-loader 的 options 加 `jsxDev: true`，才会编译成 `jsxDEV()` 并注入 `fileName/line/column`。**这是整个源码定位功能的前提**。
5. **dev 模式必须关掉 lazy compilation**（`experiments.lazyCompilation: false`），否则产物全是 `*-lazy-compilation-proxy.bundle.js`，需要 dev-server 中间件才能加载，静态服务会 404。

**额外发现**：dev 模式不会自动生成 `index.html`。需要自己写一个最小 HTML，注入这些全局变量：

```js
window.remotion_isStudio = false;
window.remotion_cwd = '<projectDir>';
window.remotion_rootDir = '<projectDir>';
window.remotion_staticBase = '/public';
window.remotion_publicDir = '<projectDir>/public';
window.remotion_publicFiles = [];
window.remotion_envVariables = '{}';
window.remotion_inputProps = '{}';
window.remotion_numberOfAudioTags = 24;
window.remotion_audioLatencyHint = 'interactive';
window.remotion_sampleRate = null;
window.remotion_isReadOnlyStudio = true;
window.remotion_studioRuntimeConfig = {};
```

挂载点：`<div id="__remotion-studio-container">`（`Internals.getPreviewDomElement()` 找的就是这个 id）。

**实测性能**：dev 打包 **1.8 秒**，远低于预估的 3–8 秒。缓存可以做得更轻。

### 阶段 1：骨架 ✅ 已完成（2026-11-30）

`npx vibe-review <项目>` 一条命令跑通：打包 → 服务 → 打开浏览器 → 播放合成 → 逐帧 → 拖时间轴。

**实测**：冷启动 1.2–2.2 秒；15 个合成全部可选；帧 200 画面正确（拼图 + 倒计时 + 进度条）；控制台零 error、零 404。

**实现中又踩到三个坑**（已修，写在这里避免重犯）：

1. **不能用 `@remotion/renderer` 的 `getCompositions()`**。它依赖 Studio 的 `renderEntry` 注入 `window.getStaticCompositions`，我们的自定义 entry 没有，会报「not a valid Remotion project」。改为**在浏览器里从 `Internals.CompositionManager` 直接读**合成列表和组件，更简单也更准。`src/server/compositions.ts` 因此保留但未启用。
2. **不能设 `window.remotion_inputProps`**。设了之后 `<Composition>` 在 Player 外渲染时会走 Studio 的解析路径，调用 `getInputProps()`，而 Player 环境禁止该调用，直接抛错。留空即走 `defaultProps` 分支。
3. **必须把 `setup-studio` 从 entry 数组里摘掉**。它是 Studio 的 dev bootstrap，会把 error overlay 挂到 Studio 专属容器上，我们不是 Studio，容器不存在 → 每次启动刷一条 error。另外 `staticFile()` 在 `remotion_staticBase='/public'` 下请求的是 `/public/images/x.png`，静态路由要先剥掉 `/public` 前缀。

CLI 启动 → bundle → 服务 → 浏览器打开 → 播放一个合成 → 逐帧。

### 阶段 2：元素点选

命中层 + 指纹 + CSS 路径 + fiber 源码定位 + 高亮。

### 阶段 3：意见与落盘

表单 + 列表 + `feedback.json` / `feedback.md` + 时间轴刻度。

### 阶段 4：交接闭环

批次发送 + Agent 回复读取 + 已修/已验证状态机 + 裁剪图。

### 阶段 5：迁移

把 `project/how-we-see` 从旧工作台迁过来，旧目录归档。

### 阶段 6（v2，暂不做）

- `@remotion/sdk` `<Canvas>` 升级路径
- MCP server（让 Agent 直接 `get_notes` / `reply_note`）
- 多画幅并排对比
- 版本对比（v1 / v2 同帧对照）

---

## 10. 验收标准

1. `npx vibe-review ./project/how-we-see` 一条命令启动，浏览器自动打开
2. 首次启动 ≤ 5 秒（实测 dev 打包 1.8s + 合成发现 0.8s + 浏览器加载）
3. **`git diff project/how-we-see/src/` 为空**——目标项目源码一行不改
4. 点选画面元素，能稳定选中「最小可见元素」，不串到大容器
5. 意见落盘包含：绝对帧 + 镜头内帧 + 元素指纹 + CSS 路径 + 源码位置 + 组合坐标包围盒
6. `feedback.md` 里的源码位置可被 Agent 直接打开定位
7. 修改某一幕时长后，其它幕的意见不失效（相对帧重算）
8. 无 console error / pageerror
9. 视觉与既有「深碳 + 金色」一致

---

## 11. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| Remotion 内部 API 变更 | 源码定位失效 | 全部内部 API 调用集中到 `fingerprint.ts` / `harvest.ts` 两处，便于替换；锁 Remotion 版本 4.0.544 |
| esbuild loader 结构变更 | `jsxDev` 注入失效 | 注入逻辑集中一处，失败时打日志并降级到「只有 CSS 路径 + 指纹」 |
| fiber 取不到 | 无源码位置 | 降级到第 1 级（指纹 + CSS 路径仍可用） |
| 打包太慢 | 体验差 | 实测 dev 打包 1.8s，可接受；仍加缓存（按文件 mtime + 配置 hash） |
| 元素命中不准 | 意见指错元素 | 借 Remocn 判定链；UI 上显示高亮框让审阅者确认后才落盘 |
| `<Series>` 嵌套导致轨道失真 | 时间轴错位 | 时间轴数据优先来自项目元数据（`timeline.ts`），不依赖运行时推导 |
| 目标项目用了自定义 webpack 配置 | bundle 失败 | 完整透传项目 `remotion.config.ts`；失败时给出可读错误 |
| 多画幅项目 | 意见跨画幅错位 | v1 按合成分别存意见；v2 做跨画幅映射 |
| dev 模式产物带 HMR 依赖 | 静态服务 404 | 必须关 `lazyCompilation`；已实测 |

---

## 12. 已确认决策（2026-11-30）

1. **v1 只做单画幅（16:9）**。多画幅（3:4 / 9:16）留 v2。v1 按合成分别存意见，不做跨画幅映射。
2. **意见跟项目走**：存在 `<project>/review/feedback.json`，自动生成 `feedback.md`。两个文件都可提交 git，项目搬家/归档时意见跟着走。
3. **v1 不用 MCP**，纯文件交接。Agent 读 `feedback.md` / `feedback.json`，通过直接编辑 `feedback.json` 的 `status` 与 `agentReply` 字段回复。MCP 留 v2 评估。
4. **保留「整帧意见」**：`element` 为 `null` 时表示针对整帧的意见，用于「这一帧整体节奏太慢」这类问题。

---

## 13. 设计依据（调研结论）

本方案的关键取舍来自以下调研，记录在此避免重复论证：

| 结论 | 来源 |
|---|---|
| Studio 不支持插件，无法嵌入 | Remotion 官方文档 `miscellaneous/embed-studio` |
| `@remotion/sdk` 是官方给的可定制替代，但标注 experimental | `@remotion/sdk` 文档与本地 `node_modules` |
| webpack entry 末位可替换 | `Remocn/remocn-studio` 的 `docs/decisions/the-preview.md` |
| 元素命中判定链 | `Remocn/remocn-studio` 的 `preview/picker.ts`（MIT） |
| 记幕内帧防错位 | `laojingwei/remotion-studio-mcp` 的 README |
| 批次发送而非逐条 | `iamredmh/rushes`、`GTKottman/mortiflix-oss` |
| 没有现成可用的同类工具 | GitHub 全量检索 + npm 检索，结论见对话记录 |
