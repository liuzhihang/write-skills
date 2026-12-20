import { sha256 } from '../../write/scripts/lib/paths.mjs';

const images = /\.(jpe?g|png|webp|gif)$/i;
const videos = /\.(mp4|mov)$/i;
const hasText = value => typeof value === 'string' && Boolean(value.trim());

function schedule(value) {
  const parts = typeof value === 'string' &&
    /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(value);
  if (!parts || !Number.isFinite(Date.parse(value)) ||
      new Date(parts[1] + 'T00:00:00Z').toISOString().slice(0, 10) !== parts[1]) {
    throw new Error('定时发布需要实际日期、完整时间和显式时区偏移。');
  }
  return value;
}

export function prepareSocial(spec, inputs, files) {
  const { platform, account, operation = 'prepare', title, body, format, assets, cover } = spec;
  const { shortTitle, tags = [], declarations, visibility } = spec;
  if (!['xiaohongshu', 'douyin', 'wechat-channels'].includes(platform) ||
      !['prepare', 'preview', 'draft', 'schedule', 'publish'].includes(operation) ||
      !hasText(account) || typeof body !== 'string' || !['photos', 'video'].includes(format) ||
      !Array.isArray(assets) || !assets.length || !Array.isArray(tags) || !tags.every(hasText) ||
      (shortTitle !== undefined && !hasText(shortTitle)) ||
      (visibility !== undefined && !hasText(visibility)) ||
      (declarations !== undefined && (!Array.isArray(declarations) || !declarations.every(hasText)))) {
    throw new Error('请核对平台、账号、操作终点、载体、完整文案和有序素材。');
  }
  if ((!hasText(title) && !hasText(body)) || (title !== undefined && !hasText(title))) {
    throw new Error('需要与平台字段匹配的标题或配文。');
  }
  if (platform === 'wechat-channels' && format !== 'video') throw new Error('此处的视频号发布单仅支持成片。');
  if (format === 'video' && assets.length !== 1) throw new Error('单条成片应只有一个视频文件。');
  const asFile = (source, extension) => {
    const bytes = inputs.read(source, extension);
    if (!bytes.length) throw new Error('媒体文件为空。');
    return { path: source, bytes: bytes.length, sha256: sha256(bytes) };
  };
  const media = assets.map(source => asFile(source, format === 'video' ? videos : images));
  if (new Set(media.map(item => item.sha256)).size !== media.length) {
    throw new Error('有序素材清单含重复内容。');
  }
  let selectedCover;
  if (cover?.kind === 'image') {
    selectedCover = { kind: 'image', ...asFile(cover.path, images) };
  } else if (cover?.kind === 'asset' && format === 'photos' && Number.isInteger(cover.index) &&
             cover.index >= 1 && cover.index <= media.length) {
    selectedCover = { kind: 'asset', index: cover.index, ...media[cover.index - 1] };
  } else if (cover?.kind === 'frame' && format === 'video' &&
             Number.isFinite(cover.seconds) && cover.seconds >= 0) {
    selectedCover = { kind: 'frame', seconds: cover.seconds, ...media[0] };
  } else {
    throw new Error('请指定独立封面、图组内的封面顺序或视频取帧时间。');
  }

  const scheduledAt = spec.scheduledAt === undefined && operation !== 'schedule'
    ? undefined : schedule(spec.scheduledAt);
  if (scheduledAt && !['prepare', 'schedule'].includes(operation)) throw new Error('排期与本次操作终点不匹配。');
  const notes = [
    '平台：' + platform,
    '账号：' + account,
    '拟操作：' + operation,
    '载体：' + format,
    ...(scheduledAt ? ['计划时间：' + scheduledAt, '提交前核对目标平台时间，确认排期尚未过期。'] : []),
    ...(visibility ? ['可见范围：' + visibility] : []),
    ...(declarations ?? []).map(item => '声明：' + item),
    ...(title ? ['', '标题', title] : []),
    ...(shortTitle ? ['', '短标题', shortTitle] : []),
    '', '配文', body,
    '', '标签', tags.join(' '),
    '', '素材顺序（项目相对路径）',
    ...media.map((item, index) => (index + 1) + '. ' + item.path),
    '', '封面',
    selectedCover.path +
      (selectedCover.kind === 'asset' ? '（第 ' + selectedCover.index + ' 张）' : '') +
      (selectedCover.kind === 'frame' ? '（' + selectedCover.seconds + ' 秒取帧）' : ''),
    ''
  ];
  files.set('release-sheet.txt', notes.join('\n'));
  return { platform, account, operation, format, title, shortTitle, body, tags, media,
    cover: selectedCover, scheduledAt, visibility, declarations };
}
