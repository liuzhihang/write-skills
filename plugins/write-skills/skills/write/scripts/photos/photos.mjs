import fs from 'node:fs';
import path from 'node:path';
import { safeText } from '../lib/text.mjs';
import { sha256 } from '../lib/paths.mjs';
import { contentPath, MiB, readCopy, readImage, readLimited } from '../preview/inputs.mjs';

export function checkCaption(body) {
  if (typeof body !== 'string' || body.length >= 20000 || Buffer.byteLength(body) >= MiB) {
    throw new Error('配文超出草稿预算，需要少于 20000 个 UTF-16 单元和 1 MiB。');
  }
  safeText(body);
  const lines = body.trimEnd().split(/\r\n?|\n/);
  const tags = lines.pop().trim().split(/\s+/);
  if (!lines.join('').trim() || tags.length > 3 || tags.some(t => !/^#[\p{L}\p{N}_-]+$/u.test(t)) ||
      new Set(tags.map(t => t.toLowerCase())).size !== tags.length) {
    throw new Error('配文末行应另列 1–3 个不重复的 #标签，前面需要正文。');
  }
  if (/<(?:\/?[a-z][\w:-]*(?:\s[^<>]*)?\/?|https?:\/\/[^<>]+)>|<!--|<!doctype\b|\]\s*[(\[]/i.test(body)) {
    throw new Error('请使用纯文本配文，不能含 HTML 或 Markdown 链接。');
  }
  let prompt = false;
  let hasText = false;
  for (const line of lines) {
    if (line === '```') {
      if (prompt && !hasText) throw new Error('提示词围栏内需要纯文本。');
      prompt = !prompt;
      hasText = false;
      continue;
    }
    if (line.trim()) hasText = true;
    if (/^\s*(?:#{1,6}(?:\s|$)|>|[-+*]\s|[=-]{2,}\s*$|~~~|\|)/.test(line) ||
        /`|\*\*|__|~~|\*[^*\s][^*]*\*|^\s*\[[^\]]+\]:/.test(line) ||
        /^\s*:?-+:?\s*\|/.test(line)) {
      throw new Error('请使用纯文本配文，只有提示词可用成对独占一行的三个反引号。');
    }
  }
  if (prompt) throw new Error('提示词围栏必须成对出现。');
}

function formatError() {
  throw new Error('图序记录格式无效或缺少来源字段，请保留原件并核对格式。');
}

export function checkAlt(value) {
  if (typeof value !== 'string' || !value.trim() || /[\r\n\u0085\u2028\u2029]/u.test(value)) {
    throw new Error('替代文字格式无效，每张图需要一条非空单行说明。');
  }
  return safeText(value);
}

function checkKeys(record, required, optional = []) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      required.some(k => !Object.hasOwn(record, k)) ||
      Object.keys(record).some(k => !required.includes(k) && !optional.includes(k))) formatError();
}

function matches(actual, expected, label) {
  if (typeof actual !== typeof expected ||
      (typeof expected === 'number' && !Number.isInteger(actual))) formatError();
  if (actual !== expected) throw new Error('图序记录与当前' + label + '不符，请核对原件。');
}

function readInventory(root, source, allowImagesOnly = false) {
  contentPath(root, safeText(source));
  const file = contentPath(root, path.posix.join(path.posix.dirname(source), 'image-order.json'));
  if (!fs.existsSync(file)) return {};
  const inventoryBytes = readLimited(file, 65536);
  let input;
  try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(inventoryBytes)); }
  catch { formatError(); }
  const imagesOnly = Array.isArray(input?.images) && Object.keys(input).length === 1;
  if (imagesOnly) {
    for (const row of input.images) checkKeys(row, ['id', 'file', 'width', 'height', 'sha256', 'alt']);
    if (!allowImagesOnly) throw new Error('旧图序的配文未绑定，不可发布。只能省略 --output 和 --alt 只读核对原图。');
  }
  return { input, inventoryBytes, imagesOnly };
}

function checkInventory({ input, imagesOnly }, root, source, copy, report) {
  const current = input?.schemaVersion !== undefined;
  if (current) {
    checkKeys(input, ['schemaVersion', 'copySha256', 'images']);
    if (input.schemaVersion !== 1) formatError();
    matches(input.copySha256, report.copySha256, '配文散列');
  } else if (!imagesOnly) {
    checkKeys(input, ['title', 'copy', 'images'], ['cards']);
    matches(input.title, copy.title, '标题');
    checkKeys(input.copy, ['file', 'sha256']);
    matches(input.copy.file, path.posix.basename(source), '配文文件名');
    matches(input.copy.sha256, report.copySha256, '配文散列');
    if (input.cards !== undefined) {
      checkKeys(input.cards, ['file', 'sha256']);
      matches(input.cards.file, 'cards.md', '逐页说明文件名');
      const file = contentPath(root, path.posix.join(path.posix.dirname(source), 'cards.md'));
      matches(input.cards.sha256, sha256(readLimited(file, 2 * 1024 * 1024)), '逐页说明散列');
    }
  }
  if (!Array.isArray(input.images)) formatError();
  matches(input.images.length, report.images.length, '图片数量');
  const common = ['file', 'width', 'height', 'sha256'];
  // Historical inventories with an explicit cover/content role use zero-based order.
  const roles = !current && Object.hasOwn(input.images[0] ?? {}, 'role');
  const numbered = !current && Object.hasOwn(input.images[0] ?? {}, 'order');
  for (const [index, row] of input.images.entries()) {
    const image = report.images[index];
    const label = '第 ' + image.order + ' 张图片';
    if (current) {
      checkKeys(row, [...common, 'frames', 'order'], ['alt']);
      matches(row.order, image.order, label + '次序');
      matches(row.frames, image.frames, label + '帧数');
    } else {
      const fields = [...common, 'id'];
      if (roles) fields.push('role');
      if (numbered || roles) fields.push('order');
      checkKeys(row, fields, ['alt']);
      matches(row.id, 'P' + String(image.order).padStart(2, '0'), label + '编号');
      if (roles) matches(row.role, index === 0 ? 'cover' : 'content', label + '用途');
      if (numbered || roles) matches(row.order, roles ? index : image.order, label + '次序');
    }
    for (const key of common) matches(row[key], image[key], label + '的 ' + key);
    if (Object.hasOwn(row, 'alt')) image.alt = checkAlt(row.alt);
  }
}

export function photoSet(root, source, copy, accepted, warnings) {
  return collect(root, source, copy, accepted, warnings, readInventory(root, source));
}

export function packagePhotoSet(root, source, warnings, readOnly) {
  const inventory = readInventory(root, source, readOnly);
  // Even without a copy binding, validate the source path, text and size.
  const copy = readCopy(root, source, !inventory.imagesOnly, warnings, { finalSource: false });
  return { copy, ...collect(root, source, copy, true, warnings, inventory) };
}

function collect(root, source, copy, accepted, warnings, inventory) {
  const { inventoryBytes, imagesOnly } = inventory;
  if (accepted && !imagesOnly) checkCaption(copy.body);
  const dir = path.dirname(contentPath(root, source));
  const names = fs.readdirSync(dir).filter(name => /^P?\d+.*\.(?:png|jpe?g|gif|webp|svg|avif|heic)$/i.test(name));
  const extra = names.find(name => !/\.(?:png|jpe?g|gif)$/i.test(name));
  if (extra) {
    const ext = path.extname(extra).toUpperCase();
    throw new Error('图组中有编号的 ' + ext + ' 文件，请把源图移入 source/，只保留 PNG、JPEG 或多帧 GIF 成图。');
  }
  if (!names.length && !accepted && !inventoryBytes) {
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
    ...(imagesOnly ? { copyBound: false } : { schemaVersion: 1, copySha256: sha256(copy.bytes) }),
    images: images.map((image, index) => ({
      order: index + 1, file: path.posix.basename(image.source), width: image.width,
      height: image.height, frames: image.frames ?? 1, sha256: image.sha256
    }))
  };
  if (inventoryBytes) {
    checkInventory(inventory, root, source, copy, report);
    for (const [index, row] of report.images.entries()) {
      if (row.alt !== undefined) images[index].alt = row.alt;
    }
  }
  return { images, report, inventoryBytes };
}
