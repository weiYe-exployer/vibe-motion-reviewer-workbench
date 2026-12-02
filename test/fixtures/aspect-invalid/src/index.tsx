import React from 'react';
import {AbsoluteFill, Composition, registerRoot} from 'remotion';

/**
 * v0.3.0 非法尺寸兜底 E2E 夹具。
 *
 * `Broken-0x0` 声明在**最前**，Remotion 渲染 `<Composition>` 时会对宽高做
 * `validateDimension` 并抛 `TypeError`（非 number / NaN / 非有限 / 非整数 / <= 0）。
 * 没有错误边界时整棵 React 树卸载 → 页面白屏；有错误边界时只有被审子树失效，
 * `CompositionManager` 仍保留 2 个合成（含非法项），合法合成照常渲染。
 *
 * 单独成夹具的理由：React 即使被错误边界捕获仍会输出 `console.error`，
 * 混进主夹具会让「零 console error」断言永远不成立，等于用夹具设计掩盖缺陷来源。
 */

const Ok: React.FC = () => (
  <AbsoluteFill
    style={{
      background: '#101820',
      color: '#fff',
      justifyContent: 'center',
      alignItems: 'center',
      fontFamily: 'sans-serif',
    }}
  >
    <h1 style={{fontSize: 72}}>OK-MARK</h1>
  </AbsoluteFill>
);

const Broken: React.FC = () => (
  <AbsoluteFill style={{background: '#200'}}>
    <div style={{color: '#fff'}}>BROKEN</div>
  </AbsoluteFill>
);

export const Root: React.FC = () => (
  <>
    <Composition id="Broken-0x0" component={Broken} durationInFrames={30} fps={30} width={0} height={0} />
    <Composition id="Ok-16x9" component={Ok} durationInFrames={90} fps={30} width={1920} height={1080} />
  </>
);

registerRoot(Root);
