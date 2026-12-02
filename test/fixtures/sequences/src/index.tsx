import React from 'react';
import {
  Composition,
  Sequence,
  Series,
  registerRoot,
  useCurrentFrame,
} from 'remotion';

/**
 * v0.4.0 原生序列树 E2E 夹具（R11-SEQ-01…04 / R11-PLAYER-01…03）。
 *
 * 两个合成：
 *  - `Seq-Nested`（1920×1080，30fps，480 帧）：3 层嵌套、`<Series>`、隐藏节点、
 *    1 帧序列、条件渲染序列、`playbackRate=2`、`trimBefore` 全部覆盖。
 *  - `Seq-Plain`（1280×720，30fps，90 帧）：**零 `<Sequence>`**，验证回退单轨。
 *
 * 绝对窗口（按 `doc/remotion-native-timeline-design.md` §3.5 的实测口径；
 * `duration` 一律为父时钟长度）：
 *
 * | 序列 | 声明 | 绝对窗口 |
 * | --- | --- | --- |
 * | `Act1` | from=0 dur=120 | [0, 120) |
 * | `Act1/Scene` | from=20 dur=60 | [20, 80) |
 * | `Act1/Scene/Beat` | from=10 dur=1 | [30, 31) |
 * | `Fast` | from=130 dur=50 rate=2 | [130, 155)（父时钟 25） |
 * | `Trimmed` | from=190 dur=60 trim=20 | [190, 250) |
 * | `Hidden` | from=260 dur=40 showInTimeline=false | [260, 300)（不上大纲） |
 * | `Hidden/HiddenChild` | from=5 dur=20 | [265, 285)（压平到顶层） |
 * | `Acts`（`<Series>`） | from=300 dur=100 | [300, 400) |
 * | `Acts/ShotA` | dur=40 | [300, 340) |
 * | `Acts/ShotB` | dur=60 | [340, 400) |
 * | `Conditional` | from=420 dur=20（`f >= 420`） | [420, 440) |
 *
 * 结构键（§3.6）：`Act1#0`、`Act1#0/Scene#0`、`Act1#0/Scene#0/Beat#0`、
 * `Fast#0`、`Trimmed#0`、`Hidden#0/HiddenChild#0`、`Acts#0`、`Acts#0/ShotA#0`、
 * `Acts#0/ShotB#0`、`Conditional#0`。
 *
 * 刻意**不使用** `<AbsoluteFill>`：它会注册成隐式序列，混进大纲，
 * 让「序列行数量」断言失去区分力。所有可点选元素都带 `data-review-id`，
 * 坐标见 `test/e2e/sequence-helpers.ts` 的 `AT` 表，改动这里必须同步改 AT。
 */

const W = 1920;
const H = 1080;

/** 块状可点选目标：位置固定、颜色稳定，便于真实鼠标点选。 */
const Box: React.FC<{
  id: string;
  x: number;
  y: number;
  color: string;
  label: string;
}> = ({id, x, y, color, label}) => (
  <div
    data-review-id={id}
    style={{
      position: 'absolute',
      left: x,
      top: y,
      width: 260,
      height: 120,
      background: color,
      color: '#fff',
      fontFamily: 'sans-serif',
      fontSize: 28,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    }}
  >
    {label}
  </div>
);

export const Nested: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <div style={{position: 'absolute', inset: 0, background: '#081018'}}>
      {/* 根级元素：任何序列之外，用于「无命中 → 合成级锚点」与「回退单轨」 */}
      <Box id="root-box" x={40} y={40} color="#2a3f54" label={`root ${f}`} />

      {/* 3 层嵌套 */}
      <Sequence from={0} durationInFrames={120} name="Act1">
        <div style={{position: 'absolute', inset: 0}}>
          <Box id="act1-box" x={360} y={40} color="#264653" label="Act1" />
          <Sequence from={20} durationInFrames={60} name="Scene">
            <div style={{position: 'absolute', inset: 0}}>
              <Box id="scene-box" x={680} y={40} color="#2a9d8f" label="Scene" />
              {/* 1 帧序列 */}
              <Sequence from={10} durationInFrames={1} name="Beat">
                <Box id="beat-box" x={1000} y={40} color="#e9c46a" label="Beat" />
              </Sequence>
            </div>
          </Sequence>
        </div>
      </Sequence>

      {/* playbackRate=2：父时钟 50 帧，源码 100 帧 */}
      <Sequence from={130} durationInFrames={50} playbackRate={2} name="Fast">
        <Box id="fast-box" x={360} y={220} color="#e76f51" label={`Fast ${f}`} />
      </Sequence>

      {/* trimBefore=20：窗口仍在 [from, from+dur) */}
      <Sequence from={190} durationInFrames={60} trimBefore={20} name="Trimmed">
        <Box id="trimmed-box" x={680} y={220} color="#f4a261" label="Trimmed" />
      </Sequence>

      {/* 隐藏节点：自身不上大纲，子节点压平到顶层 */}
      <Sequence from={260} durationInFrames={40} name="Hidden" showInTimeline={false}>
        <Sequence from={5} durationInFrames={20} name="HiddenChild">
          <Box id="hidden-child-box" x={1000} y={220} color="#8ecae6" label="HiddenChild" />
        </Sequence>
      </Sequence>

      {/* <Series>：两个连续段 */}
      <Series from={300} durationInFrames={100} name="Acts">
        <Series.Sequence durationInFrames={40} name="ShotA">
          <Box id="shot-a-box" x={360} y={400} color="#6a4c93" label="ShotA" />
        </Series.Sequence>
        <Series.Sequence durationInFrames={60} name="ShotB">
          <Box id="shot-b-box" x={680} y={400} color="#1982c4" label="ShotB" />
        </Series.Sequence>
      </Series>

      {/* 条件渲染：帧 >= 420 才挂载，扫描必须发现它 */}
      {f >= 420 ? (
        <Sequence from={420} durationInFrames={20} name="Conditional">
          <Box id="conditional-box" x={1000} y={400} color="#ff595e" label="Conditional" />
        </Sequence>
      ) : null}
    </div>
  );
};

/** 零序列合成：验证大纲空态与底部回退单轨。 */
export const Plain: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background: '#101820',
        color: '#fff',
        fontFamily: 'sans-serif',
      }}
    >
      <Box id="plain-box" x={420} y={240} color="#3a506b" label={`Plain ${f}`} />
    </div>
  );
};

export const Root: React.FC = () => (
  <>
    <Composition
      id="Seq-Nested"
      component={Nested}
      durationInFrames={480}
      fps={30}
      width={W}
      height={H}
    />
    <Composition
      id="Seq-Plain"
      component={Plain}
      durationInFrames={90}
      fps={30}
      width={1280}
      height={720}
    />
  </>
);

registerRoot(Root);
