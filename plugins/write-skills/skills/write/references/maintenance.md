# 安装和升级

只在用户需要管理安装时读取。核心 `write-skills` 含 `write`、`write-article`、`write-photos`、`write-visuals`、`write-archive` 和 `write-publish`，六个一起更换。`write-video` 是独立的可选单元。两者分别安装、升级、停用和卸载，版本可以不同。不顺带安装依赖。

1. **确认现状。** 查宿主实际启用的入口、来源、位置、版本和重复安装。只读本机。多份同名、缺失、手改或来源不明时先列出差异，暂停相关单元。先查未完的操作，远端结果不明只回读，不重放。管理工具不读取稿件或账号。
2. **选版本。** 只在用户要求检查或升级时访问[正式发行页](https://github.com/liuzhihang/write-skills/releases/latest)，核对版本、正式或候选标识、对应 ZIP 和同版 `SHA256SUMS`。校验后在扫描区外解压。只查更新就报告差异，不能自动安装。“全部升级”仅处理已经安装的单元，不从候选自动降级。
3. **按原方式替换。** 插件交给原宿主管理，先保留可恢复的原包。直装按下文校验和整体替换。切换方式先停用旧副本，确认同一入口只有一个来源。新会话复查版本、项目规则和一次只读调用，失败先核对差异并恢复已验证的旧安装，保留最新作品和回执。
4. **卸载。** 只移出目标单元，保留规则、风格、工程、依赖、原稿、定稿、计划和记录。加装或移除视频都不改核心。

## 直装辅助工具

从已校验的包中运行，勿执行来源不明的旧安装脚本。`M` 是解压后 `write/scripts/maintenance` 或 `write-video/scripts/maintenance` 绝对路径。`D` 为目标客户端的 `skills` 目录。`NEW` 为解压后的 `write` 或 `write-video` 目录，`UNIT` 为同名入口。使用实际绝对路径。`NEW_SHA` 和 `OLD_SHA` 必须来自各自可信发行包中的 `manifest.json` 或同版校验表，视频在表中名为 `video-manifest.json`，不能用待核验安装自证。只读核对可运行第一行。

```sh
node "$M/verify.mjs" --skill-root "$D/$UNIT" --manifest-sha256 "$OLD_SHA"
node "$M/manage.mjs" install --skills-dir "$D" --unit "$UNIT" --from "$NEW" --from-sha256 "$NEW_SHA"
node "$M/manage.mjs" upgrade --skills-dir "$D" --unit "$UNIT" --from "$NEW" --from-sha256 "$NEW_SHA" --current-sha256 "$OLD_SHA" --backup-parent "$BACKUPS"
node "$M/manage.mjs" uninstall --skills-dir "$D" --unit "$UNIT" --current-sha256 "$OLD_SHA" --backup-parent "$BACKUPS"
```

以上默认不写。已有对应授权并核对预览后，给相同的管理命令加 `--apply`。`BACKUPS` 须为同一磁盘、所有扫描区以外的已有私有目录。完整同版再次安装要带 `--current-sha256`，结果为 `unchanged`。低版本恢复用 `rollback` 代替 `upgrade`，来源改为已核验的原包或备份，重核当前与目标清单。更换期间退出其他写入，发生中断先核对锁、备份和每个入口再恢复，不能把两套文件混在一起。

无 Node.js 时可在核对清单后手动复制完整单元，已有安装先移出扫描区备份。六个核心目录不可只取一部分。
