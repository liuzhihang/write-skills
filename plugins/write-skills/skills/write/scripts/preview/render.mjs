export function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function picture(src, alt, theme, layout) {
  const label = escape(alt);
  const style = theme?.styles?.image ?? 'display:block;width:100%;height:auto;margin:18px auto;border-radius:5px';
  if (layout === 'scroll-image') {
    return `<span role="region" aria-label="${label}" data-write-layout="scroll-image" style="display:block;max-height:340px;overflow-y:auto;overflow-x:hidden"><img src="${src}" alt="${label}" style="display:block;width:100%;height:auto"></span>`;
  }
  if (layout === 'frame-image') {
    return `<img src="${src}" alt="${label}" data-write-layout="frame-image" style="${style};box-sizing:border-box;border:1px solid #e8e8e8;border-radius:8px">`;
  }
  return `<img src="${src}" alt="${label}" style="${style}">`;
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
  let headingNumber = 0;
  const styles = theme.styles;
  let codeLines = 0, consecutiveCode = 0;
  function attr(key, fallback) {
    const css = styles?.[key] ?? fallback;
    return css ? ` style="${css}"` : '';
  }

  function warn(message) {
    if (!warnings.includes(message)) warnings.push(message);
  }
  function issue(message) {
    if (accepted) throw new Error(message);
    warn(message);
  }
  function checkBlockLength(before) {
    if (proseLength - before > 180) warn('有段落或引文超过 180 个非空白字符，请核对手机换行。');
  }
  function plain(text) {
    // Count only reader-facing prose, excluding code, image paths and link destinations.
    proseLength += Array.from(text.replace(/\s+/g, '')).length;
    if (/!\[|<[/!]?[a-z][^>]*>|``|\[\^[^\]]+\]/i.test(text)) issue('请核对未支持的标记、图片或原始 HTML。');
    return escape(text);
  }
  function inline(text, imageLine = false) {
    let html = '', cursor = 0;
    for (const m of text.matchAll(tokens)) {
      html += plain(text.slice(cursor, m.index));
      cursor = m.index + m[0].length;
      const [, code, bang, label, target, bold, del, em] = m;
      if (code) html += `<code${attr('inlineCode', `padding:2px 4px;font-size:0.92em;background:${surface}`)}>${escape(code)}</code>`;
      else if (bang) {
        if (!label.trim()) issue('请为正文图片填写替代文字。');
        html += image(target.trim(), label, imageLine && text.trim() === m[0]);
      } else if (target) {
        if (!/^https?:\/\/[^\s<>]+$/i.test(target) || !URL.canParse(target) || new URL(target).username) {
          issue('正文链接请使用公开的 HTTP 或 HTTPS 地址。');
          html += escape(m[0]);
          continue;
        }
        if (!refs.has(target)) refs.set(target, {number: refs.size + 1, label});
        html += `<span${attr('citationText', `color:${accent}`)}>${plain(label)}<sup${attr('citationMarker')}>[${refs.get(target).number}]</sup></span>`;
      } else if (bold) html += `<strong${attr('strong', `color:${accent}`)}>${plain(bold)}</strong>`;
      else if (del) html += `<del${attr('delete')}>${plain(del)}</del>`;
      else if (em) html += `<em${attr('emphasis')}>${plain(em)}</em>`;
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
      codeLines += code.length;
      consecutiveCode++;
      if (code.length > 25) warn('有代码块超过 25 行，请核对手机阅读长度。');
      if (consecutiveCode === 3) warn('有三个以上代码块连续出现，请核对阅读顺序。');
      i++;
      out.push(`<pre${attr('pre', `background:${surface};padding:14px;white-space:pre-wrap;overflow-wrap:anywhere;text-align:left;font-size:14px;line-height:1.6`)}><code>${code.join('<br>')}</code></pre>`);
      continue;
    }
    consecutiveCode = 0;
    const before = proseLength;
    const heading = line.match(title);
    if (heading) {
      const level = heading[1].length;
      if (level === 1) issue('正文中出现额外的一级标题。');
      const style = level <= 2 ? `color:${accent};font-size:1.22em;margin:1.8em 0 .75em` : 'font-size:1.08em;margin:1.4em 0 .5em';
      if (styles && level === 2) {
        out.push(`<h2${attr('h2')}><span${attr('h2Number')}>${String(++headingNumber).padStart(2, '0')}</span><span${attr('h2Text')}>${inline(heading[2])}</span></h2>`);
      } else out.push(`<h${level}${attr('h' + level, style + ';line-height:1.5')}>${inline(heading[2])}</h${level}>`);
    } else if (rule.test(line)) {
      out.push(`<hr${attr('hr', `width:22%;border:none;border-top:2px solid ${accent};margin:28px auto`)}>`);
    } else if (/^ {0,3}>/.test(line)) {
      const quote = [line];
      while (/^ {0,3}>/.test(lines[i])) quote.push(lines[i++]);
      const quoted = quote.map(s => inline(s.replace(/^ {0,3}> ?/, ''))).join('<br>');
      checkBlockLength(before);
      out.push(`<blockquote${attr('blockquote', `margin:20px 0;padding:12px 16px;background:${surface};border-left:3px solid ${accent}`)}>${styles?.blockquoteParagraph ? `<p${attr('blockquoteParagraph')}>${quoted}</p>` : quoted}</blockquote>`);
    } else if (list.test(line)) {
      const first = line.match(list);
      const tag = first[2].endsWith('.') ? 'ol' : 'ul';
      const start = tag === 'ol' ? ` start="${first[2].slice(0, -1)}"` : '';
      const items = [];
      for (let row = first; row; row = lines[i]?.match(list)) {
        if (row[2].endsWith('.') !== (tag === 'ol')) break;
        if (row[1] !== first[1] || row[1].length > 3) issue('请将嵌套或缩进不一致的列表拆为平级列表。');
        if (row !== first) i++;
        items.push(`<li${attr('listItem', 'margin:.45em 0')}><span style="display:inline">${inline(row[3])}</span></li>`);
      }
      out.push(`<${tag}${start}${attr(tag === 'ol' ? 'orderedList' : 'unorderedList', 'padding-left:1.5em')}>${items.join('')}</${tag}>`);
    } else if (table(i - 1)) {
      const rows = [cells(line)], n = cells(lines[i++]).length;
      while (lines[i]?.includes('|')) rows.push(cells(lines[i++]));
      if (rows.some(row => row.length !== n)) issue('表格各行列数不一致。');
      if (n > 3) warnings.push('请在手机宽度核对多列表格。');
      out.push(`<table${attr('table', 'width:100%;table-layout:fixed;border-collapse:collapse;font-size:14px')}>` +
        rows.map((row, j) => {
          const tag = j ? 'td' : 'th';
          return '<tr>' + row.map(cell => `<${tag}${attr(tag, `padding:6px;text-align:left;border:1px solid ${surface};background:${j ? '#ffffff' : surface}`)}>${inline(cell)}</${tag}>`).join('') + '</tr>';
        }).join('') + '</table>');
    } else {
      const figure = styles && /^!\[([^\[\]]+)\]\(([^()]+)\)$/.exec(line.trim());
      if (figure) {
        out.push(`<figure${attr('figure')}>${inline(line.trim(), true)}<figcaption${attr('figcaption')}>${escape(figure[1])}</figcaption></figure>`);
        continue;
      }
      const paragraph = [line];
      while (i < lines.length && !block(i)) paragraph.push(lines[i++]);
      const visible = paragraph.join(' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
      const latin = (visible.match(/[a-z]/gi) ?? []).length;
      const cjk = (visible.match(/[\u3400-\u9fff]/g) ?? []).length;
      const key = latin >= 12 && latin >= (latin + cjk) * 0.35 ? 'paragraphMixedLatin' : 'paragraph';
      out.push(`<p${attr(key, 'margin:0 0 1.2em')}>${paragraph.map(text => inline(text, true)).join('<br>')}</p>`);
      checkBlockLength(before);
    }
  }
  const readingMinutes = Math.ceil(proseLength / 450 + codeLines / 30);
  if (readingMinutes > 15) warn(`预计技术阅读时间约 ${readingMinutes} 分钟。`);
  if (proseLength < 100) issue('合格预览要求文章正文至少包含 100 个非空白字符，标题、代码和图片不计入。');
  if (refs.size) {
    out.push(`<section${attr('references', `margin-top:32px;color:${muted};font-size:14px`)}><strong${attr('referencesTitle')}>引用链接</strong>`);
    for (const [url, {number: n, label}] of refs) {
      out.push(styles ? `<p${attr('referenceItem')}><span${attr('referenceNumber')}>[${n}]</span><span style="min-width:0"><span${attr('referenceLabel')}>${escape(label)}</span><span${attr('referenceUrl')}>${escape(url)}</span></span></p>` : `<p>[${n}] ${escape(url)}</p>`);
    }
    out.push('</section>');
  }
  return `<section${attr('root', `color:${ink};font-size:${fontSize}px;line-height:${lineHeight};overflow-wrap:anywhere`)}>${out.join('\n')}</section>`;
}

export function page({ title, author, summary, html, caption, assets, cover }, theme) {
  const { accent, ink, muted, surface, fontSize, lineHeight } = theme;
  const photos = assets.map((a, i) => picture(a.src, a.alt ?? '第 ' + (i + 1) + ' 张', theme)).join('\n');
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
