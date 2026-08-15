---
title: Agent 预设为何把人格、工具与政策组合成每会话身份
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/preset/
  - ../../packages/client/ui-agent-preset/
  - ../../apps/cli/config/agent-presets/
  - ../../apps/web/tests/minimal-preset.snapshot.ts
  - ../../.agents/notes/implemented/architecture/2026-08-03-per-session-agent-presets.md
  - ../../.agents/notes/implemented/architecture/2026-08-08-per-preset-standing-mounts.md
  - ../../.agents/notes/implemented/architecture/2026-08-10-host-plane-ownership-after-presets.md
  - ../../.agents/notes/implemented/bug-fix/2026-08-10-child-agents-join-their-parent-preset.md
  - ../../apps/web/tests/agent-preset-authoring.e2e.ts
  - ../../apps/web/tests/agent-preset-selection.e2e.ts
---

# Agent 预设为何把人格、工具与政策组合成每会话身份

## 本页回答什么

为什么 DeepSeek Harness 不把“代码 Agent”“最小 Agent”或“预设人格”做成进程级开关，也不只替换一段系统提示词，而是让每个 Session 绑定一个 Agent Preset？本页从业务身份、作用域组合、提示词覆盖、版本稳定、子 Agent 继承、空白会话切换和用户创作安全等角度解释这套机制。

## 业务问题：同一个服务进程需要同时容纳不同 Agent

一个 Harness 进程可能同时服务普通编码、最小强化学习、运行时配置维护等不同工作。它们不仅说话风格不同，能使用的工具、技能目录、提示词段、压缩策略和委派入口也不同。若这些选择由启动配置全局决定，切换一种 Agent 就会改变所有 Session；为了并存，只能多开进程。

Agent Preset 把“这个 Agent 在模型眼中是谁、知道什么、能做什么”组合成每 Session 身份。预设目录以 `agent.cordis.yml` 描述能力行，可带展示元数据、技能和其他随目录移动的资源。它不是单独的提示词模板，也不负责选择模型提供方；模型与推理强度由 Agent 自己的模型路由接缝绑定，预设负责模型可见能力组合。

| 组合内容 | 业务含义 | 为什么属于预设 |
|---|---|---|
| 人格与提示词段 | Agent 的角色、行为原则和专用上下文 | 同一进程内不同 Session 可以拥有不同身份 |
| 工具与工具呈现 | Agent 可以看见并调用哪些行动能力 | 工具集合直接改变模型请求和历史语义 |
| Skill 目录 | Agent 可发现和按需加载哪些操作知识 | Skill 可见性应随 Agent 身份而变化 |
| 压缩、计划等模型侧策略 | 这个 Agent 如何管理上下文和执行状态 | 属于单个 Agent 的工作方式，不应成为进程唯一政策 |
| 模型注册表、Session 存储、设置、凭据、遥测等 | 多 Session 共享的宿主设施 | 留在 Host，不由预设复制或占有 |

## 工作原理

### 1. 预设先形成常驻组合，Agent 再加入该组合

预设不是为每个 Session 重复启动一套插件。系统第一次需要某个预设时，在进程内建立该预设的常驻挂载；具体 Agent 只把自己的作用域父级绑定到这份常驻组合。模型可见注册表随后沿 `Agent → Preset → Global` 作用域链读取，离 Agent 越近的同名贡献优先。

```mermaid
flowchart LR
  R["预设目录与 agent.cordis.yml"] --> D["发现、健康检查与解析"]
  D --> M["按预设版本建立常驻挂载"]
  M --> B["Agent 作用域绑定到常驻作用域"]
  G["Host 全局能力"] --> V["Agent 最终视图"]
  M --> V
  B --> V
  V --> P["系统提示词、工具 Schema、Skill 目录与策略"]
  B --> L["Session 记录实际预设"]
```

常驻挂载解决了三个业务一致性问题。第一，多个 Session 使用同一预设时共享插件实例，避免重复服务冲突和线性装配成本；有状态插件仍按 Session 或 Agent 键保存状态，因此共享实例不等于共享业务状态。第二，Session 未恢复时，历史展示、投影和 API 等冷读取者仍可按预设取得工具呈现和领域服务。第三，两个不同预设的同名服务仍处于不同私有 Realm，不会因常驻而串线。

### 2. Host Plane 与 Agent Plane 按“谁需要共享”划分

系统不按名称判断一项能力是否“看起来像 Agent 功能”，而按消费者和生命周期决定归属。工具定义、人格、Skill 和压缩后端只影响某类 Agent，放在 Agent Plane；Session、模型注册表、子 Agent 提供方、设置、凭据、投影表和跨 Session API 被宿主读取，留在 Host Plane。

预设行不得向根 Realm 发布进程全局服务。否则第二个 Session 或另一个预设可能与第一个实例冲突，甚至留下看似装配成功、实际缺能力的半成品。预设若确实需要服务，必须把提供方与消费者放进自己的私有 Realm；宿主根无法直接解析它，但系统可以沿具体 Agent 所属的常驻预设精确寻址。

挂载阶段会验证每一行确实激活，拒绝等待缺失服务的行、加载失败的行和泄漏到进程全局的服务。验证发生在 Agent 发布前，所以失败会回滚整个创建，而不是让一个没有工具或提示词的 Agent 进入系统。运行时不变量还会检查延迟异步发布的全局服务，弥补一次性启动检查看不到的泄漏。

### 3. Session 绑定的是创建时的具体组合，不是今天的默认值

默认预设由部署配置基线与用户 Settings 覆盖共同决定，并在创建新 Session 时读取。改变默认值只影响之后创建的 Session；已运行 Session 继续使用产生其历史的组合。原因是工具 Schema、提示词和 Skill 都是模型可见输入，若恢复时改用今天的默认值，旧工具调用可能没有对应工具，旧回答也会失去当时身份背景。

Session Header 记录创建时预设；空白会话发生切换时，再追加 `agent-preset/selected` 事件。解析实际预设必须读取最新事实而不是只读 Header。这样，恢复、冷历史呈现、Session 列表和实际 Agent 都能重建同一身份，符合“模型可见即日志可重建”的原则。

预设文件手工修改后，系统以文件修改时间与大小形成新一代常驻挂载。后来的 Session 使用新代，已经加入的 Session 继续使用旧代；即使文件随后被删除，旧 Session 仍可工作。这个选择优先保证历史一致性，代价是被替代的旧代目前只在整棵运行树释放时回收，频繁编辑会积累常驻资源。

### 4. 子 Agent 继承父 Agent 的精确版本，而不是重新按名称解析

子 Agent 默认继承父 Agent 的业务身份，再叠加自己的专用人格和工具过滤。系统把子 Agent 直接绑定到父 Agent 当前使用的常驻预设代，而不是再次按预设 id 读取文件。这样，父 Session 启动后即使预设已编辑或删除，子 Agent 仍与父级拥有相同工具和提示词基础。

子级不会把作用域父级设为父 Agent 本身，因为那会连父级的临时限制和 Agent 私有状态一并继承，也会让子级生命周期依赖父 Agent 是否仍存活。它只加入同一常驻预设，再在自己的作用域注册报告工具、结构化输出和过滤规则。最终能力是“父级预设能力减去子级过滤，再加子级自有回答通道”。

### 5. 只有空白 Session 可以重新组合

预设切换不是换皮肤，而是改变可调用工具和提示词。Session 一旦产生回合，切换会让已记录的工具调用与当前目录不一致，因此系统只允许尚无业务历史的空白 Session 切换。

重新组合先确保目标预设可用，再重连 Agent 的作用域父级；失败时保留原组合。提交点是耐久的预设选择事件，宿主把它转发给客户端，使命令目录、Skill 目录和 Session 标签只刷新这一条 Session。不能依靠全局工具注册变化来推断切换，因为目标常驻挂载可能早已存在，重连作用域不会产生新的注册事件。

### 6. 人格通过同名作用域覆盖，而不是修改全局提示词

Persona 插件向系统提示词注册表写入固定名称的 `deployment:persona` 段。宿主可以提供全局人格，预设在自己的作用域以同名段精确覆盖；空文本可以显式遮蔽全局人格。若人格标记为 `complete`，最终系统提示词只保留它，适合需要完全自包含指令的专用 Agent。

预设还可以只为当前 Agent 禁止运行时动态上下文，而不关闭上下文提供方本身。这样，专用基准或固定协议 Agent 能获得稳定提示词，其他 Session 仍可得到时间、目录和运行状态等动态事实。提示词变量在最终渲染时严格解析，缺失变量直接失败，避免把未展开占位符发给模型。

### 7. 发现、健康、深度验证是三种不同承诺

系统每次列举都会重新扫描配置根目录，较早的根优先；部署预设在前，Harness 主目录下的用户预设在后，所以用户目录不能用同名行遮蔽官方组合。目录名必须满足严格 id 规则，保证它可以安全成为路径片段。

一个 id 合法但配置缺失、不可读或 YAML 结构错误的目录不会消失，而会作为“加载失败”的名录项保留。它仍占用 id，并向管理界面提供原因和删除入口；新 Session 选择器会隐藏它。名录健康检查只能证明文件可解析、拥有具名行，不能证明包可解析、配置字段有效、服务依赖齐全或 Realm 正确。真正验证必须执行与启动 Session 相同的常驻挂载检查。

### 8. 用户创作采用“复制后用文件编辑”

系统不通过浏览器接受任意 `cordis.yml` 文本。用户预设从一个已有预设整目录复制，再使用本地文件工具编辑；复制会拒绝覆盖任何根中已有的 id、解引用符号链接、收紧文件权限、失败时回滚，并保留说明但移除来源名称和排序。官方预设不可删除或原地编辑，以免升级覆盖或破坏创建者自身所依赖的组合。

Web 端到端场景补充说明“复制完整目录”的产品意义：新预设保留原 `agent.cordis.yml` 的内容，只改写用户拥有的元数据；损坏或缺少组合的目录可诊断、不可选择或复制、但仍可删除以释放 id。创建入口可以把用户带到以 `cordis` 预设启动的新会话，却不把网页变成任意 YAML 编辑器。测试并未读取具体系统提示词，因此这里只能说预设会间接决定后续 Agent 的提示词和工具组合，不能说作者界面直接拼装提示词。

### 9. 预设用不同的“身份组合”满足不同任务面

随附预设说明，同一 Host 并非只切换一个名称。标准模式提供动态的编码人格、工作区指令、完整的受治理工具面和计划/压缩/委派等工作方式；Code（PTC）模式保留这些基础能力，却把模型侧多步行动收敛为 `run_code` 与生成的 SDK 编排，仍由已有工具注册表和治理机制执行。若 Code Runtime 缺失，组合应在装载期失败，而不是等第一次行动才暴露半成品。

极简模式反向说明“少”也必须是明确身份：它使用固定完整 persona，不加入运行时上下文和压缩，只暴露持久 Bash 与精确文本替换等极窄行动面。它不是把标准界面的按钮藏起来；提示词、上下文来源和模型可见工具都不同。文件系统提供者的精确安全语义仍由其实现和 Host 政策拥有，本页不把“极简”夸写为天然更安全。

创造（Cordis）模式在标准基础上增加运行时检查、临时挂载和预设创作能力，并附带按需加载的组合编辑 Skill。它明确属于高信任能力：模型生成的组合可能被其他会话装载，风险应按 Shell 级行动理解；用户只能先复制到自己的预设根后再改，不能编辑随发行物带来的预设。Skill 是可发现、可按需加载的操作规范，并非每轮自动追加的完整系统提示词。

| 身份 | 提示词与上下文取向 | 行动方式 | 关键边界 |
|---|---|---|---|
| 标准 | 动态编码 persona 与工作区指令 | 全功能工具面，仍消费 Host 的沙箱与审批 | 只向会话贡献能力，不接管跨会话注册表 |
| Code / PTC | 保留标准身份 | 由 `run_code`/SDK 编排多步行动 | 工具治理不因程序化入口而绕过 |
| 极简 | 固定完整 persona、无运行时上下文/压缩 | 持久 Bash 与精确文本替换 | 功能面收缩不等于已证明所有底层风险消失 |
| 创造 / Cordis | 标准身份加组合编辑指导 | 运行时检查、临时挂载、创作用户预设 | 高信任；只能修改用户拥有的副本 |

最小预设的已组装请求头进一步证明，环境中已注册的全局提示词段不会因为“存在”而自动进入每个 Agent：完整 persona 的声明使该预设的 system 文本与工具清单收敛为自己的最小身份。浏览器测试同时核对请求头工具 Schema 与实际可见工具，说明“模型看到的身份”必须以最终请求为准，而不能只看某处已注册的 prompt section。该证据来自 replay 场景，不外推为默认预设、实际模型质量或底层文件沙箱结论。

这是能力安全与编辑体验的共同选择。组合文件可以命名高权限插件，解析方言还允许可执行配置；一个简陋网页文本框既不是好编辑器，也会把任意能力装配暴露到远程请求。复制接口只接受受控预设 id，不接受任意目标路径；预设文件本身被视为输入，Loader 的持久化回写被禁用，避免 Session 释放时意外把共享配置改写或截空。

“system”与“user”信任标签主要用于界面说明，不构成安全沙箱。用户预设与可执行 Shell 一样有能力装载高权限插件；真正权限仍由部署、沙箱、审批和工具运行时治理。

## 浏览器为什么把默认、下一次选择与当前身份分成三种界面

浏览器不会用一个下拉框同时改写所有 Agent。通用设置中的默认预设只影响之后新建的会话；新会话页面的预设 chip 只为下一次会话暂存选择，等空白会话成为当前 Session 后才请求 Host 提交；会话标题旁的标签则只读展示该会话实际运行的预设。三者分别对应未来默认、创建期意图与已持久的会话事实。

当目标预设损坏时，浏览器仍将其显示为可诊断对象，方便定位、删除或修复，但不会允许它成为默认或继续作为可复制来源。内置预设可只读查看；自定义预设可以定位目录、复制或删除。创作操作仍然是复制完整目录后由文件工具维护，而不是让浏览器直接编辑任意 YAML。

空白会话阶段可以暂存并切换候选预设；一旦 Host 以该预设启动 Agent，既有或恢复会话只展示实际运行的标签，不能从当前默认值被改造成另一种人格。切换到最小预设时，命令目录会按该 Session 的组合重算，某些技能、压缩或计划入口可以消失；Host 层的 Goal 和客户端模型选择仍各自保留。这说明预设不是视觉皮肤，而是会话启动前选择的 Agent 组合。

界面只读取名录、暂存选择、请求 Host 和回显最终结果。它不会把点击选择器这一手势送入模型上下文；模型看到的始终是实际预设组装出的系统提示词段、工具 Schema、Skill 目录和政策。子 Agent 也不从今天的默认重新挑选预设，而是继承父 Agent 已挂载的精确预设代。

## 为什么这样设计

### 业务身份必须同时约束语言与行动

只替换人格文字会造成“说自己是最小 Agent，却仍拥有完整工具”的不一致；只隐藏工具又会让模型不知道自己的目标和工作规则。把人格、提示词、工具、Skill 和策略作为一个组合，可以让模型声明、可见能力与实际执行约束保持一致。

### 共享组合与独立状态可以同时成立

常驻预设复用插件实例和冷读取所需注册，而业务状态仍以 Session/Agent 为键。相比每 Session 重复装配，它减少冲突与资源；相比把所有能力放回全局，它仍允许同进程并存不同身份。

### 历史一致性高于热切换便利

预设决定模型请求的固定前缀，包括系统提示词和工具 Schema。一个 Agent 生命周期内保持同一代，有利于 KV Cache 稳定，也让 Session 日志可解释。默认变化只影响未来 Session、已运行 Session 禁止切换，都是为避免“现在的配置重写过去的含义”。

### 失败应发生在组合进入业务之前

目录列表的轻量检查服务于管理体验，真实挂载验证服务于运行正确性。把深度失败放在发布 Agent 之前，并对缺服务、全局泄漏和未知预设给出具体原因，比启动一个能力残缺的 Agent 更容易诊断，也避免模型在无工具状态下产生误导性输出。

## 系统提示词与 Token / KV Cache 影响

每个预设决定该 Agent 生命周期内稳定的系统提示词段、工具 Schema 顺序和 Skill 目录，因此不同预设形成不同的请求前缀，却不会相互使缓存失效。修改文件、改变默认值或切换空白 Session 会为未来请求选择另一前缀；系统不会回写已有历史，也不会假装两个组合可以共享同一模型身份。

Persona 的 `complete` 与运行时上下文开关会显著改变前缀，适合需要固定协议或基准可重复性的场景。一般人格只覆盖自己拥有的段，其余工具说明和动态事实仍由各能力所有者贡献，避免预设复制一份会随功能演进而过期的巨型提示词。

## 边界与当前代价

- 预设组合是进程内隔离，不是操作系统安全边界；用户预设可以命名高权限插件。
- 常驻挂载按文件代际累积，旧代目前不会在最后一个 Agent 离开时单独回收。
- Agent 本身缺少宿主级闲置淘汰时，长期运行进程仍可能保留已触达 Session 的对象图；预设只让这项既有生命周期成本更明显。
- 名录的 `broken` 只表示文件级健康，不等于深度装配验证成功。
- 空白 Session 切换需要各个派生目录订阅耐久提交事件；漏订阅会造成界面缓存落后于真实能力。
- 当前子 Agent 继承父级预设，不支持为每个子 Agent 单独选择另一预设；那会是新的“Agent 类型”能力。
- 默认预设是创建期决策，不是动态政策；若希望已有 Session 改变能力，必须新建 Session 或在仍为空白时切换。

## 与其他主题的关系

- [提示词组装与事实归属](提示词组装与归属.md)解释 Persona 为什么只拥有一个具名段，工具说明为何由工具插件自己维护。
- [Agent 是持续工作单元](../02-Agent运行机制/Agent是持续工作单元.md)解释预设最终绑定到哪一个作用域与生命周期。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释预设选择为何必须进入 Header 或追加事件。
- [为什么子 Agent 不是一次工具调用而是一套委派生命周期](../02-Agent运行机制/为什么子Agent不是一次工具调用而是一套委派生命周期.md)解释继承预设之后，子级如何再叠加人格、过滤和报告通道。
- [用户设置为何分成组合基线与可编辑覆盖](../04-平台能力/用户设置为何分成组合基线与可编辑覆盖.md)解释部署默认与个人默认怎样分层，而不重写运行中的 Agent。
- [工具是受治理的行动能力](../04-平台能力/工具是受治理的行动能力.md)解释预设决定可见工具后，执行仍如何经过权限、调度和持久记录。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`packages/preset/agent-presets/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-presets/src/index.ts)、[`preset.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-presets/src/preset.ts)、[`types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-presets/src/types.ts) | 预设服务、默认解析、Session 选择事件、作用域绑定与公开类型 |
| [`packages/preset/agent-presets/src/mount.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-presets/src/mount.ts)、[`invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-presets/src/invariant.ts) | 常驻代、Host/Agent Plane 隔离、失败回滚、全局服务泄漏、冷读取与未加入 Agent 检查 |
| [`packages/preset/agent-presets/src/discovery.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-presets/src/discovery.ts)、[`metadata.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-presets/src/metadata.ts)、[`authoring.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-presets/src/authoring.ts) | 多根发现、坏槽位保留、展示元数据、复制式创作、路径与权限约束 |
| [`packages/preset/agent-presets/src/session.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-presets/src/session.ts)及全部测试 | 创建时预设、最新选择事件、空白切换、版本保持、子级继承与缓存刷新语义 |
| [`packages/preset/persona/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/persona/src/index.ts)、[`invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/persona/src/invariant.ts)及测试 | 同名人格覆盖、完整提示词、空人格遮蔽、运行时上下文开关和严格变量渲染 |
| [`ui-agent-preset/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-agent-preset/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-agent-preset/tests) | 默认、下一空白会话和当前会话三种浏览器选择语义，损坏预设的诊断呈现，以及复制/定位/删除的用户入口 |
| [随附 Agent Preset 配置](https://github.com/deepseek-ai/deepseek-harness/tree/master/apps/cli/config/agent-presets) | 标准、Code/PTC、极简与创造模式的实际人格、工具、隔离 realm、提示词段与高信任创作取舍 |
| [`apps/web/tests/agent-preset-authoring.e2e.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/web/tests/agent-preset-authoring.e2e.ts)及[选择场景](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/web/tests/agent-preset-selection.e2e.ts) | 复制式创作、损坏预设诊断、空白阶段选择与启动后会话身份固定的端到端证据 |
| [每 Session 预设设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-03-per-session-agent-presets.md)、[常驻挂载设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-08-per-preset-standing-mounts.md)、[Preset 后 Host Plane 归属](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-10-host-plane-ownership-after-presets.md) | 业务动机、两平面分工、作用域链、代际策略、冷读取与生命周期取舍 |
| [子 Agent 继承预设设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-08-10-child-agents-join-their-parent-preset.md)、[复制式创作设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/simplification/2026-08-08-copy-only-preset-authoring.md) | 精确代继承、子级过滤、耐久身份和创作安全边界 |
