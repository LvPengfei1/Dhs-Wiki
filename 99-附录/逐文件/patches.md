# patches 逐文件覆盖

本页由 `wiki/_ops/build-source-inventory.mjs` 生成。它是机器清单的可读派生视图，不承担业务结论。

| 文件 | 来源类型 | 要求 | 状态 | 业务主题 | 说明 |
|---|---|---|---|---|---|
| [patches/node-pty@1.1.0.patch](https://github.com/deepseek-ai/deepseek-harness/blob/master/patches/node-pty@1.1.0.patch) | configuration | required | synthesized | 04-平台能力/产品形态为何由Bundle组合而不是启动器硬编码.md | 已读取；为 SEA/Python 运行时部署的 node-pty spawn helper 解析提供载体路径，不决定 Agent 终端权限、模型上下文或实际执行结果。 |
