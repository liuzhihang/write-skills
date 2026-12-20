import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { audition } from '../plugins/write-skills/skills/write/scripts/channels/audition.mjs';
import { gifSeconds, video } from '../plugins/write-video/skills/write-video/scripts/video.mjs';
import { audition as videoAudition } from '../plugins/write-video/skills/write-video/scripts/channels/audition.mjs';
import { verifySelection } from '../plugins/write-video/skills/write-video/scripts/selection.mjs';
import { sha256 } from '../plugins/write-video/skills/write-video/scripts/lib/paths.mjs';
import { runTool } from '../plugins/write-video/skills/write-video/scripts/lib/services.mjs';

const skill = fileURLToPath(new URL('../plugins/write-video/skills/write-video/', import.meta.url));
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'video-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const save = (file, value) => fs.writeFileSync(path.join(root, file), JSON.stringify(value));
  const source = (filter, file) => {
    const result = runTool('ffmpeg', ['-v','error','-f','lavfi','-i',filter,
      ...(filter.startsWith('color') ? ['-frames:v','1'] : []), path.join(root,file)]);
    assert.equal(result.status, 0, result.stderr.toString());
  };
  const run = (action, args = {}) => video({ action, 'project-root': root, spec: 'video.json', ...args });
  return { root, save, source, run };
}

function available(t) {
  try {
    if (['ffmpeg','ffprobe'].every(cmd => runTool(cmd, ['-version']).status === 0)) return true;
  } catch {}
  t.skip('本机缺少 ffmpeg 或 ffprobe');
  return false;
}

const params = {
  schemaVersion: 1, format: 'mp4', audio: 'tone.wav',
  pages: [{ atMs: 0, image: 'first.png' }, { atMs: 551, image: 'second.jpg' }],
  captions: [{ startMs: 5, endMs: 400, text: '看第一张图' }, { startMs: 521, endMs: 1400, text: '再看第二张' }]
};

test('独立视频安装从任意目录运行，按样本数插入明确停顿，输出 PCM24', t => {
  if (!available(t)) return;
  const { root, source, save } = fixture(t);
  const install = path.join(root, 'standalone');
  fs.cpSync(skill, install, { recursive: true });
  const cli = (...args) => spawnSync(process.execPath, [path.join(install, 'scripts/video.mjs'),
    '--project-root', root, '--spec', 'audio.json', ...args], { cwd: root, encoding: 'utf8' });
  source('sine=frequency=340:sample_rate=48000:duration=0.1', 'one.wav');
  save('audio.json', { schemaVersion: 1, format: 'wav', audio: [
    { file: 'one.wav', afterMs: 13 }, { file: 'one.wav', afterMs: 0 }] });
  const result = cli('--action','plan');
  assert.equal(result.status, 0, result.stderr);
  const { planHash, plan } = JSON.parse(result.stdout);
  assert.equal(plan.takes[1].start, 5424);
  assert.equal(plan.samples, 10224);
  assert.equal(fs.existsSync(path.join(root,'.tmp')), false);
  assert.notEqual(cli('--action','plan','--action','master').status, 0);
  const master = cli('--action','master','--plan',planHash);
  assert.equal(master.status, 0, master.stderr);
  const wav = fs.readFileSync(path.join(root, JSON.parse(master.stdout).output));
  assert.equal(wav.readUInt16LE(34), 24);
  assert.equal(wav.readUInt32LE(24), 48000);
  assert.equal(wav.readUInt32LE(40), 10224 * 3);
  assert.equal(sha256(wav.subarray(44)), plan.audioHash);
  assert.ok(wav.subarray(44 + 4800 * 3, 44 + 5424 * 3).every(v => !v));
});

test('MP4 逐帧解码、字幕回读、成片防替换，工程不覆盖也不拉取依赖', t => {
  if (!available(t)) return;
  const { root, source, save, run } = fixture(t);
  source('sine=frequency=330:duration=1.43','tone.wav');
  source('color=c=red:size=300x400','first.png');
  source('color=c=blue:size=300x400','second.jpg');
  save('video.json', params);
  const { planHash: plan, plan: prepared } = run('plan');
  assert.equal(prepared.frames, 43);
  assert.equal(prepared.pages[1].from, 17);
  assert.equal(prepared.samples, 68640);
  const { file } = run('captions', { plan });
  assert.match(fs.readFileSync(path.join(root,file),'utf8'), /00:00:00,521 --> 00:00:01,400\n再看第二张/);
  const result = run('render', { plan });
  assert.equal(result.codec, 'h264');
  assert.equal(fs.statSync(path.join(root, result.output)).mode & 0o777, 0o600);
  assert.equal(result.audio, 'aac');
  assert.equal(result.captions, 2);
  assert.equal(result.humanReview, 'pending');
  const qa = () => run('qa', { plan, 'video-hash': result.videoHash });
  assert.deepEqual(qa(), result);
  assert.throws(() => run('render', { plan }), /覆盖/);
  const check = runTool('ffmpeg', ['-v','error','-i',path.join(root,result.output),'-vf',
    'scale=9:12','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  assert.equal(check.status, 0);
  const pixel = frame => check.stdout.subarray((frame * 108 + 58) * 3, (frame * 108 + 59) * 3);
  assert.ok(pixel(16)[0] > 190 && pixel(16)[2] < 60);
  assert.ok(pixel(17)[0] < 60 && pixel(17)[2] > 190);
  const { dir } = run('init', { plan });
  const project = path.join(root, dir);
  assert.equal(fs.existsSync(path.join(project,'node_modules')), false);
  const timeline = JSON.parse(fs.readFileSync(path.join(project,'timeline.json')));
  assert.equal(timeline.planHash, plan);
  assert.equal(timeline.captions[1].text, params.captions[1].text);
  const second = { ...params, captions: [], audio: undefined, endMs: 1030 };
  save('video.json', second);
  const { planHash: next } = run('plan');
  const batch = run('batch', { plan: next });
  assert.equal(batch.dir, 'video/remotion/batches/' + next);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,batch.dir,'timeline.json'))).frames, 31);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(project,'timeline.json'))), timeline);
  assert.match(fs.readFileSync(path.join(project,'.gitignore'),'utf8'), /^batches\/$/m);
  assert.throws(() => run('batch', { plan: next }), /已有视频工程/);
  save('video.json', params);
  fs.writeFileSync(path.join(project,'index.jsx'), 'edited');
  assert.throws(() => run('batch', { plan }), /模板已修改/);
  assert.throws(() => run('init', { plan }), /已有视频工程/);
  assert.equal(fs.readFileSync(path.join(project,'index.jsx'),'utf8'), 'edited');
  fs.appendFileSync(path.join(root,result.output), 'drift');
  assert.throws(qa, /成片散列/);
  fs.appendFileSync(path.join(root,'first.png'), 'changed');
  assert.throws(qa, /原始计划/);
});

test('视频草稿只在 Git 已忽略的位置导出，不改项目设置', t => {
  if (!available(t)) return;
  const { root, source, save, run } = fixture(t);
  source('color=c=blue:size=300x400', 'first.png');
  save('video.json', { ...params, audio: undefined, endMs: 1500, pages: params.pages.slice(0, 1) });
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  const { planHash: plan } = run('plan');
  for (const action of ['captions', 'render']) assert.throws(() => run(action, { plan }), /Git/);
  assert.equal(fs.existsSync(path.join(root, '.tmp')), false);
  const ignore = path.join(root, '.gitignore');
  assert.equal(fs.existsSync(ignore), false);
  fs.writeFileSync(ignore, '/.tmp/write-skills/\n');
  const { file } = run('captions', { plan });
  assert.ok(fs.statSync(path.join(root, file)).size > 0);
  assert.equal(fs.readFileSync(ignore, 'utf8'), '/.tmp/write-skills/\n');
});

test('无声循环能解码，拒绝错序、超时字幕、链接、越界、付费操作与已有输出', t => {
  if (!available(t)) return;
  const { root, source, save, run } = fixture(t);
  source('color=c=white:size=90x120','first.png');
  source('color=c=gray:size=90x120','second.jpg');
  const loop = { schemaVersion: 1, format: 'gif', endMs: 1400, pages: params.pages };
  fs.symlinkSync('first.png', path.join(root,'alias.png'));
  for (const invalid of [
    { ...loop, audio: 'missing.wav' }, { ...loop, endMs: 12001 },
    { ...loop, pages: [...params.pages].reverse() },
    { ...loop, format: 'mp4', captions: [...params.captions].reverse() },
    { ...loop, format: 'mp4', endMs: 1300, captions: params.captions },
    ...['alias.png','../first.png','https://example.invalid/input.png','.write/private.png']
      .map(image => ({ ...loop, pages: [{ atMs: 0, image }] }))
  ]) {
    save('video.json', invalid);
    assert.throws(() => run('plan'));
  }
  assert.equal(fs.existsSync(path.join(root,'.tmp')), false);
  save('video.json', loop);
  const { planHash: plan } = run('plan');
  assert.throws(() => run('acquire', { plan }));
  const result = run('render', { plan });
  assert.equal(result.codec, 'gif');
  const probe = runTool('ffprobe', ['-v','error','-f','gif','-i','pipe:0','-show_entries',
    'packet=pts_time,duration_time','-of','json'], { input: fs.readFileSync(path.join(root, result.output)) });
  const { packets } = JSON.parse(probe.stdout);
  const expected = { frames: 14, fps: 10 };
  for (const duration of [undefined, '0.000000', 'N/A']) {
    assert.equal(gifSeconds({ duration }, packets, expected), 1.4);
  }
  packets[3].duration_time = '0.200000';
  for (const duration of [undefined, '1.400000']) {
    assert.throws(() => gifSeconds({ duration }, packets, expected), /逐帧时间/);
  }
  assert.equal(result.frames, 14);
  assert.equal(result.audio, null);
  assert.deepEqual(run('qa', { plan, 'video-hash': result.videoHash }), result);
});

test('沿用核心试听证据，离线复验原稿、评分、原件、选音锁与独立生产批准', async t => {
  if (!available(t)) return;
  const { root, source, save } = fixture(t);
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('offline'); });
  const text = '先看原稿，再听录音。';
  fs.writeFileSync(path.join(root,'script.md'), text);
  const candidates = [310, 430].map(n => {
    source('sine=frequency=' + n + ':sample_rate=48000:duration=20', n + '.wav');
    return { provider: 'human', model: 'recording', speaker: 'take' + n, settings: 'mono', file: n + '.wav' };
  });
  const input = { schemaVersion: 1, mode: 'import', id: 'audio', script: 'script.md',
    displayText: text, ttsText: text, seconds: 20, candidates, purpose: 'production' };
  const args = { 'project-root': root, spec: 'spec.json' };
  const run = (action, extra) => audition({ ...args, action, ...extra });
  save('spec.json', { ...input, speechRate: 0 });
  await assert.rejects(run('estimate'));
  save('spec.json', input);
  const { textHash } = await run('estimate');
  const { planHash: plan } = await run('plan', { 'text-hash': textHash });
  const { resultsHash } = await run('import', { plan, 'text-hash': textHash });
  const rows = ['A','B'].flatMap(label => ['phone-speaker','headphones'].map(device =>
    ({ label, device, scores: [4,5,5,4,4], criticalTermErrors: 0, negativeFlags: [] })));
  save('review.json', { resultsHash, rows });
  const { file, lockHash } = await run('select', { plan, winner: 'A', 'rights-confirmed': true, review: 'review.json' });
  const verify = extra => verifySelection({ ...args, plan, 'reviewed-lock': lockHash, ...extra });
  const initial = await verify();
  assert.equal(initial.production, 'pending');
  assert.equal(initial.providerCallAuthorized, false);
  await assert.rejects(verify({ 'reviewed-lock': '0'.repeat(64) }), /评分锁/);
  const record = { schemaVersion: 1, scope: 'production', selection: initial.selection,
    voiceApproved: true, provenanceChecked: true, productionRightsConfirmed: true };
  const withApproval = record => {
    save('approval.json', record);
    return verify({ approval: 'approval.json', 'approval-hash': sha256(JSON.stringify(record)) });
  };
  await assert.rejects(withApproval({ ...record, productionRightsConfirmed: false }), /使用权/);
  const verified = await withApproval(record);
  assert.equal(verified.production, 'verified-record');
  assert.equal(verified.providerCallAuthorized, false);
  const privateName = '.write/publishing/video-approvals/production.json';
  const privateFile = path.join(root,privateName);
  fs.mkdirSync(path.dirname(privateFile), { recursive: true, mode: 0o700 });
  fs.writeFileSync(privateFile, JSON.stringify(record), { mode: 0o600 });
  const proof = { approval: privateName, 'approval-hash': verified.approvalHash };
  assert.equal((await verify(proof)).production, 'verified-record');
  fs.mkdirSync(path.join(root, 'directory.json'));
  await assert.rejects(verify({ ...proof, approval: 'directory.json' }), /普通文件/);
  fs.chmodSync(privateFile, 0o644);
  await assert.rejects(verify(proof), /私有权限/);
  fs.chmodSync(privateFile, 0o600);
  const moved = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'migrated-video-')));
  t.after(() => fs.rmSync(moved, { recursive: true, force: true }));
  fs.cpSync(root, moved, { recursive: true });
  const migrated = await verify({ 'project-root': moved });
  assert.equal(migrated.production, 'pending');
  assert.equal(migrated.selection.scriptHash, initial.selection.scriptHash);
  assert.notEqual(migrated.selection.projectHash, initial.selection.projectHash);
  await assert.rejects(verify({ ...proof, 'project-root': moved }), /选音对象/);
  const script = path.join(root,'script.md');
  fs.appendFileSync(script, 'changed');
  await assert.rejects(verify(), /原稿/);
  fs.writeFileSync(script, text);
  const dir = path.join(root, path.dirname(file));
  const original = fs.readFileSync(path.join(root,file));
  const changed = JSON.parse(original);
  changed.review.rows[0].scores[1] = 1;
  save(file, changed);
  await assert.rejects(verify(), /盲听/);
  fs.writeFileSync(path.join(root,file), original);
  fs.unlinkSync(path.join(dir, 'raw/B.wav'));
  await assert.rejects(verify());
  assert.equal(fetch.mock.callCount(), 0);
});

test('the standalone video unit cannot purchase, import or select auditions', async () => {
  for (const action of ['estimate','plan','acquire','import','select']) {
    await assert.rejects(videoAudition({ action, 'authorize-payment': true }), /视频扩展只支持离线复验选音/);
  }
});

test('项目和字幕导出失败不留残片，已有文件和链接均不得覆盖', t => {
  if (!available(t)) return;
  const { root, source, save, run } = fixture(t);
  source('color=c=red:size=60x80', 'first.png');
  save('video.json', { ...params, audio: undefined, endMs: 1500, pages: params.pages.slice(0, 1) });
  const { planHash: plan, output } = run('plan');
  const write = fs.writeFileSync;
  let n = 0;
  const fault = t.mock.method(fs, 'writeFileSync', (file, data, ...args) => {
    if (++n === 3) {
      write(file, data.slice(0, 1), ...args);
      throw new Error('interrupted');
    }
    return write(file, data, ...args);
  });
  assert.throws(() => run('init', { plan }), /interrupted/);
  fault.mock.restore();
  assert.deepEqual(fs.readdirSync(path.join(root, 'video')), []);
  const dir = path.join(root, path.dirname(output));
  const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('rename failed'); });
  assert.throws(() => run('captions', { plan }), /rename failed/);
  rename.mock.restore();
  assert.deepEqual(fs.readdirSync(dir), []);
  const name = path.join(dir, 'captions.srt');
  fs.symlinkSync(path.join(root,'video.json'), name);
  assert.throws(() => run('captions', { plan }), /链接/);
  fs.unlinkSync(name);
  run('captions', { plan });
  assert.equal(fs.statSync(name).mode & 0o777, 0o600);
  assert.throws(() => run('captions', { plan }), { code: 'EEXIST' });
  assert.deepEqual(fs.readdirSync(dir), ['captions.srt']);
});

test('AAC 不整除视频帧和音频帧的主轨按真实采样数验收', t => {
  if (!available(t)) return;
  const { root, source, save, run } = fixture(t);
  source('color=c=blue:size=60x80', 'first.png');
  for (const samples of [3201,4097,48001]) {
    const audio = samples + '.wav';
    source('sine=frequency=430:sample_rate=48000,atrim=end_sample=' + samples, audio);
    save('video.json', { schemaVersion: 1, format: 'mp4', audio, pages: params.pages.slice(0,1) });
    const { planHash: plan, plan: timeline } = run('plan');
    assert.equal(timeline.samples, samples);
    const rendered = run('render', { plan });
    assert.equal(rendered.audio, 'aac');
    assert.equal(rendered.frames, Math.ceil(samples / 1600));
  }
});

test('总帧数和总时长相同的 MP4 仍须逐帧对齐，音轨须从零开始', t => {
  if (!available(t)) return;
  const { root, source, save, run } = fixture(t);
  source('color=c=red:size=60x80','first.png');
  source('sine=frequency=320:sample_rate=48000:duration=1','tone.wav');
  save('video.json', { schemaVersion: 1, format: 'mp4', audio: 'tone.wav', pages: params.pages.slice(0,1) });
  const { planHash: plan } = run('plan');
  const result = run('render', { plan });
  const target = path.join(root, result.output), original = path.join(root, 'original.mp4');
  fs.renameSync(target, original);
  // Shift one interior presentation timestamp by 1/120 s. Stream durations,
  // frame count, average frame rate and both endpoints remain the same.
  for (const [args, reason] of [
    [['-map','0:v','-map','0:a','-bsf:v','setts=pts=PTS+if(eq(PTS\\,round(0.1/TB))\\,round(1/(120*TB))\\,0)'], /逐帧时间/],
    [['-itsoffset','0.12','-i',original,'-map','0:v','-map','1:a'], /音轨起点/]
  ]) {
    const changed = runTool('ffmpeg', ['-v','error','-y','-i',original,...args,'-c','copy',target]);
    assert.equal(changed.status, 0, changed.stderr.toString());
    const hash = sha256(fs.readFileSync(target));
    assert.throws(() => run('qa', { plan, 'video-hash': hash }), reason);
    assert.equal(sha256(fs.readFileSync(target)), hash);
  }
  save('video.json', { schemaVersion: 1, format: 'mp4', endMs: 100, pages: params.pages.slice(0,1) });
  const silent = run('render', { plan: run('plan').planHash });
  assert.equal(silent.audio, null);
  assert.equal(silent.frames, 3);
  assert.equal(silent.humanReview, 'pending');
});

test('长音轨先移除临时文件名，部分写入可接续，无法继续时关闭文件', t => {
  if (!available(t)) return;
  const input = Buffer.alloc(20 * 48000 * 3);
  for (let i = 0; i < input.length; i++) input[i] = i % 251;
  const convert = () => runTool('ffmpeg', ['-v','error','-xerror','-protocol_whitelist','pipe',
    '-f','s24le','-ar','48000','-ac','1','-i','pipe:0','-f','s24le','pipe:1'], {
    input, maxBuffer: input.length + 1024, timeout: 5000
  });
  const write = fs.writeSync;
  let descriptor, stalled = false;
  t.mock.method(fs, 'writeSync', (fd, bytes, ...args) => {
    if (bytes === input) {
      descriptor = fd;
      const stat = fs.fstatSync(fd);
      assert.equal(stat.nlink, 0);
      assert.equal(stat.mode & 0o077, 0);
      if (stalled) return 0;
      args[1] = Math.min(65536, args[1]);
    }
    return write(fd, bytes, ...args);
  });
  const result = convert();
  assert.equal(result.status, 0);
  assert.ok(result.stdout.equals(input));
  assert.throws(() => fs.fstatSync(descriptor), { code: 'EBADF' });
  descriptor = undefined;
  stalled = true;
  assert.throws(convert, /临时/);
  assert.throws(() => fs.fstatSync(descriptor), { code: 'EBADF' });
});
