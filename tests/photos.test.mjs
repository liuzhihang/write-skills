import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess, { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../plugins/write-skills/skills/write/scripts/lib/paths.mjs';
import { readCopy } from '../plugins/write-skills/skills/write/scripts/preview/inputs.mjs';
import { photoSet } from '../plugins/write-skills/skills/write/scripts/photos/photos.mjs';
import os from 'node:os';
import path from 'node:path';
import { packagePhotos } from '../plugins/write-skills/skills/write/scripts/photos/package.mjs';
import { createPreview, verifyPreview } from '../plugins/write-skills/skills/write/scripts/preview/preview.mjs';
import { runTool } from '../plugins/write-skills/skills/write/scripts/lib/services.mjs';

// Synthetic 3x4 and 4x3 color patterns, plus two 1x1 frames on a 3x4 canvas.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAAECAIAAADETxJQAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAIUlEQVR4nDXJMQoAAAiAQIX+/2WjIacDBQJj+E5WMrdQWnkSBw3ResJjAAAAAElFTkSuQmCC', 'base64');
const landscape = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAI0lEQVR4nB2IwQ0AMAiEuMTB6+So5UECAYR4Lj5epXY86XUcsIsKhmvMVqUAAAAASUVORK5CYII=', 'base64');
const gif = Buffer.from('47494638396103000400800000000000ffffff' +
  '21f904000a0000002c0000000001000100000202440100' + '21f904000a0000002c00000000010001000002024c0100' + '3b', 'hex');
const source = 'works/photos/demo/post.md';
const options = { kind: 'photos', source, accepted: true };
const cli = fileURLToPath(new URL('../plugins/write-skills/skills/write/scripts/photos/package.mjs', import.meta.url));

function hasDecoder() {
  try { return runTool('ffmpeg', ['-version']).status === 0; }
  catch (err) { if (err.code === 'BLOCKED') return false; throw err; }
}

function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'write-photos-'));
  const previous = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
    fs.rmSync(home, { recursive: true });
  });
  const root = path.join(home, 'project');
  const file = name => path.join(root, path.dirname(source), name);
  fs.mkdirSync(file(''), { recursive: true });
  const put = (name, content) => fs.writeFileSync(file(name), content);
  put('post.md', '# 备份\n\n试着恢复一张照片。\n\n#相册 #备份');
  put('02.gif', gif);
  put('01-cover.png', png);
  return { root, file, put };
}

test('贴图试排和合格稿的标签、图序和尺寸分开检查，照片增加后清单失效', t => {
  const { root, file, put } = setup(t);
  const temp = () => createPreview(root, { ...options, accepted: false });
  temp();
  put('01.svg','<svg/>');
  assert.throws(temp,/SVG.*source/);
  fs.unlinkSync(file('01.svg'));
  assert.throws(() => createPreview(root, { ...options, author: '测试' }), /署名/);
  const { manifest } = createPreview(root, options);
  fs.rmSync(path.join(root, '.tmp'), { recursive: true });
  const checked = verifyPreview(root, manifest);
  assert.deepEqual(checked.assets.map(x => x.src), ['media/01.png', 'media/02.gif']);
  assert.deepEqual(checked.cover, checked.assets[0]);
  assert.equal(checked.caption, '试着恢复一张照片。\n\n#相册 #备份');
  assert.equal(checked.html, '');
  put('03.png', png);
  assert.throws(() => verifyPreview(root, manifest));
  fs.renameSync(file('03.png'), file('04.png'));
  assert.throws(() => createPreview(root, options), /编号/);
  fs.renameSync(file('04.png'), file('03.png'));
  put('03.png', landscape);
  assert.throws(() => createPreview(root, options), /3:4/);
  assert.ok(temp().warnings.length > 0);
  put('03.png', png);
  for (const ending of ['', '#重复 #重复', '#多 #于 #三 #个']) {
    put('post.md', '# 备份\n\n文案\n\n' + ending);
    assert.throws(() => createPreview(root, options), /标签/);
    assert.equal(temp().eligible, false);
  }
});

test('贴图包与试排都提醒 GIF 注释，保持图序文件和图像原字节', t => {
  const { root, put } = setup(t);
  const comment = Buffer.from('PRIVATE_SAMPLE');
  const marked = Buffer.concat([gif.subarray(0,19),Buffer.from([0x21,0xfe,comment.length]),
    comment,Buffer.from([0]),gif.subarray(19)]);
  put('02.gif',marked);
  const result = createPreview(root, options);
  assert.match(result.warnings.join(), /第 2 张图.*GIF 注释/);
  if (!hasDecoder()) return t.skip('本机缺少 ffmpeg，已核对试排提醒。');
  const output = 'export/demo';
  const { warnings, ...report } = packagePhotos(root, {source, output});
  assert.deepEqual(warnings,result.warnings);
  assert.ok(!JSON.stringify(warnings).includes(comment.toString()));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,output,'image-order.json'))),report);
  assert.deepEqual(fs.readFileSync(path.join(root,output,'02.gif')),marked);
  assert.deepEqual(packagePhotos(root, {source:output+'/post.md'}).warnings, warnings);
});

test('仅本地解码静默超时可原样再试一次，坏图、帧数不符或再次超时都不写包', t => {
  const { root } = setup(t);
  const output = 'export/test';
  const pack = () => packagePhotos(root, { source, output });
  const timeout = { error: { code: 'ETIMEDOUT' }, status: null, stderr: '' };
  const invalid = { status: 1, stderr: 'bad image' };
  const frame = { status: 0, stderr: '', stdout: '#dimensions 0: 3x4\n0, frame\n' };
  const calls = [];
  let replies;
  const tool = t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
    assert.equal(command, 'ffmpeg');
    calls.push(fs.readFileSync(options.stdio[0]));
    return replies.shift();
  });
  try {
    syncBuiltinESMExports();
    for (const [sequence, hint] of [
      [[invalid], /解码失败/], [[timeout, invalid], /解码失败/],
      [[{ ...timeout, stderr: 'bad image' }], /第 1 张.*超时/],
      [[frame, frame], /帧数/], [[frame, timeout, timeout], /第 2 张.*超时/]
    ]) {
      calls.length = 0;
      replies = [...sequence];
      assert.throws(pack, hint);
      assert.equal(calls.length, sequence.length);
      assert.equal(fs.existsSync(path.join(root, output)), false);
    }
    calls.length = 0;
    replies = [timeout, frame, { ...frame, stdout: frame.stdout + '0, frame\n' }];
    assert.equal(pack().images.length, 2);
    assert.deepEqual(calls, [png, png, gif]);
  } finally {
    tool.mock.restore();
    syncBuiltinESMExports();
  }
});

test('素材只复制核验后的字节，不覆盖已有目录，拒绝链接、越界和损坏图片', t => {
  const { root, file, put } = setup(t);
  const output = 'export/demo';
  const pack = () => packagePhotos(root, { source, output });
  fs.symlinkSync(file('01-cover.png'), file('03.png'));
  assert.throws(pack);
  fs.unlinkSync(file('03.png'));
  put('03.png', Buffer.from('not an image'));
  assert.throws(pack);
  assert.equal(fs.existsSync(path.join(root, output)), false);
  fs.unlinkSync(file('03.png'));
  put('plan.md', '仅供创作');
  if (!hasDecoder()) {
    assert.throws(pack);
    t.diagnostic('无 ffmpeg，已验证拒绝打包，未执行成功导出。');
    return;
  }
  assert.throws(() => packagePhotos(root, { source, output: '../oops' }));
  assert.throws(() => packagePhotos(root, { source, output: '.write/private' }));
  const report = pack();
  const dir = path.join(root, output);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['01-cover.png', '02.gif', 'image-order.json', 'post.md']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'image-order.json'))), report);
  assert.deepEqual(report.images.map(x => x.frames), [1, 2]);
  assert.deepEqual(fs.readFileSync(path.join(dir, '02.gif')), gif);
  assert.throws(pack, /已存在/);
  assert.deepEqual(packagePhotos(root, { source: output + '/post.md' }), report);
  const exported = { ...options, source: output + '/post.md' };
  const { manifest } = createPreview(root, exported);
  fs.writeFileSync(path.join(dir, 'image-order.json'), '{}');
  assert.throws(() => verifyPreview(root, manifest), /图序记录/);
  assert.throws(() => packagePhotos(root, exported), /图序记录/);
});


test('旧图序逐项绑定来源并保留替代文字，导出的新版和预览均可复核', t => {
  const { root, file, put } = setup(t);
  const copy = readCopy(root, source, true);
  const inspect = () => photoSet(root, source, copy, true, []);
  const original = inspect().report;
  const legacy = {
    title: copy.title, copy: { file: 'post.md', sha256: original.copySha256 },
    images: original.images.map(({ frames, order, ...item }) => ({
      id: 'P' + String(order).padStart(2, '0'), order, ...item
    }))
  };
  legacy.images[0].alt = '封面的相册和照片';
  const record = input => put('image-order.json', JSON.stringify(input));
  record(legacy);
  const before = fs.readFileSync(file('image-order.json'));
  const accepted = inspect();
  assert.deepEqual(accepted.inventoryBytes, before);
  assert.equal(accepted.images[0].alt, legacy.images[0].alt);
  assert.ok(!Object.hasOwn(accepted.report.images[1], 'alt'));
  const preview = createPreview(root, options);
  assert.equal(verifyPreview(root, preview.manifest).assets[0].alt, legacy.images[0].alt);
  if (hasDecoder()) {
    const output = 'export/photos';
    const report = packagePhotos(root, { source, output });
    assert.equal(report.images[0].alt, legacy.images[0].alt);
    assert.deepEqual(packagePhotos(root, { source: output + '/post.md' }), report);
  }
  assert.deepEqual(fs.readFileSync(file('image-order.json')), before);
  const roles = structuredClone(legacy);
  roles.images.forEach((row, index) => Object.assign(row, { role: index ? 'content' : 'cover', order: index }));
  put('cards.md', '逐页说明');
  roles.cards = { file: 'cards.md', sha256: sha256('逐页说明') };
  record(roles);
  assert.deepEqual(inspect().report, accepted.report);
  put('cards.md', '改写逐页说明');
  assert.throws(inspect, /逐页说明散列/);
  for (const [mutate, error] of [
    [x => delete x.title, /格式/],
    [x => delete x.copy, /格式/],
    [x => x.title += '改', /标题/],
    [x => x.copy.file = '../post.md', /配文文件名/],
    [x => x.copy.sha256 = '0'.repeat(64), /配文散列/],
    [x => x.images.reverse(), /编号/],
    [x => x.images[0].order = 2, /次序/],
    [x => x.images[0].file = '../01-cover.png', /file/],
    [x => x.images[0].height++, /height/],
    [x => x.images[0].width++, /width/],
    [x => x.images[0].sha256 = '0'.repeat(64), /sha256/],
    [x => x.images[0].alt = ' ', /格式/],
    [x => x.images[0].alt = 'sessionToken=' + 'example', /私密/],
    [x => x.images[0].extra = true, /格式/]
  ]) {
    const changed = structuredClone(legacy);
    mutate(changed);
    record(changed);
    assert.throws(inspect, error);
    assert.deepEqual(JSON.parse(fs.readFileSync(file('image-order.json'))), changed);
  }
  record({ ...original, schemaVersion: 2 });
  assert.throws(inspect, /格式/);
  record({ ...legacy, images: legacy.images.map(row => ({...row, alt: '另一个版本'})) });
  assert.throws(() => verifyPreview(root, preview.manifest));
});


test('新作按 --alt 顺序生成唯一图序，已有说明冲突时保留原件', t => {
  const { root, file } = setup(t);
  const output = 'export/described';
  const alt = ['相册封面旁放着照片', '两帧动画演示翻页'];
  const pack = value => packagePhotos(root, { source, output, alt: value });
  for (const bad of [[alt[0]], [...alt, '多余'], ['', alt[1]], ['一行\n两行', alt[1]],
    [alt[0], 'a\u2028b'], [alt[0], 'sessionToken=' + 'example']]) {
    assert.throws(() => pack(bad), /--alt|单行|私密/);
  }
  assert.ok(!fs.existsSync(path.join(root, output)));
  if (!hasDecoder()) return t.skip('本机缺少 ffmpeg，已核对输入约束。');
  const result = spawnSync(process.execPath, [cli, '--project-root', root, '--source', source,
    '--alt', alt[0], '--alt', alt[1], '--output', output], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.images.map(x => x.alt), alt);
  assert.ok(!fs.existsSync(file('image-order.json')));
  const inventory = path.join(root, output, 'image-order.json');
  const bytes = fs.readFileSync(inventory);
  assert.deepEqual(JSON.parse(bytes), report);
  const exported = { source: output + '/post.md' };
  assert.deepEqual(packagePhotos(root, exported), report);
  assert.deepEqual(packagePhotos(root, { ...exported, alt }), report);
  assert.throws(() => packagePhotos(root, { ...exported, alt: [...alt].reverse(), output: 'export/conflict' }), /第 1 张.*不符/);
  assert.ok(!fs.existsSync(path.join(root, 'export/conflict')));
  assert.deepEqual(fs.readFileSync(inventory), bytes);
});

test('只改配文时沿用原图和说明，旧图序不能代替新图序', t => {
  if (!hasDecoder()) return t.skip('本机缺少 ffmpeg。');
  const { root, file, put } = setup(t);
  const alt = ['备份相册', '恢复一张照片'];
  const original = packagePhotos(root, { source, alt, output: 'works/photos/original' });
  const oldIndex = fs.readFileSync(path.join(root, 'works/photos/original/image-order.json'));
  put('post.md', '# 备份\n\n这次试着恢复一张照片。\n\n#相册 #备份');
  put('image-order.json', oldIndex);
  assert.throws(() => createPreview(root, { kind: 'photos', source }), /配文散列/);
  assert.throws(() => packagePhotos(root, { source }), /配文散列/);
  const draft = 'drafts/photos/revision';
  fs.mkdirSync(path.join(root, draft), { recursive: true });
  for (const name of ['post.md', ...original.images.map(image => image.file)]) {
    fs.copyFileSync(file(name), path.join(root, draft, name));
  }
  const draftCopy = path.join(root, draft, 'post.md');
  assert.throws(() => createPreview(root, { ...options, source: draft + '/post.md' }), /正式目录/);
  fs.writeFileSync(draftCopy, '缺标题\n\n#相册');
  assert.throws(() => packagePhotos(root, { source: draft + '/post.md' }), /一级标题/);
  fs.copyFileSync(file('post.md'), draftCopy);
  const updated = packagePhotos(root, { source: draft + '/post.md',
    alt: original.images.map(image => image.alt), output: 'works/photos/revision' });
  assert.deepEqual(updated.images, original.images);
  assert.notEqual(updated.copySha256, original.copySha256);
  const preview = createPreview(root, { ...options, source: 'works/photos/revision/post.md' });
  assert.deepEqual(verifyPreview(root, preview.manifest).assets.map(image => image.alt), alt);
  assert.deepEqual(fs.readFileSync(path.join(root, 'works/photos/original/image-order.json')), oldIndex);
});

test('打包和合格预览共用纯文本配文与 UTF-16 预算，保留成对的提示词围栏', t => {
  const { root, file, put } = setup(t);
  const output = 'export/demo';
  const pack = () => packagePhotos(root, { source, output });
  const preview = () => createPreview(root, options);
  const post = text => put('post.md', '# 备份\n\n' + text + '\n\n#相册');
  for (const text of [
    '## 小标题', '标题\n===', '<!-- 说明 -->', '<img src="photo.png"/>', '**重点**', '__重点__', '[资料](https://example.org)',
    '[资料][1]\n[1]: https://example.org', '<b>标题</b>', '|项目|结果|\n|---|---|',
    '项目 | 结果\n--- | ---', '`命令`', '```text\n提示词\n```', '```\n提示词',
    '```\n**重点**\n```', '正文\n```\n```', '正文\n```\n提示词\n```\n```'
  ]) {
    post(text);
    const before = fs.readFileSync(file('post.md'));
    assert.throws(preview, /纯文本|提示词/, text);
    assert.throws(pack, /纯文本|提示词/, text);
    assert.deepEqual(fs.readFileSync(file('post.md')), before);
  }
  const boundary = '📷'.repeat(9997);
  post(boundary + '图');
  assert.throws(preview, /预算/);
  assert.throws(pack, /预算/);
  assert.ok(!fs.existsSync(path.join(root, output)));
  assert.ok(!fs.existsSync(path.join(root, '.write')));
  assert.equal(createPreview(root, { ...options, accepted: false }).eligible, false);
  post(boundary);
  assert.equal(verifyPreview(root, preview().manifest).caption.length, 19999);
  const prompt = '试试这个提示词。\n```\n请按时间排列这几张照片。\n```';
  post(prompt);
  assert.equal(verifyPreview(root, preview().manifest).caption, prompt + '\n\n#相册');
  if (hasDecoder()) assert.equal(pack().images.length, 2);
});

test('配文允许小于号和大于号组成的普通技术比较式', t => {
  const { root, put } = setup(t);
  const caption = '耗时 < 5s，准确率 > 99%。\n当 A<B，B>C 时继续检查。\n\n#相册';
  put('post.md', '# 备份\n\n' + caption);
  const result = createPreview(root, options);
  assert.equal(verifyPreview(root, result.manifest).caption, caption);
  if (hasDecoder()) assert.equal(packagePhotos(root, { source }).images.length, 2);
});

test('仅含图片的旧图序只读核对解码原图，不绑定配文或降级受损清单', t => {
  const { root, file, put } = setup(t);
  const output = 'export/demo';
  const inspect = () => packagePhotos(root, { source });
  const original = photoSet(root, source, readCopy(root, source, true), true, []).report;
  const old = { images: original.images.map(({ order, frames, ...image }) => ({
    id: 'P0' + order, ...image, alt: '相册第 ' + order + ' 页'
  })) };
  const record = data => put('image-order.json', JSON.stringify(data));
  record(old);
  assert.throws(() => createPreview(root, options), /未绑定/);
  assert.throws(() => packagePhotos(root, { source, output }), /未绑定/);
  assert.throws(() => packagePhotos(root, { source, alt: old.images.map(row => row.alt) }), /未绑定/);
  assert.ok(!fs.existsSync(path.join(root, output)));
  assert.ok(!fs.existsSync(path.join(root, '.write')));
  for (const changed of [
    { ...old, copySha256: original.copySha256 }, { ...old, title: '标题' },
    { ...old, schemaVersion: 1 }, { images: original.images }, { ...old, cards: {} }
  ]) {
    record(changed);
    assert.throws(inspect, /格式/);
  }
  for (const [change, hint] of [
    [rows => rows.reverse(), /编号/],
    [rows => rows.pop(), /数量/],
    [rows => rows[0].file = '01.png', /file/],
    [rows => rows[1].sha256 = '0'.repeat(64), /sha256/],
    [rows => rows[0].height++, /height/],
    [rows => rows[1].width++, /width/],
    [rows => rows[1].alt = '', /替代文字/],
    [rows => delete rows[0].alt, /格式/],
    [rows => rows[0].order = 1, /格式/]
  ]) {
    const changed = structuredClone(old);
    change(changed.images);
    record(changed);
    assert.throws(inspect, hint);
    assert.deepEqual(JSON.parse(fs.readFileSync(file('image-order.json'))), changed);
  }
  record(old);
  put('01.png', png);
  assert.throws(inspect, /编号/);
  fs.unlinkSync(file('01.png'));
  put('post.md', 'sessionToken=' + 'example');
  assert.throws(inspect, /私密/);
  put('post.md', '没有标题、标签的 **旧配文**');
  const before = fs.readdirSync(file('')).map(name => [name, fs.readFileSync(file(name))]);
  const tool = t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
    assert.equal(command, 'ffmpeg');
    assert.deepEqual(fs.readFileSync(options.stdio[0]), png);
    return { status: 0, stderr: '', stdout: '#dimensions 0: 4x3\n0, frame\n' };
  });
  try {
    syncBuiltinESMExports();
    assert.throws(inspect, /解码尺寸/);
  } finally {
    tool.mock.restore();
    syncBuiltinESMExports();
  }
  if (!hasDecoder()) return t.skip('本机缺少 ffmpeg，已核对失败路径。');
  const run = spawnSync(process.execPath, [cli, '--project-root', root, '--source', source], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.imagesMatched, true);
  assert.equal(result.copyBound, false);
  assert.equal(result.publishable, false);
  assert.match(result.message, /图片匹配.*配文未绑定.*不可发布/);
  assert.ok(!Object.hasOwn(result, 'copySha256') && !Object.hasOwn(result, 'schemaVersion'));
  assert.deepEqual(result.images, original.images.map((row, i) => ({ ...row, alt: old.images[i].alt })));
  assert.deepEqual(fs.readdirSync(file('')).map(name => [name, fs.readFileSync(file(name))]), before);
});
