# write-skills

**给助手几条笔记，一起写文章、做贴图，看看发到公众号是什么样。** `write-skills` 是一套中文创作 Skill。平时用 `write`，也可以直接点名某一步。

## 快速安装

<!-- source-only -->
这是 **0.4.0-rc.1 候选版**。将当前源码目录或同版候选包交给写作项目里的助手，再说一句。

> 请用我提供的 write-skills 0.4.0-rc.1，按 docs/install.md 给当前项目安装六个核心 Skill。用压缩包时先核对同版 SHA256SUMS。已有安装不要覆盖，最后告诉我怎么调用。

[本地安装和升级](docs/install.md) · [看四种公众号排版](docs/themes.md) · [下载已发布的稳定版](https://github.com/liuzhihang/write-skills/releases/latest)

稳定版和当前候选版可能不同，安装时按实际版本的说明操作。

**贴图示例 · 哪些 Harness 设计可能拖累 Agent？**

[<img src="examples/harness/01.png" width="160" alt="第 1 张，换模型后为什么要重测旧规则">](examples/harness/01.png) [<img src="examples/harness/02.png" width="160" alt="第 2 张，从一条运行记录找问题">](examples/harness/02.png) [<img src="examples/harness/03.png" width="160" alt="第 3 张，相同任务每次只改一处">](examples/harness/03.png) [<img src="examples/harness/04.png" width="160" alt="第 4 张，保留权限、审批和验收约束">](examples/harness/04.png)

[逐张看大图和思路](examples/harness/README.md) · [看长文怎样拆成贴图](examples/openspec/README.md)
<!-- /source-only -->

## 第一次创作

新开会话，选中 `write`（Codex 插件版选 `write-skills:write`）。写文章不用配密钥。

> 我想写给同事看，用“给项目加暗色模式”讲清 OpenSpec。关掉应用再打开，用户选的主题还要保留。先给我大纲，不建文件。

**大纲示例**　先约定哪些行为不能变 → 保留用户原来的选择 → 重开应用后验收。

> 按这个大纲写正文，从切换主题的动作写起。给我两个标题，标出适合配图的地方。

<!-- source-only -->
![作者给素材，Agent 拟大纲，作者确认大纲，Agent 创作与预览，作者确认定稿后由 Agent 归档](docs/workflow.png)
<!-- /source-only -->

只写正文可以停在这里。满意后说“这版定稿，请归档”。以后也能问“[哪些还没发](docs/guide.md#归档和查进度)”。

[从文章做成三张手绘贴图](docs/guide.md#把文章做成三张贴图)需要助手支持生图。没有绘图工具也能拿到逐张文案和构图建议。

## 装好后怎么用

核心一次装好六个入口。选题、续作、口播和豆包试听找 `write`。想直接做其中一步，可以这样说。

| 入口 | 试着说 |
| --- | --- |
| `write-article` | 只改开头，保留我的判断 |
| `write-photos` | 拆成三张贴图，先给我大纲 |
| `write-visuals` | 给第二节画一张流程图 |
| `write-archive` | 哪些作品确认还没发？ |
| `write-publish` | 对比微信的简约和技术博客主题，只看效果 |

[预览和发布](docs/guide.md#预览和发布)还能准备站点副本和社媒发布单。微信公众号支持按授权写入草稿箱。需要正式配音、字幕、动画或短循环时，再[加装 `write-video`](docs/install.md#加装视频)。可直接用已有录音，制作新录音时沿用获准的项目服务。加装扩展不会下载视频工程依赖。

## 文件放在哪里

只讨论不建文件。安装目录只放工具。草稿建议放项目的 `drafts/`，定稿放 `works/`，已有笔记可以留在原处。

<!-- source-only -->
<img src="docs/project-tree.png" width="620" alt="创作项目中，.write 下有 profile.md、config.json 和 styles 目录，drafts 和 works 分别放草稿和定稿">
<!-- /source-only -->

## 让它记住你的偏好

> 记住，这个项目的标题不用问句。

项目规则记在 `.write/profile.md`。自定义风格放 `.write/styles/`，默认选哪一套由 `.write/config.json` 记录。升级核心或卸载视频都会保留项目设置和作品。

- [自定义规则、写法和画风](docs/guide.md#换成自己的写法和画风) · [各功能需要的工具](docs/guide.md#需要哪些工具)
- [豆包试听和公众号配置](plugins/write-skills/skills/write/references/services.md)只用项目里的 `.write/.env`。密钥在本机填写，别发给助手。
- [升级、切换安装方式和回退](docs/install.md#更新与回退) · [换机备份](docs/install.md#换机)

<!-- source-only -->
[参与贡献](CONTRIBUTING.md) · [维护与发行](docs/maintenance.md) · [软件许可](LICENSE)

两个案例中的作者原文和贴图仅作展示，权利归原权利人。
<!-- /source-only -->
