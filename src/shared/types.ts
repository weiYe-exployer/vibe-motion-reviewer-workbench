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
  /**
   * 结构键（v0.2.0，可选；旧锚点没有）：
   * - `contentKey`：AST 规范化切片的 sha256（仅折叠格式空白，不改写字面量）；
   * - `contextKey`：局部上下文指纹（祖先链 + 父属性 + 兄弟签名），**只作约束与消歧**；
   * - `scopeKey`：稳定来源范围证据（文件 + 命名组件作用域 + 稳定祖先结构），
   *   用于快路径范围判定；不含行号、父展示属性、兄弟序号、无关兄弟签名；
   * - `sameScopeCandidates`：**创建时**同 `scopeKey` 内同标签同字节的候选数（快照）；
   * - `stableId`：元素**自身**字面量 `data-review-id`（可信且唯一时才可续认身份）。
   *
   * 以上都只由服务端从可信 manifest 填充，解析时绝不回写。
   */
  contentKey?: string;
  contextKey?: string;
  scopeKey?: string;
  sameScopeCandidates?: number;
  stableId?: string;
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

/**
 * 台账状态（R6-LEDGER）。
 *
 * v1 四态保持：`open → fixed → verified | rejected`。
 * v0.2.0 增加两个**终态**：`withdrawn`（已撤回）、`superseded`（已替代）。
 * 用状态值而非旁路布尔，保证「待办只含 open」是单条判断，旧版本读到未知状态会
 * fail-loud（见 doc/feedback-ledger-design.md §5）。
 */
export type NoteStatus =
  | 'open'
  | 'fixed'
  | 'verified'
  | 'rejected'
  | 'withdrawn'
  | 'superseded';

/** 交接渠道。本批只写 `manual`；读取兼容 copy/export。 */
export type HandoffChannel = 'manual' | 'copy' | 'export';

/**
 * 交接记录：服务端写入，单调。
 * - `firstAt` 首次交接时间，不随后续交接变化；
 * - `lastAt` 最近一次交接时间；
 * - `revision` 交接时的意见修订号。
 */
export type HandoffRecord = {
  firstAt: string;
  lastAt: string;
  revision: number;
  channel: HandoffChannel;
};

export type LedgerEventKind =
  | 'created'
  | 'edited'
  | 'handoff'
  | 'status'
  | 'relocated'
  | 'superseded'
  | 'withdrawn'
  | 'recurrence';

export type LedgerEventBy = 'reviewer' | 'agent' | 'migration';

/** 追加式台账事件（append-only）。`before`/`after` 只记录被改动的字段。 */
export type LedgerEvent = {
  at: string;
  kind: LedgerEventKind;
  by: LedgerEventBy;
  from?: string;
  to?: string;
  field?: string;
  before?: string;
  after?: string;
  note?: string;
};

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
  /** 每次写入 +1；旧记录缺省视为 0（不写盘补 0）。 */
  revision?: number;
  /** 显式交接记录；缺省表示未标记（「曾交接」另有派生判定）。 */
  handoff?: HandoffRecord | null;
  /** 追加式修订/状态/关联历史。 */
  history?: LedgerEvent[];
  /** 旧记录 → 接替者 ID（已替代时）。 */
  supersededBy?: string | null;
  /** 新记录 → 被替代者 ID。 */
  supersedes?: string | null;
  /** 撤回时间（终态）。 */
  withdrawnAt?: string | null;
  /** 复发意见 → 原已验证意见 ID。 */
  recurrenceOf?: string | null;
  /** 已验证时的冻结快照。 */
  frozen?: FrozenSnapshot | null;
  /**
   * Agent 完成回执（v0.2.0，可选）：由 `POST /:id/complete` 写入。
   * 与 `agentReply` 并存：前者是审计记录（含起始版本），后者是既有展示字段。
   * 缺失 / 显式 null / 对象三态保真。
   */
  agentReceipt?: AgentReceipt | null;
};

/**
 * Agent 完成回执。`fromRevision` 是 Agent 声称开始处理时的版本，
 * 服务端据此拒绝「以旧版本关闭后来修改的要求」。
 */
export type AgentReceipt = {
  /** ISO 8601 */
  at: string;
  /** 完成后的 revision。 */
  revision: number;
  /** Agent 声明的起始版本。 */
  fromRevision: number;
  summary: string;
  verification: string | null;
};

/** `POST /api/feedback/:id/complete` 的请求体。 */
export type CompleteInput = {
  expectedRevision: number;
  summary: string;
  verification?: string | null;
};

/** `POST /api/feedback/:id/reopen` 的请求体。 */
export type ReopenInput = {
  expectedRevision: number;
  reason?: string | null;
};

// ---------------------------------------------------------------- 定位解析（读时，不落盘）

/**
 * 定义级定位结论。
 *
 * - `exact` / `moved` / `formatted` / `edited` 可显示当前定义并允许跳转；
 * - `ambiguous` / `unresolved` / `structure-unavailable` / `build-unavailable` 一律禁用跳转。
 *
 * `formatted` 表示「仅格式/空白变化，内容未变」（语义与 `moved` 同级：不算内容修改）；
 * `edited` 只表示「定义内容已变化」，且只有元素自身稳定身份可确认时才出现。
 */
export type DefinitionStatus =
  | 'exact'
  | 'moved'
  | 'formatted'
  | 'edited'
  | 'ambiguous'
  | 'unresolved'
  | 'structure-unavailable'
  | 'build-unavailable';

/** 仅 `edited` 出现，区分「仅格式变化」与「真实内容变化」。 */
export type EditedChange = 'format-only' | 'content-changed';

export type ResolvedDefinitionPoint = {
  definitionId: string;
  file: string;
  tagName: string;
  start: {line: number; column: number};
  end: {line: number; column: number};
  sourceSha256: string;
  /** 便于 UI 直接显示（与 `start` 同值）。 */
  line: number;
  column: number;
};

export type AnchorResolution = {
  definition: {
    status: DefinitionStatus;
    /** 仅 `edited` 时出现。 */
    change?: EditedChange;
    stored: {
      definitionId: string;
      file: string;
      tagName: string;
      start: {line: number; column: number};
      end: {line: number; column: number};
      sourceSha256: string;
    };
    current: ResolvedDefinitionPoint | null;
    candidateCount?: number;
    reason?: string;
    /**
     * 仅旧锚（无稳定作用域证据）的历史兼容精准命中为 true：定义可作信息展示，
     * 但**不是**当前定位，不得渲染成「当前定义」，也不提供跳转与复制（裁决 I）。
     */
    infoOnly?: boolean;
  };
  instance: {
    stored: JsxAnchorInstance | null;
    risk: 'none' | 'reorder';
    verification: 'stored-only';
    ambiguous: boolean;
  };
  /** 仅显示用；不参与身份判定，也不写盘。 */
  currentLocation: {file: string; line: number; column: number} | null;
  jump: 'allowed' | 'disabled';
};

/** 冻结快照：验证通过时的正文、验收要求与锚点。 */
export type FrozenSnapshot = {
  at: string;
  revision: number;
  text: string;
  severity: NoteSeverity;
  category: NoteCategory;
  frameAnchor: FrameAnchor;
  fingerprint: ElementFingerprint | null;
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
  /** 复发关联：只能指向已验证旧意见，仅新建时接受。 */
  recurrenceOf?: string | null;
  /** 乐观并发：与落盘 revision 不一致时 409（可选）。 */
  expectedRevision?: number;
  /**
   * 客户端提交的 JSX 定义引用。**服务端以可信 manifest 为准解析**：
   * 只采信 `definitionId`（以及实例线索），文件/范围/源码片段一律由服务端填充，
   * 不信任客户端声称的值。客户端也不应直接提交完整 `jsxAnchor`。
   */
  jsxAnchorInput?: JsxAnchorInput | null;
};

/** 单条交接请求体。 */
export type HandoffInput = {
  channel: HandoffChannel;
  expectedRevision?: number;
};

/** 替代请求体：`by` 为接替者意见 ID。 */
export type SupersedeInput = {
  by: string;
  expectedRevision?: number;
};

/** 撤回请求体。 */
export type WithdrawInput = {
  expectedRevision?: number;
};

/** 列表视图（`GET /api/feedback?view=`）。 */
export type FeedbackView = 'all' | 'todo' | 'review' | 'history';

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
