import { readFileSync } from 'node:fs';
import { projectPath, sha256 } from '../lib/paths.mjs';
import { assertGitPrivate, inspectWechatAccount } from '../lib/services.mjs';
import { requireThat } from './wechat-api.mjs';

export const directory = '.write/publishing/';
export const planFile = hash => directory + 'plans/' + hash + '.json';
export const receiptFile = hash => directory + 'receipts/' + hash + '.json';
export const hashPattern = /^[a-f0-9]{64}$/;

export function privatePath(root, relative) {
  const path = projectPath(root, relative);
  assertGitPrivate(path);
  return path;
}

export function readPlan(root, hash) {
  requireThat(typeof hash === 'string' && hashPattern.test(hash), '请提供完整的计划 SHA-256。');
  const bytes = readFileSync(privatePath(root, planFile(hash)));
  requireThat(sha256(bytes) === hash, '计划散列不符。');
  const plan = JSON.parse(bytes);
  requireThat(plan.schemaVersion === 1, '请使用与计划兼容的版本。');
  return plan;
}

export function readReceipt(root, hash) {
  requireThat(typeof hash === 'string' && hashPattern.test(hash), '请提供完整的计划 SHA-256。');
  const bytes = readFileSync(privatePath(root, receiptFile(hash)));
  const record = JSON.parse(bytes);
  requireThat(record.schemaVersion === 1 && record.planSha256 === hash, '回执与计划不符。');
  return { record, receiptSha256: sha256(bytes) };
}

export function accountFor(root, alias, expected) {
  requireThat(typeof expected === 'string' && hashPattern.test(expected), '请先核对本次公众号账号和指纹。');
  const binding = inspectWechatAccount(root);
  requireThat(binding.account === alias && binding.fingerprint === expected, '账号、项目或 .write/.env 已变化，请重新核对。');
  return binding;
}

// Only historical evidence may survive a credential rotation. A write always
// needs the exact service fingerprint that was confirmed for that plan.
export function sameAccount(plan, binding) {
  return plan.account === binding.account && (Object.hasOwn(plan, 'accountIdentity')
    ? plan.accountIdentity === binding.accountIdentity : plan.fingerprint === binding.fingerprint);
}

export function readAccount(root, alias, plan) {
  const binding = inspectWechatAccount(root);
  requireThat(alias === binding.account && sameAccount(plan, binding), '账号或项目已变化，无法复核历史回执。');
  return binding;
}
