# 站点与语雀

一次处理一个已验收版本和一个确定的目标。核对项目发布规则、目标内容目录或文档 ID、已有副本和基线。项目提供单篇适配器时使用该适配器。否则先在本项目临时位置制作候选，再用下述离线工具锁定副本、差异及素材。候选按目标的实际字段和引用习惯准备。现有副本有差异时先展示差异、确定更新范围和冲突处理。完全一致时回报已有结果。

| 渠道 | 候选与预览 | 获准后的核对 |
| --- | --- | --- |
| Astro | 确认集合、slug、Front Matter、Markdown 或 MDX 方言与资源路径。图组保留已验收顺序，按该站实际组件格式生成 | 回读单篇路径、内容、引用和素材。按站点规则验证构建、路由、手机视口和上线网址。候选提交与上线按各自授权和放行条件处理 |
| Hexo | 确认单篇 post 目录、永久链接、正文与素材目录策略、主题及生成后的路径 | 回读目标副本和素材。构建后检查永久链接、摘要、图片和公开页面。已有副本按实际基线处理 |
| 语雀 | 用文档稳定标识和当前知识库确认目标，保存已有正文的只读导出作为基线，核对文档语法、链接和图片 | 仅按授权在实际连接器更新指定文档。重新读回正文、图片与权限范围。若需上传素材，先单独核对上传范围和公开性 |

## 用离线候选锁定材料

适用 Node.js 22 或更新版本。SP 是 write-publish 目录，P 是项目绝对路径。输入 JSON 放在项目的临时目录。其中路径相对项目根。用目标结构准备候选稿，下面的路径和名称为示例。Astro 与 Hexo 的 target 是站点工程内本次单篇的路径（相对 P）。语雀用 yuque、文档 ID 和额外 baseline 字段指向刚导出的本地 Markdown。destination 写清知识库。需新建语雀文档时由项目连接器专门准备目标及授权计划。

```json
{
  "kind": "site",
  "platform": "astro",
  "destination": "主站 · 技术文章",
  "source": "works/article/sample/article.md",
  "version": "作者验收版 v2",
  "acceptance": "交付记录中已确认的正文和图片",
  "candidate": ".tmp/sample-candidate.md",
  "target": "site/content/sample.md",
  "assets": [
    { "source": "works/article/sample/diagram.png", "path": "images/sample/diagram.png" }
  ]
}
```

assets 只列候选稿中实际出现的 Markdown 行内图片。path 可用稿件目录相对路径，如 images/diagram.png 或 ./images/diagram.png。若引用 ../assets/diagram.png，显式给出项目相对的 siteRoot，将解析限制在该站点目录内。若引用 /images/diagram.png，再显式给出站点内、项目相对的 publicDir，例如 `site/public`。站点就在项目根时，使用 `"siteRoot": "."` 和 `"publicDir": "public"`。语雀离线候选的素材仅使用相对文档的本地路径。素材匹配时忽略查询参数和锚点，一次解码普通 URL 编码。保留候选正文字节。

通用工具只识别简单行内图片。Front Matter、引用式图片、HTML、组件属性、动态 MDX 和复杂语法交项目适配器。通用工具拒绝未在简单行内图片中匹配到的素材，不会把这类图片静默打包。图像的解码与裁切、目标元数据和渲染效果由预览及项目检查确认。

```sh
node "$SP/scripts/prepare.mjs" prepare --project-root "$P" --spec "$SPEC"
node "$SP/scripts/prepare.mjs" verify --project-root "$P" --bundle "$BUNDLE" --sha256 "$HASH"
```

命令把材料放进每次独占的 .tmp/write-skills/publish-* 目录，返回 bundle 与 planSha256。Git 项目将 .tmp/ 保持在忽略范围内。保留本次输入 spec、候选及相应基线至复验完成。有修订时用新 spec 生成新包。查看 diff.txt、plan.json 及 files/ 中的候选源码和素材。plan.json 逐项标出新建、一致或不同。语雀本地素材暂存状态为 staged，实际素材地址须由计划和连接器核对。

仅在实际执行获准时，将该包、散列、站点或文档实际基线和准确路径交给现有执行器。先复验，再按执行器要求核对同一目标当前状态。目标变化时暂停。若渲染临时预览、构建、创建候选或上线要调用项目工具，按项目规则在获准阶段执行。保留回读依据，无明确结果时只查实际目标。已核实上线且允许登记后交 write-archive。
