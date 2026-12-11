## 1.7.1 OpenCode & Project Polish 🧩

### Projects and interface

- Improved the UI and interaction design of the sidebar and project settings.
- Improved the mobile chat UI/UX.
- Project instructions now support `![[note]]` embeds, so reference material can be maintained separately and injected in full into every conversation. (#672)
- Agents can now read and write files or folders outside the workspace that you @ in a project workspace conversation.
- Added Arabic interface translation. (#678)

### Agents and models

- Added OpenCode CLI support.
- Upgraded the underlying ACP runtime; Antigravity's skills and commands can now be picked from the / menu.
- The OpenAI default model is now GPT-6, and the built-in models OpenAI is about to retire have been removed. (#673)
- The conversation naming model can now follow the default chat model, and a new switch turns automatic conversation naming on or off. (#676)

### Fixes

- Fixed CLI conversations (Claude Code / Codex, etc.) not carrying the global system prompt. (#677)
- Fixed UI lag while subagents are running.

---

## 1.7.1 OpenCode 支持与项目体验打磨 🧩

### 项目与界面

- 优化侧边栏和项目设置的界面交互设计。
- 优化手机端对话 UIUX 设计。
- 项目指令支持 `![[笔记]]` 嵌入，设定资料可独立维护并在每次对话中全量注入。（#672）
- Agent 现在可以读写项目工作区对话里 @ 的工作区外的文件或文件夹。
- 新增阿拉伯语界面翻译。（#678）

### Agent 与模型

- 新增 OpenCode CLI 支持。
- 升级底层 ACP 运行时，Antigravity 支持在 / 菜单中选用其技能与命令。
- OpenAI 默认模型换成 GPT-6，移除 OpenAI 即将停用的内置模型。（#673）
- 对话命名模型可跟随默认聊天模型，新增启用自动对话命名的开关。（#676）

### 问题修复

- 修复 CLI 对话（Claude Code / Codex 等）不携带全局系统提示词的问题。（#677）
- 修复运行子 Agent 时界面卡顿的性能问题。
