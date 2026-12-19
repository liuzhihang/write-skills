import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { json, projectRoot, projectPath, replaceIfCurrent, sha256 } from './lib/paths.mjs';
import { contentPath } from './preview/inputs.mjs';
import { safeText } from './lib/text.mjs';

const catalog = 'works/catalog.json';
function fingerprint(root, file) {
  if (typeof file !== 'string' || !/\.(md|txt|png|jpe?g|gif|webp|svg|wav|mp3|mp4|json)$/i.test(file) ||
      /^(?:drafts|node_modules)\//i.test(file) || /(?:^|\/)(?:services\.local|trust|config|profile)\./i.test(file)) {
    throw new Error('请选择已验收的正式内容与素材。');
  }
  const p = contentPath(root, file);
  if (!fs.statSync(p).isFile() || fs.statSync(p).size > 268435456) throw new Error('请分开核对超大素材。');
  return { file, sha256: sha256(fs.readFileSync(p)) };
}
function run() {
  const str = { type: 'string' };
  const { values: args, positionals } = parseArgs({ allowPositionals:true, options: {
    'project-root':str, kind:str, title:str, source:str, asset:{...str, multiple:true},
    accepted:{type:'boolean'}, revision:str,
  } });
  const root = projectRoot(args['project-root']);
  const file = projectPath(root, catalog);
  const bytes = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const revision = bytes ? sha256(bytes) : 'new';
  const data = bytes ? JSON.parse(bytes) : { schemaVersion: 1, works: [] };
  if (data?.schemaVersion !== 1 || !Array.isArray(data.works) || Object.hasOwn(data, 'items') ||
      !data.works.every(w => typeof w?.source === 'string' && Array.isArray(w.files))) {
    throw new Error('不支持此目录格式，请保留原件，使用该项目的登记工具。');
  }
  if (positionals.length !== 1) throw new Error('请指定 list、check 或 record。');
  if (positionals[0] === 'list') return { revision, works:data.works.map(({kind, title, source})=>({kind,title,source})) };
  if (positionals[0] === 'check') {
    const changed = [];
    if (data.works.some(entry => !entry.files.some(item => item?.file === entry.source))) {
      throw new Error('作品目录缺少主稿的文件记录，请核对原件后重新登记。');
    }
    for (const entry of data.works) for (const item of entry.files) {
      try { if (fingerprint(root, item.file).sha256 === item.sha256) continue; } catch {}
      changed.push(item.file);
    }
    if (changed.length) process.exitCode = 1;
    return { revision, changed };
  }
  if (positionals[0] !== 'record' || !args.accepted || !['article','photos','channels'].includes(args.kind)
    || !args.title?.trim() || /[\r\n]/.test(safeText(args.title))) {
    throw new Error('登记需要已验收的作品、载体和标题。');
  }
  if (args.source === catalog || args.asset?.includes(catalog)) throw new Error('作品目录不能引用自身。');
  const source = args.source, files = [...new Set([source, ...args.asset ?? []])].map(name=>fingerprint(root, name));
  const index = data.works.findIndex(row=>row.source === source);
  const entry = { ...data.works[index], kind:args.kind, title:args.title.trim(), source, files };
  if (index === -1) data.works.push(entry);
  else {
    if (json(data.works[index]) === json(entry)) return { revision, changed:false };
    if (args.revision !== revision) throw new Error('已有登记不同，先核对现有记录和作品，再指定当前目录 revision。');
    data.works[index] = entry;
  }
  const out = json(data);
  replaceIfCurrent(root, catalog, out, bytes ? revision : null);
  return { revision:sha256(out), changed:true, source };
}
try { console.log(json(run())); }
catch (e) {
  console.error(e.constructor === Error && !e.code ? e.message : '作品登记未完成，请核对路径和版本。');
  process.exitCode = 1;
}
