---
title: 浏览器为何从 Host 事实重建会话对象
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/client/runtime/
  - ../../.agents/notes/implemented/architecture/2026-08-05-slot-declaration-injection.md
  - ../../.agents/notes/implemented/architecture/2026-08-08-client-tool-presentation-ownership.md
  - ../../.agents/notes/implemented/architecture/2026-08-09-client-conversation-node-assembly.md
---

# 浏览器为何从 Host 事实重建会话对象

## 本页回答什么

为什么浏览器不能直接把会话列表、对话消息和工作区放进 React 状态？断线重连、向前翻页、实时 Token、远端删除和插件热替换同时发生时，怎样保证用户仍在操作同一个 Session？为什么 Client Runtime 只维护可丢弃的读模型，却仍需要 Session、Workspace、Scope、Conversation 和 Slot 这些长生命周期对象？

## 业务结论

Client Runtime 是 Host 事实与界面之间的“对象层”。Host 继续拥有 Session 日志、投影、工作区、队列、待答交互和运行状态；浏览器把列表基线、历史窗口与两条实时流对账，生成引用稳定、可订阅、可按会话隔离的对象。页面刷新或连接换代后，这些对象可以重新构造，不能反过来成为业务正本。

这样设计主要解决四类用户问题：会话不会因组件卸载丢失；实时事件不会被较晚返回的旧基线覆盖；历史翻页不会让正在流式输出的卡片换身份；插件可以独立贡献业务节点和界面入口，而不要求 Session 核心认识每一种消息或工具。

```mermaid
flowchart LR
  H["Host 事实：列表、日志、投影、工作区、实时帧"] --> M["Client Runtime 对账"]
  M --> S["稳定 Session / Workspace 对象"]
  S --> C["Conversation 业务 Context 与视图快照"]
  S --> P["待答交互、队列、Job、选择与作用域"]
  C --> U["React 与插件插槽"]
  P --> U
  U -->|"提示、取消、回答、重排等意图"| H
  H -. "始终是最终事实源" .-> M
```

## 为什么不让 React 保存业务状态

组件生命周期由路由、布局和插件装卸决定，不等于 Session 生命周期。若组件同时拥有历史数组、运行状态、待审批请求和工作区成员关系，同一事实会在多个页面副本中分叉，断线时也很难判断哪一份可以保留。Runtime 因此不依赖 React，先建立每个 Session 一份常驻对象和不可变快照，再让界面按需订阅。

不可变快照不是把所有内容反复复制。列表行、对话节点、队列数组、投影值和 Workspace 实体都尽量保留未变化对象的引用，只在对应事实改变时替换。界面由此可以用引用相等跳过无关刷新，同时业务层仍能立即完成对账。

通知节奏与业务更新分离。结构变化和最终结果通常在微任务边界发布；受控输入可以同步发布；高频 Assistant 分片可在动画帧合并。每个 Token 仍同步进入业务 State，被合并的只是节点构建与界面通知，因此流畅度优化不会丢失模型输出。

## Session 为什么必须由 Host “出生”

浏览器不会先虚构一个本地 Session 再等待服务端确认。创建请求预分配 ID，但只有 Host 发布列表行后，这个实体才进入可解析状态；普通失败可以保留预分配 ID供重试，却不能把本地草稿冒充已存在会话。这个规则让多标签页、远端创建、工作区附着失败和重连都服从同一实体来源。

SessionManager 只为真正被访问的 ID 构造 Session 对象，列表中的冷会话不必全部加载历史。实时审批、问题、队列和投影可以先落入按 Session ID 保存的缓冲或读模型，之后实例化的 Session 接管同一份事实。普通日志事件则不会为不可见会话制造对象，从而让大量历史 Session 的内存成本与当前使用量相关。

删除也不是立即销毁一切。已从列表消失但仍在当前舞台上的 Session 作用域会被冻结，直到界面切换后再释放，避免正在退出的组件突然失去依赖；未被展示的已删除对象可以直接清理。若同一 ID 在延期清理前重新出现，清理会被取消。

## 列表基线与实时变化怎样避免互相覆盖

会话列表和工作区列表都采用“拉取基线期间记录增量，基线返回后重放增量”的方法。一次较慢的 `list` 响应只能说明请求发出时的状态，不能覆盖其间已经收到的创建、删除、运行变化或工作区调整。

第一份成功基线把列表从 `pending` 推进到 `ready`，之后刷新失败可以展示错误，但不会把系统退回“尚未建立初始事实”。后续基线也不会随意重新排列已经建立的会话相对顺序；用户正在阅读的列表应保持稳定，真正需要权威顺序的 Workspace 则单独维护 Host 确认顺序、乐观移动和失败回滚。

投影按每个键的事件序号采用“更高序号获胜”。实时标题或目标状态若比历史响应新，旧基线不能覆盖；重连订阅基线又可以删除高于 Host 耐久水位的幽灵值，处理宿主在崩溃前发出但尚未持久化的帧。它与 Host 的投影机制共同保证客户端可以落后，不能长期领先于正本。

## 打开会话为何只加载一个连续窗口

Session 首次进入舞台时只请求最新历史尾页，同时缓存加载期间到达的实时事件。历史落地后按序号去重并拼接；若订阅水位证明中间存在缺口，就额外拉取一次尾页修复，而不是在本地插入一个洞。

向前翻页只接受与当前首事件连续的更老页面。页面可以与现有窗口重叠，重叠序号被去重；若页面不连续则失败软化，保留当前可用窗口并停止继续猜测。重连、显式重同步或缺口修复可以替换整个窗口，普通实时追加与历史前插则保留已有业务对象和界面节点身份。

打开、修复和重同步都有代际围栏。旧异步请求即使在新一轮同步之后成功，也不能落入当前对象；并发打开共享一次请求，修复缺口也会合并。连接代死亡时，审批和问答等只对该代有效的可回答对象会被清除，等待 Host 重放仍有效的请求。

## 对话为什么不是日志数组的直接渲染

Session 只维护连续事件窗口，不理解“Assistant、Tool、命令、压缩、重试或未来业务卡片”的具体含义。业务插件注册 Event Definition：它从单个事件推导稳定业务 ID和开始/更新角色，折叠自己的 State，并按需生成某个视图的节点。View Builder 再把不同业务节点组织为 Chat、Trajectory 等目标快照。

一个事件可以同时更新多个业务对象，例如模型重试既影响 Assistant 步骤，也影响回合错误和尾部状态。每个 Definition 只修改自己的 Context；未被同一目标任何普通 Definition 认领的表面事件才进入未知事件回退。Session 核心因此不需要一个不断膨胀的业务 `switch`。

Context 键由 `kind + 业务 ID` 生成，而不是使用数组位置或事件序号。Tool 可用调用 ID，Assistant 可用 `turn:step`，命令可用命令 ID。流式到最终、运行中到已结算、分页补齐开始事件，都保持同一节点键，避免 React 卡片在状态转换时被卸载重建。

## 历史从后向前加载，为何业务仍只向前计算

向前翻页描述的是网络取数方向，不是 State 折叠方向。Assembler 始终把当前窗口按事件序号升序排列，从唯一开始事件调用 `start()`，再依次调用 `update()`。如果尾页先看见 Tool 结果、旧页后来补上 Tool 调用，Context 会保留结果，开始事件到达后再从头向前重放。

业务可以在初始化时读取严格早于自己的同类或其他业务前驱。Assembler 记录前驱键、修订号和“更老历史尚未加载”的窗口缺口；旧页补出更近前驱、前驱 State 更新或确认已经没有更老历史时，只重放真实依赖者及其传递后继。依赖只从较早开始点指向较晚开始点，避免时间方向上的循环。

实时追加不会扫描所有历史 Context。每个 Definition 只匹配新事件并直接定位一个业务 ID；普通更新只折叠该 Context，边界事件只重算所属回合的位置。成本主要随 Definition 数量和真实受影响对象增长，而不是随全部历史长度增长。

## Turn、Step 与业务节点为什么分开

Turn 和 Step 是事件在会话中的位置事实，不是任何一个业务卡片的私有状态。LocationIndex 根据开始/结束边界与事件自带坐标建立 `session`、`turn`、`step` 或 `unresolved` 位置，并保留引用稳定的时间线。

`unresolved` 表示当前尾部窗口缺少更早边界，不应误判成 Session 级事件。旧页补齐后，只修正位置发生变化的 Match 并重放其业务 Context。结束边界也可以让尚未收到正式结果的 Assistant、Tool 或 Retry 呈现为中断或取消，而无需伪造业务终止事件。

Definition 可以把自己的只读派生值发布到 Step 或 Turn。发布固定先处理 Step 再处理 Turn，使回合尾部可以在同一次刷新中汇总各步骤的 Assistant 数据；不同业务只读自己声明的键，不能取得并修改别人的内部 State。这比让渲染器扫描整个日志推断当前回合更稳定，也更容易局部订阅。

## 工作区为什么也需要独立对象层

Workspace 不只是当前目录字符串，而是带稳定 ID、显示标题、Session 成员、人工顺序和归档集合的 Host 实体。其列表基线与 Session 列表独立就绪；只有两者都建立事实后，启动逻辑才会尝试恢复当前 Session或连接最近 Workspace，避免先到的一半数据做出错误选择。

“新建会话”按显式 Workspace、当前 Session 所属 Workspace、最近 Workspace 的顺序选择目标。连接 Workspace 时，可复用同目录、仍属该 Workspace、未归档且从未成功接受提示的空白 Session；第一次提示被拒绝不会把它错误标记为已使用，提示一旦被 Host 接受则空白状态单调转为非空，之后不会被旧摘要重新隐藏。

Workspace 重排可以先乐观显示，但 Host 帧优先于旧 RPC 回声，失败回滚到最近确认顺序。删除会留下墓碑，阻止在途旧基线把实体复活；归档保存完整集合快照，并只在当前 Session 被归档时清除选择。这里依赖 Workspace ID不复用，而不是依赖网络消息恰好按顺序到达。

## 选择、作用域与子 Agent 导航如何保持一致

当前选择被持久化，但列表暂时缺失该 ID 时只遮蔽、不销毁；首个权威列表确认它仍存在后才自动打开。每个 Session ID对应一个 Cordis 子作用域，同会话事件只到达本作用域和无作用域监听器，不会泄漏到其他 Session 插件。

子 Agent 仍以父 Session 与子地址访问。目录可以先把子级显示为可展开，再按需读取；成员变化在目录请求进行期间会被重放，失败的尾随刷新不能清掉已经观察到的变化。普通分叉是独立根分支，不计入子 Agent 后代统计；循环、孤儿和异常深度都失败软化，不能让侧栏挂死。

一次性子 Agent 只读历史，不暴露继续提示或取消；可持续子 Agent 可以继续对话，但图片等能力仍按远端契约限制。Runtime 负责导航和调用面，真正的子 Agent 生命周期、权限和提示词仍由 Host 端能力拥有。

## 待答交互、队列与完成提醒为何不能靠猜

审批和问答以服务端 `rpcId` 标识，并在请求帧到达时创建可回答对象，权威 resolved 帧到达后立即失效。用户调用 `respond()` 只是提交答案，不能乐观删除请求；这样多个页面、重放和拒绝都能由 Host 最终裁决。问题在列表状态中优先于审批，便于用户先看到真正阻塞 Agent 的输入请求。

队列帧是完整快照，不是增删猜测。编辑、重排或删除通过 RPC 提交，客户端不先改本地队列；`session/subscribed` 先清除上一连接代的旧队列，随后由新快照恢复。实时 steering 只有在日志证明它已经成为用户消息时才从临时位置交接到耐久对话，运行状态变化不能被用来猜测队列是否消费。

完成提醒只在已观察到的 `running → idle` 且用户没有正在观看该 Session 时激活；首次看到一个本来就空闲的会话不提醒。重新运行、选择、删除都会清除提醒。后台 Job 同样以 Host 发来的完整集合镜像，没有 Session 实例也能显示，重订阅时清空上一代，因为“没有任务”不会额外发送空基线。

## 插槽为什么属于运行时而不是组件树

Slot Registry 是客户端插件组合的生命周期账本。父插件声明界面位置，业务插件贡献条目；根插槽内建且只能由统一渲染宿主挂载。贡献不存在的插槽会加载失败，重复声明、同一 Store 句柄跨作用域和缺失渲染器也失败出声，避免错误组合静默缺功能。

贡献方可能先于声明方加载，因此显式 `inject(slot, callback)` 等待该插槽的一次声明生命周期。声明消失会同步释放其下贡献和 Store，使用同名键重新声明也属于新代，回调必须重新执行；普通条目变化不会无故重启注入。贡献方卸载则只移除自己的内容。两种所有权相交，却不需要让贡献方继承声明插件的能力。

每个 Store 定义是创建实例的规格，不是全局单例。实例由“Store 句柄 × root 或 Session 作用域”确定，多条贡献可以共享同作用域实例；最后一个持有者离开或 Session 作用域死亡时释放，并清理对应持久化键。业务状态因此跟随正确实体，而不是跟随某个 React 组件偶然存活。

对话节点和工具呈现也使用这条组合路径。Runtime 只提供业务 Context、位置和目标快照；Conversation 插件决定 Tool 调用/结果如何成为稳定节点；Tool UI 再递归组织根调用和 Code Mode 子调用，并按工具名分派具体卡片。业务工具只注册自己的原子渲染器，不读取 Session 日志，也不负责整棵调用树。

## 对 Agent、系统提示词、Token 与 KV Cache 的影响

Client Runtime 本身不向模型加入消息、工具、系统提示词或参数，也不执行模型调用。历史重建、投影刷新、界面节点与工作区选择都是模型不可见的客户端读模型，因此没有直接 Token 消耗，也不会改变 KV Cache 前缀。

用户从客户端提交提示时，Runtime 会在每次操作现场读取浏览器当前 IANA 时区并随请求发送；无法解析时区会在本地失败，不能偷偷使用过期或猜测值。模型选择、Agent 预设、提示内容、队列编辑和交互回答会通过 Host 业务链影响后续行为，但影响来自这些动作本身，不来自对象层或 React 呈现。

上下文注入记录的来源标签会被转成人类可读说明，例如插件、工作区指令或跨会话回忆；未知新来源与新展示形式会退化为不透明呈现，而不是让旧客户端错误解释。授权类错误在界面上可以去除宿主前缀以改善可读性，但原始 Session 日志不会被改写。

## 边界与失败方式

- 浏览器对象层是可重建读模型，不提供离线编辑正本；Host 不可达时不能把本地状态冒充已提交动作。
- 两条实时流没有跨流全序，正确性依赖基线、水位、完整快照、墓碑和幂等对账，而不是到达顺序。
- 当前会话历史只加载连续窗口；未加载前缀可能使位置或前驱暂时 unresolved，界面需要允许后续修正。
- Definition 注册变化会重建已驻留 Session 的对话业务对象，适合低频插件生命周期，不适合作为每事件动态配置。
- Slot 和 Store 生命周期能隔离组合与作用域，不能把不可信客户端插件变成安全代码；插件仍运行在浏览器应用进程中。
- 通知合并保证最终快照和完整 State，不保证用户看到每个中间 Token 帧。
- Fixture 与测试假客户端证明协议和竞态处理，不定义生产数据、模型目录或功能承诺。

## 与其他主题的关系

- [浏览器为何通过统一 Host 网关操作 Agent](../04-平台能力/浏览器为何通过统一Host网关操作Agent.md)解释客户端对象所消费事实的业务来源与身份政策。
- [浏览器连接为何采用 HTTP 上行与 WebSocket 双下行](../04-平台能力/浏览器连接为何采用HTTP上行与WebSocket双下行.md)解释基线与实时帧使用的物理载体、连接代和信任围栏。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释为什么模型可见事实必须先进入可回放日志。
- [会话状态为何从事实日志投影而不由客户端重算](../04-平台能力/会话状态为何从事实日志投影而不由客户端重算.md)解释 Host 投影、水位和缓存为何仍是客户端读模型的上游。
- [为什么子 Agent 不是一次工具调用而是一套委派生命周期](../02-Agent运行机制/为什么子Agent不是一次工具调用而是一套委派生命周期.md)解释客户端目录背后的真实委派、恢复和权限语义。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`src/client/sessions/manager.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/sessions/manager.ts)、[`service.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/sessions/service.ts) | Session 延迟实例化、列表基线与增量重放、选择持久化、作用域冻结/清理、子 Agent 目录、待答交互、完成提醒和 Job 镜像 |
| [`src/client/sessions/session.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/sessions/session.ts)、[`projection-store.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/sessions/projection-store.ts) | 连续历史窗口、加载期拼接、缺口修复、重同步代际围栏、提示/取消/回答、队列及投影更高序号获胜 |
| [`src/client/sessions/conversation-assembler.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/sessions/conversation-assembler.ts)、[`conversation-location-index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/sessions/conversation-location-index.ts) | Definition/Context/View 分工、replace/prepend/append 三路径、前驱依赖重放、发布节奏、Turn/Step 位置和分阶段业务数据 |
| [`src/client/contract/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/runtime/src/client/contract)、[`src/client/conversation/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/runtime/src/client/conversation) | 不可变 Store、会话与工作区对外面、业务节点契约、注册唯一性、Cordis 生命周期及目标视图工厂 |
| [`src/client/workspaces/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/runtime/src/client/workspaces)、[`src/client/ordered-baseline.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/ordered-baseline.ts) | Workspace 基线、在途增量、稳定顺序、乐观移动、墓碑、归档、初始选择和空白 Session 复用 |
| [`src/client/slots.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/slots.ts)、[`src/client/contract/store.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/contract/store.ts) | 插槽声明/贡献所有权、声明代注入、Store 作用域实例、持久化清理和根渲染宿主 |
| [`tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/runtime/tests) | 打开/重连/分页竞态、引用稳定性、流式发布、投影水位、队列交接、工作区回滚、作用域、插槽热替换、循环与深度保护等行为证据 |
| [对话业务节点设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-09-client-conversation-node-assembly.md) | 从集中日志折叠转向目标中立 Assembler、稳定业务 ID、向前重放、位置数据、局部依赖和视图所有权的设计依据 |
| [插槽声明注入记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-05-slot-declaration-injection.md) | 声明与贡献独立装卸、声明代、事务回滚和两侧生命周期交集的依据 |
| [客户端工具呈现记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-08-client-tool-presentation-ownership.md) | Runtime、Conversation、Tool UI 与具体业务工具之间的数据和呈现职责划分 |
