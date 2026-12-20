// Shared by the manuscript check and the preview. Keep this parser independent of files and themes.
export const fence = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
export const heading = /^ {0,3}(#{1,6})[ \t]+(.+)/;

export function fenceEnd(marker) {
  return new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}\\s*$');
}

export function withoutFencedCodeBlocks(markdown, issues = []) {
  let end;
  const lines = markdown.split(/\r\n?|\n/);
  for (const [i, line] of lines.entries()) {
    if (end) {
      if (end.test(line)) end = null;
    } else {
      const marker = line.match(fence)?.[1];
      if (!marker) continue;
      end = fenceEnd(marker);
    }
    lines[i] = '';
  }
  if (end) issues.push('代码围栏未闭合。');
  return lines.join('\n');
}

// Photo captions and articles share a title and a non-empty body.
export function checkCopy(markdown, { strict = true } = {}) {
  const raw = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const front = raw.match(/^---[ \t]*\n(?:.*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/);
  const copy = raw.slice(front?.[0].length ?? 0).replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  const first = copy.match(/^#[ \t]+(.+)(?:\n|$)/);
  const title = first?.[1].trim() ?? '';
  const body = copy.slice(first?.[0].length ?? 0).replace(/^(?:[ \t]*\n)+/, '');
  const errors = [], warnings = [];
  const issues = strict ? errors : warnings;
  if (front) errors.push('原稿不得包含 Front Matter。');
  if (/^(?:<{7}|={7}|>{7})(?: |$)/m.test(copy)) errors.push('原稿包含未解决的合并冲突标记。');
  if (!title || /<[^>]*>/.test(title) || Array.from(title).length > 32) {
    issues.push('首个非空行须为 1–32 字的纯文本一级标题。');
  }
  if (!body.trim()) issues.push('正文不能为空。');
  return { title, body, front: Boolean(front), errors, warnings };
}

export function checkArticle(markdown, { strict = true } = {}) {
  const { title, body, front, errors, warnings } = checkCopy(markdown, { strict });
  const issues = strict ? errors : warnings;
  const prose = withoutFencedCodeBlocks(body, issues);
  if (title && prose.split('\n').some(line => line.match(heading)?.[1] === '#')) {
    issues.push('正文中出现额外的一级标题。');
  }
  return { title, body, front, prose, errors, warnings };
}
