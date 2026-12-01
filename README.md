# GitHub AI Changelog

在 GitHub 仓库页选两个版本，用自己配置的 AI 生成可直接发布的变更日志。单文件 Tampermonkey 脚本，无构建、无服务端，API Key 只保存在本地。

[安装脚本](https://raw.githubusercontent.com/zhaobozhen/github_commit_compare_script/main/github-ai-changelog.user.js) · [观看 20 秒演示](docs/assets/demo.mp4)

<a href="docs/assets/demo.mp4">
  <img src="docs/assets/demo-poster.webp" alt="LibChecker 仓库页演示：打开 AI Changelog，选择对比范围并生成变更日志" width="860">
</a>

## 功能特性

- **范围选择**：Base 和 Head 支持 Commit SHA、Tag 或分支。打开 `/compare/...` 链接会自动带入范围；「最新正式版 → 默认分支」读取 Latest Release 与仓库默认分支，没有 Release 时回退到最新 Tag。Tag 或分支列表加载失败可单独重试。
- **单提交分析**：在提交详情页（包括 PR 中的单个提交）点击「分析当前提交」，直接生成这次提交的变更说明。普通提交与其父提交对比，合并提交以第一父提交为基准，首次提交则展示相对空仓库新增的内容。也可在抽屉中手动修改 Base 和 Head，切回范围对比。
- **模型接入**：支持 OpenAI 兼容接口与 Anthropic Messages，内置 OpenRouter、Gemini、Groq、硅基流动、OpenAI、DeepSeek、Claude、Ollama 预设。可读取模型列表或手动填写模型名。编辑服务时，更换 Endpoint 的协议、主机或端口会清空草稿中的旧 Key。
- **输出可调**：输出语言可跟随浏览器，或固定为简体中文、繁體中文、English；设置里还能追加自定义提示词，例如要求重点说明兼容性影响。
- **生成前预估**：「预估输入」从 GitHub 读取数据，显示提交覆盖数、Diff 裁剪情况和粗估 token。点「按本次预估生成」会沿用这份数据和预估时的输出语言。更换范围或保存生成偏好后可以重新预估。
- **大范围对比**：默认使用 GitHub 单次返回的提交。勾选「超过 250 条时补齐提交」会按需分页读取同一对 SHA 之间的提交，可能增加 GitHub 请求和 AI 输入量。整个对比的文件清单最多 300 项，也可以选「仅基于 Commit 摘要」跳过 Diff。
- **结果核对与导出**：在渲染视图可点击已核实的 SHA 查看对应提交。支持复制完整 Markdown、复制 Release 正文及下载 `.md`。重新生成遇错或取消时可恢复上一份完整报告。若已发现分支或标签指向了新的提交，旧报告仍可查看和下载，重新生成成功后即可复制当前版本的 Release 正文。
- **流程变化图**：生成时会要求模型选出提交证据最完整的一处流程变化，展示步骤、升级前后路径或判断分支。「仅基于 Commit 摘要」模式也支持出图，只要提交说明能交代完整路径。每篇报告最多一张，脚本核对提交引用并在本地绘图。导出的 Markdown 可在支持 Mermaid 的阅读器里显示图表。报告同时保留文字步骤，配置名和路径可按原文复制。若某个标签无法跨渲染器准确显示，则只展示文字步骤。
- **调试日志**：展开生成状态下方的「调试日志」，可查看缓存命中情况、Diff 裁剪数量、请求状态及流程图的校验结果。日志可复制或清空，仅在当前页面保留最近 100 条，刷新或切换仓库会清空。日志只记录阶段、计数和诊断原因，不收集密钥、请求地址、Diff 正文或模型回复原文。
- **缓存与安全渲染**：结果按范围和生成设置缓存 6 小时。分支和标签会先向 GitHub 核对版本，两个完整 SHA 之间的报告可直接复用。点「重新生成」可强制刷新。界面在 Shadow DOM 内，Markdown 由 AST 构建 DOM，不使用 `innerHTML`。
- **进度与错误提示**：生成中显示耗时和已接收字符数。使用右下角悬浮入口时，按钮会收成光丝球；收起面板后可点球查看进度，生成结束后按钮自动恢复。Key 无效、模型不存在、限流、余额不足、请求体过大、上下文超限、Endpoint 返回 HTML 等情况会给出处理建议。

## 安装与使用

1. 安装 [Tampermonkey](https://www.tampermonkey.net/)。Chrome / Edge MV3 还需在 `chrome://extensions` 的 Tampermonkey 详情页开启 **「允许用户脚本 / Allow User Scripts」**。
2. 点击[安装脚本](https://raw.githubusercontent.com/zhaobozhen/github_commit_compare_script/main/github-ai-changelog.user.js)，在 Tampermonkey 中确认安装；也可以新建脚本，粘贴 [github-ai-changelog.user.js](./github-ai-changelog.user.js) 的全部内容。
3. 打开任意 GitHub 仓库页，点击顶部操作栏的 `✦ AI Changelog`。入口不可用时可使用右下角浮动按钮，或 Tampermonkey 菜单中的「打开 AI 变更日志」。
4. 进入「设置」→「+ 添加 AI 服务」，选择内置预设或手动填写 Endpoint、模型和 API Key，然后点「测试连接」。Ollama 本地服务不需要 API Key。
5. 回到对比视图，填写 Base 和 Head，或点「最新正式版 → 默认分支」。可直接生成，也可先点「预估输入」查看覆盖范围，再点「按本次预估生成」。
6. 生成完成后可切换渲染 / 原文视图，复制 Markdown、复制 Release 正文，或下载 `.md`。有图时可取消勾选「Release 正文包含流程图」，复制的正文只保留文字步骤；下载的完整报告仍带 Mermaid 图表。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/settings-dark.webp">
  <img src="docs/assets/settings-light.webp" alt="AI 服务设置界面，包含预设、Endpoint、模型与 API Key 配置" width="760">
</picture>

## 可选 GitHub Token

- 公开仓库无需 Token，受未认证 REST API 每小时 60 次限流约束。
- 私有仓库或高频使用可在设置页填写只读 PAT（如 Fine-grained `Contents: Read-only`），限额提升至 5000 次/小时。
- API Key 与 GitHub Token 仅保存在本地油猴存储（`GM_setValue`），请求只会发往 GitHub API 与你配置的 AI Endpoint。

## 本地检查

需要 Node.js，无需 `npm install`：

```bash
node -c github-ai-changelog.user.js
node --test github-ai-changelog.test.js
```

涉及 DOM 挂载、`GM_xmlhttpRequest` 流式请求或 `@connect` 的改动，还需在真实浏览器的 Tampermonkey 中验证。
