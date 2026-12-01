/** 共享类型：Node 服务、preview 运行时、UI 三方共用。
 *
 * 字段名以 doc/REQUIREMENTS.md 为准（已冻结），不得自行改名。
 * 本文件是纯类型模块，运行时可被 `node --test` 直接 import（无副作用）。
 */

export type Box = {x: number; y: number; width: number; height: number};

export type SourceLocation = {file: string; line: number; column: number};

/**
 * JSX 定义锚点（精确到那一个 JSX 宿主元素）。
 *
 * 由**构建期 manifest**（可信）解析得出，运行期只把 `definitionId` 写到 DOM 上，
 * 提交时由服务端用 manifest 复核后落盘。字段可选：旧 note 没有它，行为不变。
 *
 * - `definitionId`：`<项目相对 file>:<1-based line>:<1-based column>`，与 manifest 键一致。
 * - `file`：项目相对路径（正斜杠，不含 `..`、`node_modules`、绝对路径）。
 * - `start` / `end`：源码范围（1-based，`end` 指向元素闭合 `>` 之后）。
 * - `sourceSha256`：该元素源码切片的 sha256（不折叠空白，按原始字节）。
 * - `instance`：同一定义的多个实例（如 16 个齿）如何区分。
 * - `precision`：`element` = 精确到该 JSX；`container` = 只能到容器（旧行为）。
 */
export type JsxAnchorInstanceKind = 'data-review-id' | 'react-key' | 'css-path';

export type JsxAnchorInstance = {
  kind: JsxAnchorInstanceKind;
  value: string;
};

export type JsxAnchor = {
  definitionId: string;
  file: string;
  tagName: string;
  start: {line: number; column: number};
  end: {line: number; column: number};
  sourceSha256: string;
  instance: JsxAnchorInstance | null;
  /** `reorder`：key/cssPath 在兄弟增删或重排后可能失效，UI 必须显式告知。 */
  instanceRisk: 'none' | 'reorder';
  precision: 'element' | 'container';
};

/** 画面元素的指纹。字段名与顺序对齐 REQUIREMENTS §3.2。 */
export type ElementFingerprint = {
  /** 小写标签名：'circle' | 'text' | 'img' | 'div' ... */
  tagName: string;
  /** 规范化后的文本内容；非文本元素为 null。 */
  text: string | null;
  /** 至少含 fill / stroke / src / class（存在时）。 */
  attributes: Record<string, string>;
  /** 从舞台根到该元素的 nth-child 路径。 */
  cssPath: string;
  /** 组合坐标（如 2560×1440），不是 CSS 像素。 */
  bbox: Box;
  /** 最近 <Sequence> 的源码位置；取不到为 null。 */
  sourceLocation: SourceLocation | null;
  /** 元素（或最近祖先）上的 data-review-id。 */
  dataReviewId: string | null;
  /** 精确 JSX 定义锚点（可选；旧 note 无此字段）。 */
  jsxAnchor?: JsxAnchor | null;
};

/** 帧锚定五值（REQUIREMENTS §5.1）。 */
export type FrameAnchor = {
  absoluteFrame: number;
  shotId: string;
  shotRelativeFrame: number;
  actId: number | null;
  actRelativeFrame: number | null;
};

export type NoteStatus = 'open' | 'fixed' | 'verified' | 'rejected';

export type NoteCategory =
  | 'layout'
  | 'copy'
  | 'color'
  | 'motion'
  | 'timing'
  | 'other';

export type NoteSeverity = 'blocker' | 'normal' | 'nit';

/** 一条评审意见（REQUIREMENTS §6.1，字段名已冻结）。 */
export type Note = {
  id: string;
  status: NoteStatus;
  /** ISO 8601 */
  createdAt: string;
  updatedAt: string;
  compositionId: string;
  frameAnchor: FrameAnchor;
  /** null = 整帧意见。 */
  fingerprint: ElementFingerprint | null;
  category: NoteCategory;
  text: string;
  severity: NoteSeverity;
  agentReply: string | null;
  verifiedAt: string | null;
};

/** POST /api/feedback 的输入。id 缺省时由服务端生成；status 缺省 'open'。 */
export type NoteInput = {
  id?: string;
  compositionId: string;
  frameAnchor: FrameAnchor;
  fingerprint: ElementFingerprint | null;
  category: NoteCategory;
  text: string;
  severity: NoteSeverity;
  status?: NoteStatus;
  agentReply?: string | null;
  /**
   * 客户端提交的 JSX 定义引用。**服务端以可信 manifest 为准解析**：
   * 只采信 `definitionId`（以及实例线索），文件/范围/源码片段一律由服务端填充，
   * 不信任客户端声称的值。客户端也不应直接提交完整 `jsxAnchor`。
   */
  jsxAnchorInput?: JsxAnchorInput | null;
};

/** 客户端只提交「指向哪个定义 + 哪个实例」，其余由服务端从 manifest 补齐。 */
export type JsxAnchorInput = {
  definitionId: string;
  instance?: JsxAnchorInstance | null;
};

/** 合成元数据（从浏览器 CompositionManager 收割）。 */
export type CompositionInfo = {
  id: string;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  folderName: string | null;
  defaultProps?: Record<string, unknown>;
};

export type MetaResponse = {
  projectName: string;
  projectDir: string;
  compositions: CompositionInfo[];
  defaultCompositionId: string;
};

export type FeedbackResponse = {
  notes: Note[];
};
