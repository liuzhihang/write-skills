import { assertEquivalentGif } from '../lib/gif-equivalence.mjs';
import { readAnimatedGif } from '../lib/animated-gif.mjs';
import { sha256 } from '../lib/paths.mjs';
import { sensitive } from '../lib/text.mjs';
import { validAuthor } from '../preview/inputs.mjs';
import { checkCaption } from '../photos/photos.mjs';

// Only local, fixed diagnostics can cross the command boundary.
export class DraftError extends Error {}
export function requireThat(ok, message = '微信响应不符合预期，请只读核实。') {
  if (!ok) throw new DraftError(message);
}

export const digest = value => sha256(JSON.stringify(value));
export function mediaId(value) {
  requireThat(typeof value === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(value),
    '请核对草稿或素材标识。');
  return value;
}

export function displayTitle(value) {
  requireThat(typeof value === 'string' && value.length > 0);
  return sensitive(value) || /[\x00-\x1f<>]|https?:|(?:key|sign)\s*[:=]/i.test(value) ? '（标题已隐藏）' : value;
}

export function queryPage(options) {
  const { offset = '0', count = '20', title, date } = options;
  if (date !== undefined) {
    const day = Date.parse(date + 'T00:00:00Z');
    requireThat(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(day) &&
      new Date(day).toISOString().slice(0, 10) === date && options.offset === undefined &&
      options.count === undefined && title !== '', '请指定有效日期 YYYY-MM-DD，单日查询不能分页。');
    return { date };
  }
  requireThat(/^\d+$/.test(offset) && Number.isSafeInteger(+offset) &&
    /^\d+$/.test(count) && +count >= 1 && +count <= 20 && title !== '',
  '请指定非负偏移和 1–20 条记录。');
  return { offset: +offset, count: +count, no_content: 1 };
}

export async function publications(client, options) {
  const { title } = options;
  const query = queryPage(options);
  if (query.date) {
    const { list, is_delay } = await client.publishedOn(query.date);
    requireThat(Array.isArray(list) && [true, false, 'true', 'false'].includes(is_delay));
    const articles = [];
    for (const entry of list) {
      requireThat(entry?.ref_date === query.date);
      const label = displayTitle(entry.title);
      if (title === undefined || title === entry.title) articles.push({ title: label, publishedOn: query.date });
    }
    return { account: client.account, date: query.date, delayed: is_delay === true || is_delay === 'true', articles };
  }
  const page = await client.request('freepublish/batchget', query);
  const { total_count: total, item_count: size, item = [] } = page;
  requireThat(Number.isSafeInteger(total) && total >= 0 && Array.isArray(item) &&
    item.length === size && size <= query.count && size <= total);
  const articles = [];
  for (const group of item) {
    const news = group?.content?.news_item;
    requireThat(Array.isArray(news) && news.length);
    for (const entry of news) {
      const label = displayTitle(entry?.title);
      requireThat([undefined, false, true, 0, 1].includes(entry.is_deleted));
      if (title !== undefined && title !== entry.title) continue;
      articles.push({ title: label, deleted: entry.is_deleted === undefined ? null : Boolean(entry.is_deleted),
        updatedAt: Number.isSafeInteger(group.update_time) ? group.update_time : null });
    }
  }
  return { account: client.account, offset: query.offset, size, total, articles };
}

function cdn(value) {
  // Only public image addresses, no credentials, fragments or signed query strings.
  requireThat(typeof value === 'string' && value.length <= 512 &&
    /^https?:\/\/mmbiz\.qpic\.cn\/[a-zA-Z0-9_/-]+(?:\.[a-zA-Z0-9]+)?(?:\?wx_fmt=(?:png|jpg|jpeg|gif|webp))?$/.test(value));
  return value.replace(/^http:/, 'https:');
}

// The URL must come from a live, verified draft or an acknowledged upload.
// Never retain a redirect target, a response body or a signed address.
async function downloadImage(url, asset, mismatch) {
  const response = await fetch(cdn(url), { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(20000) });
  const limit = 10 * 1024 * 1024;
  const length = response.headers.get('content-length');
  requireThat(response.status === 200 && !response.redirected && response.body,
    '微信图片 CDN 未返回图片，请只读核实。');
  requireThat(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === asset.type &&
    (length === null || (/^\d+$/.test(length) && +length <= limit)), mismatch);
  const chunks = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.byteLength;
    requireThat(size <= limit, mismatch);
    chunks.push(part);
  }
  requireThat(size && (length === null || +length === size), '微信图片 CDN 下载不完整，请只读核实。');
  return Buffer.concat(chunks);
}

export async function verifyCdnImage(url, asset, original, comparisons = []) {
  const mismatch = asset.type === 'image/gif' ? '微信 GIF 与原件不同，请核对转码与动图。' : '微信正文图与原件不符。';
  let bytes;
  try { bytes = await downloadImage(url, asset, mismatch); }
  catch (error) {
    if (error instanceof DraftError) throw error;
    throw new DraftError('微信图片 CDN 下载中断或发生跳转，请只读核实。');
  }
  const current = sha256(bytes);
  if (current === asset.sha256) return;
  requireThat(asset.type === 'image/gif' && original, mismatch);
  // Always download again. Only a completed comparison of the very same
  // byte pair during this operation can avoid another decode.
  if (comparisons.some(row => row.original === asset.sha256 && row.remote === current)) return;
  try {
    const { remote, comparison } = assertEquivalentGif(original, bytes);
    return { original: asset.sha256, remote: remote.sha256, frames: remote.frames,
      method: comparison.method, width: comparison.width, height: comparison.height };
  } catch {
    throw new DraftError(mismatch);
  }
}

export const permanent = 'material/add_material?type=image';

export function uploadForm(asset, bytes) {
  requireThat(sha256(bytes) === asset.sha256, '素材已变化，请重新预览。');
  if (asset.type === 'image/gif') requireThat(readAnimatedGif(bytes).frames >= 2);
  const form = new FormData();
  form.append('media', new Blob([bytes], { type: asset.type }), 'image.' + asset.type.split('/')[1]);
  return form;
}

export function uploaded(asset, result) {
  const output = {};
  if (asset.route === permanent) output.mediaId = mediaId(result.media_id);
  if (asset.role === 'body') output.url = cdn(result.url);
  return output;
}

export async function getDraft(client, target, kind) {
  const result = await client.request('draft/get', { media_id: mediaId(target) });
  const items = result.news_item;
  requireThat(Array.isArray(items) && items.length === 1 && isObject(items[0]) &&
    (items[0].article_type ?? 'news') === (kind === 'article' ? 'news' : 'newspic'),
  '只支持同类型的单篇草稿，请核对目标。');
  return items[0];
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function validatedCrops(crops) {
  const invalid = '草稿封面裁切信息无效。';
  requireThat(Array.isArray(crops), invalid);
  const ratios = new Set();
  for (const crop of crops) {
    requireThat(isObject(crop) && Object.keys(crop).length === 5 && !ratios.has(crop.ratio), invalid);
    ratios.add(crop.ratio);
    const coordinates = ['x1', 'y1', 'x2', 'y2'];
    if (crop.ratio === '16_9') {
      requireThat(coordinates.every(key => crop[key] === 0 || crop[key] === '0'), invalid);
      continue;
    }
    requireThat(['2.35_1', '1_1'].includes(crop.ratio), invalid);
    const [x1, y1, x2, y2] = coordinates.map(key => {
      const value = crop[key];
      requireThat(typeof value === 'string' && value.trim() && Number(value) >= 0 && Number(value) <= 1, invalid);
      return Number(value);
    });
    requireThat(x1 < x2 && y1 < y2, invalid);
  }
  return crops.filter(crop => crop.ratio !== '16_9');
}

function preserved(item) {
  const { need_open_comment: open, only_fans_can_comment: fans } = item;
  requireThat([0, 1].includes(open) && [0, 1].includes(fans) && fans <= open, '无法核对草稿的评论设置。');
  const keep = { need_open_comment: open, only_fans_can_comment: fans };
  for (const key of ['cover_info', 'product_info']) {
    if (item[key] == null) continue;
    requireThat(isObject(item[key]), '草稿的封面或商品信息格式无效。');
    if (Object.keys(item[key]).length) keep[key] = item[key];
  }
  if (keep.cover_info?.crop_percent_list !== undefined) {
    const { crop_percent_list, ...other } = keep.cover_info;
    const crops = validatedCrops(crop_percent_list);
    if (crops.length) keep.cover_info = { ...keep.cover_info, crop_percent_list: crops };
    else if (Object.keys(other).length) keep.cover_info = other;
    else delete keep.cover_info;
  }
  const source = item.content_source_url;
  if (source !== undefined && source !== '') {
    const invalid = '草稿来源链接须为空或有效的 HTTP(S) 地址。';
    requireThat(typeof source === 'string' && /^https?:\/\/[^\s\\]+$/i.test(source) && URL.canParse(source), invalid);
    const url = new URL(source);
    requireThat(!url.username && !url.password && !sensitive(source), invalid);
    keep.content_source_url = source;
  }
  return keep;
}

export function baseline(item, { assets, authorMode }) {
  const { hasCoverInfo } = compareFields(item);
  const photos = item.article_type === 'newspic';
  if (hasCoverInfo) {
    const cover = photos ? assets[0] : assets.at(-1);
    const original = photos ? item.image_info.image_list[0].image_media_id : item.thumb_media_id;
    requireThat(cover?.route === 'reuse' && cover.mediaId === original,
      '不能将已有裁切或封面设置套到新图。请核对原图和复用回执。');
  }
  if (!photos && authorMode === 'preserve') {
    requireThat(validAuthor(item.author ?? ''), '原署名无法直接沿用，请核实是否要更换或清空。');
  }
  requireThat(typeof item.content === 'string' && item.content.length);
  // Retain no remote HTML, links or metadata in the plan. Include formatting in the drift check.
  return { title: displayTitle(item.title), sha256: digest(item) };
}

export function restoreArticle(item, cover) {
  requireThat([undefined, null, ''].includes(item.thumb_media_id), '草稿已有封面，禁止覆盖。');
  const { title, content, digest } = item;
  requireThat(typeof content === 'string' && content.length > 0 && content.length < 20000 &&
    Buffer.byteLength(content) < 1024 * 1024 && !/<(?:script|iframe|object|embed|video)\b/i.test(content),
    '无法安全保留现有正文，请只读核对。');
  return { article_type: 'news', title, content, ...preserved(item), author: item.author ?? '', digest, thumb_media_id: mediaId(cover) };
}

export function draftBody(preview, uploads, previous, { comments = 'off', authorMode }) {
  const keep = previous ? preserved(previous) : {
    need_open_comment: Number(comments === 'all' || comments === 'fans'), only_fans_can_comment: Number(comments === 'fans'),
  };
  const title = preview.title;
  if (preview.kind === 'photos') {
    checkCaption(preview.caption);
    const image_list = uploads.map(image => ({ image_media_id: mediaId(image.mediaId) }));
    return { article_type: 'newspic', title, content: preview.caption, ...keep, image_info: { image_list } };
  }
  let index = 0;
  const content = preview.html.replace(/<img\b[^>]*>/gi, tag => {
    const source = /\ssrc="([^"]+)"/.exec(tag);
    requireThat(source && source[1] === preview.assets[index]?.src, '正文图序与预览不符。');
    return tag.replace(source[0], ' src="' + cdn(uploads[index++].url) + '"');
  });
  requireThat(index === preview.assets.length && content.length < 20000 &&
    Buffer.byteLength(content) < 1024 * 1024 && !/<(?:script|iframe|object|embed)\b/i.test(content),
  '最终正文或图片不符合草稿要求。');
  const author = (authorMode === 'preserve' ? previous.author : preview.author) ?? '';
  return { article_type: 'news', title, content, ...keep, author, digest: preview.summary,
    thumb_media_id: mediaId(uploads.at(-1).mediaId) };
}

// WeChat may rewrap paragraphs and change image protocols. Compare visible
// content, links and each image at its actual position in reading order.
function articleText(html, urls) {
  return html.replace(/<[^>]+>/g, tag => {
    if (/^<img\b/i.test(tag)) {
      const src = /\sdata-src=["']([^"']+)["']/i.exec(tag) ?? /\ssrc=["']([^"']+)["']/i.exec(tag);
      const url = cdn(src?.[1]);
      urls.push(url);
      return '\0' + new URL(url).pathname.replace(/\/\d+$/, '/{size}') + '\0';
    }
    if (/^<a\s/i.test(tag)) return '\0' + (/\shref=["']([^"']+)["']/i.exec(tag)?.[1] ?? '') + '\0';
    return /^<br\b/i.test(tag) ? '\n' : '';
  }).replace(/&nbsp;|\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

export function compareFields(item) {
  const urls = [];
  const fields = { title: item.title, ...preserved(item) };
  requireThat(typeof item.content === 'string');
  if (item.article_type === 'newspic') {
    fields.caption = item.content.replaceAll('\r\n', '\n');
    const images = item.image_info?.image_list;
    requireThat(Array.isArray(images) && images.length >= 1 && images.length <= 20);
    fields.images = images.map(row => mediaId(row.image_media_id));
  } else {
    fields.author = item.author ?? '';
    requireThat(!sensitive(fields.author), '无法核对草稿署名。');
    fields.digest = item.digest;
    fields.cover = mediaId(item.thumb_media_id);
    fields.text = articleText(item.content, urls);
    // Prose whitespace can collapse in HTML. Preserve the full text of each
    // preformatted block and inline code span independently of that projection.
    const code = [...item.content.matchAll(/<(pre|code)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map(([, , body]) =>
      body.replace(/<br\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '').replaceAll('\r\n', '\n').replace(/&nbsp;|\u00a0/g, ' '));
    if (code.length) fields.code = code;
  }
  return { sha256: digest(fields), urls, hasCoverInfo: Boolean(fields.cover_info) };
}

// Compare effective declarations at the expected image position. WeChat may
// discard data attributes or reformat whitespace without altering the layout.
function styles(tag) {
  const style = [...tag.matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)].filter(m => m[1].toLowerCase() === 'style');
  if (style.length !== 1) return {};
  const css = Object.create(null);
  for (const field of style[0][3].toLowerCase().split(';')) {
    const [name, value] = field.trim().split(/\s*:\s*/, 2);
    if (!name) continue;
    if (!value || /!|\/\*/.test(value)) return {};
    // Later shorthand/longhand declarations can cancel the checked style.
    if (name === 'overflow') delete css['overflow-y'];
    if (name.startsWith('border-') && name !== 'border-radius') delete css.border;
    css[name] = value;
  }
  return css;
}

export function verifyLayouts(html, assets) {
  if (!assets.some(a => a.layout)) return;
  const images = [...html.matchAll(/<img\b[^<>]*>/gi)];
  const mismatch = '草稿回读的特殊排版与预览不一致，请在编辑器中核实。';
  for (const [i, { layout }] of assets.entries()) {
    if (!layout) continue;
    const image = images[i];
    requireThat(image, mismatch);
    if (layout === 'frame-image') {
      const css = styles(image[0]);
      requireThat(/^1px\s+solid\s+(?:#e8e8e8|rgb\(\s*232,\s*232,\s*232\s*\))$/.test(css.border)
        && css['box-sizing'] === 'border-box' && css.display !== 'none', mismatch);
    } else {
      const before = html.slice(0, image.index).trimEnd();
      const parent = before.slice(before.lastIndexOf('<'));
      const after = html.slice(image.index + image[0].length);
      const css = styles(parent);
      requireThat(layout === 'scroll-image' && /^<span\b[^<>]*>$/i.test(parent) && /^\s*<\/span\s*>/i.test(after)
        && css.display === 'block' && css['max-height'] === '340px' && css['overflow-y'] === 'auto' && css['overflow-x'] === 'hidden', mismatch);
    }
  }
}

export async function readBack(client, target, kind, expected, assets, bodySha256, verifyImage = verifyCdnImage) {
  const item = await getDraft(client, target, kind);
  const actual = compareFields(item);
  requireThat(actual.sha256 === expected && (bodySha256 === undefined || digest(item.content) === bodySha256), '草稿回读与计划不一致，请只读核实。');
  verifyLayouts(item.content, assets);
  for (const [i, asset] of assets.entries()) {
    if (asset.role === 'body' && (asset.type === 'image/gif' || asset.route === 'reuse')) {
      await verifyImage(actual.urls[i], asset);
    }
  }
  return actual.sha256;
}
