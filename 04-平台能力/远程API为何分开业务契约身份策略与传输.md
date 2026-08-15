---
title: 远程 API 为何分开业务契约、身份策略与传输
page_type: architecture
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/api/
  - ../../.agents/notes/implemented/architecture/2026-08-02-typert-remote-method-calls.md
  - ../../.agents/notes/implemented/architecture/2026-08-10-remote-event-delivery.md
  - ../../.agents/notes/implemented/process/2026-08-08-api-remotes-generated-contract-build.md
---

# 远程 API 为何分开业务契约、身份策略与传输

## 本页回答什么

本页解释 DeepSeek Harness 为什么不把浏览器 API 维护成一张中央路由表，而让业务服务声明 Remote 方法、API Remotes 选择应用能力并拥有 Agent/Session 身份政策、Gateway 负责类型化调用分发、Connection 负责物理传输；也解释严格生成契约、SRC 回退、冷 Session 恢复、作用域调用、取消、单向 Host 事件与构建顺序怎样共同工作。`packages/api/` 的 Host/Client 实现、配置和全部测试已完成逐文件核验。

## 中央 API Proxy 为什么不适合作为所有业务的正本

浏览器产品同时需要三种不同交互：一次请求得到一次结果的方法调用、需要多轮应答的审批或问题状态机，以及持续增量的 Session 事件流。若都集中在一个 API Proxy 中，业务方法、Host 路由、参数转换、客户端接口和运行 Schema 会在多个位置重复，任何签名变化都可能只更新其中一份。

Remote 技术栈先解决“一次请求、一次结果”的业务方法。业务包只声明哪些公开方法可以远程调用及其真实参数和返回类型；Typert 从 Host 程序生成严格描述符与消费端投影；Gateway 在运行时把描述符关联到当前服务；API Remotes 决定本应用实际暴露哪些能力；Connection 继续拥有 `/api`、请求编号、信任、序列化和响应封装。

```mermaid
flowchart LR
  B["业务 Service<br/>@Remote / @RemoteScope"] --> G["Typert 生成严格契约"]
  G --> A["API Remotes<br/>选择能力与身份政策"]
  A --> C["Client ctx.remote<br/>普通命名空间方法"]
  C --> N["Connection<br/>/api、rpcId、信任、载体"]
  N --> H["Host Gateway<br/>校验、lookup、Context、调用"]
  H --> B
```

## 四层各自拥有什么

业务服务拥有方法语义、请求/结果 DTO、公开类型和 Remote 标记。它可以直接标记现有方法，也可以在 wire 结果与内部对象不同时提供一个薄适配方法；未标记的公开服务方法永远不会因同处一个类而自动暴露。

Typert 描述符拥有端点、参数顺序、具名 wire 字段、普通值或 lookup 来源、作用域接收者、取消位置、严格编解码器和返回类型。Host 与 Client 各持有由同一模型生成的本地描述符；描述符不通过网络传送。

API Gateway 是通用执行器。Host 面提供 `ctx.typertGateway`，把当前描述符连接到当前 Cordis 服务、lookup 与 Context；Client 面提供 `ctx.remote`，把显式选择的贡献项装成可调用命名空间。它不知道哪个应用应暴露 Goal、命令或消息反馈。

API Remotes 是 BFF。Host 面拥有 Agent/Session 身份解析政策，Client 面显式导入并挂载本应用选择的 `/remote` 贡献。现行源码选择命令、Goal、动态 Cordis、只读插件清单和消息反馈；能力不是从 Host 运行服务自动发现的，新增业务面必须在装配点明确加入。

Connection 是载体。它拥有一个共享 `/api` 路由、RPC envelope、`rpcId`、HTTP 与未来传输适配、trusted-host 信任、请求取消和旧 API Proxy fallback。Gateway 只向 Connection 注册“我是否认领这个端点”和“如何处理已认领调用”，不自己注册 HTTP 路由。

## 契约为什么从业务方法生成

业务服务通过 `@Remote` 声明直接调用，通过 `@RemoteScope` 声明先解析某类 Context、再从该 Context 取得服务接收者。已经有其他基类的服务可以用显式绑定函数加入同一协议，而不用继承专用基类。

严格构建从 Host TypeScript 程序生成三样消费资产：运行时贡献包含端点、参数和 Schema；声明文件只投影被标记的方法及规范业务类型；声明映射把客户端方法导航回真正的 Host 实现。客户端不导入完整 Host 类型，也不维护结构相同的影子 DTO。

一个普通 Agent 参数在 Host 是活对象，在 wire 上是 `SessionId`。lookup 声明把两者对应起来，客户端类型只暴露规范 ID；Gateway 收到 ID 后交给当前 lookup provider 解析，业务方法永远不会被误传原始字符串。

取消参数必须是 Host 方法最后一个 `AbortSignal`。它出现在描述符元数据和客户端可选末参中，却不进入 JSON `args`。Connection 的请求信号由 Gateway 在所有业务参数后注入；业务方法是否真正停止仍取决于它继续观察或传递该信号。

## 严格 LIB 与宽松 SRC 为什么同时存在

正式构建使用 LIB 严格描述符。Typert 能看到真实 TypeScript 类型、公开符号、Zod codec、lookup 与 Context 声明、端点冲突以及取消参数类型，无法生成无损 wire 契约时构建失败。

源码直接运行时可能还没有生成产物，Gateway 因而支持 SRC 回退：读取 Remote 标记、公开方法的简单参数名和当前 lookup/Context 声明，普通值只检查 JSON 安全。它不理解解构、默认参数、rest、嵌套 lookup 或复杂类型，也不会推断可选字段。

SRC 是开发可用性，不是与严格模式等价的保证。一旦某端点曾出现严格定义，定义撤回期间 Gateway 仍认领该端点并报告 `definition-unavailable`，绝不回退到同名弱 SRC 调用。重新注册严格定义即可恢复；只有 Typert Registry 重启才忘记这段历史。

## Host Gateway 怎样完成一次调用

Gateway 先要求端点恰好是 `namespace/method`，载荷恰好包含一个普通对象 `args`。描述符列出的字段必须完全匹配：多余字段、缺少必填字段、符号键或非普通对象在业务代码执行前失败；严格声明允许 `undefined` 的 JSON 参数可以省略，lookup 身份不能省略。

普通参数由 codec 解码；lookup 参数先解码 wire ID，再由当前 provider 解析活对象；Context 调用先解析身份到目标 Context，再从其中读取描述符指定服务。provider 的 wire 名和规范类型符号必须与严格描述符一致，避免同名 key 换了协议却继续工作。

接收者必须保留一致的 Remote 绑定，目标成员必须仍可调用。Gateway 按描述符顺序组织参数，必要时追加信号，再以真实接收者调用业务方法；结果随后通过严格 codec 和 JSON 安全检查，`undefined` 只在协议明确允许时作为缺席结果。

每次调用都重新读取描述符、服务、lookup 和 Context provider。Gateway 只缓存当前 SRC 端点名称集合，并在 Cordis 服务集合变化时失效；它不缓存活服务或身份对象。热卸载后调用会明确不可用，不会落到陈旧对象。

Gateway 的结构化错误区分端点歧义、参数、绑定、服务、方法、provider、lookup、Context、输入与结果等基础设施责任。同进程调用可观察这些类别；通过 Connection 时，普通分发或业务异常目前折叠成 `internal`，而 BFF lookup 用 `TypertLookupFailure` 携带的既有 RPC 错误会保持原代码。

## 为什么客户端使用普通服务和函数而不是 Proxy

`ctx.remote.$mount()` 先验证一整份贡献：所有字段必须有严格 codec，端点不能重复，命名空间不能与 Remote 自身、现有 Cordis 服务或内部方法冲突。验证后，它同时注册描述符并创建 `remote.<namespace>` 子服务，将直接和作用域方法定义为普通可枚举函数。

普通函数让 Cordis 能追踪服务生命周期，也让保留的方法句柄在 Contribution 撤回后得到明确失败。最后一个方法撤回时，整个命名空间服务释放；批量安装中途失败会逆序回滚已经注册的方法和描述符，不留下半个 API。

客户端按描述符校验位置参数、构造无原型具名 `args`、调用 `ctx.connection.rpc.call('/api', endpoint, { args }, signal)`，并在结果交给业务 UI 前再次校验。`__proto__` 等 wire 名是安全自有字段，不会改变对象原型。

Contribution 挂载拥有一个取消控制器。调用者自己的信号与挂载生命周期合并；卸载会中止在途调用，迟到成功不再冒充有效结果。Connection 离线、取消或返回载荷无效都进入同一个 `RemoteResult` 错误分支，而装配错误继续抛出，让 UI 能区分“这次调用失败”和“API 根本装错”。

## Root 调用与 Agent 作用域调用为何可以共享一个端点

直接 `@Remote` 方法若恰好只有一个 lookup 参数，且存在同名 Context 声明与相同 wire 类型，生成器可额外投影作用域别名。Root 调用显式传 `agentId`；`agentCtx.remote` 从当前调用 Context 的 binder 取得身份，填入同一描述符的 lookup 位置。

`@RemoteScope('agent')` 则是另一种语义：身份用于先找到 Agent Context，Host 再从该 Context 取得业务服务，身份本身不成为业务参数。两种路径可能在客户端拥有相似调用体验，但 Host 接收者归属不同，描述符明确区分，Gateway 不从方法体猜测。

如果 Root 越过类型系统调用只能在 Agent Context 使用的方法，运行时会报告缺少 binder 或 Context 身份。没有把方法复制到每个 Agent；一个命名空间服务在访问时捕获调用 Context，因此多个 Session 可以共用定义而填入各自身份。

## BFF 为什么统一 Agent 与 Session 身份政策

远程业务常以 Session ID 指向 Agent 或 Session。BFF 解析器先复用 live Agent；没有 live Agent 时检查已附着 Session，再从 Session Persistence 列表和物理日志读取持久头部与事件。没有持久后端、找不到记录或记录缺少 `cwd` 都不会合成临时对象。

普通冷 Session 可以恢复。BFF 允许宿主按已持久化头部与事件构造 Agent Scope setup，因为原 Session 可能记录了产生历史时使用的 Agent Preset；在另一套工具和提示词下直接回放会让旧工具调用失去语义。Agent 默认值与 setup 由 Host 组合提供，API 层不硬编码具体 Preset。

同一 Session 的并发恢复由进程内 Promise Map 去重。持久检查、异步 setup 和正式发布之间可能有另一个路径先附着 Session 或发布 Agent，因此解析器在恢复前后重新检查当前注册表；普通胜者可被复用，失败后也会重新分类当前事实。

Subagent Session 不归通用 Web 会话恢复。持久头部标记 `origin: subagent`，或 live 子 Agent 能证明父级所有权时，BFF 返回稳定 `agent-busy`，指导调用者使用 Subagent 投递。即使 Subagent 在检查与恢复竞态中刚刚获胜，失败后的重分类也保持这道围栏。

同一个 `agentFor()` 同时配置 Agent lookup、Session lookup 和 Agent Host Context，并供尚未迁移的旧 API Proxy 方法复用。这样新 Remote 与旧 API 不会对“冷 Session 是否恢复、Subagent 是否拒绝”给出两套答案。

## 单向 Host 事件为什么不手写第二份类型

一次性方法不能替代设置、凭据、命令、模型目录和动态 Cordis 等 Host 变化通知。API Remotes 因而维护一份显式转发名单；当前名单里的事件按 Host 原名和原参数列表逐项转发，不投影、不重命名、不脱敏。

事件签名仍归事件所有者的 Cordis `Events` 声明。Host 与 Client 都导入相同的 client-safe 类型出口，`ctx.remote.$on(event, listener)` 的合法键由名单推导，监听器参数直接使用所有者声明。新增一条可转发事件只修改名单，不再维护 HostFrame 分支、客户端别名和重复参数类型。

只有无 Scope 绑定、返回 `void` 的单向事件可以进入名单，Host 编译面用静态条件检查。含活对象、需要投影/去重、可应答、waterfall/bail 或 Session 增量流的事件继续使用专用协议。

订阅归调用 Fiber 所有并随其释放；交付按注册顺序对当帧接收者快照执行。同步抛错或返回 Promise 后拒绝的监听器会被记录并隔离，不会阻断后续监听器或帧泵。无人订阅的 Host 事件直接丢弃，断线重连后不重放，消费方应重新获取当前状态。

## 传输共享为什么重要

Client Remote 发送的 wire 只有 `/api` channel、`namespace/method` 和 `{ args }`。Connection 创建 `rpcId`、RPC envelope 和 HTTP 请求，执行 trusted-host 政策，把已认领端点交给 Gateway，把未认领端点交给旧 API Proxy，再用同一响应结构返回。

因此从 HTTP 改成 WebSocket 不需要改业务 decorator、生成 DTO、Gateway 接口或 `ctx.remote` 编程面。相反，如果 Gateway 暴露 Fetch、Request 或路由句柄，物理载体就会穿透业务层，下一次迁移又要重写全部 Remote。

共享也保证浏览器信任不会因新 API 机制出现旁路。所有 Typert Remote 使用 Connection 的 trusted-host authority；这解决 Host/Origin 混淆，并不提供用户认证或每方法授权。可信 Host 当前可以调用已挂载的所有 Remote 端点。

## 为什么 api-remotes 是唯一拆分编译面的包

Host Typert 构建必须先从业务 Remote 方法生成 `/remote` 声明和运行贡献，Client 的 API Remotes 装配才能导入它们。干净构建的顺序因此是 Host tsc、Host tsdown/生成契约、Client tsc、Client tsdown，最后 Web。

`api-remotes` 同时有 Host 身份政策和 Client 贡献装配，是唯一明确拆成 Host/Client 两个 TypeScript Project 的包；根 `tsconfig.json` 只作为 solution，不进入任一聚合。两个项目用不同 `.tsbuildinfo`，但转发事件名单与其类型投影有意同时进入两面，让 Host 转发循环和 Client 订阅键面读取同一声明。

这不是所有双入口包的模板。普通 Client 插件即使有 Node loader 与浏览器入口，也仍属于一个 Client 编译面；只有无法消除的生成契约顺序才证明这项例外。

## 对 Agent、系统提示词、Token 与 KV Cache 的影响

API Gateway 与 API Remotes 不注册模型工具、系统提示词或 Session 模型事件。它们只承载应用调用和身份选择，因此没有直接 Token 或 KV Cache 成本。

远程调用可能触发会改变 Session 或模型输入的业务服务，例如创建 Goal、发送命令或修改设置；对应业务包仍拥有持久事件、提示词投影和缓存影响。API 成功不等于结果已进入模型，API 失败也不应被写成模型调用失败，除非业务动作本身到达该层。

## 边界与失败方式

- Remote 当前只处理一元方法；审批、用户问题和 Session 增量流拥有独立协议与生命周期。
- Client 能力集合由构建时显式贡献固定，不从 Host 当前服务自动发现；类型选中不保证目标进程此刻挂载了服务。
- SRC 只检查简单签名和 JSON 安全，严格业务类型保证属于 LIB；严格端点撤回时不会降级。
- lookup 政策按 key 配置，同一 `agent` 或 `session` key 目前不能为某个端点选择 live-only、另一个端点选择冷恢复。
- 普通 Gateway 与业务异常经 Connection 目前折叠为 `internal`；只有显式 `TypertLookupFailure` 保持既有 RPC 错误代码。
- 转发事件没有投影、脱敏、Scope 订阅或重放；名单本身就是允许消费者收到什么的安全评审点。
- trusted-host 是浏览器混淆防线，不是认证、授权或多租户隔离。
- 旧 API Proxy 仍承载未迁移方法和其他交互协议，迁移期间必须继续复用同一 Agent/Session resolver。
- 取消是协作式的；未声明最终信号参数或不观察信号的业务方法不会因 Client 断开自动停止。
- Client 编译依赖 Host 已生成 Remote 契约，干净工作区不能单独先构建 Client。

## 与其他主题的关系

- [产品形态为何由 Bundle 组合而不是启动器硬编码](产品形态为何由Bundle组合而不是启动器硬编码.md)解释 Web Bundle 怎样装入 Gateway、Remotes、Connection、Host 与浏览器插件。
- [应用启动为何是配置树的事务而不是入口脚本](应用启动为何是配置树的事务而不是入口脚本.md)解释为何服务依赖而非行顺序保证 Gateway、Connection 和 Remotes 的装配。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释冷恢复为何必须读取持久头部与事件，并在业务层继续拥有模型事实。
- [Agent 是持续工作单元](../02-Agent运行机制/Agent是持续工作单元.md)解释 live Agent、恢复 Agent 和 Subagent 所有权为何不能只按 Session ID 猜测。
- [反馈为何分成会话评价与逐消息伴随记录](反馈为何分成会话评价与逐消息伴随记录.md)展示消息反馈业务如何作为显式 Remote Contribution 进入 Web，而并发与持久语义仍归领域服务。
- [运行时不变量为何由业务所有者定义](运行时不变量为何由业务所有者定义.md)解释 Gateway/Remotes companion 为何不重复检查 Typert、Cordis 和 Agent Registry 已拥有的关系。

## 源码证据

| 来源 | 支持范围 |
|---|---|
| [`api/README.md`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/README.md) | Remotes、Gateway、Connection、WebServer 和旧 API Proxy 的产品级分层与依赖方向 |
| [`gateway/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/gateway/src/index.ts) | Host 描述符解析、SRC 回退、严格不降级、精确参数、lookup/Context、取消、结果与 Connection interceptor |
| [`gateway/src/types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/gateway/src/types.ts) | 载体无关调用请求、Gateway 服务和基础设施错误分类 |
| [`gateway/src/client/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/gateway/src/client/index.ts) | Contribution 事务挂载、真实命名空间服务、直接/作用域方法、严格边界、信号融合、撤回与事件订阅 |
| [Gateway Host 综合测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/gateway/tests/gateway.host.spec.ts) | 严格/SRC、服务与 provider 热变化、JSON、冲突、HTTP 共享路由、fallback、业务错误和取消 |
| [Gateway Client 综合测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/gateway/tests/gateway.client.spec.ts) | 挂载回滚、命名冲突、Root/Scope、无原型参数、在途撤回、载体失败和监听器隔离 |
| [`remotes/src/agent-lookup.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/remotes/src/agent-lookup.ts) | live 复用、持久检查、冷恢复去重、setup、竞态复查、Subagent 围栏和三种 Typert 身份投影 |
| [Agent lookup 测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/remotes/tests/agent-lookup.spec.ts) | 缺 cwd、普通附着竞态、Subagent 发布竞态、失败重分类和 Agent Context 共用政策 |
| [`remotes/src/client/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/remotes/src/client/index.ts) | 当前应用显式选择的 Remote Contributions、统一 facade、逆序释放与纯类型出口 |
| [`remote-events.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/remotes/src/remote-events.ts)及[`types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/remotes/src/types.ts) | Host 事件单一名单、Consumer 键面和两编译面共享声明 |
| [构建产物真实 HTTP 测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/remotes/tests/built-lib.e2e.ts) | 普通 Node、生成 Remote、Root/Agent 作用域、Connection `/api`、Host 业务执行与 Session 事件 |
| [Typert Remote 方法设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-02-typert-remote-method-calls.md) | 业务契约生成、Gateway/BFF/Connection 边界、lookup、Scope、SRC/LIB、共享路由和替代方案 |
| [Remote 事件交付设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-10-remote-event-delivery.md) | 单向 allowlist、所有者事件类型、Fiber 订阅、HostFrame 租用、失败隔离和无重放边界 |
| [生成契约构建顺序](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/process/2026-08-08-api-remotes-generated-contract-build.md) | Host 先生成 `/remote`、Client 后编译及 api-remotes 唯一双 Project 例外 |
