import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { inspectWechatAccount, runTool } from '../plugins/write-skills/skills/write/scripts/lib/services.mjs';
import { json, sha256 } from '../plugins/write-skills/skills/write/scripts/lib/paths.mjs';
import { prepareVideo, executeVideo, checkVideo } from '../plugins/write-skills/skills/write/scripts/publish/video-material.mjs';

const mediaTools = (() => {
  try {
    return { skip: !/^  fd$/m.test(runTool('ffmpeg', ['-hide_banner', '-protocols']).stdout.toString()) &&
      'requires ffmpeg with fd input' };
  } catch { return { skip: 'requires ffmpeg' }; }
})();

function makeMovie(root, filename, audioOnly = false) {
  const source = audioOnly ? ['-i', 'sine=frequency=300:duration=1', '-c:a', 'aac'] :
    ['-i', 'color=red:s=32x32:r=2:d=1', '-c:v', 'mpeg4'];
  const file = path.join(root, filename);
  const result = runTool('ffmpeg', ['-v', 'error', '-f', 'lavfi', ...source, '-f', 'mp4', file]);
  assert.equal(result.status, 0);
  return fs.readFileSync(file);
}

function padded(video, count = 8) {
  const box = Buffer.alloc(count);
  box.writeUInt32BE(count);
  box.write('free', 4);
  return Buffer.concat([video, box]);
}

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'write-video-material-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, '.write'), { mode: 0o700 });
  const alias = 'offline';
  const write = (file, bytes) => fs.writeFileSync(path.join(root, file), bytes, { mode: 0o600 });
  const fakeId = () => randomUUID().replaceAll('-', '');
  const configure = () => write('.write/.env', ['WECHAT_ACCOUNT=' + alias,
    'WECHAT_APP_ID=wx' + fakeId().slice(0, 16), 'WECHAT_APP_SECRET=' + fakeId()].join('\n'));
  configure();
  const video = makeMovie(root, 'upload.mp4');
  write('original.mp4', padded(video));
  const options = { account: alias, source: 'original.mp4', upload: 'upload.mp4', title: '短片', introduction: '第一段。',
    'service-fingerprint': inspectWechatAccount(root).fingerprint };
  const plan = overrides => prepareVideo(root, { ...options, ...overrides });
  const exec = (p, overrides) => executeVideo(root, {
    account: alias, 'confirm-plan-sha256': p.planSha256, 'authorize-upload': true, ...overrides,
  });
  const check = p => checkVideo(root, { account: alias, 'plan-sha256': p.planSha256 });
  const receipt = p => fs.readFileSync(path.join(root, '.write/publishing/receipts', p.planSha256 + '.json'), 'utf8');
  const remote = { calls: [], id: fakeId(), downloadMarker: fakeId() };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const address = new URL(url);
    assert.equal(address.hostname, 'api.weixin.qq.com');
    assert.equal(init.redirect, 'error');
    const route = address.pathname.replace('/cgi-bin/', '');
    remote.calls.push(route);
    switch (route) {
      case 'stable_token':
        remote.onToken?.();
        return Response.json({ access_token: fakeId() });
      case 'material/add_material':
        assert.equal(address.searchParams.get('type'), 'video');
        remote.metadata = JSON.parse(init.body.get('description'));
        remote.upload = Buffer.from(await init.body.get('media').arrayBuffer());
        remote.onUpload?.();
        if (remote.ambiguous) throw new Error('response unavailable');
        if (remote.reject) return Response.json({ errcode: 40001 });
        return Response.json({ media_id: remote.id });
      case 'material/get_material':
        assert.equal(JSON.parse(init.body).media_id, remote.id);
        remote.onRead?.();
        return Response.json({
          title: options.title, description: remote.mismatch ? remote.downloadMarker : options.introduction,
          down_url: remote.noAddress ? '' : 'https://example.invalid/' + remote.downloadMarker,
        });
      default:
        throw new Error('unexpected route');
    }
  });
  return { root, options, video, remote, plan, exec, check, receipt, write, configure };
}

test('permanent video binds the chosen copy, claims once, and checks metadata read-only', mediaTools, async t => {
  const { root, options, video, remote, plan, exec, check, receipt } = fixture(t);
  const p = plan();
  assert.notEqual(p.source.sha256, p.upload.sha256);
  assert.equal(p.upload.sha256, sha256(video));
  assert.deepEqual(remote.calls, []);
  const results = await Promise.allSettled([exec(p), exec(p)]);
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(results.find(r => r.status === 'fulfilled').value.state, 'verified');
  assert.deepEqual(remote.calls, ['stable_token', 'material/add_material', 'material/get_material']);
  assert.deepEqual(remote.metadata, { title: options.title, introduction: options.introduction });
  assert.deepEqual(remote.upload, video);
  const before = receipt(p);
  fs.unlinkSync(path.join(root, options.source));
  assert.deepEqual(await check(p), { state: 'matched', mediaId: remote.id, planSha256: p.planSha256 });
  assert.equal(receipt(p), before);
  assert.ok(!before.includes(remote.downloadMarker));
  assert.deepEqual(remote.calls.slice(3), ['stable_token', 'material/get_material']);
  await assert.rejects(exec(p), /禁止重放/);
});

test('rejects private or malformed inputs, excessive size and insecure metadata', mediaTools, t => {
  const { root, video, write, plan, remote } = fixture(t);
  for (const source of ['.write/file.mp4', '../file.mp4', '/file.mp4', 'file.mov']) assert.throws(() => plan({ source }));
  for (const introduction of [' ', 'a\nb', 'password=synthetic']) assert.throws(() => plan({ introduction }));
  fs.symlinkSync(path.join(root, 'original.mp4'), path.join(root, 'linked.mp4'));
  assert.throws(() => plan({ source: 'linked.mp4' }));
  write('invalid.mp4', Buffer.from('not a movie'));
  assert.throws(() => plan({ upload: 'invalid.mp4' }), /类型标记/);
  const big = 'large.mp4';
  write(big, video);
  fs.truncateSync(path.join(root, big), 10_000_001);
  assert.throws(() => plan({ upload: big }), /10,000,000/);
  assert.equal(plan({ source: big }).source.bytes, 10_000_001);
  assert.equal(plan({ upload: undefined }).upload.path, 'original.mp4');
  assert.deepEqual(remote.calls, []);
});

test('rejects image brands, ftyp-only input, forged MP4 boxes and an audio-only MP4 before networking', mediaTools, t => {
  const { root, video, write, plan, remote } = fixture(t);
  const headerBytes = video.readUInt32BE(0);
  const header = video.subarray(0, headerBytes);
  const avif = Buffer.from(video);
  avif.write('avif', 8);
  const emptyTracks = Buffer.from('0000000c6d6f6f76000000000000000c6d64617400000000', 'hex');
  for (const bytes of [avif, header, Buffer.concat([header, emptyTracks]), makeMovie(root, 'audio.mp4', true)]) {
    write('candidate.mp4', bytes);
    assert.throws(() => plan({ upload: 'candidate.mp4' }), /MP4 类型标记或媒体数据|视频帧/);
  }
  assert.deepEqual(remote.calls, []);
});

test('requires explicit upload authority and stops on plan, account or input drift', mediaTools, async t => {
  const { root, video, plan, exec, remote, write, configure } = fixture(t);
  const p = plan();
  await assert.rejects(exec(p, { 'authorize-upload': false }), /授权/);
  await assert.rejects(exec(p, { account: 'other' }), /账号/);
  const original = fs.readFileSync(path.join(root, p.plan));
  const other = JSON.parse(original);
  other.kind = 'article';
  const hash = sha256(json(other));
  write(p.plan.replace(p.planSha256, hash), json(other));
  await assert.rejects(exec({ planSha256: hash }), /视频永久素材计划/);
  write(p.plan, Buffer.concat([original, Buffer.from(' ')]));
  await assert.rejects(exec(p), /散列/);
  write(p.plan, original);
  for (const asset of [p.source, p.upload]) {
    const saved = fs.readFileSync(path.join(root, asset.path));
    write(asset.path, padded(video, 12));
    await assert.rejects(exec(p), /已变化/);
    write(asset.path, saved);
  }
  configure();
  await assert.rejects(exec(p), /已变化/);
  assert.deepEqual(remote.calls, []);
});

test('stops after acquiring the token if the local work has changed', mediaTools, async t => {
  const { video, remote, plan, exec, receipt, write } = fixture(t);
  const p = plan();
  remote.onToken = () => write(p.upload.path, padded(video, 16));
  await assert.rejects(exec(p), /已变化/);
  assert.deepEqual(remote.calls, ['stable_token']);
  assert.throws(() => receipt(p), { code: 'ENOENT' });
  await assert.rejects(exec(p), /已变化/);
  assert.deepEqual(remote.calls, ['stable_token']);
});

test('keeps the confirmed ID after failed read-back and redacts remote metadata', mediaTools, async t => {
  const { remote, plan, exec, check, receipt } = fixture(t);
  remote.mismatch = true;
  const p = plan();
  await assert.rejects(exec(p), /已上传.*回读未通过/);
  const before = receipt(p);
  assert.equal(JSON.parse(before).state, 'uploaded-unverified');
  assert.equal(JSON.parse(before).mediaId, remote.id);
  assert.ok(!before.includes(remote.downloadMarker));
  await assert.rejects(check(p), /不符/);
  remote.mismatch = false;
  remote.noAddress = true;
  await assert.rejects(check(p), /无法核对/);
  remote.noAddress = false;
  assert.equal((await check(p)).state, 'matched');
  assert.equal(receipt(p), before);
  await assert.rejects(exec(p), /禁止重放/);
  assert.equal(remote.calls.filter(r => r === 'material/add_material').length, 1);
});

test('ambiguous and rejected upload attempts cannot be replayed', mediaTools, async t => {
  const { remote, plan, exec, check, receipt } = fixture(t);
  for (const outcome of ['ambiguous', 'reject']) {
    remote[outcome] = true;
    const p = plan();
    await assert.rejects(exec(p));
    const record = JSON.parse(receipt(p));
    assert.equal(record.state, outcome === 'reject' ? 'rejected' : 'uncertain');
    assert.equal(record.mediaId, undefined);
    await assert.rejects(check(p), /没有可核对/);
    await assert.rejects(exec(p), /禁止重放/);
    remote[outcome] = false;
  }
  assert.equal(remote.calls.filter(r => r === 'material/add_material').length, 2);
});

test('reports the confirmed remote outcome even if a later receipt save is blocked', mediaTools, async t => {
  const { root, remote, plan, exec, receipt } = fixture(t);
  for (const rejected of [true, false]) {
    const p = plan();
    const lock = () => fs.mkdirSync(path.join(root, '.write/publishing/receipts', p.planSha256 + '.json.write-lock'));
    remote.reject = rejected;
    remote.onUpload = rejected ? lock : null;
    remote.onRead = rejected ? null : lock;
    await assert.rejects(exec(p), rejected ? /微信拒绝.*停止回执未能保存/ : /已上传且回读一致.*回执未能保存/);
    const record = JSON.parse(receipt(p));
    assert.equal(record.state, rejected ? 'uploading' : 'uploaded-unverified');
    if (!rejected) assert.equal(record.mediaId, remote.id);
    await assert.rejects(exec(p), /禁止重放/);
  }
});

test('permanent video metadata checks survive a key rotation after an interrupted read', mediaTools, async t => {
  const { root, remote, plan, exec, check, receipt, configure } = fixture(t);
  const p = plan();
  remote.mismatch = true;
  await assert.rejects(exec(p), /已上传/);
  const saved = receipt(p);
  remote.mismatch = false;
  fs.appendFileSync(path.join(root, '.write/.env'), '\nDOUBAO_TTS_API_KEY=' + randomUUID().replaceAll('-', ''));
  assert.equal((await check(p)).state, 'matched');
  const calls = remote.calls.length;
  configure();
  await assert.rejects(check(p), /账号/);
  assert.equal(remote.calls.length, calls);
  assert.equal(remote.calls.filter(r => r === 'material/add_material').length, 1);
  assert.equal(receipt(p), saved);
});

test('permanent video explains missing title or introduction before networking', mediaTools, t => {
  const { plan, remote } = fixture(t);
  for (const field of ['title', 'introduction']) assert.throws(() => plan({ [field]: undefined }), /标题和简介/);
  assert.deepEqual(remote.calls, []);
});

test('authentication failure and account changes do not claim a video upload', mediaTools, async t => {
  const { remote, plan, exec, configure, receipt } = fixture(t);
  const p = plan();
  remote.onToken = () => { throw new Error('network interrupted'); };
  await assert.rejects(exec(p), /未发起视频上传/);
  assert.throws(() => receipt(p), { code: 'ENOENT' });
  remote.onToken = configure;
  await assert.rejects(exec(p), /已变化/);
  assert.throws(() => receipt(p), { code: 'ENOENT' });
  assert.deepEqual(remote.calls, ['stable_token', 'stable_token']);
});

test('stale locks stop authentication, while another preflight cannot block receipt updates', mediaTools, async t => {
  const { root, remote, plan, exec, receipt } = fixture(t);
  for (const suffix of ['claim-lock', 'write-lock']) {
    const p = plan();
    const lock = path.join(root, '.write/publishing/receipts', p.planSha256 + '.json.' + suffix);
    fs.mkdirSync(lock, { recursive: true });
    await assert.rejects(exec(p), /锁/);
    assert.ok(fs.statSync(lock).isDirectory());
    assert.throws(() => receipt(p), { code: 'ENOENT' });
    assert.deepEqual(remote.calls, []);
  }
  const p = plan();
  const dir = path.join(root, '.write/publishing/receipts');
  const locks = () => fs.readdirSync(dir).filter(name => name.startsWith(p.planSha256) && name.endsWith('-lock'));
  let during;
  remote.onToken = () => { during = locks(); };
  // A second process passed the initial existence check before the first
  // one claimed its receipt. It holds the preflight lock during the response.
  remote.onUpload = () => { fs.mkdirSync(path.join(dir, during[0])); };
  assert.equal((await exec(p)).state, 'verified');
  assert.deepEqual(during, [p.planSha256 + '.json.claim-lock']);
  assert.deepEqual(locks(), during);
  assert.equal(JSON.parse(receipt(p)).mediaId, remote.id);
  assert.deepEqual(remote.calls, ['stable_token', 'material/add_material', 'material/get_material']);
});

test('a failed first receipt update after confirmed upload cannot be replayed', mediaTools, async t => {
  const { root, remote, plan, exec, receipt } = fixture(t);
  const p = plan();
  remote.onUpload = () => fs.mkdirSync(path.join(root, '.write/publishing/receipts', p.planSha256 + '.json.write-lock'));
  await assert.rejects(exec(p), /已确认上传.*素材库.*禁止重放/);
  assert.equal(JSON.parse(receipt(p)).state, 'uploading');
  await assert.rejects(exec(p), /禁止重放/);
  assert.deepEqual(remote.calls, ['stable_token', 'material/add_material']);
});
