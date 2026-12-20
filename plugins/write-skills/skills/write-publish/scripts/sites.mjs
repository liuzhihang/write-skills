import path from 'node:path';
import { sha256 } from '../../write/scripts/lib/paths.mjs';

const markdown = /\.mdx?$/i;
const images = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

function simplePath(value) {
  if (typeof value !== 'string' || value.split('/').some(part =>
    !part || part.startsWith('.') || /[\\:\u0000-\u001f]/.test(part))) {
    throw new Error('副本与素材的目标路径须在目标内容目录内。');
  }
  return value;
}

function within(directory, name) {
  if (name === '..' || name.startsWith('../') || (directory !== '.' &&
      name !== directory && !name.startsWith(directory + '/'))) {
    throw new Error('副本与素材的目标路径须在目标站点目录内。');
  }
  return name;
}

function imagePath(value, base, siteRoot, publicDir) {
  if (typeof value !== 'string') throw new Error('素材引用须为本地路径。');
  const [pathname] = value.split(/[?#]/, 1);
  // Decode once. Delimiters, encoded traversal and encoded percent are ambiguous.
  if (/%(?:2[35ef]|3[af]|5c|[01][0-9a-f]|7f)/i.test(pathname)) {
    throw new Error('素材引用中的路径编码有歧义。');
  }
  let decoded;
  try { decoded = decodeURIComponent(pathname); }
  catch { throw new Error('素材引用含无效路径编码。'); }
  if (/[\\:\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(decoded)) {
    throw new Error('素材引用含不支持的本地路径字符。');
  }
  const absolute = decoded.startsWith('/');
  if (absolute && !publicDir) throw new Error('站点根相对图片需要明确的 publicDir 映射。');
  const relative = absolute ? decoded.slice(1) : decoded;
  const parts = relative.split('/');
  if (!relative || parts.some(part =>
    !part || (part.startsWith('.') && part !== '.' && part !== '..'))) {
    throw new Error('素材引用含空路径段或隐藏路径。');
  }
  const boundary = absolute ? publicDir : siteRoot;
  return parts.reduce((current, part) => within(boundary, path.posix.join(current, part)), absolute ? publicDir : base);
}

function state(baseline, candidate) {
  if (baseline === null) return 'create';
  return baseline.equals(candidate) ? 'unchanged' : 'different';
}

function difference(target, baseline, candidate) {
  if (baseline?.equals(candidate)) return '内容一致。\n';
  const label = baseline === null ? '/dev/null' : target;
  const before = baseline === null ? [] : baseline.toString('utf8').match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const after = candidate.toString('utf8').match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start &&
         before[before.length - end - 1] === after[after.length - end - 1]) end++;
  const first = before.slice(start, before.length - end);
  const second = after.slice(start, after.length - end);
  const lines = (prefix, list) => list.map(line =>
    prefix + (line.endsWith('\n') ? line : line + '\n\\ No newline at end of file\n')).join('');
  return [
    '--- ' + label + '\n',
    '+++ ' + target + '\n',
    '@@ -' + (start + Number(first.length > 0)) + ',' + first.length +
      ' +' + (start + Number(second.length > 0)) + ',' + second.length + ' @@\n',
    lines('-', first),
    lines('+', second)
  ].join('');
}

function prose(text) {
  let fence;
  return text.split('\n').filter(line => {
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = undefined;
      }
      return false;
    }
    if (marker) fence = marker[1];
    return !marker;
  }).join('\n').replace(/(\x60+)[^\n]*?\1/g, '');
}

export function prepareSite(spec, inputs, files) {
  const { platform, target, candidate, assets = [] } = spec;
  const yuque = platform === 'yuque';
  if (!['astro', 'hexo', 'yuque'].includes(platform) ||
      typeof spec.destination !== 'string' || !spec.destination.trim() || !Array.isArray(assets)) {
    throw new Error('请确定站点或语雀目标及素材清单。');
  }
  const targetFile = yuque ? 'document.md' : simplePath(target);
  const base = path.posix.dirname(targetFile);
  const siteRoot = yuque || spec.siteRoot === undefined ? base :
    spec.siteRoot === '.' ? '.' : simplePath(spec.siteRoot);
  const publicDir = !yuque && spec.publicDir !== undefined ? within(siteRoot, simplePath(spec.publicDir)) : undefined;
  within(siteRoot, targetFile);
  const resolveImage = value => imagePath(value, base, siteRoot, publicDir);
  if (!markdown.test(targetFile) || (platform === 'hexo' && !targetFile.toLowerCase().endsWith('.md'))) {
    throw new Error('请指定平台支持的 Markdown 目标文件。');
  }
  if (yuque && (typeof target !== 'string' || !target.trim() ||
      typeof spec.baseline !== 'string' || !spec.baseline.trim())) {
    throw new Error('语雀更新需绑定明确的文档标识及只读导出的基线。');
  }
  if (!yuque) {
    const destination = inputs.resolve(targetFile).toLowerCase();
    if (destination === inputs.resolve(spec.source).toLowerCase()) throw new Error('站点目标不可使用权威稿路径。');
    if (destination === inputs.resolve(candidate).toLowerCase()) throw new Error('站点候选稿和目标须使用不同路径。');
  }
  const bytes = inputs.read(candidate, markdown);
  if (!bytes.toString('utf8').trim()) throw new Error('候选稿为空。');
  const baseline = inputs.read(yuque ? spec.baseline : targetFile, markdown, !yuque);
  files.set('files/' + targetFile, bytes);
  files.set('diff.txt', difference(targetFile, baseline, bytes));

  // Complex MDX, reference definitions and HTML belong to the project adapter.
  const references = new Set();
  for (const match of prose(bytes.toString('utf8')).matchAll(/!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))/g)) {
    const link = match[1] ?? match[2];
    if (/^(https?:)?\/\/[^/\\]/i.test(link)) continue;
    references.add(resolveImage(link));
  }
  const occupied = new Set([targetFile.toLowerCase()]);
  const entries = assets.map(asset => {
    const name = resolveImage(asset.path);
    if (occupied.has(name.toLowerCase())) throw new Error('候选稿或素材目标重复。');
    occupied.add(name.toLowerCase());
    if (!references.delete(name)) throw new Error('素材清单含未在候选稿中找到的图片。复杂引用请使用项目适配器。');
    const original = inputs.read(asset.source, images);
    if (!images.test(name) || !original.length) throw new Error('素材不是声明支持的非空图片。');
    const prior = yuque ? null : inputs.read(name, images, true);
    files.set('files/' + name, original);
    return {
      source: asset.source, path: asset.path, target: name, sha256: sha256(original),
      baselineSha256: prior && sha256(prior), state: yuque ? 'staged' : state(prior, original)
    };
  });
  if (references.size) throw new Error('候选稿的本地图片缺少素材声明。');

  return {
    platform, destination: spec.destination, target, candidate, siteRoot, publicDir,
    baseline: yuque ? spec.baseline : targetFile,
    baselineSha256: baseline && sha256(baseline), state: state(baseline, bytes), assets: entries
  };
}
