import fs from 'node:fs';
import { safeText } from '../lib/text.mjs';
import { parseArgs } from 'node:util';
import { isMain, projectRoot, projectPath, writeNew, replaceIfCurrent, sha256, json } from '../lib/paths.mjs';
import { assertGitPrivate, ServiceError } from '../lib/services.mjs';
import { normalizeArticleDigest } from '../lib/article-digest.mjs';
import { resolveStyle } from '../lib/styles.mjs';
import { photoSet } from '../photos/photos.mjs';
import { readImage, readCopy, readLimited, MiB } from './inputs.mjs';
import { article, escape, page, picture } from './render.mjs';
import { validateTheme } from './theme.mjs';

const archive = '.write/publishing/previews/';
const cache = '.tmp/write-skills/preview/';
const invalid = '预览清单、项目、主题、原稿或快照不匹配，请重新预览。';

function compose(root, { kind, source, summary = '', author = '', cover = '', accepted = false }) {
  if (!['article', 'photos'].includes(kind) || typeof accepted !== 'boolean') throw new Error('请指定 article 或 photos。');
  if (kind === 'photos' && (summary || cover)) throw new Error('贴图使用配文和第一张图片，请去掉文章摘要与独立封面。');
  if (kind === 'photos' && accepted && author) throw new Error('贴图不单列署名，请将署名写在配文中。');
  if (accepted && /^drafts\//i.test(source)) throw new Error('草稿只能试排，请使用已验收的定稿。');
  if (/[\r\n]/.test(safeText(author)) || Array.from(author).length > 32) throw new Error('署名应为 32 字内的单行文本。');
  if (kind === 'article' && accepted) {
    if (!cover || !summary) throw new Error('合格预览需要独立封面和显式摘要。');
    try { summary = normalizeArticleDigest(summary).text; }
    catch { throw new Error('摘要应为 1–120 字的单行纯文本。'); }
  }
  safeText(summary);
  if (accepted && /<[^>]*>/.test(author + '\n' + summary)) throw new Error('署名和摘要须使用纯文本。');
  safeText(cover);
  const warnings = [];
  const copy = readCopy(root, source, accepted, warnings);
  const style = resolveStyle(root, 'articleTheme');
  const themeBytes = readLimited(style.path, 262144);
  if (sha256(themeBytes) !== style.sha256) throw new Error('主题发生变化，请重试。');
  let theme;
  try { theme = validateTheme(JSON.parse(themeBytes)); }
  catch { throw new Error('主题内容无效，请核对主题文件。'); }

  const files = new Map([['source.md', copy.bytes], ['theme.json', themeBytes]]);
  const result = { kind, title: copy.title, summary, author, html: '', caption: '', assets: [], cover: null };
  let budget;
  let total = 0;
  function register(image, isCover = false) {
    if (accepted && /^drafts\//i.test(image.source)) throw new Error('请将已验收的图片放到正式目录后重新预览。');
    const { bytes, ...meta } = image;
    const key = isCover ? 'cover' : String(result.assets.length + 1).padStart(2, '0');
    const src = 'media/' + key + '.' + meta.type.slice(6);
    total += bytes.length;
    if (total > 200 * MiB || result.assets.length >= 200) throw new Error('素材量过大，请分篇处理。');
    files.set(src, bytes);
    const item = { ...meta, src };
    if (!isCover) result.assets.push(item);
    return item;
  }

  if (kind === 'photos') {
    const { images, inventoryBytes } = photoSet(root, source, copy, accepted, warnings);
    if (inventoryBytes) files.set('image-order.json', inventoryBytes);
    for (const image of images) register(image);
    result.cover = result.assets[0] ?? null;
    result.caption = copy.body;
    files.set('caption.txt', Buffer.from(copy.body));
  } else {
    function localImage(name, isCover) {
      if (!accepted && /^(?:[a-z][a-z+.-]*:|\/\/)/i.test(name)) {
        warnings.push('未加载外部图片，请改用本地文件。');
        return null;
      }
      let image;
      try { image = readImage(root, source, decodeURIComponent(name), { cover: isCover, warnings, index: result.assets.length + 1 }); }
      catch (e) {
        if (accepted || e.code !== 'ENOENT') throw e;
        warnings.push(isCover ? '未找到分享封面。' : '未找到原稿中的本地图片。');
        return null;
      }
      if (!isCover && image.type !== 'image/gif' && image.bytes.length >= MiB) {
        const message = '合格预览要求文章正文中的 PNG、JPEG 单张小于 1 MiB。';
        if (accepted) throw new Error(message);
        warnings.push(message);
      }
      return register(image, isCover);
    }
    if (cover) result.cover = localImage(cover, true);
    result.html = article(copy.body, theme, (name, alt) => {
      const item = localImage(name, false);
      return item ? picture(item.src, alt, theme) : `<span style="color:#a44020">[缺图 · ${escape(alt)}]</span>`;
    }, accepted, warnings);
    const projected = result.html.replace(/<img src="media\/[^"]+"/g, '<img src="' + 'x'.repeat(224) + '"');
    const bytes = Buffer.byteLength(projected);
    const over = projected.length >= 20000 || bytes >= MiB;
    budget = { utf16Units: projected.length, utf8Bytes: bytes, status: over ? 'over-limit' : projected.length >= 18500 ? 'warning' : 'ok' };
    if (over) warnings.push('正文超出草稿预算。');
    else if (budget.status === 'warning') warnings.push('正文接近草稿预算。');
    files.set('body.html', Buffer.from(result.html));
  }
  const preview = page(result, theme);
  files.set('preview.html', Buffer.from(preview));
  const manifest = {
    schemaVersion: 1, projectSha256: sha256(root), kind, source, title: result.title,
    summary, author, cover, theme: { id: style.id, source: style.source },
    assets: result.assets, coverAsset: result.cover,
    files: Object.fromEntries([...files].map(([name, bytes]) => [name, sha256(bytes)]))
  };
  const recommendedDelivery = !accepted ? 'preview-only' : budget?.status === 'over-limit' ? 'manual-copy' : 'api-draft';
  const delivery = { recommendedDelivery, apiDraftEligible: recommendedDelivery === 'api-draft', ...(budget && { budget }) };
  return { files, manifest, result, preview, warnings, delivery };
}

function cacheHtml(root, rel, html, files) {
  const file = projectPath(root, rel);
  const body = html.replace(/<img src="(media\/[^"]+)"/g, (_, src) =>
    `<img src="data:image/${src.split('.').at(-1)};base64,${files.get(src).toString('base64')}"`);
  const stamp = text => `<!-- write preview ${sha256(text)} -->\n`;
  const old = fs.existsSync(file) ? readLimited(file, 320 * MiB).toString('utf8') : null;
  if (old !== null && !old.startsWith(stamp(old.slice(old.indexOf('\n') + 1)))) {
    throw new Error('旧缓存有手动修改，已保留原件。');
  }
  replaceIfCurrent(root, rel, stamp(body) + body, old === null ? null : sha256(old));
  return rel;
}

function temporary(root, { manifest, files, preview, warnings, result, delivery }) {
  let base = cache + manifest.kind + '-' + sha256(manifest.source);
  let manualCopy;
  if (delivery.recommendedDelivery === 'manual-copy') {
    // A subsequent draft at the same source path must not replace either half of the pair.
    base += '-' + sha256(json(manifest.files));
    manualCopy = cacheHtml(root, base + '-body.html', '<meta charset="utf-8">' + result.html, files);
  }
  return { preview: cacheHtml(root, base + '.html', preview, files), ...(manualCopy && { manualCopy }),
    eligible: false, delivery, warnings };
}

function privatePath(root, rel) {
  const file = projectPath(root, rel);
  assertGitPrivate(file);
  return file;
}

export function createPreview(dir, options) {
  const root = projectRoot(dir);
  const built = compose(root, options);
  if (!built.delivery.apiDraftEligible) return temporary(root, built);
  const bytes = Buffer.from(json(built.manifest));
  const prefix = archive + sha256(bytes) + '/';
  const manifest = prefix + 'manifest.json';
  if (!fs.existsSync(privatePath(root, manifest))) {
    const files = [...built.files, ['manifest.json', bytes]];
    // An interrupted local export can resume only if every existing byte
    // matches. Never replace an edited snapshot or a completed manifest.
    const pending = [];
    for (const [name, data] of files) {
      const file = privatePath(root, prefix + name);
      if (!fs.existsSync(file)) pending.push([name, data]);
      else if (!readLimited(file, data.length).equals(data)) throw new Error(invalid);
    }
    for (const [name, data] of pending) writeNew(root, prefix + name, data);
  }
  verifyPreview(root, manifest);
  return { manifest, preview: prefix + 'preview.html', eligible: true, delivery: built.delivery, warnings: built.warnings };
}

export function verifyPreview(dir, manifestRel) {
  const root = projectRoot(dir);
  if (typeof manifestRel !== 'string' || !/^\.write\/publishing\/previews\/[a-f0-9]{64}\/manifest\.json$/.test(manifestRel)) {
    throw new Error(invalid);
  }
  const bytes = readLimited(privatePath(root, manifestRel), MiB);
  const manifestSha256 = sha256(bytes);
  const prefix = archive + manifestSha256 + '/';
  if (manifestRel !== prefix + 'manifest.json') throw new Error(invalid);
  let manifest;
  try { manifest = JSON.parse(bytes); } catch { throw new Error(invalid); }
  if (manifest?.schemaVersion !== 1 || manifest.projectSha256 !== sha256(root)) throw new Error(invalid);
  // Reconstruct from current input rather than trusting any HTML, image path
  // or eligibility flag supplied in a manifest, even across installations.
  const built = compose(root, { ...manifest, accepted: true });
  if (!built.delivery.apiDraftEligible || !bytes.equals(Buffer.from(json(built.manifest)))) throw new Error(invalid);
  for (const [name, data] of built.files) {
    if (!readLimited(privatePath(root, prefix + name), data.length).equals(data)) throw new Error(invalid);
  }
  const withPath = asset => ({ ...asset, path: prefix + asset.src });
  const { result } = built;
  return {
    ...result, delivery: built.delivery, warnings: built.warnings, assets: result.assets.map(withPath), cover: withPath(result.cover),
    manifestSha256, sourceSha256: manifest.files['source.md'], themeSha256: manifest.files['theme.json']
  };
}

if (isMain(import.meta.url)) {
  try {
    const string = { type: 'string' };
    const { values, positionals } = parseArgs({ allowPositionals: true, options: {
      'project-root': string, source: string, cover: string, summary: string, author: string,
      accepted: { type: 'boolean' }, manifest: string
    } });
    const root = values['project-root'];
    const [kind] = positionals;
    if (positionals.length !== 1) throw new Error('请指定 article、photos 或 verify。');
    if (kind === 'verify') {
      const checked = verifyPreview(root, values.manifest);
      console.log(json({ kind: checked.kind, manifestSha256: checked.manifestSha256, eligible: true, delivery: checked.delivery, warnings: checked.warnings }));
    } else console.log(json(createPreview(root, { ...values, kind })));
  } catch (e) {
    const fallback = e.code === 'ENOENT' ? '缺少原稿、素材或快照，请核对输入。' : '预览未完成，请核对参数、文件及权限。';
    console.error(e instanceof ServiceError || e.constructor === Error && !e.code ? e.message : fallback);
    process.exitCode = 1;
  }
}
