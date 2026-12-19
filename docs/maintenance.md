# 维护与发行

## 一份源码

`plugins/write-skills/` 是通用插件根。以 [Agent Plugins 1.0.0 清单](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json) 为目标，按[规范](https://agent-plugins.org/specification)检查声明与组件位置。`plugin.json` 标识插件，`skills/write/SKILL.md` 是唯一的 [Agent Skills](https://agentskills.io/specification) 入口。内部的 `manifest.json` 只用于本项目的完整性核对。`.agents/plugins/marketplace.json` 属于仓库侧的 Codex 本地索引。

首次接入宿主时用最小包验证发现、相对路径、显式调用和权限。再测独立取出的 `write/`。客户端限制、同名覆盖和自动选择分别记录。用实际发行包重测，不为某个客户端改变公共创作设置的优先级。

## 本地检查

使用 Node.js 22+、Python 3.10+、Git、ffmpeg 和 ffprobe。无需安装这个项目的依赖。源码目录只放可分发的内容，演练应使用外面的临时项目和临时用户目录。以下命令从源码根运行，自动化不连接真实服务。

```sh
python3 -B tools/release.py --refresh
node --test tests/*.test.mjs
python3 -B tools/release.py --build
python3 -B tests/test_install.py -v
```

- 新增、删除或重命名文件时，先核对权属与隐私，再手动调整 `tools/release-files.txt`。不在列表内的文件会阻止打包。主 README 中的在线安装提示、图片、案例和维护链接放在 `<!-- source-only -->` 与 `<!-- /source-only -->` 之间。构建两种安装包时去掉这些区块，插入本地安装提示，改写随包参考路径，并附上[安装指南](install.md)和[创作指南](guide.md)。这些文档留在工具目录外。
- `--refresh` 在审阅变更之后、创建正式版本之前更新清单。日常核对和 CI 不加此选项。文件散列异常先查原因，不能拿它修复用户的安装。
- 纯 Node 测试覆盖路径、偏好、风格、媒体、主题、草稿执行、并发与服务边界。安装测试解开真实发行 ZIP，在干净目录切换两种方式并模拟换机。为了隔离输入，测试内的密钥和账号均为合成值。
- 手工在约 390 CSS 像素宽度打开两个[案例预览](#复现相册预览)，检查中文、数字、图序和横向溢出。看源文件与看真实输出分别记录。
- 用不继承先前讨论的新会话读 README。在空项目只讨论，再记一条偏好，试换作者写法和自己的画风。更换安装方式，重开会话比较同一设置。全局偏好目录受限或文件版本不支持时检查是否静默覆盖。豆包和公众号只用临时项目的合成 `.write/.env`，核对缺项无回退、配置变动让旧计划失效、检查无写入和日志脱敏。若宿主支持自动选择，再用只含“先看三张贴图的大纲”“试听豆包音色”“这篇发了没”等弱提示和普通编程任务检查误触发。测试不能代替作者验收。

## 复现相册预览

把源码中的 [相册示例](../examples/album/notes.md) 所在的 `examples/album/` 整个目录复制到空项目的 `drafts/album/`。`S` 是已安装的 `SKILL.md` 所在目录，`P` 是这个项目的根目录，都要先设置成实际的绝对路径。需要 Node.js 22+。

```sh
node "$S/scripts/preview/preview.mjs" article --project-root "$P" --source drafts/album/article.md
node "$S/scripts/preview/preview.mjs" photos --project-root "$P" --source drafts/album/post.md
```

打开两次输出中的 `preview`，分别与[文章](article-390.png)和[图组](photos-390.png)核对。试排不上传。自动化只用相册等虚构素材。`examples/harness/` 与 `examples/openspec/` 是作者授权展示的作品，保留原文和图中署名，仅在源码侧展示。

## 发行前

1. 两份版本声明一起改。对齐 `plugin.json` 的 `version` 和 `SKILL.md` 中 `metadata.version`。重新生成清单，检查暂存的实际差异。发布标签对应的提交须已包含最终清单。
2. 使用干净检出副本执行 `python3 -B tools/release.py --build --tag "v$VERSION"`。用 `dist/SHA256SUMS` 核对压缩包和清单。不同版本分开留存，只分发本版清单列出的文件和校验清单本身。不要修改已发行的同版本文件。切换渠道时，逐个比较归档里的 `write/`、标签源码和实际安装的内容，不能包含本机缓存。
3. 复核源码、测试、文档、示例和发行页的权属与隐私。风格 ZIP 和发行工具共用 `assets/privacy-patterns.json` 中的明显凭据、邮箱和大陆手机号特征。发行工具拦截含 EXIF 或文本块的 PNG，对含 [C2PA 来源记录](https://spec.c2pa.org/specifications/specifications/2.2/specs/C2PA_Specification.html) 的图片提示人工核对。不要凭自动检查断定安全。还要查看图上文字、署名、音频、身份标识和实际导出结果。发现泄漏立即停止分发，通知所有者撤销或轮换并复查。
4. 用干净账户分别复测安装、升级、切换、卸载及异常恢复。不把安装成功写成已完成真实模型调用。平台测试报告列明客户端版本、实际路径、功能范围与限制。模拟回读、真实平台响应和用户验收分开记录。
5. 源码可安装、市场提审和审核通过是三件事。获得对外分发授权并核对维护者身份、图标、许可、支持方式、隐私说明及最新要求后，按 [Codex 打包](https://developers.openai.com/plugins/build/plugins)、[提审要求](https://developers.openai.com/plugins/deploy/submission)与 [Antigravity 插件说明](https://antigravity.google/docs/build-plugins/)分别处理。源码没有自动发布任务。

## 资料和权限

只在用户明确使用服务时发送必要内容。本地检查仅由随包脚本读取当前项目的 `.write/.env`，不向模型提供文件内容。豆包收到确认的试读文本、音色和参数，微信公众号收到授权查询或指定草稿需要的资料和素材。服务使用各自的第三方条款。详见[账号说明](../plugins/write-skills/skills/write/references/services.md)。普通预览不加载远端素材，助手宿主自己的内容处理和联网权限由用户在宿主内管理。
