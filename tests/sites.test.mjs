import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepare, verify } from '../plugins/write-skills/skills/write-publish/scripts/prepare.mjs';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'write-sites-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, content) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const spec = {
    kind: 'site', platform: 'astro', destination: 'Test site', version: 'v2', acceptance: 'Approved fixture',
    source: 'work/article.md', candidate: '.tmp/candidate.md', target: 'site/posts/sample.mdx',
    assets: [{ source: 'work/image.png', path: 'images/figure.png' }]
  };
  const original = '# Original\n';
  const candidate = '# Title\n\n![Figure](images/figure.png)\n\n~~~md\n![Example](example.png)\n~~~\n';
  write(spec.source, original);
  write(spec.candidate, candidate);
  write(spec.assets[0].source, 'fixture image bytes');
  return {
    root, write, original, candidate, spec,
    save: () => write('spec.json', JSON.stringify(spec)),
    read: name => fs.readFileSync(path.join(root, name), 'utf8')
  };
}

test('Astro preparation creates an isolated single-work candidate and rechecks it through the CLI', t => {
  const f = fixture(t);
  f.save();
  const cli = fileURLToPath(new URL('../plugins/write-skills/skills/write-publish/scripts/prepare.mjs', import.meta.url));
  const call = (command, ...args) => JSON.parse(execFileSync(process.execPath,
    [cli, command, '--project-root', f.root, ...args]));
  const { bundle, planSha256 } = call('prepare', '--spec', 'spec.json');
  const plan = JSON.parse(f.read(bundle + '/plan.json'));
  assert.equal(plan.details.state, 'create');
  assert.equal(f.read(bundle + '/files/' + f.spec.target), f.candidate);
  assert.equal(f.read(bundle + '/files/site/posts/images/figure.png'), 'fixture image bytes');
  assert.match(f.read(bundle + '/diff.txt'), /^--- \/dev\/null\n\+\+\+ site\/posts\/sample.mdx/m);
  assert.equal(f.read(f.spec.source), f.original);
  assert.equal(fs.existsSync(path.join(f.root, 'site')), false);
  assert.equal(call('verify', '--bundle', bundle, '--sha256', planSha256).verified, true);
  const second = prepare(f.root, 'spec.json');
  assert.notEqual(bundle, second.bundle);
  assert.equal(planSha256, second.planSha256);
});

test('Hexo existing article and images get a diff without overwriting their baseline', t => {
  const f = fixture(t);
  f.spec.platform = 'hexo';
  f.spec.target = 'site/posts/sample.md';
  f.write(f.spec.target, '# Existing title\n\nExisting body.\n');
  f.write('site/posts/images/figure.png', 'existing photo');
  f.save();
  const { bundle, planSha256 } = prepare(f.root, 'spec.json');
  const plan = JSON.parse(f.read(bundle + '/plan.json'));
  assert.equal(plan.details.state, 'different');
  assert.equal(plan.details.assets[0].state, 'different');
  assert.match(f.read(bundle + '/diff.txt'), /^-Existing body\.$/m);
  assert.equal(f.read('site/posts/images/figure.png'), 'existing photo');
  assert.throws(() => verify(f.root, bundle, '0'.repeat(64)), /计划散列不符/);
  f.write(f.spec.target, '# New remote baseline\n');
  assert.throws(() => verify(f.root, bundle, planSha256), /基线已变化/);
});

test('Yuque candidate requires an exported baseline and verifies the isolated package', t => {
  const f = fixture(t);
  Object.assign(f.spec, { platform: 'yuque', target: 'document-id-1', baseline: '.tmp/export.md' });
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /文件缺失/);
  f.write(f.spec.baseline, f.candidate);
  const { bundle, planSha256 } = prepare(f.root, 'spec.json');
  const plan = JSON.parse(f.read(bundle + '/plan.json'));
  assert.equal(plan.details.target, 'document-id-1');
  assert.equal(plan.details.state, 'unchanged');
  assert.equal(plan.details.assets[0].state, 'staged');
  f.write(bundle + '/files/extra.md', 'unexpected file');
  assert.throws(() => verify(f.root, bundle, planSha256), /计划以外/);
  fs.unlinkSync(path.join(f.root, bundle, 'files/extra.md'));
  f.write(bundle + '/files/document.md', 'affected package');
  assert.throws(() => verify(f.root, bundle, planSha256), /包内文件已变化/);
});

test('source aliases, missing inline images, escape paths and symlink targets are refused', t => {
  const f = fixture(t);
  const target = f.spec.target;
  f.spec.target = 'work/article.md';
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /权威稿路径/);
  f.spec.target = '../outside.md';
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /内容目录内/);
  f.spec.target = target;
  f.spec.assets[0].path = 'images/other.png';
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /未在候选稿中找到/);
  const assets = f.spec.assets;
  f.spec.assets = [];
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /缺少素材声明/);
  f.spec.assets = assets;
  f.spec.assets[0].path = 'images/figure.png';
  f.save();
  fs.symlinkSync(path.join(f.root, 'work'), path.join(f.root, 'site'));
  assert.throws(() => prepare(f.root, 'spec.json'), /路径含链接/);
  assert.equal(f.read(f.spec.source), f.original);
});

test('site images resolve dot paths, in-site parents, explicit public paths and URL suffixes', t => {
  const f = fixture(t);
  Object.assign(f.spec, { siteRoot: 'site', publicDir: 'site/public' });
  f.spec.assets = [
    { source: 'work/image.png', path: 'figure.png' },
    { source: 'work/image.png', path: '../assets/同一 张.png' },
    { source: 'work/image.png', path: '/images/banner.png' }
  ];
  const candidate = [
    '![Here](./figure.png?resize=wide#figure)',
    '![Asset](../assets/%E5%90%8C%E4%B8%80%20%E5%BC%A0.png#picture)',
    '![Public](/images/banner.png?uri=https://example.test#hero)',
    '![Remote](//example.test/images/remote.png)',
    ''
  ].join('\n');
  f.write(f.spec.candidate, candidate);
  f.save();
  const { bundle, planSha256 } = prepare(f.root, 'spec.json');
  assert.equal(f.read(bundle + '/files/' + f.spec.target), candidate);
  const plan = JSON.parse(f.read(bundle + '/plan.json'));
  assert.deepEqual(plan.details.assets.map(item => item.target), [
    'site/posts/figure.png', 'site/assets/同一 张.png', 'site/public/images/banner.png'
  ]);
  assert.equal(verify(f.root, bundle, planSha256).verified, true);

  delete f.spec.publicDir;
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /publicDir/);
});

test('site paths reject encoded separators, traversal and candidate-target aliasing', t => {
  const f = fixture(t);
  f.spec.siteRoot = 'site';
  f.save();
  for (const reference of ['a%2fb.png', 'a%5cb.png', 'a%252e.png', '%2e%2e/a.png', 'a%ZZ.png',
    '../../out.png', '../../site/posts/a.png', 'images//a.png']) {
    f.write(f.spec.candidate, '![Image](' + reference + ')\n');
    assert.throws(() => prepare(f.root, 'spec.json'), /路径|目录内/);
  }
  f.spec.candidate = f.spec.target;
  f.write(f.spec.target, '# Title');
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /候选稿和目标须使用不同路径/);
});

test('hard links are refused for release inputs', t => {
  const f = fixture(t);
  fs.linkSync(path.join(f.root, 'work/image.png'), path.join(f.root, 'work/linked-image.png'));
  f.spec.assets[0].source = 'work/linked-image.png';
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /路径含链接|不是普通文件/);
});

test('project-root site maps public images without allowing parent traversal', t => {
  const f = fixture(t);
  Object.assign(f.spec,{siteRoot:'.',target:'src/content/post.md',publicDir:'public'});
  f.spec.assets[0].path = '/images/figure.png';
  f.write(f.spec.candidate,'![图](/images/figure.png)');
  f.save();
  const {bundle,planSha256} = prepare(f.root,'spec.json');
  assert.equal(f.read(bundle+'/files/public/images/figure.png'),'fixture image bytes');
  assert.equal(verify(f.root,bundle,planSha256).verified,true);
  for (const bad of ['../../../back.png','/../back.png','../../.write/hidden.png']) {
    f.write(f.spec.candidate,'![图]('+bad+')');
    f.spec.assets[0].path = bad;
    f.save();
    assert.throws(()=>prepare(f.root,'spec.json'),/目录内|隐藏路径/);
  }
});
