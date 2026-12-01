import React from 'react';
import {
  AbsoluteFill,
  Composition,
  Img,
  Sequence,
  registerRoot,
  staticFile,
  useCurrentFrame,
} from 'remotion';

/** E2E 夹具：3 合成，主合成含 SVG 图形 / <text>+<tspan> / <Img> / 100% 全屏背景 /
 *  opacity:0 元素 / data-review-id / Sequence 包裹与根级元素。
 *
 *  坐标约定与 test/e2e/helpers.ts 的 AT 表一致，改动这里必须同步改 AT。
 */

const W = 1280;
const H = 720;

const Rich: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{background: '#0b1a24'}}>
      {/* 全屏背景（面积 100%），不应被选中 */}
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{position: 'absolute', inset: 0}}>
        <rect width={W} height={H} fill="#071219" />
      </svg>

      <Sequence from={0} durationInFrames={300} name="Hero">
        <AbsoluteFill>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
            <g transform="translate(60 60)">
              <text x="0" y="60" fill="#f4f1e9" fontSize="48" fontWeight="600">
                初级视觉皮层 <tspan fill="#ffd489">V1</tspan>
              </text>
              <circle cx="200" cy="260" r="60" fill="#ffd489" data-review-id="hero-circle" />
              <rect x="360" y="200" width="180" height="120" fill="#7fe5cb" stroke="#fff" strokeWidth="2" />
              <path d="M620 200 L760 320 L620 320 Z" fill="#a8c8ff" />
            </g>
          </svg>
        </AbsoluteFill>
      </Sequence>

      {/* 透明元素叠在**可见 SVG 元素**之上：点这里必须选中下方可见元素，
          不能选中透明层，也不能两者都不选（否则「空白也通过」）。 */}
      <Sequence from={0} durationInFrames={300} name="Ghost">
        <AbsoluteFill>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{position: 'absolute', inset: 0}}>
            <circle
              cx={960}
              cy={560}
              r={50}
              fill="#f4a282"
              data-review-id="under-ghost"
            />
          </svg>
          <div
            data-testid="ghost"
            style={{
              position: 'absolute',
              left: 900,
              top: 500,
              width: 120,
              height: 120,
              background: 'red',
              opacity: 0,
            }}
          />
        </AbsoluteFill>
      </Sequence>

      {/* 图片 */}
      <Sequence from={0} durationInFrames={300} name="Pic">
        <Img
          src={staticFile('images/pic.png')}
          style={{position: 'absolute', left: 900, top: 80, width: 200, height: 150}}
        />
      </Sequence>

      <AbsoluteFill style={{justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 16}}>
        <div style={{color: '#fff', fontSize: 20}}>frame {f}</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Portrait: React.FC = () => (
  <AbsoluteFill style={{background: '#222'}}>
    <div style={{color: '#fff', fontSize: 40}}>PORTRAIT</div>
  </AbsoluteFill>
);

const Plain: React.FC = () => (
  <AbsoluteFill style={{background: '#101820', color: '#fff'}}>
    <h1>PLAIN</h1>
  </AbsoluteFill>
);

export const Root: React.FC = () => (
  <>
    <Composition id="Rich-16x9" component={Rich} durationInFrames={300} fps={30} width={W} height={H} />
    <Composition id="Portrait-3x4" component={Portrait} durationInFrames={120} fps={30} width={720} height={960} />
    <Composition id="Plain-16x9" component={Plain} durationInFrames={90} fps={30} width={W} height={H} />
  </>
);

registerRoot(Root);
