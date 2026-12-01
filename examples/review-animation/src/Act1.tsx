import React from 'react';
import {AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import {mulberry32, randBetween} from './random.ts';

/** 第一幕：深海浮游。
 *
 * 观感：深蓝渐变、成百上千个发光小点随洋流漂移、冷色高光。
 * 与第二幕（近黑 + 暖色单主体 + 解剖标注）刻意形成强对比。
 *
 * 可审阅目标（位置固定、互不遮挡、都有 data-review-id）：
 *   - act1-beacon  右下偏上的琥珀色信标圆
 *   - act1-current 左侧的「洋流」色条
 *   - 标题文字与副标题文字
 */

const W = 1920;
const H = 1080;

/** 粒子数量：固定，配合固定 seed 得到确定布局。 */
const PARTICLE_COUNT = 56;

type Particle = {
  baseX: number;
  baseY: number;
  radius: number;
  ampX: number;
  ampY: number;
  period: number;
  phase: number;
  hue: string;
};

function buildParticles(): Particle[] {
  const rnd = mulberry32(20261130);
  const particles: Particle[] = [];
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    particles.push({
      baseX: randBetween(rnd, 80, W - 80),
      baseY: randBetween(rnd, 80, H - 80),
      radius: randBetween(rnd, 1.6, 5.2),
      ampX: randBetween(rnd, 14, 46),
      ampY: randBetween(rnd, 8, 30),
      period: randBetween(rnd, 60, 190),
      phase: randBetween(rnd, 0, Math.PI * 2),
      hue: rnd() > 0.72 ? '#ffd489' : rnd() > 0.5 ? '#9be8ff' : '#7fe5cb',
    });
  }
  return particles;
}

const PARTICLES = buildParticles();

const DriftingField: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <g data-review-id="act1-particles">
      {PARTICLES.map((p, index) => {
        const x = p.baseX + Math.sin((frame / p.period) * Math.PI * 2 + p.phase) * p.ampX;
        const y = p.baseY + Math.cos((frame / (p.period * 0.7)) * Math.PI * 2 + p.phase) * p.ampY;
        const opacity = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(frame / 22 + p.phase));
        return (
          <circle
            key={index}
            cx={x}
            cy={y}
            r={p.radius}
            fill={p.hue}
            opacity={opacity}
          />
        );
      })}
    </g>
  );
};

/** 第一幕共 3 秒（90 帧 @30fps），信标每 0.5 秒一拍，整幕 6 拍。 */
const BEAT_FRAMES = 15;
/** 每拍同时向外扩散的声波环数量。 */
const RIPPLE_COUNT = 3;
/** 声波环相对外圈基础半径 120 的扩散距离。 */
const RIPPLE_SPREAD = 96;

const Beacon: React.FC = () => {
  const frame = useCurrentFrame();
  // 呼吸：中间圆半径在 64±8% 之间缓慢变化，帧与帧之间可见差异。
  const pulse = 1 + 0.08 * Math.sin(frame / 14);
  // 扬声器式脉冲：每拍把外圈快速推出，再按阻尼余弦收回。
  // 完全由帧号推导，同一帧的结果固定，可逐帧复现。
  const beatPhase = (frame % BEAT_FRAMES) / BEAT_FRAMES;
  const kick = 1 + 0.2 * Math.exp(-beatPhase * 5) * Math.cos(beatPhase * Math.PI * 2);
  const haloOpacity = 0.2 + 0.14 * Math.exp(-beatPhase * 4);
  return (
    <g data-review-id="act1-beacon">
      <circle cx={1520} cy={330} r={120 * kick} fill="#ffd489" opacity={haloOpacity} />
      <circle cx={1520} cy={330} r={64 * pulse} fill="#ffd489" />
      {/* 内圈：按批注换成红色 */}
      <circle cx={1520} cy={330} r={26} fill="#ff3b30" />
      {/* 声波环：与同一拍点同步外扩并淡出。追加在内圈之后，
          前三个 circle 的次序不变，已有的元素实例定位仍然有效。 */}
      {Array.from({length: RIPPLE_COUNT}, (_, i) => {
        const phase = (beatPhase + i / RIPPLE_COUNT) % 1;
        return (
          <circle
            key={i}
            cx={1520}
            cy={330}
            r={120 + phase * RIPPLE_SPREAD}
            fill="none"
            stroke="#ffd489"
            strokeWidth={3}
            opacity={0.4 * (1 - phase)}
          />
        );
      })}
    </g>
  );
};

const CurrentBar: React.FC = () => {
  const frame = useCurrentFrame();
  // 条内的流向标记随帧移动。
  const offset = (frame * 6) % 360;
  return (
    <g>
      <rect
        x={140}
        y={392}
        width={360}
        height={16}
        rx={8}
        fill="#1d5c78"
        data-review-id="act1-current-bar"
      />
      <rect x={140 + offset} y={392} width={52} height={16} rx={8} fill="#7fe5ff" opacity={0.85} />
    </g>
  );
};

export const Act1: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const titleOpacity = interpolate(frame, [0, fps * 0.6], [0.35, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const titleShift = interpolate(frame, [0, fps * 0.8], [26, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{backgroundColor: '#04121e'}}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <defs>
          <linearGradient id="act1-bg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#04121e" />
            <stop offset="55%" stopColor="#062a3d" />
            <stop offset="100%" stopColor="#031018" />
          </linearGradient>
          <radialGradient id="act1-glow" cx="50%" cy="42%" r="55%">
            <stop offset="0%" stopColor="#0d4a63" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#04121e" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* 全屏背景：面积 100%，点选时会被跳过 */}
        <rect width={W} height={H} fill="url(#act1-bg)" />
        <rect width={W} height={H} fill="url(#act1-glow)" />

        <DriftingField />

        <g opacity={titleOpacity} transform={`translate(0 ${titleShift})`}>
          <text x={140} y={196} fill="#eaf6ff" fontSize={92} fontWeight={600}>
            深海浮游
          </text>
          <text x={146} y={262} fill="#7fe5ff" fontSize={34} letterSpacing={4}>
            BIOLUMINESCENT DRIFT
          </text>
        </g>

        <CurrentBar />
        <text x={140} y={470} fill="#8fb9c9" fontSize={26}>
          洋流方向 →
        </text>

        <Beacon />
        <text x={1520} y={470} fill="#ffd489" fontSize={26} textAnchor="middle">
          信标
        </text>
      </svg>
    </AbsoluteFill>
  );
};
