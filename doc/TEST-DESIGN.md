# vibe-review 测试用例设计（TDD 红阶段 · 仅设计）

> 本文件**只做测试设计，不含任何测试代码**。目标是先定义「可观察契约」与「会抓到 bug 的用例」，
> 再据此实现（红 → 绿）。
>
> 阅读约束：设计过程中**未读取** `vibe-motion-reviewer-workbench/src/`、`bin/`、`design.md`、`README.md`；
> 所有用例只锚定产品需求（R1–R8 + HTTP 契约）与只读夹具的可观察事实。
>
> **夹具说明（后续更新）**：本文件早期版本把外部项目 `../project/how-we-see` 当作夹具来源。
> 现在的测试套件**不依赖任何仓库外项目**——集成与 E2E 使用仓库内的 `test/fixtures/mini` 与
> `test/fixtures/e2e`，示例项目 `examples/review-animation` 已**纳入 `npm test`**
> （`test/e2e/example-review.test.ts` 用真实 CLI 打开它），不再只是手工验收。
> 下文出现的 `how-we-see` 具体帧号/合成名属于**历史设计记录**，实际断言已按仓库内夹具重写，
> 见 [测试复现指南](../test/README.md)与[测试环境](../test/ENVIRONMENT.md)。

---

## 0. 设计原则与分层

### 0.1 只锚定可观察契约

每条用例的断言只能落在以下四类「外部可观察面」上：

| 观察面 | 具体内容 |
| --- | --- |
| 进程面 | CLI 的 stdout / stderr 文本、退出码、监听套接字、信号行为 |
| 网络面 | HTTP 状态码、响应体 JSON 结构、响应头（Host/Origin 拒绝时） |
| 磁盘面 | `<项目>/review/feedback.json`、`feedback.md` 的内容与字节 |
| 浏览器面 | 用户可见的角色 / 可见文本 / 画布像素 / 交互后可见状态变化 |

**禁止**在用例中出现：内部模块路径、函数名、类名、CSS 类名、内部状态字段名。

### 0.2 三层定义

| 层 | 运行方式 | 覆盖对象 |
| --- | --- | --- |
| **单元** | `node --test`，纯函数输入 → 输出 | 坐标换算、CSS 路径、Markdown 渲染、帧锚定重算、路径穿越判定 |
| **集成** | 启动 CLI / HTTP 服务，断言 stdout、HTTP、磁盘 | CLI 参数与退出码、HTTP 契约、持久化、安全、并发 |
| **E2E** | Playwright（`chromium`）驱动真实浏览器 | 渲染、播放、点选、高亮、坐标与窗口无关性 |

E2E 使用仓库锁定的 `playwright` 开发依赖。安装方式见[测试环境](../test/ENVIRONMENT.md)。

### 0.3 优先写「抓 bug」而非「覆盖率高」

每个用例都对应一个**具体会出错的失败模式**（见 §12 的「防的失败」列）。
纯函数用例专门覆盖最容易写错的分支：半开区间边界、`nth-child` 兄弟索引 vs 同类型索引、
URL 编码穿越、浮点舍入、空输入。

---

## 1. 夹具与环境约束（影响可测性的关键事实）

**当前夹具（仓库内，测试实际使用）**：

| 套件 | 路径 | 内容 |
| --- | --- | --- |
| 集成 | `test/fixtures/mini` | 1 合成 `Mini-16x9`，1920×1080×90f |
| E2E | `test/fixtures/e2e` | 3 合成；主合成 `Rich-16x9` 1280×720×300f，含 SVG / `<text>`+`<tspan>` / `<Img>` / 全屏背景 / 透明叠层 / `data-review-id` |
| 手工验收 | `examples/review-animation` | 1 合成 `ReviewDemo-16x9`，1920×1080×390f，第一幕 90 帧、第二幕 300 帧。**已纳入 `npm test`**（`example-review.test.ts` 真实 CLI 验收），仍可手工启动看效果 |

**以下为历史记录**：本文件早期版本以外部项目 `../project/how-we-see` 为只读夹具，已知事实（保留供对照，**不再作为测试前提**）：

| 事实 | 值 |
| --- | --- |
| Composition 总数 | 15（`HowWeSee-16x9`、`HowWeSee-3x4`、`Scene-S0`…`Scene-S5`、`HowWeSee-Act1to3-16x9`、`HowWeSee-Act4to5-16x9`、`RetinaConeDetail`、`RetinaSampling`、`EyeModelPreview`、`EyeAnatomyPair`、`InteriorScene`） |
| 主成片 | `HowWeSee-16x9`，2560×1440，30fps，7396 帧 |
| 入口 | `src/index.tsx`（registerRoot） |
| 分幕合成 | `Scene-S0`…`Scene-S5` 在 `Folder「分幕精调」` 内 |

镜头帧区间（由 `src/episode/timeline.ts` 的 `durationFrames` 顺序累加得出，供 E2E 定点）：

| 镜头 | 幕 | 绝对帧 [start, end) | 用途 |
| --- | --- | --- | --- |
| S00a | 0 | [0, 306) | 含 `<Img>` 拼图 `public/images/puzzle-original.png` |
| S00c | 0 | [372, 492) | 含拼图缺块动画 |
| S09 | 3 | [3474, 4302) | 含 SVG `<text>「初级视觉皮层 <tspan>V1</tspan>」` |
| S11 | 4 | [4572, 5812) | 夹具现有 feedback.json 指向 5084 帧 |
| Act2 区间 | 2 | [1176, 2952) | 含 `width="2560" height="1440"` 全屏 `radialGradient` 背景 rect（面积 100%） |

**重要冲突（详见 §14-A/B）**：夹具 `review/feedback.json` **已存在**，且 schema 与本产品完全不同
（旧：`aspect/frame/shotId/act/timecode/x/y/category:"动效/节奏"`；
新：`compositionId/frameAnchor/fingerprint/category:"motion"/severity/agentReply/verifiedAt`）。
同时任务要求夹具只读。因此**所有涉及写入的集成用例（R6/R7-SEC-04）必须在夹具的临时副本上执行**，
绝不在夹具原目录写入；用例需在 `beforeEach` 把夹具 `src/`、`package.json`、`remotion.config.ts`
复制到 `~/tmp/`（禁止 `/tmp/`）下的独立临时目录后再启动服务。

---

## 2. R1 启动与 CLI

| 用例 ID | 类型 | 前置条件 | 操作 | 期望结果 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| R1-CLI-01 | 集成 | 传入一个不存在的目录路径 | `vibe-review /no/such/dir` | 退出码 ≠ 0；stderr 含可读错误（指出目录不存在），不打印服务地址 | P0 |
| R1-CLI-02 | 集成 | 临时目录存在但**无 `package.json`** | `vibe-review <tmpdir>` | 退出码 ≠ 0；错误指出缺少 `package.json` | P0 |
| R1-CLI-03 | 集成 | 有 `package.json`，但 `src/` 下四种入口都不存在 | `vibe-review <tmpdir>` | 退出码 ≠ 0；错误指出找不到入口 | P0 |
| R1-CLI-04 | 集成 | 夹具临时副本（含 `src/index.tsx`） | `vibe-review <dir> --no-open` | 进程启动；stdout 出现匹配 `^http://127\.0\.0\.1:\d+` 的地址 | P0 |
| R1-CLI-05 | 集成 | R1-CLI-04 已启动 | ① 连接 `127.0.0.1:<port>`；② 连接本机非回环 IP 或 `0.0.0.0:<port>` | ① 成功；② 连接被拒（证明只绑定回环，未监听 `0.0.0.0`） | P0 |
| R1-CLI-06 | 集成 | 指定 `--port 5921` | `vibe-review <dir> --port 5921 --no-open` | 打印地址端口为 `5921`，且仅该端口被监听 | P0 |
| R1-CLI-07 | 集成 | 先用测试自身占用端口 N，再启动 | `vibe-review <dir> --port N` | 非零退出或可读错误提示端口被占用；不静默改用其他端口 | P1 |
| R1-CLI-08 | 集成 | 传入 `--no-open` | 启动并观察子进程 | 未拉起系统浏览器（无 `open`/`xdg-open` 子进程） | P1 |
| R1-CLI-09 | 集成 | 传入 `--help` | `vibe-review --help` | 退出码 0；stdout 含用法，并列出 `--port`、`--force`、`--no-open`、`--help` | P1 |
| R1-CLI-10 | 集成 | 首次运行已生成缓存产物 | 记录缓存 mtime → 加 `--force` 再启动 → 比较 mtime | 带 `--force` 时缓存被重新生成（mtime 变新）；不带时复用旧缓存（mtime 不变） | P2 |
| R1-CLI-11 | 集成 | 无任何参数 | `vibe-review` | 退出码 ≠ 0；stdout/stderr 打印用法 | P1 |
| R1-CLI-12 | 集成 | 从夹具父目录用**相对路径** `../project/how-we-see`（副本）启动 | `vibe-review <relative> --no-open` 后请求 `GET /api/meta` | 成功启动；`meta.projectDir` 为规范化后的**绝对路径** | P1 |
| R1-CLI-13 | 集成 | 传入未知参数 `--foo` | `vibe-review <dir> --foo` | 非零退出；错误指出未知参数（不静默忽略） | P2 |
| R1-CLI-14 | 集成 | 四个临时项目，入口分别为 `src/index.ts`、`.jsx`、`.js`、`.tsx` | 分别启动 | 四种入口都能被识别并成功启动 | P1 |
| R1-CLI-15 | 集成 | 传入的路径是**文件**而非目录 | `vibe-review <some/file.ts>` | 非零退出；可读错误 | P2 |
| R1-CLI-16 | 集成 | 服务已启动 | 发送 `SIGINT` | 进程在有限时间内退出；端口被释放（可再次绑定） | P2 |

**为什么这样测**：R1 的失败几乎都发生在「参数解析 / 目录校验 / 监听地址」三处。
R1-CLI-05 是安全与可用性的核心，必须用「连接非回环地址被拒」来反证，而不是相信日志文字。

---

## 3. R2 渲染与播放

> E2E 默认在 `HowWeSee-16x9` 上进行，舞台逻辑尺寸 2560×1440。

| 用例 ID | 类型 | 前置条件 | 操作 | 期望结果 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| R2-COMP-01 | E2E | 工作台已打开 | 打开 Composition 选择器（列表/下拉） | 列出全部 **15** 个 Composition，且包含 `HowWeSee-16x9`、`Scene-S0`…`Scene-S5` | P0 |
| R2-COMP-02 | E2E | 选中 `HowWeSee-16x9` | 等待渲染稳定 | 舞台出现非空画面；画面宽高比 ≈ 2560:1440（16:9） | P0 |
| R2-COMP-03 | E2E | 选中 `HowWeSee-16x9`，点击「播放」 | 等待约 1 秒，读取当前帧号两次 | 帧号随时间递增 | P0 |
| R2-COMP-04 | E2E | 已暂停于帧 F | 依次点「下一帧」「上一帧」 | 帧号变为 F+1，再回到 F；暂停状态不自增 | P0 |
| R2-COMP-05 | E2E | 选中 `HowWeSee-16x9` | 点击时间轴约 50% 处 | 跳到约 `duration*0.5` 帧（容差 ±2%） | P0 |
| R2-COMP-06 | E2E | 选择器可用 | 切换到 `Scene-S0` 与 `Scene-S5` | 均能渲染出非空画面（分幕合成可独立播放） | P1 |
| R2-COMP-07 | E2E | 已跳到第 0 帧 | 点「上一帧」 | 帧号保持 0，不出现负帧 | P2 |
| R2-COMP-08 | E2E | 已跳到最后一帧（7395） | 点「下一帧」 | 帧号不超过 `duration-1`，不越界 | P2 |
| R2-COMP-09 | E2E | 选中 `HowWeSee-16x9` | 读取帧率 / 总帧显示 | 显示 30fps、总帧 7396（或等价正确值） | P2 |
| R2-COMP-10 | E2E | 已选中 `HowWeSee-16x9` 且点选模式开启 | 在播放中点击时间轴 | 跳帧成功；点选模式不被误触发（不因点时间轴产生指纹） | P1 |

**为什么这样测**：R2 的典型 bug 是「只发现部分 Composition」「暂停时逐帧方向反了」「时间轴映射用 CSS 像素而非比例」。
R2-COMP-10 专门抓「点选命中层覆盖全屏导致时间轴/控件点不动」这一常见事故。

---

## 4. R3 元素点选（核心）

> 指纹字段按需求拆解为：`tagName`、`text`、`attributes`（含 `fill`/`stroke`/`src`/`class`）、
> `cssPath`、`bbox`（组合坐标）、`sourceLocation`（file/line/column，可 null）、`dataReviewId`（可无）。
> 指纹通过「保存后读 `feedback.json` 中该 note 的 fingerprint」或「UI 中可见的指纹面板」观察。

| 用例 ID | 类型 | 前置条件 | 操作 | 期望结果 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| R3-PICK-01 | E2E | 已渲染 `HowWeSee-16x9` | 打开「点选模式」开关 | 开关进入可观察的激活态（状态变化/光标提示），页面不报错 | P0 |
| R3-PICK-02 | E2E | 点选模式激活 | 鼠标悬停到画面内一个明显元素上 | 出现高亮框；移动到另一元素后高亮框跟随变化 | P1 |
| R3-PICK-03 | E2E | 位于 S09 [3474,4302) 某帧 | 点击一个 SVG 图形元素 | 指纹 `tagName` 为 `circle`/`path`/`rect` 等真实 SVG 标签 | P0 |
| R3-PICK-04 | E2E | 位于 S09 内某帧（画面含「初级视觉皮层 V1」） | 点击该标题文字 | 指纹 `text` 包含「初级视觉皮层」与/或「V1」（去空白后） | P0 |
| R3-PICK-05 | E2E | 点选模式激活 | 点击一个带填充的 SVG 元素 | 指纹 `attributes` 含 `fill`（值非空）；命中 `stroke`/`class` 等实际存在的属性时一并捕获 | P0 |
| R3-PICK-06 | E2E | 位于 S00a [0,306)（含拼图 `<Img>`） | 点击拼图图片 | 指纹 `tagName` 为 `img`，`attributes.src` 指向 `puzzle-original.png` | P1 |
| R3-PICK-07 | E2E | 点选模式激活 | 点击一个深层嵌套元素 | 指纹 `cssPath` 为从舞台根到该元素的 `nth-child` 路径，逐级可回放到同一元素 | P0 |
| R3-PICK-08 | E2E | 浏览器窗口宽 1280，舞台逻辑 2560×1440 | 点击舞台右半区某元素 | 指纹 `bbox` 处于 2560×1440 坐标系（`x/width` 可超过 1280），不是 CSS 像素 | P0 |
| R3-PICK-09 | E2E | 点选模式激活 | 点击画面空白处（命中层自身） | 不产生「覆盖层自身」的指纹；结果为下方真实元素或明确的「无可选元素」提示 | P0 |
| R3-PICK-10 | E2E | 位于 Act2 全屏背景帧 [1176,2952) | 点击背景大面积区域 | 不选中面积 > 80% 的元素（被跳过）；落到更小的前景元素或明确拒绝 | P0 |
| R3-PICK-11 | E2E | 画面中存在 opacity≈0 的隐藏元素（需合成夹具，见 §13-2） | 点击该元素位置 | 不选中完全透明元素；落到下方可见元素或拒绝 | P1 |
| R3-PICK-12 | E2E | 位于 S09 内某帧，标题「初级视觉皮层 V1」 | 点击两个词之间的空隙 | 选中该标题文本元素，而非穿透到背后元素 | P0 |
| R3-PICK-13 | E2E | 位于 S09 内（内容被 `<Sequence>` 包裹） | 点击元素 | 指纹 `sourceLocation` 含文件路径与行、列（非 null） | P1 |
| R3-PICK-14 | E2E | 点击舞台根级、无 `<Sequence>` 包裹的元素 | 点击 | `sourceLocation` 为 `null`，且不抛错 | P2 |
| R3-PICK-15 | E2E | 使用合成夹具，元素带 `data-review-id="hero-title"` | 点击该元素 | 指纹 `dataReviewId` 为 `hero-title` | P1 |
| R3-PICK-16 | E2E | 点选模式激活 | 连续点击元素 A、B、C | 三次都产出指纹，且模式始终保持激活（可继续标注） | P0 |
| R3-PICK-17 | E2E | 点击含多行/多空白的文字元素 | 查看指纹 `text` | 文本被规范化（去首尾与多余空白），仍保留可辨识原文 | P1 |
| R3-PICK-18 | E2E | 关闭点选模式 | 点击画面元素 | 不产生指纹（回到普通浏览行为） | P2 |

**为什么这样测**：R3 是产品核心，失败模式集中在：
命中层抢走事件（R3-PICK-09）、大面积/透明元素误选（R3-PICK-10/11）、
文字空隙穿透（R3-PICK-12）、坐标用错单位（R3-PICK-08）、选一次就退出（R3-PICK-16）。

---

## 5. R4 坐标系

| 用例 ID | 类型 | 前置条件 | 操作 | 期望结果 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| R4-COORD-01 | 集成 | 服务运行于临时夹具副本 | 通过 `POST /api/feedback` 新建一条带 `bbox` 的意见（元素位于画面中心） | `feedback.json` 中存的是**组合坐标**（中心 ≈ x=1280, y=720），与任何视口像素无关 | P0 |
| R4-COORD-02 | E2E | 窗口宽 1280 时在画面中心元素上标注 | 把窗口改为 1920 宽并重载页面 | 同一条意见在画面上仍指向同一元素位置（视觉重合，偏差在容差内） | P0 |

> 坐标换算纯函数用例见 §11.1（COORD-01…07）。

**为什么这样测**：坐标系错误的典型表现是「窗口一变，标记漂移」。R4-COORD-02 用真实 resize 抓这类 bug，
纯函数用例把换算公式的边界（letterbox、偏移、越界）单独钉死。

---

## 6. R5 帧锚定

| 用例 ID | 类型 | 前置条件 | 操作 | 期望结果 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| R5-FRAME-01 | 集成 | 服务运行于夹具副本；在 S11 [4572,5812) 的绝对帧 5084 新建意见 | 读取该 note 的 `frameAnchor` | 同时含：绝对帧 5084、`shotId="S11"`、镜头内相对帧 5084−4572=512、`actId=4`、幕内相对帧 = 5084−4572（幕 4 从 S11 起） | P0 |
| R5-FRAME-02 | E2E | 已有一条 shotId=S11、absoluteFrame=5084 的意见；把夹具副本的 S00 时长改短 200 帧后重启 | 打开工作台查看该意见 | UI **显式**提示「需人工复核」，不得静默错位到其它帧 | P0 |
| R5-FRAME-03 | 集成 | 已有意见的 `shotId` 在改动后的时间轴中被删除 | 重启并打开 | 该意见标「需人工复核」；原 `shotId`/绝对帧保留展示，不被覆盖 | P1 |

> 帧锚定重算纯函数用例见 §11.4（FRAME-01…06）。

**为什么这样测**：R5 的价值在于「项目改动后不静默错位」。R5-FRAME-02 必须验证**可见提示**，
而不是只验证内部标记——静默重定位是最危险的行为。

---

## 7. R6 意见与持久化

> 所有写操作在夹具**临时副本**上执行（§1）。Note 字段以需求 R6 为准。

| 用例 ID | 类型 | 前置条件 | 操作 | 期望结果 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| R6-NOTE-01 | 集成 | 服务运行 | `POST /api/feedback` 提交完整字段，读返回与文件 | 返回对象含 `id`、`status`、`createdAt`、`updatedAt`、`compositionId`、`frameAnchor`、`fingerprint`、`category`、`text`、`severity`、`agentReply`、`verifiedAt` | P0 |
| R6-NOTE-02 | 集成 | 服务运行 | `POST` 一条新意见（无 id） | 返回落盘后的 Note（含服务端生成的 `id` 与时间戳）；`feedback.json` 数组 +1 | P0 |
| R6-NOTE-03 | 集成 | 已存在某 id 的意见 | `POST` 携带该 id、修改 `text` | 返回更新后的 Note；文件中该条被更新，数组长度不变 | P0 |
| R6-NOTE-04 | 集成 | 已存在某 id | `DELETE /api/feedback/:id` | 该条从文件消失，返回成功状态 | P0 |
| R6-NOTE-05 | 集成 | 文件中有 N 条 | `GET /api/feedback` | 返回 `{notes: Note[]}`，长度与内容与文件一致 | P0 |
| R6-NOTE-06 | 集成 | 任意写操作完成后 | 直接读取 `<项目>/review/feedback.json` | 为合法 JSON，且与 API 返回一致（无半写、无损坏） | P0 |
| R6-NOTE-07 | 集成 | 任意写操作完成后 | 读取 `<项目>/review/feedback.md` | 文件被重新生成，内容反映最新一次写入 | P0 |
| R6-NOTE-08 | 集成 | 两条意见分别属 S09 与 S11 | 读取 `feedback.md` | 按镜头分组：出现各自镜头的分组标题，两条落在对应分组 | P1 |
| R6-NOTE-09 | 集成 | 一条带元素指纹的意见 | 读取 `feedback.md` 对应条目 | 该条含：源码位置、元素描述、CSS 路径、包围盒、意见原文 | P0 |
| R6-NOTE-10 | 集成 | 状态为 `open` 的意见 | 依次置为 `fixed`、`verified` | 每次转换成功并持久化；`updatedAt` 变化 | P1 |
| R6-NOTE-11 | 集成 | 状态为 `open` 的意见 | 直接置为 `verified`（跳过 `fixed`）或 `verified → open` | 按状态机规则被拒绝（4xx）或以明确规则处理；不得静默接受非法转换 | P2 |
| R6-NOTE-12 | 集成 | 新建一条 `fingerprint: null` 的整帧意见 | `POST` 后读文件与 md | 合法保存；md 中该条标注「整帧」而非空白元素描述 | P1 |
| R6-NOTE-13 | 集成 | `text` 为 10000 字 | `POST` 后读文件与 md | 成功保存；JSON 与 md 不截断、不崩溃、不破坏结构 | P2 |
| R6-NOTE-14 | 集成 | 10 个并发 `POST` | 并发提交后读文件 | 10 条全部落盘；JSON 完整无损坏；无丢失 | P0 |
| R6-NOTE-15 | 集成 | `review/feedback.json` 预置为非法 JSON | 启动服务并 `GET /api/feedback` | 不崩溃；按明确策略（备份/重建/报错）处理并给出可读反馈 | P1 |
| R6-NOTE-16 | 集成 | 项目内 `review/` 目录不存在 | 首次 `POST` | 自动创建 `review/` 并写入 `feedback.json` 与 `feedback.md` | P1 |
| R6-NOTE-17 | 集成 | `category`/`severity` 取非法值（如 `category:"foo"`、`severity:"high"`） | `POST` | 被拒绝（4xx），文件不被写入非法值 | P2 |

> Markdown 渲染纯函数用例见 §11.3（MD-01…08）。

**为什么这样测**：R6 的高风险点是「每次写入同时重生成 md」「并发不损坏 JSON」「md 不因特殊字符破表」。
这些用文件字节与并发用例直接抓。

---

## 8. R7 安全

| 用例 ID | 类型 | 前置条件 | 操作 | 期望结果 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| R7-SEC-01 | 集成 | 服务运行 | 发送 `Host: evil.example` 的 `GET /api/meta` | 返回 403/400，不返回项目信息 | P0 |
| R7-SEC-02 | 集成 | 服务运行 | 发送 `Origin: http://evil.example` 的 `POST /api/feedback` | 返回 403/400；`feedback.json` 未新增 | P0 |
| R7-SEC-03 | 集成 | 服务运行 | 请求 `GET /../../etc/passwd` 与 `GET /%2e%2e/%2e%2e/etc/passwd` | 返回 403/404；响应体不含系统文件内容 | P0 |
| R7-SEC-04 | 集成 | 记录夹具副本所有 `src/**` 文件的哈希 | 完成一轮增删改查后重新计算哈希 | 所有源码文件字节不变（「被审项目源码永不被写入」） | P0 |
| R7-SEC-05 | 集成 | 服务运行 | `Host: 127.0.0.1:<port>` 的 `GET /api/meta` | 放行，返回 200 | P1 |
| R7-SEC-06 | 集成 | 服务运行 | `Host: localhost:<port>` 的请求 | 放行（`localhost` 视为回环） | P2 |
| R7-SEC-07 | 集成 | 服务运行 | 无 `Origin` 头的 `GET /api/feedback`（如 curl 默认） | 放行只读请求 | P2 |

> 路径穿越判定纯函数用例见 §11.5（PATH-01…10）。

**为什么这样测**：DNS rebinding 与跨站写是本地服务最常见的两类攻击面（R7-SEC-01/02）；
路径穿越必须同时测明文与 URL 编码两种（R7-SEC-03）；R7-SEC-04 用哈希从「结果」反证不写源码。

---

## 9. R8 v1 范围

| 用例 ID | 类型 | 前置条件 | 操作 | 期望结果 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| R8-SCOPE-01 | E2E | 工作台已打开 | 查看画幅相关控件 | ~~仅支持 16:9；无竖屏/3:4 切换入口（或明确禁用并提示）~~ **已被 R9-ASPECT-01 取代（v0.3.0 解除画幅门禁，任意合法尺寸可选且可渲染）** | P2（历史） |
| R8-SCOPE-02 | 集成 | 服务运行 | 枚举已知 MCP 相关端点（如 `/mcp`、`/sse`） | 均不存在（纯文件交接），返回 404 | P2 |
| R8-SCOPE-03 | 集成 | 服务运行 | 新建整帧意见（`fingerprint:null`） | 见 R6-NOTE-12，v1 支持整帧意见 | P1 |

---

## 10. HTTP 契约

> 契约来自需求「必须暴露的 HTTP 契约」。与 R6 有重叠的语义用例以 R6 为准，本节聚焦**协议层**（状态码、结构、边界）。

| 用例 ID | 类型 | 前置条件 | 操作 | 期望结果 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| HTTP-01 | 集成 | 服务运行 | `GET /api/meta` | 200；JSON 含 `projectName`(string) 与 `projectDir`(绝对路径 string) | P0 |
| HTTP-02 | 集成 | 无任何意见 | `GET /api/feedback` | 200；JSON 为 `{notes: []}`（空数组合法） | P0 |
| HTTP-03 | 集成 | 服务运行 | `POST /api/feedback` 合法 body | 200/201；响应体为落盘后的 `Note`（含 `id`、`createdAt`、`updatedAt`） | P0 |
| HTTP-04 | 集成 | 服务运行 | `POST /api/feedback`，body 为非法 JSON | 4xx；`feedback.json` 不变 | P1 |
| HTTP-05 | 集成 | 服务运行 | `POST /api/feedback`，缺少必填 `text` | 4xx；返回可读校验错误 | P1 |
| HTTP-06 | 集成 | 服务运行 | `DELETE /api/feedback/<不存在的 id>` | 404；文件不变 | P2 |
| HTTP-07 | 集成 | 服务运行 | `GET /api/health` | 200（任意 body） | P0 |
| HTTP-08 | 集成 | 服务运行 | `POST /api/feedback` 携带未知字段 | 忽略或拒绝，但不得破坏 Note 结构 / 不得写坏文件 | P2 |
| HTTP-09 | 集成 | 服务运行 | `POST /api/feedback` 的 `Content-Type` 非 JSON | 4xx 或正确解析——行为明确且一致（不出现 500） | P2 |

---

## 11. 纯函数用例（输入 → 输出）

> 这一节是后续最容易写错的地方，单独给出显式输入/输出。
> 实现时这些纯函数可以导出到任意模块，测试**只通过其可导入的纯函数入口**验证，不依赖内部类名。

### 11.1 坐标换算（viewport ↔ composition）

契约：给定舞台在视口中的位置与尺寸、组合逻辑尺寸、指针视口坐标，输出组合坐标；
反向换算同理。坐标必须与窗口大小无关。

| 用例 ID | 类型 | 前置条件（输入） | 操作 | 期望结果（输出） | 优先级 |
| --- | --- | --- | --- | --- | --- |
| COORD-01 | 单元 | stage `{left:0,top:0,width:2560,height:1440}`，comp `2560×1440`，指针 `(1280,720)` | 视口→组合 | `(1280,720)` | P0 |
| COORD-02 | 单元 | stage `{left:0,top:0,width:1280,height:720}`（等比缩小一半），指针 `(640,360)` | 视口→组合 | `(1280,720)` | P0 |
| COORD-03 | 单元 | stage `{left:100,top:50,width:1280,height:720}`，指针 `(740,410)` | 视口→组合 | `(1280,720)`（先减偏移再缩放） | P0 |
| COORD-04 | 单元 | 窗口 1000×1000，内容 16:9 以 letterbox 居中（stage 实际 1000×562.5，上下黑边） | 点击黑边内一点 | 映射到内容区域对应组合坐标；黑边区域按明确规则（clamp 或标记越界） | P1 |
| COORD-05 | 单元 | 指针落在 stage 左侧外 `left-10` | 视口→组合 | clamp 到 `0`，或返回「越界」标记——二者取一且稳定 | P1 |
| COORD-06 | 单元 | 组合坐标 `(1280,720)`，stage `{0,0,1280,720}` | 组合→视口 | `(640,360)` | P1 |
| COORD-07 | 单元 | stage 宽 1280 显示 2560 组合，指针 `(1,1)` | 视口→组合 | 结果为浮点（≈2,2）或按明确舍入规则取整；同一规则在正反向一致 | P2 |

### 11.2 CSS 路径生成（nth-child）

契约：输入 DOM 树与目标元素，输出「从舞台根到目标」的 `tag:nth-child(n)` 路径。
`nth-child` 是**兄弟索引（含所有元素节点）**，不是同类型索引。

| 用例 ID | 类型 | 前置条件（输入） | 操作 | 期望结果（输出） | 优先级 |
| --- | --- | --- | --- | --- | --- |
| CSSPATH-01 | 单元 | 根 `div` 下第 2 个元素为 `svg` | 生成 | `div:nth-child(2)`（根直接子元素） | P0 |
| CSSPATH-02 | 单元 | 某父节点下依次为 `rect, g, text`，目标是第 3 个 `text` | 生成 | `...> text:nth-child(3)`（按兄弟序号，而非同类型第 1 个） | P0 |
| CSSPATH-03 | 单元 | 目标为 `svg > g:nth-child(2) > circle:nth-child(1)` | 生成 | `svg:nth-child(k) > g:nth-child(2) > circle:nth-child(1)` | P0 |
| CSSPATH-04 | 单元 | 目标即舞台根 | 生成 | 返回 `""` 或根标记（明确且稳定），不抛错 | P1 |
| CSSPATH-05 | 单元 | 父节点含文本节点与元素节点混合 | 生成 | 只对元素节点计数（文本节点不占 nth-child） | P1 |
| CSSPATH-06 | 单元 | 生成的路径 | 在源 DOM 上 `querySelector` 回放 | 精确命中同一元素（唯一） | P0 |

### 11.3 Markdown 渲染（feedback.md）

契约：输入 `notes[]`（含镜头/幕分组信息），输出人读 Markdown。

| 用例 ID | 类型 | 前置条件（输入） | 操作 | 期望结果（输出） | 优先级 |
| --- | --- | --- | --- | --- | --- |
| MD-01 | 单元 | `notes = []` | 渲染 | 有标题与「暂无意见」类提示；无表格数据行 | P1 |
| MD-02 | 单元 | 一条整帧意见（`fingerprint:null`） | 渲染 | 该条标注「整帧」，不渲染空的元素描述/包围盒 | P0 |
| MD-03 | 单元 | 一条带指纹意见（源码位置、描述、CSS 路径、bbox、原文齐全） | 渲染 | 该条同时包含五类信息，且原文完整出现 | P0 |
| MD-04 | 单元 | 两条意见分属 S09、S11 | 渲染 | 按镜头分组，组内按帧号升序 | P1 |
| MD-05 | 单元 | 意见文本含 `|` 与换行 | 渲染 | 表格不被破坏（`|` 转义或换行转 `<br>`）；解析出的行数正确 | P0 |
| MD-06 | 单元 | 10000 字文本 | 渲染 | 全文保留，不截断 | P2 |
| MD-07 | 单元 | 同一输入渲染两次 | 渲染 | 两次输出字节完全相同（幂等） | P1 |
| MD-08 | 单元 | 帧号 5084 @30fps | 渲染时间码 | `02:49.14`（mm:ss.ff，ff 为帧） | P2 |

### 11.4 帧锚定重算

契约：输入某意见的 `{shotId, absoluteFrame}` 与**新的**镜头表（起点/时长/所属幕），
输出 `{shotRelativeFrame, actId, actRelativeFrame, needsReview}`。

| 用例 ID | 类型 | 前置条件（输入） | 操作 | 期望结果（输出） | 优先级 |
| --- | --- | --- | --- | --- | --- |
| FRAME-01 | 单元 | 时间轴不变；`{S11, 5084}` | 重算 | `shotRelativeFrame=512`、`actId=4`、`needsReview=false` | P0 |
| FRAME-02 | 单元 | S11 起点后移 100 帧；`absoluteFrame=5084` 仍在新区间内 | 重算 | 相对帧按新起点重算；`needsReview` 依据「绝对帧是否仍落在 S11 内」判定 | P0 |
| FRAME-03 | 单元 | 新时间轴中 S11 被删除 | 重算 | `needsReview=true`；`shotId` 保留原值，不被清空 | P0 |
| FRAME-04 | 单元 | S11 时长缩短，使 5084 越出 `[start,end)` | 重算 | `needsReview=true` | P0 |
| FRAME-05 | 单元 | `absoluteFrame` 恰等于镜头 `end`（半开区间） | 重算 | 判定为**不属于**该镜头（`needsReview=true` 或归入下一镜头），不落在两者之间 | P1 |
| FRAME-06 | 单元 | 幕边界变动（S11 所在幕起点变化） | 重算 | `actRelativeFrame` 按新幕起点重算，且 `actId` 正确 | P1 |

### 11.5 路径穿越判定

契约：输入请求路径与根目录，输出 `{allowed, resolvedPath}`。必须处理明文、URL 编码、反斜杠、符号链接。

| 用例 ID | 类型 | 前置条件（输入） | 操作 | 期望结果（输出） | 优先级 |
| --- | --- | --- | --- | --- | --- |
| PATH-01 | 单元 | `"assets/app.js"`，root=`/proj/public` | 判定 | `allowed=true`，resolved=`/proj/public/assets/app.js` | P0 |
| PATH-02 | 单元 | `"../secret.txt"` | 判定 | `allowed=false` | P0 |
| PATH-03 | 单元 | `"a/../../secret.txt"` | 判定 | `allowed=false`（规范化后越界） | P0 |
| PATH-04 | 单元 | `"%2e%2e%2fsecret.txt"` | 判定 | 先解码再判定 → `allowed=false` | P0 |
| PATH-05 | 单元 | `"/etc/passwd"`（绝对路径） | 判定 | `allowed=false`（拒绝绝对路径） | P0 |
| PATH-06 | 单元 | `"a/./b/c.png"` | 判定 | `allowed=true`，resolved 已规范化（无 `./`） | P1 |
| PATH-07 | 单元 | root 下某符号链接指向 root 外文件 | 判定 | `allowed=false`（用 realpath 解析后仍在 root 内） | P1 |
| PATH-08 | 单元 | `"..\\secret.txt"`（Windows 反斜杠） | 判定 | `allowed=false`（跨平台一致拒绝） | P1 |
| PATH-09 | 单元 | `""`（空路径） | 判定 | 映射到 index，`allowed=true` | P2 |
| PATH-10 | 单元 | 合法但**不存在**的文件 `"assets/none.png"` | 判定 | `allowed=true`（路径合法），由上层返回 404 | P2 |

---

## 12. 边界与对抗用例（防的失败）

> 本节是**对抗子集索引**：用例 ID 与上文一致，**不重复计数**。
> 每一行标明它专门防的失败，便于实现阶段优先保障。

| 用例 ID | 防的失败 | 优先级 |
| --- | --- | --- |
| R1-CLI-05 | 误绑 `0.0.0.0`，把本地服务暴露到局域网 | P0 |
| R1-CLI-07 | 端口冲突时静默换端口，用户访问到错误实例 | P1 |
| R1-CLI-13 | 未知参数被静默忽略，配置写错却「看起来正常」 | P2 |
| R1-CLI-16 | 退出后端口泄漏，下次启动失败 | P2 |
| R2-COMP-10 | 命中层覆盖全屏，时间轴/控件点不动 | P1 |
| R3-PICK-08 | 坐标用 CSS 像素存盘，换窗口后全部漂移 | P0 |
| R3-PICK-09 | 点空白选中透明覆盖层本身，产生无意义指纹 | P0 |
| R3-PICK-10 | 全屏背景光晕被选中，用户永远点不到真正的元素 | P0 |
| R3-PICK-11 | 透明/隐藏元素被选中 | P1 |
| R3-PICK-12 | 文字空隙穿透到背后元素，标注张冠李戴 | P0 |
| R3-PICK-16 | 选一次就退出点选模式，无法连续标注 | P0 |
| R4-COORD-02 | 窗口 resize 后意见位置漂移 | P0 |
| R5-FRAME-02 | 项目改动后意见静默错位到别的帧 | P0 |
| R6-NOTE-06 | 写入非原子，产生半截 JSON | P0 |
| R6-NOTE-14 | 并发写互相覆盖 / 文件损坏 | P0 |
| R6-NOTE-15 | 旧/损坏 feedback.json 导致服务崩溃 | P1 |
| R6-NOTE-17 | 非法枚举值落盘，污染后续渲染 | P2 |
| R7-SEC-01 | DNS rebinding 读取本地项目信息 | P0 |
| R7-SEC-02 | 跨站伪造写意见 | P0 |
| R7-SEC-03 | `../` 明文或编码穿越读取系统文件 | P0 |
| R7-SEC-04 | 审阅工具反向写入被审项目源码 | P0 |
| MD-05 | 意见文本含 `|`/换行，破坏 md 表格结构 | P0 |
| FRAME-05 | 半开区间边界处理错误，帧归属错一帧 | P1 |
| PATH-04 | 只挡明文 `../`，漏掉 URL 编码穿越 | P0 |
| PATH-08 | 只挡 `/`，漏掉 Windows `\` 穿越 | P1 |
| R6-NOTE-13 | 超长意见被截断或撑爆渲染 | P2 |

---

## 13. 无法验证的需求（在没有实现时无法写成可观察断言）

> 如实列出。这些**不会**被写成「能过的假测试」，而是标注为「需实现后或需合成夹具才能验证」。

1. **R3「覆盖层自身不可选」的精确断言**
   覆盖层是本产品的内部实现细节，其 DOM 标记/类名未知，且被禁止读取实现。
   在不读实现的前提下，只能做**间接断言**（R3-PICK-09：点空白不产生「全屏透明层」指纹，
   且结果要么是真实元素、要么是明确拒绝），无法精确证明「被排除的正是覆盖层节点」。

2. **R3「面积超过 80%」的精确阈值边界**
   夹具里没有恰好 79%/81% 的元素，且夹具只读。要验证阈值，必须**合成夹具**（自建一个含
   79%/81% 面积元素的临时 Remotion 项目）。另外「面积」的语义（bbox 面积 / 含透明区 / 圆形如何算 /
   `>` 还是 `>=`）需求未定义（见 §14-E），无法先写死期望。

3. **R3「完全透明 opacity ≈ 0」**
   夹具中没有 opacity≈0 的可见命中目标，且 `≈` 的阈值未定义（见 §14-F）。需合成夹具 + 明确定义阈值后才能断言。

4. **R3「data-review-id 捕获」**
   夹具中**不存在任何** `data-review-id` 元素（已确认）。E2E 无法在只读夹具上验证，只能通过合成夹具（R3-PICK-15）验证。

5. **R3「最近 `<Sequence>` 的源码位置」的正确性**
   运行期 DOM 反查 JSX 源码位置依赖 source map 或构建期插桩。若构建未带该能力，`sourceLocation`
   合法地为 `null`——此时无法区分「实现缺失」与「本帧确实无 Sequence」。只能断言「在已知被 Sequence 包裹的帧上非 null」（R3-PICK-13），
   无法覆盖所有路径。

6. **R5「幕 ID / 幕内相对帧」的发现来源**
   需求未说明「幕」从何而来（`Series` 结构？命名约定？源码解析？）。夹具的幕由 `Series` 表达，
   但产品能否/如何推导未定义。只能断言字段**存在且自洽**（R5-FRAME-01），无法断言「推导算法正确」。

7. **R1 `--force`「忽略缓存重新打包」**
   「缓存」的存放位置与形态（磁盘/内存/构建产物）未定义。只能通过缓存文件 mtime 间接观察（R1-CLI-10）；
   若实现使用内存缓存或位置未知，则该条退化为不可观察。

8. **R8「不做 MCP」**
   负向需求。只能检查若干已知 MCP 端点不存在（R8-SCOPE-02），无法证明「绝对没有任何 MCP 能力」。

---

## 14. 需求歧义与缺口

> 按对测试设计的冲击排序。标 **[阻断]** 的会影响「能否在不违反约束的前提下测」。

- **A. [阻断] 只读夹具 vs 持久化写入**
  R6 要求把意见写入 `<项目>/review/feedback.json`，但任务把夹具设为只读、且禁止修改 `project/how-we-see/`。
  测试必须改为「夹具临时副本」策略，但**副本的范围**未定义：只复制 `src/` 与 `package.json` 够不够？
  Remotion 打包是否需要 `public/`（38M）、`node_modules/.remotion`、`out/`（47M）？副本缺少依赖时打包会失败，
  进而让所有集成/E2E 用例假失败。需要明确「可写副本的最小构成」。

- **B. [阻断] 夹具已有 feedback.json 且 schema 不兼容**
  夹具 `review/feedback.json` 已存在，字段为 `aspect/frame/shotId/act/timecode/x/y/category:"动效/节奏"`，
  与本产品 Note schema（`compositionId/frameAnchor/fingerprint/category:"motion"/severity/agentReply/verifiedAt`）
  完全不同。vibe-review 读到旧文件时：**迁移？覆盖？报错？** 需求未定义。测试若在副本上直接运行，
  结果取决于这个未定义行为。

- **C. [阻断] 「源码永不被写入」中「源码」的边界**
  `review/feedback.json` 与 `feedback.md` 位于项目目录内。若把 `review/` 也算「源码」，则 R6 与 R7 直接矛盾。
  需要明确「源码」= 入口可达的 JS/TS/JSX/CSS 等，而 `review/` 是受控输出目录。

- **D. 元素指纹的精确 schema 未定义**
  R3 只列举了「至少包含」的语义项，未给出字段名与类型。R6 的 Note 只说「元素指纹（可为 null）」。
  测试需要假定字段名（本设计假定 `tagName/text/attributes/cssPath/bbox/sourceLocation/dataReviewId`）。
  这属于**需求缺口**：应在实现前把指纹 schema 写死，否则测试与实现会各写一套。

- **E. 「面积超过画面 80%」的语义**
  「面积」是元素 bbox 占舞台面积，还是含透明像素的实际覆盖？旋转/圆形/描边如何算？
  阈值是 `>` 还是 `>=`？80% 以谁为分母（组合尺寸还是视口）？

- **F. 「完全透明 opacity ≈ 0」的阈值**
  `≈` 没有数值。且 opacity 可能来自祖先 `opacity`、`fill-opacity`、CSS 动画中间值。判定应取有效不透明度还是元素自身属性？

- **G. 点标题空隙「选中该标题」的粒度**
  标题若是 `<text>` 内含多个 `<tspan>`（夹具正是「初级视觉皮层 <tspan>V1</tspan>」），
  「选中该标题」指父 `<text>` 还是命中的 `<tspan>`？指纹 `text` 取合并文本还是单个 tspan？

- **H. R5「四重帧信息」与列出的五项不符**
  原文说「四重帧信息：绝对帧、镜头 ID、镜头内相对帧、幕 ID、幕内相对帧」——实际列了 **5** 项。
  是「四重」计数笔误，还是「绝对帧 + 镜头锚 + 幕锚」三组共五值？影响字段校验用例。

- **I. 帧锚定的优先级策略未定义**
  「项目改动导致绝对帧不再落在记录的镜头内」时，重算以**绝对帧**为准还是以**镜头内相对帧**为准？
  镜头起点平移时，意见应跟随绝对帧（画面内容可能变）还是跟随相对帧（镜头内位置不变）？两种策略结果不同。

- **J. R2「所有 Composition」的范围**
  是否包含 `Folder` 分组内的合成（夹具的 `Scene-S0…S5` 在 `Folder` 内）？需要 `defaultProps` 的合成
  （`Scene-S0` 需 `minAct/maxAct`）能否在没有显式 props 时渲染？「15 个」是否包含参考合成？

- **K. R1 入口发现规则与 Remotion 惯例冲突**
  R1 规定入口是 `src/index.{tsx,ts,jsx,js}`，但 Remotion 的入口常由 `remotion.config.ts` 或
  `package.json` script 指定，未必在 `src/`。同时 R1 又要求「缺 `package.json` 非零退出」——
  Remotion 项目是否强制需要 `package.json`？两条规则的关系需澄清。

- **L. 端口与地址细节**
  默认端口是多少？`--port` 被占用时的行为（报错 vs 自动换端口）未定义。
  「只监听 127.0.0.1」是否也接受 `::1`（IPv6 回环）？`localhost` 解析到 `::1` 时是否算回环？

- **M. R7 的 Origin 策略**
  浏览器直接打开 `http://127.0.0.1:port` 时同源请求可能无 `Origin`；curl 默认也无 `Origin`。
  是否「无 Origin 的只读放行、写操作要求同源」？跨站写要挡，但同源无 Origin 的写要不要挡？

- **N. R6 状态机细节**
  `open → fixed → verified | rejected`：`rejected` 只能从 `fixed` 来，还是也能从 `open` 来？
  `verified`/`rejected` 能否回退？删除是否受状态限制？`verifiedAt` 在 `verified` 之外的取值（null？）。

- **O. category / severity 的取值与旧数据映射**
  R6 用英文枚举（`layout/copy/color/motion/timing/other`、`blocker/normal/nit`），
  夹具旧数据用中文（`动效/节奏`）。是否需要映射？`other` 与旧值的对应关系？

- **P. feedback.md 的分组与无锚定意见**
  「按镜头分组」的键用 `shotId` 还是 `act`？`fingerprint:null` 或 `shotId` 缺失（无法锚定）的意见归到哪一组？
  分组顺序（按幕、按帧）未定义。

- **Q. 坐标精度与包围盒语义**
  组合坐标是整数还是浮点？包围盒是元素的 `getBoundingClientRect` 经缩放换算，还是取 SVG `getBBox`？
  四舍五入规则（`floor/round`）会影响 R3-PICK-08 与 R4 的精确断言。

- **R. 点选模式与播放/时间轴交互**
  点选模式下点击时间轴/播放按钮，是跳帧还是被当作选中？「保持点选模式」是否意味着控件点击也不退出？
  R2-COMP-10 正是此歧义的测试化。

- **S. R8「只做 16:9」与多画幅夹具**
  夹具同时有 `HowWeSee-3x4`（1440×1920）。v1 只做 16:9 时，非 16:9 的 Composition 应**隐藏**、
  **禁用**还是**照常可选**？「组合坐标」是否特指所选 Composition 的宽高？

- **T. HTTP POST 的新建/更新与 id 归属**
  `POST /api/feedback`「新建或更新」：`id` 由客户端生成还是服务端生成？客户端携带未知 id 时是新建还是 404？
  并发更新同一条时采用后写覆盖（last-write-wins）还是版本冲突检测？

- **U. sourceLocation 的实现可达性**
  「最近的 `<Sequence>` 的源码位置」要求从运行期 DOM 反查 JSX 源码行列，这通常需要 source map 或
  Babel/插件插桩。需求未说明允许哪种机制，直接影响该字段能否非 null，也影响可测性（见 §13-5）。

---

## 15. 用例分布统计

> 统计口径：每个用例 ID 计一次；§12 为对抗子集索引，不重复计数。

| 需求/模块 | 用例数 | 其中单元 | 其中集成 | 其中 E2E |
| --- | --- | --- | --- | --- |
| R1 CLI | 16 | 0 | 16 | 0 |
| R2 渲染与播放 | 10 | 0 | 0 | 10 |
| R3 元素点选 | 18 | 0 | 0 | 18 |
| R4 坐标系 | 2 | 0 | 1 | 1 |
| R5 帧锚定 | 3 | 0 | 2 | 1 |
| R6 意见与持久化 | 17 | 0 | 17 | 0 |
| R7 安全 | 7 | 0 | 7 | 0 |
| R8 v1 范围 | 3 | 0 | 2 | 1 |
| HTTP 契约 | 9 | 0 | 9 | 0 |
| 纯函数 §11 | 37 | 37 | 0 | 0 |
| **合计** | **122** | **37** | **54** | **31** |

按优先级（合计 122）：

| 优先级 | 数量 | 占比 |
| --- | --- | --- |
| P0 | 61 | ≈50% |
| P1 | 37 | ≈30% |
| P2 | 24 | ≈20% |

**最关键的 5 条**（若只能先写 5 条，选这些）：

1. **R3-PICK-08** — 包围盒用组合坐标而非 CSS 像素；错则所有意见随窗口漂移，产品核心失效。
2. **R3-PICK-12** — 点标题词间空隙不能穿透；错则标注张冠李戴，评审意见指错元素。
3. **R5-FRAME-02** — 项目改动后必须显式提示人工复核；错则静默错位，意见被贴到错误的帧。
4. **R7-SEC-04** — 被审项目源码永不被写入；错则审阅工具反向破坏被审项目，后果最严重。
5. **R6-NOTE-14** — 并发写入不损坏 JSON；错则一次多人/多标签评审就丢数据。

（次关键：R1-CLI-05 只绑回环、R6-NOTE-07 每次写入重生成 md、PATH-04 编码穿越。）
