// Only typed tokens enter inline styles. Themes supply no CSS, URLs or markup.
export function validateTheme(theme) {
  const colors = ['ink', 'accent', 'muted', 'surface'];
  const fields = ['id', ...colors, 'fontSize', 'lineHeight'];
  if (!theme || typeof theme !== 'object' || Array.isArray(theme) ||
      Object.keys(theme).length !== fields.length || !fields.every(key => Object.hasOwn(theme, key)) ||
      typeof theme.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(theme.id) ||
      !colors.every(key => typeof theme[key] === 'string' && /^#[0-9a-f]{6}$/i.test(theme[key])) ||
      !Number.isInteger(theme.fontSize) || theme.fontSize < 14 || theme.fontSize > 20 ||
      !Number.isFinite(theme.lineHeight) || theme.lineHeight < 1.5 || theme.lineHeight > 2.2) {
    throw new Error('排版主题字段无效，请对照默认主题核对颜色、字号和行高。');
  }
  return theme;
}
