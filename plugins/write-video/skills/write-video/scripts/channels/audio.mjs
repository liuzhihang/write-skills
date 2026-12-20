import { runTool, ServiceError } from '../lib/services.mjs';

function tool(name, args, input) {
  const result = runTool(name, args, { input, maxBuffer: 6 * 1024 * 1024 });
  if (result.status !== 0 || result.error) {
    throw new ServiceError('请检查 ffmpeg、ffprobe 是否可用以及音频是否完整。');
  }
  return result.stdout;
}

export const maxSeconds = 40;

export function preflight() {
  for (const name of ['ffmpeg', 'ffprobe']) tool(name, ['-version'], Buffer.alloc(1));
}

// Only a pipe and an explicit demuxer. A playlist cannot request a file or URL.
export function decode(input, format, fromApi) {
  const flags = ['-v', 'error', '-protocol_whitelist', 'pipe', '-f', format, '-i', 'pipe:0'];
  const { streams } = JSON.parse(tool('ffprobe', [...flags, '-count_frames', '-show_streams', '-of', 'json'], input));
  if (streams.length !== 1 || streams[0].codec_type !== 'audio' ||
      (fromApi && (streams[0].codec_name !== 'mp3' || streams[0].sample_rate !== '48000'))) {
    throw new ServiceError('音轨或采样率与计划不符。');
  }
  const pcm = tool('ffmpeg', ['-xerror', ...flags, '-ac', '1', '-ar', '48000', '-f', 's24le', 'pipe:1'], input);
  const samples = pcm.length / 3;
  const seconds = samples / 48000;
  if (!Number.isInteger(samples) || seconds <= 0 || seconds > maxSeconds) {
    throw new ServiceError(`请提供不超过 ${maxSeconds} 秒的非空试听音频。`);
  }
  let peak = 0, sum = 0, active = 0;
  for (let i = 0; i < pcm.length; i += 3) {
    const v = Math.abs(pcm.readIntLE(i, 3)) / 8388608;
    peak = Math.max(v, peak);
    sum += v * v;
    if (v >= 0.001) active++;
  }
  if (peak < 0.01 || active < samples * 0.01 || sum / samples < 1e-5) {
    throw new ServiceError('音频接近静音，请核对原始录音。');
  }
  // Identical WAV headers strip identifying metadata and make equal PCM compare equal.
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  // RIFF pads odd chunk lengths. The data size counts only PCM bytes.
  const pad = Buffer.alloc(pcm.length % 2);
  header.writeUInt32LE(pcm.length + pad.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(48000, 24);
  header.writeUInt32LE(48000 * 3, 28);
  header.writeUInt16LE(3, 32);
  header.writeUInt16LE(24, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return { seconds, wav: Buffer.concat([header, pcm, pad]) };
}
