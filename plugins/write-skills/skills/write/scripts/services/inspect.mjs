import { parseArgs } from 'node:util';
import { inspectService, ServiceError } from '../lib/services.mjs';

try {
  const options = { 'project-root': { type: 'string' }, service: { type: 'string' } };
  const { values, tokens } = parseArgs({ options, tokens: true });
  if (tokens.length !== 2 || !values['project-root'] || !values.service) throw new Error();
  console.log(JSON.stringify(inspectService(values['project-root'], values.service)));
} catch (e) {
  console.error(e instanceof ServiceError ? e.message : '请指定项目绝对路径和一项服务（wechat 或 tts）。');
  process.exitCode = 1;
}
