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

## 归档和查进度

> 这组贴图我确认了。帮我归档，登记主稿和图片，告诉我哪些制作材料要单独备份。

[归档工具](../plugins/write-skills/skills/write/references/extensions/archive.md)由 `write-archive` 调用。核对定稿和素材后，助手按需把登记放在项目的 `works/catalog.json`。已有目录按项目约定操作。只讨论不建目录。

> 这组贴图我刚发到公众号了，请记为已发。再帮我查查公众号还有哪些图文明确没发，没确认的另列。

使用自己惯用的渠道名。图文和视频分开记。助手只查本地登记，缺记录的作品不会被当成未发。归档和更新进度不会上传、删除或发布。要实际查发表记录、存入公众号草稿箱时另行指定账号、作品与目标。

## 换成自己的写法和画风

说“记住”即可保存一条规则。临时要求只影响当前任务。

| 对助手说 | 生效范围 |
| --- | --- |
| 记住，以后标题不用问句 | 这个项目的 `.write/profile.md` |
| 这篇标题可以用问句 | 只限这一篇 |
| 取消刚才保存的标题限制 | 只撤销这一条 |
| 请记住，以后所有项目都保留英文术语 | 全局的 `~/.config/write-skills/profile.md` |

冲突时依次采用本次明确要求、本篇已确认的决定、项目规则、全局规则、所选风格和内置建议。可随时问“这篇用了哪条规则，从哪儿读的？” [查看规则的读取和保存方式](../plugins/write-skills/skills/write/references/user-preferences.md)

写法、画风和微信排版可以分开选。试试内置的作者写法 `author-notes@1.0.0`，或者给自己的画风起个名字。

> 这篇试用作者写法，画风和微信排版保持不变。

> 把“开头写一次具体操作，保留当时的疑问”存为项目写法 diary。以后用它写文章。

后一条把文字放在 `.write/styles/diary.md`，在 `.write/config.json` 选 `style.writing = "diary"`。内置的 `author-notes@1.0.0` 是风格包名。只启用它的写法时，助手复制单个文件，并以文件名去掉 `.md` 后的部分作为项目选择。

> 在项目里把“白底，浅蓝水彩，标题用深色手写字，每张只讲一个动作”保存为 wash 画风。先试画一张封面，别改默认画风。

画风文件在 `.write/styles/wash.md`。说“以后这个项目默认用 wash”才会把选择写进 `.write/config.json`，说“取消项目默认画风”即可撤销选择。

从全局或内置风格里**只选画风**，项目就只保存画风文件。选择[整套风格](../plugins/write-skills/skills/write/references/styles.md)还会带上样稿，先看复制清单。旧版已复制的文件会保留，分享项目前检查一次 `.write/styles/`。

## 预览和发布

> write-publish，把这篇稿子用简约、技术博客、手绘笔记和深度阅读各排一版。只看手机宽度的本地页面，不上传。

> 请把正文里那张长截图放进滚动窗口，另外两张图片加细边框。先看预览。

普通试排无需密钥。对比结果后说“第二套的标题改蓝，正文 16px，先看看”。说“这篇用第二套”只影响本篇。“另存为项目主题 sky”才保存到 `.write/styles/sky.json`，“以后默认用 sky”才更新 `.write/config.json` 中的 `style.articleTheme`。已有同名文件先比对。可以[分享整套主题](../plugins/write-skills/skills/write/references/styles.md)，导入后自行启用。选择主题不改变写法或画风。

- [公众号](../plugins/write-skills/skills/write-publish/references/wechat.md)可以只看图组顺序和配文。文章选定版准备草稿时保存实际主题快照，普通 HTML 不能直接提交。新建或更新需要明确账号和目标，完成后回读，到草稿箱为止。要[复用图片](../plugins/write-skills/skills/write/references/publish/article-draft-update.md)，指定上次已核验的草稿和要复用的图片。单独[上传永久视频素材](../plugins/write-skills/skills/write/references/publish/video-material.md)只写素材库。
- [站点和语雀](../plugins/write-skills/skills/write-publish/references/sites.md)可以只准备一篇的候选副本、素材和差异。实际构建、部署和线上核验沿用获准的项目工具。
- [小红书、抖音和视频号](../plugins/write-skills/skills/write-publish/references/social.md)可以只准备发布单。只改配文就给文字。填入后台、上传、存草稿、排期和正式发布按各自权限执行。没有执行工具时交付发布单，不能据此登记已发。

这些操作不会因写完或归档自动运行。预览和候选留在 `.tmp/write-skills/`。临时文件和 `.write/publishing/` 私有快照都不要提交或对外分享。定稿和原始凭据分开保管。

## 视频制作

> write-video，用这段已经录好的音轨和三张图做一个字幕样片。先给时间表，不上传。

只做口播、分镜、试听时用核心就够。`write-video` 能核对选音记录、接续正式配音、合并已有录音、输出 SRT、渲染 MP4 或无声 GIF。试试“用已确认的豆包音色，先估算录制这篇口播的次数和预算，不发请求”。逐段录制要求已确认的纯口播原稿、获选的声音和本次付费授权。仅调整字幕或镜头时沿用已确认音轨。优先复用现有制作工程。需要自定义动画时才在 `video/remotion/` 准备可编辑工程，是否安装依赖另行决定。卸载后保留工程和素材。

## 需要哪些工具

- **拟大纲、写作、口播和分镜**只需要能加载 Skill 的助手。画图需要助手有绘图工具。
- **[本地微信预览](../plugins/write-skills/skills/write/references/preview/render-rules.md)**用 Node.js 22+，查看效果用浏览器。贴图打包另需 ffmpeg。生成可用于草稿的预览清单还需 Git。逐帧核对微信转码的正文 GIF 还需 ffmpeg 和 ffprobe。
- **风格 ZIP 导入导出**需要 Python 3.10+。直接写规则或画风文件不需要它。
- **[导入音频、试听和选音](../plugins/write-skills/skills/write/references/channels/audition.md)**用 Node.js 22+ 和 Git。导入、生成试听和复核正式比选的录音还需 ffmpeg 和 ffprobe，调用豆包需账号、网络和本次付费授权。普通试听可以只听一个声音，由本人离线选定并确认使用权。想把选音交给 `write-video` 正式配音，先用 `"purpose": "production"`，按同一段口播准备 2–4 个候选，每个约 20–30 秒，用手机外放和耳机分别评分。单人试听记录不能直接用于生产。
- **视频扩展**的本地制作需要 Node.js 22+、ffmpeg 和 ffprobe。可编辑工程的依赖由项目自行管理。
- **[查发表记录](../plugins/write-skills/skills/write/references/publish/publications.md)和[操作草稿](../plugins/write-skills/skills/write/references/publish/article-draft-update.md)**用 Node.js 22+、Git、网络和公众号账号。只在授权范围内上传素材、新建或更新草稿并回读，不正式发表或群发。单独上传永久视频素材还需支持 `fd` 输入的 ffmpeg 检查视频帧，复核已上传素材的标题与简介无需 ffmpeg。

豆包和公众号共用[项目里的一个文件](../plugins/write-skills/skills/write/references/services.md)。两项服务的自动化验证使用模拟响应。

用 ffmpeg 或 ffprobe 解码内存中的素材时，需要系统临时目录可写且有足够空间。脚本先移除临时文件名，再写入并交给解码器读取，处理完就释放空间。

**找不到工具时**，检查 `PATH`。脚本只从 `/usr/bin`、`/bin`、`/opt/homebrew/bin`、`/usr/local/bin` 内查找 Git、ffmpeg 和 ffprobe。依赖这些命令或私有文件检查的步骤目前面向 macOS 和 Linux。Windows 用户可以先写作、拟大纲和做普通 HTML 试排。

没有生图服务也可用[本地简图模板](../plugins/write-skills/skills/write/references/visuals/composition-spec.md)导出 SVG。PNG 转换需要支持的系统工具或浏览器。
