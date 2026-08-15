---
title: Agent 为何只能在工作区边界内检索历史会话
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/session-query/session-query/
  - ../../packages/session-query/session-query-sqlite/
  - ../../packages/session-query/tool-session-query/
  - ../../.agents/notes/implemented/feature/2026-07-10-sqlite-session-query-provider.md
  - ../../.agents/notes/implemented/feature/2026-07-13-session-query-tracing.md
  - ../../.agents/notes/implemented/feature/2026-07-24-model-facing-session-query-tools.md
  - ../../.agents/notes/implemented/feature/2026-08-02-session-search-not-shipped-default.md
  - ../../.agents/notes/implemented/architecture/2026-08-13-session-content-search-opt-in.md
  - ../../examples/acp-agent/session-query.cordis.snapshot.yml
  - ../../examples/acp-agent/session-query.cordis.yml
---

# Agent 为何只能在工作区边界内检索历史会话

## 本页回答什么

DeepSeek Harness 已经把 Session 保存成耐久事实账本，为什么还需要独立的会话查询能力？为什么模型不能直接浏览全部日志、控制分页游标或指定任意工作区？本页从历史记忆、授权、事实一致性、全文索引、关系追踪、模型工具和上下文成本解释这套机制。

## 业务结论

会话查询不是让 Agent 获得一个跨项目的“永久记忆池”，而是让受权调用者从现有事实账本中完成三段式取证：先搜索可能相关的历史，再追踪会话或事件关系，最后精确读取目标事件。查询不改变原 Session，也不把检索结果自动写回系统提示词；只有模型主动调用已挂载工具后，工具结果才进入当前对话。

底层 `ctx.sessionQuery` 是受信任的进程内服务，它负责统一实时 Session 与持久日志、验证日志关系并提供查询，却不替模型判断权限。模型侧 `tool-session-query` 才从当前 Agent 身份推导工作区、过滤目标、隐藏越界关系并净化错误。把事实能力与模型授权分开，既允许 Web、导出、恢复等 Host 功能复用精确读取，又避免任何新消费者天然获得全部历史。

```mermaid
flowchart LR
  L["实时 Session"] --> C["逻辑会话语料"]
  P["持久日志"] --> C
  C --> E["精确读取、过滤与关系追踪"]
  C --> I["可重建 SQLite FTS5 索引"]
  A["当前 Agent 身份与 cwd"] --> G["模型授权边界"]
  E --> G
  I --> G
  G --> S["搜索候选"]
  G --> T["追踪关系"]
  G --> R["精确读取事件"]
  S --> M["模型继续推理"]
  T --> M
  R --> M
```

## 为什么不能直接回放全部历史

完整日志包含模型当前任务未必需要的文本、工具参数与结果、被替换的旧 Surface 事件、纯结构事件以及其他工作区的会话。把它们无条件加入请求会扩大 Token、延迟和泄露面，也会把“历史曾经发生过”误写成“当前任务已经采用”。搜索后再追踪、精读，能让模型只为当前问题提取必要证据，并保持历史与当前决策的区别。

直接读取持久文件还会绕过实时 Session。一个会话可能同时存在已持久化版本和更新的内存版本；如果消费者各自决定优先级，标题、事件、关系与全文搜索可能看到不同事实。统一查询服务规定同一 ID 的实时来源优先，并把实时与持久可用性同时报告；两者不可变 Header 冲突时明确失败，不拼出一个不存在的混合会话。

## 逻辑语料怎样保持事实一致

精确读取先建立实时与可选持久源组成的逻辑语料。已知实时目标的事件读取、标题读取和事件追踪不会再咨询持久层，因此持久存储故障不能让仍在运行的会话突然不可读。持久目标则先列出来源、非破坏性检查日志，再复核 Header 与修订，避免查询为了“修复”日志而改变事实。

列表、事件窗口和标题结果都是脱离内部可变对象的快照。标题批量读取会按第一次出现顺序去重，并以有限并发检查持久日志；单个标题损坏只让该标题标记为不可用，不丢掉已经成立的搜索命中。取消后不会启动新的排队检查，但已经开始的后端工作要先收敛，调用才以原取消原因结束。

事件 Surface 使用与模型历史相同的折叠规则。事件序号必须从零连续，替换范围、来源引用和可投影事件类型必须合法；日志一旦违反这些关系，精确操作失败，而不是输出看似可信的局部关系。这里的原则是：错误的完整答案比明确不可用更危险。

## 搜索索引为什么是独立派生物

全文搜索使用单独的 SQLite FTS5 数据库，而不在权威 Session 存储中增表。索引可以删除和重建，Session 日志不能；把二者放进同一数据库，会让索引版本升级、损坏恢复或误配置有机会改动权威事实。独立数据库带有自己的应用标识和单调 Schema 版本，只会重建被识别为本系统派生索引的数据库，并在发现外来数据库或未知表时拒绝修改。

持久日志进入耐久 FTS 表，尚未提交的实时事件进入连接本地的临时覆盖表。实时同 ID 行遮蔽持久行，实时会话卸载后持久版本重新显现。索引按持久来源的存储身份与不透明修订增量协调；只重读新增或改变的日志，稳定性检查失败会重试一次，持续变化则失败退出，避免搜索长期垄断串行协调器。

索引是一次搜索前观察到的派生快照，不是第二个事实正本。源检查、抽取和数据库更新在事务中协调；失败不会把半更新状态标成最新，后续搜索仍会重试。一个进程和一个服务实例独占索引路径，因为实时临时表、游标代次和协调状态都属于该连接；当前不承诺跨进程共同写入。

## 搜索什么，不搜索什么

语义抽取包括可见的用户与助手文本、工具名、参数、结果与错误、待办内容和有意义的回合结束信息；结构边界、流式分片、模型请求 Header、未知扩展事件以及模型推理内容不进入全文索引。这样能检索“做了什么、得到什么”，又不会把内部推理当成可复用业务事实。

查询先去除首尾空白并归一化空白，再作为一个字面短语绑定给 FTS5。引号、`OR`、`NEAR`、括号和通配符都只是搜索文本，不能变成 SQLite 查询语法；NUL 被拒绝，保留的高亮标记会在文档和输出两侧净化。`unicode61` 分词器支持短词且索引较小，但提供的是 Token/短语召回，不承诺任意子串；任意字面包含仍可走不依赖 FTS 的过滤路径。

元数据过滤先于排名，多个过滤子句按 AND 组合，同一子句中的值按 OR 组合，时间与序号范围均包含端点。结果按真实匹配片段数、文档 Unicode 长度、时间、Session ID 和事件序号形成确定顺序，不返回难以跨实时表与持久表比较的后端相关分数。

## 游标为什么不能交给模型

服务游标绑定服务实例、查询范围、规范化请求、偏移和相关语料代次。跨 Session 搜索在任一相关语料变化时失效；单 Session 事件游标只在目标来源变化时失效。这个约束防止分页把两个不同时间点的语料拼成一份结果。

模型每次工具调用的结果会写入当前 Session，下一模型步骤也可能改变语料，因此让模型保存并稍后复用底层游标通常只会得到过期游标。模型工具改为在一次调用内自行追完内部页，最多收集配置的结果数，默认 100；达到上限时要求模型缩小查询。检测到代次变化则要求重做完整搜索，不透明地从头重启可能返回重复或错序结果。

内部分页依赖同一代次，所以两个搜索工具按独占方式调度；会话追踪、事件追踪和精确事件读取是一锤子快照，可以与同批其他安全调用并行。这不是 SQLite 的一般并发限制，而是结果一致性所需的调用语义。

## 模型怎样使用五个只读工具

可选消费者注册五个窄工具，而不是一个带 `operation` 的万能接口：`session_search` 找其他历史 Session，`session_event_search` 在一个 Session 中找事件，`session_trace` 查看父子会话树，`session_event_trace` 查看替换与直接来源关系，`session_event_read` 返回目标事件的完整 JSON 和可选邻近摘要。窄接口让默认值、参数、展示与后续动作对模型更清楚。

工具 Schema 不暴露 cwd、游标、页大小、结果上限、索引路径或输出分页。模型输入使用平铺的 snake_case 字段；时间必须是带时区的 ISO 8601，再转换为包含端点的数值范围。事件类型保持开放，以允许插件扩展 Session 事件；可用性和 Surface 值保持封闭。

系统提示词只增加一段简短工作流指导：需要以往工作时先搜索，找到候选后再追踪或精读。它不声称历史已经可信，也不会自动召回。搜索结果给模型可读的标题、命中摘要和元数据；精确事件读取保留未删节 JSON，大结果是否内联或外置由统一工具结果溢出政策决定，而不是会话查询自创一套截断协议。

## 工作区授权为什么必须检查两次

执行器只从 `ToolExecution.exec.agent` 取得调用者身份，绝不接受模型传入 cwd。跨 Session 目标只有在其 Header 的 cwd 与调用 Session 的 cwd 字符串完全相同时才授权；调用者没有 cwd 时只能查看自己。精确字符串相等会保守地拒绝某些符号链接等价路径，但不会把路径规范化错误变成跨项目读取。

直接读取先检查目标是否属于当前工作区，随后还要检查搜索页、事件窗口、关系追踪或标题折叠实际返回的 Header。如果检查与使用之间同 ID 来源被替换到别的工作区，第二次检查会失败。这是防止“先授权旧对象，再展示新对象”的检查—使用竞态。

父会话筛选会先去重并只把已授权父 ID 交给全文提供方；不存在与越界的猜测返回完全相同的空行为，避免模型通过结果差异探测隐藏 Session。关系树遇到越界祖先时只显示“工作区边界”，遇到越界后代时整棵子树裁成一个标记，既保留关系不完整这一事实，也不泄露隐藏 ID 或隐藏子孙。

## 错误为什么要在模型边界净化

底层查询错误可能包含数据库路径、隐藏 Session ID、存储实现或嵌套异常。模型工具在内部日志中尽力记录完整诊断，但只向模型返回固定的安全代码和消息；来源冲突、无效配置及普通未知异常统一收敛为一般失败，存储不可用、索引关闭、找不到事件等可安全区分的类别保留稳定语义。

即使异常对象的 `stack`、`cause`、`code` 或字符串转换本身会抛错，净化器也要回退到固定失败；内部日志器再次失败也不能把原始对象带进模型结果。取消是例外：调用先检查执行信号，并在已启动工作收敛后保留原取消或工具超时原因，不把用户取消误报成后端故障。

## 为什么默认不把它交给模型

模型查询消费者是显式选装插件。默认 TUI、Web、Headless 和自动化 ACP 不挂载它，所以常规模型请求没有这段历史检索提示，也没有五个工具 Schema。默认保留底层精确查询服务，是因为恢复、导出、标题与 Web Host 功能仍需要统一会话事实，但“Host 能读取”不等于“模型应当读取”。

SQLite 提供方还支持 `openAt: never`，默认部署用它从执行点关闭全文搜索：不导入 `node:sqlite`、不打开数据库、不观察来源，也不协调索引；精确读取、过滤和关系追踪仍正常工作。需要内容搜索的部署必须显式把打开阶段改为首次搜索或启动时，并配置合适的耐久路径。能力是否存在与是否授权给模型因此是两道独立开关。

## 对系统提示词、Token 与 KV Cache 的影响

仅挂载底层会话查询服务不会改变系统提示词、工具 Schema、模型 Token 或 KV Cache。挂载模型消费者后，会增加一段固定提示词和五份固定 Schema，它们属于每次模型请求的稳定前缀，可能参与提供方的前缀缓存；默认产品不挂载，所以没有这部分固定成本。

每次查询结果是数据相关的动态工具内容，会消耗当前上下文并使后续 KV 后缀变化。搜索摘要受结果数上限约束，追踪树和完整事件可能很大；统一溢出政策可把完整文本移出模型内联上下文，只保留预览与定位符。查询历史不会把旧 Session 整体并入当前 Session，也不会让旧 Session 的 KV Cache 成为当前调用的可复用前缀。

## 边界与失败方式

- 全文索引是最终一致的派生视图，不是 Session 权威存储；精确事实以逻辑会话语料为准。
- 默认 `openAt: never` 关闭内容搜索；挂载模型工具但不启用索引只会得到稳定的“本部署已关闭搜索”错误。
- FTS 使用 Token/短语语义，不支持任意子串，也不开放布尔 MATCH 表达式。
- 当前工作区判定是 cwd 精确字符串相等，不解析真实路径、符号链接等价或组织级访问控制。
- 查询服务本身是受信任能力；绕过模型消费者直接调用它的 Host 插件必须自行拥有并执行授权政策。
- Session 关系追踪每次观察完整逻辑语料，事件追踪每次验证完整目标日志；这是以计算成本换取不缓存第二份关系真源。
- 同一派生索引路径只支持一个进程内所有者；同步 SQLite 语句开始后不能中途抢占。
- 当前步骤的模型侧事件搜索会截断到最近 `step/start` 之前，避免搜索命中本次查询参数、当前助手消息或当前工具调用。
- 完整事件 JSON 不在本工具内截断；未安装统一溢出政策的自定义组合需自行接受大结果进入上下文的成本。

## 与其他主题的关系

- [会话是事实账本](会话是事实账本.md)解释查询所读取的权威日志、Surface 与恢复语义。
- [跨会话引用为何是冻结快照](../05-模型与上下文/跨会话引用为何是冻结快照.md)解释显式引用怎样把一段历史冻结进当前模型上下文；查询则按需读取而不预先复制。
- [大型工具结果为何保留预览并外置完整文本](../05-模型与上下文/大型工具结果为何保留预览并外置完整文本.md)解释完整追踪和事件结果的统一溢出责任。
- [系统提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释选装查询指导为何由模型消费者拥有，而不是底层存储拥有。
- [会话日志为何通过浏览器流式导出](../04-平台能力/会话日志为何通过浏览器流式导出.md)解释人类取得完整调试档案的链路为何与模型检索分开。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`session-query/src/corpus.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query/src/corpus.ts)、[`sources.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query/src/sources.ts)、[`documents.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query/src/documents.ts) | 实时优先逻辑语料、来源冲突、非破坏性持久读取、语义文档抽取与脱离快照 |
| [`session-query/src/filters.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query/src/filters.ts)、[`extraction.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query/src/extraction.ts) | 过滤组合、字面文本匹配、模型可见语义抽取与推理/结构事件排除 |
| [`session-query/src/tracing.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query/src/tracing.ts)、[`cursor.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query/src/cursor.ts) | 会话父子树、事件替换/来源关系、完整日志校验与不透明游标类型 |
| [`session-query-sqlite/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query-sqlite/src/index.ts)、[`query.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query-sqlite/src/query.ts)、[`schema.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/session-query-sqlite/src/schema.ts) | FTS5 索引、实时覆盖、修订协调、排名、片段、游标代次、Schema 安全、打开阶段与关闭语义 |
| [`tool-session-query/src/input.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/tool-session-query/src/input.ts)、[`operations.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/tool-session-query/src/operations.ts) | 五个模型工具、输入翻译、当前步骤排除、内部分页、结果上限、调度与提示词指导 |
| [`tool-session-query/src/workspace-access.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/tool-session-query/src/workspace-access.ts)、[`service-boundary.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session-query/tool-session-query/src/service-boundary.ts) | Agent 身份、cwd 授权、二次 Header 校验、关系裁剪、错误净化与取消优先 |
| [`packages/session-query/session-query/tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/session-query/session-query/tests)、[`session-query-sqlite/tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/session-query/session-query-sqlite/tests)、[`tool-session-query/tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/session-query/tool-session-query/tests) | 精确读取、深层关系、索引一致性、敌对输入、权限探测、故障收敛、取消、真实 SQLite 组合的逐文件验证 |
| [模型侧会话查询设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-24-model-facing-session-query-tools.md)、[内容搜索选装设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-13-session-content-search-opt-in.md) | 搜索—追踪—精读工作流、授权位置、默认不挂载、游标隐藏、统一溢出和默认关闭索引的设计原理 |
| [ACP 会话查询组合](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/session-query.cordis.yml)及[回放配置](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/session-query.cordis.snapshot.yml) | 查询工具需要显式装配，并与工具超时/私有结果存储共同使用；配置未展示查询结果、访问控制或默认启用状态。 |
