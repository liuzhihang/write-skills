import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { deflateSync, crc32 } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fs, {
  appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync,
} from 'node:fs';

import { createPreview } from '../plugins/write-skills/skills/write/scripts/preview/preview.mjs';
import { inspectService } from '../plugins/write-skills/skills/write/scripts/lib/services.mjs';
import { prepare, execute, check } from '../plugins/write-skills/skills/write/scripts/publish/drafts.mjs';
import { publications, uploaded, compareFields, baseline, readBack } from '../plugins/write-skills/skills/write/scripts/publish/wechat-api.mjs';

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
  const state = { calls: [], writes: [], target: id(), remote: null, images: new Map(), imageReads: [] };
  globalThis.fetch = async (url, init) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === 'mmbiz.qpic.cn') {
      if (state.cdnDown) throw new Error('offline');
      if (state.cdnResponse) return state.cdnResponse(url);
      return new Response(gif, { headers: { 'Content-Type': 'image/gif' } });
    }
    if (hostname !== 'api.weixin.qq.com') throw new Error('unknown host');
    const route = pathname.replace('/cgi-bin/', '');
    state.calls.push(route);
    state.onRequest?.(route);
    if (route === 'stable_token') return Response.json({ access_token: id() });
    const body = init.body instanceof FormData ? init.body : JSON.parse(init.body);
    if (route === '/datacube/getarticletotaldetail') {
      if (body.begin_date !== body.end_date) throw new Error('expected one day');
      return Response.json({ is_delay: 'true', list: [{ title: '相册', ref_date: body.begin_date },
        { title: '其他', ref_date: body.begin_date }] });
    }
    if (route === 'material/get_material') {
      state.imageReads.push(body.media_id);
      const image = state.images.get(body.media_id);
      if (!image) throw new Error('wrong media');
      return state.imageResponse?.(image) ?? new Response(image);
    }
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
      const media_id = id();
      if (route === 'material/add_material') state.images.set(media_id, body.get('media'));
      return Response.json({ media_id, url: 'https://mmbiz.qpic.cn/media/' + id() + '/0' });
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
  function preview(title = '相册', tag = '#相册', extra = {}) {
    write(source, '# ' + title + '\n\n' + '我试了一次相册恢复，又对比了照片数量和拍摄日期。'.repeat(6) +
      (article ? '\n\n![相册](' + image + ')' : '\n\n' + tag));
    return createPreview(root, { ...options, ...extra }).manifest;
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
    const { root, state, add, preview, exec, write } = fixture(t, kind);
    if (kind === 'article') {
      const { source, summary, cover, author } = JSON.parse(readFileSync(join(root, add.manifest)));
      const themeFile = '.tmp/write-skills/themes/selected.json';
      const theme = JSON.parse(readFileSync(new URL('../plugins/write-skills/skills/write/assets/themes/technical-blog.json', import.meta.url)));
      theme.styles.root = 'color:#345789;font-size:16px;line-height:1.8';
      mkdirSync(join(root, '.tmp/write-skills/themes'), { recursive: true });
      write(themeFile, JSON.stringify(theme));
      const selected = { kind, source, summary, cover, author, themeFile };
      const { themeSha256 } = createPreview(root, selected);
      add.manifest = createPreview(root, { ...selected, accepted: true, themeSha256 }).manifest;
      mkdirSync(join(root, '.write/styles'), { recursive: true });
      write('.write/styles/another.json', JSON.stringify({ ...theme, styles: { ...theme.styles, root: 'color:#123123' } }));
      write('.write/config.json', JSON.stringify({ schemaVersion: 1, style: { articleTheme: 'another' } }));
    }
    rmSync(join(root, '.tmp'), { recursive: true, force: true });
    const plan = await prepare(root, add);
    assert.equal((await exec(plan)).state, 'verified');
    if (kind === 'article') assert.match(state.remote.content, /color:#345789/);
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

for (const confirmed of [false, true]) {
  test('回执保存失败时保留首次错误和草稿新建状态，' + (confirmed ? '回读不符' : '响应丢失'), async t => {
    const { root, state, add, exec, receipt } = fixture(t, 'photos');
    const plan = await prepare(root, add);
    state.lost = !confirmed;
    state.reverse = confirmed;
    state.onRequest = route => {
      if (route === (confirmed ? 'draft/get' : 'draft/add')) {
        mkdirSync(join(root, '.write/publishing/receipts/' + plan.planSha256 + '.json.write-lock'));
      }
    };
    await assert.rejects(exec(plan), error => {
      assert.match(error.message, confirmed ? /回读/ : /请求结果不明/);
      assert.match(error.message, /回执未能保存/);
      assert.match(error.message, confirmed ? /已确认新建/ : /未确认新建/);
      assert.doesNotMatch(error.message, /PRIVATE_DIAGNOSTIC|write-lock/);
      return true;
    });
    const before = receipt(plan);
    assert.equal(JSON.parse(before).operations.at(-1).status, confirmed ? 'succeeded' : 'pending');
    await assert.rejects(exec(plan), /禁止重放/);
    assert.equal(receipt(plan), before);
    assert.equal(state.writes.filter(route => route === 'draft/add').length, 1);
  });
}

for (const phase of ['writing', 'acknowledged', 'verified']) {
  test('草稿回执写盘中断，保留最后可信状态 ' + phase, async t => {
    const { root, state, add, exec, receipt } = fixture(t, 'article');
    const plan = await prepare(root, add);
    const path = join(root, '.write/publishing/receipts/' + plan.planSha256 + '.json');
    const rename = fs.renameSync;
    let failed = false;
    t.mock.method(fs, 'renameSync', (from, to) => {
      if (!failed && to === path) {
        const data = JSON.parse(readFileSync(from, 'utf8'));
        if (data.state === phase && data.operations.at(-1)?.route === 'draft/add') {
          failed = true;
          throw new Error('PRIVATE_DIAGNOSTIC');
        }
      }
      return rename(from, to);
    });
    const messages = { writing: /请求未发送/, acknowledged: /已确认新建/, verified: /回读一致/ };
    await assert.rejects(exec(plan), error => {
      assert.match(error.message, messages[phase]);
      assert.doesNotMatch(error.message, /PRIVATE_DIAGNOSTIC/);
      return true;
    });
    assert.ok(failed);
    const saved = JSON.parse(receipt(plan));
    assert.equal(saved.operations.some(op => op.route === 'draft/add'), phase !== 'writing');
    if (phase === 'verified') assert.equal(saved.state, 'acknowledged');
    await assert.rejects(exec(plan), /禁止重放/);
    assert.equal(state.writes.filter(route => route === 'draft/add').length, phase === 'writing' ? 0 : 1);
  });
}

test('上传被拒且停止回执未能保存时仍报告微信错误码', async t => {
  const { root, state, add, exec } = fixture(t, 'photos');
  const plan = await prepare(root, add);
  state.deny = true;
  state.onRequest = route => {
    if (route === 'material/add_material') {
      mkdirSync(join(root, '.write/publishing/receipts/' + plan.planSha256 + '.json.write-lock'));
    }
  };
  await assert.rejects(exec(plan), /微信接口错误码 123.*回执未能保存.*未确认新建/);
  await assert.rejects(exec(plan), /禁止重放/);
  assert.deepEqual(state.writes, ['material/add_material']);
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
    '--service-fingerprint', add['service-fingerprint'], '--comments', 'fans')).stdout);
  assert.equal(plan.comments, 'fans');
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

test('发表分页按组计数，缺失的删除和更新时间保留未知状态', async () => {
  const page = await publications({ account, request: async () => ({
    total_count: 27, item_count: 2, item: [
      { update_time: 1780000000, content: { news_item: [{ title: '头条', is_deleted: false }, { title: '次条', is_deleted: 1 }] } },
      { content: { news_item: [{ title: '历史文章' }] } },
    ],
  }) }, { offset: '20', count: '2' });
  assert.deepEqual(page, { account, offset: 20, size: 2, total: 27, articles: [
    { title: '头条', updatedAt: 1780000000, deleted: false },
    { title: '次条', updatedAt: 1780000000, deleted: true },
    { title: '历史文章', updatedAt: null, deleted: null },
  ] });
  await assert.rejects(publications({ request: async () => ({ total_count: 1, item_count: 1, item: [] }) }, {}));
});

test('按日查询区分延迟、没有文章和请求被拒绝', async () => {
  const date = '2026-11-01';
  for (const [is_delay, titles] of [['false', ['头条', '次条']], [false, []], [true, []]]) {
    const list = titles.map(title => ({ title, ref_date: date }));
    const result = await publications({ account, publishedOn: async () => ({ is_delay, list }) }, { date });
    assert.deepEqual(result, { account, date, delayed: is_delay === true, articles: titles.map(title => ({ title, publishedOn: date })) });
  }
  const denied = new Error('权限不足');
  await assert.rejects(publications({ publishedOn() { throw denied; } }, { date }), error => error === denied);
  await assert.rejects(publications({ publishedOn: async () => ({ is_delay: 'unknown', list: [] }) }, { date }));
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

for (const kind of ['article', 'photos']) {
  test(kind + ' 新建评论设置写进计划，更新只能沿用', async t => {
    const { root, state, add, exec } = fixture(t, kind);
    await assert.rejects(prepare(root, { ...add, comments: 'other' }), /评论/);
    await assert.rejects(prepare(root, { ...add, 'clear-author': true }), /署名/);
    assert.deepEqual(state.calls, []);
    for (const [comments, open, fans] of [[undefined, 0, 0], ['off', 0, 0], ['all', 1, 0], ['fans', 1, 1]]) {
      const plan = await prepare(root, { ...add, comments });
      assert.equal(plan.comments, comments ?? 'off');
      assert.equal(JSON.parse(readFileSync(join(root, plan.plan))).comments, plan.comments);
      await exec(plan);
      assert.deepEqual([state.remote.need_open_comment, state.remote.only_fans_can_comment], [open, fans]);
    }
    const update = { ...add, action: 'update', target: state.target };
    await assert.rejects(prepare(root, { ...update, comments: 'off' }), /评论/);
    if (kind === 'photos') await assert.rejects(prepare(root, { ...update, 'clear-author': true }), /署名/);
    await exec(await prepare(root, update));
    assert.equal(state.remote.only_fans_can_comment, 1);
    state.remote.need_open_comment = 0;
    await assert.rejects(prepare(root, update), /评论/);
  });
}

test('文章更新区分保留、改写和清空署名，旧署名不进入计划', async t => {
  const { root, state, add, preview, exec } = fixture(t, 'article');
  state.remote = { ...existingArticle(), author: '原署名' };
  const options = { ...add, action: 'update', target: state.target };
  await assert.rejects(prepare(root, { ...options, 'clear-author': true }), /署名/);
  for (const author of [' ', ' 作者', '作者 ', '作者\n名字']) {
    assert.throws(() => preview('新题', '', { author }), /署名/);
  }
  assert.deepEqual(state.calls, []);
  for (const [mode, author, expected] of [['preserve', '', '原署名'], ['set', '新署名', '新署名'], ['clear', '', '']]) {
    const manifest = preview('改题' + mode, '', { author });
    const plan = await prepare(root, { ...options, manifest, 'clear-author': mode === 'clear' });
    assert.equal(plan.authorMode, mode);
    const bytes = readFileSync(join(root, plan.plan), 'utf8');
    assert.equal(JSON.parse(bytes).authorMode, mode);
    assert.ok(!bytes.includes('原署名'));
    await exec(plan);
    assert.equal(state.remote.author, expected);
  }
});

test('异常旧署名不能静默沿用，明确更换或清空时允许修复普通空白', async t => {
  const { root, state, add, exec, preview } = fixture(t, 'article');
  const update = { ...add, action: 'update', target: state.target };
  state.remote = { ...existingArticle(), author: ' 旧署名 ' };
  const manifest = preview('新题', '', { author: '' });
  await assert.rejects(prepare(root, { ...update, manifest }), /署名/);
  assert.deepEqual(state.writes, []);
  await exec(await prepare(root, { ...update, manifest, 'clear-author': true }));
  assert.equal(state.remote.author, '');
  state.remote.author = ' ';
  await exec(await prepare(root, { ...update, manifest: preview('改题', '', { author: '已确认' }) }));
  assert.equal(state.remote.author, '已确认');
});

test('署名、评论决策被改动不能领取计划，回读也须完整匹配', async t => {
  const { root, state, add, exec, write, receipt } = fixture(t, 'article');
  state.remote = existingArticle();
  for (const [options, changed] of [[add, { comments: 'fans' }],
    [{ ...add, target: state.target, action: 'update' }, { authorMode: 'clear' }]]) {
    const plan = await prepare(root, options);
    const data = JSON.parse(readFileSync(join(root, plan.plan)));
    write(plan.plan, JSON.stringify({ ...data, ...changed }, null, 2) + '\n');
    await assert.rejects(exec(plan), /散列/);
  }
  assert.deepEqual(state.writes, []);
  for (const field of ['author', 'need_open_comment']) {
    const plan = await prepare(root, add);
    state.onRequest = route => {
      if (route === 'draft/get') state.remote[field] = field === 'author' ? '其他' : 1;
    };
    await assert.rejects(exec(plan), /回读/);
    assert.equal(JSON.parse(receipt(plan)).state, 'stopped');
    await assert.rejects(exec(plan), /禁止重放/);
  }
});

test('封面只剔除明确的 16_9 全零占位，真实裁切禁止套到新图', async t => {
  const { root, state, add, exec } = fixture(t, 'article');
  const options = { ...add, action: 'update', target: state.target };
  const zero = { ratio: '16_9', x1: 0, y1: '0', x2: 0, y2: '0' };
  const crop = { ratio: '1_1', x1: '0', y1: '0', x2: '1', y2: '1' };
  const original = existingArticle();
  const withCrops = (...crops) => ({ ...original, cover_info: { crop_percent_list: crops } });
  for (const bad of [[zero, zero], [{ ...zero, x2: '1' }], [{ ...zero, x1: false }],
    [{ ...zero, source: 'unknown' }], [{ ...zero, ratio: '1_1' }], [{ ...zero, y1: undefined }], [zero, crop]]) {
    state.remote = withCrops(...bad);
    await assert.rejects(prepare(root, options), /裁切/);
  }
  const sameCover = { route: 'reuse', mediaId: original.thumb_media_id };
  assert.equal(baseline(withCrops(zero, crop), { assets: [sameCover] }).title, original.title);
  assert.throws(() => baseline(withCrops(crop), { assets: [{ ...sameCover, mediaId: id() }] }), /裁切/);
  assert.equal(compareFields(withCrops(zero, crop)).sha256, compareFields(withCrops(crop)).sha256);
  assert.notEqual(compareFields(withCrops(zero, crop)).sha256, compareFields(original).sha256);
  state.remote = { ...original, cover_info: { unknown: 'old' } };
  await assert.rejects(prepare(root, options), /裁切/);
  state.remote = withCrops(zero);
  const plan = await prepare(root, options);
  state.remote = withCrops(crop);
  await assert.rejects(exec(plan), /裁切|基线/);
  assert.deepEqual(state.writes, []);
  state.remote = withCrops(zero);
  await exec(plan);
  assert.equal(state.remote.cover_info, undefined);
  assert.equal(compareFields({ ...state.remote, cover_info: withCrops(zero).cover_info }).sha256, compareFields(state.remote).sha256);
});

test('贴图更新也必须核对首图和旧裁切，异常时不得上传', async t => {
  const { root, state, add, exec } = fixture(t, 'photos');
  await exec(await prepare(root, add));
  const previous = state.remote;
  state.writes.length = 0;
  const options = { ...add, action: 'update', target: state.target };
  const crop = { ratio: '1_1', x1: '0', y1: '0', x2: '1', y2: '1' };
  const zero = { ratio: '16_9', x1: '0', y1: 0, x2: 0, y2: '0' };
  const withCrop = c => ({ ...previous, cover_info: { crop_percent_list: [c] } });
  for (const c of [crop, { ...zero, x2: '0.8' }, { ...crop, extra: 'unsupported' }]) {
    state.remote = withCrop(c);
    await assert.rejects(prepare(root, options), /裁切/);
  }
  const reuse = previous.image_info.image_list.map(row => ({ route: 'reuse', mediaId: row.image_media_id }));
  assert.equal(baseline(withCrop(crop), { assets: reuse }).title, previous.title);
  assert.throws(() => baseline(withCrop(crop), { assets: [...reuse].reverse() }), /裁切/);
  assert.deepEqual(state.writes, []);
  state.remote = withCrop(zero);
  const plan = await prepare(root, options);
  await exec(plan);
  assert.equal(state.remote.cover_info, undefined);
});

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
    { author: {} }, { author: 'password=private' },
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
  await assert.rejects(prepare(root, options), /裁切/);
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

test('按日期只查单日发表统计，核对延迟和日期，不混用更新时间或分页', async t => {
  const { home, root, add } = fixture(t, 'article');
  const cli = wechatCLI(home, root);
  const date = '2026-02-28';
  const list = (...args) => cli('list', '--service-fingerprint', add['service-fingerprint'], '--date', ...args);
  const result = JSON.parse((await list(date, '--title', '相册')).stdout);
  assert.deepEqual(result, { account, date, delayed: true, articles: [{ title: '相册', publishedOn: date }] });
  await assert.rejects(list('2026-02-29'), /日期/);
  await assert.rejects(list(date, '--offset', '0'), /分页/);
  await assert.rejects(list(date, '--count', '1'), /分页/);
  const report = (row, delay) => publications({ publishedOn: async () => ({ list: [row], is_delay: delay }) }, { date });
  await assert.rejects(report({ title: '相册', update_time: 1234 }, false));
  await assert.rejects(report({ title: '相册', ref_date: '2026-02-27' }, false));
  await assert.rejects(report({ title: '相册', ref_date: date }, 0));
  assert.equal((await report({ title: 'password=private', ref_date: date }, 'false')).articles[0].title, '（标题已隐藏）');
});

for (const kind of ['photos', 'article']) {
  test(kind + ' changed config invalidates the live plan but permits a fresh verified-source plan', async t => {
    const { root, state, add, exec, receipt, configure } = fixture(t, kind);
    const first = await prepare(root, add);
    await exec(first);
    const saved = receipt(first);
    const photos = kind === 'photos';
    if (!photos) state.remote.thumb_media_id = '';
    const options = { ...add, action: 'update', target: state.target,
      [photos ? 'reuse-from' : 'restore-cover']: first.planSha256 };
    const pending = await prepare(root, options);
    state.calls.length = 0;
    state.writes.length = 0;
    const config = join(root, '.write/.env');
    if (photos) utimesSync(config, 12345, 12345);
    else appendFileSync(config, '\nDOUBAO_TTS_API_KEY=' + id());
    await assert.rejects(exec(pending), /已变化/);
    assert.deepEqual(state.calls, []);

    const freshOptions = dir => ({ ...options, 'service-fingerprint': inspectService(dir, 'wechat').fingerprint });
    const fresh = await prepare(root, freshOptions(root));
    assert.deepEqual(fresh.uploads.map(item => item.route), photos ? Array(3).fill('reuse') : ['preserve', 'reuse']);
    assert.equal((await exec(fresh)).state, 'verified');
    assert.deepEqual(state.writes, ['draft/update']);
    assert.equal(receipt(first), saved);

    const other = root + '-copy';
    cpSync(root, other, { recursive: true });
    const calls = state.calls.length;
    const previewOptions = JSON.parse(readFileSync(join(root, add.manifest), 'utf8'));
    const otherPreview = createPreview(other, { ...previewOptions, accepted: true });
    await assert.rejects(prepare(other, { ...freshOptions(other), manifest: otherPreview.manifest }), /完整 verified/);
    configure('wx' + randomUUID().replaceAll('-', '').slice(0, 16));
    await assert.rejects(prepare(root, freshOptions(root)), /完整 verified/);
    assert.equal(state.calls.length, calls);
  });
}

test('legacy verified receipts require the unchanged configuration fingerprint', async t => {
  const { root, state, add, exec, receipt, write } = fixture(t, 'photos');
  const first = await prepare(root, add);
  await exec(first);
  const legacy = JSON.parse(readFileSync(join(root, first.plan), 'utf8'));
  delete legacy.accountIdentity;
  const bytes = JSON.stringify(legacy, null, 2) + '\n';
  const hash = createHash('sha256').update(bytes).digest('hex');
  write('.write/publishing/plans/' + hash + '.json', bytes);
  write('.write/publishing/receipts/' + hash + '.json', JSON.stringify({ ...JSON.parse(receipt(first)), planSha256: hash }));
  const options = { ...add, action: 'update', target: state.target, 'reuse-from': hash };
  const read = () => check(root, { account, 'plan-sha256': hash });
  assert.equal((await read()).state, 'matched');
  assert.ok((await prepare(root, options)).uploads.every(asset => asset.route === 'reuse'));
  appendFileSync(join(root, '.write/.env'), '\n# formatting only');
  const calls = state.calls.length;
  await assert.rejects(read());
  await assert.rejects(prepare(root, { ...options, 'service-fingerprint': inspectService(root, 'wechat').fingerprint }),
    /完整 verified/);
  assert.equal(state.calls.length, calls);
});

test('七张贴图仅改配文复用全部，后续只上传新字节，历史回执保持原样', async t => {
  const { root, state, add, preview, exec, receipt, write } = fixture(t, 'photos');
  for (let i = 4; i <= 7; i++) write('works/photos/demo/0' + i + '.png', png(i));
  const first = await prepare(root, { ...add, manifest: preview() });
  await exec(first);
  const initial = receipt(first);
  const original = structuredClone(state.remote);
  const options = { ...add, action: 'update', target: state.target, 'reuse-from': first.planSha256 };
  state.writes.length = 0;
  const update = await prepare(root, { ...options, manifest: preview('相册', '#照片') });
  assert.deepEqual(update.uploads.map(x => x.route), Array(7).fill('reuse'));
  assert.equal((await exec(update)).state, 'verified');
  assert.equal(state.calls.filter(route => route === 'material/get_material').length, 14);
  assert.deepEqual(state.writes, ['draft/update']);
  assert.equal(state.calls.at(-1), 'draft/get');
  assert.deepEqual(state.remote.image_info, original.image_info);
  assert.equal(state.remote.title, original.title);
  assert.notEqual(state.remote.content, original.content);
  assert.equal(receipt(first), initial);
  await assert.rejects(exec(update), /禁止重放/);

  write('works/photos/demo/04.png', png(42));
  const mixed = await prepare(root, { ...options, manifest: preview(), 'reuse-from': update.planSha256 });
  assert.equal(mixed.uploads.filter(x => x.route === 'reuse').length, 6);
  assert.equal((await exec(mixed)).state, 'verified');
  assert.deepEqual(state.writes, ['draft/update', 'material/add_material', 'draft/update']);
  assert.notEqual(state.remote.image_info.image_list[3].image_media_id, original.image_info.image_list[3].image_media_id);
  assert.equal((await prepare(root, { ...options, manifest: preview('新标题'), 'reuse-from': mixed.planSha256 }))
    .uploads.filter(x => x.route === 'reuse').length, 7);
});

test('重复图按出现顺序分别核验同字节的不同素材，改配文不改变任一标识', async t => {
  const { root, state, add, preview, exec, write } = fixture(t, 'photos');
  write('works/photos/demo/03.png', png());
  const first = await prepare(root, { ...add, manifest: preview() });
  await exec(first);
  const ids = () => state.remote.image_info.image_list.map(row => row.image_media_id);
  const original = ids();
  assert.notEqual(original[0], original[2]);
  state.writes.length = 0;
  const options = { ...add, action: 'update', target: state.target, 'reuse-from': first.planSha256 };
  const update = await prepare(root, { ...options, manifest: preview('相册', '#照片') });
  assert.deepEqual(state.imageReads, original);
  assert.equal((await exec(update)).state, 'verified');
  assert.deepEqual(state.imageReads, [...original, ...original]);
  assert.deepEqual(state.writes, ['draft/update']);
  assert.deepEqual(ids(), original);

  write('works/photos/demo/04.png', png());
  const extra = await prepare(root, { ...options, manifest: preview(), 'reuse-from': update.planSha256 });
  assert.deepEqual(extra.uploads.map(row => row.route), ['reuse', 'reuse', 'reuse', 'material/add_material?type=image']);
});

test('素材复用只认同一目标的已核验回执，拒绝倒序、字节变化、伪造长度或类型及读图时基线漂移', async t => {
  const { root, state, add, preview, exec, write, receipt } = fixture(t, 'photos');
  const first = await prepare(root, add);
  await exec(first);
  const before = state.writes.length;
  const calls = state.calls.length;
  const options = { ...add, action: 'update', target: state.target, 'reuse-from': first.planSha256,
    manifest: preview('新标题') };
  await assert.rejects(prepare(root, { ...options, target: id() }), /verified/);
  await assert.rejects(prepare(root, { ...options, 'restore-cover': first.planSha256 }), /只能选择/);
  assert.equal(state.calls.length, calls);
  state.reverse = true;
  await assert.rejects(prepare(root, options), /基线/);
  state.reverse = false;
  const update = await prepare(root, options);
  for (const response of [
    image => new Response(new Uint8Array(image.size), { headers: { 'content-type': 'image/png' } }),
    image => new Response(image, { headers: { 'content-type': 'image/jpeg' } }),
    image => new Response(image, { headers: { 'content-length': image.size + 1 } }),
    image => new Response(image, { headers: { 'content-length': 10 * 1024 * 1024 } }),
    () => Response.json({ errcode: 123, errmsg: 'PRIVATE_DIAGNOSTIC' }),
  ]) {
    state.imageResponse = response;
    await assert.rejects(prepare(root, options), /永久图片/);
    await assert.rejects(exec(update), /永久图片/);
  }
  state.imageResponse = undefined;
  state.onRequest = route => { if (route === 'material/get_material') state.drift = true; };
  await assert.rejects(exec(update), /基线/);
  assert.throws(() => receipt(update), { code: 'ENOENT' });
  state.drift = false;
  const receiptPath = '.write/publishing/receipts/' + first.planSha256 + '.json';
  const saved = receipt(first);
  write(receiptPath, saved + ' ');
  await assert.rejects(exec(update), /已变化/);
  write(receiptPath, JSON.stringify({ ...JSON.parse(saved), state: 'stopped' }));
  await assert.rejects(prepare(root, options), /verified/);
  assert.equal(state.writes.length, before);
});

test('仅恢复缺失的独立封面，保留服务端原始正文，拒绝冲突及读回正文变化', async t => {
  const { root, state, add, exec, receipt } = fixture(t, 'article');
  const first = await prepare(root, add);
  await exec(first);
  const saved = receipt(first);
  const cover = state.remote.thumb_media_id;
  const options = { ...add, action: 'update', target: state.target, 'restore-cover': first.planSha256 };
  await assert.rejects(prepare(root, { ...options, 'clear-author': true }), /署名/);
  state.writes.length = 0;
  state.remote.thumb_media_id = id();
  await assert.rejects(prepare(root, options), /已有封面/);
  state.remote.thumb_media_id = '';
  const content = '<section>' + state.remote.content + '</section>';
  state.remote.content = content + '他人修改';
  await assert.rejects(prepare(root, options), /基线/);
  state.remote.content = content;
  const plan = await prepare(root, options);
  assert.deepEqual(plan.uploads.map(x => x.route), ['preserve', 'reuse']);
  state.remote.content += ' ';
  await assert.rejects(exec(plan), /基线/);
  state.remote.content = content;
  assert.equal((await exec(plan)).state, 'verified');
  assert.deepEqual(state.writes, ['draft/update']);
  assert.equal(state.remote.thumb_media_id, cover);
  assert.equal(state.remote.content, content);
  assert.equal(receipt(first), saved);
  state.remote.content += ' ';
  await assert.rejects(check(root, { account, 'plan-sha256': plan.planSha256 }), /回读/);
  await assert.rejects(exec(plan), /禁止重放/);
  assert.deepEqual(state.writes, ['draft/update']);
});

test('恢复封面先核对当前正文 GIF，准备和写前均拒绝转码或失效，写后仍核对', async t => {
  const { root, state, add, exec, receipt } = fixture(t, 'article', true);
  const first = await prepare(root, add);
  await exec(first);
  state.writes.length = 0;
  state.remote.thumb_media_id = '';
  state.remote.content = state.remote.content.replace('/0"', '/640?wx_fmt=gif"');
  const options = { ...add, action: 'update', target: state.target, 'restore-cover': first.planSha256 };
  const reads = [];
  state.cdnResponse = url => {
    reads.push(url);
    return new Response(png(), { headers: { 'Content-Type': 'image/png' } });
  };
  await assert.rejects(prepare(root, options));
  assert.match(reads[0], /640\?wx_fmt=gif$/);
  state.cdnResponse = undefined;
  const plan = await prepare(root, options);
  state.cdnResponse = () => new Response(gif.subarray(0, -1), { headers: { 'Content-Type': 'image/gif' } });
  await assert.rejects(exec(plan), /GIF/);
  state.cdnResponse = undefined;
  state.cdnDown = true;
  await assert.rejects(exec(plan), /CDN.*只读/);
  assert.throws(() => receipt(plan), { code: 'ENOENT' });
  assert.deepEqual(state.writes, []);
  state.cdnDown = false;
  state.onRequest = route => { if (route === 'draft/update') state.cdnDown = true; };
  await assert.rejects(exec(plan), /已确认更新.*CDN.*check/);
  state.cdnDown = false;
  assert.equal((await check(root, { account, 'plan-sha256': plan.planSha256 })).state, 'matched');
  assert.equal(JSON.parse(receipt(plan)).state, 'stopped');
  await assert.rejects(exec(plan), /禁止重放/);
  assert.deepEqual(state.writes, ['draft/update']);
});

test('普通文章更新可复用封面，响应丢失只读复核，不自动重发', async t => {
  const { root, state, add, preview, exec, receipt } = fixture(t, 'article');
  const first = await prepare(root, add);
  await exec(first);
  const update = await prepare(root, { ...add, action: 'update', target: state.target,
    manifest: preview('新标题'), 'reuse-from': first.planSha256 });
  state.writes.length = 0;
  state.lost = true;
  await assert.rejects(exec(update));
  const saved = receipt(update);
  assert.equal(JSON.parse(saved).operations.at(-1).status, 'uncertain');
  assert.equal((await check(root, { account, 'plan-sha256': update.planSha256 })).state, 'matched');
  await assert.rejects(exec(update), /禁止重放/);
  assert.equal(receipt(update), saved);
  assert.deepEqual(state.writes, ['media/uploadimg', 'draft/update']);
});

for (const layout of ['scroll-image', 'frame-image']) {
  test(layout + ' survives URL substitution and must still work in the returned draft', async t => {
    const { root, add, state, preview, exec, receipt } = fixture(t, 'article');
    const scroll = layout === 'scroll-image';
    const manifest = preview('图解', '', scroll ? { scrollImage: 'image.png' } : { frameImages: true });
    const first = await prepare(root, { ...add, manifest });
    await exec(first);
    const html = state.remote.content;
    const style = scroll ? 'overflow-y:auto' : 'border:1px solid';
    assert.ok(html.includes(style));
    assert.match(html, /<img src="https:\/\/mmbiz\.qpic\.cn/);
    const read = () => check(root, { account, 'plan-sha256': first.planSha256 });
    state.remote.content = html.replace(style, 'opacity:1').replace('alt="', 'alt="' + style);
    await assert.rejects(read(), /排版/);
    state.remote.content = html.replace(scroll ? 'overflow-x:hidden' : 'border-radius:8px',
      scroll ? 'overflow-x:hidden;overflow:hidden' : 'border-radius:8px;border-style:none');
    await assert.rejects(read(), /排版/);
    state.remote.content = html.replace(style, scroll ? 'overflow-y: auto' : 'border: 1px solid');
    assert.equal((await read()).state, 'matched');
    let strip = false;
    state.onRequest = route => {
      if (route === 'draft/add') strip = true;
      if (strip && route === 'draft/get') state.remote.content = state.remote.content.replace(style, 'opacity:1');
    };
    const second = await prepare(root, { ...add, manifest });
    await assert.rejects(exec(second), /排版/);
    assert.equal(JSON.parse(receipt(second)).state, 'stopped');
    await assert.rejects(exec(second), /禁止重放/);
  });
}

test('opted-in body reuse checks the source draft, downloads the actual image and does not reupload', async t => {
  const { root, add, state, preview, exec, receipt, write } = fixture(t, 'article');
  const first = await prepare(root, add);
  await exec(first);
  const saved = receipt(first);
  const original = state.remote.content.match(/<img src="([^"]+)"/)[1];
  const previous = state.target;
  const options = { ...add, 'reuse-body': true, 'reuse-from': first.planSha256, manifest: preview('图解') };
  const reads = [];
  state.cdnResponse = url => {
    reads.push(url);
    return new Response(png(55), { headers: { 'Content-Type': 'image/png' } });
  };
  const proposed = await prepare(root, options);
  assert.equal(proposed.action, 'add');
  assert.equal(proposed.target, null);
  assert.deepEqual(proposed.uploads.map(i => i.route), ['reuse', 'reuse']);
  assert.ok(!readFileSync(join(root, proposed.plan), 'utf8').includes('https://'));
  assert.deepEqual(reads, [original]);
  state.writes.length = 0;
  state.onRequest = route => { if (route === 'draft/add') state.target = id(); };
  const result = await exec(proposed);
  assert.notEqual(result.target, previous);
  assert.deepEqual(state.writes, ['draft/add']);
  assert.ok(reads.length >= 3 && reads.every(url => url === original));
  assert.equal(receipt(first), saved);
  assert.ok(state.remote.content.includes(original));
  state.writes.length = 0;
  write('works/article/demo/cover.png', png(71));
  const next = await prepare(root, { ...options, manifest: preview('图解二'), 'reuse-from': proposed.planSha256,
    action: 'update', target: result.target });
  assert.deepEqual(next.uploads.map(i => i.route), ['reuse', 'material/add_material?type=image']);
  await exec(next);
  assert.deepEqual(state.writes, ['material/add_material', 'draft/update']);
});

test('body or source drift never degrades to upload and the old receipt stays untouched', async t => {
  const { root, add, state, preview, exec, receipt, write } = fixture(t, 'article');
  const first = await prepare(root, add);
  await exec(first);
  state.writes.length = 0;
  const opts = { ...add, 'reuse-body': true, 'reuse-from': first.planSha256, manifest: preview('图解') };
  const correct = () => new Response(png(55), { headers: { 'Content-Type': 'image/png' } });
  state.cdnResponse = correct;
  const pending = await prepare(root, opts);
  for (const bad of [
    () => new Response(png(), { headers: { 'Content-Type': 'image/png' } }),
    () => new Response(png(55), { headers: { 'Content-Type': 'image/jpeg' } }),
    () => new Response(png(55), { headers: { 'Content-Type': 'image/png', 'Content-Length': '11' } }),
    () => new Response(null, { status: 302, headers: { Location: 'https://example.org' } }),
  ]) {
    state.cdnResponse = bad;
    await assert.rejects(prepare(root, opts));
    await assert.rejects(exec(pending));
  }
  state.cdnResponse = correct;
  state.drift = true;
  await assert.rejects(exec(pending), /基线/);
  state.drift = false;
  const saved = receipt(first);
  write('.write/publishing/receipts/' + first.planSha256 + '.json', saved + ' ');
  await assert.rejects(exec(pending), /已变化/);
  assert.throws(() => receipt(pending), { code: 'ENOENT' });
  assert.deepEqual(state.writes, []);
});

test('new photo drafts reuse only the expressly selected verified source in the same account', async t => {
  const { root, state, add, exec, preview, receipt, write } = fixture(t, 'photos');
  const first = await prepare(root, add);
  await exec(first);
  const original = state.target, originalReceipt = receipt(first);
  state.writes.length = 0;
  write('works/photos/demo/02.png', png(73));
  const options = { ...add, 'reuse-from': first.planSha256, manifest: preview('另一篇') };
  await assert.rejects(prepare(root, { ...options, 'reuse-body': true }));
  await assert.rejects(prepare(root, { ...add, 'restore-cover': first.planSha256 }));
  const next = await prepare(root, options);
  assert.deepEqual(next.uploads.map(a => a.route), ['reuse', 'material/add_material?type=image', 'reuse']);
  state.onRequest = route => { if (route === 'draft/add') state.target = id(); };
  const result = await exec(next);
  assert.deepEqual(state.writes, ['material/add_material', 'draft/add']);
  assert.notEqual(result.target, original);
  assert.equal(receipt(first), originalReceipt);
});

test('transcoded GIFs need explicit comparison, with a frame check on upload, read-back and reuse', async t => {
  const { root, state, add, exec, receipt } = fixture(t, 'article', true);
  // Comment extension changes the bytes, never the animation.
  const converted = Buffer.concat([gif.subarray(0, -1), Buffer.from([0x21,0xfe,1,65,0,0x3b])]);
  const reply = bytes => () => new Response(bytes, { headers: { 'content-type': 'image/gif' } });
  state.cdnResponse = reply(converted);
  const strict = await prepare(root, add);
  await assert.rejects(exec(strict), /GIF/);
  assert.deepEqual(state.writes, ['material/add_material']);
  state.writes.length = 0;
  const opts = { ...add, 'allow-gif-transcode': true, 'recover-gif': strict.planSha256 };
  const recovered = await prepare(root, opts);
  assert.equal(recovered.allowGifTranscode, true);
  await exec(recovered);
  assert.deepEqual(state.writes, ['material/add_material', 'draft/add']);
  const report = JSON.parse(receipt(recovered));
  assert.equal(report.comparisons.length, 1);
  assert.ok(report.comparisons.some(row => row.method === 'ffmpeg-rgba-framewise/v1'));
  state.writes.length = 0;
  const fresh = await prepare(root, { ...add, 'reuse-from': recovered.planSha256,
    'reuse-body': true, 'allow-gif-transcode': true });
  assert.deepEqual(fresh.uploads.map(a => a.route), ['reuse','reuse']);
  state.onRequest = route => { if (route === 'draft/add') state.target = id(); };
  await exec(fresh);
  assert.deepEqual(state.writes, ['draft/add']);
  const changed = Buffer.from(gif);
  changed[changed.lastIndexOf(Buffer.from('21f90400', 'hex')) + 4] = 60;
  state.cdnResponse = reply(changed);
  await assert.rejects(check(root, { account, 'plan-sha256': fresh.planSha256 }), /GIF/);
  await assert.rejects(prepare(root, { ...add, 'allow-gif-transcode': true, 'reuse-from': fresh.planSha256,
    'reuse-body': true }), /GIF/);
  assert.equal(receipt(recovered), JSON.stringify(report, null, 2) + '\n');
});

test('reuse and animation options reject incompatible inputs before the first request', async t => {
  const { root, state, add } = fixture(t, 'article');
  await assert.rejects(prepare(root, { ...add, 'reuse-body': true }));
  await assert.rejects(prepare(root, { ...add, 'allow-gif-transcode': true }));
  assert.deepEqual(state.calls, []);
});

test('a reused source draft cannot serve as evidence for a new draft', async t => {
  const { root, state, add, exec, receipt } = fixture(t, 'photos');
  const first = await prepare(root, add);
  await exec(first);
  const pending = await prepare(root, { ...add, 'reuse-from': first.planSha256 });
  state.writes.length = 0;
  await assert.rejects(exec(pending), /来源草稿/);
  assert.equal(JSON.parse(receipt(pending)).operations.at(-1).status, 'uncertain');
  await assert.rejects(check(root, { account, 'plan-sha256': pending.planSha256, target: state.target }), /来源草稿/);
  await assert.rejects(exec(pending), /禁止重放/);
  assert.deepEqual(state.writes, ['draft/add']);
});

test('cover recovery checks a retained scroll window before writing', async t => {
  const { root, state, add, preview, exec, receipt } = fixture(t, 'article');
  const manifest = preview('图解', '', { scrollImage: 'image.png' });
  const first = await prepare(root, { ...add, manifest });
  await exec(first);
  state.writes.length = 0;
  state.remote.thumb_media_id = '';
  const opts = { ...add, manifest, action: 'update', target: state.target, 'restore-cover': first.planSha256 };
  const pending = await prepare(root, opts);
  state.remote.content = state.remote.content.replace('overflow-y:auto', 'overflow-y:hidden');
  await assert.rejects(prepare(root, opts), /排版/);
  await assert.rejects(exec(pending), /排版/);
  assert.throws(() => receipt(pending), { code: 'ENOENT' });
  assert.deepEqual(state.writes, []);
});

test('read-only draft checks survive key rotation but still bind the project and AppID', async t => {
  const { root, state, add, exec, receipt, configure } = fixture(t, 'photos');
  const first = await prepare(root, add);
  await exec(first);
  const saved = receipt(first);
  const read = () => check(root, { account, 'plan-sha256': first.planSha256 });
  state.writes.length = 0;
  configure();
  assert.equal((await read()).state, 'matched');
  appendFileSync(join(root, '.write/.env'), '\nDOUBAO_TTS_API_KEY=' + id());
  assert.equal((await read()).state, 'matched');
  const calls = state.calls.length;
  configure('wx' + randomUUID().replaceAll('-', '').slice(0, 16));
  await assert.rejects(read(), /账号/);
  assert.equal(state.calls.length, calls);
  assert.equal(receipt(first), saved);
  assert.deepEqual(state.writes, []);
});

test('a failed response or truncated download is distinct from an image mismatch', async t => {
  const { root, state, add, exec, receipt } = fixture(t, 'article', true);
  const first = await prepare(root, add);
  await exec(first);
  const before = receipt(first);
  state.writes.length = 0;
  const read = () => check(root, { account, 'plan-sha256': first.planSha256 });
  for (const bad of [
    () => new Response('unavailable', { status: 503 }),
    () => new Response(gif.subarray(0, -1), { headers: { 'content-length': String(gif.length), 'content-type': 'image/gif' } }),
    () => new Response(null, { status: 200 })
  ]) {
    state.cdnResponse = bad;
    await assert.rejects(read(), /CDN.*只读/);
  }
  state.cdnResponse = () => new Response(png(), { headers: { 'content-type': 'image/png' } });
  await assert.rejects(read(), /GIF/);
  assert.equal(receipt(first), before);
  assert.deepEqual(state.writes, []);
});
