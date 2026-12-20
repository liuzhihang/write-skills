import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import inspector from 'node:inspector';
import { randomUUID } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as services from '../plugins/write-skills/skills/write/scripts/lib/services.mjs';

const { inspectService, assertGitPrivate, openWechat, requestDoubao } = services;

const blocked = e => e.code === 'BLOCKED';
const privateWrite = (file, bytes) => fs.writeFileSync(file, bytes, { mode: 0o600 });
const script = fileURLToPath(new URL('../plugins/write-skills/skills/write/scripts/services/inspect.mjs', import.meta.url));

function setup(t) {
  const home = fs.realpathSync(fs.mkdtempSync(os.tmpdir() + '/write-services-'));
  const root = home + '/project';
  const local = root + '/.write';
  const file = local + '/.env';
  const saved = process.env;
  process.env = { HOME: home, PATH: saved.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  t.after(() => {
    process.env = saved;
    fs.rmSync(home, { recursive: true, force: true });
  });
  fs.mkdirSync(local, { recursive: true, mode: 0o700 });
  const offline = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected fetch'); });
  const app = 'wx' + randomUUID().replaceAll('-', '').slice(0, 16);
  const secret = randomUUID(), key = randomUUID();
  const wx = 'WECHAT_ACCOUNT=primary\nWECHAT_APP_ID=' + app + '\nWECHAT_APP_SECRET=' + secret + '\n';
  const voice = 'DOUBAO_TTS_API_KEY=' + key + '\n';
  const write = bytes => privateWrite(file, bytes);
  return { home, root, local, file, app, secret, key, wx, voice, offline, write };
}

test('每项服务可单独配置，接受注释、空行、留白和简单引号，只公开核对字段', async t => {
  const { root, file, local, app, secret, key, write, offline } = setup(t);
  const rows = "  # synthetic\r\n\r\n WECHAT_ACCOUNT = 'primary' \r\nWECHAT_APP_ID = " + app +
    '\r\nWECHAT_APP_SECRET = "' + secret + '"\r\n';
  write(rows);
  for (const old of ['bindService', 'revokeService']) assert.equal(Object.hasOwn(services, old), false);
  assert.throws(() => inspectService(root, 'other'), blocked);
  const wx = inspectService(root, 'wechat');
  assert.deepEqual(Object.keys(wx).sort(), ['account','fingerprint','kind','maskedAppId','root']);
  assert.equal(wx.root, root);
  assert.equal(wx.kind, 'wechat');
  assert.equal(wx.account, 'primary');
  assert.match(wx.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(wx.maskedAppId, '***' + app.slice(-4));
  for (const value of [app, secret]) assert.ok(!JSON.stringify(wx).includes(value));
  assert.throws(() => inspectService(root, 'tts'), blocked);
  assert.equal(fs.readFileSync(file, 'utf8'), rows);
  write("DOUBAO_TTS_API_KEY = '" + key + "'\n");
  const voice = inspectService(root, 'tts');
  assert.deepEqual(Object.keys(voice).sort(), ['account','fingerprint','kind','root']);
  assert.equal(voice.root, root);
  assert.equal(voice.kind, 'tts');
  assert.equal(voice.account, 'doubao');
  assert.match(voice.fingerprint, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(voice).includes(key));
  assert.throws(() => inspectService(root, 'wechat'), blocked);
  offline.mock.mockImplementation((url, init) => {
    assert.equal(url, 'https://openspeech.bytedance.com/api/v3/tts/unidirectional');
    assert.equal(init.redirect, 'error');
    assert.ok(init.headers['X-Api-Key'] === key);
    return new Response(JSON.stringify({ code: 20000000, data: 'YQ==' }));
  });
  assert.equal((await requestDoubao(root, voice.fingerprint, { text: 'a', speaker: 'sample', requestId: randomUUID() })).audio.toString(), 'a');
  assert.deepEqual(fs.readdirSync(local), ['.env']);
});

test('不执行命令或展开变量，拒绝非法、重复、缺失和未知键，错误不回显值', t => {
  const { root, wx, voice, write, home, secret, key, offline } = setup(t);
  const marker = home + '/executed';
  const wrong = [
    wx + 'WECHAT_ACCOUNT=other\n', voice + voice, wx + 'EXTRA=' + key,
    'export ' + voice, 'NO_ASSIGNMENT', 'DOUBAO_TTS_API_KEY="unterminated',
    'DOUBAO_TTS_API_KEY=$(touch ' + marker + ')', 'DOUBAO_TTS_API_KEY=`touch ' + marker + '`',
    'DOUBAO_TTS_API_KEY=${HOME}', 'DOUBAO_TTS_API_KEY=foo;touch ' + marker,
  ];
  for (const data of wrong) {
    write(data);
    for (const kind of ['wechat', 'tts']) {
      assert.throws(() => inspectService(root, kind), e => blocked(e) &&
        ![secret, key].some(s => e.message.includes(s)));
    }
  }
  for (const row of wx.trim().split('\n')) {
    write(wx.replace(row, ''));
    assert.throws(() => inspectService(root, 'wechat'), blocked);
  }
  for (const data of ['DOUBAO_TTS_API_KEY=', 'DOUBAO_TTS_API_KEY=""']) {
    write(data);
    assert.throws(() => inspectService(root, 'tts'), blocked);
  }
  assert.equal(fs.existsSync(marker), false);
  assert.equal(offline.mock.callCount(), 0);
});

test('不读取环境、父级或用户设置，不回退旧项目文件、不自动迁移', async t => {
  const { root, home, local, app, secret, key, wx, voice, offline, write } = setup(t);
  Object.assign(process.env, { WECHAT_ACCOUNT: 'primary', WECHAT_APP_ID: app, WECHAT_APP_SECRET: secret, DOUBAO_TTS_API_KEY: key });
  const parent = home + '/.write', user = home + '/.config/write-skills';
  for (const dir of [parent, user]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    privateWrite(dir + '/.env', wx + voice);
  }
  const old = {
    'services.local.json': JSON.stringify({ schemaVersion: 1,
      wechat: { account: 'primary', appId: app, credentialRef: 'project:PRIMARY' },
      tts: { provider: 'doubao', credentialRef: 'project:SAMPLE' } }),
    'secrets.env': 'PRIMARY_APP_SECRET=' + secret + '\nSAMPLE_API_KEY=' + key,
    'trust.json': '{"schemaVersion":1,"bindings":{}}',
  };
  for (const dir of [local, user]) {
    for (const [name, bytes] of Object.entries(old)) privateWrite(dir + '/' + name, bytes);
  }
  const homeLookup = t.mock.method(os, 'homedir', () => { throw new Error('unexpected home lookup'); });
  for (const kind of ['wechat', 'tts']) assert.throws(() => inspectService(root, kind), blocked);
  assert.deepEqual(fs.readdirSync(local).sort(), Object.keys(old).sort());
  write(wx + voice);
  const wxFp = inspectService(root, 'wechat').fingerprint;
  const ttsFp = inspectService(root, 'tts').fingerprint;
  write('WECHAT_ACCOUNT=primary\nWECHAT_APP_ID=' + app);
  await assert.rejects(openWechat(root, wxFp), blocked);
  await assert.rejects(requestDoubao(root, ttsFp, {}), blocked);
  for (const [name, bytes] of Object.entries(old)) assert.equal(fs.readFileSync(local + '/' + name, 'utf8'), bytes);
  assert.equal(homeLookup.mock.callCount(), 0);
  assert.equal(offline.mock.callCount(), 0);
});

test('请求核对当前指纹，复制或替换项目、换账号、改凭据时拒绝旧指纹', async t => {
  const { root, home, wx, voice, write, app, key, secret, offline } = setup(t);
  write(wx + voice);
  const wf = inspectService(root, 'wechat').fingerprint;
  const tf = inspectService(root, 'tts').fingerprint;
  assert.notEqual(wf, tf);
  for (const fp of [undefined, '', 'x', tf]) await assert.rejects(openWechat(root, fp), blocked);
  for (const fp of [undefined, '', 'x', wf]) await assert.rejects(requestDoubao(root, fp, {}), blocked);
  for (const old of ['primary', app, secret]) {
    write(wx.replace(old, old === app ? 'wx' + 'a'.repeat(16) : 'other') + voice);
    await assert.rejects(openWechat(root, wf), blocked);
  }
  write(wx + voice.replace(key, randomUUID()));
  await assert.rejects(requestDoubao(root, tf, {}), blocked);
  write(wx + voice);
  const copy = home + '/copy';
  fs.cpSync(root, copy, { recursive: true });
  fs.renameSync(root, root + '-original');
  fs.cpSync(root + '-original', root, { recursive: true });
  for (const target of [copy, root]) {
    assert.notEqual(inspectService(target, 'wechat').fingerprint, wf);
    assert.notEqual(inspectService(target, 'tts').fingerprint, tf);
    await assert.rejects(openWechat(target, wf), blocked);
    await assert.rejects(requestDoubao(target, tf, {}), blocked);
  }
  assert.equal(offline.mock.callCount(), 0);
});

test('配置权限过宽、软硬链接不能用于检查或请求', async t => {
  const { root, home, file, write, wx, offline } = setup(t);
  write(wx);
  const fp = inspectService(root, 'wechat').fingerprint;
  fs.renameSync(file, home + '/other');
  for (const link of [fs.symlinkSync, fs.linkSync]) {
    link(home + '/other', file);
    assert.throws(() => inspectService(root, 'wechat'), blocked);
    await assert.rejects(openWechat(root, fp), blocked);
    fs.unlinkSync(file);
  }
  write(wx);
  fs.chmodSync(file, 0o644);
  assert.throws(() => inspectService(root, 'wechat'), blocked);
  await assert.rejects(openWechat(root, fp), blocked);
  assert.equal(offline.mock.callCount(), 0);
});

test('PATH 允许系统目录末尾的斜杠，仍拒绝相对路径和其他目录', t => {
  const { root } = setup(t);
  process.env.PATH = '/usr/bin///';
  assert.equal(services.runTool('git', ['--version']).status, 0);
  for (const entry of ['usr/bin/', '/usr/local/../bin/', root + '/']) {
    process.env.PATH = entry;
    assert.throws(() => services.runTool('git', ['--version']), /Git.*PATH/);
  }
});

test('Git 按外层工作树核对忽略和索引，缺少 Git 时停止', async t => {
  const { home, root, file, write, wx, offline } = setup(t);
  const future = root + '/.write/publishing/sub/plan.json';
  const git = (...args) => execFileSync('git', args, { cwd: home });
  write(wx);
  assertGitPrivate(future);
  git('init', '-q');
  assert.throws(() => inspectService(root, 'wechat'), blocked);
  assert.throws(() => assertGitPrivate(future), blocked);
  fs.writeFileSync(root + '/.gitignore', '/.write/\n');
  assertGitPrivate(future);
  const fp = inspectService(root, 'wechat').fingerprint;
  git('add', '-f', '--', file);
  assert.throws(() => inspectService(root, 'wechat'), blocked);
  await assert.rejects(openWechat(root, fp), blocked);
  process.env.PATH = '';
  assert.throws(() => assertGitPrivate(future), /Git.*PATH.*\/usr\/bin/);
  process.env.PATH = root;
  assert.throws(() => services.runTool('ffmpeg',['-version']), /ffmpeg.*PATH/);
  assert.throws(() => services.runTool('ffprobe',['-version']), /ffprobe.*PATH/);
  assert.throws(() => services.runTool('other',[]), blocked);
  assert.equal(offline.mock.callCount(), 0);
});

test('微信限制端点与重定向、屏蔽远端错误，已打开会话在配置或项目变化后失效', async t => {
  const { root, write, wx, app, secret, offline } = setup(t);
  write(wx);
  const bearer = randomUUID();
  offline.mock.mockImplementation((url, init) => {
    assert.equal(new URL(url).origin, 'https://api.weixin.qq.com');
    assert.equal(init.redirect, 'error');
    if (url.endsWith('/stable_token')) {
      const body = JSON.parse(init.body);
      assert.ok(body.appid === app && body.secret === secret);
      return Response.json({ access_token: bearer });
    }
    if (url.includes('draft/get?')) return Response.json({ errcode: 40001, errmsg: secret });
    if (url.includes('draft/add?')) throw new Error(url);
    if (url.includes('draft/update?')) return Response.redirect('https://invalid.example/');
    assert.ok(url.includes('?type=image&access_token=') && init.body instanceof FormData);
    return Response.json({ media_id: 'image' });
  });
  const fp = inspectService(root, 'wechat').fingerprint;
  const client = await openWechat(root, fp);
  for (const route of ['draft/get?x=1', 'freepublish/submit', 'material/add_material?type=video']) {
    await assert.rejects(client.request(route, {}), blocked);
  }
  assert.equal(offline.mock.callCount(), 1);
  assert.equal((await client.request('material/add_material?type=image', new FormData())).media_id, 'image');
  await assert.rejects(client.request('draft/get', {}), e => e.code === 40001 && !e.message.includes(secret));
  for (const route of ['draft/add', 'draft/update']) {
    await assert.rejects(client.request(route, {}), e => e.code === 'UNCERTAIN' && !e.message.includes(bearer));
  }
  write(wx.replace(secret, randomUUID()));
  await assert.rejects(client.request('draft/get', {}), blocked);
  write(wx);
  fs.renameSync(root, root + '-original');
  fs.cpSync(root + '-original', root, { recursive: true });
  await assert.rejects(client.request('draft/get', {}), blocked);
  assert.equal(offline.mock.callCount(), 5);
});

test('仅设置调试端口可用，实际网络调试和不安全 TLS 在读取服务文件前被拒绝', async t => {
  const { root, file, write, wx, voice, offline } = setup(t);
  write(wx + voice);
  const wf = inspectService(root, 'wechat').fingerprint, tf = inspectService(root, 'tts').fingerprint;
  const saved = process.execArgv;
  t.after(() => { process.execArgv = saved; });
  const status = t.mock.method(inspector, 'url', () => undefined);
  process.execArgv = [...saved, '--inspect-port=127.0.0.1:9229', '--inspect-publish-uid=stderr,http'];
  offline.mock.mockImplementation(() => Response.json({ access_token: 'sample-bearer' }));
  const client = await openWechat(root, wf);
  const open = t.mock.method(fs, 'openSync');
  const read = t.mock.method(fs, 'readFileSync');
  async function check() {
    await assert.rejects(openWechat(root, wf), blocked);
    await assert.rejects(requestDoubao(root, tf, {}), blocked);
    await assert.rejects(client.request('draft/get', {}), blocked);
    for (const fn of [open, read]) assert.ok(!fn.mock.calls.some(c => c.arguments[0] === file));
    assert.equal(offline.mock.callCount(), 1);
  }
  for (const flag of ['--inspect','--inspect=0','--inspect-brk','--inspect-wait=0','--trace-tls']) {
    process.execArgv = [...saved, flag];
    await check();
  }
  process.execArgv = saved;
  for (const [name, value] of Object.entries({ NODE_DEBUG: 'http', NODE_DEBUG_NATIVE: 'tls',
    NODE_OPTIONS: '--trace-tls', NODE_USE_ENV_PROXY: '1', NODE_TLS_REJECT_UNAUTHORIZED: '0', SSLKEYLOGFILE: root + '/log' })) {
    process.env[name] = value;
    await check();
    delete process.env[name];
  }
  status.mock.mockImplementation(() => 'active');
  await check();
});

test('只读 CLI 从其他目录工作，拒绝旧操作和重复参数，成功和失败均不泄露或写配置', t => {
  const { root, home, local, file, write, wx, voice, secret, app, key } = setup(t);
  write(wx + voice);
  const preload = home + '/offline.mjs';
  privateWrite(preload, 'globalThis.fetch = () => process.exit(99);');
  const run = (...args) => spawnSync(process.execPath, ['--import', preload, script, '--project-root', root, ...args],
    { cwd: home, encoding: 'utf8' });
  for (const kind of ['wechat','tts']) {
    const r = run('--service', kind);
    assert.equal(r.status, 0);
    const result = JSON.parse(r.stdout);
    for (const [k, v] of Object.entries(inspectService(root, kind))) assert.equal(result[k], v);
    for (const value of [secret, key, app]) assert.ok(!(r.stderr + r.stdout).includes(value));
  }
  for (const args of [['--action','inspect'], ['--action','bind'], ['--action','revoke'], ['--service','tts'], ['--project-root',root]]) {
    const r = run('--service','wechat', ...args);
    assert.ok(Number.isInteger(r.status) && r.status !== 0 && r.status !== 99);
    for (const value of [secret, key, app]) assert.ok(!(r.stderr + r.stdout).includes(value));
  }
  assert.equal(fs.readFileSync(file, 'utf8'), wx + voice);
  assert.deepEqual(fs.readdirSync(local), ['.env']);
  for (const rows of [
    wx + voice + 'BAD=' + secret,
    wx.replace('primary', secret).replace('WECHAT_APP_SECRET=' + secret, 'WECHAT_APP_SECRET=primary'),
    wx.replace('primary', app).replace('WECHAT_APP_ID=' + app, 'WECHAT_APP_ID=primary'),
    wx.replace(app, secret).replace('WECHAT_APP_SECRET=' + secret, 'WECHAT_APP_SECRET=' + app),
    wx + voice.replace(key, secret),
    wx + voice.replace(key, app),
  ]) {
    write(rows);
    const invalid = run('--service','wechat');
    assert.ok(Number.isInteger(invalid.status) && invalid.status !== 0 && invalid.status !== 99);
    for (const value of [secret, key, app]) assert.ok(!(invalid.stderr + invalid.stdout).includes(value));
  }
});

test('成批检查同目录的生产文件，缺忽略规则、越界或已被跟踪的任一项均拦截', t => {
  const { root, local, home } = setup(t);
  const git = (...args) => execFileSync('git', args, { cwd: root });
  const files = ['01.wav', '第 2 段.wav', '检验\n副本.wav'].map(f => local + '/' + f);
  for (const bad of [[], [files[0], 'relative'], [files[1], home + '/outside.wav']]) {
    assert.throws(() => assertGitPrivate(bad), blocked);
  }
  assertGitPrivate(files);
  git('init', '-q');
  fs.writeFileSync(root + '/.gitignore', '/.write/*.wav\n!/.write/第 2 段.wav\n');
  assert.throws(() => assertGitPrivate(files), blocked);
  fs.writeFileSync(root + '/.gitignore', '/.write/\n');
  assertGitPrivate(files);
  assertGitPrivate(files.map(file => file.replace('/.write/', '/.write/future/')));
  privateWrite(files[1], 'offline fixture');
  git('add', '-f', '--', files[1]);
  assert.throws(() => assertGitPrivate(files), blocked);
});
