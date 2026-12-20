import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import inspector from 'node:inspector';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { projectRoot, projectPath, sha256 } from './paths.mjs';

export class ServiceError extends Error {
  constructor(message, code = 'BLOCKED') {
    super(message);
    this.code = code;
  }
}
const check = (ok, hint) => { if (!ok) throw new ServiceError(hint); };
const hash = value => sha256(JSON.stringify(value));
const invalid = '请检查项目 .write/.env 的键名、格式或重复项。';
const unsafe = '私有文件检查失败，请检查路径、所有者、链接及权限。';
const gitHint = '无法确认 Git 保护，请检查 Git、工作树归属、已跟踪文件和忽略规则。';

function guarded(fn, hint = unsafe) {
  try { return fn(); }
  catch (e) {
    if (e instanceof ServiceError) throw e;
    throw new ServiceError(hint);
  }
}

// Large synchronous stdin/stdout pipes can stall midway through decoding.
// Unlink before writing, then write at offset zero so the child reads from the start.
function withMediaInput({ input, ...options }, run) {
  const hint = '请检查系统临时目录的写入权限与可用空间。';
  let fd;
  try {
    guarded(() => {
      const file = path.join(tmpdir(), 'write-' + randomUUID());
      fd = fs.openSync(file, 'wx+', 0o600);
      fs.unlinkSync(file);
      check(fs.fstatSync(fd).nlink === 0, hint);
      for (let offset = 0; offset < input.length;) {
        const n = fs.writeSync(fd, input, offset, input.length - offset, offset);
        check(n > 0, hint);
        offset += n;
      }
    }, hint);
    return run({ ...options, stdio: [fd, 'pipe', 'pipe'] });
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Only known system tool directories. No shell, project scripts or inherited Git settings.
export function runTool(command, args, options = {}) {
  const allowed = ['/usr/bin', '/bin', '/opt/homebrew/bin', '/usr/local/bin'];
  const dirs = (process.env.PATH || '').split(path.delimiter)
    .map(dir => dir.replace(/\/+$/, '')).filter(dir => allowed.includes(dir));
  check(['git', 'ffmpeg', 'ffprobe'].includes(command), '不支持此系统工具。');
  const hint = '未找到可执行的 ' + (command === 'git' ? 'Git' : command) +
    '。请检查 PATH，脚本只查找 ' + allowed.join('、') + '。';
  check(dirs.length, hint);
  const run = opts => spawnSync(command, args, {
    timeout: 15000, maxBuffer: 1024 * 1024, ...opts, shell: false,
    env: { PATH: dirs.join(path.delimiter), LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0', GIT_DISCOVERY_ACROSS_FILESYSTEM: '1' }
  });
  const result = command !== 'git' && Buffer.isBuffer(options.input)
    ? withMediaInput(options, run) : run(options);
  check(!['ENOENT', 'EACCES'].includes(result.error?.code), hint);
  return result;
}

export function assertGitPrivate(file) {
  try {
    const files = Array.isArray(file) ? file : [file];
    check(files.length > 0 && files.every(f => path.isAbsolute(f) && path.normalize(f) === f &&
      path.dirname(f) === path.dirname(files[0])), gitHint);
    let cwd = path.dirname(files[0]);
    while (!fs.lstatSync(cwd, { throwIfNoEntry: false })) cwd = path.dirname(cwd);
    check(fs.realpathSync.native(cwd) === cwd, gitHint);
    const git = (args, input) => runTool('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
      ...args], { cwd, encoding: 'utf8', input });
    const tree = git(['rev-parse', '--is-inside-work-tree']);
    if (tree.status === 128 && tree.stderr.startsWith('fatal: not a git repository (or any of the parent directories)')) {
      // A broken .git marker must not turn a worktree into an unprotected directory.
      for (let dir = cwd; ; dir = path.dirname(dir)) {
        check(!fs.lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false }), gitHint);
        if (dir === path.dirname(dir)) return;
      }
    }
    check(tree.status === 0 && tree.stdout.trim() === 'true', gitHint);
    const relative = files.map(f => path.relative(cwd, f));
    const tracked = git(['--literal-pathspecs', 'ls-files', '--cached', '-z', '--', ...relative]);
    check(tracked.status === 0 && !tracked.stdout, gitHint);
    // check-ignore succeeds when even one path is ignored. Require every path.
    const input = relative.join('\0') + '\0';
    const ignored = git(['check-ignore', '-z', '--stdin'], input);
    check(ignored.status === 0 && ignored.stdout === input, gitHint);
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    throw new ServiceError(gitHint);
  }
}

function privateFile(root, relative) {
  check(['darwin', 'linux'].includes(process.platform), '此系统暂不支持私有文件凭据。');
  const file = projectPath(root, relative);
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const st = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (st) check(st.isDirectory() && st.uid === process.getuid() && !(st.mode & 0o022), unsafe);
    if (dir === root) break;
  }
  return file;
}
function assertSafeProcess() {
  const flags = [...process.execArgv, ...(process.env.NODE_OPTIONS || '').split(/\s+/)];
  check(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' && !process.env.NODE_USE_ENV_PROXY &&
    !process.env.NODE_DEBUG && !process.env.NODE_DEBUG_NATIVE && !process.env.SSLKEYLOGFILE &&
    // Some Node test workers inherit --inspect-port and --inspect-publish-uid
    // even when the inspector is off. Check activation, including runtime activation.
    !inspector.url() &&
    !flags.some(s => /^--(?:use-env-proxy|tls-keylog|trace-tls|report-on-|inspect(?:-brk|-wait)?(?:=|$))/.test(s.replaceAll('_','-'))),
    '请使用未启用网络调试、代理和不安全 TLS 设置的受信任进程。');
}

// A revision describes the file we actually read. Never publish a key or its digest.
function revision(fd) {
  const st = fs.fstatSync(fd, { bigint: true });
  check(st.isFile() && st.nlink === 1n && st.uid === BigInt(process.getuid()) &&
    [0o400n, 0o600n].includes(st.mode & 0o7777n) && st.size <= 65536n, unsafe);
  return [st.dev, st.ino, st.ctimeNs, st.mtimeNs, st.size].join('/');
}

function readEnv(root) {
  const file = privateFile(root, '.write/.env');
  check(fs.lstatSync(file, { throwIfNoEntry: false }), '请在本项目的 .write/.env 配置所需服务。');
  assertGitPrivate(file);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const version = revision(fd);
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(fd));
    check(version === revision(fd), '正在修改 .write/.env，请保存后重新核对。');
    return { values: parseEnv(raw), version };
  } finally { fs.closeSync(fd); }
}

const allowedKeys = {
  // Only the short, public alias can be echoed. Catch a pasted AppID or key here.
  WECHAT_ACCOUNT: /^[\p{L}\p{N}_.-]{1,16}$/u,
  WECHAT_APP_ID: /^wx[A-Za-z0-9]{16}$/,
  WECHAT_APP_SECRET: /^[A-Za-z0-9_./+=~-]{1,1024}$/,
  DOUBAO_TTS_API_KEY: /^[A-Za-z0-9_./+=~-]{1,1024}$/,
};

// A deliberately small data format. No shell evaluation, interpolation or process.env.
function parseEnv(raw) {
  const values = Object.create(null);
  for (const row of raw.split(/\r?\n/)) {
    const line = row.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Z_]+)\s*=\s*(.*)$/.exec(line);
    check(match && Object.hasOwn(allowedKeys, match[1]) && !Object.hasOwn(values, match[1]), invalid);
    const key = match[1];
    const value = match[2].replace(/^(['"])(.*)\1$/, '$2');
    check(!value || allowedKeys[key].test(value), '请检查 .write/.env 中 ' + key + ' 的格式。');
    values[key] = value;
  }
  const filled = Object.values(values).filter(Boolean);
  check(new Set(filled).size === filled.length, '请检查 .write/.env，账号、AppID 和两项服务的密钥不可混用。');
  return values;
}

function resolveService(dir, kind) {
  check(kind === 'wechat' || kind === 'tts', '请选择 wechat 或 tts。');
  assertSafeProcess();
  const root = projectRoot(dir);
  const { dev, ino } = fs.statSync(root, { bigint: true });
  const { values, version } = readEnv(root);
  const wechat = kind === 'wechat';
  const account = wechat ? values.WECHAT_ACCOUNT : 'doubao';
  const appId = wechat ? values.WECHAT_APP_ID : undefined;
  const secret = wechat ? values.WECHAT_APP_SECRET : values.DOUBAO_TTS_API_KEY;
  if (wechat) {
    check(account && appId && secret, '请在 .write/.env 填写 WECHAT_ACCOUNT、WECHAT_APP_ID 和 WECHAT_APP_SECRET。');
  } else {
    check(secret, '请在 .write/.env 填写 DOUBAO_TTS_API_KEY。');
  }
  const identityFields = [root, String(dev), String(ino), kind, account, appId];
  const fingerprint = hash([...identityFields, version]);
  const summary = { root, kind, account, fingerprint };
  if (wechat) summary.maskedAppId = '***' + appId.slice(-4);
  return { summary, appId, secret, accountIdentity: wechat ? hash(identityFields) : undefined };
}

export function inspectService(root, kind) {
  return guarded(() => resolveService(root, kind).summary);
}

// Historical draft evidence binds the project and AppID independently of the current configuration revision.
export function inspectWechatAccount(root) {
  return guarded(() => {
    const { summary, accountIdentity } = resolveService(root, 'wechat');
    return { account: summary.account, fingerprint: summary.fingerprint, accountIdentity };
  });
}

function currentService(root, kind, expected) {
  return guarded(() => {
    const service = resolveService(root, kind);
    check(service.summary.fingerprint === expected, '项目或 .write/.env 已变化，请重新核对本次操作。');
    return service;
  });
}

async function post(url, data, headers = {}) {
  const multipart = data instanceof FormData;
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(90000),
    headers: multipart ? {} : { 'Content-Type': 'application/json', ...headers },
    body: multipart ? data : JSON.stringify(data)
  });
  if (!response.ok || response.redirected) throw new Error();
  return response;
}

const wechatApi = 'https://api.weixin.qq.com/cgi-bin/';
const media = ['material/add_material?type=image', 'material/add_material?type=video', 'media/uploadimg'];
const routes = ['draft/add', 'draft/get', 'draft/update', 'freepublish/batchget', ...media];
async function wechatResponse(endpoint, data, forbidden) {
  const url = endpoint.startsWith('datacube/') ? 'https://api.weixin.qq.com/' + endpoint : wechatApi + endpoint;
  let result;
  try {
    result = await (await post(url, data)).json();
    if (!result || typeof result !== 'object' || Array.isArray(result) ||
        (Object.hasOwn(result, 'errcode') && !Number.isSafeInteger(result.errcode)) ||
        JSON.stringify(result).includes(forbidden)) throw new Error();
  } catch { throw new ServiceError('微信请求结果不明，请核查，勿重放。', 'UNCERTAIN'); }
  if (result.errcode) throw new ServiceError('微信接口错误码 ' + result.errcode, result.errcode);
  delete result.errmsg;
  return result;
}

export async function openWechat(root, expected) {
  const { summary, appId, secret } = currentService(root, 'wechat', expected);
  const { access_token: token } = await wechatResponse('stable_token', {
    grant_type: 'client_credential', appid: appId, secret, force_refresh: false
  }, secret);
  check(typeof token === 'string' && /^[!-~]{1,2048}$/.test(token), '微信认证未完成。');
  const auth = 'access_token=' + encodeURIComponent(token);
  return {
    account: summary.account, fingerprint: expected,
    async publishedOn(date) {
      check(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date), '请指定单日日期。');
      currentService(summary.root, 'wechat', expected);
      return wechatResponse('datacube/getarticletotaldetail?' + auth, { begin_date: date, end_date: date }, token);
    },
    async getVideo(mediaId) {
      check(typeof mediaId === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(mediaId), '请核对永久视频标识。');
      currentService(summary.root, 'wechat', expected);
      // A download address can include a signature. Validate it here and discard it.
      const { title, description, down_url } = await wechatResponse('material/get_material?' + auth, { media_id: mediaId }, token);
      const invalid = '无法核对永久视频，请检查素材回执。';
      check(typeof title === 'string' && typeof description === 'string' && typeof down_url === 'string'
        && /^https?:\/\/[^\s\\]+$/i.test(down_url) && URL.canParse(down_url), invalid);
      const address = new URL(down_url);
      check(!address.username && !address.password, invalid);
      return { title, description };
    },
    async getImage(mediaId) {
      check(typeof mediaId === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(mediaId), '请核对永久图片标识。');
      currentService(summary.root, 'wechat', expected);
      // Keep the authenticated response, its URL and the image itself inside the client.
      try {
        const response = await post(wechatApi + 'material/get_material?' + auth, { media_id: mediaId });
        const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        const length = response.headers.get('content-length');
        const limit = 10 * 1024 * 1024;
        if (response.status !== 200 || !['image/png', 'image/jpeg', 'image/gif'].includes(type) ||
          (length !== null && (!/^\d+$/.test(length) || +length >= limit))) throw new Error();
        const hash = createHash('sha256');
        let size = 0;
        for await (const chunk of response.body) {
          size += chunk.byteLength;
          if (size >= limit) throw new Error();
          hash.update(chunk);
        }
        if (!size || (length !== null && +length !== size)) throw new Error();
        return { sha256: hash.digest('hex'), size, type };
      } catch { throw new ServiceError('永久图片读取失败，请核对素材、格式和权限。'); }
    },
    async request(route, body) {
      check(routes.includes(route) && media.includes(route) === (body instanceof FormData), '微信接口或请求格式不受支持。');
      currentService(summary.root, 'wechat', expected);
      return wechatResponse(route + (route.includes('?') ? '&' : '?') + auth, body, token);
    }
  };
}

export const doubaoModel = 'seed-tts-2.0';
export function doubaoAudio(speechRate = 0) {
  check(Number.isInteger(speechRate) && speechRate >= -50 && speechRate <= 100,
    '豆包 speechRate 须为 -50 到 100 的整数。');
  return { format: 'mp3', sample_rate: 48000, speech_rate: speechRate || 0, loudness_rate: 0 };
}

export async function requestDoubao(root, fingerprint, { text, speaker, requestId, speechRate }) {
  const audioParams = doubaoAudio(speechRate);
  const { secret: key } = currentService(root, 'tts', fingerprint);
  try {
    const reply = await post('https://openspeech.bytedance.com/api/v3/tts/unidirectional', {
      req_params: { text, speaker, audio_params: audioParams }
    }, { 'X-Api-Key': key, 'X-Api-Resource-Id': doubaoModel, 'X-Api-Request-Id': requestId,
      'X-Control-Require-Usage-Tokens-Return': '*' });
    const chunks = [];
    let total = 0;
    for await (const chunk of reply.body) {
      total += chunk.byteLength;
      if (total > 16 * 1024 * 1024) throw new Error();
      chunks.push(chunk);
    }
    const lines = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).trim().split(/\r?\n/).filter(s => s.trim());
    const parts = [];
    let usage = null;
    for (const [i, line] of lines.entries()) {
      const event = JSON.parse(line);
      if (event.code !== (i === lines.length - 1 ? 20000000 : 0)) throw new Error();
      if (event.usage?.text_words !== undefined) {
        const n = event.usage.text_words;
        if (!Number.isSafeInteger(n) || n < 0 || (usage !== null && n !== usage)) throw new Error();
        usage = n;
      }
      if (event.data) {
        const chunk = Buffer.from(event.data, 'base64');
        if (chunk.toString('base64') !== event.data) throw new Error();
        parts.push(chunk);
      }
    }
    const audio = Buffer.concat(parts);
    if (!audio.length) throw new Error();
    return { audio, usage };
  } catch { throw new ServiceError('豆包请求或计费结果不明，请核查，勿重放。', 'UNCERTAIN'); }
}
