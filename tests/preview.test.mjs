import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkArticle, withoutFencedCodeBlocks } from '../plugins/write-skills/skills/write/scripts/preview/article.mjs';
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

test('主稿与合格预览共用标题、正文和围栏规则，代码示例中的标题不算重复', t => {
  const { root, put } = setup(t);
  for (const prefix of ['# 恢复照片', '\uFEFF \t\r\n#\t标题\r\n', '# ' + '🖼'.repeat(32),
    '# 总结\n## 方法\n   ~~~md\n# 示例\n~~~~', '# 记录\n````md\n```\n# 示例\n````']) {
    const raw = prefix + '\n' + prose;
    const result = checkArticle(raw);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
    assert.doesNotMatch(result.prose, /示例/);
    put(options.source, raw);
    assert.equal(verifyPreview(root, createPreview(root, options).manifest).title, result.title);
  }
  for (const raw of ['前言\n# 标题', '  # 标题', '# <b>标题</b>', '# ' + '🖼'.repeat(33),
    '# 标题\n   # 重复', '# 标题\n~~~~\n~~~', '# 标题\n```\n~~~', '# 标题\n```\n``` 附言',
    '---\ntitle: 旧题\n...\n# 标题', '# 标题\n<<<<<<< draft', '#   '].map(prefix => prefix + '\n' + prose)
    .concat('# 只有标题\n \n')) {
    const result = checkArticle(raw);
    assert.ok(result.errors.length);
    put(options.source, raw);
    assert.throws(() => createPreview(root, options), error => error.message.includes(result.errors[0]));
  }
  const inline = '# 小节\n```name```\n' + prose;
  assert.deepEqual(checkArticle(inline).errors, []);
  put(options.source, inline);
  assert.throws(() => createPreview(root, options), /未支持的标记/);
  const draft = checkArticle('---\na: b\n---\n前言\n# 标题\n=======\n~~~', { strict: false });
  assert.equal(draft.front, true);
  assert.equal(draft.title, '');
  assert.equal(draft.body, '前言\n# 标题\n=======\n~~~');
  assert.equal(draft.prose, '前言\n# 标题\n=======\n');
  assert.equal(draft.errors.length, 2);
  assert.equal(draft.warnings.length, 2);
  assert.equal(withoutFencedCodeBlocks('首行\r\n~~~\r# 注释\n~~~\n末行'), '首行\n\n\n\n末行');
});

test('从其他目录只检查指定主稿，不读标准输入、不回显原文、不生成预览', t => {
  const { root, file, put, read } = setup(t);
  const source = 'drafts/笔记.md';
  const run = (name, ...args) => spawnSync(process.execPath,
    [cli, 'check-article', '--project-root', root, '--source', name, ...args],
    { cwd: file('works/demo'), env: { HOME: process.env.HOME, PATH: '' }, encoding: 'utf8', input: '# 其他稿\n' + prose });
  const text = '# PRIVATE_SAMPLE\n短稿。\n![尚未交付](missing.png)';
  put(source, text);
  const ok = run(source);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { ok: true });
  assert.equal(ok.stderr, '');
  assert.equal(read(source), text);
  put('.write/private.md', text);
  put('drafts/copy.txt', text);
  put('drafts/invalid.md', Buffer.from([0xff, 0xfe]));
  put('drafts/sensitive.md', text + '\npassword: PRIVATE_SAMPLE');
  fs.symlinkSync(file(source), file('drafts/link.md'));
  fs.linkSync(file('drafts/copy.txt'), file('drafts/hard.md'));
  for (const args of [['.write/private.md'], ['drafts/../' + source], ['drafts/link.md'], ['drafts/hard.md'],
    ['drafts/copy.txt'], ['drafts/invalid.md'], ['drafts/sensitive.md'], [file(source)],
    [source, '--accepted'], [source, '--source', source], [source, '--publication-stdin']]) {
    const failure = run(...args);
    assert.equal(failure.status, 1, args.join());
    assert.equal(failure.stdout, '');
    assert.doesNotMatch(failure.stderr, /PRIVATE_SAMPLE/);
  }
  const bad = text + '\n# 第二个标题';
  put(source, bad);
  const failed = run(source);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /额外的一级标题/);
  assert.equal(read(source), bad);
  assert.equal(fs.existsSync(file('.tmp')), false);
  assert.deepEqual(fs.readdirSync(file('.write')), ['private.md']);
});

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

test('预览区分用户和项目配置路径，不跟随目录链接或暴露真实主目录', t => {
  const { root, file } = setup(t);
  const preview = () => createPreview(root, { source: options.source, kind: 'article' });
  for (const [dir, hint] of [[path.join(process.env.HOME, '.config'), '~/.config/write-skills/config.json'],
                             [file('.write'), '.write/config.json']]) {
    fs.symlinkSync(root, dir);
    assert.throws(preview, e => e.message.startsWith(hint) && e.message.includes('链接') &&
      !e.message.includes(process.env.HOME));
    fs.unlinkSync(dir);
  }
  assert.equal(preview().eligible, false);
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
    '# 标题\n\n```\n未闭合', '# 标题\n\n<script>alert(1)</script>']) {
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

test('极简主题旧预览逐字节复现', t => {
  const {root, put, read} = setup(t);
  const body = '文字'.repeat(60) + '\n\n## 小节\n\n- **观察**\n\n> 引用\n\n[来源](https://example.org)\n\n![示意](photo.png)';
  put(options.source, '# 样例\n\n' + body);
  put('works/demo/photo.png', png);
  const output = createPreview(root, {...options, author:'', summary:'摘要'});
  const manifest = JSON.parse(read(output.manifest));
  assert.equal(manifest.files['body.html'], '07371e2ddce240205a789f9de77103588b4df93f68adb45f7488db9eeadb5c44');
  assert.equal(manifest.files['preview.html'], '14cdf7c896bba172b20a45ac12a5f627950fa67d07743e28305bcedc4783a4b0');
  assert.equal(verifyPreview(root, output.manifest).delivery.recommendedDelivery, 'api-draft');
});

test('预算以最终正文计算，超限定稿输出仅含正文的独立手动复制页', t => {
  const {root, file, put, read} = setup(t);
  const note = '# 样例\n\n' + prose + '\n\n![示意](loop.gif)';
  put(options.source, note);
  const before = createPreview(root, {...options, accepted:false});
  assert.equal(before.delivery.recommendedDelivery, 'preview-only');
  const originalUnits = before.delivery.budget.utf16Units;
  for (const [units, status] of [[18499,'ok'], [18500,'warning'], [19999,'warning'], [20000,'over-limit']]) {
    put(options.source, note.replace(prose, prose + '字'.repeat(units - originalUnits)));
    const output = createPreview(root, options);
    assert.equal(output.delivery.budget.utf16Units, units);
    assert.equal(output.delivery.budget.status, status);
    assert.ok(output.delivery.budget.utf8Bytes > units);
    if (units < 20000) {
      assert.equal(verifyPreview(root, output.manifest).delivery.apiDraftEligible, true);
      continue;
    }
    assert.equal(output.eligible, false);
    assert.equal(output.manifest, undefined);
    assert.equal(output.delivery.recommendedDelivery, 'manual-copy');
    assert.throws(() => verifyPreview(root, output.manualCopy));
    assert.doesNotMatch(read(output.manualCopy), /分享摘要与封面|<h1|一次恢复照片的尝试|记录者|样例/);
    assert.match(read(output.manualCopy), /data:image\/gif;base64/);
    assert.match(read(output.preview), /分享摘要与封面/);
    const articleA = read(options.source);
    const pairA = [read(output.preview), read(output.manualCopy)];
    put(options.source, articleA.replace('样例', '第二稿'));
    const next = createPreview(root, {...options, accepted:false});
    assert.equal(next.delivery.recommendedDelivery, 'preview-only');
    assert.equal(next.preview, before.preview);
    assert.match(read(next.preview), /第二稿/);
    assert.deepEqual([read(output.preview), read(output.manualCopy)], pairA);
    const pairB = createPreview(root, {...options, summary:'新的分享摘要'});
    assert.notEqual(pairB.preview, output.preview);
    assert.notEqual(pairB.manualCopy, output.manualCopy);
    assert.deepEqual([read(output.preview), read(output.manualCopy)], pairA);
    put(options.source, articleA);
    fs.writeFileSync(file(output.manualCopy), '手改');
    assert.throws(() => createPreview(root, options), /手动修改/);
    assert.equal(read(output.manualCopy), '手改');
  }
});

test('项目组件主题渲染标题、列表、引用、图注与代码并拒绝白名单外的声明', t => {
  const {root, put, read} = setup(t);
  const keys = ('root paragraph paragraphMixedLatin h2 h2Number h2Text h3 h4 blockquote blockquoteParagraph unorderedList orderedList listItem ' +
    'pre inlineCode citationText citationMarker references referencesTitle referenceItem referenceNumber referenceLabel referenceUrl ' +
    'strong emphasis delete figure image figcaption hr table th td').split(' ');
  const palette = 'text strong muted accent accentDeep highlight link quoteBackground codeBackground codeText surfaceBorder border'.split(' ');
  const theme = { id:'paper', colors:Object.fromEntries(palette.map(k => [k,'#234567'])),
    styles:Object.fromEntries(keys.map(k => [k,''])) };
  Object.assign(theme.styles, {root:"font:17px/1.7 'Sample Sans',sans-serif", h2:'display:flex', h2Text:'font-size:20px',
    unorderedList:'padding-left:21px', pre:'white-space:pre-wrap', blockquote:'border-left:2px solid #123456',
    strong:'background:linear-gradient(transparent 50%,#123456 50%)', figure:'text-align:center', image:'width:100%;height:auto'});
  put('.write/config.json', JSON.stringify({ schemaVersion:1, style:{articleTheme:'paper'} }));
  const set = value => put('.write/styles/paper.json', JSON.stringify(value));
  set(theme);
  put(options.source, '# 复核\n\n' + prose + '\n\n## 图例\n\n- **一步**\n\n> 引用\n\n~~~\n演示\n~~~\n\n![示意](loop.gif)');
  const output = createPreview(root, options);
  const checked = verifyPreview(root, output.manifest);
  const html = checked.html;
  for (const text of ['<h2 style="display:flex"><span>01</span>', 'font-size:20px', '<ul style="padding-left:21px">',
    'linear-gradient(transparent 50%,#123456 50%)', 'border-left:2px solid #123456', 'white-space:pre-wrap',
    '<figure style="text-align:center"><img', '<figcaption>示意</figcaption>']) assert.ok(html.includes(text), text);
  for (const value of ['display:none', 'font:17px/1.7 x" y', 'background:url(https://example.org/)', 'position:absolute',
    'color:#123456;anything:0', 'width:var(--x)', 'background:linear-gradient(red, blue)', 'color:#123456\n']) {
    set({...theme, styles:{...theme.styles, root:value}});
    assert.throws(() => createPreview(root, options), /格式有误/);
    assert.throws(() => verifyPreview(root, output.manifest));
  }
  set({...theme, styles:{...theme.styles, extra:''}});
  assert.throws(() => createPreview(root, options));
  set(theme);
  assert.equal(verifyPreview(root, output.manifest).html, html);
  assert.doesNotMatch(html, /分享摘要与封面|记录者/);
  assert.match(read(output.preview), /分享摘要与封面/);
});

test('图组预览从已核验图序取替代文字并转义，配文不混入图片说明', t => {
  const {root, put, read} = setup(t);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAAECAIAAADETxJQAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAIUlEQVR4nDXJMQoAAAiAQIX+/2WjIacDBQJj+E5WMrdQWnkSBw3ResJjAAAAAElFTkSuQmCC', 'base64');
  const source = 'works/demo/post.md', copy = '# 图册\n\n两张小样。\n\n#观察';
  const images = ['01.png','02.png'].map((file, index) => {
    put('works/demo/' + file, image);
    return {order:index + 1, file, width:3, height:4, frames:1, sha256:sha256(image)};
  });
  images[0].alt = '第一张里的“甲”与 "乙" <丙>';
  put(source, copy);
  put('works/demo/image-order.json', JSON.stringify({schemaVersion:1, copySha256:sha256(copy), images}));
  const output = createPreview(root, {kind:'photos', source, accepted:true});
  assert.match(read(output.preview), /alt="第一张里的“甲”与 &quot;乙&quot; &lt;丙&gt;"/);
  assert.match(read(output.preview), /alt="第 2 张"/);
  assert.doesNotMatch(verifyPreview(root, output.manifest).caption, /第一张|第二张/);
});

test('手机阅读提示仅用于复核，不删节正文或改变渠道资格', t => {
  const {root, put} = setup(t);
  const code = '~~~\n' + 'line\n'.repeat(26) + '~~~';
  put(options.source, '# 样例\n\n' + '文'.repeat(6900) + '\n\n' + [code,code,code].join('\n\n'));
  const output = createPreview(root, options);
  for (const text of ['180','25','连续','分钟']) assert.ok(output.warnings.some(note => note.includes(text)), text);
  assert.equal(output.delivery.recommendedDelivery, 'api-draft');
  const {html} = verifyPreview(root, output.manifest);
  assert.match(html, /文{6900}/u);
  assert.ok(!output.warnings.some(note => html.includes(note)));
});

test('按实际来源拒绝草稿原件和素材的相对路径及文件系统别名', t => {
  const { root, file, put } = setup(t);
  const draft = 'drafts/article.md';
  put(draft, '# 标题\n\n' + prose);
  put('drafts/cover.png', png);
  assert.throws(() => createPreview(root, { ...options, source: './' + draft, cover: 'cover.png' }));
  // Some volumes fold the Unicode long s to s when locating a directory.
  if (fs.existsSync(file('draftſ/article.md'))) {
    assert.throws(() => createPreview(root, { ...options, source: 'draftſ/article.md' }), /正式目录/);
    assert.throws(() => createPreview(root, { ...options, cover: '../../draftſ/cover.png' }), /正式目录/);
    put(options.source, '# 标题\n\n' + prose + '\n\n![示例](../../draft%C5%BF/cover.png)');
    assert.throws(() => createPreview(root, options), /正式目录/);
  }
});

test('普通预览提示未忽略缓存并保护已跟踪目标，不修改项目忽略规则', t => {
  const { root, file, put, read } = setup(t);
  const git = (...args) => {
    const proc = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(proc.status, 0, proc.stderr);
  };
  git('init', '-q');
  const render = () => createPreview(root, { kind: 'article', source: options.source });
  const initial = render();
  assert.ok(initial.warnings.some(s => s.includes('Git') && s.includes('忽略')));
  assert.ok(!fs.existsSync(file('.gitignore')));
  git('add', '--', initial.preview);
  const first = read(initial.preview);
  put(options.source, '# 改稿\n\n' + prose);
  assert.throws(render, /跟踪/);
  assert.equal(read(initial.preview), first);
  const offline = spawnSync(process.execPath, [cli, 'article', '--project-root', root, '--source', options.source],
    { env: { HOME: process.env.HOME, PATH: '' }, encoding: 'utf8' });
  assert.equal(offline.status, 0, offline.stderr);
  const alternate = JSON.parse(offline.stdout);
  assert.notEqual(alternate.preview, initial.preview);
  assert.ok(alternate.warnings.some(s => s.includes('Git') && s.includes('新缓存')));
  assert.equal(read(initial.preview), first);
  git('rm', '--cached', '--', initial.preview);
  put('.gitignore', '/.tmp/write-skills/\n');
  assert.ok(!render().warnings.some(s => s.includes('忽略')));
});

test('文章窗口与边框绑定逐张素材，预览和发送使用同一份正文', async t => {
  const { root, put, read, file } = setup(t);
  const { draftBody } = await import('../plugins/write-skills/skills/write/scripts/publish/wechat-api.mjs');
  const note = '# 观察\n\n' + prose + '\n\n![长图](./long.png)\n\n![细节](detail.png)';
  put(options.source, note);
  for (const name of ['long.png', 'detail.png']) put('works/demo/' + name, png);
  const flags = { scrollImage: 'long.png', frameImages: true };
  const temp = createPreview(root, { ...options, ...flags, accepted: false });
  const plain = createPreview(root, { ...options, accepted: false });
  assert.notEqual(plain.preview, temp.preview);
  assert.doesNotMatch(read(plain.preview), /data-write-layout/);
  assert.match(read(temp.preview), /max-height:340px;overflow-y:auto;overflow-x:hidden"><img src="data:image\/png/);
  const formal = createPreview(root, { ...options, ...flags });
  const checked = verifyPreview(root, formal.manifest);
  assert.deepEqual(checked.assets.map(a => [a.layout, a.source, a.sha256]), [
    ['scroll-image', 'works/demo/long.png', sha256(png)], ['frame-image', 'works/demo/detail.png', sha256(png)]
  ]);
  assert.match(checked.html, /aria-label="长图" data-write-layout="scroll-image"[^>]*><img src="media\/01.png"[^>]*><\/span>/);
  assert.match(checked.html, /src="media\/02.png" alt="细节" data-write-layout="frame-image"[^>]*border:1px solid/);
  assert.ok(read(formal.preview).includes(checked.html));
  assert.equal(checked.cover.layout, undefined);
  // Offline construction only. The upload addresses are placeholders for the two images.
  const uploads = ['long', 'detail'].map(id => ({ url: 'https://mmbiz.qpic.cn/' + id }));
  uploads.push({ mediaId: 'placeholder-cover-id' });
  const draft = draftBody(checked, uploads, null, {});
  assert.equal(draft.content, checked.html.replace('media/01.png', uploads[0].url).replace('media/02.png', uploads[1].url));
  assert.throws(() => draftBody({ ...checked, assets: [...checked.assets].reverse() }, uploads, null, {}));
  const body = path.join(path.dirname(formal.manifest), 'body.html');
  put(body, checked.html.replace('overflow-y:auto', 'overflow-y:hidden'));
  assert.throws(() => verifyPreview(root, formal.manifest));
  assert.match(read(body), /overflow-y:hidden/);
  put(body, checked.html);
  put(options.source, note.replace('long.png', 'detail.png'));
  assert.throws(() => verifyPreview(root, formal.manifest));
  put(options.source, note);
  const forged = JSON.parse(read(formal.manifest));
  delete forged.scrollImage;
  delete forged.assets[0].layout;
  const bytes = JSON.stringify(forged, null, 2) + '\n';
  const forgedDir = '.write/publishing/previews/' + sha256(bytes);
  fs.cpSync(file(path.dirname(formal.manifest)), file(forgedDir), { recursive: true });
  put(forgedDir + '/manifest.json', bytes);
  assert.throws(() => verifyPreview(root, forgedDir + '/manifest.json'));
  assert.throws(() => createPreview(root, { ...options, ...flags, themeSha256: '0'.repeat(64) }), /散列/);
});

test('特殊排版拒绝图组、GIF、缺图、重复、未命中和非独立图片', t => {
  const { root, put, file } = setup(t);
  put('works/demo/one.png', png);
  for (const accepted of [false, true]) {
    const render = (flags, body) => {
      if (body) put(options.source, '# 观察\n\n' + prose + '\n\n' + body);
      return createPreview(root, { ...options, accepted, ...flags });
    };
    for (const [flags, body] of [
      [{ kind:'photos', frameImages:true }, '图集'],
      [{ scrollImage:'loop.gif' }, '![动图](loop.gif)'],
      [{ frameImages:true }, '![动图](loop.gif)'],
      [{ frameImages:true }, '![缺图](missing.png)'],
      [{ frameImages:true }, '缺少图片'],
      [{ scrollImage:'cover.png' }, '![另图](one.png)'],
      [{ frameImages:true, scrollImage:'one.png' }, '![唯一](one.png)'],
      [{ scrollImage:'one.png' }, '![第一](one.png)\n\n![第二](./one.png)'],
      [{ frameImages:true }, '![第一](one.png)\n\n![第二](./one.png)'],
      [{ scrollImage:'one.png' }, '内文 ![内联图](one.png)'],
      [{ frameImages:true }, '<img src="one.png">']
    ]) assert.throws(() => render(flags, body));
  }
  for (const flags of [['--frame-images', '--frame-images'], ['--scroll-image', 'one.png', '--scroll-image', 'one.png']]) {
    const run = spawnSync(process.execPath, [cli, 'article', '--project-root', root, '--source', options.source, ...flags], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /一次/);
  }
  assert.equal(fs.existsSync(file('.write')), false);
  assert.equal(fs.existsSync(file('.tmp')), false);
});
