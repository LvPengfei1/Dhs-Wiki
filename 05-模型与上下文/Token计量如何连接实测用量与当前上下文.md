---
title: Token 计量如何连接实测用量与当前上下文
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/llm/token-meter/
  - ../../.agents/notes/implemented/architecture/2026-07-15-replay-token-meter-service.md
  - ../../.agents/notes/implemented/architecture/2026-07-29-projected-token-usage-and-request-context.md
  - ../../.agents/notes/implemented/feature/2026-08-05-composer-context-meter-breakdown.md
  - ../../.agents/notes/implemented/bug-fix/2026-08-05-context-meter-blind-to-compaction.md
  - ../../.agents/notes/implemented/bug-fix/2026-08-06-token-surface-unpriced-replace-compatibility.md
---

# Token 计量如何连接实测用量与当前上下文

## 本页回答什么

本页解释 DeepSeek Harness 为什么不能只相信提供方上一次返回的 Token 用量，也不能只用字符数估算当前上下文；计量服务怎样从持久日志组合实测锚点、请求信封和当前模型 Surface，并分别提供决策快照、历史用量、占用近似与组成明细。`packages/llm/token-meter/` 的实现、配置和全部测试已完成逐文件核验。

## 同一个“Token 数”其实回答四个不同问题

模型系统中的 Token 数常被当成一个标量，但产品至少需要四种语义：一次会话累计消耗了多少、上一个请求发送了多大提示、如果现在再次请求大约会发送多少、当前上下文由系统提示词、工具 Schema 和消息各占多少组成。把它们混成一个数字会让压缩删除可见历史后“历史费用倒退”，也会让上一请求的用量在 Surface 已经增长或缩小时继续冒充当前压力。

Token Meter 因此不是计费器或模型容量注册表，而是一个从持久日志重放的测量所有者。模型容量仍由精确 provider/model 适配器提供，压缩阈值由压缩策略提供；Meter 只回答已经观察到的用量与当前持久内容在统一估算规则下意味着什么。

| 读数 | 回答的问题 | 主要来源 | 是否用于决策 |
| --- | --- | --- | --- |
| `measure().totalTokens` | 当前请求与响应压力是多少 | 匹配的 provider 用量锚点 + Surface 增减，或完整启发式估算 | 是，供压缩等消费者在自己的边界读取 |
| `tokenUsage` | 整个会话历史累计消耗多少 | 全量日志中的 provider 用量 | 展示与统计，不随压缩回退 |
| `contextPressure` | 上一请求与下一请求大约占多少上下文 | 最新 prompt 用量、当前 Surface 增减、最新容量 | UI 参考，不作门控 |
| `contextBreakdown` | 当前上下文由什么组成 | 固定启发式估算系统、工具和消息 | UI 组成说明，不是账单总量 |

## 为什么必须同时使用实测锚点和启发式估算

提供方用量最接近真实 tokenizer 与请求序列化，但只描述某次成功调用的精确请求信封。之后可能新增消息、工具结果、压缩摘要，或者切换 provider、model、系统提示词、工具 Schema、温度与其他调用配置。旧用量不能直接移植到新请求。

计量服务保存最新成功调用的锚点：规范请求信封、当时 Surface 的启发式价格，以及输入、缓存读、缓存写和输出四个互斥用量桶。当前信封与锚点完全一致时，用 provider 总量加上锚点以后 Surface 的带符号增减；任何 provider、model、系统提示词、前缀、工具或调用配置变化都会放弃该锚点，对完整当前请求重新估算。

provider 报告的总量若低于同一调用的完整启发式价格，也不会作为增减基线。因为后续缩小替换可能把一个过低锚点减成负值并低估真实压力；此时采用启发式锚点更保守。最终压力下限仍钳制为零。

```mermaid
flowchart TD
  A["读取 Session 到当前日志尾部"] --> B["规范化当前请求信封"]
  B --> C{"与最新成功调用信封相同？"}
  C -->|"否"| D["完整估算信封 + 当前 Surface"]
  C -->|"是"| E{"provider 总量不低于完整启发式锚点？"}
  E -->|"否"| D
  E -->|"是"| F["provider 实测锚点 + Surface 带符号增减"]
  D --> G["不可变测量快照"]
  F --> G
```

## 固定估算规则为什么没有配置项

当前估算采用固定的“四字符约一 Token”密度，并为角色、内容块、工具调用、工具结果、系统提示词和工具 Schema 增加结构开销。未知扩展内容块按其 JSON 长度保守计价。这个规则对 CJK 文本、代码和大型 JSON Schema 并不精确，但在所有消费者之间保持一致。

没有按模型设置密度、Tokenizer 后端或语言策略，是为了避免 Meter 复制 provider 路由和容量事实，也避免只有一种实现时预先拆出虚假的可插拔架构。提高估算精度可以局部替换算法，不应改变测量、投影和压缩之间的责任边界。

所有未知配置键都会拒绝。模型窗口大小由拥有该精确路由的适配器解析；阈值、保留尾部和摘要策略属于压缩消费者。三个所有者各自只有一份权威。

## 回放折叠怎样保证一次测量内部一致

每个 Session 有一份隔离的增量回放状态，按持久事件顺序跟踪完整请求 Header、步骤边界、Surface 追加与替换、成功 Assistant 消息、provider 用量及其引用的原始分片。监听顺序、种子 Session 和服务重载不会改变结果；每次读取都会追到当前持久日志尾部。

`measure()` 只同步一次并返回深度冻结的独立快照，其中包含已消费日志修订、基线类型、Surface 增减、总压力、Surface 总价和按当前位置排列的节点价格。请求 Header 覆盖只改变压力计算，Surface 字段仍描述 Session 当前内容。消费者不需要分别读取标量与节点再自行比对修订，因此避免了两次读取之间的竞态，代价是每次测量都要克隆当前 Surface，复杂度为 O(surface)。

折叠遵守先验证后提交。步骤重叠、Assistant 不在开放步骤内、来源分片位于未来、重复引用、跨步骤引用或 Surface 替换范围损坏都会失败，而且同一坏事件在下一次读取时仍从原位置重新失败，不会半应用后再次累加。

## 为什么要重建 provider 实际输出而不是直接计价持久 Assistant

监听器可以在 provider 返回后改写 Assistant 内容。provider 用量对应原始模型输出，而 Surface 增减必须反映持久改写后的内容。如果直接把持久 Assistant 当成 provider 输出，改写部分会被锚点吸收，后续无法识别它是 provider 样本之外的新增或删减。

成功 Assistant 记录引用生成它的原始 `assistant/chunk` 序号。Meter 用这些分片重新组装 provider 内容，计算锚点 Surface，再把持久 Assistant 与它的差异作为带符号增量。显式空来源列表表示确定没有 provider 内容；旧日志完全缺少列表时无法区分模型输出和监听器改写，因此保守地把持久 Assistant 当成 provider 输出。

输入、缓存读取、缓存写入和输出相互独立，推理 Token 已包含在输出中，不能再次相加。用量分片即使随后请求失败也代表真实消耗；同一步骤的最终 Assistant 用量会替换早期样本，而不是重复累计。

## 历史用量为什么不随压缩减少

`tokenUsage` 折叠完整持久日志，而不是当前可见窗口。压缩只是改变下一请求看见的 Surface，不会退款或抹除过去已发生的 provider 调用。分页、压缩、重连与重启都不应让累计输入或输出下降。

用量投影保留未缓存输入、输出、缓存读取和缓存写入四个桶。当前步骤先收到用量分片、后来收到更完整的最终值时，后者替换前者；更晚步骤开始后，合法日志不会再为更早步骤补报，因此只需保存一个最近样本用于去重，检查点大小不会随步骤数增长。

## 占用率为什么是有意设计的近似值

`pressureTokens` 是最新请求的 prompt 规模：未缓存输入加缓存读取与写入，不包含输出。因此模型流式生成时它保持不变，下一请求报告用量才前进。`contextWindow` 是最新路由公布的容量；切换模型后，新容量可能暂时与旧请求压力配对。

这两个字段不是一次请求的原子观察，因为它们服务状态展示而非计费和门控。真正需要同一边界精确判断的压缩能力会在自己的请求边界调用 `measure()`。UI 若强行追求原子对，需要引入生命周期代际、跨流排序和重连状态，仍会在每次 Surface 变化后迅速过时。

只有 `pressureTokens` 还有一个明显缺陷：压缩通过直接 LLM 调用生成摘要，不报告会话 prompt 用量，所以上一请求压力会在压缩后保持不变。`projectedTokens` 以该 provider 样本为锚点，加上取样以后 Surface 的启发式增减，表示下一请求大约会发送多少。它在新消息落地时增长，在压缩替换完成时立即下降，同时避免把整个 CJK 或 JSON 上下文重新交给偏差较大的估算器。

## 组成明细为什么不能与占用总数强制相加

`contextBreakdown` 用同一固定启发式分别估算最新系统提示词、工具 Schema 和当前消息 Surface。它回答“由什么组成”，不是“provider 实际计了多少”。三项会系统性低估某些语言和结构，因此不会按比例缩放到 `projectedTokens`；那样会制造看似精确、实际由两套时点与词汇拼出的数字。

界面应把三项标为近似组成，并把 provider 锚定的占用数单独展示。系统提示词和工具按最新完整请求 Header 后者胜；消息与 `measure().surfaceTokens` 使用同一估算词汇，在正常已计价日志的每个事件边界保持一致。

## 投影为何使用影子价格而不保存整张 Surface

决策服务需要每个 Surface 节点的位置与价格，以支持压缩选择，所以私有回放状态可以随当前 Surface 增长。Session 投影检查点会被长期持久化并跨网络传输，若也保存每个节点，检查点将随会话无限增长。

投影只保留运行总数和至多一个待消费的影子价格。当前压缩生产者在 Surface `replace` 前紧邻写入 `compaction/summary` 或 `compaction/prune`，其中记录被替换范围在 Meter 同一启发式下的价格；下一事件必须精确替换该范围，投影才能用“新消息价格减旧范围价格”得到增减。

旧会话可能在影子价格协议出现前已经记录替换。没有价格时，O(1) 状态无法重建被删范围，系统选择按零增减继续回放，即暂时高估占用，直到下一 provider 样本重新锚定；安全代价是可能更早压缩。若紧邻存在影子价格却指向不同范围，这是当前生产者写出了相互矛盾的事实，仍必须失败而不能静默漂移。

## 设计取舍

| 选择 | 获得 | 代价 |
| --- | --- | --- |
| 一个零配置回放测量服务 | 压缩和未来消费者共享同一计量语义 | 暂无精确 tokenizer 可插拔后端 |
| provider 锚点只用于相同信封 | 不把旧模型用量误用于新请求 | 任何信封变化都会回退到完整估算 |
| 测量返回标量与节点同一快照 | 消费者无需自己匹配日志修订 | 每次读取是 O(surface) |
| provider 输出按来源分片重建 | 监听器改写能成为明确增减 | 旧日志缺少来源时只能保守处理 |
| 历史用量独立于当前 Surface | 压缩、分页和重连不改写已发生成本 | 账单数与当前上下文大小天然不同 |
| 占用字段彼此后者胜 | 简单、可回放、断线后立即恢复 | 模型切换期间可能暂时跨路由配对 |
| provider 样本加 Surface 增减 | 压缩和新消息会立即影响下一请求近似 | 增量部分仍受启发式误差影响 |
| 组成明细不强制对齐总数 | 不伪造精度和类别占比 | UI 必须解释两套数值词汇 |
| O(1) 投影状态加影子价格 | 检查点不会随会话无限增长 | 旧日志无价格替换只能安全高估 |

## 与其他主题的关系

- [模型调用是可路由的流协议](模型调用是可路由的流协议.md)解释 provider 用量四个互斥桶、精确模型容量和请求 Header 的来源。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释持久日志、Surface 替换、原始分片和投影为何能够独立回放。
- [模型重试为何必须成为新回合](模型重试为何必须成为新回合.md)解释失败请求的用量为何仍可能计入历史，而失败分片不进入下一请求 Surface。
- [上下文压缩为何是可回放事务](上下文压缩为何是可回放事务.md)解释 `measure()` 的压力与节点快照如何驱动阈值、保留范围、严格缩小和摘要替换。
- [工具结果为何先剪枝再摘要](工具结果为何先剪枝再摘要.md)解释 `compaction/prune` 影子价格由谁产生，以及字符剪枝为何必须由 Meter 重新判断完整请求是否安全。

## 源码证据

| 来源 | 支持的结论 |
| --- | --- |
| [`packages/llm/token-meter/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/token-meter/src/index.ts) | Session 回放状态、信封锚点、不可变测量、来源分片重建和事务式折叠 |
| [`packages/llm/token-meter/src/estimate.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/token-meter/src/estimate.ts) | 固定字符密度及角色、内容块、系统和工具结构开销 |
| [`packages/llm/token-meter/src/surface-fold.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/token-meter/src/surface-fold.ts) | 决策测量的按位置 Surface 计价与带符号替换 |
| [`packages/llm/token-meter/src/usage-projection.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/token-meter/src/usage-projection.ts) | 累计用量、最新 prompt 压力、容量和下一请求 projectedTokens |
| [`packages/llm/token-meter/src/breakdown-projection.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/token-meter/src/breakdown-projection.ts) | 系统、工具和消息三类启发式组成投影 |
| [`packages/llm/token-meter/src/surface-projection.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/token-meter/src/surface-projection.ts) | O(1) 投影状态、影子价格、旧日志兼容与相邻矛盾失败 |
| [`packages/llm/token-meter/tests/token-meter.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/token-meter/tests/token-meter.spec.ts) | 信封匹配、锚点选择、Surface 增减、来源重建、不可变快照和坏日志事务失败 |
| [`packages/llm/token-meter/tests/token-usage-projection.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/token-meter/tests/token-usage-projection.spec.ts) | 用量去重、失败样本、历史累计、容量切换、压缩响应和检查点恢复 |
| [`packages/llm/token-meter/tests/context-breakdown-projection.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/token-meter/tests/context-breakdown-projection.spec.ts) | 组成计价、Meter 一致性、O(1) 状态、影子价格和旧替换兼容 |
| [回放计量服务设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-15-replay-token-meter-service.md) | 独立测量所有者、实测锚点、统一快照和压缩消费边界 |
| [持久用量与占用设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-29-projected-token-usage-and-request-context.md) | 全日志用量、独立占用字段及拒绝瞬态原子遥测的理由 |
| [上下文组成设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-08-05-composer-context-meter-breakdown.md) | 三类组成、启发式与 provider 总量不强制对齐的理由 |
| [压缩感知修复记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-08-05-context-meter-blind-to-compaction.md) | projectedTokens 以 provider 样本承接 Surface 增减的理由 |
| [无价格替换兼容记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-08-06-token-surface-unpriced-replace-compatibility.md) | 旧日志安全高估与当前相邻矛盾继续失败的理由 |
