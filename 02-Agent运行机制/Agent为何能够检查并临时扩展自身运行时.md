---
title: Agent 为何能够检查并临时扩展自身运行时
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/extensions/tool-cordis/
  - ../../packages/extensions/cordis-host-runner/
  - ../../packages/extensions/cordis-client-runner/
  - ../../packages/extensions/ui-cordis/
  - ../../apps/cli/config/agent-presets/cordis/skills/cordis-plugin-development/SKILL.md
  - ../../.agents/notes/implemented/feature/2026-07-08-self-referential-cordis-toolset.md
  - ../../.agents/notes/proposed/architecture/2026-08-08-cordis-web-dynamic-packages.md
---

# Agent 为何能够检查并临时扩展自身运行时

## 本页回答什么

当现有工具不能直接满足一个临时需求时，为什么 DeepSeek Harness 允许 Agent 检查自身运行时并添加新能力，却不让它直接修改项目源码、重启应用或把任意代码永久写入产品？本页解释动态 Cordis 插件怎样把“自我扩展”拆成能力发现、不可变定义、明确激活、浏览器审批、运行诊断和可逆卸载，并分析这一机制对系统提示词、Session、模型上下文和用户控制意味着什么。

## 业务位置

普通工具解决已经产品化的稳定动作；动态插件解决“只在当前运行时需要、组合方式尚未产品化”的临时结果，例如在页面里增加一个小面板、把 Host 数据展示到浏览器、监听某个运行事件，或注册一个下一步骤即可调用的临时模型工具。它的价值不是替代正式开发流程，而是让 Agent 在不改仓库、不构建、不刷新应用的前提下，把当前运行时已有的服务重新组合成一个可立即验证的能力。

因此，这里的“自我修改”不是 Agent 重写 Agent Loop，也不是修改自己的系统提示词或安装永久后门。Agent 只能通过已经公开的 Cordis 接口，在当前进程内增加一个受生命周期管理的 Plugin；进程重启后定义消失，停止或移除时贡献被撤销，真正的执行权限仍来自原有服务、工具治理、浏览器审批和 Session 所有权。

| 层次 | 业务职责 | 不代表什么 |
|---|---|---|
| Inspect | 告诉 Agent 当前 Host/Client 有哪些可用能力及精确接口 | 不代理真实业务调用，也不保证能力当前已挂载 |
| Define | 保存一份不可变 Host/Client 代码版本，供人预览和后续运行 | 不执行代码，不代表成功上线 |
| Run | 激活一个精确版本，并生成一次独立运行尝试 | 不把“等待审批”或“开始中”冒充成功 |
| Guard 与 Fiber | 限制代码可见接口，并让所有贡献随运行统一释放 | 不是对恶意代码的安全沙箱 |
| 全局面板与工具卡 | 让人审批、运行、停止、回退并理解当前状态 | 不成为 Host 权威状态，也不恢复进程内对象 |

## 工作原理

### 1. 系统提示词先限制适用范围，再教模型正确路径

`tool-cordis` 向 Agent 提供七个动作：`cordis_inspect_list`、`cordis_inspect_query`、`cordis_inspect_self`、`cordis_define`、`cordis_run`、`cordis_stop` 和 `cordis_undefine`。系统提示词明确要求，只有“临时、属于当前运行时、可通过现有能力组合得到”的结果才适合动态插件；它不是每个请求的默认方案。若结果生命周期或目标界面存在会实质改变实现的歧义，Agent 最多先问一个简洁问题。

模型指导被拆成四层。系统提示词保存稳定的生命周期、平台限制和审批政策；`cordis-plugin-development` Skill 保存需求路由、正确示例、反例和修复步骤；工具描述只解释单个动作的前置条件与结果语义；Inspect Provider 在运行时返回当前版本的精确服务、事件、内建符号、Slot、主题 Token 和工具 Schema。这样既避免把庞大 API 目录永久塞入提示词，又不让模型凭名字猜接口。

标准路径是“先列目录，再查精确契约，再定义，再运行”。修改既有插件时还必须先用 `cordis_inspect_self` 读取基线源码和诊断；`@pluginId` 只把身份、版本指针和状态注入下一步骤，不注入源码。若引用已删除、属于其他 Session 或因进程重启丢失，Agent 必须说明不可用，不能偷偷创建一个同名替代品。

```mermaid
flowchart LR
  U["用户提出临时运行时需求"] --> P["系统提示词判断是否适合动态插件"]
  P --> L["列出 Inspect Provider"]
  L --> Q["查询精确 Host / Client 契约"]
  Q --> D["Define：保存不可变 Package"]
  D --> R["Run：创建精确 Plugin Run"]
  R --> H["Host 半激活"]
  H --> A{"是否含 Client 半"}
  A -- "否" --> C["提交成功版本"]
  A -- "是" --> X["页面审批并按 Run ID 拉取源码"]
  X --> B["Client 半通过 Loader / Fiber 激活"]
  B --> C
  C --> O["运行、检查、停止、更新或回退"]
```

### 2. Plugin、Package 和 Run 分开，才能同时支持身份、版本与失败诊断

系统用三个不同对象表达动态能力。Plugin 是稳定实例，绑定定义它的 Session；Package 是该 Plugin 下不可修改的代码版本；Plugin Run 是某个 Package 的一次具体激活尝试。重试同一版本、更新到新版本或回退旧版本都会产生新的 Run ID。

如果只使用一个 ID，更新就只能覆盖旧源码，历史卡片无法说明自己对应哪个版本，审批、Host 处理器、浏览器代码和运行错误也无法证明属于同一次尝试。三层身份让“这个临时能力是什么”“它的哪一版源码”“这一次到底发生了什么”成为三个独立问题。

Define 只做参数、源码形式和语法验证，然后把 Host/Client 代码保存为新 Package。它不调用 `apply`、不请求审批、不改变当前版本，也不暗示代码能正常运行。这样，用户可以先看到模型写了什么，再决定是否允许它进入浏览器；语法错误、审批拒绝、运行期异常和版本切换不会被压缩成一个含糊的“创建失败”。

### 3. 当前版本、目标版本与物理运行必须分开

Host Registry 是当前进程内的唯一权威。它保存每个 Plugin 的 Session 所有者、不可变 Package 集、授权、物理 Run、最近一次尝试，以及两个版本指针：`currentPackageId` 表示最近一次完整激活成功的版本，`nextPackageId` 表示正在等待、激活或最近失败的目标版本。

“当前成功版本”不等于“现在仍有一个物理运行”。停止会撤销实际效果，但保留定义、授权和版本指针；失败更新会保留旧的 current 指针，同时把失败目标留在 next，却不会自动重启旧版本。用户或 Agent 可以重试 next，也可以显式以 `run` 重新激活 current 完成回退。这个设计拒绝把“新版本失败”和“旧版本已经恢复运行”伪装成同一个结果。

`cordis_run` 只有两种模式：首次激活、重启、重试同一版本和回退使用 `run`；从已有成功版本切到另一个版本使用 `update`。更新开始时旧物理 Run 先停止，目标只有在其所需的 Host/Client 半都成功后才提交为 current。一个 Plugin 同时最多只有一个物理 Run，并对重复启动和并发页面响应做去重。

### 4. Host 与 Client 分成两个运行平面，但共享一次激活身份

Host 半运行在 Node.js 进程，适合文件、命令、进程、网络、Agent、Session 和动态工具；Client 半运行在浏览器页面，适合主题、布局、会话视图、交互控件和 Slot。一个 Package 可以只有其中一半，也可以由 Host 获取数据、Client 展示结果。

双半 Package 必须固定按 Host 在前、Client 在后的顺序激活。页面先要求 Host 建立或绑定精确 Run，成功后才以 `pluginId + pluginRunId` 获取该次运行的 Client 源码，再通过浏览器 Loader 建立 Fiber。这样 Client 不会在 Host 私有处理器尚不存在时提前工作，也不会误取已经被新尝试替换的旧源码。

两个半之间不创建公开 Remote Service。Host 通过 `harness.handle(method, handler)` 注册 Package 私有方法，Client 通过 `host.call(method, args)` 调用；每次调用都携带 Plugin 与 Run 身份，已停止或过期的 Run 会被拒绝。参数和返回值只允许无损 JSON，Context、Service、React 元素、函数和类实例不能跨越这条通道。

### 5. 浏览器代码先审批，元数据先广播，源码后拉取

含 Client 代码的 Package 会进入用户页面，因此首次激活需要人类授权。页面面板提供三种明确选择：只允许当前 Package、允许该 Plugin 的后续版本，或拒绝本次请求。跨版本授权会扩大信任范围，所以界面用不同操作呈现；技术失败不会自动撤销既有授权，而用户拒绝后 Agent 不得立即重复请求，除非用户再次要求。

Host 广播的运行请求只有会话、Plugin、Package、Run 模式、名称、用途和审批状态，不包含源码。得到授权的页面才为精确 Run 主动拉取 Client 代码。这样，没有被授权的页面不会仅因收到全局事件就获得模型生成源码；多个页面同时响应时，Host 只接受仍然有效的首个成功结论，过期或重复答案不会改变已经确定的状态。

面板必须是框架级全局入口，而不是只放在发起请求的会话卡片里。模型可能正在一个当前无人查看的 Session 中等待审批，如果入口只存在于那段对话，就会在最需要人操作时不可达。面板列出所有 Session 的定义，把当前 Session 置顶，并把阻塞模型的待审批行排在组内最前。

### 6. Host 在运行与本页已加载是两个不同事实

Host Registry 描述进程级运行；Client Runner 只知道当前页面加载了什么。页面刷新后，Host 可能继续运行，而新页面没有任何 Client Fiber。因此界面不能用一个布尔值笼统表示“运行中”，而要区分待激活、Client 待激活和本页运行中。

当 Host 已运行但本页未加载 Client 半时，面板同时提供“装回本页”和“全局停止”两个动作；前者只是恢复当前页面，后者会撤销所有页面和 Host 的运行。Host-only Package 没有浏览器半，所以只按 Host 状态显示运行与停止。这个双事实模型避免刷新后只剩“停止”按钮、却没有恢复页面能力的路径。

工具卡承担记录，面板承担操作。`cordis_define` 卡片只从冻结的工具调用和结果切片读取名称、用途、Host/Client 源码及 Host 铸造的 ID，因而回放时稳定；它不提供审批或运行开关。`cordis_run` 卡片则绑定精确 Run，并让同一 Package 最新成功卡片独占 `tool.view.cordis` 业务视图，旧卡片明确显示已有更新，避免多个历史位置同时渲染同一临时 UI。

### 7. Guard 约束使用方式，Fiber 保证贡献可撤销

Host 代码在 `node:vm` 中执行，Client 代码在受限闭包中求值；二者只接受普通 JavaScript 函数体，不支持 TypeScript、JSX、`import`、`require` 或未经 Inspect 确认的全局对象。Guard 将 `process`、`Buffer`、原生定时器等常见逃逸或误用点替换为受治理服务，并给出可操作的教学错误。

动态代码默认使用 `ctx.get(name)` 获取可选服务并处理缺失；只有真正的硬依赖才声明 `inject`，让 Cordis 在服务缺席时暂停，并在服务出现后重新激活。直接使用 `ctx.serviceName` 却未声明依赖会被拒绝。Host 和 Client 的定时器也都是需要查询和声明的 Service，而不是默认全局能力。

所有事件、服务、工具、私有处理器、定时器、Slot、样式和主题覆盖都必须由当前 Fiber 所有，并通过返回 disposer 的正式接口注册。停止、更新、失败回滚或移除时，Host/Client 两半的贡献沿生命周期释放；Client 对同一 Plugin 的 load/retract 串行执行，旧 Run 的撤回不会误卸载已经替换它的新 Run。

这些机制提供的是接口纪律、故障收敛和可逆性，不是敌对代码隔离。`node:vm` 与浏览器闭包都可能被恶意代码绕过；动态代码拿到的文件、命令、网络和 UI 能力是真实能力。浏览器审批、服务白名单和 Guard 降低误用，但若要运行不可信代码，仍需要真正的进程、容器或操作系统沙箱。

### 8. 错误必须回到 Agent，而不能只留在控制台

一次 Client load 可以已经返回成功，随后 React 渲染才崩溃。因此运行器分别记录求值、模块导入、激活、Host 处理器、Client 调用和渲染阶段的诊断，并以 Plugin、Package、Run 和阶段归因。渲染错误还会说明崩溃发生在哪个 Slot，以及条目是否已退场、默认界面是否恢复。

Client Runner 是唯一同时观察 Slot 崩溃并知道哪个动态 Package 注册了该组件的一方，所以页面本地错误先归入它的 observable，再通过 Host 回传给拥有 Plugin 的 Agent。异步技术失败可以 steering Agent，让其检查诊断、在同一 Plugin 下定义新 Package 并重试；用户拒绝属于授权决定，不触发自动纠错循环。

清单读取同样区分“尚未读到”“确实为空”和“读取失败”。并发刷新使用 single-flight；连接重置会淘汰旧连接的迟到结果，并允许新连接立即重读；临时失败保留上一批行并显示错误，不能把通信故障误报为“没有任何插件”。

### 9. 运行时状态不冒充耐久产品状态

Plugin、Package、Run、授权、Host Fiber 和页面加载状态只存在于当前进程或当前页面，不写入配置，也不会在进程重启后自动恢复。Session Log 可以保留模型发出的 define/run/stop/undefine 调用、结果和工具卡所需元数据，但不会在回放时重新执行历史代码；历史卡片仍可作为记录存在，其旧 ID 却不再可运行。

用户在全局面板中的允许、拒绝、运行或停止也刻意不追加一条 Session 事件。它们改变当前运行时状态，并可通过面板、Inspect、后续工具结果或 steering 被模型感知，但不是可重放执行指令。这个边界避免“重放聊天记录”自动再次授权和执行模型代码，也意味着审计者不能只靠 Session Log 重建每次页面操作。

对模型上下文而言，固定系统指导和七个工具 Schema 是稳定输入；完整 API 只有按需 Inspect 时才进入工具结果。定义源码和运行结果会留在当前 Session 的工具历史中并占用上下文，Client 页面状态本身不会自动进入提示词。`@pluginId` 只提供短身份上下文，强制源码读取走 Inspect，以避免每次提及都把大段代码塞入 KV 前缀。

## 为什么这样设计

### 自我扩展必须是能力组合，而不是绕过治理

动态 Plugin 调用的仍是 Harness 已公开的 Service、Event、Tool 和 Slot；新能力的上限由现有部署决定。Agent 可以把这些积木临时组合，却不能借“自我修改”绕开工具权限、Session 归属、Client 审批或生命周期释放。这使动态扩展成为插件架构的普通消费者，而不是 Agent Loop 中的特权分支。

### 先观察再行动比静态百科更可靠

Host 与 Client 的 API 会演进，某些能力还取决于当前部署和页面。由同一类型来源生成 Catalog，再由 Provider 返回当前允许公开的精确接口，可以减少提示词漂移；Provider 只提供只读、显式列出的查询，避免“能力发现”悄悄变成绕过审批的业务调用代理。

### 不可变版本让失败可解释、回退可选择

每次修改都追加 Package，而不覆盖旧版本。失败诊断因此能永远指向确切源码，审批也能区分只信任这一版还是后续版本；更新失败时保留 current/next，而不是自动恢复并粉饰状态。代价是进程内会积累历史 Package，直到显式 undefine 或进程结束。

### 全局权威与页面事实必须诚实分离

Host 适合回答“系统现在运行哪个 Run”，页面只适合回答“我这里是否加载并成功渲染”。多页面没有连接身份、仲裁或强一致协议时，把两者合成一个状态只会产生误导。当前设计选择明确展示分歧，并让首个有效页面结果推动 Host 收敛，而不假装所有页面都一致。

## 边界与失败方式

- 所有动态对象都在内存中；进程重启后不能从历史卡片恢复 Plugin、Package、授权或 Run。
- 页面刷新不会自动恢复 Client 半，需要从全局面板重新装入；不同页面的加载与渲染结果可以不同。
- 首个有效 Client 成功可以提交进程级 current，没有页面连接身份、成功仲裁、法定人数或强一致聚合。
- Client Inspect 需要至少一个页面响应；所有页面都失败时，查询会等待到后续成功或工具调用取消。
- 跨版本授权会信任同一 Plugin 的未来 Package，技术失败不会自动收回该授权。
- 更新失败后，current 仍指向上次成功版本，但旧物理 Run 不会自动恢复；必须显式回退。
- Guard、`node:vm` 和受限闭包不是安全沙箱，不能承载敌对代码信任边界。
- 面板打开期间，对没有广播的纯 define 或未运行 undefine 可能暂时看不到，收起再打开会重读；待审批请求例外，会主动触发读取并先形成可回答行。
- 渲染失败发生在 Run 结算之后，无法反写已经完成的工具回执；Agent 需要通过 steering 或 `cordis_inspect_self` 获知。
- 面板操作不写 Session Log，历史回放不能完整重建人类审批手势。

## 与其他主题的关系

- [Agent 预设为何把人格、工具与政策组合成每会话身份](../03-系统提示词/Agent预设为何把人格工具与政策组合成每会话身份.md)解释哪些 Agent 会获得 Cordis 工具与开发 Skill，以及身份为何按 Session 固定。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释动态插件的使用政策为何由工具插件贡献，而精确 API 为何按需进入工具结果。
- [工具是受治理的行动能力](../04-平台能力/工具是受治理的行动能力.md)解释 Inspect、Define、Run 等模型意图如何继续经过统一工具执行与记录。
- [会话是事实账本](会话是事实账本.md)解释为什么工具调用可以回放展示，而进程内动态对象和页面手势不能被当作耐久状态恢复。
- [远程 API 为何分开业务契约、身份策略与传输](../04-平台能力/远程API为何分开业务契约身份策略与传输.md)解释 Host/Client 控制协议为何只借用 Remote 传输，而不把动态 Package 变成公开业务 API。
- [类型事实为何先编译为 Typert 模型再进入运行时](../04-平台能力/类型事实为何先编译为Typert模型再进入运行时.md)解释 Service/Event Catalog 的静态类型事实来源。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`packages/extensions/tool-cordis/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/tool-cordis/src/index.ts)、[`prompt.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/tool-cordis/src/prompt.ts)、[`inspect.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/tool-cordis/src/inspect.ts)、[`providers.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/tool-cordis/src/providers.ts) | 七个模型工具、系统提示政策、`@pluginId` 上下文、Inspect 渐进披露、运行与呈现语义 |
| [`packages/extensions/tool-cordis/src/api-catalog.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/tool-cordis/src/api-catalog.ts)及生成/生命周期测试 | Host Service、Event、Builtin 与 Tool 的编译期事实投影、允许列表和当前运行时结合 |
| [`packages/extensions/cordis-host-runner/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-host-runner/src/index.ts)、[`registry.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-host-runner/src/registry.ts)、[`lifecycle.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-host-runner/src/lifecycle.ts)、[`types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-host-runner/src/types.ts) | Plugin/Package/Run 身份、Session 所有权、授权、current/next、更新提交、停止与移除 |
| [`packages/extensions/cordis-host-runner/src/guard.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-host-runner/src/guard.ts)、[`sandbox.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-host-runner/src/sandbox.ts)、[`inspect-registry.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-host-runner/src/inspect-registry.ts) | Host 求值、声明式 Service 访问、Fiber 所有权、无损 JSON、私有处理器与 Client Inspect 路由 |
| [`packages/extensions/cordis-client-runner/src/client/orchestrator.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-client-runner/src/client/orchestrator.ts)、[`runtime.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-client-runner/src/client/runtime.ts)、[`guard.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-client-runner/src/client/guard.ts) | 审批状态、Host→Client 固定顺序、本页加载、串行收敛、Slot/样式/主题保护、渲染错误归因与释放 |
| [`packages/extensions/cordis-client-runner/src/client/api-catalog.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-client-runner/src/client/api-catalog.ts)、[`slot-catalog.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-client-runner/src/client/slot-catalog.ts)、[`providers.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-client-runner/src/client/providers.ts) | Client Service、Event、Builtin、Slot、主题的静态目录与页面实时查询 |
| [`packages/extensions/ui-cordis/src/client/CordisPanel.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/ui-cordis/src/client/CordisPanel.tsx)、[`inventory.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/ui-cordis/src/client/inventory.ts)、[`CordisDefineRow.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/ui-cordis/src/client/CordisDefineRow.tsx)、[`CordisRunRow.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/ui-cordis/src/client/CordisRunRow.tsx) | 全局审批入口、跨 Session 分组、Host/本页双状态、版本选择、重试/回退、只读记录卡和最新业务视图所有权 |
| [Cordis Plugin 开发 Skill](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/config/agent-presets/cordis/skills/cordis-plugin-development/SKILL.md) | Agent 的平台选择、Inspect-first 工作流、Service/Slot/定时器/副作用规范、版本修复与 `@pluginId` 修改政策 |
| `packages/extensions/` 下全部源码、配置、样式、双语说明和单元/集成测试 | 语法拒绝、生命周期幂等、并发请求、首个有效响应、跨页差异、失败阶段、清单重连、卡片回放和渲染崩溃等行为证据 |
| [自指 Cordis 工具设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-08-self-referential-cordis-toolset.md)、[Host/Client 动态运行时设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/proposed/architecture/2026-08-08-cordis-web-dynamic-packages.md) | 自我检查与可撤销扩展的动机、双半架构、不可变版本、审批、运行反馈和非目标；现状以源码为准 |
