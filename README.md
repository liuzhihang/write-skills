# write-skills

**`write` 是一个中文写作 Skill。** 它能把零散笔记写成文章，给正文配图，或把长文做成一组手绘贴图。你也可以只改一个标题、写一段口播、试听配音，或预览微信排版后再创建公众号草稿。

<!-- source-only -->
**作者作品 · 哪些 Harness 设计可能拖累 Agent？**

[<img src="examples/harness/01.png" width="24%" alt="第 1 张，换模型后为什么要重测旧规则">](examples/harness/01.png)[<img src="examples/harness/02.png" width="24%" alt="第 2 张，从一条运行记录找问题">](examples/harness/02.png)[<img src="examples/harness/03.png" width="24%" alt="第 3 张，相同任务每次只改一处">](examples/harness/03.png)[<img src="examples/harness/04.png" width="24%" alt="第 4 张，保留权限、审批和验收约束">](examples/harness/04.png)

[逐张看大图和思路](examples/harness/README.md) · [看长文怎样拆成贴图](examples/openspec/README.md)
<!-- /source-only -->

## 快速安装

在写作项目里打开助手，提供本仓库的源码目录或任一发行包。首次下载推荐 `*-skill.zip`，用 ZIP 时附上同版 `SHA256SUMS`。

> 请按 write-skills 的 [docs/install.md](docs/install.md) 给当前项目安装 `write`。如果是 ZIP，先校验。已有安装不要覆盖，装好后告诉我怎么调用。

## 第一次创作

新开会话，选中 `write`（Codex 插件版选 `write-skills:write`）。写文章不用配密钥、装额外软件或启动 MCP。

> 我想写给同事看，用“给项目加暗色模式”讲清 OpenSpec。关掉应用再打开，用户选的主题还要保留。先给我大纲，不建文件。

**大纲示例**　先约定哪些行为不能变 → 保留用户原来的选择 → 重开应用后验收。

> 按这个大纲写正文，从切换主题的动作写起。给我两个标题，标出适合配图的地方。

<!-- source-only -->
![作者给素材，Agent 拟大纲，作者确认大纲，Agent 创作与预览，作者确认定稿后由 Agent 归档](docs/workflow.png)
<!-- /source-only -->

只写文章可以停在这里。想接着做贴图，看看[三张图的大纲、画图、预览和归档示例](docs/guide.md#把文章做成三张贴图)。

## 文件放在哪里

安装目录 `write/` 只放入口 `SKILL.md`、参考资料、脚本和预设。只讨论不建文件。草稿建议放项目的 `drafts/`，定稿放 `works/`，已有笔记可以留在原处。

<!-- source-only -->
<img src="docs/project-tree.png" width="620" alt="创作项目中，.write 下有 profile.md、config.json 和 styles 目录，drafts 和 works 分别放草稿和定稿">
<!-- /source-only -->

> 记住，这个项目的标题不用问句。配图用白底、粗笔手写字。

规则保存在 `.write/profile.md`。换画风、升级插件或切换安装方式，都保留项目里的作品和偏好。

- [自定义规则、写法和画风](docs/guide.md#换成自己的写法和画风) · [各功能需要的工具](docs/guide.md#需要哪些工具)
- [配置豆包和公众号](plugins/write-skills/skills/write/references/services.md)只需项目里的 `.write/.env`。密钥在本机填写，别发给助手。
- [升级、切换安装方式和回退](docs/install.md#更新与回退) · [换机备份](docs/install.md#换机)

<!-- source-only -->
[参与贡献](CONTRIBUTING.md) · [维护与发行](docs/maintenance.md) · [软件许可](LICENSE)

两个案例中的作者原文和贴图仅作展示，权利归原权利人。
<!-- /source-only -->
