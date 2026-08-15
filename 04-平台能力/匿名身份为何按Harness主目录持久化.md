---
title: 匿名身份为何按 Harness 主目录持久化
page_type: principle
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/identity/
  - ../../packages/util/home-paths/
---

# 匿名身份为何按 Harness 主目录持久化

## 本页回答什么

遥测、反馈确认和直连 DeepSeek 请求都需要把不同记录关联到同一个 Harness 使用实例，但这种关联不应冒充登录账户，也不应从主机名、IP、Git 远端等可识别信息反推。本页解释系统为什么为每个 Harness 主目录生成一个随机匿名 UUID，怎样在并发、文件损坏和只读环境中保持“可用优先”，以及该标识为什么永远不进入模型提示词或请求正文。

## 业务位置

同一 `$DSH_HOME` 下的 Session 遥测、用户主动提交的反馈和 DeepSeek 提供方请求共享一个 `anonymous user id`。接收系统可以用它把反馈确认与相关运行记录对应，或按匿名实例聚合，而不需要三个消费方各自生成互不相干的标识。

它不是认证身份、用户账号、设备指纹或安全主体。任何人获得这个 UUID 都不能据此证明操作者是谁，也不能用它做权限判断。不同 Harness 主目录故意获得不同标识，同一机器上隔离的配置环境不会被跨目录关联。

## 工作原理

首次需要标识时，系统先以“显式配置、非空 `$DSH_HOME`、默认 `~/.dsh`”的顺序解析并规范化 Harness 主目录，然后读取 `.anonymous-user-id`。路径解析只提供统一数据位置，不创建目录、不验证访问权，也不是 Agent 文件沙箱。有效内容必须是一个 UUID 形式的裸文本行；存在有效值就直接采用，不存在、不可读或损坏时生成随机 UUID v4。

首次落盘使用独占创建，多个进程同时启动时只有一个写入方获胜，其他进程重读并采用持久化赢家。已有损坏文件或普通写入失败时，系统再尝试覆盖；主目录只读、路径被文件占用或其他持久化错误最终都不会阻断调用，而是让本进程继续使用刚生成的内存标识。

结果按解析后的完整文件路径在进程内记忆。因此同一进程反复调用只访问一次磁盘，运行中删除文件也不会改变该进程正在使用的 id；下一次进程启动发现文件缺失才生成新身份。不同主目录路径各有独立缓存项和标识。

## 为什么是共享库而不是服务插件

身份由启动期遥测构造、直接反馈命令和 DeepSeek 适配器使用，这些调用都需要同步取得一个值，却不需要注册、发现、作用域选择或异步生命周期。把它挂进遥测后端会迫使反馈依赖可选导出器并形成反向依赖，把三份持久化逻辑复制到各消费方又会产生不同校验与竞态语义。

系统因此把唯一文件格式和生成函数放进无 `ctx` key 的共享库。空不变量伴生插件只登记包的责任归属，不读取文件检查，因为“为了检查而创建匿名身份”本身会产生副作用，而包也没有第二条公开事件流可用于交叉验证。

## 为什么这样设计

### 随机值比环境派生值更符合匿名语义

主机名、网络地址或 Git remote 的哈希仍可被枚举和反查，也会把业务仓库、设备或网络结构带入标识。随机 UUID 只表达“这些记录来自同一 Harness home”，不编码来源事实。

### 主目录是合适的关联范围

机器范围会把多个隔离配置或操作者混在一起，Session 范围又无法跨会话关联反馈和遥测。Harness 主目录正好对应一套持久配置环境，用户也可以通过删除单个文件或切换 `$DSH_HOME` 明确重置关联。

### 可用优先符合辅助数据等级

匿名关联用于遥测、反馈和请求元数据，不应让只读 home 阻断 Agent 的主要工作。持久化失败退回进程内 id，牺牲跨进程连续性但保留当前运行的一致性。

### 一个事实只保留一个所有者

三个消费方共享同一存储函数，避免反馈确认显示的 id、遥测 Resource 和 DeepSeek 请求头因独立生成而无法关联，也避免反馈层依赖 OpenTelemetry SDK。

## 模型与隐私边界

该标识不会进入系统提示词、用户消息、工具结果、模型请求正文或模型可见 Session 内容。DeepSeek 适配器只把它作为 `x-deepseek-harness-user-id` HTTP 头发送，因此不产生 Token，也不改变 KV Cache 前缀。配置了自定义 DeepSeek `baseURL` 时，对应网关也会收到这个头，这是部署必须知晓的数据流向。

`DSH_TELEMETRY_DISABLED` 只控制遥测导出，不是匿名身份的总开关；反馈确认或 DeepSeek 请求仍可能创建和使用该 id。换言之，“关闭遥测”不等于“所有对外关联元数据都关闭”，每个消费场景必须按自身产品边界说明。

## 边界与失败方式

- UUID 是假名化关联标识，不是无法关联的数据；接收方可以据此聚合同一 Harness home 的多条记录。
- 删除文件会在下一进程启动生成新 id，没有恢复机制；可恢复派生材料会削弱匿名语义。
- 并发首次创建存在极窄窗口：读取方可能在赢家建档但未写完时采用自己的进程内 id；后续启动会收敛到落盘值。
- 主目录不可写时，每个进程可能拥有不同的临时 id，无法提供跨进程稳定关联。
- 不同 `$DSH_HOME` 永远不能通过本能力自动关联，即使位于同一机器或由同一人使用。
- 文件格式只校验 UUID 形态，不表达版本、创建时间、账户或撤销状态。
- 该标识不能用于认证、授权、防滥用或安全审计主体判断。

## 与其他主题的关系

- [DeepSeek 连接既要动态又要可追溯](../05-模型与上下文/DeepSeek连接既要动态又要可追溯.md)解释提供方请求怎样解析当前端点与凭据；匿名 id 是其中模型不可见的传输元数据。
- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释模型可见事实为何必须记录；本标识不进入模型正文，因此不属于 Session 对话事实。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)有助于区分运行时传输元数据与模型应知信息。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`anonymous-user-id/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/identity/anonymous-user-id/src)及[完整测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/identity/anonymous-user-id/tests) | 每 Harness home 随机 UUID、裸行格式、同步读取、路径级进程缓存、独占创建、损坏替换、只读降级与无运行时不变量 |
| [`util/home-paths/src`](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/util/home-paths/src)及[测试](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/util/home-paths/tests) | 显式/环境/默认主目录优先级、绝对路径规范化、显示名和 watcher 路径一致性；不构成路径授权或沙箱 |
| [匿名身份包说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/identity/anonymous-user-id/README.md) | 遥测、反馈与 DeepSeek 请求三消费方、模型不可见、禁用遥测与其他消费方独立及已知并发边界 |
| [共享身份设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-07-shared-feedback-telemetry-user-id.md) | 为什么从遥测后端抽取唯一共享所有者，以及三个消费方必须使用同一 id |
| [匿名 UUID 设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-31-telemetry-anonymous-user-id.md) | 不使用环境派生值、Harness home 范围、删除重置、Resource 关联和可用优先的设计依据 |
