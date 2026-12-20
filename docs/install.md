# 安装、校验和升级

[回到使用说明](../README.md) · [检查当前入口](#检查当前入口) · [更新与回退](#更新与回退) · [卸载](#卸载) · [换机](#换机)

当前支持本地安装，尚未在插件市场上架。核心六个入口一起安装，可另装视频。直装和插件来自同一份源码，同一项目每个入口只启用一份。安装只需要工具目录，作品、规则与账号留在自己的写作项目中。

## 选择安装方式

先在当前客户端[检查已有入口](#检查当前入口)。已经安装时，说明位置、版本和调用方式，不重复安装，不覆盖文件。首次安装默认用客户端支持的项目级 Skill。用户明确选择插件时，按对应的插件方式安装。无法判断客户端或写作项目时，先问清楚。

从[正式发行页](https://github.com/liuzhihang/write-skills/releases/latest)下载同一版本的 `SHA256SUMS` 和一个对应的包。核心直装取 `write-skills-<版本>-skill.zip`，Codex 本地插件取 `write-skills-<版本>-source.zip`，Antigravity 插件取 `write-skills-<版本>-plugin.zip`。安装包留在客户端扫描目录外。

有完整源码时直接使用下面列出的源码路径，不需要先构建 ZIP。收到 ZIP 时，先核对来源和同版 `SHA256SUMS`，再解压到空目录。保留校验文件，升级时可用它检查旧安装。macOS 可用 `shasum -a 256 文件名.zip`，Linux 用 `sha256sum 文件名.zip`，PowerShell 用 `Get-FileHash -Algorithm SHA256 文件名.zip`。只比对对应的一行。来源无法确认或校验值不符时先停止。

### 直接安装 Skill

把六个同级目录 `write/`、`write-article/`、`write-photos/`、`write-visuals/`、`write-archive/`、`write-publish/` 一起放进客户端的 Skill 目录。不复制包外层、README、市场索引或测试。已有同名目录时停止，先核对旧安装，尤其不能覆盖自建的 `write-archive/`。

- 源码从 `plugins/write-skills/skills/` 取六个目录。
- 直装包从解压根取，插件包从 `write-skills/skills/` 取。
- 有 Node.js 22+ 时也可使用包内的[离线安装和回退工具](../plugins/write-skills/skills/write/references/maintenance.md)。无需常驻工具或 MCP。

各客户端在项目里的安装位置如下。

- Codex 放到 `.agents/skills/`，入口文件是 `.agents/skills/write/SKILL.md`。只有用户明确要求全局安装时才放到 `~/.agents/skills/`。直装的 Skill 不会出现在插件列表里。
- Antigravity CLI 1.6.1 支持项目的 `.agents/skills/`。只在本项目使用时直装即可。需要用户级插件时用下方的 `agy plugin install`，两种方式选一种。
- [Claude Code](https://code.claude.com/docs/en/skills) 放到 `.claude/skills/`，[Qoder](https://docs.qoder.com/zh/extensions/skills) 放到 `.qoder/skills/`。这两项按官方文档列出，尚未实机验证。

### Codex 本地插件

使用完整源码或 `write-skills-<版本>-source.zip`。在包含 `.agents/plugins/marketplace.json` 的那层目录执行以下命令。更新仍会用到该目录，保留在创作项目之外。

```sh
codex plugin marketplace add "$PWD"
codex plugin add write-skills@writing-workshop
```

### Antigravity 和通用插件

使用 `write-skills-<版本>-plugin.zip`。插件根是包含 `plugin.json` 的 `write-skills/`，六个入口在 `skills/` 下。随包说明在外层，请先解压。在能看到 `write-skills/` 的目录执行以下命令，校验和安装均指向插件根。

```sh
agy plugin validate "$PWD/write-skills" --strict
agy plugin install "$PWD/write-skills"
agy plugin list --json
```

若使用完整源码，在源码根执行 `agy plugin install ./plugins/write-skills` 即可。其他兼容客户端按各自的安装方式加载同一个插件目录。

## 加装视频

> 请在同一客户端加装 write-video。先核对来源和已有安装。保留我现有的工程，不装其他依赖。

写口播、分镜和试听选音只用核心。`write-video` 负责复验选音、对接项目已授权的正式配音服务，也能独立处理已有音轨。

- 直装取 `write-video-<版本>-skill.zip` 中的 `write-video/`，或源码的 `plugins/write-video/skills/write-video/`，放进同一个 Skill 目录。
- Codex 使用上面的完整源码市场，另执行 `codex plugin add write-video@writing-workshop`。
- Antigravity 取 `write-video-<版本>-plugin.zip`，解压后执行 `agy plugin install "$PWD/write-video"`。使用完整源码时，在源码根执行 `agy plugin install ./plugins/write-video`。

安装后新开会话，确认 `write-video` 的来源。移除视频时不动核心，也不删除工程、音轨或交付文件。

## 检查当前入口

先查看客户端的插件列表、项目和用户级 Skill 目录。安装后在写作项目里新开会话，选择 `write` 或 Codex 插件的 `write-skills:write`。若只能核对磁盘文件，说明还需在新会话确认能否调用。

> 现在用的是哪一份 write？版本是多少？这篇文章属于哪个项目？我的标题规则和画风从哪里读？只读检查，不访问服务配置和密钥。

用客户端列表或实际加载的 `SKILL.md` 确认来源。Codex 可查 `codex plugin list --json`，Antigravity 可查 `agy plugin list --json`。发现同名入口时保留要用的一份，其他副本先停用。无法确认实际来源时，不覆盖安装。

有 Node.js 22+ 时，可让助手使用以下只读命令。先将 `S` 设为已确认的核心 `write/` 目录，`P` 设为创作项目根目录，两者都用绝对路径。

```sh
node "$S/scripts/preferences.mjs" inspect --project-root "$P"
```

核对版本、项目、偏好文件和风格来源，注意 `warnings`。该命令只能检查传入的目录。具体规则要读对应的 `profile.md`。即使助手从父目录打开文章，也应以明确指定的项目为先，否则从稿件向上找授权范围内最近的 `.write/`。跨多个项目时，直接说清要使用哪个文件夹。

## 更新与回退

日常创作不自动联网查版本。说“检查更新”只比较已安装版本和正式版，“升级全部”只更新已安装的单元。候选版不自动降级。

已拿到试听音频但还没选音时，先在原项目用原版完成选音。换版本或搬迁后可离线复验已保存的选择。保留尚未完成的批次，不重复下单。旧版尚未执行的公众号草稿计划需要在新版按原授权范围重新预览、核对目标并生成计划。已有写入结果不明时先核查原回执，不重复提交。

1. **先检查手改。** 新包先放到客户端不会扫描的位置。若曾在旧安装里改过文件，先备份。写作习惯可以移到项目 `.write/profile.md`，自定义风格移到 `.write/styles/`，用 `.write/config.json` 选择。自己改过的程序另行保存。
2. **更新原来的安装方式。** 直装按[套件维护](../plugins/write-skills/skills/write/references/maintenance.md)把旧单元移到扫描范围外备份，整套换入。0.2 或 0.3 只有 `write/` 的旧版升级时，先查五个新增目录有无冲突。Codex 本地市场先备份旧源码目录，把新版完整源码放在原来登记的相同路径，按更新范围分别运行 `codex plugin add write-skills@writing-workshop` 或 `codex plugin add write-video@writing-workshop`。Antigravity 对相应的新版插件根重新运行安装命令。“升级全部”且两者都已安装时，两条命令都执行并分别核对版本。插件缓存交给客户端管理。
3. **切换方式时先停用旧入口。** 在原创作项目开新会话，重复上面的检查，确认版本、规则和风格。不要从旧会话继续付费或上传。同一版本且文件一致时无需重装。
4. **失败时恢复备份。** 直装换回原目录，插件按原来源重新安装已核对的版本。若旧版读不懂新版配置，保留原文件并使用兼容版本，不要清空设置。旧版本可能读取全局账号，回退后先停止服务调用，重新核对账号来源。

<details>
<summary>从旧版多文件账号配置迁移</summary>


只写文章、做贴图或本地预览可以跳过。使用豆包或公众号时，按[账号指南](../plugins/write-skills/skills/write/references/services.md)先保护项目文件，再由账号所有者在本机填写 `.write/.env`。两个服务可以分开启用。

- 豆包原来的 `<组名>_API_KEY` 对应 `DOUBAO_TTS_API_KEY`。
- 公众号的 `account` 和 `appId` 分别对应 `WECHAT_ACCOUNT` 和 `WECHAT_APP_ID`。如果原来的别名超过 16 个字，改用一个短别名。
- 公众号原来的 `<组名>_APP_SECRET` 对应 `WECHAT_APP_SECRET`。

旧的 `services.local.json`、`secrets.env`、`trust.json` 和全局服务配置不会被读取、迁移或删除。旧文件仍须保持私有和 Git 忽略。无需绑定或撤销本地信任。让助手在本机检查所需服务，核对账号后再操作。已有付费或草稿请求先核实回执，不沿用旧授权或重发。

</details>

检查手改、预览将替换哪些目录或恢复原版时，按[直装辅助工具](../plugins/write-skills/skills/write/references/maintenance.md#直装辅助工具)使用可信版本的校验表。插件的缓存和清单由原宿主管理。

## 卸载

直装移走完整六个核心目录或单独的 `write-video/`。Codex 用 `codex plugin remove write-skills@writing-workshop`，不再需要这个本地市场时再用 `codex plugin marketplace remove writing-workshop`。Antigravity 用 `agy plugin uninstall write-skills`。卸载视频插件时分别用 `codex plugin remove write-video@writing-workshop` 或 `agy plugin uninstall write-video`，保留其他单元使用的市场。

卸载保留项目数据。

## 换机

1. 带上作品、草稿和引用的素材。项目 `.write/` 与全局 `~/.config/write-skills/` 中按需迁移 `profile.md`、`config.json` 和引用的 `styles/`。只在自己的设备之间复制私人资料。
2. **单独私密备份 `.write/publishing/` 中的原件和记录。** `auditions/` 每批请整目录保留，里面有原始音频、试听副本、选音记录和请求依据。另存口播原稿、试听规格与最初的 `lockHash`。已录制完整口播时，连同生产规格、`video-approvals/`、`production/` 和 `production-audio/` 一起备份。若指定了输出目录，也要保留那个目录。`plans/` 与 `receipts/` 成对保留，特别是结果尚未确认的请求。不要提交这些资料或发给助手。
3. 在新项目先[保护私有目录](../plugins/write-skills/skills/write/references/services.md)，再按原相对路径恢复。用 [verify 复验已选音色](../plugins/write-skills/skills/write/references/channels/audition.md)，比对 `lockHash`。核实文件齐全后再处理旧设备。`.tmp/write-skills/` 与 `.write/publishing/previews/` 可以重新生成，未决操作的快照留到查清为止。
4. `.write/.env` 和旧账号文件不随项目复制。需要时在新机重新配置。旧计划和回执只供查证，不能用于再次扣费或上传。生产批准和私有混音清单绑定原项目。换机前保存已确认的可用音轨，换机后按已有音轨核实来源和使用权。迁移后先到对应平台核实未决操作，切勿重发。
