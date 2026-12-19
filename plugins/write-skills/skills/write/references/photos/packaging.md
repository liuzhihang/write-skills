# 核验并打包 3:4 贴图

先用手机显示宽度逐张检查实际成图。核对封面承诺、结论、来源、授权、图中文字、署名和页序。动图还要看首帧、节奏、完整一圈和循环衔接。打包器只检查文件、配文格式、图序、尺寸与解码结果，内容验收由作者完成。

## 准备一份独立目录

把 `post.md` 和准备交付的图片放在同一目录。文件名从 `01.png`、`02.jpg`、`03.gif` 连续编号，也可以写成 `01-cover.png`、`P02-example.jpg`。第一张是封面。未编号文件不会加入素材包。把 SVG 源图、旧图和备选图移到单独的 `source/` 等目录，避免 `01.svg` 与 `01.png` 重号。

配文示例

```md
# 相册备份后，试着找回一张照片

我挑了一张记得拍摄日期的照片，恢复到空文件夹里，再打开看它的分辨率和拍摄时间。这样就能知道，换电脑时自己能不能把原图找回来。

#家庭相册 #备份
```

首行用一级标题，最多 32 字。其余用纯文本，末行另列 1–3 个不重复的主题标签，用空格分隔。手动核对标签和配文都与图组有关。

## 先检查，再导出

需要 Node.js 22 及以上版本和本地 ffmpeg。`S` 为当前 `SKILL.md` 所在目录，`P` 为项目绝对路径。省略 `--output` 时只读核验。

```sh
node "$S/scripts/photos/package.mjs" --project-root "$P" --source drafts/photos/demo/post.md
```

- 1–20 张同尺寸的 PNG、JPEG 或多帧 GIF，宽高精确为 3:4。每张小于 10 MiB。GIF 最多 300 帧，画布宽 × 高 × 帧数不超过 250,000,000。这些是本地检查预算。
- ffmpeg 从内存中的原图字节逐帧解码，核对帧数和尺寸。缺少解码工具时可以继续看[普通预览](../preview/render-rules.md)，说明解码未完成。不要自动安装工具。
- 已有 `image-order.json` 时会比对配文、图序、尺寸、帧数和散列。发现变化先核对改动，保留原包。需要修订时用新的候选目录。
- 图片会原样复制。若返回 `warnings`，分享前按[预览说明](../preview/render-rules.md#先看效果)检查对应图片的元数据，必要时先用已获同意的发布副本重新核验。

通过检查、作者已验收且需要保存定稿时，再指定不存在的项目内目录。

```sh
node "$S/scripts/photos/package.mjs" --project-root "$P" --source drafts/photos/demo/post.md \
  --output works/photos/demo
node "$S/scripts/photos/package.mjs" --project-root "$P" --source works/photos/demo/post.md
```

导出只复制 `post.md` 与编号原图，逐个回读，最后写 `image-order.json`。不覆盖已有目录，不压缩或重绘素材。写入中断时保留现场核对，缺清单的导出目录不能作为已完成的素材包。制作记录和来源说明另保存在作品资料中。打包不会触发上传、草稿或发表。
