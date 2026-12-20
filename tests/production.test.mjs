import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { audition } from '../plugins/write-skills/skills/write/scripts/channels/audition.mjs';
import { decode, preflight } from '../plugins/write-video/skills/write-video/scripts/channels/audio.mjs';
import { production } from '../plugins/write-video/skills/write-video/scripts/production.mjs';
import { verifySelection } from '../plugins/write-video/skills/write-video/scripts/selection.mjs';
import { video } from '../plugins/write-video/skills/write-video/scripts/video.mjs';
import { runTool } from '../plugins/write-video/skills/write-video/scripts/lib/services.mjs';
import { json, sha256 } from '../plugins/write-video/skills/write-video/scripts/lib/paths.mjs';

function tone(frequency, duration = 1) {
  const out = runTool('ffmpeg', ['-v','error','-f','lavfi','-i',
    'sine=frequency=' + frequency + ':sample_rate=48000:duration=' + duration, '-f','mp3','pipe:1']);
  assert.equal(out.status, 0);
  return out.stdout;
}
function reply(audio, text_words) {
  return new Response([{ code: 0, data: audio.toString('base64') },
    { code: 20000000, usage: { text_words } }].map(x => JSON.stringify(x)).join('\n'));
}

async function fixture(t, { git = false, repeat = false, speechRate } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'production-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error(); });
  const save = (name, data) => fs.writeFileSync(root + '/' + name,
    typeof data === 'string' || Buffer.isBuffer(data) ? data : json(data), { mode: 0o600 });
  if (git) {
    assert.equal(runTool('git', ['init', '-q'], { cwd: root }).status, 0);
    save('.gitignore', '/.write/.env\n/.write/publishing/\n/.tmp/write-skills/\n');
  }
  const key = randomUUID();
  fs.mkdirSync(root + '/.write', { mode: 0o700 });
  save('.write/.env', 'DOUBAO_TTS_API_KEY=' + key);
  const segments = [
    { id: 'start', displayText: '打开 PDF。', ttsText: '打开 P D F。', afterMs: 123 },
    { id: 'end', displayText: '选择打印。', ttsText: '选择打印。', afterMs: 0 }
  ];
  if (repeat) segments[1] = { ...segments[0], id: 'again', afterMs: 0 };
  const source = segments.map(row => row.displayText).join('\n') + '\n';
  save('source.txt', source);
  save('audition.json', { schemaVersion: 1, id: 'compare', mode: 'doubao', script: 'source.txt',
    ...(speechRate === undefined ? {} : { speechRate, purpose: 'production' }),
    displayText: segments[0].displayText, ttsText: segments[0].ttsText, candidates: ['one','two'],
    seconds: 20, fenPerTenThousand: 200 });
  const run = (action, args = {}) => audition({ 'project-root': root, action, spec: 'audition.json', ...args });
  const { textHash } = await run('estimate');
  const { planHash: plan } = await run('plan', { 'text-hash': textHash });
  const voices = [tone(350, 20), tone(450, 20)];
  let n = 0;
  fetch.mock.mockImplementation(() => reply(voices[n++], 5));
  const { resultsHash } = await run('acquire', { 'text-hash': textHash, plan, calls: '2',
    'budget-fen': '5', 'authorize-payment': true });
  const rows = ['A','B'].flatMap(label => ['phone-speaker','headphones'].map(device =>
    ({ label, device, scores: [4,5,5,4,4], criticalTermErrors: 0, negativeFlags: [] })));
  save('review.json', { resultsHash, rows });
  const { lockHash } = await run('select', { plan, winner: 'B', review: 'review.json', 'rights-confirmed': true });
  const { selection, origin } = await verifySelection({ 'project-root': root, spec: 'audition.json',
    plan, 'reviewed-lock': lockHash });
  const approval = '.write/publishing/video-approvals/voice.json';
  fs.mkdirSync(path.dirname(root + '/' + approval), { mode: 0o700 });
  const record = { schemaVersion: 1, scope: 'production', selection, productionRightsConfirmed: true,
    voiceApproved: true, provenanceChecked: true };
  save(approval, record);
  const spec = { schemaVersion: 1, id: 'whole', writeSelection: selection.writeSelection,
    approval, approvalHash: sha256(json(record)), segments, budgetFen: 4, fenPerTenThousand: 200,
    outputDir: 'drafts/film/audio' };
  save('production.json', spec);
  fetch.mock.resetCalls();
  fetch.mock.mockImplementation(() => { throw new Error(); });
  const call = (action, args = {}) => production({ 'project-root': root, action, spec: 'production.json', ...args });
  async function authorize() {
    const summary = await call('estimate');
    const binding = { 'text-hash': summary.textHash };
    const { planHash } = await call('plan', binding);
    const args = { ...binding, plan: planHash, calls: '2', 'budget-fen': '4', 'authorize-payment': true };
    return { summary, args, dir: '.write/publishing/production/' + planHash + '/' };
  }
  const selected = voices.find(bytes => sha256(bytes) === selection.rawHash);
  const other = voices.find(bytes => bytes !== selected);
  return { root, call, authorize, fetch, source, spec, origin, save, key, selected, other };
}

function offline(title, fn, options) {
  test(title, async t => {
    try { preflight(); } catch { return t.skip('本机缺少 ffmpeg 或 ffprobe'); }
    await fn(t, await fixture(t, options));
  });
}

offline('完整生产先独占，再按锁定读法、参数逐段请求。删去配置仍能离线验证和混音', async (t, f) => {
  const { root, call, fetch, spec, save, key, origin } = f;
  const { args, dir, summary } = await f.authorize();
  assert.equal(summary.estimatedFen, 2);
  assert.deepEqual(summary.inventory.map(r => r.ttsHash), spec.segments.map(r => sha256(r.ttsText)));
  const sent = [];
  fetch.mock.mockImplementation((url, init) => {
    assert.equal(url, 'https://openspeech.bytedance.com/api/v3/tts/unidirectional');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers['X-Api-Resource-Id'], origin.model);
    assert.ok(init.headers['X-Api-Key'] === key);
    const { req_params } = JSON.parse(init.body);
    sent.push(req_params);
    return reply(tone(500 + sent.length * 100), req_params.text.length);
  });
  const attempts = await Promise.allSettled([call('acquire', args), call('acquire', args)]);
  assert.equal(attempts.filter(row => row.status === 'rejected').length, 1);
  const result = attempts.find(row => row.status === 'fulfilled').value;
  const defaults = { format: 'mp3', sample_rate: 48000, speech_rate: 0, loudness_rate: 0 };
  assert.deepEqual(sent, spec.segments.map(row => ({ text: row.ttsText, speaker: origin.speaker, audio_params: defaults })));
  const evidence = fs.readdirSync(root + '/' + dir).filter(n => n.endsWith('.json'))
    .map(n => fs.readFileSync(root + '/' + dir + n, 'utf8')).join('');
  assert.ok(!evidence.includes(key) && !evidence.includes(spec.segments[0].ttsText));
  fs.unlinkSync(root + '/.write/.env');
  const audit = { plan: args.plan, 'results-hash': result.resultsHash };
  const opens = t.mock.method(fs, 'openSync');
  assert.deepEqual(await call('verify', audit), result);
  assert.ok(!opens.mock.calls.some(c => c.arguments[0] === root + '/.write/.env'));
  const options = { 'project-root': root, spec: result.spec };
  const { planHash, plan } = video({ ...options, action: 'plan' });
  assert.equal(plan.samples, result.samples);
  assert.equal(plan.specHash, result.specHash);
  assert.equal(plan.takes[0].afterMs, 123);
  assert.equal(video({ ...options, action: 'master', plan: planHash }).samples, result.samples);
  await assert.rejects(call('verify', { ...audit, 'results-hash': '0'.repeat(64) }));
  for (const name of [dir + '1.mp3', dir + '1.json', dir + 'results.json', result.spec, plan.takes[0].file]) {
    const original = fs.readFileSync(root + '/' + name);
    save(name, 'changed');
    await assert.rejects(call('verify', audit));
    save(name, original);
  }
  assert.equal(fetch.mock.callCount(), 2);
});

offline('录制只沿用选中的实际语速和发音，逐段发送并支持离线复验', async (t, f) => {
  const { root, call, save, fetch, spec } = f;
  const { args, summary } = await f.authorize();
  assert.equal(summary.origin.settings.speech_rate, -7);
  save('production.json', { ...spec, speechRate: 5 });
  await assert.rejects(call('estimate'));
  save('production.json', { ...spec, segments: [{ ...spec.segments[0], ttsText: '换了读法。' }, spec.segments[1]] });
  await assert.rejects(call('estimate'), /读法/);
  save('production.json', spec);
  const original = JSON.parse(fs.readFileSync(root + '/audition.json'));
  save('audition.json', { ...original, speechRate: 0 });
  await assert.rejects(call('acquire', args));
  assert.equal(fetch.mock.callCount(), 0);
  save('audition.json', original);
  const sent = [];
  fetch.mock.mockImplementation((url, init) => {
    const { req_params: params } = JSON.parse(init.body);
    sent.push(params.audio_params);
    return reply(tone(650 + sent.length * 50), params.text.length);
  });
  const result = await call('acquire', args);
  assert.deepEqual(sent, spec.segments.map(() =>
    ({ format: 'mp3', sample_rate: 48000, speech_rate: -7, loudness_rate: 0 })));
  fs.unlinkSync(root + '/.write/.env');
  assert.deepEqual(await call('verify', { plan: args.plan, 'results-hash': result.resultsHash }), result);
  assert.equal(fetch.mock.callCount(), 2);
}, { speechRate: -7 });

offline('音色批准不放行生产，拒绝凭据、授权、规格、原稿或权属漂移和私密读法', async (t, f) => {
  const { root, call, save, fetch, spec } = f;
  const { args } = await f.authorize();
  const opens = t.mock.method(fs, 'openSync');
  for (const patch of [{ 'authorize-payment': false }, { 'text-hash': 'stale' }, { calls: '1' },
    { 'budget-fen': '5' }, { 'budget-fen': '1' }]) await assert.rejects(call('acquire', { ...args, ...patch }));
  await call('estimate');
  for (const patch of [{ segments: spec.segments.slice(0,1) }, { outputDir: '../outside' },
    { approvalHash: '0'.repeat(64) }, { speaker: 'override' },
    { segments: [{ ...spec.segments[0], ttsText: '未比选的发音。' }, spec.segments[1]] },
    { segments: spec.segments.map(row => ({ ...row, ttsText: 'token=synthetic' })) }]) {
    save('production.json', { ...spec, ...patch });
    await assert.rejects(call('estimate'));
  }
  save('production.json', { ...spec, budgetFen: 1 });
  const { textHash } = await call('estimate');
  await assert.rejects(call('plan', { 'text-hash': textHash }), /预算/);
  save('production.json', json(spec) + '\n');
  await assert.rejects(call('acquire', args));
  save('production.json', spec);
  save('source.txt', f.source + 'changed');
  await assert.rejects(call('acquire', args));
  save('source.txt', f.source);
  assert.ok(!opens.mock.calls.some(c => c.arguments[0] === root + '/.write/.env'));
  fs.mkdirSync(root + '/drafts');
  fs.symlinkSync(root + '/.write', root + '/drafts/film');
  await assert.rejects(call('acquire', args), /链接/);
  fs.unlinkSync(root + '/drafts/film');
  assert.equal(runTool('git', ['init', '-q'], { cwd: root }).status, 0);
  save('.gitignore', '/.write/\n');
  await assert.rejects(call('acquire', args), /Git/);
  save('.gitignore', '/.write/\n/drafts/film/audio/\n');
  save('.write/.env', 'DOUBAO_TTS_API_KEY=' + randomUUID());
  await assert.rejects(call('acquire', args), /配置/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.ok(!fs.existsSync(root + '/.write/publishing/production'));
});

offline('断流只留脱敏首错与原始结果，不能补发、恢复领取或换号续跑', async (t, f) => {
  const { root, call, fetch, key } = f;
  const { args, dir } = await f.authorize();
  let count = 0;
  fetch.mock.mockImplementation(() => {
    if (++count === 1) return reply(tone(600), 5);
    throw new Error(key);
  });
  await assert.rejects(call('acquire', args), /不明/);
  const failure = fs.readFileSync(root + '/' + dir + 'failure.json', 'utf8');
  assert.equal(JSON.parse(failure).stage, 'request-uncertain');
  assert.ok(!failure.includes(key));
  assert.ok(fs.existsSync(root + '/' + dir + '1.mp3'));
  assert.ok(!fs.existsSync(root + '/' + dir + 'results.json'));
  await assert.rejects(call('acquire', args), /领取/);
  assert.equal(fs.readFileSync(root + '/' + dir + 'failure.json', 'utf8'), failure);
  assert.equal(fetch.mock.callCount(), 2);
});

offline('非入选音色试听、用量未知或超限、服务配置变化均停止下一次请求并保留首段', async (t, f) => {
  const { root, save, call, fetch, spec, other } = f;
  for (const mode of ['duplicate','missing','over','configuration','script']) {
    save('production.json', { ...spec, id: mode });
    const { args, dir } = await f.authorize();
    fetch.mock.resetCalls();
    fetch.mock.mockImplementation(() => {
      if (mode === 'configuration') save('.write/.env', 'DOUBAO_TTS_API_KEY=' + randomUUID());
      if (mode === 'script') save('source.txt', 'drift');
      return reply(mode === 'duplicate' ? other : tone(600),
        mode === 'missing' ? undefined : mode === 'over' ? 500 : 3);
    });
    await assert.rejects(call('acquire', args));
    assert.equal(fetch.mock.callCount(), 1);
    for (const name of ['1.mp3','1.json','failure.json']) assert.ok(fs.existsSync(root + '/' + dir + name));
    assert.ok(!fs.existsSync(root + '/' + dir + 'results.json'));
  }
});

offline('逐段付费前复核已完成段与全片停顿，不为必然超时或证据缺损的批次继续请求', async (t, f) => {
  const { root, call, fetch, spec, save } = f;
  const first = tone(600);
  const second = tone(700);
  for (const mode of ['pause', 'exact', 'missing', 'changed', 'raw', 'wav', 'approval', 'lock']) {
    await t.test(mode, async () => {
      const segments = structuredClone(spec.segments);
      if (mode === 'pause') segments[1].afterMs = 599500;
      if (mode === 'exact') {
        const firstMs = decode(first, 'mp3', true).wav.readUInt32LE(40) / 3 / 48;
        segments[1].afterMs = 600000 - firstMs - segments[0].afterMs;
      }
      const input = mode === 'approval' ? spec.approval :
        '.write/publishing/auditions/' + spec.writeSelection.planHash + '/voice.lock.json';
      const original = fs.readFileSync(root + '/' + input);
      save('production.json', { ...spec, id: mode, segments });
      const { args, dir } = await f.authorize();
      fetch.mock.resetCalls();
      let calls = 0;
      fetch.mock.mockImplementation(() => reply(++calls === 1 ? first : second, 3));
      const wav = spec.outputDir + '/' + args.plan + '/1.wav';
      const read = fs.readFileSync;
      let completed = false;
      const observer = t.mock.method(fs, 'readFileSync', (name, ...rest) => {
        const bytes = read(name, ...rest);
        if (!completed && name === root + '/' + wav) {
          completed = true;
          if (mode === 'missing') fs.unlinkSync(root + '/' + dir + '1.json');
          if (mode === 'changed') fs.appendFileSync(root + '/' + dir + '1.json', ' ');
          if (mode === 'raw') save(dir + '1.mp3', second);
          if (mode === 'wav') save(wav, 'changed');
          if (mode === 'lock' || mode === 'approval') save(input, 'changed');
        }
        return bytes;
      });
      try { await assert.rejects(call('acquire', args)); }
      finally {
        observer.mock.restore();
        if (mode === 'lock' || mode === 'approval') save(input, original);
      }
      assert.ok(completed);
      assert.equal(fetch.mock.callCount(), 1);
      assert.ok(fs.existsSync(root + '/' + dir + 'failure.json'));
      assert.ok(!fs.existsSync(root + '/' + dir + 'results.json'));
    });
  }
});

offline('Git 新项目用完整原稿的 20 秒试听节选，逐段独立录制超过 30.5 秒并交接私有主轨', async (t, f) => {
  const { root, call, save, fetch, spec, source, selected } = f;
  const sample = decode(selected, 'mp3', true);
  assert.ok(sample.seconds >= 19.5 && sample.seconds < 20.5);
  const estimate = await call('estimate');
  await assert.rejects(call('plan', { 'text-hash': estimate.textHash }), /outputDir.*Git/);
  const base = '.write/publishing/production-audio';
  for (const outputDir of ['.write/publishing', base + '/other', '.hidden', 'audio/.private']) {
    save('production.json', { ...spec, outputDir });
    await assert.rejects(call('estimate'));
  }
  save('production.json', { ...spec, outputDir: base });
  assert.equal((await call('estimate')).outputDir, base);
  save('production.json', { ...spec, outputDir: undefined });
  const { args, summary, dir } = await f.authorize();
  assert.equal(summary.outputDir, base);
  assert.equal(summary.selection.scriptHash, sha256(source));
  assert.notEqual(summary.selection.scriptHash, sha256(spec.segments[0].displayText));
  const ids = [];
  fetch.mock.mockImplementation((url, init) => {
    const { text } = JSON.parse(init.body).req_params;
    ids.push(init.headers['X-Api-Request-Id']);
    return reply(ids.length === 1 ? selected : tone(500, 12), text.length);
  });
  const result = await call('acquire', args);
  assert.ok(result.samples > 30.5 * 48000);
  assert.equal(new Set(ids).size, 2);
  assert.equal(result.spec, base + '/' + args.plan + '/audio.json');
  const read = name => fs.readFileSync(path.join(root, name));
  assert.deepEqual(JSON.parse(read(dir + 'results.json')).records.map(r => r.requestId), ids);
  const auditionDir = '.write/publishing/auditions/' + spec.writeSelection.planHash + '/';
  assert.ok(JSON.parse(read(auditionDir + 'results.json')).records.every(r => !ids.includes(r.requestId)));
  assert.deepEqual(await call('verify', { plan: args.plan, 'results-hash': result.resultsHash }), result);
  const run = (action, extra = {}) => video({ 'project-root': root, spec: result.spec, action, ...extra });
  const { plan, planHash } = run('plan');
  assert.equal(plan.samples, result.samples);
  assert.equal(run('master', { plan: planHash }).samples, result.samples);
  const audio = JSON.parse(read(result.spec)).audio;
  const image = runTool('ffmpeg', ['-v','error','-f','lavfi','-i','color=c=gray:size=90x120',
    '-frames:v','1',path.join(root, 'first.png')]);
  assert.equal(image.status, 0);
  save('movie.json', { schemaVersion: 1, format: 'mp4', audio, pages: [{ atMs: 0, image: 'first.png' }],
    captions: [{ text: '打开 PDF。', startMs: 0, endMs: 1500 }] });
  const movie = run('plan', { spec: 'movie.json' });
  assert.equal(movie.plan.audioHash, plan.audioHash);
  const opts = { spec: 'movie.json', plan: movie.planHash };
  assert.ok(read(run('captions', opts).file).toString().includes('打开 PDF。'));
  const rendered = run('render', opts);
  assert.deepEqual(run('qa', { ...opts, 'video-hash': rendered.videoHash }), rendered);
  assert.equal(fetch.mock.callCount(), 2);
  for (const name of [result.spec, audio[0].file, dir + 'results.json']) {
    assert.equal(fs.statSync(path.join(root, name)).mode & 0o777, 0o600);
    fs.chmodSync(path.join(root, name), 0o644);
    assert.throws(() => run('plan'));
    fs.chmodSync(path.join(root, name), 0o600);
  }
  fs.appendFileSync(path.join(root, result.spec), ' ');
  assert.throws(() => run('plan'), /散列/);
  assert.throws(() => run('plan', { spec: dir + 'results.json' }));
}, { git: true });

offline('相同声线同读法可返回相同字节，仍须两次独立请求及回执', async (t, f) => {
  const { args } = await f.authorize();
  const toneBytes = tone(500);
  f.fetch.mock.mockImplementation(() => reply(toneBytes, 4));
  const result = await f.call('acquire', args);
  assert.equal(f.fetch.mock.callCount(), 2);
  assert.deepEqual(await f.call('verify', { plan: args.plan, 'results-hash': result.resultsHash }), result);
}, { repeat: true });

offline('读法不同却返回相同的入选试听或前段音频时中止', async (t, f) => {
  for (const kind of ['selected','previous']) {
    f.save('production.json', { ...f.spec, id: kind });
    const { args, dir } = await f.authorize();
    f.fetch.mock.resetCalls();
    const bytes = tone(600);
    let i = 0;
    f.fetch.mock.mockImplementation(() => reply(++i === 2 && kind === 'selected' ? f.selected : bytes, 3));
    await assert.rejects(f.call('acquire', args), /重复/);
    assert.equal(f.fetch.mock.callCount(), 2);
    assert.ok(!fs.existsSync(f.root + '/' + dir + 'results.json'));
  }
});

offline('跨项目复制私有清单与成品音轨，缺少领取或附带原领取均不可混音', async (t, f) => {
  f.save('production.json', { ...f.spec, outputDir: undefined });
  const { args, dir } = await f.authorize();
  let n = 0;
  f.fetch.mock.mockImplementation(() => reply(tone(500 + ++n * 100), 3));
  const { spec } = await f.call('acquire', args);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'unrelated-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const copy = name => fs.cpSync(path.join(f.root, name), path.join(root, name), { recursive: true });
  copy(path.dirname(spec));
  copy(dir + 'results.json');
  const plan = () => video({ 'project-root': root, action: 'plan', spec });
  await t.test('无领取', () => assert.throws(plan));
  copy(dir + 'claim.json');
  await t.test('其他项目的领取', () => assert.throws(plan));
  const claimFile = path.join(root, dir, 'claim.json');
  const resultsFile = path.join(root, dir, 'results.json');
  const claim = JSON.parse(fs.readFileSync(claimFile));
  const results = JSON.parse(fs.readFileSync(resultsFile));
  claim.plan.selection.projectHash = sha256(root);
  fs.writeFileSync(claimFile, json(claim));
  results.claimHash = sha256(json(claim));
  fs.writeFileSync(resultsFile, json(results));
  await t.test('只改项目和领取散列', () => assert.throws(plan));
  fs.appendFileSync(path.join(f.root, dir, 'claim.json'), ' ');
  await t.test('原项目的领取字节已变', () => assert.throws(() => video({ 'project-root': f.root, action: 'plan', spec })));
});

offline('最后一次请求发出后配置变化不妨碍本地合成和核验，合成不再读账号', async (t, f) => {
  const { args } = await f.authorize();
  const open = t.mock.method(fs, 'openSync');
  let n = 0;
  f.fetch.mock.mockImplementation(() => {
    if (++n === 2) {
      fs.appendFileSync(path.join(f.root, '.write/.env'), '\nWECHAT_ACCOUNT=another\n');
      open.mock.resetCalls();
    }
    return reply(tone(500 + n * 100), 3);
  });
  const result = await f.call('acquire', args);
  assert.deepEqual(await f.call('verify', { plan: args.plan, 'results-hash': result.resultsHash }), result);
  assert.ok(!open.mock.calls.some(c => c.arguments[0] === path.join(f.root, '.write/.env')));
  assert.equal(f.fetch.mock.callCount(), 2);
});

offline('本地合成核对最初回执字节，失败不归因于已成功的服务请求', async (t, f) => {
  const { args, dir } = await f.authorize();
  let n = 0;
  f.fetch.mock.mockImplementation(() => {
    if (++n === 2) {
      const first = dir + '1.json';
      const receipt = JSON.parse(fs.readFileSync(path.join(f.root, first)));
      f.save(first, { ...receipt, usage: receipt.usage + 1 });
    }
    return reply(tone(500 + n * 100), 3);
  });
  await assert.rejects(f.call('acquire', args));
  const failure = JSON.parse(fs.readFileSync(path.join(f.root, dir, 'failure.json')));
  assert.equal(failure.stage, 'assembly');
  assert.equal(failure.requestId, null);
  assert.ok(!fs.existsSync(path.join(f.root, dir, 'results.json')));
  assert.equal(f.fetch.mock.callCount(), 2);
});

offline('已完成段被 Git 强制跟踪时不再发第二次请求', async (t, f) => {
  f.save('production.json', { ...f.spec, outputDir: undefined });
  const { args, dir, summary } = await f.authorize();
  const first = summary.outputDir + '/' + args.plan + '/1.wav';
  const read = fs.readFileSync;
  let added;
  const observer = t.mock.method(fs, 'readFileSync', (name, ...rest) => {
    const bytes = read(name, ...rest);
    if (!added && name === path.join(f.root, first)) {
      added = runTool('git', ['add', '--force', '--', first], { cwd: f.root });
    }
    return bytes;
  });
  let n = 0;
  f.fetch.mock.mockImplementation(() => reply(tone(500 + ++n * 100), 3));
  try { await assert.rejects(f.call('acquire', args), /Git/); }
  finally { observer.mock.restore(); }
  assert.equal(added.status, 0);
  assert.equal(f.fetch.mock.callCount(), 1);
  assert.ok(!fs.existsSync(path.join(f.root, dir, 'results.json')));
}, { git: true });
