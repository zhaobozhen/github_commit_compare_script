# GitHub AI Changelog

在 GitHub 仓库页选两个版本，用自己配置的 AI 生成可直接发布的变更日志。单文件 Tampermonkey 脚本，无构建、无服务端，API Key 只保存在本地。

[安装脚本](https://raw.githubusercontent.com/zhaobozhen/github_commit_compare_script/main/github-ai-changelog.user.js) · [观看 20 秒演示](docs/assets/demo.mp4)

<a href="docs/assets/demo.mp4">
  <img src="docs/assets/demo-poster.webp" alt="LibChecker 仓库页演示：打开 AI Changelog，选择对比范围并生成变更日志" width="860">
</a>

## 功能特性

- **范围选择**：Base 和 Head 支持 Commit SHA、Tag 或分支。打开 `/compare/...` 链接会自动带入范围；「最新正式版 → 默认分支」读取 Latest Release 与仓库默认分支，没有 Release 时回退到最新 Tag。Tag 或分支列表加载失败可单独重试。
- **模型接入**：支持 OpenAI 兼容接口与 Anthropic Messages，内置 OpenRouter、Gemini、Groq、硅基流动、OpenAI、DeepSeek、Claude、Ollama 预设。可读取服务提供的模型列表，也可手动填写模型名并测试连接。
- **输出可调**：输出语言可跟随浏览器，或固定为简体中文、繁體中文、English；设置里还能追加自定义提示词，例如要求重点说明兼容性影响。
- **大仓库也能处理**：「预估输入」只请求 GitHub 对比数据，不调用 AI，先显示提示词字符数和粗估 token。正式生成会过滤锁文件、压缩产物与二进制，按预算分配 Diff；接近 Compare API 返回上限时会提示，也可以改用「仅基于 Commit 摘要」。
- **结果可直接发布**：AI 按 JSON 契约返回，脚本校验 Commit SHA，再编译成「概览 + 6 类变更」的 Markdown。支持渲染与原文预览、复制全文、复制 Release 正文、下载 `.md`。切换范围后旧报告仍可查看，但 Release 正文只在报告与当前范围一致时可用。
- **缓存与安全渲染**：结果按仓库、范围、服务、语言、预算和提示词缓存 6 小时；命中缓存会提示，点「重新生成」可强制请求。界面在 Shadow DOM 内，Markdown 由 AST 构建 DOM，不使用 `innerHTML`。
- **进度与错误提示**：生成中显示耗时和已接收字符数；Key 无效、模型不存在、限流、余额不足、请求体过大、上下文超限、Endpoint 返回 HTML 等情况会给出处理建议。

## 安装与使用

1. 安装 [Tampermonkey](https://www.tampermonkey.net/)。Chrome / Edge MV3 还需在 `chrome://extensions` 的 Tampermonkey 详情页开启 **「允许用户脚本 / Allow User Scripts」**。
2. 点击[安装脚本](https://raw.githubusercontent.com/zhaobozhen/github_commit_compare_script/main/github-ai-changelog.user.js)，在 Tampermonkey 中确认安装；也可以新建脚本，粘贴 [github-ai-changelog.user.js](./github-ai-changelog.user.js) 的全部内容。
3. 打开任意 GitHub 仓库页，点击顶部操作栏的 `✦ AI Changelog`。入口不可用时可使用右下角浮动按钮，或 Tampermonkey 菜单中的「打开 AI 变更日志」。
4. 进入「设置」→「+ 添加 AI 服务」，选择内置预设或手动填写 Endpoint、模型和 API Key，然后点「测试连接」。Ollama 本地服务不需要 API Key。
5. 回到对比视图，填写 Base 和 Head，或点「最新正式版 → 默认分支」。建议先点「预估输入」检查范围与成本，再点「生成变更日志」。
6. 生成完成后可切换渲染 / 原文视图，复制 Markdown、复制 Release 正文，或下载 `.md`。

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
