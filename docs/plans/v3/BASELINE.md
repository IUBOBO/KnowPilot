# V3 基线审计与开工门禁

审计日期：2026-11-29  
仓库：IUBOBO/KnowPilot  
默认分支：main  
规划分支起点：f723ce98a65e2cff805c46fff05cdec29c6af249

## 1. Git 基线

通过 GitHub compare 检查 main 与 f723ce98a65e2cff805c46fff05cdec29c6af249：

- 比较状态：identical
- ahead_by：0
- behind_by：0
- total_commits：0
- 起点提交：合并 PR #56，知识库文档删除与关联索引清理
- 规划分支从该精确 SHA 创建，不从浮动分支名猜测版本。

本规划 PR 只允许新增 docs/plans/v3 下的规划文档。不得修改 apps、packages、数据库迁移、依赖锁文件、运行配置或现有 V2 业务文档。

## 2. V2 状态

当前 V2 执行状态文件记录：

- G0、G1、G2、G3、G4、G5 均为 passed。
- V2-01 至 V2-13 均已验收/合并。
- G5 报告记录 Issue #13 已验收关闭。
- 当前仍有 V2 正式发布与交付 Issue #41 处于 open 状态。
- 当前无开放 PR（审计时）。

因此，V2 功能验收已完成，但 V2.0.0 发布交付事项尚未关闭。V3 可以完成规划准备；实际业务开发仍需满足 Master Plan 中的 V2 发布基线门禁，或由用户明确批准以当前 SHA 作为开发基线。

## 3. 发现的基线差异

V2.0.0 发布计划仍以 SQLite v38、v37→v38 迁移和相应备份恢复流程为依据；当前 main 的 apps/server/src/db/migrations.ts 已包含 v40。

处理要求：

1. 不在本次 V3 规划 PR 中擅自修改 V2 发布计划或迁移。
2. V2 Issue #41 的发布交付负责人应将 R4 备份、迁移和恢复说明从 v38 更新到实际 v40，并检查 v39、v40 的增量行为。
3. V3 实际开发前重新读取 V2 发布候选 SHA、main SHA、迁移最大版本及发布状态。
4. 若 V2 发布仍未完成，由用户决定是否继续以当前 main 作为开发基线；不得静默假定已发布。

## 4. 现有技术与可复用能力

| 区域 | 当前事实 | V3 决策 |
|---|---|---|
| 前端 | React、TypeScript、Vite、React Router；单一应用含用户区与管理区 | 复用单应用与权限路由，不拆前后端工程 |
| API | Hono，路由权限在 auth/routes.ts 集中登记 | 新增 meeting 路由及独立权限登记 |
| 共享契约 | packages/shared 统一前后端类型 | V3 契约在 shared 中定义，避免前后端重复 |
| 数据库 | SQLite，迁移当前到 v40 | 只追加迁移；每个迁移有升级、回滚/恢复和旧数据测试 |
| 身份 | 角色 admin、mentor、member；users.group_id 已有但当前部署未可靠分组 | 建立明确的组会成员/导师关系；不把 NULL group_id 当作授权 |
| 行级权限 | auth/scope.ts 的历史兼容规则会把部分 NULL 归属视作公共/同组 | 组会数据必须使用独立、严格的 meeting scope，默认拒绝 |
| Agent | Pi Agent Runtime、工具调用、预算、Trace、任务检查点和续跑 | 复用 Runtime；不建多个独立 Agent Loop |
| 文档解析 | extract.ts 支持 PDF、DOCX、MD、TXT | 复用纯解析能力；不复用公共 documents 上传/索引流程 |
| 上传 | 现有 documents 上传会进入公共文档/知识索引路径 | 组会材料需独立私有存储和访问控制 |
| 巡检 | patrol 使用确定性规则及进程内 interval 调度 | 参考幂等对账；V3 需要持久化 Job/Outbox/租约 |
| 研究笔记 | V2 已有私有研究笔记和来源机制 | 只复用阅读/引用能力，不把组会记录自动转为公共知识 |

## 5. 文件格式边界

当前通用文档上传允许 PDF、DOCX、MD、TXT。当前解析器不提供通用 PPTX 解析承诺；不能把账本 Excel 导入能力当作通用科研表格解析能力。

第一版建议：
- PPT/PPTX：学生导出 PDF 后上传。
- CSV/XLSX：先进行解析能力 Spike；未验证前仅作为附件保存或由学生补充文字说明。
- 音频/录音：不在 V3 第一版范围。

## 6. 必须在开发前确认的基线门禁

- [ ] V2 Issue #41 已完成，或用户明确批准以指定 main SHA 作为 V3 开发基线。
- [ ] V2 发布计划的 SQLite v38 过时内容已更新或明确豁免，实际迁移 v40 已核对。
- [ ] main SHA、tree、数据库迁移最大版本、Node/npm 版本重新记录。
- [ ] V2 G5 已知限制与真实模型测试状态被完整保留，不因 G5 passed 而抹除。
- [ ] V3 规划 PR 已合并，18 个正式 GitHub Issues 已创建并与 Plan 路径互相链接。
- [ ] V3-18 的隔离测试基线已建立。
- [ ] 用户明确批准后，才开始 V3-01 及后续业务代码开发。

## 7. 本次审计未做的事

未拉取或修改用户本地工作区；未执行本地构建和测试；未查看未推送的本地改动；未修改 V2 发布 Issue #41；未创建 V3 Issue；未修改业务源码或数据库。
