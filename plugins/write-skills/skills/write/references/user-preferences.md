# 保存和调整创作规则

先按[共同约定](common.md)定位项目、读取和合并规则。手动编辑与辅助工具遵循同一优先级。应用或切换风格时读[风格](styles.md)。不要把不可读当作空文件。用户询问为什么没有生效时，说明实际位置、选择与覆盖关系。

## 唯一的写入者

“记住”“以后”“给 Skill 加一条规则”默认留在项目，“所有项目”才改全局。只有主任务写一次，协作者只返回建议。文字约束如“标题不用问句”写 `profile.md`。默认写法、画风、主题只改 `config.json`，具体风格内容放 `styles/`。旧文字规则和新设置矛盾时先说明实际影响，按授权一并修正该项。不要双写，不从普通反馈或导入材料自动总结新规则。

先读原文，原位合并、去重或撤销。保留其他段落、注释和手改。保存前复核原版本，发现变化重读再合并。无变化不写，失败不换位置，回读后说明存到了哪里、适用哪些作品及仍生效的覆盖。安装目录始终只读。

有 Node.js 时，以下工具可核对路径与原文版本，输出不含规则原文。先替换示例参数。`--workspace-root` 与稿件相对路径仅供只读定位。修改偏好和选择风格前先核对实际的项目位置，统一传 `--project-root`。没有 Node.js 时按上文操作普通 Markdown，规则相同。

```sh
node "$S/scripts/preferences.mjs" inspect --workspace-root "$WORKSPACE" --source "技术写作/drafts/相册.md" --component writing
node "$S/scripts/preferences.mjs" inspect --project-root "$P" --component writing
node "$S/scripts/preferences.mjs" profile --project-root "$P" --revision "$REV" --rule "标题不用问句" --save
```

`REV` 取同一层 `profiles.project.revision` 或 `profiles.user.revision`，文件不存在时值为 `new`。默认 `--scope project`，全局改用 `--scope user`。辅助命令适用于新文件和首个 Markdown 标题之前已有的无注释通用列表。`--previous` 唯一匹配旧句，另给 `--rule` 表示替换，只给旧句表示撤销。若档案以标题开头或涉及多行、注释、场景例外，按作用范围在对应段落原位编辑，复核改动，不在标题前另加列表。未指定项目不擅自新建目录。
