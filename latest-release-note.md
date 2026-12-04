## 1.7.0 Projects & Intelligence UI ✨

> YOLO has left the official Obsidian plugin directory. Your installation keeps working; see the end of these notes for how to keep updating.

### Projects and interface

- Introduced the all-new Projects system and sidebar design, improving the UI/UX.
- Added the visual, interactive Intelligence UI, making AI answers richer.
- Unified the global font and font-size design.
- Reply statistics are now hidden by default.

### Agents and connections

- Added Antigravity CLI as an Agent runtime. (#671)
- Mobile now supports connecting to remote HTTP MCP servers. (#669)

### Fixes

- Fixed the "Quote" button not appearing when a drag selection starts from the blank area outside the reply body. (#667)
- Fixed replies that were fully received being treated as failed when the connection dropped abnormally. (#661)
- Fixed the reading position jumping back after switching away from a chat opened in a tab and back. (#658)
- Fixed clicking "Apply" doing nothing in reading view. (#659)
- Fixed no skills in a skill directory showing up when it contains a single broken link. (#654)

### About leaving the official plugin directory

Because the main plugin's auto-updater and on-demand module downloads don't fit Obsidian's new review rules, YOLO was removed from the official plugin directory in late November 2026. Development continues as usual.

- Desktop: we recommend BRAT, or setting "Settings → YOLO → Other → Updates" to "Update automatically".
- Mobile: the main plugin can't update itself, so install BRAT and enter Lapis0x0/obsidian-yolo under "Add beta plugin".

The full story is in the README of the GitHub repository.

---

## 1.7.0 项目系统与 Intelligence UI ✨

> YOLO 已离开 Obsidian 官方插件目录。已安装的插件照常可用，如何继续更新详见文末说明。

### 项目与界面

- 引入全新的「项目」系统与侧边栏设计，优化 UIUX 交互。
- 新增可视化交互 Intelligence UI，提高 AI 回答的内容丰富度。
- 统一全局字体字号设计。
- 回复统计现在将会默认隐藏。

### Agent 与连接

- 新增 Antigravity CLI 作为 Agent 运行时。（#671）
- 移动端支持连接远程 HTTP 的 MCP 服务。（#669）

### 问题修复

- 修复从回复正文外侧空白处开始拖选时不出现「引用」按钮的问题。（#667）
- 修复回复已完整收到、但连接异常断开时被误判为失败的问题。（#661）
- 修复聊天开在标签页时，切走再切回后阅读位置往回跳跃的问题。（#658）
- 修复阅读视图下点「应用」没有反应的问题。（#659）
- 修复技能目录里有一条断链时，整个目录的技能都不显示的问题。（#654）

### 关于离开官方插件目录

由于主插件的自动更新和模块的按需下载不符合 Obsidian 新的审核规则，YOLO 于 2026 年 11 月底被移出官方插件目录，项目照常开发和维护。

- 桌面端：建议使用 BRAT，或在「设置 → YOLO → 其他 → 更新方式」中选择「自动更新」。
- 移动端：主插件无法自行更新，需要安装 BRAT，在「Add beta plugin」中填入 Lapis0x0/obsidian-yolo。

完整说明见 GitHub 仓库的 README。
