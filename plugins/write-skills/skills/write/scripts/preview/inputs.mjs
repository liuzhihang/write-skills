import fs from 'node:fs';
import path from 'node:path';
import zlib, { inflateSync } from 'node:zlib';
import { projectPath, sha256 } from '../lib/paths.mjs';
import { readAnimatedGif } from '../lib/animated-gif.mjs';
import { safeText } from '../lib/text.mjs';

export const MiB = 1024 * 1024;

export function validAuthor(author) {
  return safeText(author).trim() === author && !/[\r\n]|<[^>]*>/.test(author) &&
    Array.from(author).length <= 32;
}

export function readLimited(file, limit) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error('文件类型或大小不符合要求。');
  return fs.readFileSync(file);
}

export function contentPath(root, relative, accepted = false) {
  if (typeof relative !== 'string' || relative.split('/').some(part => !part || part.startsWith('.'))) {
    throw new Error('请使用项目内普通内容目录，不能引用隐藏目录或私有配置。');
  }
  const file = projectPath(root, relative);
  // Filesystems can fold more names than a case-insensitive JavaScript regex.
  if (accepted && path.relative(root, fs.realpathSync.native(file)).split(path.sep)[0].toLowerCase() === 'drafts') {
    throw new Error('请将已验收的原稿和图片放到正式目录后重新预览。');
  }
  return file;
}

export function readCopy(root, source, strict, warnings = [], { finalSource = strict } = {}) {
  if (typeof source !== 'string' || !/\.md$/i.test(source)) throw new Error('请选择 Markdown 原稿。');
  const bytes = readLimited(contentPath(root, safeText(source), finalSource), 2 * MiB);
  const raw = safeText(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).replace(/\r\n?/g, '\n');
  const front = raw.match(/^---[ \t]*\n(?:.*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/);
  const copy = raw.slice(front?.[0].length ?? 0).replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  const heading = copy.match(/^#[ \t]+(.+)(?:\n|$)/);
  const title = heading?.[1].trim();
  const body = copy.slice(heading?.[0].length ?? 0).replace(/^(?:[ \t]*\n)+/, '');
  if (strict) {
    if (front || !title || /<[^>]*>/.test(title) || Array.from(title).length > 32 || !body.trim() ||
        /^(?:<{7}|={7}|>{7})(?: |$)/m.test(copy)) {
      throw new Error('请核对定稿。首行须为 1–32 字的一级标题，需有正文，不能含 Front Matter 或冲突标记。');
    }
  } else {
    if (front) warnings.push('已略过 Front Matter，未将元数据写入正文。');
    if (!title) warnings.push('首行没有一级标题，暂用文件名展示。');
  }
  return { bytes, title: title || path.posix.basename(source, path.posix.extname(source)), body };
}

// The preview checks container structure. Full decoding of a photo set is
// done by the packaging command, which can use a local media decoder.
function pngSize(data, metadata) {
  if (data.readUInt32BE(8) !== 13 || data.toString('latin1', 12, 16) !== 'IHDR') throw new Error();
  const width = data.readUInt32BE(16), height = data.readUInt32BE(20);
  if (!width || !height || width * height > 40_000_000) throw new Error();
  const parts = [];
  for (let i = 8; i < data.length;) {
    const n = data.readUInt32BE(i);
    const tag = data.toString('latin1', i + 4, i + 8);
    if (i + 12 + n > data.length || tag === 'acTL') throw new Error();
    if (zlib.crc32 && zlib.crc32(data.subarray(i + 4, i + 8 + n)) !== data.readUInt32BE(i + 8 + n)) throw new Error();
    if (tag === 'IDAT') parts.push(data.subarray(i + 8, i + 8 + n));
    if (tag === 'eXIf') metadata.add('EXIF');
    if (['tEXt', 'iTXt', 'zTXt'].includes(tag)) metadata.add('PNG 文本');
    if (tag === 'caBX') metadata.add('内容来源记录');
    i += 12 + n;
    if (tag === 'IEND' && i === data.length && !n && parts.length) {
      if (!inflateSync(Buffer.concat(parts), { maxOutputLength: 128 * MiB }).length) throw new Error();
      return { width, height };
    }
  }
  throw new Error();
}

function jpegSize(data, metadata) {
  if (data.readUInt16BE(data.length - 2) !== 0xffd9) throw new Error();
  let size;
  for (let i = 2; i < data.length;) {
    if (data[i++] !== 0xff) break;
    while (data[i] === 0xff) i++;
    const mark = data[i++];
    const n = data.readUInt16BE(i);
    if (n < 2 || i + n > data.length) break;
    if (mark === 0xe1) metadata.add('EXIF/XMP');
    if (mark === 0xed) metadata.add('IPTC');
    if (mark === 0xeb) metadata.add('内容来源记录');
    if (mark === 0xfe) metadata.add('JPEG 注释');
    if ([0xc0, 0xc1, 0xc2].includes(mark) && n >= 8) {
      size = { height: data.readUInt16BE(i + 3), width: data.readUInt16BE(i + 5) };
    }
    if (mark === 0xda && size && i + n < data.length - 2) return size;
    i += n;
  }
  throw new Error();
}

export function imageSource(source, name) {
  if (typeof name !== 'string' || !/\.(png|jpe?g|gif)$/i.test(name) ||
      path.posix.isAbsolute(name) || /[\\:?#\x00-\x1f]/.test(name)) {
    throw new Error('图片须为相对路径的 PNG、JPEG 或多帧 GIF。');
  }
  return path.posix.join(path.posix.dirname(source), name);
}

export function readImage(root, source, name, { cover = false, accepted = false, warnings = [], index = 1 } = {}) {
  const relative = imageSource(source, name);
  const file = contentPath(root, safeText(relative), accepted);
  const bytes = readLimited(file, 10 * MiB - 1);
  const ext = path.posix.extname(name).toLowerCase().slice(1).replace(/^jpg$/, 'jpeg');
  try {
    // Report container types only. Never decode private fields or change the original.
    const metadata = new Set();
    let info;
    if (ext === 'gif' && !cover && /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) {
      info = readAnimatedGif(bytes, metadata);
    } else if (ext === 'png' && bytes.toString('hex', 0, 8) === '89504e470d0a1a0a') {
      info = pngSize(bytes, metadata);
    } else if (ext === 'jpeg' && bytes.readUInt16BE(0) === 0xffd8) {
      info = jpegSize(bytes, metadata);
    }
    if (!info?.width || !info.height || info.width * info.height > 40_000_000) throw new Error();
    if (metadata.size) {
      const label = cover ? '封面' : '第 ' + index + ' 张图';
      warnings.push(label + '含元数据（' + [...metadata].join('、') + '）。分享或上传前核对位置、署名等信息，原图会完整带出。');
      info.metadata = [...metadata];
    }
    return { source: relative, type: 'image/' + ext, bytes, sha256: sha256(bytes), ...info };
  } catch {
    throw new Error(cover ? '封面需要有效的 PNG 或 JPEG。' : '图片格式、尺寸或多帧结构不符合要求。');
  }
}
