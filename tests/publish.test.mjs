import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { deflateSync, crc32 } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';

import { createPreview } from '../plugins/write-skills/skills/write/scripts/preview/preview.mjs';
import { inspectService } from '../plugins/write-skills/skills/write/scripts/lib/services.mjs';
import { prepare, execute, check } from '../plugins/write-skills/skills/write/scripts/publish/drafts.mjs';
import { publications, uploaded, compareFields, readBack } from '../plugins/write-skills/skills/write/scripts/publish/wechat-api.mjs';

const command = fileURLToPath(new URL('../plugins/write-skills/skills/write/scripts/publish/wechat.mjs', import.meta.url));
const run = promisify(execFile);
const id = () => randomUUID().replaceAll('-', '_');
const account = 'main';
const gif = Buffer.from('47494638396101000100800000000000ffffff' +
  '21f90400010000002c0000000001000100000202440100' +
  '21f90400010000002c00000000010001000002024c01003b', 'hex');

test('remote titles with credential-like assignments stay out of queries and update plans',async t=>{
  const {root,state,add}=fixture(t,'article');
  for (const key of ['password','access_key_id','refresh_token','ossAccessKeySecret','dbPassword','sessionToken']) {
    const fake=key+'=合成占位';
    const page = await publications({request:async()=>({total_count:1,item_count:1,
      item:[{content:{news_item:[{title:fake}]}}]})},{});
    assert.equal(page.articles[0].title,'（标题已隐藏）');
    state.remote={article_type:'news',title:fake,content:'<p>normal</p>',thumb_media_id:id(),need_open_comment:0,only_fans_can_comment:0};
    const plan=await prepare(root,{...add,action:'update',target:state.target});
    assert.equal(plan.baseline.title,'（标题已隐藏）');
    assert.ok(!readFileSync(join(root,plan.plan),'utf8').includes(fake));
  }
  assert.equal(state.writes.length,0);
});

function png(color = 0, tag) {
  function int(value) {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(value);
    return b;
  }
  function chunk(name, bytes) {
    const data = Buffer.concat([Buffer.from(name), bytes]);
    return Buffer.concat([int(bytes.length), data, int(crc32(data))]);
  }
  const rows = Array.from({ length: 4 }, () => Buffer.from([0, color, color, color]));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([int(3), int(4), Buffer.from([8, 0, 0, 0, 0])])),
    ...(tag ? [chunk(tag, Buffer.from('Author\0PRIVATE_SAMPLE'))] : []),
    chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

// This function also runs inside each isolated CLI process. It never delegates
// to the original fetch and rejects unrecognized routes.
function mockWechat(root) {
  const state = { calls: [], writes: [], target: id(), remote: null };
  globalThis.fetch = async (url, init) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === 'mmbiz.qpic.cn') {
      if (state.cdnDown) throw new Error('offline');
      return new Response(gif, { headers: { 'Content-Type': 'image/gif' } });
    }
    if (hostname !== 'api.weixin.qq.com') throw new Error('unknown host');
    const route = pathname.replace('/cgi-bin/', '');
    state.calls.push(route);
    state.onRequest?.(route);
    if (route === 'stable_token') return Response.json({ access_token: id() });
    const body = init.body instanceof FormData ? init.body : JSON.parse(init.body);
    if (route === 'freepublish/batchget') {
      if (body.no_content !== 1) throw new Error('unexpected content request');
      return Response.json({ total_count: 2, item_count: 1, item: [{ content: {
        news_item: [{ title: '相册', is_deleted: 0 }, { title: '其他', is_deleted: 1 }],
      } }] });
    }
    if (route === 'draft/get') {
      if (state.target !== body.media_id) throw new Error('wrong draft');
      const item = structuredClone(state.remote);
      if (state.drift) item.content += '改动';
      if (state.reverse) item.image_info.image_list.reverse();
      return Response.json({ news_item: [item] });
    }
    appendFileSync(join(root, 'writes'), route + '\n');
    state.writes.push(route);
    if (route === 'material/add_material' || route === 'media/uploadimg') {
      if (route === 'material/add_material' && new URL(url).searchParams.get('type') !== 'image') throw new Error('type');
      if (!body.get('media').size) throw new Error('no file');
      if (state.deny) return Response.json({ errcode: 123, errmsg: 'PRIVATE_DIAGNOSTIC' });
      if (state.driftAfterUpload) state.drift = true;
      return Response.json({ media_id: id(), url: 'https://mmbiz.qpic.cn/media/' + id() + '/0' });
    }
    if (route === 'draft/add' || route === 'draft/update') {
      if (route === 'draft/update' && (body.index !== 0 || body.media_id !== state.target)) throw new Error('target');
      state.remote = route === 'draft/add' ? body.articles[0] : body.articles;
      if (state.lost) throw new Error('PRIVATE_DIAGNOSTIC');
      return Response.json(route === 'draft/add' ? { media_id: state.target } : { errcode: 0 });
    }
    throw new Error('unexpected route');
  };
  return state;
}

function fixture(t, kind, animated = false) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'write-draft-')));
  const oldHome = process.env.HOME;
  const network = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = network;
    if (oldHome === undefined) delete process.env.HOME;
    else process.env.HOME = oldHome;
    rmSync(home, { recursive: true });
  });
  process.env.HOME = home;
  const root = join(home, 'project');
  const state = mockWechat(root);
  const dir = 'works/' + kind + '/demo';
  mkdirSync(join(root, '.write'), { recursive: true, mode: 0o700 });
  mkdirSync(join(root, dir), { recursive: true });
  const write = (path, data) => writeFileSync(join(root, path), data, { mode: 0o600 });
  const appId = 'wx' + randomUUID().replaceAll('-', '').slice(0, 16);
  const configure = (app = appId) => write('.write/.env', [
    'WECHAT_ACCOUNT=' + account, 'WECHAT_APP_ID=' + app, 'WECHAT_APP_SECRET=' + id(),
  ].join('\n'));
  configure();
  const article = kind === 'article';
  const source = dir + (article ? '/article.md' : '/post.md');
  const image = animated ? 'image.gif' : 'image.png';
  const options = { kind, source, accepted: true };
  if (article) {
    write(dir + '/cover.png', png());
    write(dir + '/' + image, animated ? gif : png(55));
    Object.assign(options, { cover: 'cover.png', summary: '检查相册能否恢复', author: '作者' });
  } else {
    write(dir + '/01.png', png());
    write(dir + '/02.png', png(100));
    write(dir + '/03.png', png(200));
  }
  function preview(title = '相册') {
    write(source, '# ' + title + '\n\n' + '我试了一次相册恢复，又对比了照片数量和拍摄日期。'.repeat(6) +
      (article ? '\n\n![相册](' + image + ')' : '\n\n#相册'));
    return createPreview(root, options).manifest;
  }
  const manifest = preview();
  const add = { action: 'add', account, manifest, 'service-fingerprint': inspectService(root, 'wechat').fingerprint };
  const exec = (plan, extra) => execute(root, { account, action: plan.action, target: plan.target,
    'confirm-plan-sha256': plan.planSha256, 'authorize-draft': true, ...extra });
  const receipt = plan => readFileSync(join(root, '.write/publishing/receipts/' + plan.planSha256 + '.json'), 'utf8');
  return { root, state, home, source, write, configure, preview, add, exec, receipt };
}

for (const kind of ['article', 'photos']) {
  test(kind + ' 草稿提示图片元数据，核对前不联网、不领回执', async t => {
    const { root, state, add, write, preview, exec, receipt } = fixture(t, kind);
    const article = kind === 'article';
    write(article ? 'works/article/demo/cover.png' : 'works/photos/demo/02.png', png(55, article ? 'eXIf' : 'tEXt'));
    const plan = await prepare(root, { ...add, manifest: preview() });
    assert.match(plan.warnings.join(), article ? /封面.*EXIF/ : /第 2 张图.*PNG 文本/);
    assert.ok(!JSON.stringify(plan).includes('PRIVATE_SAMPLE'));
    await assert.rejects(exec(plan), /metadata-reviewed/);
    assert.deepEqual(state.calls, []);
    assert.throws(() => receipt(plan), {code:'ENOENT'});
    assert.equal((await exec(plan, {'metadata-reviewed':true})).state, 'verified');
    await assert.rejects(exec(plan, {'metadata-reviewed':true}), /禁止重放/);
  });

  test(kind + ' create, verify, update and preserve comments without preview cache', async t => {
    const { root, state, add, preview, exec } = fixture(t, kind);
    rmSync(join(root, '.tmp'), { recursive: true, force: true });
    const plan = await prepare(root, add);
    assert.equal((await exec(plan)).state, 'verified');
    assert.deepEqual(state.writes, [...plan.uploads.map(x => x.route.split('?')[0]), 'draft/add']);
    assert.equal(state.calls.at(-1), 'draft/get');
    await assert.rejects(exec(plan), /禁止重放/);
    state.remote.need_open_comment = 1;
    const update = await prepare(root, { ...add, action: 'update', target: state.target, manifest: preview('改后标题') });
    await assert.rejects(exec(update, { target: id() }));
    assert.equal((await exec(update)).state, 'verified');
    assert.equal(state.remote.need_open_comment, 1);
    assert.equal(state.remote.title, '改后标题');
    assert.equal(state.writes.filter(x => x === 'draft/update').length, 1);
    assert.equal(state.calls.at(-1), 'draft/get');
  });

  test(kind + ' remote drift before or during uploads stops update', async t => {
    const { root, state, add, exec, preview } = fixture(t, kind);
    await exec(await prepare(root, add));
    const update = await prepare(root, { ...add, action: 'update', target: state.target, manifest: preview('新标题') });
    const before = state.writes.length;
    state.drift = true;
    await assert.rejects(exec(update), /基线/);
    assert.equal(state.writes.length, before);
    state.drift = false;
    state.driftAfterUpload = true;
    await assert.rejects(exec(update), /基线/);
    assert.equal(state.writes.includes('draft/update'), false);
  });

  test(kind + ' missing authority, hash, invalid source, account or manifest blocks network', async t => {
    const { root, state, add, exec, configure, source, write } = fixture(t, kind);
    const plan = await prepare(root, add);
    await assert.rejects(exec(plan, { 'authorize-draft': false }));
    await assert.rejects(exec(plan, { 'confirm-plan-sha256': 'a'.repeat(64) }));
    await assert.rejects(exec(plan, { action: 'update' }));
    const oldCopy = readFileSync(join(root, source));
    write(source, '# 变化');
    await assert.rejects(exec(plan));
    write(source, oldCopy);
    const oldManifest = readFileSync(join(root, add.manifest));
    write(add.manifest, '{}');
    await assert.rejects(exec(plan));
    write(add.manifest, oldManifest);
    for (const file of ['theme.json', 'media/01.png', kind === 'photos' ? 'caption.txt' : 'body.html']) {
      const relative = add.manifest.replace('manifest.json', file);
      const original = readFileSync(join(root, relative));
      write(relative, 'changed');
      await assert.rejects(exec(plan));
      write(relative, original);
    }
    const original = readFileSync(join(root, plan.plan));
    write(plan.plan, Buffer.concat([original, Buffer.from(' ')]));
    await assert.rejects(exec(plan), /散列/);
    write(plan.plan, original);
    configure();
    await assert.rejects(exec(plan));
    assert.deepEqual(state.calls, []);
  });

  test(kind + ' changed text or photo order fails read-back and consumes the claim', async t => {
    const { root, state, exec, add, receipt } = fixture(t, kind);
    const plan = await prepare(root, add);
    if (kind === 'article') state.drift = true;
    else state.reverse = true;
    await assert.rejects(exec(plan), /回读/);
    await assert.rejects(exec(plan), /禁止重放/);
    assert.equal(JSON.parse(receipt(plan)).state, 'stopped');
    assert.equal(state.writes.filter(x => x === 'draft/add').length, 1);
  });
}

test('update preparation rejects missing or mismatched fingerprint before fetching a baseline', async t => {
  const { root, state, add } = fixture(t, 'article');
  state.remote = existingArticle();
  const options = { ...add, action: 'update', target: state.target };
  delete options['service-fingerprint'];
  await assert.rejects(prepare(root, options));
  await assert.rejects(prepare(root, { ...options, 'service-fingerprint': '0'.repeat(64) }));
  assert.deepEqual(state.calls, []);
});

test('switching to another app with the same account label during upload blocks remaining writes', async t => {
  const { root, state, add, exec, configure } = fixture(t, 'photos');
  const plan = await prepare(root, add);
  state.onRequest = route => {
    if (route === 'material/add_material') configure('wx' + randomUUID().replaceAll('-', '').slice(0, 16));
  };
  await assert.rejects(exec(plan));
  assert.deepEqual(state.writes, ['material/add_material']);
});

test('lost response is read-only recoverable, rejected upload is distinct and diagnostics are absent', async t => {
  const { root, state, exec, add, receipt } = fixture(t, 'photos');
  const plan = await prepare(root, add);
  state.lost = true;
  await assert.rejects(exec(plan));
  assert.equal(JSON.parse(receipt(plan)).operations.at(-1).status, 'uncertain');
  assert.doesNotMatch(receipt(plan), /PRIVATE_DIAGNOSTIC/);
  const before = state.writes.length;
  await assert.rejects(exec(plan));
  assert.equal((await check(root, { account, target: state.target, 'plan-sha256': plan.planSha256 })).state, 'matched');
  assert.equal(state.writes.length, before);
  state.lost = false;
  state.deny = true;
  const rejected = await prepare(root, add);
  await assert.rejects(exec(rejected));
  assert.equal(JSON.parse(receipt(rejected)).operations[0].status, 'rejected');
  assert.doesNotMatch(receipt(rejected), /PRIVATE_DIAGNOSTIC/);
});

test('GIF recovery verifies a single earlier upload without uploading it again', async t => {
  const { root, state, exec, add } = fixture(t, 'article', true);
  state.cdnDown = true;
  const plan = await prepare(root, add);
  await assert.rejects(exec(plan));
  state.cdnDown = false;
  const recovery = await prepare(root, { ...add, 'recover-gif': plan.planSha256 });
  assert.equal(recovery.uploads[0].route, 'reuse');
  assert.equal((await exec(recovery)).state, 'verified');
  assert.deepEqual(state.writes, ['material/add_material', 'material/add_material', 'draft/add']);
  await assert.rejects(prepare(root, { ...add, 'recover-gif': recovery.planSha256 }));
});

function wechatCLI(home, root) {
  const setup = 'import {randomUUID} from "node:crypto"; import {appendFileSync} from "node:fs"; ' +
    'import {join} from "node:path"; const id=' + id.toString() + '; (' + mockWechat.toString() + ')(process.cwd());';
  return (action, ...args) => run(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup),
    command, action, '--project-root', root, '--account', account, ...args],
  { cwd: root, env: { HOME: home, PATH: process.env.PATH } });
}

test('发表查询只接受本次核对的指纹，换密钥后须重新核对', async t => {
  const { home, root, add, configure } = fixture(t, 'article');
  const cli = wechatCLI(home, root);
  const list = (...args) => cli('list', '--title', '相册', ...args);
  await assert.rejects(list(), /指纹/);
  const approved = ['--service-fingerprint', add['service-fingerprint']];
  const page = JSON.parse((await list(...approved)).stdout);
  assert.equal(page.account, account);
  assert.deepEqual(page.articles.map(item => item.title), ['相册']);
  configure();
  await assert.rejects(list(...approved), /已变化/);
  const next = inspectService(root, 'wechat').fingerprint;
  assert.equal(JSON.parse((await list('--service-fingerprint', next)).stdout).size, 1);
});

test('two processes executing one plan produce only one set of external writes', async t => {
  const { home, root, add } = fixture(t, 'article');
  const cli = wechatCLI(home, root);
  const plan = JSON.parse((await cli('prepare', '--action', 'add', '--manifest', add.manifest,
    '--service-fingerprint', add['service-fingerprint'])).stdout);
  const launch = () => cli('execute', '--action', 'add', '--confirm-plan-sha256', plan.planSha256, '--authorize-draft');
  const results = await Promise.allSettled([launch(), launch()]);
  const accepted = results.filter(r => r.status === 'fulfilled');
  assert.equal(accepted.length, 1);
  assert.equal(JSON.parse(accepted[0].value.stdout).state, 'verified');
  assert.deepEqual(readFileSync(join(root, 'writes'), 'utf8').trim().split('\n'),
    ['media/uploadimg', 'material/add_material', 'draft/add']);
});

test('publication search reads one explicit page and omits private fields', async () => {
  const calls = [];
  const request = async (route, body) => {
    calls.push({ route, body });
    return { total_count: 7, item_count: 1, item: [{ content: { news_item: [
      { title: '相册', is_deleted: 0, content: 'hidden' }, { title: '旧稿', is_deleted: 1 },
    ] } }] };
  };
  const result = await publications({ account, request }, { offset: '3', count: '2', title: '相册' });
  assert.deepEqual(calls, [{ route: 'freepublish/batchget', body: { offset: 3, count: 2, no_content: 1 } }]);
  assert.deepEqual(result.articles, [{ title: '相册', deleted: false, updatedAt: null }]);
  await assert.rejects(publications({ request }, { count: '21' }));
  assert.equal(calls.length, 1);
});

test('body image identity survives CDN size changes but not host, path or position changes', () => {
  const base = 'https://mmbiz.qpic.cn/media/content/';
  const cover = id();
  const content = (url, prefix = '甲') => compareFields({
    title: '标题', author: '署名', digest: '摘要', thumb_media_id: cover, need_open_comment: 0,
    only_fans_can_comment: 0, content: prefix + '<img src="' + url + '">乙',
  }).sha256;
  assert.equal(content(base + '0'), content(base + '640?wx_fmt=png'));
  assert.notEqual(content(base + '0'), content(base + 'other/0'));
  assert.notEqual(content(base + '0'), content(base + '0', '乙'));
  assert.throws(() => content('https://invalid.example/image'));
  assert.throws(() => uploaded({ role: 'body' }, { url: base + '0?unknown=private' }));
});

function existingArticle() {
  return { article_type: 'news', title: '原题', content: '<p>旧稿</p>', author: '作者', digest: '摘要',
    thumb_media_id: id(), need_open_comment: 0, only_fans_can_comment: 0 };
}

test('local drift during final draft/get blocks the update after successful uploads', async t => {
  const { root, state, add, exec, source, receipt } = fixture(t, 'article');
  state.remote = existingArticle();
  const plan = await prepare(root, { ...add, action: 'update', target: state.target });
  state.onRequest = route => {
    if (route === 'draft/get' && state.writes.length) appendFileSync(join(root, source), '改稿');
  };
  await assert.rejects(exec(plan));
  assert.deepEqual(state.writes, ['media/uploadimg', 'material/add_material']);
  assert.equal(JSON.parse(receipt(plan)).state, 'stopped');
});

test('local drift during first photo upload prevents remaining writes', async t => {
  const { root, state, add, exec, source, receipt } = fixture(t, 'photos');
  const plan = await prepare(root, add);
  state.onRequest = route => {
    if (route === 'material/add_material' && !state.writes.length) appendFileSync(join(root, source), '\n#检查');
  };
  await assert.rejects(exec(plan));
  assert.deepEqual(state.writes, ['material/add_material']);
  assert.equal(JSON.parse(receipt(plan)).operations.length, 1);
});

test('invalid inherited source, cover and product metadata fail during baseline inspection', async t => {
  const { root, state, add } = fixture(t, 'article');
  const options = { ...add, action: 'update', target: state.target };
  const crop = { ratio: '1_1', x1: '0', y1: '0', x2: '1', y2: '1' };
  for (const bad of [
    { content_source_url: 'javascript:alert(1)' }, { content_source_url: 'https://' }, { content_source_url: 5 },
    { cover_info: 'cover' }, { cover_info: [] }, { product_info: [] }, { product_info: 7 },
    { cover_info: { crop_percent_list: {} } }, { cover_info: { crop_percent_list: [crop, crop] } },
    { cover_info: { crop_percent_list: [{ ...crop, x2: '0' }] } },
    { cover_info: { crop_percent_list: [{ ...crop, ratio: 'unknown' }] } },
  ]) {
    state.remote = { ...existingArticle(), ...bad };
    await assert.rejects(prepare(root, options));
  }
  state.remote = { ...existingArticle(), content_source_url: 'https://example.org/source',
    cover_info: { crop_percent_list: [crop] }, product_info: {} };
  assert.equal((await prepare(root, options)).action, 'update');
  assert.deepEqual(state.writes, []);
});

test('code whitespace changes fail read-back even when prose spacing can change', async () => {
  const item = existingArticle();
  const hash = content => compareFields({ ...item, content }).sha256;
  const code = text => hash('<pre><code>' + text + '</code></pre>');
  assert.notEqual(code('if ok:<br>    save()'), code('if ok:<br> save()'));
  assert.notEqual(code('if ok:\n    save()'), code('if ok: save()'));
  assert.notEqual(code('a\n'), code('a'));
  assert.notEqual(code('a\t'), code('a '));
  assert.notEqual(hash('<code>a  b</code>'), hash('<code>a b</code>'));
  assert.equal(hash('<p>a  b</p>'), hash('<p>a b</p>'));
  const remote = { ...item, content: '<pre><code>if ok:<br> save()</code></pre>' };
  const client = { request: async () => ({ news_item: [remote] }) };
  await assert.rejects(readBack(client, id(), 'article', code('if ok:<br>    save()'), []), /回读/);
});
