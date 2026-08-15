# Wiki 维护脚本

本目录只存放维护 Wiki 的可重复工具，不承载业务结论。

运行 `node wiki/_ops/build-source-inventory.mjs` 会扫描项目原始来源，读取 `_meta/analysis-map.json` 中的分析映射，并重建机器清单、覆盖汇总和逐文件附录。脚本不读取 `vendor/` 内部文件，也不扫描 Wiki 自身。

运行 `node wiki/_ops/export-public-wiki.mjs --output <空的独立仓库目录>` 会导出可公开阅读的 Wiki 副本。它保留 Wiki 内部链接，将原本指向源工作区的 Markdown 链接改写为上游 DeepSeek Harness `master` 分支链接，排除读者自己的 Obsidian 工作区布局，并复制根目录的 MIT 许可证。脚本只应在包含完整 DeepSeek Harness 源工作区的目录中运行，且拒绝覆盖非空导出目录。
