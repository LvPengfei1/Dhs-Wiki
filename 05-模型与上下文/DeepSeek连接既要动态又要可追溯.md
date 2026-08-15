---
title: DeepSeek 连接既要动态又要可追溯
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/llm/llm-deepseek/
  - ../../.agents/notes/implemented/architecture/2026-07-29-request-level-llm-config-credentials.md
  - ../../.agents/notes/implemented/bug-fix/2026-07-24-empty-model-response-is-retryable.md
  - ../../.agents/notes/implemented/feature/2026-08-11-deepseek-request-user-id-header.md
---

# DeepSeek 连接既要动态又要可追溯

## 本页回答什么

本页解释 DeepSeek Harness 的直接 DeepSeek 适配器为什么按请求解析连接配置和凭据，却仍能保证一条流从开始到结束使用同一组事实；也解释 DeepSeek 的思考模式、历史回传、SSE 流、空响应、错误分类和请求身份如何转换为平台统一语义。`packages/llm/llm-deepseek/` 的实现、配置和全部测试已完成逐文件核验。

## 为什么保留一个直接适配器

平台同时存在基于通用模型库的适配器，但仍保留直接使用 `fetch` 和 SSE 的 DeepSeek 实现。它把 `deepseek-official` 路由明确归属给官方 Chat Completions 协议，能够直接表达 DeepSeek 的思考开关、推理强度、工具调用回传、缓存用量和请求诊断字段。

这个适配器也是提供方中立协议的现实校验样本：它和库驱动适配器用完全不同的内部机制产生同一组 StreamChunk。如果某个 DeepSeek 事实无法映射到共同协议，问题应在抽象层暴露，而不是让 Agent Loop 增加提供方分支。

`deepseek-official` 与通用库使用的 `deepseek` 路由刻意分开，所以一个部署可以同时挂载两种实现并明确选择；同一路由仍只允许一个所有者，没有隐式优先级。

## 连接配置为什么按请求解析

端点、模型目录、思考默认值、输出上限和流空闲时间都可能由用户设置动态更新。若插件启动时把它们冻结在适配器实例里，修改 API Key 或网关后必须重启；首次没有 Key 甚至会让模型目录无法加载，用户无法在配置界面完成自救。

适配器因此保存一个“当前配置解析器”，每次操作只调用一次。两次请求之间的更新会在下一次生效，已经开始的流继续使用它启动时的快照。配置变化不需要反复销毁和重建服务，也不会制造 provider 暂时消失的窗口。

重试政策是例外：LLM 注册表在路由注册时捕获它。政策变化时，插件用同一个适配器实例原子替换路由集合，使观察者只看到一次完整拓扑更新，不会先看到空注册表再看到恢复。

```mermaid
flowchart TB
  A["cordis.yml 组合基线"] --> C["一次显式配置解析"]
  B["用户 settings 覆盖"] --> C
  C --> D["完整连接快照"]
  D --> E["从同一快照取得凭据引用"]
  E --> F["解析并校验 API Key"]
  F --> G["冻结本次端点、默认值和空闲预算"]
  G --> H["完成一条 DeepSeek SSE 请求"]
  B -->|"后续更新"| I["下一次请求重新解析"]
```

## 为什么配置必须保留“上一份有效快照”

设置 Schema 能检查常见类型，但某些关系要在显式解析阶段判断，例如模型 ID 重复、思考被禁用却配置为高强度、计时值超出 Node 可表达范围。组合文件中的错误在加载时直接失败，因为部署者应立即修复。

运行中的用户设置若出现这类错误，适配器记录问题并继续使用上一份完整有效快照。它不会只保留旧端点、却拿新快照的凭据引用，也不会接受新模型列表却沿用旧思考政策。回退单位是整代连接事实，不是逐字段拼接，这避免把从未一起验证过的端点与秘密配成一次真实请求。

设置恢复有效后，下一次操作自动采用新快照。该设计让在线配置错误可恢复，同时不把错误值静默当成合法值。

## 凭据为什么只作为引用进入配置

设置中保存的是 `apiKeyEnv` 这类凭据引用，不是秘密本身。每次请求从同一连接快照取出引用，再通过凭据服务解析；未安装凭据服务的简化部署才从可信启动环境读取。这样 `settings.yaml` 可以同步或审阅，而 API Key 留在专用存储或环境中。

缺少 Key 不阻止 provider 和模型目录注册。用户可以先启动、浏览模型、在配置界面保存 Key，然后立即重试请求，无需重启。请求失败使用 `MISSING_CREDENTIAL`，并指出可用的修复入口。

已经提供但无法成为 HTTP Header 的值属于 `INVALID_CREDENTIAL`。系统会去掉首尾空白，再拒绝空值、内部空格、控制字符或 Unicode；诊断只提凭据引用，绝不回显 Key 的任何片段。缺失与非法必须分开，因为前者可以补充凭据，后者必须修正已有值。

匿名用户 ID 在凭据成功解析后才惰性创建。一次无 Key 的首次请求不会仅因失败就在用户目录留下身份文件。

## 模型目录为什么允许透传未知模型

适配器默认推荐 DeepSeek V4 Flash 与 V4 Pro，也允许部署用自己的目录替换或明确设为空。该目录只改善选择体验；请求中的任意 model 字符串仍原样传到当前端点，支持私有模型和新发布模型。

精确模型能力另行解析。目录项可以覆盖上下文窗口与输出上限，未提供时使用路由级默认；未列出的透传模型也使用这些默认。当前默认上下文容量为 1,000,000 Token，默认每请求输出上限为 256,000 Token。二者都是部署事实而非平台硬编码裁决，显式请求上限始终优先，系统也不会自动把输出预算钳制到上下文窗口。

该路由明确声明输入只支持文本。即使模型不在目录中也维持这个负能力，避免主机误以为“未知模态”可以接受图片，先把图片持久化进会话，最后才在序列化阶段失败。

## 思考模式怎样同时表达部署政策与单次选择

思考可用时，精确模型能力发布 `off`、`high`、`max`，默认取配置值或 `high`。单次请求可以选择其中之一：`high` 和 `max` 在请求中启用 thinking 并携带官方 `reasoning_effort`；`off` 只发送禁用 thinking，不把非官方的 `off` 当作推理强度发给上游。

部署级 `thinking: disabled` 是硬政策，只发布 `off`。配置或单次请求试图选择 `high`、`max` 会在网络 I/O 前失败，平台不允许请求级设置绕过部署限制。

会话标题生成是特殊辅助用途：即使普通对话默认开启思考，它也强制关闭 thinking，把有限输出预算用于可见标题。压缩摘要仍继承普通适配器政策，因为摘要质量可能需要推理。

## 历史消息为什么需要 DeepSeek 专用翻译

平台中的用户消息可以含多个内容块，工具结果以用户角色消息保存；DeepSeek 线协议则要求普通用户文本和 `role: tool` 消息。适配器保持顺序，把混合消息拆成先用户文本、后每个独立工具结果。空工具输出使用明确占位，避免上游收到非法空内容。

Assistant 历史把可见文本合并为 `content`，工具调用保持原 Call ID、名称和原始参数字符串。纯工具调用、纯推理或空 Assistant 消息都发送空字符串而非 `null`，因为实际端点和一些网关会拒绝没有 `content` 且没有工具调用的 null 形态，使一条已持久化历史污染之后所有请求。

DeepSeek 思考模式规定：发生工具调用的 Assistant 回合必须把 `reasoning_content` 随下一轮历史传回；没有工具调用时，这段推理会被上游忽略，因此适配器主动省略，避免重复支付上下文 Token。这个策略同时满足协议连续性与上下文成本控制。

图片是已知核心内容类型，直接适配器明确拒绝，不能在“只提取文本”的过程中悄悄丢失。插件扩展的未知块仍按文档约定跳过；要支持新的核心模态，必须连同适配器、界面和压缩链路一起落地。

## SSE 为什么必须等到 `[DONE]` 才结算

网络层用成熟的 SSE 解析器处理分片、UTF-8、CRLF、注释和多行 data。适配器仍保留 DeepSeek 协议的 `[DONE]` 语义：只有看到它，才关闭所有内容块、提交最新用量并发送唯一 finish。流在此之前结束视为 `STREAM_CLOSED`，不能把截断内容伪装成完整回答。

推理、文本和每个工具调用分别占有稳定块索引。首个空 `reasoning_content` 只是协议标志，不创建空推理块；多个并行工具调用按线协议 index 各自累积参数。用量可能挂在结束选择上，也可能在之后单独到达，适配器保存最新值并统一在 finish 前发布，保证结束后没有数据。

SSE 注释是传输活性信号，不进入模型内容或 Session 日志，但会重新启动空闲看门狗。看门狗只计量正在等待提供方读取的空闲时间，不把下游处理一个已收到块的时间算成上游超时。超时中止底层读取并归类 `TIMEOUT`；调用方先取消则归类 `ABORTED`。

## 错误分类为什么不能只看 HTTP 状态

401/403 映射为认证失败，5xx 映射为服务端失败。429 还要检查正文：余额、配额、信用或预算耗尽是终止性 `QUOTA`，普通请求频率限制才是可重试 `RATE_LIMIT`。400 同样要区分明确的上下文容量超限与其他非法请求。

有效的 HTTP 状态、`Retry-After` 和 provider request ID 被保存为结构化失败事实。异常正文无法解析时，状态行仍提供稳定诊断；DNS、拒绝连接、TLS 或代理失败归类为 `TRANSPORT`，并保留底层 cause 供完整诊断链显示。

未知 finish reason 不按成功处理，而是形成带上游原因码的错误结束。一个完整 `stop` 流若从未产生任何内容块，则是 `EMPTY_RESPONSE`，默认允许有限重试；推理块即使没有可见文本也算真实模型输出，不会误判为空。

## 请求身份为什么放在 Header 而不是正文

每个请求发送公开静态应用 User-Agent，用于产品归属。成功获得凭据后，还发送当前 Harness Home 的稳定匿名用户 ID；普通 Agent 请求带有 Session ID 时同时发送会话标识。压缩请求另有模型隐藏的用途标记，便于服务端区分辅助流量。

这些值属于 HTTP 传输元数据，不进入请求正文、提示词、Token 计量、KV Cache 键或 Session 事件。配置了私有网关时，网关也会收到这些 Header，因此 `baseURL` 是明确的身份数据接收方。匿名用户 ID 与遥测导出是不同业务边界，关闭遥测不等于停止 provider 请求身份。

## 设计取舍

| 选择 | 获得 | 代价 |
| --- | --- | --- |
| 每次操作解析一次完整连接快照 | 配置立即生效，单条流内保持一致 | 每次请求要付出小量解析成本 |
| 动态错误保留上一份完整有效快照 | 在线失误不打断已有服务，也不混配新旧字段 | 用户可能暂时仍在使用旧配置，必须依赖清晰日志发现 |
| 设置只存凭据引用 | 秘密不进入可同步配置，支持专用存储与环境 | 配置与凭据跨两个持久域，界面提交需可重试 |
| 缺少凭据时仍注册路由 | 首次启动可浏览模型并无重启补 Key | 请求时才暴露认证缺失 |
| 目录建议、未知模型透传 | 兼容私有端点与新模型 | 平台无法在选择阶段保证模型真实存在 |
| 思考能力与部署锁分开 | 会话可切换强度且不能绕过部署政策 | 序列化必须处理 `off` 与线协议不对称 |
| 工具回合才回传推理 | 满足 DeepSeek 连续工具协议并节省普通历史 Token | 同一种推理块在不同历史情形下保留策略不同 |
| `[DONE]` 才结算 | 截断流不会伪装成完整成功 | 已收到的部分内容在失败时不成为 Assistant 消息 |
| SSE 注释只作为活性 | 长思考期间不误判空闲，也不污染模型历史 | UI 看不到这些纯传输事件 |
| 空 stop 响应视为可重试错误 | 不让无进展响应静默结束回合 | 模型若真想保持沉默也会被重试并最终失败 |

## 能力边界

- 直接适配器只支持文本输入，不支持图片。
- 用户和工具结果只提取文本块；新的扩展块不会自动获得线协议表示。
- 设置中的模型数组是整字段替换，不按模型 ID 合并。
- 直接使用原生 `fetch`，不继承统一 HTTP 代理或拦截服务。
- 请求身份 Header 会发送到配置的自定义网关，运营者必须将其视为身份接收方。

## 与其他主题的关系

- [模型调用是可路由的流协议](模型调用是可路由的流协议.md)解释本适配器实现的 provider、精确能力、Prepared Call、流与错误共同协议。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释有效请求配置、原始流块、用量和 Assistant 消息如何持久化。
- [工具是受治理的行动能力](../04-平台能力/工具是受治理的行动能力.md)解释 DeepSeek 工具调用块离开模型层之后如何执行。

## 源码证据

| 来源 | 支持的结论 |
| --- | --- |
| [`packages/llm/llm-deepseek/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/src/index.ts) | 动态设置、上一有效快照、凭据解析、目录注册和重试政策原子更新 |
| [`packages/llm/llm-deepseek/src/adapter.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/src/adapter.ts) | 精确模型能力、请求快照、超时、HTTP 错误和身份 Header |
| [`packages/llm/llm-deepseek/src/serialize.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/src/serialize.ts) | 消息、工具、思考模式、推理回传和文本模态的线协议映射 |
| [`packages/llm/llm-deepseek/src/sse.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/src/sse.ts) | SSE framing、注释活性与 `[DONE]` 完整性边界 |
| [`packages/llm/llm-deepseek/src/translate.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/src/translate.ts) | 推理、文本、并行工具调用、用量、结束原因和空响应翻译 |
| [`packages/llm/llm-deepseek/tests/adapter.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/tests/adapter.spec.ts) | 直接适配器主流程、错误分类、超时、身份、目录与配置约束 |
| [`packages/llm/llm-deepseek/tests/dynamic-config.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/tests/dynamic-config.spec.ts) | 下一请求采用新端点/Key、无 Key 启动和上一有效快照 |
| [`packages/llm/llm-deepseek/tests/loader-composition.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/tests/loader-composition.spec.ts) | 真实 Loader 组合、外部文件热更新、重启后凭据归属和简化环境回退 |
| [`packages/llm/llm-deepseek/tests/serialize.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/tests/serialize.spec.ts) | 历史角色转换、工具推理回传、图片拒绝和思考策略 |
| [`packages/llm/llm-deepseek/tests/translate.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/tests/translate.spec.ts) | SSE 内容组装、并行工具、用量次序、空响应和防御分支 |
| [`packages/llm/llm-deepseek/tests/adapter.e2e.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/tests/adapter.e2e.ts) | 真实 API 下的凭据、思考切换、工具回合和流顺序 |
| [按请求配置与凭据设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-29-request-level-llm-config-credentials.md) | 动态配置、秘密引用和无重启 onboarding 的设计理由 |
| [空模型响应设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-07-24-empty-model-response-is-retryable.md) | 零内容完成为何必须视为可重试失败 |
| [请求身份设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-08-11-deepseek-request-user-id-header.md) | 用户与会话 Header 的来源、隐私边界和非模型可见性 |
