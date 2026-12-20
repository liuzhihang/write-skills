import fs from 'node:fs';
import { validateTheme } from '../preview/theme.mjs';
import path from 'node:path';
import { json, projectPath, replaceIfCurrent, sha256, skillRoot, writeNew } from './paths.mjs';
import { place, readSetting, parseSettings } from './settings.mjs';

export const components = ['writing', 'visual', 'articleTheme'];
const fields = ['pack', ...components];
const idPattern = /^[a-z][a-z0-9-]{0,63}$/;
const versionPattern = /^[a-z][a-z0-9-]{0,63}@\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const plain = x => x && typeof x === 'object' && !Array.isArray(x);
const valid = (key, id) => fields.includes(key) && typeof id === 'string' &&
  (versionPattern.test(id) || (key !== 'pack' && idPattern.test(id)));

function config(loc) {
  const item = readSetting(loc, 'config.json');
  let data;
  try { data = item.revision ? parseSettings(item.value) : { schemaVersion: 1, style: {} }; }
  catch { throw new Error(loc.scope + ' 的 config.json 格式有误，已保留原件。'); }
  if (!plain(data) || data.schemaVersion !== 1 || !plain(data.style) ||
      Object.keys(data).some(k => !['schemaVersion', 'style'].includes(k)) ||
      Object.entries(data.style).some(([k, v]) => !valid(k, v))) {
    throw new Error(loc.scope + ' 的风格配置版本或字段不受支持，已保留原件。');
  }
  return { ...item, data };
}

function builtinTheme(id) {
  const name = id === 'neutral' ? 'default' : id;
  return path.join(skillRoot, 'assets/themes', name + '.json');
}

function fetchResource(loc, relative) {
  const file = loc.scope === 'builtin' ? (/^[a-z][a-z0-9-]*\.json$/.test(relative)
    ? builtinTheme(relative.slice(0, -5)) : path.join(skillRoot, 'assets/styles', relative))
    : projectPath(loc.root, loc.base + '/styles/' + relative);
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.nlink !== 1 || st.size > 262144) throw new Error();
    const bytes = fs.readFileSync(file);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!text.trim() || text.includes('\0')) throw new Error();
    if (relative.endsWith('.json') && !relative.endsWith('/style.json')) validateTheme(parseSettings(text));
    return { file, bytes, digest: sha256(bytes) };
  } catch { throw new Error(loc.scope + ' 的风格文件缺失、不可读或格式有误，请检查 ' + relative); }
}

function pack(loc, id, only) {
  if (!versionPattern.test(id)) throw new Error('请用 名称@版本 指定整包。');
  const index = fetchResource(loc, id + '/style.json');
  let meta;
  try { meta = parseSettings(index.bytes.toString('utf8')); } catch { throw new Error('风格包清单无效。'); }
  if (!plain(meta) || meta.name + '@' + meta.version !== id || !plain(meta.components) ||
      !Object.keys(meta.components).length || typeof meta.license !== 'string' || !meta.license.trim() ||
      !Array.isArray(meta.examples ?? []) || (meta.examples?.length ?? 0) > 8 ||
      Object.keys(meta).some(k => !['name', 'version', 'license', 'components', 'examples'].includes(k))) {
    throw new Error('请核对风格清单、版本及许可。');
  }
  const files = new Map([['style.json', index]]);
  function check(item, name) {
    if (!plain(item) || item.file !== name || files.has(name)) throw new Error('风格包路径无效。');
    const asset = fetchResource(loc, id + '/' + name);
    if (asset.digest !== item.sha256) throw new Error('风格包内容有变化，请修复原件。');
    files.set(name, asset);
  }
  for (const [key, item] of Object.entries(meta.components)) {
    if (!components.includes(key)) throw new Error('未知风格组件。');
    if (only && key !== only) continue;
    check(item, key + (key === 'articleTheme' ? '.json' : '.md'));
  }
  if (!only) for (const [i, item] of (meta.examples ?? []).entries()) check(item, 'example-' + (i+1) + '.md');
  return { files, meta };
}

function select(loc, component, id, whole) {
  let res;
  if (versionPattern.test(id)) {
    const { files, meta } = pack(loc, id, whole ? undefined : component);
    const item = meta.components[component];
    if (whole && !item) return;
    if (!item) throw new Error(id + ' 没有指定组件 ' + component);
    res = files.get(item.file);
  } else {
    res = fetchResource(loc, id + (component === 'articleTheme' ? '.json' : '.md'));
  }
  return { id, source: loc.scope, path: res.file, sha256: res.digest };
}

// A preview selector always names one scope, including when resolving a package.
export function resolveTheme(root, selector) {
  const [source, id, ...rest] = String(selector).split(':');
  if (rest.length || !['builtin', 'project', 'user'].includes(source) || !valid('articleTheme', id)) {
    throw new Error('主题选择使用 builtin:ID、project:ID 或 user:ID。');
  }
  return select(source === 'builtin' ? { scope: source } : place(root, source), 'articleTheme', id, false);
}

export function listThemes(root) {
  const themes = [];
  for (const source of ['builtin', 'project', 'user']) {
    const loc = source === 'builtin' ? { scope: source } : place(root, source);
    const dirs = source === 'builtin' ? ['themes', 'styles'].map(dir => path.join(skillRoot, 'assets', dir)) :
      [projectPath(loc.root, loc.base + '/styles')];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
        let id;
        if (entry.isFile() && /^[a-z][a-z0-9-]{0,63}\.json$/.test(entry.name)) id = entry.name.slice(0, -5);
        else if (entry.isDirectory() && versionPattern.test(entry.name)) {
          id = entry.name;
          if (!pack(loc, id, 'articleTheme').meta.components.articleTheme) continue;
        } else continue;
        const selected = resolveTheme(root, source + ':' + id);
        themes.push({ selector: source + ':' + id, ...selected });
      }
    }
  }
  return themes;
}

export function resolveStyle(root, component) {
  if (!components.includes(component)) throw new Error('未知风格项。');
  for (const scope of ['project', 'user']) {
    const loc = place(root, scope);
    const { style } = config(loc).data;
    if (style[component]) return select(loc, component, style[component], false);
    if (style.pack) {
      const result = select(loc, component, style.pack, true);
      if (result) return result;
    }
  }
  const file = path.join(skillRoot, component === 'articleTheme'
    ? 'assets/themes/default.json' : 'assets/styles/neutral/' + component + '.md');
  return { id: 'neutral', source: 'builtin', path: file, sha256: sha256(fs.readFileSync(file)) };
}

export function setStyle(root, { scope, component, id, from = scope, save = false, clear = false, revision }) {
  if (!fields.includes(component) || (clear ? id || from !== scope : !valid(component, id))) {
    throw new Error('请选择有效的单项、整包或取消当前覆盖。');
  }
  const dest = place(root, scope);
  const current = config(dest);
  let inputs = [];
  const style = { ...current.data.style };
  const removed = [];
  const pending = [];
  if (clear) delete style[component];
  else {
    const src = from === 'builtin' ? { scope: from } : place(root, from);
    let files, selected = id;
    if (versionPattern.test(id)) {
      const whole = component === 'pack';
      const bundle = pack(src, id, whole ? undefined : component);
      if (whole) {
        for (const key of Object.keys(bundle.meta.components)) {
          if (Object.hasOwn(style, key)) { removed.push(key); delete style[key]; }
        }
        files = [...bundle.files].map(([name, item]) => [id + '/' + name, item]);
      } else {
        const item = bundle.meta.components[component];
        if (!item) throw new Error('包里没有所选组件。');
        // A cross-scope choice is a normal single file, never a partial package.
        let name = id + '/' + item.file;
        if (src.scope !== dest.scope) {
          const suffix = '-' + component.toLowerCase();
          const base = id.replace(/[@.]/g, '-');
          selected = (base.length + suffix.length <= 64 ? base : base.slice(0, 32) + '-' + sha256(id).slice(0, 16)) + suffix;
          name = selected + path.extname(item.file);
        }
        files = [[name, bundle.files.get(item.file)]];
      }
    } else {
      const name = id + (component === 'articleTheme' ? '.json' : '.md');
      files = [[name, fetchResource(src, name)]];
    }
    inputs = files.map(([name, item]) => [name, item.digest]);
    if (src.scope !== dest.scope) for (const [name, item] of files) {
      const rel = dest.base + '/styles/' + name;
      const file = projectPath(dest.root, rel);
      if (!fs.existsSync(file)) pending.push([rel, item.bytes]);
      else if (sha256(fs.readFileSync(file)) !== item.digest) throw new Error('同名风格内容不同，未覆盖。');
    }
    style[component] = selected;
  }
  const copies = pending.map(([name]) => name);
  const observed = sha256(json([root, current.file, current.revision, scope, component, id, from, clear, inputs, removed, copies]));
  if (save && (component === 'pack' || revision !== undefined) && revision !== observed) {
    throw new Error('请先预览选择和影响，确认后传入该次 --revision。');
  }
  let changed = false;
  if (save && (current.revision || Object.keys(style).length)) {
    for (const [file, bytes] of pending) writeNew(dest.root, file, bytes);
    if (Object.keys(style).length !== Object.keys(current.data.style).length ||
        Object.keys(style).some(k => style[k] !== current.data.style[k])) {
      changed = replaceIfCurrent(dest.root, current.relative, (current.bom ? '\ufeff' : '') + json({ schemaVersion: 1, style }), current.revision);
    }
  }
  return { scope, file: current.file, revision: observed, saved: save, changed, removed, style, copies };
}
