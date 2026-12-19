# 从一篇文章到一组贴图

[回到首页](../README.md) · [安装和升级](install.md) · [账号配置](../plugins/write-skills/skills/write/references/services.md)

## 把文章做成三张贴图

接着[首页的暗色模式示例](../README.md#第一次创作)继续。已有文章也可以直接发给 `write`，从这一步开始。

> 把这篇文章拆成三张手绘贴图。先给大纲，每张说清楚讲什么、画什么。暂时别画。

| 大纲 | 一张图讲一个动作 |
| --- | --- |
| 先约定什么 | 同一页从浅色切到深色，指出哪些内容要保持不变 |
| 旧设置怎么办 | 老用户已经选了深色，升级时保留他的选择 |
| 怎么验收 | 关掉应用，再打开，确认仍是深色 |

大纲合适就接着说。

> 就按这个大纲画。白底，粗笔手写，文字和插画一起生成。最后一张把关掉和重开分成两个动作。再写一段配文，给我看本地微信预览，不上传。

没有绘图工具时，仍可拿到逐张文案、构图建议和配文。看过成图后可以只改其中一张。

> 把第二张标题改成“原来选的主题还能用吗？”，删掉下面重复的那句话。其他两张保留，改完再给我看预览。

满意后说“这版确认，帮我归档”。[归档](../plugins/write-skills/skills/write/references/project-layout.md)保存在本地。若要送入公众号草稿箱，请单独指定账号、作品和新建或更新目标。只要预览就停在预览。

## 换成自己的写法和画风

说“记住”即可保存一条规则。临时要求只影响当前任务。

| 对助手说 | 生效范围 |
| --- | --- |
| 记住，以后标题不用问句 | 这个项目的 `.write/profile.md` |
| 这篇标题可以用问句 | 只限这一篇 |
| 取消刚才保存的标题限制 | 只撤销这一条 |
| 所有项目都保留英文术语 | 全局的 `~/.config/write-skills/profile.md` |

冲突时依次采用本次明确要求、本篇已确认的决定、项目规则、全局规则、所选风格和内置建议。可随时问“这篇用了哪条规则，从哪儿读的？” [查看规则的读取和保存方式](../plugins/write-skills/skills/write/references/user-preferences.md)

写法、画风和微信排版可以分开选。试试内置的作者写法 `author-notes@1.0.0`，或者给自己的画风起个名字。

> 这篇试用作者写法，画风和微信排版保持不变。

> 在项目里把“白底，浅蓝水彩，标题用深色手写字，每张只讲一个动作”保存为 wash 画风。先试画一张封面，别改默认画风。

画风文件在 `.write/styles/wash.md`。说“以后这个项目默认用 wash”才会把选择写进 `.write/config.json`，说“取消项目默认画风”即可撤销选择。

从全局或内置风格里**只选画风**，项目就只保存画风文件。选择[整套风格](../plugins/write-skills/skills/write/references/styles.md)还会带上样稿，先看复制清单。旧版已复制的文件会保留，分享项目前检查一次 `.write/styles/`。

## 需要哪些工具

- **拟大纲、写作、口播和分镜**只需要能加载 Skill 的助手。画图需要助手有绘图工具。
- **[本地微信预览](../plugins/write-skills/skills/write/references/preview/render-rules.md)**用 Node.js 22+，查看效果用浏览器。贴图打包另需 ffmpeg。生成可用于草稿的预览清单还需 Git。
- **风格 ZIP 导入导出**需要 Python 3.10+。直接写规则或画风文件不需要它。
- **[导入音频、试听和选音](../plugins/write-skills/skills/write/references/channels/audition.md)**用 Node.js 22+ 和 Git。导入或生成试听还需 ffmpeg 和 ffprobe，调用豆包需账号、网络和本次付费授权。可以只试听一个声音，音频获取完成后由本人离线选定并确认使用权。本版不生成完整配音、字幕或成片。
- **[查发表记录](../plugins/write-skills/skills/write/references/publish/publications.md)和[操作草稿](../plugins/write-skills/skills/write/references/publish/article-draft-update.md)**用 Node.js 22+、Git、网络和公众号账号。只在授权范围内上传素材、新建或更新草稿并回读，不正式发表或群发。

豆包和公众号共用[项目里的一个文件](../plugins/write-skills/skills/write/references/services.md)。两项服务的自动化验证使用模拟响应。

**找不到工具时**，检查 `PATH`。脚本只从 `/usr/bin`、`/bin`、`/opt/homebrew/bin`、`/usr/local/bin` 内查找 Git、ffmpeg 和 ffprobe。依赖这些命令或私有文件检查的步骤目前面向 macOS 和 Linux。Windows 用户可以先写作、拟大纲和做普通 HTML 试排。

没有生图服务也可用[本地简图模板](../plugins/write-skills/skills/write/references/visuals/composition-spec.md)导出 SVG。PNG 转换需要支持的系统工具或浏览器。
