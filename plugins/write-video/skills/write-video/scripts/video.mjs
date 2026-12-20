import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isMain, json, projectPath, projectRoot, sha256, writeNew } from './lib/paths.mjs';
import { assertGitPrivate, runTool, ServiceError } from './lib/services.mjs';
import { sensitive } from './lib/text.mjs';

function need(ok, message = '请检查视频清单、时间码与文件。') {
  if (!ok) throw new ServiceError(message);
}

function media(name, args, input, maxBuffer = 1024 * 1024) {
  const result = runTool(name, ['-v', 'error', ...args], { input, maxBuffer, timeout: 600000 });
  need(!result.error && result.status === 0 && !result.stderr.length,
    '媒体处理失败，请核对本地 FFmpeg、编码能力、文件完整性与长度。');
  return result.stdout;
}

function fileBytes(root, name, size, privateFile) {
  const file = projectPath(root, name);
  const stat = fs.lstatSync(file);
  need(stat.isFile() && stat.size > 0 && stat.size <= size, '请核对输入大小。');
  if (privateFile) {
    assertGitPrivate(file);
    need(stat.uid === process.getuid() && !(stat.mode & 0o077), '请核对生产文件的所有者和私有权限。');
  }
  return fs.readFileSync(file);
}

function read(root, name, pattern, size) {
  need(typeof name === 'string' && !sensitive(name) && pattern.test(name), '请核对媒体或清单类型。');
  // Only accept the private production manifest and its numbered WAV takes.
  const match = /^\.write\/publishing\/production-audio\/([a-f0-9]{64})\/(audio\.json|([1-9]\d?|100)\.wav)$/.exec(name);
  if (!match) {
    need(!name.split('/').some(part => !part || part.startsWith('.')), '请提供项目内的普通媒体或清单文件。');
    return fileBytes(root, name, size, false);
  }
  const [, planHash, , index] = match;
  const dir = '.write/publishing/production/' + planHash + '/';
  need(!fs.existsSync(projectPath(root, dir + 'failure.json')), '生产批次已中止。');
  const results = JSON.parse(fileBytes(root, dir + 'results.json', 256 * 1024, true));
  const claimBytes = fileBytes(root, dir + 'claim.json', 256 * 1024, true);
  const claim = JSON.parse(claimBytes);
  need(results.claimHash === sha256(claimBytes) && claim.planHash === planHash &&
    sha256(json(claim.plan)) === planHash && claim.plan.selection.projectHash === sha256(root) &&
    claim.plan.outputDir === '.write/publishing/production-audio' && results.records.length === claim.plan.calls &&
    results.records.every((record, i) => record.requestId === claim.requestIds[i] &&
      record.id === claim.plan.inventory[i].id && record.ttsHash === claim.plan.inventory[i].ttsHash),
    '请核对原项目、生产计划与领取记录。');
  const bytes = fileBytes(root, name, size, true);
  const expected = index ? results.records[Number(index) - 1]?.wavHash : results.manifestHash;
  need(results.planHash === planHash && results.manifest === path.posix.dirname(name) + '/audio.json' &&
    sha256(bytes) === expected, '生产清单或音轨散列不符。');
  return bytes;
}

function take(root, file) {
  const bytes = read(root, file, /\.(mp3|wav)$/i, 200 * 1024 * 1024);
  const format = path.extname(file).slice(1).toLowerCase();
  const pcm = media('ffmpeg', ['-xerror', '-protocol_whitelist', 'pipe', '-f', format, '-i', 'pipe:0',
    '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's24le', 'pipe:1'], bytes, 600 * 48000 * 3);
  const samples = pcm.length / 3;
  need(samples && Number.isInteger(samples) && pcm.some((_, i) =>
    i % 3 === 0 && Math.abs(pcm.readIntLE(i, 3)) >= 83886), '音轨为空或接近静音。');
  return { file, hash: sha256(bytes), samples, pcm };
}

const fields = (o, names) => o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).every(key => names.includes(key));
const time = n => Number.isSafeInteger(n) && n >= 0;
const template = () => fs.readFileSync(new URL('../assets/index.jsx', import.meta.url));

function narration(root, input) {
  const list = typeof input === 'string' ? [{ file: input, afterMs: 0 }] : input;
  need(Array.isArray(list) && list.length > 0 && list.length <= 100, '请提供完整录音或有序录音段。');
  const chunks = [];
  let samples = 0;
  const takes = list.map(row => {
    need(fields(row, ['file','afterMs']) && time(row.afterMs), '请明确每段后的停顿毫秒数。');
    const { file, hash, pcm } = take(root, row.file);
    const start = samples;
    samples += pcm.length / 3 + row.afterMs * 48;
    need(samples <= 600 * 48000, '录音连同停顿最长 10 分钟。');
    chunks.push(pcm, Buffer.alloc(row.afterMs * 48 * 3));
    return { file, hash, start, samples: pcm.length / 3, afterMs: row.afterMs };
  });
  const pcm = Buffer.concat(chunks);
  return { takes, samples, pcm, hash: sha256(pcm) };
}

function wave(pcm) {
  const head = Buffer.alloc(44);
  const pad = Buffer.alloc(pcm.length % 2);
  head.write('RIFF');
  head.writeUInt32LE(36 + pcm.length + pad.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(48000, 24);
  head.writeUInt32LE(144000, 28);
  head.writeUInt16LE(3, 32);
  head.writeUInt16LE(24, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm, pad]);
}

function prepare(root, spec) {
  const bytes = read(root, spec, /\.json$/, 256 * 1024);
  const data = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes));
  need(fields(data, ['schemaVersion','format','audio','endMs','pages','captions']) && data.schemaVersion === 1);
  const { format, pages, captions = [] } = data;
  const base = { schemaVersion: 1, projectHash: sha256(root), specHash: sha256(bytes),
    rendererHash: sha256(fs.readFileSync(new URL(import.meta.url))), format };
  if (format === 'wav') {
    need(fields(data, ['schemaVersion','format','audio']));
    const audio = narration(root, data.audio);
    const plan = { ...base, takes: audio.takes, samples: audio.samples, audioHash: audio.hash };
    return { plan, planHash: sha256(json(plan)), audio };
  }
  const gif = format === 'gif';
  need((gif || format === 'mp4') && Array.isArray(pages) && pages.length >= 1 && pages.length <= 60);
  const [fps, width, height] = gif ? [10, 540, 720] : [30, 1080, 1440];
  need(Array.isArray(captions) && (!gif || (!captions.length && data.audio === undefined)),
    'GIF 只接收无声画面。需要音轨或字幕时请选 MP4。');
  const audio = data.audio === undefined ? null : narration(root, data.audio);
  need(audio ? data.endMs === undefined : time(data.endMs), '有声按实际音轨结束，无声请给出 endMs。');
  const endMs = audio ? audio.samples / 48 : data.endMs;
  need(endMs > 0 && endMs <= (gif ? 12000 : 600000), '请核对时长，GIF 最长 12 秒，MP4 最长 10 分钟。');
  const frame = ms => Math.ceil(ms * fps / 1000);
  const frames = audio ? Math.ceil(audio.samples / 1600) : frame(endMs);
  const images = [];
  let total = 0;
  const shots = pages.map(({ atMs, image }, i) => {
    need(fields(pages[i], ['atMs','image']) && time(atMs) && (i || atMs === 0) && atMs < endMs);
    const from = frame(atMs);
    const count = (i + 1 === pages.length ? frames : frame(pages[i + 1].atMs)) - from;
    need(count >= 2, '图页须从零开始，依次排列并各保留至少两帧。');
    const raw = read(root, image, /\.(png|jpe?g)$/i, 24 * 1024 * 1024);
    total += raw.length;
    need(total <= 256 * 1024 * 1024, '本地样片的图页总量超出 256 MiB。');
    const png = /\.png$/i.test(image);
    need(png ? raw.readUInt32BE(0) === 0x89504e47 : raw.readUInt16BE(0) === 0xffd8, '请核对图页格式。');
    images.push(raw);
    return { file: 'page-' + i + (png ? '.png' : '.jpg'), hash: sha256(raw), from, frames: count };
  });
  const cues = captions.map(({ startMs, endMs: end, text }, i) => {
    need(fields(captions[i], ['startMs','endMs','text']) && time(startMs) && time(end) &&
      end <= endMs && frame(end) > frame(startMs) && (!i || startMs >= captions[i-1].endMs),
    '字幕须按顺序排列，不得交叠、超出音轨或短于可显示的帧间隔。');
    need(typeof text === 'string' && text === text.trim() && text.length && [...text].length <= 36 &&
      !sensitive(text) && !/[<>\r\n{}]/.test(text), '每条字幕使用 1 至 36 个纯文本字符。');
    return { text, startMs, endMs: end, timestampMs: null, confidence: null,
      from: frame(startMs), frames: frame(end) - frame(startMs) };
  });
  const plan = { ...base, templateHash: sha256(template()), takes: audio?.takes ?? [],
    fps, width, height, frames, pages: shots, captions: cues,
    audio: audio ? 'master.pcm' : null, audioHash: audio?.hash ?? null, samples: audio?.samples ?? 0 };
  return { plan, planHash: sha256(json(plan)), images, audio };
}

function srt(cues) {
  const stamp = ms => new Date(ms).toISOString().slice(11, 23).replace('.', ',');
  return cues.map(({ text, startMs, endMs }, i) =>
    [i + 1, stamp(startMs) + ' --> ' + stamp(endMs), text, ''].join('\n')).join('\n');
}

// Write and verify in a private sibling first. Reserve the final path with
// exclusive creation so a concurrent export cannot replace an existing item.
function publish(root, relative, populate, directory = false) {
  const parent = path.posix.dirname(relative);
  fs.mkdirSync(projectPath(root, parent), { recursive: true, mode: 0o700 });
  const scratch = fs.mkdtempSync(projectPath(root, parent) + '/.export-');
  const staging = path.relative(root, scratch) + '/ready';
  try {
    const result = populate(staging);
    const dest = projectPath(root, relative);
    if (directory) fs.mkdirSync(dest, { mode: 0o700 });
    else fs.closeSync(fs.openSync(dest, 'wx', 0o600));
    const reserved = fs.lstatSync(dest);
    try {
      fs.renameSync(projectPath(root, staging), projectPath(root, relative));
    } catch (error) {
      const entry = fs.lstatSync(dest, { throwIfNoEntry: false });
      if (entry && entry.dev === reserved.dev && entry.ino === reserved.ino) {
        if (directory) fs.rmdirSync(dest);
        else if (!entry.size) fs.unlinkSync(dest);
      }
      throw error;
    }
    return result;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// Ordinary projects need no Git executable. A worktree must exclude private media.
function checkOutput(file) {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (fs.lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false })) return assertGitPrivate(file);
    if (dir === path.dirname(dir)) return;
  }
}

function save(root, relative, bytes) {
  checkOutput(projectPath(root, relative));
  return publish(root, relative, staging => {
    const hash = hashFile(writeNew(root, staging, bytes));
    need(hash === sha256(bytes), '输出核对失败。');
    return hash;
  });
}

function makeProject(root, { plan, planHash, images, audio }, batch) {
  need(plan.format === 'mp4', '可编辑工程使用 MP4 时间轴。');
  const dir = batch ? 'video/remotion/batches/' + planHash : 'video/remotion';
  need(!fs.existsSync(projectPath(root, dir)), '已有视频工程或批次，请沿用现有工程或核对差异。');
  if (batch) need(hashFile(projectPath(root, 'video/remotion/index.jsx')) === plan.templateHash,
    '模板已修改，请先核对接口和时间轴。');
  const files = batch ? {} : { 'index.jsx': template(), 'package.json': json({
    name: 'video-preview', private: true, scripts: { studio: 'remotion studio index.jsx --no-open' },
    dependencies: { remotion: '4.0.526', react: '19.2.8', 'react-dom': '19.2.8' },
    devDependencies: { '@remotion/cli': '4.0.526' }
  }), '.gitignore': 'node_modules/\nout/\npublic/\nbatches/\n' };
  plan.pages.forEach((page, i) => { files['public/' + page.file] = images[i]; });
  if (audio) files['public/master.wav'] = wave(audio.pcm);
  files['timeline.json'] = json({ ...plan, planHash, audio: audio ? 'master.wav' : null });
  if (batch) {
    for (const name of Object.keys(files)) checkOutput(projectPath(root, dir + '/' + name));
  }
  return publish(root, dir, staging => {
    const hashes = {};
    for (const [name, bytes] of Object.entries(files)) {
      const file = writeNew(root, staging + '/' + name, bytes);
      hashes[name] = hashFile(file);
      need(hashes[name] === sha256(bytes), '工程写入后核对失败。');
    }
    return { dir, planHash, hashes };
  }, true);
}

function encode(dir, { plan, images, audio }, out) {
  const { width, height, pages, fps, captions, format } = plan;
  const args = ['-xerror', '-nostdin', '-n'];
  const filters = [];
  const input = (file, bytes, flags) => {
    const target = path.join(dir, file);
    fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
    args.push('-protocol_whitelist', 'file', ...flags, '-i', target);
  };
  for (const [i, { file, frames }] of pages.entries()) {
    input(file, images[i], ['-f', file.endsWith('png') ? 'png_pipe' : 'jpeg_pipe', '-framerate', String(fps)]);
    const margin = width / 45;
    const bottom = captions.length ? 240 : margin * 2;
    // Translate the intact page into the spare margin, then hold it until the next cue.
    filters.push('[' + i + ':v]scale=' + (width - margin * 4) + ':' + (height - margin * 2 - bottom) +
      ':out_color_matrix=bt709:out_range=tv:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,format=yuv420p,' +
      'pad=' + (width + margin * 2) + ':' + height + ':(ow-iw)/2:(oh-ih-' + (bottom - margin * 2) + ')/2:white,' +
      'loop=loop=' + (frames - 1) + ':size=1:start=0,setpts=N/(' + fps + '*TB),' +
      'crop=' + width + ':' + height + ':x=\'min(1,n/' + Math.min(8, frames - 1) + ')*' + margin + '\':y=0[p' + i + ']');
  }
  filters.push(pages.map((_, i) => '[p' + i + ']').join('') + 'concat=n=' + pages.length + ':v=1:a=0[v]');
  if (audio) input(plan.audio, audio.pcm, ['-f','s24le','-ar','48000','-ac','1']);
  if (captions.length) input('captions.srt', srt(captions), ['-f','srt']);
  if (format === 'gif') {
    filters.push('[v]split[x][y]', '[x]palettegen[pal]', '[y][pal]paletteuse[g]');
    args.push('-filter_complex', filters.join(';'), '-map','[g]', '-loop','0');
  } else {
    args.push('-filter_complex', filters.join(';'), '-map','[v]', '-c:v','libx264','-crf','18',
      '-pix_fmt','yuv420p','-color_range','tv','-colorspace','bt709','-movflags','+faststart');
    if (audio) args.push('-map',pages.length + ':a','-c:a','aac','-ar','48000','-b:a','160k');
    if (captions.length) args.push('-map',(pages.length + Number(Boolean(audio))) + ':s',
      '-c:s','mov_text','-disposition:s:0','default');
  }
  media('ffmpeg', [...args, '-map_metadata','-1', '-r', String(fps), out]);
}

export function gifSeconds(video, packets, plan) {
  need(packets?.length === plan.frames && packets.every((packet, i) =>
    Math.abs(Number(packet.pts_time) - i / plan.fps) < 0.001 &&
    Math.abs(Number(packet.duration_time) - 1 / plan.fps) < 0.001), 'GIF 逐帧时间与计划不符。');
  const seconds = Number(video?.duration);
  if (video?.duration == null || video.duration === 'N/A' || seconds === 0) {
    const last = packets.at(-1);
    return Math.round((Number(last.pts_time) + Number(last.duration_time)) * 1000) / 1000;
  }
  return seconds;
}

function inspect(file, plan) {
  const input = ['-protocol_whitelist','file','-f',plan.format === 'gif' ? 'gif' : 'mov','-i',file];
  const gif = plan.format === 'gif';
  const extra = gif ? ['-show_packets','-show_entries','packet=pts_time,duration_time:stream'] :
    ['-show_frames','-show_entries','frame=media_type,pts_time:stream'];
  // Ten minutes can contain 18,000 video frames and over 28,000 AAC frames.
  const { streams, packets, frames } = JSON.parse(media('ffprobe',
    [...input, '-count_frames', '-show_streams', ...extra, '-of','json=compact=1'], undefined, 8 * 1024 * 1024));
  const video = streams.find(s => s.codec_type === 'video');
  const audio = streams.find(s => s.codec_type === 'audio');
  const sub = streams.find(s => s.codec_type === 'subtitle');
  const seconds = gif ? gifSeconds(video, packets, plan) : Number(video?.duration);
  need(streams.length === 1 + Number(Boolean(plan.audio)) + Number(Boolean(plan.captions.length)) &&
    video?.codec_name === (plan.format === 'gif' ? 'gif' : 'h264') &&
    video.width === plan.width && video.height === plan.height && Number(video.nb_read_frames) === plan.frames &&
    Math.abs(seconds - plan.frames / plan.fps) < 0.001 &&
    (plan.format === 'gif' || (video.pix_fmt === 'yuv420p' && video.avg_frame_rate === plan.fps + '/1')),
  '视频轨、画幅、帧率、帧数或时长有差异。');
  if (!gif) {
    const pictures = frames.filter(frame => frame.media_type === 'video');
    need(pictures.length === plan.frames && pictures.every((frame, i) =>
      Math.abs(Number(frame.pts_time) - i / plan.fps) < 0.001), '视频逐帧时间与计划不符。');
    if (plan.audio) need(Math.abs(Number(frames.find(frame => frame.media_type === 'audio')?.pts_time)) < 0.001,
      '音轨起点与计划不符。');
  }
  if (plan.audio) need(audio?.codec_name === 'aac' && audio.sample_rate === '48000' && audio.channels === 1 &&
    Math.abs(Number(audio.duration) - plan.samples / 48000) <= 1 / plan.fps, '请核实音轨格式和长度。');
  if (plan.captions.length) {
    need(sub?.codec_name === 'mov_text', '字幕轨缺失。');
    const actual = media('ffmpeg', ['-xerror', ...input, '-map','0:s:0','-f','srt','pipe:1']).toString();
    need(actual.replaceAll('\r\n','\n').trim() === srt(plan.captions).trim(), '请核实字幕内容与时间码。');
  }
  return { frames: plan.frames, seconds, codec: video.codec_name,
    audio: audio?.codec_name ?? null, captions: plan.captions.length, humanReview: 'pending' };
}

function hashFile(file) {
  return sha256(fs.readFileSync(file));
}

export function video(options) {
  const { action, spec } = options;
  const root = projectRoot(options['project-root']);
  const batch = prepare(root, spec);
  const { plan, planHash } = batch;
  const dir = '.tmp/write-skills/video/' + planHash;
  const output = dir + (plan.format === 'wav' ? '/master.wav' : '/preview.' + plan.format);
  if (action === 'plan') return { plan, planHash, output };
  need(planHash === options.plan, '请核对原始计划散列，输入或渲染器可能已变化。');
  if (plan.format === 'wav') {
    need(action === 'master', '录音合成请用 master。');
    const bytes = wave(batch.audio.pcm);
    return { output, planHash, hash: save(root, output, bytes), samples: plan.samples };
  }
  if (action === 'init' || action === 'batch') return makeProject(root, batch, action === 'batch');
  if (action === 'captions') {
    need(plan.captions.length, '没有已对齐的字幕。');
    const name = dir + '/captions.srt';
    const content = srt(plan.captions);
    return { file: name, hash: save(root, name, content), planHash };
  }
  const dest = projectPath(root, output);
  if (action === 'qa') {
    need(/^[a-f0-9]{64}$/.test(options['video-hash']) && hashFile(dest) === options['video-hash'],
      '请核对原始成片散列。');
    return { ...inspect(dest, plan), output, planHash, videoHash: options['video-hash'] };
  }
  need(action === 'render' && !fs.existsSync(dest), '检查操作与目标文件，已有预览不会覆盖。');
  checkOutput(dest);
  fs.mkdirSync(projectPath(root, dir), { recursive: true, mode: 0o700 });
  const scratch = fs.mkdtempSync(projectPath(root, dir) + '/render-');
  try {
    const out = path.join(scratch, 'preview.' + plan.format);
    encode(scratch, batch, out);
    const report = inspect(out, plan);
    const videoHash = hashFile(out);
    need(prepare(root, spec).planHash === planHash, '渲染期间输入有变化，请核实。');
    publish(root, output, staging => {
      const target = projectPath(root, staging);
      fs.chmodSync(out, 0o600);
      fs.renameSync(out, target);
      need(hashFile(target) === videoHash, '预览写后回读失败。');
    });
    return { ...report, output, planHash, videoHash };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) {
  try {
    const keys = ['project-root','action','spec','plan','video-hash'];
    const options = Object.fromEntries(keys.map(key => [key, { type: 'string' }]));
    const { values, tokens } = parseArgs({ options, tokens: true });
    need(tokens.length === Object.keys(values).length, '每个参数只能指定一次。');
    console.log(json(video(values)));
  } catch (error) {
    console.error(error instanceof ServiceError ? error.message : '未完成，请核对文件、权限、工具和目标冲突。');
    process.exitCode = 1;
  }
}
