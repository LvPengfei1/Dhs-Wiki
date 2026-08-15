---
title: 为什么子 Agent 不是一次工具调用而是一套委派生命周期
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../examples/headless-agent/subagent-diagnostic.cordis.snapshot.yml
  - ../../examples/headless-agent/subagent-inheritance.cordis.snapshot.yml
  - ../../examples/headless-agent/subagent-settlement.cordis.snapshot.yml
  - ../../examples/acp-agent/tests/fixtures/
  - ../../packages/subagent/
  - ../../packages/client/ui-subagent/
  - ../../examples/headless-agent/tests/fixtures/subagent-diagnostic-agent.ts
  - ../../examples/headless-agent/tests/subagent-diagnostic.snapshot.ts
  - ../../examples/headless-agent/tests/subagent-inheritance.snapshot.ts
  - ../../examples/headless-agent/tests/snapshots/subagent-settlement/
  - ../../apps/web/tests/subagent-conversation.e2e.ts
  - ../../apps/web/tests/subagent-interrupt.e2e.ts
  - ../../apps/web/tests/subagent-interrupt-ui.e2e.ts
  - ../../.agents/notes/implemented/feature/2026-06-21-subagent-capability-seam.md
  - ../../.agents/notes/implemented/feature/2026-07-28-continuable-subagent-conversations.md
  - ../../.agents/notes/implemented/feature/2026-08-11-background-first-continuable-delegation.md
  - ../../.agents/notes/implemented/architecture/2026-08-10-fork-children-stay-one-shot.md
  - ../../examples/acp-agent/subagent-continuable-inheritance.cordis.snapshot.yml
  - ../../examples/acp-agent/subagent-continuable-inheritance.cordis.yml
  - ../../examples/acp-agent/subagent-durability-failure.cordis.snapshot.yml
  - ../../examples/acp-agent/subagent-durability-failure.cordis.yml
  - ../../examples/acp-agent/subagent-report-quiet.cordis.snapshot.yml
  - ../../examples/acp-agent/subagent-report-quiet.cordis.yml
  - ../../examples/acp-agent/product-subagent-both.cordis.snapshot.yml
  - ../../examples/acp-agent/product-subagent-both.cordis.yml
  - ../../examples/acp-agent/product-subagent-codex.cordis.snapshot.yml
  - ../../examples/acp-agent/product-subagent-codex.cordis.yml
---

# 为什么子 Agent 不是一次工具调用而是一套委派生命周期

## 本页回答什么

当主 Agent 把一项工作交给子 Agent 时，DeepSeek Harness 为什么不把它实现成“再调用一次模型并返回文本”，而要为委派建立独立身份、会话、权限、收件箱、报告协议和释放顺序？本页从业务协作角度解释一次性委派、可持续委派、新建与分叉、进程内与进程外提供方，以及系统提示词如何共同塑造父子 Agent 行为。`packages/subagent/` 下的服务、提供方、模型工具、配置、夹具和测试已完成逐文件核验。

## 业务位置

子 Agent 解决的是“把一个边界清楚的子问题交给另一个工作单元，并让父 Agent 继续负责整体结果”。它不是更长的单次模型请求，也不是把父 Agent 的全部权力、上下文和责任复制给另一个模型。父 Agent 仍是委派者和结果整合者；子 Agent 获得固定的任务说明、组合配置和权限政策，在自己的 Session 中工作；宿主负责身份、路由、取消、恢复和结算。

| 委派形态 | 适合的业务工作 | 父 Agent 如何得到结果 | 子 Agent 是否可继续对话 |
|---|---|---|---:|
| 前台一次性 | 短而确定、父 Agent 下一步立即依赖其答案 | 当前工具调用等待最终或部分助手输出 | 否 |
| 后台一次性 | 可独立完成、父 Agent 同时还能推进其他工作 | 进入统一 Job 协议，完成后按后台工作方式通知 | 否 |
| 可持续委派 | 需要追问、修正、阶段报告或长期分工 | 返回稳定子 Agent 标识；报告与无条件结算通知进入父收件箱 | 是 |

前台、后台和可持续不是三个显示选项，而是三种不同的所有权关系。一次性运行拥有一个结果，结算后释放；可持续子 Agent 拥有可恢复 Session 和收件箱，可以跨多个回合存活。因此系统不会用同一“Task 已完成”概念描述二者。

## 工作原理

### 1. 委派先选择生命周期，再选择实现提供方

模型面对的是部署配置好的委派工具，而不是可任意填写的后端名称。工具注册方决定使用哪个 Subagent Provider，并依据该提供方声明的能力生成参数和提示文字；模型只表达任务、是否后台运行、可选标签或输出要求。这样，ACP、Claude Code、Codex、DSH SDK、进程内新建和进程内分叉可以共用同一业务接缝，同时不会把传输选择暴露成模型可以越权改变的输入。

提供方必须明确声明是否继承父对话，以及支持深度上限、结构化输出、人格和工具过滤中的哪些能力。缺少能力时配置或启动失败，而不是静默忽略。进程外提供方没有实现的能力就不宣称支持；这种失败关闭保证部署者看到的配置与子 Agent 实际获得的环境一致。

```mermaid
flowchart LR
  P["父 Agent 提出委派"] --> T{"部署选择的生命周期"}
  T --> F["前台 one-shot\n等待唯一结果"]
  T --> J["后台 one-shot\n交给 Job 结算"]
  T --> C["continuable\n返回稳定 child id"]
  F --> R["最终或部分助手输出"]
  J --> N["后台完成通知"]
  C --> I["后续消息进入 child inbox"]
  I --> A["按需驻留或冷恢复 Activation"]
  A --> Q["报告 / 结算 / 再次等待"]
```

### 2. 新建、分叉和外部运行代表三种上下文策略

进程内新建会创建空白子 Session，只继承当前工作目录、父子谱系、已解析的模型默认值和父 Agent 当前 Preset 组合；父对话不会自动进入子上下文，所以委派提示必须能够独立说明任务。父级 Preset 的继承是显式组合继承，随后再应用子级人格和工具过滤；父作用域中的任意服务不会因为“是子 Agent”而隐式穿透。

进程内分叉会复制父 Session 中已经完整结束的回合前缀，但不包含当前尚在执行的回合。它适合子任务依赖既有对话且复述成本高的场景，也能在模型请求头字节一致时复用父级 KV 前缀。当前分叉保持一次性：若在继承历史之前插入可持续子 Agent 所需的报告工具和专用提示，模型请求前缀会变化，既破坏“看到与父 Agent 相同历史”的直觉，也失去分叉最重要的缓存价值。

进程外提供方创建独立进程、客户端或线程，不共享父 Agent 的运行作用域和 KV Cache。ACP 启动独立协议会话并按自动化政策处理权限；Claude Code 通过其正式 SDK/CLI 得到成功终态；Codex 使用新的临时线程并只接受明确的最终答案；DSH SDK 启动一套新的 Harness 运行时。它们都只把选定的最终或部分助手输出带回父 Agent，子 Agent 内部推理、工具过程和中间消息不会整段灌入父上下文。

### 3. 可持续子 Agent 的核心是 Session 与收件箱，不是长时间占用的任务

可持续委派建立一个带版本化描述符的持久子 Session。Session header 保存父 Session、工作目录、来源、深度和种子长度；描述符保存生命周期模式、提供方、标签，以及恢复所需的模型、人格和工具过滤。输出 Schema、单次 Token 上限等运行参数不冒充长期身份。模型看不到这份内部描述符，但宿主可用它恢复同一个业务工作单元。

运行中的 Activation 只表示该子 Agent 当前驻留在内存，不表示一项任务、一个回合或一个结果。一个 Activation 可以连续处理多个收件箱消息，也可以在等待后代时保持存活；不活跃时，后续消息会按描述符冷恢复新的 Activation。每个子 Agent 同时最多有一个活动 Activation，收件箱是唯一 FIFO，避免“直接调用运行实例”和“写入持久队列”形成两套顺序真源。

`send_message` 只把下一条消息排入收件箱，不中断当前回合；`interrupt_agent` 只取消当前回合，不删除已经排队的消息，也不自动销毁子 Agent 或其后代。消息的接受点以 inbox `MessageId` 为准：接受之前，调用者取消可以撤回请求；接受之后，生命周期管理器取得所有权，调用者离开不应让已接受工作消失。每个子 Agent 的交付与释放通过同一把锁线性化；若消息交付时旧 Activation 已被释放，系统可以基于持久描述重新冷恢复，而不是丢消息。

### 4. 报告、结算通知和工具结果刻意分开

子 Agent 的显式 `report` 是一条由子 Agent 自己选择内容的业务消息：它可以汇报阶段进度、提出限制或交付中间成果，不终止生命周期。只有直接父 Agent 能接收，部署可以决定安静入队或唤醒父 Agent；远祖不能绕过直接父级读取，以维持清晰的责任链。

结算通知由生命周期管理器生成，不依赖子 Agent 是否记得报告。它无条件记录当前回合的完成、失败、取消或 Token 上限及最终助手文本，因此“子 Agent 没有调用 report”不会让父 Agent 永远等不到真实结果。前台一次性工具结果则属于调用者当前步骤：宿主等待唯一运行结果，保留异常结束前已经产生的部分文本，并在收集后释放子 Agent。

Headless 结算快照显示，可持续子 Agent 的完成不是供父级轮询的目录变化：生命周期把带 `subagent-settled` 来源、子会话身份和 closing message 的通知写入父收件箱，父 Agent 随后在同一 Turn 的下一步骤消费这条事实并作答。这样“已启动”“已收到结果”和“父级已整合结果”仍是三项可分别审计的状态；固定回放文本不替代真实模型的整合质量。

三者可能包含相近内容，这是有意的可靠性取舍。报告服务表达子 Agent 认为父级需要知道什么，结算通知表达宿主能够证明发生了什么，前台工具结果满足当前调用的同步依赖；把它们合并会让“未报告”“失败但有部分输出”和“正常完成”无法区分。

### 5. 目录是发现面，不是轮询协议

`list_agents` 从父子 Session 谱系和子 Agent 身份投影构建目录，不会为了列举而加载或恢复每个 Agent。活跃子 Agent 优先读取实时投影；冷 Session 可使用带自身日志序号门槛的投影缓存，否则只读持久记录并重新折叠。单个损坏子记录降级为诊断行，不让整个目录失败。

目录中的 `running` 表示当前存在 Activation，`inactive` 表示可持久识别但未驻留；`ready` 一类可继续状态表示它可以接收消息或被恢复，不表示业务工作已经完成。目录因此适合发现稳定标识、标签、父级、深度、模式和是否有后代，不适合高频轮询“是否完成”。完成事实应由工具结果、Job、报告或结算通知交付。

### 6. 权限、提示词和工具可见性各管一层

子 Agent 在创建时固定授权政策。进程内委派把审批政策钉为无人值守拒绝，并把明确的沙箱覆盖写入子 Session，以便恢复后仍使用相同权限；子 Agent 不能在自己的会话里扩大权限。专用系统提示明确告诉它：委派时权限范围已经固定，需要审批的动作会自动拒绝；遇到权限不足不要反复尝试，应把限制报告给父 Agent 处理。

人格决定子 Agent 应以什么角色工作，工具过滤决定哪些工具会出现在提示词并允许执行，权限政策决定已经可见的动作是否获准。工具过滤不是安全授权：即使一个工具可见，仍须经过正常工具治理和沙箱；即使某个名称被隐藏，也不能据此推导子进程或同 UID 代码已经被隔离。深度限制在发布子 Agent 前检查，防止递归委派无限增长，但它不是 Token、费用、挂钟时间或共享文件冲突预算。

可持续委派默认后台运行，只有显式要求前台才等待。这段父级系统提示鼓励父 Agent 把可独立工作尽早交出，保存返回的稳定标识，并通过 `send_message`、`interrupt_agent`、`list_agents` 管理后续；子级系统提示则补充直接报告工具。一次性模式仍默认前台，因为它的后台生命周期和用户通知已经由统一 Job 协议承担。

### 7. 结构化结果必须由受治理工具提交

当调用方要求结构化输出时，进程内子 Agent 会得到一个仅在自身作用域可见的 `structured_output` 工具和明确提示：最终答案必须用该工具提交，普通文本结束不算结果。宿主只接受一次权威、成功的工具结果；若 Code Mode 中的内层调用尚未得到外层成功确认，不会提前提交。子 Agent 正常结束却没有有效提交会变成错误，而不是尝试从自然语言尾部猜 JSON。

这相当于两阶段提交：模型先构造候选数据，工具治理完成参数校验和执行，宿主再捕获已确认结果。它避免“最终文本看起来像 JSON”与“业务结果已经通过 Schema”混为一谈，也使结构化委派与普通工具的日志、取消和失败语义保持一致。

## 浏览器为什么把子 Agent 呈现为受父会话约束的工作分支

浏览器中的子 Agent 目录是父会话的工作分支导航，不是另一个独立聊天应用。它按直接子级展开，并可按需读取更深后代；普通 fork 在血缘统计处截断。行上显示的模式、运行情况、持久 Token 用量和活跃耗时只能说明观察到的运行状态，不能被解释为完成、失败、取消或一定可以恢复。

用户打开一条子 Agent 记录时，界面始终携带精确地址 `{ parentSessionId, childSessionId, mode }`。`origin: subagent` 只用于侧栏去重，不能取代模式与授权。浏览历史不会唤醒子 Agent；查看记录与向其继续投递工作是两种不同操作。

one-shot 子 Agent 在完整组合中始终接管为只读执行记录，不提供继续输入或停止。continuable 子 Agent 只有精确直接父 Agent 在线时才允许继续；Host 将用户消息交给 `subagent.prompt` 后，进入子 Agent 的 FIFO 收件箱，形成之后的回合而不是转向正在执行的回合。父 Agent 离线而子级仍在运行时，输入与 Send 被禁用，但独立 Stop 仍可用；子级停止后转为只读恢复说明。

`@子Agent名称` 只是普通用户消息中的文字引用，菜单选择插入 `@label`，不解析为继续地址，也不因重名或改名获得控制语义。目录浏览不增加模型 Token；只有成功接纳的继续消息或实际发送的引用文本才会进入模型历史。

## 为什么这样设计

### 独立 Session 把并行工作从父上下文中移出

父 Agent 只承担委派工具 Schema、必要的系统提示，以及最终结果、报告和结算消息的 Token；子 Agent 的搜索、工具往返和中间推理留在自己的 Session。这样可以并行扩大探索量，又不把全部过程塞回父上下文。代价是父子之间不共享隐含短期记忆，委派任务和报告必须写得足够明确。

### 稳定身份比长驻进程更适合长期协作

若“子 Agent”只等于一个内存对象，进程释放、父 Agent等待或部署重载都会让后续消息失去对象。把身份放在持久 Session，把 Activation 视为可替换驻留，使继续对话、目录发现和冷恢复共享同一正本，同时允许空闲时释放资源。

### 生命周期接缝让业务语义不依赖具体模型产品

父 Agent 关心的是任务是否新建或继承上下文、能否继续、如何取消、最终输出是什么，而不是某个 SDK 的事件名称。提供方负责把 ACP、Claude Code、Codex、DSH SDK 或本地 Agent 的终态映射成统一结果；不支持的能力必须显式缺席。新增后端不需要改写 Agent Loop，也不能绕过既有生命周期和工具治理。

### 父子所有权图让取消与释放可以证明收敛

父子关系不仅用于展示。取消沿所有权图自上而下传播，释放按子级优先完成；父级销毁、ACP 连接断开或插件卸载时，系统先停止自有执行，再排空可持续后代，避免父级已经消失而子级仍持有未结算工作。并行委派可以重叠运行，前台兄弟受 Agent Loop 并行上限约束；后台和可持续委派在接受后尽快释放父工具池位置，真正的共享工作区冲突仍由模型和文件/命令治理共同处理。

浏览器对这种关系的职责是准确控制和解释，而不是靠展开一段聊天文本猜测子级状态。冷查看持久子会话或其孙级历史不应激活 Agent；一次性子会话永久只读，可持续子会话才允许继续。父会话暂时不可通信时，新消息输入可以关闭，但运行中的可持续子会话仍应保留定向 Stop：被 Host 接受的中断只表示请求已进入控制面，必须等子会话写出 `aborted` 终态后才算结算；原先排队的后续意图保留，且需一次新的显式唤醒才按顺序重新开始。这避免“中断”同时被误解为删除历史、自动重跑或已经完成。

## 边界与失败方式

- 子 Agent 提高的是并行探索与上下文隔离，不自动提高答案正确性；父 Agent 仍要验证和整合结果。
- 新建和进程外子 Agent 不继承父对话，任务说明遗漏的事实不会自动出现；分叉只继承已完成回合，不看当前未结束回合。
- 子 Agent 权限不能在其会话内升级；需要更高权限时只能报告限制，由父 Agent 或用户在原授权范围内处理。
- `toolFilter` 是可见性与执行过滤，不是操作系统安全边界；实际文件、命令和网络风险仍由对应能力与沙箱治理。
- `list_agents` 不是完成通知，目录缓存也只是派生加速；权威结果来自 Session 事实、报告、结算或同步工具结果。
- 可持续子 Agent 的稳定标识和描述符支持冷恢复，但不会承诺外部模型产品的原生会话恢复；当前 Claude Code、Codex、ACP 和 DSH SDK 后端都是独立的一次性运行提供方。
- 分叉 KV 复用依赖请求前缀字节一致；动态工具、Schema、人格或提示变化会从变化点开始失去缓存命中。
- 深度上限只约束委派层数，不约束子 Agent 数量、Token、费用、时间或工作区写入冲突；这些需要独立政策。

## 与其他主题的关系

- [Agent 是持续工作单元](Agent是持续工作单元.md)解释父子双方共同使用的身份、收件箱、作用域和 Activation 生命周期。
- [从消息到回合与步骤](从消息到回合与步骤.md)解释每个子 Agent 内部仍如何执行普通 Turn、Step、工具调用、取消和停止条件。
- [会话是事实账本](会话是事实账本.md)解释子 Session、描述符、投影、冷恢复和谱系为何以持久日志为依据。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释父级委派指导、子级权限提醒、报告提示和结构化提交要求如何按注册方进入系统提示词。
- [工具是受治理的行动能力](../04-平台能力/工具是受治理的行动能力.md)解释委派、控制、报告和结构化输出为何仍走统一工具协议。
- [后台工作为何需要统一 Job 协议](../04-平台能力/后台工作为何需要统一Job协议.md)解释一次性后台委派的通知、取消和结算归属。
- [权限预设为何不直接拥有执行权](../04-平台能力/权限预设为何不直接拥有执行权.md)与[文件沙箱为何按调用强制并失败关闭](../04-平台能力/文件沙箱为何按调用强制并失败关闭.md)解释子 Agent 固定政策、无人审批和实际强制执行的边界。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`packages/subagent/subagent/src/types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/types.ts)、[`client.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/client.ts)、[`lifecycle.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/lifecycle.ts)、[`run-settlement.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/run-settlement.ts) | 提供方注册、一次性运行、统一结果、取消、持有者所有权和结算语义 |
| [`packages/subagent/subagent/src/continuation.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/continuation.ts)、[`descriptor.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/descriptor.ts)、[`descriptor-seed.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/descriptor-seed.ts) | 可持续 Session、唯一 Activation、收件箱接受点、锁、冷恢复、直接父级授权、耐久描述符和子优先释放 |
| [`packages/subagent/subagent/src/projection.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/projection.ts)、[`list-children.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/list-children.ts)及其测试 | 身份投影、实时/缓存/冷读目录、父子谱系、活动状态、诊断隔离和不加载列举 |
| [`ui-subagent/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-subagent/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-subagent/tests) | 子级树与懒加载、精确地址、one-shot 只读、continuable 继续/停止、父离线退化、`@label` 纯文本与浏览历史不激活 Agent |
| [Web 子 Agent 会话与中断测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/web/tests/subagent-conversation.e2e.ts)、[`subagent-interrupt.e2e.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/web/tests/subagent-interrupt.e2e.ts)、[`subagent-interrupt-ui.e2e.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/web/tests/subagent-interrupt-ui.e2e.ts) | 受控 Web/RPC 组合中，冷浏览不激活、one-shot 只读、父离线时仍可定向停止 running child，`accepted` 与 durable `aborted` 分离，排队 follow-up 需要新的 waking send 才继续；fixture 不证明真实模型或所有中断时序。 |
| [`packages/subagent/subagent/src/child-agent.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/child-agent.ts)、[`depth.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/depth.ts)、[`activation-setup-registry.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent/src/activation-setup-registry.ts) | 子级固定权限提示、无人审批、沙箱覆盖、深度与恢复设置、Preset 组合准备 |
| [`packages/subagent/subagent-in-process-driver/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-in-process-driver/src/index.ts)、[`structured.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-in-process-driver/src/structured.ts)及全部测试 | 进程内独立作用域、父级组合继承、子级覆盖、结构化两阶段提交、结果选择与静止释放 |
| [`packages/subagent/subagent-spawn-in-process/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-spawn-in-process/src/index.ts)、[`packages/subagent/subagent-fork-in-process/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-fork-in-process/src/index.ts) | 空白新建与已完成回合分叉、上下文声明、能力广告、深度和发布事务 |
| [`packages/subagent/subagent-acp/src/run.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-acp/src/run.ts)、[`packages/subagent/subagent-claude-code/src/run.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-claude-code/src/run.ts)、[`packages/subagent/subagent-codex/src/run.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-codex/src/run.ts)、[`packages/subagent/subagent-dsh-sdk/src/run.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-dsh-sdk/src/run.ts) | 四类进程外提供方的独立上下文、权限处理、取消/关闭和严格终态输出映射 |
| [`packages/subagent/tool-subagent/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/tool-subagent/src/index.ts)及其测试 | 模型侧委派、背景模式默认值、能力感知 Schema、父级系统提示、前台/Job/可持续三种结果路径和异常部分输出 |
| [`packages/subagent/tool-subagent-control/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/tool-subagent-control/src/index.ts)、[`list-agents.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/tool-subagent-control/src/list-agents.ts)及其测试 | `send_message`、`interrupt_agent`、`list_agents` 的直接父级控制、排队/中断区别和目录非轮询语义 |
| [`packages/subagent/tool-subagent-report/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/tool-subagent-report/src/index.ts)及其测试 | 子级报告提示、直接父级交付、安静/唤醒政策、非终态报告与生命周期结算分离 |
| [`examples/headless-agent/tests/subagent-diagnostic.snapshot.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/subagent-diagnostic.snapshot.ts)、[`subagent-inheritance.snapshot.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/subagent-inheritance.snapshot.ts) | 受控恢复组合中，缺少描述符的持久子会话仍以损坏诊断保留；父级更严格的沙箱模式作为委派事实传给子会话，并由实际文件拒绝交叉验证。快照中的模型文字是回放夹具，不证明模型自身能强制政策。 |
| [Headless subagent settlement 快照](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/snapshots/subagent-settlement/stream-json.expected.jsonl) | 生命周期结算通知以父收件箱事实进入后续同一 Turn；子侧回放、父侧最终文本和固定身份均是受控基线 |
| [Headless 子 Agent 诊断恢复夹具](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/fixtures/subagent-diagnostic-agent.ts) | 先恢复具名父会话，再把 handle 的释放绑定到 Loader 生命周期；它仅支撑诊断场景的所有权准备，不证明损坏子会话已修复或父级已收到结算 |
| [Subagent 能力接缝设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-06-21-subagent-capability-seam.md)、[可持续对话设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-28-continuable-subagent-conversations.md)、[后台优先设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-08-11-background-first-continuable-delegation.md)、[分叉保持一次性设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-10-fork-children-stay-one-shot.md) | 多后端接缝、生命周期划分、稳定身份、报告与结算、默认后台策略及 KV 前缀取舍 |
| [ACP 子 Agent 夹具](https://github.com/deepseek-ai/deepseek-harness/tree/master/examples/acp-agent/tests/fixtures/subagent)及[结算/权限夹具](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/tests/fixtures/subagent-report-fence.ts) | ACP、Claude Code 与 Codex 提供方的受控装配、能力读取不启动子 Agent、父 cwd/只读政策继承、结算节点与 UI 提问防线；夹具不证明真实外部客户端或模型执行。 |
| [ACP 继承、耐久与安静报告组合](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/subagent-continuable-inheritance.cordis.yml)、[耐久失败对照](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/subagent-durability-failure.cordis.yml)及[产品提供方配置](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/product-subagent-both.cordis.yml) | 父会话更严政策、最终确认失败、报告唤醒与多个外部提供方分别作为组合维度呈现；配置不启动外部子 Agent，也不能代替实际结算或权限验收。 |
