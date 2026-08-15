---
title: 后台工作为何需要统一 Job 协议
page_type: capability
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/jobs/
  - ../../packages/client/ui-jobs/
---

# 后台工作为何需要统一 Job 协议

## 本页回答什么

当 Bash、PowerShell、PTY 操作或子 Agent 在工具调用返回后继续运行时，DeepSeek Harness 如何让模型安全地记住、观察、等待和终止它们？本页解释统一 Job 协议为何独立于具体执行能力，怎样防止失控并发和重复通知，以及系统提示词如何让 Agent 在后台工作期间继续取得进展。

## 业务位置

Job 是一个已经启动的具体运行实例，不是长期目标、计划或待办事项。长期目标描述“最终必须完成什么”，Job 描述“某个提供方现在正在执行哪一份工作”。目标可跨进程恢复，当前本地 Job 注册表则只存在于 Harness 进程中；一个目标可以先后启动多个 Job，一个 Job 也可能只是普通单轮任务的一部分。

在没有统一协议时，每种长时能力都要分别发明任务 ID、状态、读取、取消、所有者隔离和完成通知。模型必须记住多套控制语法，平台也会重复实现同样的清理与竞态处理。统一 Job 协议把差异留给执行提供方，把共同的生命周期交给平台。

| 角色 | 拥有的业务责任 | 不负责什么 |
|---|---|---|
| Job 生产方 | 启动实际工作、请求取消、释放资源、给出结果或增量输出 | 不自行设计通用 ID、列表、通知和所有权规则 |
| Job 注册表 | 身份、所有者隔离、状态、准入、等待、首次终态、销毁收敛 | 不解释 Bash 退出码或子 Agent 停止原因 |
| 模型控制器 | `job_output`、`job_list`、`job_kill`、完成通知和系统提示 | 不拥有执行资源，也不替提供方判断何时真正停止 |

## 工作原理

### 1. 启动前先证明这项工作能够被控制

生产方用 `kind`、一行标签、可选所有者、可选输出上限和一个同步 `run()` 声明后台工作。注册表在调用 `run()` 前完成所有可能失败的检查：当前 Agent 是否为确切的活跃实例、其组合中是否挂载了 Job 控制器、字段是否有效、该所有者的并发桶是否有容量。任何拒绝都不会启动资源、分配 ID 或留下半注册记录。

只有预检通过后，`run()` 才被调用一次并同步返回取消钩子、最终 `done` Promise 和可选的增量读取函数。此后注册承诺已成立，生产方会得到按类型递增的 `<kind>-N` ID。ID 可预测，因此安全不依赖猜不到 ID，而依赖所有者会话校验。

“必须存在控制器才能启动”是产品可用性保护：系统不允许创建一项用户和模型都无法查看、收集或停止的后台工作。控制器按 Agent 组合的作用域注册；另一个 preset 挂载了控制工具，并不会为当前 Agent 偷开能力。

### 2. 状态跟随真实资源，而不是跟随命令返回

Job 状态为 `running`、`stopping`、`completed`、`killed` 或 `failed`。`job_kill` 成功只表示取消请求已被生产方接受，状态变为 `stopping`；只有生产方的 `done` 在资源真正释放后结算，Job 才进入终态。这样界面、并发容量和销毁过程不会把“已请求停止”误认为“已经停止”。

注册表采用首次终态胜出。正常完成、生产方违反约定导致 `done` 拒绝，或销毁期间取消抛错而触发的强制失败，谁先提交就成为唯一终态；后来的结果不能覆盖，也不会重复通知。若销毁取消抛错，注册表只能把记录标为失败并警告工作可能孤立，不能虚构底层资源已经停止。

```mermaid
stateDiagram-v2
  [*] --> running: 预检通过并注册
  running --> stopping: 请求取消成功
  running --> completed: 工作完成
  running --> killed: 生产方确认取消
  running --> failed: 执行或协议失败
  stopping --> killed: 资源释放并确认取消
  stopping --> completed: 竞态下工作先完成
  stopping --> failed: 停止过程失败
  completed --> [*]
  killed --> [*]
  failed --> [*]
```

### 3. 并发上限约束仍然占用资源的工作

本地注册表默认允许每个确切所有者同时拥有十个活跃 Job；无所有者的 Job 共享另一个独立桶。`running` 和 `stopping` 都占名额，三个终态不占。相同会话 ID 的替换 Agent 具有独立桶，因为资源清理由确切 Agent 生命周期负责。

达到上限时，系统在生产方启动前失败，并提示模型终止不再需要的 Job、等待它真正停稳后重试。注册表不排队、不抢占、不自动杀最老工作，也不维护第二份可漂移的计数；它直接从权威状态记录推导当前占用。这个上限补足了单步骤工具并发限制无法覆盖的场景：后台工具很快返回 ID，却可能跨很多步骤和回合继续占用进程或子 Agent。

### 4. 读取、等待与取消是三种不同意图

`job_output` 默认立即读取。流式 Job 返回自上次读取后的单一消费增量；最终输出型 Job 在结束前返回空，结束后可幂等读取最终结果。每次模型可见结果都附带 `[status: ...]`，避免模型只看到空输出却不知道工作仍在运行。

只有 `wait: true` 才会阻塞到终态或超时。默认等待三十秒，模型指定值最多被限制到十分钟。等待超时是一次成功观察：返回仍为 `running`，Job 保持存活；取消等待信号也只取消等待者，不取消后台工作。这个语义不能复用普通工具超时，因为普通超时会把结果替换成错误，而这里的“仍在运行”正是有效结果。

`job_kill` 请求取消后立即返回，不承诺资源已经释放。终态 Job 返回当前非消费式快照，不会顺手吃掉仍未读取的流输出。

### 5. 所有权同时治理访问与清理

有所有者的 Job 只对相同会话身份的调用方可读、可等、可杀；列表只显示调用方拥有的 Job 与无所有者 Job。生命周期清理则保留创建时的确切 Agent 对象，因此旧 Agent 的销毁不会误杀复用相同会话 ID 的新 Agent 工作，旧 Job 完成通知也不会被重定向给替换实例。

首个属于某 Agent 的 Job 会在该 Agent 作用域挂接一个可等待清理。Agent 销毁时，注册表请求取消其存活 Job、等待守约生产方释放资源，再移除快照；服务销毁时执行相同的全局收敛。Job 的存续不依赖启动它的工具插件仍然挂载，因此生产方或控制器热重载不会意外杀死已发布的工作。

无所有者 Job 没有会话隔离，任何调用方都能访问，并持续到 Job 服务销毁。它适合明确的宿主级工作，不是绕开所有权限制的默认选项。

## 系统提示词如何塑造 Agent 行为

模型每次请求都会收到一段固定的后台工作政策：记住每个 Job ID；完成会在会话中通知，所以不要忙轮询或睡眠等待；先继续可独立推进的步骤，不要重复一项仍在运行的工作；最终答复前收集所有仍相关的 Job；对已经没有意义的 Job 调用终止。

这段提示把后台能力从“异步 API”变成一种工作方法。平台不试图从调用频率机械判断忙轮询，而是让状态、完成通知和明确控制工具提供足够信息，再用提示词要求模型做出合适的调度判断。

## 完成通知为何要区分繁忙与空闲

尚未被读取、等待或终止认领的有主 Job 结束时，模型控制器会向确切所有者发送一条 notice，包含 Job ID、类型、标签、状态和用 `job_output` 收集结果的动作。

- Agent 正忙时，通知注入下一步骤。当前回合在 inbox 仍有内容时不能结束，因此同时完成的多个 Job 可以合并进同一后续步骤，而不是各自开启回合。
- Agent 空闲时，默认用 follow-up 主动开启回合，否则通知会停在无人领取的 inbox，模型永远不知道工作完成。
- `completionDelivery: quiet` 让空闲通知也只注入，适合需要确定性 transcript 的部署。

主动唤醒会额外花费模型请求，并可能形成自激链：完成通知唤醒一轮，这一轮又启动新 Job，新 Job 完成再次唤醒。因此每个确切 Agent 默认只允许连续三次完成唤醒，之后通知降级为注入；只有真正被领取的人类消息才重置预算，插件自己的通知不能给自己续费。

读取终态、成功等待终态、请求终止以及 Agent/服务销毁都会把最终交付标为已报告，从而抑制重复通知。通知仍然是日志中的模型可见消息，但 `reported` 是注册表内部交付协调位，不暴露给模型。

## 输出为什么由生产方声明上限

不同生产方的输出规模和可操作最低内容不同，因此 `outputLimitBytes` 由生产方按 Job 声明，注册表只校验并携带，不设置隐藏全局默认。模型控制器在追加状态和动作文字后，对完整 UTF-8 结果执行最后一层限制。

增量读取优先保留输出尾部与状态后缀；完成通知优先保留 Job ID 和 `job_output` 收集指令，再用剩余字节容纳标签、细节和截断标记。限制也覆盖单文本政策拒绝、短路与规范化失败，避免错误路径绕过生产方预算；结构化多块政策结果仍由政策所有者决定形态。

## 人类为什么只读地看后台任务

浏览器任务列表不是第二个 Job 注册表，也不向 Host 发起 Job RPC。它只读取 Host 推送的“本会话可见任务全集”：有明确所有者的 Job 只进入所属会话，无所有者 Job 则在每个会话可见。冷会话不会因为显示列表而重新激活，浏览器对每一帧以整集最后到达者覆盖，并在会话重新订阅或删除时主动丢弃旧镜像。

这个表面刻意不读取 Job 输出，以免消费 `job_output` 面向模型的单一读取游标。模型仍通过 `job_output`、`job_list`、`job_kill` 和相应系统提示词控制任务；人类列表只提供运行现场的入口：活跃任务优先按启动顺序展示，终态任务保留供复盘。当前它没有人工取消、流输出查看或任务恢复能力。

Escape 关闭弹层时会回到触发器；外部指针按下只关闭弹层。最后一个任务消失时入口立即卸载，当前实现没有证据保证焦点仍能保留在已移除控件上。进程重启后这份实时镜像消失，而启动任务的工具卡和会话记录仍可能存在，因此列表是运行观察，不是可恢复历史。

## 为什么这样设计

### 一个模型协议服务所有长时能力

Bash、PTY 和后台子 Agent 的执行方式不同，但模型对它们的管理动作相同：保存 ID、查看状态、读取结果、等待或停止。统一协议减少工具 schema、提示词习惯和生命周期实现的重复，新生产方只需适配执行钩子。

### 注册表、提供方和控制器分包

抽象 Job 服务定义拥有稳定的九项行为约定，本地提供方拥有内存存储、并发政策和销毁细节，控制器只依赖抽象服务。这允许未来增加远程或持久实现，而不迫使所有生产方和模型工具改依赖；同时当前回调和确切 Agent 对象仍是进程内语义，系统没有假装已经解决跨进程恢复。

### 先提交状态，再唤醒模型

终态结算先写入记录、释放等待者并发布可见集合变化，最后才发完成通知。通知可能同步开启新模型回合；如果顺序相反，新回合会看到 Job 仍为 `running`，界面也可能晚于对话。完成通知因此是结算的最后观察者，而不是状态变更的触发器。

## 边界与失败方式

- 当前本地 Job 不写入可恢复的 Job 数据库，进程重启后记录和工作不保证恢复；持久长期责任属于 Goal 或其他工作流机制。
- 流输出只有一个消费游标；模型、UI 或多个观察者若同时消费会互相抢数据，独立观察需要另一套 API。
- 前台工作不能在运行中“晋升”为后台 Job；生产方必须在启动前选择执行方式。
- `cancel()` 返回但 `done` 永不结算时，平台无法判断资源是缓慢停止还是生产方失约，该 Job 会继续占容量并可能阻塞销毁。
- 连续唤醒预算不会随时间恢复。无人值守 Agent 耗尽预算后，剩余通知要等其他事件开启下一轮。
- Agent Loop 退休前存在一个很窄的通知竞态：状态仍显示繁忙但循环已完成最后一次 inbox 检查时，通知可能被注入却没有再次唤醒；这是当前已知限制。
- 无所有者 Job 对调用方开放，必须由宿主另加政策或避免使用。

## 与其他主题的关系

- [长期目标为何把持久状态与自动续行授权分开](../02-Agent运行机制/长期目标为何把持久状态与自动续行授权分开.md)解释持久完成责任，不能由进程本地 Job 替代。
- [工具是受治理的行动能力](工具是受治理的行动能力.md)解释 Job 控制工具共享的权限、结果和调度管线。
- [工具超时为何是协作式部署政策](工具超时为何是协作式部署政策.md)解释普通工具调用截止；Job 等待超时则是成功状态观察，语义不同。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释后台工作政策为何由模型控制器独立注册。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`packages/jobs/jobs/src/types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/jobs/src/types.ts)、[`index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/jobs/src/index.ts)、[`invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/jobs/src/invariant.ts) | Job 状态、生产方钩子、所有者、读取、等待、通知、控制器栅栏和服务定义不变量 |
| [`packages/jobs/jobs/tests/service.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/jobs/tests/service.spec.ts)、[`invariant.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/jobs/tests/invariant.spec.ts) | 抽象服务注册、重复提供方拒绝、误挂载失败和快照关系校验 |
| [`packages/jobs/jobs-local/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/jobs-local/src/index.ts) | 进程内存储、所有者隔离、并发准入、单一游标、首次终态、等待竞态、作用域路由和销毁收敛 |
| [`packages/jobs/jobs-local/tests/jobs.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/jobs-local/tests/jobs.spec.ts)、[`loader-composition.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/jobs-local/tests/loader-composition.spec.ts) | 控制器预检、确切所有者桶、停止占用、读取等待、通知顺序、清理、热重载和真实配置装配 |
| [`packages/jobs/tool-jobs/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/tool-jobs/src/index.ts)、[`tool-jobs.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/jobs/tool-jobs/tests/tool-jobs.spec.ts) | 三个模型工具、系统提示词、公开快照、输出限制、繁忙注入、空闲唤醒、唤醒预算与重复通知抑制 |
| [`ui-jobs/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-jobs/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-jobs/tests) | 本会话可见任务全集镜像、最后帧覆盖、会话释放、只读列表、触发器焦点/关闭行为和不消费模型输出 |
| [后台 Job 运行时设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-06-20-generic-long-running-tool-runtime.md) | 从能力专属任务管理抽取统一协议、生产方职责、模型工作习惯及替代方案 |
| [Job 注册表能力接缝设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-26-job-registry-seam.md) | 服务定义、本地提供方、模型消费方分离及当前进程内边界 |
| [有界后台准入设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-08-11-bounded-background-job-admission.md) | 每所有者容量、`stopping` 占用、拒绝而不排队或抢占的理由 |
| [空闲所有者唤醒设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-08-11-background-job-completion-wakes-an-idle-owner.md) | 繁忙与空闲交付通道、有界自激链、人类消息重置和销毁静默 |
