import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isMain, json, projectPath, projectRoot, sha256, writeNew } from '../../write/scripts/lib/paths.mjs';
import { prepareSite } from './sites.mjs';
import { prepareSocial } from './social.mjs';

const scratch = '.tmp/write-skills';
const work = /\.(mdx?|mp4|mov)$/i;

function privatePath(root, relative) {
  if (typeof relative !== 'string' || relative.split('/').some(part =>
    !part || part === '..' || (part.startsWith('.') && part !== '.tmp'))) {
    throw new Error('请输入项目内明确的普通文件路径。');
  }
  return projectPath(root, relative);
}

function read(root, relative, extension, optional = false) {
  if (typeof relative !== 'string' || !extension.test(relative)) throw new Error('文件类型不符合预期。');
  const file = privatePath(root, relative);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat && optional) return null;
  if (!stat?.isFile() || stat.nlink !== 1) throw new Error('文件缺失或不是普通文件。');
  return fs.readFileSync(file);
}

function resolve(root, specPath) {
  const sourceSpec = read(root, specPath, /\.json$/i);
  const spec = JSON.parse(sourceSpec);
  if (!spec || typeof spec !== 'object' ||
      !['site', 'social'].includes(spec.kind) ||
      typeof spec.version !== 'string' || !spec.version.trim() ||
      typeof spec.acceptance !== 'string' || !spec.acceptance.trim()) {
    throw new Error('须提供渠道类别、作品版本和验收依据。');
  }
  const files = new Map();
  const plan = {
    schemaVersion: 1,
    input: { path: specPath, sha256: sha256(sourceSpec) },
    source: { path: spec.source, sha256: sha256(read(root, spec.source, work)) },
    version: spec.version,
    acceptance: spec.acceptance,
    kind: spec.kind
  };
  const inputs = {
    read: (relative, extension, optional) => read(root, relative, extension, optional),
    resolve: relative => privatePath(root, relative)
  };
  const details = spec.kind === 'site' ? prepareSite(spec, inputs, files) : prepareSocial(spec, inputs, files);
  plan.details = details;
  plan.files = Object.fromEntries([...files].map(([name, bytes]) => [name, sha256(bytes)]));
  return { plan, files };
}

export function prepare(root, specPath) {
  root = projectRoot(root);
  const { plan, files } = resolve(root, specPath);
  fs.mkdirSync(privatePath(root, scratch), { recursive: true, mode: 0o700 });
  const dir = fs.mkdtempSync(privatePath(root, scratch + '/publish-'));
  const bundle = path.relative(root, dir).split(path.sep).join('/');
  const bytes = json(plan);
  for (const [name, file] of files) writeNew(root, bundle + '/' + name, file);
  writeNew(root, bundle + '/plan.json', bytes);
  return { bundle, planSha256: sha256(bytes) };
}

function checkMembers(root, bundle, filenames) {
  const directories = new Set(['']);
  for (const filename of filenames) {
    for (let parent = path.posix.dirname(filename); parent !== '.'; parent = path.posix.dirname(parent)) {
      directories.add(parent);
    }
  }
  for (const relative of directories) {
    const dir = privatePath(root, relative ? bundle + '/' + relative : bundle);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = relative ? relative + '/' + entry.name : entry.name;
      if ((entry.isDirectory() && directories.has(name)) || (entry.isFile() && filenames.has(name))) continue;
      throw new Error('包内含计划以外的文件或目录。');
    }
  }
}

export function verify(root, bundle, expected) {
  root = projectRoot(root);
  if (typeof bundle !== 'string' || !/^\.tmp\/write-skills\/publish-[a-z0-9]+$/i.test(bundle) ||
      typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)) {
    throw new Error('需要准备命令返回的包路径和计划散列。');
  }
  const bytes = read(root, bundle + '/plan.json', /\.json$/);
  if (sha256(bytes) !== expected) throw new Error('计划散列不符。');
  const { input } = JSON.parse(bytes);
  const current = resolve(root, input.path);
  if (json(current.plan) !== bytes.toString('utf8')) throw new Error('源稿、候选、素材或目标基线已变化。');
  checkMembers(root, bundle, new Set(['plan.json', ...current.files.keys()]));
  for (const [name, file] of current.files) {
    const actual = read(root, bundle + '/' + name, /./);
    if (!actual.equals(Buffer.from(file))) throw new Error('包内文件已变化。');
  }
  return { verified: true, bundle, planSha256: expected };
}

if (isMain(import.meta.url)) {
  try {
    const [command, ...args] = process.argv.slice(2);
    const { values } = parseArgs({
      args,
      options: { 'project-root': { type: 'string' }, spec: { type: 'string' }, bundle: { type: 'string' }, sha256: { type: 'string' } }
    });
    const root = values['project-root'];
    if (command === 'prepare' && values.spec && !values.bundle && !values.sha256) {
      process.stdout.write(json(prepare(root, values.spec)));
    } else if (command === 'verify' && values.bundle && values.sha256 && !values.spec) {
      process.stdout.write(json(verify(root, values.bundle, values.sha256)));
    } else {
      throw new Error('用法：prepare --project-root <目录> --spec <项目内 JSON>，或 verify --project-root <目录> --bundle <包路径> --sha256 <散列>。');
    }
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
