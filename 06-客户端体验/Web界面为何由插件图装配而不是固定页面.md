---
title: Web 界面为何由插件图装配而不是固定页面
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/client/modules/
  - ../../packages/client/web/
  - ../../packages/client/ui-slots/
  - ../../scripts/client-bundle-purity.spec.ts
  - ../../scripts/client-tsconfig.spec.ts
  - ../../scripts/verify-client-domain-graph.ts
  - ../../packages/client/web-react/
  - ../../packages/client/hmr/
  - ../../packages/host/frontend-static/
  - ../../packages/host/webserver/
  - ../../tsconfig.base.client.json
  - ../../tsconfig.client.json
  - ../../tsdown.config.ts
  - ../../vitest.web.config.ts
  - ../../scripts/dev-web.ts
  - ../../scripts/gen-client-catalog.ts
  - ../../.agents/notes/implemented/architecture/2026-07-19-gui-web-client-architecture.md
  - ../../.agents/notes/implemented/architecture/2026-07-22-slot-type-chain-implementation.md
  - ../../.agents/notes/implemented/architecture/2026-08-05-slot-declaration-injection.md
---

# Web 界面为何由插件图装配而不是固定页面

## 本页回答什么

为什么浏览器壳不直接导入所有功能并写死一个组件树？插件包怎样从 Host 上的产品组合进入浏览器、何时真正执行、如何获得界面位置和业务数据？为什么启动必须等所有条目激活后一次切换到完整界面，单个插件崩溃又为什么只应影响自己的位置？开发期热替换怎样在不重启整个 Agent 对象层的前提下更换界面插件？

## 业务结论

DeepSeek Harness 的 Web 界面不是一份固定前端，而是 Host 选定的插件图在浏览器中的投影。Host 决定本产品包含哪些客户端条目，模块系统负责让代码到达，Cordis Loader 负责插件生命周期与依赖等待，Slot 系统负责谁能占据和继续声明哪些界面位置，React 绑定层只把可观察事实接到组件，业务组件则只接收数据与回调。

这种分层让产品形态、业务能力和界面贡献可以独立演进，同时把失败限制在明确阶段：代码没到、插件没激活、界面组合错误、单个条目渲染崩溃和开发期替换失败不会被混成一个“白屏”。代价是启动与注册规则更严格，也明确放弃启动期间的部分可用界面。

浏览器编译面默认只拥有 DOM/JSX 等客户端类型，Host 类型聚合与客户端聚合分开；构建器也只处理声明浏览器面的包，开发工具据同一声明 watch 重建。模型可通过插槽目录了解可贡献的位置、占用者与替换风险，但该目录是静态说明，不是当前界面已挂载或模型已有操作权限的证明。

```mermaid
flowchart TD
  H["Host Loader 中的产品插件图"] --> G["__DSH_BOOT__：条目、脚本、修订、依赖提示"]
  G --> M["浏览器模块表：到达与按需物化"]
  M --> L["Cordis Loader：Fiber、服务依赖、装卸"]
  L --> S["Slot Registry：声明、授权、贡献、Store 作用域"]
  S --> R["React 绑定：可观察源 → Hook"]
  R --> U["完整 Web 界面"]
  L -->|"未全部 ACTIVE"| F["保留加载页并列出失败"]
```

## 为什么产品组合必须从 Host 推给浏览器

浏览器不应自己猜哪些功能启用。Node 侧遍历当前 Loader 的有效条目，只把声明了 Web 客户端面的包加入启动图；每行包含包名、客户端脚本地址、内容修订、依赖提示和是否需要第一阶段预取。禁用或卸载条目会从图中移除，新增条目会进入同一增量对账路径。

这张图来自实际启用的 Host 组合，而不是前端维护的静态清单，因此一次性 Headless、Web App、企业定制或未来产品可以共享壳层但加载不同能力。`inject` 字段用于预检展示和热替换关系说明，不决定激活顺序；真正的顺序仍由 Cordis 服务依赖和 Fiber 激活代拥有。

### 静态前端为什么仍由 Host 交付

浏览器壳的构建文件由 Host 的静态前端 provider 从指定 `distIndex` 交付。命名业务路由优先；未命中的 `GET`/`HEAD` 才进入单页应用回退，首页还会经过 Host 的首页注入点，因此直达前端路由与启动所需的组合事实可以使用同一个部署入口。目录外路径和不允许的方法在这层被拒绝，构建文件变更后的下一次请求会重新读取磁盘。

这项静态交付只回答“浏览器能否拿到壳层、资产和经注入的首页”，不回答插件能否激活、某用户是否能访问、模型具有什么工具或系统提示词。它也不是浏览器 HMR 协议：重新读取文件只证明下一次 HTTP 请求可见变化，真正插件替换仍要经过后文的启动图和 Fiber 生命周期。

静态前端并不自己拥有 HTTP 服务器。通用 `WebServer` 只提供精确路由、最长前缀路由、WebSocket upgrade、一个 fallback 席位和按顺序的首页变换点；API、实时连接和前端 dist 由各自的组合插件占据这些位置。命名路由先于 fallback，只有 fallback 所有者显式应用首页变换时首页注入才生效。这样 WebServer 不需要理解 Agent、会话或静态文件政策，也不会因某条业务路由失败而变成产品总控层。

路由、upgrade 和 fallback 都是 Host 生命周期资源：同一路径重复注册应在组合时失败，单个 HTTP 请求或 socket 的异常只终止该请求，插件卸载则必须注销入口并关闭活跃连接。服务器可显式绑定回环或全接口，但它本身不提供 TLS、认证、CORS、Origin 检查或 Agent 授权；这些是部署/组合层另行拥有的政策，不能由“页面可访问”倒推出已经安全暴露。

每个图行同时保留已构建浏览器包的绝对路径和短内容哈希。页面通过 `/plugins/<id>/client.js?rev=<hash>` 获取脚本，Source Map 使用相邻路径；响应禁止缓存。声明了客户端面却缺少构建产物时，启动错误会把相关包和路径归成一组并给出同一构建动作，其他文件系统故障保持独立原因，避免把权限错误误报成“没编译”。

启动图在 HTML 的 `<head>` 第一个脚本中写入，JSON 中的 `<` 被转义，防止插件控制的字符串逃出脚本元素。若图缺失或字段类型错误，浏览器在任何插件运行前失败出声，因为没有可信清单时不存在安全的部分启动。

## 为什么“代码到达”和“插件执行”要分两步

客户端包使用延迟 CJS 工厂表。下载并执行一个脚本只调用 `window.__ModuleLoader__.load({id, factory})` 登记工厂，模块正文和 CSS 副作用仍封闭在工厂中；第一次 `import` 或同步 `require` 才执行工厂、记录导出与依赖边并缓存结果。

这样，第一阶段可以并行预取基础设施脚本而不提前运行插件。依赖包即使只完成登记，另一个工厂的同步 `require` 也能递归物化它，不需要依赖外部脚本顺序。若形成循环则直接失败：这种工厂模型不提供 CommonJS 的半成品导出，宁可拒绝也不让插件在部分初始化对象上运行。

解析顺序固定为平台共享模块、已物化记录、壳层静态模块、已登记工厂、启动图中的可下载脚本，最后才是无法解析错误。包名和 `<包名>/client` 指向同一客户端导出。一个工厂若引用既不是平台词、静态模块，也不是已登记插件的值导入，会失败出声；这是构建期“插件之间不直接值导入”规则在运行时的最后防线。

平台表只放 React、React DOM、Cordis、Slot/React 绑定和少数真正共享的 UI 基础包。所有插件看到同一实例，避免多个 React 或多个 Cordis 运行时；平台词清单同时生成打包 external 与 Vite alias，减少三处配置漂移。

客户端源码还把 `contract/` 留作共享层，禁止业务域直接穿透导入兄弟域，只有顶层 `apply.ts` 或 `index.ts(x)` 承担跨域装配。浏览器 bundle 的跨包导入和 CSS Module 声明也有单独的静态检查。这些规则让插件图保持可组装、可追踪；它们不证明运行时数据隔离、真实浏览器持久化或当前 UI 已成功激活。

## 两阶段启动为何先显示独立加载页

Web Kernel 必须在 Cordis 和任何业务插件之前存在，所以它只静态持有模块系统、React 根、加载页和少数平台共享模块。加载页的状态信号也是手写的最小可观察源，不依赖 Runtime 插件；否则恰好在 Runtime 加载失败时，错误界面本身也无法渲染。

第一阶段解析启动图、建立模块表、显示加载页，并并行预取 `immediately` 条目。第二阶段安装 Cordis Loader，把模块表注入其内部导入接口，然后创建模块系统自身、所有产品插件和壳层装配条目。创建条目之前必须等待第一阶段预取完成，因为插件物化可能同步 `require` 基础设施，Fiber 的服务依赖等待无法弥补“工厂尚未登记”。

预取失败不会立即中止整批；正式导入会再次尝试，并把错误归到具体条目。所有条目创建后，Kernel 等 Loader 静止，再逐项检查根 Fiber 是否 `ACTIVE`。没有 Fiber 说明导入失败，`FAILED` 说明应用失败，`PENDING` 会列出仍缺少的服务。只有全部通过才把 `settled` 从 false 切到 true，加载页在一次渲染中替换为完整应用。

这个全有或全无门禁刻意不展示半成品产品。某个设置插件或会话基础服务缺失时，局部页面可能看似可用，却无法保证动作、导航和依赖一致；启动页保留真实 Fiber 状态和汇总错误，比随机缺按钮更容易诊断。代价是非关键插件也能阻止首屏，渐进式可用需要另行设计依赖等级和降级语义。

## 为什么完整页面只从一个 root 插槽开始

Runtime 在构造时只预声明一个 `root` 插槽，壳层安装 React Renderer 后只调用一次 `renderSlot('root', {})`。布局插件占据 root，并在同一次注册中声明侧栏、对话区、设置区等子插槽；下一级插件再用相同方式贡献组件或继续声明自己的子位置。审计整棵页面结构因此只需沿注册表的父子关系，而不是搜集任意 Portal、Context 或动态组件注入。

`children` 同时代表三件事：子插槽存在、当前条目拥有渲染它的权力、运行时知道它是单一、列表、按键还是选择链，以及它属于根、可选会话还是严格会话作用域。第二个声明者、未声明位置的贡献、错误种类参数和同一 Store 跨作用域都会在加载时失败；渲染热路径不再重复检查正常调用。

注册有四种位置语义：`single` 只有一个单元格，`list` 按条目 ID和顺序显示多行，`keyed` 由父级给出业务键选择一个单元格，`chain` 则让多个贡献者用纯 selector 自我提名，第一个非空结果接管。Chain 适合审批、命令或引用建议这类未来插件可零改父组件接管的场景；拒绝必须发生在纯 selector 中，不能先挂载组件再返回 null。

单一、列表和按键位置支持显式优先级阴影：最低优先级的存活条目呈现，崩溃或更高层退出后可落到下一生还者；相同单元格与相同优先级仍视为配置冲突。Chain 按优先级与注册顺序评估，不做阴影。可选 overlay 模式让原回退内容保持挂载但隐藏，接管结束后草稿和 DOM 状态仍在。

## 为什么组件属性必须由四个来源合成

业务组件不能访问 Cordis `ctx`、React Context 或裸可观察源。其属性在注册点由四个来源自动合成：父级在渲染位置给出的 owner 数据；本条目声明的子插槽渲染权；Store 定义产生的选择 Hook 和动作；inject 工厂返回的业务数据与回调。若条目声明本地化命名空间，还会得到类型化 `t`。

严格会话位置额外得到 `sessionId`、`useSession`、`useProjection` 和各业务提供方贡献的标准 Hook；所有条目都得到 `useSessions` 与 `useWorkspaces`。这些 Hook 不由业务插件创建，而由 React 绑定层把 Runtime 提供的 `getSnapshot/subscribe` 源统一绑定。组件只看最终选择值，源对象和快照引用在事实不变时必须稳定。

这种约束使业务代码像普通纯组件：读取通过框架 Hook，写入只经过声明动作或 inject 回调。父级已知事实走 owner props，组件私有事实走本地 state，需要跨条目共享或跨重挂载保留的界面状态才进入 Store。Session 日志、连接和业务对象不能塞进 Store，因为它们已有对象层正本。

## Store 和 inject 为什么跟随条目与会话生命周期

Store 工厂定义初始状态、可选持久化键和完整动作集合。组件只得到 `useStore` 与去掉 draft 参数后的动作，不得到通用 `set` 或 `update`，所以能修改什么在注册点可审计。独占工厂按“条目 × 作用域”创建实例；同一插件在 apply 内共享的句柄可供多个条目复用，但一个句柄不能横跨根与会话作用域。

会话 Store 按 Session ID分实例，切走再切回可以恢复；Session 作用域真正死亡时释放实例并清理对应持久化值。根 Store 则随贡献条目存活。模块级 Store 句柄被禁止，因为它会跨插件热替换与测试用例成为隐形单例。

inject 工厂在条目组件内部、错误边界之下执行。它只能通过自己插件 apply 闭包里的 `ctx` 访问已声明服务，并按位置得到 Session ID与 Store actions；返回值应是普通数据和回调。少量注册方私有实时事实可以放进保留的 `hooks` 隔间，由框架转成 `use<Name>`；组件仍看不到裸源。

插槽本身也能提供公共注入 Hook，例如对话节点按自身位置读取 Turn 数据。函数型公共 Hook 工厂在每次稳定渲染位置上绑定 owner 标准能力和不透明 `hookContext`；缺少必需上下文属于装配错误，不能退化成 undefined。

## 会话位置为什么有 strict 与 maybe 两种

严格 Session 插槽没有当前会话时不挂载，Session ID切换会用新 key 重建子树，防止组件本地状态泄漏到另一个会话。当前选择的 provide 名册即使 ID不变，只要提供方变化也会重新发布，使已挂载条目得到新的 Hook 与属性集合。

`session-maybe` 用于应用外框、输入区等“没有会话时也应存在”的表面。一个在空白状态出生的实例可以收养第一个 Session 而不重挂载，使用户尚未提交的 DOM 与本地状态跨过“空白壳 → 首会话”瞬间；之后切到不同 Session 或回到无会话都会开启新实例，避免跨 Session 污染。这不是永久保持身份，持久状态仍应放入按会话源或 Store。

## 单个插件崩溃为什么不应导致整个页面白屏

每个呈现条目都有独立错误边界，组件渲染、inject 和标准能力合成失败会显示该插槽的错误锚点并报告给 Registry。对 single/keyed/list，崩溃条目放弃当前单元格，若存在更高优先级生还者则自动接管；全部候选都失败时保留错误面，不把它伪装成自然空白。Chain selector 在边界创建前运行，若抛错则记录并视为拒绝，让后续候选或回退继续工作。

缺少 Host Provider、严格会话源或本地化面等 `SlotAssemblyError` 不被条目边界吞掉，因为这是框架接线失败，不是某个业务插件的可降级错误。条目替换时，错误边界按注册对象身份重建，旧条目的失败状态不会把新条目继续遮黑。

每个插槽渲染点始终有 `data-slot` 且使用 `display: contents`，即使当前是回退、错误或未声明状态，动态样式和诊断仍有稳定锚点。条目卸载后，旧闭包保存的 `renderSlot` 会先检查授权条目仍在 Registry；已失效调用抛出 stale authorization，而不是让旧插件继续扩展新页面。

## 开发期热替换为何更换 Fiber 而不重启整页

Host 的 HMR 插件轮询启动图中每个浏览器包的文件元数据，变化后重新哈希；只有内容修订真的改变才广播 `rebuilt`。轮询用于兼容无法可靠提供文件通知的网络挂载，并在登记监视后立即复核一次，避免构造窗口内写入成为错误基线。文件暂时消失会保持 dirty，重新出现后即使时间和大小相同也重新哈希。

浏览器通过独立开发 SSE 通道串行处理重建。顺序是先让模块表丢弃旧工厂与记录，再预取新脚本；这一步发生时旧 Fiber 仍在服务，因为脚本只登记工厂，没有模块副作用。新工厂到达后，先从 Loader Registry 删除旧运行时记录，再等待旧 Fiber 的插槽、订阅和其他 effect 完全释放，移除该插件拥有的样式，最后由原 Entry `refresh()` 物化新工厂并创建新 Fiber。

Registry 删除必须早于 Fiber dispose，否则 Loader 会把自我释放解释为条目被禁用；`entry.fiber` 也必须清空，否则 refresh 会误判仍已加载。依赖方无需 HMR 自己遍历图：Cordis 把服务提供方 Fiber UID纳入激活代，提供方换代会自然带动依赖 Fiber 重建。

替换失败不自动回滚旧版本。若新脚本预取失败，旧 Fiber 尚未拆除，仍可暂时工作并等待下个重建帧；一旦进入替换后新导入或 apply 失败，条目保持无 Fiber 或 FAILED，错误进入真实状态面。组件本地 React state 会丢失，但 Runtime 的连接、Session 对象和 Host 正本若未被替换仍继续存活，这是开发期可预测性优先于 React Refresh 魔法保状态的选择。

## 对 Agent、系统提示词、Token 与 KV Cache 的影响

模块到达、插件激活、插槽装配、React 订阅和 HMR 都发生在浏览器或 Host 的界面基础设施中，不向模型添加消息、工具、系统提示词或参数，没有直接 Token 和 KV Cache 影响。

插件图决定哪些客户端表面可见，却不单独决定 Agent 拥有哪些能力。真正的工具、系统提示词和模型侧政策由 Host 的 Bundle、Preset 与 Agent 作用域组合；一个 UI 插件缺失可能让用户无法操作某项已有能力，但不能据此推导模型没有该能力。反过来，仅有一张前端卡片也不能创造 Host 端不存在的业务服务。

## 边界与失败方式

- 启动采用完整激活门禁，没有“关键插件成功便先进入主界面”的降级等级；任一条目未 ACTIVE 都留在加载页。
- 延迟 CJS 支持登记后递归物化，但不支持 require 循环的部分导出；循环直接失败。
- 平台模块是壳层冻结共享集合，新增平台词需要同时更新种子、打包 external 与浏览器别名投影。
- Slot 的类型与生命周期能约束组合，不是安全沙箱；已加载插件仍在同一浏览器进程执行。
- 条目错误隔离保护相邻界面，不能把缺失 Host 服务等装配错误伪装成局部故障。
- HMR 是开发机制，事件可在自身重载窗口丢失，也没有失败自动回滚；生产正确性不能依赖它。
- Source Map 和客户端包由 Host 直接提供，适合本地/受信部署；远程暴露仍受 Web Host 的信任与认证边界限制。

## 与其他主题的关系

- [产品形态为何由 Bundle 组合而不是启动器硬编码](../04-平台能力/产品形态为何由Bundle组合而不是启动器硬编码.md)解释 Host 产品图从哪里产生，以及浏览器图为何只是其中一个平面。
- [应用启动为何是配置树的事务而不是入口脚本](../04-平台能力/应用启动为何是配置树的事务而不是入口脚本.md)解释 Node 侧 Loader、整树激活与失败释放。
- [浏览器为何从 Host 事实重建会话对象](浏览器为何从Host事实重建会话对象.md)解释组件最终订阅的业务对象为何独立于 React 与插件装卸。
- [浏览器连接为何采用 HTTP 上行与 WebSocket 双下行](../04-平台能力/浏览器连接为何采用HTTP上行与WebSocket双下行.md)解释界面使用的 RPC 和实时事实怎样到达。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`modules/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/modules/src/index.ts)、[`client/manifest.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/modules/src/client/manifest.ts) | Host 增量插件扫描、启动图、客户端包路径/修订、HTML 注入、路由、严格 Wire 解析和模块/插件双视图 |
| [`modules/src/client/system.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/modules/src/client/system.ts) | 延迟工厂登记、按需物化、平台/静态/图行解析顺序、递归 require、循环拒绝、样式归属和失效重载 |
| [`web/src/boot.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/web/src/boot.tsx)、[`AppRoot.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/web/src/AppRoot.tsx) | 两阶段启动、基础设施预取门槛、Fiber 状态投影、全 ACTIVE 审计、加载/错误页和一次性完整界面切换 |
| [`web/src/app-shell.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/web/src/app-shell.ts)、[`app.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/web/src/app.tsx) | React Renderer 安装、唯一 root 渲染、会话标题投影和装配服务生命周期 |
| [`ui-slots/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-slots/src/index.ts)、[`renderer.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-slots/src/renderer.ts)、[`store.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-slots/src/store.ts) | 单一注册 API、四类插槽、声明/授权、优先级阴影、四份属性、Store/Locale/作用域契约、递归释放和检查快照 |
| [`web-react/src/scoped-slots.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/web-react/src/scoped-slots.tsx)、[`session-provider.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/web-react/src/session-provider.tsx)、[`bind.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/web-react/src/bind.ts) | 唯一可观察源到 Hook 的绑定、strict/maybe 会话身份、inject 缓存、公共 Hook、错误隔离、接管/回退和 stale authorization |
| [`hmr/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/hmr/src/index.ts)、[`hmr/src/client/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/hmr/src/client/index.ts) | 文件轮询与修订广播、SSE、失效/预取/Registry-first/Fiber 排空/样式重置/刷新顺序及无回滚政策 |
| [`host/frontend-static/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/frontend-static/src/index.ts)及[测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/frontend-static/tests/frontend-static.spec.ts) | Host 静态资产、SPA 回退、首页注入、路径/方法限制、构建文件再次读取与兜底位释放；不证明浏览器 HMR、访问控制或模型能力 |
| [`host/webserver/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/host/webserver/src)及[测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/host/webserver/tests) | 通用 HTTP/upgrade 路由、唯一 fallback 席位、首页变换调用、端口/路由冲突、局部请求失败和卸载关闭的 Host 生命周期 |
| 各包 [`tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client) | 启动门禁、模块到达/物化/循环、真实 SlotCore 渲染、类型负例、订阅引用、作用域重挂载、条目崩溃、授权失效和 HMR 监视竞态的验证 |
| [Web 客户端架构记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-19-gui-web-client-architecture.md) | Host/Client 分层、React 外对象层、插件加载链与完整应用装配的依据 |
| [Slot 系统标准](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-07-22-slot-type-chain-implementation.md) | root、单一 register、四份属性、Chain、Store 席位、inject 与 Renderer 所有权的决定 |
| [插槽声明注入记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-05-slot-declaration-injection.md) | 声明方与贡献方独立装卸、声明代和显式等待的生命周期依据 |
