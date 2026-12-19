#!/usr/bin/env node

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, rm, symlink, writeFile} from 'node:fs/promises';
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
  await writeFile(join(scratch, 'source/assets.lock.json'), assetsLock);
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
        ],
        connectors: [],
        zOrder: ['title'],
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
