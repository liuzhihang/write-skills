import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { audition } from '../plugins/write-skills/skills/write/scripts/channels/audition.mjs';
import { preflight, decode } from '../plugins/write-skills/skills/write/scripts/channels/audio.mjs';
import { runTool } from '../plugins/write-skills/skills/write/scripts/lib/services.mjs';
import { json, sha256 } from '../plugins/write-skills/skills/write/scripts/lib/paths.mjs';

function fixture(t) {
  const home = fs.realpathSync(fs.mkdtempSync(os.tmpdir() + '/voices-'));
  const root = home + '/story';
  const oldHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    if (oldHome === undefined) delete process.env.HOME;
    else process.env.HOME = oldHome;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error(); });
  fs.mkdirSync(root, { mode: 0o700 });
  const save = (file, data) => fs.writeFileSync(root + '/' + file,
    typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data), { mode: 0o600 });
  const displayText = '你上次打开备份是什么时候？把照片存进硬盘以后，我一直觉得很安全。最近换了电脑，才发现自己连恢复按钮在哪儿都不知道。现在每个月，我会从备份里挑一张照片，试着把它找回来。';
  const spec = { schemaVersion: 1, mode: 'doubao', id: randomUUID(), script: 'script.md', displayText,
    ttsText: displayText, seconds: 23, candidates: ['one','two'], fenPerTenThousand: 300 };
  save('script.md', '# 开场\n' + displayText);
  save('voices.json', spec);
  const run = (action, rest = {}) => audition({ action, 'project-root': root, spec: 'voices.json', ...rest });
  const key = randomUUID();
  const setup = async () => {
    fs.mkdirSync(root + '/.write', { recursive: true, mode: 0o700 });
    save('.write/.env', 'DOUBAO_TTS_API_KEY=' + key);
    const { textHash } = await run('estimate');
    const { planHash, estimatedFen } = await run('plan', { 'text-hash': textHash });
    return { plan: planHash, 'authorize-payment': true, 'text-hash': textHash, calls: '2', 'budget-fen': String(estimatedFen) };
  };
  return { run, fetch, root, save, spec, setup, key };
}

test('试听输入与转义后的私密赋值不能出现在估算、领取记录或发给服务的文本中', async t => {
  const {run,root,spec,save,fetch} = fixture(t);
  for (const key of ['token','refresh_token','access_key_id','tts_API_KEY','password','accessKeySecret','ossAccessKeySecret','dbPassword','cloudApiKey','sessionToken']) {
    const value = '合成占位';
    const raw = JSON.stringify({...spec,ttsText:spec.ttsText+'\n'+key+'='+value});
    save('voices.json',raw.replace('=', '\\u003d'));
    for (const step of ['estimate','plan','acquire']) {
      await assert.rejects(run(step),e=>!e.message.includes(value));
    }
  }
  assert.equal(fetch.mock.callCount(),0);
  assert.equal(fs.existsSync(root+'/.write'),false);
});

function audioAvailable(t) {
  try { preflight(); return true; }
  catch { t.skip('本机缺少 ffmpeg 或 ffprobe'); return false; }
}
function tone(frequency, seconds = 22) {
  const out = runTool('ffmpeg', ['-v','error','-f','lavfi','-i',
    'sine=frequency=' + frequency + ':sample_rate=48000:duration=' + seconds,'-f','mp3','pipe:1']);
  assert.equal(out.status, 0);
  return out.stdout;
}
function simulated(audio, usage) {
  const rows = [{ code: 0, data: audio.toString('base64') }, { code: 20000000, usage: { text_words: usage } }];
  return new Response(rows.map(r => JSON.stringify(r)).join('\n'));
}

test('估算离线且不创建项目配置，口播和试听改动须重新确认', async t => {
  const { run, root, save, spec, fetch } = fixture(t);
  const info = await run('estimate');
  assert.ok(info.estimatedFen > 0);
  assert.equal(info.calls, 2);
  assert.deepEqual(fs.readdirSync(root).sort(), ['script.md','voices.json']);
  const open = t.mock.method(fs, 'openSync');
  const read = t.mock.method(fs, 'readFileSync');
  fs.mkdirSync(root + '/.write', { mode: 0o700 });
  save('.write/.env', 'DOUBAO_TTS_API_KEY=' + randomUUID());
  open.mock.resetCalls();
  await run('estimate');
  await assert.rejects(run('import', { 'text-hash': info.textHash }), /本地导入/);
  await assert.rejects(run('acquire', { 'text-hash': info.textHash }), /明确授权/);
  save('voices.json', { ...spec, ttsText: '开场。' + spec.ttsText });
  await assert.rejects(run('plan', { 'text-hash': info.textHash }), /文本/);
  save('voices.json', { ...spec, candidates: ['one','one'] });
  await assert.rejects(run('estimate'));
  save('voices.json', { ...spec, script: '.write/.env' });
  await assert.rejects(run('estimate'));
  for (const fn of [read, open]) assert.ok(!fn.mock.calls.some(c => c.arguments[0] === root + '/.write/.env'));
  assert.equal(fetch.mock.callCount(), 0);
});

test('预算、次数、计划、文本任一不符均不允许外呼', async t => {
  const { run, setup, save, spec, fetch } = fixture(t);
  const args = await setup();
  for (const extra of [{ 'authorize-payment': false }, { 'budget-fen': '1' }, { calls: '3' }, { plan: 'changed' }, { 'text-hash': 'changed' }]) {
    await assert.rejects(run('acquire', { ...args, ...extra }));
  }
  save('voices.json', { ...spec, candidates: ['one','three'] });
  await assert.rejects(run('acquire', args), /计划/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('系统临时目录不可用时在领取和付费试听前停止', async t => {
  if (!audioAvailable(t)) return;
  const { run, setup, root, fetch } = fixture(t);
  const args = await setup();
  const old = process.env.TMPDIR;
  try {
    process.env.TMPDIR = root + '/missing';
    await assert.rejects(run('acquire', args), /临时目录/);
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(fs.existsSync(root + '/.write/publishing'), false);
  } finally {
    if (old === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = old;
  }
});

test('豆包密钥变化时旧付费计划在外呼前失效', async t => {
  const { run, setup, save, fetch } = fixture(t);
  const args = await setup();
  save('.write/.env', 'DOUBAO_TTS_API_KEY=' + randomUUID());
  await assert.rejects(run('acquire', args));
  assert.equal(fetch.mock.callCount(), 0);
  const fresh = await run('plan', { 'text-hash': args['text-hash'] });
  assert.notEqual(fresh.planHash, args.plan);
});

test('首个候选返回期间修改项目配置，停止下一次付费请求', async t => {
  const { run, setup, spec, save, root, fetch } = fixture(t);
  if (!audioAvailable(t)) return;
  const args = await setup();
  fetch.mock.mockImplementation(() => {
    save('.write/.env', 'DOUBAO_TTS_API_KEY=' + randomUUID());
    return simulated(tone(410), spec.ttsText.length);
  });
  await assert.rejects(run('acquire', args), /计划发生变化/);
  const dir = root + '/.write/publishing/auditions/' + args.plan;
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fs.readdirSync(dir + '/raw').length, 1);
  assert.ok(!fs.existsSync(dir + '/results.json'));
});

test('已领取的双设备试听在补配公众号后离线选音，保留本批付费证据', async t => {
  const { run, fetch, root, save, spec, setup } = fixture(t);
  if (!audioAvailable(t)) return;
  const args = await setup();
  const ids = [];
  fetch.mock.mockImplementation((_, init) => {
    ids.push(init.headers['X-Api-Request-Id']);
    return simulated(tone(ids.length === 1 ? 340 : 520), spec.ttsText.length);
  });
  const { resultsHash } = await run('acquire', args);
  const rows = ['A','B'].flatMap(label => ['phone-speaker','headphones'].map(device =>
    ({ label, device, scores: [5,5,4,5,5], criticalTermErrors: 0, negativeFlags: [] })));
  save('review.json', { resultsHash, rows });
  fs.appendFileSync(root + '/.write/.env', '\nWECHAT_ACCOUNT=demo\nWECHAT_APP_ID=wx' +
    randomUUID().replaceAll('-', '').slice(0,16) + '\nWECHAT_APP_SECRET=' + randomUUID());
  await assert.rejects(run('acquire', args), /计划/);
  const open = t.mock.method(fs, 'openSync');
  const plan = args.plan;
  const selected = await run('select', { plan, winner: 'B', review: 'review.json', 'rights-confirmed': true });
  const proof = await run('verify', { plan, 'reviewed-lock': selected.lockHash });
  assert.deepEqual(proof.recordings.map(r => r.requestId), ids);
  assert.deepEqual(proof.rows, rows);
  assert.ok(!open.mock.calls.some(c => c.arguments[0] === root + '/.write/.env'));
  assert.equal(fetch.mock.callCount(), 2);
});

test('豆包同文、固定服务、匿名试听、双设备选音、锁定后验证漂移', async t => {
  const { run, fetch, setup, key, root, save, spec } = fixture(t);
  if (!audioAvailable(t)) return;
  const args = await setup();
  const voices = [tone(340), tone(520)];
  const calls = [];
  fetch.mock.mockImplementation((url, init) => {
    const { req_params: params } = JSON.parse(init.body);
    calls.push([params.text, params.speaker, init.headers['X-Api-Request-Id']]);
    assert.equal(url, 'https://openspeech.bytedance.com/api/v3/tts/unidirectional');
    assert.equal(init.redirect, 'error');
    assert.ok(init.headers['X-Api-Key'] === key);
    return simulated(voices[calls.length - 1], params.text.length);
  });
  const output = await run('acquire', args);
  assert.deepEqual(calls.map(([s,v]) => [s,v]), spec.candidates.map(v => [spec.ttsText, v]));
  assert.notEqual(calls[0][2], calls[1][2]);
  assert.equal(output.blind.length, 2);
  const base = root + '/.write/publishing/auditions/' + args.plan + '/';
  for (const name of fs.readdirSync(base).filter(n => n.endsWith('.json'))) {
    assert.ok(!fs.readFileSync(base + name, 'utf8').includes(key));
  }
  const rows = ['A','B'].flatMap(label => ['phone-speaker','headphones'].map(device =>
    ({ label, device, scores: [5,5,4,5,5], criticalTermErrors: 0, negativeFlags: [] })));
  const selected = { plan: args.plan, review: 'review.json', winner: 'A', 'rights-confirmed': true };
  const review = { resultsHash: output.resultsHash, rows };
  save('review.json', { ...review, rows: rows.slice(1) });
  await assert.rejects(run('select', selected));
  rows[0].scores[0] = 3;
  save('review.json', review);
  await assert.rejects(run('select', selected));
  rows[0].scores[0] = 5;
  save('review.json', review);
  await assert.rejects(run('select', { ...selected, 'rights-confirmed': false }));
  const chosen = await run('select', selected);
  assert.deepEqual(await run('verify', { plan: args.plan }), chosen);
  const moved = root + '-archive';
  fs.cpSync(root, moved, { recursive: true });
  fs.unlinkSync(moved + '/.write/.env');
  assert.deepEqual(await run('verify', { plan: args.plan, 'project-root': moved }), chosen);
  await assert.rejects(run('select', { ...selected, 'project-root': moved }), /仅供离线复验/);
  save(output.blind[1], 'changed');
  await assert.rejects(run('verify', { plan: args.plan }), /音频/);
  await assert.rejects(run('acquire', args), /领取/);
  assert.equal(fetch.mock.callCount(), 2);
});

test('流中断、重定向和计费异常均停止后续调用，不能重放', async t => {
  const { run, fetch, setup, save, spec, key } = fixture(t);
  if (!audioAvailable(t)) return;
  const args = await setup();
  for (const response of [
    () => new Response(JSON.stringify({ code: 0, message: key })),
    () => Response.redirect('https://invalid.example/'),
    () => simulated(tone(440), 1000)
  ]) {
    save('voices.json', { ...spec, id: randomUUID() });
    const { planHash } = await run('plan', { 'text-hash': args['text-hash'] });
    const attempt = () => run('acquire', { ...args, plan: planHash });
    fetch.mock.mockImplementation(response);
    await assert.rejects(attempt(), e => !e.message.includes(key) && /不明|用量/.test(e.message));
    await assert.rejects(attempt(), /领取/);
  }
  assert.equal(fetch.mock.callCount(), 3);
});

test('本地导入模拟来源，校验不同音频、来源和文件变化，不读服务', async t => {
  const { run, fetch, save, spec } = fixture(t);
  if (!audioAvailable(t)) return;
  delete spec.fenPerTenThousand;
  spec.mode = 'import';
  spec.candidates = [350,490].map((f,i) => {
    const file = i + '.mp3';
    save(file, tone(f));
    return { provider: 'mock', model: 'offline', speaker: 'tone' + i, settings: '48 kHz', file };
  });
  save('voices.json', spec);
  const { textHash } = await run('estimate');
  const args = { 'text-hash': textHash };
  const { planHash } = await run('plan', args);
  save('1.mp3', tone(350));
  await assert.rejects(run('import', { ...args, plan: planHash }), /重复/);
  save('1.mp3', tone(520));
  await assert.rejects(run('import', { ...args, plan: planHash }), /计划/);
  const { planHash: changed } = await run('plan', args);
  const out = await run('import', { ...args, plan: changed });
  assert.equal(out.blind.length, 2);
  save('1.mp3', tone(610));
  await assert.rejects(run('select', { plan: changed, winner:'A', 'rights-confirmed':true }), /导入来源/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('普通选音离线复验以导入计划为准，拒绝与原音不符的结果记录', async t => {
  const { run, save, root, spec, fetch } = fixture(t);
  if (!audioAvailable(t)) return;
  delete spec.fenPerTenThousand;
  spec.mode = 'import';
  spec.candidates = [{ provider: 'human', model: 'recording', speaker: 'one', settings: '48 kHz', file: 'one.mp3' }];
  save('voices.json', spec);
  save('one.mp3', tone(350));
  const args = { 'text-hash': (await run('estimate')).textHash };
  const { planHash: plan } = await run('plan', args);
  await run('import', { ...args, plan });
  const chosen = await run('select', { plan, winner: 'A', 'rights-confirmed': true });
  assert.deepEqual(await run('verify', { plan }), chosen);

  const dir = '.write/publishing/auditions/' + plan + '/';
  const results = JSON.parse(fs.readFileSync(root + '/' + dir + 'results.json'));
  const lock = JSON.parse(fs.readFileSync(root + '/' + chosen.file));
  const other = tone(520);
  save(dir + 'raw/A.mp3', other);
  await assert.rejects(run('verify', { plan }), /音频/);
  // Even internally consistent copies of the records must agree with the original plan.
  const selected = { ...results.records[0], rawHash: sha256(other) };
  results.records[0] = selected;
  save(dir + 'A.json', selected);
  save(dir + 'results.json', results);
  save(chosen.file, { ...lock, selected, resultsHash: sha256(json(results)) });
  await assert.rejects(run('verify', { plan }), /录音来源/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('单候选短试听可在移除凭据后选音，仍核对使用权且不覆盖已有锁', async t => {
  const { run, setup, spec, save, root, fetch } = fixture(t);
  if (!audioAvailable(t)) return;
  save('voices.json', { ...spec, seconds: 4, candidates: ['one'] });
  const args = { ...await setup(), calls: '1' };
  const clip = tone(480, 4);
  fetch.mock.mockImplementation(() => simulated(clip, spec.ttsText.length));
  const output = await run('acquire', args);
  assert.equal(output.blind.length, 1);
  const select = { plan: args.plan, winner: 'A', 'rights-confirmed': true };
  fs.unlinkSync(root + '/.write/.env');
  await assert.rejects(run('select', { ...select, 'rights-confirmed': false }), /使用权/);
  const chosen = await run('select', select);
  await assert.rejects(run('select', select));
  assert.deepEqual(await run('verify', { plan: args.plan }), chosen);
  const lock = JSON.parse(fs.readFileSync(root + '/' + chosen.file));
  assert.equal(lock.resultsHash, output.resultsHash);
  save(chosen.file, { ...lock, rightsConfirmed: false });
  await assert.rejects(run('verify', { plan: args.plan }), /选音记录/);
  save(chosen.file, lock);

  // Simulate a later installation without changing any installed entry.
  const updated = root + '-updated';
  const skill = new URL('../plugins/write-skills/skills/write/', import.meta.url);
  fs.cpSync(skill, updated, { recursive: true });
  fs.writeFileSync(updated + '/SKILL.md', 'updated skill entry');
  const { audition: later } = await import(pathToFileURL(updated + '/scripts/channels/audition.mjs'));
  const target = { 'project-root': root, spec: 'voices.json' };
  assert.deepEqual(await later({ ...target, action: 'verify', plan: args.plan }), chosen);
  await assert.rejects(later({ ...target, ...select, action: 'select' }), /仅供离线复验/);
  save('.write/.env', 'DOUBAO_TTS_API_KEY=' + randomUUID());
  await assert.rejects(later({ ...target, ...args, action: 'acquire' }), /计划/);
  await assert.rejects(run('select', select), { code: 'EEXIST' });
  assert.deepEqual(JSON.parse(fs.readFileSync(root + '/' + chosen.file)), lock);
  fs.unlinkSync(root + '/.write/.env');
  assert.deepEqual(await later({ ...target, action: 'verify', plan: args.plan }), chosen);
  save('script.md', spec.displayText + '原稿变了');
  await assert.rejects(later({ ...target, action: 'verify', plan: args.plan }), /原稿/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('试听规格与解码结果都限制时长，保留近静音检查', async t => {
  const { run, spec, save } = fixture(t);
  for (const seconds of [0, -1, 41]) {
    save('voices.json', { ...spec, seconds });
    await assert.rejects(run('estimate'), /秒/);
  }
  for (const candidates of [[], ['a','b','c','d','e']]) {
    save('voices.json', { ...spec, candidates });
    await assert.rejects(run('estimate'));
  }
  save('voices.json', { ...spec, seconds: 35, candidates: ['a','b','c','d'] });
  assert.equal((await run('estimate')).calls, 4);
  if (!audioAvailable(t)) return;
  assert.throws(() => decode(tone(420, 41), 'mp3', true), /秒/);
  assert.throws(() => decode(tone(0, 2), 'mp3', true), /静音/);
});

test('两个离线命令同时执行同一付费计划，断流前只有一个请求', async t => {
  const { run, setup, root } = fixture(t);
  if (!audioAvailable(t)) return;
  const args = await setup();
  const script = fileURLToPath(new URL('../plugins/write-skills/skills/write/scripts/channels/audition.mjs', import.meta.url));
  const env = { HOME: process.env.HOME, PATH: process.env.PATH };
  const mock = "import fs from 'node:fs'; globalThis.fetch = async () => { fs.appendFileSync('count','x'); throw new Error('simulated'); };";
  const cli = (...options) => promisify(execFile)(process.execPath, [
    '--import', 'data:text/javascript,' + encodeURIComponent(mock),
    script, '--project-root', root, '--spec', 'voices.json', ...options
  ], { cwd: root, env });
  const estimate = JSON.parse((await cli('--action','estimate')).stdout);
  assert.deepEqual(estimate, await run('estimate'));
  const acquire = () => cli('--action','acquire','--plan',args.plan,'--text-hash',args['text-hash'],
    '--calls','2','--budget-fen',args['budget-fen'],'--authorize-payment');
  const settled = await Promise.allSettled([acquire(), acquire()]);
  assert.ok(settled.every(r => r.status === 'rejected' && !r.reason.stderr.includes('simulated')));
  assert.equal(fs.readFileSync(root + '/count', 'utf8'), 'x');
});

test('豆包语速在估算时检查，试听计划更换语速后不能沿用', async t => {
  const { run, root, save, spec, fetch, setup } = fixture(t);
  assert.equal((await run('estimate')).service.params.speech_rate, 0);
  save('voices.json', JSON.stringify(spec).slice(0, -1) + ',"speechRate":-0}');
  assert.equal((await run('estimate')).service.params.speech_rate, 0);
  for (const speechRate of [-50, -6, 0, 100]) {
    save('voices.json', { ...spec, speechRate });
    assert.deepEqual((await run('estimate')).service.params,
      { format: 'mp3', sample_rate: 48000, speech_rate: speechRate, loudness_rate: 0 });
  }
  for (const speechRate of [-51, 101, true, null, '-6', 0.1]) {
    save('voices.json', { ...spec, speechRate });
    await assert.rejects(run('estimate'), /speechRate/);
  }
  const production = { ...spec, speechRate: -6, purpose: 'production' };
  for (const change of [{ candidates: ['one'] }, { seconds: 19 }, { seconds: 31 }, { purpose: 'unknown' },
    { displayText: '\n' + spec.displayText }, { ttsText: spec.ttsText + ' ' }, { ttsText: '\ud800' }]) {
    save('voices.json', { ...production, ...change });
    await assert.rejects(run('estimate'));
  }
  assert.equal(fs.existsSync(root + '/.write'), false);
  save('voices.json', production);
  const args = await setup();
  save('voices.json', { ...production, speechRate: 8 });
  await assert.rejects(run('acquire', args));
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(fs.existsSync(root + '/.write/publishing'), false);
});

test('生产比选首份录音过短就停止后续请求，保留领取与已取得录音', async t => {
  if (!audioAvailable(t)) return;
  const { run, root, save, spec, fetch, setup } = fixture(t);
  save('voices.json', { ...spec, purpose: 'production', speechRate: -9 });
  const args = await setup();
  fetch.mock.mockImplementation(() => simulated(tone(360, 2), 1));
  await assert.rejects(run('acquire', args), /19.5/);
  const dir = root + '/.write/publishing/auditions/' + args.plan;
  assert.equal(fs.readdirSync(dir + '/raw').length, 1);
  assert.ok(fs.existsSync(dir + '/claim.json'));
  assert.ok(!fs.existsSync(dir + '/results.json'));
  await assert.rejects(run('acquire', args), /领取/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('普通短试听和单人评分可离线复验，但不足以交接生产', async t => {
  if (!audioAvailable(t)) return;
  const { run, save, spec, fetch, setup } = fixture(t);
  for (const [seconds, candidates] of [[2, ['one','two']], [20, ['one']]]) {
    save('voices.json', { ...spec, seconds, candidates });
    const args = await setup();
    let n = 0;
    fetch.mock.mockImplementation(() => simulated(tone(390 + 90 * n++, seconds), 1));
    const { resultsHash } = await run('acquire', { ...args, calls: String(candidates.length) });
    const rows = [...'AB'].slice(0, candidates.length).flatMap(label => ['phone-speaker','headphones'].map(device =>
      ({ label, device, scores: [4,4,5,5,4], criticalTermErrors: 0, negativeFlags: [] })));
    save('review.json', { resultsHash, rows });
    const plan = args.plan;
    const lock = await run('select', { plan, winner: 'A', review: 'review.json', 'rights-confirmed': true });
    assert.deepEqual(await run('verify', { plan }), lock);
    await assert.rejects(run('verify', { plan, 'reviewed-lock': lock.lockHash }),
      seconds < 19.5 ? /19.5/ : /两位候选/);
    assert.equal(n, candidates.length);
  }
});

test('生产比选在落锁前复验全部原音和评分，只读检查不选音、不授权', async t => {
  if (!audioAvailable(t)) return;
  const { run, root, save, spec, fetch, setup } = fixture(t);
  save('voices.json', { ...spec, purpose: 'production', speechRate: -9 });
  const args = await setup();
  const sent = [];
  fetch.mock.mockImplementation((_, req) => {
    sent.push(JSON.parse(req.body).req_params.audio_params.speech_rate);
    return simulated(tone(350 + sent.length * 100), 1);
  });
  const { resultsHash } = await run('acquire', args);
  assert.deepEqual(sent, [-9, -9]);
  fs.unlinkSync(root + '/.write/.env');
  const dir = root + '/.write/publishing/auditions/' + args.plan;
  const lock = dir + '/voice.lock.json';
  const rows = ['A','B'].flatMap(label => ['phone-speaker','headphones'].map(device =>
    ({ label, device, scores: [4,4,4,5,5], criticalTermErrors: 0, negativeFlags: [] })));
  const choice = { plan: args.plan, winner: 'A', review: 'review.json' };
  const select = extra => run('select', { ...choice, 'rights-confirmed': true, ...extra });
  await assert.rejects(select({ review: undefined }), /评分/);
  save('review.json', { resultsHash, rows: rows.slice(0,3) });
  await assert.rejects(select());
  save('review.json', { resultsHash, rows });
  const checked = await run('check-selection', choice);
  assert.equal(checked.providerCallAuthorized, false);
  assert.equal(checked.planHash, args.plan);
  assert.deepEqual(checked.rows, rows);
  assert.ok(!fs.existsSync(lock));
  await assert.rejects(run('select', choice), /使用权/);
  const hidden = dir + '/blind/B.wav';
  const bytes = fs.readFileSync(hidden);
  fs.writeFileSync(hidden, 'changed');
  await assert.rejects(select(), /音频/);
  assert.ok(!fs.existsSync(lock));
  fs.writeFileSync(hidden, bytes);
  const resultsFile = dir + '/results.json';
  const original = fs.readFileSync(resultsFile);
  const results = JSON.parse(original);
  const row = results.records.find(r => r.label === 'B');
  const receipt = dir + '/B.json';
  const saved = fs.readFileSync(receipt);
  row.seconds += 0.001;
  fs.writeFileSync(receipt, json(row));
  fs.writeFileSync(resultsFile, json(results));
  save('review.json', { resultsHash: sha256(json(results)), rows });
  await assert.rejects(run('check-selection', choice), /采样数/);
  await assert.rejects(select(), /采样数/);
  assert.ok(!fs.existsSync(lock));
  fs.writeFileSync(resultsFile, original);
  fs.writeFileSync(receipt, saved);
  save('review.json', { resultsHash, rows });
  const result = await select();
  await assert.rejects(run('check-selection', choice), /复验/);
  const proof = await run('verify', { plan: args.plan, 'reviewed-lock': result.lockHash });
  assert.equal(proof.recordings[0].origin.settings.speech_rate, -9);
  assert.equal(proof.script, spec.script);
  assert.equal(fetch.mock.callCount(), 2);
});
