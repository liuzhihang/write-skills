import { parseArgs } from 'node:util';
import { projectRoot } from '../lib/paths.mjs';
import { openWechat, ServiceError } from '../lib/services.mjs';
import { accountFor, prepare, execute, check } from './drafts.mjs';
import { DraftError, publications, queryPage, requireThat } from './wechat-api.mjs';

const commands = {
  list: ['service-fingerprint', 'title', 'date', 'offset', 'count'],
  prepare: ['service-fingerprint', 'action', 'target', 'manifest', 'comments', 'clear-author', 'recover-gif', 'reuse-from', 'restore-cover'],
  execute: ['action', 'target', 'confirm-plan-sha256', 'authorize-draft', 'metadata-reviewed'],
  check: ['plan-sha256', 'target'],
};

async function main([command, ...args]) {
  requireThat(Object.hasOwn(commands, command), '请选择 list、prepare、execute 或 check。');
  const keys = ['project-root', 'account', ...commands[command]];
  const options = Object.fromEntries(keys.map(key => [key, { type: ['authorize-draft', 'metadata-reviewed', 'clear-author'].includes(key) ? 'boolean' : 'string' }]));
  const { values, tokens } = parseArgs({ args, options, tokens: true });
  requireThat(tokens.length === Object.keys(values).length && values.account && values['project-root'],
    '请明确项目和账号，每个参数只能使用一次。');
  const root = projectRoot(values['project-root']);
  if (command === 'list') {
    queryPage(values);
    const { fingerprint } = accountFor(root, values.account, values['service-fingerprint']);
    return publications(await openWechat(root, fingerprint), values);
  }
  return { prepare, execute, check }[command](root, values);
}

main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  const reason = error instanceof DraftError || error instanceof ServiceError ? error.message :
    Number.isInteger(error.code) ? '微信错误码 ' + error.code :
    '请核对参数、合格预览、文件保护、账号指纹和服务状态。';
  console.error('公众号操作已停止。' + reason + ' 如已尝试写入，请查回执，禁止重放。');
  process.exitCode = 1;
});
