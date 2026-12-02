import React from 'react';
import {AbsoluteFill, Composition, Sequence, interpolate, registerRoot, useCurrentFrame} from 'remotion';
import {Act1} from './Act1.tsx';
import {Act2} from './Act2.tsx';
import {PORTRAIT_TOTAL_FRAMES, ReviewDemo3x4} from './ReviewDemo3x4.tsx';

/** 审阅工作台示例：第一幕 3 秒（90 帧 @30fps）+ 第二幕 10 秒（300 帧），合计 390 帧。
 *
 * 合成：`ReviewDemo-16x9`，1920×1080，30fps，390 帧。
 * 幕区间：第一幕 [0, 90)，第二幕 [90, 390)，两段 Sequence **不重叠**。
 *
 * 两幕观感刻意不同：
 *   - 第一幕：冷色深海 + 56 个漂移发光粒子 + 扬声器式脉冲信标 + 流动洋流条
 *   - 第二幕：近黑工程底 + 旋转齿轮 + 扫动指针 + 弹簧淡入说明块
 *
 * 幕间切换是「淡出至黑 → 再淡入」，不是交叉淡化：
 *   - 第一幕最后 12 帧（78–89）自身淡到全黑；
 *   - 第二幕开头 12 帧（90–101）从全黑淡入。
 * 两段动画没有同时在屏幕上可见的时段，因此不破坏「各幕各占自己的时长」的划分。
 */

export const ACT1_FRAMES = 90;
export const ACT2_FRAMES = 300;
export const TOTAL_FRAMES = ACT1_FRAMES + ACT2_FRAMES;

/** 淡出/淡入各占 12 帧，分属两段互不重叠的 Sequence。 */
const FADE_FRAMES = 12;

/** 第一幕末尾 12 帧：淡出至黑。 */
const FadeOut: React.FC<{children: React.ReactNode}> = ({children}) => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [ACT1_FRAMES - FADE_FRAMES, ACT1_FRAMES], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return <AbsoluteFill style={{opacity}}>{children}</AbsoluteFill>;
};

/** 第二幕开头 12 帧：从黑淡入。两段 Sequence 不重叠，故不构成交叉淡化。 */
const FadeIn: React.FC<{children: React.ReactNode}> = ({children}) => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, FADE_FRAMES], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return <AbsoluteFill style={{opacity}}>{children}</AbsoluteFill>;
};

export const ReviewDemo: React.FC = () => (
  <AbsoluteFill style={{backgroundColor: '#000'}}>
    <Sequence from={0} durationInFrames={ACT1_FRAMES} name="Act1-深海浮游">
      <FadeOut>
        <Act1 />
      </FadeOut>
    </Sequence>

    <Sequence from={ACT1_FRAMES} durationInFrames={ACT2_FRAMES} name="Act2-机械剖面">
      <FadeIn>
        <Act2 />
      </FadeIn>
    </Sequence>
  </AbsoluteFill>
);

export const Root: React.FC = () => (
  <>
    <Composition
      id="ReviewDemo-16x9"
      component={ReviewDemo}
      durationInFrames={TOTAL_FRAMES}
      fps={30}
      width={1920}
      height={1080}
    />

    {/* 3:4 竖屏审阅示例：1080×1440 · 30fps · 300 帧（三幕 Series）。 */}
    <Composition
      id="ReviewDemo-3x4"
      component={ReviewDemo3x4}
      durationInFrames={PORTRAIT_TOTAL_FRAMES}
      fps={30}
      width={1080}
      height={1440}
    />
  </>
);

registerRoot(Root);
