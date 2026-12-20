import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { skillRoot } from '../plugins/write-skills/skills/write/scripts/lib/paths.mjs';
import { createPreview, verifyPreview } from '../plugins/write-skills/skills/write/scripts/preview/preview.mjs';

const source = 'works/demo/article.md';
const trial = '.tmp/write-skills/themes/trial.json';
const accepted = { source, kind: 'article', cover: 'cover.png', summary: '比较同一份原稿的排版。', accepted: true };
const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const tech = fs.readFileSync(path.join(skillRoot, 'assets/themes/technical-blog.json'));

function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'write-themes-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'project');
  const write = (name, bytes) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), bytes);
  };
  const read = name => fs.readFileSync(path.join(root, name));
  const run = (program, script, action, ...args) => {
    const result = spawnSync(program, [path.join(skillRoot, 'scripts', script), action, '--project-root', root, ...args],
      { encoding: 'utf8', env: { ...process.env, HOME: base } });
    if (result.status !== 0) throw new Error(result.stderr);
    return JSON.parse(result.stdout);
  };
  const preview = (...args) => run(process.execPath, 'preview/preview.mjs', 'article', '--source', source, ...args);
  const prefs = (...args) => run(process.execPath, 'preferences.mjs', ...args);
  const archive = (action, ...args) => run('python3', 'maintenance/style-pack.py', action, '--archive', 'share/theme.zip', ...args);
  write(source, '# 试排\n\n## 正文\n\n' + '在手机上读这篇文章，每次只改一个标题样式，然后再看两套效果。'.repeat(5));
  write('works/demo/cover.png', cover);
  return { root, base, write, read, run, preview, prefs, archive };
}

test('同稿并列内置、项目和全局，包括同名主题；微调另存、只改选定默认', t => {
  const { root, base, write, read, preview, prefs } = setup(t);
  const neutral = fs.readFileSync(path.join(skillRoot, 'assets/themes/default.json'));
  write('.write/styles/technical-blog.json', neutral);
  const userDir = path.join(base, '.config/write-skills/styles');
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(path.join(userDir, 'technical-blog.json'), tech);
  const ids = ['builtin:default', 'builtin:technical-blog', 'builtin:sketch-notes', 'builtin:deep-reading',
    'project:technical-blog', 'user:technical-blog'];
  const list = prefs('themes').themes;
  for (const id of ids) assert.ok(list.some(t => t.selector === id));
  const { previews } = preview(...ids.flatMap(id => ['--theme', id]));
  assert.equal(new Set(previews.map(p => p.preview)).size, ids.length);
  assert.deepEqual(previews.map(p => p.theme.source + ':' + p.theme.id), ids);
  assert.equal(new Set(previews.slice(0, 4).map(p => read(p.preview).toString())).size, 4);
  assert.throws(() => preview('--theme', 'project:deep-reading'));
  assert.ok(!fs.existsSync(path.join(root, '.write/config.json')));
  write(trial, tech);
  const first = preview('--theme-file', trial);
  const theme = JSON.parse(tech);
  theme.styles.h2Text = 'color:#334455;font-size:18px';
  write(trial, JSON.stringify(theme));
  const second = preview('--theme-file', trial);
  assert.notEqual(first.preview, second.preview);
  assert.ok(read(second.preview).includes(Buffer.from(theme.styles.h2Text)));
  assert.throws(() => preview('--theme-file', trial, '--theme-sha256', first.themeSha256), /散列/);
  assert.throws(() => preview('--theme-file', '.write/config.json'));
  assert.throws(() => prefs('style', '--component', 'articleTheme', '--from', 'builtin', '--id', 'technical-blog', '--save'), /未覆盖/);
  prefs('style', '--component', 'articleTheme', '--from', 'builtin', '--id', 'deep-reading', '--save');
  assert.deepEqual(JSON.parse(read('.write/config.json')).style, { articleTheme: 'deep-reading' });
});

test('私有快照重建临时主题、比对原件；清缓存和换默认不影响选定版', t => {
  const { root, write, read, preview } = setup(t);
  write(trial, tech);
  const selected = preview('--theme-file', trial);
  const snapshot = createPreview(root, { ...accepted, themeFile: trial, themeSha256: selected.themeSha256 });
  const dir = path.dirname(snapshot.manifest);
  const bytes = read(dir + '/theme.json');
  assert.deepEqual(bytes, tech);
  fs.rmSync(path.join(root, '.tmp'), { recursive: true });
  write('.write/config.json', JSON.stringify({ schemaVersion: 1, style: { articleTheme: 'now-missing' } }));
  const checked = verifyPreview(root, snapshot.manifest);
  assert.equal(checked.themeSha256, selected.themeSha256);
  assert.equal(checked.html, read(dir + '/body.html').toString());
  write(dir + '/theme.json', Buffer.concat([bytes, Buffer.from('\n')]));
  assert.throws(() => verifyPreview(root, snapshot.manifest));
  write(dir + '/theme.json', bytes);
  write(source, read(source).toString() + '\n\n内容变化。');
  assert.throws(() => verifyPreview(root, snapshot.manifest));
});

test('完整主题分享往返后复用相同字节和样式，导入不启用、冲突不覆盖、拒绝危险声明', t => {
  const origin = setup(t);
  const dest = setup(t);
  origin.write('.write/styles/paper.json', tech);
  const params = ['export', '--theme', 'paper.json', '--name', 'paper', '--version', '1.0.0', '--license', 'MIT'];
  const hash = origin.archive(...params).sha256;
  origin.archive(...params, '--confirm', hash);
  dest.write('share/theme.zip', origin.read('share/theme.zip'));
  assert.equal(dest.archive('import').sha256, hash);
  dest.archive('import', '--confirm', hash);
  assert.ok(!fs.existsSync(path.join(dest.root, '.write/config.json')));
  const before = origin.preview('--theme', 'project:paper');
  const after = dest.preview('--theme', 'project:paper@1.0.0');
  assert.deepEqual(dest.read(after.preview), origin.read(before.preview));
  assert.equal(after.themeSha256, before.themeSha256);
  const member = '.write/styles/paper@1.0.0/articleTheme.json';
  dest.write(member, '手改');
  assert.throws(() => dest.archive('import', '--confirm', hash), /冲突/);
  assert.equal(dest.read(member).toString(), '手改');
  for (const declaration of ['background:url(example)', 'position:absolute', 'font-family:var(--x)', '<script>']) {
    const theme = JSON.parse(tech);
    theme.styles.h2 = declaration;
    origin.write('.write/styles/paper.json', JSON.stringify(theme));
    assert.throws(() => origin.archive(...params));
  }
});

test('主题分享工具拒绝直接安装的专项 Skill 和视频插件目录', t => {
  const { root, write } = setup(t);
  for (const [target, marker] of [
    ['installed/write-article', 'installed/write-article/SKILL.md'],
    ['installed/write-video', 'installed/write-video/SKILL.md'],
    ['installed/video-plugin', 'installed/video-plugin/skills/write-video/SKILL.md']
  ]) {
    write(marker, '已安装入口');
    if (target.endsWith('video-plugin')) write(target + '/plugin.json', '{}');
    const run = spawnSync('python3', [path.join(skillRoot, 'scripts/maintenance/style-pack.py'), 'import',
      '--project-root', path.join(root, target), '--archive', 'share/theme.zip'], { encoding: 'utf8' });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /安装目录/);
    assert.ok(!fs.existsSync(path.join(root, target, '.write')));
  }
});

test('命名主题固定来源与字节，更换默认后仍可复验，原主题漂移时停止', t => {
  const { root, write } = setup(t);
  write('.write/styles/paper.json', tech);
  const selected = createPreview(root, { ...accepted, theme: 'project:paper' });
  write('.write/config.json', JSON.stringify({ schemaVersion: 1, style: { articleTheme: 'later' } }));
  assert.equal(verifyPreview(root, selected.manifest).themeSha256, selected.themeSha256);
  write('.write/styles/paper.json', Buffer.concat([tech, Buffer.from('\n')]));
  assert.throws(() => verifyPreview(root, selected.manifest));
});
