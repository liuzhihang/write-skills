import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { entryHash, json, projectPath, replaceIfCurrent, sha256, writeNew } from '../lib/paths.mjs';
import { assertGitPrivate, openWechat, runTool } from '../lib/services.mjs';
import { sensitive } from '../lib/text.mjs';
import { accountFor, planFile, privatePath, readAccount, readPlan, readReceipt, receiptFile } from './records.mjs';
import { DraftError, mediaId, requireThat } from './wechat-api.mjs';

const kind = 'video-material';
const route = 'material/add_material?type=video';
const uploadLimit = 10_000_000;

function metadata(title, introduction) {
  for (const value of [title, introduction]) {
    requireThat(!sensitive(value) && value.trim() && !/[\x00-\x1f\x7f]/.test(value),
      '标题和简介须为非空正文，请去除控制字符和私密信息。');
  }
  return { title, introduction };
}

// The original may exceed the upload cap: inspect only its leading brands.
// For the bounded upload also walk all top-level boxes, including trailing moov.
function inspectContainer(bytes, length, complete) {
  let mp4 = false;
  let movie = false;
  let media = false;
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    let size = bytes.readUInt32BE(offset);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > bytes.length) return false;
      size = Number(bytes.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) size = length - offset;
    if (!Number.isSafeInteger(size) || size < header || size > length - offset) return false;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (type === 'ftyp') {
      if (mp4 || size < header + 8 || (size - header) % 4 || offset + size > bytes.length) return false;
      for (let i = header; i < size; i += 4) {
        if (i === header + 4) continue; // minor version, not a brand
        const brand = bytes.toString('latin1', offset + i, offset + i + 4);
        if (/^(avif|avis|mif1|msf1|heic|heix|hevc|hevx|heim|heis|hevm|hevs)$/.test(brand)) return false;
        if (/^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash|cmfc|cmfs)$/.test(brand)) mp4 = true;
      }
      if (!mp4) return false;
      if (!complete) return true;
    }
    if (type === 'moov' && size > header) movie = true;
    if (type === 'mdat' && size > header) media = true;
    offset += size;
  }
  return mp4 && movie && media && offset === length;
}

// Pass the already-open file, never a filename. fd is seekable even for MP4s
// whose sample table follows the media data. V excludes attached cover images.
function verifyVideoFrame(fd) {
  const args = ['-hide_banner', '-v', 'error', '-xerror', '-nostdin', '-max_alloc', '67108864',
    '-max_pixels', '67108864', '-threads', '1', '-protocol_whitelist', 'fd', '-format_whitelist', 'mov',
    '-enable_drefs', '0', '-use_absolute_path', '0', '-f', 'mov', '-fd', '0', '-i', 'fd:',
    '-map', '0:V:0', '-frames:v', '1', '-filter_threads', '1', '-vf', 'scale=1:1,format=rgb24',
    '-f', 'rawvideo', 'pipe:1'];
  let result;
  try {
    result = runTool('ffmpeg', args, { stdio: [fd, 'pipe', 'pipe'], timeout: 15000, maxBuffer: 65536 });
  } catch {
    throw new DraftError('请检查系统 FFmpeg 和 fd 输入支持。');
  }
  requireThat(!result.error && result.status === 0 && result.stdout?.length === 3,
    '无法离线解码上传副本的视频帧，请核对视频轨及 FFmpeg 的 fd 输入支持。');
}

function inspect(root, relative, forUpload) {
  requireThat(typeof relative === 'string' && /\.mp4$/i.test(relative) &&
    !sensitive(relative) && !/[?#]/.test(relative) && relative.split('/').every(s => s && !s.startsWith('.')),
  '请指定项目内普通目录中的 MP4 相对路径。');
  const file = projectPath(root, relative);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    const size = Number(stat.size);
    requireThat(stat.isFile() && stat.nlink === 1n && size > 0 && Number.isSafeInteger(size), '请核对 MP4 文件。');
    requireThat(!forUpload || size <= uploadLimit, '上传副本超过 10,000,000 字节。');
    const prefix = Buffer.alloc(Math.min(size, 1024 * 1024));
    const data = forUpload ? Buffer.alloc(size) : null;
    const chunk = Buffer.allocUnsafe(Math.min(size, 256 * 1024));
    const hash = createHash('sha256');
    for (let position = 0; position < size;) {
      const count = fs.readSync(fd, chunk, 0, Math.min(chunk.length, size - position), position);
      requireThat(count > 0, 'MP4 在读取时发生变化。');
      const bytes = chunk.subarray(0, count);
      hash.update(bytes);
      if (position < prefix.length) bytes.copy(prefix, position);
      if (data) bytes.copy(data, position);
      position += count;
    }
    requireThat(inspectContainer(data ?? prefix, size, forUpload), '文件缺少有效的 MP4 类型标记或媒体数据。');
    if (forUpload) verifyVideoFrame(fd);
    const current = fs.statSync(projectPath(root, relative), { bigint: true });
    requireThat(['dev', 'ino', 'ctimeNs', 'mtimeNs', 'size'].every(key => current[key] === stat[key]),
      'MP4 在读取时发生变化。');
    return { record: { path: relative, bytes: size, sha256: hash.digest('hex') }, data };
  } finally {
    fs.closeSync(fd);
  }
}

function derive(root, account, id, source, upload, material) {
  const candidate = inspect(root, upload, true);
  const original = source === upload ? candidate.record : inspect(root, source, false).record;
  const plan = { schemaVersion: 1, kind, id, skillSha256: entryHash(), ...account, material, source: original, upload: candidate.record };
  return { plan, data: candidate.data };
}

export function prepareVideo(root, options) {
  const { source, upload = source, title, introduction } = options;
  const account = accountFor(root, options.account, options['service-fingerprint']);
  const { plan } = derive(root, account, randomUUID(), source, upload, metadata(title, introduction));
  const bytes = json(plan);
  const hash = sha256(bytes);
  privatePath(root, planFile(hash));
  privatePath(root, receiptFile(hash));
  writeNew(root, planFile(hash), bytes);
  readPlan(root, hash);
  return { planSha256: hash, plan: planFile(hash), kind, account: account.account, title, introduction,
    source: plan.source, upload: plan.upload, operations: [route, 'material/get_material'] };
}

function videoPlan(root, hash) {
  const plan = readPlan(root, hash);
  requireThat(plan.kind === kind, '需要独立的视频永久素材计划。');
  metadata(plan.material?.title, plan.material?.introduction);
  return plan;
}

async function verify(client, target, material) {
  const result = await client.getVideo(target);
  requireThat(result.title === material.title && result.description === material.introduction,
    '视频永久素材的标题或简介与计划不符。');
}

export async function executeVideo(root, options) {
  requireThat(options['authorize-upload'] === true, '缺少本次视频永久素材上传授权。');
  const hash = options['confirm-plan-sha256'];
  const plan = videoPlan(root, hash);
  const account = accountFor(root, options.account, plan.fingerprint);
  const file = receiptFile(hash);
  const receipt = privatePath(root, file);
  function unclaimed() {
    requireThat(!fs.existsSync(privatePath(root, file)), '已有回执，禁止重放，请只读核实。');
    requireThat(!fs.existsSync(projectPath(root, file + '.write-lock')), '回执存在写入锁，请先只读核实。');
  }
  unclaimed();
  const bindFiles = () => {
    const current = derive(root, account, plan.id, plan.source.path, plan.upload.path,
      metadata(plan.material.title, plan.material.introduction));
    requireThat(sha256(json(current.plan)) === hash, '原片、上传副本或计划已变化。');
    return current.data;
  };
  bindFiles();
  // Serialize authentication too, but only commit a durable upload receipt
  // once the account, plan and input bytes have survived that async step.
  fs.mkdirSync(path.dirname(receipt), { recursive: true, mode: 0o700 });
  const lock = projectPath(root, file + '.claim-lock');
  const record = { schemaVersion: 1, kind, planSha256: hash, state: 'uploading' };
  const form = new FormData();
  let client;
  try { fs.mkdirSync(lock, { mode: 0o700 }); }
  catch (error) {
    throw new DraftError(error.code === 'EEXIST' ? '发现 .claim-lock 认证锁，请核实其他执行或中断的操作。' :
      '无法创建认证锁，请检查回执目录和文件权限。');
  }
  try {
    unclaimed();
    try { client = await openWechat(root, account.fingerprint); }
    catch (error) {
      const status = Number.isSafeInteger(error?.code) ? '（错误码 ' + error.code + '）' : '';
      throw new DraftError('微信认证未完成' + status + '，未发起视频上传。请先核对账号与服务状态。');
    }
    readPlan(root, hash);
    accountFor(root, options.account, plan.fingerprint);
    const data = bindFiles();
    form.append('media', new Blob([data], { type: 'video/mp4' }), 'video.mp4');
    form.append('description', JSON.stringify(plan.material));
    unclaimed();
    try { writeNew(root, file, json(record)); }
    catch { throw new DraftError('无法独占回执，禁止写入或重放。'); }
  } finally {
    fs.rmdirSync(lock);
  }
  let revision = sha256(json(record));
  function save(state) {
    record.state = state;
    const bytes = json(record);
    replaceIfCurrent(root, file, bytes, revision, assertGitPrivate);
    revision = sha256(bytes);
  }

  try {
    const result = await client.request(route, form);
    record.mediaId = mediaId(result?.media_id);
  } catch (error) {
    const rejected = Number.isSafeInteger(error?.code);
    if (rejected) record.code = error.code;
    const reason = rejected ? '微信拒绝本次上传。' : '上传未获确认。';
    try { save(rejected ? 'rejected' : error?.code === 'BLOCKED' ? 'blocked' : 'uncertain'); }
    catch { throw new DraftError(reason + '停止回执未能保存，请只读核实，禁止重放。'); }
    throw new DraftError(reason + '请检查回执，禁止重放。');
  }
  try { save('uploaded-unverified'); }
  catch { throw new DraftError('微信已确认上传，但素材标识未能保存。请在素材库按标题和时间只读核实，禁止重放。'); }
  try { await verify(client, record.mediaId, plan.material); }
  catch { throw new DraftError('视频已上传，回执已保存素材标识，元数据回读未通过。请用 check-video 复核。'); }
  try { save('verified'); }
  catch { throw new DraftError('视频已上传且回读一致，最终回执未能保存，请用 check-video 复核。'); }
  return { state: record.state, mediaId: record.mediaId, planSha256: hash, receipt: file };
}

export async function checkVideo(root, options) {
  const hash = options['plan-sha256'];
  const plan = videoPlan(root, hash);
  const account = readAccount(root, options.account, plan);
  const { record } = readReceipt(root, hash);
  requireThat(record.kind === kind && ['uploaded-unverified', 'verified'].includes(record.state),
    '没有可核对的视频上传成功回执。');
  const target = mediaId(record.mediaId);
  await verify(await openWechat(root, account.fingerprint), target, plan.material);
  return { state: 'matched', mediaId: target, planSha256: hash };
}
