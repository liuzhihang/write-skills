# 封面、配图和静态贴图

先读图位前后的原文，核实要画哪些图、每张图能增加什么信息和用户已选画风。用户只要构图时交付草图说明。已有可用原图先核对出处、授权和像素，不擅自替换封面或重画人物。

## 一张图讲清什么

1. 列出画面必须出现的对象和彼此关系。技术示意图先确定对象如何移动、变化或被比较，再决定位置和箭头。装饰不能承担事实含义。
2. 按实际画幅重新构图。横向封面给标题和裁切留余量，文章插图放大关键关系，贴图用 3:4 纵向画面。首图、内页和正文插图分别看一次手机尺寸。
3. 选用[用户画风](../styles.md)，保留文字的原始数字、专名和单位。需要精确中文时，把插画和字分开制作，最后核对实际字形。只使用获准的图片、字体和标志。
4. 有绘图工具时给出画幅、主体、留白、文字清单、相互位置和不要出现的元素。没有适合的工具时可用下方模板，或交付可直接使用的绘图说明并明确尚未成图。不要将模板图称作用户要求的水彩或其他未实现的画风。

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

复杂、需要复现的 1080×1440 多元素图组，可按[空间数据格式](../../assets/schemas/scene-spec.schema.json)记录对象、位置、图层、连线、实际文件和原件散列。用 `node "$S/scripts/visuals/check-scene.mjs" --project-root "$P" --source drafts/scene.json` 核对，不要求普通图组额外写此文件。

## 看图

实际打开输出。在手机宽度下，核对第一眼读到的内容、换行、裁切、对比度和小字。沿箭头重新讲一遍路径。查错别字、数字、图标含义和是否误带真实身份。审阅者先看图后看计划。通过机器检查只说明尺寸或文件合规，无法代替人眼核对。
