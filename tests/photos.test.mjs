import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
