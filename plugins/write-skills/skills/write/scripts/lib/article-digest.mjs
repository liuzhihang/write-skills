export const ARTICLE_DIGEST_MAX_CHARACTERS = 120;

export function normalizeArticleDigest(value) {
  if (typeof value !== "string") throw new Error("Article digest must be plain text.");
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value)) {
    throw new Error("Article digest must be one line without control characters.");
  }
  const text = value.trim();
  if (!text) throw new Error("Article digest must be non-empty.");
  const characters = Array.from(text).length;
  if (characters > ARTICLE_DIGEST_MAX_CHARACTERS) {
    throw new Error(`Article digest exceeds ${ARTICLE_DIGEST_MAX_CHARACTERS} characters.`);
  }
  return {text, characters};
}
