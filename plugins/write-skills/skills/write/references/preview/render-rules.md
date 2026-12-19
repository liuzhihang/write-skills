# 微信本地预览

用户说“看看手机上效果”时，只做普通试排。先确认稿件和项目，按[个人设置](../user-preferences.md)核对生效的排版主题。保留原稿和已有封面，不上传、不改默认设置。命令使用 Node.js 22 及以上版本。`S` 是当前 `SKILL.md` 所在目录，`P` 是项目绝对路径。

## 先看效果

试排和合格预览都会检查原稿、配文、摘要与署名里的常见敏感赋值。若被拦截，先在本地脱敏，不要把原值贴到对话里。自动检查无法识别所有敏感信息，仍需核对正文与图片。

选与作品对应的一条。`--source` 相对项目根，正文图片和文章 `--cover` 相对原稿。只查看正文时可省略封面、摘要和署名。

```sh
node "$S/scripts/preview/preview.mjs" article --project-root "$P" --source drafts/photos-backup/article.md
```

```sh
node "$S/scripts/preview/preview.mjs" photos --project-root "$P" --source drafts/photos/demo/post.md
```

命令返回项目相对路径 `preview` 和提示 `warnings`。打开 `preview` 指向的本地 HTML。普通试排只写 `.tmp/write-skills/preview/`，按原稿路径和载体保留最近一份成功结果。在 Git 项目中忽略 `/.tmp/write-skills/`，缓存可删除。用浏览器看本地文件即可，不要把项目目录或私有配置开放到网络。

**分享前检查原图。** 试排 HTML 内嵌完整图片，分享时会带出正文和图片元数据。`warnings` 提示含常见 EXIF、文本、注释或来源记录的图片，只显示位置和类型，不显示原值。发现提示时先核对拍摄地点、设备、署名和公开范围。需要脱敏时，征得同意后另存发布副本，保留原件，换图后重新打包和预览。没有提示也需看图核对，自动检查不能识别所有隐私信息。

- 文章可以很短。开头的 Front Matter 只略过，首行缺少一级标题时暂用文件名。外部图片不请求，缺图会显示占位符。贴图读取配文旁的编号图片，没有标签或暂缺成图时也能查看文案。
- 支持标题、段落、粗体、强调、删除线、平级列表、引用、行内代码、围栏代码、分隔线、简单矩形表格和相对图片。写图片用 `![恢复后的照片](images/restored.png)`。普通 Markdown 链接按首次出现编号，末尾列出纯文本网址，不做跳转。复杂嵌套、脚注和原始 HTML 不保证按原意排版。核对试排警告和原文，未经同意不要改稿来迁就渲染器。
- 主题由 `articleTheme` 选择。极简主题包含 ID、四个六位十六进制颜色、14–20 的整数字号与 1.5–2.2 的行高，字段见[默认主题](../../assets/themes/default.json)。已有完整组件主题可直接用于本项目，见[项目排版主题](component-theme.md)。

在约 390 CSS px 宽度看整页。检查长标题、图片顺序、缺图、图注、列表缩进、引用编号、表格是否越界，以及代码的空行和长行。图组从封面到末页逐张看，再核对配文和标签。动图至少看完一圈。交付时说明检查了哪个页面、视口和问题。只有 HTML 时明确说明手机视口未检查。浏览器预览不能证明微信真机的裁切和播放效果。

## 给已验收作品保留快照

仅在作者已验收并要求保留合格预览或准备草稿时使用 `--accepted`。可用已有正式目录，不能选 `drafts/`、隐藏目录、链接或项目外文件。Git 工作树内先核对 `/.write/publishing/` 已忽略且相关文件均未被跟踪。合格预览调用 Git 检查工作树归属，在非仓库项目也可用。普通试排不需要 Git。

```sh
node "$S/scripts/preview/preview.mjs" article --project-root "$P" --source works/article/demo/article.md \
  --cover cover.png --summary "换电脑前，先试一次能否把备份里的照片找回来。" --accepted
```

```sh
node "$S/scripts/preview/preview.mjs" photos --project-root "$P" --source works/photos/demo/post.md --accepted
```

以下是本地合格预览的严格校验条件。平台可能另有限制。

- 原稿为 UTF-8 Markdown，首行 `# 标题`，标题不超过 32 字，正文非空，不带 Front Matter 或合并冲突标记。仅使用可公开的内容与素材。不要输入凭据、含签名的网址或私有地址。
- 文章正文至少 100 个非空白字符，不计一级标题、代码、图片和链接地址。短稿仍可普通试排。文章可选 `--author`。标题只在本地页头出现，独立 PNG 或 JPEG 封面和显式单行摘要只在本地页尾展示。摘要 1–120 字。正文图片须有替代文字。正文 PNG、JPEG 单张小于 1 MiB，多帧 GIF 和独立封面单张小于 10 MiB。预览检查格式和结构，不保证每帧都能解码。
- 每张正文图的上传地址预留 224 个字符。估算 HTML 须少于 20,000 个 UTF-16 码元和 1 MiB 的 UTF-8 数据。18,500–19,999 个码元会提示接近上限。输出中的 `delivery.budget` 提供估算值。
- 贴图先按[素材核验](../photos/packaging.md)检查成图。第一张是封面，署名写入配文。配文、图序和已有的 `image-order.json` 须一致。

## 选择交付文件

查看返回值中的 `delivery.recommendedDelivery`。

| 结果 | 文件与用途 |
| --- | --- |
| `preview-only` | 普通试排。打开 `preview` 核对标题、正文、素材与分享卡片。 |
| `manual-copy` | 作品通过本地定稿与素材格式检查，正文超出 API 预算。复制前按 `warnings` 核实图片元数据及公开范围。打开 `manualCopy` 指向的 HTML 复制正文，独立核对微信编辑器里的图片与排版。标题、署名、摘要与独立封面只在 `preview` 中展示。 |
| `api-draft` | 已验收输入通过渠道检查，返回可复验的 `manifest`。发布工具按清单取正文与素材，用已核验的上传地址替换本地图片。 |

审阅提示会标出超过 180 个非空白字符的段落或引文、超过 25 行的代码块、连续三个以上的代码块、超过三列的宽表，以及估算超过 15 分钟的技术阅读时间。阅读时间按每分钟 450 个正文字符、30 行代码估算。提示保留在命令结果中。

前两种结果仅写临时目录，`eligible` 和 `delivery.apiDraftEligible` 均为 `false`。手动复制的审阅页和正文页按同一版内容保存，选用同一次返回的两页。手工复制页内嵌完整原图，用浏览器打开后选中可见正文。预算提示不会删节作品。仅使用合格快照的清单生成接口计划。

## 清缓存、升级或交接时复验

命令返回的 `manifest` 指向 `.write/publishing/previews/` 下的清单，`preview` 指向同目录的预览页。将清单的项目相对路径记为 `M`。

```sh
node "$S/scripts/preview/preview.mjs" verify --project-root "$P" --manifest "$M"
```

复验不依赖试排缓存。脚本按当前规则与有效主题重建预览，对比项目、原稿、标题、摘要、图序、主题、素材及输出字节。清单目录名是清单本身的 SHA-256。格式不支持、项目移动、内容或主题变化、文件缺失时先停，核实后重新预览。不要修改旧快照或手工补散列。

`eligible: true` 只表示本地校验通过。用户另行明确账号、作品与新建或更新目标后，才可进入[公众号草稿](../publish/article-draft-update.md)。
