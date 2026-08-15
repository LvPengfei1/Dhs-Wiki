---
title: 外部 Hook 为何要翻译为类型化拦截决策
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/hooks/
  - ../../.agents/notes/implemented/feature/2026-06-30-interception-extension-points.md
  - ../../.agents/notes/implemented/feature/2026-06-30-hook-bridges.md
  - ../../.agents/notes/implemented/feature/2026-06-30-hook-protocol-lib.md
  - ../../.agents/notes/proposed/feature/2026-06-30-pre-tool-input-rewrite.md
  - ../../examples/acp-agent/tests/snapshots/hook-codex-promptsubmit-context/
  - ../../examples/acp-agent/tests/snapshots/hook-codex-posttool-context/
  - ../../examples/acp-agent/tests/snapshots/hook-cc-promptsubmit-context/
  - ../../examples/acp-agent/tests/snapshots/hook-cc-posttool-context/
  - ../../examples/acp-agent/tests/snapshots/hook-codex-pretool-block/
  - ../../examples/acp-agent/tests/snapshots/hook-cc-pretool-deny/
  - ../../examples/acp-agent/tests/snapshots/hook-codex-promptsubmit-block/
  - ../../examples/acp-agent/tests/snapshots/hook-cc-promptsubmit-block/
  - ../../examples/acp-agent/tests/snapshots/hook-codex-posttool-block/
  - ../../examples/acp-agent/tests/snapshots/hook-codex-invalid-matcher/
  - ../../examples/acp-agent/tests/snapshots/hook-cc-invalid-matcher/
  - ../../examples/acp-agent/tests/snapshots/hook-codex-stop-continue/
  - ../../examples/acp-agent/tests/snapshots/hook-cc-stop-continue/
  - ../../examples/acp-agent/tests/hooks.e2e.ts
---

# 外部 Hook 为何要翻译为类型化拦截决策

## 本页回答什么

许多团队已经为 Claude Code 或 Codex 编写了 Hook 脚本，用来检查用户输入、限制命令、补充项目上下文或阻止 Agent 过早结束。DeepSeek Harness 为什么不直接把这些外部协议接进 Agent Loop，而要先把它们翻译成类型化拦截决策？本页从业务政策复用、Agent 生命周期、模型上下文、工具治理、审计和故障收敛角度解释这套桥接机制。

## 业务位置

Hook 桥解决的是迁移成本，不是扩展能力上限。用户可以继续使用已有的 Claude Code `hooks.json` 或 Codex Hook 配置，而 Harness 把受支持的命令脚本映射到自己的 Session、Prompt、Tool 和 Stop 生命周期。这样，团队已有的合规检查、仓库规则和自动化提示不必重写，Agent 的核心执行纪律也不会被外部协议取代。

Harness 的原生扩展方式仍是普通 Cordis Plugin。原生 Plugin 直接订阅类型化事件，拥有明确的输入、返回值、Context 和生命周期释放；外部 Hook 只能通过 JSON 标准输入、Shell 进程、退出码和结构化标准输出表达一个兼容子集。因此，Bridge 是兼容适配器，而不是比原生 Plugin 更高权限的“超级 Hook”。

| 层次 | 业务职责 | 不拥有的权力 |
|---|---|---|
| 类型化拦截点 | 定义 Prompt、Tool、Stop 等阶段允许怎样影响 Agent | 不关心 Claude/Codex 的配置文件格式 |
| Hook Protocol | 统一匹配、命令执行、输出解码、决策合并和审计事件 | 不注册 Agent 行为，不构造方言 Payload |
| Claude Code Bridge | 翻译 Claude Code 的七个受支持事件及权限语义 | 不完整复刻 Claude Code，也不重写工具参数 |
| Codex Bridge | 翻译 Codex 的五个受支持事件及阻断语义 | 不提供 Claude 式 ask，也不注入 Codex 专属环境 |
| Cordis Plugin | 原生实现业务政策、上下文增强或观察逻辑 | 不自动产生 `hook/*` 外部协议审计记录 |

## 工作原理

### 1. Agent 生命周期先分权，Hook 只能在对应阶段表达对应意图

Harness 没有一个万能的“执行 Hook”入口，而是把影响力分配到不同阶段。Session 启动只能观察并尽力注入上下文；Prompt 提交可以接受或拒绝本步骤；工具执行前可以允许、拒绝或请求一次性批准；工具执行后可以阻断结果、追加反馈或附加上下文；自然停止点可以通过 steering 请求模型再走一步；最终通知只能观察，不能改变既成结果。

这种分权防止一个只需记录指标的脚本获得修改工具结果的能力，也防止监听顺序把最终政策变成偶然结果。工具身份和参数在进入执行政策前已经被复制、冻结并形成审计事实，终端 Guard 只能拒绝而不能强行放行，最后的结果观察者也不能回写结果。

```mermaid
flowchart LR
  S["Session 创建"] --> SS["SessionStart：尽力注入"]
  SS --> P["UserPromptSubmit：进入或拒绝步骤"]
  P --> M["模型请求"]
  M --> PRE["PreToolUse：允许、拒绝或询问"]
  PRE --> T["工具治理与执行"]
  T --> POST["PostToolUse：阻断、反馈或上下文"]
  POST --> STOP["Stop：自然停止或 steering 续步"]
  STOP -->|"续步"| M
  STOP -->|"结束"| E["关闭回合"]
```

### 2. 共享协议只抽取真正相同的部分

Claude Code 与 Codex Hook 都使用 matcher group、命令进程、JSON 输入、退出码和结构化输出，但事件字段、匹配规则、环境变量和决策能力并不相同。`hook-protocol` 因而只是一个纯库：它不注册 Plugin，也不监听 Agent；它只负责两种方言共同需要的匹配、执行、解码、合并和日志规范。

匹配配置在加载时整体校验。受支持事件中的无效正则会使整份配置不注册任何监听器，避免“前半配置生效、后半配置失败”的隐蔽局面；若库在运行时被直接调用，无效正则只是不匹配，不会把异常抛入 Agent Loop。Claude 的简单字母、数字、下划线与竖线模式按精确候选匹配，其余按正则；Codex 始终使用未锚定正则。

命令通过现有 Shell 能力执行，而不是 Bridge 私自创建子进程。它继承凭据清洗、工作目录、标准输入、显式环境、超时、取消和进程组终止；Hook 本身仍是真实命令，并没有因为经过 Bridge 就变成安全脚本。模型工具没有获得额外的 `stdin` 或 `env` 参数，这两个字段只供受信任的进程内 Plugin 使用。

### 3. 外部输出先归一化，再映射到本阶段能表达的决策

每个匹配 Hook 按配置顺序串行运行。退出码 `0` 才解析标准输出中的结构化结果；退出码 `2` 表示阻断，标准错误成为原因；其他退出码或执行器故障属于非阻断错误。多个结果按最严格政策合并：`deny` 高于 `ask`，`ask` 高于 `allow`；第一个 `continue:false` 之后停止请求保持有效；阻断原因拼接，上下文和系统消息保持原顺序。

串行执行会增加总耗时，但让同一回合内每个 `hook/invoked` 与 `hook/result` 相邻、顺序确定。因为最终权限按最严格等级折叠，顺序不改变允许/询问/拒绝的结论；代价是多个 Hook 的超时不能并行重叠。

归一化结果不会被原样塞进 Agent。Bridge 根据当前拦截点只采用该阶段有权表达的部分：Prompt 阻断变成步骤拒绝，PreToolUse 阻断变成工具拒绝，Claude 的 `ask` 进入统一 Approval 能力，PostToolUse 阻断变成错误结果与反馈，Stop 阻断变成带来源的 steering。协议字段多于 Harness 当前语义时，系统宁可记录警告，也不伪装成已经兑现。

### 4. 追加上下文必须继续下游政策，而不能暗中成为放行

Prompt 或 PostTool Hook 可能只想补充一段上下文。Bridge 不能因为自己有内容就直接返回“进入”，否则 Waterfall 会短路，后注册的沙箱、权限或业务政策将没有机会拒绝。正确做法是先调用下游 `next()`，再把 Hook 上下文合并进下游的接受结果；若下游拒绝，本批输入不会开启模型步骤。

进入模型的 Hook 文本都明确标记来源为对应 Bridge Plugin，而不是伪装成用户消息。PostToolUse 的附加上下文还要等待同批工具结果全部记录后再按 FIFO 追加，避免并行工具出现“调用 A、A 的上下文、调用 B 的结果”这类破坏调用/结果邻接的历史。

这也是 Hook 与系统提示词的关键区别：Hook 上下文是某次生命周期事件产生的带来源消息，会进入当前 Session 的模型历史；它不是静态系统人格，也不能不经记录地修改系统提示词。原生 Plugin 若要产生模型可见内容，同样必须走可重建的消息或 steering 通道。

### 5. 阻断、批准与续步是三种不同业务动作

Prompt 阻断表示本次输入不能开启模型步骤；Tool 阻断表示模型提出了动作，但动作没有执行；Claude `ask` 表示把决定交给统一 Approval Service，只有 `allowed-once` 才继续，没有批准通道、无人响应、取消或拒绝都会失败关闭；Stop 阻断则不是撤销已完成的步骤，而是在自然结束边界向同一回合追加 steering，让模型根据原因继续处理。

这些差异必须保留在类型中。把它们都压成一个布尔值，会让“需要用户批准”退化成“允许”，或让“结果不合格，请继续”被误解为“整个任务失败”。外部方言使用相似单词，并不代表它们在 Agent 生命周期中拥有相同效果。

在 Codex 和 Claude Code 的受控 ACP 场景中，首个 Stop 阻断发生在 `FIRST` 已经形成并流出之后。系统保留 `hook/invoked` 与 `hook/result`，把标准错误摘要作为带 Bridge 来源的下一步骤消息加入同一回合，随后才得到 `SECOND`；第二次 Stop 通过后回合结束。因此 Stop 的业务语义是“在自然结束边界要求继续处理”，不是回滚已交付的文本，也不是用户重新提交一个任务。ACP 客户端在该场景只收到两段 Agent 文本和最终结束，不能据公共流误判内部没有 Hook 审计或带来源的续行事实。

### 6. Claude Code 与 Codex 只共享核心，不假装协议相同

| 维度 | Claude Code Bridge | Codex Bridge |
|---|---|---|
| 支持事件 | SessionStart、UserPromptSubmit、PreToolUse、PostToolUse、Stop、SubagentStart、SubagentStop | SessionStart、UserPromptSubmit、PreToolUse、PostToolUse、Stop |
| Matcher | 简单模式为精确候选，其余为正则 | 始终为正则 |
| 标准输入 | Claude 字段，末尾换行 | snake_case 字段，不追加末尾换行 |
| 工作区环境 | 提供 `CLAUDE_PROJECT_DIR`，支持项目/插件路径替换 | 不注入对应环境，也不做配置期占位符替换 |
| 工具前权限 | 支持 deny、ask，ask 交给 Approval | block 映射为 deny，不支持 ask/allow 预授权 |
| 工具参数 | 发送协议所需输入，但不执行 `updatedInput` | 保留真实工具名，输入缩减为 `{ command }` |
| SessionStart 文本 | 结构化 `additionalContext` 才注入 | 干净退出的纯文本标准输出可作为上下文 |
| 子 Agent | 开始可尽力注入本地活跃子 Agent，结束只观察 | 当前不支持 |

Claude Bridge 的 `CLAUDE_PROJECT_DIR` 默认取当前 Session 工作区，而不是服务进程的启动目录，因此已有的项目相对脚本能在每个 Agent 的真实工作区运行。配置路径本身仍在进程启动时解析一次并应用于全部 Session；这不是完整的 Claude Code 分层配置发现。

Codex 工具 Payload 使用真实工具名作为 matcher 对象，但只把字符串 `command` 送入 `tool_input`；缺失或非字符串命令变成空字符串。这是当前兼容范围，不代表它能无损表达任意 Harness 工具 Schema。

### 7. Hook 审计记录行为，不把输出全文复制进日志

每次可归属到开放回合的命令 Hook 都追加一对 `hook/invoked` 与 `hook/result`。记录包含方言、生命周期点、匹配模式、命令、决策、耗时、退出码和有上限的标准错误摘要；默认摘要最多 500 个字符。事件只存在于 Session Log，不投影成普通用户界面事件，也不会自动成为模型消息。

`hook/result` 中的 `stop` 可能只表示外部脚本请求了 `continue:false`，不表示 Agent 已经硬停止。审计记录保存“脚本说了什么”，而实际业务效果由 Bridge 在对应拦截点映射；二者不能混为一谈。没有当前 Agent 的直接工具调用仍可被 Hook 拒绝，但没有 Session 可以写入这对日志。

### 8. 异步启动 Hook 采用尽力而为，释放必须达到静止

SessionStart 与 Claude SubagentStart 是通知点，不允许阻塞创建流程，所以 Bridge 以 detached 任务执行。成功产生的上下文会在准备好时注入，但可能错过第一个模型请求，短命子 Agent 也可能在 Hook 完成前结束。若业务要求“首个请求一定带上启动检查”，当前 Hook Bridge 不能提供这个保证，需要 awaited 的启动决策点。

Detached 不等于放任后台任务。Bridge 跟踪所有异步执行；Session、回合或 Plugin 释放时会传播取消，终止进程组，并等待正在退出的任务排空。开始与释放并发时，新任务不能在释放已经声明完成后重新出现，这让热卸载、测试和应用退出都能得到可验证的静止状态。

### 9. 配置错误被隔离，政策脚本错误默认不拖垮 Agent

Bridge 在加载时只读取一次配置。路径不存在、JSON 无法解析、Schema 不合法或可运行 matcher 无效时会记录诊断，并且不注册任何 Hook 监听器；应用本身仍可启动。Claude 只运行命令型 Handler，其他类型会被跳过并告警；Codex 还会跳过异步命令。

运行阶段中，退出码 `2` 是脚本明确表达的阻断，因此按政策处理；退出码 `1`、执行器拒绝、超时或输出无法形成有效结构化结果不会自动阻断 Agent。这个 fail-open 选择把“政策明确拒绝”和“兼容脚本自身坏了”分开，但也意味着不能把 Bridge 当作唯一安全边界。真正必须失败关闭的安全不变量应由原生 Guard、Sandbox 或权限能力持有。

## 为什么这样设计

### 兼容层不应该重写核心 Agent 语义

外部工具的事件名和 JSON 字段会演进，Harness 的 Session、Tool 和 Agent 不变量不能随每个方言漂移。先翻译到类型化决策，使 Agent Loop 只依赖自己的生命周期语义；新增或删除一种外部 Bridge 不需要在核心循环中增加条件分支。

### 一项政策只获得完成任务所需的最小权力

观察、增强、拒绝、询问、变换和续步是不同权限。拆开的拦截点让结果最终性、工具身份和审计顺序不依赖监听器的偶然排列，也让原生安全政策能够位于兼容 Hook 之后继续生效。

### 模型可见事实必须可追溯

附加上下文以 Plugin 来源消息进入日志，Stop 原因以 steering 进入下一步骤，Hook 调用与结果有单独审计记录。Bridge 不能悄悄改系统提示词，也不能让 UI 展示一组参数却执行另一组参数。这维持了 Session 重建、模型历史、人类展示和实际行动之间的一致性。

### 不完整兼容必须显式降级

一个被解析的字段不等于一个已经实现的业务效果。对 `updatedInput`、`systemMessage` 和 `continue:false`，系统分别告警或记录实际收到的请求，同时明确当前没有对应的完整执行语义。诚实的部分支持比静默接受后无效更容易运营和排错。

## 对系统提示词、Token 与 KV Cache 的影响

Hook 配置和脚本不会自动并入系统提示词，也不会因为 Bridge 已安装就持续占用模型上下文。只有 Hook 明确产生、Bridge 接受且通过下游政策的 additional context 或 steering 才成为模型可见消息；阻断原因可能进入规范化工具错误或续步消息。`hook/*` 审计事件本身不进入模型 Surface。

因此，Token 成本取决于 Hook 实际注入的文本以及由 Stop 强制产生的额外模型步骤。稳定的 Hook 运行代码不参与 LLM KV Cache；一段重复注入的上下文会像普通历史消息一样消耗上下文窗口，而无条件 Stop Hook 还可能不断触发新步骤并放大 Token 与延迟成本。

## 边界与失败方式

- 当前只支持外部协议的明确子集，Bridge README 中未列出的事件、Handler 类型和字段不会自动生效。
- `updatedInput` 已解析、记录并警告，但不会修改实际工具参数；要实现它，必须在执行身份创建前原子更新模型历史、`tool/call` 审计、UI 展示和执行值。
- `continue:false` 会在 `hook/result` 记为 `stop`，但当前没有“硬停止整个 Agent 运行”的拦截原语，所以不会真正终止运行。
- Stop Hook 没有连续阻断上限，Bridge 总把 `stop_hook_active` 报告为 `false`；无条件阻断会形成持续续步循环，脚本作者必须自行限次。
- SessionStart 和 SubagentStart 是 detached 的尽力而为通知，不能保证其上下文赶上首个请求。
- 配置在进程级只解析一次，没有按 Session 的项目本地发现、完整多层优先级、信任哈希或热重载。
- Claude SubagentStart 只能向同进程、仍活跃的子 Agent 注入；远程提供方没有本地注入目标，SubagentStop 只观察。
- Codex 的任意工具输入会被缩减到字符串 `command`，不适合依赖完整复杂参数的兼容 Hook。
- 命令 Hook 运行真实 Shell 程序，Bridge 复用进程治理但不提供恶意代码隔离；安全强制不能只依赖 Hook。
- 退出码非 `2` 的异常默认不阻断，适合兼容自动化，不适合作为唯一合规门禁。
- 一个无工具回合即使携带无效 matcher 也可能正常结束且没有 Hook 事件；这种“未触发”观察不能单独判定配置究竟被整体禁用、局部跳过还是会在真正匹配时失败，诊断必须回到配置加载与匹配生命周期。

## 与其他主题的关系

- [从消息到回合与步骤](从消息到回合与步骤.md)解释 Prompt 拒绝、工具续步和 Stop steering 位于同一回合的什么位置。
- [会话是事实账本](会话是事实账本.md)解释 `hook/*` 审计、Plugin 来源消息和模型 Surface 为什么是不同事实层。
- [工具是受治理的行动能力](../04-平台能力/工具是受治理的行动能力.md)解释 PreTool、Guard、Dispatch、PostTool 和最终观察怎样组成完整工具管线。
- [人机协作为何分成命令、询问与审批](人机协作为何分成命令询问与审批.md)解释 Claude `ask` 为什么必须交给统一批准能力，而不是由 Bridge 自行判定。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释 Hook 上下文为何是带来源的动态消息，而不是对系统提示词的隐式修改。
- [命令执行为何分成前台、后台与持久终端](../04-平台能力/命令执行为何分成前台后台与持久终端.md)解释 Hook 命令复用的 Shell 与 Subprocess 治理底座。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`packages/hooks/hook-protocol/src/types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hook-protocol/src/types.ts)、[`matcher.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hook-protocol/src/matcher.ts)、[`merge.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hook-protocol/src/merge.ts) | 方言中立结果、Matcher 差异、最严格权限合并、停止粘性和上下文顺序 |
| [`packages/hooks/hook-protocol/src/codec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hook-protocol/src/codec.ts)、[`runner.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hook-protocol/src/runner.ts) | 退出码、结构化输出、Shell 执行、标准输入、超时与非阻断基础设施错误 |
| [`packages/hooks/hook-protocol/src/events.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hook-protocol/src/events.ts)、[`detached.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hook-protocol/src/detached.ts)、[`invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hook-protocol/src/invariant.ts) | `hook/*` 持久审计、摘要规则、异步任务排空与运行时关系不变量 |
| [`packages/hooks/hooks-claude-code/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hooks-claude-code/src/index.ts)、[`config.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hooks-claude-code/src/config.ts) | Claude 七事件映射、项目环境、占位符、ask、子 Agent、上下文来源和降级警告 |
| [`packages/hooks/hooks-codex/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hooks-codex/src/index.ts)、[`config.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/hooks/hooks-codex/src/config.ts) | Codex 五事件映射、正则 Matcher、Payload、纯文本上下文、真实工具名和缩减输入 |
| [`packages/hooks/hook-protocol/tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/hooks/hook-protocol/tests)、[`packages/hooks/hooks-claude-code/tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/hooks/hooks-claude-code/tests)、[`packages/hooks/hooks-codex/tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/hooks/hooks-codex/tests) | 解析、合并、取消、释放、Waterfall 委派、日志邻接、真实 Shell、阻断与降级行为的逐文件验证 |
| [ACP Hook 上下文、工具阻断与 Stop 快照](https://github.com/deepseek-ai/deepseek-harness/tree/master/examples/acp-agent/tests/snapshots/hook-codex-promptsubmit-context)、[Codex 对照](https://github.com/deepseek-ai/deepseek-harness/tree/master/examples/acp-agent/tests/snapshots/hook-codex-stop-continue)及[Claude Code 对照](https://github.com/deepseek-ai/deepseek-harness/tree/master/examples/acp-agent/tests/snapshots/hook-cc-stop-continue) | PromptSubmit、PreToolUse 与 PostToolUse 的受控会话记录显示：提交前阻断可不形成回合，工具前阻断会保留行动意图与错误结果，工具后补充文本进入下一步骤；Stop 在已产出首段文本后将理由作为同回合下一步骤的带来源消息。ACP 公共流只投影最终答复。无效 matcher 的无工具情形不能说明其真实加载/触发策略；夹具命令、匹配器、退出码和文案不是生产政策。 |
| [ACP Hook 端到端验收](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/acp-agent/tests/hooks.e2e.ts) | 真实 ACP 子进程路径把 Hook 桥的会话事实与协议输出分开观察；测试依赖受控配置和环境，未运行时不能说明任一外部 Hook 当前可用。 |
| [拦截扩展点设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-06-30-interception-extension-points.md)、[Hook Bridge 设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-06-30-hook-bridges.md)、[协议库设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-06-30-hook-protocol-lib.md) | Bridge 与原生 Plugin 的定位、类型化生命周期权力、方言边界、审计和故障收敛原理 |
| [工具输入重写提案](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/proposed/feature/2026-06-30-pre-tool-input-rewrite.md) | `updatedInput` 为什么不能只修改执行对象，以及未来一致性事务必须同步的三个读取方 |
