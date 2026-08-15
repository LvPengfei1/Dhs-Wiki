---
title: Code Mode 为何让程序编排仍服从工具治理
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/code-runtime/
  - ../../packages/core/tools/
  - ../../.agents/notes/implemented/feature/2026-06-15-code-mode.md
  - ../../.agents/notes/implemented/feature/2026-07-20-code-mode-typed-tool-returns.md
  - ../../.agents/notes/implemented/feature/2026-07-26-code-mode-live-parallel-dispatch.md
  - ../../.agents/notes/implemented/architecture/2026-07-31-code-runtime-portable-identifier-seam.md
  - ../../.agents/notes/implemented/feature/2026-07-31-code-mode-language-dispatch.md
  - ../../examples/acp-agent/tests/snapshots/code-mode-turn/
  - ../../examples/acp-agent/tests/snapshots/code-mode-workspace-context/
  - ../../examples/acp-agent/code-mode.cordis.snapshot.yml
  - ../../examples/acp-agent/code-mode.cordis.yml
  - ../../examples/acp-agent/code-mode-workspace-context.cordis.snapshot.yml
  - ../../examples/acp-agent/code-mode-workspace-context.cordis.yml
---

# Code Mode 为何让程序编排仍服从工具治理

## 本页回答什么

本页解释 DeepSeek Harness 为什么让模型用一段程序表达循环、分支、聚合和并行，却不让程序直接获得另一套执行权限；代码运行时为何只认识程序与异步绑定，工具层怎样把真实行动送回统一治理管线；以及全新工作线程、无损 JSON、四类资源预算和取消机制分别解决什么问题，为什么这些隔离仍不构成安全沙箱。`packages/code-runtime/` 的实现、配置和全部测试已完成逐文件核验。

## 业务问题不是“怎样执行代码”，而是“怎样减少推理往返”

原生工具调用适合一次选择一个行动：模型观察结果，再决定下一步。但批量筛选、分页汇总、多路独立查询和条件分支会让大量中间值反复进入模型上下文，既增加延迟和 Token，也迫使模型用自然语言记忆本可由程序精确完成的状态变换。

Code Mode 让模型在一次决策中编写程序。程序通过生成的 SDK 调用当前可见工具，在运行环境内保留中间标准值，只把主动日志、最终返回值或失败诊断交还模型。它优化的是编排表达和上下文经济性，不是另开一条绕过权限的高速通道。

```mermaid
flowchart LR
  M["模型看到确定性工具 SDK"] --> C["生成一段程序"]
  C --> W["全新代码运行环境"]
  W --> B["异步绑定调用"]
  B --> T["ToolRuntime 统一治理管线"]
  T --> P["权限、策略、调度、取消、日志、结果校验"]
  P --> V["标准 JSON 值返回程序"]
  V --> C
  C --> O["仅日志与最终返回进入外层结果"]
  O --> S["普通呈现与大型结果外置"]
```

## 为什么运行时故意不知道“工具”

代码运行时服务只接收三类事实：程序文本、若干命名空间下的异步函数绑定，以及可选取消信号。它返回日志、可选标准值或一种运行失败。运行时不知道 Session、工具注册表、权限插件、`ToolCallError` 的业务含义，也不决定哪些行动对当前 Agent 可见。

这个拆分让责任保持单一：工具消费方把当前可见注册表投影成 SDK，并把每个绑定调用送入既有工具执行管线；运行时只负责程序执行、跨线程值传输、资源限制和停止。未来替换成另一种语言后端时，不需要复制工具权限、日志、并发或输出政策。

失败也分成两类。语法错误、程序异常、超时、输出超限、工作线程退出和取消都是正常的程序结果，以 `error` 字段返回；运行时已释放、绑定命名冲突等接缝误用才拒绝调用。这样 Agent 可以把程序失败当成可观察结果，而部署错误会尽早且响亮地暴露。

## SDK 为什么必须由当前注册表确定性生成

模型不是凭记忆猜测函数名。系统在提示词组装时，从当前 Agent 可见工具的参数 Schema 和标准输出 Schema 生成确定性的语言 SDK；名称按稳定顺序排列，工具集合不变时文本保持不变，有利于请求前缀和 KV Cache 稳定。

SDK 描述的是机器接口而不是展示文本。成功子调用返回工具经过调用后政策处理的标准 JSON 值，程序无需从“任务已启动，编号为……”之类句子中提取句柄；失败则抛出真实异常类，允许普通 `try/catch` 控制流，同时只公开工具名与人类可读消息，不把内部错误信息误写成稳定错误码协议。

运行时语言是提供方事实，不是工具层的第二份配置。提示词 SDK 与 `run_code` 描述都按已挂载运行时的 `language` 选择；未知语言明确失败，不能静默套用 TypeScript 说明。当前发布的工作线程后端是 TypeScript；工具层已经保留 Python 投影分派，但没有发布 Python 运行提供方，因此不能把“已能生成 Python 说明”误写成“产品已经能执行 Python”。

## 程序里的工具调用为何仍是受治理行动

程序调用 `tools.x(args)` 时，绑定桥不会直接执行工具函数，而是进入与原生调用相同的准备、环绕执行、调用后政策和结算阶段。可见性、权限、参数规范化、取消、输出 Schema、标准值、模型呈现、Session 事件和调用树仍由 ToolRuntime 拥有。

子调用在真正进入调度池时才写入开始事件，结算时以同一子调用身份补齐结果。排队但因父程序结束而从未启动的调用不会伪装成“运行过”；已经开始的调用必须恰好结算一次。父 `run_code` 在结束前中止并排空仍属于它的前台子调用，因此外层结果不会先完成、之后又有零散子调用事件落入会话。

并行也不是程序想并行就无限并行。`Promise.all` 可以同时提交独立请求，但只有工具自身声明并发安全的调用才在有界池内重叠；独占工具会排空池、单独执行并保持到调用后政策提交完成。Code Mode 与原生模式共享并发分类语义，但各自使用适合自身输入形态的调度器：原生路径处理模型一次给出的有限批次，程序桥处理运行期间开放产生的调用流。

后台 Job 是另一种所有权。工具成功发布 Job 标识后，工作由 Job 服务拥有，外层程序随后结束或取消不会反向杀死它；后续程序可以用标准返回的句柄查询或终止。前台子调用则继续和当前 `run_code` 信号绑定。

## 为什么每次运行都创建全新工作线程

每次程序运行使用一个新 Worker，不池化，也不保留全局状态。程序结束时整个 JavaScript 世界随线程终止，前一段程序写入的全局变量不会泄漏到下一次运行。这样运行结果只依赖本次程序、绑定返回和显式外部事实，不需要为隐藏的解释器状态发明额外 Session 事件。

宿主先把程序包进异步函数语法环境，再用 Node 的类型剥离处理可擦除 TypeScript，因而顶层 `await` 和 `return` 可用。`enum`、namespace 等不可擦除语法作为程序异常返回，并且不会启动 Worker。源代码运行使用可直接加载的自包含 worker 源入口，构建产物使用同包的 CommonJS worker 文件，避免干净检出依赖兄弟工作区已经生成的 `lib/`。

Worker 获得空环境变量和空 `execArgv`，并有独立 isolate、堆上限和可强制终止线程。这些措施减少凭据意外继承、加载器漂移、跨运行污染和失控循环对宿主的影响。

## 为什么把工作线程当作不可信协议对端

模型程序能访问 `parentPort`，可以伪造调用、日志、完成消息和重复编号。宿主因此不相信 TypeScript 类型：每条入站消息先按字段验证并重建，多余字段不被顺带带入；未知形态静默丢弃，避免消息监听器抛错拖垮宿主；每个调用编号最多响应一次，结算后的迟到回复被丢弃。

绑定名称只查自有属性，`constructor` 或 `hasOwnProperty` 不能沿原型链取得未声明函数。工作线程内的绑定命名空间使用无原型对象和显式属性定义，所以 `__proto__` 只是普通键。异常类的名称和成员名属于请求数据，由运行时实例化真实类；运行时并不硬编码 `tools` 或 `ToolCallError`。

跨线程边界只接受无损 JSON：`null`、布尔、有限数字、字符串、稠密数组和普通对象可以通过；`undefined`、非有限数字、`-0`、稀疏或装饰数组、循环、函数、符号和异质对象会明确拒绝。验证器捕获关键内建函数和原型身份，模型即使篡改 `Object.keys`、`Array.isArray`、集合方法或构造器槽，也不能改变值分类和字节计量。

深层值先编码成扁平的前序标记流，再在另一侧迭代重建。这样三千层甚至五千层嵌套不会依赖 JavaScript 调用栈，也不会把应用嵌套原样交给 structured clone。协议解码拒绝缺失、额外、重复或顺序错误的标记，字面量 `__proto__` 仍能安全保留。

## 四类限制为什么不能合并成一个超时

计算预算按 Worker 自己的事件循环活跃时间计量。等待慢工具不消耗计算额度，而同步热循环一定消耗；即使程序先发出一个永不完成的诱饵调用，也不能让热循环躲过计量。

墙钟上限从开始到结束持续计时，处理“等待一个永不 resolve 的 Promise”这类几乎不占计算时间却永不完成的情况。墙钟值还必须不超过 Node 定时器最大延迟，否则看似二十五天的配置会被运行时夹成几乎立即超时。

堆上限交给 Worker 的资源限制。内存耗尽表现为 `worker-exit`，宿主仍能继续执行下一次运行。它控制单个 Worker 的旧生代堆，却不等于限制所有进程级资源。

输出预算按外层可变载荷的精确 UTF-8 JSON 序列化字节统一记账，包括日志数组和最终值或失败消息。日志实时送出，因此超时、取消或异常仍能保留已接纳前缀；最终值若有损则返回 `invalid-output`，组合大小超限则返回 `output-limit`，不会把对象偷偷换成检查字符串或假装成功截断。

Worker 侧先预算，避免百万字节异常堆栈穿过端口；宿主侧再预算，抵御伪造消息和绕过 JavaScript 补丁的原生 stdout/stderr 写入。终止时还会有界排空独立管道后再物化结果，避免完成消息先到造成已排队日志丢失。

## 中间值为何不计入外层输出预算

程序调用工具得到的标准值可能很大，但只要没有打印或返回，就不会进入模型上下文。对中间值应用提示词级截断会破坏筛选、聚合和句柄传递的类型语义，因此它们在绑定边界完整传输，不参与外层字节账本，也不进入普通大型结果外置流程。

这是一项明确取舍，不是“无限容量”承诺。中间值仍受提供方采集上限、宿主和 Worker 内存、扁平编码副本及 structured clone 成本约束；恶意或失控程序可能用不返回的大值耗尽资源。它们也不写入 Session，所以回放只能重建子工具调用的持久摘要与最终外层结果，不能恢复程序局部变量。

## 取消与释放为何必须等到完全停稳

预先取消的请求不会启动 Worker；运行中取消、计算或墙钟超时都会抢占同一个最终结算，并终止线程。任何一条结算路径都移除监听器、停止计时、拒绝迟到回复、终止 Worker、排空管道并等待退出，之后才返回结果。

插件释放先标记运行时不可再使用，把全部在途运行结算为 `abort`，再等待每个 Worker 退出。释放完成后继续调用会作为接缝误用拒绝。这个“等待静止”保证热更新或应用关闭不会把旧 Worker 留给下一代配置。

## 为什么这仍不是安全沙箱

独立 isolate、空环境、堆上限和强制终止显著改善故障隔离，但 Worker 仍在宿主 Node 进程的信任范围内，能使用进程允许的 Node 能力。`worker.terminate()` 只结束线程，程序派生的操作系统进程可能继续存活；中间值也没有独立字节上限。

因此该后端的安全姿态与允许 Agent 执行 Bash 类似，只多了线程级隔离与资源控制。它不能作为互不信任租户之间的安全边界，也不能替代容器、受限操作系统账户、文件/网络沙箱或进程树所有者。把 `isolation: worker-thread` 展示成“隔离方式”是事实，把它写成“安全等级”则超出证据。

## 对系统提示词、Token 与 KV Cache 的影响

Code Mode 的直接提示词成本是生成的 SDK 和 `run_code` 使用说明。工具集合或 Schema 变化会改变这一段请求前缀；集合稳定、确定性排序和确定性类型渲染则让相同 Agent 的前缀保持稳定，更利于 KV Cache 命中。

程序中间值不进入模型，因此不会按每个子调用重复占用上下文。只有外层日志、最终结果或失败说明通过普通工具结果进入 Session 和后续模型请求；过大的外层呈现还能进入既有预览与外置流程，但运行时在硬上限之外拒绝的字节从未到达外置层，无法事后恢复。

系统提示词告诉模型独立且安全的工具调用可用 `Promise.all`，有依赖的调用必须 `await` 排序；这是一条使用说明，不是授权。真正能否并行、是否允许执行、怎样取消和怎样记录仍由运行时管线强制。

## 边界与失败方式

- 当前实际发布的代码运行提供方只执行可擦除 TypeScript；Python SDK 分派准备不等于已具备 Python 执行后端。
- 程序异常、超时、取消、输出超限和 Worker 退出是正常运行结果；非法绑定与释放后调用属于接缝误用。
- `computeMs` 是约每 25 毫秒采样的忙碌时间，可能超过预算一个采样间隔；`maxWallMs` 是从不暂停的墙钟兜底。
- 默认 64 MiB 是外层变量载荷的拒绝边界，不是持久存储承诺；固定结果字段和之后的展示空白不计入该账本。
- 中间绑定值无字节上限且不持久化，完整性换来了内存与重放限制。
- 控制台只提供五个常用方法；被补丁捕获的 stdout/stderr 保持顺序，绕过补丁的管道字节在终止阶段有界排空。
- 工作线程隔离不阻止派生的操作系统进程存活，也不限制宿主进程本来允许的全部文件和网络访问。
- 不变量 companion 没有伪造“服务存在即健康”的断言；关键关系由真实 Worker、协议、边界和生命周期测试证明。

## 与其他主题的关系

- [工具是受治理的行动能力](工具是受治理的行动能力.md)解释工具注册表、统一执行管线、并发分类、子调用事件与模型呈现的正本规则。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释外层调用和子调用为何持久，而程序局部中间值不成为会话事实。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释工具 SDK 怎样进入可重建请求头及其前缀缓存影响。
- [大型工具结果为何保留预览并外置完整文本](../05-模型与上下文/大型工具结果为何保留预览并外置完整文本.md)解释运行时硬拒绝边界之后的模型呈现外置；两层不能互相替代。
- [后台工作为何需要统一 Job 协议](后台工作为何需要统一Job协议.md)解释标准 Job 句柄发布后为何脱离父程序前台取消。
- [文件沙箱为何按调用强制并失败关闭](文件沙箱为何按调用强制并失败关闭.md)解释真正的文件行动政策为何必须在能力执行处强制，不能由 Worker 隔离名称暗示。

## 源码证据

| 来源 | 支持范围 |
|---|---|
| [`code-runtime/src/types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime/src/types.ts)及[`src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime/src/index.ts) | 语言无关程序、绑定、无损 JSON、失败结果、全新运行与释放静止的服务协议 |
| [运行时接缝测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime/tests/service.spec.ts)及[保留名测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime/tests/reserved.spec.ts) | 服务生命周期、错误字段语义、跨语言标识符和运行时自有全局排除 |
| [`code-runtime-worker-thread/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/src/index.ts) | 类型剥离、全新 Worker、绑定验证、双超时、堆限制、外层账本、敌对消息、取消与完全释放 |
| [`bootstrap.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/src/bootstrap.ts)及[`worker.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/src/worker.ts) | 异步函数环境、控制台与流捕获、绑定代理、真实异常类、完成前预检和源/构建入口 |
| [`worker-json.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/src/worker-json.ts)及[协议测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/tests/worker-json.spec.ts) | 无损 JSON 分类、捕获内建函数、扁平 wire、深嵌套重建、畸形标记拒绝和原型污染抵抗 |
| [`output-json.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/src/output-json.ts)及[计量测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/tests/output-json.spec.ts) | UTF-8 JSON 精确字节计量、代码点安全截断和深层值迭代预算 |
| [真实 Worker 综合测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/tests/runtime.spec.ts) | 程序、绑定、敌对消息、原型篡改、计算/墙钟/堆/输出限制、管道排空、跨运行隔离和释放静止 |
| [Bootstrap 测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/tests/bootstrap.spec.ts) | console/stream 行为、克隆失败、错误诊断、伪造回复与一次性完成 |
| [构建与源码入口测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/tests/built-lib.e2e.ts)及[兼容测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/code-runtime/code-runtime-worker-thread/tests/source-worker.compat.spec.ts) | 干净源码运行与发布后 CommonJS Worker 入口 |
| [Code Mode 基础设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-06-15-code-mode.md) | 用程序组合工具、上下文经济性、隔离与安全姿态的原始业务理由 |
| [类型化工具返回设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-20-code-mode-typed-tool-returns.md) | 标准值而非展示文本、真实失败类、中间值完整、外层账本与持久边界 |
| [实时并发子调用设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-26-code-mode-live-parallel-dispatch.md) | 开始/结算事件对、与原生一致的并发分类、排队放弃和父运行静止 |
| [可移植标识符设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-31-code-runtime-portable-identifier-seam.md) | 跨语言保留字、运行时自有全局、异常成员和服务定义所有权 |
| [语言分派设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-31-code-mode-language-dispatch.md) | SDK/工具描述同语言、未知语言失败、当前 Python 分支尚不可达的边界 |
| [ACP Code Mode 回合](https://github.com/deepseek-ai/deepseek-harness/tree/master/examples/acp-agent/tests/snapshots/code-mode-turn)及[工作区上下文回合](https://github.com/deepseek-ai/deepseek-harness/tree/master/examples/acp-agent/tests/snapshots/code-mode-workspace-context) | 顶层模型工具面可收束为 `run_code`，内层读取仍以派发事实记录；根级和更具体目录指令作为可追溯运行时消息更新，不代表完整产品提示词或模型服从 |
| [ACP Code Mode 组合](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/code-mode.cordis.yml)及[工作区对应组合](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/code-mode-workspace-context.cordis.yml) | 代码运行时、工具模式与工作区上下文由 overlay 共同选择；其模型、persona、压缩和额度仅是录制/回放场景参数。 |
