# 封面、配图和静态贴图

先读图位前后的原文，核实要画哪些图、每张图能增加什么信息和用户已选画风。用户只要构图时交付草图说明。已有可用原图先核对出处、授权和像素，不擅自替换封面或重画人物。

## 一张图讲清什么

1. 列出画面必须出现的对象和彼此关系。技术示意图先确定对象如何移动、变化或被比较，再决定位置和箭头。装饰不能承担事实含义。
2. 按实际画幅重新构图。横向封面给标题和裁切留余量，文章插图放大关键关系，贴图用 3:4 纵向画面。首图、内页和正文插图分别看一次手机尺寸。
3. 选用[用户画风](../styles.md)，保留文字的原始数字、专名和单位。整页手绘时让手写文字和插画一起生成，按已确认的文字逐字验收。需要可编辑文字或精确排版时，可分别制作插画与文字再合成。只使用获准的图片、字体和标志。
4. 有绘图工具时给出画幅、主体、留白、文字清单、相互位置和不要出现的元素。没有适合的工具时可用下方模板，或交付可直接使用的绘图说明并明确尚未成图。不要将模板图称作用户要求的水彩或其他未实现的画风。

同组先核对已获认可的代表页或封面，沿用实际成图。需要看样时先交一页，在目标宽度确认笔迹、信息密度和阅读顺序后再做其余页。作者明确要求直接制作全组时按其要求执行。局部修订只改指定页面，复查相邻页的衔接。

制作资料随作品留存。模型出图保存实际提示词、参考图、原始返回图和调用记录。代码出图保存实际导出的合成源、字体说明、素材和数据。完整手绘页可作为一个带散列的栅格记录，空间信息按真实图层填写。

## 不依赖生图服务的简图

可将一页写成项目内的 `drafts/card.json`。模板只适合简短的笔记页和说明图。支持 `album`、`folder`、`check` 三种原创图形，`page` 为 1080×1440，`inline` 为 1200×675，`cover` 为 1200×510。标题一至两行，每行最多九字。横图一条说明，竖图一至三条，每条最多十七字。横图的眉题和说明超过十二字会分成两行，生成后检查断句。文字太多时先精简或分图，不缩小到看不清。

```json
{
  "format": "page",
  "motif": "folder",
  "kicker": "相册备份 02 / 03",
  "title": ["先挑一张", "记得住的照片"],
  "lines": ["从备份中选一张旧照片", "恢复到新的文件夹", "别覆盖原来的相册"]
}
```

```sh
node "$S/scripts/visuals/draw.mjs" --project-root "$P" --source drafts/card.json --output drafts/page.svg
node "$S/scripts/visuals/draw.mjs" --project-root "$P" --source drafts/card.json --output drafts/photos/album/02.png
```

SVG 只需 Node.js。PNG 在 macOS 优先用 `/usr/bin/sips`，也支持 `/Applications/Google Chrome.app`。Linux 查找 `/usr/bin/` 下的 `chromium`、`google-chrome`、`chromium-browser`。需要本机有中文字体。工具不可用时将输出名改成 `.svg` 再执行，转换成发布格式后核对文字和尺寸。模板不覆盖已有文件。

复杂、需要复现的 1080×1440 多元素图组，可按[空间数据格式](../../assets/schemas/scene-spec.schema.json)记录对象、位置、图层、连线、实际文件和原件散列。普通图组可省略此文件。

将记录保存在 `<作品>/source/scene-spec.json` 时，`assetsLock.file`、`cards[].file` 和 `elements[].asset.file` 都相对于作品目录。保留记录里的原始 `producer`。例如 `node "$S/scripts/visuals/check-scene.mjs" --project-root "$P" --source drafts/gallery/source/scene-spec.json` 会从 `drafts/gallery/` 核对文件，整份作品移到 `works/gallery/` 后只需更新 `--source`。直接使用 `--source source/scene-spec.json` 时，作品目录就是 `--project-root`。其他位置或文件名的记录沿用 `--project-root` 解析文件引用。

如果现有 `<作品>/source/scene-spec.json` 使用项目根路径，升级时将三类引用改成作品内的相对路径，核对散列后再移动作品。仍需引用项目其他目录的旧记录，可改用 `source/scene.json` 保留项目根路径规则。

## 看图

实际打开输出。在手机宽度下，核对第一眼读到的内容、换行、裁切、对比度和小字。沿箭头重新讲一遍路径。查错别字、数字、图标含义和是否误带真实身份。审阅者先看图后看计划。通过机器检查只说明尺寸或文件合规，无法代替人眼核对。
