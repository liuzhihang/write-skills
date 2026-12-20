import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { audition } from './channels/audition.mjs';
import { decode } from './channels/audio.mjs';
import { isMain, projectRoot, projectPath, json, sha256 } from './lib/paths.mjs';
import { assertGitPrivate, ServiceError } from './lib/services.mjs';

function need(ok, message) {
  if (!ok) throw new ServiceError(message);
}

// The reviewed lock and the project voice decision are independent evidence.
// This entry never imports, selects, claims, or requests a recording.
export async function verifySelection(options) {
  return (await selectionEvidence(options)).report;
}

// Production also needs the verified inventory to reject reuse of any audition clip.
export async function selectionEvidence(options) {
  const root = projectRoot(options['project-root']);
  const { spec, plan, 'reviewed-lock': lockHash, approval, 'approval-hash': approvalHash } = options;
  need(/^[a-f0-9]{64}$/.test(lockHash), '缺少原始双设备评分锁。');
  const proof = await audition({ 'project-root': root, action: 'verify', spec, plan, 'reviewed-lock': lockHash });
  need(proof.recordings.length >= 2, '保留选音结果，生产比较需要至少两位候选。');
  for (const row of proof.recordings) {
    const dir = path.posix.dirname(proof.file);
    const raw = fs.readFileSync(projectPath(root, dir + '/raw/' + row.label + '.' + row.format));
    const { wav, seconds } = decode(raw, row.format, proof.mode === 'doubao');
    need(sha256(raw) === row.rawHash && sha256(wav) === row.wavHash && row.seconds === seconds,
      '原始录音与盲听副本的内容或采样数不符。');
    need(seconds >= 19.5 && seconds <= 30.5, '保留选音结果，生产候选实测时长应为 19.5 至 30.5 秒。');
  }
  const selected = proof.recordings.find(r => r.label === proof.winner);
  const selection = {
    projectHash: sha256(root), writeSelection: { spec, planHash: plan, lockHash },
    scriptHash: proof.scriptHash, winner: proof.winner, originHash: sha256(json(selected.origin)),
    rawHash: selected.rawHash, wavHash: selected.wavHash
  };
  const report = { selection, origin: selected.origin, production: 'pending', providerCallAuthorized: false };
  if (approval === undefined && approvalHash === undefined) return { report, proof };
  const privateDir = '.write/publishing/video-approvals/';
  const relative = typeof approval === 'string' && approval.startsWith(privateDir)
    ? approval.slice(privateDir.length) : approval;
  need(typeof relative === 'string' && !relative.split('/').some(p => !p || p.startsWith('.')) &&
    relative.endsWith('.json') && /^[a-f0-9]{64}$/.test(approvalHash), '请提供已确认的生产资格记录与原始散列。');
  const file = projectPath(root, approval);
  const stat = fs.lstatSync(file);
  need(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= 32768,
    '生产资格记录须为普通文件。');
  assertGitPrivate(file);
  if (relative !== approval) need(stat.uid === process.getuid() && !(stat.mode & 0o077),
    '请核对生产资格记录的所有者和私有权限。');
  const bytes = fs.readFileSync(file);
  need(sha256(bytes) === approvalHash, '生产资格记录已变化。');
  const record = JSON.parse(bytes);
  need(record.schemaVersion === 1 && record.productionRightsConfirmed === true && record.voiceApproved === true &&
    record.provenanceChecked === true && record.scope === 'production' &&
    isDeepStrictEqual(record.selection, selection), '使用权、来源、生产批准或选音对象不符。');
  return { report: { ...report, production: 'verified-record', approvalHash }, proof };
}

if (isMain(import.meta.url)) {
  try {
    const keys = ['project-root','spec','plan','reviewed-lock','approval','approval-hash'];
    const options = Object.fromEntries(keys.map(key => [key, { type: 'string' }]));
    const { values, tokens } = parseArgs({ options, tokens: true });
    need(tokens.length === Object.keys(values).length, '每个参数只能指定一次。');
    console.log(json(await verifySelection(values)));
  } catch (error) {
    console.error(error instanceof ServiceError ? error.message : '请核对原批次、选音锁和生产证据。');
    process.exitCode = 1;
  }
}
