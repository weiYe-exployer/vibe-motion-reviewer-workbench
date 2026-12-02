import React from 'react';
import {
  AbsoluteFill,
  Composition,
  Folder,
  Img,
  Sequence,
  registerRoot,
  staticFile,
  useCurrentFrame,
} from 'remotion';

/**
 * v0.3.0 任意画幅 + 左侧导航 E2E 夹具（尺寸全部合法）。
 *
 * 坐标约定与 `test/e2e/nav-helpers.ts` 的 `AT` 表一致；改动这里必须同步改 AT。
 * 合成声明顺序刻意把 `Scene-Nav-Intro` 放在最前，用来证明默认挑选的
 * 「非 Scene- 优先」不是靠声明顺序碰巧成立。
 *
 * 标题字号刻意取 120（而非 72）：词间隙容差用例需要
 * 「基线未缩放容差（0.35×120=42px）」与「按缩放比校正后的容差（约 13px）」
 * 拉开足够间距，才能构造出「基线误命中、校正后不命中」的可判定点。
 *
 * 非法尺寸合成**不在此夹具**：它会触发 Remotion 渲染期抛错，
 * 从而无法维持「零 console error」断言。见 `test/fixtures/aspect-invalid/`。
 */

const MAIN = {width: 1920, height: 1080};

const Main: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{background: '#0b1a24'}}>
      {/* 全屏背景（面积 100%），不应被选中 */}
      <svg
        width={MAIN.width}
        height={MAIN.height}
        viewBox={`0 0 ${MAIN.width} ${MAIN.height}`}
        style={{position: 'absolute', inset: 0}}
      >
        <rect width={MAIN.width} height={MAIN.height} fill="#071219" />
      </svg>

      <Sequence from={0} durationInFrames={300} name="Hero">
        <AbsoluteFill>
          <svg
            width={MAIN.width}
            height={MAIN.height}
            viewBox={`0 0 ${MAIN.width} ${MAIN.height}`}
          >
            <g transform="translate(90 90)">
              {/* 两个 <tspan> 之间留出词间隙（dx=36），供「点字缝」用例定位 */}
              <text
                x="0"
                y="200"
                fill="#f4f1e9"
                fontSize="120"
                fontWeight="600"
                data-review-id="nav-title"
              >
                <tspan>初级视觉皮层</tspan>
                <tspan dx="36" fill="#ffd489">
                  V1
                </tspan>
              </text>
              <circle cx="300" cy="560" r="100" fill="#ffd489" data-review-id="nav-circle" />
              <rect
                x="560"
                y="460"
                width="300"
                height="200"
                fill="#7fe5cb"
                stroke="#fff"
                strokeWidth="3"
              />
              <path d="M930 460 L1180 660 L930 660 Z" fill="#a8c8ff" />
            </g>
          </svg>
        </AbsoluteFill>
      </Sequence>

      <Sequence from={0} durationInFrames={300} name="Pic">
        <Img
          src={staticFile('images/pic.png')}
          style={{position: 'absolute', left: 1450, top: 150, width: 320, height: 240}}
        />
      </Sequence>

      <AbsoluteFill style={{justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 24}}>
        <div style={{color: '#fff', fontSize: 30}}>frame {f}</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** 任意画幅的通用画面：居中标记文本 + 居中圆形点选目标。 */
const makePlain = (opts: {
  width: number;
  height: number;
  marker: string;
  circle: {cx: number; cy: number; r: number};
  extra?: React.ReactNode;
}): React.FC => {
  const Plain: React.FC = () => (
    <AbsoluteFill
      style={{
        background: '#151a20',
        color: '#fff',
        justifyContent: 'center',
        alignItems: 'center',
        fontFamily: 'sans-serif',
      }}
    >
      <div style={{fontSize: 48, letterSpacing: 2}}>{opts.marker}</div>
      <svg
        width={opts.width}
        height={opts.height}
        viewBox={`0 0 ${opts.width} ${opts.height}`}
        style={{position: 'absolute', inset: 0}}
      >
        <circle
          cx={opts.circle.cx}
          cy={opts.circle.cy}
          r={opts.circle.r}
          fill="#ffd489"
          data-review-id={`${opts.marker}-circle`}
        />
        {opts.extra}
      </svg>
    </AbsoluteFill>
  );
  return Plain;
};

const Portrait = makePlain({
  width: 1080,
  height: 1920,
  marker: 'PORTRAIT-NAV',
  circle: {cx: 540, cy: 960, r: 80},
});

const Square = makePlain({
  width: 1000,
  height: 1000,
  marker: 'SQUARE-NAV',
  circle: {cx: 500, cy: 500, r: 80},
});

const Ultra = makePlain({
  width: 2560,
  height: 1080,
  marker: 'ULTRA-NAV',
  circle: {cx: 1280, cy: 540, r: 80},
  // 4×4 的极小元素：用于「选中框最小可读尺寸」用例。
  extra: <rect x={200} y={200} width={4} height={4} fill="#7fe5cb" data-review-id="tiny" />,
});

const Classic = makePlain({
  width: 1440,
  height: 1080,
  marker: 'CLASSIC-NAV',
  circle: {cx: 720, cy: 540, r: 80},
});

const SceneIntro = makePlain({
  width: 1920,
  height: 1080,
  marker: 'SCENE-NAV',
  circle: {cx: 960, cy: 540, r: 80},
});

export const Root: React.FC = () => (
  <>
    {/* 刻意声明在最前：默认挑选必须跳过它 */}
    <Composition
      id="Scene-Nav-Intro"
      component={SceneIntro}
      durationInFrames={60}
      fps={30}
      width={1920}
      height={1080}
    />
    <Composition
      id="Nav-Main-16x9"
      component={Main}
      durationInFrames={300}
      fps={30}
      width={MAIN.width}
      height={MAIN.height}
    />
    <Composition
      id="Nav-Classic-4x3"
      component={Classic}
      durationInFrames={90}
      fps={30}
      width={1440}
      height={1080}
    />
    <Folder name="Vertical">
      <Composition
        id="Nav-Portrait-9x16"
        component={Portrait}
        durationInFrames={120}
        fps={30}
        width={1080}
        height={1920}
      />
      <Folder name="Social">
        <Composition
          id="Nav-Square-1x1"
          component={Square}
          durationInFrames={90}
          fps={30}
          width={1000}
          height={1000}
        />
      </Folder>
    </Folder>
    <Folder name="Wide">
      <Composition
        id="Nav-Ultra-21x9"
        component={Ultra}
        durationInFrames={150}
        fps={30}
        width={2560}
        height={1080}
      />
    </Folder>
  </>
);

registerRoot(Root);
