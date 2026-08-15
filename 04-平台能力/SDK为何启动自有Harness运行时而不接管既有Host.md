---
title: SDK为何启动自有Harness运行时而不接管既有Host
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../scripts/build-exe-for-python-sdk.ts
  - ../../scripts/build-python-release.py
  - ../../scripts/release/verify-packed-install.ts
  - ../../scripts/check-macos-deployment-target.py
  - ../../examples/jsonrpc-agent/
  - ../../docs/user/guide/python-sdk.md
  - ../../docs/user/guide/python-sdk.zh.md
  - ../../packages/sdk/client/
  - ../../packages/sdk/protocol/
  - ../../packages/sdk/server/
  - ../../examples/jsonrpc-agent/tests/
  - ../../python/
---

# SDK为何启动自有Harness运行时而不接管既有Host

## 本页回答什么

应用程序想以 TypeScript SDK 调用 Agent 时，为什么它不是直接接管浏览器 Host 的一个会话？为什么一次 `run()` 不能被简单理解成“一条 prompt 对应一个最终答案”？本页解释 SDK 如何启动、拥有并释放一个 Harness 运行时子进程，以及为什么外部调用方必须尊重 Host 对会话事件和 Agent 空闲状态的权威。

## 业务结论

SDK 是自动化调用方与一套自有 Harness 运行时之间的 stdio JSON-RPC 客户端。调用方明确提供启动命令、环境和可选的工作区/模型路由参数；被启动进程自己的 Cordis 组合决定 Agent、工具、持久化、系统提示词、项目指令和权限政策。SDK 不附着到既有 Web Host，也不替运行时装配模型体验。

```mermaid
flowchart LR
  C["外部应用"] --> S["SDK Client"]
  S -->|"启动并拥有"| R["独立 Harness 运行时"]
  R --> H["Host：会话、Agent、工具、提示词"]
  S -->|"session/prompt"| H
  H -->|"已持久入队回执"| S
  H -->|"事件、状态、子 Agent 通知"| S
  S -->|"收敛自己的活动区间"| C
  S -->|"EOF → 终止 → 强杀"| R
```

这里有三份不同的事实，不能互相替代：消息已被持久接纳、某个 Agent 当前处于 idle、以及根会话在某段观察区间最后一条助手消息。SDK 把它们组合为方便的调用结果，但不会将其包装成 Host 对“这条答案只由这次 prompt 导致”的因果证明。

## 为什么“入队成功”不等于“任务完成”

`session/prompt` 返回的是用户消息已经入队的回执，而不是模型输出、回合结束或 Agent 完成。通知也可能在回执之前到达，因此 SDK 先确认匹配的持久 inbox 事实，再开始把根会话事件、Agent 状态与已发现子 Agent 的通知收敛为一次活动区间。

高层 `run()` 的结束边界是下一次整个根 Agent 变为空闲，而不是第一个模型步骤结束。期间可能发生重试、steering、动态上下文注入、工具调用或子 Agent 工作；便利字段 `finalResponse` 只是该区间根会话最后一个助手文本块。需要审计、分支或精确归因时，调用方应读取事件流而不是只依赖这个便利结果。

## 为什么子 Agent 观察需要保留谱系

运行时会广播多个会话的事件，SDK 不应假定它们都属于当前任务。客户端通过 `subagent.started` 和 `subagent.finished` 构建根会话及后代的谱系，只把根会话事件装入高层结果，同时仍把后代的原始通知保留给订阅者。

这种拆分避免两种错误：把不相关会话混入用户任务，或为了得到一个扁平结果而丢掉实际发生在哪个子会话的身份。谱系是观察范围，不是新的会话正本；真正的父子关系和事件仍由运行时日志拥有。

## 为什么协议只传输，不决定模型上下文

协议是一行一个 JSON-RPC 帧的调用方拥有流。它定义请求、响应、通知和错误的结构，却不组装 provider 请求或系统提示词。工作区、provider、model 和 `maxTokens` 是运行选择；人格、工具顺序、项目指令、技能与权限由被启动运行时的插件组合决定。

同样，协议 metadata、回执 ID、连接诊断和 SDK 侧超时都不进入模型消息。`messageId` 只标识被接纳的用户消息；`session.status` 只表达整个 Agent 的运行/空闲变化；两者都不自动说明某次模型调用已完成。

Server 也不会把整个 Host Service 集合公开出去。它只映射初始化路由、按会话入队和关闭三类稳定动作；Agent 创建、会话持久化、模型适配器、工具执行和事件记录仍留在 Host 内。对子 Agent 完成通知，Server 以 scope carrier 在接受 run 时记录的本地归属为准，不能按 provider 名称、child ID 或后来同名 Agent 猜测归属。

## 为什么超时和关闭必须分开

SDK 的请求超时只放弃本地等待和清理本地 pending 状态，服务端工作仍可继续；当前 wire 没有逐 prompt 取消或单会话关闭方法。若调用方必须终止工作，它需要关闭自己拥有的运行时，而不是把“本地等超时”写成“Agent 已取消”。

关闭遵守资源阶梯：先通过 EOF 给协议自然收尾机会，再在适用平台请求温和终止，最后才强制结束，并等待进程实际退出。stderr 只保留受限尾部用于诊断，不能污染 stdout 的协议帧；收到关闭动作也不等同于已经释放完成。

## 为什么 Python 版本仍不是“替你配置 Agent”的黑盒

Python SDK 沿用同一条 stdio JSON-RPC 线，但把本地 runtime 的定位、子进程管理和同步调用体验包进公开门面。若调用方没有显式指定 runtime、启动参数或非空的 `DSH_CORDIS_CONFIG`，它会把随包分发的默认配置路径显式传给 runtime；这是一项可观察、可覆盖的启动选择，而不是 runtime 在缺少配置时悄悄猜出一个 Agent。

生产分发将匹配平台的单文件 runtime 放进 wheel；仓库开发时才可明确选择 Node 闭包，自动选择只会查找生产 carrier。二者解决的是“如何获得可执行进程”，不是“哪些能力默认交给模型”：发行闭包中的 Agent、工具、权限、工作流和持久化依赖只是可被组合的候选项，实际人格、系统提示词、工作区指令、工具面和审批政策仍由那份 Cordis 配置决定。

构建脚本会针对 Linux/macOS 与 x64/arm64 形成目标闭包：Linux 检查目标架构的 node-pty addon，macOS 复制独立 spawn-helper；随后以 Mach-O 最低部署版本校验 wheel tag。这里的可验证只是构建规则，不能证明某份 wheel 已在目标机器运行。

Python SDK wheel 与按平台拆分的 runtime wheel还需要以同一版本发布，并分别检查载荷、许可证、平台标签和可执行位；JavaScript 包的 tarball 则可在工作区外的临时消费者中用普通 Node 探测入口。前者确认 Python 载体的交付边界，后者防止工作区解析掩盖漏打包；两种检查都不能替代 SDK 子进程、会话、真实模型或某个 wheel 已成功安装的证据。

随包默认配置不是二进制里的隐式行为。它明确列出 JSON-RPC server、Agent Spine、模型适配器、JSONL 持久化、checkpoint policy 和本地执行提供者，并可由调用方替换；`workspaceContext.maxBytes` 是配置声明的模型可见项目指令上限。即使该配置配置了本地 filesystem，也不能把它表述为已向模型开放通用文件工具：当前证据只支持它为项目指令加载提供文件能力，审批和沙箱政策仍须由其他组合项证明。

Python 的高层 `Session.run()` 同样先订阅会话及已知后代、等待与本次 `messageId` 匹配的持久 inbox 事实，再以根 Agent 回到 idle 作为观察区间的结束。它保留根会话事件，也单列后代通知；因此子 Agent 的输出既可被观察，又不能冒充根会话的最终回答。直接使用低层入队 API 的调用方只取得 `MessageId`，必须自行界定后续完成、超时和错误的含义。

Python 用户教程中的 `jsonrpc-agent/minimal` 只是一份明确收窄的示例组合：同一 session 可继续使用它自己的持久 Bash 环境，新 session 则形成独立任务；示例关闭压缩并使用裸本地文件系统与 `danger-full-access`，只适合可丢弃工作区或容器，且不支持 Windows PTY。它说明 SDK 调用方必须把 session 与执行环境的连续性一并看待，不代表所有 Python 配置都采用这些工具、权限或平台限制。

## 对 Agent、系统提示词与会话的影响

SDK 可以启动、观察和释放 Agent 运行时，但不决定模型为何这样回答。运行时的会话日志仍是输入接纳、事件、工具和最终消息的权威；系统提示词仍由 Agent Spine 和其插件贡献；SDK 的 Activity 区间只是调用方视角的有用投影。

这使同一 Agent 核心可以服务 Web、ACP、JSON-RPC 和 SDK 场景，而不为每个入口复制提示词、会话或执行循环。代价是外部调用方必须显式选择自己的部署配置，并理解 SDK 的结果语义不是单轮模型因果关系。

## 边界与限制

- SDK 启动并拥有新运行时，不是已运行 Web Host 的远程控制客户端。
- `run()` 的最终文本是便利投影，不承诺逐 prompt 因果归属。
- 协议通知默认不按调用方自动过滤；谱系筛选是 SDK 的客户端行为。
- 连接超时不是 Agent 取消；当前协议无逐 prompt cancel 或单 Session close。
- SDK 不创建系统提示词、工具 Schema、审批或凭据政策；它们属于运行时组合。
- 测试中的假运行时只验证传输、竞态和释放边界，不评价真实模型、工具或生产 Host。

## 与其他主题的关系

- [ACP为何只承载自动化而不复刻交互界面](../02-Agent运行机制/ACP为何只承载自动化而不复刻交互界面.md)解释另一条自动化入口为何坚持最小文本协议与已提交答案。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释 SDK 所消费的事件、请求头和助手消息为什么以会话日志为正本。
- [产品形态为何由Bundle组合而不是启动器硬编码](产品形态为何由Bundle组合而不是启动器硬编码.md)解释不同入口怎样复用 Agent Spine 而选择不同 Host、执行器和展示层。
- [远程API为何分开业务契约身份策略与传输](远程API为何分开业务契约身份策略与传输.md)解释浏览器 Host 网关的服务契约；它与 SDK 自有子进程不是同一连接模型。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`sdk/client/src/api.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/client/src/api.ts)、[`client.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/client/src/client.ts)、[`dispose.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/client/src/dispose.ts)及完整测试 | 自有子进程、入队回执到 idle 的活动区间、根/子 Agent 观察区别、协议竞态、受限诊断和阶梯式进程退出 |
| [`sdk/protocol/README.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/protocol/README.md)、[`transport.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/protocol/src/transport.ts)和[传输测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/protocol/tests/transport.spec.ts) | 一行一帧 JSON-RPC、调用方拥有流、请求/通知/错误语义、未过滤事件与无逐 prompt 取消的协议限制 |
| [`sdk/server/src/server.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/server/src/server.ts)及服务端测试 | 初始化、按 Session 入队、Host 事件/状态转发、本地子 Agent scope 归属和先响应/flush/释放再退出的服务端分工 |
| [`examples/jsonrpc-agent/tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/examples/jsonrpc-agent/tests) | 受控 JSON-RPC/SDK 回放将过程通知、最终结果和父子会话账本并列比较；固定模型流、脱敏 header 与样本用量不代表真实模型、完整提示词或生产权限。 |
| SDK Client/Protocol 的中英文 README 和双语一致性记录 | 对外接入语义、调用方责任与文档同等权威；不替代真实运行验证 |
| [`python`](https://github.com/deepseek-ai/deepseek-harness/tree/master/python) 中的 SDK、runtime、测试与双语文档 | Python 运行时的显式默认配置注入、根/后代会话观察、平台 wheel 与单文件 carrier、启动/关闭及诊断边界 |
| [Python SDK 用户教程](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/python-sdk.md)与[中文教程](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/python-sdk.zh.md) | 程序化 session 复用与持久 Bash 的关系，以及 minimal 示例的高权限、可丢弃工作区和 Windows PTY 限制；仅是该示例组合的使用契约。 |
