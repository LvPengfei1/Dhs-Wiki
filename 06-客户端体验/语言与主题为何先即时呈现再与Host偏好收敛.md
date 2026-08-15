---
title: 语言与主题为何先即时呈现再与 Host 偏好收敛
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/client/locale/
  - ../../packages/client/ui-theme/
  - ../../.agents/notes/implemented/bug-fix/2026-08-06-host-backed-web-preferences.md
  - ../../.agents/notes/implemented/bug-fix/2026-07-28-themed-scrollbars-and-reserved-gutter.md
---

# 语言与主题为何先即时呈现再与 Host 偏好收敛

## 本页回答什么

为什么语言和主题不能只存在浏览器本地状态，也不能等 Host 设置读取完成后才显示？用户点击后为什么必须立即看到结果，同时还要处理持久化失败、多个快速手势、系统配色变化和插件热替换？主题为什么需要在完整客户端插件树启动之前先执行一小段引导逻辑？这些界面偏好是否会影响 Agent、系统提示词或模型上下文？

## 业务结论

DeepSeek Harness 把语言与主题设计成“立即可用的浏览器状态”和“Host 持久偏好”共同驱动的界面能力。浏览器先根据自身环境给出可用初值，用户手势先在本页立即生效，Host 设置随后异步读取或写入；版本号与串行提交保证迟到结果不能覆盖更新选择，最新写入失败时再重新采用耐久事实。

语言负责选择字典，主题负责把偏好解析为当前调色板。两者都通过插件注册自己的设置行和生命周期，不把状态藏进组件；主题额外在 HTML 启动阶段注入同步引导，使加载页和完整应用使用同一亮暗方向，避免等待插件激活造成首屏闪烁。

```mermaid
flowchart LR
  B["浏览器环境：语言 / 系统配色"] --> P["立即可用的临时选择"]
  H["Host 持久设置"] -->|"异步读取"| R["Locale / Theme Runtime"]
  P --> R
  U["用户选择"] -->|"先本页发布"| R
  U -->|"按手势顺序写入"| H
  R --> S["设置行、字典、调色板与设计 Token"]
  H --> T["首屏主题引导"]
  T --> L["加载页"]
```

## 为什么不能等 Host 设置读取完成再启动界面

设置读取可能跨进程、受磁盘或远端连接影响。若语言和主题把首次读取当成插件激活前置条件，一个低风险的外观偏好就会阻塞整个 Web 产品；读取失败甚至可能让用户看不到可修复问题的界面。因此两个客户端插件都会先激活服务、注册字典和设置项，再在后台读取所属设置命名空间。

没有耐久值时，语言从浏览器首选语言的主标签推断中文或英文，无法判断则使用中文；主题的偏好是 `system`，再由 `prefers-color-scheme` 解析为浅色或深色。这个临时值不是新的长期正本，只是让当前页面立即可读。Host 结果到达后，运行时采用已发布的命名空间而不把它原样写回，避免初始化形成无意义回环。

订阅必须在首次读取之前建立，否则用户刚打开页面便修改设置时，迟到的初始结果可能覆盖新手势。共享设置作用域还把写入按用户动作顺序串行化，并给本地发布和异步结算分配修订号；旧写入成功或失败都不能回滚更新状态。只有最新动作失败，运行时才重新读取 Host 值收敛，同时保留可诊断失败而不是假装已经持久化。

远程浏览器通过回环受信设置接口访问 Host，因此同一 Host 进程中的选择是进程级偏好，不是由任意远端页面各自建立隐藏正本。页面卸载或插件热替换时，订阅、媒体查询监听和未完成生命周期会随 Cordis effect 释放。

## 语言为什么由运行时拥有字典而不是组件直接判断

`LocaleRuntime` 只承认中文与英文两个已交付语言，并把“当前语言”“可用语言”“字典注册”和“文本查找”集中成一个不可变快照。业务插件按命名空间注册两套完整字典；同一命名空间和语言重复注册会立即失败，卸载时字典随注册 effect 一起移除。类型约束要求一个插件交付的键在两种语言中对齐，避免设置项只翻译一半。

查找顺序是当前命名空间的当前语言、当前命名空间中文、公共命名空间当前语言、公共命名空间中文，最后返回原始键。这个顺序既允许业务词汇覆盖公共文案，也保证插件漏掉某个键时仍有稳定退路；返回原始键使遗漏可见，不把文案错误伪装为空白。

绑定命名空间得到的翻译函数不冻结语言，它在每次调用时读取当前选择。运行时每次发布都递增 revision，Slot 渲染器用语言 revision 构造新的 `t` 包装，使记忆化组件也会在切换语言后重绘。只有真正的活动语言切换才广播 `locale/change`；单纯登记一个新字典只更新快照，避免把插件装卸放大成全局语言切换风暴。

设置页中的语言行由语言插件自己贡献到通用设置插槽，排序为最靠前的一组。组件只订阅版本化 Store 镜像并调用运行时动作，选择状态以运行时发布为准，而不是以点击后的临时视觉回声为准。这样，设置页面、业务页面和热替换后的新组件看到同一语言事实。

## 主题为什么区分“偏好”和“当前调色板”

浅色、深色和跟随系统是用户偏好；真正用于渲染的活动主题则必须是具体定义。选择 `system` 时，`ThemeRuntime` 根据媒体查询解析成内置浅色或深色，并且只在仍跟随系统时响应操作系统变化。用户已明确选择浅色或深色后，系统切换不会制造无关发布。

运行时不直接操作 DOM。它发布包含偏好、已解析主题定义、可选主题和 revision 的不可变快照，布局呈现者负责把活动主题投影到页面。把状态决策与 DOM 写入分开后，同一主题逻辑可被设置页、测试和其他呈现者复用，也避免多个插件竞争 `body` 属性。

第三方插件可以在当前进程登记新的具体主题，但不能登记保留的 `system` 标识。重复 ID 会失败；若活动的第三方主题被卸载，当前运行时回到 `system`，但不会擅自覆盖 Host 中最后一个内置耐久偏好。这是在“当前页面必须恢复可用”和“插件临时出现不应破坏用户长期选择”之间的取舍。

设置页的外观行展示三个内置选择，排序在语言之后。点击先调用 `setTheme`，界面是否选中仍跟随 Store 镜像的 preference，而不是跟随已解析的活动调色板：在深色系统上，`system` 与 `dark` 可能看起来一样，但业务含义不同，设置界面必须保留这种区别。

## 为什么主题需要早于插件树的同步引导

完整 `ThemeRuntime` 要等模块下载、Cordis Loader 建图和插件激活后才能接管页面，但加载页在此之前已经可见。若浏览器先按默认浅色绘制，再采用耐久深色，用户会看到明显闪烁；若等待运行时，加载页又失去独立于业务插件的故障展示能力。

Host 因此在返回 HTML 时读取当前耐久主题偏好，把一段最小同步脚本放到 `body` 开始处。脚本只解析 `light`、`dark` 或 `system`，立即设置页面 `color-scheme` 和深色标记；缺少设置服务时按 `system` 处理，浏览器不支持媒体查询时退回浅色。它不创建第二主题服务，只为“插件尚未启动”这段时间提供与耐久选择一致的首帧。

客户端运行时激活后成为后续选择、系统变化和插件主题的权威决策者，布局呈现者据其快照更新 DOM。这样形成清楚的时间分工：Host 引导负责首帧，Theme Runtime 负责页面生命周期，CSS Token 负责具体视觉值。

## 设计 Token 为什么分为静态尺度、语义别名和动态覆盖

主题样式先定义静态颜色尺度，再分别在浅色和深色块中把背景、文字、边框、渐变、阴影、代码高亮和滚动条等语义名称映射到尺度。业务组件只消费 `--dsw-*` 语义 Token，不直接判断亮暗或硬编码色值，因此同一个组件能在两种调色板和未来主题间保持含义一致。

插件还可以按来源登记成层的动态 Token 覆盖。后登记层对单个 Token 获胜；同一来源重新登记会整体替换并移动到最新层，旧 disposer 不能删除新层。每个覆盖值必须同时给出浅色与深色值，并在运行时验证，因为动态、模型生成或跨包输入可能绕过同进程 TypeScript 类型。错误信息明确教授正确结构，而不是接受裸字符串后在另一种调色板中悄悄失效。

检查接口把内置描述、第三方登记项和仅由覆盖引入的 Token 排序导出为 JSON 安全副本，用于开发诊断，而不是让检查者取得内部可变对象。动态覆盖改变界面视觉，但不创造业务状态、Agent 能力或模型指令。

## 滚动条为什么需要跨引擎的双路径与表面重绑定

滚动条是主题完整性的一部分：深色内容区若仍出现亮色轨道，会暴露浏览器默认样式并造成视觉割裂。基础样式在 `body` 定义滚动条 Token 和 8 像素布局宽度，通过一对可重绑定中间变量选择普通表面的拇指色与悬停色；浮层、菜单等较高表面把这对变量重绑定到更高层级或透明，而不复制整套选择器。

Firefox 使用标准 `scrollbar-color` 路径，Chromium 与 Safari 使用 WebKit 伪元素路径。标准属性被放在“不支持 WebKit 滚动条选择器”的条件内，WebKit 规则保持在条件外，因为在部分 Chromium/Safari 中同时声明标准属性会关闭伪元素效果。`body` 与后代分别声明属性，使后代局部重绑定的变量在自身作用域求值；依赖继承会让高层表面继续拿到错误颜色。

样式验证不仅检查 Token 被定义，还检查浅深两套集合对称、引用均有来源、宽度变量与伪元素规则一致，以及所有发生滚动的高层表面都完成重绑定。这类机械检查守住的是跨浏览器视觉契约，不是截图恰好相似。

## 对 Agent、系统提示词、Token 与 KV Cache 的影响

语言、主题、设置行、字典、媒体查询和 CSS Token 都属于 Host/浏览器界面平面，不追加 Session 事件，不进入模型消息，不注册 Agent 工具，也不改变模型参数，因此对系统提示词、输入 Token 和 KV Cache 没有直接影响。

界面语言只决定用户看到的文案，不自动翻译用户消息、系统提示词、工具描述或模型回答；主题也只决定呈现。若未来要让模型语言偏好影响回答，那必须由 Agent 或提示词所有者显式建立可回放事实，不能从浏览器 `navigator.language` 或 CSS 状态暗中推导。

## 边界与失败方式

- 首次 Host 设置读取是后台收敛，不阻塞客户端插件激活；短暂显示环境推断值属于设计取舍。
- 设置写入对本页立即生效，但只有 Host 确认后才耐久；最新写入失败会重新采用 Host 值。
- 语言当前只交付中文和英文，浏览器语言检测不会凭空创建其他语言。
- 注册字典时能保证键集合完整，但在插槽渲染路径之外提前捕获的成品文案可能保持登记时语言，直到所有者重新登记。
- 第三方主题和动态 Token 只在当前进程存活；移除活动第三方主题会回到系统主题。
- Host 首屏脚本只解决亮暗首帧，不加载第三方主题或动态覆盖。
- CSS Token 和 Slot 约束是组合规则，不是对同页恶意插件的安全沙箱。

## 与其他主题的关系

- [Web 界面为何由插件图装配而不是固定页面](Web界面为何由插件图装配而不是固定页面.md)解释语言和主题服务怎样随浏览器插件 Fiber 激活，并把设置行贡献到 Slot。
- [浏览器为何从 Host 事实重建会话对象](浏览器为何从Host事实重建会话对象.md)解释可观察快照、版本门和浏览器读模型的一般原则。
- [用户设置为何分成组合基线与可编辑覆盖](../04-平台能力/用户设置为何分成组合基线与可编辑覆盖.md)解释 Host 设置命名空间、耐久归属和浏览器受信访问。
- [浏览器连接为何采用 HTTP 上行与 WebSocket 双下行](../04-平台能力/浏览器连接为何采用HTTP上行与WebSocket双下行.md)解释远程页面为什么只有回环受信方法能修改 Host 设置。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`locale/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/locale/src/index.ts)、[`locale/src/client/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/locale/src/client/index.ts) | Host 语言设置命名空间、浏览器立即激活、后台读取、设置行与服务生命周期 |
| [`locale/src/client/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/locale/src/client/index.ts)、[`locales/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/locale/src/locales/index.ts) | 浏览器语言推断、双语字典注册、查找回退、快照 revision 与语言变化事件 |
| [`ui-theme/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-theme/src/index.ts)、[`theme-settings.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-theme/src/theme-settings.ts) | Host 主题命名空间、耐久偏好、HTML 引导注入和默认 system 语义 |
| [`ui-theme/src/boot-theme.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-theme/src/boot-theme.ts) | 插件树启动前的同步亮暗解析、首帧属性和缺少媒体查询时的回退 |
| [`ui-theme/src/client/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-theme/src/client/index.ts) | 偏好与活动主题分离、系统变化、第三方主题、版本化发布、动态 Token 层和检查导出 |
| [`design-platform.css`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-theme/src/styles/design-platform.css)、[`scrollbar.css`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-theme/src/styles/scrollbar.css) | 静态尺度、浅深语义 Token、滚动条双引擎路径、表面重绑定与布局宽度 |
| 两包 [`tests/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client) | 慢读取收敛、无回写采用、修订门、热替换释放、首屏脚本、系统变化、覆盖层替换、跨引擎滚动条和完整 Token 消费验证 |
| [Host 支持的 Web 偏好记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-08-06-host-backed-web-preferences.md) | 监听先于读取、手势顺序、最新结算、失败重载和进程级偏好的设计依据 |
| [主题滚动条记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-07-28-themed-scrollbars-and-reserved-gutter.md) | `body` 作用域、标准/WebKit 分路、语义层级和保留滚动条宽度的依据 |
