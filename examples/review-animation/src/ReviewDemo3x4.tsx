import React from 'react';
import {AbsoluteFill, Series, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';

/** 3:4 竖屏审阅示例：1080×1440 @30fps，共 300 帧（10 秒）。
 *
 * 结构与 `ReviewDemo-16x9` 刻意不同，用来验证「任意画幅 + 竖屏自适应舞台 +
 * Remotion 原生序列树 + 元素点选」：
 *
 *   - `<Series name="3x4-三幕竖屏">` 下挂三段 `<Series.Sequence>`，依次首尾相接：
 *       第一幕 `开场标题`  [0, 90)    3 秒
 *       第二幕 `核心指标`  [90, 210)  4 秒
 *       第三幕 `收束`      [210, 300) 3 秒
 *   - 序列树里会出现 `<Series>` 节点与三个具名子序列，可验证 Series 子序列的
 *     挂载时机（播放头进入父窗口才注册）与窗口推导。
 *
 * 可点选目标都带语义化 `data-review-id`，位置固定、互不遮挡：
 *   第一幕：p3x4-beam / p3x4-ring / p3x4-title / p3x4-subtitle
 *   第二幕：p3x4-ring-track / p3x4-ring-progress / p3x4-metric-value /
 *           p3x4-bars（整组）/ p3x4-bar-0…4 / p3x4-bar-labels
 *   第三幕：p3x4-outro-mark / p3x4-outro-title / p3x4-outro-subtitle
 *
 * 全部画面由 SVG + HTML 生成，无外部素材、无网络、无 `Math.random`，
 * 同一帧渲染结果固定。
 */

const W = 1080;
const H = 1440;

export const PORTRAIT_ACT1_FRAMES = 90;
export const PORTRAIT_ACT2_FRAMES = 120;
export const PORTRAIT_ACT3_FRAMES = 90;
export const PORTRAIT_TOTAL_FRAMES =
  PORTRAIT_ACT1_FRAMES + PORTRAIT_ACT2_FRAMES + PORTRAIT_ACT3_FRAMES;

const CYAN = '#38e8ff';
const MINT = '#6fffd2';
const AMBER = '#ffc857';
const INK = '#060a14';
const TEXT = '#eaf6ff';
const DIM = '#7f97b8';

/** 共享的深色网格底。必须放在场景自己的 `<svg>` 里：
 *  `<AbsoluteFill>` 是纵向 flex 容器，并列两个满高 `<svg>` 会被各压一半。 */
const Backdrop: React.FC = () => (
  <>
    <defs>
      <linearGradient id="p3x4-bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#081226" />
        <stop offset="52%" stopColor="#060a14" />
        <stop offset="100%" stopColor="#0a0f1c" />
      </linearGradient>
      <radialGradient id="p3x4-glow" cx="50%" cy="30%" r="60%">
        <stop offset="0%" stopColor="#123a5a" stopOpacity="0.9" />
        <stop offset="100%" stopColor="#060a14" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="p3x4-beam" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={CYAN} stopOpacity="0" />
        <stop offset="45%" stopColor={CYAN} stopOpacity="0.5" />
        <stop offset="100%" stopColor={CYAN} stopOpacity="0" />
      </linearGradient>
      <pattern id="p3x4-grid" width={90} height={90} patternUnits="userSpaceOnUse">
        <path d="M 90 0 L 0 0 0 90" fill="none" stroke="#14243c" strokeWidth={1} />
      </pattern>
    </defs>
    {/* 全屏背景：面积 100%，点选时会被跳过 */}
    <rect width={W} height={H} fill="url(#p3x4-bg)" />
    <rect width={W} height={H} fill="url(#p3x4-glow)" />
    <rect width={W} height={H} fill="url(#p3x4-grid)" />
  </>
);

// ---------------------------------------------------------------- 第一幕：开场标题

const SceneTitle: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const rise = spring({frame, fps, config: {damping: 200}, durationInFrames: Math.round(fps * 0.8)});
  const beamOpacity = 0.35 + 0.25 * Math.sin(frame / 11);
  const ringRotate = frame * 1.6;
  /** 外圈半径固定、内圈只改透明度：任意帧在 (330, 372) 这类点都命中同一个元素。 */

  return (
    <AbsoluteFill>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <Backdrop />
        {/* 中轴光柱：竖屏的视觉锚点，随帧轻微呼吸 */}
        <rect
          x={528}
          y={0}
          width={24}
          height={H}
          fill="url(#p3x4-beam)"
          opacity={beamOpacity}
          data-review-id="p3x4-beam"
        />

        <text x={540} y={116} fill={MINT} fontSize={28} letterSpacing={8} textAnchor="middle">
          VIBE MOTION · PORTRAIT
        </text>

        {/* 旋转虚线环：中心 (540, 372) */}
        <g data-review-id="p3x4-ring">
          <circle cx={540} cy={372} r={210} fill="none" stroke="#123a5a" strokeWidth={2} />
          <circle
            cx={540}
            cy={372}
            r={172}
            fill="none"
            stroke={CYAN}
            strokeWidth={4}
            strokeDasharray="20 28"
            transform={`rotate(${ringRotate} 540 372)`}
            opacity={0.7 + 0.3 * Math.sin(frame / 9)}
          />
          <circle cx={540} cy={372} r={6} fill={AMBER} />
        </g>

        <g opacity={rise} transform={`translate(0 ${(1 - rise) * 48})`}>
          <text
            x={540}
            y={760}
            fill={TEXT}
            fontSize={132}
            fontWeight={700}
            letterSpacing={6}
            textAnchor="middle"
            data-review-id="p3x4-title"
          >
            竖屏叙事
          </text>
          <text
            x={540}
            y={844}
            fill={CYAN}
            fontSize={32}
            letterSpacing={6}
            textAnchor="middle"
            data-review-id="p3x4-subtitle"
          >
            3:4 · 1080×1440 · 30FPS
          </text>
        </g>

        <line x1={400} y1={930} x2={680} y2={930} stroke="#1d3a55" strokeWidth={1} />
        <text x={540} y={1000} fill={DIM} fontSize={26} textAnchor="middle">
          第一幕 · 开场
        </text>
      </svg>
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------- 第二幕：核心指标

/** 五组柱状数据（相对满量程的比例），固定值保证同帧渲染一致。 */
const BARS = [0.42, 0.66, 0.55, 0.88, 0.74];
const BAR_LABELS = ['一月', '二月', '三月', '四月', '五月'];
const BAR_MAX_HEIGHT = 420;
const BAR_WIDTH = 96;
const BAR_GAP = 48;
const BAR_BASELINE = 1120;
const BAR_LEFT = (W - (BARS.length * BAR_WIDTH + (BARS.length - 1) * BAR_GAP)) / 2;

const SceneMetrics: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();

  const value = interpolate(frame, [0, 70], [0, 96.4], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const progress = interpolate(frame, [0, 80], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const radius = 210;
  const circumference = 2 * Math.PI * radius;
  const headingOpacity = interpolate(frame, [0, fps * 0.5], [0.4, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <Backdrop />
        <text x={540} y={100} fill={MINT} fontSize={28} letterSpacing={8} textAnchor="middle" opacity={headingOpacity}>
          第二幕 · 核心指标
        </text>

        {/* 环形进度：中心 (540, 380)，半径 210 */}
        <g data-review-id="p3x4-ring-track">
          <circle cx={540} cy={380} r={radius} fill="none" stroke="#152a42" strokeWidth={16} />
        </g>
        <g data-review-id="p3x4-ring-progress">
          <circle
            cx={540}
            cy={380}
            r={radius}
            fill="none"
            stroke={CYAN}
            strokeWidth={16}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - progress)}
            transform="rotate(-90 540 380)"
          />
        </g>

        {/* 数值字号收在环内（环半径 210、描边 16）：文本包围盒不得盖住圆环描边，
            否则点在环上会先命中这段文字。 */}
        <text
          x={540}
          y={428}
          fill={TEXT}
          fontSize={120}
          fontWeight={700}
          textAnchor="middle"
          data-review-id="p3x4-metric-value"
        >
          {value.toFixed(1)}%
        </text>
        <text x={540} y={490} fill={DIM} fontSize={30} letterSpacing={4} textAnchor="middle">
          观众留存率
        </text>

        {/* 柱状对比：基线 y=1120，最高 420 */}
        <line x1={140} y1={BAR_BASELINE} x2={940} y2={BAR_BASELINE} stroke="#24405f" strokeWidth={2} />
        <g data-review-id="p3x4-bars">
          {BARS.map((ratio, index) => {
            const appear = spring({
              frame: Math.max(0, frame - index * 6),
              fps,
              config: {damping: 200},
              durationInFrames: Math.round(fps * 0.8),
            });
            const height = Math.max(1, ratio * BAR_MAX_HEIGHT * appear);
            const x = BAR_LEFT + index * (BAR_WIDTH + BAR_GAP);
            return (
              <rect
                key={index}
                x={x}
                y={BAR_BASELINE - height}
                width={BAR_WIDTH}
                height={height}
                rx={10}
                fill={index === 3 ? AMBER : CYAN}
                opacity={0.85}
                data-review-id={`p3x4-bar-${index}`}
              />
            );
          })}
        </g>

        <g data-review-id="p3x4-bar-labels">
          {BAR_LABELS.map((label, index) => (
            <text
              key={label}
              x={BAR_LEFT + index * (BAR_WIDTH + BAR_GAP) + BAR_WIDTH / 2}
              y={BAR_BASELINE + 48}
              fill={DIM}
              fontSize={24}
              textAnchor="middle"
            >
              {label}
            </text>
          ))}
        </g>

        <text x={540} y={1290} fill={DIM} fontSize={26} textAnchor="middle">
          数据随帧增长 · 五组对比
        </text>
      </svg>
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------- 第三幕：收束

const SceneOutro: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const rise = spring({frame, fps, config: {damping: 200}, durationInFrames: Math.round(fps * 0.8)});
  const spin = frame * 2.2;
  const scanY = interpolate(frame, [0, PORTRAIT_ACT3_FRAMES], [260, 1260], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const scanOpacity = interpolate(frame, [0, 12, PORTRAIT_ACT3_FRAMES - 12, PORTRAIT_ACT3_FRAMES], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <Backdrop />
        {/* 旋转菱形标记：中心 (540, 520) */}
        <g
          data-review-id="p3x4-outro-mark"
          transform={`rotate(${spin} 540 520)`}
          opacity={rise}
        >
          <rect x={470} y={450} width={140} height={140} rx={16} fill="none" stroke={MINT} strokeWidth={4} />
          <rect x={500} y={480} width={80} height={80} rx={10} fill={AMBER} opacity={0.9} />
        </g>

        <g opacity={rise} transform={`translate(0 ${(1 - rise) * 40})`}>
          <text
            x={540}
            y={790}
            fill={TEXT}
            fontSize={104}
            fontWeight={700}
            letterSpacing={6}
            textAnchor="middle"
            data-review-id="p3x4-outro-title"
          >
            保持节奏
          </text>
          <text
            x={540}
            y={866}
            fill={CYAN}
            fontSize={30}
            letterSpacing={5}
            textAnchor="middle"
            data-review-id="p3x4-outro-subtitle"
          >
            KEEP THE TEMPO · 3:4
          </text>
        </g>

        <rect
          x={120}
          y={scanY}
          width={840}
          height={2}
          fill={CYAN}
          opacity={scanOpacity}
        />

        <line x1={400} y1={1180} x2={680} y2={1180} stroke="#1d3a55" strokeWidth={1} />
        <text x={540} y={1246} fill={DIM} fontSize={26} textAnchor="middle">
          第三幕 · 收束
        </text>
      </svg>
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------- 合成

export const ReviewDemo3x4: React.FC = () => (
  <AbsoluteFill style={{backgroundColor: INK}}>
    <Series name="3x4-三幕竖屏">
      <Series.Sequence durationInFrames={PORTRAIT_ACT1_FRAMES} name="3x4-开场标题">
        <SceneTitle />
      </Series.Sequence>
      <Series.Sequence durationInFrames={PORTRAIT_ACT2_FRAMES} name="3x4-核心指标">
        <SceneMetrics />
      </Series.Sequence>
      <Series.Sequence durationInFrames={PORTRAIT_ACT3_FRAMES} name="3x4-收束">
        <SceneOutro />
      </Series.Sequence>
    </Series>
  </AbsoluteFill>
);
