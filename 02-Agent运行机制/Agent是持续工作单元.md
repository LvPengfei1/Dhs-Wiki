---
title: Agent 是持续工作单元
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/core/agent/
  - ../../packages/core/scope/
  - ../../.agents/notes/implemented/architecture/2026-07-15-agent-initiator-scope.md
  - ../../.agents/notes/implemented/architecture/2026-07-30-followup-enqueue-and-owned-runs.md
---

# Agent 是持续工作单元

## 本页回答什么

本页解释 DeepSeek Harness 为什么把 Agent 设计成有身份、有队列、有作用域和有生命周期的运行对象，而不是把它包装成一次“提示词进、答案出”的函数。具体的回合与步骤算法由后续 Agent 循环页面说明。

## 业务位置

一个 Agent 同时连接五类业务状态：稳定身份、模型路由选项、持久会话、尚未处理的消息，以及只对它生效的工具和规则。界面、自动化协议、子 Agent、目标管理和其他插件都面向同一个 `Agent` 接口工作，不需要依赖具体循环实现。

```mermaid
flowchart TB
  I["稳定 Agent / Session 身份"] --> A["Live Agent"]
  O["模型与输出上限"] --> A
  S["持久会话日志"] --> A
  Q["两级消息队列"] --> A
  C["Agent 专属作用域"] --> A
  A --> L["可替换的 Agent 循环"]
  A --> U["界面、协议、目标、子 Agent 等消费者"]
```

## Agent 拥有什么

### 一个身份同时指向 Agent 与会话

Agent ID 必须与它驱动的 Session ID 完全相同。注册中心在发布前检查这项关系，并拒绝同一 ID 的第二个活动实例。这样，外部系统用一个标识即可找到当前 Agent、持久日志和 Agent 专属上下文，不需要维护容易分叉的映射。

持久会话血缘与运行时所有权是两件事。一个恢复的会话可以带有父会话记录，但如果它在本次进程中由顶层创建，它仍是运行时根 Agent；反之，一个由父 Agent 作用域创建的子 Agent 具有明确的运行时所有者。系统分别保存这两种关系，避免把“历史从哪里来”误当成“现在谁有权负责其生命周期”。

### 两级待处理消息

Agent 的收件箱保存两类消息：`next-turn` 是各自开启普通回合的后续任务，`next-step` 是应在当前或最近下一步骤被合并的转向与上下文。队列的插入、替换、领取和取消都会写入会话事件，进程重启后可以从日志重建尚未处理的工作。

| 操作         | 放入位置 | 是否唤醒空闲 Agent | 业务含义             |
| ---------- | ---- | -----------: | ---------------- |
| `followup` | 下一回合 |            是 | 提交一个普通后续任务       |
| `steer`    | 下一步骤 |            是 | 尽快改变正在进行或即将开始的工作 |
| `inject`   | 下一步骤 |            否 | 补充模型上下文，但不单独触发工作 |

`inject` 不唤醒空闲 Agent，是为了让“添加背景”与“要求开始执行”保持不同语义。运行中的 Agent 会在下一个可用步骤边界领取它；如果当前请求已经越过领取点，它会等待更晚的步骤。

### 专属能力作用域

`agent.ctx` 是 Agent 的注册作用域。通过它添加的工具、提示词、变量和事件监听器只对该 Agent 可见，并在 Agent 销毁时一起释放。作用域把“在哪里可见”和“由谁负责释放”绑定到同一个注册上下文，防止一项能力在 Agent A 中可见却由 Agent B 或全局生命周期清理。

作用域可以形成父子链。例如，一个 Agent 预设作为父作用域提供共享角色和工具限制，多个 Agent 作用域作为子级继承它；子级同名贡献遮蔽父级。事件的可见方向相反：父级监听器可以观察子级事件，子级监听器不能窥见父级或兄弟级事件。这让预设能够统一观察它创建的 Agent，同时保持兄弟 Agent 隔离。

作用域不是沙箱，也不是权限边界。只有明确支持作用域的注册表和事件会隔离；把一个普通全局服务通过 `agent.ctx` 调用，不会自动把该服务变成 Agent 私有。安全能力仍必须在工具执行、文件系统、沙箱、审批或传输边界实际执行。

## 消息受理不等于消息结果

**来源事实：**`followup()` 只负责把一条有唯一消息 ID 的输入持久化并唤醒 Agent，它不返回这条消息的完成句柄。消息 ID 可以证明输入被插入、领取、替换或取消，但不能证明某条 Assistant 回复只由它产生。

原因是一次活动期间还可能进入转向消息、注入上下文、工具结果、重试和后续排队任务。Agent 直到所有这些工作收敛才回到空闲，因此 `whenIdle()` 和 `agent/status` 观察的是整个 Agent 的活动区间，不是单条消息的结果。

**推导判断：**高层自动化只有在真正拥有一个完整活动区间时，才能把该区间的最后输出称为运行结果。例如一次性命令或隔离子 Agent 可以拥有从开始到空闲的完整生命周期；共享会话中的普通消息没有这种排他性。这个约束防止 SDK、界面或目标管理把“最后看到的输出”错误归因给某一条输入。

## 创建、发布与销毁

Agent 接口层不负责具体驱动算法。实际循环通过工厂注册到 Agent Registry，消费者使用统一的 `create` 或 `resume` 创建 Agent，因此可以替换循环实现而不改变界面、ACP 或子 Agent 等调用方。

创建和恢复先在未发布状态下完成 Session、Agent 作用域和可选 setup。setup 可以安装专属角色、工具限制和监听器；只有全部异步设置完成并通过最终同步提交检查后，Session 与 Agent 才进入注册表并发出创建事件。设置失败、ID 冲突或发布监听器失败都会回滚未完成生命周期，外部观察者不会获得一个半配置 Agent。

返回的 `AgentHandle` 同时包含 Agent 和销毁能力。普通注册表观察者只能取得裸 Agent，不能凭观察权销毁它；创建者和工厂提供者持有结构化所有权。销毁会请求循环停止、等待其真正静止、注销 Agent 与 Session，最后释放 Agent 作用域中的所有贡献。

## 两种“当前 Agent”为什么必须分开

### 注册作用域：这项能力属于谁

`agent.ctx` 是静态、可持有的注册上下文。它回答工具、提示词或监听器应在哪个 Agent 中可见，以及 Agent 结束时由谁清理。

### 发起者上下文：这段异步工作由谁发起

`currentInitiator()` 使用进程内异步上下文追踪当前驱动链的发起 Agent。并发 Agent 在跨越 `await` 时保持隔离，子 Agent 驱动时暂时成为发起者，返回父链后恢复父 Agent。共享计时器、队列泵或导出器可以通过 `withoutInitiator()` 明确清除偶然继承。

发起者上下文只适合进程内可信基础设施的日志、追踪或主机路由。它不会跨越工作线程、子进程、HTTP 或持久队列；这些边界必须显式传递并验证身份。它也不证明 Agent 仍然存活，更不是授权凭证。

## 活事件与持久事实

Agent 层声明 `agent/*` 活事件，用于创建、销毁、状态、收件箱通知和运行时拦截。事件分为三种协作方式：通知事件必须让所有监听器都有机会观察，单个监听器异常会被记录而不会阻断其他观察者；瀑布事件允许插件依次改写或拒绝请求；串行事件按顺序等待每个监听器完成。

回合、步骤、模型输出块和工具调用结果不复制成 Agent 活事件，而是写入 Session 事件流。这个分工使界面、恢复、回放和统计读取同一份持久事实，运行时策略则留在只对当前进程有效的扩展点。

`foldConsumedWork()` 展示了这种分工的价值：它综合回合结束、是否进入步骤以及收件箱领取或取消记录，判断最近一次真正消耗的工作怎样结束，以及是否有已受理工作在未运行前被取消。它不依赖某个调用者在取消前碰巧采样到的内存状态。

## 取消与空闲

Agent 只有 `idle` 与 `running` 两个公开状态。`running` 表示驱动正在排空一个活动区间，可能覆盖回合关闭、持久化检查和紧接着的排队工作；销毁通过注册表移除表达，而不是第三种状态。

`cancel()` 取消当前活动，并默认把尚未开始的普通任务、转向和注入上下文作为持久取消清出队列。`keepInbox: true` 只中止活动回合，保留待处理消息供以后继续。空闲时取消是无操作，不会预先武装一个信号去伤害未来任务。

取消是协作式控制。每个活跃回合拥有独立信号，提示词组装、模型、工具和扩展点应观察它；忽略信号的同进程工作仍必须自然结束后，Agent 才能报告真正空闲。具体信号创建、终止分类和回合关闭顺序将在 Agent 循环页面完成后详细说明。

## 为什么这样设计

### 接口与循环分离

界面和集成依赖稳定 Agent 行为，不应绑定默认循环的内部类。Agent Registry 提供注册、创建、恢复、查询和事件词汇，Agent Loop 只是其中一个工厂与驱动实现。

### 先配置后发布

专属工具、角色和限制必须在第一个模型请求之前生效。未发布 setup 把这些贡献与 ID 冲突检查放在同一回滚事务中，避免外部组件抢先驱动一个尚未完成安全或业务配置的 Agent。

### 可见性与生命周期绑定

如果作用域只过滤读取，却不负责释放，热重载或 Agent 销毁后会残留旧能力；如果只负责释放却不控制可见性，兄弟 Agent 会互相看到贡献。统一作用域让这两项性质由同一个上下文决定。

### 不制造不存在的因果关系

消息受理、回合、步骤、Assistant 输出和整个活动区间是不同事实。核心接口不提供“每条消息一个结果”的承诺，是为了避免在转向、工具续步和并发输入存在时制造错误归因。

## 边界与失败方式

- 同一个活动 Agent ID 只能注册一次；并发创建可以准备，但最终只有一个能发布，其他操作回滚私有资源。
- `agent/created` 的同步异常可以阻止发布；已经收到创建通知的观察者会随后收到配对的销毁通知。
- 通知型监听器的同步异常和 Promise 拒绝会被隔离并记录，不能饿死后续观察者。
- 收件箱中待处理消息 ID 必须唯一；无效的持久 splice 会使恢复失败，而不是构造错误队列。
- `steer` 或 `inject` 可能错过已经完成消息领取的当前请求，只能进入后续步骤。
- 发起者上下文不跨进程、不授予权限，也不替代显式 Agent、Session、取消信号或审批字段。
- 作用域只隔离明确接入它的能力；范围组合不能替代文件系统和进程级安全限制。
- `whenIdle()` 观察整体静止，不能作为单条 follow-up 的完成结果。

## 与其他主题的关系

- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)说明 Agent 作用域怎样局部覆盖角色、变量和工具定义。
- [Agent 运行机制总览](index.md)维护回合循环、会话日志和工具续步等后续主题入口。
- [证据、推导与覆盖规则](../00-阅读指南/证据与覆盖.md)解释本页的结论强度和逐文件状态。

## 源码证据

| 来源 | 支持范围 |
|---|---|
| [`packages/core/agent/src/runtime-types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/src/runtime-types.ts) | Agent 接口、消息操作、取消、状态和 `agent/*` 扩展事件 |
| [`packages/core/agent/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/src/index.ts) | Registry、工厂、创建/恢复、运行时所有权、发布事务和发起者上下文 |
| [`packages/core/agent/src/inbox.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/src/inbox.ts) | 两级队列、持久 splice、消息唯一性、领取与取消 |
| [`packages/core/agent/src/dispatch.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/src/dispatch.ts) | Agent 主体与作用域载体绑定、通知异常隔离和提示词组装上下文 |
| [`packages/core/agent/src/model-selection.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/src/model-selection.ts) | 同一步骤中提示词变量与模型路由的一致快照 |
| [`packages/core/agent/src/consumed-work.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/src/consumed-work.ts) | 从持久日志判断已消耗和未运行工作 |
| [`packages/core/scope/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/scope/src/index.ts) | 作用域创建、父子链、事件路由和共享释放边界 |
| [`packages/core/scope/src/store.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/scope/src/store.ts) | 全局与 Agent 层的合并、遮蔽、注册所有权和回滚 |
| [`packages/core/scope/src/invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/scope/src/invariant.ts) | 作用域事件必须使用与主体一致的路由载体 |
| [`packages/core/agent/tests/agent.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/tests/agent.spec.ts) | 队列、注册、发布回滚、所有权、工厂和通知隔离 |
| [`packages/core/agent/tests/agent-initiator.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/tests/agent-initiator.spec.ts) | 并发与嵌套发起者、清除边界和销毁排空 |
| [`packages/core/agent/tests/consumed-work.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/tests/consumed-work.spec.ts) | 已处理、被拒绝和未运行取消的工作归属 |
| [`packages/core/scope/tests/scope.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/scope/tests/scope.spec.ts) | 作用域隔离、父子方向和共享静止边界 |
| [`packages/core/scope/tests/store.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/scope/tests/store.spec.ts) | 作用域存储、遮蔽、回滚与精确释放 |
| [发起者上下文 Agent Note](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-15-agent-initiator-scope.md) | 为什么静态注册上下文与异步发起者必须分离 |
| [Follow-up 与活动区间 Agent Note](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-30-followup-enqueue-and-owned-runs.md) | 为什么消息 ID 不等于输出或回合结果 |
