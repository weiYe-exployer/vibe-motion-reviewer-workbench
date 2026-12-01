import React from 'react';
import {AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';

/** 第二幕：机械剖面。
 *
 * 观感：近黑底、暖橙单主体、工程制图式标注与刻度环，与第一幕的冷色粒子场形成对比。
 *
 * 可审阅目标（位置固定、互不遮挡、都有 data-review-id）：
 *   - act2-gear     中央大齿轮（旋转）
 *   - act2-needle   刻度环上的指示针（扫动）
 *   - act2-caption  右下角说明块
 */

const W = 1920;
const H = 1080;
const CX = 760;
const CY = 540;

const GEAR_TEETH = 16;

const Gear: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const rotation = (frame / fps) * 24; // 每秒 24°，整幕 240°
  const teeth = Array.from({length: GEAR_TEETH}, (_, i) => (i / GEAR_TEETH) * 360);

  return (
    <g transform={`rotate(${rotation} ${CX} ${CY})`} data-review-id="act2-gear">
      <circle cx={CX} cy={CY} r={196} fill="#1a1208" stroke="#ff9a3c" strokeWidth={10} />
      {teeth.map((angle, index) => (
        <rect
          key={index}
          x={CX - 22}
          y={CY - 224}
          width={44}
          height={40}
          rx={8}
          fill="#ff9a3c"
          transform={`rotate(${angle} ${CX} ${CY})`}
        />
      ))}
      <circle cx={CX} cy={CY} r={86} fill="#0e0a05" stroke="#ffd489" strokeWidth={4} />
      <circle cx={CX} cy={CY} r={26} fill="#ffd489" />
    </g>
  );
};

const Gauge: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const sweep = interpolate(frame, [0, fps * 10], [-120, 120], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic),
  });

  const ticks = Array.from({length: 25}, (_, i) => -120 + i * 10);

  return (
    <g>
      <circle
        cx={1360}
        cy={420}
        r={168}
        fill="none"
        stroke="#3a2a16"
        strokeWidth={3}
        data-review-id="act2-gauge-rim"
      />
      {ticks.map((angle) => (
        <line
          key={angle}
          x1={1360}
          y1={252}
          x2={1360}
          y2={268}
          stroke={angle % 30 === 0 ? '#ffd489' : '#6b5432'}
          strokeWidth={angle % 30 === 0 ? 4 : 2}
          transform={`rotate(${angle} 1360 420)`}
        />
      ))}
      {/* 指针用 rect 而不是 line：line 没有面积，命中判定会被跳过；
          rect 有稳定的包围盒，E2E 点击可靠。 */}
      <g
        data-review-id="act2-needle"
        transform={`rotate(${sweep} 1360 420)`}
      >
        <rect x={1352} y={278} width={16} height={142} rx={8} fill="#ff9a3c" />
      </g>
      <circle cx={1360} cy={420} r={12} fill="#ff9a3c" />
      <text x={1360} y={646} fill="#c9a063" fontSize={26} textAnchor="middle">
        输出扭矩
      </text>
    </g>
  );
};

const Caption: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const appear = spring({frame, fps, config: {damping: 200}, durationInFrames: Math.round(fps * 0.8)});

  return (
    <g opacity={appear} transform={`translate(0 ${(1 - appear) * 24})`} data-review-id="act2-caption">
      <rect x={1180} y={790} width={580} height={168} rx={12} fill="#150e06" stroke="#4a3418" strokeWidth={2} />
      <text x={1216} y={848} fill="#ffd489" fontSize={38} fontWeight={600}>
        机械剖面
      </text>
      <text x={1216} y={898} fill="#a98a58" fontSize={24}>
        MECHANICAL CROSS-SECTION
      </text>
      <text x={1216} y={936} fill="#7a6240" fontSize={22}>
        齿轮 16 齿 · 每帧旋转 0.8°
      </text>
    </g>
  );
};

export const Act2: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const headingOpacity = interpolate(frame, [0, fps * 0.5], [0.45, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{backgroundColor: '#080604'}}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <defs>
          <pattern id="act2-grid" width={48} height={48} patternUnits="userSpaceOnUse">
            <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#1c1409" strokeWidth={1} />
          </pattern>
        </defs>

        {/* 全屏背景：网格，面积 100%，点选时会被跳过 */}
        <rect width={W} height={H} fill="#080604" />
        <rect width={W} height={H} fill="url(#act2-grid)" />

        <Gear />
        <Gauge />

        <g opacity={headingOpacity}>
          <text x={120} y={150} fill="#ffd489" fontSize={64} fontWeight={600}>
            第二幕 · 传动
          </text>
          <line x1={120} y1={180} x2={620} y2={180} stroke="#ff9a3c" strokeWidth={4} />
        </g>

        <Caption />
      </svg>
    </AbsoluteFill>
  );
};
