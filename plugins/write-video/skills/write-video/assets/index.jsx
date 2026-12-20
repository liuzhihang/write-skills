import React from 'react';
import { AbsoluteFill, Audio, Composition, Img, Sequence, interpolate, registerRoot, staticFile, useCurrentFrame } from 'remotion';
import initial from './timeline.json';

const Page = ({ file, frames, captions }) => {
  const frame = useCurrentFrame();
  const x = interpolate(frame, [0, Math.min(8, frames - 1)], [24, 0], { extrapolateRight: 'clamp' });
  return <AbsoluteFill style={{ padding: captions ? '48px 48px 240px' : '48px', transform: `translateX(${x}px)` }}>
    <Img src={staticFile(file)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
  </AbsoluteFill>;
};

const Film = timeline => <AbsoluteFill style={{ backgroundColor: 'white' }}>
  {timeline.audio && <Audio src={staticFile(timeline.audio)} />}
  {timeline.pages.map(({ file, from, frames }) =>
    <Sequence key={from} name={file} from={from} durationInFrames={frames}>
      <Page file={file} frames={frames} captions={timeline.captions.length > 0} />
    </Sequence>)}
  {timeline.captions.map(({ text, from, frames }) =>
    <Sequence key={from} name={text} from={from} durationInFrames={frames}>
      <div style={{ position: 'absolute', bottom: 90, left: 80, right: 80, textAlign: 'center',
        color: '#132337', font: 'bold 46px/1.25 sans-serif', lineBreak: 'anywhere', overflowWrap: 'anywhere' }}>{text}</div>
    </Sequence>)}
</AbsoluteFill>;

const Root = () => <Composition id="Film" component={Film} defaultProps={initial}
  durationInFrames={initial.frames} width={initial.width} height={initial.height} fps={initial.fps}
  calculateMetadata={({ props }) => ({ durationInFrames: props.frames })} />;

registerRoot(Root);
