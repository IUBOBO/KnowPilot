# KnowPilot 平台升级路线

本轮平台、RAG 与界面工作的开发基线为 main `e8e69813400259df2bb9d5dfc1bebb24dc64393a`。下表记录各阶段的本地里程碑。2026-12-08 的发布范围、已验收项和待验收条件见 [GitHub 交付核对表](docs/development/release-20261208.md)。

| 阶段 | 状态与证据 |
|---|---|
| PU-00 / ENV-01 | 独立整洁副本、主线快照和 E 盘共享工具；原生 PG/Qdrant 持久化运行；未更新 Windows |
| PU-01–06 | 多课题组 RLS、异步 PG 迁移、Durable 身份、outbox、解析/分块预览、三类来源检索与来源链归组已接线 |
| PU-07–12 | Wiki/FAQ 草稿审核、规则直答与 RAG、全站导航/工作台/阅读器、QQ 官方回调与授权投递状态机已接线 |
| PU-13 | 协调停写、含 Durable 的联合备份/隔离恢复、切换后增量导出实测通过；生产 Compose 提供但未运行 |
| PU-14 | 后端关键回归、联合界面流程、32 个原入口与恢复后应用检查通过；45 项状态如实登记 |
| UX-06 #166 | 三入口及旧操作实际整合、新会话持久化、统一历史、顶部搜索与任务；本地检查完成，待用户界面验收 |
| UI-00–07 #181–#188 | 全站布局/导航/按钮与动效、知识库、研究回答及全文阅读器本地完成；34入口双宽度、14组核心及旧引用兼容通过。独立分支未提交，等待界面验收；见 docs/plans/UI-REFRESH.md |
| RAG #167（#168–#180） | OCR校准保留原始记录；原40题关键10/10、Recall/MRR/上下文1.0，P95约1.42秒；100页压力与备份恢复/数据保留通过。本实验室新会话已默认rag-v2.1，旧会话/引用保留，计时左移。待人工验收，云生成未运行。见 docs/development/rag-acceptance.md |
| 人工验收后 | 按用户反馈修复；用户明确确认提交范围后进入 main，再安排真实模型/QQ 沙箱与上线检查 |

详情：[实施报告](docs/development/implementation-report.md)、[界面验收](docs/development/ui-acceptance.md)、[任务DAG](docs/issues/README.md)。产品合同仍为 [执行PRD](docs/product/execution-prd.md)，文档中的设计阶段记录保留为历史，不覆盖实施证据。
