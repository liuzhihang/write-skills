# write-skills

**`write` 是一个中文写作 Skill。** 给它几条笔记，一起拟大纲、写文章、做手绘贴图。已有稿件也可以只改标题、写口播，或先看看公众号排版。

## 快速安装

<!-- source-only -->
用 Codex、Claude Code 等支持 Skill 的助手打开写作项目，复制下面这句话。

> 请从 <https://github.com/liuzhihang/write-skills/releases/latest> 获取适合当前客户端的安装包和同版 SHA256SUMS。先校验，再按包内 docs/install.md 给当前项目安装 write。已有安装不要覆盖，最后告诉我怎么调用。

已有源码或下载好的包？看[本地安装说明](docs/install.md)。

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

只写正文可以停在这里。满意后说“这版定稿，请归档”。

想做贴图，可以接着说“拆成三张手绘贴图，先给大纲，等我确认后只画第一张”。[看看完整示例](docs/guide.md#把文章做成三张贴图)。

画图需要助手支持生图，无需配置豆包。没有绘图工具时，也能先拿到逐张文案和构图建议。

## 文件放在哪里

只讨论不建文件。安装目录 `write/` 只放工具。草稿建议放项目的 `drafts/`，定稿放 `works/`，已有笔记可以留在原处。

<!-- source-only -->
<img src="docs/project-tree.png" width="620" alt="创作项目中，.write 下有 profile.md、config.json 和 styles 目录，drafts 和 works 分别放草稿和定稿">
<!-- /source-only -->

## 让它记住你的偏好

> 记住，这个项目的标题不用问句。

项目规则记在 `.write/profile.md`。自定义风格放 `.write/styles/`，默认选哪一套由 `.write/config.json` 记录。更新 `write` 保留项目设置和作品。

- [自定义规则、写法和画风](docs/guide.md#换成自己的写法和画风) · [各功能需要的工具](docs/guide.md#需要哪些工具)
- [豆包试听和公众号配置](plugins/write-skills/skills/write/references/services.md)只用项目里的 `.write/.env`。密钥在本机填写，别发给助手。
- [升级、切换安装方式和回退](docs/install.md#更新与回退) · [换机备份](docs/install.md#换机)

<!-- source-only -->
[参与贡献](CONTRIBUTING.md) · [维护与发行](docs/maintenance.md) · [软件许可](LICENSE)

两个案例中的作者原文和贴图仅作展示，权利归原权利人。
<!-- /source-only -->
