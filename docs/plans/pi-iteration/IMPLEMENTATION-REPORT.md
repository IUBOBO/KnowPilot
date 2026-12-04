# 本轮代码交付与验收证据

检查时间：2026-12-04T18:44:47+08:00。仓库 IUBOBO/KnowPilot，集成分支 `codex/pi-iteration-integration-125-139`。main 复核为 `8d19eee6e3e684160c73c586f1589fe11a7083c6`；代码测试提交 `3f93e556543c28ebe5ceced08844feebcbcc42ec`。最终文档提交不会改变已验证代码。发布映射另见 evidence/PI-15/publication.json。

代码与自动检查已完成，等待用户真实本地库网页审查。未合入 main，未创建 PR，所有 Issue 保持开放。用户已明确在代码全部完成后再提供本机目录、数据库和执行环境。

## 各 Issue 交付

| Issue | 已实现 | 证据与边界 |
|---|---|---|
| [#125](https://github.com/IUBOBO/KnowPilot/issues/125) / PI-01 | 冻结离线夹具、接口与回归基线 | 24 条合成用例；人工 gold / 语义评测保留未验证 |
| [#126](https://github.com/IUBOBO/KnowPilot/issues/126) / PI-02 | Pi Core/AI/Durable/Chord 1.8.0 与 TypeBox 1.3.27 适配 | 类型检查、旧工具/整理/续跑回归 |
| [#127](https://github.com/IUBOBO/KnowPilot/issues/127) / PI-03 | 最终请求前输入估算、输出预留与累计预算 | 42 项旧预算断言；真实请求账本与延迟用量校正 |
| [#128](https://github.com/IUBOBO/KnowPilot/issues/128) / PI-04 | v61 业务映射、私有 SQLite 分区和投影幂等 | 按业务库/用户/主题隔离；联合备份/恢复 |
| [#129](https://github.com/IUBOBO/KnowPilot/issues/129) / PI-05 | 实际 Durable Harness 执行与稳定 requestId | 并发重复只有一个真实替代上游调用，异文同键冲突 |
| [#130](https://github.com/IUBOBO/KnowPilot/issues/130) / PI-06 | 断线与取消分离、进程重启显式恢复、旧引擎分流 | SIGKILL 后恢复；启动标记暂停；取消不被新问题带起 |
| [#131](https://github.com/IUBOBO/KnowPilot/issues/131) / PI-07 | 来源版本/内容指纹、权限与最终模型外发门禁 | 原文及派生记忆失效拦截；宿主 onPayload 为强制门禁 |
| [#132](https://github.com/IUBOBO/KnowPilot/issues/132) / PI-08 | 私有主题列表与服务端全量分页历史 | 32 条历史、分页、刷新与 360px 浏览器检查 |
| [#133](https://github.com/IUBOBO/KnowPilot/issues/133) / PI-09 | 结构化候选记忆、主题内 FTS 召回与对象澄清 | 类别、别名、条件、来源、已查进展、缺口与预算引用；无可靠对象先澄清 |
| [#134](https://github.com/IUBOBO/KnowPilot/issues/134) / PI-10 | 记忆查看、来源打开、修正、停用及修订冲突 | 修正后依赖摘要失效；409 冲突与留存说明 |
| [#135](https://github.com/IUBOBO/KnowPilot/issues/135) / PI-11 | 确定性的受控研究状态压缩 | 两项资助、否定条件、来源版本和候选等级不被提升或截断 |
| [#136](https://github.com/IUBOBO/KnowPilot/issues/136) / PI-12 | reviewId / parentRunId / requestId 关联与费用去重 | 重复请求复用，未知价格为 null，管理员 Trace 显示关联及已知小计 |
| [#137](https://github.com/IUBOBO/KnowPilot/issues/137) / PI-13 | 复核状态持久化与摘录/语义判定分离 | 过期/失败/取消状态，现有及补读来源可打开 |
| [#138](https://github.com/IUBOBO/KnowPilot/issues/138) / PI-14 | 默认关闭的有限原范围补读试点 | 替代模型验证 2 次请求 / 2 次补读 / 35 秒 / 合计输出 3600 上限；真实收益未验证 |
| [#139](https://github.com/IUBOBO/KnowPilot/issues/139) / PI-15 | 集成回归、迁移、联合恢复与本地启动器 | 真实 v60→v61、恢复旧 schema、新目录恢复与持久任务重放 |

## 自动检查

环境：Linux、Node 24.22.3、真实 node:sqlite 与 Pi Durable SQLite，替代模型，Chromium 158 / Playwright 1.57.0。干净 clone 中 `npm ci --ignore-scripts` 安装 366 个包成功，没有手工复制原生包；随后 21 个主体命令全部退出 0。实际命令、耗时与对应 SHA 见 [verification.json](evidence/PI-15/verification.json)。浏览器命令使用 KP_UI_PLAYWRIGHT、KP_UI_BROWSER 指向可用安装；截图保存在同一目录。

| 命令 | 结果 |
|---|---|
| `npm ci --ignore-scripts`（独立干净 clone） | PASS |
| `node --import tsx apps/web/tests/verify-pi-research.mjs` | PASS / 7.97s |
| `node --import tsx apps/web/tests/verify-review-flows.mjs` | PASS / 8.52s |
| `npm run typecheck` | PASS / 24.19s |
| `npm run verify-answer-review -w @knowpilot/server` | PASS / 2.19s |
| `npm run verify-auth -w @knowpilot/server` | PASS / 5.77s |
| `npm run verify-budget -w @knowpilot/server` | PASS / 3.04s |
| `npm run verify-citations -w @knowpilot/server` | PASS / 0.83s |
| `npm run verify-context -w @knowpilot/server` | PASS / 0.92s |
| `npm run verify-document-ingest-jobs -w @knowpilot/server` | PASS / 5.99s |
| `npm run verify-durable -w @knowpilot/server` | PASS / 2.03s |
| `npm run verify-eval -w @knowpilot/server` | PASS / 2.76s |
| `npm run verify-journal -w @knowpilot/server` | PASS / 0.72s |
| `npm run verify-knowledge -w @knowpilot/server` | PASS / 3.77s |
| `npm run verify-live -w @knowpilot/server` | PASS / 0.88s |
| `npm run verify-organize -w @knowpilot/server` | PASS / 3.75s |
| `npm run verify-pi-baseline -w @knowpilot/server -- --report docs/plans/pi-iteration/evidence/PI-15/fixture-report.json` | PASS / 2.79s |
| `npm run verify-pi-iteration -w @knowpilot/server` | PASS / 5.73s |
| `npm run verify-resume -w @knowpilot/server` | PASS / 7.07s |
| `npm run verify-rewrite -w @knowpilot/server` | PASS / 0.82s |
| `npm run verify-trace -w @knowpilot/server` | PASS / 4.27s |
| `npm run build -w @knowpilot/web` | PASS / 1.22s |

`verify-pi-iteration` 包含实际强制终止子进程、重开 Harness、取消、投影故障重放、最终发送前来源撤销、延迟用量校正、开关回退、真实 v60 schema 迁移及联合恢复。模型请求始终使用替代实现，不把工程断言作为语义质量证据。

旧上传/删除、知识人工确认、Trace、期刊、整理与检索工具均运行了相关回归。基线夹具保留 24 条合成案例，最终 fixture 报告没有把它们升级为人工 gold 或真实模型评测结果。

## 实现决策

- Pi 使用本次实际选用的 1.8.0；package.json 使用兼容范围，package-lock 保证本次结果可重现。Durable 仍是 experimental，实际接口与 PRD 参考 1.7 有差异，按已安装实现验证。
- 按业务库、用户和主题分区，消除 Harness 调度一个会话时带起别的暂停主题的风险。任务空闲后释放写锁；HTTP 断开不终止在途执行。
- Pi 扩展钩子异常可能被 SDK 记录后跳过。来源与权限门禁放在宿主模型传输 onPayload，并通过最终发送前撤销来源的故障注入验证。
- 受控压缩保留结构化研究状态，禁用 SDK 自动后台压缩，不额外自动付费。状态过长会明确要求整理或拆分，不静默删掉条件。
- v61 仅新增业务投影、私有记忆、复核身份及账本。既有用户、存储、RAG、权限和人工知识确认流程复用；没有添加多 Agent 或组会功能。

## 本地审查、PR 和回退

按 [LOCAL-REVIEW.md](LOCAL-REVIEW.md) 使用现有数据库启动、审查和恢复。启动器拒绝不存在的库，迁移前联合备份，沿用现有模型和上传目录配置。

待用户网页确认后创建 PR：先提交 #125 的独立离线基线，再提交其余节点的统一集成变更，并逐 Issue 附验收证据。共享 v61 迁移和问答协议作为同一发布单元，避免部署中间迁移版本。PR 审查说明严格使用用户模板；此文档不是 PR，也不是合入批准。

`PI_RESEARCH_ENABLED=0` 保留历史和临时问答；补读试点默认关闭。回退旧代码需要恢复升级前的业务库与 Durable 备份到新目录，保留当前增量库，不用旧代码直接打开 v61。上传原件与模型文件不在 SQLite 联合包中，保留原目录。

## 未验证与保留待办

- Windows 本地真实数据库、文件权限、真实上传资料与长时间运行：NOT_RUN；由用户提供环境后继续，跟踪 #139。
- 真实模型的正确完成率、误判支持率、P50/P95 与真实增量费用：NOT_RUN；不得默认开启补读，跟踪 #138、#139。
- 24 条合成夹具的人工 gold 审核：NOT_RUN；不能据此宣称语义评测通过，保留 #125、#139 待办。
- Cloudflare、其他 Runtime、真实设备与生产部署：NOT_RUN；本轮验证 Node 本地服务。
- 时长每 2 秒保存一次，硬退出可能少记不足一个周期；未结算上游请求继续占用预留 Token，费用保持未知。

所有未验证项保持待办，未用“应该可以”替代证据。

Linux 安装补充：锁文件补齐六个已使用版本的 Linux 可选原生包及 registry integrity，未更换其版本；在独立干净 clone 中重新运行全套检查通过。Windows 安装仍待本机验证。

## 发布证据

测试代码已发布为 [0d78d63c3ba3f81f5ab251754811a3059806ad87](https://github.com/IUBOBO/KnowPilot/commit/0d78d63c3ba3f81f5ab251754811a3059806ad87)。本地实际测试提交与 GitHub 提交逐节点 tree SHA 相同，映射见 [publication.json](evidence/PI-15/publication.json)。GitHub 提交元数据改变 SHA，源代码树保持一致。集成分支已推送；此刻仍未创建 PR。

## 2026-12-05 用户验收与合并授权

用户已确认当前本地网页实测无问题，并明确授权合并 main 及同步本地。按原交付顺序先合并 #125 的独立离线基线，再合并 Pi 持久科研与记忆的统一发布单元；#141 原件路径兼容和 #140 阅读布局分别提交修复 PR。此次不自动关闭 Issue。

本地 Windows / Node 22.23.2 / Edge 已补验：v60→v61 备份恢复、持久任务恢复及 40 项集成断言、主题历史与记忆、复核/预算/权限/Trace、现有问答/阅读器/PDF 回归。跨代码目录复用真实库的原件问题由 #141 修复；真实库副本 25 份原件 HTTP 200 且内容哈希一致，问题 PDF 17 页、第 3 页可读；本机库 v61 完整性正常、外键问题 0，用户数据保留。详细结果见相应修复计划和本地验收记录。此前章节是交付时的历史快照，以本补充的验证范围为准。

本提交仅补充 Windows 子进程路径 fileURLToPath 的兼容性，未改变 Agent 业务行为。真实模型语义质量/费用、24 例人工 gold、长期运行、其他部署环境仍未验证；补读默认关闭，不因网页验收而提升这些证据等级。合并前复验的实际命令与结果记录在本地交付记录，合并后按最终 SHA 再验。
