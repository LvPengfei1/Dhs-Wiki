---
title: 附件、命令与引用为何采用不同的 Agent 输入接纳链
page_type: mechanism
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/client/ui-attachment/
  - ../../packages/client/ui-input-trigger/
  - ../../packages/client/ui-commands/
  - ../../packages/client/ui-skill/
  - ../../packages/client/ui-conversation/src/client/input/
  - ../../packages/attachment/attachment/src/
---

# 附件、命令与引用为何采用不同的 Agent 输入接纳链

## 本页回答什么

同一个输入框里，用户可以粘贴图片、输入 `/` 命令、输入 `@` 选择子 Agent 或技能。这三种表面相邻的动作却有完全不同的风险：图片是需要验证和持久化的二进制资产；引用是需要避免异步菜单覆盖新草稿的编辑操作；命令是需要 Host 解析、授权和执行的业务指令。本文解释为什么系统不把它们简单地称为“前端把内容交给模型”。

## 业务结论

附件、引用与命令分别经过“资产接纳链”“草稿协调链”“业务命令链”。浏览器在每条链上承担不同的体验职责，但最终接纳、序列化、权限和副作用都不由同一个 React 组件裁决。

```mermaid
flowchart LR
  U["用户输入"] --> I["图片附件"]
  I --> B["临时 File、对象 URL 与预览"]
  B --> H["Host 批量校验、持久化与耐久附件引用"]
  H --> M["LLM 适配器读取已验证图像"]
  U --> R["/ 或 @ 触发器"]
  R --> C["候选发现、取消与草稿版本 CAS"]
  C --> T["当前来源：插入普通文本"]
  U --> S["斜杠命令"]
  S --> D["会话命令目录、发现与确认"]
  D --> X["Host 精确解析与业务处理器"]
  X --> F["状态、日志或后续 Agent 策略"]
```

## 图片为什么必须从浏览器预览升级为会话资产

附件 UI 负责让用户在发送前看到缩略图、拖放提示、删除动作和大图查看器。浏览器中的 `File`、对象 URL 与预览是临时草稿资源，不是会话事实，不等于已上传，也不能直接成为模型输入。组件只经 props 回调交还打开和移除请求；它本身不执行上传、持久化、模型格式转换或权限判定。

真正接纳发生在 Host：输入服务把当前消息内容交给会话接口后，Host 对整批图像做规范化 Base64、格式、数量、单图与总量限制、完整解码和图像合法性校验；全部通过后才持久化，并在用户消息中留下不透明的 `ImageAttachmentRef`。任一附件失败时整批不会留下半套会话资产。模型适配器只在这一步完成后，通过耐久引用读取经验证图像并按模型能力编码为提供方输入。

浏览器预检只是较早给出反馈：Host 已投影限制时，它可以检查格式与大小；限制投影缺失时，浏览器不杜撰规则，仍可尝试提交并让 Host 裁决。历史图片由外部加载器读取，查看器可以恢复焦点，却没有焦点陷阱或通用文件处理能力；不能把当前图片体验写成完整文件上传或完整无障碍模态框。

## `/` 与 `@` 为什么先保护草稿一致性，再讨论模型语义

输入触发器只负责在有效光标上下文识别 `/`、`@`，避开 URL 和邮箱等普通文本，再按会话维护候选、字典、AbortController 与 generation。它把一次候选选择关联到 `TokenSpan { start, end, draftRev }`：异步查询、晚到菜单或上一会话的结果只有在当前草稿版本和范围仍匹配时才能改写文本。这保护的是编辑正确性，不是业务授权。

协议为来源预留了 `ReferenceInsert + codec.serialize`：未来来源可以插入结构化引用，在真正发送时由拥有该引用的 codec 转成模型可见文本；codec 缺失或序列化失败会阻断发送并保留草稿，不允许偷偷退化为剪贴板文字。但当前真实生产来源尚未采用这条结构化路径：技能选择插入 `/{skill} `，子 Agent 选择插入 `@{name} `，都只是草稿中的普通文本。后续是否、如何由 Agent 能力解释这些文本，不属于触发器本身的事实。

这解释了为什么 UI 不能宣称“技能和子 Agent 已作为安全结构化引用进入模型”。架构已为此准备接口，当前业务还没有把任何真实来源接上。

## 命令为什么不是提示词，而是非自然语言业务入口

斜杠命令包按会话缓存命令目录，响应远端变更与连接重置，并以 epoch 防止陈旧目录拉取覆盖新结果。模糊搜索只用于发现候选；实际执行仍以精确命令名交给 Host 命令服务。裸 Host 命令、带参数命令、客户端贡献和命令装饰各有不同路径，弹窗的加载、重试和确认只帮助用户完成选择。

命令弹窗的确认不是权限校验，Host 或具体业务处理器仍必须自己拒绝无权、无效或已过时的操作。`command/run` 记录的是命令生命周期，并不把命令行原样送进模型上下文。命令可能间接改变后续 Agent 行为，例如切换计划模式后由计划能力在下一轮决定是否加入 `plan:policy`；这属于相关能力的系统提示词与状态归属，不是命令菜单在拼装 prompt。

若命令成功执行后，草稿 token 的 CAS 清理失败，已经发生的业务副作用不会回滚。CAS 只防止旧文本错误删掉用户新输入，不能被误当成命令事务或权限机制。命令目录刷新失败与候选查询失败也有不同用户体验：前者会明确阻断 Enter 路径并保留草稿，后者只让失败分组从候选中消失。

## 技能选择为什么是普通文字触发的确定性指令注入

技能菜单同样使用 `/`，却不是 Host 命令目录的一部分。它按 Session 查询当前 Agent 可由用户调用的 Skill，并把一次菜单选择落成字面文本 `/{name} `；浏览器不为它编码结构化引用、不认领 Enter 或空格，也不直接把 Skill 正文塞进草稿。手动写出相同文本与菜单选择在发送线上没有本质区别。

确定性由 Host 的预步骤手势边界完成：它按用户调用政策识别已发送的技能 token，加载完整 Skill 正文，并把规范的 `<skill_content>` 作为本步骤的指令上下文追加。于是菜单浏览和候选查询不产生模型 Token，真正的用户显式调用才产生与 Skill 正文相当的上下文成本；注入只追加在可复用历史前缀之后，不改写较早请求 token。与 Host 命令同名的名称仍按命令路径裁决，不能因为技能菜单有同名候选就绕过命令处理。

技能候选按普通 Session 缓存并在作用域创建时预热；预设切换只使该 Session 的目录失效，连接重置才清空全部缓存。已寻址的可继续子 Agent 不拉取候选，以免用户仅查看其历史就激活它。`modelInvocable: false` 的 user-only Skill 会在菜单中明确标记，但仍可由用户这一条确定性路径调用。

技能执行后的工具行又是另一件事：它从冻结的调用/结果切片重放名称、运行、失败或中止状态，并在展开时显示准确的持久说明和轨迹检查入口；它不查询今天的技能目录，所以已安装 Skill 改名或修改后历史仍保持原样。

## 三条链的责任边界

| 输入类型 | 浏览器层负责 | Host/运行时负责 | 与模型、系统提示词的关系 |
|---|---|---|---|
| 图片 | 临时文件、预览、拖放、体验预检 | 规范化、全批校验、持久化、耐久引用与最终接纳 | 仅已持久图像可由 LLM 适配器作为模型输入 |
| `/`、`@` 引用 | 检测、候选、取消、草稿 CAS 与局部改写 | 输入状态机确认提交时机，来源拥有自身查询权限 | 当前选择插入文本；结构化序列化接口尚未被真实来源使用 |
| 命令 | 目录、模糊发现、弹窗选择和确认 | 精确解析、权限、执行、日志与业务后果 | 命令本身默认不进入 prompt；处理结果可由所属能力间接改变后续策略 |
| 用户显式 Skill | Session 候选、预热、普通文本选择、仅用户标记与历史工具行 | 按用户政策识别 token、加载正文、预步骤指令注入与持久工具结果 | 选择菜单零 Token；实际调用追加完整 Skill 正文，不改写历史前缀 |

## 对 Agent、系统提示词、Token 与 KV Cache 的影响

附件 UI、触发菜单与命令弹窗都不直接生成系统提示词或模型请求。图片只有完成持久化和模型模态检查后才会进入一次真实调用；引用当前仍是普通草稿文本；命令只有通过相应业务处理器改变状态后，才可能由该能力在后续请求中影响 prompt。浏览器预览、候选查询、菜单展开和草稿 CAS 不直接改变 Token 或 KV Cache。

## 边界与失败方式

- 附件包当前是图像展示层，没有通用文件卡片、上传进度、缩放或下载能力。
- 已寻址的可继续子会话不会仅因用户查看历史就主动拉取命令目录；这是一项避免非必要 Agent 激活的会话归属策略。
- 触发器的结构化引用协议是未来能力，不应被写成现有技能或子 Agent 已得到的模型语义。
- 命令执行成功与草稿文本清理是两个独立结果，不能在 UI 里伪造原子性。

## 与其他主题的关系

- [输入为何由状态机协调发送、排队、插话与接管](输入为何由状态机协调发送排队插话与接管.md)解释输入状态机怎样提交普通文本、图片、命令和 Queue/Steer 意图。
- [图像附件为何必须先持久化再进入对话](../05-模型与上下文/图像附件为何必须先持久化再进入对话.md)解释 Host 接纳、耐久引用、模型模态和可重放图片事实。
- [人机协作为何分成命令、询问与审批](../02-Agent运行机制/人机协作为何分成命令询问与审批.md)解释命令的业务生命周期、人工交互和授权边界。
- [技能为何采用目录与按需加载](../03-系统提示词/技能为何采用目录与按需加载.md)解释用户显式 token 怎样在 Host 中变为完整 Skill 指令，以及模型自主加载为何使用另一条政策路径。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释命令改变业务状态后，为什么仍由所属能力决定后续 prompt 的事实归属。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`ui-attachment/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-attachment/src)及全部组件/样式测试 | 附件栏、拖放、历史图像和查看器只是草稿或历史展示层，不上传、不持久化、不直接产生模型请求 |
| [`ui-input-trigger/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-input-trigger/src)及全部控制器、菜单、核心检测和服务测试 | 触发上下文、会话隔离、候选取消、generation、TokenSpan/draftRev CAS、来源返回类型与结构化引用接口 |
| [`ui-commands/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-commands/src)及目录、弹窗、服务和全部测试 | 会话命令目录、epoch、发现与精确执行分离、确认/重试、Host 命令交接和陈旧结果隔离 |
| [`ui-skill/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-skill/src)及全部来源、工具行、样式和测试 | 每 Session 技能目录、预热/失效、纯文本选择、user-only 标记、已寻址子 Agent 隔离和回放稳定的 Skill 工具行 |
| [`attachment` 类型与 Host 代理](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/attachment/attachment/src)、[`ui-conversation` 输入与服务](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-conversation/src/client/input)及直接接口证据 | 图片从浏览器草稿到 Host 全批接纳、耐久引用和模型输入的端到端责任边界 |
| [三包说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-attachment/README.md)、[输入触发说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-input-trigger/README.md)、[命令说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-commands/README.md)及全部配置与测试文件 | 三种输入能力的范围、当前限制和不直接拥有系统提示词/执行权限的依据 |
