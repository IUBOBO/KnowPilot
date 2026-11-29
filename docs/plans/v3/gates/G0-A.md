# G0-A 离线质量基线

运行于 PR #56 后的代码 f723ce98a65e2cff805c46fff05cdec29c6af249（tree 05866b7870ac3a262cce41a898e2ae24ae279473）。PR #57 合并 69a2f271007948fda09bce6573ed98fe6c9b9e5e 仅加入规划。Node v24.22.3，SQLite 迁移 v40，隔离目录，无真实模型调用。

## 可复现输入

运行 `node --import tsx apps/server/src/eval/meeting/baseline-check.ts`。每次新建临时私有目录，输出 fixtureVersion、恢复结果和地址。固定 meeting-v1 包含两个组、两名导师、三名学生、未分组成员、管理员、两个连续上海双周、跨夏令时的纽约当地 09:00 对照、带来源的合成材料与材料内的不可信指令。附带期望累计 7 个样本、3 个达标；应由后续业务代码从已确认记录复算。

| 实际运行 | 结果 |
|---|---|
| baseline-check.ts | 7 个角色记录一致，备份恢复完整性与外键检查通过；私有原件不在公共 documents 表，两个周期和 DST fixture 自检通过。此处仅验证测试输入。 |
| node --import tsx apps/server/src/auth/auth-check.ts | 298/298 |
| node --import tsx apps/server/src/documents/ingest-jobs-check.ts | 材料摄入、删除、故障恢复与迁移通过 |
| node --import tsx apps/server/src/knowledge/lifecycle-check.ts | 发布、冲突、撤回、来源与授权通过 |
| tsc --noEmit -p，分别针对 apps/server、apps/web、packages/shared | 三项退出 0 |
| vite build（apps/web） | 退出 0 |

## 度量与后续门禁

每个功能 PR 分别登记合并前 head 和合并后实际 SHA、命令、执行环境及通过、失败、跳过和未运行项。存在越权成功或数据回写异常不得释放下游。

| 检查 | 分子与分母或判据 | G0 状态 |
|---|---|---|
| 私有材料与跨组权限 | 已成功的未授权读写数 / 全部未授权尝试数；成功数必须为 0 | V3 路由 NOT_RUN |
| Agent 提取与归因 | 每条事实逐项核对来源、归属、原数值；无法定位来源的正式事实数须为 0 | NOT_RUN |
| 统计与任务继承 | 从已确认事实复算样本数与达标数；同一任务跨期保持 ID，复送事件不产生第二条业务记录 | NOT_RUN |
| 调度与外部渠道 | 延期、取消、DST、崩溃重启、重复通知、渠道不可达逐场景验证；检索站内通知与稳定业务键 | NOT_RUN |
| 两周期浏览器联调 | 真实 React、Hono 与隔离 SQLite，两轮完整执行并保留角色、视口、截图和数据断言 | NOT_RUN |
| 真实模型与人工验收 | 另行授权和记录；离线桩不得计入真实模型质量分母 | NOT_RUN |

[V2 G5 记录](../../v2/gates/G5.md)保留原始分母：33/34 项命令通过；47 例中 3 PASS、39 INCOMPLETE、5 NOT_IMPLEMENTED；124 条断言 NOT_RUN。历史台账导出 19/21 与 G5 的两条 next-actions 历史失败均保留原口径。本次未重跑 G0–G5 或验证 V2 发布完成。

浏览器入口为 `node --import tsx apps/web/tests/verify-meeting-browser.mjs`。先构建 apps/web，在 KP_UI_PLAYWRIGHT 指定 Playwright 的 index.mjs，可选 KP_UI_BROWSER 指定 Chromium 系浏览器。实际 Edge 验证通过：无会话访问身份接口返回 401，7 个独立浏览器会话各自读取真实身份并打开知识库；6 个非管理员读取系统配置均返回 403，管理员返回 200。两轮组会真实业务动作仍待功能合并后执行。

## V3-01 合并前记录

Issue #58，已测独立工作树提交 ebdd36df423d393970ee43f7449465746794fba7。运行 meetings/domain-check.ts、auth/auth-check.ts 和本目录对应的 eval/meeting/scope-check.mjs，均退出 0。权限基线 298/298，迁移及同一学生跨两个组的隔离通过，角色降级再升级不会恢复旧授权。scope-check 需在含 V3-01 源码的组合树中运行。合并后必须按实际 main SHA 复测。

## V3-01 合并后记录

PR #78 合并 main 为 7c49c49afd85d599631fca89ceab185ca1b4c7d6。独立人员在该精确提交的干净工作树复测跨组 SQL 断言，退出 0。质量分支同步同一 main，在真实 Hono 中用管理员会话建立两个独立组和导师关系，供后续两周期验收共用。
