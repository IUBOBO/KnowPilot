# KnowPilot 研究可靠性验收

2026-12-10 至 12-11，上海时间。五项修复均已落到当前工作区。两份论文的产品流程前后均能完成。可复现的差异出现在需要主动补读和恢复的场景，包括遗漏第二份原文、暂停后重复检索第一批，以及只缺一份资料时误报整题无资料。外部生成请求 **0 次**，模型费用 **US$0**。

## 同条件对照

基线是本次启动时的工作区快照，包含上一轮未提交的三处改动。其 Git 基点是 `86e0134b20bb52db3647fb399f16e36bdb678bf4`。在修改前、后代码中运行同样的验收夹具。宿主为 macOS ARM64、Node 26.14.0。数据库和检索分别使用真实 PostgreSQL 与 Qdrant，Pi 生成与工具决策使用确定性模拟传输。[基点记录](../../tmp/reliability-20261210-3lRmcV/base-commit)

| 场景 | 原文引用，前 → 后 | 检索次数 | 模拟模型请求 | 耗时，前 → 后 |
| --- | --- | --- | --- | --- |
| 两份资料齐全，模型读完第一份即想提交 | 1 → 2 | 1 → 2 | 2 → 3 | 794 → 1,455 ms |
| 第一份有依据，第二份不存在 | 1 → 1 | 1 → 3 | 2 → 4 | 917 → 1,996 ms |
| 两份均无依据 | 0 → 0 | 0 → 2 | 1 → 3 | 147 → 1,404 ms |
| 2,049 份资料，暂停再恢复，唯一证据在末份 | 0 → 1 | 1 → 2 | 3 → 4 | 846 → 1,524 ms |
| 双论文产品流程，共九项检查 | 2/2 → 2/2 | 比较步骤各 1 次 | 4 → 4 | 1,771 → 1,804 ms |

前三行各版本、各场景跑三次，共 18 次，报告中位数。共享同一课题组、来源 ID 和检索索引。每次预算为 8 个模型请求、12 次工具调用、8 次查询、60,000 tokens、30 秒。齐全时两句原文分别支持 ALPHA 冷藏 12 小时和 BETA 冷藏 6 小时。缺第二份时，后两次检索均无命中，保留 ALPHA 的引文并点名 OMEGA 的缺口。两份都缺时给出无资料提示。两个负例均以 `no_new_evidence` 结束。齐全样本的停止原因为 `completed`，证据缺口为空，交付状态仍为 `partial`，未做真实模型语义核查。[逐次结果](../../tmp/reliability-20261210-3lRmcV/gap-final/results.json) · [预算、语料和源码哈希](../../tmp/reliability-20261210-3lRmcV/gap-final/summary.json)

后两行各取一次端到端测量。大库前后文本摘要一致，只有第 2,049 份资料写有“复检截止时间为周五十七点。”。恢复后的执行器追加一次检索，引文和来源 ID 均与末份原件匹配。独立检查点测试在每次限取 1 条、共 2 次查询和 24,000 证据 tokens 的预算内，基线两次均零命中，用时 864 ms，修复后由首轮零命中变为恢复后命中 1 条，用时 489 ms。覆盖范围仅限当前问题所需的授权资料。模拟请求数包含暂停前已发出的请求。[执行器基线失败](../../tmp/reliability-20261210-3lRmcV/large-library-executor-before.log) · [执行器恢复结果](../../tmp/reliability-20261210-3lRmcV/large-library-executor-after.log) · [检查点结果](../../tmp/rag-refactor/search-resume-b11c74b8/result.json)

双论文流程使用完全相同的两份 TXT 原件，语料 SHA-256 为 `de9bce8c7e86cd21288ec1e6e3b8a68fa5c2c4caf019b3c1ff0c7458c4d38664`。每次持久研究限 16 个模型请求、15 次工具调用、200,000 tokens 和 300 秒。前后均逐字引对两句。这些小样本描述当前研究路径的代价，无法估算生产 P95。[修改前九步记录](../../tmp/reliability-20261210-3lRmcV/before/tmp/rag-refactor/research-workflow-6e30146c/workflow.json) · [最终版九步记录](../../tmp/rag-refactor/research-workflow-7cf425db/workflow.json)

## 五项实施与验收

| 范围 | 实现与实测 |
| --- | --- |
| 记忆与历史 | 保存运行实际使用的记忆版本和来源，读取派生内容时重新核验。跨组、同组跨用户、同用户跨课题均受隔离。两请求并发更正同一版本分别得到 200 和 409，旧摘要正文失效。未显式引用的共享记忆被撤权后，页面、问答历史、重复提交、下一次模型输入、笔记及 Markdown/PDF 导出均隐藏派生正文。旧首轮能验证输入时可读，有授权的历史引用仍可打开。缺快照且可能使用过其他私有记忆的旧回答保留记录、隐藏正文。[真实 PostgreSQL 回归](../../tmp/reliability-20261210-3lRmcV/memory-compatibility-final.log) · [笔记与中文 PDF](../../tmp/reliability-20261210-3lRmcV/memory-note-export-final.log) |
| 问答与工具 | 同步、SSE 和恢复入口对同一已完成请求交付一致，复用不会再次生成。调用前重新检查当前身份及资源权限，仅本人读取时限定台账行。对可重试读失败逐次计费、检查预算和取消，零请求额度不会发模型请求。记忆写入的稳定回执保证运行恢复后只入库一次。[工具及故障恢复](../../tmp/reliability-20261210-3lRmcV/tools/kp-tools-final-verify-durable.log) · [本人权限实测](../../tmp/reliability-20261210-3lRmcV/tools/kp-tools-own-final.log) |
| 证据缺口 | 临时问答和持久研究都按缺失子问题、未读原文范围或剩余授权资料补查。保留已取证据、未解决问题及停止原因，区分连续无新增、预算和取消。对两个连续零命中的查询、暂时失败后重试、重试期间取消均有回归。[三种命中情形](../../tmp/reliability-20261210-3lRmcV/gap-final/summary.json) · [预算回归](../../tmp/reliability-20261210-3lRmcV/tools/kp-tools-final-verify-budget.log) |
| RAG 与引用 | 授权来源分页和进度随检查点保存，恢复时重验授权。259 来源跨组授权与撤回、2,049 来源末批引文、临时与持久执行器三类来源均通过。合成 PDF 第 3 页主规则和第 4 页例外进入同一引用上下文，另测不完整比较、缺失材料、范围预算及 FAQ 反例。PDF 采用原件、PDF.js 文字坐标和生产规范化流程，OCR 未参与本次跨页测试。[跨组授权](../../tmp/reliability-20261210-3lRmcV/ranking-authorization.log) · [跨页及范围检查](../../tmp/rag-refactor/context-1acbb24e/result.json) · [双执行器](../../tmp/rag-refactor/research-v3-c50b0c62/result.json) |
| 前端与运行 | 首页展示资料数、最近资料、可执行操作及失败原因。知识库仅在可检索时提供提问入口。问答页展示停止原因、证据条数和可用的恢复操作，刷新时重新核验已选回答和记忆。Chromium 实测桌面与 360px 布局、上传刷新、资料分页、来源范围、条件编辑和部分交付。32 条真实科研运行的历史由首屏 30 条翻至完整 32 条，刷新后能打开更正后的记忆。[页面检查](../../tmp/reliability-20261210-3lRmcV/ui-final/checks.json) · [记忆交互七项](../../tmp/reliability-20261210-3lRmcV/memory-ui-final/result.json) · [科研历史浏览器检查](../../tmp/reliability-20261210-3lRmcV/pi-research-browser-final.log) |

## 产品流程与联合恢复

1. 用合成登录会话经产品 API 上传两份论文，运行真实解析与索引任务。逐字节下载原件，比较白天拍摄准确率，核对甲 91%、乙 87% 的引文及来源。将比较结果和两份来源的版本保存为 Wiki 草稿。
2. 将研究开始时间设为前一日，关闭执行器、换新会话，从产品历史入口续研。更正限制条件，检查新一轮模型输入。跨日环节使用模拟日期。提交审核并发布 Wiki 后撤回论文甲，随后重查记忆、历史和模型上下文。[流程脚本](../../scripts/verify-research-workflow.ts) · [逐步耗时](../../tmp/rag-refactor/research-workflow-7cf425db/workflow.json)
3. 对按相同步骤完成的独立副本做协调备份。应用停止接收新工作并出具空闲回执。备份耗时 **5.172 秒**，全量恢复耗时 **5.867 秒**。核验 **153 张表的计数与值摘要、11 个文件的 SHA、1 个 Durable 分区、1 个 Qdrant 集合的 2 个点**。恢复回执生成独立的数据库和文件路径。[备份记录](../../tmp/reliability-20261210-3lRmcV/backup.log) · [恢复回执](../../tmp/reliability-20261210-3lRmcV/restored/restore-result.json)
4. 在宿主隔离服务及 Linux ARM64 Compose 环境分别打开恢复结果。通过真实 HTTP 核验应用就绪、三条研究历史、撤权后的正文屏蔽、更正记忆、原件字节、审核提案和全文检索。查询只命中仍获准的论文乙。Compose 使用 Node 22.23.2、PostgreSQL 18.7 和 Qdrant 1.20.3，启用 Secure Cookie，使用独立测试会话核对已恢复的业务。原业务部署继续服务。[恢复后的业务结果](../../tmp/reliability-20261210-3lRmcV/restored-business.json) · [最终镜像与健康状态](../../tmp/reliability-20261210-3lRmcV/compose-release-final.log) · [运行手册](operations.md)

## 回归、失败样本与未运行项

验收结束后已停止本次创建的应用与容器，保留隔离测试库、备份和恢复卷。原应用的数据库与检索就绪检查均通过。本次交付保留在当前工作区。[原应用回检](../../tmp/reliability-20261210-3lRmcV/original-app-after.json)

| 状态 | 项目与证据 |
| --- | --- |
| 通过 | 改动前和最终代码的工作区类型检查均通过。最终版 50 个服务端 `verify-*` 全部重新运行，退出码均为 0，总耗时 47.080 秒。46 项完整通过，4 项通过离线断言并跳过缺资源的可选子项。真实 PostgreSQL 工作区测试用时 0.756 秒，覆盖 30 个交错连接、RLS、授权和撤权。[逐项命令、时间与跳过原因](../../tmp/reliability-20261210-3lRmcV/regression-release/summary.json) · [最终类型检查，10.79 秒](../../tmp/reliability-20261210-3lRmcV/typecheck-release.log) |
| 通过 | Web 生产构建及 12 项成长流程回归通过。首页、知识库、来源范围等五项 Chromium 回归用时 4.2 至 9.3 秒，研究记忆交互用时 6.761 秒。科研历史分页使用真实 SQLite、API 与 Pi 执行器，四个 PostgreSQL 专用的导航和计数请求使用夹具，用时 4.147 秒。[Web 构建，0.46 秒](../../tmp/reliability-20261210-3lRmcV/web-build-release.log) · [成长流程](../../tmp/reliability-20261210-3lRmcV/growth-test.log) · [页面运行记录](../../tmp/reliability-20261210-3lRmcV/ui-final/checks.json) |
| 通过 | 桌面和 360px 的 RAG 阅读器 15 项回归用时 5.579 秒。手机可关闭解析预览并重新打开，全文只有一处文字高亮，原始 PDF 命中一个区域，原生逐字高亮为零。另验证了索引确认、查询计时和原件切换。[浏览器实测](../../tmp/reliability-20261210-3lRmcV/rag-browser-Fk4TWC/result.json) · [手机点击失败样本](../../tmp/reliability-20261210-3lRmcV/rag-browser-jOIVTm/run.log) |
| 发现失败，修复后通过 | 大库恢复漏查末份、仅本人台账读取被误拒、重复审核并发、SQLite 解析任务争抢、macOS 删除后收尾和中文 PDF 字形、旧浏览器入口失效、Linux ARM64 缺少打包器原生依赖。原断言与失败日志已保留。[末批遗漏](../../tmp/reliability-20261210-3lRmcV/large-library-executor-before.log) · [权限误拒](../../tmp/reliability-20261210-3lRmcV/tools/kp-tools-own-baseline.log) · [审核竞争](../../tmp/reliability-20261210-3lRmcV/memory-review-race-failure.log) · [字形失败](../../tmp/reliability-20261210-3lRmcV/memory-pdf-glyph-failure.log) · [镜像构建失败](../../tmp/reliability-20261210-3lRmcV/docker-build2.log) |
| 未运行 | 真实外部生成 6 例 × 2 次。沿用外部预算 US$0。引用正确表示能逐字定位及核对本次合成样本，真实模型回答质量仍待实测。 |
| 未运行 | 历史 12 文档 40 题全量金标、100 页 Docling/RapidOCR 压力、真实 BGE-M3 与重排性能。本机缺冻结金标清单、对应权重和锁定的解析环境。服务端四项跳过分别涉及 Deeplabv3 PDF 样本、两项 BGE-M3 子项及重排权重。历史 Recall 或 P95 未计入此次数据。[金标预检](../../tmp/reliability-20261210-3lRmcV/frozen-gold-preflight.log) · [历史评测条件](rag-acceptance.md) |

复测时从仓库根目录运行 `npm run typecheck`、`npm run build -w @knowpilot/web`、`npm run verify-durable -w @knowpilot/server`。研究流程使用专用的空 PostgreSQL 测试库和本地 16433 的独立 Qdrant，把 `KNOWPILOT_RAG_TEST_RESTORE` 指向该测试库的恢复目录后，运行 `node --import tsx scripts/verify-research-workflow.ts`。大库暂停恢复使用同类隔离环境，运行 `node --import tsx scripts/rag-search-resume-check.ts`。[大库复现脚本](../../scripts/rag-search-resume-check.ts)
