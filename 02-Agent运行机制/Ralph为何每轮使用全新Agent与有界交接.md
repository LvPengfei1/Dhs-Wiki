---
title: Ralph 为何每轮使用全新 Agent 与有界交接
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/workflow/tool-ralph/
  - ../../packages/workflow/workflow-worker-thread/
  - ../../packages/subagent/subagent-spawn-in-process/
  - ../../.agents/notes/implemented/feature/2026-07-19-fresh-agent-ralph-workflow-tool.md
  - ../../examples/headless-agent/tests/snapshots/ralph-loop/
---

# Ralph 为何每轮使用全新 Agent 与有界交接

## 本页回答什么

Ralph 式执行为什么不让同一个 Agent 一直积累对话，而是每轮创建全新子 Agent，只共享工作区和上一轮的结构化交接？本页解释这一策略与长期 Goal、普通子 Agent 和通用 Workflow 的差异，以及固定脚本、完成声明、轮次预算、系统提示词和失败边界如何防止“无限循环”冒充可靠自主执行。

## 业务位置

Ralph 适合人类明确要求“用全新 Agent 反复推进同一目标”的场景。它依赖工作区中的文件、代码和测试作为跨轮次真源，让每一轮从干净模型上下文重新观察现状，减少旧对话中的错误假设、冗余推理和上下文膨胀继续影响后续判断。

| 机制 | 跨轮次记忆 | 谁决定下一轮 | 典型用途 |
|---|---|---|---|
| 长期 Goal | 同一 Session 完整历史和持久目标 | 同一 Agent 的 Goal 驱动器 | 普通长任务持续推进 |
| 可持续子 Agent | 子 Session 历史与收件箱 | 父 Agent 后续发消息 | 长期分工、追问与阶段报告 |
| 通用 Workflow | 当前脚本局部变量；不跨进程恢复 | 模型编写的脚本 | 大规模扇出、流水线和合并 |
| Ralph | 共享工作区 + 上一轮有界结构化报告 | 部署固定脚本按状态和上限判断 | 全新上下文的顺序迭代 |

因此 Ralph 不是“Goal 多一个 fresh 参数”，也不是“Workflow 多一个循环开关”。它是一项具体、可审查的执行政策，以普通插件组合现有 Workflow 与 Subagent 接缝，不修改 Agent Loop。

## 工作原理

### 1. 模型只提交目标和轮数，循环政策属于部署

父 Agent 调用 `ralph({ objective, maxRounds? })`。它不能提交脚本、提供方、报告 Schema 或交接上限；插件内置固定 Workflow，并由部署配置选择必须支持结构化输出且不继承父对话的子 Agent Provider。调用给出的轮数只能低于或等于部署上限，同时作为 Workflow 的子 Agent 总量上限，避免循环判断和引擎防失控上限相互矛盾。

这种收缩很重要：Ralph 的价值来自每轮上下文确实全新、报告格式固定、退出条件可复核。若模型能在调用中换成 Fork、改写脚本或省略 Schema，表面仍叫 Ralph，实际却失去最核心的上下文重置和有界交接性质。

### 2. 每轮只创建一个空白子 Agent

每一轮通过 Fresh Spawn 建立独立 Session，不复制父对话，也不复用前一轮子 Session。子 Agent 仍继承父级工作目录和谱系，所以所有轮次看到同一工作树。它收到的输入只有：不可变目标、当前轮数和上限、工作区是长期真源的说明、以及上一轮结构化报告；第一轮的交接为空。

```mermaid
flowchart LR
  O["不可变目标"] --> R1["第 1 轮\n全新 Agent"]
  W["共享工作区\n长期事实"] <--> R1
  R1 --> H1["有界结构化报告"]
  H1 --> R2["第 2 轮\n另一全新 Agent"]
  W <--> R2
  R2 --> H2["complete / blocked / continue"]
  H2 -->|"continue"| RN["下一全新 Agent"]
  H2 -->|"complete 或 blocked"| E["前台返回父 Agent"]
```

上一轮报告只是导航，不是权威事实。每轮提示要求先检查工作区、保留现有工作、执行具体范围内动作并验证变更，再用报告总结。这样，即使上一轮错误描述了状态，下一轮仍应以文件和测试纠正，而不是在叙述链上继续放大错误。

### 3. 结构化报告是跨轮次唯一显式交接

每轮必须提交 `status`、`summary`、`evidence`、`nextSteps` 和 `blocker`。`continue` 必须提供后续步骤且 blocker 为空；`complete` 必须有证据、没有后续步骤且 blocker 为空；`blocked` 必须给出具体障碍。字符串需去除首尾空白，整个序列化报告不能超过 `maxHandoffChars`。

固定 Workflow 在报告成为下一轮输入前校验一次，Ralph 工具在最终值跨越 Workflow 接缝后再次校验。超长报告直接失败而不是截断，因为截断可能恰好删除完成证据、阻塞原因或下一步，却留下看似有效的状态。父 Agent可见的最终文本有独立 `maxResultChars`，它只限制展示，不改变跨轮次报告和规范结果值。

### 4. 三个正常终态与一个子轮失败必须分开

子 Agent 报告 `complete` 时，固定脚本立即返回完成；报告 `blocked` 时立即返回具体障碍；在最后允许轮次仍为 `continue` 时返回 `budget-limited`。三者都是 Workflow 正常完成后的 Ralph 业务结果，父级呈现会明确写成“worker reported”，不会把模型自报包装成独立认证。

若某轮子 Agent 自身失败或没有成功结构化提交，Workflow 的 `agent()` 返回 `null`，固定脚本返回 `round-failed`，包含失败轮次和最近一次成功交接；Ralph 工具再把它映射为错误。它不自动重试该轮，因为“是否重试、是否换模型、是否修改目标”是另一项政策，不能隐藏在固定循环中。提供方启动、传输、Worker 或 Workflow fatal 失败则直接作为基础设施错误结束，可能来不及形成 Ralph 交接。

### 5. 系统提示词要求显式人类意图，并声明评估边界

Ralph 工具的系统提示词只允许在直接人类明确要求 Ralph 或全新 Agent 迭代时使用。它同时告诉父 Agent：每轮没有对话种子，工作区是持久记忆；完成和阻塞只是 Worker 报告，不是独立评估；普通长期目标使用 Goal，一两个委派使用 Subagent，大规模扇出使用 Workflow。

每个子轮提示还要求不要递归调用 Ralph，因为当前轮本身就是 Ralph Worker。这个约束目前是提示政策，不是结构化隐藏工具；如果子 Agent 的工具组合仍包含 Ralph，模型理论上可能违反提示。要形成强制防递归，需要未来独立的子级工具政策设计。

### 6. 前台与全新上下文共同限定成本模型

Ralph 调用会一直阻塞父 Agent 当前工具步骤，直到完成、阻塞、轮次耗尽、失败或取消；没有后台 Job、调度计划或进程恢复。父步骤取消会进入 Workflow，并在有界宽限内停止当前子 Agent 和 Worker，工具始终在 `finally` 中等待释放。

每轮都支付一份完整的新子 Agent 请求成本，不能复用上一轮的对话 KV Cache；相同系统提示、工具集合和前缀仍可能在提供方内部获得各自缓存，但上一轮对话不会成为追加前缀。父 Agent 只保留原始 Ralph 工具调用和一个有界终态结果，中间子对话不进入父上下文。`maxRounds` 只限制子 Agent 数量，不限制总 Token、费用或挂钟时间。

## 为什么这样设计

### 工作区比叙述历史更适合作为长期真源

代码和文档任务的真实进度存在于文件、测试和构建结果中。让全新 Agent 每轮重新检查工作区，可以主动对抗旧对话的错误锚定；有界报告只提供“从哪里继续”的线索，不替代验证。代价是纯对话型任务没有稳定工作区事实时，Ralph 的优势会明显下降。

### 固定脚本让策略可审查、可测试

通用 Workflow 允许模型自由表达大量编排。Ralph 则把“每轮一个 Fresh Agent、报告 Schema、退出条件、轮次上限和失败映射”固化在插件中，使每次调用都遵守相同协议，并能用真实组合测试证明无父历史、不同子身份、共享 cwd 和仅上一轮交接。

### 自报完成必须明确不是证明

当前系统没有独立评估器。若直接显示“目标已完成”，读者容易误以为平台复核了证据；呈现和系统提示词因此都使用“Worker 报告完成/阻塞”的措辞。父 Agent 或人类仍应根据证据验证最终状态。

## 边界与失败方式

- Ralph 只在直接人类明确要求时使用，不是所有长任务的默认自动循环。
- 每轮一个新子 Agent，没有轮内扇出、评估者/执行者角色分离或动态换模型。
- 完成与阻塞由 Worker 自报，没有独立验证器、完成证书或对抗复核。
- 普通子轮失败立即终止且不重试；最后一次成功交接只用于错误说明。
- 只有轮数约束聚合工作量；Token、费用、总时间和提供方配额不在当前预算中。
- 运行仅前台、进程本地，不支持后台收集、定时启动、断点恢复或重启续跑。
- 工作区是唯一长期事实，未写入文件且未进入结构化报告的推理在下一轮消失。
- 禁止子轮递归调用 Ralph 目前是提示要求，不是权限强制。

## 与其他主题的关系

- [工作流为何让脚本承担多 Agent 编排](工作流为何让脚本承担多Agent编排.md)解释 Ralph 复用的 Engine、取消、结构化子结果和前台释放机制。
- [长期目标为何把持久状态与自动续行授权分开](长期目标为何把持久状态与自动续行授权分开.md)解释保留同一 Session 历史的长期工作，与 Ralph 的全新上下文形成对照。
- [为什么子 Agent 不是一次工具调用而是一套委派生命周期](为什么子Agent不是一次工具调用而是一套委派生命周期.md)解释 Fresh Spawn 为什么确实创建无对话种子的独立子 Session。
- [工作区为何需要稳定实体而不只是 cwd](../04-平台能力/工作区为何需要稳定实体而不只是cwd.md)解释跨轮次共享目录为何是业务事实落点，而不只是进程参数。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释 Ralph 使用政策和子轮提示为何归各自插件所有。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`packages/workflow/tool-ralph/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/tool-ralph/src/index.ts) | 固定脚本、系统提示词、Fresh Provider 能力检查、轮次/交接/结果上限、双重报告校验和终态呈现 |
| [`packages/workflow/tool-ralph/tests/tool-ralph.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/tool-ralph/tests/tool-ralph.spec.ts) | 配置、权限、路由、所有终态、畸形报告、显示截断、取消、释放与提示词生命周期 |
| [`packages/workflow/tool-ralph/tests/integration.spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/tool-ralph/tests/integration.spec.ts) | 真实 Worker + Spawn + Agent Loop 证明不同空白子 Session、共享 cwd、无父历史、只传上一轮交接及取消静止 |
| [`packages/workflow/workflow-worker-thread/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow-worker-thread/src/index.ts)、[`runtime.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/workflow-worker-thread/src/runtime.ts) | 每运行提供方覆盖、可降低总子数上限、结构化 `agent()`、普通子失败 `null` 和 Workflow 前台生命周期 |
| [`packages/subagent/subagent-spawn-in-process/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-spawn-in-process/src/index.ts)及其测试 | Fresh Spawn 的独立 Session、无父对话种子、工作目录与父子谱系继承 |
| [Fresh-agent Ralph 设计记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-19-fresh-agent-ralph-workflow-tool.md) | Ralph 与 Goal/Workflow 的业务边界、固定政策理由、替代方案、评估边界和非目标 |
| [Headless Ralph loop 快照](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/snapshots/ralph-loop/session.1.jsonl)、[第二轮](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/snapshots/ralph-loop/session.2.jsonl)及[父流](https://github.com/deepseek-ai/deepseek-harness/blob/master/examples/headless-agent/tests/snapshots/ralph-loop/stream-json.expected.jsonl) | parent-linked 子轮的 continue/complete 结构化报告与父会话聚合结果；夹具不证明真实隔离、并发或模型自评质量 |
