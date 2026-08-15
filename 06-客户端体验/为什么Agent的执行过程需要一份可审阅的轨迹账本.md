---
title: 为什么 Agent 的执行过程需要一份可审阅的轨迹账本
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/client/ui-trajectory/
  - ../../packages/client/runtime/src/client/contract/conversation.ts
  - ../../packages/client/runtime/src/client/sessions/request-inspection.ts
  - ../../packages/client/ui-conversation/src/client/contract/views.ts
---

# 为什么 Agent 的执行过程需要一份可审阅的轨迹账本

## 本页回答什么

聊天流适合回答“Agent 刚刚说了什么、做了什么”；当用户要追究“当时给模型的系统提示词和工具目录是什么、插话被哪个步骤接纳、为什么重试、耗时在哪里、压缩改了什么”时，需要另一种按证据组织的阅读面。本文解释 Trajectory 为什么从同一会话事件窗口独立回放一份执行轨迹，而不借用聊天节点或成为第二个 Agent 运行时。

## 业务结论

Trajectory 是对已记录 Agent 行为的取证式审阅视图。它和 Chat 共用 Session 连续事件、分页与重连生命周期，但使用独立的业务定义把用户输入、上下文注入、请求头、助手步骤、工具树、压缩、失败与重试归并为可检查记录。它不向模型发送内容、不改变系统提示词或工具清单、不修改会话日志，也不控制 Agent 执行。

```mermaid
flowchart LR
  E["Session 连续事件窗口"] --> A["Trajectory 专属回放与业务归并"]
  A --> L["回合账本：输入、请求、输出、工具、压缩、失败"]
  A --> O["顺序/时长总览、搜索、折叠与虚拟行"]
  A --> I["本地检查器：提示词、工具 Schema、参数、结果、用量"]
  L --> U["用户审阅：为何这样做、当时给模型什么、耗时在哪里"]
  O --> U
  I --> U
```

## 为什么不能直接复用聊天快照

聊天节点已经为连续阅读做了折叠：它优先保留回合位置、可见气泡、工具卡和收尾动作。轨迹还必须保留每次请求实际采用的 request header、系统提示词继承和变更、工具 Schema、运行中状态、精确步骤位置、时间和用量。这些是执行审阅所需的证据，却不应强加给所有聊天用户。

因此两种视图共享原始事实而不共享最终投影。这样聊天可以保持轻量的叙事流，轨迹可以把同一事实展开为账本；任一视图的本地选中、搜索、折叠或时间显示都不会污染另一视图，也不会形成浏览器侧第二份会话真相。

## 系统提示词为什么要按“这一次请求”审阅

轨迹展示的不是“当前系统提示词设置”，而是该次模型请求实际记录的系统提示词、工具目录与请求选项。请求头可被后续请求继承；真正的 system/tools 内容变更只在发生时呈现一次，并可查看 diff。单纯的模型或其他配置变化不应被错写成“系统提示词已变”，它们属于请求选项或适配器配置的其他事实。

这让审阅能回答一个可追溯的问题：某一段助手输出为什么会得到这一组 instructions 和 tools。它不会把后来修改的工作区指令、模型偏好或插件配置倒灌到已经发生的请求上。

## 插话、重试、取消与压缩为什么不能按时间邻近猜测

一条用户消息是否为 Steering，不由它恰好出现在某段流式文本附近决定。Trajectory 根据耐久 inbox splice 与消息 ID 判断它是否被 `next-step` 认领；补载更早历史后还会回放相关上下文以修正这一归属。这样插话能稳定落在真实接纳它的 Step，而不是被分页或渲染顺序误放到最近一回合。

工具调用和 Code 子工具同样靠业务 ID 与父子关系归并。缺少稳定身份的旧事件会被相关定义忽略，不会被猜测性地接到另一条调用或请求上。重试保留先前失败步骤的事实与后续恢复关系；助手、工具或压缩在终止前被取消时冻结为中断记录，而不被粉饰为完成。压缩也按开始、摘要、结束与 checkpoint 的关联组织，能够显示回合内或回合之间的上下文替换证据。

## 时间线为什么先强调顺序，再谈时长

默认总览是等宽操作序列，突出输入、模型与工具三条语义泳道的因果先后，不假装它是一张精确墙钟图。用户开启 Duration 后，页面才根据已记录的持续时间排布，并压缩空闲间隔；TTFT、解码时长、吞吐和用量只有在相应时间戳或计量真实存在时才显示。运行中的行动如果没有可证实的结束时间，就保持未知，不用浏览器时钟编造一个持续时间。

完整墙钟布局在投影实现中有内部支持，但当前常规界面没有向用户暴露切换入口；业务文档应把产品默认表述为“顺序总览”，而不是“默认实时性能图”。

## 长历史为什么按需追溯，而不是一次加载到底

轨迹初始聚焦当前尾部。用户滚到顶部、点击首行入口或时间线省略号时才补载更早一页；事件、调用和选择都使用稳定业务 ID，因此前置新历史不会把正在查看的记录换成另一个实体。搜索、请求编号、累计 token、时间线和折叠则只针对当前已加载窗口：补载后 Request #N 可能重新排序，不能当作外部稳定 ID 或整场会话的最终统计。

流式事件会被批次化更新搜索索引，因此新输出在搜索中可能短暂滞后。这个取舍保护长期会话的阅读与滚动稳定性，同时明确告诉用户当前审阅范围，而不是伪装为已加载全量。

## 审阅能力的可见范围与安全边界

轨迹可显示已记录的完整系统提示词、工具参数、结果、来源字段和可安全加载的图片。它是审阅数据面，不是低敏摘要；部署和上游策略必须决定哪些事实允许进入记录。页面也没有全局深链接锚点，当前选择只存在本地轨迹视图中。

这层 UI 不拥有权限或模型策略。Host/Session/Runtime 负责日志、窗口、分页、重连与 Step/Turn 位置；Agent 请求层产生 request header、回复、工具、重试和压缩事实；Trajectory 只负责由这些事实构建账本、时间线与检查器。

## 对 Agent、系统提示词、Token 与 KV Cache 的影响

Trajectory 的打开、搜索、展开和 Inspect 都不会改变任何后续请求。它展示的系统提示词是已发生请求的证据，不参与下一次拼装；它显示的 token 与时间是可用的计量和时间事实，不是计费结论或浏览器实时推算。KV Cache 是否复用仍由请求、模型和适配器决定，轨迹仅能审阅相关的已记录请求事实。

## 边界与当前限制

- 生产主表是 Event 与 Content 的双列账本；README 中仍提及的 index/多列说明含有历史遗留表述，不能据此描述当前主界面。
- 账本、时间线与检查器仍有较多英文文本；本地化目前主要覆盖标签页与工具栏，这是中文产品体验的待补缺口。
- 时间范围查询并非删除范围外记录，而是保留它们并降低显著度；用户必须能看到被压低的因果上下文。
- 未加载窗口之外的历史、全会话总量和永久请求编号都不是当前视图的承诺。

## 与其他主题的关系

- [对话为何按回合与业务节点组织为可回放阅读流](对话为何按回合与业务节点组织为可回放阅读流.md)解释面向连续阅读的 Chat 投影为何与轨迹账本分工。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释轨迹中可检查的 request header 为什么必须由上游请求组装与会话事实支持。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释原始事件、Surface、人类视图和请求状态为何不应相互替代。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`ui-trajectory/src/client/trajectory-*-definition.ts`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-trajectory/src/client)、[`trajectory-snapshot-builder.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-trajectory/src/client/trajectory-snapshot-builder.ts)及定义/快照测试 | 从 Session 连续事件独立归并消息、请求、助手、工具、压缩、重试、取消与稳定业务身份 |
| [`TrajectoryView.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-trajectory/src/client/TrajectoryView.tsx)、[`TrajectoryTable.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-trajectory/src/client/TrajectoryTable.tsx)、时间线、搜索、虚拟行及组件测试 | 账本、检查器、按需历史、局部选择、搜索范围、默认顺序视图与时长展示边界 |
| [`runtime` 会话契约](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/contract/conversation.ts)、[`request-inspection.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/src/client/sessions/request-inspection.ts)及必要的会话装配实现 | 事件窗口、请求检查事实、分页和回放生命周期是 Trajectory 的上游，而非 Chat 快照 |
| [包说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-trajectory/README.md)、[中文说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-trajectory/README.zh.md)及全部配置、样式、入口和测试文件 | 审阅视图的范围、与模型/日志的边界和当前交互限制 |
