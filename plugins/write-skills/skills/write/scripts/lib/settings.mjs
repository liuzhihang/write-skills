import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sensitive } from './text.mjs';
import { contains, projectPath, projectRoot, replaceIfCurrent, sha256 } from './paths.mjs';

export function locate({ project, workspace, source }) {
  if (!project && !workspace) throw new Error('请指定项目或唯一明确的工作区。');
  const root = projectRoot(project || workspace);
  if (!source) return root;
  const target = projectPath(root, source);
  if (!fs.statSync(target).isFile()) throw new Error('目标稿件不是普通文件。');
  if (project) return root;
  let dir = path.dirname(target);
  while (contains(root, dir)) {
    const marker = projectPath(dir, '.write');
    const stat = fs.lstatSync(marker, { throwIfNoEntry: false });
    if (stat) {
      if (!stat.isDirectory()) throw new Error('请检查 .write/ 目录。');
      fs.accessSync(marker, fs.constants.R_OK | fs.constants.X_OK);
      return dir;
    }
    if (dir === root) break;
    dir = path.dirname(dir);
  }
  return root;
}

export function place(root, scope) {
  if (scope === 'project') return { root: projectRoot(root), base: '.write', scope };
  if (scope === 'user') {
    const home = os.homedir();
    if (!path.isAbsolute(home)) throw new Error('请指定用户主目录的绝对路径。');
    return { root: projectRoot(fs.realpathSync.native(home)), base: '.config/write-skills', scope };
  }
  throw new Error('配置位置必须为 project 或 user。');
}

// JSON.parse silently drops earlier duplicate keys. Count object members
// outside strings before and after parsing, including nested service records.
export function parseSettings(raw) {
  const data = JSON.parse(raw);
  const members = s => s.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length;
  if (members(raw) !== members(JSON.stringify(data))) throw new Error('设置中存在重复字段。');
  return data;
}

export function readSetting(loc, name) {
  const relative = loc.base + '/' + name;
  let file;
  try {
    file = projectPath(loc.root, relative);
    if (fs.statSync(file).size > 1024 * 1024) throw new Error('设置文件过大。');
    const bytes = fs.readFileSync(file);
    return { file, relative, value: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      revision: sha256(bytes), bom: bytes.subarray(0,3).toString('hex') === 'efbbbf' };
  } catch (e) {
    if (file && e.code === 'ENOENT') return { file, relative, value: '', revision: null };
    const hint = loc.scope === 'user' ? '~/' + relative : relative;
    throw new Error(hint + ' 不可读，请检查路径中的链接、文件类型、大小及权限。');
  }
}

// For ordinary one-line preferences only. Free-form sections are edited as Markdown.
export function editProfile(loc, { rule, previous, revision }) {
  const original = readSetting(loc, 'profile.md');
  if ((original.revision ?? 'new') !== revision) throw new Error('偏好已变化，请重读原文。');
  for (const item of [rule, previous]) {
    if (item !== undefined && (!item.trim() || /[\x00-\x1f\u2028\u2029]|<!--|-->/u.test(item) ||
      sensitive(item) || /(?:-----BEGIN .*PRIVATE KEY|api key\s*[=:]|https?:\/\/\S+\?\S+)/i.test(item))) {
      throw new Error('只接受单行创作偏好。含注释的段落请原位编辑，不要写入凭据或私有链接。');
    }
  }
  if (!rule && !previous) throw new Error('缺少要保存或撤销的偏好。');
  const before = original.value;
  const entry = text => '- ' + text.trim();
  const lines = before.split(/(?<=\n)/);
  const boundary = lines.findIndex(s => /^ {0,3}#{1,6}(?:\s|$)/.test(s));
  const header = lines.slice(0, boundary < 0 ? lines.length : boundary);
  if ((boundary >= 0 && !header.some(s => s.trim())) ||
      header.some(s => (s.trim() && !/^- \S/.test(s)) || /<!--|-->/.test(s))) {
    throw new Error('原文含复杂段落，请核实作用范围并原位编辑。');
  }
  const matches = value => header.flatMap((line, i) => line.trimEnd() === entry(value) ? [i] : []);
  const target = previous ? matches(previous) : [];
  if (previous && target.length !== 1) throw new Error('原规则不存在或不唯一。请先核实具体段落。');
  const exists = rule && matches(rule).length > 0;
  const nl = before.includes('\r\n') ? '\r\n' : '\n';
  if (previous) {
    const i = target[0];
    lines[i] = !rule || (exists && previous.trim() !== rule.trim()) ? '' : entry(rule) + (lines[i].match(/\r?\n$/)?.[0] ?? '');
  } else if (!exists) {
    // Insert before the first section, never accidentally inherit a scene-specific heading.
    if (boundary < 0) lines.push((before && !before.endsWith('\n') ? nl : '') + entry(rule) + nl);
    else {
      const i = header.findLastIndex(line => line.trim()) + 1;
      lines.splice(i, 0, entry(rule) + nl + (i === boundary ? nl : ''));
    }
  }
  const content = (original.bom ? '\ufeff' : '') + lines.join('');
  const changed = replaceIfCurrent(loc.root, original.relative, content, original.revision);
  return { scope: loc.scope, file: original.file, changed, revision: sha256(content) };
}
