import fs from 'node:fs';
import path from 'node:path';
import { sensitive } from '../lib/text.mjs';
import { randomInt, randomUUID } from 'node:crypto';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { isMain, projectRoot, projectPath, writeNew, json, sha256, entryHash, skillRoot } from '../lib/paths.mjs';
import { ServiceError, inspectService, requestDoubao, doubaoModel, doubaoAudio, assertGitPrivate } from '../lib/services.mjs';
import { preflight, decode, maxSeconds } from './audio.mjs';

const need = (ok, hint = '请检查试听资料、字段和参数。') => { if (!ok) throw new ServiceError(hint); };
const digest = value => sha256(json(value));
const identifier = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(s);
const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const unique = list => list.length === new Set(list).size;
const keys = (o, allowed) => o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).every(k => allowed.includes(k));
const text = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const maxAudio = 16 * 1024 * 1024;
const exposed = value => sensitive(value) || /https?:\/\/|-----BEGIN/i.test(value);
function checkText(value) {
  if (typeof value === 'string') need(!exposed(value), '试听资料可能含私密内容，请先核对。');
  if (value && typeof value === 'object') Object.values(value).forEach(checkText);
}

function read(root, name, type) {
  need(typeof name === 'string' && !name.split('/').some(p => p.startsWith('.')) &&
    type.test(name) && !exposed(name));
  const file = projectPath(root, name);
  const st = fs.statSync(file);
  need(st.isFile() && st.size > 0 && st.size <= (/\.(wav|mp3)$/.test(name) ? maxAudio : 256 * 1024));
  return fs.readFileSync(file);
}

function load(root, name) {
  const raw = text(read(root, name, /\.json$/));
  need(!exposed(raw));
  const object = JSON.parse(raw);
  checkText(object);
  need(!exposed(json(object)));
  return object;
}

function estimate(root, name) {
  const spec = load(root, name);
  const { mode, script, displayText, ttsText, seconds, candidates, fenPerTenThousand } = spec;
  const paid = mode === 'doubao';
  need((paid || mode === 'import') && spec.schemaVersion === 1 && identifier(spec.id));
  const fields = ['schemaVersion','id','mode','script','displayText','ttsText','seconds','candidates','purpose'];
  need(keys(spec, paid ? [...fields, 'fenPerTenThousand','speechRate'] : fields));
  need(spec.purpose === undefined || spec.purpose === 'production', '正式比选请用 purpose: production，普通试听省略 purpose。');
  const scriptBytes = read(root, script, /\.(md|txt)$/);
  need([displayText, ttsText].every(s => typeof s === 'string' && s.trim() && s.length <= 220 && !/[<>]/.test(s)));
  need(text(scriptBytes).includes(displayText), '请从已确认的口播原文中截取展示文本。');
  need(Number.isFinite(seconds) && seconds > 0 && seconds <= maxSeconds, `试听片段须在 ${maxSeconds} 秒以内。`);
  need(Array.isArray(candidates) && candidates.length >= 1 && candidates.length <= 4);
  if (spec.purpose === 'production') {
    need(candidates.length >= 2 && seconds >= 20 && seconds <= 30,
      '生产比选需要 2–4 位候选，同一段预计 20 至 30 秒的口播。');
    need([displayText, ttsText].every(s => s.isWellFormed() && s.trim() === s),
      '请用完整的生产分段，去掉原文和读法的首尾空白。');
  }
  if (paid) {
    need(Number.isSafeInteger(fenPerTenThousand) && fenPerTenThousand >= 1 && fenPerTenThousand <= 10000000);
    need(candidates.every(identifier) && unique(candidates));
  } else {
    for (const item of candidates) {
      need(keys(item, ['provider', 'model', 'speaker', 'settings', 'file']) &&
        [item.provider, item.model, item.speaker].every(identifier) &&
        typeof item.settings === 'string' && /^[\p{L}\p{N}_.%, +/-]{1,160}$/u.test(item.settings));
    }
    need(unique(candidates.map(c => JSON.stringify([c.provider,c.model,c.speaker]))));
  }
  const scriptHash = sha256(scriptBytes);
  const service = paid ? { model: doubaoModel, params: doubaoAudio(spec.speechRate) } : null;
  // Absent optional keys are omitted from JSON, preserving older text approvals.
  const textHash = digest({ scriptHash, displayText, ttsText, speechRate: spec.speechRate, purpose: spec.purpose });
  const calls = paid ? candidates.length : 0;
  const units = ttsText.length;
  const estimatedFen = paid ? calls * Math.ceil(units * fenPerTenThousand / 10000) : 0;
  return { spec, scriptHash, textHash, calls, units, estimatedFen, service };
}

function planFor(root, options) {
  const info = estimate(root, options.spec);
  need(info.textHash === options['text-hash'], '口播或试听文本未确认，或已发生变化。');
  need(!info.calls || options.action !== 'import', '本地导入需要本地音频。');
  return buildPlan(root, info, info.calls ? inspectService(root, 'tts').fingerprint : null);
}

function buildPlan(root, info, fingerprint) {
  const { spec, calls } = info;
  let service = null;
  let sources = null;
  if (calls) {
    need(hash(fingerprint), '缺少原批次的服务指纹。');
    service = { fingerprint, ...info.service };
  } else {
    sources = spec.candidates.map(c => sha256(read(root, c.file, /\.(mp3|wav)$/)));
    need(unique(sources), '导入音频重复。');
  }
  const plan = { schemaVersion: 1, entry: entryHash(), project: sha256(root), ...info, service, sources };
  return { ...plan, planHash: digest(plan) };
}

function location(plan) {
  return '.write/publishing/auditions/' + plan.planHash + '/';
}

function save(root, plan, relative, bytes) {
  const name = location(plan) + relative;
  assertGitPrivate(projectPath(root, name));
  const file = writeNew(root, name, bytes);
  need(sha256(fs.readFileSync(file)) === sha256(bytes), '试听文件写后核对失败。');
}

function evidence(root, plan, relative) {
  const file = projectPath(root, location(plan) + relative);
  assertGitPrivate(file);
  const stat = fs.statSync(file);
  need(stat.isFile() && stat.size <= maxAudio);
  return fs.readFileSync(file);
}

function blindOrder(n) {
  const list = Array.from('ABCD'.slice(0, n));
  for (let i = n - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function productionDuration(seconds) {
  need(seconds >= 19.5 && seconds <= 30.5, '生产候选实测时长应为 19.5 至 30.5 秒。请核对本批记录，勿重放。');
}

async function acquire(root, options, plan) {
  const { calls, spec, planHash, estimatedFen } = plan;
  need(planHash === options.plan && options.action === (calls ? 'acquire' : 'import'), '模式或计划不符。');
  const budget = Number(options['budget-fen']);
  if (calls) {
    need(String(calls) === options.calls && Number.isSafeInteger(budget) && budget >= estimatedFen,
      '未确认请求次数或预算不足。');
  }
  preflight();
  const labels = blindOrder(spec.candidates.length);
  const jobs = labels.map((label, index) => ({ label, index, requestId: calls ? randomUUID() : null }));
  const formats = spec.candidates.map(c => calls ? 'mp3' : path.extname(c.file).slice(1));
  const files = ['claim.json','results.json','voice.lock.json'];
  for (const { label, index } of jobs) files.push('raw/' + label + '.' + formats[index], 'blind/' + label + '.wav', label + '.json');
  for (const name of files) {
    const file = projectPath(root, location(plan) + name);
    assertGitPrivate(file);
    need(!fs.existsSync(file), '已有领取或试听记录，请查证，勿重放。');
  }
  const claim = { plan, jobs, budgetFen: calls ? budget : 0 };
  save(root, plan, 'claim.json', json(claim));
  const records = [];
  for (const { label, index, requestId } of jobs) {
    need(planFor(root, options).planHash === planHash, '试听计划发生变化。');
    const candidate = spec.candidates[index];
    const format = formats[index];
    const { audio, usage } = calls ?
      await requestDoubao(root, plan.service.fingerprint, {
        requestId, text: spec.ttsText, speaker: candidate, speechRate: plan.service.params.speech_rate
      }) :
      { audio: read(root, candidate.file, /\.(mp3|wav)$/), usage: null };
    const rawHash = sha256(audio);
    need(calls || rawHash === plan.sources[index], '导入音频已变化。');
    save(root, plan, 'raw/' + label + '.' + format, audio);
    const { wav, seconds } = decode(audio, format, Boolean(calls));
    const wavHash = sha256(wav);
    need(!records.some(r => r.wavHash === wavHash), '候选音频重复。');
    save(root, plan, 'blind/' + label + '.wav', wav);
    const record = { label, index, requestId, rawHash, format, wavHash, seconds, usage };
    save(root, plan, label + '.json', json(record));
    records.push(record);
    need(usage === null || usage <= plan.units, '实际用量超过估算，已停止后续请求，请核对账单。');
    if (spec.purpose === 'production') productionDuration(seconds);
  }
  const results = { planHash, claimHash: digest(claim), records };
  save(root, plan, 'results.json', json(results));
  return { planHash, resultsHash: digest(results), blind: labels.sort().map(s => location(plan) + 'blind/' + s + '.wav') };
}

function checkReview(review, results, labels, winner) {
  need(keys(review, ['resultsHash','rows']) && review.resultsHash === digest(results) &&
    Array.isArray(review.rows) && review.rows.length === labels.length * 2, '请核对盲听记录与本批音频。');
  for (const label of labels) {
    for (const device of ['phone-speaker','headphones']) {
      const row = review.rows.find(r => r.label === label && r.device === device);
      need(keys(row, ['label','device','scores','criticalTermErrors','negativeFlags']) && Array.isArray(row.scores) &&
        row.scores.length === 5 && row.scores.every(n => Number.isInteger(n) && n >= 1 && n <= 5) &&
        Number.isSafeInteger(row.criticalTermErrors) && row.criticalTermErrors >= 0 &&
        Array.isArray(row.negativeFlags) && row.negativeFlags.every(identifier), '双设备盲听数据缺失或无效。');
      if (winner === label) need(row.scores.every(n => n >= 4) && !row.criticalTermErrors && !row.negativeFlags.length,
        '选中音色未通过双设备盲听。');
    }
  }
}

function choose(root, options) {
  const verify = options.action === 'verify';
  const checkOnly = options.action === 'check-selection';
  const handoff = options['reviewed-lock'] !== undefined;
  const planHash = options.plan;
  need(hash(planHash));
  const readRecord = file => JSON.parse(text(evidence(root, { planHash }, file)));
  const claim = readRecord('claim.json');
  const { plan, jobs } = claim;
  const { planHash: stored, ...data } = plan;
  need(planHash === stored && planHash === digest(data));
  const current = estimate(root, options.spec);
  need(digest(current.spec) === digest(plan.spec) && current.textHash === plan.textHash, '原稿或试听资料有变化，请重新核对。');
  const production = current.spec.purpose === 'production';
  need(!checkOnly || production, '只有生产比选需要在选音前核查。');
  need(current.service ? plan.service?.model === current.service.model &&
    isDeepStrictEqual(plan.service.params, current.service.params) : plan.service === null,
    '试听服务或参数与原始规格不符。');
  if (!verify) {
    need(plan.project === sha256(root) && plan.entry === entryHash(), '原计划仅供离线复验。');
    if (checkOnly) need(!fs.existsSync(projectPath(root, location(plan) + 'voice.lock.json')), '已有选音锁，请复验原记录。');
    // Selection binds the completed batch. Only planning and paid requests need live credentials.
    const bound = buildPlan(root, current, plan.service?.fingerprint);
    need(bound.planHash === planHash, '当前项目、入口版本、服务或导入来源与原计划不符。');
  }
  const results = readRecord('results.json');
  const { records } = results;
  const { mode, displayText, ttsText, candidates } = current.spec;
  const imported = mode === 'import';
  const labels = Array.from('ABCD'.slice(0, candidates.length));
  const previous = verify ? readRecord('voice.lock.json') : null;
  const strict = verify ? previous.schemaVersion === 1 : options.review !== undefined;
  if (handoff) {
    need(strict, '交接需要匹配的双设备评分锁。');
    need(labels.length >= 2, '保留选音结果，生产比较需要至少两位候选。');
  }
  need(!production || strict, '生产比选在首次选音时必须提供双设备评分。');
  need(results.claimHash === digest(claim) && results.planHash === planHash && records.length === labels.length);
  need(unique(records.map(r => r.label)) && unique(records.map(r => r.wavHash)));
  for (const [i, r] of records.entries()) {
    need(r.index === i && labels.includes(r.label) && r.label === jobs[i].label && r.requestId === jobs[i].requestId &&
      ['mp3','wav'].includes(r.format) && digest(readRecord(r.label + '.json')) === digest(r));
    need(imported ? plan.sources[i] === r.rawHash && r.requestId === null :
      identifier(r.requestId) && r.format === 'mp3', '录音来源与计划不一致。');
    const raw = evidence(root, plan, 'raw/' + r.label + '.' + r.format);
    need(sha256(raw) === r.rawHash &&
      sha256(evidence(root, plan, 'blind/' + r.label + '.wav')) === r.wavHash, '音频与试听记录不一致。');
    if (production || handoff) {
      const { wav, seconds } = decode(raw, r.format, !imported);
      need(sha256(wav) === r.wavHash && seconds === r.seconds, '原始录音与盲听副本的内容或采样数不符。');
      productionDuration(seconds);
    }
  }
  const winner = verify ? previous.winner : options.winner;
  need(labels.includes(winner) && (verify || checkOnly || options['rights-confirmed'] === true), '需要本人选音及使用权确认。');
  const selected = records.find(r => r.label === winner);
  const choice = { winner, selected, rightsConfirmed: true, origin: plan.spec.candidates[selected.index], service: plan.service };
  let lock;
  if (strict) {
    const review = verify ? previous.review : load(root, options.review);
    checkReview(review, results, labels, winner);
    if (!verify || production) need(review.rows.every(row => unique(row.negativeFlags)), '同一项评分的负面标记不能重复。');
    if (checkOnly) return { ...current, planHash, winner, rows: review.rows, providerCallAuthorized: false };
    lock = { schemaVersion: 1, planHash, review, ...choice };
  } else {
    lock = { schemaVersion: 2, planHash, resultsHash: digest(results), ...choice };
  }
  if (verify) need(digest(previous) === digest(lock), '选音记录不一致。');
  else save(root, plan, 'voice.lock.json', json(lock));
  const verified = { planHash, winner, file: location(plan) + 'voice.lock.json', lockHash: digest(lock) };
  if (!handoff) return verified;
  need(verified.lockHash === options['reviewed-lock'], '交接需要匹配的双设备评分锁。');
  const recordings = records.map(({ label, index, rawHash, wavHash, format, requestId, seconds }) => {
    const source = candidates[index];
    const origin = imported ?
      { provider: source.provider, model: source.model, speaker: source.speaker, settings: source.settings } :
      { provider: 'volcengine-doubao-tts', model: plan.service.model, speaker: source, settings: plan.service.params };
    return { label, origin, requestId, rawHash, wavHash, format, seconds };
  });
  return { ...verified, mode, script: current.spec.script, scriptHash: current.scriptHash,
    displayText, ttsText, recordings, rows: lock.review.rows };
}

// Both installation units run the same checks before locking or handing off a production voice.
export async function audition(options) {
  need(path.basename(skillRoot) !== 'write-video' || options.action === 'verify', '视频扩展只支持离线复验选音。');
  need(options['reviewed-lock'] === undefined || options.action === 'verify', '评分交接只支持离线复验。');
  const root = projectRoot(options['project-root']);
  switch (options.action) {
    case 'estimate': return estimate(root, options.spec);
    case 'plan': return planFor(root, options);
    case 'acquire':
    case 'import':
      need(options.action === 'import' || options['authorize-payment'] === true, '需要明确授权本次付费试听。');
      return acquire(root, options, planFor(root, options));
    case 'select':
    case 'check-selection':
    case 'verify': return choose(root, options);
    default: throw new ServiceError('未知试听操作。');
  }
}

if (isMain(import.meta.url)) {
  try {
    const names = ['project-root','action','spec','text-hash','plan','calls','budget-fen','review','winner','reviewed-lock'];
    const options = Object.fromEntries(names.map(s => [s, { type: 'string' }]));
    options['rights-confirmed'] = { type: 'boolean' };
    options['authorize-payment'] = { type: 'boolean' };
    const { values, tokens } = parseArgs({ options, tokens: true });
    need(tokens.length === Object.keys(values).length, '每个参数只能指定一次。');
    console.log(json(await audition(values)));
  } catch (e) {
    console.error(e instanceof ServiceError ? e.message : '操作未完成，请核对权限、资料及领取记录。');
    console.error('若已领取付费计划，只核实结果，勿重放。');
    process.exitCode = 1;
  }
}
