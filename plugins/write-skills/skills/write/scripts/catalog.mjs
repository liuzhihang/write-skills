import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { json, projectRoot, projectPath, replaceIfCurrent, sha256 } from './lib/paths.mjs';
import { canAdvanceChannel, isChannelState } from './lib/progress.mjs';
import { contentPath } from './preview/inputs.mjs';
import { safeText } from './lib/text.mjs';

const catalog = 'works/catalog.json';
const kinds = ['article', 'photos', 'channels'];
const contact = new RegExp(JSON.parse(fs.readFileSync(new URL('../assets/privacy-patterns.json', import.meta.url))).contact, 'i');

function channelName(value) {
  const name = value?.trim();
  if (!name || name === 'prototype' || Object.hasOwn(Object.prototype, name) ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}./\\:@?#=]/u.test(safeText(value)) || contact.test(name)) {
    throw new Error('请指定单行渠道名，不含账号、链接或路径。');
  }
  return name;
}

function validateFile(file) {
  if (typeof file !== 'string' || !/\.(md|txt|png|jpe?g|gif|webp|svg|wav|mp3|mp4|json)$/i.test(safeText(file)) ||
      /^(?:drafts|node_modules)\//i.test(file) || /(?:^|\/)(?:services\.local|trust|config|profile)\./i.test(file)) {
    throw new Error('请选择已验收的正式内容与素材。');
  }
  if (file.toLowerCase() === catalog) throw new Error('作品目录不能引用自身。');
  if (/[\\:\x00-\x1f]/.test(file) || file.split('/').some(part => !part || part.startsWith('.'))) {
    throw new Error('请使用项目内普通内容目录。');
  }
}

function fingerprint(root, file) {
  validateFile(file);
  const p = contentPath(root, file);
  const stat = fs.statSync(p);
  if (!stat.isFile() || stat.size > 268435456) throw new Error('请分开核对超大素材。');
  return { file, sha256: sha256(fs.readFileSync(p)) };
}

// An existing file may be accessible under several spellings on this volume.
// Missing works still need to be listed and reported by check.
function sourceKey(root, source) {
  const file = contentPath(root, source);
  return fs.existsSync(file) ? fs.realpathSync.native(file) : file;
}

function validateCatalog(root, data) {
  const sources = new Set();
  if (data?.schemaVersion !== 1 || !Array.isArray(data.works) || Object.hasOwn(data, 'items')) {
    throw new Error('不支持此目录格式，请保留原件，使用该项目的登记工具。');
  }
  for (const work of data.works) {
    if (typeof work?.source !== 'string' ||
        (work.kind !== undefined && !kinds.includes(work.kind)) ||
        (work.title !== undefined && (!safeText(work.title).trim() || /[\r\n]/.test(work.title))) ||
        !Array.isArray(work.files) || work.files.some(f => typeof f?.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(f.sha256)) ||
        new Set(work.files.map(f => f.file)).size !== work.files.length) {
      throw new Error('目录记录不完整或主稿、文件路径重复，请保留原件，使用该项目的登记工具。');
    }
    validateFile(work.source);
    for (const item of work.files) validateFile(item.file);
    const key = sourceKey(root, work.source);
    if (sources.has(key)) throw new Error('主稿路径重复，请保留原件并核对目录。');
    sources.add(key);
    const { channels } = work;
    if (channels !== undefined && (!channels || typeof channels !== 'object' || Array.isArray(channels) ||
        Object.entries(channels).some(([key, state]) => channelName(key) !== key || !isChannelState(state)))) {
      throw new Error('现有 channels 格式或渠道状态不兼容，请保留原件，使用该项目的登记工具。');
    }
  }
  return sources;
}

function mainRecord(work) {
  const main = work.files.find(f => f.file === work.source);
  if (!main) throw new Error('作品目录缺少主稿的文件记录，请核对原件后重新登记。');
  return main;
}

function progress(root, args, data, revision) {
  const channel = channelName(args.channel);
  const { source, state } = args;
  const works = source === undefined ? data.works : data.works.filter(w => w.source === source);
  if (source !== undefined && !works.length) throw new Error('未找到这份主稿的登记。');
  if (state === undefined) {
    for (const work of works) mainRecord(work);
    if (args.correct || args.revision !== undefined) throw new Error('查询进度不使用 --correct 或 --revision。');
    return { revision, channel, works: works.map(({ kind, title, source, channels }) =>
      ({ kind, title, source, state: channels?.[channel] ?? '待确认' })) };
  }
  if (!source || !isChannelState(state) || args.revision !== revision) {
    throw new Error('更新需要一份已登记的 --source、有效的 --state 和当前目录的 --revision。');
  }
  const [work] = works;
  if (mainRecord(work).sha256 !== fingerprint(root, source).sha256) {
    throw new Error('主稿与登记不符，请先运行 check 并核对原件。');
  }
  const before = work.channels?.[channel];
  if (before === state) return { revision, changed:false, source, channel, state };
  if (!args.correct && !canAdvanceChannel(before, state)) {
    throw new Error('状态倒退或冲突，请先核实，确需纠正时指定 --correct。');
  }
  work.channels = { ...work.channels, [channel]: state };
  const out = json(data);
  replaceIfCurrent(root, catalog, out, revision);
  return { revision:sha256(out), changed:true, source, channel, state };
}

function run() {
  const str = { type: 'string' };
  const { values: args, positionals, tokens } = parseArgs({ allowPositionals:true, tokens:true, options: {
    'project-root':str, kind:str, title:str, source:str, asset:{...str, multiple:true},
    accepted:{type:'boolean'}, revision:str, channel:str, state:str, correct:{type:'boolean'},
  } });
  const [command] = positionals;
  const options = {
    list: [], check: [],
    record: ['kind', 'title', 'source', 'asset', 'accepted', 'revision'],
    progress: ['source', 'channel', 'state', 'revision', 'correct'],
  };
  const names = tokens.filter(t => t.kind === 'option' && t.name !== 'asset').map(t => t.name);
  if (positionals.length !== 1 || !Object.hasOwn(options, command) ||
      Object.keys(args).some(key => key !== 'project-root' && !options[command].includes(key)) ||
      new Set(names).size !== names.length) {
    throw new Error('请核对 list、check、record 或 progress 的参数，只有 --asset 可重复。');
  }
  const root = projectRoot(args['project-root']);
  const file = projectPath(root, catalog);
  const bytes = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const revision = bytes ? sha256(bytes) : 'new';
  const data = bytes ? JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes)) : { schemaVersion: 1, works: [] };
  const sources = validateCatalog(root, data);
  if (command === 'progress') return progress(root, args, data, revision);
  if (command === 'list') return { revision, works:data.works.map(({kind, title, source})=>({kind,title,source})) };
  if (command === 'check') {
    const changed = [];
    for (const work of data.works) mainRecord(work);
    for (const entry of data.works) for (const item of entry.files) {
      try { if (fingerprint(root, item.file).sha256 === item.sha256) continue; } catch {}
      changed.push(item.file);
    }
    if (changed.length) process.exitCode = 1;
    return { revision, changed };
  }
  if (!args.accepted || !kinds.includes(args.kind)
    || !args.title?.trim() || /[\r\n]/.test(safeText(args.title))) {
    throw new Error('登记需要已验收的作品、载体和标题。');
  }
  if (args.revision !== undefined && args.revision !== revision) {
    throw new Error('目录版本已变化，先重新读取当前 revision。');
  }
  const source = args.source;
  const index = data.works.findIndex(row=>row.source === source);
  validateFile(source);
  if (index === -1 && sources.has(sourceKey(root, source))) {
    throw new Error('此主稿已用其他路径登记。请通过 list 核对原路径和版本。');
  }
  const previous = new Map(data.works[index]?.files.map(f => [f.file, f]));
  const files = [...new Set([source, ...args.asset ?? []])].map(name =>
    ({ ...previous.get(name), ...fingerprint(root, name) }));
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
