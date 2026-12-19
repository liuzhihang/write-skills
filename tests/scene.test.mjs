#!/usr/bin/env node

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, rename, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const validator = join(dirname(fileURLToPath(import.meta.url)), '../plugins/write-skills/skills/write/scripts/visuals/check-scene.mjs');
const scratch = await mkdtemp(join(tmpdir(), 'scene-spec-validator-test-'));
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const run = (specPath, root) =>
  spawnSync(process.execPath, [validator, '--source', specPath.slice(root.length+1), '--project-root', root], {encoding: 'utf8'});

try {
  await mkdir(join(scratch, 'source'), {recursive: true});
  const assetsLock = Buffer.from('{"assets":[]}\n');
  const card = Buffer.from('synthetic-card-bytes');
  const asset = Buffer.from('synthetic-raster-bytes');
  await writeFile(join(scratch, 'source/assets.lock.json'), assetsLock);
  await writeFile(join(scratch, 'source/raster.png'), asset);
  await writeFile(join(scratch, '01-card.png'), card);

  const valid = {
    schemaVersion: 1,
    format: 'scene-spec/v1',
    producer: {skill: 'write', version: '1.0.0'},
    styleTokenVersion: 1,
    canvas: {width: 1080, height: 1440},
    assetsLock: {file: 'source/assets.lock.json', sha256: sha256(assetsLock)},
    cards: [
      {
        id: 'P01',
        file: '01-card.png',
        fileSha256: sha256(card),
        purpose: 'test card',
        elements: [
          {id: 'title', role: 'title', kind: 'text', bbox: [40, 40, 500, 100], text: '标题'},
          {id: 'image', role: 'figure', kind: 'raster', bbox: [40, 160, 500, 100],
            asset: {file: 'source/raster.png', sha256: sha256(asset)}},
        ],
        connectors: [],
        zOrder: ['title', 'image'],
      },
    ],
  };

  const writeSpec = async (name, value) => {
    const specPath = join(scratch, name);
    await writeFile(specPath, `${JSON.stringify(value, null, 2)}\n`);
    return specPath;
  };

  const validResult = run(await writeSpec('valid.json', valid), scratch);
  assert.equal(validResult.status, 0, validResult.stderr);
  assert.match(validResult.stdout, /SCHEMA_VALID/u);

  const atRoot = run(await writeSpec('source/scene-spec.json', valid), scratch);
  assert.equal(atRoot.status, 0, atRoot.stderr);
  await mkdir(join(scratch, 'drafts', 'gallery', 'records'), {recursive: true});
  const nonstandard = run(await writeSpec('drafts/gallery/records/scene-spec.json', valid), scratch);
  assert.equal(nonstandard.status, 0, nonstandard.stderr);
  await mkdir(join(scratch, 'drafts', 'gallery', 'source'));
  const renamed = run(await writeSpec('drafts/gallery/source/scene.json', valid), scratch);
  assert.equal(renamed.status, 0, renamed.stderr);

  const workAssetsLock = Buffer.from('{"assets":[]}');
  const workCard = Buffer.from('synthetic-work-card-bytes');
  const workAsset = Buffer.from('synthetic-work-raster-bytes');
  await mkdir(join(scratch, 'works'));
  for (const skill of ['write', 'wechat-article', 'wechat-photos']) {
    const draft = join(scratch, 'drafts', skill);
    const work = join(scratch, 'works', skill);
    await mkdir(join(draft, 'source'), {recursive: true});
    await writeFile(join(draft, 'source/assets.lock.json'), workAssetsLock);
    await writeFile(join(draft, '01-card.png'), workCard);
    await writeFile(join(draft, 'source/raster.png'), workAsset);
    const record = structuredClone(valid);
    record.producer.skill = skill;
    record.assetsLock.sha256 = sha256(workAssetsLock);
    record.cards[0].fileSha256 = sha256(workCard);
    record.cards[0].elements[1].asset.sha256 = sha256(workAsset);
    await writeFile(join(draft, 'source/scene-spec.json'), JSON.stringify(record));

    const beforeMove = run(join(draft, 'source/scene-spec.json'), scratch);
    assert.equal(beforeMove.status, 0, `${skill} in drafts\n${beforeMove.stderr}`);
    await rename(draft, work);
    const afterMove = run(join(work, 'source/scene-spec.json'), scratch);
    assert.equal(afterMove.status, 0, `${skill} in works\n${afterMove.stderr}`);
    assert.match(afterMove.stdout, /FILES_VALID/u);
  }

  const work = join(scratch, 'works', 'write');
  const canonical = (value) => writeSpec('works/write/source/scene-spec.json', value);
  const atProjectRoot = structuredClone(valid);
  await writeFile(join(scratch, 'project-only.png'), card);
  atProjectRoot.cards[0].file = 'project-only.png';
  const projectRelative = run(await canonical(atProjectRoot), scratch);
  assert.equal(projectRelative.status, 1);
  assert.match(projectRelative.stderr, /assetsLock\.sha256 does not match/u);
  assert.match(projectRelative.stderr, /cards\/0\.file must be a regular project file/u);
  assert.match(projectRelative.stderr, /elements\/1\/asset\.sha256 does not match/u);

  const outside = structuredClone(valid);
  outside.cards[0].file = '../../01-card.png';
  const traversal = run(await canonical(outside), scratch);
  assert.equal(traversal.status, 1);
  assert.match(traversal.stderr, /must not contain dot segments/u);

  outside.cards[0].file = '.private.png';
  await writeFile(join(work, '.private.png'), card);
  const hidden = run(await canonical(outside), scratch);
  assert.equal(hidden.status, 1);
  assert.match(hidden.stderr, /cards\/0\.file must be a regular project file/u);

  await symlink(join(scratch, 'source'), join(work, 'linked-source'));
  outside.cards[0].elements[1].asset.file = 'linked-source/raster.png';
  const linkedAsset = run(await canonical(outside), scratch);
  assert.equal(linkedAsset.status, 1);
  assert.match(linkedAsset.stderr, /elements\/1\/asset\.file must be a regular project file/u);

  const linkedWork = join(scratch, 'works', 'linked');
  await symlink(work, linkedWork);
  const linkedSpec = run(join(linkedWork, 'source/scene-spec.json'), scratch);
  assert.equal(linkedSpec.status, 1);
  assert.match(linkedSpec.stderr, /SCHEMA_INVALID/u);

  const unknown = structuredClone(valid);
  unknown.producer.skill = 'other';
  assert.match(run(await writeSpec('unknown.json', unknown), scratch).stderr, /unsupported/);

  const privateField = structuredClone(valid);
  privateField.cards[0].purpose = 'sessionToken=' + '合成字段';
  const hiddenResult = run(await writeSpec('invalid-content.json', privateField), scratch);
  assert.equal(hiddenResult.status, 1);
  assert.doesNotMatch(hiddenResult.stderr + hiddenResult.stdout, /合成字段/);
  const extras = structuredClone(valid);
  extras.extra = true;
  extras.producer.extra = true;
  extras.cards[0].extra = true;
  extras.cards[0].elements[0].extra = true;
  const extrasResult = run(await writeSpec('extras.json', extras), scratch);
  assert.equal(extrasResult.status, 1);
  assert.match(extrasResult.stderr, /unknown field/u);

  const nullResult = run(await writeSpec('null.json', null), scratch);
  assert.equal(nullResult.status, 1);
  assert.match(nullResult.stderr, /# must be an object/u);
  assert.doesNotMatch(nullResult.stderr, /TypeError/u);

  const duplicateZ = structuredClone(valid);
  duplicateZ.cards[0].zOrder = ['title', 'title'];
  const duplicateResult = run(await writeSpec('duplicate-z.json', duplicateZ), scratch);
  assert.equal(duplicateResult.status, 1);
  assert.match(duplicateResult.stderr, /zOrder contains duplicates/u);

  await writeFile(join(scratch, 'linked-target.png'), card);
  await symlink('linked-target.png', join(scratch, 'linked-card.png'));
  const linked = structuredClone(valid);
  linked.cards[0].file = 'linked-card.png';
  const linkedResult = run(await writeSpec('linked.json', linked), scratch);
  assert.equal(linkedResult.status, 1);
  assert.match(linkedResult.stderr, /symbolic link/u);

  process.stdout.write('validate-scene-spec: PASS\n');
} finally {
  await rm(scratch, {recursive: true, force: true});
}
