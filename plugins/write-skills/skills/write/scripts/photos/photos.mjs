import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '../lib/paths.mjs';
import { contentPath, readImage, readLimited } from '../preview/inputs.mjs';

function checkCaption(body) {
  const lines = body.trim().split('\n');
  const tags = lines.pop().trim().split(/\s+/);
  if (!lines.join('').trim() || tags.length > 3 || tags.some(t => !/^#[\p{L}\p{N}_-]+$/u.test(t)) ||
      new Set(tags.map(t => t.toLowerCase())).size !== tags.length) {
    throw new Error('配文末行应另列 1–3 个不重复的 #标签，前面需要正文。');
  }
  if (/^[ \t]*#\s|<[^>]+>|!?\[[^\]]*]\([^)]+\)/m.test(body)) throw new Error('请使用纯文本配文。');
}

export function photoSet(root, source, copy, accepted, warnings) {
  if (accepted) checkCaption(copy.body);
  const dir = path.dirname(contentPath(root, source));
  const names = fs.readdirSync(dir).filter(name => /^P?\d+.*\.(?:png|jpe?g|gif|webp|svg|avif|heic)$/i.test(name));
  const extra = names.find(name => !/\.(?:png|jpe?g|gif)$/i.test(name));
  if (extra) {
    const ext = path.extname(extra).toUpperCase();
    throw new Error('图组中有编号的 ' + ext + ' 文件，请把源图移入 source/，只保留 PNG、JPEG 或多帧 GIF 成图。');
  }
  if (!names.length && !accepted) {
    warnings.push('未找到编号图，请在配文旁准备 01.png 等图片。');
    return { images: [] };
  }
  if (!names.length || names.length > 20) throw new Error('贴图数量应为 1–20 张。');
  const sequence = name => Number(name.match(/^P?(\d+)/i)[1]);
  names.sort((a, b) => sequence(a) - sequence(b));
  const images = [];
  for (const [i, name] of names.entries()) {
    if (!/^P?\d{2}(?:[-_].+)?\.(png|jpe?g|gif)$/i.test(name) || sequence(name) !== i + 1) {
      if (accepted) throw new Error('图片请从 01 连续编号，不可重号，仅支持 PNG、JPEG 或多帧 GIF。');
      warnings.push('请核对第 ' + (i + 1) + ' 张图片的编号和格式。');
    }
    const image = readImage(root, source, name, { warnings, index: i + 1 });
    const { width, height, frames } = image;
    if (width * 4 !== height * 3 || (images.length && width !== images[0].width)) {
      if (accepted) throw new Error('每张图片都需要相同尺寸和精确的 3:4 纵向比例。');
      warnings.push('请检查第 ' + (i + 1) + ' 张图片的尺寸和 3:4 比例。');
    }
    if (frames && (frames > 300 || width * height * frames > 250_000_000)) throw new Error('GIF 超出帧数或总像素预算。');
    images.push(image);
  }
  const report = {
    schemaVersion: 1,
    copySha256: sha256(copy.bytes),
    images: images.map((image, index) => ({
      order: index + 1, file: path.posix.basename(image.source), width: image.width,
      height: image.height, frames: image.frames ?? 1, sha256: image.sha256
    }))
  };
  const inventory = contentPath(root, path.posix.join(path.posix.dirname(source), 'image-order.json'));
  let inventoryBytes;
  if (accepted && fs.existsSync(inventory)) {
    inventoryBytes = readLimited(inventory, 65536);
    try {
      if (!isDeepStrictEqual(JSON.parse(inventoryBytes), report)) throw new Error();
    } catch {
      throw new Error('图序记录与当前配文或素材不符，请核对并重新打包。');
    }
  }
  return { images, report, inventoryBytes };
}
