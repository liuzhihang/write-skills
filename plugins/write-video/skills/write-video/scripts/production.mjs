import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { selectionEvidence } from './selection.mjs';
import { decode, preflight } from './channels/audio.mjs';
import { entryHash, isMain, json, projectPath, projectRoot, sha256, writeNew } from './lib/paths.mjs';
import { assertGitPrivate, doubaoModel, inspectService, requestDoubao, ServiceError } from './lib/services.mjs';
import { sensitive } from './lib/text.mjs';

const receiptRoot = '.write/publishing/production';
const privateAudio = '.write/publishing/production-audio';
const digest = value => sha256(json(value));
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const plain = value => typeof value === 'string' && value.isWellFormed() && !sensitive(value) &&
  !/https?:\/\/|[<>]|-----BEGIN/i.test(value);
const id = value => plain(value) && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value);
const visible = name => plain(name) && name.split('/').every(part => part && !part.startsWith('.'));
const fields = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).every(k => keys.includes(k));
const text = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
function need(ok, message = '请核对生产规格、路径、逐段文字及上限。') {
  if (!ok) throw new ServiceError(message);
}

function read(root, name, evidence = false) {
  const file = projectPath(root, name);
  const stat = fs.lstatSync(file);
  if (evidence) {
    if (evidence !== 'recheck') assertGitPrivate(file);
    need(stat.uid === process.getuid() && !(stat.mode & 0o077), '请核对录音及凭证的私有权限。');
  }
  need(stat.isFile() && stat.size && stat.size <= (/\.(mp3|wav)$/.test(name) ? 16 * 1024 * 1024 : 256 * 1024));
  return fs.readFileSync(file);
}

function save(root, name, bytes) {
  assertGitPrivate(projectPath(root, name));
  writeNew(root, name, bytes);
  need(read(root, name, 'recheck').equals(Buffer.from(bytes)), '生产资料写后核对失败。');
}

async function prepare(root, name, verifying = false) {
  need(visible(name) && name.endsWith('.json'));
  const bytes = read(root, name);
  const spec = JSON.parse(text(bytes));
  const { writeSelection, approval, approvalHash, segments, fenPerTenThousand, budgetFen,
    outputDir = privateAudio } = spec;
  need(fields(spec, ['schemaVersion','id','writeSelection','approval','approvalHash','segments',
    'fenPerTenThousand','budgetFen','outputDir']) && spec.schemaVersion === 1 && id(spec.id) &&
    (outputDir === privateAudio || visible(outputDir)) && fields(writeSelection, ['spec','planHash','lockHash']) &&
    visible(writeSelection.spec) && writeSelection.spec.endsWith('.json') &&
    hash(writeSelection.planHash) && hash(writeSelection.lockHash) && hash(approvalHash) &&
    plain(approval) && approval.endsWith('.json') &&
    Number.isSafeInteger(fenPerTenThousand) && fenPerTenThousand > 0 && fenPerTenThousand <= 10000000 &&
    Number.isSafeInteger(budgetFen) && budgetFen > 0 && Array.isArray(segments) &&
    segments.length > 0 && segments.length <= 100);
  projectPath(root, outputDir);
  const args = { 'project-root': root, spec: writeSelection.spec, plan: writeSelection.planHash,
    'reviewed-lock': writeSelection.lockHash };
  const original = read(root, writeSelection.spec);
  const { report, proof } = await selectionEvidence({ ...args, approval, 'approval-hash': approvalHash });
  const { selection, origin, production } = report;
  need(production === 'verified-record' && origin.provider === 'volcengine-doubao-tts' &&
    origin.model === doubaoModel,
    '需要原豆包 API 比选、相同模型和参数，以及已复核的生产批准。');
  need(proof.mode === 'doubao' && proof.scriptHash === selection.scriptHash);
  need(read(root, writeSelection.spec).equals(original), '试听规格在核对期间发生变化。');
  const { script } = proof;
  need(visible(script) && /\.(md|txt)$/.test(script));
  const source = read(root, script);
  need(sha256(source) === selection.scriptHash, '口播原稿已变化。');
  let rest = text(source).trimStart();
  const ids = new Set();
  const inventory = segments.map(row => {
    const { id: label, displayText, ttsText, afterMs } = row;
    need(fields(row, ['id','displayText','ttsText','afterMs']) && id(label) && !ids.has(label) &&
      [displayText, ttsText].every(s => plain(s) && s.trim() === s && s.length && s.length <= 220) &&
      Number.isSafeInteger(afterMs) && afterMs >= 0 && afterMs < 600000);
    ids.add(label);
    need(rest.startsWith(displayText), '请按原稿顺序逐段覆盖完整口播。');
    rest = rest.slice(displayText.length).trimStart();
    const units = ttsText.length;
    return { id: label, displayHash: sha256(displayText), ttsHash: sha256(ttsText), afterMs, units,
      estimatedFen: Math.ceil(units * fenPerTenThousand / 10000) };
  });
  const pauseSamples = inventory.reduce((n, row) => n + row.afterMs * 48, 0);
  need(!rest && pauseSamples + inventory.length <= 600 * 48000, '口播不完整或停顿过长。');
  // Old receipts may have split the sample across segments. Never relax a new recording.
  if (!verifying || JSON.parse(text(original)).purpose === 'production') {
    need(segments.some(row => row.displayText === proof.displayText && row.ttsText === proof.ttsText),
      '生产口播应保留比选的完整片段和已确认读法。');
  }
  need(read(root, name).equals(bytes), '生产规格在核对期间发生变化。');
  const summary = { schemaVersion: 1, id: spec.id, specHash: sha256(bytes), auditionSpecHash: sha256(original),
    selection, approvalHash, origin, outputDir, inventory, calls: inventory.length, fenPerTenThousand, budgetFen,
    estimatedFen: inventory.reduce((n, row) => n + row.estimatedFen, 0) };
  // The winner and all production takes use the same approved voice and settings.
  const recordings = proof.recordings.map(r => ({ ...r, ttsHash: r.label === proof.winner ? sha256(proof.ttsText) : null }));
  return { summary: { ...summary, textHash: digest(summary) }, segments, proof: { ...proof, recordings },
    approval, script, pauseSamples };
}

function bind(summary, fingerprint, entry) {
  need(hash(fingerprint) && hash(entry));
  const plan = { ...summary, fingerprint, entry };
  return { plan, planHash: digest(plan) };
}

function paths(plan, planHash) {
  const privateDir = receiptRoot + '/' + planHash + '/';
  const output = plan.outputDir + '/' + planHash + '/';
  const files = plan.inventory.map((_, i) => ({
    raw: privateDir + (i + 1) + '.mp3', receipt: privateDir + (i + 1) + '.json',
    wav: output + (i + 1) + '.wav'
  }));
  return { privateDir, output, files, manifest: output + 'audio.json' };
}

// Group siblings so rechecking every existing take needs only two Git inspections.
function checkBatch(root, { privateDir, files, manifest }) {
  const receipts = ['claim.json', 'failure.json', 'results.json'].map(name => privateDir + name);
  assertGitPrivate([...receipts, ...files.flatMap(f => [f.raw, f.receipt])].map(name => projectPath(root, name)));
  assertGitPrivate([manifest, ...files.map(f => f.wav)].map(name => projectPath(root, name)));
}

function validateTake(raw, receipt, row, prior) {
  need(receipt.rawHash === sha256(raw), '原录音与请求回执不符。');
  need(Number.isSafeInteger(receipt.usage) && receipt.usage > 0 && receipt.usage <= row.units,
    '计费用量不明或超出估算，停止后续请求，请核查账单。');
  const { wav } = decode(raw, 'mp3', true);
  const wavHash = sha256(wav);
  need(!prior.some(r => r.requestId === receipt.requestId ||
    (r.ttsHash !== row.ttsHash && (r.rawHash === receipt.rawHash || r.wavHash === wavHash))),
    '请求编号重复，或音频与不同声线、不同读法的录音重复。');
  const samples = wav.readUInt32LE(40) / 3;
  return { wav, record: { ...receipt, wavHash, samples, afterMs: row.afterMs } };
}

// Check the whole batch against its claim. Never need live credentials to read a completed batch.
function assemble(root, batch, claim, recordings, completed) {
  const { plan, planHash } = batch;
  const locations = paths(plan, planHash);
  const { privateDir, files, manifest } = locations;
  checkBatch(root, locations);
  need(read(root, privateDir + 'claim.json', 'recheck').equals(Buffer.from(json(claim))) &&
    !fs.existsSync(projectPath(root, privateDir + 'failure.json')), '领取记录不符或批次已中止。');
  const records = [];
  let samples = 0;
  const audio = files.map(({ raw, receipt, wav }, i) => {
    const row = plan.inventory[i];
    const bytes = read(root, receipt, 'recheck');
    // A changed usage can still be valid JSON and within budget. Bind the original response.
    if (completed) need(sha256(bytes) === completed.get(receipt), '逐段回执已变化。');
    const { usage, rawHash } = JSON.parse(text(bytes));
    const item = { id: row.id, requestId: claim.requestIds[i], ttsHash: row.ttsHash, usage, rawHash };
    need(bytes.equals(Buffer.from(json(item))), '请核对逐段回执。');
    const { record } = validateTake(read(root, raw, 'recheck'), item, row, [...recordings, ...records]);
    need(sha256(read(root, wav, 'recheck')) === record.wavHash, '制作副本与原始录音不符。');
    records.push(record);
    samples += record.samples + row.afterMs * 48;
    return { file: wav, afterMs: row.afterMs };
  });
  need(samples <= 600 * 48000, '合计时长超过十分钟。');
  const content = json({ schemaVersion: 1, format: 'wav', audio });
  const results = { planHash, claimHash: digest(claim), records, samples, manifest, manifestHash: sha256(content) };
  return { content, results };
}

function report(results) {
  return { planHash: results.planHash, resultsHash: digest(results), spec: results.manifest,
    specHash: results.manifestHash, samples: results.samples, humanReview: 'pending' };
}

function verify(root, prepared, options) {
  const planHash = options.plan;
  need(hash(planHash) && hash(options['results-hash']), '请保留首次生产计划与结果散列。');
  const { privateDir, manifest } = paths(prepared.summary, planHash);
  const claim = JSON.parse(text(read(root, privateDir + 'claim.json', true)));
  const batch = bind(prepared.summary, claim.plan.fingerprint, claim.plan.entry);
  need(batch.planHash === planHash && isDeepStrictEqual(batch, { plan: claim.plan, planHash: claim.planHash }) &&
    Array.isArray(claim.requestIds) && claim.requestIds.length === batch.plan.calls &&
    new Set(claim.requestIds).size === batch.plan.calls && claim.requestIds.every(id => /^[a-f0-9-]{36}$/.test(id)),
    '生产计划、原始资料或请求编号不符。');
  const { results } = assemble(root, batch, claim, prepared.proof.recordings);
  need(digest(results) === options['results-hash'] &&
    read(root, privateDir + 'results.json', true).equals(Buffer.from(json(results))) &&
    sha256(read(root, manifest, true)) === results.manifestHash, '生产结果或混音清单已变化。');
  return report(results);
}

// Recheck verified bytes between requests. Only the initial and final validation
// need a full parse, Git inspection of the audition batch and audio decoding.
function inputHashes(root, spec, { summary, proof, script }) {
  const dir = path.posix.dirname(proof.file) + '/';
  const inputs = new Map([[spec, summary.specHash], [script, summary.selection.scriptHash],
    [summary.selection.writeSelection.spec, summary.auditionSpecHash]]);
  for (const file of ['claim.json', 'results.json', 'voice.lock.json', ...proof.recordings.map(r => r.label + '.json')]) {
    inputs.set(dir + file, sha256(read(root, dir + file)));
  }
  for (const row of proof.recordings) {
    inputs.set(dir + 'raw/' + row.label + '.' + row.format, row.rawHash);
    inputs.set(dir + 'blind/' + row.label + '.wav', row.wavHash);
  }
  return inputs;
}

function recheck(root, hashes, evidence = false) {
  for (const [name, expected] of hashes) {
    need(sha256(read(root, name, evidence)) === expected, '生产输入、原始录音、回执或制作副本已变化。');
  }
}

async function acquire(root, options, prepared, batch) {
  const { plan, planHash } = batch;
  const locations = paths(plan, planHash);
  const { privateDir, output, files, manifest } = locations;
  need(planHash === options.plan, '生产计划、原始资料或服务配置已变化。');
  const inputs = inputHashes(root, options.spec, prepared);
  preflight();
  for (const dir of [privateDir, output]) {
    need(!fs.existsSync(projectPath(root, dir)), '已有领取或录音，请查证，勿重放。');
  }
  checkBatch(root, locations);
  const claim = { ...batch, requestIds: files.map(() => randomUUID()) };
  // Exclusive directory creation also blocks replay if only part of a claim survived.
  fs.mkdirSync(projectPath(root, receiptRoot), { recursive: true, mode: 0o700 });
  fs.mkdirSync(projectPath(root, privateDir), { mode: 0o700 });
  save(root, privateDir + 'claim.json', json(claim));
  let index = 0, stage = 'preflight';
  try {
    fs.mkdirSync(projectPath(root, plan.outputDir), { recursive: true, mode: 0o700 });
    fs.mkdirSync(projectPath(root, output), { mode: 0o700 });
    const prior = [...prepared.proof.recordings];
    const completed = new Map();
    let samples = prepared.pauseSamples;
    for (const [i, file] of files.entries()) {
      index = i;
      stage = 'preflight';
      recheck(root, inputs);
      checkBatch(root, locations);
      const { approval } = prepared;
      assertGitPrivate(projectPath(root, approval));
      need(sha256(read(root, approval, approval.startsWith('.write/') && 'recheck')) === plan.approvalHash &&
        entryHash() === plan.entry && inspectService(root, 'tts').fingerprint === plan.fingerprint &&
        read(root, privateDir + 'claim.json', 'recheck').equals(Buffer.from(json(claim))) &&
        !fs.existsSync(projectPath(root, privateDir + 'failure.json')), '生产批准、领取记录或服务配置已变化。');
      for (const name of Object.values(file)) {
        need(!fs.existsSync(projectPath(root, name)), '目标录音或回执已存在。');
      }
      recheck(root, completed, 'recheck');
      const requestId = claim.requestIds[i];
      const row = plan.inventory[i];
      stage = 'request-uncertain';
      const { audio, usage } = await requestDoubao(root, plan.fingerprint,
        { requestId, speaker: plan.origin.speaker, text: prepared.segments[i].ttsText,
          speechRate: plan.origin.settings.speech_rate });
      stage = 'response-received';
      const receipt = { id: row.id, requestId, ttsHash: row.ttsHash, usage, rawHash: sha256(audio) };
      save(root, file.raw, audio);
      save(root, file.receipt, json(receipt));
      const { wav, record } = validateTake(audio, receipt, row, prior);
      save(root, file.wav, wav);
      prior.push(record);
      completed.set(file.raw, record.rawHash);
      completed.set(file.receipt, digest(receipt));
      completed.set(file.wav, record.wavHash);
      samples += record.samples;
      // Every remaining take must contain at least one non-silent sample.
      need(samples + (files.length - i - 1) <= 600 * 48000, '已有录音与全部停顿无法容纳剩余口播，合计超过十分钟。');
    }
    stage = 'assembly';
    const final = await prepare(root, options.spec);
    need(bind(final.summary, claim.plan.fingerprint, entryHash()).planHash === planHash, '生产资料或入口已变化。');
    recheck(root, inputs);
    const { results, content } = assemble(root, batch, claim, final.proof.recordings, completed);
    save(root, manifest, content);
    save(root, privateDir + 'results.json', json(results));
    return report(results);
  } catch (error) {
    const reason = error instanceof ServiceError ? error.message : '本地文件或工具异常。';
    try {
      const requestId = stage === 'assembly' ? null : claim.requestIds[index];
      save(root, privateDir + 'failure.json', json({ planHash, stage, requestId, reason }));
    } catch { /* Keep the first error. A claim without results also blocks replay. */ }
    throw new ServiceError(reason + ' 已领取，请核对原批次与账单，勿重放。');
  }
}

export async function production(options) {
  const root = projectRoot(options['project-root']);
  const { action } = options;
  need(['estimate','plan','acquire','verify'].includes(action));
  if (action === 'acquire') need(options['authorize-payment'] === true, '需要单独授权本次生产付费请求。');
  const prepared = await prepare(root, options.spec, action === 'verify');
  const { summary } = prepared;
  if (action === 'estimate') return summary;
  if (action === 'verify') return verify(root, prepared, options);
  need(summary.textHash === options['text-hash'], '请核对已确认的逐段文字散列及生产资料。');
  need(summary.budgetFen >= summary.estimatedFen, '预算低于估算。');
  if (action === 'acquire') need(options.calls === String(summary.calls) &&
    options['budget-fen'] === String(summary.budgetFen) && hash(options.plan), '请核对授权次数、金额上限与计划。');
  const batch = bind(summary, inspectService(root, 'tts').fingerprint, entryHash());
  if (action === 'plan') {
    const { manifest, files } = paths(batch.plan, batch.planHash);
    const output = [manifest, ...files.map(f => f.wav)].map(name => projectPath(root, name));
    try { assertGitPrivate(output); }
    catch { throw new ServiceError('请核对 outputDir 的 Git 忽略规则和跟踪状态，可省略此项使用默认私有目录。'); }
    return batch;
  }
  return acquire(root, options, prepared, batch);
}

if (isMain(import.meta.url)) {
  try {
    const keys = ['project-root','action','spec','text-hash','plan','calls','budget-fen','results-hash'];
    const options = Object.fromEntries(keys.map(key => [key, { type: 'string' }]));
    options['authorize-payment'] = { type: 'boolean' };
    const { values, tokens } = parseArgs({ options, tokens: true });
    need(tokens.length === Object.keys(values).length, '每个参数只能指定一次。');
    console.log(json(await production(values)));
  } catch (error) {
    console.error(error instanceof ServiceError ? error.message : '请核对生产资料与本地证据，已领取的批次勿重放。');
    process.exitCode = 1;
  }
}
