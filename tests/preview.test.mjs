import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPreview, verifyPreview } from '../plugins/write-skills/skills/write/scripts/preview/preview.mjs';
import { sha256, skillRoot } from '../plugins/write-skills/skills/write/scripts/lib/paths.mjs';

const cli = fileURLToPath(new URL('../plugins/write-skills/skills/write/scripts/preview/preview.mjs', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const gif = Buffer.from('47494638396101000100800000000000ffffff' +
  '21f904000a0000002c0000000001000100000202440100' + '21f904000a0000002c00000000010001000002024c0100' + '3b', 'hex');
const prose = '我从备份中挑出一张旧照片，先恢复到空目录，再核对原图尺寸。'.repeat(4);
const options = { source: 'works/demo/article.md', kind: 'article', cover: 'cover.png',
  author: '记录者', summary: '一次恢复照片的尝试', accepted: true };

function setup(t) {
  const previous = process.env.HOME;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'write-preview-'));
  process.env.HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
    fs.rmSync(home, { recursive: true });
  });
  const root = path.join(home, 'project');
  const file = name => path.join(root, name);
  const put = (name, data) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), data);
  };
  const read = name => fs.readFileSync(file(name), 'utf8');
  put('works/demo/cover.png', png);
  put('works/demo/loop.gif', gif);
  put(options.source, '# 找回照片\n\n' + prose + '\n\n![恢复过程](./loop.gif)');
  return { root, file, put, read };
}

test('普通试排不要求 Git 或账号，临时标题、相对图片、外链和缺图安全呈现', t => {
  const { root, file, put, read } = setup(t);
  const source = 'works/demo/手记.md';
  const note = '---\ntitle: 别的标题\n---\n一行。<script>alert()</script>\n\n![封面](cover.png)\n\n' +
    '![本地图](missing.png)\n![外部图](https://example.org/remote.png)\n\n[链接](https://example.org/)';
  put(source, note);
  const run = spawnSync(process.execPath, [cli, 'article', '--project-root', root, '--source', source],
    { cwd: file('works/demo'), env: { PATH: '', HOME: process.env.HOME }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.eligible, false);
  assert.match(result.warnings.join(), /未找到/);
  assert.equal(fs.existsSync(file('.write')), false);
  const html = read(result.preview);
  assert.match(html, /<title>手记<\/title>/);
  assert.match(html, /<img src="data:image\/png;base64,/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /引用链接/);
  assert.doesNotMatch(html, /<script|<a |remote\.png|别的标题/);
  assert.equal(read(source), note);
  assert.throws(() => verifyPreview(root, result.preview));
  assert.throws(() => createPreview(root, { ...options, source }));
  put(source, '新稿');
  assert.equal(createPreview(root, { source, kind: 'article' }).preview, result.preview);
  assert.match(read(result.preview), /新稿/);
  put(result.preview, '用户手改');
  assert.throws(() => createPreview(root, { source, kind: 'article' }));
  assert.equal(read(result.preview), '用户手改');
});

test('试排和复验标出封面与正文元数据，不打印内容、不改原件', t => {
  const { root, file, put } = setup(t);
  // Synthetic JPEG container with APP1, a tiny frame header and scan.
  const note = 'PRIVATE_SAMPLE';
  const segment = Buffer.from('Exif\0\0' + note);
  const jpeg = Buffer.concat([Buffer.from([255,216,255,225,0,segment.length+2]), segment,
    Buffer.from('ffc0000b080001000101011100ffda0008010100003f0000ffd9','hex')]);
  const data = Buffer.concat([Buffer.from('caBX'), Buffer.from(note)]);
  const chunk = Buffer.alloc(data.length + 8);
  chunk.writeUInt32BE(data.length - 4);
  data.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(data), chunk.length - 4);
  const cover = Buffer.concat([png.subarray(0,33),chunk,png.subarray(33)]);
  put('works/demo/cover.png',cover);
  put('works/demo/photo.jpg',jpeg);
  put(options.source,'# 恢复相册\n\n' + prose + '\n\n![原图](photo.jpg)');
  const temp = createPreview(root, {...options,accepted:false});
  assert.match(temp.warnings.join(), /封面.*来源记录/);
  assert.match(temp.warnings.join(), /第 1 张图.*EXIF/);
  const formal = createPreview(root, options);
  assert.deepEqual(formal.warnings, temp.warnings);
  const checked = verifyPreview(root, formal.manifest);
  assert.deepEqual(checked.warnings, formal.warnings);
  assert.ok(!JSON.stringify([temp,formal,checked]).includes(note));
  assert.deepEqual(fs.readFileSync(file(checked.cover.path)),cover);
  assert.deepEqual(fs.readFileSync(file('works/demo/photo.jpg')),jpeg);
});

test('合格预览的正文图和封面必须来自定稿目录，普通试排可以引用草稿目录', t => {
  const { root, put, file } = setup(t);
  put('drafts/pic.png',png);
  const name = '../../drafts/pic.png';
  assert.throws(() => createPreview(root,{...options,cover:name}),/正式目录/);
  put(options.source, '# 找回照片\n\n'+prose+'\n\n![恢复过程]('+name+')');
  assert.throws(() => createPreview(root,options),/正式目录/);
  assert.equal(createPreview(root,{...options,accepted:false}).eligible,false);
  assert.equal(fs.existsSync(file('.write')),false);
});

test('文章预览固定标题、正文、封面、摘要、图序及主题，清理缓存仍可复验', t => {
  const { root, file, put, read } = setup(t);
  put(options.source, '# 找回照片\n\n' + prose + '\n\n## 第一步\n\n- **检查**：找旧文件。\n- 再试一次。\n\n' +
    '> 引用\n\n```txt\n<内容>\n\n换行\n```\n\n|一|二|\n|---|---|\n|甲|乙|\n\n' +
    '![恢复过程](loop.gif)\n\n![第二次](loop.gif)');
  createPreview(root, { ...options, accepted: false });
  const { manifest, preview } = createPreview(root, options);
  fs.rmSync(file('.tmp'), { recursive: true });
  const data = verifyPreview(root, manifest);
  assert.equal(data.title, '找回照片');
  assert.equal(data.summary, options.summary);
  assert.equal(data.author, options.author);
  assert.equal(data.themeSha256, sha256(fs.readFileSync(path.join(skillRoot, 'assets/themes/default.json'))));
  assert.equal(data.sourceSha256, sha256(read(options.source)));
  assert.equal(data.manifestSha256, sha256(read(manifest)));
  assert.match(data.html, /<ul .*<strong .*检查/);
  assert.match(data.html, /&lt;内容&gt;<br><br>换行/);
  assert.match(data.html, /<table /);
  assert.doesNotMatch(data.html, /找回照片|cover\.png|<h1/);
  assert.match(read(preview), /找回照片/);
  assert.equal(data.cover.sha256, sha256(png));
  assert.deepEqual(data.assets.map(a => a.src), ['media/01.gif', 'media/02.gif']);
  for (const asset of data.assets) {
    assert.equal(asset.type, 'image/gif');
    assert.ok(data.html.includes('src="' + asset.src + '"'));
    assert.deepEqual(fs.readFileSync(file(asset.path)), gif);
  }
  assert.equal(createPreview(root, options).manifest, manifest);
  fs.unlinkSync(file(manifest));
  fs.unlinkSync(file(preview));
  assert.throws(() => verifyPreview(root, manifest));
  assert.equal(createPreview(root, options).manifest, manifest);
  assert.ok(!read(manifest).includes(root));
  for (const name of [options.source, 'works/demo/loop.gif', 'works/demo/cover.png', preview,
    path.join(path.dirname(manifest), 'body.html'), path.join(path.dirname(manifest), 'theme.json'),
    data.assets[1].path, data.cover.path, manifest]) {
    const before = fs.readFileSync(file(name));
    put(name, Buffer.concat([before, Buffer.from(' ')]));
    assert.throws(() => verifyPreview(root, manifest), name);
    put(name, before);
  }
  const other = path.join(process.env.HOME, 'copy');
  fs.cpSync(root, other, { recursive: true });
  assert.throws(() => verifyPreview(other, manifest));
});

test('拒绝目录越界、链接、隐藏文件、安装目录和恶意主题', t => {
  const { root, file, put } = setup(t);
  const preview = source => createPreview(root, { source, kind: 'article' });
  fs.symlinkSync(file(options.source), file('link.md'));
  fs.linkSync(file(options.source), file('hardlink.md'));
  for (const name of ['link.md', 'hardlink.md', '../note.md', '.write/.env', '.write/secrets.env', '.write/note.md']) {
    assert.throws(() => preview(name));
  }
  assert.throws(() => createPreview(skillRoot, { source: 'SKILL.md', kind: 'article' }));
  for (const name of ['../outside.png', '%2e%2e/out.png', '.write/a.png', '/abs.png']) {
    put('photo.md', '![图](' + name + ')');
    assert.throws(() => preview('photo.md'));
  }
  put('note.md', '试排');
  put('.write/config.json', JSON.stringify({ schemaVersion: 1, style: { articleTheme: 'custom' } }));
  const theme = JSON.parse(fs.readFileSync(path.join(skillRoot, 'assets/themes/default.json')));
  for (const extra of [{ ink: 'url(https://example.org/)' }, { css: 'display:none' }, { fontSize: '16' }]) {
    put('.write/styles/custom.json', JSON.stringify({ ...theme, ...extra }));
    assert.throws(() => preview('note.md'));
  }
});

test('仅有效的当前主题和合格渠道输入可进入快照', t => {
  const { root, put } = setup(t);
  put('.write/config.json', JSON.stringify({ schemaVersion: 1, style: { articleTheme: 'custom' } }));
  const theme = JSON.parse(fs.readFileSync(path.join(skillRoot, 'assets/themes/default.json')));
  const saveTheme = accent => put('.write/styles/custom.json', JSON.stringify({ ...theme, accent }));
  saveTheme('#774422');
  const { manifest } = createPreview(root, options);
  assert.match(verifyPreview(root, manifest).html, /section/);
  saveTheme('#118855');
  assert.throws(() => verifyPreview(root, manifest));
  for (const extra of [{ author: '<b>名字</b>' }, { cover: '' }, { summary: '' }, { summary: '字'.repeat(121) }, { cover: 'loop.gif' }]) {
    assert.throws(() => createPreview(root, { ...options, ...extra }));
  }
  for (const text of ['正文', '# 标题\n\n![图](missing.png)', '# 标题\n\n![图](https://example.org/a.png)',
    '# 标题\n\n' + '文'.repeat(20000), '# 标题\n\n```\n未闭合', '# 标题\n\n<script>alert(1)</script>']) {
    put(options.source, text);
    assert.throws(() => createPreview(root, options));
  }
});

test('Git 子目录里的合格稿先查忽略和跟踪状态，普通预览不创建发布文件', t => {
  const { root, file } = setup(t);
  const git = (...args) => {
    const proc = spawnSync('git', args, { cwd: process.env.HOME, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_CONFIG_NOSYSTEM: '1' } });
    assert.equal(proc.status, 0, proc.stderr);
  };
  git('init', '-q');
  assert.throws(() => createPreview(root, options), /Git/);
  assert.equal(fs.existsSync(file('.write/publishing')), false);
  fs.writeFileSync(file('.gitignore'), '/.write/publishing/\n/.tmp/write-skills/\n');
  const { manifest } = createPreview(root, options);
  git('add', '-f', '--', 'project/' + manifest);
  assert.throws(() => verifyPreview(root, manifest), /Git/);
});

test('普通与合格预览拒绝正文、配文、标题及元数据中的敏感赋值，不回显或写入', t => {
  const { root, put, file } = setup(t);
  const sample = '合成' + '占位值';
  const message = '输入含控制字符或疑似私密内容，请先在本地核对并脱敏。';
  const reject = opts => assert.throws(() => createPreview(root, opts), { message });
  for (const pair of [['APP', 'SECRET'], ['API', 'KEY'], ['access', 'token'], ['WECHAT', 'ACCOUNT'], ['WECHAT', 'APP', 'ID']]) {
    for (const prefix of ['', '_', 'EXAMPLE_']) {
      const field = prefix + pair.join('_');
      const line = [field, sample].join('=');
      for (const accepted of [false, true]) {
        const opts = { ...options, accepted };
        put(options.source, '# 标题\n\n' + prose);
        reject({ ...opts, summary: line });
        reject({ ...opts, author: line });
        for (const note of ['# ' + line + '\n\n' + prose, '# 标题\n\n' + prose + '\n' + line,
          '# 标题\n\n' + prose + '\n~~~json\n' + JSON.stringify({ [field]: sample }) + '\n~~~']) {
          put(options.source, note);
          reject(opts);
        }
        put('post.md', '# 图组\n\n' + line + '\n\n#测试');
        reject({ kind: 'photos', source: 'post.md', accepted });
      }
    }
  }
  const run = spawnSync(process.execPath, [cli, 'article', '--project-root', root, '--source', options.source],
    { env: { HOME: process.env.HOME, PATH: '' }, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr.trim(), message);
  assert.equal(fs.existsSync(file('.write')), false);
  assert.equal(fs.existsSync(file('.tmp')), false);
});

test('短稿允许试排，合格稿不计标题、代码和空白，正文达到 100 字后通过', t => {
  const { root, put } = setup(t);
  for (const text of ['短', '字'.repeat(99) + '  \n\n~~~js\n' + '例'.repeat(100) + '\n~~~',
    '字'.repeat(99) + '\n\n````\n' + '例'.repeat(100) + '\n````', '字'.repeat(99) + ' `例`']) {
    put(options.source, '# 不算标题\n\n' + text);
    assert.equal(createPreview(root, { ...options, accepted: false }).eligible, false);
    assert.throws(() => createPreview(root, options), /100/);
  }
  put(options.source, '# 标题\n\n' + '字'.repeat(100));
  assert.equal(createPreview(root, options).eligible, true);
});

test('正文静态图必须小于 1 MiB，普通试排与独立封面仍可使用较大图片', t => {
  const { root, put } = setup(t);
  const limit = 1024 * 1024;
  function paddedPng(size) {
    const text = Buffer.alloc(size - png.length, 65);
    text.writeUInt32BE(text.length - 12, 0);
    text.write('tEXtNote\0', 4);
    text.writeUInt32BE(crc32(text.subarray(4, -4)), text.length - 4);
    return Buffer.concat([png.subarray(0, -12), text, png.subarray(-12)]);
  }
  put(options.source, '# 标题\n\n' + prose + '\n\n![图](large.png)');
  put('works/demo/cover.png', paddedPng(limit + 1));
  for (const size of [limit, 1441103]) {
    put('works/demo/large.png', paddedPng(size));
    assert.equal(createPreview(root, { ...options, accepted: false }).eligible, false);
    assert.throws(() => createPreview(root, options), /1 MiB/);
  }
  put('works/demo/large.png', paddedPng(limit - 1));
  assert.equal(createPreview(root, options).eligible, true);
});
