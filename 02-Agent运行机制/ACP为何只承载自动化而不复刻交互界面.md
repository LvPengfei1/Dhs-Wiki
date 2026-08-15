---
title: ACP为何只承载自动化而不复刻交互界面
page_type: principle
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/acp/
  - ../../examples/acp-agent/
  - ../../examples/acp-agent/tests/acp.e2e.ts
  - ../../examples/acp-agent/tests/escalation.e2e.ts
  - ../../packages/examples/acp-demo/
  - ../../examples/acp-agent/tests/snapshots/bash-spill/
  - ../../examples/acp-agent/tests/snapshots/background-job-admission/
  - ../../examples/acp-agent/tests/snapshots/bash-tool-turn/
  - ../../examples/acp-agent/tests/snapshots/both-mode-turn/
  - ../../examples/acp-agent/tests/snapshots/code-mode-turn/
  - ../../examples/acp-agent/tests/snapshots/hook-codex-promptsubmit-context/
  - ../../examples/acp-agent/tests/snapshots/hook-codex-posttool-context/
  - ../../examples/acp-agent/tests/snapshots/hook-cc-promptsubmit-context/
  - ../../examples/acp-agent/tests/snapshots/hook-cc-posttool-context/
---

# ACP 为何只承载自动化而不复刻交互界面

## 本页回答什么

Agent Client Protocol 可以承载编辑器、终端、工具卡片、计划、模型选择和会话导航，但 DeepSeek Harness 的 ACP 服务刻意只保留新建 Session、文本提示、已提交答案、一次性审批、取消和连接级清理。本页解释为什么 ACP 是程序化客户端驱动 Agent 的互操作传输，不是第二套 Web/TUI；一条 prompt 为什么不能简单等同于一个模型 turn；多 Session 怎样在同一 stdio 连接上保持身份、输出、取消和权限隔离；以及断连时为什么必须先停止自有 Agent，再清理可继续的子 Agent 森林。

## 业务位置

ACP 服务把 `ctx.agents` 的稳定行为翻译为 JSON-RPC stdio，使父 Agent、自动化控制器或其他兼容客户端能够启动一个 Harness 子进程并驱动其中的 Agent。它是传输适配器，不创建新的 Agent 能力接缝：Session 日志、系统提示词、工具、审批、模型路由和 Agent Loop 仍由原有产品主干执行，ACP 只在协议边界收发有限消息。

相反方向的 `subagent-acp` 是 ACP 客户端和 Subagent 提供方，属于子 Agent 家族。服务端回答 `initialize/newSession/prompt`，客户端调用这些方法并把子进程的最终答案投影回父任务；两者共享标准协议，但拥有相反角色和不同生命周期。

## 为什么是“自动化最小集”

早期 ACP 桥曾翻译工具卡片、终端元数据、diff、计划、标题、推理、命令、模式、模型和权限选择器、会话导航及人工询问。这实际上形成了第二套交互产品：Web/TUI 和 ACP 编辑器桥必须同时解释每一种业务事件、展示意图与人类工作流，协议层也被迫依赖 UI、持久查询和编辑器约定。

现行边界只保留自动控制者真正需要的闭环：协商版本、创建全新 Agent、发送基线文本、接收提交后的助手答案、取消指定 Agent、用机器政策回答一次性权限请求，以及在连接结束时释放自有资源。会话加载、列表、恢复、删除、fork、命令、模式、模型选择、计划评审、人工补充问题、工具展示、标题和使用量都由 Host API 或交互客户端拥有。

```mermaid
flowchart LR
  C["程序化 ACP 客户端"] -->|"newSession / prompt / cancel"| B["ACP 自动化桥"]
  B --> A["Harness Agent 与 Session"]
  A -->|"已提交 assistant/message"| B
  B -->|"agent_message_chunk"| C
  A -->|"一次性 approval/request"| B
  B -->|"allow once / reject once / cancelled"| A
  A -. "推理、工具、计划、标题、原始增量" .-> L["Session 日志与其他界面"]
```

这一收缩不是协议能力不足，而是所有权选择。程序客户端若需要详细审计，可以读取持久日志或使用更丰富 Host API；ACP 不应为了显示这些信息而重新定义工具卡、会话浏览或人类交互语义。

## 示例配置如何验证不同自动化场景

ACP 示例把一个基础 Agent 树按场景叠加能力，而不是复制出多套协议实现。`advanced` 和 `both-mode` 同时保留原生工具与 `run_code`/SDK 的程序化入口；`agent-instructions` 将项目根与用户级指令来源限定在临时工作范围，避免测试意外吸收操作者机器上的环境；后台任务场景尝试以每个精确 owner 最多一个并发任务表达资源准入；child-question 场景则要求运行时在开始任何 UI 等待前拒绝子 Agent 的提问。

这里应以执行事实而非场景文案为准。一份已保存的后台准入 fixture 与其输入/回放目标相反：第二项任务在日志中显示为启动，随后外部文件检查失败；因此它不能被拿来证明限额已经正确拒绝。相对地，大 Bash 输出的 fixture 说明 ACP 公共流可以只交付最终文本，而完整输出片段、省略事实和临时结果线索留在会话记录中。自动化客户端若需要判断执行是否发生，必须观察持久工具结果和外部状态，不能把最终 `stdout` 文本当作充分证据。

每个 snapshot 组合以回放模型替代真实 DeepSeek 适配器，并尽量保留同一人格和能力拓扑。它验证的是“替换模型服务后仍能复放同一业务场景”，而不是承诺真实模型输出完全一致，也不能由 YAML 推导最终系统提示词的拼接顺序、具体 token、所有权限行为或所有插件的内部实现。

这组场景再次说明 ACP 的职责是让外部自动化驱动已经组合好的 Agent：系统人格可保持稳定，工具面、工作区指令来源、后台任务准入和人机交互资格则由可追踪的组合决定。配置本身不是 Agent 在运行中自我安装能力的证据。

## 协议为何只声明基线能力

`initialize` 只声明文本和资源链接基线，不声明图像、音频、嵌入资源、Session 管理、编辑器、终端、文件系统或 MCP 能力，也不声明认证方法。`session/new` 只接受一个绝对主 `cwd`；空的附加目录和 MCP 列表可以兼容协议结构，非空值明确拒绝。这样客户端不会基于一个实际不存在的能力开始工作，再在执行中得到模糊失败。

每个新 Session 创建一个独立 Agent，工作区直接写入 Session header，不在桥里维护第二份 cwd。provider 和 model 是部署给新 Agent 的可选初值；缺失时保留为空，允许其他 `agent/request` 监听器或默认模型服务在真实请求边界提供目标。ACP 不公布模型目录或选择器，因为自动化部署拥有固定目标，交互式模型选择属于前端。

`session/prompt` 仅接受 text 与 resource_link。文本块按线序原样拼成一条用户消息；资源链接变成明确的 `[resource_link name=… uri=…]` 文本引用，桥不替模型读取内容。空白输入、图片、音频或嵌入资源在打开 turn 前失败，避免一边宣称不支持、一边悄悄丢弃模型上下文。

协议版本、客户端能力、Session id 和权限选项都不进入模型消息。新用户文本正常追加到 Session 历史，Token 成本取决于内容；它位于既有前缀之后，不因 ACP 包装破坏 KV Cache。

## 为什么只发送已提交答案

桥监听持久 `assistant/message`，把其中每个非空文本块作为 `agent_message_chunk` 通知；图像结果只发送附件占位文本。它不转发模型提供方的原始 token delta、推理块、工具调用、计划、标题、重试标记或终端呈现。

只传已提交消息牺牲逐 token 低延迟，换来明确的自动化结果边界。提供方可能先流出部分文本后失败，重试也可能产生多个未采用尝试；若桥直接转发原始增量，父自动化会收到最终 Session 从未承认的内容，也无法知道该怎样撤回。以提交事件为准，失败 turn 的 `partial` 永远不会泄漏为结果，重试只暴露最终被接受的消息。

工具和推理仍写在 Session 日志中，故不是被系统丢失；只是 ACP 结果面不把执行轨迹当作答案。父 Agent 通过 ACP 子进程委派时通常只需要子 Agent 的最终文本，这也避免把子工具卡和人类展示结构耦合到父协议。

## 一条 prompt 为什么等待整个 Agent 空闲

ACP 要求 prompt 返回 `stopReason`，但 Harness 的 Agent 可以在首个关联 turn 后继续发生重试、steering、插件注入或目标续行。桥先为用户消息建立 in-flight 槽位，通过 `agent/inbox/claimed` 把该消息关联到实际 turn；关联 turn 的模型错误会立即拒绝 prompt，其他 turn/end 只记录候选结局，最终等 `agent.whenIdle()` 证明整个 Agent 静止后才结算。

因此 ACP 的 `stopReason` 是本次自动化调用在 Agent 静止边界上的结果，不冒充某个模型 turn 的精确结束原因。正常静止报告 `end_turn`；即使关联 turn 因 max tokens 结束，只要 Agent 已完成自身后续处理，也映射为 prompt 级 `end_turn`。只有客户端显式 `session/cancel`、桥释放，或消息在获得 turn 前被准入流程移除，才报告 `cancelled`。Hook 或其他所有者取消 Agent 而 ACP 客户端没有发 cancel，视为普通静止并返回 `end_turn`。

每 Session 只允许一个 in-flight prompt，防止两次 RPC 争夺同一 Agent 队列结算槽位；不同 Session 各自有槽位，可以并发。同步发送失败或 Agent 已被其他插件释放时必须清空槽位，后续请求不能永久被“已有 prompt”卡死。晚到的旧 turn/end 也不能结算取消后发起的新 prompt，相关性依赖消息 id、实际 turn 和槽位对象共同判断。

## 多 Session 怎样隔离

一个 ACP 连接可以同时拥有多个 Session，桥用品牌化 SessionId 映射记录，每条记录保存确切 Agent 对象、释放函数和独立 prompt 槽位。仅 id 相同不够：事件、权限请求和 Agent 错误在路由前还要验证记录中的 Agent 对象就是当前对象，防止外部构造一个同 id 假对象夺取会话输出或审批通道。

每个 `session/event` 先找到确切记录再发通知，通知携带 Session id 由客户端解复用。`session/cancel` 只取消被点名 Agent，未知 id 是幂等无操作；一个挂起 Session 的取消不会影响同一连接上的其他工作。每个 Session 拥有自己的 Session header cwd，因而同一服务进程可以驱动不同主工作区，同时仍拒绝单 Session 多根。

权限请求使用同一确切所有权检查，并且必须有工具 call id 才能转换成 ACP `request_permission`。桥只提供 allow once 与 reject once，客户端取消映射为 cancelled，未知 option 不会被解释为授权，RPC 失败映射为 unavailable。该结果是机器政策的一次性决定，不创建持久授权，也不替代 Web 的人类审批界面；外国 Agent 或缺 call id 的请求继续交给后续审批处理者。

## 连接为什么拥有会话的完整生命周期

客户端断连和插件卸载共享一个记忆化的 quiesce。边界一开始就标记 closed、从映射中移除全部记录、取消自有 Agent 并把 pending prompt 结算为 cancelled；这样即使后续子 Agent 清理或磁盘持久化阻塞，模型与工具也不会继续在一个已失去客户端的连接下运行。

可继续 Subagent 可能比启动它的 turn 活得更久。桥在释放顶层 Agent 前，若存在 Subagent 服务，只请求清理这些确切父 Agent 下的 continuable 后代，并按子优先排空；其他前端共享 Context 中的 Agent 森林不能被误伤。后代清理失败会记录告警但不阻止顶层释放，所有 Agent handle 随后并行 dispose，桥等待每个结果，并把所有嵌套失败聚合后报告。

创建 Agent 与连接关闭可能竞态。若新 handle 创建完成时桥已经 closed，它会立即 dispose 而不发布到 Session map，防止 ACP 热重载留下孤儿。断连与卸载同时发生只运行一次清理；无 Session 的桥也可以重复释放。当前没有单 Session close，所以一个连接拥有的记录只能在整个连接结束时共同离开。

## 为什么这样设计

### 协议互操作不等于复制产品界面

自动化边界越小，父 Agent、脚本和其他 ACP 客户端越容易依赖稳定语义；工具卡、会话导航和人类交互继续由真正拥有展示与业务状态的产品面演进。

### 自动化结果必须来自已提交事实

提供方增量和失败重试不是 Session 承认的最终消息。只转发 `assistant/message`，才能让客户端结果与持久日志一致，避免撤回协议和 partial 泄漏。

### Prompt RPC 必须服从 Agent 生命周期

Agent 并非一请求一模型调用。等待 whole-agent idle 而非首个 turn/end，能覆盖重试、注入和继续工作；同时必须诚实承认 ACP stop reason 不是 prompt 专属模型原因。

### 多路复用需要精确所有权

一个连接减少子进程开销并允许父控制器并发委派，但每条事件、取消和审批都必须同时验证 Session id 与 Agent 对象，才能防止跨会话串线。

### 传输结束必须意味着自有执行世界静止

只关闭 JSON-RPC 流而不取消 Agent 会留下后台模型、工具或 continuable 子 Agent。连接级清理把协议生命周期与其创建的整个 Agent 森林对齐，同时保护共享 Context 中其他前端的工作。

## 边界与失败方式

- 只支持新 Session；加载、恢复、列表、删除、fork 和单 Session close 属于 Host API 或未来协议扩展。
- Prompt 只有文本与资源链接，一个主工作区；图片、音频、嵌入资源、附加目录和 MCP server 明确拒绝。
- 返回的是已提交助手文本，不是实时 token、推理、工具活动、计划、标题、用量或完整 transcript。
- ACP 不提供交互式用户询问；审批只是程序客户端的一次性 allow/reject 机器政策，未知或失败均不扩大权限。
- 一个连接可以多 Session，但所有 Session 随连接共同释放；多个连接通常意味着多个 stdio 子进程。
- Provider/model 配置只是新 Agent 初值，不提供目录发现、选择器或运行时有效性保证。
- stdout 专用于 NDJSON 协议帧；日志或应用输出写到 stdout 会破坏传输，组合必须把诊断放到 stderr 或其他通道。
- ACP 自身不提供认证方法，适用于受信任的本地进程管道；它不是网络暴露的多租户安全边界。

## 与其他主题的关系

- [Agent 是持续工作单元](Agent是持续工作单元.md)解释 prompt 为什么可能经历多个 turn，以及 idle、取消和释放为何是 Agent 级状态。
- [从消息到回合与步骤](从消息到回合与步骤.md)解释用户消息怎样被 inbox 认领为 turn，重试和注入又怎样改变 prompt 的实际执行路径。
- [人机协作为何分成命令、询问与审批](人机协作为何分成命令询问与审批.md)解释一次性机器审批为什么不同于人类问题和持久权限政策。
- [会话是事实账本](会话是事实账本.md)解释 ACP 为什么只从已提交 Session 事件投影答案，而原始增量和失败尝试不能成为结果。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`acp/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/src/index.ts)及[协议桥测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/acp/acp/tests) | 基线能力、新 Session、prompt 关联与 idle 结算、已提交输出、精确所有权、机器审批、多 Session、取消和连接级 quiescence |
| [`acp/src/codec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/src/codec.ts)及[codec 测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/tests/codec.spec.ts) | 基线内容展平、资源链接文本化、超范围内容识别和 turn/ACP stop reason 词汇映射 |
| [ACP 家族总览](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/README.md)及[包说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/README.md) | 自动化传输而非 UI/能力接缝、协议方法、模型可见性、连接生命周期和已知限制的当前参考 |
| [ACP 自动化收缩设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/simplification/2026-07-23-acp-automation-only-protocol.md) | 删除编辑器/UI 复制、保留最小自动化闭环、机器审批、stdout 纯净和断连清理的设计依据 |
| [ACP 多 Session 设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-06-14-acp-multi-session.md) | 同连接多路复用、SessionId 加精确 Agent 对象隔离、独立 prompt/cancel/权限和单工作区语义的依据 |
| [模型目录与 ACP 选择边界](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-15-llm-model-catalog-and-acp-selection.md) | 模型目录保持建议性、ACP 使用部署初值且不承担模型选择器的现行结论；早期每 Session ACP 选择已被自动化收缩取代 |
| [ACP 进程外 Subagent 后端](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-06-22-acp-subagent-backend.md) | ACP 服务端作为进程外委派目标、客户端只收最终文本、机器审批策略、工作区与子进程生命周期的下游依据 |
| [`examples/acp-agent`](https://github.com/deepseek-ai/deepseek-harness/tree/master/examples/acp-agent)的场景组合 | 回放模型替换、原生工具与 Code Mode 并存、受控工作区指令、后台任务准入和子 Agent 询问拒绝的示例配置意图；其中后台准入的保存 fixture 与其目标冲突，不能单独充当行为通过证据 |
| [ACP Bash spill 会话](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/tests/snapshots/bash-spill/session.jsonl)及[公共 stdout](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/tests/snapshots/bash-spill/stdout.expected.jsonl) | 大工具输出与最终公共文本分层的快照记录；不证明完整 spill 回查、具体阈值或所有协议暴露面 |
| [ACP 直接 Bash](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/tests/snapshots/bash-tool-turn/session.jsonl)及[Both Mode 回放](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/tests/snapshots/both-mode-turn/session.jsonl) | 直接工具与 `run_code` 内层工具分别写入持久账本，ACP 公共流仍只投影最终消息；回放不证明真实执行、权限或发布策略 |
| [`packages/examples/acp-demo`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/examples/acp-demo)及其组合/已构建入口测试 | UI-less Spine、JSONL 持久化和 ACP bridge 的按需会话装配、text-only 协商、stdout 协议纯净、外部消费路径和错误配置的明确失败；示例测试不等同真实模型或发布验证 |
| [ACP 端到端与升级场景](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/tests/acp.e2e.ts)及[权限升级场景](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/tests/escalation.e2e.ts) | 真实子进程建会话、stdout 帧纯度、世界状态核验，以及一次性机器审批的 allow/reject 结果；真实模型与隔离执行器分支未运行时不构成生产成功。 |
