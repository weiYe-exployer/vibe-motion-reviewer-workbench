import React from 'react';
import {AbsoluteFill, Audio, Composition, registerRoot, useCurrentFrame} from 'remotion';

/** 1 采样静音 WAV（data URI），用于验证同帧挂载 >24 条 <Audio> 时不会触发 Remotion 共享音频池上限崩溃。 */
const SILENT_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

const AUDIO_TRACK_COUNT = 28;

const ManyAudio: React.FC = () => {
  const f = useCurrentFrame();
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
      <div data-testid="many-audio-frame">MANY AUDIO FRAME {f}</div>
      {Array.from({length: AUDIO_TRACK_COUNT}, (_, i) => (
        <Audio key={i} src={SILENT_WAV} volume={0} />
      ))}
    </AbsoluteFill>
  );
};

export const Root: React.FC = () => (
  <Composition
    id="ManyAudio-16x9"
    component={ManyAudio}
    durationInFrames={90}
    fps={30}
    width={1280}
    height={720}
  />
);

registerRoot(Root);
