import fs from 'node:fs';

// The ZIP tool and release checks use the same credential fingerprints.
const patterns = JSON.parse(fs.readFileSync(new URL('../../assets/privacy-patterns.json',import.meta.url),'utf8'));
const credential = new RegExp(patterns.credentialValue + '|' + patterns.assignment, 'i');

export function sensitive(text) {
  return typeof text !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) ||
    credential.test(text) || /https?:\/\/[^\s/<>]+@|[?&](?:[\w-]*signature|ossaccesskeyid|access_token|token|sig)=/i.test(text);
}

export function safeText(text) {
  if (sensitive(text)) throw new Error('输入含控制字符或疑似私密内容，请先在本地核对并脱敏。');
  return text;
}
