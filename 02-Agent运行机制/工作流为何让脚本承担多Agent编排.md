---
title: 工作流为何让脚本承担多 Agent 编排
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/workflow/workflow/
  - ../../packages/workflow/workflow-worker-thread/
  - ../../packages/workflow/tool-workflow/
  - ../../packages/client/ui-workflow-run/
  - ../../.agents/notes/implemented/feature/2026-07-05-dynamic-workflows.md
  - ../../.agents/notes/implemented/feature/2026-08-10-durable-workflow-runs-in-chat.md
---

# 工作流为何让脚本承担多 Agent 编排

## 本页回答什么

当任务需要对大量文件、对象或研究角度执行相似步骤时，为什么 DeepSeek Harness 让模型编写一段 JavaScript 编排脚本，而不是让父 Agent 在对话中逐次调用几十个子 Agent？本页解释脚本、Workflow Engine、子 Agent 和父 Session 的分工，以及并行、失败、取消、结构化结果、审计记录和系统提示词背后的设计原理。

## 业务位置

普通子 Agent 委派适合一两个边界清楚的子任务。数量增大后，若仍由父 Agent 一次次决定“下一个调用什么”，每个中间结果都会占用父上下文，每个调度动作都要多一次模型往返，循环和分支也只存在于对话临时状态中。Workflow 把确定性的协调动作交给脚本：父 Agent 一次提交任务清单和编排逻辑，脚本在本地维护中间值并调用多个子 Agent，最终只把一个 JSON 结果交还父 Agent。

| 责任主体 | 拥有什么 | 不负责什么 |
|---|---|---|
| 父 Agent | 判断是否值得使用 Workflow、编写脚本与元数据、解释最终结果 | 不逐步保存每个中间子结果 |
| 编排脚本 | 循环、分支、并行、流水线、阶段与中间数据 | 不直接读写文件、访问网络或替代子 Agent 推理 |
| Workflow Engine | 执行隔离、并发与数量上限、取消、子 Agent 桥接、结果物化 | 不决定某类业务应采用什么编排 |
| 子 Agent | 对一个具体条目执行语义工作并返回文本或结构化结果 | 不获得整个 Workflow 的控制权 |
| 父 Session 记录 | 保存已接受的 Workflow、实际启动成员和终态，用于刷新后重建展示 | 不用于恢复脚本执行或接管运行 |

## 工作原理

### 1. 元数据是数据，脚本只表达执行逻辑

一次调用分为 `meta`、`script` 和可选 `args`。`meta` 包含名称、说明、适用条件和阶段注释，宿主把它当普通 JSON 校验，拒绝未知或错误字段；脚本不能用 `export const meta` 自己声明身份。这样，系统可以在执行任何模型代码前验证和显示 Workflow，也不会为了读取元数据而在宿主线程求值潜在 getter 或死循环。

脚本是支持顶层 `await` 的普通 JavaScript 函数体，最终 `return` 一个 JSON 值。系统有意只注入六类编排原语：`agent()` 启动一个子 Agent，`pipeline()` 按条目连续执行多个阶段，`parallel()` 建立全体并行屏障，`phase()` 和 `log()` 提供观察叙述，`args` 提供调用数据。脚本没有正式注入文件、网络、定时器或 Node API；实际业务行动交给子 Agent 及其受治理工具。

```mermaid
flowchart LR
  P["父 Agent 一次提交 meta + script + args"] --> V["启动前校验元数据、脚本和部署上限"]
  V --> W["全新 Worker 执行编排脚本"]
  W --> H["agent / pipeline / parallel"]
  H --> S1["子 Agent 1"]
  H --> S2["子 Agent 2"]
  H --> SN["子 Agent N"]
  S1 --> W
  S2 --> W
  SN --> W
  W --> J["物化为无损 JSON 结果"]
  J --> P
```

### 2. `pipeline` 优先表达逐项流动，`parallel` 只表达真正屏障

`pipeline(items, ...stages)` 让每个条目完成上一阶段后立即进入下一阶段，不等待其他条目。这适合“每个文件先分析再复核”一类相互独立的流水线，既保持并发，又避免全体阶段屏障造成空等。每个阶段都收到上一阶段结果、原始条目和索引。

`parallel(thunks)` 同时启动一组零参数函数，并等待全部完成后返回，适合下一步确实需要一整批结果的场景。并发并不等于无限制：引擎有同时活跃子 Agent 数量、整个运行的子 Agent 总数，以及单次 `pipeline`/`parallel` 条目数三种独立上限。总量上限防止模型脚本中的意外循环无限创建子 Agent；单次 Ralph 等专用消费者只能降低部署上限，不能通过调用把它抬高。

### 3. 子任务失败可以局部降级，协议错误必须让全局失败

Workflow 刻意区分“一个业务条目失败”和“编排契约已经不可信”。子 Agent 正常结算但未完成时，`agent()` 返回 `null`；普通阶段代码抛错时，该条目也变为 `null` 并跳过剩余阶段。脚本可以过滤失败项、保留成功项或在最终结果中报告覆盖率。

参数错误、未知或尚未支持的选项、不支持的结构化 Schema、并发/数量上限、子 Agent 启动失败、基础设施结果拒绝、不可序列化返回值和取消属于 fatal `WorkflowError`。它们即使发生在 `parallel` 或 `pipeline` 内也会终止整个脚本，不能悄悄变成某个 `null`。否则，模型把 `isolation` 拼错与“某个文件确实分析失败”在结果上完全相同，父 Agent 无法发现自己的编排从未按预期执行。

结构化 `agent()` 调用复用子 Agent 的强制结构化提交机制，而不是从最终文本猜 JSON。Workflow 只支持 Harness 能实际校验的对象根 JSON Schema 子集；提供方必须声明结构化输出能力。完成的结构化子 Agent 没有提交结构化值时，该子任务按普通失败返回 `null`。

### 4. Worker Thread 隔离宿主事件循环，但不是安全沙箱

当前引擎为每个 Workflow 建立一个全新 Worker Thread，并在其中用 `node:vm` 塑造脚本 API。它解决两个可靠性问题：同步计算或死循环不阻塞 Harness 主事件循环；取消后仍不合作的脚本可以通过终止 Worker 真正停止。宿主与 Worker 之间使用封闭消息协议，子 Agent 仍在宿主侧创建，脚本只能通过消息请求启动、接收结果和释放。

这不是敌对代码安全边界。`node:vm` 可以被逃逸，模型脚本理论上能恢复 Worker 进程的 Node 权限；空环境变量只减少环境凭据的偶然暴露，不构成权限隔离。项目把 Workflow 脚本的信任前提设为与模型已有命令能力相同。若未来需要执行不可信脚本，应在同一 `WorkflowEngine` 接缝后换成进程或容器沙箱，而不是把 Worker Thread 宣称为安全沙箱。

跨 Worker 的值必须是无损普通 JSON。引擎拒绝函数、Symbol、BigInt、非有限数、嵌套 `undefined`、循环引用、稀疏数组、额外数组属性和特殊原型；`__proto__` 被复制为普通自有数据属性。子 Agent 结果在宿主侧再次快照后才发送给 Worker，脚本最终返回值也在 Worker 内物化。这样，父 Agent 看到的是确定数据，而不是跨 Realm 的活对象或可执行 getter。

### 5. 一次运行是有界、持有者负责释放的前台事务

`start()` 在发布前同步校验元数据、脚本语法、提供方路由和运行上限；失败时根本不存在运行。成功后返回唯一 Run，`result` 永不 reject，而以 `completed`、`cancelled` 或 `error` 结算。调用者在所有路径都必须执行幂等 `dispose()`，它负责取消遗留脚本、等待或有界放弃子 Agent 静止，并终止 Worker。

取消使用一个运行级信号扇出给尚在启动和已经发布的所有子 Agent。Worker 的每个 hook 在下一次进入时抛出取消错误；若脚本停在一个不属于 hook 的永不结束 Promise 上，宽限期到达后宿主直接把运行结算为取消并终止 Worker。结果、取消、Worker 死亡和宽限到期采用先声明者胜出；清理回调不能反向把已经确定的完成改成取消，也不能把已经接受的外部取消改成错误。

宿主分别跟踪“提供方尚未完成的启动事务”和“已经发布的子 Agent”。正常完成、取消或 Worker 死亡都会关闭新工作准入，取消挂起启动，释放已发布子 Agent，并为 Worker 已无法报告的成员补一条 `cancelled` 结束事件。每个已经对外发布的成员开始事件恰好配一个结束事件，Workflow 结束不会留下观察者无法收敛的成员。

### 6. 运行过程可审计，但目前不可恢复执行

顶层模型工具在父 Session 中追加 `run-start`、每个实际发布成员的 `agent-start`/`agent-end` 和清理完成后的 `run-end`。记录失败不会改变实际执行；第一次追加失败后，该运行停止继续记录，日志只会留下空记录或合法连续前缀。刷新或重新打开会话时，客户端可以据此重建运行、阶段、成员及完成、失败、取消或中断状态。

这些事件是观察事实，不是执行日志。它们不保存脚本局部变量、待运行分支或子 Agent 输出，也不提供恢复指针。进程重启后，界面可以说明一次运行中断在哪里，但不能从那里继续。Workflow 的脚本、运行控制和结果仍由当前持有者拥有；观察事件只携带身份快照，不把 `cancel()` 或 `dispose()` 权力交给监听者。

### 7. 系统提示词把 Workflow 限定为显式的大规模编排

工具插件在自己的系统提示词段中要求：只有用户明确要求 Workflow，或任务确实属于大型多 Agent 编排时才使用；一两个委派应使用普通子 Agent。完整脚本语言和 Schema 约束放在工具描述中，不塞进部署人格。这个分工让使用政策随工具加载和卸载，避免所有产品人格重复维护同一条说明。

Workflow 工具 Schema 较大，每个可见请求都会支付固定 Token 成本；系统提示词段较小。二者在插件作用域、工具名与可见性稳定时可保持 KV 前缀稳定。脚本本身、元数据和参数留在父对话的工具调用历史中，可能很大；子 Agent 中间对话和模型 Token 不进入父历史，只有最终 JSON 结果及计数进入父上下文，结果显示受字符上限约束。

## 浏览器为什么把 Workflow 观察记录重放成独立节点

浏览器不创建、控制或取消 Workflow。它把父 Session 中耐久的运行开始、成员开始、成员结束和运行结束事件按日志顺序重放成独立的聊天节点，避免把“顶层工具调用”与“工作流的阶段进度”挤进同一张工具卡。`run-start` 是一份运行记录的唯一锚点；历史窗口若暂时只含更新而缺少开始事件，会保持待定，直到用户加载更早记录后再补全。

这个节点是审计读模型，而非执行控制面。顶层工具执行可以成功，但观察记录首次写入失败时可能只留下空记录或合法前缀，界面不能反过来修改脚本、结果或清理。当回合或步骤已经关闭却没有运行终态，页面如实显示“已中断”；这代表观察记录不完整，不是引擎判定出的具体失败原因。

运行中、失败、取消或中断的运行和阶段会强制展开，避免异常藏在折叠层；全部成功后才恢复用户自行折叠的复盘视图。成员跳转只在所有实时条件同时满足时提供：成员仍运行、子会话仍在普通会话目录、来源为本地 subagent、父会话匹配且仍在运行。远程、仅地址化、父级不符或终态成员仍保留为证据，但不提供误导性的打开操作。

浏览器节点不添加系统提示词、工具 Schema 或模型上下文。相邻的 `workflow` 工具才拥有“只在用户明确要求大型编排时使用”的模型政策和真实执行；嵌套 Code Mode 调用与直接 Engine 消费方也不会自动产生这类聊天节点。

## 为什么这样设计

### 确定性协调不应反复消耗父模型推理

循环、映射、等待、过滤和合并是程序擅长的工作。让脚本保存中间值，父模型只负责设计编排和解释结果，可以减少父模型往返与上下文污染；子 Agent 仍处理需要语言理解和工具行动的部分。

### Engine 是可替换能力，不是 Agent Loop 特例

Workflow 以 Service Definition、Provider 和 Consumer 三层存在。当前 Worker Thread 引擎可以被更强隔离实现替换，模型侧工具与业务脚本协议无需变化；Agent Loop 只看到普通工具调用，不承担多 Agent 编排特例。一个 Context 只装一个 Engine，因为引擎是部署级执行政策，而子 Agent Provider 才是可并存的业务路由。

### 严格失败比带病完成更可信

大规模编排最危险的错误不是某个条目失败，而是上百个条目都在错误参数或不受支持能力下运行。把契约错误设为 fatal，把普通业务失败局部化，能让父 Agent区分“结果有缺口”和“方法本身无效”。

## 边界与失败方式

- 当前模型工具前台等待整个 Workflow；没有后台启动、轮询或 Job 收集，取消时不会把部分 Workflow 结果当成功返回。
- 没有脚本日志、检查点或进程重启恢复；Session 中的成员记录只支持审计和中断展示。
- 没有已保存 Workflow 注册表和嵌套 `workflow()` hook；脚本来自当前工具调用。
- 引擎限制并发、条目和子 Agent 数量，不统计跨子 Agent Token、费用或总挂钟时间。
- Worker Thread 和 `node:vm` 不隔离敌对代码；真正沙箱需要不同 Provider。
- `phase()` 只是展示分组，不创造执行依赖；实际拓扑以运行时真正启动的成员为准。
- 父级最终结果有显示字符上限；当前没有 Spill 句柄取回被截断的模型可见投影。

## 与其他主题的关系

- [为什么子 Agent 不是一次工具调用而是一套委派生命周期](为什么子Agent不是一次工具调用而是一套委派生命周期.md)解释 Workflow 的每个 `agent()` 如何获得独立子 Session、权限和结果。
- [Ralph 为何每轮使用全新 Agent 与有界交接](Ralph为何每轮使用全新Agent与有界交接.md)解释固定顺序迭代为何不开放为通用脚本参数。
- [Code Mode 为何让程序编排仍服从工具治理](../04-平台能力/CodeMode为何让程序编排仍服从工具治理.md)解释单次模型步骤内的程序化工具编排；Workflow 则把多子 Agent 调度放入独立运行。
- [会话是事实账本](会话是事实账本.md)解释顶层 Workflow 观察事件为何能在刷新后重建业务记录。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释 Workflow 使用政策为何由工具插件拥有。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`packages/workflow/workflow/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow/src/index.ts)、[`runtime-types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow/src/runtime-types.ts)、[`types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow/src/types.ts) | Engine 接缝、启动请求、持有者运行、终态、错误分类与只观察事件 |
| [`packages/workflow/workflow/src/invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow/src/invariant.ts)及全部测试 | Workflow 与成员事件配对、身份稳定、结束条件和监听器隔离 |
| [`packages/workflow/workflow-worker-thread/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow-worker-thread/src/index.ts)、[`runtime.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow-worker-thread/src/runtime.ts) | 启动前校验、脚本 hook、流水线与屏障、fatal/null 纪律、并发与数量上限 |
| [`packages/workflow/workflow-worker-thread/src/host.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow-worker-thread/src/host.ts)、[`session.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow-worker-thread/src/session.ts)、[`protocol.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow-worker-thread/src/protocol.ts) | Host/Worker 协议、子 Agent 启动与释放、取消竞态、死亡清理、事件配对和有界静止 |
| [`packages/workflow/workflow-worker-thread/src/realm.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow-worker-thread/src/realm.ts)及[`realm.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow-worker-thread/tests/realm.spec.ts) | 普通 JSON 物化、拒绝损失值、Realm 信任前提和总失败渲染 |
| [`packages/workflow/tool-workflow/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/tool-workflow/src/index.ts)、[`types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/tool-workflow/src/types.ts)、[`invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/tool-workflow/src/invariant.ts) | 模型工具 Schema、系统提示政策、前台收集、结果渲染和父 Session 耐久观察记录 |
| [`ui-workflow-run/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-workflow-run/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-workflow-run/tests) | 运行/成员事件回放、缺起点的待定状态、异常展开、有限子会话跳转、样式和只读审计边界 |
| `packages/workflow/` 下全部单元、集成、源码/构建 Worker 与真实 API 测试 | 并发、结构化子结果、启动竞态、取消、Worker 死亡、释放、环境清理、持有者生命周期和真实组合行为 |
| [动态 Workflow 设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-05-dynamic-workflows.md)、[Chat 耐久记录设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-08-10-durable-workflow-runs-in-chat.md) | 脚本编排动机、三层能力、Worker 取舍、严格失败、非目标和执行/观察分离 |
