# 选音与配音

## 先认清已有音轨

- 只有整条录音也可以制作。核实原稿、录音来源、允许用途、定稿字节和使用范围。直接按最终音轨对齐，改字幕或画面不用重新试听、录制或请求服务。
- 已有项目专用的配音锁或录音工程时，沿用项目指定的校验器，复核原批次、候选、授权、模型和运行环境。旧批次仍由原工具负责。已有请求结果不明时只核查原记录。
- 尚未选音时，先把项目条件交给已启用的 write，缺少该入口就列出所需候选和核听材料。需要正式比较时，用锁定原稿中的相同展示文字和实际发音文本，准备 2 至 4 份约 20 至 30 秒录音。每位候选都在手机扬声器和耳机上盲听。清晰度、亲和感、语调起伏、中英文切换、停顿意图各给 1 至 5 分，保留术语错误数和负面标记。入选者每项至少 4 分，无关键术语错误、无负面标记。只做试听或仅认可本地样片不能推导生产权利。

## 复验已有选音

接收原交接中的 `writeSelection`，保留项目相对的 `spec`、原计划 `planHash`、首次选音的 `lockHash`。从相同项目取得授权范围内的原始口播和整批录音，禁止重新提交、补造评分、修改旧锁或凭记忆替换证据。只在受信任的本地环境运行下面的离线命令。视频入口只用复验动作，不运行随包校验依赖中的申请、导入或选择命令。

```sh
node "$V/scripts/selection.mjs" --project-root "$P" --spec "$SPEC" --plan "$PLAN" --reviewed-lock "$LOCK"
```

`V` 是实际启用的 write-video 目录，`P` 是已核实的项目绝对目录，后三项取自原交接。脚本按原稿、录音、盲听副本、评分与选音锁核验，逐个解码比对规范化音频和实测时长，容差范围 19.5 至 30.5 秒。缺件、单人、时长越界、未评分或任一绑定变化时保留原选择，停止依赖它的生产配音。新录音的其他工作可继续准备。

核对返回的 `origin` 与本次要使用的提供方、模型、声音、设置及原始来源。将 `selection.scriptHash` 与本次已批准的完整口播核对。选音结果初始为 `production: pending`。项目有生产资格契约时须交原工具复验，不能用通用记录取代。普通项目可在作者明确确认来源、使用权和生产人声后保留以下本地 JSON 记录。

```json
{
  "schemaVersion": 1,
  "scope": "production",
  "selection": {},
  "provenanceChecked": true,
  "productionRightsConfirmed": true,
  "voiceApproved": true
}
```

`selection` 原样取自复验输出，空对象无效。其中 `projectHash` 绑定当前项目的实际根目录。迁移后可离线复验原始试听证据，在新项目重新核实生产批准，不能修改旧记录或照样例代填。

建议将记录保留在 `.write/publishing/video-approvals/` 中，使用本人所有、权限为 0600 的独立普通文件。Git 项目须忽略该文件，不跟踪记录。复验命令追加 `--approval .write/publishing/video-approvals/生产资格.json --approval-hash "$APPROVAL"`，传入本次批准时保存的文件散列。匹配时返回 `verified-record`，只说明记录绑定一致，权属和作者确认仍需实际证据。结果中的 `providerCallAuthorized` 始终为 false。

## 取得生产录音

优先沿用同一批准范围内的有效录音。部分修订先列出保留和重录段，逐一核实原文、实际发音、参数、来源与散列。保留段也要核实权利与旧请求的对应关系。未授权更改的句子保持原样。

1. 锁定每段的展示原文、实际发音文本、读音释义、准确 UTF-8 散列、画面和混音顺序。由作者确认读音变化。可采用已授权的真人录音、明确导出的音频或项目已审核的生产配音工具。
2. 需要外部服务时，先核实目标服务、声音、模型、设置、数据范围、每段实际请求文本散列、最大请求次数及预算，取得相应授权。沿用已指定的项目工具。普通项目若符合下节条件，可以用随包工具申请豆包生产录音。没有可用工具时交付待录清单。
3. 保留原始录音、来源及已核实的授权记录。服务返回不清、参数变化、扣费不明或缺段时停止相关步骤，不自动重试、换供应方或重新下单。回放每一段，核实无误再制作主轨。

### 豆包逐段录制

适用于尚未录制的完整纯口播。新试听用 `"purpose": "production"`，让 `script` 指向已批准的完整稿。试读其中一整段，实测 19.5 至 30.5 秒。生产逐段覆盖同一份完整稿，其中一段的 `displayText` 和 `ttsText` 必须与比选时完全一致。旧批次仍可按原记录离线复验，使用旧选音新录制也要核对这段原文和读法。

原试听须由核心入口通过豆包 API 取得，已完成双设备评分、选音和上面的生产资格复验。人工录制、本地导入、部分重录和已有项目专用批次沿用原流程。调用前核实[豆包接口](https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-text-to-speech-http?lang=zh)、所选声音、[当前价格](https://docs.volcengine.com/docs/doubao-voice/billing-instructions?lang=zh)、计费账号和使用权。全片沿用获选的 `speaker` 和 `origin.settings.speech_rate`，模型为 `seed-tts-2.0`，输出 48 kHz MP3，音量调整为 0。生产规格不另填语速。

在项目内准备 `production.json`。示例中的散列需换成既有记录，价格与金额仅示意。把 `writeSelection` 原样取自复验结果，`approval` 和 `approvalHash` 对应生产资格文件及当时保存的 SHA-256。`displayText` 按原稿顺序完整覆盖原文，仅段间可跳过空白。向服务发送的是逐段 `ttsText`，读法变化须由作者确认。每段两项各不超过 220 个 UTF-16 单元，录音实测最长 40 秒。每段一次请求，整批最多 100 段，含停顿最长 10 分钟。过长的段落先拆分并核对。

```json
{
  "schemaVersion": 1,
  "id": "first-recording",
  "writeSelection": {
    "spec": "drafts/audition.json",
    "planHash": "<试听计划散列>",
    "lockHash": "<原选音锁散列>"
  },
  "approval": ".write/publishing/video-approvals/生产资格.json",
  "approvalHash": "<批准文件散列>",
  "fenPerTenThousand": 300,
  "budgetFen": 5,
  "segments": [
    { "id": "intro", "displayText": "打开 PDF。", "ttsText": "打开 P D F。", "afterMs": 240 },
    { "id": "end", "displayText": "选择打印。", "ttsText": "选择打印。", "afterMs": 0 }
  ]
}
```

使用 Node.js 22+、Git、ffmpeg 和 ffprobe。示例省略 `outputDir`，制作副本和混音清单默认放在 `.write/publishing/production-audio/<计划散列>/`，原件和私有凭证留在 `.write/publishing/production/<计划散列>/`。Git 新项目先核对 `/.write/.env`、`/.write/publishing/` 和预览用的 `/.tmp/write-skills/` 已忽略且未跟踪。也可以显式指定同一默认目录或项目内的非隐藏目录，例如 `"outputDir": "drafts/film/audio"`。自定义目录也须已忽略且未跟踪，生成计划时会检查。只用本人所有的独立普通文件，权限 0600。

```sh
PRODUCTION="$V/scripts/production.mjs"
node "$PRODUCTION" --project-root "$P" --spec production.json --action estimate
```

估算离线，不读凭据。核对原稿、逐段原文与发音文本、各自的 UTF-8 散列和整批 `textHash`。按每万字符的单价（分）乘实际发送的 UTF-16 长度再除以一万，逐次向上取整到分后累加。取已确认的 `textHash` 为 `$TEXT_HASH`。计划会在本机读取项目 `.write/.env` 中的 `DOUBAO_TTS_API_KEY` 并绑定配置版本，不联网。仅本人在该私有文件填写，权限 0600 或 0400，Git 忽略且未跟踪。不要在对话、命令或记录中提供密钥。

```sh
node "$PRODUCTION" --project-root "$P" --spec production.json --action plan --text-hash "$TEXT_HASH"
```

向用户展示实际外发文字与逐段散列、计划散列、目标服务、账号核对结果、声音、参数、次数、估价与拟用上限。预算只限制本地放行，不能保证服务端账单。需要严格限额时先核实服务端限制。**仅在这批生产请求和费用已明确获准后**，使用本次 `planHash`、确切次数及确认的 `budgetFen` 运行一次。试听授权、选音或批准文件均不能代替这一步。

```sh
node "$PRODUCTION" --project-root "$P" --spec production.json --action acquire --text-hash "$TEXT_HASH" --plan "$PLAN" --calls "$CALLS" --budget-fen "$BUDGET_FEN" --authorize-payment
```

领取后不可重放。每段请求前复查原稿、选音、生产批准、配置与已完成段的原件、回执和制作副本。全部停顿从首段开始计入片长。实测录音加上停顿已无空间容纳剩余口播时，停止后续请求。每段保留请求编号、可用的用量和音频散列。相同音色和相同 `ttsText` 的独立请求可能得到完全相同的录音。即使与入选试听或先前生产段的音频一致，各段也要有单独的生产请求和回执。禁止复制试听片段充当生产录音。音频与其他候选或不同读法的录音重复时，停止后续请求并核查来源。

工具不留响应正文、服务端日志编号或时间戳。断流、用量缺失或偏高、音频异常、生产资料变化或失去 Git 保护都会中止。每次外呼前重查账号配置，变更会阻止下一次请求。最后一次请求发出后，本地合成沿用原计划的配置指纹，不再读取账号。合成阶段失败会标记为 `assembly`，不归到最后一次请求。只读核查 `claim.json`、已有逐段回执、原件、`failure.json`（若有）和账单。领取后缺少完整结果时，即使没有失败记录也不能推断未扣费。不要删除记录或更换编号绕过。

完整成功后，独立保存首次返回的 `planHash` 与 `resultsHash`。下列复验不读账号、不联网、不写文件。在原项目核对批准、选音、原稿、逐段回执、原始 MP3、48 kHz 单声道 PCM24 WAV 和混音清单。任一变化都要先查证。

```sh
node "$PRODUCTION" --project-root "$P" --spec production.json --action verify --plan "$PLAN" --results-hash "$RESULTS_HASH"
```

复验后核听人声、术语与停顿。将返回的 `spec` 项目相对路径代入下节的 `audio.json`，比对主轨计划的 `specHash`、各段文件散列与实测总样本数后再制作。

## 制作主轨

已有完整母带可跳过。按最终顺序列出本地录音，`afterMs` 显式说明段后静音毫秒数，包含末尾停顿。每段可用 WAV 或 MP3，最多 100 段，含静音最长 10 分钟。

```json
{
  "schemaVersion": 1,
  "format": "wav",
  "audio": [
    { "file": "audio/open.wav", "afterMs": 240 },
    { "file": "audio/close.wav", "afterMs": 0 }
  ]
}
```

```sh
node "$V/scripts/video.mjs" --project-root "$P" --spec audio.json --action plan
node "$V/scripts/video.mjs" --project-root "$P" --spec audio.json --action master --plan "$AUDIO_PLAN"
```

`AUDIO_PLAN` 使用本次本地音轨计划返回的 `planHash`。回读主轨散列，按 `takes` 中记录的起点、样本数和停顿核听每处拼接，确认无丢字或突然变调。以实际 48 kHz 单声道 PCM24 为准。把相同的 `audio` 数组交给[时间轴](video.md#编排时间轴)，核实 `audioHash` 和 `samples` 相同后才对齐。改动任何段或停顿都需要重算时间轴。原件、制作副本、私有授权和对外交付分开保管。
