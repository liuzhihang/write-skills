export function validateTheme(theme) {
  if (sameFields(theme, ['id', 'colors', 'styles'])) return componentTheme(theme);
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

const palette = 'text strong muted accent accentDeep highlight link quoteBackground codeBackground codeText surfaceBorder border'.split(' ');
const components = ('root paragraph paragraphMixedLatin h2 h2Number h2Text h3 h4 blockquote blockquoteParagraph ' +
  'unorderedList orderedList listItem pre inlineCode citationText citationMarker references referencesTitle ' +
  'referenceItem referenceNumber referenceLabel referenceUrl strong emphasis delete figure image figcaption hr table th td').split(' ');

function sameFields(value, names) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
}

// Each property has a complete value grammar. No selectors, arbitrary functions,
// custom properties, CSS escapes or external resources enter the document.
const length = String.raw`(?:0|(?:\d{1,3}(?:\.\d{1,2})?|\.\d{1,2})(?:px|em|%))`;
const number = String.raw`(?:\d{1,2}(?:\.\d{1,2})?|\.\d{1,2})`;
const color = '(?:#[a-fA-F0-9]{3,4}|#[a-fA-F0-9]{6}|#[a-fA-F0-9]{8}|transparent)';
const stop = color + '(?: ' + number + '%)?';
const gradient = 'linear-gradient\\((?:[0-9]{1,3}deg, *)?' + stop + '(?:, *' + stop + '){1,3}\\)';
const family = "(?:[a-zA-Z-][a-zA-Z0-9-]*|'[a-zA-Z0-9 -]+')";
const families = family + '(?:, *' + family + '){0,8}';
const spacing = '(?:' + length + '|auto)(?: (?:' + length + '|auto)){0,3}';
const border = '(?:none|0|' + length + ' (?:solid|dashed|dotted) ' + color + ')';
const rules = new Map();
function allow(names, value) {
  for (const name of names.split(' ')) rules.set(name, new RegExp('^(?:' + value + ')$'));
}
allow('color', color);
allow('background', color + '|' + gradient);
allow('margin padding', spacing);
allow('margin-top margin-right margin-bottom margin-left padding-left padding-right padding-top padding-bottom border-radius letter-spacing font-size', length);
allow('height width max-width min-width', length + '|auto');
allow('border border-top border-bottom border-left', border);
allow('align-items', 'flex-start|center|baseline');
allow('border-collapse', 'collapse|separate');
allow('box-sizing', 'border-box|content-box');
allow('box-shadow', 'none');
allow('display', 'block|inline|inline-block|flex');
allow('flex', '[0-9] [0-9] ' + length);
allow('font', length + '/(?:' + number + '|' + length + ') ' + families);
allow('font-family', families);
allow('font-style', 'normal|italic');
allow('font-weight', '[1-9]00|normal|bold');
allow('line-height', number + '|' + length);
allow('list-style-position', 'inside|outside');
allow('overflow-wrap', 'normal|anywhere|break-word');
allow('text-align text-align-last', 'left|right|center|justify|start|end');
allow('vertical-align', 'super|baseline|middle');
allow('white-space', 'normal|pre-wrap');
allow('word-break', 'normal|break-all|break-word');

function validDeclarations(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[^a-zA-Z0-9 .,%#()':;/-]/.test(value)) return false;
  if (value === '') return true;
  return value.split(';').every(declaration => {
    const match = /^ *([a-z-]+) *: *(.+?) *$/.exec(declaration);
    return match && rules.get(match[1])?.test(match[2]);
  });
}

function componentTheme({ id, colors, styles }) {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id) ||
      !sameFields(colors, palette) || !palette.every(key => typeof colors[key] === 'string' && /^#[a-f0-9]{6}$/i.test(colors[key])) ||
      !sameFields(styles, components) || !components.every(key => validDeclarations(styles[key]))) {
    throw new Error('组件主题字段、色值或样式声明无效。');
  }
  return { id, ink: colors.text, accent: colors.accent, muted: colors.muted, surface: colors.quoteBackground,
    fontSize: 16, lineHeight: 1.8, styles };
}
