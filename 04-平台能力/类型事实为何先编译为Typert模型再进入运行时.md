---
title: 类型事实为何先编译为 Typert 模型再进入运行时
page_type: architecture
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/typert/
  - ../../.agents/notes/implemented/architecture/2026-07-27-compiler-independent-typert-model.md
  - ../../.agents/notes/implemented/architecture/2026-08-02-typert-remote-method-calls.md
  - ../../.agents/notes/implemented/process/2026-07-28-per-subsystem-cordis-surface-regions.md
  - ../../.agents/notes/implemented/architecture/2026-08-09-cordis-event-walk-backstop.md
---

# 类型事实为何先编译为 Typert 模型再进入运行时

## 本页回答什么

本页解释 DeepSeek Harness 为什么不从 TypeScript AST 直接生成一份最终 Schema，而先建立编译器无关的 Typert 业务类型模型，再分别生成运行反射、Zod 校验、Remote 严格契约和 Cordis 目录；也解释 Host/Client face、公开导出、原子注册、Loader 发现和失败关闭怎样共同防止类型事实在构建期与运行期之间失真。`packages/typert/` 的协议、生成器、注册表、加载器、配置、测试与生成样本已完成逐文件核验。

## 直接从 AST 生成最终产物为何不够

一个只围绕 Zod 的生成器只能回答“这段语法能不能变成 Schema”，却不能稳定表达包、公开导出、Service、Event、引用对象、数据根、泛型、继承、跨运行面引用和源文档之间的关系。若每个下游都自己读 AST，Remote、文档、静态检查和运行反射就会各自发明一份“业务表面”。

Typert 因此先把编译器对象降解为自有的 `WorkspaceModel`、`FaceModel` 和 `TypeGraph`。AST、Symbol 与 TypeChecker 只是提取工具，提取结束后不进入模型；下游生成器只消费 Typert 模型，不再依赖 TypeScript 编译器生命周期。

```mermaid
flowchart LR
  S["TypeScript 业务声明<br/>公开导出、Context/Events、@typert、Remote"] --> A["独立 Host/Client 分析"]
  A --> M["FaceModel + TypeGraph<br/>编译器无关事实"]
  M --> R["运行反射 + Zod + TYPERT"]
  M --> C["Remote 严格契约"]
  M --> D["Cordis 静态目录与文档区域"]
  R --> G["ctx.typert 当前运行时注册表"]
```

## 为何 Host 与 Client 必须是独立 face

Host 和浏览器 Client 是两个独立 TypeScript 程序，各自拥有 Cordis `Context` 与 `Events` 的声明合并。把两者塞进同一 `ts.Program` 会把本应隔离的运行面污染成一张假的全局类型表；完全复制 Host 类型给 Client 又会制造第二正本。

Typert 使用独立的 Host/Client Program，由项目直接引用判定编译 face，由包子路径判定运行 face。普通声明 `dsh.client` 的单项目包可以同时为 Host 和 Client 贡献模型；只有显式拆分的 Host/Client tsconfig 项目才被限定在各自 face。

跨 face 关系必须来自源码中的显式包导入或重导出，并且目标必须在 `package.json#exports` 中公开。相对路径跨包、私有子路径、无法表达的 namespace 重导出都失败；NPM 依赖和 `@types` 全局声明只保留为 external 引用，不复制其内部声明。

## 什么才算 Typert 的业务表面

Typert 不扫描所有源码并生成庞大类型数据库，而从具体公开导出可达的源文件中发现明确业务根：

- Cordis `Context` 中由包提供、可公开解析为 class/interface 的 Service，以及显式 `@typert service <key>` 的实现。
- Cordis `Events` 中的方法或函数属性声明，保留签名、`@mode`、JSDoc 与源位置。
- `@typert object` 标记的按引用传递对象，只暴露公开实例成员。
- `@typert schema`、`@typert type` 或简写 `@typert` 选中的数据校验根。
- `@Remote` / `@RemoteScope` 与 `TypertRemoteService` / `bindTypertRemote` 绑定共同声明的远程方法。

可选 Context 键不被误写为 Service，因为它通常是启动器预装的环境值，并没有可通过 `inject` 引入的提供插件。Service 和对象也只保留公开实例成员；构造器、静态、私有和受保护成员不是消费方的业务面。

## 中间模型为何保留作者写法而不先求值

TypeGraph 保留作者写下的泛型参数和应用、继承边、条件类型、映射类型、递归引用、模板字面量、类型查询、导入属性、方差、抽象修饰符、断言与原始 JSDoc。这些结构不只是编译语法，它们表达业务类型的约束来源与可扩展方式。

若先把 TypeChecker 的求值结果展开，`Flags<T>` 与一组偶然的可选布尔属性、`Present<T>` 与当前一次实例化的联合就无法区分。Typert 因此保留求值前结构，同时为 Remote 运行 codec 另建一份经 TypeChecker 求值的具体树：消费者声明保留业务别名，边界 Schema 验证实际 JSON 结构。

## Remote 严格契约怎样从业务方法生成

协议包中的装饰器只在模块私有 `WeakMap` 中记录方法名、导出别名与 direct/Context 模式，不往构造器、原型或参数上注入伪反射。这份弱声明可供源码启动的 SRC 通路发现方法，却不能替代严格参数和结果契约。

构建期分析要求 Remote 必须是公开、非静态、非抽象、有具体实现的非泛型实例方法；参数必须是标识符，不允许解构、rest 或默认值。末位 `signal: AbortSignal` 被识别为运输注入的协作取消，不进入 JSON `args`。

按对象传递的 Host 类必须有 `TypertLookupMap` 声明，并被投影为稳定 wire id；`TypertContextMap` 为作用域 Context 提供 wire id。一个 direct 方法只有一个 lookup，且存在同键 Context、两者 wire 类型一致时，才生成可从调用 Context 自动补齐身份的 scoped 投影。

所有 Remote JSON 边界都经过具体类型检查。未约束 `any`/`unknown`、`bigint`、`symbol`、非顶层 `undefined`/`void`、类实例、可调用或可构造值、符号键、未解析泛型和无名递归结构都在构建期失败。它不把安全性未知的边界降级成 `unknown`。

## 为何“能建模”不等于“能生成 Zod”

TypeGraph 的覆盖面故意比 Zod 生成面更广：文档反射需要保留条件类型、映射类型、函数签名和外部引用，但这些结构未必有稳定的运行时 Schema。SchemaEmitter 因此对关键字、字面量、联合、交叉、数组、元组、数据对象和部分标准类型显式支持，对条件、映射、索引访问、模板字面量、函数、构造器、外部和跨 face 引用等明确拒绝。

每个生成的 Schema 根会带上可达声明闭包，递归声明用惰性引用，泛型声明用 Schema 参数显式实例化，可选、只读和索引签名都有对应投影。仅含 `unique symbol` 品牌的幽灵约束会被擦除，因为它是编译期标记，不是 JSON 数据字段。

## 产物为何由业务包显式选择发布

一个包只有在 `package.json#exports` 声明 `./typert`、`./client/typert` 或 `./remote` 时才发布对应产物。Host 反射必须是 `lib/typert.host.{js,d.ts}`，Client 反射必须是 `lib/typert.client.{js,d.ts}`，Host-for-Client Remote 必须从 `lib/typert.remote-client.*` 发布；`files` 白名单也必须同步包含对应文件。

生成器不代替包所有者修改导出，而是在发布意图与实际路径不一致时失败。有 Remote 导出却没有 Remote 方法，或已删除 Remote 但残留旧产物，都不会被静默接受。

Host 构建的 workspace 预通道以 `tsconfig.host.json` 为唯一程序种子，一次生成 Host 本地反射和供 Client 导入的 Remote 契约；后续 Client 构建只消费已生成契约，不再启动第二次 Typert 分析。这是为了让 Host 业务声明始终是 Remote 客户端类型的正本。

## 运行时注册表为何不解析 TypeScript

`ctx.typert` 是当前 Cordis Context 的生命周期容器，不是编译器。一个 contribution 同时携带包-face 反射、Schema 与 Host invocation；注册前先验证包-face、Schema 键、Remote endpoint、invocation id、wire 字段、lookup/scope 和 codec，任一冲突使整批不提交。成功后才以同一 Cordis effect 发布，释放时精确撤回该所有者的全部记录。

本地严格 invocation 记住 endpoint 曾经存在过的历史，即使当前撤回也不清除；Gateway 因此能区分“从未有严格定义，可尝试 SRC”与“严格定义已撤回，必须不可用”，避免在热变化中悄然降级。

lookup 和 Host Context 的业务提供者拥有稳定 wire 声明与默认解析，宿主组合可以用独立生命周期配置异步身份政策。配置可以早于提供者挂载；配置卸载后恢复业务默认解析，不会改写提供者所有的声明。

## Loader 为何同时自动发现与显式列包

Typert Loader 以配置树 `baseUrl` 为解析锚点，启动时扫描已有 Loader 条目，之后跟随 `internal/plugin` 挂载与卸载。每个包若公开 `./typert`，Loader 导入其 Host 产物，在文件边界对 `TYPERT` manifest 的包归属、face、Schema、反射成员和严格 invocation 逐字段验证，随后交给注册表。

嵌套在另一 Loader 条目后的插件不保留可解析 npm specifier，因此由 `packages` 配置显式补充；显式列入的包不可解析或没有 `./typert` 时必须失败，普通 Loader 条目没有产物则正常跳过。

已解析路径、“无产物”否定结论和导入的 manifest 都按进程缓存，所以新增导出需要重启。启动扫描中的已挂载坏产物聚合为激活失败；稳态中晚到的单包失败只记录自身，不毒化无关包。导入在条目或 Loader 卸载后才完成时会被丢弃，不发布失去所有者的反射。

## Cordis 静态目录与运行反射为何不是同一条路

`ctx.typert` 反映当前运行时实际挂载的 contribution，会随插件卸载变化。`cordis_inspect` 需要的 Service/Event/Type 目录则是构建时从同一 FaceModel 生成并提交的静态产物，不在每次运行时查询 `ctx.typert`。这样模型可见的 Cordis 目录不会因当前加载顺序或某个反射包暂时卸载而抖动。

Cordis 投影还执行业务文档完整性：Event 必须有可验证的 `@mode`，waterfall 与末位 `next` 必须一致，公开参数、非 void 返回和引用类型必须有文档归属。生成的 Service/Event 区域被嵌入所属子系统页，并用独立源码走查作反向后援：一个 Typert 可达性漏洞不能让新 Context 键或 Event 无声消失。

## 对 Agent、提示词、Token 与 KV Cache 的影响

Typert 协议、生成器、Loader 和注册表本身不注册工具、不追加系统提示词、不写 Session 事件，因此对模型请求和 KV Cache 没有直接影响。Remote Gateway 把严格描述符用在 API 边界，`cordis_inspect` 把静态目录显式投影给模型；只有这些消费方真正将信息放入请求时，才由消费方拥有 Token 与前缀变化。

## 已知边界

- 包导出模式不进入贡献发现，需要具体公开子路径。
- 跨 face namespace 重导出暂不受支持，因为现有类型目标不能无损表示整个模块命名空间。
- TypeGraph 能表达的类型多于 Zod 能生成的类型；泛型 Schema 导出、条件/映射 Schema 根和部分计算结构会失败。
- Loader 当前只自动发现 Host face，Client 等价发现需要独立组合所有者。
- Schema 键不包含 face，假定 Host 与 Client 运行在独立 Context；将两面同名 Schema 注册进同一 Context 会被当成重复。
- 运行反射记录不合并 Host 与 Client 类型图，也不会解析 TypeScript 引用。
- SRC 模式只能表达简单参数列表，不支持重载、解构、默认参数或 rest 签名。

## 与其他主题的关系

- [远程 API 为何分开业务契约、身份策略与传输](远程API为何分开业务契约身份策略与传输.md)解释 Gateway 如何消费 Typert 严格描述符、lookup、Context 与生成的 Client 契约。
- [应用启动为何是配置树的事务而不是入口脚本](应用启动为何是配置树的事务而不是入口脚本.md)解释 Loader 条目、配置树锚点与 Fiber 生命周期从何而来。
- [运行时不变量为何由业务所有者定义](运行时不变量为何由业务所有者定义.md)解释 Typert 为何在注册操作边界检查冲突，却不伪造第二数据源作运行 companion 断言。
- [工具是受治理的行动能力](工具是受治理的行动能力.md)解释 Typert 反射不等于工具注册，真正模型可调用行动仍由 ToolRuntime 所有。

## 源码证据

| 来源 | 支持范围 |
|---|---|
| [`protocol/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/protocol/src/index.ts) 及 [`types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/protocol/src/types.ts) | Remote 私有标记、Service 绑定、lookup/Context 声明合并、调用描述符、取消与事件形状 |
| [`generator/src/analyzer.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/src/analyzer.ts) | face 注册发现、公开导出边界、类型图提取、Remote 严格分析、JSON 校验性、写回模式和跨 face 链接 |
| [`generator/src/model.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/src/model.ts) 及 [`renderer.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/src/renderer.ts) | 编译器无关中间模型、所有类型判别式、渲染与可达声明闭包 |
| [`generator/src/emitter.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/src/emitter.ts) | Zod、TYPERT、Remote JavaScript/声明/源映射产物，泛型实例化与不支持类型失败 |
| [`generator/src/workspace.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/src/workspace.ts) 及 [`tsdown-plugin.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/src/tsdown-plugin.ts) | workspace 发现、显式发布路径、Host 预生成、装饰器降解与残留 Remote 产物清理 |
| [`generator/src/cordis-catalog.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/src/cordis-catalog.ts) | Service/Event 投影、JSDoc/类型链接完整性、静态模型 API 和子系统页区域生成 |
| [`registry/src/service.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/registry/src/service.ts) | package-face、Schema、local/remote invocation、lookup、Host/Client Context 的原子注册、当前视图与精确撤回 |
| [`loader/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/loader/src/index.ts) | Loader 条目发现、显式 packages、manifest 文件边界验证、启动/稳态失败策略与晚到导入丢弃 |
| [类型模型端到端测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/tests/type-model.spec.ts) | 全判别式覆盖、跨 face/跨包、声明合并、批处理、写回、导出形式、可编译重渲染和运行产物 |
| [Remote 模型测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/tests/remote-model.spec.ts) | 严格 direct/Context/scope、可选性、递归 JSON、别名、源映射、消费端类型检查和负路径矩阵 |
| [Schema 生成器测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/generator/tests/schema-emitter.spec.ts) | 支持与拒绝类型的穷举矩阵、真实 Zod 成功/失败解析、递归、泛型、品牌擦除和索引签名 |
| [Registry 测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/registry/tests/typert.spec.ts) 与 [Loader 测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/typert/loader/tests/loader.spec.ts) | 原子冲突、Fiber 卸载、异步政策、观察者隔离、动态导入、启动聚合与稳态隔离 |
| [编译器无关 Typert 设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-27-compiler-independent-typert-model.md) | 中间模型、独立 face、显式公开边界、失败关闭生成与静态/运行投影分离的设计理由 |
| [Typert Remote 方法设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-02-typert-remote-method-calls.md) | 业务方法契约、Host-for-Client 生成、lookup/Context 身份、Gateway 边界和严格/SRC 路径 |
