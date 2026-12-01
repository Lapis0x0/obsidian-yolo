<h1 align="center">YOLO</h1>
<p align="center">
  Agent-native AI assistant for Obsidian — chat, write, knowledge base, and orchestration, all in one place.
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
  <b>English</b> | <a href="./README_zh-CN.md">简体中文</a> | <a href="./README_it.md">Italiano</a> | <a href="./README_es.md">Español</a>
</p>

<p align="center">
  <a href="./documentation/en/README.md"><b>Documentation</b></a> | <a href="./documentation/en/getting-started.md">Getting started</a> | <a href="./documentation/en/faq.md">FAQ</a>
</p>

<p align="center">
  <a href="https://discord.gg/d8EHm48ppU">
    <img src="https://img.shields.io/badge/Discord-Join_the_community-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Join the Discord community">
  </a>
</p>

> [!NOTE]
> YOLO is no longer listed in the official Obsidian Community Plugins directory. Development continues as usual. New users can install via [BRAT or manual download](#installation-and-updates); existing installations keep working. See [Why YOLO isn't in the Community directory](#why-yolo-isnt-in-the-community-directory).

## Sponsors

<table>
<tr>
<td width="200" align="center" valign="middle">
  <a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO">
    <img src="./assets/sponsor-sidrune.png" alt="Sidrune AI" width="163">
  </a>
</td>
<td valign="middle">
  Thanks to <b><a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO">Sidrune AI</a></b> for sponsoring this project! Sidrune AI is an API relay that helps individual developers and businesses access and manage the world's leading AI models through one unified API. Multi-route dynamic scheduling keeps requests available, and model performance, response times, and costs are all transparent. With Fable 5.1, Sidrune AI can save you up to about 90% compared with Claude's official API pricing. Sign up through this link to get $3 in free API credit.
  <br><br>
  <a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO"><b>Sign up for Sidrune AI →</b></a>
</td>
</tr>
</table>

## What's New

- **`1.6`**
  - **On-device local embedding models and multiple knowledge bases**: index without any API key, split and manage knowledge bases independently, and let the Agent auto-pick the right one by name.
  - **CLI chat**: on desktop, drive the Claude Code, Codex, Hermes, Pi, or Grok CLI you're already signed into from the same chat surface.
  - **The new Learning Mode**: turn any topic and reference material into a personalized learning project with structured outlines, knowledge points, flashcards, and an interactive knowledge map, backed by FSRS spaced repetition and Anki `.apkg` import for sustainable long-term review.

- **`1.5`**: Introduces a new Agent runtime that turns AI from Q&A into active collaboration—with full tool calling, MCP, Skills, desktop Bash, subagents, and web search—plus smarter long-session context and memory, refreshed hybrid RAG, focus/PDF awareness, and multi-window chat with background Agents.

## Highlights

<table>
<tr>
<td width="50%" align="center"><b>A Complete Agent Experience | Use Codex / Claude Code Inside Obsidian</b></td>
<td width="50%" align="center"><b>Turn Vault Knowledge into Lasting Mastery</b></td>
</tr>
<tr valign="top">
<td align="center"><img src="./assets/agent.webp" alt="Agent" width="100%"></td>
<td align="center"><img src="./assets/learning-mode.gif" alt="Learning Mode" width="100%"></td>
</tr>
<tr valign="top">
<td align="center">Go beyond answers. YOLO understands and works directly with your Vault, calls tools and MCP servers, and uses Skills to get real work done your way. On desktop, switch in one click to a supported CLI agent you are already signed in to and let it work directly in your Vault.</td>
<td align="center">Turn topics and source material into a personal learning system, then use flashcards and FSRS-powered review to move from saved notes to lasting knowledge.</td>
</tr>
<tr>
<td colspan="2" align="center"><b>YOLO Whiteboard | A High-Performance Obsidian Canvas</b></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="./assets/whiteboard.gif" alt="YOLO Whiteboard" width="100%"></td>
</tr>
<tr>
<td colspan="2" align="center">For now, think of it as an Obsidian Canvas several to dozens of times faster. More features that push the boundaries of AI and human thinking are on the way.</td>
</tr>
</table>

## Features

Beyond the core capabilities above, YOLO also provides:

| Feature | Description |
|---------|-------------|
| 🖥️ CLI Agent (Desktop) | Reuse a supported locally signed-in CLI agent, including Claude Code, Codex, Hermes, Pi, and Grok, right inside Obsidian |
| 🔌 External Agent Support | Connect MCP clients such as Hermes and OpenClaw to YOLO's Vault search, or delegate tasks to a configured YOLO Agent |
| ⚡ Quick Ask | Ask, edit, and continue writing without leaving the editor |
| 🔎 Vault RAG | Retrieve across your Vault for answers grounded in your own notes |
| 🪟 Multi-Window Chat | Run different tasks and contexts in parallel across independent chat windows |
| 🧠 Memory System | Lets YOLO remember preferences, habits, and long-term context for more consistent conversations |
| 🪡 Cursor Chat | One-click context addition, conversation at your fingertips |
| ⌨️ Tab Completion | Real-time AI-powered completion for smoother, more natural writing |
| 🎛️ Multi-Model Support | OpenAI, Claude, Gemini, DeepSeek and other mainstream models, freely switch |
| 🌍 i18n | Native multi-language support |

## Installation and updates

### Install with BRAT (recommended, desktop and mobile)

[BRAT](https://obsidian.md/plugins?id=obsidian42-brat) is a plugin in the official Community directory that installs plugins from GitHub and keeps them updated.

1. Open **Settings → Community plugins → Browse**, search for **BRAT**, then install and enable it
2. In BRAT's settings, click **Add beta plugin** and enter `Lapis0x0/obsidian-yolo`
3. Enable **YOLO** once it's installed. BRAT will check for updates from then on

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/Lapis0x0/obsidian-yolo/releases/latest)
2. Create the folder `<vault>/.obsidian/plugins/yolo/`
3. Put the three files in it, then reload and enable **YOLO** under **Settings → Community plugins**

### Already using YOLO?

- Your plugin, settings, and data are unaffected.
- **Desktop**: YOLO's built-in updater keeps updating both the plugin and its modules. You can change this under **Settings → YOLO → Other → Updates**.
- **Mobile**: modules still update in-app, but the main plugin won't auto-update. Add `Lapis0x0/obsidian-yolo` through BRAT as described above.

### Quick start

1. Configure an API key in the plugin settings ([OpenAI](https://platform.openai.com/api-keys) / [Anthropic](https://console.anthropic.com/settings/keys) / [Gemini](https://aistudio.google.com/apikey) / [Groq](https://console.groq.com/keys)), or sign in with your own ChatGPT OAuth / Gemini OAuth
2. Open the sidebar to start chatting, or type `@` in the editor to try Quick Ask

> [!WARNING]
> YOLO can't run alongside [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer). Disable or uninstall Smart Composer before using YOLO.

## Why YOLO isn't in the Community directory

In short: YOLO downloads its modules and runtime components on demand, which conflicts with Obsidian's new review rules. We chose to keep that design.

<details>
<summary>Read the full explanation</summary>

**What happened**

In late November 2026, Obsidian removed YOLO from the official Community Plugins directory after rolling out new automated review checks. **Two things triggered the removal: YOLO's built-in desktop auto-updater, and on-demand downloads for modules and runtime components. Both conflict with Obsidian's rule against plugins installing or updating themselves or their dependencies.**

An official directory serves every Obsidian user, so it needs all the code a plugin runs to be reviewed at submission time, not fetched after install. **We understand the trade-off behind that policy.**

**Why YOLO splits out modules and components**

YOLO has a lot of features, but most people only use some of them. We didn't want it to turn into one big plugin that everyone has to download in full, so we split it into pieces you add as you need them:

- The **core plugin** has the features almost everyone uses, like chat and writing help, and we try to keep it small.
- **Modules** are larger standalone features like the Whiteboard. Install one from settings if you want it. If you don't, it takes up no space, and you can disable or uninstall it any time.
- **Runtime components** are the heavy dependencies behind certain features, like PDF parsing or the engine that runs local embedding models. They only download the first time you use those features. The local embedding engine alone is about 27 MB, and if you never use local embeddings, you never download it.

What this means for you:

- The plugin itself stays small, and you only spend disk space and bandwidth on what you use.
- Modules update on their own. A Whiteboard bug fix doesn't have to wait for the next plugin release.

**What compliance would mean**

Under the new rules, all code a plugin runs has to live in the `main.js` reviewed at submission. For YOLO, that leaves two options:

- **Bundle everything into `main.js`**: `main.js` is already about 5.8 MB. Pulling all modules and runtime components back in would add more than 9 MB of code for every user, plus a roughly 27 MB WASM file for local embeddings, whether you use those features or not. Any small fix to a module or component would also require releasing the whole plugin again.
- **Drop those features**: local knowledge bases, PDF parsing, and the Whiteboard would all be gone, and YOLO would be left badly crippled.

We didn't want either, so YOLO is keeping its current design and leaving the official directory.

**What you can verify yourself**

Outside the official directory, there's no Obsidian review vouching for the plugin, so **using YOLO comes down to trusting this repository**. Here is what you can check:

- **Fixed sources**: modules and runtime components only download from the catalog we maintain, never from arbitrary third-party repositories.
- **Integrity checks**: every downloaded file must pass a SHA-256 check before it is used.
- **Open source**: the source for the plugin, modules, and runtime components is all in this repository. Obsidian's own scanner confirmed that the released `main.js` matches the source byte for byte.

</details>

## Roadmap

- [x] Better and stronger Vault AI search
- [x] Background Agent (long-running task automation)
- [x] Multi-Agent orchestration (via subagents)
- [x] Learning Mode — a dedicated study view
- [ ] Annotation Mode — real-time AI annotations and suggestions on notes
- [ ] Built-in assistant — a corner-pinned helper for config/agents, with auto-compaction and scheduled tasks
- [x] Better AI whiteboard
- [ ] Voice input & meeting notes

## Documentation

Full user documentation lives in **[documentation/en](./documentation/en/README.md)**:

| | |
|---|---|
| [Getting started](./documentation/en/getting-started.md) | Install, configure a working model, run your first chat |
| [Models & providers](./documentation/en/models.md) | Connect providers, OAuth sign-in, model parameters |
| [Chat](./documentation/en/chat.md) | Referencing notes, the three modes, tool approvals, applying edits |
| [Sparkle](./documentation/en/sparkle.md) | Quick Ask, Tab completion, selection rewrite |
| [Knowledge base](./documentation/en/knowledge-base.md) | Indexing, multiple knowledge bases, local embedding models |
| [Tools & permissions](./documentation/en/tools-and-permissions.md) | What it can touch, and how to rein it in |
| [Memory](./documentation/en/memory.md) · [Skills](./documentation/en/skills.md) · [Agents](./documentation/en/assistants.md) | Tailoring it to you |
| [MCP](./documentation/en/mcp.md) · [CLI agents](./documentation/en/cli-agent.md) · [Modules](./documentation/en/modules.md) | Going further |
| [Settings reference](./documentation/en/settings-reference.md) · [FAQ](./documentation/en/faq.md) | Look things up |

Also available in [简体中文](./documentation/zh-CN/README.md) and [Italiano](./documentation/it/README.md).

## Feedback & Issues

Hit a bug, something confusing, or have an idea? Open an issue:

🐛 [Report a bug](https://github.com/Lapis0x0/obsidian-yolo/issues/new?template=bug_report.yml) · ✨ [Request a feature](https://github.com/Lapis0x0/obsidian-yolo/issues/new?template=feature_request.yml)

What helps:

- Bug reports with a clear reproduction (Obsidian version, OS, plugin version, what you did, what happened)
- "I tried X and got Y" reports — UX papercuts, confusing wording, broken docs, outdated translations
- Concrete feature ideas tied to a real use case ("when I do A, I want B because C")

Please search existing issues first to avoid duplicates.

## Contributing

All forms of contribution are welcome — bug reports, documentation improvements, feature enhancements.

**Please open an issue first to discuss feasibility and implementation for major features.**

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full guide: what we welcome, AI-assisted PR policy, size guidelines, and dev setup.

## Acknowledgments

Thanks to [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer) for the original work — without them, there would be no YOLO.

Special thanks to [Kilo Code](https://kilo.ai) for their sponsorship. Kilo is an open-source AI coding assistant platform with 500+ AI models, helping developers build and iterate faster.

<p align="center">
  <a href="https://kilo.ai" target="_blank">
    <img src="https://img.shields.io/badge/Sponsored_by-Kilo_Code-FF6B6B?style=for-the-badge" alt="Sponsored by Kilo Code" height="30">
  </a>
</p>

## Support

If you find YOLO valuable, consider supporting the project:

<p align="center">
  <a href="https://buymeacoffee.com/lapis0x0" target="_blank">
    <img src="https://img.shields.io/badge/Buy Me a Coffee-Support Developer-FFDD00?style=for-the-badge" alt="Buy Me a Coffee">
  </a>
  &nbsp;
  <a href="https://afdian.com/a/lapis0x0" target="_blank">
    <img src="https://img.shields.io/badge/爱发电-Support Developer-fd6c9e?style=for-the-badge" alt="爱发电">
  </a>
  &nbsp;
  <a href="https://github.com/Lapis0x0/obsidian-yolo/blob/main/donation-qr.jpg" target="_blank">
    <img src="https://img.shields.io/badge/WeChat/Alipay-Donation QR-00D924?style=for-the-badge" alt="WeChat/Alipay Donation QR">
  </a>
</p>

Development logs are regularly updated on the [blog](https://www.lapis.cafe).

## License

[MIT License](LICENSE)

## Star History

[![Star History Chart](https://star-history.dera.page/svg?repos=Lapis0x0/obsidian-yolo&type=Date)](https://star-history.dera.page/#Lapis0x0/obsidian-yolo&type=date)
