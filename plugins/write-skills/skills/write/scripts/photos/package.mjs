import fs from 'node:fs';
import path from 'node:path';
import { runTool, ServiceError } from '../lib/services.mjs';
import { parseArgs } from 'node:util';
import { isMain, projectRoot, projectPath, writeNew, json } from '../lib/paths.mjs';
import { contentPath } from '../preview/inputs.mjs';
import { checkAlt, packagePhotoSet } from './photos.mjs';

function decode({ type, bytes, width, height, frames }, page) {
  const format = { 'image/gif': 'gif', 'image/png': 'png_pipe', 'image/jpeg': 'jpeg_pipe' }[type];
  // Pipe the checked bytes, never a path supplied by a project. The demuxer
  // and protocol are fixed so a mislabeled playlist cannot fetch resources.
  const run = () => runTool('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-xerror', '-protocol_whitelist', 'pipe',
    '-f', format, '-i', 'pipe:0', '-map', '0:v:0', '-fps_mode', 'passthrough',
    '-f', 'framehash', '-hash', 'sha256', 'pipe:1'
  ], { input: bytes, encoding: 'utf8', timeout: 30000 });
  // Only repeat a silent timeout of this read-only operation on the same bytes.
  let result = run();
  if (result.error?.code === 'ETIMEDOUT' && !result.stderr) result = run();
  if (result.error?.code === 'ETIMEDOUT') {
    throw new Error('第 ' + page + ' 张图片本地解码超时，未写入素材包。请检查 ffmpeg 和系统负载。');
  }
  if (result.error || result.status !== 0 || result.stderr ||
      !result.stdout.split('\n').includes(`#dimensions 0: ${width}x${height}`) ||
      result.stdout.split('\n').filter(line => /^0,/.test(line)).length !== (frames ?? 1)) {
    throw new Error('第 ' + page + ' 张图片解码失败或解码尺寸、帧数不一致。请检查原图和 ffmpeg。');
  }
}

export function packagePhotos(dir, { source, output, alt }) {
  const root = projectRoot(dir);
  const warnings = [];
  const { copy, images, report } = packagePhotoSet(root, source, warnings, output === undefined && alt === undefined);
  if (alt !== undefined) {
    if (!Array.isArray(alt) || alt.length !== images.length) throw new Error('请按图序为每张图片提供一条 --alt。');
    for (const [i, row] of report.images.entries()) {
      const description = checkAlt(alt[i]);
      if (row.alt !== undefined && description !== row.alt) {
        throw new Error('第 ' + row.order + ' 张图片的替代文字与已有图序不符。');
      }
      row.alt = description;
    }
  }
  for (const [index, image] of images.entries()) decode(image, index + 1);
  if (report.copyBound === false) {
    return { ...report, imagesMatched: true, publishable: false, message: '图片匹配，配文未绑定，不可发布。',
      ...(warnings.length ? { warnings } : {}) };
  }
  if (output !== undefined) {
    const files = new Map([['post.md', copy.bytes]]);
    for (const image of images) files.set(path.posix.basename(image.source), image.bytes);
    const folder = contentPath(root, output);
    if (fs.existsSync(folder)) throw new Error('目标目录已存在，请另选新目录。');
    const inventory = Buffer.from(json(report));
    if (inventory.length > 65536) throw new Error('导出图序超过 64 KiB，请核对替代文字后再打包。');
    fs.mkdirSync(path.dirname(folder), { recursive: true, mode: 0o700 });
    fs.mkdirSync(contentPath(root, output), { mode: 0o700 });
    // Write the inventory last. An interrupted export has no complete receipt.
    files.set('image-order.json', inventory);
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
    const { values } = parseArgs({ options: { 'project-root': string, source: string, output: string, alt: { ...string, multiple: true } } });
    console.log(json(packagePhotos(values['project-root'], values)));
  } catch (e) {
    console.error(e instanceof ServiceError || !e.code ? e.message : '核验未完成，请检查项目、文件权限与参数。');
    process.exitCode = 1;
  }
}
