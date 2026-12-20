# 公众号永久视频素材

作者明确指定公众号、视频及上传到素材库后，按[账号说明](../services.md)核对服务。`S` 是核心 `write/` 目录，`P` 是项目根目录，`ACCOUNT` 和 `FINGERPRINT` 取本次核实的账号及指纹。上传副本须为 MP4，大小最多 10,000,000 字节。需要压缩时保留原片，另存候选副本，先核对时长、声音和画质。计划核对 MP4 兼容品牌、大小与散列，并检查上传副本的媒体数据和影片索引。准备和执行上传需要支持 `fd` 输入协议的系统 FFmpeg，用于在本机解码视频轨的一帧。[微信新增永久素材接口](https://developers.weixin.qq.com/doc/service/api/material/permanent/api_addmaterial.html)

```bash
node "$S/scripts/publish/wechat.mjs" prepare-video --project-root "$P" --account "$ACCOUNT" \
  --source video/original.mp4 --upload video/candidate.mp4 --title "$title" \
  --introduction "$introduction" --service-fingerprint "$FINGERPRINT"
```

仅准备时停在这里。确认上传范围后将 `H` 设为 `planSha256`，按同一授权执行一次。

```sh
node "$S/scripts/publish/wechat.mjs" execute-video --project-root "$P" --account "$ACCOUNT" \
  --confirm-plan-sha256 "$H" --authorize-upload
```

只有已取得素材标识、需要重新读取元数据时才执行下面的只读检查。

```sh
node "$S/scripts/publish/wechat.mjs" check-video --project-root "$P" --account "$ACCOUNT" \
  --plan-sha256 "$H"
```

原片可直接上传时省略 `--upload`。核对计划中的账号、标题、简介、两个文件的路径和散列、上传大小和计划散列。认证成功、复核计划和原片后，执行器独占回执，只提交一次素材。认证失败且明确未发起上传时，先核实账号和网络，配置变更须另备计划。上传响应不明时保留回执，人工核对素材库，禁止重放。上传成功且回读失败时，私有回执保留素材标识，使用 `check-video` 只读复核。同一项目、同一公众号更换密钥后仍可复核。原计划不能用于新的上传。

通过回读表示微信返回了该素材的标题、简介和可用格式的下载地址，标题和简介与计划逐字一致。下载地址仅作格式检查。此流程的终点是素材库中的视频元数据核验。草稿内嵌、远端播放和画质需按各自目标单独验证。[微信获取永久素材接口](https://developers.weixin.qq.com/doc/service/api/material/permanent/api_getmaterial.html)
