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

export function createArticleDigestRecord(value) {
  const digest = normalizeArticleDigest(value);
  return {
    format: "plain-text",
    strategy: "explicit",
    text: digest.text,
    characters: digest.characters,
    maximumCharacters: ARTICLE_DIGEST_MAX_CHARACTERS,
  };
}

export function readArticleDigestRecord(record) {
  if (!record || typeof record !== "object") throw new Error("Article digest record is missing.");
  const expected = createArticleDigestRecord(record.text);
  if (
    record.format !== expected.format
    || record.strategy !== expected.strategy
    || record.text !== expected.text
    || record.characters !== expected.characters
    || record.maximumCharacters !== expected.maximumCharacters
  ) {
    throw new Error("Article digest record does not match its explicit plain-text contract.");
  }
  return expected.text;
}

export function articleDigestFromPlan(plan) {
  if (["wechat-draft-plan/v1", "wechat-draft-plan/v2"].includes(plan?.format)) {
    if (
      plan.article?.digest !== undefined
      || plan.article?.digestStrategy !== "wechat-default-first-54-characters"
    ) {
      throw new Error("Legacy Article plan has an unexpected digest contract.");
    }
    return null;
  }
  if (plan?.format !== "wechat-draft-plan/v3") throw new Error("Unsupported Article plan digest contract.");
  if (plan.article?.digestStrategy !== "explicit") throw new Error("Article plan digest strategy must be explicit.");
  const digest = normalizeArticleDigest(plan.article?.digest);
  if (plan.article.digest !== digest.text) throw new Error("Article plan digest is not canonical plain text.");
  return digest.text;
}
