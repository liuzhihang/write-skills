import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { replaceIfCurrent, sha256 } from '../plugins/write-skills/skills/write/scripts/lib/paths.mjs';
import { canAdvanceChannel, isChannelState } from '../plugins/write-skills/skills/write/scripts/lib/progress.mjs';

const script = fileURLToPath(new URL('../plugins/write-skills/skills/write/scripts/catalog.mjs', import.meta.url));
const source = 'works/article/demo/article.md';
const channel = '公众号图文';
const record = ['record', '--kind', 'article', '--title', '相册', '--source', source, '--accepted'];
const query = ['progress', '--channel', channel];
const update = (revision, state, name = channel) =>
  ['progress', '--channel', name, '--source', source, '--state', state, '--revision', revision];

function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'catalog-')));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const root = path.join(dir, '空项目');
  fs.mkdirSync(root);
  const file = path.join(root, 'works/catalog.json');
  const main = path.join(root, source);
  const read = () => fs.readFileSync(file, 'utf8');
  function run(args, failure = false) {
    const before = fs.existsSync(file) ? read() : null;
    const result = spawnSync(process.execPath, [script, ...args, '--project-root', root],
      { cwd:dir, encoding:'utf8', env:{HOME:dir} });
    if (failure) {
      assert.equal(result.status, 1, args.join(' '));
      assert.equal(fs.existsSync(file) ? read() : null, before);
      return result.stderr || JSON.parse(result.stdout);
    }
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  function register() {
    fs.mkdirSync(path.dirname(main), { recursive:true });
    fs.writeFileSync(main, '# 相册\n正文');
    return run(record).revision;
  }
  return { root, file, main, read, run, register };
}

test('五态只允许同值或前进，两个终态不可互换', () => {
  const states = ['待确认', '未发', '草稿', '已发', '不发'];
  for (const [i, before] of states.entries()) {
    assert.equal(isChannelState(before), true);
    assert.equal(canAdvanceChannel(undefined, before), true);
    for (const [j, after] of states.entries()) {
      assert.equal(canAdvanceChannel(before, after), i === j || (i < 3 && i < j));
    }
  }
  for (const state of [null, 1, {}, '跳过', ' 未发', 'constructor']) {
    assert.equal(isChannelState(state), false);
    assert.equal(canAdvanceChannel(state, '已发'), false);
    assert.equal(canAdvanceChannel('未发', state), false);
  }
});

test('空项目不建目录，已登记作品按渠道查全表或按主稿筛选，未知不等于未发', t => {
  const { root, register, run, read } = setup(t);
  assert.deepEqual(run(query), { revision:'new', channel, works:[] });
  run([...query, '--source', source], true);
  run(update('new', '草稿'), true);
  assert.deepEqual(fs.readdirSync(root), []);
  register();
  const second = 'works/另篇.md';
  fs.writeFileSync(path.join(root, second), '另一篇');
  const { revision } = run(['record', '--kind', 'photos', '--source', second, '--title', '另篇', '--accepted']);
  const original = read();
  const works = [{ kind:'article', title:'相册', source, state:'待确认' },
    { kind:'photos', title:'另篇', source:second, state:'待确认' }];
  assert.deepEqual(run(query), { revision, channel, works });
  assert.deepEqual(run([...query, '--source', second]), { revision, channel, works:[works[1]] });
  assert.equal(read(), original);
  const changed = run(update(revision, '待确认'));
  assert.equal(changed.changed, true);
  assert.deepEqual(JSON.parse(read()).works[0].channels, { [channel]:'待确认' });
  assert.equal(JSON.parse(read()).works[1].channels, undefined);
});

test('只更新指定渠道，沿用其他字段，同值幂等，不用旧版本或不明确的参数写入', t => {
  const { file, run, read, register } = setup(t);
  register();
  const data = JSON.parse(read());
  data.extra = { custom:true };
  data.works[0].note = '留存';
  data.works[0].files[0].note = '初稿来源';
  fs.writeFileSync(file, JSON.stringify(data));
  const first = run(update(sha256(read()), '草稿', ' 公众号图文 '));
  assert.deepEqual(first, { revision:sha256(read()), changed:true, source, channel, state:'草稿' });
  const { revision } = run(update(first.revision, '已发', '公众号视频'));
  data.works[0].channels = { [channel]:'草稿', 公众号视频:'已发' };
  assert.deepEqual(JSON.parse(read()), data);
  assert.equal(run(record).changed, false);
  assert.equal(run(query).works[0].state, '草稿');
  const old = fs.statSync(file);
  assert.deepEqual(run(update(revision, '草稿')), { revision, changed:false, source, channel, state:'草稿' });
  assert.equal(fs.statSync(file).ino, old.ino);
  assert.equal(fs.statSync(file).mtimeMs, old.mtimeMs);
  const save = update(revision, '已发');
  for (const args of [
    update(first.revision, '草稿'), [...update(first.revision, '未发'), '--correct'],
    [...query, '--source', source, '--state', '已发'], [...query, '--state', '草稿', '--revision', revision],
    [...query, '--correct'], [...query, '--revision', revision], ['progress', '--source', source],
    [...record, '--state', '已发'], [...record, '--correct'], [...record, '--channel', channel],
    [...save, '--accepted'], [...save, '--source', source], [...save, '--state', '未发'],
    [...save, '--channel', '另一渠道'], [...save, '--revision', revision], ['list', '--correct'],
    [...update(revision, '无效'), '--correct'],
  ]) run(args, true);
  assert.match(run(update(revision, '未发'), true), /--correct/);
  assert.match(run(update(revision, '不发', '公众号视频'), true), /--correct/);
  const fixed = run([...update(revision, '不发', '公众号视频'), '--correct']);
  assert.equal(run([...update(fixed.revision, '未发'), '--correct']).state, '未发');
  assert.deepEqual(JSON.parse(read()).works[0].channels, { [channel]:'未发', 公众号视频:'不发' });
});

test('进度是按作品记录的历史，主稿变动须先复核登记，重登记不重置进度', t => {
  const { run, register, main, read } = setup(t);
  const { revision } = run(update(register(), '已发'));
  fs.writeFileSync(main, '# 相册\n修订内容');
  assert.deepEqual(run(['check'], true), { revision, changed:[source] });
  assert.equal(run(query).works[0].state, '已发');
  assert.match(run([...update(revision, '未发'), '--correct'], true), /check/);
  run(record, true);
  const newer = run([...record, '--revision', revision]);
  assert.deepEqual(run(['check']), { revision:newer.revision, changed:[] });
  assert.equal(run(query).works[0].state, '已发');
  assert.deepEqual(JSON.parse(read()).works[0].channels, { [channel]:'已发' });
  assert.equal(run(record).changed, false);
  assert.deepEqual(run(['list']).works, [{ kind:'article', title:'相册', source }]);
});

test('异常目录不覆盖，保留旧版缺少主稿记录时的修复入口', t => {
  const { run, file, read, register } = setup(t);
  register();
  const row = JSON.parse(read()).works[0];
  for (const bad of [
    { items:[] }, { items:[], works:[] }, { works:[row, row] }, { works:[null] },
    { works:[{ ...row, files:[...row.files, ...row.files] }] },
    { works:[{ ...row, files:[{ file:source, sha256:'损坏' }] }] },
    ...[[], null, '上传', { X:'未知' }, { ' X ':'已发' }, { ['__proto__']:'未发' }].map(channels =>
      ({ works:[{ ...row, channels }] })),
  ]) {
    fs.writeFileSync(file, JSON.stringify({ schemaVersion:1, ...bad }));
    const revision = sha256(read());
    run([...record, '--revision', revision], true);
    run([...update(revision, '未发'), '--correct'], true);
  }
  fs.writeFileSync(file, JSON.stringify({ schemaVersion:1, works:[{ source, files:[], note:'保留' }] }));
  assert.match(run(['check'], true), /缺少主稿/);
  assert.match(run(update(sha256(read()), '已发'), true), /缺少主稿/);
  run([...record, '--revision', sha256(read())]);
  assert.equal(JSON.parse(read()).works[0].note, '保留');
});

test('拒绝私密或歧义渠道、链接和草稿，出错时不回显敏感输入', t => {
  const { run, main, file, register, read } = setup(t);
  const revision = register();
  for (const key of ['', ' ', 'X\n', 'A\u2028B', 'A\tB', '__proto__', 'prototype', 'constructor', 'toString',
    'https://example.invalid', '../file', 'a\\b', 'token=synthetic', ['demo', 'example.invalid'].join('@')]) {
    const message = run(update(revision, '草稿', key), true);
    assert.doesNotMatch(message, /synthetic|example\.invalid/);
  }
  for (const target of [main, file]) {
    fs.renameSync(target, target + '.orig');
    for (const link of [fs.symlinkSync, fs.linkSync]) {
      link(target + '.orig', target);
      assert.match(run(update(revision, '已发'), true), /链接/);
      fs.unlinkSync(target);
    }
    fs.renameSync(target + '.orig', target);
  }
  const data = JSON.parse(read());
  data.works[0].source = data.works[0].files[0].file = 'drafts/demo.md';
  fs.writeFileSync(file, JSON.stringify(data));
  assert.match(run(update(sha256(read()), '已发').map(a => a === source ? 'drafts/demo.md' : a), true), /正式内容/);
});

test('保留旧项目的嵌套目录，新增作品也检查显式传入的版本', t => {
  const { root, read, register, run } = setup(t);
  const revision = register();
  const other = 'library/drafts/approved.md';
  fs.mkdirSync(path.dirname(path.join(root, other)), { recursive:true });
  fs.writeFileSync(path.join(root, other), '# 已验收的原稿');
  const add = record.map(value => value === source ? other : value);
  const before = read();
  assert.match(run([...add, '--revision', 'new'], true), /revision/);
  assert.deepEqual(read(), before);
  run([...add, '--revision', revision]);
  assert.equal(run(['list']).works.length, 2);
  assert.deepEqual(run(['check']).changed, []);
  assert.equal(run(query).works[1].state, '待确认');
});

test('按当前文件系统区分不同作品和同一主稿的路径别名', t => {
  const { root, file, read, register, run } = setup(t);
  const revision = register();
  const other = source.replace('article/demo', 'Article/DEMO');
  const alias = record.map(value => value === source ? other : value);
  const target = path.join(root, other);
  if (fs.existsSync(target)) {
    assert.match(run(alias, true), /list/);
    assert.match(run([...alias, '--revision', revision], true), /list/);
    const data = JSON.parse(read());
    data.works.push({ ...data.works[0], source:other, files:[{ ...data.works[0].files[0], file:other }] });
    fs.writeFileSync(file, JSON.stringify(data));
    assert.match(run(update(sha256(read()), '已发'), true), /重复/);
  } else {
    fs.mkdirSync(path.dirname(target), { recursive:true });
    fs.writeFileSync(target, '# 另一篇文章');
    assert.equal(run(alias).changed, true);
    assert.equal(run(['list']).works.length, 2);
  }
});

test('不移除其他写入者的锁，清理临时文件出错也释放自己的锁', t => {
  const { root, file, register, run, read } = setup(t);
  const revision = register();
  const lock = file + '.write-lock';
  fs.mkdirSync(lock);
  assert.match(run(update(revision, '草稿'), true), /write-lock/);
  assert.ok(fs.existsSync(lock));
  fs.rmdirSync(lock);
  t.mock.method(fs, 'unlinkSync', () => { throw Object.assign(new Error('I/O'), { code:'EACCES' }); });
  assert.throws(() => replaceIfCurrent(root, 'works/catalog.json', 'stale', null), { code:'EACCES' });
  t.mock.restoreAll();
  assert.equal(fs.existsSync(lock), false);
  assert.equal(sha256(read()), revision);
  assert.equal(run(update(revision, '草稿')).changed, true);
});
