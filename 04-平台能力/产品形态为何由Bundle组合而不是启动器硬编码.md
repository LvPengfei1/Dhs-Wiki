---
title: 产品形态为何由 Bundle 组合而不是启动器硬编码
page_type: architecture
status: verified
updated: 2026-08-15
source_scope:
  - ../../pnpm-workspace.yaml
  - ../../patches/node-pty@1.1.0.patch
  - ../../scripts/build-exe-for-python-sdk.ts
  - ../../scripts/check-workspace-constraints.ts
  - ../../scripts/cordis-config-files.ts
  - ../../scripts/gen-cordis-catalog.ts
  - ../../scripts/gen-module-graph.ts
  - ../../tsconfig.base.json
  - ../../tsconfig.json
  - ../../tsdown.config.ts
  - ../../scripts/gen-config-catalog.ts
  - ../../scripts/gen-cordis-catalog-partition.spec.ts
  - ../../scripts/package-graph.ts
  - ../../scripts/release/
  - ../../scripts/publication-payload.ts
  - ../../scripts/publish-npm-baseline.ts
  - ../../scripts/rescope-vendor.ts
  - ../../scripts/verify-cordis-config.ts
  - ../../scripts/verify-runtime-closure.ts
  - ../../scripts/verify-vendored-links.ts
  - ../../scripts/wine-windows-gates.sh
  - ../../examples/
  - ../../.gitlab-ci.yml
  - ../../native/landlock-run/scripts/verify-entry-lib.mjs
  - ../../native/landlock-run/scripts/verify-launcher-binary.mjs
  - ../../native/landlock-run/scripts/verify-packed-install.mjs
  - ../../native/landlock-run/scripts/verify-release.mjs
  - ../../native/landlock-run/packages/linux-x64/
  - ../../native/landlock-run/scripts/assemble-prebuilds.mjs
  - ../../native/landlock-run/scripts/github-matrix.mjs
  - ../../native/landlock-run/scripts/pack-release.mjs
  - ../../native/landlock-run/scripts/publish-release.mjs
  - ../../native/landlock-run/scripts/repo.mjs
  - ../../.github/workflows/release.yml
  - ../../.github/workflows/release-vendor.yml
  - ../../.github/workflows/build-exe-for-python-sdk.yml
  - ../../.github/workflows/python-release.yml
  - ../../packages/bundle/
  - ../../.agents/notes/implemented/architecture/2026-08-05-profile-plugin-bundles.md
  - ../../.agents/notes/implemented/architecture/2026-08-06-app-owned-command-line.md
  - ../../.agents/notes/implemented/architecture/2026-08-09-headless-direct-core-entry-point.md
  - ../../.agents/notes/implemented/architecture/2026-08-10-host-plane-ownership-after-presets.md
  - ../../apps/web/
  - ../../apps/cli/
  - ../../examples/headless-agent/
  - ../../examples/headless-agent/tests/snapshots/startup-activation-error/stderr.expected.txt
  - ../../examples/headless-agent/tests/fixtures/startup-activation-error/
  - ../../examples/acp-agent/package.json
  - ../../examples/acp-agent/cordis-tools.cordis.yml
  - ../../examples/acp-agent/cordis.snapshot.yml
  - ../../examples/acp-agent/cordis.yml
---

# 产品形态为何由 Bundle 组合而不是启动器硬编码

## 本页回答什么

本页解释 DeepSeek Harness 为什么把 Base、Headless 和 Web App 做成可安装的 Bundle Patch，而不是让 `dsh` 启动器用分支硬编码三套应用；共同能力、一次性任务和浏览器表层怎样分层；应用参数、Agent Preset、宿主服务、提示词、网络信任和退出语义分别归谁所有。`packages/bundle/` 的 Patch、运行插件、配置和全部测试已完成逐文件核验。

## Bundle 表达的是“产品装配”，不是代码模块

一个产品形态不只是调用哪个入口函数。它决定模型适配器、持久化、工具、权限、提示词、Host、浏览器插件、启动参数和退出方式怎样共同出现。若这些选择散落在启动器条件分支里，树外产品每增加一个参数或替换一项能力，都必须修改中央 CLI。

Bundle 因而是声明了 `dsh.bundle.patch` 的 npm 包。它的主体是一组按行标识操作配置树的 Patch；有些 Bundle 还附带由 Patch 挂载的少量运行粘合插件。Profile 从空树开始，先应用 Base，再应用形态 Bundle 和用户 Patch。启动器只选择 Profile、传入 Patch 与宿主事实，不理解某个产品需要哪些行。

在 `dsh` 的产品管理入口中，已安装依赖也不会自动改变这种组合：只有显式声明 Bundle Patch 的包才会被同步进 Profile 的 Bundle 层。Web 与 Headless 的差异因此来自可追踪的能力组合，而不是启动器隐藏某个 UI 或 Agent 分支；这类 Profile 装配是操作者动作，不能作为 Agent 已自行安装能力的证据。

```mermaid
flowchart TB
  E["空配置树"] --> B["Base Bundle<br/>共同 Agent 核心"]
  B --> H["Headless Bundle<br/>一次性本地任务"]
  B --> W["Web App Bundle<br/>Host + API + 浏览器表层"]
  H --> U1["用户 Profile Patch"]
  W --> U2["用户 Profile Patch"]
  U1 --> A1["Loader 按服务依赖激活"]
  U2 --> A2["Loader 按服务依赖激活"]
```

## 为什么 Base 只放共同骨架

Base 在空根上一次性插入所有正式形态共享的核心：模型路由与默认选择、Session 和持久化、工具注册表、权限与文件沙箱、Shell、设置与凭据、压缩、Token 计量、反馈、Job、技能、Web 搜索、Subagent/Workflow 接缝、遥测以及运行时诊断。它不创建启动 Agent，也不选择浏览器或一次性输出协议。

Base 包没有运行 API，空的模块导出是有意的。Profile 组合器从 manifest 找到 Patch 文件，不能通过导入代码“碰巧”发现配置。它的不变量 companion 也不检查运行服务，因为静态 Patch 行的业务关系由各被挂载包自己拥有。

形态相关值必须留给后续 Bundle。Patch 覆盖一行时会替换整份 `config`，不会深度合并；因此某个模式要改变一行，就要完整重述它仍需保留的字段。这样一条配置事实最多位于共同层、一个模式层和用户层，避免零散字段在多层合并后失去所有者。

Patch 中的行顺序主要服务阅读，真正激活依赖由 Cordis 服务可用性决定。读者不能把 YAML 先后误写成加载时序；需要等待另一个事实的行必须声明 `inject`。

配置发现也只把明确的 Cordis YAML 当成运行输入，双语配对记录不是另一份可加载配置。静态验证进一步要求每个插件只在 Host 或单个 Session Preset 的一个平面活跃，且浏览器包的客户端导出与其声明的浏览器半边一致。它们防止同一能力被两次挂载、或看似可导入却从未进入浏览器图；这些都是组合前检查，不证明任一 Profile 已经启动。

## 为什么平台差异也放在共同层显式门控

Base 同时声明 Bash 与 PowerShell 两套对称行，再用宿主平台表达式保证正常组合只激活一套。Windows 启用 PowerShell 工具与 ACL 受限执行链，非 Windows 启用 Bash；文件沙箱、权限预设和审批服务在两边保持同一业务入口。

这比启动器按平台偷偷拼另一棵树更可检查：配置导出能看见双方及禁用原因，用户覆盖也必须完整处理执行器与工具的成对关系。两个执行器注册同一 Shell 服务，半套恢复会在加载时因冲突失败，而不是悄悄出现混合状态。

## Headless 为什么直接驱动核心 Agent

Headless 的业务合同是：接收一个本地任务，输出最终助手文本，以完成状态决定进程退出码，成功时 stderr 为空，并且不打开监听端口。为满足这个合同，它只叠加 Base 和 Headless，不挂载 Host、ApiProxy、HTTP、Web Runtime 或任何浏览器插件。

Headless Bundle 补上编码 Agent persona、可选 Code Mode 呈现和代码工作线程，关闭共享 HMR，再挂载命令行提供方与一次性 Runner。Code Mode 和 Session 持久化属于 Agent 执行能力，不属于 Web，所以没有浏览器也照常存在。

Runner 等整棵 Loader 树结算后才创建 Agent，读取与 Web 新建会话相同的默认模型服务，创建一个全新持久 Session，并把任务作为普通用户消息提交。它在任务前后都等待 Agent 空闲，锚定自己拥有的事件区间，执行 Session flush 后从耐久事件中取最后一条非空助手文本和最终 `turn/end`。

随附的 headless 示例并不是又一套固定产品，而是把同一基础树按需求叠加高级 Code/Cordis、目标、PTY、压缩、凭据或 E2B 执行底座的参考组合。无密钥 snapshot 用 replay 模型替换真实模型服务，并为稳定复放调整持久化或阈值；这说明可复放场景应隔离密钥、网络和模型不确定性，不能把其中的测试阈值、模型注释或终端输出上限误作生产默认。

其中 persona 是可追踪的角色输入，例如要求编码 Agent 验证代码或测试并简洁如实回答，但它不等于最终完整系统提示词。工具观察规则、沙箱、子 Agent 深度、执行超时、凭据解析和实际文件影响仍由各插件与运行时政策强制。E2B 示例是将执行底座换为远端环境的 POC，且配置可显式使用最宽沙箱模式，不能写成天然安全隔离承诺。

只有最终原因是 `completed` 才请求退出码 0；模型终止错误会把耐久的错误码和消息写入 stderr，取消、无回合或其他未完成状态返回 1。退出请求由启动器提供的 `appExit` 承担，Runner 不直接杀进程，因此根配置树仍有机会完成有界释放。

这个路径故意不借 ApiProxy 或内存 API 客户端“绕一圈”。本地一次性产品没有客户端边界，强行经过远程协议只会让核心任务依赖无关 Host，同时把协议测试需求伪装成产品架构。

## Web App 为什么既有 Patch 又有运行粘合插件

Web Bundle 的 Patch 插入浏览器产品所需的持久领域、Workspace、Session 投影缓存、消息反馈、导出、统计、目录选择、插件清单、ApiProxy、HTTP 服务、客户端模块与完整 UI 插件名录。运行粘合插件只处理配置行难以表达的装配事实：解析已构建前端入口、占用静态回退席位、采样绑定后的 LAN 信息、发布 Web Runtime 值、注册 Web 提示词和 Shell 变量，以及打印就绪 URL。

前端 `dist` 是发行装配事实，不是用户可随意指定的路径。运行插件通过前端包的 exports 解析它；未构建时明确给出构建提示，不退回源码服务。这样生产表层不会因开发目录恰好存在而悄悄改变交付模式。

`apps/web` 进一步把这层界限落实为一个极薄的可发布浏览器壳：静态 HTML 只提供根节点、标题、PWA 展示元数据和入口脚本；入口只把根节点交给通用的 `AppWebEntry`。它既不选择 Agent、Session、模型、工具或系统提示词，也不自行取得 Host 运行配置。PWA 清单只说明可安装和全屏展示，不能推导为离线 Agent、认证或缓存能力。

浏览器构建还为 `node:module` 设置故障即显式的替身；若浏览器代码意外依赖 `createRequire`，它立即失败而不是伪造 Node 兼容层。这样产品组合的 Node/Host 责任不会悄悄泄漏到浏览器发布物中。

URL 行是给用户和监督程序的就绪信号，不是普通日志。Web Runtime 必须等待整个 Loader 树结算后才打印；若兄弟 API 行失败、启动被释放或服务已消失，就保持安静，避免公告一个立即死亡的地址。LAN 展示与 API 信任栅栏复用同一次启动快照，防止展示地址和准入地址各自采样后漂移。

## 应用参数为何由应用自己解析

启动器只解析 Profile、Patch 和配置导出等自身参数，把剩余参数作为不可变快照交给配置树。Headless 自己声明任务位置参数与帮助；Web 自己声明 `--host`、`--port`、可重复的 `--trusted-host` 和帮助。树外 Bundle 也能用同一普通插件机制增加自己的参数，无需中央 CLI 认识它。

命令行提供方解析成功后发布普通服务，消费行通过 `inject` 等待它，并在自己的惰性配置表达式中读取值。`--help` 或使用错误不会发布服务，因此依赖端口或 Runner 的行保持 pending，进程可以在未启动产品副作用的情况下有界退出。

当前 Web CLI 有意拒绝 `--host 0.0.0.0`，因为该表层能驱动 Bash 等远程代码执行能力，却尚无远程部署认证。Web Runtime 仍能处理全接口绑定，供明确修改组合的部署使用；此时它采样外部 IPv4 并与显式可信 authority 一起交给连接层。该 Host/Origin 栅栏防浏览器混淆代理与 DNS 重绑定，不等于身份认证。

## Web 为什么要区分宿主平面与 Agent 平面

浏览器进程同时服务多个 Session，每个 Session 又可能选择不同 Agent Preset。模型可见的工具、提示词、技能提供方、压缩后端和委派工具应由 Preset 进入该 Agent 的作用域；否则一个 Session 的选择会改变另一个 Session 的请求面。

Web Patch 因而禁用 Base 中对应的全局模型行，让 Preset 挂载每 Agent 版本。但进程级注册表和被 Host 远程接口读取的服务必须留在宿主：Job、Goal、Subagent、Token Meter、Session Projection、Shell 环境等要么按 Agent/Session 自己分键，要么被 Agent 外部消费，要么向全进程表注册。把它们复制进 Preset 会导致 Host 看不见、跨 Session 冲突或能力取决于某个 Preset 是否碰巧先挂载。

判断标准不是“这项能力是否与 Agent 有关”，而是“谁读取它、它注册到哪个范围、状态用什么键隔离”。模型调用的 `job_*` 工具属于 Agent 平面，Job Registry 本身属于宿主；压缩后端可由 Preset 选择，Token 计量和投影注册仍属于宿主。

## 三种产品形态怎样影响系统提示词

Base 只提供无 persona 的共同提示词基座，让模式 Bundle 或 Preset 决定真实身份。Headless 与 Web 都提供编码 Agent persona，其中模型名和 Session 工作目录在组装时解析；Runner 自身不额外写提示词，因此不会把一次性进程细节塞进模型前缀。

Web 在 `surfaceContext` 开启时增加两类稳定事实：`harness:source` 区分 Harness 实现检出与用户工作目录，`app:web-surface` 说明用户正在通过现有 Web GUI 交互、无隐式 DOM/路由/截图上下文、怎样更新该 GUI以及不要擅自启动替代服务器。它还把规范本地地址作为 `DSH_WEB_URL` 注入受管 Shell 环境。

这些信息属于表层而非全局 Agent 身份。关闭 `surfaceContext` 时，源码段、Web 段和 Shell 变量都不注册；完整 Prompt Preset 也可以替换模型提示集合，而宿主仍能保留其进程级运行事实。

Web URL 与端口在启动后保持稳定，所以每进程只增加固定提示词和环境说明；跨回合不会持续改变 KV Cache。Bundle 自身不直接计量 Token，具体提示段与工具 SDK 的成本仍由对应消费方承担。

## 为什么 Bundle 不拥有所有运行时不变量

Base 是静态行载体，没有自己的服务或可变关系。Headless 的可观察承诺发生在 stdout、stderr、耐久 Session 和进程退出之间，由真实驱动与进程验收证明。Web Runtime 的提示词、Shell 变量和静态回退席位都通过各自注册表的 disposer 生命周期维护。

因此三个 invariant companion 都不制造“插件已挂载”式形式检查。各能力包检查自己的事件和状态关系，Bundle 测试则验证 Patch 可解析、关键行存在、平台门控对称、命令行依赖顺序、一次性输出合同、Web 就绪与运行粘合。

## 为什么发布候选也要按实际组合验证

发布物不能只证明源码能编译。DSH 的 packages 与 apps 会连同本地打包的 vendor 依赖和 Landlock 入口在干净安装中被消费，重命名的 Cordis vendor 包则保留自己的发行线；Python runtime 与 SDK 又需要分别核对平台 wheel、工件集合和发布顺序。这样“由哪些 Bundle、二进制和本地依赖共同组成一个可交付产品”仍是一项可检查的事实，而不是由发布机器即时从外部仓库猜出。

工作区清单将发布成员、受许可的依赖构建脚本与 node-pty 补丁写成安装时的明确输入；约束校验再核对包层级、发布负载、版本、ESM、Cordis peer 和 workspace 引用。Python wheel 的 SEA 构建会物化一个无符号链接的 Node 闭包，并针对目标平台处理 node-pty helper。它们共同固定候选由什么装配，不把安装、构建或发布是否成功改写成配置事实。

根类型与构建配置同样把 Host、Client 和类型目录的职责分开；配置目录再静态区分可直接加载的插件、无配置插件、能力 seam 与普通库，并核对可见的注入与 schema 信息。它们帮助部署者辨认“可以怎么组合”，但配置条目或目录出现不等于某个 Bundle 已启用、某项服务已激活，或模型已经看到相关能力。

可执行 runtime 还要在发布视图中显式带齐可达包的 peer 依赖；vendor 包则必须从工作区链接解析，不能让同名 registry 副本在框架内部形成第二套运行时。隔离快照中的 Windows 构建/站点门属于平台验证编排。三者都说明交付物应怎样被检验，不说明依赖闭包、Windows 构建、网站或产品运行已经成功。

发行也不把所有包当作同一种候选：Harness 家族共享版本与 tag，vendor 家族保留各自版本线；两者都先按内部依赖确定发布顺序。候选 tarball 记录来源提交、版本、registry、哈希和完整性，再到隔离消费者目录做安装与入口 smoke，最后才允许对 registry 的同一字节进行发布或核验。该流程定义了发布证据如何连贯，不表示本次已产生、安装或发布任何包。

上述工作流只说明候选应如何生成与验证，不说明某个 tarball、wheel 或版本已经构建、安装或公开发布。

## 边界与失败方式

- Patch 覆盖替换整行 `config`；用户覆盖若漏掉字段或惰性表达式，会连同模式默认和命令行优先级一起删除。
- Base 声明共同默认，不代表每个模式都激活所有模型可见行；Web 会把 Agent 平面交给 Preset。
- Headless 只处理一个任务，没有交互式追问输入界面；Agent 在该任务内可以执行多步骤和工具调用，但进程只打印最终非空助手文本。
- Headless Session 已持久化，但 Runner 输出只汇总自己锚定的事件区间，不打印启动前历史。
- Web 前端必须已经构建，没有源码服务回退；共享模块 HMR 当前在 Bundle Patch 中关闭，客户端插件重载接收链保持挂载但需要外部构建 watcher 产生新 Bundle。
- Web CLI 当前只安全支持回环绑定；自定义组合可以扩大可达性，但 Host 信任栅栏不是认证，远程暴露需要额外部署防护。
- `lanAddresses` 是启动快照，网卡变化不会自动重新公告。
- `--help` 会让依赖应用参数服务的行保持 pending，但并不保证所有无关兄弟行从未短暂激活；根释放仍负责清理。
- Bundle 行顺序不承诺激活顺序，必须依靠服务注入和整树结算表达时序。

## 与其他主题的关系

- [应用启动为何是配置树的事务而不是入口脚本](应用启动为何是配置树的事务而不是入口脚本.md)解释 Profile、Bundle、用户 Patch、环境和命令行怎样成为一棵可回滚应用树。
- [Agent 是持续工作单元](../02-Agent运行机制/Agent是持续工作单元.md)解释 Headless Runner 为何必须等待 Agent 完全空闲，而不是只等一次模型响应。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释 Headless 为什么从 flush 后的耐久事件判断文本与退出状态。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释 persona、源码位置和 Web 表层事实怎样按所有者进入请求头。
- [Code Mode 为何让程序编排仍服从工具治理](CodeMode为何让程序编排仍服从工具治理.md)解释两个形态共同挂载的代码运行能力为何不属于 Web。
- [默认模型为何只影响尚未绑定的 Agent](../05-模型与上下文/默认模型为何只影响尚未绑定的Agent.md)解释 Headless 与 Web 新建 Agent 为什么共享同一默认选择服务。
- [运行时不变量为何由业务所有者定义](运行时不变量为何由业务所有者定义.md)解释 Bundle companion 为何不检查静态接线事实。

## 源码证据

| 来源 | 支持范围 |
|---|---|
| [`bundle/README.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/README.md) | Bundle manifest、Patch 主体、Base/Web/Headless 三种角色和树外安装方向 |
| [`base/cordis.patch.yml`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/base/cordis.patch.yml) | 共同核心行、平台双 Shell 门控、默认模型、持久化、权限、工具、提示词中性值和宿主服务 |
| [`base/package.json`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/base/package.json)及[Bundle 测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/base/tests/base.spec.ts) | 安装闭包、manifest Patch 入口、空根插入、关键行与对称平台表达式 |
| [`base/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/base/src/index.ts)及[`invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/base/src/invariant.ts) | 无运行 API、静态 Patch 载体和不伪造运行时关系 |
| [`headless/cordis.patch.yml`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/cordis.patch.yml) | 一次性 persona、HMR 关闭、Code Runtime、命令行提供方与直接 Runner 组合 |
| [`headless/src/startup.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/src/startup.ts)及[启动测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/tests/startup.spec.ts) | 应用自有任务参数、帮助/错误、普通服务发布和依赖行 pending |
| [`headless/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/src/index.ts)及[Runner 测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/tests/headless.spec.ts) | 默认模型、持久 Agent、空闲区间、flush、最终文本、错误流、退出映射和释放竞态 |
| [`web-app/cordis.patch.yml`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/cordis.patch.yml) | Web Host、API、存储、投影、浏览器名录、Agent Preset 与宿主/Agent 平面分界 |
| [`web-app/src/startup.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/src/startup.ts)及[启动测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/tests/startup.spec.ts) | Web flags、回环安全政策、端口校验、帮助无服务器和惰性配置释放 |
| [`web-app/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/src/index.ts)及[运行测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/tests/web-app.spec.ts) | 前端 dist、静态回退席位、Web Runtime、提示词、Shell 变量、Loader 就绪和 URL 打印 |
| [`apps/web`](https://github.com/deepseek-ai/deepseek-harness/tree/master/apps/web)的入口与发布描述 | 静态浏览器壳、通用入口交接、PWA 展示元数据与浏览器拒绝 Node 模块回退的发行边界 |
| [`apps/cli/package.json`](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/package.json)、[`plugin.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/src/plugin.ts)及[构建启动场景](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/tests/built-bin.e2e.ts) | `dsh` 的 Profile 入口、声明式 Bundle 同步，以及 Web/Headless 作为不同能力树的可观察证据 |
| [`apps/cli/composition.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/composition.md) | Base 先行、表层与用户 Profile 再覆盖的生成组合清单；它是来源索引，不是实际活跃工具目录或运行调用图 |
| [`examples/headless-agent`](https://github.com/deepseek-ai/deepseek-harness/tree/master/examples/headless-agent)的组合与 snapshot 配置 | 高级、目标、PTY、压缩、凭据与 E2B 作为基础 Headless 树的独立叠加层，以及 replay 复放与生产运行的证据边界 |
| [Headless 启动激活错误快照](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/snapshots/startup-activation-error/stderr.expected.txt) | 组合激活在 Agent 接受任务前暴露 loader 与入口链路的受控诊断基线；不代表当前启动状态或所有插件错误格式 |
| [启动激活错误夹具](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/fixtures/startup-activation-error/activation-error.mjs)及[最小组合](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/fixtures/startup-activation-error/cordis.yml) | 通过明确失败的激活叶子隔离“组合未能启动”与“模型回合失败”；固定异常、entry 名和栈只服务受控诊断 |
| [可信 Host 测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/tests/trusted-hosts.spec.ts) | 全接口组合下 LAN IPv4 单次采样、显式 authority 合并和回环无派生地址 |
| [`apps/cli/tsconfig.json`](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/tsconfig.json)与[`tsdown.config.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/tsdown.config.ts) | CLI 通过共享编译引用与单一 ESM 入口交接 Base、Web、Headless 等组合能力；配置不证明二进制已生成或已启动。 |
| [Landlock entry、platform binary、packed install 与 release 验证脚本](https://github.com/deepseek-ai/deepseek-harness/tree/master/native/landlock-run/scripts) | 可分发 native 运行器要求入口编译产物、架构匹配的预构建、离线安装可执行性和版本/标签一致；脚本定义发布物验收条件，不证明任何包已发布。 |
| [产品与 Python 发布工作流](https://github.com/deepseek-ai/deepseek-harness/blob/master/.github/workflows/release.yml)、[vendor 发布工作流](https://github.com/deepseek-ai/deepseek-harness/blob/master/.github/workflows/release-vendor.yml)、[runtime 构建](https://github.com/deepseek-ai/deepseek-harness/blob/master/.github/workflows/build-exe-for-python-sdk.yml)、[Python 发布工作流](https://github.com/deepseek-ai/deepseek-harness/blob/master/.github/workflows/python-release.yml)和[GitLab Python 发布流水线](https://github.com/deepseek-ai/deepseek-harness/blob/master/.gitlab-ci.yml) | pack 后安装、vendor 发行隔离、平台 runtime wheel 与 SDK 的工件/顺序治理；只定义验证和发布流程，不证明实际交付已经发生。 |
| [Profile Bundle 设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-05-profile-plugin-bundles.md) | 空树组合、manifest 入口、层次覆盖和启动器去产品知识的依据 |
| [应用自有命令行设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-06-app-owned-command-line.md) | argv 交接、普通服务、Loader 惰性表达式、帮助/错误和树外应用扩展依据 |
| [Headless 直接入口设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-09-headless-direct-core-entry-point.md) | 无 Host/HTTP、耐久完成、共享默认模型、stdout/stderr 与退出合同 |
| [Preset 后宿主平面归属设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-10-host-plane-ownership-after-presets.md) | Token Meter、投影、宿主读者和未加入 Preset Agent 的范围依据 |
| [浏览器信任边界设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-28-api-browser-trust-boundary.md) | `/api` 媒体类型与 authority 栅栏、LAN/显式可信 Host 及非认证边界 |
| [Web Agent 运行上下文修复](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-07-28-web-agent-runtime-context.md) | persona、工作目录、源码检出、Web GUI 指代和无隐式页面状态的提示词依据 |
