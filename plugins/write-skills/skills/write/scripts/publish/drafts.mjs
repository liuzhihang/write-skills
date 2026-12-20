import { existsSync, readFileSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { entryHash, json, projectPath, replaceIfCurrent, sha256, writeNew } from '../lib/paths.mjs';
import { ServiceError, assertGitPrivate, inspectWechatAccount, openWechat } from '../lib/services.mjs';
import { verifyPreview } from '../preview/preview.mjs';
import {
  DraftError, baseline, compareFields, digest, displayTitle, draftBody, getDraft,
  mediaId, permanent, readBack, requireThat, restoreArticle, uploadForm, uploaded, verifyGif,
} from './wechat-api.mjs';

const directory = '.write/publishing/';
const planFile = hash => directory + 'plans/' + hash + '.json';
const receiptFile = hash => directory + 'receipts/' + hash + '.json';
const hashPattern = /^[a-f0-9]{64}$/;

function privatePath(root, relative) {
  const path = projectPath(root, relative);
  assertGitPrivate(path);
  return path;
}

function readPlan(root, hash) {
  requireThat(hashPattern.test(hash), '请提供完整的计划 SHA-256。');
  const bytes = readFileSync(privatePath(root, planFile(hash)));
  requireThat(sha256(bytes) === hash, '计划散列不符。');
  const plan = JSON.parse(bytes);
  requireThat(plan.schemaVersion === 1, '请使用与计划兼容的版本。');
  return plan;
}

function readReceipt(root, hash) {
  const bytes = readFileSync(privatePath(root, receiptFile(hash)));
  const record = JSON.parse(bytes);
  requireThat(record.schemaVersion === 1 && record.planSha256 === hash, '回执与计划不符。');
  return { record, receiptSha256: sha256(bytes) };
}

export function accountFor(root, alias, expected) {
  requireThat(typeof expected === 'string' && hashPattern.test(expected), '请先核对本次公众号账号和指纹。');
  const binding = inspectWechatAccount(root);
  requireThat(binding.account === alias && binding.fingerprint === expected, '账号、项目或 .write/.env 已变化，请重新核对。');
  return binding;
}

function recover(root, oldHash, account, assets) {
  const old = readPlan(root, oldHash);
  const { record, receiptSha256 } = readReceipt(root, oldHash);
  const gif = old.assets[0];
  const first = record.operations[0];
  requireThat(old.kind === 'article' && old.action === 'add' && old.fingerprint === account.fingerprint &&
    old.account === account.account && record.state === 'stopped' && record.operations.length === 1 &&
    first.status === 'succeeded' && first.route === permanent && first.sha256 === gif.sha256 &&
    gif.role === 'body' && gif.type === 'image/gif' && gif.route === permanent &&
    assets[0]?.role === 'body' && assets[0].type === gif.type && assets[0].sha256 === gif.sha256,
  '只可恢复同账号新建文章时已成功上传、其后未尝试任何写入的第一张 GIF。');
  const output = uploaded(gif, { media_id: first.mediaId, url: first.url });
  return { planSha256: oldHash, receiptSha256, ...output };
}

// A verified write is evidence only for its own account, target and ordered
// images. Never read upload paths or execute routes from a historical receipt.
function verifiedSource(root, source, account, target, preview, assets) {
  const { planSha256, restoreCover } = source;
  const old = readPlan(root, planSha256);
  const { record, receiptSha256 } = readReceipt(root, planSha256);
  const failure = '需要同一账号、目标和载体的完整 verified 计划及回执。';
  const write = record.operations.at(-1);
  const sameAccount = Object.hasOwn(old, 'accountIdentity')
    ? old.accountIdentity === account.accountIdentity : old.fingerprint === account.fingerprint;
  requireThat(old.kind === preview.kind && old.account === account.account && sameAccount &&
    (old.action === 'add' ? old.target === null : old.action === 'update' && old.target === target) &&
    old.draft === 'draft/' + old.action && write?.route === old.draft && write.mediaId === target &&
    record.state === 'verified' && record.operations.every(op => op.status === 'succeeded') &&
    hashPattern.test(record.expected) && record.readBack === record.expected, failure);
  if (restoreCover) requireThat(old.kind === 'article' && old.manifestSha256 === preview.manifestSha256,
    '封面恢复仅支持上次已核验的同一篇文章和预览。');

  let index = 0;
  const images = [];
  for (const asset of old.assets) {
    let id = asset.mediaId;
    if (!['reuse', 'preserve'].includes(asset.route)) {
      const op = record.operations[index++];
      requireThat(op?.route === asset.route && op.sha256 === asset.sha256, failure);
      id = op.mediaId;
    }
    if (asset.role === 'body' && old.kind === 'article') continue;
    requireThat(asset.role === (old.kind === 'article' ? 'cover' : 'photo') &&
      [permanent, 'reuse'].includes(asset.route), failure);
    images.push({ sha256: asset.sha256, type: asset.type, mediaId: mediaId(id) });
  }
  requireThat(index === record.operations.length - 1 &&
    (old.kind === 'article' ? images.length === 1 : images.length >= 1), failure);
  // Identical files may have distinct permanent IDs. Consume each occurrence
  // in its original order while keeping the full baseline for drift checks.
  const ids = images.map(row => row.mediaId);
  for (const asset of assets) {
    if (asset.role === 'body') {
      if (restoreCover) asset.route = 'preserve';
      continue;
    }
    const match = images.findIndex(row => row.sha256 === asset.sha256 && row.type === asset.type);
    if (match < 0) continue;
    const [prior] = images.splice(match, 1);
    Object.assign(asset, { route: 'reuse', mediaId: prior.mediaId, size: statSync(projectPath(root, asset.path)).size });
  }
  requireThat(assets.some(asset => asset.route === 'reuse'), '没有可复用的原图，请核对素材与上传范围。');
  return { planSha256, receiptSha256, restoreCover, expected: record.expected, ids };
}

async function boundBaseline(client, plan) {
  const item = await getDraft(client, plan.target, plan.kind);
  if (!plan.source) return { item, snapshot: baseline(item, plan) };
  const { restoreCover, expected, ids } = plan.source;
  const checked = restoreCover ? restoreArticle(item, ids[0]) : item;
  const remote = plan.kind === 'photos' ? checked.image_info?.image_list?.map(row => row.image_media_id) : [checked.thumb_media_id];
  const { sha256, urls } = compareFields(checked);
  requireThat(sha256 === expected && digest(remote) === digest(ids),
    '远端基线与已核验回执不符，请核对内容和图序。');
  const snapshot = { ...baseline(checked, plan), sha256: digest(item), ...(restoreCover ? { bodySha256: digest(item.content) } : {}) };
  return { item, snapshot, urls };
}

async function verifyImages(client, plan, urls) {
  for (const [index, asset] of plan.assets.entries()) {
    if (asset.route === 'preserve' && asset.type === 'image/gif') await verifyGif(urls[index], asset.sha256);
    if (asset.route !== 'reuse' || !asset.mediaId) continue;
    const image = await client.getImage(asset.mediaId);
    requireThat(image.sha256 === asset.sha256 && image.size === asset.size && image.type === asset.type,
      '永久图片与本地原件的散列、大小或类型不同，请只读核实。');
  }
}

// Derive every operation again from the qualified preview. The plan itself
// cannot supply executable API routes, upload paths or replacement HTML.
function derive(root, account, { action, target, manifest, recovery, source, id, comments, authorMode }, previous) {
  requireThat(action === 'add' ? target == null : action === 'update' && mediaId(target),
    '新建不能指定目标，更新须提供唯一目标。');
  requireThat(typeof manifest === 'string' && manifest.startsWith(directory) && !/[?#]/.test(manifest),
    '请使用合格预览清单。');
  const preview = verifyPreview(root, manifest);
  const { kind, title, manifestSha256, sourceSha256, themeSha256 } = preview;
  requireThat(kind !== 'photos' || !preview.author, '请在配文中保留贴图署名。');
  const assets = preview.assets.map(({ path, sha256, type }) => ({
    role: kind === 'article' ? 'body' : 'photo', path, sha256, type,
    route: kind === 'article' && type !== 'image/gif' ? 'media/uploadimg' : permanent,
  }));
  if (kind === 'article') {
    const { path, sha256, type } = preview.cover;
    assets.push({ role: 'cover', path, sha256, type, route: permanent });
  }
  let reuse = null;
  if (recovery != null) {
    requireThat(action === 'add' && kind === 'article', 'GIF 恢复限于新建文章。');
    reuse = recover(root, recovery.planSha256, account, assets);
    assets[0].route = 'reuse';
  }
  const skillSha256 = entryHash();
  const plan = {
    schemaVersion: 1, skillSha256, id, ...account, action, target: target ?? null, baseline: previous,
    kind, title: displayTitle(title), manifest, manifestSha256, sourceSha256, themeSha256,
    contentSha256: digest([title, preview.author, preview.summary, preview.html, preview.caption]),
    assets, recovery: reuse, draft: 'draft/' + action, readBack: 'draft/get',
  };
  if (action === 'add') {
    plan.comments = comments === undefined ? 'off' : comments;
    requireThat(['off', 'all', 'fans'].includes(plan.comments), '新建评论设置仅支持 off、all 或 fans。');
  } else {
    requireThat(comments === undefined, '更新只能沿用原评论设置。');
  }
  if (authorMode === 'clear') {
    requireThat(action === 'update' && kind === 'article' && !source?.restoreCover && !preview.author,
      '只有更新文章且预览未另填署名时才能明确清空署名。');
    plan.authorMode = 'clear';
  } else if (action === 'update' && kind === 'article') {
    plan.authorMode = source?.restoreCover || !preview.author ? 'preserve' : 'set';
  }
  if (source) {
    requireThat(action === 'update' && !recovery, '素材复用和封面恢复仅适用于指定草稿更新。');
    plan.source = verifiedSource(root, source, account, target, preview, assets);
  }
  return { preview, plan };
}

export async function prepare(root, options) {
  const account = accountFor(root, options.account, options['service-fingerprint']);
  const recovery = options['recover-gif'] === undefined ? null : { planSha256: options['recover-gif'] };
  const reuse = options['reuse-from'];
  const restore = options['restore-cover'];
  requireThat([recovery, reuse, restore].filter(value => value != null).length <= 1, '只能选择一种恢复或复用方式。');
  const source = reuse === undefined && restore === undefined ? null :
    { planSha256: reuse ?? restore, restoreCover: restore !== undefined };
  const authorMode = options['clear-author'] === true ? 'clear' : undefined;
  const { plan, preview } = derive(root, account, { ...options, recovery, source, authorMode, id: randomUUID() }, null);
  if (plan.target || plan.recovery) {
    const client = await openWechat(root, account.fingerprint);
    if (plan.target) {
      const { snapshot, urls } = await boundBaseline(client, plan);
      plan.baseline = snapshot;
      if (plan.source) await verifyImages(client, plan, urls);
    }
    if (plan.recovery) await verifyGif(plan.recovery.url, plan.assets[0].sha256);
  }
  const bytes = json(plan);
  const hash = sha256(bytes);
  privatePath(root, planFile(hash));
  privatePath(root, receiptFile(hash));
  writeNew(root, planFile(hash), bytes);
  readPlan(root, hash);
  return { planSha256: hash, plan: planFile(hash), account: plan.account, kind: plan.kind,
    comments: plan.comments, authorMode: plan.authorMode,
    title: plan.title, action: plan.action, target: plan.target, baseline: plan.baseline, warnings: preview.warnings,
    uploads: plan.assets.map(({ role, route, sha256 }) => ({ role, route, sha256 })) };
}

async function unchanged(client, plan) {
  if (!plan.target) return null;
  const current = await boundBaseline(client, plan);
  requireThat(digest(current.snapshot) === digest(plan.baseline), '远端基线已变化，请核对差异。');
  return current;
}

export async function execute(root, options) {
  const hash = options['confirm-plan-sha256'];
  requireThat(options['authorize-draft'] === true, '缺少本次草稿写入授权。');
  const plan = readPlan(root, hash);
  requireThat(plan.action === options.action && (options.target ?? null) === plan.target,
    '授权动作或草稿目标与计划不同。');
  const file = receiptFile(hash);
  requireThat(!existsSync(privatePath(root, file)), '已有回执，禁止重放，请只读核实。');
  function verify() {
    const account = accountFor(root, options.account, plan.fingerprint);
    const current = readPlan(root, hash);
    const result = derive(root, account, current, current.baseline);
    requireThat(sha256(json(result.plan)) === hash, '账号、版本、预览或计划已变化。');
    return result.preview;
  }
  const preview = verify();
  if ([preview.cover, ...preview.assets].some(image => image.metadata)) {
    requireThat(options['metadata-reviewed'] === true, '图片含元数据。先核对位置、署名和分享范围，确认可随图上传后再加 --metadata-reviewed。');
  }
  const client = await openWechat(root, plan.fingerprint);
  const initial = await unchanged(client, plan);
  if (plan.recovery) await verifyGif(plan.recovery.url, plan.assets[0].sha256);
  if (plan.source) {
    await verifyImages(client, plan, initial.urls);
    await unchanged(client, plan);
    verify();
  }

  // Claim the project-wide hash before the first write. Never unlink a claim,
  // including on process interruption, lost responses or failed read-back.
  const record = { schemaVersion: 1, planSha256: hash, state: 'claimed', operations: [] };
  let revision = sha256(json(record));
  privatePath(root, file);
  try {
    writeNew(root, file, json(record));
  } catch {
    throw new DraftError('无法独占回执，禁止写入或重放。');
  }
  function save(state) {
    record.state = state;
    const bytes = json(record);
    try {
      replaceIfCurrent(root, file, bytes, revision, assertGitPrivate);
    } catch {
      return false;
    }
    revision = sha256(bytes);
    return true;
  }
  const action = plan.target ? '更新' : '新建';
  async function send(operation, body, validate) {
    // Awaiting a prior upload, CDN check or draft/get gives the author time
    // to change the work. Re-derive all bindings before each individual write.
    verify();
    record.operations.push(operation);
    operation.status = 'pending';
    if (!save('writing')) {
      record.operations.pop();
      throw new DraftError('回执未能保存，本次请求未发送。');
    }
    try {
      const value = validate(await client.request(operation.route, body));
      Object.assign(operation, value, { status: 'succeeded' });
    } catch (error) {
      operation.status = error.code === 'BLOCKED' ? 'blocked' :
        Number.isInteger(error.code) ? 'rejected' : 'uncertain';
      if (operation.status === 'rejected') operation.code = error.code;
      throw error;
    }
    requireThat(save('acknowledged'), operation.route === plan.draft
      ? '已确认' + action + '草稿，但写入确认未能保存。' : '已确认素材上传，但上传确认未能保存。');
    return operation;
  }

  try {
    const uploads = [];
    for (const asset of plan.assets) {
      if (asset.route === 'preserve') continue;
      if (asset.route === 'reuse') {
        uploads.push(plan.recovery ?? asset);
        continue;
      }
      const form = uploadForm(asset, readFileSync(projectPath(root, asset.path)));
      const result = await send({ route: asset.route, sha256: asset.sha256 }, form, data => uploaded(asset, data));
      if (asset.role === 'body' && asset.type === 'image/gif') await verifyGif(result.url, asset.sha256);
      uploads.push(result);
    }
    const previous = (await unchanged(client, plan))?.item;
    const article = plan.source?.restoreCover
      ? restoreArticle(previous, plan.source.ids[0]) : draftBody(preview, uploads, previous, plan);
    const body = plan.target ? { media_id: plan.target, index: 0, articles: article } : { articles: [article] };
    record.expected = compareFields(article).sha256;
    const write = await send({ route: plan.draft }, body, result => {
      if (!plan.target) return { mediaId: mediaId(result.media_id) };
      requireThat(result.errcode === 0, '未能确认草稿更新。');
      return { mediaId: plan.target };
    });
    record.readBack = await readBack(client, write.mediaId, plan.kind, record.expected, plan.assets, plan.baseline?.bodySha256);
    requireThat(save('verified'), '草稿已写入且回读一致，最终回执未能保存。请只读核实，禁止重放。');
    return { state: record.state, planSha256: hash, target: write.mediaId, receipt: file };
  } catch (error) {
    // Never downgrade a successful read-back or hide the original service error.
    if (record.readBack || save('stopped')) throw error;
    const reason = error instanceof DraftError || error instanceof ServiceError ? error.message : '操作中断。';
    const confirmed = record.operations.some(op => op.route === plan.draft && op.status === 'succeeded');
    throw new DraftError(reason + ' 停止回执未能保存，' + (confirmed ? '已确认' : '未确认') + action + '草稿。请只读核实，禁止重放。');
  }
}

export async function check(root, options) {
  const hash = options['plan-sha256'];
  const plan = readPlan(root, hash);
  const account = accountFor(root, options.account, plan.fingerprint);
  requireThat(plan.account === account.account, '账号已变化。');
  const { record } = readReceipt(root, hash);
  const operation = record.operations.at(-1);
  requireThat(operation?.route === plan.draft && hashPattern.test(record.expected),
    '没有可核对的草稿写入记录，请核查素材回执。');
  const target = mediaId(plan.target ?? operation.mediaId ?? options.target);
  requireThat(options.target === undefined || options.target === target, '草稿目标不符。');
  const client = await openWechat(root, account.fingerprint);
  await readBack(client, target, plan.kind, record.expected, plan.assets, plan.baseline?.bodySha256);
  return { state: 'matched', target, planSha256: hash };
}
