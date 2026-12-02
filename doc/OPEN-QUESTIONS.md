# 待决问题（Open Questions）

> 这些问题**必须在写测试代码之前定下来**。每条给出：问题、为什么重要、可选项、我的建议。
> 建议不等于决定——请逐条确认或改判，然后在「决定」栏填结果。

---

## Q1 端口被占用时的行为

**问题**：`--port 5921` 被占用时，报错退出还是自动换端口？

**为什么重要**：当前实现会静默换端口。如果用户书签了 `5921`，静默跑到 `5922` 会访问到错误实例。

**选项**
- A. 显式指定 `--port` 失败即报错；未指定时自动找空闲端口
- B. 一律自动换端口
- C. 一律报错

**建议**：A。显式意图被满足，隐式默认仍可用。

**决定**：**采纳 A（v1 已实现）。** 显式 `--port <n>` 被占用 → 报错退出（`端口 <n> 已被占用；请换一个 --port 或关闭占用进程`），不静默换端口；未指定端口时先试默认 4400，被占用才回退系统空闲端口（`listen(0)`）。
**核对位置**：`src/server/index.ts:565`（`DEFAULT_PORT = 4400`）、`src/server/index.ts:567-588`（`listen()`：`EADDRINUSE` 时 `desired === undefined` 才回退，否则 reject）、`bin/vibe-review.mjs:9-11,37-44`（参数与用法）、`test/integration/cli.test.ts`。

---

## Q2 测试写入落在哪里（阻断级）

**问题**：夹具 `project/how-we-see` 只读，但 R6 要求写 `review/feedback.json`。怎么测？

**为什么重要**：直接写会污染夹具；复制整个夹具要拷 38M `public/` + 47M `out/`，且复制到 `~/tmp` 后 **`node_modules` 解析会断链**（webpack 从项目目录向上找，`~/tmp` 下没有 Remotion 依赖），所有集成/E2E 会假失败。

**选项**
- A. 新增 `--review-dir <path>`（或环境变量 `VIBE_REVIEW_DIR`），把写入重定向到临时目录，完全不碰夹具
- B. 复制夹具到 `~/tmp`，用符号链接接回 `node_modules`
- C. 在仓库内建一个专用测试夹具项目（自带 `node_modules` 软链）

**建议**：A。最小侵入，R7-SEC-04（源码不被写）也更好证明——真实夹具一个字节都不碰。

**决定**：**采纳 A（v1 已实现，阻断项已解除）。** 新增 `--review-dir <path>`，并以环境变量 `VIBE_REVIEW_DIR` 兜底；默认仍为 `<项目>/review`。
写入边界按审计收紧为两种合法位置：**① 项目内 `<项目>/review` 受控树（含子目录）；② 项目外隔离输出目录**。拒绝项目根、项目内其它子目录（`src/`、`scripts/`、`public/` 等），以及「名义在项目内、realpath 逸出」或「名义在外、realpath 落回源码区」的符号链接情形。判定一律基于 realpath。
测试侧：夹具复制到 `<home>/tmp` 下唯一目录运行，仓库内夹具只读。
**核对位置**：`src/server/project.ts:80-84`（覆盖逻辑）、`src/server/project.ts:404-457`（`assertReviewDirOutsideSource`）、`src/server/project.ts:463-484`（`assertContainedOutputFiles`）、`bin/vibe-review.mjs:13-14,45-46`、`test/integration/fixtures-selftest.test.ts`、`test/integration/cache-isolation.test.ts`。

---

## Q3 读到旧版 / 不兼容的 `feedback.json`

**问题**：夹具里已有一份 schema 完全不兼容的 `review/feedback.json`（旧字段 `aspect/frame/shotId/act/timecode/x/y/category:"动效/节奏"`）。启动时怎么办？

**为什么重要**：静默覆盖会丢用户数据；静默迁移容易写错；直接崩溃体验差。

**选项**
- A. 报错退出，提示加 `--force-reset` 才清空重建
- B. 自动迁移旧字段到新 schema
- C. 忽略旧文件，从空开始（旧文件重命名备份）

**建议**：A。迁移逻辑只跑一次却要写对，性价比低；报错让用户自己决定。

**决定**：**采纳 A，且 reset 具备可恢复性（v1 已实现，阻断项已解除）。** 读到旧版/不兼容数据 → 启动失败，列出不兼容字段，**原文件字节不变**；提示加 `--force-reset`。
`--force-reset` 的行为是**可恢复 reset**：先把原文件复制到 `~/tmp/vibe-review-reset-<时间戳>-<随机>/`，复制后**逐字节比对校验**；校验或备份失败则抛错、保留原件、不写入；备份成功后才清空重建。
不做自动迁移（选项 B 否决）。运行期 `GET /api/feedback` 遇到旧格式同样返回 500 + 提示，不静默覆盖。
**核对位置**：`src/server/feedback-store.ts:31-44`（`LegacyFeedbackError`）、`src/server/feedback-store.ts:52-70`（`backupForReset`：复制 + 字节校验）、`src/server/feedback-store.ts:78-113`（`readNotes` 逐条校验）、`src/server/index.ts:101-115`（启动分支）、`src/server/index.ts:354-359`（读接口 500）、`test/integration/legacy.test.ts`。

---

## Q4 入口发现规则

**问题**：只查 `src/index.{tsx,ts,jsx,js}` 够不够？Remotion 项目的入口也可能由 `remotion.config.ts` 的 `setEntryPoint()` 或 npm script 指定。

**为什么重要**：查不到入口 = 直接启动失败。

**选项**
- A. 按上述顺序查 `src/`，找不到再读 `remotion.config.ts` 的 `setEntryPoint`
- B. 只查 `src/`
- C. 强制用 `--entry <path>` 参数

**建议**：A（先按约定查，再读配置兜底）。

**决定**：**采纳 A，并新增 `--entry` 显式覆盖（v1 已实现）。** 发现顺序：`--entry <path>`（须存在且是文件，否则报错）→ `src/index.{tsx,ts,jsx,js}` → `remotion.config.{ts,js,mjs}` 中 `setEntryPoint('…')` 的字符串字面量（正则抓取，解析失败即忽略，不引入 TS 解析器）→ 报错退出。
**核对位置**：`src/server/project.ts:116-136`（`findEntryPoint`）、`src/server/project.ts:138-156`（`readEntryFromRemotionConfig`）、`bin/vibe-review.mjs:16,47-48`、`test/integration/cli.test.ts`、`test/integration/cache-isolation.test.ts`（不同 `--entry` 不得共用缓存）。

---

## Q5 是否接受 IPv6 回环

**问题**：`localhost` 可能解析到 `::1`。只绑 `127.0.0.1` 时，浏览器访问 `localhost:4400` 可能连不上。

**选项**
- A. 同时绑 `127.0.0.1` 与 `::1`
- B. 只绑 `127.0.0.1`，打印的地址也用 `127.0.0.1`
- C. 只绑 `127.0.0.1`，但 Host 头接受 `localhost`

**建议**：B + C 的组合：只绑 IPv4 回环，打印 IPv4 地址，Host 校验接受 `localhost`。

**决定**：**采纳 B + C（v1 已实现）。** 只 `listen(…, '127.0.0.1')`，不绑 `0.0.0.0`、不绑 `::1`；启动打印的地址固定为 `http://127.0.0.1:<port>`；Host 白名单接受 `127.0.0.1` / `localhost` / `::1` / `[::1]`。
**核对位置**：`src/server/index.ts:583`（绑定地址）、`src/server/index.ts:172`（打印地址）、`src/server/api.ts:16`（`ALLOWED_HOSTNAMES`）、`src/server/api.ts:29-33`、`test/integration/cli.test.ts`（R1-CLI-05 连非回环被拒）、`test/integration/security.test.ts`（R7-SEC-05/06）。

---

## Q6 「全部 Composition」的范围（阻断级，与 R8 冲突）

**问题**：R2 要求列出全部 15 个合成（含 `HowWeSee-3x4`），R8 说 v1 只做 16:9。两者矛盾。

**为什么重要**：测试 `R2-COMP-01` 与 `R8-SCOPE-01` 直接打架。

**选项**
- A. 全部列出，非 16:9 的置灰不可选并标注「v1 仅支持 16:9」
- B. 只列 16:9 的（测试改为断言 14 个）
- C. 全部可选（放弃「只做 16:9」的约束）

**建议**：A。既满足「能发现全部」，又明确 v1 边界。

**决定**：**采纳 A（v1 已实现，阻断项已解除）。** 下拉框**列出全部合成**（含 Folder 内、含非 16:9），非 16:9 的 `disabled` 并标注「（v1 仅支持 16:9）」。
宽高比判定用 `|w/h − 16/9| < 0.01`，**不看 id 命名**。默认选中顺序：16:9 中 `-16x9` 结尾 → 16:9 中非 `Scene-` 开头 → 第一个 16:9。
服务端 `pickDefault` 仅按 id 模式挑选（不判画幅），画幅门禁在 UI 层完成；两者分工需注意：服务端 `defaultCompositionId` 不保证是 16:9。
**核对位置**：`src/ui/App.tsx:86-90`（`isSupportedAspect`）、`src/ui/App.tsx:92-101`（`pickDefault`）、`src/ui/App.tsx:288-296`（`<option disabled>`）、`src/server/index.ts:556-563`、`test/e2e/render.test.ts`。

**后续（v0.3.0）**：画幅门禁已解除，见 [R9-ASPECT-01](ui-nav-and-aspect-design.md#37-兼容与-r8-scope-01-口径演进)。可选性唯一条件是尺寸合法（正的整数有限数），任意画幅均可选、可渲染；本段裁决仅作历史记录，不再代表当前行为。

---

## Q7 「面积 > 80%」的精确语义

**问题**：
- 分母是组合尺寸还是视口？
- 是 `>` 还是 `>=`？
- 面积取包围盒面积，还是含透明像素的实际覆盖？圆形怎么算？

**为什么重要**：决定哪些元素会被跳过，直接影响能否点到目标。

**建议**：包围盒面积 ÷ 组合面积，严格 `>`，80%。

**决定**：**采纳建议（v1 已实现）。** 分母为**组合尺寸**（`comp.width × comp.height`），分子为元素**包围盒面积**（`getBoundingClientRect` 换算到组合坐标后的 `width × height`，即矩形包围盒，不扣透明像素、不按圆形修正），比较符严格 `>`，阈值 0.8。
**核对位置**：`src/ui/fingerprint.ts:37`（`FILLS_FRAME_RATIO = 0.8`）、`src/ui/fingerprint.ts:167-174`（`fillsFrame`）、`src/shared/geometry.ts:88-93`（`bboxArea`）、`test/e2e/pick.test.ts`。

---

## Q8 「完全透明」的阈值

**问题**：`opacity ≈ 0` 的 `≈` 是多少？是否考虑祖先 `opacity` 与 `fill-opacity`？

**建议**：取**有效不透明度**（元素自身 × 祖先链 × `fill-opacity`），阈值 `< 0.05`。

**决定**：**采纳建议（v1 已实现）。** 有效不透明度 = 元素自身 `opacity` × 祖先链（到舞台根为止）各层 `opacity` × SVG 元素自身 `fill-opacity`。判定为 `>= 0.05` 才可选中，即 `< 0.05` 视为完全透明并跳过。
注意实现取的是**计算样式快照**，不解析 CSS 动画中间值；动画途中的瞬时透明度以当帧 `getComputedStyle` 为准。
**核对位置**：`src/ui/fingerprint.ts:38`（`MIN_OPACITY = 0.05`）、`src/ui/fingerprint.ts:151-165`（`effectiveOpacity`）、`src/ui/fingerprint.ts:53`、`src/ui/fingerprint.ts:197`。

---

## Q9 标题含 `<tspan>` 时选谁

**问题**：夹具里是 `<text>初级视觉皮层 <tspan>V1</tspan></text>`。点「初级视觉皮层」与「V1」之间的空隙，选中父 `<text>` 还是命中的 `<tspan>`？

**建议**：向上归并到最近的 `<text>`，`text` 字段取合并后的完整文本（「初级视觉皮层 V1」）。

**决定**：**采纳建议，并限定归并范围（v1 已实现）。** 命中 `<tspan>` 时向上归并到最近的 `<text>`，`text` 取父 `<text>` 的 `textContent` 规范化结果（即合并全文）。归并**只对 SVG `<tspan>` 生效**；HTML 元素原地返回，避免一路爬到容器或 `html` 产生无意义指纹（实测踩过）。
**核对位置**：`src/ui/fingerprint.ts:230-241`（`climbToTextRoot`，仅 `tspan` 上溯）、`src/ui/fingerprint.ts:60`（调用点）、`src/ui/fingerprint.ts:306-308`（`normalizeText`）、`test/e2e/pick.test.ts`。

---

## Q10 源码位置的实现机制

**问题**：从运行期 DOM 反查 JSX 源码行列，需要 source map 或构建期插桩。需求没限定用哪种。

**为什么重要**：决定 `sourceLocation` 能否非 null，也决定可测性。

**建议**：用 Remotion 自带的 `_remotionInternalStack` + `parseOriginalSourceStack`（已实测可用，需 dev 构建 + esbuild `jsxDev`）。取不到时降级为 `null`，不影响其它字段。

**决定**：**采纳建议（v1 已实现）。** 从选中 DOM 节点沿 React fiber（`__reactFiber$*`）向上，找最近的 `memoizedProps._remotionInternalStack`，交 `Internals.parseOriginalSourceStack` 解析；`<Series>` 嵌套时得到**最内层** Sequence 的位置。取不到（或解析抛错）一律返回 `null`，不抛错。
前提由构建保证：`environment: 'development'` + esbuild-loader `jsxDev: true`（否则编译成 `jsx()`，stack 只有 bundle 行号）。所有 Remotion 内部 API 收敛在单一模块，便于随版本替换。
**核对位置**：`src/ui/source-location.ts:17-38`（`sourceLocationOf`）、`src/server/bundle.ts:18-20,89,109,160`（dev + 关 lazyCompilation + `jsxDev`）、`test/e2e/pick.test.ts`（R3-PICK-13/14）。

---

## Q11 包围盒来源与取整

**问题**：用 `getBoundingClientRect()` 经缩放换算，还是 SVG 的 `getBBox()`？坐标是整数还是浮点？

**建议**：统一用 `getBoundingClientRect()` 换算到组合坐标，`Math.round` 取整。

**决定**：**采纳建议（v1 已实现）。** 包围盒统一取 `getBoundingClientRect()`（已含 CSS transform / Player 缩放），以 `stage__frame` 为基准先减 `left/top`，再按 `comp.width/stage.width`、`comp.height/stage.height` 分别缩放，`x/y/width/height` **逐项 `Math.round`** 取整为组合坐标。不混用 SVG `getBBox()`。
**核对位置**：`src/shared/geometry.ts:76-85`（`rectToCompositionBox`）、`src/shared/geometry.ts:35-72`（`viewportToComposition` / `compositionToViewport`）、`test/unit/coord.test.ts`。

---

## Q12 帧锚定重算的基准

**问题**：镜头起点平移时，意见应跟随**绝对帧**（画面内容可能变）还是跟随**相对帧**（镜头内位置不变）？

**为什么重要**：两种策略结果不同，直接决定「需人工复核」的触发条件。

**建议**：以绝对帧为准重算；若重算后不在原镜头内 → 标「需人工复核」。理由：绝对帧是用户实际看到的那一帧。

**决定**：**采纳建议（v1 已实现，绝对帧为基准）。** 读取时以 `absoluteFrame` 为准派生，绝不按相对帧跟随。判定为 8 值 outcome：`exact` / `composition-level` / `frame-in-gap` / `adoptable`（以上非错误）与 `shot-missing` / `frame-outside-shot` / `table-absent-for-real-anchor` / `table-invalid`（以上 error 级 → `needsReview=true`）。
`outcome`/`needsReview` 是**计算值，不落盘**；任何情形都返回**原值**，不改写存储；仅 `adoptable` 由用户显式采纳时才重算（`adoptAnchor`）。特别地：表被整体移除时，真实镜头锚仍报 `table-absent-for-real-anchor`，不因「没表了」而静默通过。
**核对位置**：`src/shared/frame-anchor.ts:140-247`（`AnchorOutcome` / `deriveAnchor`）、`src/shared/frame-anchor.ts:249-270`（`adoptAnchor`）、`src/ui/useNotes.ts:81`、`src/ui/NotesPanel.tsx:224,251,292-307`（复核徽标）、`test/unit/frame.test.ts`、`test/e2e/notes.test.ts`（R5-FRAME-02）。

---

## Q13 「幕」从何而来

**问题**：需求要求记录 `actId` / `actRelativeFrame`，但没说幕的边界从哪里获取。

**选项**
- A. 从项目的 `timeline.ts` 之类元数据文件读（需要约定格式）
- B. 从 `<Series>` 结构运行时推导
- C. v1 不填，字段恒为 `null`

**建议**：C 起步（字段预留），v2 再定元数据约定。理由：幕是项目私有概念，通用工具不该猜。

**决定**：**不采纳 C 原样，改判为「不推断、但接受显式供给」（v1 已实现）。** 工具永不从项目私有源码（如 `src/episode/timeline.ts`）推断镜头/幕，也永不改项目源码；改为读取**按合成 ID 分桶的显式 `timeline.json`**（默认 `<review>/timeline.json`，可用 `--timeline <path>` 覆盖），桶内含 `fps`、`shots[{shotId,start,durationInFrames,actId}]`、`acts[{actId,start,durationInFrames}]`。
行为分档：**有桶且绑定通过** → 按表填真实 `actId/actRelativeFrame`；**有桶但 `actId` 为 null 或 `acts: []`** → `actId/actRelativeFrame` 为 `null`（合法的部分供给）；**无桶/无表** → 合成级锚点（`shotId = compositionId`，`act` 全 `null`），并在 UI 显式提示「该合成无镜头表：意见只锚定到合成 + 绝对帧，改动后无法自动复核」。
结构校验（V0）在 CLI 启动时立即做，失败即退出码 1；绑定校验（V1）须等浏览器回传合成元数据（`PUT /api/compositions`）后进行，逐桶报告 `ok`/`partial`/`error`，`pending` 期间**拒绝新建意见**而非静默放行。
不变式：桶内 `shotId` 不得等于所属 `compositionId`（该字符串保留为合成级锚点哨兵）。
> 与 Q12 的联动：Q12 已定「绝对帧为基准」，因此 `timeline.json` 改版后，落在原镜头外的意见显式报复核，不静默重定位。
> **未实现/待核对**：单合成「糖衣」输入形式（顶层直接给 `{version,fps,shots,acts}`）**未实现**——`validateTimelineFile` 只接受 `{version:1, compositions:{…}}`，无归一化层；外部可执行适配器（`--timeline-adapter`）按裁决**后置**，代码中无该能力。
**核对位置**：`src/server/timeline.ts:42-106`（`loadTimelineFile` V0）、`src/server/timeline.ts:108-166`（`bindTimeline` V1）、`src/shared/validate.ts:474-533`（`validateTimelineFile`，仅多合成形状）、`src/shared/validate.ts:417-419,607-611`（不变式与哨兵）、`src/shared/frame-anchor.ts:95-138`（`anchorFromFrame`）、`src/server/api.ts:304-409`（`checkNewAnchor`）、`src/ui/App.tsx:433-466`（`TimelineBanner`）、`README.md`「时间轴」节、`test/integration/audit-regressions.test.ts`。

---

## Q14 状态机细节

**问题**：
- `rejected` 只能从 `fixed` 来，还是也能从 `open` 来？
- `verified` / `rejected` 能否回退？
- 删除是否受状态限制？
- `verifiedAt` 在非 `verified` 状态时是 `null` 还是保留旧值？

**建议**：`open → fixed → verified`，`open → rejected` 也允许；`verified` 可回退到 `open`（复核不通过）；删除不限制；`verifiedAt` 仅在 `verified` 时非 null。

**决定**：**不采纳原建议，按需求逐字收紧（v1 已实现）。** 只保留 REQUIREMENTS R6.4 明写的 `open → fixed → verified | rejected`，其中**保留 `fixed → rejected`**；**删除**建议中自行扩大的 `open → rejected`、以及 `fixed/verified/rejected → open` 等未要求的回退。
`verified`、`rejected` 为终态；同值视为合法 no-op（只改文本不改状态不被拒）；非法转换 → 400 且不落盘。`verifiedAt` 仅在 `verified` 时非 null，离开即置 `null`。**删除（DELETE）不是状态转换**，需求未限制，保持不受状态约束。
> 若后续要「复核不通过回退」，属新增需求，须先改 REQUIREMENTS 再实现。
**核对位置**：`src/shared/validate.ts:37-47`（`STATUS_TRANSITIONS`）、`src/shared/validate.ts:64-83`（`canTransition` / `validateStatusTransition`）、`src/server/api.ts:257-281`（转换与 `verifiedAt`）、`src/ui/NotesPanel.tsx:257-275`（按 `canTransition` 渲染按钮）、`test/integration/feedback.test.ts:167-196`（R6-NOTE-10/11）。

---

## Q15 无 `Origin` 头的写请求

**问题**：curl 默认不发 `Origin`。同源 fetch 也可能没有。跨站写要挡，但同源无 `Origin` 的写挡不挡？

**建议**：写操作要求 `Origin` 存在且为回环；只读请求允许无 `Origin`。理由：浏览器跨站写一定带 `Origin`，挡住它即可，不必为难命令行。

**决定**：**采纳建议，并按审计收紧为「同源 authority 一一对应」（v1 已实现）。** 只读（GET/HEAD）允许无 `Origin`；写操作（POST/PUT/DELETE）**必须**带 `Origin`，且：
- `Origin` 的 authority（`host:port`，小写）必须与服务实际端口一致（`127.0.0.1:<port>` / `localhost:<port>` / `[::1]:<port>`）；
- 还必须与**本次请求的 `Host`** 完全一致（含写法与端口），`localhost` ↔ `127.0.0.1` 互换也拒绝；
- 仅 hostname 相同不够，防同机不同端口的页面伪造写请求。
Host 本身亦须为回环，否则 403。
> 后果（已接受）：无 `Origin` 的命令行写请求（如 `curl -X POST`）会被 403；浏览器同源写正常。
**核对位置**：`src/server/api.ts:66-116`（`checkWriteOrigin`）、`src/server/api.ts:35-64`（`acceptedAuthorities` / `authorityOfHost`）、`src/server/index.ts:200-214`（写请求拦截）、`test/integration/security.test.ts`（R7-SEC-02 / 02b / 缺 Origin）。

---

## Q16 POST 的 id 语义

**问题**：
- `id` 由客户端生成还是服务端生成？
- 客户端带一个不存在的 id 时，新建还是 404？
- 并发更新同一条：后写覆盖还是版本冲突检测？

**建议**：服务端生成（客户端不带 id 即新建）；带未知 id 视为新建并采用该 id（幂等 upsert）；并发采用后写覆盖，用文件锁保证不损坏。

**决定**：**采纳建议（v1 已实现）。** `id` 由服务端生成（`crypto.randomUUID()`）；不带 id → 新建；带**已存在** id → 更新（保留原 `createdAt` 与原 `frameAnchor`，只允许改 text/severity/category/agentReply/status）；带**未知** id → 采用该 id 新建（幂等 upsert）。
新建时 `status` 恒为 `open`（忽略请求体），`verifiedAt=null`。并发：进程内串行 + **跨进程文件锁**（`O_EXCL` 锁文件，持锁做 read-modify-write），同条更新为后写覆盖（last-write-wins），锁保证不损坏、不丢整批。
> 数据一致性：JSON 为唯一真值、原子 rename 提交；MD 为幂等投影，崩溃后由下次 GET 自愈。
> **未实现/待核对**：`allowShared` 参数在 `StartOptions` 中声明但**未接线**——服务启动恒取 `.server.lock` 租约，第二实例一律被拒（无「共享模式」开关）。
**核对位置**：`src/server/api.ts:227-286`（`applyNoteInput`）、`src/server/api.ts:424-426`（`newNoteId`）、`src/server/feedback-store.ts:202-233`（`mutateNotes`：持锁 + 原子写）、`src/server/lock.ts:78-139`（`acquireLock`）、`src/server/index.ts:117-131`（单实例租约）、`test/integration/feedback.test.ts`、`test/integration/partial-failure.test.ts`。

---

## Q17 「源码」的边界（阻断级）

**问题**：`review/` 在项目目录内。它算「源码」吗？

**为什么重要**：若算，则 R6（写 `review/`）与 R7（不写源码）直接矛盾。

**建议**：明确 `review/` 是**受控输出目录**，不属于「源码」。源码 = 入口可达的 `.ts/.tsx/.js/.jsx/.css/.json` 等，排除 `review/`、`node_modules/`、`out/`、`.cache/`。

**决定**：**采纳建议（v1 已实现，阻断项已解除）。** `review/`（及 `--review-dir` 指向的任意目录）是受控输出目录，**不属于源码**。缓存键遍历源码时显式跳过 `node_modules`、`out`、`dist`、`build`、`.git`、`.cache`、`.remotion`、`review`、`public`、`raw-assets` 及所有点号目录。
`--review-dir` 的写入边界另有 realpath 校验（见 Q2），保证即便指向项目内也只可能落在 `review/` 受控树。
验收以哈希反证：一轮增删改查后被审项目 `src/` 与 `public/` 字节不变。
**核对位置**：`src/server/project.ts:344-356`（`SKIP_DIRS` 含 `'review'`）、`src/server/project.ts:404-457`（写入边界 realpath 校验）、`test/integration/acceptance.test.ts`（R7-SEC-04 字节不变）。
