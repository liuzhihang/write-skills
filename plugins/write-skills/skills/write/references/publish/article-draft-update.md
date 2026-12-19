# 新建或更新一篇公众号草稿

只处理用户指定账号的一篇文章或一组贴图。到草稿回读为止，不能代为正式发表、群发或定时。只查发表请读[发表查询](publications.md)。

## 谁授权了什么

先核对作者已验收的作品、[合格预览](../preview/render-rules.md)和[本次公众号账号](../services.md)。用户须明确本次要把哪个版本放到哪个账号，新建还是更新。更新还要确认已有草稿的唯一标识。标题可能重名，不能单凭标题确定目标。只有预览、定稿、账号检查或历史回执时，不调用写入命令。

例如，作者说“将这版相册贴图和配文放进 main 公众号，新建一篇草稿，上传这三张图后核对顺序”，便可在同一任务完成这次计划和回读。由执行者在当前任务记录授权依据，传递准确的计划散列。不要把散列当作授权，也不要求作者再抄一遍。若作品、目标、上传范围或成本发生变化，先核对变化和授权。

下文使用 Node.js 22 及以上版本。命令里的 `S` 为当前 `SKILL.md` 所在目录，`P` 为项目绝对路径。先核对本次账号别名和 AppID 尾号，`ACCOUNT` 与 `FINGERPRINT` 分别取本次本地检查返回的 `account` 和 `fingerprint`。`M` 取预览命令返回的项目相对路径 `manifest`。只有 `.write/publishing/previews/` 下的合格清单可用。普通试排 HTML 不具备资格。

## 先生成计划

只选对应的一条。新建计划在本地生成。更新先用 `draft/get` 只读核对指定草稿，支持单篇、同载体、索引 0。变量 `TARGET` 是用户核准的草稿标识。先确认目标内容，不能以更新覆盖其他人的修改。

```sh
node "$S/scripts/publish/wechat.mjs" prepare --project-root "$P" --account "$ACCOUNT" --service-fingerprint "$FINGERPRINT" --manifest "$M" --action add
```

```sh
node "$S/scripts/publish/wechat.mjs" prepare --project-root "$P" --account "$ACCOUNT" --service-fingerprint "$FINGERPRINT" --manifest "$M" --action update --target "$TARGET"
```

核对命令返回的计划路径和 `planSha256`。展示账号别名、动作、目标、基线与本次差异、标题、摘要或配文、签名、封面、图序、逐项上传或复用安排、预览和计划散列。只展示作者需要核对的内容，不粘贴原始响应、凭据或签名地址。变更无法确定时先在草稿箱核实。

查看 `warnings`。若图片含元数据，向作者指出对应图片和类型，按[预览说明](../preview/render-rules.md#先看效果)核对公开范围。确认可随原图上传后，执行者才在下面的 `execute` 命令追加 `--metadata-reviewed`。未核实时停在本地，不能默认加此参数。改用脱敏副本须重新预览并生成计划。

- 文章正文的静态图通过 `media/uploadimg` 上传。正文 GIF、独立封面和贴图各页按永久图片上传。默认每次都上传计划列出的图片，更新也会新增素材。确认作者接受这些上传。新建默认关闭评论，更新沿用目标的评论设置，并保留已有来源链接、封面设置和商品信息。来源链接须为空或有效的 HTTP(S) 地址。链接、封面裁切或商品信息格式异常时，先在草稿箱核实，不上传。
- 计划以预览清单、原稿、主题、正文及素材的散列固定内容。升级后可重新核验旧清单。入口文件变化时旧计划不可执行。查过旧回执并确认没有重复写入风险后，再用当前版本生成新计划。

## 执行一次，回读一次

仅在上述授权成立、核对通过后，将 `H` 设为刚才输出的完整 `planSha256`，选择对应的一条。公众号服务会收到图片、草稿内容和必要的目标标识。操作前避免其他人同时编辑该草稿。

```sh
node "$S/scripts/publish/wechat.mjs" execute --project-root "$P" --account "$ACCOUNT" --action add --confirm-plan-sha256 "$H" --authorize-draft
```

```sh
node "$S/scripts/publish/wechat.mjs" execute --project-root "$P" --account "$ACCOUNT" --action update --target "$TARGET" --confirm-plan-sha256 "$H" --authorize-draft
```

执行器在每次上传和提交草稿前都会重新核对账号、计划、原稿、主题与预览素材。更新还会在上传前和提交前分别重查远端基线。计划在首次上传前独占 `.write/publishing/receipts/<散列>.json`，两个进程不能同时领取同一计划。任一步失败即停，已有上传可能留在素材库。远端复查与实际更新之间仍有短暂间隔，不能保证平台上没有并发修改。

只有 `verified` 表示一次 `draft/add` 或 `draft/update` 已获确认，且读回的标题、评论和内容等字段匹配。文章核对署名、摘要、封面标识、正文文字、代码的缩进和换行、图片位置，贴图核对完整配文与有序图片标识。仍需作者在微信里看裁切、排版、动图播放和展示效果。保留私有回执，无需把草稿状态再写到[作品目录](../project-layout.md)。

## 结果不明时

保留计划和回执。遇到未完成、被拒、结果不明或回读不符，禁止删除回执、重放或另建计划尝试绕过。先说明已执行到哪一步，区分素材上传、草稿响应和回读。已有草稿写入尝试时，可只读复核。

```sh
node "$S/scripts/publish/wechat.mjs" check --project-root "$P" --account "$ACCOUNT" --plan-sha256 "$H"
```

新建响应丢失时，先在账号后台确定候选草稿，额外传 `--target "$TARGET"`。没有可靠目标时只能报告未确认。`matched` 仅说明此刻目标内容吻合，无法证明是哪次请求造成的。该命令不会改回执。若项目或 `.write/.env` 已变，旧计划的 `check` 也会停止。保留原回执，到对应公众号后台核查，不要改回配置后重发。

**只恢复已确认上传的正文 GIF。** 限于新建文章时第一项永久 GIF 收到有效素材标识和公开图片地址，随后停止且没有第二次写入尝试。核对同一账号、同一原件和旧计划回执后，在获得继续授权的新建计划中附加 `--recover-gif "$OLD_HASH"`，其值为上次停止的计划散列。执行新计划前重新读取微信图片，逐字节核对散列。返回转码内容、未知上传结果或缺少证据时停止。不要扩大为独立封面恢复或整批素材复用。
