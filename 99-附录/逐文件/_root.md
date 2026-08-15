# _root 逐文件覆盖

本页由 `wiki/_ops/build-source-inventory.mjs` 生成。它是机器清单的可读派生视图，不承担业务结论。

| 文件 | 来源类型 | 要求 | 状态 | 业务主题 | 说明 |
|---|---|---|---|---|---|
| [.editorconfig](https://github.com/deepseek-ai/deepseek-harness/blob/master/.editorconfig) | configuration | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已完整读取；统一 LF 与结尾换行，支持跨主机稳定的字节比较、哈希与文档配对，不构成产品运行时行为。 |
| [.gitattributes](https://github.com/deepseek-ai/deepseek-harness/blob/master/.gitattributes) | configuration | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已完整读取；仓库文本 LF 规范与 i18n 配对合并驱动支持稳定比较，不证明翻译正确、同步或驱动已执行。 |
| [.gitignore](https://github.com/deepseek-ai/deepseek-harness/blob/master/.gitignore) | configuration | required | inspected | 00-阅读指南/证据与覆盖.md | 已完整读取；仅声明本地工件、会话、凭据与构建残留的版本控制排除范围。 |
| [.gitlab-ci.yml](https://github.com/deepseek-ai/deepseek-harness/blob/master/.gitlab-ci.yml) | configuration | required | synthesized | 04-平台能力/产品形态为何由Bundle组合而不是启动器硬编码.md、04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已完整读取；定义 Python SDK 与平台运行时按标签构建、验证和发布的流水线，未证明任一任务已执行或发布已完成。 |
| [.jscpd.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/.jscpd.json) | configuration | required | inspected | 00-阅读指南/证据与覆盖.md | 已完整读取；仅配置源文件重复检测的范围与排除项，不提供产品运行时结论。 |
| [.oxlintrc.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/.oxlintrc.json) | configuration | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已完整读取；定义仓库静态规则、类型感知检查与排除范围，配置不是检查通过记录。 |
| [.oxlintrc.staged.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/.oxlintrc.staged.json) | configuration | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已完整读取；定义暂存改动的快速静态检查配置，未产生检查结果。 |
| [.rgignore](https://github.com/deepseek-ai/deepseek-harness/blob/master/.rgignore) | configuration | required | synthesized | 00-阅读指南/证据与覆盖.md | 已完整读取；将归档 Agent Note 排除在常规全文搜索之外，强调历史记录不能充当当前事实。 |
| [AGENTS.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/AGENTS.md) | prompt-or-instructions | required | inspected | 00-阅读指南/证据与覆盖.md | 已完整读取；是当前工作区的开发与证据治理说明，不替代运行时实现、测试结果或产品事实。 |
| [BENCHMARK.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/BENCHMARK.md) | documentation-evidence | supporting | pending | — | — |
| [CLAUDE.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/CLAUDE.md) | prompt-or-instructions | required | inspected | 00-阅读指南/证据与覆盖.md | 已完整读取；仅为指向根 AGENTS.md 的别名文件，不新增独立产品或实现证据。 |
| [CONTRIBUTING.i18n.yaml](https://github.com/deepseek-ai/deepseek-harness/blob/master/CONTRIBUTING.i18n.yaml) | configuration | required | inspected | 00-阅读指南/证据与覆盖.md | 已完整读取；仅保存双语配对哈希，不能从文件名推断产品行为、实现、提案采纳状态或当前同步状态。 |
| [CONTRIBUTING.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/CONTRIBUTING.md) | documentation-evidence | supporting | pending | — | — |
| [CONTRIBUTING.zh.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/CONTRIBUTING.zh.md) | documentation-evidence | supporting | pending | — | — |
| [knip.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/knip.json) | configuration | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已完整读取；定义多工作区未使用代码/依赖检查的入口、项目范围与显式例外，未产生检查结果。 |
| [lefthook.yml](https://github.com/deepseek-ai/deepseek-harness/blob/master/lefthook.yml) | configuration | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已完整读取；定义提交和推送前的快速本地质量检查与再生成步骤，未执行这些检查。 |
| [package.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/package.json) | configuration | required | synthesized | 04-平台能力/产品形态为何由Bundle组合而不是启动器硬编码.md、04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已完整读取；定义工作区、构建面、质量门、发布和示例命令的组合入口，未执行任何命令。 |
| [pnpm-lock.yaml](https://github.com/deepseek-ai/deepseek-harness/blob/master/pnpm-lock.yaml) | dependency-lock | derivative | derivative | — | — |
| [pnpm-workspace.yaml](https://github.com/deepseek-ai/deepseek-harness/blob/master/pnpm-workspace.yaml) | configuration | required | synthesized | 04-平台能力/产品形态为何由Bundle组合而不是启动器硬编码.md、04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已读取；声明 workspace 解析、受控依赖构建脚本与 node-pty 补丁，不证明安装、构建或安全检查已通过。 |
| [pytest.ini](https://github.com/deepseek-ai/deepseek-harness/blob/master/pytest.ini) | configuration | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已读取；限定 Python 测试收集范围，不代表测试已经运行或通过。 |
| [README.i18n.yaml](https://github.com/deepseek-ai/deepseek-harness/blob/master/README.i18n.yaml) | configuration | required | inspected | 00-阅读指南/证据与覆盖.md | 已完整读取；仅保存双语 README 配对哈希，不能从中推断产品行为或当前同步状态。 |
| [README.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/README.md) | documentation-evidence | supporting | pending | — | — |
| [README.zh.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/README.zh.md) | documentation-evidence | supporting | pending | — | — |
| [THIRD_PARTY_NOTICES.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/THIRD_PARTY_NOTICES.md) | documentation-evidence | supporting | pending | — | — |
| [tsconfig.base.client.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/tsconfig.base.client.json) | configuration | required | synthesized | 06-客户端体验/Web界面为何由插件图装配而不是固定页面.md、04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已读取；客户端共享编译边界默认不注入 Node 类型，避免浏览器包无意依赖服务器运行时；不代表浏览器功能已构建或运行。 |
| [tsconfig.base.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/tsconfig.base.json) | configuration | required | synthesized | 04-平台能力/产品形态为何由Bundle组合而不是启动器硬编码.md、04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md、00-阅读指南/证据与覆盖.md | 已读取；统一源码平面和严格类型检查的基础配置，不代表运行时模块加载、产品能力或构建结果。 |
| [tsconfig.client.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/tsconfig.client.json) | configuration | required | synthesized | 06-客户端体验/Web界面为何由插件图装配而不是固定页面.md、04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已读取；将客户端测试聚合与 Host 聚合分开以避免跨面上下文类型冲突；不代表测试已执行或界面拥有所有被引用能力。 |
| [tsconfig.host.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/tsconfig.host.json) | configuration | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md、00-阅读指南/证据与覆盖.md | 已读取；Host 侧独立类型聚合验证服务协作，不代表被引用包已装配、测试通过或产品默认启用。 |
| [tsconfig.json](https://github.com/deepseek-ai/deepseek-harness/blob/master/tsconfig.json) | configuration | required | synthesized | 04-平台能力/产品形态为何由Bundle组合而不是启动器硬编码.md、00-阅读指南/证据与覆盖.md | 已读取；根解决方案明确分开 Host 与 Client 检查面，不是运行时产品组合或 Agent 行为证据。 |
| [tsdown.config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/tsdown.config.ts) | implementation | required | synthesized | 04-平台能力/产品形态为何由Bundle组合而不是启动器硬编码.md、06-客户端体验/Web界面为何由插件图装配而不是固定页面.md | 已读取；按 Host 与 Client 构建面组织产物和类型图生成，不证明实际构建产物或 Agent 已启动。 |
| [vitest.config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/vitest.config.ts) | implementation | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md、00-阅读指南/证据与覆盖.md | 已读取；定义常规测试、平台特例与覆盖率门禁，不代表测试已运行或覆盖率已经达标。 |
| [vitest.e2e.config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/vitest.e2e.config.ts) | implementation | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已读取；隔离真实 API 验证与凭据缺失时的自跳过策略，不代表凭据、真实模型调用或 E2E 通过。 |
| [vitest.shared.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/vitest.shared.ts) | implementation | required | inspected | 00-阅读指南/证据与覆盖.md | 已读取；测试运行时兼容层，无独立 Agent 或产品机制。 |
| [vitest.snapshot.config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/vitest.snapshot.config.ts) | implementation | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md | 已读取；配置 keyless 回放、真实录制与刷新分工，不代表 fixture 正确、录制成功或覆盖全部产品场景。 |
| [vitest.web-stress.config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/vitest.web-stress.config.ts) | implementation | required | inspected | 00-阅读指南/证据与覆盖.md | 已读取；手动 Web 压力诊断配置，不提供性能数据或验收结果。 |
| [vitest.web.config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/vitest.web.config.ts) | implementation | required | synthesized | 04-平台能力/可复现验证为何把真实装配固定模型流与故障输入分开.md、06-客户端体验/Web界面为何由插件图装配而不是固定页面.md | 已读取；隔离真实 Host、已构建客户端与 keyless Web 回放的浏览器验证通道，不代表浏览器或模型场景已通过。 |
| [vitest.web.perf.config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/vitest.web.perf.config.ts) | implementation | required | inspected | 00-阅读指南/证据与覆盖.md | 已读取；手动高基数 Web 性能诊断配置，不提供性能基线或通过结论。 |
