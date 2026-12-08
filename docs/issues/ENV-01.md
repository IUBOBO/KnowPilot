# ENV-01｜准备可用的PostgreSQL与Qdrant运行环境

GitHub：[Issue #151](https://github.com/IUBOBO/KnowPilot/issues/151)。本地同步日期：2026-12-05。

关联总计划：[平台升级 #149](https://github.com/IUBOBO/KnowPilot/issues/149)。

## 任务与基线

稳定编号：ENV-01；分类：运行环境；优先级：P0。

准备可用的PostgreSQL与Qdrant运行环境。基线：[main e8e69813](https://github.com/IUBOBO/KnowPilot/tree/e8e69813400259df2bb9d5dfc1bebb24dc64393a)。本地活动仓库：E:/Agent/project3/new。当前PRD/开发规范尚未随代码提交；本地docs/product/execution-prd.md为执行合同，实施时再核对最新main。

## 前置依赖

- [PU-00 #150](https://github.com/IUBOBO/KnowPilot/issues/150)

## 改动范围

- E:/tool共享工具；受支持的Docker/WSL2或用户已有受控Linux环境
- 按项目命名容器、卷和端口；不涉及应用数据迁移

## 验收标准

- [ ] Node及TS客户端/浏览器/模型位置和版本可追溯
- [ ] PG18.7与Qdrant1.20.3可在隔离测试范围启动、停止和持久化
- [ ] Windows升级及管理员操作由用户安排；当前明确暂缓，不自动更新/重启
- [ ] Docker数据位于E:/tool/docker/data，项目数据卷有独立前缀

对应PRD：运行环境前提，不新增产品FR；组件版本、可用性与隔离持久化检查。

## 最少检查

- 版本/健康检查和一次隔离持久化重启检查；无需应用全量回归

记录实际命令/结果/未运行项。日志、截图、测试库放tmp；仓库只保留简短结论和可复用fixture。通过后仅因新修改、失败或未解决风险重跑受影响项，不为每个Issue重复全仓检查。

## 后续任务

- [PU-01 #152](https://github.com/IUBOBO/KnowPilot/issues/152)

## 开发与交付

本地只维护一份main：时间快照→当前Issue Plan→本地实现→最少验收→用户确认具体改动后才commit/push main。保留TS/React/Hono/Pi/TypeBox和既有业务；业务库按PRD迁PG，Durable独立SQLite保留。保持权限、来源、预算、取消、兼容与数据保留；真实模型需具体资料和费用授权。创建任务不表示功能已实现，也不授权自动部署、关闭Issue或删除历史分支。

## 当前状态

暂缓：用户要求暂不更新Windows；当前Docker运行要求未满足。共享TS客户端、浏览器和模型已经准备，不等于PG/Qdrant服务可用。不会自动系统升级或重启。

本地依赖镜像：docs/issues/catalog.json；DAG：docs/issues/README.md；规则：AGENTS.md和docs/development/workflow.md。


<!-- local-implementation -->
## 当前本地实施状态（2026-12-06）

官方Windows原生PG18.7/Qdrant1.20.3持久运行；未更新Windows、未安装Docker。

本地代码尚未提交/推送，Issue保持开放。对应AC及证据见 docs/development/implementation-report.md，操作步骤见 docs/development/ui-acceptance.md。真实模型、真实QQ和生产容器没有冒充通过。
<!-- /local-implementation -->
