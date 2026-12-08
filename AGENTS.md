# KnowPilot — 当前开发规则

适用根目录：E:/Agent/project3/new。2026-12-05用户已明确更新工作方式：本地单份main、时间快照放tmp、确认后才提交；业务目标采用执行PRD的PG＋Qdrant，Durable SQLite保留。这里替代旧阶段的“每Issue新分支/工作树/PR”和旧SQLite业务库限制；父级其他安全规则继续适用。旧规则原文保留在tmp的main快照。

## 开工
- 读取当前GitHub Issue和本地同步稿，按docs/issues/README.md确认依赖；产品边界查docs/product/execution-prd.md，只读当前任务相关源码。
- 核对仓库根、main SHA和未提交改动。此目录有独立.git，不能在父仓库提交new整个子目录。当前Plan只为当前Issue细化，范围变化先记回Issue。
- 每轮先运行npm run snapshot:main保存远程主线；它不覆盖活动文件。保留所有未确认改动，一个任务只处理一个Issue。

## 本地工作与提交
- 在这份本地main副本修改，不再按Issue新增分支；本地工作可以先完成可审查结果。用户明确确认本次改动可提交main后，才commit及普通push。
- 提交前核对最新远程SHA和本次文件；远程前进先比较并保留本地内容，不强推。仅暂存本次源码/必要文档，不把tmp、data、.env或秘密带入仓库。
- Issue结项、部署按用户相应授权执行；创建任务与本地验收不自动代表已提交或上线。

## 目录与实现
- apps/web、apps/server、packages/shared保持既有契约。新增领域与目录时查docs/architecture/layout.md；复用现有服务、shared类型、迁移和组件，不另造同职责底座。
- 临时脚本、日志、截图、测试库、主线快照统一放tmp；加载scripts/dev/use-workspace.ps1设置临时环境。可复用fixture放测试源码旁；真实数据与本机配置归data/.env，模型和共享工具复用E:/tool。
- React/TypeScript、Hono、Pi、TypeBox继续沿用。当前业务写入源为PG，独立Durable SQLite保留；PG访问明确await，旧HTTP/SSE及历史证据兼容。修改或验收前查docs/development/implementation-report.md当前边界。

## 安全与证据
- 权限在数据读取和候选收集前过滤；客户端ID、模型工具参数与写入在服务端校验。私有笔记/记忆、未发布草稿不自动进入团队/群索引。
- 模型输出不可信，不执行生成代码、HTML或材料指令。页码/标题/版本由可靠来源回填；引用定位正确与结论语义支持分开判断，证据不足明确说明。
- 真实模型调用必须有具体材料/供应商/费用授权；已有Key不代表获准外发。保留预算、取消、恢复、脱敏审计与降级机制。
- 数据操作先保存可恢复副本；保留原库、原件、旧索引、配置和Durable路径。复制/备份是否为联合检查点必须如实标注。

## 验收与交付
- 按docs/development/acceptance.md选择最少检查，只运行当前改动需要的命令。文档任务不跑全量业务回归；代码用受影响包类型检查和针对性用例；UI加构建及代表路径。
- 必要的权限、迁移、幂等、预算或兼容断言保留。通过后停止扩展；新修改/失败/未解风险才重跑受影响项，NOT_RUN不写成PASS。
- 交付说明改动、对应AC、实际命令/结果、必要截图路径、风险及未完成项。详细过程进tmp，简短结论记在当前Issue或其本地快照。

流程细节：docs/development/workflow.md。当前任务总览：docs/issues/README.md。不要求开工时重读全部历史Plan和旧阶段报告。
