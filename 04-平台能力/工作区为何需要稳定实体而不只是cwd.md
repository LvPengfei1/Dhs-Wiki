---
title: 工作区为何需要稳定实体而不只是 cwd
page_type: principle
status: verified
updated: 2026-08-15
source_scope:
  - ../../packages/workspace/
---

# 工作区为何需要稳定实体而不只是 cwd

## 本页回答什么

目录路径可以说明一次 Session 在哪里执行，却不能表达用户是否把该目录登记为工作区、工作区叫什么、多个工作区如何排序、哪些 Session 以什么顺序归入其中，也不能安全定义“删除工作区”的含义。本页解释 DeepSeek Harness 为什么把 Workspace 建模为宿主侧持久实体，而不是从 `cwd` 临时计算的界面分组；稳定身份、规范路径、会话账册、一次性历史引导、归档和故障恢复又怎样共同工作。

## 业务位置

Workspace 是“用户登记过的一个现有目录”在 Harness 中的持久记录。它包含稳定 id、规范目录路径、显示标题、创建与更新时间、手工维护的 Session 候选顺序，以及整个注册表的工作区顺序。它服务于宿主 API 和界面中的工作区列表、会话分组、拖动排序、删除注册与归档展示，不属于 Agent Loop 的决策主干。

模型看不到 Workspace 注册表：这个能力不注册工具、不注入系统提示词、不写 Session 事件，也不把记录带入模型请求。因此它没有直接 Token 或 KV Cache 成本。Agent 真正用于文件、Shell、LSP 等能力的执行目录来自自身 `SessionHeader.cwd`；Workspace 只帮助宿主创建和组织这些 Session，不能替代 Session 的运行事实。

## 三种容易混淆的“工作目录”

| 概念 | 负责回答的问题 | 所有者 |
|---|---|---|
| Workspace 记录 | 用户登记了哪个目录、如何命名和排序、哪些 Session 被显式归组 | `ctx.workspaceRegistry` 的持久领域状态 |
| Session 的 `cwd` | 该 Session 创建时属于哪个目录语境 | 不可变 `SessionHeader` |
| 执行世界中的路径 | 文件、命令、LSP 进程实际在哪个文件系统和进程环境中解析 | 对应能力提供方及 Session 运行时 |

这三者可以指向同一目录，却不能合并成一个字段。只存 `cwd` 会丢失空工作区、显示标题和人工顺序；只存 Workspace id 会让 Session 离开注册表后失去执行目录；只看宿主进程当前目录则无法正确恢复跨工作区 Session。当前设计让 Workspace 负责组织关系，Session 负责自身运行事实，各执行能力再在自己的执行世界中落实路径。

## 身份为何由 UUID 与规范路径共同组成

Workspace id 是创建时生成的 UUID，并在记录生命周期内保持稳定；路径使用 `fs.realpath` 解析为绝对规范值，消除尾部斜杠、`..` 和符号链接别名。规范路径是“是否同一个目录”的唯一判定口径，同一路径的重复创建会幂等返回原实体，并保留原标题；id 则是排序锚点、客户端引用和删除目标，不因路径表示被规范化而变化。

路径不能直接充当 id，因为路径表示会被规范化，目录也可能暂时移走；标题更不能充当身份，因为它只是可变显示信息。当前实现允许不同规范路径拥有相同标题，包括常见的 `/a/app` 与 `/b/app`。界面和协议必须始终按 Workspace id 操作，需要区分时再展示完整路径。`docs/subsystems/workspace.md` 中“新记录不能与现有标题重复”的单句已与当前实现、包 README、测试和已实施的同名目录决策不一致，本页按当前代码与测试采用“标题可重复、规范路径唯一”的现行行为。

创建只接纳已经存在的目录：路径不存在时保留原始 `ENOENT`，指向普通文件时也拒绝。Workspace 不负责新建目录，因此“选择或创建文件夹”属于更上层的交互流程；注册表只在目录事实已经成立后登记它。目录后来消失时，`status()` 返回 `missing-dir`，但不自动删除或改写记录，因为目录可能只是暂时移动、挂载缺失或权限不可用。

## 会话归属为何需要“双重证据”

Workspace 持久保存一个有序 `sessionIds` 候选账册，但对外返回的成员必须同时满足两项：id 在该账册中，且对应 Session 头部的 `cwd` 经同一 `realpath` 规范后等于 Workspace 路径。前者表达显式归属和人工顺序，后者证明该 Session 的不可变运行目录没有与工作区冲突。

仅凭 `cwd` 自动归组会把 CLI、TUI、Headless 或其他非 Workspace 入口创建的 Session 悄悄收编，也无法表达人工顺序；仅凭账册又会在持久介质被手工修改、Session 头丢失或目录漂移时展示错误归属。双重证据使“目录相同但未登记”的 Session 保持在 Ungrouped，也会把头部缺失、cwd 无效或路径不匹配的候选同步过滤掉。下一次受理的 Workspace 变更会把这些无效候选持久剪除。

同一个 Session 出现在两个 Workspace 账册、两个记录声明同一规范路径、已初始化顺序重复或引用不存在记录，都会在启动时明确报错，而不是猜测修复。归属的唯一权威仍是 Workspace 账册，`cwd` 是验证条件而非第二套自动所有权；这正是系统能够同时保留显式组织和运行事实一致性的原因。

## 新 Session 怎样进入 Workspace

```mermaid
sequenceDiagram
  participant UI as "宿主/界面"
  participant WR as "Workspace 注册表"
  participant SP as "Session 持久层"
  participant S as "新 Session"
  UI->>WR: 选择 Workspace
  WR-->>UI: 返回规范 path
  UI->>S: 以该 path 创建 Session
  S->>SP: 持久化不可变 header.cwd
  UI->>WR: attachSession(sessionId)
  WR->>SP: 读取实时或持久 header
  WR->>WR: 规范 cwd 并与 Workspace.path 比较
  WR-->>UI: 验证成功后前置到账册
```

注册表不替 Session 决定 cwd。宿主先从所选 Workspace 取出路径，再创建 Session，使该路径进入不可变头部，最后调用 `attachSession` 重新验证已存事实并登记归属。未知 Session、无 cwd、不可解析或非目录 cwd、路径不匹配都在写入前拒绝；同一个已登记 id 重复 attach 则幂等完成。

新 attach 的 Session 放在账册最前，显式 `insertSessionBefore` 才改变手工顺序，Session 活动时间不会重排它。工作区自身也有独立的持久顺序，新建记录前置，拖动使用类似 DOM `insertBefore` 的语义。这样启动历史、用户排序与“最近活跃”不会混成一个不断跳动的排序规则；界面若要提供按最近更新查看，应作为自己的派生视图处理。

## 为什么首次启动可以按 cwd 引导，之后却不能

旧数据只有 Session 头部，没有 Workspace 实体。注册表第一次成功启动时会读取 `SessionPersistence.list()` 的轻量头部，只用 `id`、`cwd` 和 `createdAt`：有效 cwd 按规范路径分组，组内 Session 与工作区组都按新到旧初始化；它绝不读取事件正文。`initialized` 标记最后写入，所以中途失败后可以复用已写的部分记录并安全重试。

这个推导只发生一次，是从旧世界迁移到显式实体的引导策略，不是永久归属规则。初始化标记写入后，新出现的 cwd-only Session 保持 Ungrouped，必须经 `attachSession` 才成为成员；一个真正初始化过的空注册表也不会在重启时把后来 Session 自动收编。否则每次重启都会重新解释用户已经明确组织过的状态，空工作区、删除结果和人工顺序都无法稳定。

`storageDomain` 与 `sessionPersistence` 因而都是强制启动依赖。持久层暂时不可用时，插件保持未就绪，不能把“无法读取历史”误判成“历史为空”并写下不可逆的初始化标记。

## 归档与删除为何不改变 Session 本体

归档是注册表全局的 `archivedSessionIds` 集合，覆盖所有工作区和 Ungrouped 展示。归档只让 Session 从分组、搜索和列表等界面投影中消失，日志与 Workspace 账册槽位仍保留，未来取消归档便能恢复原位置。因为 Ungrouped Session 没有 Workspace 实体，归档事实必须放在注册表全局状态，而不能放进某个工作区记录。

删除 Workspace 也只删除注册记录、工作区顺序项和该记录携带的会话账册。它绝不删除目录、用户文件、实时 Session 或持久日志；原成员随即成为 Ungrouped。重新登记同一路径会得到新 Workspace id，也不会自动恢复旧账册。这条边界来自所有权：Harness 只拥有“登记记录”，没有证据证明它创建或拥有用户目录，Workspace 也不是 Session 持久层的父对象。

因此“删除工作区”“归档会话”“删除会话日志”和“删除目录”是四种不同业务动作。当前 Workspace 包只实现前两种中的注册删除与归档记录，不能把非破坏性的组织操作包装成数据销毁。

## 持久变更怎样应对并发与中断

注册表的创建、删除、重排和归档通过一条操作链串行化；实体内部的标题、attach、detach 与 Session 重排则在领域写链的当前槽位上决定，避免并发调用依据过期快照做出两个互相覆盖的决定。无变化操作不重写持久介质，也不制造更新时间或变更事件。

创建和删除都要同时改变记录表与全局顺序，而底层没有跨记录事务。系统在两次写入可能分叉前先持久化 `pendingMutation`，启动时只完成标记明确指出的那次操作：中断创建回滚记录，中断删除完成删除，再清除标记。没有标记的表与顺序不一致仍被视为来源不明的损坏并失败关闭，因为孤立记录本身不能证明应该保留还是删除。

内存实体缓存必须与持久表同步：记录写入时缓存中已经存在对应实体，删除事件发生前缓存必须先停止发布它。包自有运行时不变量监听领域变更并检查这条关系，能发现绕过注册表的写路径。写失败时，已发布的实体快照保持上一次成功值；删除表失败会恢复原顺序和缓存，避免界面收到一个并未真正提交的删除。

## 为什么这样设计

### 用实体表达用户意图，而不是反复猜测

目录相同不等于用户已经登记、归组或排序。显式实体能表示空工作区、稳定标题、人工顺序和删除后的 Ungrouped 状态，这些都无法从 Session cwd 完整推导。

### 让身份、运行事实与展示政策各有一个所有者

Workspace id 拥有引用身份，规范路径拥有目录唯一性，Session header 拥有运行 cwd，Workspace 账册拥有归属顺序，归档集合拥有隐藏政策。每项事实只有一个可写权威，其他字段只用于验证或派生，减少双写和竞态。

### 用最小破坏边界保护用户数据

Workspace 是对现有目录的登记，不是目录所有权证明；Session 日志也是独立持久对象。删除记录只撤销登记，符合对象真正拥有的范围，也为未来分别设计 Session 删除和文件系统删除留下明确入口。

### 把自动推导限制在迁移时刻

一次性头部引导解决旧数据没有 Workspace 的兼容问题，初始化后转为显式 attach，避免系统永久用启发式覆盖用户组织结果。只读头部而不加载事件正文，也让大规模历史启动成本与对话长度解耦。

## 边界与失败方式

- Workspace 不向模型提供工具或提示，也不改变 Agent 的能力权限；登记一个目录不会授予对该目录的读写或执行权。
- 规范路径要求目录在创建、解析和 attach 验证时真实存在；目录暂时消失时成员投影可能被过滤，记录本身仍保留。
- 头部索引在启动时建立，attach 遇到未缓存 id 时刷新；另一个进程删除 Session 或损坏 cwd 的变化，可能要到下次刷新或重启才被完整观察。
- 归档当前只有隐藏记录，没有取消归档界面；这是可恢复性基础，不等于已经提供恢复操作。
- 删除 Workspace 会丢失该记录的标题、工作区顺序位置和手工 Session 顺序；目录与 Session 历史虽保留，重新登记不会自动重建这些元数据。
- 当前没有跨进程写入协调；单进程内操作链不能替代多进程锁或变更订阅。
- `title` 仍是底层 `create` 的可选参数，但当前生产添加路径已不再传入自定义标题；它是待简化接口，不应被误写成主要创建流程。

## 与其他主题的关系

- [会话是事实账本](../02-Agent运行机制/会话是事实账本.md)解释 Session header、事件日志和回放为何拥有 Agent 可见事实。
- [终端位置为何只是环境快照](../05-模型与上下文/终端位置为何只是环境快照.md)说明执行环境提示与持久 Workspace 实体的区别。
- [文件行动为何要求先观察再原子变更](文件行动为何要求先观察再原子变更.md)说明 Session cwd 怎样成为文件行动的解析起点，以及登记工作区为何不等于获得写入授权。
- [运行时不变量为何由业务所有者定义](运行时不变量为何由业务所有者定义.md)解释 Workspace 包为何自己检查缓存与持久表的关系。
- [提示词组装与事实归属](../03-系统提示词/提示词组装与归属.md)解释模型不可见的宿主状态为什么不应混入系统提示词。

## 源码证据

| 来源 | 支持的结论 |
|---|---|
| [`workspace/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/src/index.ts)及[完整注册表测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/tests/workspace.spec.ts) | 稳定 id、规范路径、一次性头部引导、顺序、归档、串行操作、显式恢复标记、损坏拒绝和删除语义 |
| [`workspace/src/entity.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/src/entity.ts)、[`types.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/src/types.ts)及[`paths.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/src/paths.ts) | 双重成员证据、attach 验证、持久剪枝、实体快照、状态检查与唯一路径口径 |
| [`workspace/src/spec.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/src/spec.ts) | 工作区记录、全局顺序、初始化、归档集合和待处理变更的持久结构 |
| [`workspace/src/invariant.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/src/invariant.ts)及[不变量测试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/tests/invariant.spec.ts) | 缓存与持久表的在线一致性关系及绕过注册表写入的失败归因 |
| [Workspace 子系统说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/workspace.md)及[包参考](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/README.md) | 宿主侧能力、模型零影响、路径与成员语义、历史引导、删除和已知限制的当前参考；标题唯一性冲突按实现校正 |
| [Workspace UI 产品流](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-25-workspace-ui-product-flow.md) | 显式实体、头部引导、首次发送创建顺序、界面对象身份、持久/派生排序和 Ungrouped 设计理由 |
| [注册删除决策](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-27-workspace-registration-deletion.md)、[全局归档决策](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-07-31-session-archive-global-set.md)及[同名目录决策](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/bug-fix/2026-07-31-same-basename-workspace-adoption.md) | 非破坏删除、归档与账册分离、规范路径唯一和标题可重复的现行理由 |
