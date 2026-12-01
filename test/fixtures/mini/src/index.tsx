import React from 'react';
import {AbsoluteFill, Composition, registerRoot, useCurrentFrame, interpolate} from 'remotion';

/** 最小夹具：单合成 1920×1080×90f，用于集成测试（服务/HTTP/持久化）。
 *  无外部资源依赖，可在任意临时目录独立打包。 */

const Title: React.FC = () => {
  const f = useCurrentFrame();
  const opacity = interpolate(f, [0, 30], [0, 1], {extrapolateRight: 'clamp'});
  return (
    <AbsoluteFill
      style={{
        background: '#101820',
        color: '#fff',
        justifyContent: 'center',
        alignItems: 'center',
        fontFamily: 'sans-serif',
      }}
    >
      <h1 style={{opacity}}>MINI FIXTURE</h1>
      <p style={{opacity}}>frame {f}</p>
    </AbsoluteFill>
  );
};

export const Root: React.FC = () => (
  <>
    <Composition
      id="Mini-16x9"
      component={Title}
      durationInFrames={90}
      fps={30}
      width={1920}
      height={1080}
    />
  </>
);

registerRoot(Root);
