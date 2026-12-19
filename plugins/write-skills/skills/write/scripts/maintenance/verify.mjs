// Run from a known release to inspect an existing installation without executing its code.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

function hash(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024) throw Error();
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function verify() {
  const string = { type: 'string' };
  const {values} = parseArgs({options:{ 'skill-root': string, 'manifest-sha256': string }});
  const root = values['skill-root'] ?? fileURLToPath(new URL('../../',import.meta.url));
  if (!path.isAbsolute(root) || !fs.lstatSync(root).isDirectory()) throw Error();
  const file = path.join(root, 'manifest.json');
  const manifestSha256 = hash(file);
  if (values['manifest-sha256'] !== undefined && values['manifest-sha256'] !== manifestSha256) throw Error();
  const record = JSON.parse(fs.readFileSync(file,'utf8'));
  const validName = /^(?:LICENSE|SKILL\.md|(?:assets|scripts|references)\/[a-zA-Z0-9@_.\/-]+\.(?:md|json|py|mjs))$/;
  const sha = /^[a-f0-9]{64}$/;
  if (record.source !== 'write-skills/skills/write' || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(record.version) ||
      !record.files?.['SKILL.md'] || !Object.entries(record.files).every(([name,digest]) =>
        validName.test(name) && !name.split('/').some(s=>s.startsWith('.') || !s) && sha.test(digest))) throw Error();
  const expected = new Set(Object.keys(record.files));
  const report = {root, version:record.version, manifestSha256, added:[], changed:[], unsafe:[]};
  const dirs = new Set(['']);
  for (const name of expected) {
    for (let p = path.posix.dirname(name); p !== '.'; p = path.posix.dirname(p)) dirs.add(p);
  }
  function visit(dir) {
    for (const entry of fs.readdirSync(path.join(root,dir),{withFileTypes:true})) {
      const rel = path.posix.join(dir, entry.name);
      if (rel === 'manifest.json') continue;
      if (entry.isSymbolicLink()) report.unsafe.push(rel);
      else if (entry.isDirectory() && dirs.has(rel)) visit(rel);
      else if (!expected.has(rel)) report.added.push(rel);
      else {
        expected.delete(rel);
        try { if (record.files[rel] !== hash(path.join(root, rel))) report.changed.push(rel); }
        catch { report.unsafe.push(rel); }
      }
    }
  }
  visit('');
  report.missing = [...expected];
  report.ok = ![report.missing, report.added, report.changed, report.unsafe].some(list => list.length);
  if (!report.ok) process.exitCode=1;
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
}
try { verify(); } catch {
  console.error('校验清单缺失、不兼容或不可信。请核对原版发行页，勿覆盖已有文件。');
  process.exitCode = 2;
}
