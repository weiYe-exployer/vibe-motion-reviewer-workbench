import React from 'react';
import {AbsoluteFill, Composition, registerRoot, useCurrentFrame} from 'remotion';

/** 意见两态 / 定义级定位专用夹具（与示例工程完全解耦）。
 *
 * 单合成 `Anchors-16x9`，1280×720，30fps，180 帧。刻意提供：
 * - `anchors-stable`：元素**自身**带唯一 `data-review-id`（稳定身份）。
 * - 三个同定义实例：`[0,1,2].map` 的 `<rect>`，靠 React key 区分。
 * - `anchors-group`：共享祖先 `data-review-id` 的两个同构子元素（祖先 id 只能缩小范围）。
 * - 两个**内容完全相同**的兄弟 `<circle>`：无 key、无自身 id（同定义候选 → 歧义）。
 * - `anchors-dup`：两个元素共用同一个 `data-review-id`（重复 id，不得当身份）。
 * - `anchors-removable`：帧 < 60 才渲染，用于「删除目标」变体。
 *
 * 变体（行移 / 格式化 / 改定义）由测试复制本夹具到 `~/tmp` 后修改副本实现；
 * 仓库内本文件只读。
 *
 * 坐标约定：点选坐标见 test/e2e/anchor-helpers.ts 的 AT 表，改动需同步。
 */

const W = 1280;
const H = 720;

const Anchors: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{background: '#0b1a24'}}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        {/* 稳定身份：元素自身 data-review-id */}
        <circle data-review-id="anchors-stable" cx={160} cy={160} r={50} fill="#ffd489" />

        {/* 同定义多实例：React key 区分 */}
        {[0, 1, 2].map((i) => (
          <rect key={i} x={240 + i * 140} y={250} width={80} height={80} fill="#7fe5cb" />
        ))}

        {/* 共享祖先标识：两个同构子元素 */}
        <g data-review-id="anchors-group">
          <rect x={760} y={260} width={80} height={80} fill="#a8c8ff" />
          <rect x={760} y={380} width={80} height={80} fill="#a8c8ff" />
        </g>

        {/* 同定义候选：两个源码完全一致的兄弟，无 key、无自身 id（身份不可唯一确认） */}
        <circle cx={1050} cy={200} r={40} fill="#f4a282" />
        <circle cx={1050} cy={200} r={40} fill="#f4a282" />

        {/* 重复 id：不得当作身份 */}
        <circle data-review-id="anchors-dup" cx={200} cy={600} r={30} fill="#ffffff" />
        <circle data-review-id="anchors-dup" cx={320} cy={600} r={30} fill="#ffffff" />

        {/* 可删除目标：只在帧 < 60 渲染 */}
        {f < 60 ? (
          <circle data-review-id="anchors-removable" cx={1100} cy={600} r={40} fill="#ff9a3c" />
        ) : null}

        {/* 唯一定义、无自身标识、无 key：点选只能得到 cssPath 实例线索。
            用于「定义可定位 ≠ 实例可定位」（验收后裁决 A）。 */}
        <ellipse cx={100} cy={500} rx={40} ry={25} fill="#9fd3ff" />
      </svg>
    </AbsoluteFill>
  );
};

export const Root: React.FC = () => (
  <>
    <Composition
      id="Anchors-16x9"
      component={Anchors}
      durationInFrames={180}
      fps={30}
      width={W}
      height={H}
    />
  </>
);

registerRoot(Root);
