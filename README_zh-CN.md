<h1 align="center">YOLO</h1>
<p align="center">
  Agent-native AI assistant for Obsidian — 对话、写作、知识库、编排，一站式搞定。
</p>

<p align="center"><a href="https://github.com/Lapis0x0/obsidian-yolo/commits/main">
    <img src="https://img.shields.io/github/last-commit/Lapis0x0/obsidian-yolo/main?style=flat-square&color=6c5ce7" alt="Last Commit">
  </a>
  <a href="https://github.com/Lapis0x0/obsidian-yolo/stargazers">
    <img src="https://img.shields.io/github/stars/Lapis0x0/obsidian-yolo?style=flat-square&color=6c5ce7" alt="GitHub Stars">
  </a>
  <a href="https://github.com/Lapis0x0/obsidian-yolo/releases/latest">
    <img src="https://img.shields.io/github/v/release/Lapis0x0/obsidian-yolo?style=flat-square&color=00b894" alt="Latest Release">
  </a>
  <a href="https://github.com/Lapis0x0/obsidian-yolo/releases">
    <img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FLapis0x0%2Fobsidian-yolo%2Fdownload-metrics%2Fbadge.json&style=flat-square" alt="Downloads">
  </a>
  <a href="https://github.com/Lapis0x0/obsidian-yolo/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/Lapis0x0/obsidian-yolo?style=flat-square&color=636e72" alt="License">
  </a>
</p>

<p align="center">
  <a href="./README.md">English</a> | <b>简体中文</b> | <a href="./README_it.md">Italiano</a> | <a href="./README_es.md">Español</a>
</p>

<p align="center">
  <a href="./documentation/zh-CN/README.md"><b>使用文档</b></a> | <a href="./documentation/zh-CN/getting-started.md">快速开始</a> | <a href="./documentation/zh-CN/faq.md">常见问题</a>
</p>

<p align="center">
  QQ 群: <code>793057867</code> | <a href="./assets/wechat-group.png">微信群</a>
</p>

> [!NOTE]
> YOLO 已不在 Obsidian 官方社区插件目录中，项目照常开发和维护。新用户请通过 [BRAT 或手动下载](#安装与更新) 安装，已安装的用户不受影响。
>
> <details>
> <summary>为什么不在官方插件目录？</summary>
>
> 简单说：YOLO 的模块和运行时组件是按需下载的，这和 Obsidian 新的审核规则冲突，我们决定保留这套设计。
>
> **发生了什么**
>
> 2026 年 11 月底，Obsidian 按新的自动审核规则把 YOLO 移出了官方社区插件目录。主要原因是：**桌面端的主插件自动更新，以及模块和运行时组件的按需下载。官方政策要求插件不能自行安装或更新自身及其依赖**。
>
> 官方目录面向所有用户，需要保证插件运行的每一行代码都在上架时审查过，不能安装后再从外部拉取代码，**我们完全可以理解官方政策本身的权衡**。
>
> **为什么 YOLO 要拆分出模块和组件**
>
> 随着不断的开发，YOLO 的功能会越来越多，但大多数用户只会用到其中一小部分。我们不想让 YOLO 变成一个什么都往里塞、每个人都需要全量下载的臃肿插件，所以把它拆成了以下几部分：
>
> - **主插件**只放对话、写作这类几乎人人都用的功能，尽量保持轻量。
> - **模块**是白板这类大的独立功能。想用就在设置里装上，不用就完全不占地方，不需要了也可以随时停用或卸载。
> - **运行时组件**是某些功能背后很重的依赖，比如 PDF 解析、本地嵌入模型的推理引擎。只有你第一次用到这些功能时才会下载。光本地嵌入引擎就有约 27MB，不用这个功能的人完全不会下载它。
>
> 这样做对你的好处是：
>
> - 插件本体小，你只为自己用的功能花空间和流量。
> - 模块可以单独更新。白板修了个 bug，不用等主插件下一次发版。
>
> **合规意味着什么**
>
> 按新规则，插件运行的所有代码都必须在审核过的 `main.js` 里。对 YOLO 来说，只有两条路：把模块和运行时组件全塞回主插件，或者直接砍掉。
>
> - **全塞回去**：现在的 `main.js` 约 5.8MB，全部打进去会让每个用户多下载 9MB 以上的代码，本地嵌入还需要再保存一个约 27MB 的 WASM，不管用不用这些功能都得一起下载。任何模块或组件有一点改动，都需要重新发布整个主插件。
> - **全砍掉**：本地知识库、PDF 解析、白板这些功能就没了，YOLO 会变成残废状态。
>
> 这两条路我们都不想走，所以 YOLO 决定保留现在的架构，离开官方目录。
>
> **怎么自己核实**
>
> 不在官方目录里，就没有官方审核替你把关，**用不用取决于你是否信任这个仓库**。下面这几点可以自行审阅：
>
> - **来源固定**：模块和运行时组件只从我们维护的列表下载，不会加载任意第三方仓库。
> - **完整性校验**：下载下来的文件都会先过一遍 SHA-256 校验，通过了才会使用。
> - **全部开源**：主插件、模块、运行时组件的源码都在这个仓库里。Obsidian 的扫描器也确认过，发布的 `main.js` 和开源代码逐字节一致。
>
> </details>

## Sponsors

<table>
<tr>
<td width="200" align="center" valign="middle">
  <a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO">
    <img src="./assets/sponsor-sidrune.png" alt="Sidrune AI" width="163">
  </a>
</td>
<td valign="middle">
  感谢 <b><a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO">Sidrune AI</a></b> 赞助了本项目！Sidrune AI 中转站帮助个人开发者与企业，通过统一 API 接入并管理全球主流 AI 模型；通过多线路动态调度提升可用性，模型表现、响应时间与费用透明可查。使用 Fable 5.1 时，相较 Claude 官方 API 费用，Sidrune AI 最高可节省约 90%。通过此链接注册，即可获得 3 美元等值 API 额度。
  <br><br>
  <a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO"><b>注册 Sidrune AI →</b></a>
</td>
</tr>
</table>

## 最近更新

- **`1.6`**
  - **支持本地推理 Embedding 模型与多知识库**：无需 API Key 即可完成知识库索引，还能按需拆分、独立管理多个知识库，检索时 Agent 会自动按名称匹配
  - **新增 CLI 对话**：桌面端可在同一个对话界面里直接驱动本机已登录的 Claude Code、Codex、Hermes、Pi 或 Grok
  - **推出全新学习模式**：根据学习主题、目标和参考资料生成个性化学习项目，包括结构化大纲、知识点、闪卡与交互式知识地图，配合 FSRS 间隔复习和 Anki 卡包导入，将学习与长期复习串成完整工作流

- **`1.5`**：引入全新 Agent 运行时，让 AI 从「问答」升级为「协作」，完整支持工具调用、MCP、Skills、桌面 Bash、子 Agent 与联网搜索；同时带来长会话上下文与记忆、混合检索 RAG、焦点同步与 PDF 感知，以及多窗口对话与后台 Agent

## Highlights

<table>
<tr>
<td width="50%" align="center"><b>完整的 Agent 体验｜在 OB 内使用 Codex/Claude Code</b></td>
<td width="50%" align="center"><b>让 Vault 里的知识真正被你掌握</b></td>
</tr>
<tr valign="top">
<td align="center"><img src="./assets/agent.webp" alt="Agent" width="100%"></td>
<td align="center"><img src="./assets/learning-mode.gif" alt="Learning Mode" width="100%"></td>
</tr>
<tr valign="top">
<td align="center">不止回答问题。YOLO 能理解并操作你的 Vault，调用工具与 MCP，并通过 Skills 按你的方式完成任务。桌面端还能一键切到你已登录的受支持 CLI Agent，让它直接在 Vault 里工作。</td>
<td align="center">把主题与资料转化为专属学习内容，再用闪卡与 FSRS 持续复习，让知识从被收藏走向真正掌握。</td>
</tr>
<tr>
<td colspan="2" align="center"><b>YOLO 白板｜Obsidian Canvas 的高性能实现</b></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="./assets/whiteboard.gif" alt="YOLO Whiteboard" width="100%"></td>
</tr>
<tr>
<td colspan="2" align="center">你目前可以把它当成一个性能好上几倍到几十倍的 Obsidian Canvas。未来会添加更多可以充分拓展 AI 与人类思考疆界的新功能。</td>
</tr>
</table>

## Features

除了上述核心能力，YOLO 还提供：

| 特性 | 说明 |
|------|------|
| 🖥️ CLI Agent（桌面端） | 复用本机已登录的受支持 CLI Agent，包括 Claude Code、Codex、Hermes、Pi 和 Grok，直接在 Obsidian 里对话 |
| 🔌 外部 Agent 支持 | 通过 MCP，让 Hermes、OpenClaw 等外部 Agent 使用 YOLO 的 Vault 搜索，或派遣已配置的 YOLO Agent 执行任务 |
| ⚡ Quick Ask | 无需离开编辑器即可提问、修改和续写内容 |
| 🔎 Vault RAG | 检索整个 Vault，让回答建立在你自己的笔记之上 |
| 🪟 多窗口对话 | 在独立对话窗口中并行处理不同任务与上下文 |
| 🧠 记忆系统 | 让 YOLO 记住你的偏好、习惯与长期上下文，让连续对话更稳定、更懂你 |
| 🪡 Cursor Chat | 一键添加上下文，触手可得的对话体验 |
| ⌨️ Tab 补全 | 实时 AI 智能补全，让写作更加流畅自然 |
| 🎛️ 多模型支持 | OpenAI、Claude、Gemini、DeepSeek 等主流模型，自由切换 |
| 🌍 i18n 国际化 | 原生多语言支持 |

## 安装与更新

### 通过 BRAT 安装（推荐，桌面端和移动端都适用）

[BRAT](https://obsidian.md/plugins?id=obsidian42-brat) 是官方社区插件目录里的一个插件，用来安装 GitHub 上的插件并自动检查更新。

1. 打开 **设置 → 第三方插件 → 浏览**，搜索 **BRAT**，安装并启用
2. 在 BRAT 设置里点 **Add beta plugin**，填入 `Lapis0x0/obsidian-yolo`
3. 安装完成后启用 **YOLO**，之后 BRAT 会自动检查更新

### 手动安装

1. 从 [最新 Release](https://github.com/Lapis0x0/obsidian-yolo/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css`
2. 在 Vault 里创建文件夹 `<vault>/.obsidian/plugins/yolo/`
3. 把三个文件放进去，然后在 **设置 → 第三方插件** 里刷新并启用 **YOLO**

### 已经装过 YOLO 的用户

- 现有的插件、设置和数据都不受影响，照常使用就行。
- **桌面端**：YOLO 自带的更新器会继续更新主插件和模块，可以在 **设置 → YOLO → 其他 → 更新方式** 里调整。
- **移动端**：模块仍会在应用内更新，但主插件不会自动更新。建议按上面的步骤用 BRAT 添加 `Lapis0x0/obsidian-yolo`。

### 快速上手

1. 在插件设置里配置 API Key（[OpenAI](https://platform.openai.com/api-keys) / [Anthropic](https://console.anthropic.com/settings/keys) / [Gemini](https://aistudio.google.com/apikey) / [Groq](https://console.groq.com/keys)），或者用你自己的 ChatGPT OAuth / Gemini OAuth 登录
2. 打开侧边栏开始对话，或者在编辑器里输入 `@` 试试 Quick Ask

> [!WARNING]
> YOLO 无法与 [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer) 共存，使用前请先禁用或卸载 Smart Composer。

## Roadmap

- [x] 更好，更强的 Vault AI 搜索
- [x] 后台 Agent（长程任务自动执行）
- [x] 多 Agent 协同编排（通过 subagent 实现）
- [x] 学习模式 —— 一个专用的学习视图
- [ ] 批注模式 —— 对笔记进行实时的 AI 评注与建议
- [ ] 内置助手 —— 右下角常驻，统管配置与 agent，支持自动压缩与定时任务
- [x] 更好的 AI 白板
- [ ] 语音输入与会议纪要

## 文档

完整使用文档在 **[documentation/zh-CN](./documentation/zh-CN/README.md)**，覆盖从第一次配置到进阶玩法：

| | |
|---|---|
| [快速开始](./documentation/zh-CN/getting-started.md) | 装好、配一个能用的模型、完成第一次对话 |
| [模型与提供商](./documentation/zh-CN/models.md) | 接入各家服务、OAuth 登录、模型参数 |
| [对话](./documentation/zh-CN/chat.md) | 引用笔记、Ask/Agent/Max 三种模式、工具审批、改动落地 |
| [灵光写作](./documentation/zh-CN/sparkle.md) | Quick Ask、Tab 补全、选区改写 |
| [知识库与检索](./documentation/zh-CN/knowledge-base.md) | 建索引、多知识库、本地嵌入模型 |
| [工具与权限](./documentation/zh-CN/tools-and-permissions.md) | 它能做什么、怎么管住它 |
| [记忆](./documentation/zh-CN/memory.md) · [Skills](./documentation/zh-CN/skills.md) · [Agent](./documentation/zh-CN/assistants.md) | 让它更懂你 |
| [MCP](./documentation/zh-CN/mcp.md) · [CLI Agent](./documentation/zh-CN/cli-agent.md) · [模块](./documentation/zh-CN/modules.md) | 进阶扩展 |
| [设置参考](./documentation/zh-CN/settings-reference.md) · [常见问题](./documentation/zh-CN/faq.md) | 查阅 |

文档也提供 [English](./documentation/en/README.md) 和 [Italiano](./documentation/it/README.md) 版本。截图统一使用英文界面，各语言共用同一套图。

## 反馈与 Issue

遇到 bug、有困惑或新想法,欢迎开 issue:

🐛 [报告 bug](https://github.com/Lapis0x0/obsidian-yolo/issues/new?template=bug_report_zh.yml) · ✨ [提出想法](https://github.com/Lapis0x0/obsidian-yolo/issues/new?template=feature_request_zh.yml)

这样的反馈最有帮助:

- 带清晰复现步骤的 bug(Obsidian 版本、操作系统、插件版本、操作过程、实际现象)
- "我做了 X 结果是 Y" 类问题——交互细节、文案混乱、文档过时、翻译错漏
- 有具体使用场景的功能想法("我在做 A 时希望能 B,因为 C")

提交前请先搜一下已有 issue,避免重复。

## Contributing

欢迎各种形式的贡献——Bug 报告、文档改进、功能增强都可以。

**重大功能请先开 issue 讨论可行性和实现方案。**

详细规则请看 [CONTRIBUTING_zh-CN.md](./CONTRIBUTING_zh-CN.md)：什么样的贡献会被欢迎、AI 辅助 PR 的要求、PR 体量参考、开发环境搭建。

## Acknowledgments

感谢 [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer) 团队的原始工作，没有他们就没有 YOLO。

特别感谢 [Kilo Code](https://kilo.ai) 的赞助支持。Kilo 是一个开源 AI 编程助手平台，支持 500+ AI 模型，帮助开发者更快地构建与迭代。

<p align="center">
  <a href="https://kilo.ai" target="_blank">
    <img src="https://img.shields.io/badge/Sponsored_by-Kilo_Code-FF6B6B?style=for-the-badge" alt="Sponsored by Kilo Code" height="30">
  </a>
</p>

## Support

如果觉得 YOLO 有价值，欢迎支持项目发展：

<p align="center">
  <a href="https://afdian.com/a/lapis0x0" target="_blank">
    <img src="https://img.shields.io/badge/爱发电-支持开发者-fd6c9e?style=for-the-badge" alt="爱发电">
  </a>
  &nbsp;
  <a href="https://buymeacoffee.com/lapis0x0" target="_blank">
    <img src="https://img.shields.io/badge/Buy Me a Coffee-海外赞助-FFDD00?style=for-the-badge" alt="Buy Me a Coffee">
  </a>
  &nbsp;
  <a href="https://github.com/Lapis0x0/obsidian-yolo/blob/main/donation-qr.jpg" target="_blank">
    <img src="https://img.shields.io/badge/微信/支付宝-赞赏码-00D924?style=for-the-badge" alt="微信/支付宝赞赏码">
  </a>
</p>

开发日志会定期更新在[博客](https://www.lapis.cafe)上。

## License

[MIT License](LICENSE)

## Star History

[![Star History Chart](https://star-history.dera.page/svg?repos=Lapis0x0/obsidian-yolo&type=Date)](https://star-history.dera.page/#Lapis0x0/obsidian-yolo&type=date)
