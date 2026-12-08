# 当前Plan编写约定

总需求在docs/product/execution-prd.md，任务与DAG在docs/issues/README.md。优先按已满足依赖选一个Issue，只在开始该Issue时细化其Plan，不一次预写所有业务实现。

小改动在Issue正文列步骤即可；跨模块任务使用docs/plans/PU-编号.md。文件至少包含：

1. 当前Issue链接、基线SHA、前置依赖与已具备证据。
2. 本轮用户能完成什么，保留什么兼容边界。
3. 真实现状与复用模块，拟新增路径单独标明。
4. 按依赖排列的实施步骤和每步交付物。
5. 对应AC、最少检查命令、明确预期及未运行项。
6. 涉及数据时的备份/恢复；最终本地改动与实际结果。

第一轮安排见docs/plans/ROUND-1.md；目录治理任务见docs/plans/PU-00.md。复杂业务Plan形成可审查结果后再按授权实施；用户已授权按依赖完整本地开发全部Issue；当前本地实现与检查见docs/development/implementation-report.md，未提交或结项。

开发和提交方式以AGENTS.md及docs/development/workflow.md为准：本地单份main，用户确认本次提交后再commit/push。历史分支与旧阶段Plan不参与本轮调度。

## 当前界面专题

2026-12-07 用户确认全站界面计划，并明确选择独立本地分支 codex/ui-workspace-refresh，完整保留此前未提交内容；本任务中替代旧的本地main开发约定。已执行计划、真实Issue、功能映射及验收见 docs/plans/UI-REFRESH.md。用户界面验收前不提交、推送或关闭Issue。
