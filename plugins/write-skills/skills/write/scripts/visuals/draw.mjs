// A small, offline fallback for note pages and horizontal illustrations.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { safeText } from '../lib/text.mjs';
import { projectRoot, projectPath, writeNew, sha256, json } from '../lib/paths.mjs';

const ink = '#193447';
const gold = '#ffc44b';
const sea = '#13776f';
const icons = {
  album: `<g transform="rotate(8 220 155)"><rect x="97" y="32" width="289" height="240" rx="16" fill="#d1e9df"/></g>
    <g transform="rotate(-7 210 150)"><rect x="48" y="41" width="294" height="241" rx="14" fill="#fff"/>
    <path d="M70 61h249v161H70Z" fill="#e0eeee"/>
    <circle cx="252" cy="105" r="24" fill="#ffc44b" stroke="none"/>
    <path d="M70 176l55-66 51 47 31-13 57 78H70z" fill="#51af99"/>
    <path d="M169 222l82-69 24 17 44-29v81z" fill="#13776f"/>
    <path d="M150 250q35-4 91 1" stroke-width="5"/></g>
    <path d="M325 62l17-28m5 44l34-20m-21 41l37-2" stroke="#da8314"/>`,
  folder: `<path d="M59 253V59q0-18 20-18h89l38 37h135q21 0 21 19v155Z" fill="#efab29"/>
    <g transform="rotate(7 180 130)"><rect x="129" y="10" width="173" height="211" rx="5" fill="#fff"/>
    <path d="M166 49h93m-93 29h58m-58 29h72" stroke="#57aa9d"/></g>
    <path d="M57 253l26-111q4-14 21-14h281l-32 132q-3 17-23 17H79q-25 0-22-24Z" fill="#ffd479"/>
    <path d="M204 237l13-71m-28 26l29-28 21 28" stroke-width="10"/>`,
  check: `<g transform="rotate(-8 207 148)"><rect x="93" y="36" width="232" height="246" rx="19" fill="#b9e6d7"/>
    <rect x="113" y="57" width="192" height="203" rx="5" fill="#fff"/>
    <rect x="162" y="22" width="95" height="46" rx="14" fill="#ffcf62"/>
    <path d="M140 110h61m-61 28h91m-91 29h49" stroke-width="6"/></g>
    <circle cx="298" cy="209" r="77" fill="#13776f"/>
    <path d="M261 208l26 27 47-52" stroke="#fff" stroke-width="15"/>
    <path d="M70 110L43 86m35-3L63 49m27 142H48" stroke="#da8314"/>`,
};

function plain(s, max) {
  if (typeof s !== 'string' || !s.trim() || Array.from(s).length > max || /[\x00-\x1f<>]/.test(s)) {
    throw new Error('请用短纯文本。标题每行最多 9 字，图组要点每行最多 17 字。');
  }
  return safeText(s).replaceAll('&', '&amp;');
}
function text(x, y, size, value, weight = 600, color = ink) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}">${value}</text>`;
}
// At 350 CSS pixels wide, a 46 px note on a 1200 px illustration reads at 13.4 px.
function horizontalText(value, max, x, y, size, weight, color) {
  plain(value,max);
  const chars = Array.from(value);
  let lines = [value];
  if (chars.length > 12) {
    const mid = Math.ceil(chars.length / 2);
    const split = [mid,mid-1,mid+1,mid-2,mid+2].find(i => /[，。；、：,.!?\s]/u.test(chars[i-1])) ?? mid;
    lines = [chars.slice(0,split).join(''), chars.slice(split).join('')];
  }
  return lines.map((s,i) => text(x,y+(i-(lines.length-1)/2)*(size+9),size,plain(s,max),weight,color)).join('');
}

function svg(spec) {
  const { format, kicker, title, lines, motif } = spec;
  const horizontal = format !== 'page';
  if (!['page','cover','inline'].includes(format) || !Object.hasOwn(icons, motif) ||
      !Array.isArray(title) || title.length < 1 || title.length > 2 || !Array.isArray(lines) ||
      lines.length < 1 || lines.length > (horizontal ? 1 : 3)) throw new Error('画幅、图形、标题行数或要点数不合适。');
  const w = horizontal ? 1200 : 1080;
  const h = horizontal ? format === 'cover' ? 510 : 675 : 1440;
  const offset = horizontal ? (h-510)/2 : 0;
  const leading = horizontal ? 87 : 122;
  const left = horizontal ? 73 : 88;
  const heading = title.map((s,i) => text(left, (horizontal ? 210 : 270)+i*leading + (2-title.length)*leading/2,
    horizontal ? 66 : 96, plain(s,9), 800)).join('');
  const notes = horizontal ? horizontalText(lines[0],17,left,408,46,550,'#415867') :
    lines.map((s,i) => {
      const y = 1047 + (3-lines.length)*62 + i*125;
      return `<circle cx="110" cy="${y-16}" r="13" fill="${sea}"/>${text(151,y,46,plain(s,17),550)}`;
    }).join('');
  const [dx,dy,scale] = horizontal ? [683, 78, 1.12] : [185, 446, 1.68];
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="#fffcf4"/>
  <g transform="translate(0 ${offset})" font-family="PingFang SC,Microsoft YaHei,Noto Sans CJK SC,sans-serif">
  <path d="M${left} ${horizontal?97:125}h57" stroke="${gold}" stroke-linecap="round" stroke-width="11"/>
  ${horizontal ? horizontalText(kicker,18,left+80,110,40,650,sea) : text(left+80,137,34,plain(kicker,18),650,sea)}
  ${heading}
  <g transform="translate(${dx} ${dy}) scale(${scale})">
  <ellipse cx="220" cy="174" rx="198" ry="133" fill="#ecf2eb"/>
  <g fill="none" stroke="${ink}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round">${icons[motif]}</g>
  </g>
  ${notes}
  </g></svg>`;
  return { w, h, markup };
}

function raster({w, h, markup}) {
  const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium','/usr/bin/google-chrome','/usr/bin/chromium-browser'].find(p => fs.existsSync(p));
  const native = process.platform === 'darwin' && fs.existsSync('/usr/bin/sips');
  if (!native && !chrome) throw new Error('未找到系统 sips、应用程序目录的 Google Chrome 或 /usr/bin 下的 Chrome、Chromium。请改用 .svg 输出。');
  const temp = projectRoot(fs.realpathSync.native(os.tmpdir()));
  const scratch = fs.mkdtempSync(path.join(temp, 'write-draw-'));
  try {
    const page = path.join(scratch, 'image.svg'), png = path.join(scratch, 'image.png');
    fs.writeFileSync(page, markup);
    const result = spawnSync(native ? '/usr/bin/sips' : chrome, native ? ['-s','format','png',page,'--out',png] : ['--headless','--disable-gpu','--disable-breakpad','--password-store=basic','--use-mock-keychain','--no-default-browser-check','--disable-background-networking','--disable-sync',
      '--disable-default-apps','--no-first-run','--disable-extensions','--force-device-scale-factor=1',
      '--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir=' + path.join(scratch,'chrome'),
      '--screenshot=' + png, '--window-size='+w+','+h, pathToFileURL(page).href],
      { timeout: 30000, stdio:'ignore', cwd: scratch, env:{ HOME: scratch, TMPDIR: scratch, PATH: '/usr/bin:/bin' } });
    if (result.status !== 0 || !fs.existsSync(png)) throw new Error('本地转图未成功，可以改用 SVG。');
    const bytes = fs.readFileSync(png);
    if (bytes.readUInt32BE(16) !== w || bytes.readUInt32BE(20) !== h) throw new Error('渲染尺寸不符。');
    // Retain only the image stream and its display parameters, never embedded metadata.
    const keep = [bytes.subarray(0, 8)];
    for (let offset = 8; offset < bytes.length;) {
      const end = offset + 12 + bytes.readUInt32BE(offset);
      if (end > bytes.length) throw new Error('图片数据不完整。');
      const tag = bytes.toString('ascii', offset + 4, offset + 8);
      if (['IHDR','PLTE','IDAT','IEND','sRGB','gAMA','cHRM','tRNS'].includes(tag)) keep.push(bytes.subarray(offset,end));
      offset = end;
    }
    return Buffer.concat(keep);
  } finally { fs.rmSync(scratch, { recursive:true, force:true, maxRetries:3 }); }
}

try {
  const string = {type:'string'};
  const {values: opt} = parseArgs({options:{'project-root':string, source:string, output:string}});
  const root = projectRoot(opt['project-root']);
  if (![opt.source,opt.output].every(p => p && p.split('/').every(x => x && !x.startsWith('.'))) ||
      !opt.source.endsWith('.json') || !/\.(png|svg)$/.test(opt.output)) throw new Error('需要普通内容目录下的 JSON 输入和 SVG 或 PNG 输出。');
  const input = projectPath(root, opt.source);
  if (fs.statSync(input).size > 32768) throw new Error('制图说明过大。');
  const frame = svg(JSON.parse(fs.readFileSync(input,'utf8')));
  const bytes = opt.output.endsWith('.png') ? raster(frame) : Buffer.from(frame.markup);
  writeNew(root, opt.output, bytes);
  console.log(json({file:opt.output, width:frame.w, height:frame.h, sha256:sha256(bytes)}));
} catch (e) {
  console.error(e.constructor === Error && !e.code ? e.message : '制图未完成，请检查原件、路径和输出是否已存在。');
  process.exitCode = 1;
}
