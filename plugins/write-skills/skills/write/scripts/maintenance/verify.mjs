// Inspect a direct installation or extracted plugin with trusted code from a verified package.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { isMain } from '../lib/paths.mjs';

export const core = ['write', 'write-article', 'write-photos', 'write-visuals', 'write-archive', 'write-publish'];
const names = new Map([['write-skills/skills/write', core], ['write-video/skills/write-video', ['write-video']]]);
const sha = /^[a-f0-9]{64}$/;

function hash(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024) throw Error();
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function verify(root, trustedHash) {
  if (!path.isAbsolute(root) || !fs.lstatSync(root).isDirectory() || fs.realpathSync.native(root) !== path.resolve(root)) throw Error();
  const file = path.join(root, 'manifest.json');
  const manifestSha256 = hash(file);
  if (trustedHash !== undefined && trustedHash !== manifestSha256) throw Error();
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  const unit = names.get(record.source);
  if (!unit || typeof record.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(record.version)) throw Error();
  // Only the older single-entry core has no siblings field.
  const legacy = unit === core && !Object.hasOwn(record, 'siblings') && /^0\.[0-3]\./.test(record.version);
  const entries = legacy ? ['write'] : unit;
  if (path.basename(root) !== entries[0] || (entries.length > 1
    ? Object.keys(record.siblings).sort().join() !== entries.slice(1).sort().join()
    : Object.hasOwn(record, 'siblings'))) throw Error();
  const report = {root, version:record.version, manifestSha256, entries, added:[], changed:[], unsafe:[], missing:[]};
  for (const entry of entries) {
    const dir = path.join(path.dirname(root), entry);
    const files = entry === entries[0] ? record.files : record.siblings[entry];
    if (!files?.['SKILL.md'] || !Object.entries(files).every(([name,digest]) =>
      /^(?:LICENSE|SKILL\.md|(?:assets|scripts|references)\/[a-zA-Z0-9@_.\/-]+\.(?:md|json|py|mjs|jsx))$/.test(name) &&
      !name.split('/').some(s=>s.startsWith('.') || !s) && typeof digest === 'string' && sha.test(digest))) throw Error();
    const expected = new Set(Object.keys(files));
    const dirs = new Set();
    for (const name of expected) {
      for (let p = path.posix.dirname(name); p !== '.'; p = path.posix.dirname(p)) dirs.add(p);
    }
    function visit(folder) {
      for (const item of fs.readdirSync(path.join(dir,folder), {withFileTypes:true})) {
        const rel = path.posix.join(folder, item.name);
        if (rel === 'manifest.json' && entry === entries[0]) continue;
        const label = entry + '/' + rel;
        if (item.isSymbolicLink()) report.unsafe.push(label);
        else if (item.isDirectory() && dirs.has(rel)) visit(rel);
        else if (!expected.delete(rel)) report.added.push(label);
        else {
          try { if (files[rel] !== hash(path.join(dir, rel))) report.changed.push(label); }
          catch { report.unsafe.push(label); }
        }
      }
    }
    const stat = fs.lstatSync(dir, {throwIfNoEntry:false});
    if (stat?.isDirectory() && fs.realpathSync.native(dir) === dir) visit('');
    else if (stat) report.unsafe.push(entry);
    report.missing.push(...[...expected].map(name=>entry+'/'+name));
  }
  report.ok = ![report.missing,report.added,report.changed,report.unsafe].some(list=>list.length);
  return report;
}

if (isMain(import.meta.url)) {
  try {
    const string = { type: 'string' };
    const {values} = parseArgs({options:{ 'skill-root': string, 'manifest-sha256': string }});
    const root = values['skill-root'] ?? fileURLToPath(new URL('../../',import.meta.url));
    const report = verify(root, values['manifest-sha256']);
    if (!report.ok) process.exitCode = 1;
    process.stdout.write(JSON.stringify(report,null,2)+'\n');
  } catch {
    console.error('校验清单缺失、不兼容或不可信。请核对原版发行页，勿覆盖已有文件。');
    process.exitCode = 2;
  }
}
