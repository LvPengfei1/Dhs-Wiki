---
title: MCP为何把外部工具接入统一治理管线
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../examples/mcp-memory/
  - ../../packages/mcp/
  - ../../.agents/notes/implemented/feature/2026-07-07-mcp-client-plugin.md
  - ../../.agents/notes/implemented/feature/2026-08-06-mcp-client-auto-reconnect.md
  - ../../.agents/notes/implemented/feature/2026-07-31-third-party-memory-mcp-examples.md
---

# MCP 为何把外部工具接入统一治理管线

## 本页回答什么

本页解释 DeepSeek Harness 为什么把 MCP 定位为外部工具的通用接入桥，而不是为 GitHub、文件系统、数据库或记忆服务分别开发适配器；一个远端工具怎样获得稳定的本地身份、进入既有权限与日志管线，并在服务器更新或崩溃时保持诚实的可用状态；也说明外部 Schema、结果内容、凭据、子进程和模型上下文成本仍由谁负责。`packages/mcp/` 的实现、配置和全部测试已完成逐文件核验。

## MCP 与 ACP 是相反方向的协议边界

MCP Client 让 Harness 中的 Agent 使用外部服务器提供的工具；ACP Server 则让外部自动化客户端驱动 Harness 中的 Agent。前者把外部能力收进 Agent 的行动面，后者把 Agent 的最小自动化接口交给外部控制者。两者都使用标准协议减少专用集成，但不共享业务所有权，也不能互相替代。

MCP 桥本身不是一条新的能力接缝。它只依赖既有 `ToolRuntime`，把远端发现的工具登记成普通工具定义。调用前策略、审批、Agent 作用域、取消、超时外围、执行日志、结果校验、Code Mode 子调用和界面通用卡片仍由统一工具系统处理。这样接入一台 MCP 服务器不会同时产生第二套授权、审计或执行框架。

```mermaid
flowchart LR
  M["模型看到 mcp__服务器__工具"] --> T["统一 ToolRuntime"]
  T --> P["作用域、策略、审批与调度"]
  P --> B["MCP 桥：公共名映射为原始名"]
  B --> S["外部 MCP Server"]
  S --> R["MCP 结构化结果"]
  R --> N["标准结果、日志与模型呈现"]
```

## 为什么一个服务器就是一个插件实例

每个配置行只描述一台 MCP 服务器：一个本地 `serverName`、一种传输以及连接参数。要连接多台服务器，就加载同一插件的多个实例。这个结构让连接、发现结果、重连预算、子进程和清理责任都以服务器为单位，不需要在插件内部再发明动态服务器注册中心。

`stdio` 传输由 Harness 启动一个子进程，适合本地工具服务器；`streamable-http` 连接已有 HTTP 服务，适合独立部署。插件使用官方 MCP SDK，不自行实现 JSON-RPC。当前只桥接 Tools，不桥接 Resources 和 Prompts，因为 Harness 已有工具消费机制，却还没有决定资源应在何时进入上下文、提示模板应由谁选择。先接工具是在现有所有权上扩展，而不是提前创造含糊的注入语义。

`serverName` 来自本地配置，而不信任服务器自报名称。远端名称可能重复、升级后变化，也不能区分同一产品的生产与测试实例；若用它决定模型可见名称，服务器升级就可能悄悄破坏历史工具调用和权限规则。同一应用根内的重复 `serverName` 因而是加载错误，后到实例不能遮蔽先到实例。

## 工具名称为什么必须同时稳定、合法和可追溯

一个 MCP 工具有两个名称。`rawName` 是服务器声明并在 `tools/call` 上传回的原始名称；`publicName` 是模型、会话和策略看到的本地名称，形如 `mcp__github__create_issue`。执行器闭包直接保存原始名，从不从公共名反向解析，因此名称规范化不会改变线上调用目标。

固定的 `mcp__<serverName>__<rawName>` 结构同时解决三件事：不同服务器都可发布 `search` 而不冲突；原生工具与 MCP 工具不互相抢名；权限和遥测可以稳定表达 `mcp__*` 或 `mcp__github__*`。它多花少量 Token，却换来与加载顺序无关的身份、可复用的政策范围和不因无关服务器增删而变化的历史引用。

MCP 名称允许的字符和长度比模型函数名更宽。桥会把非法字符替换为下划线；只要发生替换或截断，就追加由 `(serverName, rawName)` 计算的 12 位哈希。哈希不是安全凭据，而是防止两个不同原始身份在有损规范化后坍缩成同一公共名。服务器自身若列出重复原始名，整次发现无效，而不是选择其中一个。

## 为什么启动必须等待完整发现

插件加载不是“连接请求已发出”就算可用。启动要完成连接、读取全部分页工具、构造整代定义并注册，随后才对组合报告成功。这样 Host 的就绪状态意味着初始工具集合已经确定，首个 Agent 请求不会碰到异步出现一半的工具目录。

部署可以选择启动失败是否致命。严格模式适合必需的业务系统：服务器连不上或初始 Schema 有错，Host 组合直接失败。宽松模式允许插件以暂时无工具的状态留在组合中并进入重连，适合可选增强能力。这个选择只改变部署可用性政策，不会把失败的远端能力伪装成成功工具。

工具刷新采用整代替换。第一阶段先获取所有分页并在内存中完成名称、Schema 和重复检查；任何失败都保留上一代。第二阶段才撤销旧注册并登记新一代。若此时发现外部工具占用了本服务器命名空间，已登记的新一代部分会回滚，该服务器最终暴露零个工具并明确报错。这里不能完美恢复已撤销的旧代，但能够保证不会留下由注册顺序决定的半新半旧集合。

`tools/list_changed`、初始发现和重连后的发现共享一条串行队列；陈旧连接代的通知会被忽略。这个约束防止快速连续通知或旧进程晚到事件交错撤销彼此的工具。

## 外部工具为什么仍要回到统一执行管线

桥把远端输入 Schema 和描述尽量原样交给工具系统，避免用 Harness 自有 DSL 重写第三方语义。调用时使用当前工具执行信号和配置的单次超时，模型取消会沿 MCP SDK 传给服务器；`isError` 结果进入正常工具错误路径，而不是被当作成功文本。

这不等于信任外部服务器已经满足 Harness 的全部约束。外部输入是原始 JSON Schema，主要验证责任仍在服务器；返回的 `structuredContent` 只有在声明了 Harness 支持的输出 Schema 子集时才被校验，遇到无法正确表达的词汇会降级为普通 JSON 值，而不是用错误规则制造虚假保证。要求 MCP task 执行语义的工具会被拒绝，因为当前桥没有承接任务生命周期。

规范结果保留完整 MCP `content[]` 和可选 `structuredContent`，供 Code Mode 或程序化消费使用；原生模型呈现只连接文本块，图像、音频、资源和未知块变成占位说明。由此要区分“执行结果被保存”与“当前模型界面完整理解所有模态”：非文本内容不会凭借 MCP 接入自动获得图像或资源消费能力。

Code Mode 也不会绕开治理。MCP 工具和原生工具一起生成 SDK，程序子调用仍进入同一 `ToolRuntime`。服务器工具质量则仍由服务器作者负责：含糊描述、过宽参数和巨大的返回结果都会直接影响模型选择、Token 消耗与安全风险，桥不替第三方补写业务语义。

## 崩溃恢复为什么保留“最后可知工具集”

stdio 服务器崩溃后，连接监督器为每次尝试创建全新的 Client 与 Transport，并按有界指数退避重连。恢复后重新发现工具并按整代规则切换。旧代对象和回调受当前代围栏约束，不能在新连接生效后重新发布过期结果。

短暂中断期间保留最后成功发现的工具名和 Schema，但调用会明确失败。立即撤销再恢复会让模型可见工具集合一次故障变化两次，破坏稳定请求前缀，却没有增加关于远端状态的有效信息；保留最后可知集合则承认“能力定义仍已知、连接当前不可用”。若重试预算耗尽，工具才被全部撤销，避免永久死服务器长期向模型承诺不可执行能力。关闭自动重连时则保留旧版手工重载行为：工具仍可见但持续失败，直到 HMR 或 Host 重启。

重试预算不能在每次短暂连接成功时清零，否则不断启动又崩溃的服务器可以形成无限重启风暴。只有连接稳定存活至少最长退避间隔，才视为真正恢复并重置预算。失败连接还必须在有界时间内证明 Transport 已关闭，stdio 场景下这意味着旧子进程已退出；若不能证明，监督器停止继续生成新代，以免重叠运行两台可能产生副作用的服务器。

插件释放会先封闭监督器、取消退避计时器、关闭当前连接，再等待正在进行的连接尝试与工具同步队列静止，最后撤销注册。它追求的是已拥有工作全部静止，而不只是发送一次 close。HTTP Transport 的断流和逐请求恢复主要由 SDK 自己处理，当前监督器不会把每个 HTTP 请求失败都解释成可重启服务器，这与可由 Harness 重生的 stdio 子进程有意不同。

## 凭据和进程边界为何仍需显式配置

stdio 子进程不会继承完整环境。桥使用共享的清理后父环境，移除名称看似包含 key、password、secret、token 的变量和 `DSH_*`，再合并该服务器明确配置的 `env`。这减少无关秘密被整包带给第三方进程的机会，但名称启发式不是机密证明，显式加入的环境变量就是用户授权服务器读取。

HTTP headers 同样是连接配置的一部分，可以由部署表达认证，却没有自动变成 Credentials 引用。配置文件是否保存明文、表达式怎样取得环境值、日志和进程同 UID 可见性，仍由部署、Settings/Credentials 边界和操作系统负责。MCP 桥不是秘密保险箱，也不把第三方服务变成可信代码；服务器获得的文件、网络和账户权限必须按其真实运行环境评估。

第三方记忆示例进一步说明这个责任分界。Harness 只启动或连接服务器、发现并治理工具；账户、模型、向量化、数据存储、迁移、许可证、费用和供应商健康都留给上游与用户。示例默认不启用，也不表示推荐或长期支持。任何业务领域都应优先通过相同通用桥接入，除非 Harness 确实要拥有该领域语义，而不是为了一个供应商增加永久产品分支。

## 对系统提示词、Token 与 KV Cache 的影响

MCP 桥不添加专门的系统提示词段，也不把连接状态写成自然语言指导。当前工具集合会像其他工具一样进入模型请求；名称、描述和 JSON Schema 都消耗输入 Token。接入的服务器越多、Schema 越大，模型每次请求的工具定义成本越高，工具间选择干扰也越明显。

同一工具代在重连后产生确定性的公共名和定义，因此稳定恢复可以维持相同请求前缀。服务器新增、删除或修改工具 Schema 时，请求头从第一个变化处改变，已有 KV Cache 前缀可能缩短；这是真实能力变化，不能为了缓存命中而隐藏。调用结果作为普通工具事件追加到 Session，桥不会回写过去历史。

## 为什么这样设计

### 标准化接入不等于接管第三方业务

通用桥消除每台服务器的协议胶水，但账户、数据、Schema 质量和业务语义仍属于上游。这样生态扩展不会线性扩大 Harness 的供应商承诺。

### 稳定身份比短名称更重要

服务器限定名和有损变化哈希会增加名称长度，却使会话、权限、遥测和恢复都围绕不变身份工作，也消除加载顺序对工具集合的影响。

### 工具发现必须以完整一代发布

模型需要的是一个可解释的能力集合。分页读取、验证和构造完成前不改变现状，能够避免远端错误把运行时留在任意半代。

### 可用性状态必须诚实而不过度抖动

短暂断连保留已知定义并让调用失败，最终耗尽才撤销；这区分“定义未知或永久失效”与“连接暂不可用”，同时保护模型前缀稳定和主机资源。

### 协议桥不能成为授权捷径

所有 MCP 调用重新进入统一工具管线，外部来源不会获得跳过 Agent 作用域、审批、取消、日志或结果协议的特殊通道。

## 边界与失败方式

- 当前只支持 MCP Tools；Resources、Prompts 和 MCP task 生命周期没有桥接。
- 初始连接与工具发现受 SDK 的固定初始化窗口约束，当前没有独立配置项；首次下载依赖的 `npx` 等命令可能因此超时，依赖安装应作为部署前置工作。
- HTTP 请求失败不触发 stdio 式进程重生；远端 HTTP 服务的监督和重启属于其部署方。
- 重连窗口内工具仍可见但调用失败；禁用重连后该状态持续到手工重载，预算耗尽后则撤销工具。
- 原生模型界面不能无损消费 MCP 图像、音频和资源块；程序化规范结果仍保留原内容。
- 不受支持的输出 Schema 词汇会降级为 JSON 值，不能据此声称完整验证第三方结果。
- 工具描述和输入 Schema 来自外部服务器，桥不保证其安全性、准确性、最小权限或 Token 效率。
- stdio 环境清理依赖变量名启发式；显式 `env`、HTTP headers、子进程权限和第三方数据政策仍由部署者负责。
- MCP 注册没有独立运行时不变量 companion；异步外部连接代与注册表关系没有公开权威快照，已登记工具的不变量由 `ToolRuntime` 所有。

## 与其他主题的关系

- [工具是受治理的行动能力](工具是受治理的行动能力.md)解释 MCP 工具进入后的作用域、策略、调度、取消、日志、Code Mode 与结果协议。
- [ACP 为何只承载自动化而不复刻交互界面](../02-Agent运行机制/ACP为何只承载自动化而不复刻交互界面.md)解释相反方向的外部控制者怎样驱动 Harness Agent。
- [凭据为何只以引用进入配置](凭据为何只以引用进入配置.md)解释真正的秘密引用、按请求解析和本地同 UID 暴露边界；MCP 当前的 `env` 与 headers 不自动获得这些性质。
- [模型调用是可路由的流协议](../05-模型与上下文/模型调用是可路由的流协议.md)解释工具定义怎样成为模型请求的一部分，以及请求头变化为何影响 Token 与缓存前缀。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`mcp-client/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/src/index.ts)及[加载测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/tests/apply.spec.ts) | 每服务器一实例、配置解析、命名空间预留、启动政策、生命周期和插件导出形式 |
| [`mcp-client/src/tools.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/src/tools.ts)及[工具测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/tests/mcp-client.spec.ts) | 公共名算法、原始名调用、分页发现、整代注册、Schema 与内容映射、取消和任务拒绝 |
| [`mcp-client/src/connection.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/src/connection.ts)及[重连测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/tests/reconnect.spec.ts) | 新鲜连接代、串行同步、陈旧围栏、稳定窗口、重试预算、关闭证明和静止释放 |
| [`mcp-client/src/transport.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/src/transport.ts) | stdio 清理环境、显式覆盖、HTTP URL 与 headers 传输边界 |
| [`mcp-client/src/invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/src/invariant.ts) | 外部异步关系为何没有可辩护的独立运行时 companion |
| [真实协议与进程测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/tests/mcp-client.e2e.ts) | fixture、官方服务器、stdio/HTTP、headers、崩溃恢复、卸载中断和真实传输往返 |
| [MCP 客户端设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-07-mcp-client-plugin.md) | 通用桥边界、Tools-only、稳定命名、官方 SDK、整代发布和统一治理的设计依据 |
| [自动重连设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-08-06-mcp-client-auto-reconnect.md) | 最后可知工具集、连接代隔离、有界退避、稳定窗口、耗尽撤销和释放静止的设计依据 |
| [第三方记忆 MCP 示例设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-31-third-party-memory-mcp-examples.md) | 通用互操作与供应商产品所有权分离、默认关闭、部署前置和数据责任边界 |
