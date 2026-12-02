# 任意画幅与左侧导航实现设计（R9-ASPECT / R10-NAV，v0.3.0）

> 状态：**已冻结（v0.3.0 步骤 1 系统设计 + 指挥官裁决完成，2026-12-02）**。U1–U13 全部裁决见 §10.1。
> 依据：[README](../README.md)、[AGENTS](../AGENTS.md)、[需求规格 §8](REQUIREMENTS.md#8-v1-范围r8与-v030-范围扩展)、[发布流程](release-process.md)、[项目开发台账](work-log.md)、[架构](architecture.md)、[测试设计](ui-nav-and-aspect-test-design.md)、[既有实现设计](feedback-ledger-design.md)、[设计问题](OPEN-QUESTIONS.md)。
> 未定项集中在 §10，等待阶段 1 指挥官裁决；本文给出的「暂定口径」在裁决前不得被当作冻结契约。

---

## 0. 摘要

1. **画幅门禁整体移除，只保留「尺寸合法性」一道防线。** `isSupportedAspect`（`src/ui/App.tsx:89`）不再参与可选性判定；唯一拦截条件是 `width`/`height` 为有限数且 `> 0`。非法尺寸的合成仍然列出，但置灰并标注原因，不可选、不可点选、不参与默认挑选。
2. **默认合成挑选下沉为共享纯函数**，前端（`App.tsx`）与服务端（`src/server/index.ts`、`src/server/compositions.ts`）共用同一实现：先剔除非法尺寸，再优先非 `Scene-` 开头，`-16x9` 后缀仅作同优先级内的次序提示，不再作为过滤条件。
3. **点选精度按舞台缩放比校正。** 文本词间隙容差从「未缩放的 `0.35em` 屏幕像素」改为「`0.35 × 渲染字号 × 舞台缩放比`」，使容差在任何画幅、任何窗口尺寸下保持同一视觉宽度。
4. **左侧导航复用 Remotion 运行时目录，不新增底层解析。** 数据来自 `Internals.CompositionManager` 的 `compositions` 与 `folders`，以及已有的 `meta.timelines[compositionId].acts / shots`。服务端 API、`feedback.json`、`feedback.md` 全部不变。
5. **导航是纯展示层新增，不改动既有 DOM 契约。** `[data-testid=composition-select]`、`.timeline__track`、`.timeline__shot`、`.timeline__mark`、`.topbar__readout`、`[data-testid=notes-panel]` 等 v0.2.0 断言点全部保留原语义，新增元素一律使用新 `data-testid`，不与旧选择器重叠。
6. **底部时间轴采用「新增双轨 + 保留原拖拽轨」而不是把旧镜头色带改成可点击块。** 旧色带是自由跳帧的拖拽面，改成按钮会让 5 个既有 E2E 的 `gotoFrame` 辅助失去逐帧收敛能力（详见 §4.7 与 §10-U1）。
7. **`label?: string` 是纯显示字段。** 只进入 `timeline.json` 与 UI，不写入 `Note`、不改变 `feedback.md` 分组与排序、不影响锚点判定；旧文件零迁移。
8. **「仅看当前镜头」是叠加过滤。** 与视图 Tab、「只看需复核」取交集；当前帧不在任何镜头内（含无时间轴）时勾选框禁用且不生效，用户偏好保留。

---

## 1. 已核实事实

| # | 事实 | 核对位置 |
| --- | --- | --- |
| F1 | 前端画幅门禁用 `\|w/h − 16/9\| < 0.01` 判定，非 16:9 选项 `disabled` 并追加文案「（v1 仅支持 16:9）」 | `src/ui/App.tsx:88-92`、`src/ui/App.tsx:330-338` |
| F2 | 默认合成在 UI 内按「16:9 池 → `-16x9` → 非 `Scene-` → 第一个」挑选 | `src/ui/App.tsx:94-103` |
| F3 | 服务端另有两份默认挑选实现，只按 id 模式挑选、不判画幅 | `src/server/index.ts:847-854`、`src/server/compositions.ts:27-34` |
| F4 | 服务端 `parseCompositions` 只校验 `typeof === 'number'`，`0`、负数、`NaN`、`Infinity` 都能通过 | `src/server/index.ts:820-845` |
| F5 | 收割合成时对缺失尺寸兜底成 `1920×1080`，掩盖了「尺寸未解析」 | `src/ui/App.tsx:52-57` |
| F6 | `.stage` 只有 `flex:1; min-height:0`，没有 `min-width:0` 与 `overflow:hidden`；`.panel` 是 `width:360px; flex:none` | `src/ui/styles.css:168-192`、`src/ui/styles.css:334-347` |
| F7 | 文本命中容差 `pad = 0.35 × getComputedStyle(el).fontSize`，与 `Range.getClientRects()` 的**屏幕**坐标直接比较 | `src/ui/fingerprint.ts:232-246` |
| F8 | 实测（`test/fixtures/e2e`，1920 逻辑宽 1280）：舞台缩放 0.806 时 48px 字形的屏幕高约 54px，`pad` 仍是未缩放的 16.8 屏幕像素 | 本轮浏览器实测（视口 1440×900 / 1000×700 / 1900×1100，缩放 0.806 / 0.722 / 1.166） |
| F9 | 选中框直接按 `target.width × scaleX` 绘制，2px 级元素在屏幕上不足 1px | `src/ui/Stage.tsx:175-196` |
| F10 | `CompositionManagerContext` 提供 `compositions: AnyComposition[]` 与 `folders: TFolder[]`；`TFolder = {name, parent, order, stack}`；合成带 `folderName`、`parentFolderName`、`order` | `node_modules/remotion/dist/cjs/CompositionManagerContext.d.ts:37`、`node_modules/remotion/dist/cjs/Folder.d.ts:2-7`、`node_modules/remotion/dist/cjs/CompositionManager.d.ts:9-26` |
| F11 | 收割只保留 `folderName`，丢弃 `parentFolderName` 与 `folders` | `src/ui/App.tsx:44-62` |
| F12 | `Timeline` 桶已含 `shots[{shotId,start,durationInFrames,actId}]` 与 `acts[{actId,start,durationInFrames}]`，校验按 `start` 升序、允许空隙、`actId` 可为 `null` | `src/shared/frame-anchor.ts:13-32`、`src/shared/validate.ts:942-976`、`src/shared/validate.ts:1055-1183` |
| F13 | 校验器只重建已知字段，`label` 等未声明字段会被丢弃 | `src/shared/validate.ts:1064-1094`、`src/shared/validate.ts:1114-1180` |
| F14 | 时间轴绑定失败（`invalid`）或无桶（`none`）时 `timelines[id]` 为 `null`，UI 用 `TimelineBanner` 提示 | `src/server/index.ts:775-781`、`src/ui/App.tsx:488-516` |
| F15 | 意见面板过滤是「Tab → 只看需复核」的串联 `filter`，纯前端派生 | `src/ui/NotesPanel.tsx:127-134` |
| F16 | 意见刻度的 `pointerdown` 已 `stopPropagation`，点击只选中意见并跳原帧 | `src/ui/Timeline.tsx:142-161`、`src/ui/App.tsx:258-269` |
| F17 | 5 个 E2E 的 `gotoFrame` 依赖「点 `[data-testid=timeline-track]` 任意比例 + 方向键收敛」 | `test/e2e/example-review.test.ts:74-110`、`test/e2e/ledger.test.ts:62-75`、`test/e2e/jsx-anchor.test.ts:78-93`、`test/e2e/example-act2-edges.test.ts:64-84`、`test/e2e/timeline.test.ts:44-56` |
| F18 | `R8-SCOPE-01` 断言 `Portrait-3x4` 的 option 为 `disabled` 且文案含「仅支持 16:9」 | `test/e2e/render.test.ts:31-44` |
| F19 | Remotion 在渲染 `<Composition>` 时对宽高做 `validateDimension`：非 number、`NaN`、非有限、**非整数**、`<= 0` 均抛 `TypeError`，位置在 `useResolvedVideoConfig` 内 | `node_modules/remotion/dist/cjs/validation/validate-dimensions.js:5-20`、`node_modules/remotion/dist/cjs/ResolveCompositionConfig.js:60-68` |
| F20 | 该异常在渲染期抛出，**没有错误边界时整棵 React 树卸载**，`[data-testid=composition-select]` 永不出现（实测：项目含 `0×0` 或 `1920.5` 宽合成时页面只剩空白，控制台两条 error） | 本轮浏览器实测（临时工程声明 `0×0`、`-1`、`1920.5` 三种尺寸，均白屏） |
| F21 | 错误边界**必须**放在 `CompositionManagerProvider` 之内、`Root` 之外，与 `Harvester` 同级：实测该位置下边界捕获后 `compositions` 仍为 2 项（含非法项），合法合成照常渲染；若包在 Provider 之外，`Harvester` 拿到 0 项。React 仍会把被捕获的异常打到 `console.error`，边界**不能**消除它 | 本轮浏览器实测（三种包法逐一对照） |
| F22 | 工作台当前没有任何错误边界 | `grep -rn "componentDidCatch\|getDerivedStateFromError\|ErrorBoundary" src` 无结果 |

**推论**

- 由 F1 + F18：解除门禁必然使 `R8-SCOPE-01` 失效。该用例的**口径**在阶段 1 指挥官裁决后由阶段 2 红测改写为「非 16:9 可选且可渲染」，属于需求变更导致的口径演进，不是放宽断言（§3.7）。
- 由 F2 + F3：三份默认挑选实现必须收敛成一份，否则「默认合成」在两个入口给出不同答案。
- 由 F4 + F5：非法尺寸在两端都存在「静默放行」路径，必须同时收口；只改前端会让 `PUT /api/compositions` 继续接受 `NaN`。
- 由 F7 + F8：容差当前是**屏幕像素**常量，缩放比越低，等效 em 越大（0.806 时约 0.44em，1.166 时约 0.30em），与 R9-ASPECT-03 要求的「按缩放比校正」直接冲突。
- 由 F10 + F11：目录树所需数据已在运行时上下文里，只需扩展收割结构，不需要新解析器、不需要服务端改动。
- 由 F17：把旧镜头色带改成可点击按钮会改变 `[data-testid=timeline-track]` 上任意位置的点击语义，破坏 5 个既有 E2E 的辅助函数（§4.7）。
- 由 F19 + F20 + F22：**「只在前端置灰非法尺寸」不足以满足 R9-ASPECT-02。** 只要被审工程声明了 `0×0`（或 `NaN`、非整数）合成，Remotion 就在渲染期抛错，工作台整体白屏——用户连合法合成也审不了。因此必须在 `Root` 外围加错误边界（位置见 §3.1.1），把「某个合成非法」降级成「该合成不可选、其余照常」，而不是整页失败。这是本文对任务书里「前端置灰 + 后端拦截」两段式方案的必要补充，列为 §10-U13 供裁决。
- 由 F21：边界的**唯一**正确位置是 `CompositionManagerProvider` 之内、`Root` 之外，与 `Harvester` 同级。包在 Provider 之外会让 Provider 一起卸载、`Harvester` 拿不到任何合成；包在 `Root` 之内则被审工程的非法声明仍会崩掉 `Root` 自身。实测该位置下 `compositions` 仍为 2 项、合法合成照常渲染。

---

## 2. 术语（唯一口径）

| 术语 | 定义 |
| --- | --- |
| **合法尺寸** | `Number.isFinite(width) && Number.isFinite(height) && Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0` |
| **非法尺寸** | 非合法尺寸；包括缺失（`undefined`）、`NaN`、`Infinity`、非整数（`1920.5`）、`0`、负数 |
| **主合成** | id 不以 `Scene-` 开头的合成；仅用于默认挑选的优先级，不是硬过滤 |
| **画幅徽章** | 由宽高推导的紧凑比例标签，如 `16:9`、`3:4`；近似结果允许 `≈` 语义，但精确宽高另有展示位 |
| **幕** | `timeline.json` 的 `acts[]` 条目，区间 `[start, start + durationInFrames)` |
| **镜头** | `timeline.json` 的 `shots[]` 条目，区间 `[start, start + durationInFrames)`；`actId` 可为 `null`（未分幕） |
| **镜头外** | 当前帧不落在任何镜头区间内（允许的时间轴空隙，或该合成无表） |
| **当前镜头 / 当前幕** | 由当前帧与当前合成时间轴**纯函数推导**，不落盘、不缓存 |
| **合成级意见** | `frameAnchor.shotId === compositionId` 的哨兵锚（无表或落在空隙时创建） |

---

## 3. R9-ASPECT 设计

### 3.1 尺寸合法性：唯一防线

**新增共享纯函数**（实现阶段新建 `src/shared/composition.ts`）：

```ts
export function isValidCompositionSize(width: unknown, height: unknown): boolean
export type SizeVerdict = {
  ok: true;
} | {
  ok: false;
  reason: 'missing' | 'not-finite' | 'not-integer' | 'non-positive';
};
export function sizeVerdict(width: unknown, height: unknown): SizeVerdict
```

| 输入 | 结果 |
| --- | --- |
| `1920, 1080` | `ok` |
| `720, 960` | `ok` |
| `2560, 1080` | `ok` |
| `1920.5, 1080` | `{ok:false, reason:'not-integer'}`（Remotion 要求整数，F19） |
| `undefined, undefined` | `{ok:false, reason:'missing'}` |
| `NaN, 1080` / `Infinity, 1080` | `{ok:false, reason:'not-finite'}` |
| `0, 1080` / `-1, 1080` | `{ok:false, reason:'non-positive'}` |
| `'1920', 1080`（字符串） | `{ok:false, reason:'missing'}`（不做隐式转换） |

**为什么必须包含「非整数」**：任务书只提到 `<= 0` 与非有限数，但 Remotion 的 `validateDimension` 会先拒绝非整数（F19），实测 `1920.5` 同样白屏（F20）。若 `sizeVerdict` 放行非整数，前端就会把它当合法画幅去渲染并崩溃。判定顺序按 Remotion 的报错顺序对齐：`missing → not-finite → not-integer → non-positive`，保证错误文案与真实失败原因一致。

**选项状态（可单测的展示判定）**

同一模块提供纯函数，`<select>` 的 `<option>` 与导航目录项共用，避免两处各写一份禁用逻辑：

```ts
export type CompositionOptionState = {
  disabled: boolean;
  reason: 'missing' | 'not-finite' | 'not-integer' | 'non-positive' | null;
  suffix: string;   // disabled 时为 '（尺寸非法：缺失）' 等；合法时为 ''
};
export function compositionOptionState(comp: {width: unknown; height: unknown}): CompositionOptionState;
```

**前端边界**

1. 收割（`useHarvest`）不再把缺失尺寸兜底成 `1920×1080`。宽高按原值保留为 `number | undefined`，并为每个合成计算 `size: SizeVerdict`。
2. 非法尺寸合成：
   - 仍出现在 `<select>` 与左侧目录树中；
   - `<option disabled>` 且文案追加 `（尺寸非法：<原因>）`，原因文案为 `缺失` / `非有限数` / `非整数` / `必须为正`；
   - 不可被选中（`onChange` 里再次校验，防止程序化 `selectOption` 绕过）；
   - 不参与默认挑选；
   - 若当前合成因任何原因变为非法，`Stage` 显示占位错误块而非渲染 `Player`。
3. `picking` 只在 `size.ok` 时为真：`picking={picking && composition.size.ok}`，`btn-pick` 的 `disabled` 用同一判定。
4. `Stage` 的测量 effect 增加前置守卫：`size` 非法或容器宽高为 `0` 时不计算 `scale`，`box` 保持 `{w:0,h:0}`，直接渲染「该合成尺寸非法」占位。

**服务端边界**

1. `parseCompositions` 对每一项执行 `sizeVerdict`；任一非法 → 整批 `400`，错误体沿用现有形状：
   ```json
   {"error":"合成尺寸非法：<id>（必须为正的整数有限数）"}
   ```
   选择「整批拒绝」而不是「静默丢弃」，是为了让「客户端过滤 + 服务端拒绝」形成双向防线：合法客户端永远不会触发，绕过客户端的调用方立刻看到明确失败。
2. 前端在 `PUT /api/compositions` 前**过滤掉非法尺寸合成**（不发非法项），因此正常路径不会 400。过滤只影响注册载荷，不影响 `<select>` 与目录树的展示（本地仍列出并置灰）。
3. `GET /api/meta` 的 `compositions` 保持回显已注册项；`defaultCompositionId` 用 §3.3 的共享函数计算。

**为什么不改成「逐项丢弃 + warning」**：那会让「注册成功但少了一个合成」变成静默差异，UI 与 meta 不一致且无提示；`timeline.json` 的 `unknown-composition` 警告也会跟着误导。整批拒绝的错误可定位、可断言。

### 3.1.1 渲染期崩溃防护（错误边界）

**问题**：Remotion 在渲染 `<Composition>` 时就校验宽高（F19），非法值直接抛 `TypeError`。当前工作台没有错误边界（F22），因此**一个非法合成会让整页白屏**，合法合成也审不了（F20）。仅靠「置灰不可选」不能阻止这次渲染——`Composition` 是在 `Root` 里声明的，无论是否选中都会挂载。

**方案**：在 `src/ui/App.tsx` 的 `useHarvest` 中新增 `RootBoundary`，把它插在 `CompositionManagerProvider` 与 `Root` 之间：

```tsx
const host = React.useMemo(
  () =>
    React.createElement(
      Internals.CompositionManagerProvider as React.FC<any>,
      {
        onlyRenderComposition: null,
        currentCompositionMetadata: null,
        initialCompositions: [],
        initialCanvasContent: null,
      },
      React.createElement(RootBoundary, null, React.createElement(Root, {})),   // ← 新增一层
      React.createElement(Harvester, {}),
    ),
  [Root],
);
```

```ts
type RootBoundaryState = {error: string | null};
class RootBoundary extends React.Component<{children: React.ReactNode}, RootBoundaryState> {
  state: RootBoundaryState = {error: null};
  static getDerivedStateFromError(err: unknown): RootBoundaryState {
    return {error: err instanceof Error ? err.message : String(err)};
  }
  render(): React.ReactNode {
    if (this.state.error) return null;   // 只吞掉被审工程的子树
    return this.props.children;
  }
}
```

| 项 | 规则 |
| --- | --- |
| 位置 | `CompositionManagerProvider` **之内**、`Root` **之外**，与 `Harvester` 同级。这是唯一可用位置（F21）：包在 Provider 外会让 Provider 一起卸载、`Harvester` 得到 0 个合成；包在 `Root` 内则非法声明仍会崩掉 `Root` 自身 |
| 捕获后行为 | `Root` 子树返回 `null`；`CompositionManager` 中已注册的合成仍可读（含非法项，尺寸为声明原值），工作台照常展示合成列表（F21） |
| 记录 | 捕获时**不**主动打印任何日志（React 自身已输出 `console.error`，见下文「控制台行为」）；把消息放进 `harvestError` state，供顶栏显示一条 `banner--error`：「被审工程有合成声明非法，已跳过其渲染：`<消息>`」 |
| 重试 | 切换合成或刷新页面即可恢复；不做自动重试（会形成错误循环） |
| 与 §3.1 的关系 | `sizeVerdict` 让合法合成**不进入**这次崩溃路径；错误边界是兜底，覆盖「声明合法但 `calculateMetadata` 返回非法值」等运行时情况 |
| 未覆盖 | 若 `Root` 之外（如 `Player` 内部）因非法尺寸抛错，仍会崩溃——但此时该合成已被 `sizeVerdict` 判为非法，`Stage` 不会渲染 `Player`（§3.1 前端边界第 4 条） |

**对既有测试的影响**：正常情况下边界永不触发（夹具尺寸全部合法），`e.errors` 保持为空；新增用例 A-E13 专门构造非法合成，断言「页面不白屏、合法合成可用、有一条可见的警告 banner」。

**控制台行为（实测结论，必须写进测试口径）**：React 在错误边界捕获后仍会向 `console.error` 输出被捕获的异常记录（F21），边界**无法**消除它。因此：

- 既有 E2E 的「`e.errors` 为空」断言只对**尺寸全部合法**的夹具成立，本设计不改变该断言。
- 含非法尺寸合成的独立夹具（`aspect-invalid`，A-E13…A-E15）必须**豁免**该断言，改为断言「`e.errors` 中出现的 error 全部来自被审工程的 `validateDimension`，且页面其余部分可用」。这不算放宽口径：错误来源是**被审工程的声明**，不是工作台的缺陷；工作台的契约是「不因此白屏」。
- 边界自身**不额外**打印任何 `console.error`；若需要提示，只渲染 `render-error-banner`（`role="status"`，不是 error 级）。

**残余风险**：若裁决认为「控制台出现任何 error 都不可接受」，则唯一出路是在 CLI 启动阶段扫描合成声明并拒绝整个工程（范围扩大到 `bin` 与打包期），见 §10-U13。


### 3.2 解除门禁的 UI 变更清单

| 位置 | 现状 | 目标 |
| --- | --- | --- |
| `src/ui/App.tsx` `isSupportedAspect` | 16:9 比例判定 | 删除该函数与全部调用点，替换为 `sizeVerdict`（仅判合法性） |
| `<select>` 的 `option` | `disabled={!ok}` + 「（v1 仅支持 16:9）」 | `disabled={!size.ok}` + 「（尺寸非法：…）」；合法即恒可选 |
| `onChange` | 非法画幅直接 `return` | 非法尺寸直接 `return`；合法画幅一律接受 |
| `Stage picking` | `picking && supported` | `picking && composition.size.ok` |
| `btn-pick` | `disabled={!supported}` | `disabled={!composition.size.ok}`，`title` 在禁用时说明原因 |
| `TimelineBanner` | 与画幅无关 | 不变 |

**不同画幅按 `compositionId` 隔离**：`notesApi` 已按 `composition.id` 过滤（`NotesPanel` 内 `compositionNotes`），`frame`/`playing` 在切换合成时重置为 `0`/`false`（`App.tsx:320-328`），无需新增隔离逻辑。设计要求把「切合成即重置」写进测试契约（§测试设计 A-06），因为它是「不同画幅互不串扰」的唯一机制。

### 3.3 默认合成挑选：单一实现

**共享纯函数**（`src/shared/composition.ts`）：

```ts
export function pickDefaultComposition(list: readonly CompositionInfo[]): CompositionInfo | null
```

**算法（有序，短路径优先）**

1. `pool = list.filter((c) => isValidCompositionSize(c.width, c.height))`；`pool` 为空 → `null`。
2. `primary = pool.filter((c) => !/^Scene-/.test(c.id))`；`primary` 为空 → 用 `pool`。
3. 在候选集合内：优先返回第一个 `/-16x9$/` 匹配项（**次序提示，不是过滤条件**）。
4. 否则返回候选集合第一项（保持 `CompositionManager` 的声明顺序）。

| 场景 | 结果 | 说明 |
| --- | --- | --- |
| `[Scene-A, Main]` | `Main` | 非 `Scene-` 优先 |
| `[Scene-A-16x9, Scene-B]` | `Scene-A-16x9` | 全是 `Scene-` → 回退全池，再按后缀提示 |
| `[Hero-9x16, Hero-16x9]` | `Hero-16x9` | 同为非 `Scene-`，后缀提示生效 |
| `[Hero-9x16, Hero-1x1]` | `Hero-9x16` | 无后缀匹配 → 声明顺序第一项 |
| `[{0×1080}, Main]` | `Main` | 非法尺寸先剔除 |
| 全部非法 | `null` | UI 停留在「正在选择合成…」并提示无可用合成 |

**收敛点**：`src/server/index.ts` 的 `pickDefault`、`src/server/compositions.ts` 的 `pickDefaultComposition`、`src/ui/App.tsx` 的 `pickDefault` 全部删除，改为从 `src/shared/composition.ts` 导入。`src/server/compositions.ts` 的导出名保留（`pickDefaultComposition`）以免影响潜在调用方，实现改为转发。

**与 v0.2.0 行为的差异**：`-16x9` 从「第一优先级过滤」降为「同优先级内的次序提示」。示例工程只有一个合成、`test/fixtures/e2e` 首个匹配仍是 `Rich-16x9`，因此既有断言（`MAIN = Rich-16x9`）不变。

### 3.4 布局与溢出防护

```css
.main {
  min-width: 0;          /* 新增：允许 flex 子项收缩，不被内容撑开 */
  min-height: 0;
  padding: 16px;
  display: flex;
}

.stage {
  flex: 1 1 auto;
  min-width: 0;          /* 新增：超宽画幅不把右侧面板挤出视口 */
  min-height: 0;
  overflow: hidden;      /* 新增：舞台阴影/内容不越界滚动 */
  display: flex;
  align-items: center;
  justify-content: center;
}
```

- `.stage__frame` 仍由 `Stage` 计算 `width/height`（等比缩放），不加 `max-width`，避免二次约束与 `ResizeObserver` 抖动。
- `.panel` 保持 `width:360px; flex:none`：它是固定宽度列，`min-width:0` 只加在可收缩的舞台列上。
- 左侧导航接入后，`.main` 的列结构见 §4.2；同样遵守「只有舞台列可收缩」。
- 验收判据：视口 1000×700 下切到 2560×1080 合成，`[data-testid=notes-panel]` 的 `boundingBox().x + width <= 视口宽`，且 `document.scrollingElement.scrollWidth <= clientWidth`。

### 3.5 文本词间隙容差：按舞台缩放比校正

**现状问题**：`pad` 与 `Range.getClientRects()` 的屏幕坐标直接比较，而 `fontSize` 取自未缩放的 `getComputedStyle`（F7、F8）。等效容差随缩放比漂移：缩放 0.806 时约 `0.44em`，缩放 1.166 时约 `0.30em`。

**目标实现**：

```ts
export function wordGapPadPx(fontSizePx: number, scale: number): number {
  if (!Number.isFinite(fontSizePx) || fontSizePx <= 0) return 0;
  if (!Number.isFinite(scale) || scale <= 0) return 0;
  return WORD_GAP_EM * fontSizePx * scale;
}
```

- `scale` 取自 `PickContext.stageRect.width / PickContext.comp.width`（两者都已在上下文里）。
- 调用点（`findNearText`）改为 `const pad = wordGapPadPx(fontSize, ctx.stageRect.width / ctx.comp.width)`；`findNearText` 因此需要接收 `ctx`（或直接接收 `scale`），签名调整见 §5.3。
- `WORD_GAP_EM = 0.35` 保持不变，但语义从「屏幕像素 = 0.35 × 逻辑字号」变为「屏幕像素 = 0.35 × 渲染字号」。
- 极端保护：`scale <= 0` 或非有限 → `pad = 0`（宁可不命中词间隙，也不误命中远处文字）；`pad` 不再设上限，因为它已与渲染尺寸同阶。
- 横向缩放与纵向缩放一致（`Stage` 始终等比），因此只取 `width` 一个轴，不做双轴校正。

**不采用的方案**：用 `rect.height` 反推 em。行高受 `line-height` 与字体度量影响（实测 48px 字形 rect 高 54px），反推会引入字体相关误差。

**既有用例影响**：`R3-PICK-12`（`AT.titleGap`，合成坐标 390,110）点击点落在 `V1` 字形的屏幕矩形内部（实测 309–351），减少容差后仍直接命中，不受影响。新增用例覆盖「高缩放下远处文字不被误命中」。

### 3.6 极小元素选中框可读性

| 规则 | 内容 |
| --- | --- |
| 最小可见尺寸 | 渲染框宽高各不小于 `8` CSS px |
| 锚点 | 以真实包围盒**中心**为锚向四周扩展，保持视觉居中，不改变元素真实位置语义 |
| 落盘值 | **不变**：`fingerprint.bbox` 仍是合成坐标下的真实包围盒（`rectToCompositionBox` 结果），扩展只作用于覆盖层 |
| 视觉区分 | 被扩展过的框加 `data-min-clamped="true"` 与 `outline: 1px dashed var(--gold)`，提示「框大于实际元素」 |
| 命中判定 | **不变**：仍由 `pickAt` 决定，框大小不参与命中 |

实现位置：`Stage.tsx` 的 `overlay()` 计算 `w = Math.max(target.width * scaleX, 8)`、`h = Math.max(target.height * scaleY, 8)`，`left = origin.x - rect.left - (w - target.width * scaleX) / 2`，`top` 同理。`hover` 与 `selected` 两个覆盖层共用同一函数。

### 3.7 兼容与 `R8-SCOPE-01` 口径演进

| 项 | 处理 |
| --- | --- |
| `R8-SCOPE-01`（`test/e2e/render.test.ts:31-44`） | 该用例断言的是「v1 只支持 16:9」这一**已被 R9 废止**的范围约束。阶段 1 裁决后，阶段 2 红测将它改写为 `R9-ASPECT-01`：`Portrait-3x4` 选项 `disabled === false`、文案不含「仅支持 16:9」；并新增「选中后舞台比例 ≈ 3:4、可点选、意见落盘 `compositionId === 'Portrait-3x4'`」。**这是需求口径变更，不是放宽断言**；改写必须在阶段 2 与红测同时落位，且旧断言不得以「跳过」形式保留。 |
| `R2-COMP-01` | 不变：仍断言 3 个 option、value 集合一致。 |
| `test/README.md` §4.3 行「合成列表、非 16:9 置灰、播放…」 | 随实现改为「合成列表、任意画幅可选与渲染、播放…」。 |
| `doc/TEST-DESIGN.md` R8-SCOPE-01 行 | 标注「已被 R9-ASPECT-01 取代」，保留历史行不删除。 |
| `doc/OPEN-QUESTIONS.md` Q6 | 追加「v0.3.0 起解除，见 R9-ASPECT-01」，不改写原裁决记录。 |
| `feedback.json` / `feedback.md` | 零迁移：画幅不进入任何落盘字段，`compositionId` 已足以隔离。 |

---

## 4. R10-NAV 设计

### 4.1 数据来源与收割扩展

**原则**：不新增底层解析、不改服务端 API。所有导航数据在浏览器侧从两处已有来源组装。

**来源 A：运行时目录（新增收割字段）**

```ts
// App.tsx 内部类型，不进入 shared/types（服务端不需要）
type FolderInfo = {name: string; parent: string | null; order: number | null};
type HarvestedComposition = CompositionInfo & {
  parentFolderName: string | null;
  order: number | null;
};
type Harvest = {
  components: Record<string, React.FC>;
  compositions: HarvestedComposition[];
  folders: FolderInfo[];
};
```

- `Harvester` 从 `Internals.CompositionManager` 同时读取 `compositions` 与 `folders`；`compositions` 的 `folderName`、`parentFolderName` 原样保留。`order` 也一并读出，但本版恒为 `null`，不参与排序（§4.3 第 4 条）。
- `PUT /api/compositions` 仍只发送 `CompositionInfo` 的既有字段（`id/width/height/fps/durationInFrames/folderName/defaultProps`），新增字段留在本地，**线协议不变**。
- `folderName` 已存在但 `parentFolderName` 此前被丢弃（F11），补齐后即可还原多级路径。

**来源 B：时间轴（已有）**

- `meta.timelines[compositionId]`：`{version, fps, shots, acts}`；`null` 表示无桶或绑定失败（F14）。
- `meta.timelineSource[compositionId]`：`'file' | 'none' | 'invalid'`；`invalid` 时 `timelines` 同样为 `null`，但 UI 需要区分「无表」与「表无效」的提示文案（复用 `TimelineBanner` 已有逻辑）。

**派生纯函数模块**（新建 `src/shared/timeline-nav.ts`，无 DOM 依赖，可单测）：

```ts
export type ActView = {actId: number; start: number; durationInFrames: number; label: string; isFallbackLabel: boolean};
export type ShotView = {shotId: string; start: number; durationInFrames: number; actId: number | null; label: string; isFallbackLabel: boolean};
export function actLabel(act: Act): string;                 // label?.trim() || `第 ${actId} 幕`
export function shotLabel(shot: Shot): string;               // label?.trim() || shotId
export function shotAtFrame(table: Timeline | null, frame: number): Shot | null;
export function actAtFrame(table: Timeline | null, frame: number): Act | null;
export function actOfShot(table: Timeline | null, shot: Shot | null): Act | null;
export function prevActTarget(table: Timeline | null, frame: number): number | null;
export function nextActTarget(table: Timeline | null, frame: number): number | null;
export function prevShotTarget(table: Timeline | null, frame: number): number | null;
export function nextShotTarget(table: Timeline | null, frame: number): number | null;
export function groupShotsByAct(table: Timeline): Array<{act: Act | null; shots: Shot[]}>;
```

- `groupShotsByAct` 输出顺序：按 `acts` 的 `start` 升序逐幕分组；`actId === null` 的镜头汇总为**末尾**一个 `act: null` 组（仅当非空时输出）。`acts` 中没有任何镜头的幕**仍然输出**（空幕可点击跳转，符合「任意幕块可点」）。
- 上述函数全部复用 `src/shared/frame-anchor.ts` 的 `findShotAtFrame` / `findAct`，不重复实现区间判定。

### 4.2 布局与折叠状态机

**三列布局**（`.main` 由 flex 改为「左侧导航 + 舞台 + 意见面板」）：

```text
.main { display: flex; min-width: 0; padding: 16px; gap: 16px; }
.nav       { width: 240px; flex: 0 0 240px; }        /* 折叠时 display: none */
.stage     { flex: 1 1 auto; min-width: 0; }
.panel     { width: 360px; flex: none; }             /* 去掉 margin-left:16px，改用 gap */
```

- 顶栏高度、`.app` 的 `grid-template-rows: 44px 1fr auto` 不变；导航在 `.main` 内部，不占顶栏行。
- 折叠状态：`navCollapsed: boolean`，默认 `false`（展开）。折叠 = 从布局移除（`display:none`），不做 40px 图标轨道——理由：需求只要求「一键折叠/展开」，图标轨道会与顶栏按钮语义重复，且窄窗口下 40px 仍占宽。
- 顶栏按钮 `[data-testid=nav-toggle]`：`aria-expanded={!navCollapsed}`、`aria-controls="nav"`、`title` 在两种状态下分别为「收起导航（⌘/Ctrl+B 可选，见 §10-U9）」与「展开导航」。
- 折叠不改变 `compositionId`、`frame`、`playing`、草稿、选中意见；不触发 `PUT /api/compositions`。

**双 Tab 状态机**

```ts
type NavTab = 'compositions' | 'outline';
const [navTab, setNavTab] = useState<NavTab>('compositions');
```

| 事件 | 结果 |
| --- | --- |
| 点击 Tab | 切换 `navTab`；两个 Tab 的滚动位置与展开状态各自独立保留（组件内 state，不持久化到 `localStorage`） |
| 切换合成 | 两个 Tab 的搜索词清空；目录树保留展开状态；大纲的当前高亮按新合成重算 |
| 切换合成且新合成无时间轴 | 大纲 Tab 显示降级提示；**不自动切回**目录 Tab（避免打断用户） |
| 折叠导航 | `navTab` 与搜索词保留；展开后恢复原样 |
| 页面重载 | 回到默认：`navCollapsed=false`、`navTab='compositions'`、无搜索词（§10-U2 备选：`sessionStorage` 持久化） |

### 4.3 「合成目录」Tab

**结构**

```text
[nav 搜索框]
[Folder 树 / 合成列表]        ← 可滚动区，flex:1
[当前合成参数摘要]             ← 固定在底部
```

**目录树构建**

1. 节点键：`folderKey = parent ? parent + '\u0000' + name : '\u0000' + name`。用 `parent + name` 而不是仅 `name`，因为 Remotion 允许不同父级下同名 `<Folder>`（F10 的 `TFolder.parent` 已提供父名）。
2. 根级：`parent === null` 的 folder + `folderName === null` 的合成。
3. 子级：合成的 `folderName === folder.name && parentFolderName === folder.parent`；folder 的 `parent === 上级 folder.name`。
4. 排序：同级内**先 folder、后合成**（Remotion Studio 的目录约定）；两类各自按名称 `localeCompare`（`zh-Hans-CN`，`numeric: true`）。排序必须**稳定**（同名时保持声明顺序）。**本版 `order` 恒为 `null`**：`<Folder>` 与 `<Composition>` 注册时都硬编码 `order: null`（`node_modules/remotion/dist/cjs/Folder.js:34`、`node_modules/remotion/dist/cjs/Composition.js:86`），因此不读取 `order`，也不为它预留排序分支。
5. 兜底：合成声明的 `folderName` 在 `folders` 中找不到对应 folder（`calculateMetadata` 或运行时顺序问题）→ 视为根级，并在该项上加 `data-orphan-folder="true"`，不报错。
6. 空 folder 仍显示（可展开，内容为「空」）。

**搜索过滤**

- 匹配对象：合成 `id`（大小写不敏感子串）。不匹配 folder 名——避免「搜 folder 名得到一堆无关合成」。
- 命中合成时，其**全部祖先 folder 强制可见且展开**；未命中的合成隐藏；不含任何命中合成的 folder 隐藏。
- 搜索词非空时，用户手动折叠的状态被覆盖为「展开」；清空搜索后恢复用户此前的手动展开状态（用独立 state 保存手动状态）。
- 输入 `data-testid="nav-search"`，`aria-label="搜索合成"`，`type="search"`；空结果时显示「无匹配合成」（`data-testid="nav-empty"`）。

**合成项**

```html
<button data-testid="nav-composition" data-composition-id="Hero-16x9" data-active="true|false">
  <span class="nav__name">Hero-16x9</span>
  <span class="nav__badge" data-testid="nav-aspect-badge">16:9</span>
</button>
```

- 点击 = 与 `<select>` 的 `onChange` **完全同一处理函数**（重置 `frame=0`、`playing=false`、草稿与选中意见清空），避免两条切换路径行为漂移。
- 非法尺寸合成：`disabled`、`data-invalid-size="true"`、`title` 说明原因、徽章显示 `—`。
- 当前合成：`data-active="true"`、`aria-current="true"`、左侧 2px 金色竖条。

**画幅徽章算法**（`src/shared/composition.ts` 的 `aspectBadge(width, height)`）

```ts
const KNOWN = [
  {w: 16, h: 9}, {w: 9, h: 16}, {w: 4, h: 3}, {w: 3, h: 4},
  {w: 1, h: 1}, {w: 21, h: 9}, {w: 2, h: 1}, {w: 5, h: 4}, {w: 4, h: 5},
];
```

1. 非法尺寸 → `'—'`。
2. 宽高均为整数时取 `g = gcd(w, h)`，`a = w/g`、`b = h/g`；若 `a <= 40 && b <= 40` → `a:b`（覆盖 1920×1080→`16:9`、720×960→`3:4`、1080×1920→`9:16`、1000×1000→`1:1`、1440×1080→`4:3`）。
3. 否则取 `r = w/h`，在 `KNOWN` 中选相对误差最小者；若 `|k − r| / r <= 0.02` → 输出该已知比例（2560×1080 约分得 64:27，两项超 40；比值 2.370，最近 21:9 = 2.333，误差 1.56% → `21:9`）。
4. 否则输出 `${r.toFixed(2)}:1`（如 1601×1000 约分后两项仍超 40，比值 1.601 与所有已知比例相差均 >2% → `1.60:1`）。

**近似说明**：徽章是紧凑标签，允许近似；精确宽高在底部摘要与顶栏面包屑中始终以 `宽×高` 展示，避免用户把 `21:9` 误当成精确值。

**底部摘要**（`data-testid="nav-summary"`）

```text
1920×1080 · 16:9 · 30fps · 13.0s（390f）
```

- 时长 `durationInFrames / fps`，保留 1 位小数；`fps <= 0` 时省略时长段。
- 非法尺寸合成被选中时（仅可能出现在程序化选择）摘要显示 `尺寸非法`，不显示比例与时长。

### 4.4 「分幕 / 分镜」Tab

**结构**

```text
[nav 搜索框（与目录 Tab 共用组件，独立状态）]
[幕 → 镜头 树]
[无时间轴降级提示 / 空态]
```

**渲染规则**

| 情形 | 渲染 |
| --- | --- |
| `timelines[id] === null` 且 `timelineSource[id] === 'none'` | 提示「该合成无 timeline.json：只能按帧审阅」（`data-testid="outline-empty"`），下方仅列出合成级意见计数（若有） |
| `timelineSource[id] === 'invalid'` | 提示「该合成时间轴无效」，并显示 `meta.timelineErrors[id]` 前 3 条；不渲染幕/镜树 |
| 有表且 `acts.length === 0` 且全部 `shot.actId === null` | 渲染单个「未分幕」组，列出全部镜头 |
| 有表且有幕 | 逐幕渲染（含无镜头的空幕），末尾附「未分幕」组（`actId === null` 的镜头，仅当非空） |

**节点契约**

```html
<button data-testid="outline-act" data-act-id="1" data-current="true|false">
  <span class="outline__label">第 1 幕</span>
  <span class="outline__range">0–89</span>
  <span class="outline__count" data-testid="outline-count">2/5</span>
</button>
<button data-testid="outline-shot" data-shot-id="A1" data-act-id="1" data-current="false">
  <span class="outline__label">A1</span>
  <span class="outline__range">0–89</span>
  <span class="outline__count" data-testid="outline-count">1/3</span>
</button>
```

- 帧范围展示为闭区间 `start–(start + durationInFrames − 1)`。
- 角标格式 `未处理/全部`（`open` 数 / 全部数）；两者都为 0 时不渲染角标元素。
- 点击任意幕或镜头 → `seekTo(start)`（沿用 `App.seekTo`，会暂停播放）。点击已高亮项同样执行（幂等，用户可用来「回到本幕开头」）。
- 折叠：幕节点可折叠其镜头子项（`aria-expanded`），当前幕**始终展开**（播放中自动展开会打断用户，因此只在「当前幕变化」时展开一次，用户随后手动折叠不再自动展开——§10-U4 备选：强制保持展开）。
- 关键词搜索：匹配 `label` 与 `shotId`/`actId` 文本（大小写不敏感）；命中镜头时其父幕可见且展开；命中幕时其全部镜头可见。
- 实时高亮：`data-current` 由当前 `frame` 派生（`shotAtFrame` / `actAtFrame`），播放时随帧更新。高亮元素 `scrollIntoView({block:'nearest'})`，但**仅在用户未手动滚动时**（用「最近一次手动滚动时间戳」节流，避免播放时页面被抢滚动——§10-U5 备选：完全不做自动滚动）。

**意见计数口径**

- 镜头角标：`note.compositionId === composition.id` 且 `note.frameAnchor.shotId === shot.shotId` 的意见；`open` 计入未处理。
- 幕角标：该幕下全部镜头的计数之和，**加上**「合成级意见中，帧落在该幕区间内」的意见（按 `absoluteFrame` 判定区间，与 `acts` 的 `[start, start+duration)` 比较）。
- 合成级意见若帧不落在任何幕 → 归入末尾的「未归属」计数行（`data-testid="outline-unassigned"`，仅在有此类意见时渲染）。
- 计数按**落盘锚点**而非读时派生：时间轴改动后计数不跳变，与 `feedback.json` 可对账（§10-U5）。

### 4.5 顶栏：面包屑与画幅徽章

**保留**（v0.2.0 断言依赖，不得改动结构与文案格式）：

- `[data-testid=composition-select]` 的 `<select>`，option 文案格式 `{id} · {w}×{h} · {n}f`（`example-review.test.ts` 断言 `/1920×1080/`、`/390f/`）。
- `.topbar__readout` 内含 `[data-testid=frame-readout]`、`/ {duration}`、`.timecode`、`{fps}fps`（`render.test.ts` 断言 `/30fps/`、`/\/ 300/`）。

**新增**（插在品牌区与选择器之间，或选择器之后，二选一由实现定，但 DOM 顺序不影响断言）：

```html
<div class="topbar__breadcrumb" data-testid="breadcrumb">
  <span data-testid="breadcrumb-composition">Hero-16x9</span>
  <span class="topbar__badge" data-testid="breadcrumb-aspect">16:9</span>
  <span class="dim" data-testid="breadcrumb-size">1920×1080</span>
  <span class="topbar__sep">/</span>
  <span data-testid="breadcrumb-act">第 1 幕</span>
  <span class="topbar__sep">/</span>
  <span data-testid="breadcrumb-shot">A1</span>
</div>
```

| 当前帧状态 | `breadcrumb-act` | `breadcrumb-shot` |
| --- | --- | --- |
| 有表，落在镜头且该镜头有 `actId` | `第 N 幕`（或 `label`） | `shotId`（或 `label`） |
| 有表，落在镜头但 `actId === null` | `未分幕` | `shotId` |
| 有表，落在幕内但不在任何镜头 | `第 N 幕` | `镜头外` |
| 有表，不在任何幕与镜头（空隙） | `—` | `镜头外` |
| 无表 / 表无效 | `无时间轴` | `—` |

- 面包屑是纯展示，不可点击（避免与导航 Tab 的点击语义混淆）；文本 `title` 给出完整区间 `起–止 帧`。
- `topbar__badge` 复用 §4.3 的 `aspectBadge`，与导航徽章同源。

### 4.6 播控：上一幕/下一幕、上一镜/下一镜

**按钮**（加在 `[data-testid=transport]` 内、帧导航按钮与点选按钮之间）：

```html
<button data-testid="btn-prev-act"  title="上一幕">⏮幕</button>
<button data-testid="btn-next-act"  title="下一幕">幕⏭</button>
<button data-testid="btn-prev-shot" title="上一镜">⏮镜</button>
<button data-testid="btn-next-shot" title="下一镜">镜⏭</button>
```

- 文案必须包含「幕」/「镜」字，便于文本断言；图标字符不参与断言。
- 点击一律走 `seekTo(target)`：暂停播放 + 设帧。不改变 `picking` 状态。

**边界规则（唯一口径，逐帧可测）**

设 `acts` 按 `start` 升序，`i = actAtFrame(table, frame) 的索引`（不在任何幕时为 `-1`）。

| 操作 | 规则 | `null`（禁用）条件 |
| --- | --- | --- |
| `prevActTarget` | `i >= 0 && frame > acts[i].start` → `acts[i].start`；否则 → `start` 小于当前帧的**最后一个**幕的 `start` | 不存在这样的幕 |
| `nextActTarget` | `i >= 0` → `acts[i+1]?.start`；`i === -1` → `start` 大于当前帧的**第一个**幕的 `start` | 不存在这样的幕 |
| `prevShotTarget` | 镜头同构规则，作用在 `shots` 数组上 | 不存在这样的镜头 |
| `nextShotTarget` | 同上 | 同上 |
| 无表 / 表无效 | 四个按钮全部 `disabled`，`title="该合成无可用时间轴"` | — |

**边界表**

| 场景 | frame | 上一幕 | 下一幕 |
| --- | --- | --- | --- |
| 首帧 | 0（A1 起点） | 禁用 | 90（A2 起点） |
| 幕内 | 45 | 0（回本幕首） | 90 |
| 幕首 | 90（A2 起点） | 0（A1 起点） | 禁用（最后一幕） |
| 末帧 | 389 | 90（回本幕首） | 禁用 |
| 幕间空隙 | 95（acts `[0,90)`、`[100,200)`） | 0 | 100 |

- 与既有「第一帧 / 最后一帧 / 上一帧 / 下一帧」按钮互不影响；不新增键盘快捷键（§10-U9）。

### 4.7 底部双轨可点击时间轴

**结构**（`Timeline.tsx`）

```text
.timeline
  .timeline__stack                 ← position: relative，播放头跨轨
    .timeline__actrow              ← 新增，仅 table 存在时渲染
      button.timeline__actblock × N   [data-testid=timeline-act]
    .timeline__shotrow             ← 新增，仅 table 存在时渲染
      button.timeline__shotblock × N  [data-testid=timeline-shot-block]
    .timeline__track               ← 既有拖拽/跳帧面，[data-testid=timeline-track] 保留
      .timeline__shots             ← 既有镜头色带（pointer-events:none，保持不可点）
      .timeline__fill
      button.timeline__mark × N    ← 既有意见刻度
    .timeline__head                ← 播放头，移到 stack 层，纵向跨三行
  .timeline__scale
```

**为什么旧色带不做成可点击块**

`[data-testid=timeline-track]` 是自由跳帧的拖拽面，5 个 E2E 的 `gotoFrame` 都靠「点任意比例 + 方向键收敛」（F17）。若把 `.timeline__shot` 变成按钮并接管点击，点 50% 会跳到镜头起点而不是对应帧，`timeline.test.ts` 的「点轨道跳帧 ±2 帧」直接失败，其余 4 个文件虽能靠方向键收敛但步数暴增、用例语义漂移。

因此 R10-NAV-05 的「双轨可点击」由**新增的分幕轨与分镜轨**承担，既有拖拽轨原样保留：三行同宽、同比例、同播放头，点击新增轨上的块 = 跳到起帧，点击/拖拽既有轨 = 自由定位。

**块契约**

| 元素 | 属性 | 行为 |
| --- | --- | --- |
| `.timeline__actblock` | `data-testid="timeline-act"`、`data-act-id`、`style="left:X%;width:Y%"`、`title="第 1 幕 · 0–89"` | `onPointerDown` `stopPropagation`；`onClick` → `seekTo(act.start)` |
| `.timeline__shotblock` | `data-testid="timeline-shot-block"`、`data-shot-id`、`data-act-id`、`style="left:X%;width:Y%"`、`title="A1 · 90f"` | 同上，`seekTo(shot.start)` |
| 既有 `.timeline__shot` | `title="A1 · 90f"`、`style` | **不变**（`example-review` / `ledger` 断言 title 与 left%） |

- 行高：幕轨 12px、镜轨 14px；块之间 1px 间隔由 `border-right` 表达，与既有色带一致。
- 块内文字：仅在宽度足够（`width >= 6%`）时显示 label，否则只显示颜色条（`title` 仍完整）。
- 无表：两行不渲染，`.timeline__stack` 只含既有轨，回退为单轨（R10-NAV-05 的降级要求）。
- 播放头：`left: pct%`、`top:0;bottom:0`，`pointer-events:none`，视觉上贯穿三行。
- 意见刻度仍只在既有轨内（`timeline.test.ts` 断言 `.timeline__mark` 数量与点击行为，位置不变）。
- 颜色：幕块用 `--gold-dim` 边框 + 半透明底；镜块沿用既有 4 色轮换（`--0..--3`），与下方色带同色系但更实。

### 4.8 `timeline.json` 可选显示名 `label`

**类型增补**（`src/shared/frame-anchor.ts`，全部可选）

```ts
export type Act = {
  actId: number;
  start: number;
  durationInFrames: number;
  label?: string;   // 新增
};
export type Shot = {
  shotId: string;
  start: number;
  durationInFrames: number;
  actId: number | null;
  label?: string;   // 新增
};
```

**校验规则**（`src/shared/validate.ts` 的 `parseActs` / `parseShots`）

| 输入 | 结果 |
| --- | --- |
| 字段缺失 | 合法，不写入 `value` 的 `label` |
| `label: "开场"` | 合法，原样保留 |
| `label: ""` / `"   "` | 非法：`label 必须是非空字符串` |
| `label` 长度 > 80 | 非法：`label 不能超过 80 个字符` |
| `label: 123` / `{}` / `null` | 非法：`label 必须是非空字符串` |

- 路径分别为 `acts[i].label`、`shots[i].label`；沿用现有 `ValidationIssue.path` 约定，V0 失败仍使整份文件致命（退出码 1）。
- 不做 trim 归一化写回：校验用 `trim().length > 0` 判断，存原值；UI 展示时 `label.trim()`，避免首尾空格造成视觉错位。
- 长度上限 80 是 UI 展示约束（导航宽 240px），不是数据语义约束；超长应被拒绝而非截断，避免「文件里写的是 A、界面显示的是 B」。
- **向后兼容**：旧 `timeline.json` 无 `label` → 校验通过、`value` 无该字段、UI 回退 `第 {actId} 幕` / `{shotId}`。`validateTimelineFile` 逐桶透传，无需额外改动。
- **不进入其他投影**：`feedback.md` 的分组标题仍为 `## {compositionId} · {shotId} · N 条`，排序仍按 `shots` 索引；`Note` 结构不变；`/api/meta` 原样透传含 `label` 的桶（新增可选字段对旧客户端无影响）。

**示例**

```json
{
  "version": 1,
  "compositions": {
    "ReviewDemo-16x9": {
      "version": 1,
      "fps": 30,
      "shots": [
        {"shotId": "A1", "start": 0, "durationInFrames": 90, "actId": 1, "label": "深海浮游"},
        {"shotId": "A2", "start": 90, "durationInFrames": 300, "actId": 2, "label": "机械剖面"}
      ],
      "acts": [
        {"actId": 1, "start": 0, "durationInFrames": 90, "label": "第一幕 · 信标"},
        {"actId": 2, "start": 90, "durationInFrames": 300, "label": "第二幕 · 齿轮"}
      ]
    }
  }
}
```

### 4.9 意见面板「仅看当前镜头」

**新增 prop**

```ts
type Props = {
  // …既有…
  currentShotId: string | null;   // 由 App 用 shotAtFrame(table, frame)?.shotId 计算
};
```

**交互契约**

| 项 | 规则 |
| --- | --- |
| 控件 | `<input type="checkbox" data-testid="note-only-shot">`，标签「仅看当前镜头」，位于既有 `note-tabs` 行、紧邻「只看需复核」 |
| 可用性 | `currentShotId === null` → `disabled`，`title="当前帧不在任何镜头内"`（无表时 `title="该合成无时间轴"`） |
| 叠加关系 | `visibleNotes = compositionNotes.filter(tab 匹配 && (!onlyNeedsReview || needsReview) && (!onlyShot || matchesShot))`，即与 Tab、只看需复核**取交集**，顺序不影响结果 |
| 匹配口径 | `anchorOf(note).derived.shotId === currentShotId`（用读时派生值，时间轴改动后与「当前镜头」同源）；合成级意见（`shotId === compositionId`）**不匹配**任何镜头，过滤时隐藏 |
| 无当前镜头时 | 勾选框禁用；即使此前勾选，也**不生效**（等价 `false`）；勾选状态保留，回到镜头内自动恢复生效 |
| 空结果 | `visibleNotes.length === 0` 时文案改为「当前镜头暂无意见」（`data-testid="notes-empty"`），仅当过滤生效时使用；否则保持「暂无意见」 |
| 切换合成 | 重置为未勾选（与 Tab 重置口径一致，避免跨合成误过滤） |
| 计数标题 | 面板标题的 `{visibleNotes.length}` 反映过滤后数量（既有行为，不额外说明） |

**为什么用派生锚点而不是落盘 `shotId`**：镜头改名或时间轴调整后，落盘 `shotId` 可能已不存在；派生值才能与「当前镜头」对齐。副作用是历史失效意见在过滤下不可见——由 Tab 的「历史」视图与清空过滤兜底（§10-U3 备选：改为落盘值匹配）。

---

## 5. 数据契约增补与实现落点

### 5.1 新增共享模块

| 文件 | 内容 | 依赖 |
| --- | --- | --- |
| `src/shared/composition.ts`（新建） | `isValidCompositionSize`、`sizeVerdict`、`pickDefaultComposition`、`aspectBadge`、`formatCompositionSummary` | 仅 `types.ts` |
| `src/shared/timeline-nav.ts`（新建） | §4.1 全部派生函数、`actLabel`/`shotLabel`、`groupShotsByAct` | `frame-anchor.ts` |

### 5.2 类型变更

| 类型 | 变更 | 兼容性 |
| --- | --- | --- |
| `Act` / `Shot` | 新增可选 `label?: string` | 旧文件/旧调用零迁移；`Timeline` 结构其余不变 |
| `CompositionInfo` | **不变** | 目录树所需 `parentFolderName`/`order` 留在 UI 内部类型，不进入线协议 |
| `MetaResponse` | **不变** | `timelines` 桶内可能多出可选 `label`，对旧客户端是未知字段（透传即可） |

### 5.3 既有函数签名调整

| 位置 | 调整 | 理由 |
| --- | --- | --- |
| `src/ui/fingerprint.ts` `findNearText` | 增加 `ctx`（或 `scale: number`）参数，用 `wordGapPadPx` 计算 `pad` | §3.5 |
| `src/ui/fingerprint.ts` | 导出 `wordGapPadPx(fontSizePx, scale)` 供单测 | 纯函数，便于 `node --test` 断言 |
| `src/ui/Stage.tsx` `overlay` | 增加最小尺寸钳制与 `data-min-clamped` | §3.6 |
| `src/ui/App.tsx` `useHarvest` | `Harvest` 增 `folders`；合成增 `parentFolderName`/`order`；不再兜底尺寸 | §3.1、§4.1 |
| `src/ui/App.tsx` | 删除 `isSupportedAspect` 与本地 `pickDefault` | §3.2、§3.3 |
| `src/ui/App.tsx` | 新增 `navCollapsed`、`navTab` 状态与导航渲染；计算 `currentShotId`、面包屑、跳幕/跳镜目标 | §4 |
| `src/ui/NotesPanel.tsx` | 新增 `currentShotId` prop 与勾选框 | §4.9 |
| `src/ui/Timeline.tsx` | 新增双轨行、块按钮、跨轨播放头 | §4.7 |
| `src/server/index.ts` `parseCompositions` | 增加 `sizeVerdict` 校验与 400 | §3.1 |
| `src/server/index.ts` / `src/server/compositions.ts` | 删除本地 `pickDefault`，改用共享函数 | §3.3 |

### 5.4 错误码与文案

| 场景 | HTTP | 文案（可断言片段） |
| --- | --- | --- |
| `PUT /api/compositions` 含非法尺寸 | `400` | `合成尺寸非法：<id>（必须为正的整数有限数）` |
| 非法尺寸 option | — | `（尺寸非法：缺失 / 非有限数 / 非整数 / 必须为正）` |
| 渲染期崩溃兜底 banner | — | `被审工程有合成声明非法，已跳过其渲染：<消息>` |
| 无时间轴（导航大纲） | — | `该合成无 timeline.json：只能按帧审阅` |
| 时间轴无效（导航大纲） | — | `该合成时间轴无效` |
| 无时间轴（跳幕/跳镜按钮 `title`） | — | `该合成无可用时间轴` |
| 仅看当前镜头禁用 `title` | — | `当前帧不在任何镜头内` / `该合成无时间轴` |
| 仅看当前镜头空结果 | — | `当前镜头暂无意见` |
| 搜索无结果 | — | `无匹配合成` |

---

## 6. DOM 契约（实现与测试共用）

### 6.1 新增 `data-testid`

| testid | 元素 | 关键属性 | 用途 |
| --- | --- | --- | --- |
| `nav` | `<aside>` | `data-collapsed="true|false"` | 导航根 |
| `nav-toggle` | `<button>` | `aria-expanded`、`aria-controls="nav"` | 折叠/展开 |
| `nav-tab-compositions` | `<button>` | `aria-selected` | 切到合成目录 |
| `nav-tab-outline` | `<button>` | `aria-selected` | 切到分幕/分镜 |
| `nav-search` | `<input type=search>` | `aria-label="搜索合成"` / `"搜索幕与镜头"` | 搜索 |
| `nav-empty` | `<p>` | — | 搜索无结果 |
| `nav-folder` | `<li>` | `data-folder-path`、`data-expanded` | 目录树节点 |
| `nav-folder-toggle` | `<button>` | `aria-expanded` | 展开/折叠 folder |
| `nav-composition` | `<button>` | `data-composition-id`、`data-active`、`data-invalid-size` | 合成项 |
| `nav-aspect-badge` | `<span>` | — | 徽章文本 |
| `nav-summary` | `<div>` | — | 底部参数摘要 |
| `render-error-banner` | `<div>` | `role="status"` | 渲染期崩溃兜底提示（§3.1.1） |
| `outline-act` | `<button>` | `data-act-id`、`data-current`、`aria-expanded` | 幕节点 |
| `outline-shot` | `<button>` | `data-shot-id`、`data-act-id`、`data-current` | 镜头节点 |
| `outline-unassigned` | `<li>` | — | 未分幕组 / 未归属计数 |
| `outline-empty` | `<div>` | `data-reason="none|invalid"` | 降级提示 |
| `outline-count` | `<span>` | — | 文本 `未处理/全部` |
| `breadcrumb` | `<div>` | — | 顶栏面包屑容器 |
| `breadcrumb-composition` / `breadcrumb-aspect` / `breadcrumb-size` / `breadcrumb-act` / `breadcrumb-shot` | `<span>` | — | 面包屑分段 |
| `btn-prev-act` / `btn-next-act` / `btn-prev-shot` / `btn-next-shot` | `<button>` | `disabled`、`title` | 跳幕/跳镜 |
| `timeline-act` | `<button>` | `data-act-id`、`style` | 幕轨块 |
| `timeline-shot-block` | `<button>` | `data-shot-id`、`style` | 镜轨块 |
| `note-only-shot` | `<input type=checkbox>` | `disabled` | 镜头过滤 |
| `notes-empty` | `<p>` | — | 空结果文案 |
| `pick-selected` / `pick-hover` | `<div>` | `data-min-clamped` | 选中/悬停框（新增 testid，保留同名 class） |
| `timeline-banner` | 既有 | — | 不变 |

### 6.2 不得改动（v0.2.0 断言点）

| 选择器 | 断言来源 | 约束 |
| --- | --- | --- |
| `[data-testid=composition-select]` + `option` 文案 `{id} · {w}×{h} · {n}f` | `render.test.ts`、`example-review.test.ts`、`helpers.ts` 等待 | 结构、格式不变；仅 `disabled` 语义与追加文案变化 |
| `.topbar__readout` 含 `{fps}fps`、`/ {duration}` | `render.test.ts`、`example-review.test.ts` | 不变 |
| `[data-testid=frame-readout]` | 多个 E2E 的 `currentFrame()` | 不变 |
| `[data-testid=timeline-track]` | 5 个 E2E 的 `gotoFrame`、`timeline.test.ts` | 保持为可点/可拖的自由跳帧面，`role="slider"` 与 `aria-*` 不变 |
| `.timeline__shot` 的 `title` 与内联 `left/width` | `example-review.test.ts`、`ledger.test.ts` | 保持 `div`、`pointer-events:none`、title 格式 `{shotId} · {n}f` |
| `.timeline__mark` | `timeline.test.ts`、`resolution-draft.test.ts` | 数量、点击选中、不挪播放头 |
| `[data-testid=transport]` 文本 | `pick.test.ts`、`example-act2-edges.test.ts`（`.transport__hint`） | 新增按钮不得挤掉 `transport__hint` 的可读性；hint 元素位置与 class 不变 |
| `[data-testid=notes-panel]` 含「整帧」 | `render.test.ts`、`pick.test.ts` | 不变 |
| `[data-testid=note-item]` / `.note--active` / `note-tab-*` / `note-only-review` | `notes` / `ledger` / `resolution-*` / `timeline` | 不变 |
| `.pick-hover` / `.pick-selected` | `pick.test.ts` | class 名与几何语义不变（新增 `data-min-clamped` 不影响） |
| `[data-composition-width]` / `[data-composition-height]` | 所有 E2E 的 `stage()` / `at()` | 不变 |
| `[data-testid=hit-layer]` | `pick` / `ledger` / `render` / `resolution-draft` | 不变 |
| `[data-testid=timeline-banner]` | `anchor-helpers.ts` 的 `waitReady` | 文案与出现条件不变 |

---

## 7. 兼容矩阵

| 输入/场景 | 期望 | 机制 |
| --- | --- | --- |
| 旧 `feedback.json`（v0.2.0） | 字节不变、状态与锚点不变 | 不触碰落盘字段 |
| 旧 `timeline.json`（无 `label`） | 校验通过，UI 回退文案 | §4.8 |
| 新 `timeline.json`（有 `label`） | 旧版工作台读取：`label` 为未知字段，校验器丢弃但文件不改写 | 校验器只重建已知字段（F13）；读路径不写回 |
| 任意画幅合成的旧意见 | 按 `compositionId` 正常展示 | 既有过滤 |
| 无 `timeline.json` 的工程 | 导航降级、跳幕/跳镜禁用、时间轴单轨 | §4.4、§4.6、§4.7 |
| `timeline.json` 绑定失败 | 大纲提示无效、跳幕/跳镜禁用、`TimelineBanner` 照旧 | F14 |
| 非法尺寸合成 | 列出但置灰、不可选、不参与默认挑选、注册时被过滤 | §3.1 |
| 全部合成非法 | 无默认合成，UI 提示无可用合成 | §3.3 |
| 版本回退（旧版读新 `feedback.json`） | 无新增落盘字段，安全 | 本版不改 `Note` |

---

## 8. 写入路径与依赖顺序（供阶段 3 开发实现）

### 8.1 可写文件（实现阶段）

| 文件 | 变更 |
| --- | --- |
| `src/shared/composition.ts` | 新建 |
| `src/shared/timeline-nav.ts` | 新建 |
| `src/shared/frame-anchor.ts` | `Act`/`Shot` 增可选 `label` |
| `src/shared/validate.ts` | `parseActs`/`parseShots` 增 `label` 校验 |
| `src/ui/fingerprint.ts` | `wordGapPadPx` + `findNearText` 缩放校正 |
| `src/ui/Stage.tsx` | 最小选中框、非法尺寸占位 |
| `src/ui/App.tsx` | 收割扩展、去门禁、导航/面包屑/播控、共享默认挑选、`RootBoundary` 兜底 |
| `src/ui/NavPanel.tsx` | 新建（导航组件） |
| `src/ui/NotesPanel.tsx` | `currentShotId` 与勾选框 |
| `src/ui/Timeline.tsx` | 双轨 |
| `src/ui/styles.css` | `.nav*`、`.outline*`、`.timeline__actrow/__shotrow/__actblock/__shotblock`、`.stage` 收缩、面包屑 |
| `src/server/index.ts` | `parseCompositions` 尺寸校验、共享 `pickDefaultComposition` |
| `src/server/compositions.ts` | 转发共享实现 |
| `test/README.md`、`doc/TEST-DESIGN.md`、`doc/OPEN-QUESTIONS.md` Q6 | 口径同步 |

### 8.2 依赖顺序（先红后绿）

1. `src/shared/composition.ts` + `src/shared/timeline-nav.ts` + `label` 校验（纯函数，先落单测红）
2. `src/server/index.ts` 尺寸校验（集成红 → 绿）
3. `src/ui/fingerprint.ts` 缩放校正（单测红 → 绿；E2E 回归）
4. `src/ui/App.tsx` 去门禁 + 默认挑选（E2E 红 → 绿，含 `R8-SCOPE-01` 口径改写）
5. `src/ui/Stage.tsx` 最小框与非法占位
6. `src/ui/NavPanel.tsx` + 布局（目录 Tab → 大纲 Tab → 折叠）
7. 面包屑 + 播控跳幕/跳镜
8. `Timeline.tsx` 双轨
9. `NotesPanel.tsx` 镜头过滤
10. 文档口径同步与全量复验

---

## 9. 风险

| # | 风险 | 影响 | 缓解 |
| --- | --- | --- | --- |
| R1 | 旧镜头色带被误改成可点击块 | 5 个 E2E 辅助失效、自由跳帧语义丢失 | §4.7 明确保留；新增行独立 testid；保护用例断言「点轨道任意比例仍自由跳帧」 |
| R2 | 导航新增 DOM 改变 flex 布局 | 舞台尺寸变化 → 点选坐标偏移 | `at()` 用实际 `boundingBox` 计算，不硬编码；保护用例断言 resize 后点选不漂移（既有 R4-COORD-02） |
| R3 | `min-width:0` 只加在 `.stage` | 超宽画幅仍挤压面板 | 同时加在 `.main`，并断言 `scrollWidth <= clientWidth` |
| R4 | 词间隙容差收紧导致小缩放下词缝点不中 | 点选体验回退 | 容差与渲染字号同阶；新增用例覆盖「缩放到 0.7 时词缝仍命中标题、远离文字处不命中」 |
| R5 | `label` 校验过严导致旧文件被拒 | 启动失败 | 仅校验「存在则非空且 ≤80」；缺失完全合法 |
| R6 | 导航高亮 `scrollIntoView` 在播放时抢滚动 | 用户无法浏览其他段落 | §4.4 节流；§10-U5 备选「不做自动滚动」 |
| R7 | 默认挑选改为共享函数后服务端行为变化 | `api.test.ts` 的 `defaultCompositionId` 断言 | `test/fixtures/mini` 只有一个合成，结果不变 |
| R8 | 双轨增加时间轴总高度 | 舞台变矮 → 缩放比变化 → 点选坐标变化 | E2E 用实测 `stage()`；断言不依赖固定像素 |
| R9 | 合成级意见在镜头过滤下消失 | 用户以为意见丢失 | 勾选框 `title` 明示范围；空态文案；§10-U3 可改口径 |
| R10 | 被审工程声明非法尺寸合成 → Remotion 渲染期抛错 → 整页白屏 | 合法合成也无法审阅（实测已复现） | §3.1.1 `RootBoundary` + `sizeVerdict` 前置；A-E13 断言不白屏 |
| R11 | 错误边界包错位置，导致 `harvest` 为空 | 工作台停在「正在装载项目组件…」，所有合成消失 | §3.1.1 明确唯一位置（Provider 内、`Root` 外）；A-E13 断言 option 数 2 且合法合成可渲染 |

---

## 10. 待裁决未定项（阶段 1 指挥官裁决）

| # | 事项 | 暂定口径（本文） | 备选 | 影响 |
| --- | --- | --- | --- | --- |
| U1 | 镜头块可点击的实现位置 | 新增独立「分镜轨」行承载点击；旧色带保持不可点 | 把旧色带改成按钮，并同步改写 5 个 E2E 的 `gotoFrame` 与 `timeline.test.ts` 的跳帧断言 | 高：影响既有 515 项中的 6 个 E2E 文件 |
| U2 | 折叠状态与 Tab 是否跨刷新持久化 | 不持久化，重载回默认 | `sessionStorage` 保存 `navCollapsed`/`navTab` | 低 |
| U3 | 「仅看当前镜头」是否包含合成级意见 | 不包含（合成级意见隐藏） | 包含（视为「属于当前帧但不属于任何镜头」） | 中：影响过滤结果与用例期望 |
| U4 | 当前幕是否强制保持展开 | 仅在当前幕变化时展开一次，之后尊重用户折叠 | 播放时强制展开当前幕 | 低 |
| U5 | 大纲自动滚动策略 | 节流 `scrollIntoView`（用户 3s 内手动滚动过则不滚） | 完全不自动滚动 | 低 |
| U6 | 意见角标计数口径 | 按落盘锚点；合成级意见按帧落在幕区间计入 | 按读时派生锚点 | 中：影响时间轴改动后的计数稳定性 |
| U7 | 画幅徽章近似规则 | 先约分（两项 ≤40），再已知比例 2% 容差，最后 `x.xx:1` | 只用约分，非整数比直接 `x.xx:1` | 低 |
| U8 | 非法尺寸合成注册策略 | 客户端过滤不发 + 服务端整批 400 | 服务端逐项丢弃并返回 warning | 中：影响 `PUT /api/compositions` 契约 |
| U9 | 跳幕/跳镜键盘快捷键 | v0.3.0 不新增 | `[`/`]`（幕）、`,`/`.`（镜）；或 `⌘/Ctrl+B` 折叠导航 | 低 |
| U10 | 导航宽度 | 固定 240px | 可拖拽调宽并持久化 | 低 |
| U11 | `label` 长度上限 | 80 字符，超长拒绝 | 超长截断并保留原值 | 低 |
| U12 | 未分幕镜头的分组位置 | 末尾独立组 | 置顶 | 低 |
| U13 | 渲染期崩溃兜底方式 | `RootBoundary` 捕获 + 可见 banner；接受 React 自带的 `console.error`，含非法合成的独立夹具豁免「无 console error」断言 | 在 CLI 启动/打包期扫描合成声明，发现非法尺寸直接拒绝整个工程（需改 `bin`、打包期与集成层，范围扩大，但能保住「控制台零 error」） | 高：决定「非法尺寸工程能否打开」与既有「零 console error」口径是否要分叉 |

### 10.1 指挥官裁决（2026-12-02，已冻结）

经总指挥复核，**U1–U13 全部采纳本文暂定口径并冻结**，作为步骤 2（测试设计 + 红测开发）与步骤 3（开发设计 + 实现转绿）的唯一契约依据，补充统一一处文案细节：

- **U8 文案统一**：`PUT /api/compositions` 非法尺寸 400 错误文案统一以 §3.1 为准：`合成尺寸非法：<id>（必须为正的整数有限数）`（§5.4 同步对齐，不再省略「整数」二字）。
- **U1–U13 冻结摘要**：U1 新增双轨保旧拖拽轨；U2 不持久化折叠/Tab；U3 镜头过滤不含合成级意见；U4 仅切幕时展开一次；U5 3s 节流自动滚动；U6 角标按落盘锚点统计；U7 约分≤40 → 2%已知比 → `x.xx:1`；U8 客户端过滤 + 服务端整批 400；U9 不新增快捷键；U10 固定 240px；U11 `label` 上限 80 字符超长拒绝；U12 未分幕置底；U13 `RootBoundary`（Provider 内、`Root` 外）+ `render-error-banner`，非法尺寸独立夹具豁免 React 捕获日志的 `console.error` 断言，合法夹具保持零 error。

---

## 11. 验收清单（阶段 4 全量验证逐条核对）

1. `R9-ASPECT-01`：16:9 / 3:4 / 9:16 / 1:1 / 21:9 / 自定义尺寸均可切换、播放、点选、保存意见；切换后 `frame=0`、`playing=false`、草稿与选中意见清空。
2. `R9-ASPECT-02`：`0`/负数/`NaN`/`Infinity`/非整数/缺失尺寸在前端置灰不可选、不参与默认挑选；`PUT /api/compositions` 返回 400 且状态不变；被审工程声明非法尺寸合成时页面**不白屏**，合法合成仍可审阅，并显示兜底提示。
3. `R9-ASPECT-03`：`.main`/`.stage` 含 `min-width:0`，`.stage` 含 `overflow:hidden`；1000×700 下 21:9 合成不挤出右侧面板、无横向滚动；词间隙容差随缩放比线性变化（单测）且高缩放下不误命中远处文字（E2E）。
4. `R9-ASPECT-04`：三处默认挑选收敛为一个共享函数；无 `-16x9` 后缀时仍能选出非 `Scene-` 主合成；旧 `feedback.json`/`feedback.md` 字节不变。
5. `R10-NAV-01`：导航可折叠/展开，双 Tab 可切换，折叠不改变播放与选中状态。
6. `R10-NAV-02`：多级 `<Folder>` 树正确嵌套与排序；搜索只过滤合成并保留祖先；徽章覆盖 `16:9/3:4/9:16/1:1/21:9` 与回退；底部摘要含宽高、比例、fps、时长。
7. `R10-NAV-03`：大纲按幕分组（含空幕、未分幕组）；帧范围、意见角标、搜索、点击 `seekTo(start)`、播放实时高亮；无表/表无效分别降级。
8. `R10-NAV-04`：面包屑在 5 种帧状态下文案正确；四个跳转按钮的边界表（首帧/幕内/幕首/末帧/空隙）与禁用条件符合 §4.6。
9. `R10-NAV-05`：有表时幕轨与镜轨可点击跳起帧、播放头跨轨、拖拽与意见刻度保留；无表时回退单轨且不报错。
10. `R10-NAV-06`：`label` 可选、校验规则符合 §4.8、旧文件零迁移、缺省回退文案正确；「仅看当前镜头」与 Tab/只看需复核取交集、无当前镜头时禁用且不生效。
11. 全量：`npm run typecheck`、`npm run build`、`TMPDIR="$HOME/tmp" npm test` 均 0 失败 0 跳过；v0.2.0 的 515 项中除 `R8-SCOPE-01` 按 §3.7 口径改写外，其余全部保持通过。
