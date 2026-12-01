# vibe-review 需求规格

> 本文是**唯一的需求来源**。测试与实现都必须能追溯到这里的条目。
> 版本：v1.0（2026-11-30）
> 状态：需求已冻结，其中标 ⚠️ 的条目仍有待决问题，见 [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md)。

---

## 0. 产品定义

### 一句话

`vibe-review <项目目录>` 启动一个**本地审阅工作台**：在浏览器里逐帧查看一个 Remotion 项目的成片，点选画面上的元素，把评审意见精确钉到「帧 + 元素 + 源码位置」，输出成 Agent 可读的文件。

### 它解决什么问题

用 Remotion 写视频时，作者看完成片发现问题，只能对 Agent 说「第三幕那个圆圈偏左了」。Agent 需要猜：哪个圆圈？偏多少？哪一帧？猜测的代价是返工。

本工具把这句话变成结构化数据：帧号、元素指纹、CSS 路径、源码行列、组合坐标包围盒。Agent 拿到后能直接定位到代码里的那一行。

### 它是什么 / 不是什么

| 是 | 不是 |
|---|---|
| 审阅台 | 编辑器 |
| 给审阅者用 | 给作者改代码用 |
| 输出结构化意见文件 | 输出代码变更 |
| 读取被审项目 | 修改被审项目 |
| 与 Remotion Studio 互补 | 替代 Remotion Studio |

### 核心约束

1. **被审项目的源码永不被写入。** 唯一允许写入的位置是 `<项目>/review/`（受控输出目录）。
2. **只监听回环地址。** 绝不监听 `0.0.0.0`。
3. **不需要被审项目改代码。** 不要求项目引入 `Interactive`、`data-review-id` 或任何标记。

---

## 1. 启动与 CLI（R1）

### 1.1 基本行为

- 命令：`vibe-review <project-dir>`
- 解析项目目录，启动本地服务，stdout 打印 `http://127.0.0.1:<port>`
- 默认自动打开系统浏览器

### 1.2 参数

| 参数 | 行为 |
|---|---|
| `--port <n>` | 指定端口。**被占用时报错退出，不静默换端口** ⚠️见 Q1 |
| `--force` | 忽略 bundle 缓存，强制重新打包 |
| `--no-open` | 不自动打开浏览器 |
| `--help` | 打印用法，退出码 0 |
| `--review-dir <path>` | ⚠️ 建议新增，见 Q2 |
| `--force-reset` | ⚠️ 建议新增，见 Q3 |

### 1.3 校验与失败

| 条件 | 期望 |
|---|---|
| 目录不存在 | 退出码 ≠ 0，可读错误 |
| 缺 `package.json` | 退出码 ≠ 0，可读错误 |
| 找不到入口文件 | 退出码 ≠ 0，可读错误 |
| 无参数 | 退出码 ≠ 0，打印用法 |
| 未知参数 | 退出码 ≠ 0，指出未知参数 |
| 传入的是文件而非目录 | 退出码 ≠ 0，可读错误 |

### 1.4 入口发现

按顺序查找：`src/index.tsx`、`src/index.ts`、`src/index.jsx`、`src/index.js`。

⚠️ 见 Q4：Remotion 项目的入口也可能由 `remotion.config.ts` 或 npm script 指定。

### 1.5 监听地址

- 只绑定 `127.0.0.1`
- 必须能用「连接非回环地址被拒」反证，而不是只看日志
- ⚠️ 见 Q5：是否接受 `::1`

---

## 2. 渲染与播放（R2）

- 发现被审项目里的**全部** Composition，可切换
- 选中后在浏览器里渲染出来
- 播放、暂停、逐帧前后移动、点击时间轴跳转到任意帧
- 帧号显示、时间码显示（`mm:ss.ff`）
- 边界：第 0 帧点「上一帧」不越界；最后一帧点「下一帧」不越界

⚠️ 见 Q6：「全部 Composition」是否包含 Folder 内合成、参考合成；v1 只做 16:9 时非 16:9 的合成如何呈现。

---

## 3. 元素点选（R3，核心）

### 3.1 交互

- 有开关进入/退出「点选模式」
- 悬停高亮光标下的元素
- 点击产出一个**元素指纹**
- **选完保持点选模式**，可连续标注多个元素
- 关闭点选模式后，点击画面不产生指纹

### 3.2 元素指纹（字段名已冻结）

```ts
type ElementFingerprint = {
  tagName: string;                    // 'circle' | 'text' | 'img' | 'div' ...
  text: string | null;                // 规范化后的文本内容
  attributes: Record<string, string>; // 至少含 fill / stroke / src / class（存在时）
  cssPath: string;                    // 从舞台根到该元素的 nth-child 路径
  bbox: {x: number; y: number; width: number; height: number};  // 组合坐标
  sourceLocation: {file: string; line: number; column: number} | null;
  dataReviewId: string | null;        // 元素上的 data-review-id（若有）
};
```

> 字段名以本文为准。实现必须对齐，不得自行改名。

### 3.3 负向规则（不可选中）

| 规则 | 说明 |
|---|---|
| 覆盖层自身 | 点选模式叠加的透明命中层不可被选中 |
| 面积 > 画面 80% | 铺满全屏的背景/光晕应被跳过，落到更小的前景元素 |
| 完全透明 | `opacity ≈ 0` 的元素不可被选中 |
| 词间隙穿透 | 点标题两个词之间时，应选中该标题，而非背后的元素 |

⚠️ 见 Q7（80% 的语义与阈值）、Q8（透明的阈值）、Q9（`<tspan>` 的归属粒度）。

### 3.4 源码位置

- 取**最近的 `<Sequence>`** 的源码位置（文件、行、列）
- 取不到时为 `null`，且不得抛错

⚠️ 见 Q10：实现机制未定（source map / 构建期插桩）。

---

## 4. 坐标系（R4）

- **所有存盘坐标都是组合坐标**（如 2560×1440），与浏览器窗口大小无关
- 改变窗口尺寸后，同一条意见指向的画面位置不变
- 包围盒来源与取整规则见 Q11

---

## 5. 帧锚定（R5）

### 5.1 记录内容

一条意见记录**五值**（原文档写「四重」是笔误）：

```ts
{
  absoluteFrame: number;      // 全片绝对帧
  shotId: string;             // 镜头 ID，如 'S11'
  shotRelativeFrame: number;  // 镜头内相对帧
  actId: number | null;       // 幕 ID
  actRelativeFrame: number | null;  // 幕内相对帧
}
```

### 5.2 重算与提示

- 项目改动后，按新的镜头表重算相对帧
- 若绝对帧不再落在记录的镜头内，或该镜头已被删除 → **UI 必须显式提示「需人工复核」**
- **不得静默错位**到别的帧
- 原 `shotId` / 绝对帧必须保留展示，不被覆盖

⚠️ 见 Q12：重算基准（绝对帧 vs 相对帧）、Q13（幕的推导来源）。

---

## 6. 意见与持久化（R6）

### 6.1 数据模型（字段名已冻结）

```ts
type Note = {
  id: string;
  status: 'open' | 'fixed' | 'verified' | 'rejected';
  createdAt: string;          // ISO 8601
  updatedAt: string;
  compositionId: string;
  frameAnchor: {
    absoluteFrame: number;
    shotId: string;
    shotRelativeFrame: number;
    actId: number | null;
    actRelativeFrame: number | null;
  };
  fingerprint: ElementFingerprint | null;  // null = 整帧意见
  category: 'layout' | 'copy' | 'color' | 'motion' | 'timing' | 'other';
  text: string;
  severity: 'blocker' | 'normal' | 'nit';
  agentReply: string | null;
  verifiedAt: string | null;
};
```

### 6.2 操作

- 新增、编辑、删除、列表
- 持久化到 `<项目>/review/feedback.json`
- **每次写入同时重新生成 `<项目>/review/feedback.md`**（人读版）

### 6.3 feedback.md 要求

- 按镜头分组
- 每条含：源码位置、元素描述、CSS 路径、包围盒、意见原文
- 整帧意见（`fingerprint: null`）标注「整帧」，不渲染空的元素描述
- 文本含 `|` 或换行时不得破坏表格结构
- 同一输入渲染两次字节相同（幂等）

### 6.4 状态机

`open` → `fixed` → `verified` | `rejected`

⚠️ 见 Q14：`rejected` 能否从 `open` 来、能否回退、删除是否受状态限制。

### 6.5 健壮性

- 并发写入不损坏 JSON、不丢数据
- 写入必须原子（无半截文件）
- `review/` 不存在时自动创建
- 非法枚举值被拒绝，不落盘

⚠️ 见 Q3：读到旧版/不兼容的 `feedback.json` 时如何处理。

---

## 7. 安全（R7）

| 要求 | 说明 |
|---|---|
| Host / Origin 校验 | 拒绝非回环来源（防 DNS rebinding、跨站写） |
| 路径穿越防护 | 拒绝 `../`、URL 编码、反斜杠、符号链接逃逸 |
| 源码不被写入 | 被审项目源码字节不变（用哈希反证） |

⚠️ 见 Q15：无 `Origin` 头的写请求如何处置。

---

## 8. v1 范围（R8）

| 做 | 不做 |
|---|---|
| 单画幅 16:9 | 多画幅（3:4 / 9:16） |
| 文件交接 | MCP |
| 整帧意见 | 多人协作 / 账号 / 云端 |
| 本地单机 | 代码编辑 / 属性面板 / 时间轴剪辑 / 渲染导出 |

---

## 9. HTTP 契约（必须暴露）

| 端点 | 行为 |
|---|---|
| `GET /api/health` | 200，任意 body |
| `GET /api/meta` | `{projectName: string, projectDir: string, ...}` |
| `GET /api/feedback` | `{notes: Note[]}` |
| `POST /api/feedback` | 新建或更新，返回落盘后的 `Note` |
| `DELETE /api/feedback/:id` | 删除；不存在返回 404 |

⚠️ 见 Q16：`id` 由谁生成、客户端带未知 id 时的语义、并发更新策略。

---

## 10. 验收标准

1. `vibe-review <项目>` 一条命令启动，浏览器自动打开
2. 冷启动 ≤ 5 秒
3. **`git diff <项目>/src/` 为空**——被审项目源码一行不改
4. 点选元素稳定命中「最小可见元素」，不串到大容器
5. 意见落盘包含全部指纹字段与五值帧锚定
6. `feedback.md` 里的源码位置可被 Agent 直接打开定位
7. 修改某一幕时长后，其它幕的意见不失效；受影响的那条显式提示复核
8. 无 console error / pageerror
