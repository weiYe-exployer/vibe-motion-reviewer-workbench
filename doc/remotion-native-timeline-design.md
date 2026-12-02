# 复用 Remotion 原生序列与播控能力实现设计（R11-REMOTION-NATIVE，v0.4.0）

> 状态：**已冻结（v0.4.0 步骤 1 系统设计 + 指挥官裁决完成，2026-12-02）**。U1–U10 全部裁决见 §14.1。
> 依据：[README](../README.md)、[AGENTS](../AGENTS.md)、[需求规格 §8.3](REQUIREMENTS.md#83-复用-remotion-原生序列与播控能力r11-remotion-nativev040-已确认待实现)、[发布流程](release-process.md)、[项目开发台账](work-log.md)、[架构](architecture.md)、[v0.3.0 导航设计](ui-nav-and-aspect-design.md)、[测试复现指南](../test/README.md)。
> 依赖版本锁定：`remotion@4.0.544`、`@remotion/player@4.0.544`（`package.json` 精确版本，无 `^`）。本文所有关于内部 API 的结论都标注了核对位置；`Internals` 级 API 不属于 Remotion 稳定公开契约，因此 §3.2 给出失效兜底。

---

## 0. 摘要

1. **序列来源改为 Remotion 运行时注册表，不再自建时间轴。** `<Player>` 内部维护一个 `TSequence` 注册表（`SequenceRegistryContext` → `registry_store`）。工作台通过 `@remotion/player` 暴露的 `PlayerInternals.TimelineSequenceObserverContext` 拿到**完整快照数组**，不需要引入 `@remotion/studio`，也不需要改被审工程一行源码。
2. **注册是"挂载即注册"，不是"全量静态目录"。** 实测：`<Sequence>` 的内容只在播放头落入其可见窗口（或 premount 窗口）时才挂载，未挂载的子序列**不会出现在注册表里**。因此"完整序列树"必须由**增量累积目录**得到：切换合成时做一次受控全帧扫描，之后用每次注册表快照持续合并。
3. **可见窗口由纯函数从 `TSequence` 字段推导，已对 8 组实测反例验证。** `duration` 是**父时钟长度**（= `durationInFrames / playbackRate`），`from` 在**父局部时钟**，`trimBefore` 只平移局部时钟、不移动窗口；窗口是父子窗口的交集。公式见 §3.5，实测样例见 §1 的 F9–F13。
4. **`frameAnchor` 零迁移。** 原生序列锚点写成 `shotId = "seq:" + 结构键`、`actId = null`、`actRelativeFrame = null`、`shotRelativeFrame = frame - absFrom`。`seq:` 前缀让新旧锚点在读时**无歧义**分流，`feedback.json` 不新增字段、不迁移、不改字节。
5. **`timeline.json` 退出主路径，但参数与文件都不"炸"。** 删除读取/绑定/校验/提示条；`--timeline` 仍被解析，只打印一次 stderr 废弃提示后忽略；`review/timeline.json` 原样留在磁盘不读不写。
6. **播控直接用 `@remotion/player` 原生能力。** `playbackRate`（0.5/1/1.5/2）、`loop`、`inFrame`/`outFrame`（闭区间）、`initiallyMuted` + `PlayerRef.mute()/unmute()`。区间锁定取"当前最内层可见序列"的 `[absFrom, absFrom+absDuration-1]`。
7. **左侧大纲、面包屑、跳段、底部多轨全部改为序列树驱动；自由拖拽轨、意见刻度、跨轨播放头原样保留。** 无任何序列时回退单轨，且不出现任何"缺少时间轴"提示。
8. **测试口径大改。** 本文 §10 逐文件列出"保留 / 演进 / 退役"，供步骤 2 测试 Worker 直接执行，不需要再读源码反推。

---

## 1. 已核实事实

全部事实来自对 `node_modules` 源码的阅读 + 在 Chromium（Playwright 1.65.1，仓库自带）里跑最小探针。探针脚本与产物放在 `~/tmp/`，不入库；结论只保留可复现的描述。

### 1.1 Remotion / Player 侧

| # | 事实 | 核对位置 |
| --- | --- | --- |
| F1 | `<Player>` 只在**外部提供** `TimelineSequenceObserverContext` 时才创建自己的 `SequenceRegistrationContext(true)` + `SequenceManagerProvider`，并在其中挂一个只做转发的 `TimelineSequenceObserverComponent`；否则完全不注册序列 | `node_modules/@remotion/player/dist/cjs/Player.js:82`（读 context）、`:62-73`（观察者组件）、`:266`（条件包裹） |
| F2 | 观察者回调签名是 `(sequences: TSequence[]) => void`，来自 `registry.getSnapshot()`，并在 `registry.subscribe` 变化时重发 | `node_modules/@remotion/player/dist/cjs/timeline-sequence-observer-context.d.ts:1-5`、`Player.js:66-70` |
| F3 | 该 context 可从 `PlayerInternals.TimelineSequenceObserverContext` 取到（CJS 与 ESM 构建都导出） | `node_modules/@remotion/player/dist/cjs/index.js`（`PlayerInternals` 键表）、`dist/esm/index.mjs`（`PlayerInternals` 对象） |
| F4 | `useSequenceManagerSequences()` 用 `useSyncExternalStore` 订阅 `SequenceRegistryContext`，返回同一份快照；但它必须在**注册表 Provider 之内**才非空——`<Player>` 的 Provider 在 Player 内部，工作台组件在外部读不到 | `node_modules/remotion/dist/cjs/sequence-registry-context.js`、`sequence-registry-context.d.ts` |
| F5 | 也可以由工作台**自己**包 `SequenceRegistrationContext.Provider value={true}` + `SequenceManagerProvider`，再在内部用 `useSequenceManagerSequences()`。实测可行（`SequenceManagerProvider` 会自建 `SequenceRegistryProvider`），但与 F1 的机制重复；本文选 F1（见 §3.2） | `remotion/dist/cjs/SequenceManager.js`（`SequenceManagerProvider`）、`SequenceRegistryProvider.js` |
| F6 | 序列注册受 `SequenceRegistrationContext` 控制；`<Player>` 不提供观察者时，序列**一个都不注册**（注册表为空，`useSequenceManagerSequences` 返回 `[]`） | `remotion/dist/cjs/Sequence.js:181,513-517`、`use-sequence-registration.js` |
| F7 | 序列 `id` 是 `useState(() => String(Math.random()))`：**每次挂载随机、每次页面刷新变化**，不能作为稳定标识 | `remotion/dist/cjs/Sequence.js:93` |
| F8 | `displayName` 直接取 `name` prop，缺省为**空字符串**；`<AbsoluteFill>` 内部会渲染一个 `layout="none"` 的 `<Sequence name="<AbsoluteFill>">`，`<Series>` 缺省名 `"<Series>"` | `Sequence.js:275-277`、`AbsoluteFill.js:60`、`series/index.js`（`name ?? '<Series>'`） |
| F9 | `TSequence.duration` 是**父时钟长度**：`resolveSequenceDuration({durationInFrames, playbackRate, loop})` = `durationInFrames / playbackRate`（`loop` 时为 `Infinity`→被 composition 截断） | `remotion/dist/cjs/resolve-sequence-duration.js`、`Sequence.js:638-647` |
| F10 | `from` 在**父局部时钟**；`trimBefore` 只平移**自身局部时钟**（`registeredTrimBefore = trimBefore === 0 ? null : trimBefore`），**不移动可见窗口起点** | `Sequence.js:172-173,299` |
| F11 | 可见性判据（`contentVisible`）：`frameInParent ∈ [from, from + duration)`，其中 `frameInParent = (absoluteFrame - cumulatedFrom) * parentPlaybackRate`；再与父序列的 `contentVisible` 取交集 | `Sequence.js:679-688` |
| F12 | `TSequence.getCurrentFrame()` 返回**自身局部帧** = `(父局部帧 - from) * playbackRate + trimBefore`。实测：`from=50, trim=20` 的序列在绝对帧 0 时返回 `-30`，在绝对帧 30 时返回 `0` | `Sequence.js:299,626-632`；浏览器实测 |
| F13 | 媒体节点（`<Img>/<Video>/<Audio>`）也注册为 `TSequence`，`type` 为 `image`/`video`/`audio`，`displayName` 形如 `"<Img>"`；`<Series.Sequence>` 的 `isInsideSeries === true` | 浏览器实测（`type`、`isInsideSeries` 字段） |
| F14 | `showInTimeline === false` 只影响"是否显示"，**不阻止注册**；其子序列仍正常注册且 `parent` 指向这个隐藏节点 | 浏览器实测（隐藏父 + 可见子，两条都在快照里） |
| F15 | **未挂载的序列不在快照里**：窗口在未来的序列，在播放头到达前不注册；`<Series>` 的兄弟子序列要等 `<Series>` 进入可见窗口才注册 | 浏览器实测：`from=100` 的 `<Series>` 在帧 0 只注册自身，帧 100 起才出现两个 `Series.Sequence` |
| F16 | `defaultPremountInSeconds` 会把窗口外的序列**提前挂载并注册**（`premountDisplay` 为 `round(秒×fps)`），但 `<Series>` 的子节点在 premount 下**不会**注册（父 `contentVisible=false` 截断了子内容）；因此 premount **不能**当作"全量清单"手段 | 浏览器实测：`premount=10s` 能提前发现嵌套普通 `<Sequence>`，但 `Series` 子节点仍需播放头进入 |
| F17 | 全帧扫描可以完整发现：600 帧、31 个序列（含 1 帧序列、深层嵌套、`Series` 子节点）在 6/6 次运行中全部发现；`await Promise.resolve()` 逐步让出约 0.3–0.4ms/帧，`setTimeout(0)` 约 5.6ms/帧，`requestAnimationFrame` 约 17ms/帧 | 浏览器实测（重复 6 次） |
| F18 | 同一会话内，序列 `id` 在多次 `seekTo` 前后**保持不变**（挂载态稳定）；页面刷新后全部变化 | 浏览器实测 |
| F19 | `PlayerRef` 方法集：`play/pause/toggle/seekTo/getCurrentFrame/requestFullscreen/exitFullscreen/isFullscreen/setVolume/getVolume/isMuted/isPlaying/mute/unmute/pauseAndReturnToPlayStart`；事件含 `play/pause/ended/frameupdate/seeked/ratechange/mutechange/volumechange/error` | `@remotion/player/dist/cjs/player-methods.d.ts`、`event-emitter.d.ts` |
| F20 | `playbackRate` 校验：`|rate| ≤ 10` 且 `≠ 0`，否则抛错；`Sequence` 的 `playbackRate` 必须为正的有限常量 | `@remotion/player/dist/cjs/validate-playbackrate.js`、`Sequence.js:628-636` |
| F21 | `inFrame`/`outFrame` 校验：必须整数、`0 ≤ in ≤ duration-1`、`0 < out ≤ duration-1`、`out > in`；**闭区间**（`actualLastFrame = outFrame`）。`seekTo` **不受**区间限制 | `@remotion/player/dist/cjs/validate-in-out-frame.js`、`use-playback.js:68-69`、`use-player-methods.js:45-60` |
| F22 | `loop=false` 且 `moveToBeginningWhenEnded=true`（默认）时，播到 `outFrame` 触发 `ended` 并**回到 `inFrame`**（无区间时回 0）；`moveToBeginningWhenEnded=false` 时停在 `outFrame`。`loop=true` 时不发 `ended`，在区间内回绕 | 浏览器实测（range 100–120：播完停在 100；`mtb=false` 停在 120；无区间 `mtb=false` 停在 299；`loop` 时只在 100–120 内循环） |
| F23 | `initiallyMuted` 只在挂载时生效，之后改 prop 无效；运行期必须用 `ref.mute()/unmute()`，状态可用 `isMuted()` 或 `mutechange` 事件同步 | `Player.js`（`initiallyMuted` 传给 `SharedPlayerContexts`）、`use-player-methods.js` |
| F24 | `defaultPremountInSeconds` 缺省 0（v4 线）；`<Sequence>` 的 premount 内容以 `opacity:0; pointer-events:none` 渲染 | `remotion/dist/cjs/default-premount-in-seconds.js`、`use-premounting.js` |
| F25 | 注册表快照**不保证顺序**：实测同一棵树在不同次运行里数组顺序不同；父子关系只能靠 `parent` 字段重建 | 浏览器实测（快照顺序随挂载顺序变化） |

### 1.2 本仓库侧

| # | 事实 | 核对位置 |
| --- | --- | --- |
| F26 | 舞台 `<Player>` 由 `Stage` 独占，已处理 seek 回声（`pendingSeekRef`）、`frameupdate/play/pause/ended` 事件 | `src/ui/Stage.tsx:102-148` |
| F27 | 时间轴导航、幕/镜判定、跳转全部走 `src/shared/timeline-nav.ts` + `src/shared/frame-anchor.ts`，纯函数、可单测 | `src/shared/timeline-nav.ts`、`src/shared/frame-anchor.ts` |
| F28 | `frameAnchor` 五值在浏览器侧由 `anchorFromFrame()` 生成，服务端 `checkNewAnchor()` 用时间轴表复核 | `src/ui/App.tsx:248`、`src/server/api.ts:617-700` |
| F29 | 服务端在启动时做 V0 结构校验、在 `PUT /api/compositions` 时做 V1 绑定校验；`/api/meta` 输出 `timelines/timelineSource/timelineErrors/timelineBinding/warnings` | `src/server/index.ts:104-112,253-272,290-300`、`src/server/api.ts:853-870` |
| F30 | `feedback.md` 的分组顺序与 fps 依赖时间轴桶（`effectiveShotId` 按表重算镜头名） | `src/shared/feedback-md.ts:160-170,178-190` |
| F31 | CLI 解析 `--timeline`，`resolveProject` 把它解析成 `project.timelineJson` | `bin/vibe-review.mjs:17,49-50,95`、`src/server/project.ts:97-100` |
| F32 | 左侧大纲、面包屑、播控跳转、底部双轨都读 `meta.timelines[compositionId]`；无表时给出「无 timeline.json」文案 | `src/ui/App.tsx:203-205,382-402,600-641,662-669`、`src/ui/NavPanel.tsx:381-396`、`src/ui/Timeline.tsx:109-156` |
| F33 | 「仅看当前镜头」用 `anchorOf(note).derived.shotId === currentShotId` 过滤，无当前镜头时禁用 | `src/ui/NotesPanel.tsx:141-152,355-368` |
| F34 | 现有夹具的真实序列形态：示例 2 个平级 `<Sequence>`（`Act1-深海浮游` / `Act2-机械剖面`）；`e2e` 3 个平级（`Hero/Ghost/Pic`）；`aspect-nav` 2 个平级（`Hero/Pic`）；`mini` 与 `anchor-resolution` **无 `<Sequence>`**；没有任何夹具使用 `<Series>` | `examples/review-animation/src/index.tsx:49-61`、`test/fixtures/e2e/src/index.tsx:30,47,74`、`test/fixtures/aspect-nav/src/index.tsx:44,82`、`test/fixtures/mini/src/index.tsx`、`test/fixtures/anchor-resolution/src/index.tsx` |
| F35 | 现有 `data-testid` 断言点：`timeline-track`、`timeline-act-row/timeline-act`、`timeline-shot-row/timeline-shot-block`、`.timeline__mark`、`.timeline__head`、`breadcrumb-act/breadcrumb-shot`、`btn-prev-act/next-act/prev-shot/next-shot`、`note-only-shot`、`outline-act/outline-shot/outline-count/outline-empty` | 见 §10 清单 |

**推论**

- 由 F1+F2+F3：**唯一需要的接入点是一个 Provider + 一个稳定回调**，不需要 `@remotion/studio`，不需要第二套注册表，也不需要改 `Stage` 的 `<Player>` 结构。
- 由 F7+F25：`id` 与数组顺序都不可作为身份。稳定键必须由**结构**派生（父链 + 同级重名序号 + 名称），见 §3.6。
- 由 F9+F10+F11+F12：窗口不能直接读 `from/duration`，必须按局部时钟递归求交集；`getCurrentFrame()` 与公式同源，可作自校验。
- 由 F15+F16：**不能**只依赖注册表当前快照画树，也不能用 premount 代替扫描；必须"扫描一次 + 持续合并"（§3.4）。
- 由 F17：全帧扫描在 390 帧的示例上约 0.15–0.3s，可以放在切换合成后的遮罩里完成；600 帧约 0.3s。可按帧让出，代价可接受。
- 由 F22+F23：循环/区间/静音三个 UI 状态都要与 Player 事件同步，不能只写 React state。
- 由 F34：现有夹具全部是"平级、单层"，**测试必须新增一个多级夹具**才能真正覆盖嵌套、`Series`、隐藏、1 帧、条件渲染。

---

## 2. 术语（唯一口径）

| 术语 | 定义 |
| --- | --- |
| **序列节点** | 注册表里 `type === 'sequence'` 的一条 `TSequence`，对应源码里一个 `<Sequence>` / `<Series.Sequence>` / `<Series>` / `<AbsoluteFill>`（后者是隐式序列） |
| **可见序列** | 在当前绝对帧下 `contentVisible === true` 的序列节点；等价于"该帧落在它的绝对窗口内，且所有祖先也可见" |
| **命中路径** | 当前帧所有可见序列按父子关系排出的链，根在前、最内层在后；隐藏节点与媒体节点在展示时被压缩 |
| **最内层序列** | 命中路径的最后一项（无可见序列时为 `null`） |
| **结构键** | 由父键 + 显示名 + 同级同名序号构成的稳定字符串，形如 `Act2/Gear`；不含随机 `id`（§3.6） |
| **绝对窗口** | `[absFrom, absFrom + absDuration)`，是该序列**实际可见**的绝对帧区间（已与父窗口、合成长度取交集） |
| **扫描** | 切换合成后，把播放头依次停到每个绝对帧以触发挂载、从而发现全部序列的一次性过程 |
| **目录** | 工作台自己维护的序列集合：扫描与实时快照合并后的累积结果，只增不删（会话内） |
| **原生锚点** | `shotId` 以 `seq:` 开头的 `frameAnchor` |
| **旧锚点** | `shotId` 不以 `seq:` 开头、或 `actId !== null` 的历史 `frameAnchor` |
| **段** | 大纲中一个可见序列节点；「上一段 / 下一段」在**叶序列**阶梯上移动（§4.4） |

---

## 3. R11-SEQ-01 序列树采集

### 3.1 接入点

在 `src/ui/Stage.tsx` 里把 `<Player>` 包进一层 Provider，并挂一个只负责转发的观察者组件：

```tsx
// 伪代码：Stage.tsx 内
const Observer = PlayerInternals.TimelineSequenceObserverContext;

// onSequences 必须是稳定引用（useCallback(() => {}, []) 或 setState 本身），
// 因为 Player 内部用 useLayoutEffect([onTimelineSequenceChange, registry]) 订阅。
<Observer.Provider value={onSequences}>
  <Player ref={playerRef} … />
</Observer.Provider>
```

- `onSequences` 收到的是**当前注册表全量快照**（不是增量），因此可以直接 `setSnapshot(sequences)`，但**目录合并**必须按结构键做并集（§3.4）。
- 不引入 `@remotion/studio`；不改被审工程；不新增服务端解析。

### 3.2 兜底（API 失效时）

`TimelineSequenceObserverContext` 位于 `PlayerInternals`，属于内部 API。为满足"任意工程零配置可用、且版本可升级"：

1. **能力探测**：启动时读 `PlayerInternals?.TimelineSequenceObserverContext`，不是 `React.Context`（无 `Provider`）时记一条运行时 warning，序列功能整体降级为"无序列"：大纲 Tab 显示「当前 Remotion 版本不支持序列采集」，底部回退单轨，帧锚点回退为 `shotId = compositionId`。**不得抛错、不得白屏。**
2. **版本锁定**：`package.json` 已精确锁定 `4.0.544`；升级 Remotion 时必须重跑 §1 的探针结论（至少 F1–F17）。
3. 备选机制（不实现，仅登记）：自建 `SequenceRegistrationContext(true)` + `SequenceManagerProvider` + `useSequenceManagerSequences()`（F5 实测可行）。若未来 `PlayerInternals` 移除该 context，切换到备选机制只改 `Stage` 一处。

### 3.3 快照 → 节点

```ts
type RawSequence = {
  id: string;                 // 随机，仅用于本次挂载内去重
  type: 'sequence' | 'image' | 'video' | 'audio';
  displayName: string;        // 可能为 ''
  from: number;
  duration: number;           // 父时钟长度
  trimBefore: number | null;
  sequencePlaybackRate: number;
  parent: string | null;      // 父 id，不是父键
  showInTimeline: boolean;
  isInsideSeries: boolean;
  getCurrentFrame?: (() => number) | null;
};
```

转换规则：

| 规则 | 内容 |
| --- | --- |
| R1 | `kind = type === 'sequence' ? (displayName === '<Series>' ? 'series' : 'sequence') : 'media'` |
| R2 | 显示名归一化：`trim()` → 折叠连续空白 → 空串替换为 `未命名序列`（`<Series>`/`<AbsoluteFill>` 保留原名，视为结构性名字） |
| R3 | `showInTimeline === false` 的节点**不进入大纲/时间轴/面包屑/跳段阶梯**，但其子节点**上移到最近的可见祖先**（"压平"），不丢失层级信息（子节点保留 `hiddenAncestors: string[]` 供调试与 tooltip） |
| R4 | `kind === 'media'` 不进入大纲/时间轴（它们是媒体，不是"段"），但**参与命中判定**：若最内层可见节点是媒体，取它的父序列作为"最内层序列" |
| R5 | 父链用 `parent`（id）重建；`parent` 指向的节点不在快照里时，该节点视为根（防止半截快照产生孤儿） |
| R6 | 快照顺序不可信（F25）：同级排序统一按 `(absFrom, absDuration, 显示名, 结构键)` 升序 |

### 3.4 目录：扫描 + 合并

**问题**（F15/F16）：注册表只含"当前挂载"的序列。切换合成时停在帧 0，只能看到根级和帧 0 附近的序列。

**方案**：两层。

1. **扫描（一次，按合成）**：合成切换（或首次进入）后，在**同一个** `<Player>` 上把播放头从 0 走到 `durationInFrames - 1`，逐帧让出，收集每一帧的快照并合并进目录；扫描结束回到用户原帧（默认 0）。
   - 步长 1（1 帧序列必须被发现，F17 实测可发现）。
   - 让出策略：每帧 `await Promise.resolve()`，每 16 帧补一次 `setTimeout(0)` 作为提交屏障；实测 600 帧约 0.3s（纯 microtask）到 3.4s（纯 timer）。
   - 扫描期间：舞台显示遮罩 `[data-testid=sequence-scan]`（文案「正在扫描序列 n/N」），点选禁用；播控的播放/暂停、跳转按钮禁用；**提供「跳过」**（`[data-testid=sequence-scan-skip]`），跳过则目录不完整但功能可用。
   - 用户按「跳过」或扫描超时（`max(2000ms, 帧数 × 8ms)`）后停止；剩余序列靠实时快照继续补齐。
2. **实时合并（常驻）**：每次观察者快照到达，把新出现的结构键并入目录，并更新其 `live` 标记与当前局部帧。已消失的节点**不从目录移除**（否则往回拖动会让树"缺一块"），只把 `live=false`。

**目录状态**：

```ts
type SequenceCatalog = {
  compositionId: string;
  nodes: SequenceNode[];          // 已排序、已计算绝对窗口
  byKey: Map<string, SequenceNode>;
  scan: 'idle' | 'scanning' | 'done' | 'skipped' | 'unavailable';
  scannedFrames: number;
};
```

**刷新语义**：

| 场景 | 行为 |
| --- | --- |
| 条件渲染（`{f >= 100 && <Sequence …/>}`） | 扫描到该帧时发现并永久保留；`live` 随后续帧变化 |
| 由 props/state 控制的序列 | 实时快照发现即并入；消失后保留但 `live=false`，大纲以 `data-live="false"` 淡显 |
| 合成切换 | 目录整体重建（`compositionId` 变），播放器因 `key={composition.id}` 重挂载（F18：`id` 会变，结构键不变） |
| 页面刷新 | 重新扫描；结构键不变，原生锚点继续可解析 |
| 序列重名/新增同级 | 结构键按"同级同名序号"重排，可能改变后续节点键 → 视为"序列结构变化"，原生锚点在读时判 `sequence-moved`（§5.3），需人工复核 |

### 3.5 绝对窗口（核心算法，已实测验证）

**输入**：节点 `n`（含 `from`、`duration`（父时钟）、`trimBefore`、`sequencePlaybackRate`）、父链、`compositionDurationInFrames`。

**局部帧映射**（与 F12 一致，可直接用 `getCurrentFrame()` 交叉校验）：

```
localOf(n, abs) =
  p = n.parent ? localOf(n.parent, abs) : abs
  return (p - n.from) * n.rate + (n.trim ?? 0)
```

**先把 `TSequence.duration` 换成内容帧数**（F9）：`content = n.duration * n.rate`，即源码 `durationInFrames`。下文一律用 `content`，避免把"父时钟长度"当成"自身帧数"。

**可见判据**（与 F11 一致）：

```
visible(n, abs) = localOf(n, abs) ∈ [trim, trim + content) 且 (无父 或 visible(parent, abs))
```

**窗口求解**（先算自身绝对起点，再与父窗口、合成长度取交集）：

```
cumRate(n) = n.rate * (无父 ? 1 : cumRate(parent))     // 祖先 rate 连乘，恒 > 0

window(n):
  if 无父: pA = 0; pB = compositionDuration
  else:    [pA, pB] = window(parent)
  pr = 无父 ? 1 : cumRate(parent)                      // 父的累计 rate = 父局部帧 / 绝对帧
  a  = pA + (n.from - n.trim) / pr                     // trim 把内容往后推，起点要减回去
  b  = a + (n.content / n.rate) / pr                   // 自身在父时钟里占 content/rate 帧
  absFrom = ceil(max(pA, a) - EPS)                     // 第一个可见整数帧
  absEnd  = ceil(min(pB, b) - EPS)                     // 半开右端（不是 floor）
  return [absFrom, max(absFrom, absEnd))
```

- 右端必须用 `ceil` 而非 `floor`：`b` 恰为整数 60 时，`floor(60-EPS) = 59` 会少算一帧；`ceil(60-EPS) = 60` 才等于半开右端。
- `trim` 只在起点里减、不在长度里加：trim 让内容在窗口内后移，但窗口本身仍从 `from` 开始（F10 实测：`from=10,dur=100,trim=20` 可见 `[10,110)`，局部帧 20–119）。
- 根节点 `pr = 1`，退化为 `[from, from + content/rate)`。
- `loop` 的 `<Sequence>`：`duration` 是父时钟长度（可能被合成截断），局部帧按 `loopDisplay.durationInFrames` 回绕；窗口只依赖 `from/content/rate`，因此公式不变。
- `EPS = 1e-6`，吸收嵌套 rate 的浮点误差（Remotion 自身也用 `Number.EPSILON × 4` 做边界容差，见 `get-sequence-boundary-tolerance.js`）。
- `absDuration = absEnd - absFrom`，可能**小于** `duration`（被父窗口裁掉）——这是正确结果，不是 bug。

**实测验证表**（浏览器逐帧采样 `useCurrentFrame` 得到的真实可见区间；公式已用同一组输入跑纯函数复算，13/13 一致）：

| 用例 | 声明（`duration` 为父时钟长度） | 实测可见 | 公式结果 |
| --- | --- | --- | --- |
| 平级 | `from=10, dur=100, rate=1` | `[10,110)` | `[10,110)` ✓ |
| 倍速 | `from=10, dur=50, rate=2`（源码 100 帧） | `[10,60)` | `[10,60)` ✓ |
| 慢放 | `from=10, dur=200, rate=0.5`（源码 100 帧） | `[10,210)` | `[10,210)` ✓ |
| trim 平移 | `from=10, dur=100, trim=20` | `[10,110)`（局部 20–119） | `[10,110)` ✓ |
| 父 trim 裁子 | 父 `from=30,dur=50,trim=10`；子 `from=5,dur=10` | 子 `[30,35)`（5 帧） | `[30,35)` ✓ |
| 父 trim 不裁子 | 父 `from=50,dur=100,trim=20`；子 `from=10,dur=20` | 父 `[50,150)`、子 `[50,60)` | 同 ✓ |
| 嵌套倍速 | 父 `from=20,dur=30,rate=2`；子 `from=10,dur=40,rate=0.5` | 子 `[25,45)` | `[25,45)` ✓ |
| Series 首段 | `Series from=90` 内 `dur=40`，父 rate=2 | `[90,110)` | `[90,110)` ✓ |
| Series 次段 | 同上，第二段 `dur=60` | `[110,140)` | `[110,140)` ✓ |
| 合成截断 | `from=200,dur=20`，合成 240 帧 | `[200,220)` | `[200,220)` ✓ |
| 深层 1 帧 | `L1 from=100,dur=100` → `L2 from=10,dur=80` → `L3 from=5,dur=1` | `[115,116)` | `[115,116)` ✓ |
| 分数帧起点 | 父 `rate=2`，子 `from=5,dur=10` | `[3,8)` | `[3,8)` ✓ |

**自校验**：`localOf(n, abs) - trim` 必须等于 `getCurrentFrame()`（两者同源，F12）。开发实现应在开发模式（非测试断言）下抽样比对，不一致时记 warning 并退回 `getCurrentFrame()` 推导的窗口。

### 3.6 结构键（稳定标识）

```
key(n) = parentKey(n) + '/' + escape(nameOrUnnamed) + '#' + ordinalAmongSameNameSiblings
根节点: key = escape(nameOrUnnamed) + '#' + ordinal
escape: '/' → '%2F'，'#' → '%23'，空白折叠为单个空格
ordinal: 同级节点按 (absFrom, absDuration, name) 排序后的 0 基序号，**只统计同名兄弟**
```

- 例：`Act2#0/Gear#0`、`Act2#0/<Series>#0/Dial#0`。
- 不用随机 `id`（F7）、不用数组下标（F25）、不用纯名字（可能重名）。
- 稳定性边界：新增/删除/改名同级兄弟会改变序号 → 锚点读时判 `sequence-moved`；这是**期望行为**（结构变了就该复核）。
- 键只用于展示与锚点，不写入任何配置文件；长度上限 200 字符，超出截断并追加 `…`（读时仍按前缀匹配）。

### 3.7 命中路径

```
hitPath(catalog, abs) =
  nodes.filter(n => n.showInTimeline !== false && visible(n, abs))
       .sort(by depth asc, absFrom asc)
  取"包含关系最内层"的链：从根开始，每一步取当前节点下、覆盖 abs 的最深子节点
```

- 媒体节点不参与链（R4）：若最内层是媒体，回退到其父序列。
- 兄弟重叠（两段同时可见，例如淡入淡出交叉）时，取 `absFrom` 较大者（后开始的那段），并在 tooltip 中列出全部重叠项。
- 无可见序列 → `hitPath = []`、`innermost = null`。

---

## 4. R11-SEQ-02 / 03 大纲、面包屑、跳段、底部时间轴

### 4.1 左侧 Tab

- Tab 保留 `data-testid="nav-tab-outline"`，**文案改为「序列 / 分镜」**（`aria-label` 同步）。Tab 内部状态键仍叫 `outline`，不改代码语义。
- 树形结构：按目录的父子关系渲染（隐藏节点已压平，R3），每行：
  - 折叠箭头（有可见子节点时）；折叠状态不持久化（与 v0.3.0 一致）。
  - 显示名（`未命名序列` 兜底）。
  - 帧范围 `absFrom–absFrom+absDuration-1`。
  - 意见角标 `open/all`（只统计原生锚点；旧锚点单独计入"未归属"行，见 §5.4）。
  - `data-testid="outline-sequence"`、`data-sequence-key`、`data-depth`、`data-live`、`data-current`。
- 搜索：匹配显示名与结构键，不区分大小写；命中节点保留祖先链（与 v0.3.0 目录搜索同口径）。
- 实时高亮：`hitPath` 每一层都高亮（`data-current="true"`），最内层额外 `data-current-innermost="true"`；变化时 `scrollIntoView({block:'nearest'})`，用户 3s 内手动滚动则暂停自动滚动（沿用 v0.3.0 的 `lastManualScroll` 逻辑）。
- 点击任意行 → `seekTo(absFrom)` 并暂停（与 v0.3.0 一致）。
- 空态：
  - 扫描中 → `[data-testid=outline-scanning]`「正在扫描序列…」
  - 扫描完成但零序列 → `[data-testid=outline-empty]` `data-reason="no-sequences"`，文案「该合成没有 `<Sequence>`，按整片审阅」，**不再出现「无 timeline.json」字样**（R11-SEQ-05）。
  - 能力探测失败 → `data-reason="unsupported"`。

### 4.2 顶栏面包屑

- 用 `[data-testid=breadcrumb-path]` 承载序列路径，文本为 `A / B / C`（隐藏节点不出现，媒体节点不出现），`data-path` 存结构键链（`A#0/B#0`）供测试断言。
- 无可见序列 → `—`。
- 保留 `breadcrumb-composition` / `breadcrumb-aspect` / `breadcrumb-size`（v0.2.0/v0.3.0 断言点）。
- `breadcrumb-act` / `breadcrumb-shot` **退役**（不再渲染）；相关断言改写见 §10。
- 溢出：路径超过 3 段时折叠中间段为 `…`（`title` 给全路径）。

### 4.3 播控跳段

| 按钮 | `data-testid` | 新语义 | 边界规则 |
| --- | --- | --- | --- |
| 上一组 | `btn-prev-act`（沿用） | 跳到一个**顶层序列**（`depth=0`）的 `absFrom` | 当前帧在顶层序列内且不在其起点 → 回本组起点；在起点 → 上一组起点；无上一组 → 禁用 |
| 下一组 | `btn-next-act`（沿用） | 跳到下一个顶层序列的 `absFrom` | 无下一组 → 禁用 |
| 上一段 | `btn-prev-shot`（沿用） | 跳到**叶序列**（无可见子节点）阶梯上的上一段起点 | 同上，阶梯按 `absFrom` 升序 |
| 下一段 | `btn-next-shot`（沿用） | 叶序列阶梯的下一段起点 | 无下一段 → 禁用 |

- **为什么沿用旧 `data-testid`**：四个按钮的视觉位置与用户心智（组/段两级）不变，避免同时改 DOM 与语义两件事；测试口径变化在 §10 显式列出（属于需求变更，不是放宽断言）。
- 标题文案改为「上一组 / 下一组 / 上一段 / 下一段」；禁用时 `title` 给出原因（「当前合成没有序列」/「已是第一段」）。
- 阶梯只含 `showInTimeline !== false` 的节点；媒体节点不参与。
- 扫描未完成时按钮可用（阶梯随发现增长），不因"还没扫完"禁用。

### 4.4 底部时间轴

结构（自上而下）：

```
.timeline__stack
├─ [data-testid=timeline-sequence-row]   × 最多 3 行（depth 0..2）
│    └─ [data-testid=timeline-sequence]  绝对定位块，left/width 按 absFrom/absDuration 百分比
│         data-sequence-key / data-depth / data-current
├─ [data-testid=timeline-track]          既有自由拖拽轨（保持原样）
│    ├─ .timeline__mark                 既有意见刻度（保持原样）
│    └─ .timeline__fill
└─ .timeline__head                        跨全部行的播放头（absolute，覆盖 .timeline__stack）
```

- **分轨策略**：按 `depth` 分轨，`depth ≥ 2` 的节点全部渲染在**第 3 行**内，用内联缩进 + 更矮高度（8px）表示更深层级；`title` 给出完整路径。行高：12px / 12px / 10px，行距 2px，整栈上限 46px（≤ 现有 12+14+22+间距）。
- 点击序列块 → `seekTo(absFrom)` 并暂停；`onPointerDown` 必须 `stopPropagation`，避免顺带触发自由拖拽轨（与 v0.3.0 的幕/镜块同处理）。
- 当前命中序列的块加 `data-current="true"` 并提高对比度；同帧多个命中时全部高亮。
- **保留**：`[data-testid=timeline-track]` 的点击/拖拽语义、方向键交由 App 全局快捷键处理、`.timeline__mark` 的 `stopPropagation` + 选中意见、`.timeline__head` 跨轨。
- **退役**：`.timeline__shot` 静态色带（原 v0.2.0 的镜头底色带）与 `timeline-act-row/timeline-shot-row`。注意 `test/e2e/ledger.test.ts:225` 与 `test/e2e/example-review.test.ts:148` 断言过 `.timeline__shot`，口径改写见 §10。
- **回退**：目录为空（零序列 / 不支持）→ 不渲染任何 `timeline-sequence-row`，只剩自由拖拽轨 + 刻度 + 播放头（等价 v0.2.0 单轨），**不报错、不提示缺少时间轴**。

### 4.5 键盘与播控不变项

- `Space` 播放/暂停、`←/→` ±1、`Shift+←/→` ±15、`E` 点选、`Esc` 退出点选、`N` 聚焦意见输入框：全部不变。
- 新增：`[` / `]` 上一段/下一段（可选，登记在 §14-U9，默认不实现以免与输入框冲突）。

---

## 5. R11-SEQ-04 帧锚点与镜头过滤

### 5.1 新建意见时的锚点

`anchorFromFrame()` 改为接收"当前命中路径"：

```ts
anchorFromFrame(abs, compositionId, innermost: SequenceNode | null, compositionDuration): AnchorResult
```

| 情况 | `shotId` | `shotRelativeFrame` | `actId` | `actRelativeFrame` |
| --- | --- | --- | --- | --- |
| 命中序列 | `"seq:" + key` | `abs - absFrom` | `null` | `null` |
| 无命中（序列间隙/无序列） | `compositionId`（既有哨兵） | `abs` | `null` | `null` |
| 越界（`abs ≥ duration` 或非负整数不满足） | — | — | — | — |

- `seq:` 前缀（§5.2）是**唯一**区分新旧锚点的依据；`actId` 恒为 `null`，因为原生序列没有"幕"这一层语义（顶层序列由结构键自身表达）。`actRelativeFrame` 同理为 `null`。
- `frameAnchor` 结构、字段名、校验规则（非负整数、`shotId` 非空）**完全不变**——`seq:` 只是 `shotId` 的取值约定，不需要改 `types.ts`、不需要迁移 `feedback.json`。
- 任务书里写的 `frameAnchor.frameInShot` 对应现有字段 `shotRelativeFrame`；本文统一用现有字段名。

### 5.2 新旧锚点分流（零迁移）

- **原生锚点**：`shotId.startsWith('seq:')`。读时用目录解析：去掉前缀得到结构键，在目录中查找。
- **旧锚点**：`shotId` 不以 `seq:` 开头（含 `shotId === compositionId` 的合成级哨兵，以及 v0.3.0 的 `A1`/`S1` 等镜头名）。
- 旧锚点**只读展示**：绝对帧 + 原 `shotId` 原文 + 原 `actId`（若有），不参与序列校验、不标"需复核"、不改字节。理由：时间轴已退役，旧镜头名**必然**在目录里找不到，若按"找不到就需复核"处理，会把全部历史意见误判成损坏（违反"不把旧意见误判成损坏"）。
- 旧锚点不参与「仅看当前序列」过滤（§5.4），也不参与序列角标计数，统一计入大纲底部「未归属意见」行（`data-testid="outline-legacy-notes"`）。
- 兼容性：旧版工作台读到带 `seq:` 的 `shotId` 仍能通过校验（非空字符串），只是会当作"未知镜头"展示——可接受，文档记录。

### 5.3 读时判定（原生锚点）

新增纯函数 `resolveNativeAnchor(anchor, catalog)`：

| 结果 | 条件 | 严重度 | UI 文案 |
| --- | --- | --- | --- |
| `exact` | 目录已扫描完成，且键存在，且 `abs ∈ [absFrom, absFrom+absDuration)` | none | 「序列内第 N 帧」 |
| `frame-outside-sequence` | 键存在但帧已不在窗口内 | error（需复核） | 「原序列 `X` 的区间已变化（绝对帧 N 保留）」 |
| `sequence-moved` | 键存在，但 `absFrom` 变了且帧仍在窗口内 | info | 「序列起点已移动（相对帧按新起点重算）」 |
| `sequence-missing` | 扫描完成且键不存在 | error（需复核） | 「原序列 `X` 已不在当前工程中」 |
| `pending` | 扫描未完成 | info | 「正在扫描序列…」 |
| `catalog-unavailable` | 能力探测失败 | info | 「当前 Remotion 版本无法解析序列」 |

- 只有 `error` 级允许 `needsReview = true`；`pending` 期间**绝不**判 error（避免扫描途中满屏"需复核"）。
- 相对帧展示用 `abs - absFrom` 实时重算，不改写落盘值。

### 5.4 右侧「仅看当前序列」

- 勾选框沿用 `data-testid="note-only-shot"`，文案改为「仅看当前序列」。
- `currentSequenceKey = innermost?.key ?? null`；为 `null` 时勾选框禁用，`title` 为「当前帧不在任何序列内」或「该合成没有序列」。
- 过滤规则：仅保留**原生锚点**且 `shotId === "seq:" + currentSequenceKey` 的意见；旧锚点、合成级锚点在该过滤下隐藏。
- 与视图 Tab、「只看需复核」取交集（沿用现有串联 `filter` 顺序）。
- 切换合成重置勾选（沿用 `useEffect([composition.id])`）。

---

## 6. R11-SEQ-05 `timeline.json` 平滑退役

### 6.1 主路径移除清单

| 位置 | 处置 |
| --- | --- |
| `src/server/timeline.ts` | **删除整个模块**（`loadTimelineFile` / `bindTimeline` / `timelineFor` / `TimelineState` / `TimelineWarning`） |
| `src/server/index.ts` | 删除启动时 V0 校验、`state.timeline`、`PUT /api/compositions` 的 `bindTimeline` 调用与日志、`timelineRecord()`、`timelineMeta()` 的调用、`/api/health` 的 `timeline` 字段、`/api/meta` 的 `timelines/timelineSource/timelineErrors/timelineBinding`、`warnings` 中的时间轴项 |
| `src/server/api.ts` | 删除 `checkNewAnchor` 的时间轴分支（保留帧范围校验，见 §6.3）、`timelineMeta`、`ctx.timelines/timelineStatus` |
| `src/server/feedback-store.ts` | `StoreOptions.getTimelines` 改为 `getCompositionFps: () => Record<string, number>`（MD 只用 fps 与分组兜底） |
| `src/shared/timeline-nav.ts` | **删除整个模块**（由新的序列导航纯函数替代） |
| `src/shared/frame-anchor.ts` | 保留 `FrameAnchor` 相关类型与帧范围工具；删除 `Timeline/TimelineFile/Shot/Act/findShotAtFrame/findAct/anchorFromFrame(旧签名)/deriveAnchor/adoptAnchor` 的时间轴语义，改为 §5 的原生实现 |
| `src/shared/validate.ts` | 删除 `validateTimeline/validateTimelineFile/TimelineFileIssue` 及其导出 |
| `src/shared/feedback-md.ts` | `RenderOptions.timelines` → `compositionFps`；`effectiveShotId` 删除（直接用落盘 `shotId`）；分组顺序改为 `(compositionId 注册顺序, 首帧, shotId)`；fps 取 `compositionFps[compositionId] ?? defaultFps ?? 30` |
| `src/ui/App.tsx` | 删除 `timelines/timelineSource/timelineBinding`、`TimelineBanner`、旧跳转与面包屑实现；改接序列目录 |
| `src/ui/NavPanel.tsx` | 删除 `table/timelineSource/timelineErrors` props 与「无 timeline.json」分支 |
| `src/ui/Timeline.tsx` | 删除 `table` props 与幕/镜两行；新增序列行 |
| `src/ui/useNotes.ts` | `anchorOf` 改为按目录判定（§5.3） |
| `src/server/project.ts` | 删除 `timelineJson` 字段与解析；`options.timeline` 仍被接收但**不解析、不校验、不读盘** |
| `README.md` | 需同步删除 `--timeline` 行、`timeline.json` 段落、更新「分幕/分镜」描述（**不在本步骤可写范围**，列为实现步骤交付物） |

### 6.2 CLI `--timeline` 废弃

- `bin/vibe-review.mjs` 继续解析 `--timeline` / `--timeline=…`（含 `requireValue` 校验），但：
  - **不读文件**、**不做结构校验**、**不因文件非法退出**。
  - 启动成功后向 **stderr** 打印一次：
    ```
    [vibe-review] 已废弃：--timeline 自 v0.4.0 起被忽略，工作台直接读取 Remotion 原生序列。
    ```
  - `--help` 中该行标注「（已废弃，忽略）」。
- 显式传入的路径若不存在/非法：**不报错**（因为不读）。
- 退出码保持 0（服务正常启动）。

### 6.3 服务端锚点校验新口径

`checkNewAnchor` 只做"可离线验证"的检查，不再查时间轴表：

1. `absoluteFrame` 为非负整数，且（已知合成时）`< durationInFrames`。
2. `shotId` 为非空字符串，长度 ≤ 200。
3. `shotRelativeFrame` 为非负整数且 `≤ absoluteFrame`（`absFrom ≥ 0` 的必要条件）。
4. 原生锚点（`seq:` 前缀）必须 `actId === null` 且 `actRelativeFrame === null`；否则 `400`（防止新旧语义混写）。
5. 旧锚点（非 `seq:`）不校验镜头存在性（时间轴已退役），只做 1–3。
6. 历史意见的更新路径不变（仍允许越界帧可编辑、可关闭）。

### 6.4 磁盘上的 `timeline.json`

- 不删除、不改写、不读取。被审工程的 `review/timeline.json` 原样保留。
- 启动日志不再提及时间轴；`/api/meta` 不再返回时间轴字段。

---

## 7. R11-PLAYER-01…03 原生播控

### 7.1 倍速（R11-PLAYER-01）

- `Stage` 新增 `playbackRate: 0.5 | 1 | 1.5 | 2` prop，直接透传 `<Player playbackRate>`。
- UI：播控栏 `[data-testid=playback-rate]`（`<select>`，选项 `0.5x/1x/1.5x/2x`，默认 `1x`）。
- 校验：只允许白名单值（Player 允许 ±10 且非 0，见 F20）；非法值回退 `1` 并记 warning。
- 切换倍速不重置帧、不改变播放状态；`ratechange` 事件可用于同步（非必需）。

### 7.2 循环与区间循环（R11-PLAYER-02）

| 控件 | `data-testid` | 行为 |
| --- | --- | --- |
| 全局循环 | `btn-loop` | `loop` prop；`aria-pressed` 反映状态。开启后播到末尾自动回 0（无区间）或回 `inFrame`（有区间） |
| 锁定当前序列 | `btn-loop-sequence` | 开启时把 `inFrame/outFrame` 设为最内层可见序列的 `[absFrom, absFrom + absDuration - 1]`；关闭时置 `null`（回全片） |
| 区间提示 | `loop-range-hint` | 锁定时显示「循环区间 100–219（Gear）」；无序列时按钮禁用并提示「当前帧不在任何序列内」 |

边界规则（全部按 F21/F22 实现，**不得**把非法值传给 Player，否则会抛错白屏）：

1. `inFrame = absFrom`，`outFrame = min(absFrom + absDuration - 1, durationInFrames - 1)`。
2. 必须满足 `0 ≤ in < out ≤ duration - 1`。若序列只有 1 帧（`absDuration < 2`）或合成 `duration < 2` → **不锁定**，按钮保持可用但点击后提示「该序列不足 2 帧，无法区间循环」。
3. 锁定期间命中序列变化（播放头进入别的段）：**区间保持不变**，直到用户重新点击锁定按钮或切换合成。理由：播放中途悄悄改区间会让"循环看这一段"失效。`loop-range-hint` 显示「已锁定 Gear（当前帧在 Dial）」。
4. 用户在锁定期间点击时间轴/大纲跳到区间外：**允许**（`seekTo` 不受区间限制，F21）；再次播放时 Player 会从 `inFrame` 重新开始。为避免"跳了却被弹回"的困惑，UI 在跳到区间外时把 `btn-loop-sequence` 置为「待重锁」态（`data-stale="true"`）并提示「已跳到区间外，播放将回到锁定区间」。（§14-U8 备选：自动解锁。）
5. 循环 + 区间：`loop=true` 时在 `[in, out]` 内无限循环，**不触发** `ended`（F22），因此 `playing` 状态必须由 `play/pause` 事件维护，不能依赖 `ended`。
6. 不循环 + 区间：播到 `outFrame` 触发 `ended`，默认 `moveToBeginningWhenEnded=true` → 帧回到 `inFrame`（不是 0）。`App` 的 `frame` 必须接受这次"回跳"，`pendingSeekRef` 逻辑不得把它当回声吞掉（`ended` 时显式清空 `pendingSeekRef` 并同步帧）。
7. 切换合成：`Stage` 因 `key` 重挂载，区间清空、`loop` 保留用户偏好（局部 state 在 App 层，不随 Stage 重挂载丢失）。

### 7.3 静音（R11-PLAYER-03）

- `Stage` 新增 `muted` prop → `<Player initiallyMuted>`（仅挂载时生效，F23）；运行期变更通过 `playerRef.current.mute()/unmute()`。
- UI：`[data-testid=btn-mute]`，`aria-pressed={muted}`，图标 🔇/🔊；初始 `muted = true`（审阅场景默认不打扰；§14-U6 可改为 false）。
- 同步：监听 `mutechange` 事件更新 UI，避免外部（如媒体键）改变后状态失真。
- 不实现音量滑杆（范围外；`setVolume` 仅在需要时由实现决定，不进验收）。

---

## 8. DOM 契约

### 8.1 新增

| `data-testid` | 位置 | 说明 |
| --- | --- | --- |
| `sequence-scan` | 舞台遮罩 | 扫描进度「正在扫描序列 n/N」 |
| `sequence-scan-skip` | 舞台遮罩 | 跳过扫描 |
| `outline-scanning` | 左侧大纲 | 扫描中的占位 |
| `outline-sequence` | 左侧大纲 | 序列行；`data-sequence-key`、`data-depth`、`data-live`、`data-current`、`data-current-innermost` |
| `outline-legacy-notes` | 左侧大纲底部 | 旧锚点/合成级意见的未归属计数 |
| `breadcrumb-path` | 顶栏 | 序列路径文本；`data-path` 为结构键链 |
| `timeline-sequence-row` | 底部时间轴 | 每个 depth 一行；`data-depth` |
| `timeline-sequence` | 底部时间轴 | 序列块；`data-sequence-key`、`data-depth`、`data-current` |
| `playback-rate` | 播控栏 | 倍速 `<select>` |
| `btn-loop` | 播控栏 | 全局循环；`aria-pressed` |
| `btn-loop-sequence` | 播控栏 | 锁定当前序列区间；`aria-pressed`、`data-stale` |
| `loop-range-hint` | 播控栏 | 区间提示文本 |
| `btn-mute` | 播控栏 | 静音切换；`aria-pressed` |
| `sequence-capability-warning` | 顶栏 banner | 能力探测失败提示（可选，出现即说明降级） |

### 8.2 保留（语义不变）

`nav`、`nav-toggle`、`nav-tab-compositions`、`nav-tab-outline`、`nav-search`、`nav-composition`、`nav-folder`、`nav-folder-toggle`、`nav-aspect-badge`、`nav-summary`、`composition-select`、`breadcrumb`、`breadcrumb-composition`、`breadcrumb-aspect`、`breadcrumb-size`、`frame-readout`、`btn-first`、`btn-prev-frame`、`btn-play`、`btn-next-frame`、`btn-last`、`btn-pick`、`timeline-track`、`.timeline__mark`、`.timeline__head`、`.timeline__fill`、`note-item`、`note-only-shot`（文案改）、`note-only-review`、`note-tabs`、`note-tab-*`、`notes-panel`、`pick-hover`、`pick-selected`、`hit-layer`、`stage-invalid-size`、`render-error-banner`。

### 8.3 退役

| 选择器 | 原因 |
| --- | --- |
| `timeline-banner` | R11-SEQ-05 移除提示条 |
| `timeline-act-row`、`timeline-act`、`timeline-shot-row`、`timeline-shot-block` | 改由 `timeline-sequence*` 承载 |
| `.timeline__shot`（静态色带） | 同上 |
| `breadcrumb-act`、`breadcrumb-shot` | 改由 `breadcrumb-path` 承载 |
| `outline-act`、`outline-shot`、`outline-count`（旧位置）、`outline-empty[data-reason=none/invalid]` | 改由 `outline-sequence` 与新的空态承载 |

> `btn-prev-act/next-act/prev-shot/next-shot` **保留 testid**，语义改为「组/段」（§4.3），因此不列入退役。

---

## 9. 数据契约增补与实现落点

### 9.1 新增共享模块（浏览器安全，无 Node 内置依赖）

| 文件 | 职责 |
| --- | --- |
| `src/shared/sequence-tree.ts` | `SequenceNode` 类型、`buildNodes(raw, compositionDuration)`、`windowOf`、`localOf`、`visibleAt`、`hitPath`、`stableKey`、`sortNodes`、`ladder`（叶序列阶梯）、`groupByDepth` |
| `src/shared/sequence-anchor.ts` | `NATIVE_PREFIX = 'seq:'`、`isNativeAnchor`、`anchorFromSequence`、`resolveNativeAnchor`（§5.3 六态） |
| `src/ui/useSequences.ts` | 观察者订阅、扫描调度、目录合并、`catalogByComposition`、扫描状态 |

### 9.2 类型变更

```ts
// 新增（shared/sequence-tree.ts）
export type SequenceKind = 'sequence' | 'series' | 'media';
export type SequenceNode = {
  key: string; id: string; name: string; kind: SequenceKind;
  showInTimeline: boolean; hiddenAncestors: string[];
  depth: number; parentKey: string | null;
  from: number; rate: number; trim: number;
  content: number;        // 源码 durationInFrames = duration * rate
  duration: number;       // 父时钟长度（原始 TSequence.duration，保留供调试）
  absFrom: number; absDuration: number;
  live: boolean;
};
```

- `FrameAnchor` 类型**不变**（§5.1）。
- `MetaResponse` 删除 `timelines/timelineSource/timelineErrors/timelineBinding`；`warnings` 保留（仅剩 `md-heal-failed` 等运行时项）。
- `HealthPayload` 删除 `timeline` 字段，保留 `{ok: true}`（§14-U7 备选：保留空对象）。

### 9.3 函数签名调整

| 原 | 新 |
| --- | --- |
| `anchorFromFrame(abs, compositionId, table, duration)` | `anchorFromSequence(abs, compositionId, innermost, duration)` |
| `deriveAnchor({stored, compositionId, table, tableInvalid})` | `resolveNativeAnchor({stored, catalog})` + 旧锚点原样展示 |
| `shotAtFrame(table, frame)` / `actAtFrame` / `prevShotTarget` / `nextShotTarget` / `groupShotsByAct` | `hitPath(catalog, frame)` / `prevLadderTarget(catalog, frame, 'group'\|'segment')` / `nextLadderTarget` / `groupByDepth(catalog)` |
| `renderFeedbackMd(notes, {timelines, defaultFps})` | `renderFeedbackMd(notes, {compositionFps, defaultFps})` |
| `checkNewAnchor(input, ctx)` | 新口径见 §6.3（不再查表） |

### 9.4 错误码与文案

| 场景 | 状态 | 文案 |
| --- | --- | --- |
| 原生锚点带非 null `actId` | 400 | `原生序列锚点不允许 actId/actRelativeFrame，收到 actId=<v>` |
| `shotId` 超长 | 400 | `shotId 超过 200 字符` |
| `shotRelativeFrame > absoluteFrame` | 400 | `序列内相对帧不得大于绝对帧` |
| 帧越界 | 400 | 沿用现有文案 |
| 能力探测失败 | — | 顶栏 `sequence-capability-warning`：「当前 Remotion 版本不支持序列采集，已回退单轨」 |
| 区间不足 2 帧 | — | `loop-range-hint`：「该序列不足 2 帧，无法区间循环」 |

---

## 10. 既有测试演进矩阵（供步骤 2 测试 Worker 直接执行）

> 口径变化属于**需求变更**（R11-SEQ-05 明确退役 `timeline.json`），不是放宽断言。每一行都给出处置与替代覆盖点。

### 10.1 单元（`test/unit/`）

| 文件 | 处置 | 说明 |
| --- | --- | --- |
| `frame.test.ts`（23 例） | **退役** | 全部围绕 `Timeline/Shot/Act` 与 `deriveAnchor/adoptAnchor`。替代：`sequence-tree.test.ts`（窗口公式 8 组实测样例 + 边界）、`sequence-anchor.test.ts`（六态判定、`seq:` 前缀、旧锚点分流） |
| `timeline-nav.test.ts`（10 例） | **退役** | 替代：`sequence-nav.test.ts`（`hitPath`、`prev/nextLadderTarget` 的组/段两级边界、重叠段取后开始者） |
| `timeline-label-validate.test.ts`（6 例） | **退役** | `label` 概念随 `timeline.json` 消失 |
| `validate.test.ts` 的时间轴段（`validateTimeline*` 相关约 15 例） | **演进** | 删除时间轴校验用例；保留 note/anchor 形状校验，新增 §6.3 的 5 条新口径用例 |
| `md.test.ts`（6 处 `timelines`） | **演进** | 改为 `compositionFps`；分组顺序改为「首帧 → shotId」；新增「原生锚点分组标题显示结构键」「旧锚点原样分组」「fps 兜底链：compositionFps → defaultFps → 30」 |
| `composition.test.ts` / `coord.test.ts` / `csspath.test.ts` / `jsx-*.test.ts` / `ledger.test.ts` / `path.test.ts` / `word-gap-pad.test.ts` / `smoke-dist.test.ts` | **保留** | 与序列无关；`smoke-dist` 若因删除模块导致导出变化需同步 |
| — | **新增** | `sequence-tree.test.ts`、`sequence-anchor.test.ts`、`sequence-nav.test.ts` |

### 10.2 集成（`test/integration/`）

| 文件 | 处置 | 说明 |
| --- | --- | --- |
| `api.test.ts`（15 处 timeline） | **演进** | HTTP-07 去掉 `timeline` 字段；HTTP-01 去掉 5 个 timeline 键；「时间轴分桶/绑定 fps 不一致/未知合成」3 例**退役**；新增「原生锚点创建成功」「原生锚点带 actId → 400」「旧锚点照常创建」「`shotRelativeFrame > absoluteFrame` → 400」 |
| `timeline-label.test.ts`（4 例） | **退役** | 功能整体消失 |
| `audit-regressions.test.ts`（9 处） | **演进** | AUDIT-B（时间轴变化 → MD 重渲染）**退役**；C 段「显式表的新锚定校验」4 例按 §6.3 重写；保留 B 之前的台账回归 |
| `cli.test.ts` | **演进** | `--help` 断言去掉 `--timeline` 的有效参数描述、改为含「已废弃」；`--timeline 结构非法 → 退出码 1` 改为「`--timeline` 任意值 → 服务正常启动 + stderr 含废弃提示 + 不读文件（用不存在的路径验证）」 |
| `composition-size.test.ts`（2 处 meta 键断言） | **演进** | 去掉 timeline 键断言，保留尺寸断言 |
| `helpers.ts`（`opts.timeline`） | **演进** | 删除 `timeline` 选项；新增 `anchors` 直传能力（原生锚点由客户端算，集成层只发 JSON） |
| `feedback.test.ts` / `ledger*.test.ts` / `security.test.ts` / `legacy.test.ts` / `partial-failure.test.ts` / `regressions.test.ts` / `acceptance.test.ts` / `jsx-*.test.ts` / `complete-reopen.test.ts` / `cache-isolation.test.ts` / `fixtures-selftest.test.ts` | **保留** | 若其中断言 MD 文本顺序，需按新分组顺序微调（只改预期字符串，不改断言强度） |

### 10.3 E2E（`test/e2e/`）

| 文件 | 处置 | 说明 |
| --- | --- | --- |
| `timeline.test.ts`（10 例） | **保留 + 增补** | 自由拖拽、刻度、方向键、边界、输入框焦点全部与时间轴无关，**保留**；新增「序列块点击跳段」「序列块 pointerdown 不触发自由拖拽」「多轨播放头跨行」 |
| `nav.test.ts`（N-E01…E32） | **大改** | N-E01…E09（折叠、Tab、目录树、搜索、徽章、摘要、合成切换）**保留**；N-E10…E16、N-E18…E32 按序列树重写：大纲结构、帧范围、显示名归一化、点击跳转、实时高亮、搜索、空态、面包屑路径、组/段边界、多轨存在与比例、自由轨仍自由、刻度仍只选意见、无序列回退单轨、播放头跨行、仅看当前序列、与只看需复核取交集、无命中禁用、切换合成重置、零 console error |
| `nav-outline-invalid.test.ts` | **退役** | 依赖"时间轴无效"状态 |
| `aspect-invalid.test.ts` | **演进** | 删除复制 `timeline.json` 的两行；其余（非法尺寸不白屏）保留 |
| `example-review.test.ts`（12 处） | **演进** | 删除 `timelineSource` 与「时间轴副本变更 → 需人工复核」1 例（时间轴不再是输入）；其余帧号断言保留；锚点断言从 `A1/A2` 改为 `seq:Act1-深海浮游#0` 等 |
| `example-act2-edges.test.ts` | **演进** | 删除 `timelineSource`；边缘点选断言保留 |
| `jsx-anchor.test.ts` | **演进** | 删除 `timelineSource` 与"改副本 timeline.json"分支；JSX 定位断言保留 |
| `ledger.test.ts` | **演进** | 删除 `timelineSource`；`.timeline__shot` 色带断言（第 225 行附近）改为序列块断言 |
| `notes.test.ts`（7 处） | **演进** | 3 个"写/删/改 timeline.json"用例**退役**；新增"序列结构变化 → 原生锚点需复核"、"旧锚点不因无序列被误判" |
| `anchor-helpers.ts` / `nav-helpers.ts` | **演进** | 删除 `timeline.json` 写入与 `timeline-banner` 等待；改为等待 `sequence-scan` 结束（`[data-testid=sequence-scan]` 消失且 `outline-sequence` 出现） |
| `resolution-draft.test.ts` / `resolution-status.test.ts` / `anchor-resolution.test.ts` / `pick.test.ts` / `render.test.ts` / `aspect.test.ts` | **保留** | 与序列无关；`render.test.ts` 的 `timeline-track` 拖拽保留 |
| — | **新增** | `sequence-tree.test.ts`（多级树、`Series`、隐藏节点压平、1 帧序列、条件渲染、播放头高亮）、`player-controls.test.ts`（倍速、循环、区间锁定与清除、静音、区间边界与 1 帧禁用）、`sequence-timeline.test.ts`（多轨、深度裁剪、回退单轨） |

### 10.4 夹具

| 夹具 | 处置 |
| --- | --- |
| **新增** `test/fixtures/sequences/` | 2 个合成：`Seq-Nested`（3 层嵌套 + 1 个 `<Series>` + 1 个 `showInTimeline={false}` + 1 个 1 帧序列 + 1 个条件渲染序列 + 1 个 `playbackRate=2` 序列 + 1 个 `trimBefore` 序列）、`Seq-Plain`（零序列，验证回退单轨）。所有可点选元素保留 `data-review-id`，坐标表与新 E2E helper 对齐 |
| `test/fixtures/aspect-nav/timeline.json`、`test/fixtures/aspect-invalid/timeline.json` | **退役**（删除文件；夹具不再需要时间轴） |
| `test/fixtures/e2e/` | 保留；3 个平级 `<Sequence>` 正好覆盖"平级无嵌套"回退路径 |
| `test/fixtures/mini/`、`anchor-resolution/` | 保留（无序列，覆盖合成级锚点） |
| `examples/review-animation/timeline.json` | **保留在磁盘**（不读不写）；示例 README 的说明由实现步骤更新 |

### 10.5 红测留证要求（供步骤 2）

- 每条新用例先失败：`sequence-tree` 纯函数不存在、`outline-sequence` 不存在、`btn-loop` 不存在等。
- 窗口公式必须包含 §3.5 的 8 组实测样例（它们来自真实浏览器采样，不是构造值）。
- 1 帧序列与条件渲染序列的发现必须由**扫描完成**后断言，避免依赖时序运气。

---

## 11. 兼容矩阵

| 输入 | 行为 |
| --- | --- |
| 旧 `feedback.json`（无 `seq:` 锚点，含 `actId` 数字） | 原样可读；只读展示绝对帧 + 原镜头名；不参与序列校验、不标需复核；不写回字节 |
| 旧 `feedback.json`（`shotId === compositionId` 合成级哨兵） | 视为旧锚点；展示「合成级（绝对帧 N）」 |
| 新 `feedback.json`（`seq:` 锚点） | 读时按目录解析六态；目录未扫描完成时 `pending`（不误判） |
| 旧工作台读新文件 | 通过校验（`shotId` 非空），当作未知镜头展示；可接受 |
| 工程无 `<Sequence>` | 大纲空态 + 回退单轨；锚点 `shotId = compositionId` |
| 工程有 `<Sequence>` 但全部 `showInTimeline={false}` | 大纲空态（`data-reason="no-sequences"`）；命中路径为空 → 锚点回退合成级 |
| 工程使用 `<Series>` | 正常展开；子序列在父窗口内依次出现 |
| `review/timeline.json` 仍存在 | 忽略；不读、不删、不提示 |
| `--timeline <任意路径>` | 忽略 + stderr 一次性提示；退出码 0 |
| Remotion 版本不含观察者 context | 能力探测失败 → 单轨 + 顶栏提示；锚点回退合成级 |
| 合成 `durationInFrames === 1` | 可播放/暂停；区间锁定禁用；播放头与帧号正常 |

---

## 12. 写入路径与依赖顺序（供步骤 3 开发实现）

### 12.1 可写文件（实现阶段）

`src/shared/sequence-tree.ts`（新）、`src/shared/sequence-anchor.ts`（新）、`src/ui/useSequences.ts`（新）、`src/ui/Stage.tsx`、`src/ui/App.tsx`、`src/ui/NavPanel.tsx`、`src/ui/Timeline.tsx`、`src/ui/NotesPanel.tsx`、`src/ui/useNotes.ts`、`src/ui/client.ts`、`src/ui/styles.css`、`src/shared/frame-anchor.ts`、`src/shared/feedback-md.ts`、`src/shared/validate.ts`、`src/shared/types.ts`、`src/server/index.ts`、`src/server/api.ts`、`src/server/feedback-store.ts`、`src/server/project.ts`、`bin/vibe-review.mjs`、`README.md`、`examples/review-animation/README.md`；删除 `src/server/timeline.ts`、`src/shared/timeline-nav.ts`。

### 12.2 依赖顺序

1. 纯函数层：`sequence-tree.ts` → `sequence-anchor.ts`（单测可先绿）。
2. 采集层：`useSequences.ts` + `Stage` 观察者 + 扫描遮罩（E2E 扫描用例转绿）。
3. 展示层：`NavPanel` → `App` 面包屑/跳段 → `Timeline` 多轨。
4. 锚点层：`anchorFromSequence` + `resolveNativeAnchor` + `NotesPanel` 过滤 + 服务端校验口径。
5. 播控层：`Stage` props 扩展 + 播控 UI（与 2–4 无依赖，可并行）。
6. 退役层：删除时间轴模块、CLI 废弃、`feedback-md` 改造、README 更新。
7. 全量：`npm run typecheck` → `npm run build` → `TMPDIR="$HOME/tmp" npm test`。

---

## 13. 风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| `PlayerInternals.TimelineSequenceObserverContext` 属内部 API，升级可能移除 | 序列功能整体失效 | 能力探测 + 单轨降级 + 版本锁定 + §3.2 备选机制；升级时重跑 §1 探针 |
| 扫描期间项目副作用被执行多次（effects、请求） | 被审工程观感/性能 | 扫描使用**同一个** Player（不双挂载）；遮罩可见、可跳过；扫描上限与超时 |
| 超大工程（数万帧）扫描过慢 | 进入合成卡顿 | 扫描分块 + 进度 + 跳过；`max(2000ms, 帧数×8ms)` 超时；目录未完成时功能仍可用 |
| 结构键随同级增删而变 | 原生锚点被判 `sequence-moved`/`sequence-missing` | 这是期望的"结构变化需复核"语义；文案明确"原序列/相对帧保留" |
| 多序列同帧重叠（交叉淡化） | 面包屑与"当前序列"歧义 | 取后开始者 + tooltip 列出全部；过滤按最内层 |
| 用户工程 `<Series>` 内使用 `premount`/`trim` 组合 | 窗口推导复杂 | 公式已覆盖 trim/rate/嵌套（§3.5 实测），并用 `getCurrentFrame()` 自校验 |
| 删除 `timeline` API 字段影响外部脚本 | 兼容性 | 本地工具、无外部契约；README 同步；§14-U7 可选保留空对象一版 |

---

## 14. 待裁决未定项（步骤 1 指挥官裁决）

| # | 问题 | 推荐 | 备选 |
| --- | --- | --- | --- |
| U1 | 采集机制：Player 观察者 vs 自建 Provider | **Player 观察者**（与 Player 自身注册路径一致，代码最少） | 自建 `SequenceRegistrationContext` + `SequenceManagerProvider` |
| U2 | 完整清单策略：切换合成时全帧扫描 vs 仅惰性发现 | **扫描一次 + 实时合并**（零配置即完整，1 帧序列也可发现） | 仅惰性（树随播放增长） |
| U3 | 新锚点编码：`shotId = "seq:" + key` vs 新增 `frameAnchor.sequenceKey` 字段 | **`seq:` 前缀**（零 schema 变更、零迁移、天然分流） | 新字段（更显式，但要改校验与旧版兼容） |
| U4 | `actId` 取值 | **恒 `null`**（原生序列无幕语义） | 顶层序列序号（需要额外定义"幕"） |
| U5 | 播控按钮：沿用 `btn-prev-shot/next-shot` 改语义 vs 新增 testid | **沿用并改语义**（组/段两级保留，DOM 变动最小） | 新增 `btn-prev-sequence/next-sequence` |
| U6 | 静音默认值 | **默认静音**（审阅不打扰） | 默认有声 |
| U7 | `/api/meta`、`/api/health` 的 timeline 字段 | **直接删除**（彻底退役，测试同步改） | 保留空对象一版（兼容外部脚本） |
| U8 | 锁定区间时跳到区间外 | **保留锁 + `data-stale` 提示**（不打断用户意图） | 自动解锁 |
| U9 | 是否新增 `[` / `]` 上一段/下一段快捷键 | **不加**（避免与输入框/既有快捷键冲突） | 加 |
| U10 | 旧意见在 `feedback.md` 的分组顺序改为「首帧 → shotId」 | **接受**（时间轴退役后无表可依） | 保留旧顺序需要额外持久化 |

### 14.1 指挥官裁决（2026-12-02，已冻结）

经总指挥复核，**U1–U10 全部采纳本文推荐口径并冻结**，作为步骤 2（测试设计 + 红测开发）与步骤 3（开发设计 + 实现转绿）的唯一契约依据：

- U1 `PlayerInternals.TimelineSequenceObserverContext` 观察者 + 能力探测降级；
- U2 切合成时受控全帧扫描一次 + 实时快照持续合并（支持跳过与超时保护）；
- U3 原生序列锚点采用 `shotId = "seq:" + 结构键`、`shotRelativeFrame = frame - absFrom`、`actId = null`、`actRelativeFrame = null`（零 schema 变更、旧 `feedback.json` 零迁移）；
- U4 `actId` 恒 `null`；
- U5 沿用 `btn-prev-act/next-act/btn-prev-shot/next-shot` 改语义为组/段两级跳转；
- U6 默认静音（`initiallyMuted={true}`），运行期通过 `PlayerRef.mute()/unmute()` 与 `mutechange` 同步；
- U7 直接删除 `/api/meta` 与 `/api/health` 中的 timeline 相关字段；
- U8 锁定区间时手动跳到区间外保留锁并标记 `data-stale` 提示；
- U9 不新增 `[`/`]` 快捷键；
- U10 `feedback.md` 分组顺序统一为「首帧升序 → `shotId` 字典序」。

---

## 15. 验收清单（步骤 4 全量验证逐条核对）

**R11-SEQ-01**

1. 打开含 3 层嵌套 + `<Series>` + 隐藏 + 1 帧 + 条件渲染的 `sequences` 夹具，扫描结束后大纲出现全部可见序列，层级与源码一致。
2. 同一工程不传任何配置、不引入 `@remotion/studio`、`git diff <项目>/src/` 为空。
3. 快照中 `showInTimeline={false}` 的节点不出现，其子节点上移显示。
4. 页面刷新后结构键不变；`data-testid=outline-sequence` 数量稳定。

**R11-SEQ-02**

5. 大纲折叠/展开、帧范围、角标、搜索、实时高亮、点击 `seekTo(absFrom)` 全部可用。
6. 顶栏 `breadcrumb-path` 随帧变化，嵌套时显示 `A / B / C`，无序列时 `—`。
7. 「上一组/下一组/上一段/下一段」边界符合 §4.3（首尾禁用、起点回本段、无序列禁用）。

**R11-SEQ-03**

8. 多轨序列块可点击跳转；深度 > 2 收敛到第 3 行；整栈高度 ≤ 46px。
9. 自由拖拽轨、意见刻度、跨轨播放头行为与 v0.3.0 一致。
10. 零序列合成回退单轨，无任何时间轴提示。

**R11-SEQ-04**

11. 新建意见写入 `shotId = "seq:<key>"`、`actId = null`、`shotRelativeFrame = abs - absFrom`。
12. 无序列/间隙时写入合成级哨兵锚。
13. 旧 `feedback.json` 字节不变、可读、不被标"需复核"。
14. 「仅看当前序列」按最内层序列过滤，无命中时禁用。

**R11-SEQ-05**

15. 主路径不再读取 `timeline.json`；`review/timeline.json` 存在时无提示条。
16. `--timeline <不存在路径>` 正常启动、退出码 0、stderr 含一次性废弃提示。
17. 不传 `--timeline` 时行为一致。

**R11-PLAYER-01…03**

18. 倍速 0.5/1/1.5/2 生效（相同墙钟时长下帧前进比例约 0.5/1/1.5/2）。
19. 全局循环在末尾回绕；区间锁定在 `[in, out]` 内循环；清除后回全片。
20. 1 帧序列/`duration=1` 合成下区间锁定被拒且不抛错。
21. 静音按钮切换 `isMuted()`，`aria-pressed` 与图标同步。

**回归**

22. 元素点选、精确 JSX 定位、台账（交接/替代/撤回/完成回执）、任意画幅、`--review-dir` 隔离全部不回归。
23. `npm run typecheck`、`npm run build`、`TMPDIR="$HOME/tmp" npm test` 全绿，0 失败 0 跳过，无 console error / pageerror。
