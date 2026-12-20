import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { locate, place, readSetting, editProfile } from './lib/settings.mjs';
import { components, listThemes, resolveStyle, setStyle } from './lib/styles.mjs';
import { json, skillRoot } from './lib/paths.mjs';

const options = Object.fromEntries(['project-root', 'workspace-root', 'source', 'scope', 'revision',
  'rule', 'previous', 'component', 'id', 'from'].map(k => [k, { type: 'string' }]));
for (const key of ['save', 'clear']) options[key] = { type: 'boolean' };

function run() {
  const { values: opt, positionals } = parseArgs({ allowPositionals: true, options });
  if (positionals.length !== 1) throw new Error('请选择 inspect、profile 或 style。');
  const [action] = positionals;
  if (opt['workspace-root'] && opt['project-root']) throw new Error('请选择一种定位方式。');
  if (action !== 'inspect' && !opt['project-root']) throw new Error('变更前先确认项目位置，使用 --project-root。');
  const root = locate({ project: opt['project-root'], workspace: opt['workspace-root'], source: opt.source });
  const scope = opt.scope ?? 'project';
  if (action === 'profile') {
    if (!opt.save) throw new Error('先核对规则原文，明确保存时使用 --save。');
    return editProfile(place(root, scope), opt);
  }
  if (action === 'themes') return { themes: listThemes(root) };
  if (action === 'style') return setStyle(root, { ...opt, scope });
  if (action !== 'inspect') throw new Error('未知操作。');
  const version = fs.readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8')
    .match(/^\s+version:\s*["']?([0-9A-Za-z.+-]+)/m)?.[1];
  const result = { skillRoot, version, projectRoot: root, profiles: {}, styles: {}, warnings: [] };
  for (const name of ['user', 'project']) {
    try {
      const { file, revision } = readSetting(place(root, name), 'profile.md');
      result.profiles[name] = { file, revision: revision ?? 'new' };
    } catch (e) { result.warnings.push(e.code ? name + ' 的偏好不可读。' : e.message); }
  }
  for (const key of components) {
    if (opt.component && opt.component !== key) continue;
    try { result.styles[key] = resolveStyle(root, key); }
    catch (e) { result.warnings.push(key + ' ' + (e.code ? '风格不可读，请检查路径及权限。' : e.message)); }
  }
  if (opt.component && !components.includes(opt.component)) throw new Error('未知风格项。');
  return result;
}
try { process.stdout.write(json(run())); }
catch (e) {
  console.error(e.code ? '设置未完成，请检查参数、路径和权限。' : e.message);
  process.exitCode = 1;
}
