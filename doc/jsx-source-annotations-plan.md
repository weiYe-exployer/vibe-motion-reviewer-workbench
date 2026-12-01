# JSX 定义精度标注 · 窄幅实施计划

> 角色：开发设计（只出方案，不改产品代码/测试/被审项目，不运行测试）。
> 状态：**D1–D7 已裁定**，见 §8。本文件记录裁定结果与实施门槛，开发正在实施。
> 日期：2026-11-30
> 基线：`src/server/bundle.ts`、`src/ui/fingerprint.ts`、`src/ui/source-location.ts`、`src/server/{feedback-store,api,timeline}.ts`、`src/shared/{types,validate,feedback-md,geometry}.ts`、`test/e2e/*`。
>

---

## 0. 目标与非目标

### 目标

让审阅标注从「最近的 `<Sequence>` 容器」升级到「**精确到那一个 JSX 元素**」：

1. 构建期读取被审项目原始 JSX/TSX，为每个**宿主元素**（小写标签：`rect`/`g`/`circle`/`text`/`div`…）建立可验证映射：
   - **项目相对文件路径**（不是绝对路径、不是 bundle 行号）；
   - **原始源码起止范围**（start line:col → end line:col）；
   - **原始切片字节指纹**（该元素源码原文切片的 sha256，不做空白规范化）。
2. 运行期把上述定义绑定到**原生 DOM/SVG 节点**，点选时可直接读出。
3. 点选记录：**帧 + 定义 + 实例线索 + 意见**（帧沿用现有 `frameAnchor`）。
4. 循环生成的同构元素（第二幕齿轮的 16 个 `<rect>` 齿）**共享同一个定义**，但**实例可区分**；实例身份优先用**元素自身**的稳定 ID，缺失时用 **React key → cssPath**，并**明确记录重排风险**。
5. 旧 `feedback.json` 完全兼容；定位不到时**仍可标注**，并区分「容器锚点」与「精确 JSX」两种精度。
6. 源码变更后用**记录的原始切片指纹**校验，不一致时**清楚提示需复核**；**绝不静默改写**已存标注。

### 非目标

- 不要求被审项目手写任何标记（`data-review-id` 是可选增强，不是前提）。
- 不写被审项目源码（含不写临时文件进项目；`review/` 仍是唯一受控输出目录）。
- **不新增任何持久化文件**：唯一 sidecar 是**构建缓存里的 manifest**（`~/tmp/vibe-review-cache/<hash>/jsx-manifest.json`），不是审阅工件。
- 不替换现有 `feedback.json` / `feedback.md` 作为持久化工件；JSX 精度是 `Note` 内的**可选附加字段**。
- 不做编辑器、不做属性面板、不做源码跳转 UI（v1 只记录与提示）。

---

## 1. 已核实事实（决定方案走向）

以下均在本机实测，非推断。

| # | 事实 | 证据 |
|---|---|---|
| F1 | esbuild `jsxDev: true` 会向 `jsxDEV` 传入**第 5 个参数** `{fileName, lineNumber, columnNumber}`，**1-based** | `transform()` 探针：`jsxDEV("rect", {...}, void 0, false, {fileName:"/proj/src/Act2.tsx", lineNumber:3, columnNumber:5})`，源码 `    <rect` 的 1-based 列正是 5 |
| F2 | React 19 的 `jsxDEV` **签名只接收 4 个参数**，第 5 个 source 参数被**丢弃** | `node_modules/react/cjs/react-jsx-dev-runtime.development.js:327` |
| F3 | Remotion 正是**拦截第 5 参数**取源码位置：`createElementSourceProxy(originalJsxDev, 4, …)`，index 4 = source | `node_modules/remotion/dist/cjs/create-element-source-proxy.js:14,24-36` |
| F4 | Remotion **只给注册过的组件**注入 `_remotionInternalStack`（Sequence / AbsoluteFill / Img / Still / Track / HtmlInCanvas / Interactive）；**原生 `rect`/`g`/`circle`/`div` 不会** | `create-element-source-proxy.js:12`；`remotion/dist/cjs/{AbsoluteFill,Img,Still,Track}.js` 各自调用 `addSequenceStackTraces` |
| F5 | 因此现有 `sourceLocationOf`（沿 fiber 找最近 `_remotionInternalStack`）**只能到容器级**，拿不到元素本身 | `src/ui/source-location.ts:17-38` + F4 |
| F6 | React 19 **已移除** fiber 的 `_debugSource`（0 处），只剩 `_debugOwner`（26 处），无法据此还原 JSX 行列 | `grep -c _debugSource react-dom-client.development.js` → 0 |
| F7 | esbuild 会把 **React `key` 作为第 3 参数**传给 `jsxDEV` | 探针：`jsxDEV("rect", {x:1,fill:"red"}, i, false, {...})` |
| F8 | `@babel/parser@7.24.1` 可用（当前经 `@remotion/codemods` 传递），可解析 JSX 并给出 `loc` 与字节 `range`；注入属性后 esbuild 仍能正常编译 | 探针：`<rect>` `loc=4:6`、`range=60..93`；注入后编译成功 |
| F9 | webpack 规则 `.tsx?`/`.jsx?` 使用 `esbuild-loader`（`sourcefile = this.resourcePath`，**绝对路径**），无 `include/exclude` | `webpackConfig()` 探针打印 rule 3/4 |
| F10 | 现有 `resolve.alias` 已含精确键 `react/jsx-dev-runtime` → react 真实文件 | 同上探针 |
| F11 | 缓存键 = 项目**全部源码** mtime+size + 入口 + 工作台身份；staging 构建 → 原子 rename；完成标记 `.vibe-review-bundle-complete` | `src/server/project.ts:174-198`、`src/server/bundle.ts:50-66,146-191` |
| F12 | `validateElementFingerprint` 把 `attributes` 当作**自由 `Record<string,string>`**，逐项复制、保留全部键 | `src/shared/validate.ts:146-158` |
| F13 | `validateNote` 读回时**只重建已知字段**，未在校验器中声明的字段会被**丢弃** | `src/shared/validate.ts:208-230`（`validateElementFingerprint` 的返回值逐字段重建）、`232-241`（`validateNoteInput` 注释「未知字段忽略」） |
| F14 | `feedback.md` 的元素描述只渲染 `fill/stroke/src/class` 四个键，其余 attributes 不外泄 | `src/shared/feedback-md.ts:250-257` |
| F15 | 齿轮结构：外层 `<g data-review-id="act2-gear">` 包裹 16 个 `<rect key={index}>`；**齿自身无 `data-review-id`**，其 `data-review-id` 只能从祖先继承 | `examples/review-animation/src/Act2.tsx:28-41` |

**关键结论**：

- 由 F2+F3+F4：现有机制无法给出元素级 JSX 位置，必须**自己把源码位置送到 DOM 上**（运行期注入 `data-vibe-*`）。
- 由 F13：**新增的精度字段必须显式写进校验器**，否则读回时被丢弃。裁定为 `fingerprint.jsxAnchor`（见 §4）。
- 由 F15+D4：**祖先的 `data-review-id` 不能充当实例身份**——齿轮 16 齿会全部塌缩成同一个 `act2-gear`。它只能作为「所属组件」线索（`ownerReviewId`）。

---

## 2. 架构：构建期 manifest + 运行期属性绑定 + 随反馈一次提交

```
┌─ 构建期（Node，产物进缓存目录，不碰项目） ────────────────────┐
│ 1. 只读 AST 扫描被审项目源码（@babel/parser）                  │
│      → 每个宿主 JSX 元素：{file(项目相对), tag, start, end,     │
│        rawSlice, sourceSha256(原始字节切片)}                   │
│ 2. 写 <bundleDir>/jsx-manifest.json（构建缓存产物，唯一 sidecar）│
│ 3. webpack alias: react/jsx-dev-runtime → 我们的 shim           │
└──────────────────────────────────────────────────────────────┘
                              │ 同一次打包
┌─ 运行期（浏览器） ────────────────────────────────────────────┐
│ shim.jsxDEV(type, props, key, isStatic, source)                │
│   → 宿主元素且 source 为项目内相对路径时，注入：                │
│       data-vibe-src="<file>:<line>:<col>"   （定义指针，起点）   │
│       data-vibe-key="<key>"                 （实例线索，若有）   │
│   → 透传给真实 React jsxDEV（第 5 参数被其忽略，无副作用）      │
└──────────────────────────────────────────────────────────────┘
                              │ 点选
┌─ 标注期 ──────────────────────────────────────────────────────┐
│ 指纹照旧（tag/text/attrs/cssPath/bbox/sourceLocation/dataReviewId）│
│ 额外：读 data-vibe-src / data-vibe-key / 自身与祖先 data-review-id │
│       → 查 manifest 得起止范围 + 原始切片 sha256                │
│       → 组装 fingerprint.jsxAnchor（可选字段）                  │
│       → 与 Note 一起写入 feedback.json（一次原子提交）           │
└──────────────────────────────────────────────────────────────┘
                              │ 读取/复核
┌─ 复核期 ──────────────────────────────────────────────────────┐
│ 取 note.fingerprint.jsxAnchor.sourceSha256，与当前 manifest     │
│ 同键原始切片比对：一致 → precise-jsx；不一致/缺失 → 需复核      │
│ （只读计算，绝不回写 note）                                     │
└──────────────────────────────────────────────────────────────┘
```

**为什么不用「AST 改写源码再交给 esbuild」**：那会改变列号，破坏 F3 已依赖的 Sequence 级 `sourceLocation`（R3-PICK-13 现有能力），且需维护 sourcemap 偏移。**只读扫描 + 运行期注入属性**不触碰源码文本，零列号风险。

**为什么不用 fiber 的 `_debugSource`**：F6 已证明 React 19 没有它。

**为什么没有独立 sidecar**：精度与 Note 同生命周期，写在同一个 `feedback.json` 里即可**一次原子 rename 提交**，天然消除「两个文件不同步」的整类故障；`feedback.md` 只是派生视图。构建 manifest 属于**可重建的缓存**，不是用户数据。

---

## 3. 最小集成接口

### 3.1 新增文件

| 文件 | 职责 | 运行环境 |
|---|---|---|
| `src/shared/jsx-manifest.ts` | manifest 与 `JsxAnchor` 类型；`classifyJsxAnchor()`、`hashSourceSlice()` 等**纯函数** | Node + 浏览器共用 |
| `src/server/jsx-manifest.ts` | 只读 AST 扫描 → manifest 对象 → 原子写盘 + 自校验摘要 | Node |
| `src/preview/jsx-dev-runtime-shim.ts` | `jsxDEV`/`jsx`/`jsxs` 包装，注入 `data-vibe-*` | 浏览器 |
| `src/ui/jsx-anchor.ts` | 从点选元素读 `data-vibe-*` 与 `data-review-id`、查 manifest、组装 `fingerprint.jsxAnchor` | 浏览器 |

> **无** `jsx-anchors-store.ts`，**无** `<review>/jsx-anchors.json`（裁定 D2/D3）。

### 3.2 改动文件（最小侵入）

| 文件 | 改动 |
|---|---|
| `src/server/bundle.ts` | ① `addJsxDev` 里加 alias `react/jsx-dev-runtime$` → shim，并加 `@vibe/real-jsx-dev-runtime$` → `require.resolve('react/jsx-dev-runtime')` 绝对路径；② 构建成功后调用 AST 扫描写 `jsx-manifest.json`；③ `isCompleteBundle()` 增加 manifest 存在性 + 自校验通过 |
| `src/ui/fingerprint.ts` | `collectAttrs` 白名单追加 `data-vibe-src`、`data-vibe-key`（**只读真实 DOM 属性**） |
| `src/shared/types.ts` | `ElementFingerprint` 增加**可选** `jsxAnchor?: JsxAnchor \| null`（其余冻结字段名不动） |
| `src/shared/validate.ts` | `validateElementFingerprint` 显式解析 `jsxAnchor`（缺省/null 合法），否则 F13 会丢弃 |
| `src/shared/feedback-md.ts` | 精确锚点必须渲染 `- JSX 定义：`、`- 实例：`（裁定 D5） |
| `src/server/api.ts` | 新增 `GET /api/jsx-manifest`（只读、Host 校验、`no-store`）；**无额外写入端点** |
| `src/server/index.ts` | 路由挂载 manifest 端点；启动时读取并校验 manifest |
| `src/ui/{useNotes,NotesPanel}.tsx` | 渲染精度徽标（精确 JSX / 容器锚点 / 需复核） |
| `package.json` | 显式声明 `@babel/parser`，版本与现有锁一致（裁定 D6） |

### 3.3 关键契约（签名级，非实现）

```ts
// src/shared/jsx-manifest.ts
export type JsxDefinition = {
  file: string;            // 项目相对，正斜杠，如 "src/Act2.tsx"
  tagName: string;         // 小写
  start: {line: number; column: number};  // 1-based，指向 '<'
  end:   {line: number; column: number};  // 1-based，指向元素结束
  sourceSha256: string;    // **原始切片字节**的 sha256（不规范化空白）
};

export type JsxManifest = {
  version: 1;
  /** 键 = `${file}:${line}:${column}`（与 data-vibe-src 完全一致） */
  definitions: Record<string, JsxDefinition>;
  /** 可信校验：manifest 自身摘要 + 参与扫描的源文件集合摘要 */
  integrity: {definitionsSha256: string; sourceSetSha256: string};
};

/** 写进 Note.fingerprint 的可选精度锚点。 */
export type JsxAnchor = {
  file: string;
  tagName: string;
  start: {line: number; column: number};
  end: {line: number; column: number};
  sourceSha256: string;              // 原始切片指纹
  /** 实例身份：决定「是哪一个」。祖先 data-review-id 不参与此判定（D4）。 */
  instance: {kind: 'data-review-id' | 'react-key' | 'css-path'; value: string};
  instanceRisk: 'none' | 'reorder';
  /** 所属组件线索：元素自身或最近祖先的 data-review-id。仅提示，不作身份。 */
  ownerReviewId: string | null;
};

export type JsxPrecision = 'precise-jsx' | 'precise-jsx-stale' | 'container-anchor' | 'unresolved';

export function classifyJsxAnchor(input: {
  anchor: JsxAnchor | null | undefined;
  manifest: JsxManifest | null;      // 已通过 integrity 校验，否则调用方传 null
  currentHash: string | null;       // 当前 manifest 同键原始切片的 hash
}): {precision: JsxPrecision; needsReview: boolean; reason?: string};
```

```ts
// src/preview/jsx-dev-runtime-shim.ts —— 伪代码契约
function makeJsxDEV(real: JsxDEV) {
  return function jsxDEV(type, props, key, isStatic, source) {
    if (typeof type === 'string' && source) {
      const rel = toProjectRelative(source.fileName);   // 用 window.remotion_cwd 归一
      if (rel && !rel.startsWith('..') && !rel.includes('node_modules/')) {
        props = {...props,
          'data-vibe-src': `${rel}:${source.lineNumber}:${source.columnNumber}`,
          ...(key !== undefined ? {'data-vibe-key': String(key)} : {}),
        };
      }
    }
    return real(type, props, key, isStatic, source);
  };
}
```

要点：
- **只对宿主元素**（`typeof type === 'string'`）注入，自定义组件不碰。
- **只对项目内相对路径**注入；`node_modules`、项目外一律跳过（满足「可验证的项目相对文件」）。
- 生产构建无 `source` → 不注入，自动降级（D7）。
- 第 5 参数照传，真实 React 忽略它，**不改变渲染结果**（除多一个 `data-*`）。

### 3.4 路径归一化规则（必须与 Remotion 一致）

`toProjectRelative(abs)`：正斜杠化 → 若以 `window.remotion_cwd + '/'` 开头则去掉前缀（最终存不带 `./` 的 `src/...`）→ 否则视为项目外，返回 null。**必须复用与 `enable-sequence-stack-traces.js:getSourceFileName` 相同的判定**，否则 manifest 键与 `data-vibe-src` 会不一致（大小写、盘符、尾斜杠）。这是本方案最易出错的一点，需单测覆盖。

### 3.5 落盘：与 Note 一次原子提交

**`fingerprint.jsxAnchor` 随 `Note` 写入现有 `feedback.json`**，复用既有 `mutateNotes` 路径：

1. `readNotes()` → 2. `applyNoteInput()`（新锚点校验不变）→ 3. `canonicalJson()` → 4. 同目录 tmp → fsync → **单次 rename** 提交 → 5. 重渲染 `feedback.md`。

- **没有第二个持久化文件**，因此**不存在跨文件事务问题**；崩溃只可能发生在提交前（旧值完整）或提交后（新值完整）。
- `feedback.md` 是派生视图，由既有 `healMarkdown` 自愈，无需额外机制。
- 校验失败（如 `jsxAnchor` 结构不合法）→ 400，**整条 Note 不落盘**，不会出现「意见存了但精度半截」。
- 精度字段为可选：不带 `jsxAnchor` 的旧客户端请求照常工作。

### 3.6 manifest 可信校验

manifest 是缓存产物，必须防止「陈旧/被改/半写」被当真：

1. `isCompleteBundle()` 除 `bundle.js`/`index.html`/完成标记外，**要求 manifest 存在**；
2. 启动时重算 `definitionsSha256` 与 `sourceSetSha256`，不符 → **不使用 manifest**（精度降级为 `container-anchor`），并记一条 warning；
3. manifest 与 bundle 同属一个缓存目录，缓存键已含全部源码 mtime+size（F11），**源码一变必然重新生成**；
4. 任一校验失败都**只降级、不报错、不阻塞审阅**（D7）。

---

## 4. 数据模型与兼容性

### 4.1 `Note` 的唯一变化

`ElementFingerprint` 增加**可选**字段：

```ts
jsxAnchor?: JsxAnchor | null;   // 缺省/null = 无精确 JSX 精度
```

- 现有冻结字段（`tagName`/`text`/`attributes`/`cssPath`/`bbox`/`sourceLocation`/`dataReviewId`）**名字与语义不变**。
- 必须同步更新 `validateElementFingerprint`，否则读回被丢弃（F13）。
- 旧 `feedback.json` 无此字段 → 校验通过 → `container-anchor`，行为与现在完全一致。

### 4.2 精度分级（读时计算，不落盘）

| 条件 | precision | 语义 |
|---|---|---|
| 无 `jsxAnchor` | `container-anchor` | 旧标注 / 只到 Sequence 级（现状，D7 兜底） |
| 有 `jsxAnchor`，原始切片 hash 与当前 manifest 一致 | `precise-jsx` | 精确定位 |
| 有 `jsxAnchor`，hash 不一致 | `precise-jsx-stale` | **需复核**，原标注保留展示 |
| 有 `jsxAnchor`，但 manifest 无此键或 manifest 不可信 | `unresolved` | **需复核**，仍可标注 |

### 4.3 实例身份与重排风险（D4 修正）

判定顺序，**祖先 `data-review-id` 不参与**：

1. **元素自身**有 `data-review-id` → `instance.kind="data-review-id"`，`instanceRisk="none"`；
2. 否则有 React `key`（F7 注入 `data-vibe-key`）→ `kind="react-key"`，`instanceRisk="reorder"`；
3. 否则 `cssPath` → `kind="css-path"`，`instanceRisk="reorder"`。

`ownerReviewId` 单独记录（元素自身或最近祖先的 `data-review-id`），**仅作所属组件线索**，绝不覆盖 `instance`。

齿轮验收正对应第 2 类：16 个齿 `<g data-review-id="act2-gear">` 下各有 `<rect key={i}>`，齿自身无 id →

- `ownerReviewId` 都是 `"act2-gear"`（同一组件线索）；
- `instance` 分别是 `react-key: 0…15`（**可区分**）；
- `jsxAnchor.start/end` 与 `sourceSha256` **完全相同**（同一 `<rect>` 定义）；
- `instanceRisk="reorder"`（数组重排后 key 语义变化）。

> 若错误地让祖先 id 当实例身份，16 个齿会塌缩为同一条——这正是 D4 要禁止的。

### 4.4 Markdown 输出（D5）

精确锚点的 note 必须让 Agent 直接可行动，`feedback.md` 增两行（确定性、保持幂等）：

```md
- JSX 定义：`src/Act2.tsx:31:9-31:46`（sha256 `ab12…`）
- 实例：react-key `7`（所属组件 `act2-gear`；重排风险：数组重排后 key 语义可能变化）
```

- 容器锚点 note **不渲染**这两行（保持旧输出不变，F14）。
- 顺序固定、无时间戳，确保同一输入渲染字节相同。

---

## 5. 阶段划分

| 阶段 | 内容 | 门槛 |
|---|---|---|
| **P1 manifest** | `@babel/parser` 只读扫描、路径归一、`jsx-manifest.json` 写入 bundleDir、integrity 摘要、`GET /api/jsx-manifest`、`isCompleteBundle` 纳入 | manifest 键为项目相对路径；篡改/缺失即降级 |
| **P2 运行期绑定** | jsxDEV shim + alias + `collectAttrs` 扩展 | 点选后 `attributes['data-vibe-src']` 指向正确 `<rect>` |
| **P3 精度字段与提交** | `types.ts`/`validate.ts` 增 `jsxAnchor`、`jsx-anchor.ts` 组装、随 Note 一次提交、精度徽标 | 两齿可区分；落盘重载保持；旧数据可读 |
| **P4 复核与 md** | `classifyJsxAnchor`、stale/unresolved 提示、md 两行输出 | 改副本源码后提示复核，原标注不变 |
| **P5 加固** | 路径归一单测、缓存失效、异常降级、E2E 补齐 | 全套验收 |

> 依赖顺序：P1 独立可测（纯 Node + 纯函数）；P2 依赖 P1 的路径规则；P3 依赖 P2；P4 依赖 P3。

---

## 6. 验收映射（用户点名的六项 + 路径/缓存）

| # | 验收 | 观察面 | 断言 |
|---|---|---|---|
| A1 | 真实齿轮**两个不同齿**都精确指向**同一个 `<rect>`** | `feedback.json` | 两条 `fingerprint.jsxAnchor` 的 `file/start/end/sourceSha256` 全部相等；`tagName==='rect'` |
| A2 | 两齿**实例有区别** | 同上 | `instance.kind==='react-key'` 且 `value` 不同；`ownerReviewId` 均为 `act2-gear`；`instanceRisk==='reorder'`；`bbox`/`cssPath` 不同 |
| A3 | 反馈**落盘后重载**仍精确 | 页面 reload + 文件 | reload 后两条仍为 `precise-jsx`，字段逐项不变 |
| A4 | **被审源码 sha256 不变** | 磁盘 | 一轮标注前后，项目 `src/**` 全部文件 sha256 一致（复用 R7-SEC-04 手法） |
| A5 | **旧标注可读** | 旧 `feedback.json` 夹具 | 旧 note 正常加载，精度 `container-anchor`，无 4xx/5xx、无崩溃 |
| A6 | **改测试副本后提示复核** | UI + 文件 | 修改副本 `Act2.tsx` 中该 `<rect>` 原始切片 → reload → `precise-jsx-stale` + 「需复核」；`feedback.json` 中原值**未被改写** |
| B1 | **项目相对路径** | manifest | 所有 `definitions[*].file` 不以 `/` 开头、不含 `node_modules/`、不含 `..` |
| B2 | **打包/缓存兼容** | 缓存目录 | 改任一非入口源码 → 缓存键变化 → 重新打包且 manifest 重建；未改 → 命中缓存且 manifest 仍在 |
| B3 | **manifest 不可信时降级** | 篡改/删除 manifest | 精度降为 `container-anchor` 或 `unresolved`，审阅功能不中断 |

补充（沿用现有测试设施）：
- 单测：路径归一（正/反斜杠、盘符大小写、尾斜杠、项目外、node_modules）、`classifyJsxAnchor` 四态、`jsxAnchor` 校验往返、md 两行输出幂等。
- 集成：`GET /api/jsx-manifest` 只读与 Host 校验；带/不带 `jsxAnchor` 的 POST；旧文件读回。
- E2E：`test/e2e/pick.test.ts` 新增两齿用例（需在 `examples/review-animation` 或 e2e 夹具中加一个 map 生成的齿组）。

---

## 7. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| alias 劫持 `react/jsx-dev-runtime` 与 Remotion 自身 patch 冲突 | shim 收不到 source | shim 透传第 5 参数；Remotion 的 proxy 只包装、不改 argArray（F3 已证）；用 `@vibe/real-jsx-dev-runtime$` 绝对路径导入真实模块，避免自引用 |
| 路径归一与 Remotion 不一致 | manifest 键对不上，全部 `unresolved` | 复用 `getSourceFileName` 同一规则并单测；键格式集中一处生成 |
| 忘记把 `jsxAnchor` 加进校验器 | 读回被静默丢弃（F13） | P3 门槛含「往返单测」：写入→读回→字段相等 |
| 祖先 `data-review-id` 被误当实例身份 | 16 齿塌缩成一条（F15） | D4 已定：祖先只进 `ownerReviewId`；A2 用例直接断言 |
| manifest 陈旧/被改 | 指向错误源码 | integrity 双摘要校验；失败降级不报错（B3） |
| 大项目 manifest 过大 | 首次加载慢 | 按文件分片或懒加载；v1 先整包（本地服务，量级可接受） |
| AST 扫描耗时 | 冷启动变慢 | 与打包并行；结果随 bundle 缓存复用 |
| 注入 `data-*` 改变 DOM | 极少数依赖属性枚举的项目代码受影响 | 仅注入宿主元素且项目内；`data-vibe-` 前缀不易冲突 |
| 原始切片 hash 受格式化影响 | 改格式即报 stale | **这是有意的**：指纹按原始字节，保证「源码真的变了才提示」；误报方向是「多提示复核」，可接受 |

---

## 8. 裁定结果（D1–D7）

| # | 裁定 | 实施门槛 |
|---|---|---|
| **D1** | **通过**：构建期**只读 AST** + 运行期 `jsxDEV` 属性注入（已验证绑定：F1/F3/F7/F8）。不改写源码再编译。 | shim 只注入宿主元素与项目内相对路径；第 5 参数透传；不改变渲染结果。 |
| **D2** | **不采用独立 sidecar**。精度写入 `fingerprint.jsxAnchor`（可选），随原 `feedback.json` **一次原子提交**；`feedback.md` 是派生视图；**唯一 sidecar 是构建缓存 manifest**。 | 无 `<review>/jsx-anchors.json`；无额外写端点；单次 rename 提交。 |
| **D3** | **采用 `fingerprint.jsxAnchor`**，同步更新 `src/shared/types.ts` 与 `src/shared/validate.ts`。 | 往返单测：写→读→字段相等；旧数据缺省合法。 |
| **D4** | 实例身份顺序：**元素自身 `data-review-id` > React key > cssPath**。**祖先共享 `data-review-id` 仅作所属组件线索（`ownerReviewId`），不得盖过实际实例 key 或 cssPath**，并标注重排风险。 | A2 用例：两齿 `ownerReviewId` 相同、`instance` 不同、`instanceRisk==='reorder'`。 |
| **D5** | `feedback.md` **必须**为 Agent 输出：精确范围（file + 起止行列 + 指纹）、实例（kind/value + 所属组件 + 重排风险）、意见原文。 | md 幂等；容器锚点不渲染这两行。 |
| **D6** | 按现有锁文件版本**直接声明**解析器：`package.json` 显式加 `@babel/parser`（与 lock 中 7.24.1 一致）。 | `npm ci` 后可解析；无版本漂移。 |
| **D7** | 精度不可用时**保持容器级或无定位**：manifest 缺失/不可信/生产构建无 source → `container-anchor` 或 `unresolved`，**不报错、不阻塞**。 | B3 用例；审阅主流程零影响。 |

**必须保留的两条硬约束**：
1. **原始切片字节指纹**：`sourceSha256` 对元素源码原文切片计算，不做空白规范化。
2. **可信 manifest 校验**：`integrity.definitionsSha256` + `integrity.sourceSetSha256`，不符即不使用（§3.6）。

---

## 9. 交付边界

本文件仅为实施计划：未改产品代码、测试或被审项目，未运行测试。实施按 §5 阶段推进，以 §6 验收与 §8 裁定门槛为准。

---

## 10. 实施记录（2026-12-01，已落地）

> 本节记录**实际实现**与 §3–§4 计划的差异。计划中「独立 sidecar `jsx-anchors.json`」的方案
> 已被用户裁决取代：**改为向后兼容的可选 `fingerprint.jsxAnchor`，与标注同一次 JSON 原子提交**。
> 不再有需要双写的持久化 sidecar。

### 10.1 最终数据契约

存储（`feedback.json` 内的 `fingerprint`，**可选字段**，旧 note 无此键）：

```ts
type JsxAnchor = {
  definitionId: string;   // "<项目相对 file>:<1-based line>:<1-based column>"，等于 manifest 键
  file: string;           // 项目相对，正斜杠
  tagName: string;
  start: {line: number; column: number};
  end: {line: number; column: number};
  sourceSha256: string;   // 原始源码切片字节（不折叠空白）
  instance: {kind: 'data-review-id' | 'react-key' | 'css-path'; value: string} | null;
  instanceRisk: 'none' | 'reorder';
  precision: 'element' | 'container';
};
```

提交（`POST /api/feedback` 的 `NoteInput`，**不进入 Note**）：

```ts
jsxAnchorInput?: {definitionId: string; instance?: JsxAnchorInstance | null} | null;
```

服务端用**可信 manifest** 解析 `definitionId`，文件/范围/哈希一律取自 manifest；
客户端声称的任何值都不采信。解析失败 → `jsxAnchor: null`（降级为容器锚点）。

### 10.2 与计划的差异

| 项 | 计划 | 实际 |
|---|---|---|
| 持久化 | 独立 sidecar `jsx-anchors.json`（需双写） | **`fingerprint.jsxAnchor` 可选字段**，同一次 JSON 原子提交 |
| 读写往返 | `validateNote` 丢弃未知字段，故不能进 Note | 扩展 `validateElementFingerprint` / `validateJsxAnchor`，三态保真（缺失/显式 null/对象） |
| Markdown | P4 可选加行 | **已实现**：从 JSON 派生 `- JSX 定义：file:line:col · 范围 · tag · 实例` |
| 构建目录 | manifest 放 bundleDir | 同（`<bundleDir>/jsx-manifest.json`），并纳入 `isCompleteBundle` 完整性判定 |
| 实例优先级 | data-review-id > key > cssPath | 同，但**只看元素自身**的 `data-review-id`：祖先容器 ID 不能盖过能区分的 React key |

### 10.3 关键实现事实（已实测）

1. **必须覆盖 Remotion 的 alias 键**：Remotion 的 `resolve.alias` 已有无 `$` 的
   `react/jsx-dev-runtime` 键；只加 `react/jsx-dev-runtime$` **不生效**（webpack 先命中无 `$` 的精确键）。
   实现里覆盖无 `$` 的键。
2. **shim 必须导出可被改写的 `default` 对象**：Remotion 的
   `setup-sequence-stack-traces.js` 会 `require('react/jsx-dev-runtime')` 并改写
   `default.jsxDEV`，为 Sequence 等注入 `_remotionInternalStack`。命名导出在调用时
   转发到该对象，二者叠加。实测 `data-vibe-src` 与 `_remotionInternalStack` 同时存在。
3. **必须强制 automatic JSX runtime**：被审项目可能没有 `tsconfig.json`，或其中 `jsx`
   不是 `react-jsx`。不强制时 esbuild 退回 `React.createElement`，收不到第 5 个 source
   参数，精确标注必然失效。实现里给 esbuild-loader 显式传 `tsconfigRaw`
   （`jsx: react-jsx`）。
4. **AST 位置与 shim 位置完全一致**：`@babel/parser` 的 `loc.start`（0-based 列 +1）
   与 esbuild `jsxDEV` 的 `{lineNumber, columnNumber}` 逐位相同，manifest 键可直接对撞。
5. **同帧两个齿**：共用 `data-vibe-src`（同一 `<rect>` 定义），`data-vibe-key` 不同
   （`react-key=0` / `react-key=4`），bbox 不同 → 定义相同、实例可区分、风险 `reorder`。

### 10.4 验收对应

| # | 结果 |
|---|---|
| A1 两齿同定义 | ✅ `definitionId` 相同 `src/Act2.tsx:31:9` |
| A2 两齿可区分 | ✅ `react-key=0` vs `react-key=4`，bbox 不同 |
| A3 落盘重载 | ✅ 指纹与精度徽标重载后保持 |
| A4 源码不变 | ✅ `examples/review-animation/src/**` mtime/内容未改 |
| A5 旧标注 | ✅ 无字段 → 正常加载、无 JSX 行、写回不加 `null` 键 |
| A6 改源码提示复核 | ✅ 哈希不一致 → 「源码已变 / ⚠ 需复核」，原值不改写 |
| B1 项目相对路径 | ✅ 49 个定义全部 `src/...`，无绝对/`..`/`node_modules` |
| B2 缓存兼容 | ✅ 未改命中缓存；改非入口源码 → 重建且 manifest 重算 |

### 10.5 构建限制（需告知用户）

- 精确标注**依赖 dev 构建**（`jsxDev: true`）。生产构建无 source 参数 → 不注入，
  自动降级为容器锚点（manifest 仍生成）。
- 项目源码里的自定义组件（大写开头）不注入；只注入宿主元素（小写标签）。
- 注入只发生在项目内路径；`node_modules` 与项目外一律跳过。
- 若项目自定义了 `react/jsx-dev-runtime` 别名指向别处，可能与本 shim 冲突
  （当前实现直接覆盖该键）。
