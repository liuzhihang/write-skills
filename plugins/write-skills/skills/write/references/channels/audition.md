# 试听与选音

已有整条配音要用于制作时，直接交给制作方核对。已有选音记录跳到第 4 步复验。新试听先确认片段和音色来源，按用途选择流程。

- **普通试听**可以只试一个声音，本人选定并确认使用权即可，无需评分。只问要给什么时，用几句话说明需要试读原文和音色 ID，估价时再补单价。提醒密钥只在本机填、付费前会确认。用户问怎么配置时再给操作步骤。
- **准备正式配音**时，在试听规格加 `"purpose": "production"`。用已确认的完整纯口播作 `script`，选其中一整段，原文和读法都去掉首尾空白。用同一段比较 2–4 位候选，预计 20–30 秒，每份实测 19.5–30.5 秒。本人用手机外放和耳机分别评分，首次 `select` 就带 `--review`。普通选音锁不能补评分，缺证据时保留原批次，不自动重新付费。

## 1. 同一段话试听

从已确认的口播中截一段能听清关键术语和停顿的话，建议 20–30 秒，普通试听也可以更短。工具最多支持四个候选，估读和实际音频均须在 40 秒以内。`displayText` 必须是口播原文的连续片段。`ttsText` 是实际要读的文字，所有候选共用，发音有改动时单独让作者核对。试听工具会拒绝疑似敏感赋值和网址。先在本地核对实际文字，不把密钥或私有链接放进试读内容。

以下是普通试听的 `drafts/audition.json` 示例。`script` 使用项目相对路径，支持 Markdown 或纯文本，示例文件须包含这段原文。占位音色须换成用户核实过的音色 ID。单价字段单位为分每万字符，示例数字只演示格式。

```json
{
  "schemaVersion": 1,
  "id": "sample-1",
  "mode": "doubao",
  "script": "drafts/script.md",
  "displayText": "你上次打开备份是什么时候？把照片存进硬盘以后，我一直觉得很安全。最近换了电脑，才发现自己连恢复按钮在哪儿都不知道。现在每个月，我会从备份里挑一张照片，试着把它找回来。",
  "ttsText": "你上次打开备份是什么时候？把照片存进硬盘以后，我一直觉得很安全。最近换了电脑，才发现自己连恢复按钮在哪儿都不知道。现在每个月，我会从备份里挑一张照片，试着把它找回来。",
  "seconds": 23,
  "candidates": ["VOICE_A"],
  "fenPerTenThousand": 300
}
```

豆包可在同一份规格加 `"speechRate": -6`。按本次要求和项目偏好填写，[接口允许](https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-text-to-speech-http?lang=zh) -50 到 100 的整数，省略用 0。估算返回实际的 `service.params.speech_rate`。变更语速须重新核对文本和计划，正式配音沿用入选录音的参数。

**已有试听片段可直接导入。** 将 `mode` 改成 `import`，去掉 `fenPerTenThousand` 和 `speechRate`，把 `candidates` 换成下列数组。每份文件须是同文录制的 MP3 或 WAV，单个不超过 16 MiB。记录真实来源、模型、音色、非敏感参数和项目内文件名。人声录制可用 `human`、`recording` 和匿名编号。先由本人核实同文和使用权，程序不识别语音内容。

```json
[
  {"provider":"human","model":"recording","speaker":"take-a","settings":"48 kHz mono","file":"drafts/a.wav"},
  {"provider":"human","model":"recording","speaker":"take-b","settings":"48 kHz mono","file":"drafts/b.wav"}
]
```

## 2. 估算与确认

命令使用 Node.js 22+。导入、获取、选音和复验都需要 Git 检查目录归属，即使项目没有 Git 仓库。工作树内的 `.write/publishing/` 须已忽略且未跟踪。导入、获取及正式比选的选音和复验还需要 ffmpeg 与 ffprobe。

`$S` 是同套核心 `write/` 目录，`$P` 为已核实的项目绝对路径。估算不创建文件、不读账号、不联网。核对 `textHash` 所对应的原稿、展示文本和实际发音文本。

```sh
AUDITION="$S/scripts/channels/audition.mjs"
SPEC=drafts/audition.json
node "$AUDITION" --project-root "$P" --action estimate --spec "$SPEC"
```

确认文本后，豆包模式按[服务说明](../services.md)核实项目与计费账号，生成计划时脚本会在本机读取 `.write/.env`。导入不需要账号。将已核对的 `textHash` 作为 `$TEXT_HASH` 传入，生成只读计划。

```sh
node "$AUDITION" --project-root "$P" --action plan --spec "$SPEC" --text-hash "$TEXT_HASH"
```

豆包使用 [V3 单向流式 HTTP](https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-text-to-speech-http?lang=zh) 和 `seed-tts-2.0`，每个音色发一次请求。付费前重新核对该账号适用的[计费说明](https://docs.volcengine.com/docs/doubao-voice/billing-instructions?lang=zh)、音色和模型可用性。按 UTF-16 长度保守计数，每次估价向上取整到分后累加。用户看到的计划需包含外发文本、服务指纹、模型、参数、音色、次数、估算费用、计划散列和拟用金额上限。

## 3. 只执行已授权的分支

把本次 `planHash` 传为 `$PLAN`。两种模式都在 `.write/publishing/auditions/<planHash>/` 独占新建 `claim.json`，领取后不重复执行。导入只处理本地文件。

```sh
node "$AUDITION" --project-root "$P" --action import --spec "$SPEC" --text-hash "$TEXT_HASH" --plan "$PLAN"
```

**豆包会外发文本并可能扣费。** 只有用户明确同意本计划、次数和上限后，才传入获准的 `$CALLS` 与 `$BUDGET_FEN`。程序拒绝次数不符、估价超过上限或计划发生变化的请求。此上限用于本地放行，无法替代服务端扣费限制。若用户要求账单绝不超额，先核实服务端有相应硬限制，否则停在估算。

```sh
node "$AUDITION" --project-root "$P" --action acquire --spec "$SPEC" --text-hash "$TEXT_HASH" --plan "$PLAN" --calls "$CALLS" --budget-fen "$BUDGET_FEN" --authorize-payment
```

计划固定项目、入口版本、原稿、候选、文本及参数。每次请求前重新核对项目和服务指纹。断流、用量高于估算、音频不合格或结果不明即停止后续请求。核查原始音频、请求编号及账单，不重试、不补发、不换服务，不删除领取记录。新一批需要独立的 `id`、计划与授权。不得改编号绕过失败记录。

## 4. 本人选音与离线复验

试听返回的 `blind/` 匿名 WAV。脚本检查单音轨、完整解码、时长、重复和近静音，并保存原始录音与统一格式的试听副本。即使只有一个候选，也请本人确认发音、停顿、听感和使用权，再传入选定的编号。

完整领取后，`select` 在原项目、原入口核对原稿、试听规格、批次记录和音频。补填公众号配置、轮换或移除豆包密钥不影响本地选音。选音不读 `.write/.env`，不联网，不再扣费。导入批次仍需原始音频文件。

`select` 只写一次 `voice.lock.json`。以下两种选音命令只执行一种，保留返回的 `lockHash`。已有锁只做复验，不覆盖、不重选。

### 双设备评分选音

先核对每个候选的实测时长。本人在手机外放（`phone-speaker`）和耳机（`headphones`）各评一行。五项分数按清晰度、亲和力、语调起伏、中英切换、停顿依次填写，范围 1–5。获选者的每项须至少 4 分，无关键术语错误和负面标记。已有双设备记录按同一标准复验。

```json
{
  "resultsHash": "<本次结果散列>",
  "rows": [
    {"label":"A","device":"phone-speaker","scores":[5,4,5,4,5],"criticalTermErrors":0,"negativeFlags":[]},
    {"label":"A","device":"headphones","scores":[4,4,5,5,4],"criticalTermErrors":0,"negativeFlags":[]}
  ]
}
```

示例仅说明字段。按实际听感为每个候选填完两行，保存为 `drafts/review.json`。正式比选可用下面的命令只读检查全部原始录音、匿名副本、实测时长和评分。它不选音，也不确认使用权。

```sh
node "$AUDITION" --project-root "$P" --action check-selection --spec "$SPEC" --plan "$PLAN" --winner "$WINNER" --review drafts/review.json
```

本人选定并确认使用权后执行以下命令。`select` 会自行复查，普通使用无需额外执行上一步。

```sh
node "$AUDITION" --project-root "$P" --action select --spec "$SPEC" --plan "$PLAN" --winner "$WINNER" --rights-confirmed --review drafts/review.json
```

### 普通选音

仅在无需评分时执行。

```sh
node "$AUDITION" --project-root "$P" --action select --spec "$SPEC" --plan "$PLAN" --winner "$WINNER" --rights-confirmed
```

### 离线复验

项目搬迁或 Skill 入口更新后，带上原稿、试听规格及完整的 `.write/publishing/auditions/<planHash>/` 即可用原计划散列执行 `verify`。复验只读，离线核对原稿、选音锁、领取记录和音频，不需要旧凭据。旧记录不能用于重放请求或授权付费。

```sh
node "$AUDITION" --project-root "$P" --action verify --spec "$SPEC" --plan "$PLAN"
```

## 5. 交给制作方复核

将首次评分选音保存的 `lockHash` 作为 `$LOCK`，用原规格和同一批次只读交接。`--reviewed-lock` 会用 ffmpeg 和 ffprobe 重新核对全部原件、匿名副本和时长。旧规格也须满足正式比选的候选数、实测时长和评分要求。单人或短片段的旧记录可按第 4 步复验，不能交接正式配音。

```sh
node "$AUDITION" --project-root "$P" --action verify --spec "$SPEC" --plan "$PLAN" --reviewed-lock "$LOCK"
```

此命令复验双设备评分锁，返回对应的原稿散列、原文与读法、候选来源、原音和匿名录音散列、逐项评分与选中编号。普通选音无法证明双设备评分。缺证据时保留原批次，不重新下单，不补造评分。重新导入会生成新记录，无法证明原付费请求的来源。制作方另行核对生产使用权、作者批准和全片调用授权。不要将试听锁直接当成生产锁。
