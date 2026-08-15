---
title: Web 调研为何分成搜索发现与受控抓取
page_type: principle
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/web/
  - ../../examples/acp-agent/web-fetch-fixture-server.mjs
  - ../../examples/acp-agent/web.cordis.snapshot.yml
  - ../../examples/acp-agent/web.cordis.yml
---

# Web 调研为何分成搜索发现与受控抓取

## 本页回答什么

Agent 的 Web 调研不是一个“联网”开关：搜索负责发现可能相关的来源，抓取负责读取一个已知 URL，提供方负责把外部协议转换成可信度明确的标准结果，模型工具负责提示词、参数、上下文预算和引用呈现。本页解释 DeepSeek Harness 为什么把这两项动作放在同一 Web 能力中却保持两个工具，怎样在多个搜索后端之间维持稳定模型协议，以及当前 HTTP 抓取为何仍不能被视为完整的安全浏览器。

## 业务位置

搜索回答“哪些来源值得继续调查”，抓取回答“这个具体资源实际写了什么”。若只给搜索，Agent 可以依赖摘要或片段完成轻量核验，但不能把片段冒充全文；若只给抓取，Agent 必须事先知道 URL，无法发现新近来源。两者组合形成“发现候选 → 打开原文 → 引用证据”的调研路径，但部署可以只启用其中一项。

项目把搜索和抓取放在一个 `ctx.web` 中，因为二者共享同一产品边界：提供方选择、取消、错误词汇和“系统怎样访问 Web”的配置归属。它们仍保留独立请求、结果与提供方注册表，避免把搜索模型、匿名 HTTP、页面解码和结果呈现揉成一个含义不清的万能调用。

## 为什么提供方注册能力而不是注册工具

```mermaid
flowchart LR
  E["Exa 搜索"] -->|"注册搜索提供方"| W["ctx.web：选择与标准词汇"]
  P["Perplexity 搜索"] -->|"注册搜索提供方"| W
  D["DeepSeek 原生搜索"] -->|"注册搜索提供方"| W
  H["匿名 HTTP(S) 获取"] -->|"注册抓取提供方"| W
  T["tool-web：提示词、schema、预算、呈现"] -->|"search / fetch"| W
  T --> S["web_search"]
  T --> F["web_fetch"]
```

若每个厂商都注册自己的模型工具，模型会看到不同名称、参数和结果格式，提供方切换会变成提示词变化；多个提供方还会争夺同一工具名。若工具直接实现所有厂商协议，它又会同时拥有密钥、选择、网络、解析、提示词和界面，任何新增后端都会扩大模型接口的责任。

当前分工让模型始终只问一个查询或给一个 URL。服务定义拥有提供方注册、执行时选择、请求/结果标准和错误；Exa、Perplexity、DeepSeek 与 HTTP 包只负责各自协议；`tool-web` 独占工具名、schema、系统提示词、结果上限、HTML 呈现和界面投影。提供方私有字段不会因为厂商 API 支持就自动进入模型协议。

## 提供方选择为什么在执行时决定

Web 工具的可见性由产品是否启用决定，不由密钥是否暂时存在、插件加载顺序或后端健康状态决定。启用的 `web_search` 在提供方缺失、配置错误、不可用或歧义时仍保持同一 schema，调用时由 `ctx.web` 返回结构化失败；提供方稍后挂载或密钥轮换后，下一次执行即可使用，不必让模型请求前缀随运行时状态抖动。

有显式搜索或抓取提供方 id 时，系统只运行该 id：未注册与已注册但不可用是两种不同错误。没有显式 id 时，只有恰好一个本地可用提供方才会自动选中；零个失败，多个也失败，绝不按注册顺序“先到先得”。`available()` 只能做密钥存在、端点可解析等便宜的本地判断，不能发网络健康检查；工具也不能自行调用它，否则选择政策会出现第二个所有者。

这种稳定性有一个明确代价：错误配置可能直到首次调用才暴露。项目选择让执行给出可路由的 `WEB_PROVIDER_CONFIGURED_MISSING`、`WEB_PROVIDER_CONFIGURED_UNAVAILABLE`、`WEB_PROVIDER_AMBIGUOUS` 或 `WEB_PROVIDER_UNAVAILABLE`，而不是动态增删工具后让模型误判能力目录。

## 搜索结果为什么允许信息不完整

标准搜索结果只有可选的提供方答案、来源数组和截断标记；来源必须有 URL，标题、片段和发布时间都是可选项。这个最小公分母是诚实性要求，不是字段遗漏：Perplexity 的回退引用可能只有 URL，Exa 可能没有可用高亮，DeepSeek 的摘录可能只出现在另一个引用块中。强迫适配器制造标题或片段会把猜测写成证据。

`web_search` 的模型参数只有 `query`。来源上限由部署的 `searchMaxResults` 控制，默认 8：支持结果数量参数的 Exa 会在请求阶段使用它减少成本，Perplexity 和 DeepSeek 可能仍产生更多结果，但 `ctx.web` 在返回阶段再次截断并标记。这是“上游尽量节省、能力层最终保证”的双层上限；模型不能用参数擅自扩大上下文。

三种搜索后端保留各自事实边界：

- Exa 调用专用检索端点，不产生标准答案；每个结果取第一条非空高亮作为片段，没有高亮的条目被丢弃。
- Perplexity 发起独立的搜索模型请求，生成答案进入 `content`，来源优先采用结构化 `search_results`，缺失时才使用 URL-only 引用；这会产生独立模型 Token 与延迟。
- DeepSeek 没有专用检索端点，提供方发起一次完整 Anthropic 兼容 Messages 调用并启用原生服务器搜索工具；它只信任结构化 `web_search_tool_result`，按 URL 连接引用摘录并去重，不把模型 prose 中出现的 URL 当作搜索证据。没有结构化结果块会显式失败。

DeepSeek 搜索会在真实发送前，把端点、API 版本和不含密钥的精确请求体写入发起 Agent 的 Session 日志；凭据和标头不写入。它每次执行都从当前设置与凭据服务解析同一 `DEEPSEEK_API_KEY` 引用，并把一次操作的密钥、端点、模型和限制冻结在同一快照中，避免密钥解析期间的设置更新把旧密钥发往新端点。搜索端点使用独立的 Anthropic 兼容基址，不能误用对话适配器的 chat-completions 基址。

## 系统提示词怎样塑造调研行为

启用搜索与抓取时，提示词要求模型用 `web_search` 发现新近信息，需要原文时再调用 `web_fetch`，并以 Markdown 链接引用相关 URL。只启用搜索时，指引改为使用返回的片段并引用来源，不会提及不存在的抓取工具。抓取提示则明确它读取一个具体 HTTP(S) URL，而不是搜索或摘要服务。

这段固定指导属于工具消费方，提供方不能改变。配置禁用会同时移除工具与相应提示词；运行时的工具 scope 只隐藏 schema，不会自动移除独立注册的指导段。现行标准组合默认启用 DeepSeek 搜索、禁用任意 URL 抓取，并为完整辅助搜索轮次配置更长预算；需要全文获取的部署必须明确加入 HTTP 提供方和 `web_fetch`。

搜索和抓取都声明可并行，因为它们读取外部信息，不修改父 Agent 状态。它们只把 `exec.signal` 向下传递；模型没有 timeout 参数。每个工具的协作式超时预算由部署配置并由通用工具超时政策执行，HTTP 提供方另有更宽的资源兜底，保护绕过工具层的直接服务调用。外层工具预算先到时，模型看到统一 `TOOL_TIMEOUT`；直接服务调用的后端预算先到才是 `WEB_FETCH_TIMEOUT`。

## 抓取为什么把 HTTP 状态当作资源事实

网络成功取得一个 404 或 500 页面，仍然说明目标服务器返回了什么，因此它是带状态码和有界正文的抓取结果，不是传输异常。`WebError` 只表示无法安全取得或表示资源，例如 URL 无效、重定向被阻止、超时、响应过大、二进制类型、字符集不支持或网络失败。这样 Agent 能区分“页面确实不存在”与“系统没有成功访问页面”。

HTTP 提供方只接受 `http:` 与 `https:`，拒绝 URL 内嵌用户名或密码，限制 URL 长度、响应字节、解码字符、时间和重定向次数。`Content-Length` 明确超限时立即拒绝；流式正文越过字节上限时保留有界前缀并标记截断，精确等于上限不会虚报。只解码 HTML/XHTML、`text/*` 及 JSON/XML 文本族，缺少 `Content-Type`、二进制类型或未知声明字符集都会失败。

匿名抓取使用手动重定向，只自动跟随同源目标，并对每一跳重新执行协议、凭据与长度校验；跨源地址要求模型重新发起一次调用，使新的 origin 重新经过提供方和未来权限判断。带 API 密钥的三个搜索提供方则完全拒绝 HTTP 重定向，避免运行库把授权标头和请求体自动转发到 `Location` 指向的另一来源。

## 当前最重要的安全边界：尚无 SSRF 防护

协议白名单、同源重定向和 URL 凭据拒绝并不等于目标网络安全。当前 HTTP 提供方不会阻止私网、回环、链路本地、多播、IPv4-mapped IPv6 或其他非公开地址，也没有“先解析 DNS、验证 IP、连接固定已验证 IP”的防重绑定机制。直接地址和同源域名都可能访问部署可见的内部服务。

因此，`web_fetch` 当前是 SSRF 原语：能访问敏感内部网络的部署不得启用该提供方。默认组合只启用服务器侧搜索而不开放任意 URL 抓取，正是对这项风险和能力半径的产品选择。真正的防护需要逐跳 DNS/IP 验证、重绑定防范和 IPv6 边界处理，不能用字符串前缀检查代替。

## 网页内容怎样进入模型而不阻塞运行时

提供方只负责确定正文是 HTML 还是文本并完成有界解码；`tool-web` 才负责把 HTML 转成 Markdown。转换使用 Turndown 与 GFM 表格/删除线规则，去除脚本、样式和 `noscript`，忽略无法在 GFM 表达的 `colspan` 展开，避免恶意数字属性放大输出。

HTML 转换是同步工作，普通取消计时器在事件循环被长时间占用时无法抢占。工具因此先限制参与转换的源字符，并用单次词法扫描检查嵌套深度；超过 512 层、结构含糊或转换抛错时，返回有界原始 HTML，而不是让一次页面解析长期阻塞 Agent。最终上限再次覆盖状态头、转换后的正文和截断提示，因为 Markdown 转义可能比源 HTML 更长。

抓取的标准工具值仍保留提供方返回的规范结果，模型文本是有界的 Markdown 呈现。若格式化结果继续超过通用上下文阈值，溢出政策可以保存完整格式化文本并只给模型预览与定位符；这与 HTTP 获取阶段的字节/字符上限不同，后者丢失的上游内容无法由后续溢出恢复。

## 结构化结果为什么要和模型文本并存

搜索文本把标题或主机名、URL、片段和日期折成 Markdown 行，界面无法可靠反解析出原字段；抓取文本头可以读出 URL 与状态码，但客户端不知道部署输出上限，无法判断是否发生工具侧截断。因此工具在持久 `tool/result` 中附加小型 `presentationMeta`：搜索保存结构化来源与答案，抓取保存最终 URL、状态和有效截断标记。

模型仍读取原始文本，支持 Web 卡片的界面读取结构化元数据；不支持的界面退回同一工具正文。元数据不复制抓取正文，错误或旧日志中元数据缺失/畸形时也退回通用卡片而不抛异常。由此，模型上下文、Session 回放和产品界面共享同一结果事实，同时避免把大正文保存两遍。

## 为什么这样设计

### 稳定模型协议，允许后端演进

查询和 URL 是跨提供方最稳定的用户意图。把厂商模型、检索深度、日期过滤和专用提取能力留在部署配置，能更换后端而不重教模型；只有多方都能诚实实现的语义才应提升到公共请求。

### 把发现成本与全文风险分开

搜索服务可以在提供方侧受控访问并返回有限来源，任意 URL 抓取则直接扩大部署网络可达面。独立启用让产品能默认提供新近信息发现，却不默认授权对内部网络进行模型选择的 GET 请求。

### 让失败携带实际责任

提供方选择失败、HTTP 资源状态、网络传输失败、工具超时和内容转换降级具有不同补救动作。结构化错误和截断标记保留这些区别，避免 Agent 因“搜索无结果”重复请求，或因“404”误判工具失效。

### 同时服务模型与界面

模型需要紧凑、可引用的文本；界面需要来源字段和状态摘要；程序需要规范值。将标准值、模型渲染和持久呈现元数据分开，可以各自有界而不互相反解析。

## 边界与失败方式

- HTTP 抓取没有私网/IP 防护，不能在可达敏感内部资源的部署中启用；同源重定向并不修复这一点。
- Web 工具没有专用审批或持久域名授权；文件沙箱和权限预设不约束网络访问，需要额外的 `tools/pre-execute` 或网络政策。
- 搜索片段是提供方材料，不等于已抓取全文；DeepSeek 和 Exa 不提供标准答案，Perplexity 答案是一次独立模型生成，最终业务结论仍应核验来源。
- Exa 会丢弃没有非空高亮的结果；Perplexity 可能只有 URL 引用；DeepSeek 只接受结构化搜索块，这些选择可能让返回来源少于预期，但不会用推测补字段。
- Perplexity 和 DeepSeek 没有结果数请求旋钮，超量来源已经消耗提供方延迟或 Token 后才由能力层截断。
- Exa 与 Perplexity 只把 `DOMException('AbortError')` 识别为取消，自定义取消原因可能被归为提供方错误；DeepSeek 与 HTTP 路径会结合调用信号保留更准确的取消归因。
- HTTP 抓取不支持 PDF、图片、音频或其他二进制正文；HTML 内的 `<meta charset>` 不参与解码，只有响应 `Content-Type` 的字符集声明有效。
- HTML 深度或转换异常会降级为原始 HTML，这保证有界返回，不保证 Markdown 质量；结果必须结合截断提示判断证据完整性。
- 现有 `available()` 是本地配置判断，不是服务健康探针；网络故障只能在实际执行时发现。
- DeepSeek 搜索一次消耗完整辅助模型回合，且可能调用多次服务器搜索；它不是无成本的普通 API 查询。

## 与其他主题的关系

- [工具是受治理的行动能力](工具是受治理的行动能力.md)解释规范值、模型文本、持久元数据、并发和执行后政策怎样组成工具管线。
- [工具超时为何是协作式部署政策](工具超时为何是协作式部署政策.md)解释为什么 Web 工具只声明预算并传递取消信号，而不是向模型公开 timeout 参数。
- [大型工具结果为何保留预览并外置完整文本](../05-模型与上下文/大型工具结果为何保留预览并外置完整文本.md)解释获取上限、模型呈现上限和最终文本外置为何是三个不同阶段。
- [模型调用是可路由的流协议](../05-模型与上下文/模型调用是可路由的流协议.md)有助于理解 DeepSeek 搜索的辅助模型调用与主对话请求为何拥有不同路由、成本和日志事实。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释 Web 搜索/抓取指导为何由工具消费方注册，并随产品启用状态变化。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`web/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web/tests) | 双注册表、执行时提供方选择、最大来源数保证、标准搜索/抓取词汇、开放错误码和取消传递 |
| [`web-search-exa/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web-search-exa/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web-search-exa/tests) | 专用检索请求、首个高亮映射、无片段丢弃、请求期结果上限、凭据重定向拒绝与 provider 错误 |
| [`web-search-perplexity/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web-search-perplexity/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web-search-perplexity/tests) | 独立搜索模型请求、生成答案、结构化来源优先、URL-only 引用回退、独立 Token 上限与重定向拒绝 |
| [`web-search-deepseek/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web-search-deepseek/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web-search-deepseek/tests) | 原生服务器搜索工具、结构化结果严格模式、引用连接、去重、每调用设置/凭据快照、秘密剥离日志和取消 |
| [`web-fetch-http/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web-fetch-http/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/web-fetch-http/tests) | URL/重定向政策、双重大小上限、字符集、内容类型、流式取消、HTTP 状态语义、资源超时及明确的 SSRF 缺口 |
| [`tool-web/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/tool-web/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/web/tool-web/tests) | 最小模型 schema、条件化系统指导、部署预算、HTML→Markdown 有界转换、规范值、文本渲染、呈现元数据和溢出组合 |
| [Web 子系统说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/web.md)与[能力设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-06-24-web-capability-seam.md) | 搜索/抓取同属一个产品接缝但保持两项操作、提供方能力注册、稳定工具和安全边界的设计依据 |
| [Web 结果卡设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-30-web-result-card.md)与[默认搜索设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-31-web-default-search.md) | 为什么结构化元数据不能从有损文本恢复，以及默认只开放 DeepSeek 搜索而不开放任意 URL 抓取 |
| [ACP 本地抓取组合](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/web.cordis.yml)及[固定 HTML 夹具](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/web-fetch-fixture-server.mjs) | 真实 HTTP 抓取与 HTML→Markdown 渲染可用 loopback 内容做无外网回归；固定端口/页面只为可重放，不能证明外网抓取的可信性、SSRF 防护或生产内容质量。 |
