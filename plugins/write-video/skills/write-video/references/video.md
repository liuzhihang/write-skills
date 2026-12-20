# 本地制作与验收

用已获准的原片、图页、口播和时间码。先确认片长、比例、目标播放器、字幕模式和需要的动作。已有工程、分层说明、审批或资产锁按项目规则接续。核实原路径和文件散列，遇到缺件、冲突或旧版还原失败时保留证据，不自动重建历史工程。

## 选用工具

- 单装视频入口可用 Node.js 22+ 和系统已有的 FFmpeg、ffprobe。媒体命令仅在 PATH 中受支持的系统目录查找，包括 `/usr/bin`、`/bin`、`/opt/homebrew/bin`、`/usr/local/bin`。预览器使用本地 PNG、JPEG、WAV、MP3，需要相应解码器，MP4 还用到 libx264、AAC 和 mov_text。缺少能力就给可完成的时间表与待办，不自动安装。
- 需要在播放器中开关字幕时用 MP4 字幕轨。需要另交字幕时导出 SRT。需要固定字幕位置或自定义动画时先复用项目工程，确需新工程再看下文。平台可能丢弃字幕轨，上传前在实际播放器验证。
- 源图应是已审阅的完整状态。每个状态从右侧轻移入位，随后停留。讲到关系时才展示连接及后续对象。分步解释可用依次增加已讲内容的多张状态图。复杂遮罩、语义分层、逐字动画和其他画幅交给项目渲染器，不将整页切换视为已完成分层揭示。

## 编排时间轴

以下示意依次显示两张图。把实际清单保存在获准的项目相对路径。图与录音路径相对项目根，禁止网址和链接。隐藏目录仅允许[生产录音](voice.md#豆包逐段录制)已复验的 `.write/publishing/production-audio/<计划散列>/audio.json` 及同批编号 WAV。工具核对私有权限、原项目、领取记录、生产计划和结果中的文件散列。只复制混音清单、录音和结果到其他项目不能沿用原批次。核实项目允许的落盘位置，预览产物在 `.tmp/write-skills/video/<计划散列>/`，不覆盖旧件。Git 工程先确认 `/.tmp/write-skills/` 已忽略，输出位置未被跟踪。导出中途被强制终止时，先检查已有文件、目录和暂存内容。零字节文件不算交付，核实并获准移走残留后再导出。

```json
{
  "schemaVersion": 1,
  "format": "mp4",
  "audio": "audio/master.wav",
  "pages": [
    { "atMs": 0, "image": "images/start.png" },
    { "atMs": 1800, "image": "images/result.jpg" }
  ],
  "captions": [
    { "startMs": 160, "endMs": 1540, "text": "先打开文件。" },
    { "startMs": 1800, "endMs": 3300, "text": "结果出现在右侧。" }
  ]
}
```

- 音轨经解码、混合为单声道 48 kHz PCM24，保留原件和散列。也可直接传入[有序录音段](voice.md#制作主轨)。按整条 PCM 的样本数算片长，每帧 1600 个样本，末尾不足一帧向上取整。更换音轨后重新核对时间码。音画同用整数毫秒，画面和烧录字幕从不早于指定时刻的第一帧开始，结束点不含在内。SRT 和 MP4 字幕轨保留原始毫秒。时间码来自实际核听、转写或强制对齐后的复核，不能按字数均分。
- 图页从 0 开始，1 至 60 页，每页至少两帧，单图不超过 24 MiB，合计不超过 256 MiB。字幕可省略，每条 1 至 36 个纯文本字符，保持原文、次序和真实停顿。模板内嵌字幕按两行预留空间，长句、英文和标点须用实际字体检查断行和边界。超过两行、侵入画面或读不完时，先按语义重新分条和核听，保留原文，不截断字幕。
- MP4 为 1080×1440、30 fps、H.264，最长 10 分钟。无声时删去 `audio`，用 `endMs` 明确结尾。短循环改用 `"format": "gif"`，无声、无字幕，540×720、10 fps、最长 12 秒。保留相同的页面时间码。检查结果停留和循环首尾，如需精确循环效果先在工程中处理。

## 运行

`V` 是实际启用的 write-video 目录，`P` 是已核实的项目绝对目录。先只读获取计划，对照 `pages`、`takes`、`samples`、字幕和散列。工具参数由助手传递，`PLAN` 取本次确认的 `planHash`，`VIDEO` 取该次渲染返回的 `videoHash`。只执行用户需要的步骤。

```sh
node "$V/scripts/video.mjs" --project-root "$P" --spec video.json --action plan
node "$V/scripts/video.mjs" --project-root "$P" --spec video.json --action captions --plan "$PLAN"
node "$V/scripts/video.mjs" --project-root "$P" --spec video.json --action render --plan "$PLAN"
node "$V/scripts/video.mjs" --project-root "$P" --spec video.json --action qa --plan "$PLAN" --video-hash "$VIDEO"
```

`captions` 只生成 SRT。`render` 直接从已锁定的清单制作预览，不读取另存的 SRT。需要调整时先更新获准的清单并重做计划。输入改变会拒绝沿用旧计划。保留原始计划、返回值和渲染环境版本作为复验证据，存在同名结果时先回读。仅审阅时不渲染、不写报告。

## 新建可编辑工程

仅当用户需要独立工程、项目允许且没有可复用工程时，核对源图、音频副本和目标路径。使用同一 MP4 计划。

```sh
node "$V/scripts/video.mjs" --project-root "$P" --spec video.json --action init --plan "$PLAN"
```

只在空缺的 `video/remotion/` 新建工程，返回逐文件散列。不安装依赖、生成锁文件、启动服务或下载浏览器。已有目录会阻止创建。安装扩展与创建工程互不触发，卸载不删除工程。

- `index.jsx` 包含 Film 合成，`timeline.json` 提供锁定的页序、字幕、帧数和原计划散列，`public/` 放独立媒体副本。模板依时间轴生成各页与字幕，统一改源时间表和组件，逐个拖动图层不作为改稿方式。没有音轨时不生成声音。固定字幕样式需核对字体和换行。共享工程前检查可见文本、素材使用权和忽略规则。
- 项目独立管理依赖、锁文件、字体、浏览器和运行许可。安装依赖或下载工具须另有授权。安装后先核对实际包版本与锁文件，确认没有意外外呼、付费或公开访问。仅在已具备运行条件时，从该工程运行 `npm run studio` 查看效果。核对本地 CLI、输出位置和覆盖风险后，按授权运行 `./node_modules/.bin/remotion render index.jsx Film out/film.mp4`。
- 可编辑工程的输出与 FFmpeg 预览分别验收。工程变动后重新绑定源文件、依赖、媒体和成片散列，重新核对时间轴。预览命令的 `qa` 不能用于证明改编工程已通过。

## 沿用工程换一批素材

由本版模板创建、`index.jsx` 仍与模板一致的工程，可继续用原组件和依赖制作下一批。先用新清单执行 `plan` 并核对新计划散列 `NEXT`。获准后用 `batch` 写入独立目录，保持原始 `timeline.json` 和 `public/` 不变。只需准备素材时到此为止。

```sh
node "$V/scripts/video.mjs" --project-root "$P" --spec next.json --action batch --plan "$NEXT"
```

新批次在 `video/remotion/batches/<新计划散列>/`。模板的 `.gitignore` 已忽略 `batches/`，Git 项目中还会核对实际忽略状态。批次已存在就按原散列回读，模板手改过就先核对接口。预览或渲染时同时指定这一批的时间轴与媒体目录。以下在 `video/remotion/` 执行，仅选择获准的命令，已有成片不覆盖。

```sh
./node_modules/.bin/remotion studio index.jsx --no-open --props="batches/$NEXT/timeline.json" --public-dir="batches/$NEXT/public"
./node_modules/.bin/remotion render index.jsx Film "out/$NEXT.mp4" --props="batches/$NEXT/timeline.json" --public-dir="batches/$NEXT/public" --overwrite=false
```

## 验收

1. 预览命令解码、核对流数、格式、画幅、帧数和时长，MP4 按计划帧率逐帧核对显示时间。有声片还检查首个解码音频帧从零开始，AAC 封装时长与主轨的时差不超过一帧，保留编码末尾补齐的兼容性。GIF 逐帧核对起点和停留时间，缺少流时长时从末帧计算。有字幕时逐条回读字幕轨并比对时间码、文字。再次检查还要匹配原成片散列。此处没有自动判断画面内容、语音正确性或可读性。
2. 查看实际编码结果和各转场前后帧，对照每个讲解节点，检查提前泄漏、错页、闪帧、边缘裁切、停留和结尾。按手机宽度核对每条字幕在出现期间的间距、换行和控件遮挡。循环在目标尺寸看至少两轮。
3. 正常速度完整播放并核听，尤其检查术语、接缝、音量、口型或节奏，用时间码标记问题。区分抽帧检查、模拟尺寸、真机回放和作者验收。自动结果固定标为 `humanReview: pending`。只有作者确认的精确版本才可按授权整理最终交付。
