# 项目排版主题

将已获准使用的完整排版 JSON 放在项目的 `.write/styles/<id>.json`，按[个人设置](../user-preferences.md)选择项目级 `style.articleTheme`。预览保存并核验原始 JSON 字节。项目私有的配色、字体选择与品牌素材留在本地。极简主题和项目组件主题均可单独使用，通用 ZIP 风格包目前接受极简主题。

组件主题包含 `id`、`colors` 和 `styles`。ID 使用小写英文字母开头，可包含数字和短横线，最多 64 个字符。`colors` 中每项为六位十六进制色值，字段如下。

```text
text strong muted accent accentDeep highlight link quoteBackground codeBackground codeText surfaceBorder border
```

`styles` 中每项为一个组件的内联声明字符串，允许空字符串。按下列名称提供完整组件集。

```text
root paragraph paragraphMixedLatin h2 h2Number h2Text h3 h4 blockquote blockquoteParagraph
unorderedList orderedList listItem pre inlineCode citationText citationMarker
references referencesTitle referenceItem referenceNumber referenceLabel referenceUrl
strong emphasis delete figure image figcaption hr table th td
```

例如 `h2` 可使用 `display:flex;align-items:baseline`，`h2Text` 可使用 `font-size:19px;font-weight:600`。二级标题带编号，独占一段的图片使用替代文字作图注。列表、引文、表格、行内与围栏代码分别取对应样式。图组沿用当前主题的页面配色及图片样式，有替代文字时跟随图序展示。

声明仅接受[校验器](../../scripts/preview/theme.mjs)逐属性列出的长度、颜色、边框、字号、字体、渐变及固定枚举值。多个声明以分号隔开，末尾省略分号。选择器、外部资源及任意 CSS 函数均不能进入主题。缺字段、未知组件或属性值不符合语法时停止生成，已有快照保留原字节。切换主题后为正式交付创建新预览。
