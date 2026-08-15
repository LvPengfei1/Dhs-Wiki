---
title: 浏览器连接为何采用 HTTP 上行与 WebSocket 双下行
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/client/connection/
  - ../../.agents/notes/implemented/architecture/2026-07-28-api-browser-trust-boundary.md
  - ../../.agents/notes/implemented/architecture/2026-08-04-websocket-downlink-carrier.md
---

# 浏览器连接为何采用 HTTP 上行与 WebSocket 双下行

## 本页回答什么

浏览器已经有 WebSocket，为什么普通调用和审批回答仍使用 HTTP POST？为什么会话事件与 Host 事件各占一个只下行 WebSocket？连接为什么要等两个流打开并完成 `host.describe` 才宣布可用，又为什么允许就绪等待超时后继续？本页解释 Web 载体怎样在连接资源、错误语义、重连一致性和本地 API 安全之间取舍。

## 业务结论

浏览器连接层只负责“可信地到达 Host、保持两类实时事实不断流，并把故障收敛成新一代连接”，不拥有 Session 或 UI 业务状态。普通请求与回答继续走 HTTP，因为它们天然是一问一答，已有超时、取消、状态码和 `rpcId` 语义；Host 主动发生的会话与平台事件走 WebSocket，因为长期占用 SSE 会消耗浏览器有限的 HTTP/1.1 同源连接槽。

两个 WebSocket 分别承载会话复用流和 Host 状态流，保持各自类型、背压和生命周期。任意一条结束都会使整代连接失效，两个流一起重建；客户端运行时随后刷新基线并修复缺口。连接层不尝试把跨流事件排序成一个伪全序。

```mermaid
flowchart LR
  B["浏览器"] -->|"POST：调用与 respond"| A["/api Host 网关"]
  A -->|"WebSocket：Mux 会话流"| B
  A -->|"WebSocket：Host 状态流"| B
  B --> T{"Host/Origin/Fetch-Site 围栏"}
  T -->|"通过"| A
  T -->|"拒绝"| X["403，不进入业务处理"]
  A --> R["一代连接：双流就绪 + host.describe"]
  R -->|"任一流结束"| N["撤销本代事实并退避重连"]
```

## 为什么不把所有通信都放进一个 WebSocket

普通调用已经拥有清晰的 HTTP 事务：请求体是一个完整 `ClientRequest`，响应体是同 `rpcId` 的 `ServerResponse`，业务拒绝仍是 HTTP 200 内的结构化结果，载体失败才使用 HTTP 状态或异常。把这些调用迁入全双工 WebSocket，需要重新实现超时、每请求取消、响应关联、连接重置时的未知执行结果和载体错误，当前产品没有从中获得相应收益。

审批与问答的客户端回答也保持 `POST /api/respond`。服务端请求通过下行流送达，浏览器以原 `rpcId` 回答，并拿到 `accepted`、`not-pending` 或 `bad-response` 收据。这让“服务端主动发问”和“客户端可靠提交一次答案”保持两个明确方向，而不是让一个双向 Socket 同时承担事件泵、命令队列和回执路由。

## 为什么下行从 SSE 改成 WebSocket

一个页面若永久占用两条 SSE，常见 HTTP/1.1 浏览器每个来源大约六个并发连接的约束会迅速被多个标签页、插件资源和普通 RPC 消耗，后续请求表现为排队而非可诊断失败。WebSocket 不占这组长期 HTTP 请求槽，因此能保留双流业务模型而解除页面对同源请求的挤压。

网络浏览器路径只支持 WebSocket 下行，访问两个事件路径的普通 GET 返回 426；不保留网络 SSE 回退，避免生产路径因代理差异静默分叉。进程内测试和嵌入式客户端仍可用 Fetch/SSE 实现同一个 `IApiClient`，用于证明物理载体没有改变业务协议。

每个 WebSocket 文本消息都是一个完整 `ServerRequest` JSON，先验证通用信封，再验证该路径允许的具体帧联合。二进制、畸形 JSON、错误信封或不属于该流的帧会被记录并丢弃，不进入业务对象层；Host 源抛错时发送一次 `stream/error` 后关闭，客户端把它当作连接丢失而不当成会话事件展示。

## 为什么保留两个下行连接

Mux 流承载 Session 事件、订阅水位、队列、投影、Job 和待答交互；Host 流承载会话/Agent 列表变化、工作区和平台级状态。合并成一条 Socket 需要新增通道标签、共享队列和跨领域背压政策，还会让一个高频 Token 流影响工作区或连接状态消息。

两个连接保留现有所有权，也明确没有跨流顺序保证。若会话删除与最后一组 Job 帧从不同流竞速，客户端业务层必须用完整快照、清理规则和幂等处理收敛，而不能依赖物理到达顺序。任意 Socket 结束会使整代失败，是为了避免页面在“会话流活着、Host 流已死”之类半连接状态上继续建立新事实。

## 为什么连接要有“代”而不是只维护布尔值

每次连接尝试创建新的代号和取消控制器，同时启动 Mux、Host 两个拉取循环与 `host.describe`。上一代结束后，即使异步回调迟到，也不能向下一代发布帧或连接成功。这个代际围栏解决了断线、重连、同步停止和回调重入之间的竞态。

严格就绪条件是两个 WebSocket 都触发 `open` 且 `host.describe` 成功。只有这时才发布 `connected` 和本代 Host 描述，让运行时执行刷新与重建；否则历史补读可能先于订阅基线，扩大连接窗口。某些错误载体可能永远不报告 `open`，所以等待设有默认 3 秒上限，超时后允许进入连接态并依靠既有缺口修复，而不是让页面永久卡死。

任一流正常结束、抛错或收到 `stream/error` 都会终止本代，撤销当前 `hostDescription`，发布去重后的 `reconnecting`，然后按 500 毫秒起步、倍增至 10 秒上限并带半区间抖动的策略无限重试。一次成功握手会重置失败次数。退避参数属于连接配置而非业务 Store，避免断线策略被误当成可恢复产品状态。

业务 Sink 抛错只记录，不杀死连接泵。连接层必须把“某个状态消费者有缺陷”和“网络已经断开”分开，否则一个 UI 插件异常会制造重连风暴。反过来，`stream/error` 不交给业务 Sink，因为它描述物理流失败，唯一正确动作是整代重建。

## 为什么 Host 描述是代内事实

`host.describe` 返回版本、模型选择、已附着会话数和能否打开本地路径等宿主能力。连接服务只在成功握手后发布该值，断线或显式停止立即清除；下一代重新读取。这样 UI 不会在已断开的远端仍展示“可打开本地文件”，也不会把上一进程的能力带到重启后的 Host。

描述发布采用可观察的引用替换并隔离监听器异常。若订阅者在收到描述时同步停止连接，服务会先撤回该值，并阻止已经失效的一代继续触发上层 `onConnected`。这是一条小但关键的生命周期纪律：发布事实后必须重新检查其所属实体是否仍存在。

## 浏览器信任围栏为何位于整个 `/api` 前

本地 Harness API 可以驱动 Agent 执行命令，恶意网页若能把浏览器当作“糊涂代理”，即使读不到响应也可能触发副作用。两类典型路径是使用无需 CORS 预检的简单跨站请求，以及 DNS 重绑定后让攻击域名连接到本机端口。

第一道围栏要求所有 POST 使用 `application/json`，迫使跨站浏览器先进行本服务不会批准的预检。第二道围栏在任何 `/api` 分发和 WebSocket 升级前检查 `Host`：必须是 loopback 或部署显式声明的 `trustedHosts`；有 `Origin` 时必须与 Host 权威完全一致，明确的 `sec-fetch-site: cross-site` 直接拒绝。没有浏览器标记也不能跳过，因为明文 HTTP 的图片、导航等请求可能不携带这些标记，Host 是 DNS 重绑定场景中浏览器不能伪造的关键事实。

`trustedHosts` 只接受 WHATWG 解析后原样保持的规范 `host[:port]`。路径、用户信息、空白、悬空冒号、补零端口、非规范 IP 和未加括号 IPv6 都在插件加载时失败，避免解析器悄悄把配置错字扩大成授权。带端口的条目只允许精确权威，不带端口的条目允许该主机任意端口，服务于系统分配端口的 LAN IP 场景。

这个围栏防的是浏览器跨站与 DNS 重绑定，不是远程身份认证。`trustedHosts` 表示部署承认该服务权威，并不证明请求者是谁；当前 Web 载体没有认证层。因此公开绑定到不可信网络仍不安全，`0.0.0.0` 不能被描述成互联网可用方案。

## 为什么部分方法即使在可信 Host 上仍只允许 loopback

设置、凭据、模型发现、原生目录选择/打开和 Agent 预设创作会读取或改变宿主敏感状态。一个 LAN Host 即使通过重绑定围栏，也只是“来自部署允许的网络名称”，不是已认证用户。因此这些方法再次用空信任名单检查，只允许 loopback。

读取也属于敏感操作：设置描述会暴露允许的配置结构和状态，凭据描述可探测任意引用是否存在及来源，模型发现会让 Host 带临时密钥请求调用方指定的端点，预设读取会揭示当前 Session 可组合的插件。预设列表和选择、模型目录则留给普通客户端，因为它们不返回密钥或端点，而且创建 Session 本就允许选择同一预设；在默认预设已经拥有 Bash 的产品里，只限制“切换预设”并不能构成权限边界。

## 请求体、取消与反压如何限制资源

Node HTTP 桥当前先把整个 JSON 请求体读入内存，再构造标准 Fetch `Request`。默认上限 160 MiB，用于容纳默认 100 MiB 图片批次的 Base64 膨胀与信封余量；若部署的图片上限需要更大请求而桥接上限不足，插件在加载时失败。声明或实际字节超限都会返回 413、关闭连接并停止继续读取。

浏览器断开通过响应 Socket 的 `close` 传播为 `AbortSignal`。这里不能监听请求对象的 `close`，因为现代 Node 在请求体读完时就会触发它，导致所有长流刚打开便被误取消。响应写入遵守背压，缓冲区满时等待 `drain` 或断开，避免慢客户端造成无界内存积累。

WebSocket 只允许服务端发送应用帧；客户端发送任何消息会以策略错误关闭。Socket 关闭或错误取消对应 Host 迭代器，插件卸载终止所有 Socket 并等待源清理完成。关闭时的发送竞态被吸收，不能让一次断链变成宿主未处理拒绝。

## 通用 RPC 通道为何与旧 Host API 共享连接

连接服务还提供传输级通用 RPC 注册表。新领域可以注册独立前缀，或在 `/api` 上以明确 Endpoint 匹配器拦截自己拥有的路径，再返回同一 `RpcResult`；未认领路径回落到 Host ApiProxy。这使 Typert Remote 等新协议逐步复用现有连接、信任和取消，而不需要每个领域重新开端口。

每个通道必须声明 `trusted-host` 或 `loopback` 权威，路径段受固定字符集和 `.`/`..` 拒绝规则约束，同一共享通道只能有一个拦截者，并随调用插件 Fiber 卸载。连接只负责载体和关联，具体 Payload Schema、身份解析和业务错误仍由通道拥有者负责。

## Fixture 为何属于连接包但不是产品真源

连接包提供一个完整内存 Fixture，用于没有 Host 时开发 UI。它实现同一 API、四象限观察、分页、Token 流、工具卡、审批问答、工作区、配置、模型和故障注入，并刻意覆盖长历史、Markdown、终端 ANSI、搜索、图片、重试、最大 Token 和 Code Mode 子调用等展示场景。

Fixture 的价值是让客户端在真实协议形状上独立开发和回归，不是定义生产业务语义。它可以模拟丢响应、工作区附着失败、流中断和推理分片风暴，但生产结论必须由 Host 实现和 assembled 测试证明；Fixture 数据、固定模型和演示凭据状态都不能写成产品承诺。

## 对 Agent、系统提示词与 Token 的影响

连接层只移动已经组成的请求与事件，不添加模型消息、系统提示词、工具或参数，也不调用模型，因此对 Token 和 KV Cache 没有直接影响。连接重建触发历史与状态刷新，但不会把刷新内容再次提交给模型。

通过连接发送的用户提示、模型选择和审批答案仍会按其各自业务链产生效果；那是上层动作的语义，不是 HTTP 或 WebSocket 载体的附加行为。Fixture 中的模拟日志和响应仅用于本地 UI，不会进入真实 Agent。

## 边界与失败方式

- `trustedHosts` 是权威名称白名单，不是用户认证；不可信网络上的匿名访问风险仍然存在。
- 两条下行 Socket 没有跨流顺序；上层必须使用水位、完整基线、幂等更新和清理规则收敛。
- 任一流结束都会重建两条流，稳定性较简单，但一个领域流的故障会短暂中断另一个领域。
- 就绪超时是防永久卡死的降级路径，不证明两个流已经真的打开；后续重建与缺口修复仍是正确性保障。
- HTTP 桥缓冲完整请求体，160 MiB 上限也是单请求常驻内存上界；若要降低内存而不降低图片容量，需要流式请求体方案。
- 重连无限进行且没有总时限，适合长期页面；离线可用和跨刷新命令续传不由本层提供。

## 与其他主题的关系

- [浏览器为何通过统一 Host 网关操作 Agent](浏览器为何通过统一Host网关操作Agent.md)解释连接载体之后的业务身份、会话恢复和领域政策。
- [远程 API 为何分开业务契约、身份策略与传输](远程API为何分开业务契约身份策略与传输.md)解释通用 RPC 拦截如何服务生成式 Remote 契约。
- [会话状态为何从事实日志投影而不由客户端重算](会话状态为何从事实日志投影而不由客户端重算.md)解释连接重建后如何用水位和基线恢复状态。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/index.ts)、[`api-request-trust.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/api-request-trust.ts) | `/api` 单一入口、可信 Host 与浏览器标记围栏、loopback 特权方法、图片请求容量加载校验和路由生命周期 |
| [`rpc-host.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/rpc-host.ts)、[`client/rpc.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/client/rpc.ts) | 通用 RPC 通道、共享 `/api` 拦截、权威政策、路径约束、信封校验、关联与取消 |
| [`client/connection.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/client/connection.ts)、[`client/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/client/index.ts) | 连接代、双流就绪、Host 描述、状态撤销、指数退避、Sink 隔离和单一流消费者 |
| [`websocket-downlink.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/websocket-downlink.ts)、[`client/web-api-client.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/client/web-api-client.ts) | 两条只下行 WebSocket、双级帧解析、单错误帧、客户端消息拒绝、取消与关闭清理 |
| [`http-bridge.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/http-bridge.ts) | Node/Fetch 桥、完整请求体上限、图片容量、断开取消和响应反压 |
| [`client/fixture.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/src/client/fixture.ts)、[`tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/connection/tests) | 无服务器 UI Fixture、完整协议场景、故障注入，以及信任、生命周期、真实 HTTP/WebSocket、Schema、取消和资源边界验证 |
| [浏览器信任边界记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-28-api-browser-trust-boundary.md) | JSON 媒体类型、Host/Origin/Fetch-Site 防护、配置失败关闭及认证不在范围内的依据 |
| [WebSocket 下行记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-04-websocket-downlink-carrier.md) | SSE 连接槽问题、HTTP 上行保留、双 Socket、不支持网络 SSE 回退和整代重建取舍 |
