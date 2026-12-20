# 微信公众号

按本次终点选下列入口。打开核心参考时按该参考确定随包脚本位置，示例变量 S 取核心 write 目录，P 取当前创作项目目录。

| 交付 | 加载 |
| --- | --- |
| 文章试排、贴图预览 | [本地预览规则](../../write/references/preview/render-rules.md) |
| 修改、保存、导入或导出完整主题 | [组件主题](../../write/references/preview/component-theme.md)及[风格选择与分享](../../write/references/styles.md) |
| 查询公众号发表记录 | [发表查询](../../write/references/publish/publications.md) |
| 准备、新建或更新指定账号的一篇草稿，或只读回查旧结果 | [草稿操作](../../write/references/publish/article-draft-update.md) |
| 单独上传 MP4 到公众号永久素材库，或复查上传结果 | [视频素材](../../write/references/publish/video-material.md) |
| 需要访问公众号服务 | [服务与授权](../../write/references/services.md) |

预览同一份文章和同一组素材时，标明每个预设或项目主题的实际版本。按稿件和主题版本保留独立输出。约 390 CSS px 宽检查标题、正文、代码、表格、图片及图注。报告实际查看的结果。贴图检查首图或明确指定的封面、素材顺序与完整配文。普通预览在本地运行，无需配置账号。只试用主题时保留项目默认设置。用户要求保存或设为默认时分别按对应操作处理。

用户选定当篇主题后，准备草稿须从该版生成合格的私有预览快照。确认快照能恢复最终主题（包括临时调整），且原稿、主题与素材散列和草稿计划一致。普通试排、手动复制页、历史预览图仅供查看。复核旧计划或回执用原执行器的只读入口。已有执行尝试或结果不明时先回查。

草稿操作到回读结束。独立视频只上传到已获授权的素材库，上传不改变草稿。正式发表、定时和群发由作者处理。只查发表记录时报告核验到的实际结果，按用户请求处理登记。

## 主题对照

`S` 是核心 `write/` 目录，`P` 是项目绝对路径，`SOURCE` 是项目相对稿件路径。先列出当前可用主题，再按需要选用内置的 default、technical-blog、sketch-notes、deep-reading 或实际存在的项目主题。

```sh
node "$S/scripts/preferences.mjs" themes --project-root "$P"
node "$S/scripts/preview/preview.mjs" article --project-root "$P" --source "$SOURCE" \
  --theme builtin:default --theme builtin:technical-blog --theme project:mine
```

project:mine 仅在项目已有 mine 时使用。多主题命令返回 previews 数组，逐项查看各自的预览。临时微调时在 .tmp/write-skills/themes/ 下准备完整主题 JSON，单选运行。

```sh
node "$S/scripts/preview/preview.mjs" article --project-root "$P" --source "$SOURCE" \
  --theme-file .tmp/write-skills/themes/mine.json
```

从选定的预览取得主题散列。准备草稿时按预览规则使用单一候选及 --accepted，并以 --theme-sha256 复核选定主题。
