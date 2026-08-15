---
title: 默认模型为何只影响尚未绑定的 Agent
page_type: principle
status: verified
updated: 2026-08-15
source_scope:
  - ../../docs/user/guide/providers.md
  - ../../packages/core/agent-default-model/
---

# 默认模型为何只影响尚未绑定的 Agent

## 本页回答什么

DeepSeek Harness 有多个创建 Agent 的入口：命令行可以直接启动，Host/API 也可以创建或复用 Session。若每个入口各自维护默认提供方和模型，用户在模型选择器中做出的选择只能影响一个界面，下一次从另一入口创建 Agent 又会回到另一套默认。本页解释系统为什么把部署默认抽成入口无关服务，为什么用户选择覆盖组合基线却只影响尚未被 Session 事实绑定的 Agent，以及推理强度为何采用完整替换而不是字段合并。

## 三种“模型选择”不是同一个事实

```mermaid
flowchart TD
  C["组合基线：provider + model"] --> D["当前 Agent 默认"]
  U["用户设置：provider + model + reasoningEffort?"] --> D
  D --> B["尚无持久请求头的空白 Session / 新 Agent"]
  H["Session 已记录的 request/header"] --> E["已有 Session 的实际选择"]
  L["进程内会话选择"] --> E
```

部署组合必须给出 `{ provider, model }`，保证没有个人设置服务时所有入口仍有可用基线。`agent-default-model` Settings 分节可以保存用户选择并覆盖基线；命令行、ApiProxy 或其他入口都读取同一个 `ctx.agentDefaultModel.currentSelection()`，不再各自复制 provider/model 默认值。

这个服务只拥有进程范围的“未来默认”，不拥有每个 Session 的最终选择。入口真正选模型时按三层解析：当前进程为该 Session 接受的选择优先；否则使用 Session 最新持久 `request/header` 中已经采用的选择；只有两者都不存在时，才读取当前默认。于是一个已产生模型请求的 Session 不会因用户后来改变全局偏好而在回放或继续对话时偷偷换模型。

空白 Session 即使早于偏好修改创建，只要尚未记录请求选择，仍会在真正需要时读取新默认。这与“新建 Session”可能复用一个空白 Session 的产品行为一致：创建时间不应把一个用户尚未使用的空白壳永久锁在旧默认上。

## 模型选择器为何同时改变当前 Session 与未来默认

模型选择器表达的是用户对“现在以及接下来默认使用什么”的同一偏好。一次有效选择先应用到当前 Session，再尽力保存到 Agent 默认设置；若默认存储失败，当前 Session 已接受的选择不会回滚，错误会被诊断，后续 Session 仍可能使用旧默认。没有 Settings 提供方时，选择只留在当前 Session，组合基线继续作为未来默认。

把模型选择器仅做成 Session 局部操作，会造成用户刚选完模型，下一次空白 Session 又跳回部署值；另加“设为默认”开关则让两个本质相同的选择容易分叉。当前设计让一次选择自然成为未来默认，同时用 Session 自己的持久请求头保护历史连续性。

`saveSelection` 对用户分节做完整 `replace`，不是增量 `update`。原因是 `reasoningEffort` 需要可被清除：用户从带 `high` 推理强度的模型切换到没有显式强度的模型时，新选择省略该字段就必须删除旧覆盖；若按字段合并，旧 `high` 会残留并被错误应用到不接受它的模型。

## 为什么推理强度不属于组合基线

插件配置只要求 provider 和 model，`reasoningEffort` 只存在于用户设置分节。Settings 的层语义是字段合并；若组合基线声明推理强度，用户保存一个没有强度的完整选择后，底层值会再次被继承，无法表达“明确回到提供方默认”。部署若要为某模型提供默认推理强度，应由适配器 profile 在解析该模型时拥有，而不是由跨模型的 Agent 默认服务拥有。

读取结果是一个独立快照，消费方不能修改服务内部设置。设置热更新无需重建任何注册：每个入口在需要默认时调用 `currentSelection()`，下一次读取自然得到新值；Settings 提供方卸载时服务退回组合基线。

## 为什么不在这里验证模型目录成员

默认服务只保存稳定的 provider 路由和提供方拥有的 model id，不验证它是否出现在模型目录。目录是供选择和说明的建议清单，活跃路由可能支持未公开列出的模型；把“目录里没有”当成“不可调用”会拒绝提供方真实能服务的高级或私有模型。

真正发起请求的入口负责可路由性：若没有适配器服务所选 provider，`session.prompt` 在打开新回合前明确返回 `model-unavailable`。界面可以据此禁用输入并保留模型选择位，但界面禁用只是体验，运行时拒绝才是强制边界。目录成员与路由存在是两个事实，不能用前者替代后者。

## 对模型上下文和缓存的影响

改变默认值本身不修改任何现有 Session 日志、系统提示词或工具清单，也不会直接失效 KV Cache。只有一个尚未绑定选择的 Agent 在下一次入口解析中采用新默认，并把实际选择写入持久请求头时，才形成该 Session 的模型事实。此后回放以日志为准，而不是重新读取当前全局偏好。

默认服务也不解析 API Key、端点或模型能力。这些属于适配器与凭据提供方；默认只回答“选哪个路由和模型 id”，不能保证请求一定成功。

## 为什么这样设计

### 默认属于 Agent 入口，而不属于某个 Host

把服务放在产品核心层，直接入口和 Host 入口可以共享同一偏好，不需要让命令行依赖 Web/API，也不需要复制配置状态。

### Session 历史必须高于全局最新偏好

默认用于填补缺失，而不是覆盖事实。请求头一旦记录选择，继续会话就必须保持那一选择，才能让请求重建、错误恢复和缓存前缀有确定依据。

### 完整选择应能删除不再适用的维度

provider、model 和可选 reasoning effort 构成一次完整选择。用整体替换保存，才能区分“本次没有强度”与“沿用上次强度”。

### 可调用性由执行边界判断

目录是发现面，适配器路由是执行面。默认服务不把建议目录升级为强制规则，实际 prompt 入口则必须在产生回合之前验证路由存在。

## 边界与失败方式

- 当前只有一个进程范围默认，没有 Workspace、角色或项目级默认；每 Session 的选择由入口和 Session 日志拥有。
- 没有 Settings 提供方时 `saveSelection` 是无操作，部署组合值保持当前；本次 Session 选择仍可独立生效。
- 设置保存失败不会撤销已经接受的 Session 选择，因此短期内当前会话与未来默认可能不同；诊断和重试属于入口或界面责任。
- 默认服务不检查 provider 路由当前是否注册，也不检查 model 是否出现在目录；调用前的路由检查和适配器错误才是权威结果。
- 默认变化只影响尚无持久选择的 Agent；已有 Session 想换模型必须通过显式 Session 选择操作，不能靠修改全局设置。

## 与其他主题的关系

- [Agent 是持续工作单元](../02-Agent运行机制/Agent是持续工作单元.md)解释 Agent 身份、Session 所有权和恢复为何不能被一个进程默认值替代。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释 `request/header` 怎样固定实际采用的模型选择并支持回放。
- [用户设置为何分成组合基线与可编辑覆盖](../04-平台能力/用户设置为何分成组合基线与可编辑覆盖.md)解释默认模型的组合基线和用户覆盖为何使用相同分层规则。
- [模型调用是可路由的流协议](模型调用是可路由的流协议.md)解释 provider 路由、模型目录和真实流式请求之间的责任分工。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`agent-default-model/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/core/agent-default-model/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent-default-model/tests/agent-default-model.spec.ts) | 入口无关服务、组合基线、Settings 用户覆盖、完整保存、推理强度清除、实时读取、提供方卸载回退与无 Settings 退化 |
| [Core 家族总览](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/README.md)及[包说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent-default-model/README.md) | 默认模型在产品 API 主干中的位置、未来 Agent 语义、目录非权威和模型/KV Cache 间接影响 |
| [默认模型跟随选择器设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-08-07-default-model-follows-the-picker.md) | Session/请求头/默认三层解析、模型选择器写回未来默认、完整替换 reasoning effort、可路由性强制和目录非权威的依据 |
| [用户模型配置指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.md) | 新会话采用当前模型配置、已发出请求的会话保持已绑定模型的用户级说明；不证明某次模型调用成功。 |
