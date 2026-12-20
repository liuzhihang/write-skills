import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const skillRoot = fs.realpathSync.native(fileURLToPath(new URL('../../', import.meta.url)));
const candidate = path.resolve(skillRoot, '../..');
const installation = path.basename(path.dirname(skillRoot)).toLowerCase() === 'skills' &&
  fs.existsSync(path.join(candidate, 'plugin.json')) ? candidate : skillRoot;

export function isMain(url) {
  const entry = process.argv[1];
  return Boolean(entry && fs.existsSync(entry) && fs.realpathSync.native(entry) === fs.realpathSync.native(fileURLToPath(url)));
}

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const entryHash = () => sha256(fs.readFileSync(path.join(skillRoot, 'SKILL.md')));
export const json = value => JSON.stringify(value, null, 2) + '\n';
export function contains(base, target) {
  const rel = path.relative(base, target);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function checkLocation(target) {
  if (contains(installation, target)) throw new Error('安装目录仅供读取随包资源。');
}

// A previous installation may still be on disk after switching clients.
// Check only directories on this path, without walking the workspace.
function checkPackage(dir) {
  if (fs.existsSync(path.join(dir, 'SKILL.md')) ||
      (fs.existsSync(path.join(dir, 'plugin.json')) && fs.existsSync(path.join(dir, 'skills')))) {
    throw new Error('不要将作品或设置保存在已有安装目录中。');
  }
}

export function projectRoot(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || !fs.lstatSync(dir).isDirectory()) {
    throw new Error('请指定已核实的项目绝对目录。');
  }
  const root = fs.realpathSync.native(dir);
  checkLocation(root);
  for (let p = root; p !== path.dirname(p); p = path.dirname(p)) checkPackage(p);
  return root;
}

// All caller-supplied paths below a project are relative. Check each existing
// segment before creating parents or inspecting any content.
export function projectPath(dir, relative) {
  const root = projectRoot(dir);
  if (typeof relative !== 'string' || !relative || /[\x00-\x1f\\:]/.test(relative) ||
      path.isAbsolute(relative) || relative.split('/').includes('..')) {
    throw new Error('需要项目内的相对路径。');
  }
  const result = path.resolve(root, relative);
  if (result === root || !contains(root, result)) throw new Error('路径超出项目范围。');
  checkLocation(result);
  let current = root;
  for (const part of path.relative(root, result).split(path.sep)) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) break;
    if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))) {
      throw new Error('路径含链接或非常规文件。');
    }
    // APFS and other case-insensitive filesystems can have aliases.
    const real = fs.realpathSync.native(current);
    if (!contains(root, real)) throw new Error('路径超出项目范围。');
    checkLocation(real);
    if (stat.isDirectory()) checkPackage(real);
  }
  return result;
}

function output(root, relative) {
  const file = projectPath(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  return projectPath(root, relative);
}

export function writeNew(root, relative, bytes) {
  const file = output(root, relative);
  fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
  return file;
}

// Compare the caller's revision while holding a short-lived, per-file lock.
// Failed or interrupted saves never replace the old file with partial text.
export function replaceIfCurrent(root, relative, bytes, expected, checkFile = () => {}) {
  const file = output(root, relative);
  const lock = file + '.write-lock';
  const temp = file + '.' + randomUUID() + '.tmp';
  checkFile(file);
  checkFile(temp);
  try { fs.mkdirSync(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('检测到 .write-lock，请先核对是否有其他写入或上次中断留下的锁。');
    throw error;
  }
  try {
    const revision = () => {
      const p = projectPath(root, relative);
      try { return sha256(fs.readFileSync(p)); }
      catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    };
    if (revision() !== expected) throw new Error('文件已更改，请重新读取后合并。');
    if (expected === sha256(bytes)) return false;
    fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
    if (revision() !== expected) throw new Error('保存期间文件已更改。');
    fs.renameSync(temp, file);
    if (revision() !== sha256(bytes)) throw new Error('写后核对失败。');
    return true;
  } finally {
    try { fs.unlinkSync(temp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    finally { fs.rmdirSync(lock); }
  }
}
