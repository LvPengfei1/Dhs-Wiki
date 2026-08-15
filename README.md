# Dhs-Wiki

这是一份面向中文读者的 DeepSeek Harness 业务 Wiki。它按 Agent 生命周期、系统提示词、平台能力、设计原则和边界组织已阅读的源码与测试证据，帮助读者理解产品机制，而不是替代官方项目文档或发布说明。

DeepSeek Harness 是学习 Agent 工程实践的优秀开源材料。本 Wiki 将会话、提示词、工具、权限、持久化和子 Agent 等机制串联起来，适合与源码配合阅读，理解可组合 Agent 系统如何工作。

## 推荐使用 Obsidian 打开

建议将克隆后的仓库根目录直接作为 Obsidian Vault 打开，以获得目录浏览、反向链接、图谱和本地检索等体验。

1. 克隆本仓库。
2. 在 Obsidian 中选择“打开文件夹作为库（Open folder as vault）”。
3. 选择本仓库根目录，并从 [index.md](index.md) 开始阅读。

仓库保留可共享的 `.obsidian/` 配置；每位读者自己的窗口、标签页和面板布局位于 `.obsidian/workspace.json`，已由 `.gitignore` 排除，不会影响其他读者。

本 Wiki 中记录的源文件相对路径以解压后的 `deepseek-harness-master` 根目录为基准。若需要结合源码阅读，建议将本仓库克隆或解压至 `deepseek-harness-master/wiki/`；这样 Wiki 与 `package.json`、`packages/`、`docs/` 位于同一源工作区，便于按页面中的源文件路径回查证据。

不使用 Obsidian 时，也可以直接通过 GitHub 或任意 Markdown 阅读器浏览页面。

## 版本依据

- 来源项目：[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)。
- 本 Wiki 的当前来源依据是工作副本根 `package.json` 中的 `@deepseek-ai/dsh-root` 版本 `0.1.0-rc.5`。
- 来源清单于 2026-08-15 重建，登记 6,894 个来源，其中 4,438 个为必分析文件，未满足完成条件的必分析文件为 0；完整口径见 [源码覆盖台账](99-附录/源码覆盖台账.md)。
- 当前 [`_meta/source-files.jsonl`](_meta/source-files.jsonl) 的 SHA-256 为 `90c515903cb71e7d2608915d60704f152a9a74bd266255414395c8a3f01043bc`，其中保留每个登记来源的文件哈希。
- 提供本 Wiki 的源工作副本没有 Git 元数据，因此无法给出精确 commit SHA；也没有在此发布过程中验证与该 manifest 版本对应的上游 tag。

为使独立仓库可阅读，导出时会将原本指向源工作区的 Markdown 证据链接改写为上游 `master` 分支链接。它们便于继续查阅源码，但会随上游变化；需要严格复现结论时，应以本节列出的版本依据、Wiki 的 `_meta/` 哈希清单和相应源工作副本共同核对。

## 内容范围与证据边界

- 本仓库发布 Wiki 页面、覆盖台账、机器可读元数据、维护说明和可共享的 Obsidian 配置，不复制 DeepSeek Harness 的源代码或构建产物。
- 页面结论区分实现、配置、测试、快照和当前文档所能直接支持的事实；固定测试输入、模型文案、ID、路径、Token 和时间不会被写成生产默认值。
- `verified` 表示 Wiki 的来源回读、映射或链接核验已完成，不表示 DeepSeek Harness 已构建、测试、发布或在线运行成功。
- 公开副本用于阅读与引用。持续维护应在包含完整 DeepSeek Harness 源工作区的 `wiki/` 目录中完成，再导出到独立仓库。

## 许可与归属

本仓库基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的公开资料整理；随仓库提供的 [LICENSE](LICENSE) 为上游 MIT 许可证副本。使用、再发布或更新时，请同时遵守该许可证和所引用上游资料的适用条款。
