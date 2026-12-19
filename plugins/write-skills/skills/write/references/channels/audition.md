# 试听与选音

已有选音记录可直接跳到第 4 步复验。开始新试听时，先确认口播片段和音色来源。

## 1. 同一段话试听

从已确认的口播中截一段能听清关键术语和停顿的话，建议 20–30 秒，也可以更短。估读和实际音频均须在 40 秒以内。可以只试一个音色，最多四个。`displayText` 必须是口播原文的连续片段。`ttsText` 是实际要读的文字，所有候选共用，发音有改动时单独让作者核对。试听工具会拒绝疑似敏感赋值和网址。先在本地核对实际文字，不把密钥或私有链接放进试读内容。

以下是项目内 `drafts/audition.json` 结构示例。`script` 使用项目相对路径，支持 Markdown 或纯文本，示例文件须包含这段原文。占位音色须换成用户核实过的音色 ID。单价字段单位为分每万字符，示例数字只演示格式。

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

**已有音频可直接导入。** 将 `mode` 改成 `import`，去掉 `fenPerTenThousand`，把 `candidates` 换成下列数组。每份文件须是同文录制的 MP3 或 WAV，单个不超过 16 MiB。记录真实来源、模型、音色、非敏感参数和项目内文件名。人声录制可用 `human`、`recording` 和匿名编号。先由本人核实同文和使用权，程序不识别语音内容。

```json
[
  {"provider":"human","model":"recording","speaker":"take-a","settings":"48 kHz mono","file":"drafts/a.wav"},
  {"provider":"human","model":"recording","speaker":"take-b","settings":"48 kHz mono","file":"drafts/b.wav"}
]
```

## 2. 估算与确认

`$S` 是实际加载的 `SKILL.md` 所在目录，`$P` 为已核实的项目绝对路径。以下命令使用 Node.js 22 或更新版本。估算不创建文件、不读账号、不联网。核对 `textHash` 所对应的原稿、展示文本和实际发音文本。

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

把本次 `planHash` 传为 `$PLAN`。两种模式都先检查 ffmpeg、ffprobe，然后在 `.write/publishing/auditions/<planHash>/` 独占新建 `claim.json`。若项目受 Git 管理，先确认该目录已忽略。领取后不重复执行。导入只处理本地文件。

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

```sh
node "$AUDITION" --project-root "$P" --action select --spec "$SPEC" --plan "$PLAN" --winner "$WINNER" --rights-confirmed
node "$AUDITION" --project-root "$P" --action verify --spec "$SPEC" --plan "$PLAN"
```

`select` 写入一次 `voice.lock.json`。保留返回的 `lockHash` 供比对。项目搬迁或 Skill 入口更新后，带上原稿、试听规格及完整的 `.write/publishing/auditions/<planHash>/` 即可用原计划散列执行 `verify`。复验只读，离线核对原稿、选音锁、领取记录和音频，不需要旧凭据。旧记录不能用于重新选音、重放请求或授权付费。

### 可选的双设备评分

需要正式评审时，在 `select` 命令追加 `--review drafts/review.json`。每个候选由本人在手机外放（`phone-speaker`）和耳机（`headphones`）各评一行。五项分数按清晰度、亲和力、语调起伏、中英切换、停顿依次填写，范围 1–5。获选者的每项须至少 4 分，无关键术语错误和负面标记。已有双设备记录按同一标准复验。

```json
{
  "resultsHash": "<本次结果散列>",
  "rows": [
    {"label":"A","device":"phone-speaker","scores":[5,4,5,4,5],"criticalTermErrors":0,"negativeFlags":[]},
    {"label":"A","device":"headphones","scores":[4,4,5,5,4],"criticalTermErrors":0,"negativeFlags":[]}
  ]
}
```

示例仅说明字段。请按实际听感填写，并为其余候选补齐记录。
