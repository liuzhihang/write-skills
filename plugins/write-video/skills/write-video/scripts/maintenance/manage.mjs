// Offline direct installs only. Nothing is downloaded or executed from the destination.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { core, verify } from './verify.mjs';

const stat = p => fs.lstatSync(p, {throwIfNoEntry:false});
const requireThat = (ok, message) => { if (!ok) throw Error(message); };
function directory(value, existing = true) {
  requireThat(value && path.isAbsolute(value), '请给出绝对目录。');
  const dir = path.resolve(value);
  let p = dir;
  while (!stat(p) && !existing) p = path.dirname(p);
  requireThat(stat(p)?.isDirectory() && fs.realpathSync.native(p) === p, '请使用实际目录，路径不能包含别名或链接。');
  return dir;
}
function checked(dir, hash) {
  requireThat(/^[a-f0-9]{64}$/.test(hash), '请提供从可信安装包取得的清单 SHA-256。');
  let report;
  try { report = verify(dir, hash); } catch { throw Error('安装身份或清单不匹配。请先核实来源。'); }
  requireThat(report.ok, '检测到手改、缺失或链接。用 verify.mjs 查看差异，保留原件。');
  return report;
}
function compare(a,b) {
  function parts(v) {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/.exec(v);
    requireThat(m, '不能自动判断两个版本的先后。');
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? Number(m[4]) : Infinity];
  }
  const left = parts(a), right = parts(b);
  const i = left.findIndex((n,j)=>n!==right[j]);
  return i < 0 ? 0 : Math.sign(left[i]-right[i]);
}

function main() {
  const s = {type:'string'};
  const {values:v,positionals:[action,...extra],tokens} = parseArgs({
    options:{'skills-dir':s, unit:s, from:s, 'from-sha256':s, 'current-sha256':s, 'backup-parent':s, apply:{type:'boolean'}},
    allowPositionals:true, tokens:true
  });
  const options = tokens.filter(t=>t.kind==='option').map(t=>t.name);
  requireThat(!extra.length && new Set(options).size===options.length &&
    ['install','upgrade','rollback','uninstall'].includes(action) && ['write','write-video'].includes(v.unit),
    '操作必须为 install、upgrade、rollback 或 uninstall。用 --unit write 或 write-video 选一套，参数不可重复。');
  const dest = directory(v['skills-dir'], false);
  const parent = path.dirname(dest);
  const unit = v.unit;
  requireThat(path.basename(dest) === 'skills' && !stat(path.join(parent,'plugin.json')),
    '只接受客户端直装的 skills 目录。插件通过原宿主管理。');
  const root = path.join(dest,unit);
  requireThat(!stat(root) || v['current-sha256'], '同名目录已存在，先核对归属、旧版清单和本地手改。');
  const before = stat(root) ? checked(root, v['current-sha256']) : null;
  const remove = action === 'uninstall';
  if (remove) requireThat(!v.from && !v['from-sha256'], '卸载不需要新安装包。');
  const from = remove ? null : directory(v.from);
  const after = remove ? null : checked(from, v['from-sha256']);
  requireThat(!after || after.entries[0] === unit, '来源与所选安装单元不符。');
  const old = before?.entries ?? [], next = after?.entries ?? [];
  function noConflicts() {
    for (const name of unit === 'write' ? core : [unit]) {
      if (!old.includes(name) && stat(path.join(dest,name))) throw Error('同名目录已存在，先核对归属和差异。');
    }
  }
  noConflicts();
  const result = {action, unit, dest, before:before?.version ?? null, after:after?.version ?? null, old, next};
  if (before && after && before.manifestSha256 === after.manifestSha256) return {...result,status:'unchanged'};
  requireThat(action==='install' ? !before && !v['current-sha256'] : before, '安装状态不符，已有安装须先核对旧清单并明确升级。');
  if (before && after) {
    const sign = compare(after.version,before.version);
    requireThat(sign === (action==='rollback' ? -1 : 1), '拒绝同版异包或方向不符的替换，降级须明确回退。');
  }
  const backupParent = before ? directory(v['backup-parent']) : null;
  if (before) {
    requireThat(backupParent !== parent && !backupParent.startsWith(parent + path.sep) &&
      !backupParent.split(path.sep).some(s=>s.toLowerCase()==='skills') &&
      fs.statSync(backupParent).dev===fs.statSync(dest).dev, '备份需要同卷、扫描区外的已有目录。');
  }
  if (!v.apply) return {...result,status:'preview'};
  fs.mkdirSync(dest,{recursive:true, mode:0o700});
  directory(dest);
  requireThat(fs.statSync(parent).dev===fs.statSync(dest).dev, '安装目录与临时目录必须在同一磁盘。');
  const lock = path.join(parent,'.'+unit+'-install.lock');
  fs.mkdirSync(lock,{mode:0o700});
  const moved = [], placed = [];
  let backup, stage, stable = true;
  try {
    if (after) {
      stage = fs.mkdtempSync(path.join(parent,'.'+unit+'-stage-'));
      for (const name of next) fs.cpSync(path.join(path.dirname(from),name),path.join(stage,name),
        {recursive:true,force:false,errorOnExist:true});
      checked(path.join(stage,unit),after.manifestSha256);
    }
    noConflicts();
    if (before) {
      checked(root,before.manifestSha256);
      backup = fs.mkdtempSync(path.join(backupParent,unit+'-'+before.version+'-'));
      stable = false;
      for (const name of old) {
        fs.renameSync(path.join(dest,name),path.join(backup,name));
        moved.push(name);
      }
      checked(path.join(backup,unit),before.manifestSha256);
    }
    stable = false;
    for (const name of next) {
      requireThat(!stat(path.join(dest,name)), '安装期间出现新的同名目录。');
      fs.renameSync(path.join(stage,name),path.join(dest,name));
      placed.push(name);
    }
    if (after) checked(root,after.manifestSha256);
    stable = true;
    return {...result,status:'applied',backup};
  } catch (error) {
    try {
      for (const name of placed.reverse()) {
        requireThat(!stat(path.join(stage,name)), '暂存位置发生变化。');
        fs.renameSync(path.join(dest,name),path.join(stage,name));
      }
      for (const name of moved.reverse()) {
        requireThat(!stat(path.join(dest,name)), '恢复时出现同名目录。');
        fs.renameSync(path.join(backup,name),path.join(dest,name));
      }
      if (moved.length) checked(root,before.manifestSha256);
      stable = true;
    } catch (restore) {
      stable = false;
      throw Error('替换与恢复均未完成，保留安装锁、备份和暂存文件，请先核对。' +
        JSON.stringify({cause:error.code || error.message,restore:restore.code || restore.message,lock,backup,stage}));
    }
    throw error;
  } finally {
    if (stable) {
      // Only the private stage created here is disposable. Never remove an old installation.
      if (stage) fs.rmSync(stage,{recursive:true,force:true});
      if (backup && !fs.readdirSync(backup).length) fs.rmdirSync(backup);
      fs.rmdirSync(lock);
    }
  }
}

try { console.log(JSON.stringify(main(),null,2)); }
catch (e) {
  console.error(e.code ? '请核对目录、权限或上次操作的锁与备份。'+e.code : e.message);
  process.exitCode=1;
}
