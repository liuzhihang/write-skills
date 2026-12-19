export function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function picture(src, alt) {
  return `<img src="${src}" alt="${escape(alt)}" style="display:block;width:100%;height:auto;margin:18px auto;border-radius:5px">`;
}

const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(s => s.trim());
const list = /^([ \t]*)([-+*]|\d+\.)[ \t]+(.+)$/;
const fence = /^ {0,3}(`{3,}|~{3,})/;
const title = /^ {0,3}(#{1,6})[ \t]+(.+)/;
const rule = /^ {0,3}(?:-{3,}|\*{3,})\s*$/;
const tokens = /`([^`\n]+)`|(!?)\[([^\[\]\n]*)\]\(([^()\n]+)\)|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*/g;

export function article(body, theme, image, accepted, warnings) {
  const { ink, accent, muted, surface, fontSize, lineHeight } = theme;
  const out = [], refs = new Map();
  const lines = body.split('\n');
  let proseLength = 0;
  function issue(message) {
    if (accepted) throw new Error(message);
    if (!warnings.includes(message)) warnings.push(message);
  }
  function plain(text) {
    // Count only reader-facing prose, excluding code, image paths and link destinations.
    if (proseLength < 100) proseLength += Array.from(text.replace(/\s+/g, '')).length;
    if (/!\[|<[/!]?[a-z][^>]*>|``|\[\^[^\]]+\]/i.test(text)) issue('请核对未支持的标记、图片或原始 HTML。');
    return escape(text);
  }
  function inline(text) {
    let html = '', cursor = 0;
    for (const m of text.matchAll(tokens)) {
      html += plain(text.slice(cursor, m.index));
      cursor = m.index + m[0].length;
      const [, code, bang, label, target, bold, del, em] = m;
      if (code) html += `<code style="padding:2px 4px;font-size:0.92em;background:${surface}">${escape(code)}</code>`;
      else if (bang) {
        if (!label.trim()) issue('请为正文图片填写替代文字。');
        html += image(target.trim(), label);
      } else if (target) {
        if (!/^https?:\/\/[^\s<>]+$/i.test(target) || !URL.canParse(target) || new URL(target).username) {
          issue('正文链接请使用公开的 HTTP 或 HTTPS 地址。');
          html += escape(m[0]);
          continue;
        }
        if (!refs.has(target)) refs.set(target, refs.size + 1);
        html += `<span style="color:${accent}">${plain(label)}<sup>[${refs.get(target)}]</sup></span>`;
      } else if (bold) html += `<strong style="color:${accent}">${plain(bold)}</strong>`;
      else if (del) html += `<del>${plain(del)}</del>`;
      else if (em) html += `<em>${plain(em)}</em>`;
    }
    return html + plain(text.slice(cursor));
  }

  const table = i => lines[i].includes('|') && lines[i + 1]?.includes('|') &&
    cells(lines[i + 1]).every(cell => /^:?-{3,}:?$/.test(cell));
  const block = i => !lines[i]?.trim() || [fence, title, rule, list, /^ {0,3}>/, /^\s*!\[/].some(re => re.test(lines[i])) || table(i);
  for (let i = 0; i < lines.length;) {
    const line = lines[i++];
    if (!line.trim()) continue;
    const marker = line.match(fence)?.[1];
    if (marker) {
      const code = [], end = new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}\\s*$');
      while (i < lines.length && !end.test(lines[i])) code.push(escape(lines[i++]));
      if (i === lines.length) issue('代码围栏未闭合。');
      i++;
      out.push(`<pre style="background:${surface};padding:14px;white-space:pre-wrap;overflow-wrap:anywhere;text-align:left;font-size:14px;line-height:1.6"><code>${code.join('<br>')}</code></pre>`);
      continue;
    }
    const heading = line.match(title);
    if (heading) {
      const level = heading[1].length;
      if (level === 1) issue('正文中出现额外的一级标题。');
      const style = level <= 2 ? `color:${accent};font-size:1.22em;margin:1.8em 0 .75em` : 'font-size:1.08em;margin:1.4em 0 .5em';
      out.push(`<h${level} style="${style};line-height:1.5">${inline(heading[2])}</h${level}>`);
    } else if (rule.test(line)) {
      out.push(`<hr style="width:22%;border:none;border-top:2px solid ${accent};margin:28px auto">`);
    } else if (/^ {0,3}>/.test(line)) {
      const quote = [line];
      while (/^ {0,3}>/.test(lines[i])) quote.push(lines[i++]);
      out.push(`<blockquote style="margin:20px 0;padding:12px 16px;background:${surface};border-left:3px solid ${accent}">${quote.map(s => inline(s.replace(/^ {0,3}> ?/, ''))).join('<br>')}</blockquote>`);
    } else if (list.test(line)) {
      const first = line.match(list);
      const tag = first[2].endsWith('.') ? 'ol' : 'ul';
      const start = tag === 'ol' ? ` start="${first[2].slice(0, -1)}"` : '';
      const items = [];
      for (let row = first; row; row = lines[i]?.match(list)) {
        if (row[2].endsWith('.') !== (tag === 'ol')) break;
        if (row[1] !== first[1] || row[1].length > 3) issue('请将嵌套或缩进不一致的列表拆为平级列表。');
        if (row !== first) i++;
        items.push(`<li style="margin:.45em 0"><span style="display:inline">${inline(row[3])}</span></li>`);
      }
      out.push(`<${tag}${start} style="padding-left:1.5em">${items.join('')}</${tag}>`);
    } else if (table(i - 1)) {
      const rows = [cells(line)], n = cells(lines[i++]).length;
      while (lines[i]?.includes('|')) rows.push(cells(lines[i++]));
      if (rows.some(row => row.length !== n)) issue('表格各行列数不一致。');
      if (n > 3) warnings.push('请在手机宽度核对多列表格。');
      out.push('<table style="width:100%;table-layout:fixed;border-collapse:collapse;font-size:14px">' +
        rows.map((row, j) => {
          const tag = j ? 'td' : 'th';
          return '<tr>' + row.map(cell => `<${tag} style="padding:6px;text-align:left;border:1px solid ${surface};background:${j ? '#ffffff' : surface}">${inline(cell)}</${tag}>`).join('') + '</tr>';
        }).join('') + '</table>');
    } else {
      const paragraph = [inline(line)];
      while (i < lines.length && !block(i)) paragraph.push(inline(lines[i++]));
      out.push(`<p style="margin:0 0 1.2em">${paragraph.join('<br>')}</p>`);
    }
  }
  if (proseLength < 100) issue('合格预览要求文章正文至少包含 100 个非空白字符，标题、代码和图片不计入。');
  if (refs.size) {
    out.push(`<section style="margin-top:32px;color:${muted};font-size:14px"><strong>引用链接</strong>`);
    for (const [url, n] of refs) out.push(`<p>[${n}] ${escape(url)}</p>`);
    out.push('</section>');
  }
  return `<section style="color:${ink};font-size:${fontSize}px;line-height:${lineHeight};overflow-wrap:anywhere">${out.join('\n')}</section>`;
}

export function page({ title, author, summary, html, caption, assets, cover }, theme) {
  const { accent, ink, muted, surface, fontSize, lineHeight } = theme;
  const photos = assets.map((a, i) => picture(a.src, '第 ' + (i + 1) + ' 张')).join('\n');
  const card = !html || (!cover && !summary) ? '' :
    `<aside style="margin-top:36px;padding:16px;border-radius:8px;background:${surface};color:${muted};font-size:14px"><strong>分享摘要与封面</strong><p>${escape(summary)}</p>${cover ? picture(cover.src, '分享封面') : ''}</aside>`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title></head>
<body style="margin:0;color:${ink};background:#ffffff;font:${fontSize}px/${lineHeight} system-ui,sans-serif;overflow-wrap:anywhere">
<main style="max-width:646px;margin:0 auto;padding:28px 20px 46px">
<header style="margin-bottom:26px"><h1 style="margin:0;font-size:23px;font-weight:650;line-height:1.45">${escape(title)}</h1>
${author ? `<p style="color:${accent};margin:10px 0;font-size:15px">${escape(author)}</p>` : ''}</header>
${html || photos + '<p style="white-space:pre-wrap">' + escape(caption) + '</p>'}${card}
</main></body></html>\n`;
}
