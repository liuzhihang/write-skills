import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepare, verify } from '../plugins/write-skills/skills/write-publish/scripts/prepare.mjs';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'write-social-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, content) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const spec = {
    kind: 'social', platform: 'xiaohongshu', account: 'fixture account', operation: 'prepare',
    source: 'work/post.md', version: 'v3', acceptance: 'Accepted fixture', format: 'photos',
    title: '测试标题', body: '第一行\n第二行', tags: ['测试'],
    assets: ['work/02.png', 'work/01.png'], cover: { kind: 'asset', index: 2 }
  };
  write(spec.source, 'original');
  write('work/01.png', 'image 1 bytes');
  write('work/02.png', 'image 2 bytes');
  return { root, spec, write, save: () => write('spec.json', JSON.stringify(spec)),
    read: file => fs.readFileSync(path.join(root, file), 'utf8') };
}

test('photo release sheet preserves exact copy, explicit cover and upload order', t => {
  const f = fixture(t);
  f.save();
  const { bundle, planSha256 } = prepare(f.root, 'spec.json');
  const plan = JSON.parse(f.read(bundle + '/plan.json'));
  const sheet = f.read(bundle + '/release-sheet.txt');
  assert.equal(plan.details.body, f.spec.body);
  assert.equal(plan.details.cover.path, 'work/01.png');
  assert.deepEqual(plan.details.media.map(item => item.path), f.spec.assets);
  assert.match(sheet, /第一行\n第二行/);
  assert.match(sheet, /01\.png（第 2 张）/);
  assert.match(sheet, /02\.png\n2\. .*01\.png/);
  assert.equal(f.read(f.spec.source), 'original');
  assert.equal(verify(f.root, bundle, planSha256).verified, true);
  f.write('work/02.png', 'changed image');
  assert.throws(() => verify(f.root, bundle, planSha256), /素材或目标基线已变化/);
});

test('video release sheet supports explicit scheduling with timezone and frame', t => {
  const f = fixture(t);
  f.write('work/video.mp4', 'synthetic clip');
  Object.assign(f.spec, { platform: 'wechat-channels', format: 'video', source: 'work/video.mp4',
    assets: ['work/video.mp4'], cover: { kind: 'frame', seconds: 1.25 }, shortTitle: '样例',
    operation: 'schedule', scheduledAt: '2030-01-20T18:03:00+08:00' });
  f.save();
  const { bundle } = prepare(f.root, 'spec.json');
  assert.match(f.read(bundle + '/release-sheet.txt'), /2030-01-20T18:03:00\+08:00/);
  assert.match(f.read(bundle + '/release-sheet.txt'), /video\.mp4（1\.25 秒取帧）/);
  f.spec.scheduledAt = '2030-02-30T18:03:00+08:00';
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /实际日期/);
  f.spec.scheduledAt = '2030-01-20T18:03:00';
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /显式时区/);
});

test('publish intent stays local, cannot run an execute command or reuse a changed sheet', t => {
  const f = fixture(t);
  Object.assign(f.spec, { platform: 'douyin', operation: 'publish' });
  f.save();
  const { bundle, planSha256 } = prepare(f.root, 'spec.json');
  assert.deepEqual(fs.readdirSync(path.join(f.root, bundle)).sort(), ['plan.json', 'release-sheet.txt']);
  const cli = fileURLToPath(new URL('../plugins/write-skills/skills/write-publish/scripts/prepare.mjs', import.meta.url));
  const denied = spawnSync(process.execPath, [
    cli, 'execute', '--project-root', f.root, '--bundle', bundle, '--sha256', planSha256
  ], { encoding: 'utf8' });
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /用法/);
  f.spec.operation = 'draft';
  f.save();
  assert.throws(() => verify(f.root, bundle, planSha256), /基线已变化/);
  f.spec.assets[1] = 'work/../work/01.png';
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /普通文件路径/);
  f.spec.assets[1] = 'work/01.png';
  f.spec.cover.index = 3;
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /指定独立封面/);
});

test('one accepted photo work can prepare a site candidate and social release sheet against the same assets', t => {
  const f = fixture(t);
  f.save();
  const article = '# 同一作品\n\n![第二张](photo/02.png)\n![第一张](photo/01.png)\n';
  f.write('.tmp/candidate.md', article);
  f.write('site.json', JSON.stringify({
    kind: 'site', platform: 'astro', destination: 'Test site', source: f.spec.source,
    version: f.spec.version, acceptance: f.spec.acceptance,
    candidate: '.tmp/candidate.md', target: 'site/posts/one-work.md',
    assets: f.spec.assets.map(source => ({ source, path: 'photo/' + path.basename(source) }))
  }));
  const social = prepare(f.root, 'spec.json');
  const site = prepare(f.root, 'site.json');
  const socialPlan = JSON.parse(f.read(social.bundle + '/plan.json'));
  const sitePlan = JSON.parse(f.read(site.bundle + '/plan.json'));
  assert.deepEqual(socialPlan.source, sitePlan.source);
  assert.deepEqual(socialPlan.details.media.map(item => item.sha256),
    sitePlan.details.assets.map(item => item.sha256));
  assert.equal(verify(f.root, social.bundle, social.planSha256).verified, true);
  assert.equal(verify(f.root, site.bundle, site.planSha256).verified, true);
});

test('social preparation is portable and rejects repeated contents or unverified video channel photos', t => {
  const f = fixture(t);
  f.save();
  const { bundle, planSha256 } = prepare(f.root, 'spec.json');
  const destination = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'write-social-copy-')));
  t.after(() => fs.rmSync(destination, { recursive: true, force: true }));
  fs.cpSync(f.root, destination, { recursive: true });
  const sheet = f.read(bundle + '/release-sheet.txt');
  assert.equal(sheet.includes(f.root), false);
  assert.match(sheet, /1\. work\/02\.png\n2\. work\/01\.png/);
  assert.equal(verify(destination, bundle, planSha256).verified, true);

  f.write('work/copied.png', f.read('work/02.png'));
  f.spec.assets[1] = 'work/copied.png';
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /重复内容/);
  f.spec.platform = 'wechat-channels';
  f.spec.assets[1] = 'work/01.png';
  f.save();
  assert.throws(() => prepare(f.root, 'spec.json'), /仅支持成片/);
});

test('reviewing a past schedule remains deterministic without authorizing a scheduled submission', t => {
  const f = fixture(t);
  Object.assign(f.spec, { operation: 'schedule', scheduledAt: '2020-01-20T18:03:00+08:00' });
  f.save();
  const { bundle, planSha256 } = prepare(f.root, 'spec.json');
  assert.match(f.read(bundle + '/release-sheet.txt'), /确认排期尚未过期/);
  assert.equal(verify(f.root, bundle, planSha256).verified, true);
});
