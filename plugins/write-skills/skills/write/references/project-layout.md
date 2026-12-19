# 在创作项目里保存什么

对用户已有的笔记，按原路径工作。首次讨论和只读审稿不建目录。以下都是需要落盘时的建议位置，用户已有布局优先。

| 路径 | 放什么 |
| --- | --- |
| `drafts/<类型>/<短名>/` | 原始材料、草稿、制作源、按需维护的 `plan.md` 和审阅意见 |
| `works/<类型>/<短名>/` | 已经作者验收的内容和直接依赖的素材。类型为 `article`、`photos`、`channels` |
| `works/catalog.json` | 只登记已确认作品的标题、类型、主稿和文件散列 |
| `.write/publishing/` | 私有的试听原件、选音记录、预览快照、操作计划和回执，不进 Git |
| `.write/` | 规则、设置、用户风格和私有的服务记录。到[个人规则](user-preferences.md)和[服务说明](services.md)核对是否可同步 |
| `.tmp/write-skills/` | 普通试排保留每篇最近一次成功结果，手动复制的审阅页和正文页按版本配套保存 |

归档前核对作者明确接受的版本、文件和引用。列出要保留的原稿与素材、仅留本地的制作材料和可再生的缓存。原件保留在原处，跨项目复用前核对许可与字节。复制实际文件、保持相对引用，不使用链接。目标已有不同版本时先给差异，不覆盖。尤其不能把脚本、临时网页、凭据或私人经历复制到分享包里。

按需在作品计划记录所用风格组件的来源、版本和散列。自写会继续修改的画风可保留一份当时的文件快照，不复制整份个人偏好。复现时先查原件是否变化，再使用该作品已保留的版本。

交付时分清哪些能参考、哪些实际用留存的制作源重做过、哪些可清理。先查复用方、素材锁、历史回执和备份。可清理只是一份建议，移动或删除另按用户授权办理。

## 登记与核实

先查已有目录的结构和项目指定的登记工具。已有工具时，查漏、更新和校验都交给它，保留原有主键、状态和派生视图。确认定稿和实际交付后只更新有依据的字段。不得用较早的记录覆盖已核实的发布状态。遇到不同格式，即使版本号相同也不要改写或另建目录。

下列命令仅用于新目录，或本工具按主稿路径维护的 `works` 数组。

只有需要登记时才运行。`--source` 是相对于项目的正式作品，`--asset` 可重复。记录仅指向文件，不复制或修改正文。已有登记变更时先看差异，按授权用 `--revision` 传入 `list` 返回的当前版本。`check` 只查文件变动。

```sh
node "$S/scripts/catalog.mjs" list --project-root "$P"
node "$S/scripts/catalog.mjs" record --project-root "$P" --kind article --source works/article/album/article.md --title "相册备份，我现在每月多做一步" --asset works/article/album/cover.png --asset works/article/album/restore.png --accepted
node "$S/scripts/catalog.mjs" check --project-root "$P"
```

贴图先按[素材包](photos/packaging.md)核对图序和配文。口播与试听不自动变成正式视频。内置公众号草稿操作只看 `.write/publishing/receipts/` 的回执，结果不明时[只读复核](publish/article-draft-update.md#结果不明时)。内置作品目录不保存账号、草稿标识或平台状态。登记失败只补登记，不重新上传。发表情况另做[只读查询](publish/publications.md)。
