---
title: 浏览器为何通过统一 Host 网关操作 Agent
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/host/apiproxy/
  - ../../.agents/notes/implemented/architecture/2026-07-19-gui-layering-and-rpc-protocol.md
  - ../../.agents/notes/implemented/architecture/2026-07-19-gui-web-client-architecture.md
  - ../../.agents/notes/implemented/architecture/2026-08-10-remote-event-delivery.md
  - ../../.agents/notes/implemented/bug-fix/2026-08-13-bounded-cold-blank-verification.md
  - ../../.agents/notes/implemented/feature/2026-06-30-session-store-fork-api.md
  - ../../.agents/notes/proposed/architecture/2026-07-29-durable-last-activity-index.md
---

# 浏览器为何通过统一 Host 网关操作 Agent

## 本页回答什么

浏览器为什么不能直接持有 Agent、Session、设置或文件系统对象？为什么会话列表、历史、发消息、审批、工作区、模型选择和日志下载都汇入同一个 Host 网关，却仍按业务领域保持独立契约？为什么实时事件与普通请求使用不同物理通道，但共享同一种 RPC 身份和校验纪律？本页从产品边界、会话所有权、一致性、安全和故障恢复解释统一 Host 网关的设计。

## 业务结论

`dsh-host-apiproxy` 是产品客户端进入 Harness 的统一 Host 控制面。它把浏览器提出的业务意图翻译成对权威 Session、Agent 和各领域服务的操作，把宿主事实投影成浏览器可验证的响应与事件，并在跨进程或跨网络边界处执行身份、参数、所有权、权限和错误收敛。它不是 Agent 的另一个实现，也不是把宿主对象序列化给前端。

统一不等于把所有业务揉成一个巨型接口。会话、子 Agent、工作区、模型、设置、凭据、Skill、目标、审批和问答各自拥有请求与返回语义；统一的是进入 Host 的协议、关联 ID、Schema 校验、取消、流式下行、错误模型和生命周期。这样浏览器只依赖稳定业务契约，宿主能力仍由各插件负责，未来的 Web、进程内客户端或 Electron 载体可以复用同一业务面。

```mermaid
flowchart LR
  U["用户与浏览器 UI"] --> C["客户端业务对象层"]
  C --> W["统一 RPC 契约与客户端载体"]
  W --> G["Host ApiProxy 网关"]
  G --> S["Session 与 Agent 权威对象"]
  G --> D["工作区、设置、凭据、模型等领域服务"]
  S --> E["会话事件与投影"]
  D --> H["Host 状态事件"]
  E --> W
  H --> W
  G -. "不直接实现领域能力" .-> D
```

## 为什么浏览器不能直接操作运行时对象

浏览器位于不同的执行环境和信任范围：它没有 Node.js 服务对象、Cordis 作用域、进程内取消信号或本地持久化句柄，也不应获得文件路径任意访问、凭据枚举和插件内部对象。若把运行时对象直接暴露给页面，客户端将同时承担宿主生命周期、冷会话恢复、子 Agent 所有权、并发互斥和错误分类，任何 UI 版本差异都可能改变 Agent 行为。

Host 网关因此只接受业务载荷，例如“向某会话排队一条消息”“把会话移动到某工作区”“选择一个模型”“回答这次审批”。网关在宿主侧解析真实对象、检查当前组合是否具备能力、执行最早可确定的拒绝，再返回稳定结果。浏览器永远不能用一个 Session ID 自动换取宿主对象引用；ID 只是需要重新授权和解析的地址。

这个边界也保证客户端展示不是第二个事实系统。浏览器可以有乐观回显、局部缓存和不可变快照，但会话日志、Agent 注册表、工作区注册表、设置提供方和凭据提供方仍是各自正本。重连时客户端通过基线与增量重建，而不是要求 Host 接受前端状态覆盖服务端事实。

## 为什么契约、载体与实现要分三层

浏览器安全的 `api/` 层只定义领域接口、带品牌的标识、错误联合和 Zod Schema，不依赖 Node.js。Fetch 载体负责把窄业务调用包装成完整线消息、发送、解析和关联；`createApiProxy` 才负责调用宿主服务。三层分开后，“新增一个业务动作”和“从进程内 Fetch 换成 HTTP、WebSocket 或未来 IPC”不会互相改写。

协议把所有消息按“谁发起”和“请求或响应”分成四类：客户端请求、服务端响应、服务端请求、客户端响应。发起者生成 `rpcId`，响应者只能原样回填；普通推送也拥有自己的关联 ID，可回答的审批与问答则在重放期间保持同一 ID。业务代码不自行造协议包，从而避免一部分调用漏掉校验、观测或关联。

普通业务失败使用 HTTP 200 内的 `RpcResult` 表达，例如会话不存在、模型不可路由、工作区冲突或输入不合法；404、415、400、500 只表示路径、媒体类型、请求体或载体本身失败。客户端因此可以稳定地区分“业务拒绝”和“连接损坏”，不会把一个可展示的业务错误误当成应无限重连的网络故障。

每个方向都做两级校验：先验证完整信封与路径方法一致，再按具体方法验证业务载荷或返回值。TypeScript 接口是业务签名正本，Schema 是不可信线边界的运行时证明，方法表把两者锁在一起。Host 返回一个结构不符的成功值也会在客户端被拒绝，而不是让畸形状态进入 UI 对象层。

## 为什么普通调用与实时下行分开

创建会话、读取历史、选择模型等动作有明确请求与结果，适合有界的一问一答；Token、会话事件、队列、投影、审批请求和 Host 拓扑变化则由服务端主动发生，必须持续下行。把二者强塞进轮询会增加延迟和重复读取，把全部动作塞入长连接又会让业务错误、超时和响应关联变得不清楚。

因此协议保留两个逻辑流：会话复用流承载 `session/event`、订阅基线、队列、Job、投影、审批和问题；Host 流承载会话与 Agent 状态、工作区、归档集合及受名单约束的 Remote 事件。进程内 Fetch 载体可用 SSE，同源 Web 产品可由 WebSocket 承载下行；物理通道变化不改变帧类型、`rpcId` 或业务处理。

流开始先给出可辨认的就绪点，客户端只有在传输真正可读后才认为连接建立。单个畸形帧被丢弃而流继续，流实现中途失败则转换成一个 `stream/error` 后关闭。这个取舍让一条坏数据不会摧毁整个页面，同时把连接级故障明确交给客户端重连状态机。

## 会话为何同时支持热对象与冷日志

会话列表必须同时看见正在运行的 Agent 和只存在于持久化介质的冷 Session。网关合并两者并按 ID 去重；历史读取可以直接检查冷日志，不必为了查看记录而恢复 Agent。只有发消息、模型切换等确实需要运行时的动作才会通过去重的恢复路径取得 Agent，避免两个并发请求创建两个拥有同一会话的执行实体。

子 Agent 仍受父级所有权约束。普通会话入口可以读取子会话历史，但不能把一个由父 Agent 管理的子会话当作普通 Agent 恢复、收养、改队列或取消；专用子 Agent 接口会校验父子地址、运行模式和权限。这防止客户端仅凭猜到的 Session ID 绕过委派生命周期。

“空白会话”不是“日志里没有事件”，而是尚未出现 `turn/start`。命令、标题、计划或边界事件不应让新会话入口消失。冷会话列表又不能为每一行读取完整日志，所以它只对足够小且位置可用的工件做有界核验；缓存能证明非空时可直接信任，缓存说空却可能落后，因此不能据此隐藏会话。无法确认时宁可多显示一个空行，也不能隐藏真实对话。

冷会话的最近活动也不能使用文件修改时间，因为恢复、修复和边界追加都会改写 mtime，却不代表用户刚发过消息。当前列表优先采用“最后一次人类提示”投影，缺失时保守回退到创建时间；这可能把会话排得偏后，但不会因仅仅打开会话而错误置顶。把该值写入权威持久索引仍是提案，不应把拟议设计写成当前保证。

## 历史、增量与投影如何避免双重事实

历史接口返回原始 Session 事件，并按消息边界分页，避免一页从某条消息或工具交换的中间切开。尾页可附带带 `asOfSeq` 的完整投影基线；较早分页只补事件，不重复发送全会话状态。实时流随后推送新事件和发生变化的完整投影值，客户端按序号选择更新的事实。

订阅基线携带 `lastSeq`，用于检测“先读历史、再接实时流”之间是否有缺口。客户端重连不是从任意前端快照续写，而是重新打开流、刷新列表、重读打开会话的尾部，并在基线水位高于本地尾部时补读一次。事件以 `seq` 去重，投影以更高水位获胜，由此把网络重放、乱序窗口和页面切换限制在展示层，不改变日志正本。

工具卡的调用视图、终端视图和差异视图是 Host 根据工具 Presenter 即时计算的非耐久展示，不写回 Session。Presenter 缺失或抛错时保留原始事件并退化为通用卡片；展示失败不能污染历史。Job 帧同样只发布客户端需要的完整集合，删除所有者对象、内部报告位和输出上限等宿主实现字段。

## 用户输入为何先经过网关再进入 Agent

浏览器提交消息时，网关校验会话所有权、当前模型是否可路由、时区名称和内容结构；图片要先逐个验证并持久接纳，整批都安全后才把精确用户消息交给收件箱。`rpcId` 和规范化浏览器时区作为来源信息随该条消息进入 Session，支持乐观回显对账和请求时间语义，但不会变成全局环境变量。

排队、插队和转向都操作带稳定 `MessageId` 的收件箱条目，编辑或删除必须命中精确条目；取消当前执行不会顺带清空未来队列。命令型消息可在 Host 入口同步返回命令结果，普通消息则只确认已经接受，实际 Agent 结果继续由会话事件流交付。

模型目录只提供建议，真实路由能力才决定是否可运行。选择可以指向目录尚未列出的可用模型，却不能指向没有适配器路由的提供方；包含持久或待处理图片时不能切到文本模型。选择写入会话日志，并在下一次模型组装前生效；保存为全局默认失败不会反转已经接受的会话选择。

## 分叉为何锚定已完成回合

用户从会话或某条消息分叉时，想要的是一段稳定、可继续运行的历史，而不是复制正在执行的半个回合。Host 把消息位置解释为回合锚点，选择该锚点之后第一个匹配的 `turn/end`；省略或超过末尾时选择最后一个已完成回合。锚点仍在未完成回合内则明确拒绝，不能悄悄退回更早历史，因为那会让用户以为点击的消息已经进入子会话。

子 Session 继承截至边界的事件、工作目录、预设、最新模型选择和谱系信息，并在发布后附着到源工作区。工作区附着失败时，已经发布的子会话不能假装不存在，错误会返回其 ID 供客户端对账和修复。由子 Agent 会话发起的普通分叉会挂到最近拥有工作区的祖先，并去掉子 Agent 运行所有权，使新分支成为正常可控会话。

## 审批与问答为何是可重放的临时控制面

审批和问答既不能只写日志等待浏览器轮询，也不能把用户答案当作普通提示词。Host 为每个待答交互建立内存待处理项，向会话流发送带稳定 `rpcId` 的 `*/requested`，客户端通过统一 `respond` 回填。第一个结构、会话、交互 ID 全部匹配的答案获胜；重复、迟到或未知答案只得到 `not-pending`，畸形答案得到 `bad-response`。

浏览器刷新或流重连后，仍待处理的请求会用原 `rpcId` 重放，因此 UI 可以恢复控制，而不会制造第二次审批。回答、取消或网关卸载都会结算等待者并广播 `*/resolved`，让多个观察页面收敛。会话日志里的 asked/decided 事件负责耐久审计，Host 待处理表负责实时裁决，两者用途不同。

## 工作区、预设、Skill 和目标为何都经过同一控制面

工作区接口管理的是“项目目录与会话的产品分组”，不是文件删除器。创建只接纳真实目录并串行去重；删除工作区注册不会删除目录或其中会话；归档会话改变全局展示集合，却保留工作区归属和会话事实。顺序调整返回并推送完整已提交顺序，提交失败时不发布虚假增量。

Agent 预设接口读取 Host 名录和信任标签，但切换只允许尚未开始对话的会话。选择写入日志，冷会话与历史 Presenter 根据记录的当前预设作用域解析；创作采用复制到新 ID，官方预设只读，浏览器不能提交原始路径逃出预设根。Skill 列表也按目标会话或预设作用域读取，不需要仅为看目录而恢复 Agent，真正调用 Skill 仍是普通消息 `/name`。

目标接口只是把浏览器动作路由到该 Session 自己组合的 Goal 服务。如果当前预设和全局组合都没有该能力，网关明确说明缺失，不会静默成功。统一 Host 面让这些领域共享身份和错误纪律，却没有把它们的业务状态收归网关。

## 设置与凭据为何采用不同信息方向

设置可以读取，但只能读取显式允许暴露给 Web 的命名空间；返回值按 Schema 分层并脱敏，写入支持修订号比较，过期页面会得到冲突而不是覆盖新值。打开设置文件时路径由宿主提供方解析，浏览器不能传入任意本地路径。提供方或模型目录撤掉命名空间后，旧页面也不能继续修改它。

凭据更严格：客户端可以询问指定引用是否已配置、来源和能否写入，可以设置或删除一个已知引用，但不能枚举全部凭据，也永远读不到值。环境变量遮蔽的凭据会显示为不可写；临时模型发现可以携带本次表单中的 API Key 调用适配器，但不会保存、回显或把密钥写入错误详情。

所有写请求要求 JSON 媒体类型。普通跨站 HTML 表单无法作为“简单请求”执行这些操作，浏览器必须先通过 CORS 预检；这是一道重要的跨站写入围栏，但不代替 Web 服务器的来源、认证和部署策略。

## 本地桌面动作与日志导出为何留在 Host

选择目录、列目录、创建目录和打开路径依赖本地操作系统或受控浏览能力，不能由页面自行完成。原生打开器不使用 Shell 字符串拼接，按 macOS、Windows、Linux 和 WSL 选择参数化命令，尊重取消，并能判断当前部署是否真的有可见桌面。浏览器可渲染文档优先交给默认浏览器，其他文件使用系统关联；无桌面的部署会诚实返回不可打开。

会话日志导出也是 Host 专用下载，而不是普通 JSON RPC。它直接读取持久化后端的原始工件，必要时先对热 Session 做 flush，可选遍历子 Agent 谱系并收集日志引用的媒体，以原文件名和分层路径流式写入 ZIP。64 KiB 分块和反压避免把大型会话树全部堆进内存；取消会向后端与附件读取传播，缺少任何请求包含的子工件或媒体会让整个导出失败，避免生成貌似完整的残缺档案。

## 与 Typert Remote API 的关系

Host ApiProxy 是面向产品客户端的统一控制面，拥有会话恢复、UI 基线、审批问答、工作区、设置、凭据和本地桌面等产品政策。Typert Remote API 则面向可生成、可发现的远程业务方法，把服务定义、身份解析和传输拆开。二者不是重复实现同一层。

在当前组合中，Remote 事件可以借用 Host 事件流送达浏览器，但只能通过显式名单，并保持远程领域自己的载荷类型；Host 不扫描注册表、不猜测所有事件，也不替 Remote 提供重放、作用域或投影。这个迁移关系让新的业务契约可以逐步进入 Typert，而产品控制面的会话一致性和兼容职责继续由 Host 网关承担。

## 对 Agent 逻辑、系统提示词与 Token 的影响

网关本身不向模型请求添加系统提示词、工具 Schema 或隐藏消息，也不调用模型，因此只读列表、流订阅、设置操作、工作区操作和导出对主 Agent 的 Token 与 KV Cache 没有影响。它也没有自己的模型可见工具面。

浏览器提交的用户消息、图片、模型选择和时区在通过校验后进入现有 Agent/Session 业务链，随后是否进入模型由那条链的正常规则决定。网关记录来源与路由事实不是额外提示词；但用户内容最终成为模型消息，模型选择改变后续请求路由，这些是用户动作的业务效果，不是网关暗中注入。

## 边界与失败方式

- 网关是宿主政策边界，不是完整 Web 安全方案；JSON 媒体类型围栏仍需与来源检查、部署认证和网络暴露策略一起使用。
- 会话事件流当前采用重连重建而非任意游标续传；断线窗口通过历史水位补读，不能把客户端内存当作耐久缓存。
- 冷会话空白与最近活动在缺少新鲜投影时选择保守可见和偏旧排序；这保护不丢会话，却可能多显示空行或把最近会话排后。
- 用户节奏型调用不使用默认 30 秒截止时间，但仍受调用方和连接取消；普通有界调用超时表示传输健康失败，不证明宿主动作从未发生。
- 审批和问答待处理表只存在于进程内；重连可重放，Host 进程终止会结算当前等待，却不提供跨进程恢复中的未答交互续接。
- Session 导出读取的是原始持久化工件，后端若不支持逐会话原始读取会返回不支持；请求包含的后代或媒体缺失时不会静默跳过。
- Presenter 视图、Job 视图和 Host 投影是派生展示；原始 Session 事件及各领域正本仍是审计与恢复依据。

## 与其他主题的关系

- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释为什么网关提供历史与增量，却不能成为第二份会话正本。
- [会话状态为何从事实日志投影而不由客户端重算](会话状态为何从事实日志投影而不由客户端重算.md)解释投影水位、缓存与全量值更新。
- [会话日志为何通过浏览器流式导出](会话日志为何通过浏览器流式导出.md)深入说明原始工件、谱系、媒体和 ZIP 反压。
- [Agent 预设为何把人格、工具与政策组合成每会话身份](../03-系统提示词/Agent预设为何把人格工具与政策组合成每会话身份.md)解释预设切换与作用域为何必须由 Host 尊重日志事实。
- [远程 API 为何分开业务契约、身份策略与传输](远程API为何分开业务契约身份策略与传输.md)解释 Typert Remote 接缝与 Host 产品控制面的分工。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`api/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/host/apiproxy/src/api)、[`rpc-map.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/apiproxy/src/api/rpc-map.ts)、[`rpc.schema.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/apiproxy/src/api/rpc.schema.ts) | 浏览器安全领域契约、四象限消息、品牌 ID、业务错误联合、方法签名正本和双层线校验 |
| [`fetch/client.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/apiproxy/src/fetch/client.ts)、[`fetch/handler.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/apiproxy/src/fetch/handler.ts) | 载体封装、请求关联、默认截止时间、外部取消、JSON 媒体类型围栏、SSE 就绪/解析/错误和传输异常 |
| [`api-proxy.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/apiproxy/src/api-proxy.ts) | 热冷会话、恢复与所有权、历史/搜索/模型/消息/分叉、交互、工作区、预设、设置、凭据、流基线和 Host 事件的实际政策 |
| [`native-path-opener.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/apiproxy/src/native-path-opener.ts) | 跨平台无 Shell 打开、WSL 路径转换、浏览器文档策略、取消与桌面可用性判断 |
| [`session-export.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/apiproxy/src/session-export.ts) | 原始工件、热会话 flush、后代与媒体收集、ZIP 分块反压、取消和失败关闭 |
| [`tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/host/apiproxy/tests) | 全部领域契约、Schema、载体、热冷会话、并发、恢复、审批问答、搜索预算、投影、Presenter、工作区、原生动作与导出边界的逐文件验证 |
| [GUI 分层与 RPC 记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-19-gui-layering-and-rpc-protocol.md)、[Web 客户端架构记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-19-gui-web-client-architecture.md) | Host/Client 分层、协议与载体解耦、客户端对象层重建、不可变快照和重连语义 |
| [冷空白核验记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-08-13-bounded-cold-blank-verification.md)、[Session 分叉记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-06-30-session-store-fork-api.md) | 保守可见的冷列表、真实人类活动口径、稳定回合边界、谱系和工作区对账 |
| [Remote 事件交付记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-10-remote-event-delivery.md)、[耐久活动索引提案](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/proposed/architecture/2026-07-29-durable-last-activity-index.md) | 显式 Remote 事件名单、Host 流迁移关系，以及当前冷排序近似与未来正本索引的界线 |
