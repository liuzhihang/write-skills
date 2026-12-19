import fs from 'node:fs';
import path from 'node:path';
import { runTool, ServiceError } from '../lib/services.mjs';
import { parseArgs } from 'node:util';
import { isMain, projectRoot, projectPath, writeNew, json } from '../lib/paths.mjs';
import { contentPath, readCopy } from '../preview/inputs.mjs';
import { photoSet } from './photos.mjs';

function decode({ type, bytes, width, height, frames }) {
  const format = { 'image/gif': 'gif', 'image/png': 'png_pipe', 'image/jpeg': 'jpeg_pipe' }[type];
  // Pipe the checked bytes, never a path supplied by a project. The demuxer
  // and protocol are fixed so a mislabeled playlist cannot fetch resources.
  const result = runTool('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-xerror', '-protocol_whitelist', 'pipe',
    '-f', format, '-i', 'pipe:0', '-map', '0:v:0', '-fps_mode', 'passthrough',
    '-f', 'framehash', '-hash', 'sha256', 'pipe:1'
  ], { input: bytes, encoding: 'utf8', timeout: 30000 });
  if (result.status !== 0 || result.stderr ||
      !result.stdout.split('\n').includes(`#dimensions 0: ${width}x${height}`) ||
      result.stdout.split('\n').filter(line => /^0,/.test(line)).length !== (frames ?? 1)) {
    throw new Error('图片解码失败或解码尺寸、帧数不一致。请检查原图和 ffmpeg。');
  }
}

export function packagePhotos(dir, { source, output }) {
  const root = projectRoot(dir);
  const copy = readCopy(root, source, true);
  const warnings = [];
  const { images, report } = photoSet(root, source, copy, true, warnings);
  const files = new Map([['post.md', copy.bytes]]);
  for (const image of images) {
    decode(image);
    const file = path.posix.basename(image.source);
    files.set(file, image.bytes);
  }
  if (output !== undefined) {
    const folder = contentPath(root, output);
    if (fs.existsSync(folder)) throw new Error('目标目录已存在，请另选新目录。');
    fs.mkdirSync(path.dirname(folder), { recursive: true, mode: 0o700 });
    fs.mkdirSync(contentPath(root, output), { mode: 0o700 });
    // Write the inventory last. An interrupted export has no complete receipt.
    files.set('image-order.json', Buffer.from(json(report)));
    for (const [file, bytes] of files) {
      const rel = output + '/' + file;
      writeNew(root, rel, bytes);
      if (!fs.readFileSync(projectPath(root, rel)).equals(bytes)) throw new Error('素材写后复核失败。');
    }
  }
  return warnings.length ? { ...report, warnings } : report;
}

if (isMain(import.meta.url)) {
  try {
    const string = { type: 'string' };
    const { values } = parseArgs({ options: { 'project-root': string, source: string, output: string } });
    console.log(json(packagePhotos(values['project-root'], values)));
  } catch (e) {
    console.error(e instanceof ServiceError || !e.code ? e.message : '核验未完成，请检查项目、文件权限与参数。');
    process.exitCode = 1;
  }
}
