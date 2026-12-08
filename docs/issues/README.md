# 平台升级任务与依赖

2026-12-08 发布核对了 #149–#188。各项的验收证据与剩余条件见 [交付核对表](../development/release-20261208.md)。下文保留实施时的任务分解与依赖。

全站界面专题（2026-12-07）：[任务目录与依赖](ui-catalog.json)、[实施与验收](../plans/UI-REFRESH.md)，#181–#188 本地完成、保持 open 等待人工验收；本轮按用户确认使用独立本地分支，未提交/推送。

RAG专题（2026-12-06确认实施）：[总Issue #167](https://github.com/IUBOBO/KnowPilot/issues/167)、[实施计划与进度](../plans/RAG-REFACTOR.md)、[独立依赖目录](rag-catalog.json)。不重编号或关闭原PU/UX任务。

总计划：[GitHub #149](https://github.com/IUBOBO/KnowPilot/issues/149)。产品范围以[执行PRD](../product/execution-prd.md)为准；当前执行规则见[工作流](../development/workflow.md)。

本地代码基线：main `e8e69813400259df2bb9d5dfc1bebb24dc64393a`；本轮只在 `E:/Agent/project3/new` 开发。业务主库PG＋Qdrant检索、Durable SQLite保留；代码仍用TypeScript。

以下稳定PU编号与PRD保持一致；ENV-01是额外环境前提。GitHub正文是任务合同，catalog.json及本页是同步镜像；开工前更新当前Issue，改变依赖时同步两处并运行一次工作流检查。

平台后续优化：[UX-06 / #166 三入口与完整历史整合](UX-06.md)，依赖 PU-09/10/11；本地实现及自动检查完成，待用户界面验收。此后续项独立登记，原16项PU/ENV合同保持不变。

| Issue | 分类/优先级 | 交付 | 前置 | 后续 | 当前状态 |
|---|---|---|---|---|---|
| [PU-00 #150](https://github.com/IUBOBO/KnowPilot/issues/150) | 开发规范 / P0 | 建立整洁工作区、主线快照与开发基线 | 无 | ENV-01 #151、PU-01 #152 | 本地实现，待界面/外部集成验收 |
| [ENV-01 #151](https://github.com/IUBOBO/KnowPilot/issues/151) | 运行环境 / P0 | 准备可用的PostgreSQL与Qdrant运行环境 | PU-00 #150 | PU-01 #152 | 本地实现，待界面/外部集成验收 |
| [PU-01 #152](https://github.com/IUBOBO/KnowPilot/issues/152) | 平台与权限 / P0 | 建立多课题组身份、权限与PG基础模型 | PU-00 #150、ENV-01 #151 | PU-02 #153、PU-09 #160 | 本地实现，待界面/外部集成验收 |
| [PU-02 #153](https://github.com/IUBOBO/KnowPilot/issues/153) | 数据库迁移 / P0 | 将原业务数据访问迁为异步PostgreSQL | PU-01 #152 | PU-03 #154、PU-04 #155、PU-11 #162、PU-13 #164 | 本地实现，待界面/外部集成验收 |
| [PU-03 #154](https://github.com/IUBOBO/KnowPilot/issues/154) | Agent运行时 / P0 | 保持Durable分区身份与单写执行恢复 | PU-02 #153 | PU-07 #158、PU-08 #159、PU-10 #161、PU-12 #163、PU-13 #164 | 本地实现，待界面/外部集成验收 |
| [PU-04 #155](https://github.com/IUBOBO/KnowPilot/issues/155) | 索引平台 / P0 | 实现索引作业、outbox与Qdrant版本同步 | PU-02 #153 | PU-05 #156、PU-06 #157、PU-13 #164 | 本地实现，待界面/外部集成验收 |
| [PU-05 #156](https://github.com/IUBOBO/KnowPilot/issues/156) | 文档摄入 / P1 | 完善解析对照、分块预览与历史引用 | PU-04 #155 | PU-06 #157、PU-13 #164 | 本地实现，待界面/外部集成验收 |
| [PU-06 #157](https://github.com/IUBOBO/KnowPilot/issues/157) | RAG检索 / P0 | 统一FAQ、Wiki与原文的混合检索和来源链 | PU-04 #155、PU-05 #156 | PU-07 #158、PU-08 #159、PU-10 #161、PU-12 #163 | 本地实现，待界面/外部集成验收 |
| [PU-07 #158](https://github.com/IUBOBO/KnowPilot/issues/158) | Wiki知识 / P1 | 实现Wiki选源生成、人工审核与版本管理 | PU-03 #154、PU-06 #157 | PU-11 #162、PU-14 #165 | 本地实现，待界面/外部集成验收 |
| [PU-08 #159](https://github.com/IUBOBO/KnowPilot/issues/159) | FAQ知识 / P1 | 实现FAQ候选、精确直答及语义RAG | PU-03 #154、PU-06 #157 | PU-11 #162、PU-12 #163、PU-14 #165 | 本地实现，待界面/外部集成验收 |
| [PU-09 #160](https://github.com/IUBOBO/KnowPilot/issues/160) | 前端基础 / P1 | 建立全站视觉、导航和通用组件规范 | PU-01 #152 | PU-10 #161、PU-11 #162 | 本地实现，待界面/外部集成验收 |
| [PU-10 #161](https://github.com/IUBOBO/KnowPilot/issues/161) | 问答体验 / P1 | 接入问答工作台、真实过程与统一阅读器 | PU-03 #154、PU-06 #157、PU-09 #160 | PU-14 #165 | 本地实现，待界面/外部集成验收 |
| [PU-11 #162](https://github.com/IUBOBO/KnowPilot/issues/162) | 业务界面 / P1 | 统一知识管理、科研业务与管理后台界面 | PU-02 #153、PU-07 #158、PU-08 #159、PU-09 #160 | PU-14 #165 | 本地实现，待界面/外部集成验收 |
| [PU-12 #163](https://github.com/IUBOBO/KnowPilot/issues/163) | QQ集成 / P1 | 接入QQ官方私聊及群内@知识问答 | PU-03 #154、PU-06 #157、PU-08 #159 | PU-14 #165 | 本地实现，待界面/外部集成验收 |
| [PU-13 #164](https://github.com/IUBOBO/KnowPilot/issues/164) | 部署运维 / P0 | 完善持续运行、协调备份与正式迁移回退 | PU-02 #153、PU-03 #154、PU-04 #155、PU-05 #156 | PU-14 #165 | 本地实现，待界面/外部集成验收 |
| [PU-14 #165](https://github.com/IUBOBO/KnowPilot/issues/165) | 验收交付 / P0 | 汇总45项验收与灰度发布审查 | PU-07 #158、PU-08 #159、PU-10 #161、PU-11 #162、PU-12 #163、PU-13 #164 | 无 | 本地实现，待界面/外部集成验收 |

## DAG

~~~mermaid
flowchart TD
    PU00["PU-00 #150 开发规范"]
    ENV01["ENV-01 #151 运行环境"]
    PU01["PU-01 #152 平台与权限"]
    PU02["PU-02 #153 数据库迁移"]
    PU03["PU-03 #154 Agent运行时"]
    PU04["PU-04 #155 索引平台"]
    PU05["PU-05 #156 文档摄入"]
    PU06["PU-06 #157 RAG检索"]
    PU07["PU-07 #158 Wiki知识"]
    PU08["PU-08 #159 FAQ知识"]
    PU09["PU-09 #160 前端基础"]
    PU10["PU-10 #161 问答体验"]
    PU11["PU-11 #162 业务界面"]
    PU12["PU-12 #163 QQ集成"]
    PU13["PU-13 #164 部署运维"]
    PU14["PU-14 #165 验收交付"]
    PU00 --> ENV01
    PU00 --> PU01
    ENV01 --> PU01
    PU01 --> PU02
    PU02 --> PU03
    PU02 --> PU04
    PU04 --> PU05
    PU04 --> PU06
    PU05 --> PU06
    PU03 --> PU07
    PU06 --> PU07
    PU03 --> PU08
    PU06 --> PU08
    PU01 --> PU09
    PU03 --> PU10
    PU06 --> PU10
    PU09 --> PU10
    PU02 --> PU11
    PU07 --> PU11
    PU08 --> PU11
    PU09 --> PU11
    PU03 --> PU12
    PU06 --> PU12
    PU08 --> PU12
    PU02 --> PU13
    PU03 --> PU13
    PU04 --> PU13
    PU05 --> PU13
    PU07 --> PU14
    PU08 --> PU14
    PU10 --> PU14
    PU11 --> PU14
    PU12 --> PU14
    PU13 --> PU14
~~~

硬依赖表示该任务完整验收前必须具备的成果；不禁止先做不依赖该成果的文档、类型或合成fixture。PU-06先使用合成三类来源，真实Wiki/FAQ联合验收在PU-07/08后由PU-14完成。PU-14从基线阶段建立验收口径，最终完成才依赖后续业务，避免循环。

## 实施顺序

1. PU-00本地前置具备；用户已授权开始执行。当前PU-01的R1-03离线代码已完成并检查，真实PG/RLS待ENV-01。
2. 第一轮：ENV-01准备受支持环境；PU-01完成协议/权限/PG最小模型；PU-04/06只做隔离接口烟测；PU-09只交代表设计。详见[第一轮计划](../plans/ROUND-1.md)。Docker未就绪时先做不依赖它的部分，真实服务AC保持NOT_RUN。
3. 第二轮：PU-02 → PU-03/04 → PU-05/06 → PU-07/08 → PU-10/11 → PU-12。PU-09视觉基础在依赖满足后推进；PU-13恢复能力随存储改造完成，终验等待完整依赖。
4. 第三轮：PU-14汇总前序证据，只补集成缺口和失败回归；不逐Issue重复全套评测。
5. 第四轮：用户确认具体提交及部署范围后，才提交main/安排上线；未确认的工作继续留在本地。

每个Issue只写当前必要Plan；不能以任务创建、代码存在或mock通过推导产品已完成。当前全部Issue保持open，状态不代表已提交。


最新状态：16个任务已形成本地实现，代码未提交，Issue未关闭。[45项验收矩阵](../development/implementation-report.md)区分原生/模拟/NOT_RUN；[界面验收](../development/ui-acceptance.md)为用户操作入口。ENV-01采用官方Windows原生服务，不更新Windows；生产Docker尚未运行。

RAG重构总任务 #167，RAG-00–12 对应 #168–#180；依赖和实际状态见 [rag-catalog.json](rag-catalog.json)。2026-12-07原标准40题与100页压力均通过，切前备份/隔离恢复与数据保留通过，本实验室协议3新会话默认rag-v2.1，旧run/客户端不升级。计时位于左侧云端授权下方。详见 [RAG执行记录](../plans/RAG-REFACTOR.md) 与 [本地验收](../development/rag-acceptance.md)。全部Issue保持open、待人工界面验收；云生成/QQ未运行，不能以mock替代答案质量验收。
