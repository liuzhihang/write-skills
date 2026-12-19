# 这篇文章有没有发表

只问发表状态时，用一两句回答结论和查证依据。无法核实时，说清缺少什么证据即可，不附配置教程或查询命令。

按[账号说明](../services.md)在本地检查公众号。先核对本次授权的项目、账号别名、AppID 尾号及要查的标题。`ACCOUNT` 和 `FINGERPRINT` 分别取本次检查返回的 `account` 和 `fingerprint`。使用 Node.js 22 及以上版本。`S` 指向当前 `SKILL.md` 所在目录，`P` 是项目绝对路径。

```sh
node "$S/scripts/publish/wechat.mjs" list --project-root "$P" --account "$ACCOUNT" --service-fingerprint "$FINGERPRINT" --title "$TITLE" --offset 0 --count 20
```

上面的命令只读一页 `freepublish/batchget`，不请求文章正文，不写计划、草稿和作品目录。每页按发表记录组计数，`--count` 范围为 1–20。去掉 `--title` 可列出本页所有标题。

1. 核对返回的账号和查询范围。`articles` 只列本页标题完全匹配的条目，一次发表可能含多篇。标题相同的作品需要另核身份。
2. `deleted` 为 true 表示该记录已删除，null 表示没有返回删除状态。`updatedAt` 是更新时间，不能据此推断实际发表日期。
3. `offset + size` 小于 `total` 时，按授权继续查下一页，用前两者之和作为新偏移。若提前返回空页、查询中途失败或记录总数变化，说明覆盖范围和不确定性。

## 查指定发表日期

只查一天时改用下列命令。`DATE` 是有效日历日期，格式为 `YYYY-MM-DD`。可去掉 `--title`，不能与 `--offset` 或 `--count` 同用。

```sh
node "$S/scripts/publish/wechat.mjs" list --project-root "$P" --account "$ACCOUNT" --service-fingerprint "$FINGERPRINT" --date "$DATE" --title "$TITLE"
```

命令只读 `datacube/getarticletotaldetail` 单日发表统计，`publishedOn` 取同日的 `ref_date`。核对账号和日期，并说明 `delayed` 是否为真。统计延迟、当天数据未收齐、账号权限不足或日期不在服务支持范围时，不能认定没有发表。不要用列表的更新时间推断发表日。

回答时说清在该账号的哪些记录里找到或未找到。仅有草稿回执、目录状态，或只查第一页未命中，都不足以认定是否发表。不要因为未找到而自动创建草稿。
