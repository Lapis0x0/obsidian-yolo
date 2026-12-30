## 1.7.1.3 Keyboard & Local Model Fixes 🔧

- Fixed Enter being hijacked after choosing an action such as Delete or Pin from a conversation's menu in the history sidebar, which opened a past conversation instead of inserting a line break or sending the message.
- Fixed Obsidian shortcuts such as the command palette not working in newer Obsidian versions while the conversation history sidebar has focus.
- Fixed local services without an API key, such as Ollama and LM Studio, reporting a missing key when using the OpenAI Responses API type. (#684)

---

## 1.7.1.3 键盘与本地模型修复 🔧

- 修复在历史侧边栏的对话菜单中选择删除、置顶等操作后，回车键被占用的问题：此前按回车会打开历史对话，无法换行或发送消息。
- 修复在新版 Obsidian 中，焦点位于历史侧边栏时命令面板等 Obsidian 快捷键失效的问题。
- 修复 Ollama、LM Studio 等无需 API key 的本地服务使用 OpenAI Responses 接口时提示缺少 key 的问题。（#684）
