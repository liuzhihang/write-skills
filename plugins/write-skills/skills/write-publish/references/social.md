# 社媒发布单

明确一个已验收版本、平台、目标账号和任务终点。先查看项目对应平台的实际规则和执行器，核对素材顺序、封面、完整标题与配文、标签、可见范围、声明及排期。只有配文改写时，回文章或贴图入口给可粘贴的文案。需要补图、重剪或调整配音时回对应制作入口。

| 平台 | 核对事项 |
| --- | --- |
| 小红书 | 确认图文或视频入口、封面顺序或封面图、标签和实际素材兼容性。若载体不支持某种动图，交作者确认的静态副本再绑定新发布单 |
| 抖音 | 确认图文或视频入口、封面裁切、标题与描述、话题、发布声明、支持的可见范围和拟安排时间 |
| 微信视频号 | 确认成片、封面、简介与短标题，核对当前后台或手机端能力。仅相册交接时按授权导入指定成片及封面，核对导入结果 |

## 准备和验证发布单

项目已有发布单工具时沿用。通用离线工具依赖 Node.js 22 或更新版本，以逐平台 JSON 准备文案和素材清单。SP 是 write-publish 目录，P 是项目绝对路径。文件路径相对项目根。以下是小红书图文样例。

```json
{
  "kind": "social",
  "platform": "xiaohongshu",
  "account": "作者已确认的账号别名",
  "operation": "prepare",
  "source": "works/photos/sample/post.md",
  "version": "作者验收版 v2",
  "acceptance": "交付记录中已确认的图组和配文",
  "format": "photos",
  "title": "选定的标题",
  "body": "完整的可粘贴配文",
  "tags": ["读书笔记"],
  "assets": ["works/photos/sample/01.png", "works/photos/sample/02.png"],
  "cover": { "kind": "asset", "index": 1 }
}
```

platform 可选 xiaohongshu、douyin、wechat-channels。format 可选 photos、video。video 的 assets 只填一个成片。视频号在此流程只支持 video。照片顺序清单内每个文件内容须唯一。封面可给 photos 的一基下标 asset、独立 image 的 path、或 video 的 frame 和 seconds。短标题用 shortTitle，可见范围用 visibility，声明文本列表用 declarations。定时时填写明确时区偏移的 scheduledAt，例如 2030-02-12T19:00:00+08:00，再核对平台换算的实际时间。operation 表示拟到达的阶段，可填 prepare、preview、draft、schedule、publish，实际权限以用户授权和平台能力为准。

```sh
node "$SP/scripts/prepare.mjs" prepare --project-root "$P" --spec "$SPEC"
node "$SP/scripts/prepare.mjs" verify --project-root "$P" --bundle "$BUNDLE" --sha256 "$HASH"
```

查看生成的 release-sheet.txt 与 plan.json，确认逐项内容和实际素材。需要操作时记录相同散列并在执行前复验。脚本检查项目路径、顺序、封面引用和字节。实际码率、时长、取帧位置、画幅、格式及平台接收情况在预览或执行器中核对。发布单只列项目相对路径，执行时在当前项目内定位对应文件。Git 项目将 .tmp/ 保持在忽略范围内。保留本次输入 spec 和原始文件供复验。有修订时生成新包。

## 执行与登记

- 只做发布单或本地预览时到该结果为止。获准操作后核对实际账号、管理页是否存在同一作品、当前页面字段及预览和发布单的一致性。
- 按获准终点执行填入预览、保存草稿、定时或直接发表。预览涉及上传时先核对已获上传授权。定时提交前按实际平台时钟复核目标日期、时区、作品及可见范围，确认排期仍在未来且符合平台可选时段。离线复验只校验绑定的时间值，历史包也可检查。登录、验证码或安全确认由作者按平台正常流程处理。
- 回读管理页，核对标题、封面、时间、载体和发布状态。作者确认时记录确认渠道。草稿、已排期、审核中、审核未通过和已发表分别记录，到发布时间且实际发表才记已发。结果不明先只读核实同一目标，保留已有回执。已核实发表且允许登记后交 write-archive。
