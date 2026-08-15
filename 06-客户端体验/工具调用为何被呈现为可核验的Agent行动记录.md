---
title: 工具调用为何被呈现为可核验的 Agent 行动记录
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/client/ui-tool/
  - ../../packages/client/ui-conversation/src/client/conversation-nodes/tool.ts
  - ../../packages/client/ui-conversation/src/client/apply.ts
  - ../../apps/web/tests/todo-row.snapshot.ts
---

# 工具调用为何被呈现为可核验的 Agent 行动记录

## 本页回答什么

当 Agent 读文件、执行命令、修改代码、检索网络、更新待办或向人提问时，用户需要的是“它做了什么、结果是否可信、我还能追到哪里”，而不是一段原始工具 JSON。本页解释浏览器为什么把已记录的工具调用转译为可核验的行动记录，为什么聊天流、详情与执行轨迹要分别承担不同阅读深度，以及这层展示为何绝不能被误写成工具执行、权限或系统提示词策略。

## 业务结论

`ui-tool` 是已发生工具行动的解释层，不是工具执行器。会话和运行时先将 durable call/result 配对、恢复 Code Mode 的子调用关系并给出运行、完成、失败或中断状态；对话层决定这条行动位于哪一回合；工具 UI 再按工具名称选择专用卡片或通用回退。浏览器不会因为用户展开一个卡片而重新执行工具，也不会因为某个工具卡好看而改变 Agent 是否能调用它。

```mermaid
flowchart LR
  L["会话日志中的 tool call / result"] --> P["运行时配对、回放与 Code 子调用树"]
  P --> C["聊天流：一行行动摘要"]
  P --> D["详情面板：参数、结果与专属阅读器"]
  P --> T["Trajectory：同一调用的审阅入口"]
  C --> U["用户判断 Agent 正在做什么、是否完成、哪里失败"]
  D --> U
  T --> U
```

## 为什么一次工具调用需要三种阅读深度

聊天流优先回答“此刻发生了什么”：正在运行、成功、失败或被中断的一行摘要必须足以让用户继续阅读整个回合。详情面板优先回答“究竟以什么参数做了什么、结果是什么”：它为输出、输入和结构化卡片留出更宽空间。Inspect 动作则把用户定位到执行轨迹中的同一条已记录调用，用于追溯父子关系、时序、请求上下文和失败原因；它只改变本地阅读位置，不重新调用工具。

同一份冻结的调用切片同时提供三处内容，避免“聊天摘要说成功、详情却显示另一份结果”的双重事实。视图之间可以有不同的密度和布局，却不能各自从文本猜测调用关系或重新拼装结果。

## 行动意图和确认结果为什么必须分开

工具调用参数说明 Agent 打算做什么，结果才说明外部世界确认发生了什么。这一区分在可能产生副作用的工具上尤其重要：编辑文件时，运行中的 diff 只是拟改内容，结算后的应用 diff 才是实际变化；终端即使工具协议未标成错误，非零退出码也必须让用户看到失败；文件读取在结果尚未到达时不能假装已经读到正文。

| 行动类型 | 聊天流应让用户理解的事实 | 详情中的重点 |
|---|---|---|
| 终端 | 执行过什么、在哪个目录、是否正常结束 | 命令、输出、退出状态与 ANSI 阅读 |
| 读文件 | 读取了哪一段、何时结果已到达 | 路径、行号、语言与文本窗口 |
| 改文件 | 拟议修改与已应用修改不是同一事实 | 结算后以实际 diff 覆盖运行意图 |
| 本地或网络检索 | 找到什么、是否截断、是否失败 | 匹配、路径、来源、HTTP 信息和完整阅读入口 |
| 待办与向用户提问 | Agent 当前推进的计划或正在等待的人类裁决 | 历史写入、当前有效待办、问题/回答/取消的上下文 |

截断、失败、中断和未知字段不能为了界面整洁而消失。检索被截断时保留恢复定位信息；未识别的新工具或跨版本畸形 payload 退回通用可读表面，而不是被客户端静默丢弃。这样历史日志、未来插件与缺少专属 UI 的能力仍会诚实可见。

## Code Mode 的一条调用为什么要展开成行动树

从模型角度，`run_code` 可能只是一次工具调用；从用户角度，代码内部执行的 bash、读取、搜索或其他子动作才是解释外部影响的关键。页面因此把子调用缩进到父行动作下方，任意深度复用同一套按工具名分发的卡片。父动作的展开状态只控制代码本身的阅读，不得把已发生的外部子行动隐藏掉。

这保留了两个同时成立的事实：模型 transcript 中发起的是一条 Code 调用；执行过程里真实出现的是一棵可核验的外部行动树。把子调用压扁成平行聊天行会破坏因果归属，把它们完全藏在代码卡中又会让用户误以为 Agent 没有读写或执行任何东西。

## 为什么工具卡不拥有权限、Host 或系统提示词

工具 UI 接收的是调用身份、冻结内容、当前工作目录和有限的 Host 回调，不拿到执行器、会话服务或权限决策器。文件路径动作最多请求打开某个路径，实际工作区解析与 Host 操作仍在上游；卡片不会直接读写文件。审批、工具可见性、调用时机、系统提示词中的工具说明、模型请求和会话事件都属于 Agent、工具治理、权限与 Host 层。

这也带来一个必须诚实说明的安全边界：卡片会展示已经被记录的参数和结果，因此若某种输出不应给用户看，脱敏和政策必须在工具输出、持久化或展示前完成。前端专属卡片是更好的阅读表面，不是保密边界。

## 对 Agent、系统提示词、Token 与 KV Cache 的影响

本包不生成系统提示词、不向模型发送内容，也不增加或删减模型的工具权限。它只解释已经耐久的工具事实。工具结果是否进入后续模型上下文、是否被剪枝或摘要、以及哪个工具可被模型看见，都由上游的工具与 Agent 机制决定；此页面的展开、复制、详情和 Inspect 不会改变 Token、KV Cache 或下一轮请求。

## 边界与失败方式

- `pwsh` 当前复用终端视觉族，并没有独立的 pwsh 专属注册卡；不要把“有终端展示”写成“每种 Shell 都有独立 UI”。
- Code Dispatch 子调用未必具备顶层卡片元数据，缺少信息时以可读回退而非虚构专属细节呈现。
- 旧设计材料中的 slot 名称、硬编码英文文案或封闭 union 说法可能落后于当前实现；当前源码对 wire 版本错配仍保留运行时回退。
- 详情面板和轨迹都展示审阅事实，不能被当成执行控制台或安全确认面。

## 与其他主题的关系

- [对话为何按回合与业务节点组织为可回放阅读流](对话为何按回合与业务节点组织为可回放阅读流.md)解释工具行动为何能保持在正确的 Step 与 Turn 位置。
- [模型与工具输出为何要编译成受控阅读表面](模型与工具输出为何要编译成受控阅读表面.md)解释终端、Diff、读取、搜索与 Web 结果的专属阅读器为何不等于模型上下文。
- [工具是受治理的行动能力](../04-平台能力/工具是受治理的行动能力.md)解释模型何时能看见、调用和等待工具，以及权限、取消和执行政策的权威位置。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`ui-tool/src/client/tool/ToolCallTree.tsx`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-tool/src/client/tool/ToolCallTree.tsx)、[`ui-tool/src/client/contract/slots.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-tool/src/client/contract/slots.ts)及其调用树、插槽和 Code 子调用测试 | 递归行动树、聊天/详情/轨迹三处呈现、稳定调用身份与子调用可见性 |
| [`ui-tool/src/client/`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-tool/src/client)及全部专属卡片、样式与测试 | 终端、读取、Diff、检索、Web、待办、提问、通用回退、状态与截断的业务阅读语义 |
| [`ui-conversation` 的工具节点定义与装配](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-conversation/src/client/conversation-nodes/tool.ts)、[`apply.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-conversation/src/client/apply.ts) | 日志到工具调用节点的上游投影，以及 UI 仅通过有限回调连接 Host |
| [Web Todo 工具行快照](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/web/tests/todo-row.snapshot.ts) | `todo_write` 同时以一次工具行动和跨消息可折叠计划面板呈现，摘要省略不吞掉额外活动项数；固定历史不证明模型的计划质量。 |
| [包说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-tool/README.md)、[中文说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-tool/README.zh.md)及全部配置、入口和测试文件 | 此包只承担工具呈现、不执行工具或组装模型请求的范围与限制 |
