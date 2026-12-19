import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { locate } from '../plugins/write-skills/skills/write/scripts/lib/settings.mjs';
import { projectPath, projectRoot, replaceIfCurrent, sha256 } from '../plugins/write-skills/skills/write/scripts/lib/paths.mjs';

const skill = fileURLToPath(new URL('../plugins/write-skills/skills/write/', import.meta.url));
const theme = fs.readFileSync(path.join(skill, 'assets/themes/default.json'));
function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'settings-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, '技术 写作'), home = path.join(dir, 'home');
  fs.mkdirSync(root);
  fs.mkdirSync(home);
  function run(args, { ok = true, install = skill, workspace = root } = {}) {
    const r = spawnSync(process.execPath, [path.join(install, 'scripts/preferences.mjs'),
      ...args, '--project-root', workspace], { cwd: dir, env: { HOME: home }, encoding: 'utf8' });
    if (!ok) { assert.notEqual(r.status, 0); return r.stderr; }
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
  function write(relative, data, user = false) {
    const file = path.join(user ? home : root, user ? '.config/write-skills' : '.write', relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    return file;
  }
  const style = (key, id, ...extra) => ['style', '--component', key, '--id', id, '--save', ...extra];
  return { dir, root, home, run, write, style };
}

test('同一篇稿件从不同目录定位，无稿件沿用唯一工作区，遇到越界和链接停止', t => {
  const { dir, root, write } = setup(t);
  const note = path.join(root, 'drafts', '相册.md');
  fs.mkdirSync(path.dirname(note)); fs.writeFileSync(note, '相册');
  write('profile.md', '## 通用\n标题');
  for (const workspace of [dir, root]) {
    assert.equal(locate({ workspace, source: path.relative(workspace, note) }), root);
  }
  assert.equal(locate({ workspace: root }), root);
  assert.equal(locate({ project: root, source: 'drafts/相册.md' }), root);
  assert.throws(() => locate({ workspace: root, source: '../home/title.md' }));
  assert.throws(() => locate({}));
  fs.symlinkSync(path.join(root, '.write'), path.join(root, 'drafts/.write'));
  assert.throws(() => locate({ workspace: root, source: 'drafts/相册.md' }));
  fs.linkSync(note, path.join(root, 'link.md'));
  assert.throws(() => projectPath(root, 'link.md'));
  assert.throws(() => projectRoot(skill));
  assert.throws(() => projectPath(dir, '../escape'));
});

test('首次只记偏好，撤销、并发冲突、注释和全局隔离', t => {
  const { root, run, write } = setup(t);
  assert.equal(run(['inspect']).profiles.project.revision, 'new');
  assert.deepEqual(fs.readdirSync(root), []);
  const set = (rev, ...args) => ['profile', '--save', '--revision', rev, ...args];
  const first = run(set('new', '--rule', '标题不用问句'));
  assert.deepEqual(fs.readdirSync(path.join(root, '.write')), ['profile.md']);
  assert.equal(run(set(first.revision, '--rule', '标题不用问句')).changed, false);
  fs.appendFileSync(first.file, '\n## 图组\n<!-- 保留 -->\n- 标题可以用问句\n');
  run(set(first.revision, '--rule', '保留短句'), { ok: false });
  const newRev = run(['inspect']).profiles.project.revision;
  const second = run(set(newRev, '--previous', '标题不用问句', '--rule', '正文不用问句'));
  run(set(second.revision, '--previous', '正文不用问句'));
  assert.equal(fs.readFileSync(first.file, 'utf8'), '\n## 图组\n<!-- 保留 -->\n- 标题可以用问句\n');
  run(set('new', '--rule', '默认简体', '--scope', 'user'));
  const check = run(['inspect']).profiles;
  assert.notEqual(check.user.revision, check.project.revision);
  const p = write('config.json', '{"schemaVersion":2,"style":{}}');
  const prior = fs.readFileSync(p);
  run(['style','--component','pack','--clear','--save'], { ok: false });
  assert.deepEqual(fs.readFileSync(p), prior);
  assert.equal(run(['inspect']).warnings.length, 3);
});

test('同名作用域、单换写法、切整包、手改后阻止静默替换', t => {
  const { root, run, write, style } = setup(t);
  const id = 'author-notes@1.0.0';
  write('styles/blue.md', '全局蓝', true);
  write('styles/blue.md', '项目蓝');
  write('styles/paper.json', theme, true);
  run(style('visual','blue','--scope','user'));
  run(style('articleTheme','paper','--scope','user'));
  run(style('writing', id, '--from', 'builtin'));
  const s = run(['inspect']).styles;
  assert.equal(s.visual.source, 'user');
  assert.equal(s.visual.sha256, sha256('全局蓝'));
  assert.equal(s.writing.source, 'project');
  assert.equal(s.articleTheme.source, 'user');
  run(style('visual','blue'));
  assert.equal(run(['inspect']).styles.visual.sha256, sha256('项目蓝'));
  const pack = (...args) => {
    const command = ['style', '--component', 'pack', ...args];
    const { revision } = run(command);
    return run([...command, '--revision', revision, '--save']);
  };
  const all = pack('--id', id, '--from', 'builtin');
  assert.deepEqual(all.removed.sort(), ['visual','writing']);
  assert.equal(run(['inspect']).styles.articleTheme.id, id);
  pack('--clear');
  assert.equal(run(['inspect']).styles.visual.source, 'user');
  pack('--id', id);
  fs.appendFileSync(path.join(root, '.write/styles', id, 'writing.md'), '变更');
  assert.equal(run(['inspect']).warnings.length, 3);
  run(['style','--component','pack','--id',id,'--from','builtin'], {ok:false});
});

test('固定单项仅读取所选组件，项目不带全局样稿，换机后不依赖来源', t => {
  const { root, home, run, write } = setup(t);
  const id = 'paper@1.2.3';
  const meta = { name:'paper', version:'1.2.3', license:'MIT', components:{
    writing:{file:'writing.md',sha256:sha256('私人笔记')},
    visual:{file:'visual.md',sha256:sha256('浅蓝')},
    articleTheme:{file:'articleTheme.json',sha256:sha256(theme)}
  }, examples:[{file:'example-1.md',sha256:sha256('私人样稿')}] };
  const at = 'styles/' + id + '/';
  write(at+'style.json', JSON.stringify(meta), true);
  write(at+'writing.md', '私人笔记', true);
  const origin = write(at+'visual.md', '浅蓝', true);
  write(at+'articleTheme.json', theme, true);
  const set = key => ['style','--component',key,'--id',id,'--from','user'];
  const preview = run(set('visual')); // an unavailable, unrelated sample must not be read
  assert.deepEqual(fs.readdirSync(root), []);
  assert.equal(preview.copies.length, 1);
  assert.match(preview.copies[0], /visual\.md$/);
  fs.writeFileSync(origin, '已修改');
  run([...set('visual'),'--save'], {ok:false});
  fs.writeFileSync(origin, '浅蓝');
  write(at+'example-1.md','私人样稿',true);
  const pinned = run([...set('visual'),'--revision',preview.revision,'--save']);
  assert.deepEqual(pinned.copies, preview.copies);
  assert.deepEqual(run([...set('visual'),'--save']).copies, []);
  const saved = run([...set('articleTheme'),'--save']);
  assert.equal(saved.copies.length, 1);
  const dir = path.join(root,'.write/styles');
  assert.deepEqual(fs.readdirSync(dir).sort(), [pinned.style.visual+'.md', saved.style.articleTheme+'.json'].sort());
  fs.renameSync(path.join(home,'.config'), path.join(home,'moved'));
  const { styles, warnings } = run(['inspect']);
  assert.deepEqual(warnings, []);
  assert.equal(styles.visual.sha256, sha256('浅蓝'));
  assert.equal(styles.articleTheme.sha256, sha256(theme));
  assert.equal(styles.writing.source, 'builtin');
  fs.renameSync(path.join(home,'moved'), path.join(home,'.config'));
  fs.writeFileSync(styles.visual.path,'保留手改');
  run([...set('visual'),'--save'], {ok:false});
  assert.equal(fs.readFileSync(styles.visual.path,'utf8'),'保留手改');
  const pack = run(set('pack'));
  assert.ok(pack.copies.some(p => p.endsWith('/example-1.md')));
  run([...set('pack'),'--save'], {ok:false});
  run([...set('pack'),'--revision',pack.revision,'--save']);
  assert.equal(run(['inspect']).styles.writing.id, id);
});

test('只读工作区不能用来保存，规则匹配限定在当前通用段落', t => {
  const { dir, root, home, run, write } = setup(t);
  fs.mkdirSync(path.join(dir,'其他/.write'), {recursive:true});
  write('profile.md','- 用问句\n\n## 口播\n- 用陈述句\n');
  const result = spawnSync(process.execPath, [path.join(skill, 'scripts/preferences.mjs'),
    'profile', '--workspace-root', dir, '--save', '--revision', 'new', '--rule', '用短句'],
    {cwd:dir, env:{HOME:home}, encoding:'utf8'});
  assert.notEqual(result.status,0);
  assert.equal(fs.existsSync(path.join(dir,'.write')),false);
  run(['inspect','--workspace-root',dir],{ok:false});
  const args = ['profile','--previous','用问句','--rule','用陈述句','--save','--revision'];
  const rev = () => run(['inspect']).profiles.project.revision;
  run([...args,rev()]);
  assert.equal(fs.readFileSync(path.join(root,'.write/profile.md'),'utf8'),'- 用陈述句\n\n## 口播\n- 用陈述句\n');
  const value = '<!--\n- 用陈述句\n-->\n- 用问句\n';
  const file = write('profile.md',value);
  run([...args,rev()],{ok:false});
  assert.equal(fs.readFileSync(file,'utf8'),value);
  const extra = '- 用问句\n  这条只限配图\n';
  write('profile.md',extra);
  run([...args,rev()],{ok:false});
  assert.equal(fs.readFileSync(file,'utf8'),extra);
  write('profile.md','  ## 贴图\n- 保留三页\n');
  run(['profile','--revision',rev(),'--rule','不使用问句','--save']);
  assert.equal(fs.readFileSync(file,'utf8'),'- 不使用问句\n\n  ## 贴图\n- 保留三页\n');
});

test('整包切换核对预览时的版本，不重排等价配置，不接受损坏主题', t => {
  const { run, write, style } = setup(t);
  const args = ['style','--component','pack','--id','author-notes@1.0.0','--from','builtin'];
  const preview = run(args);
  assert.match(preview.revision,/^[0-9a-f]{64}$/);
  assert.deepEqual(preview.removed,[]);
  write('styles/wash.md','浅色');
  const current = '{"style":{"visual":"wash"},"schemaVersion":1}';
  const file = write('config.json',current);
  run([...args,'--save'], {ok:false});
  run([...args,'--save','--revision',preview.revision], {ok:false});
  assert.deepEqual(run(args).removed,['visual']);
  assert.equal(run(style('visual','wash')).changed,false);
  assert.equal(fs.readFileSync(file,'utf8'),current);
  write('styles/bad.json','{"fontSize":40}');
  run(style('articleTheme','bad'), {ok:false});
  assert.equal(fs.readFileSync(file,'utf8'),current);
  write('config.json','{"style":{"articleTheme":"bad"},"schemaVersion":1}');
  const check = run(['inspect']);
  assert.equal(check.warnings.length,1);
  assert.equal(check.styles.articleTheme,undefined);
});

test('同名包在预检后增加组件或配置出现重复字段时，旧选择保持不动', t => {
  const { run, write } = setup(t);
  const id = 'ocean@1.0.0';
  const args = ['style','--component','pack','--id',id];
  const meta = {name:'ocean', version:'1.0.0', license:'MIT',
    components:{writing:{file:'writing.md',sha256:sha256('短句')}}};
  write('styles/'+id+'/writing.md','短句');
  write('styles/'+id+'/style.json',JSON.stringify(meta));
  write('styles/ink.md','水墨');
  write('styles/quick.md','清晰');
  const state = '{"schemaVersion":1,"style":{"visual":"ink","writing":"quick"}}';
  const file = write('config.json',state);
  const plan = run(args);
  assert.deepEqual(plan.removed,['writing']);
  meta.components.visual = {file:'visual.md',sha256:sha256('海蓝')};
  write('styles/'+id+'/visual.md','海蓝');
  write('styles/'+id+'/style.json',JSON.stringify(meta));
  run([...args,'--revision',plan.revision,'--save'],{ok:false});
  assert.equal(fs.readFileSync(file,'utf8'),state);
  assert.deepEqual(run(args).removed,['writing','visual']);
  const broken = '{"schemaVersion":1,"style":{"visual":"ink","vi\\u0073ual":"quick"}}';
  write('config.json',broken);
  run(['style','--component','writing','--clear','--save'],{ok:false});
  assert.equal(fs.readFileSync(file,'utf8'),broken);
});

test('保留手写偏好的 UTF-8 标记和原始换行，重复保存不写入', t => {
  const {run,write} = setup(t);
  const text = '\ufeff- 标题用短句\r\n';
  const file = write('profile.md',text);
  const save = rule => run(['profile','--revision',sha256(text),'--rule',rule,'--save']);
  assert.equal(save('标题用短句').changed,false);
  assert.equal(fs.readFileSync(file,'utf8'),text);
  assert.equal(save('先写经历').changed,true);
  assert.equal(fs.readFileSync(file,'utf8'),text+'- 先写经历\r\n');
});

test('权限、空间与版本漂移失败保留原件，重新保存不受影响', t => {
  const { root, write } = setup(t);
  const file = write('profile.md', 'old');
  assert.throws(() => replaceIfCurrent(root,'.write/profile.md','new',sha256('other')));
  for (const code of ['ENOSPC','EACCES']) {
    t.mock.method(fs, 'writeFileSync', () => { throw Object.assign(new Error('I/O'), {code}); });
    assert.throws(() => replaceIfCurrent(root,'.write/profile.md','new',sha256('old')), {code});
    t.mock.restoreAll();
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['profile.md']);
  }
  assert.equal(replaceIfCurrent(root,'.write/profile.md','new',sha256('old')),true);
});
