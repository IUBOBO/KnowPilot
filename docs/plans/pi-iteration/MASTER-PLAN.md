# Pi 迭代实施总计划

总任务：[PI-00 / #124](https://github.com/IUBOBO/KnowPilot/issues/124)。需求来源：用户提供的 PRD v1.1（2026-12-04，完整合并版）。初始代码基线：`8d19eee6e3e684160c73c586f1589fe11a7083c6`。

## 目标与边界

先建立可复查基线，随后依次接入 Pi 兼容、Durable 智能问答、研究记忆和复核改善。保留 React/Hono/SQLite、TypeBox、原检索服务、权限、人工知识确认及旧任务兼容。版本以每次实际验证为准，不设长期 Pi 版本上限。

不恢复组会、不引入多 Agent，不更换检索底座。Skill、MCP、Wiki 保留条件候选。有限补读为独立、默认关闭的试点，不阻塞基础交付。

## 任务与依赖

机器可读依赖见 [DEPENDENCIES.json](DEPENDENCIES.json)。Issue 正文保存详细范围、输入输出、验收及回滚条件；每个节点开工时增加独立 Plan。

| PI | Issue | 交付 | 前置 PI |
|---|---|---|---|
| 01 | [#125](https://github.com/IUBOBO/KnowPilot/issues/125) | 基线、契约、24 例材料与 8 组恢复场景 | 无 |
| 02 | [#126](https://github.com/IUBOBO/KnowPilot/issues/126) | Pi / TypeBox 兼容 | 01 |
| 03 | [#127](https://github.com/IUBOBO/KnowPilot/issues/127) | 请求前预算 | 01 |
| 04 | [#128](https://github.com/IUBOBO/KnowPilot/issues/128) | Durable 私有存储与投影 | 02 |
| 05 | [#129](https://github.com/IUBOBO/KnowPilot/issues/129) | 持久问答与幂等 | 03、04、07 |
| 06 | [#130](https://github.com/IUBOBO/KnowPilot/issues/130) | 恢复、取消、引擎分流 | 05 |
| 07 | [#131](https://github.com/IUBOBO/KnowPilot/issues/131) | 来源与外发边界 | 01 |
| 08 | [#132](https://github.com/IUBOBO/KnowPilot/issues/132) | 主题与历史恢复 UI | 06 |
| 09 | [#133](https://github.com/IUBOBO/KnowPilot/issues/133) | 研究记忆召回 | 06、07 |
| 10 | [#134](https://github.com/IUBOBO/KnowPilot/issues/134) | 记忆纠正与停用 | 08、09 |
| 11 | [#135](https://github.com/IUBOBO/KnowPilot/issues/135) | 受控压缩 | 03、10 |
| 12 | [#136](https://github.com/IUBOBO/KnowPilot/issues/136) | 复核用量与 Trace | 01 |
| 13 | [#137](https://github.com/IUBOBO/KnowPilot/issues/137) | 复核语义、范围与状态 | 03、07、12 |
| 14 | [#138](https://github.com/IUBOBO/KnowPilot/issues/138) | 有限补读条件试点 | 13 |
| 15 | [#139](https://github.com/IUBOBO/KnowPilot/issues/139) | 分阶段验收与回退 | 08、11、13 |

01 在集成基线验证后，02/03/07/12 可独立推进；08 与 09 在 06 后可并行。并行是代码边界的安排，不要求使用多个 Agent。shared、app.ts、数据库迁移和同一执行器文件串行修改。

## 执行与审查

用户最新授权：一次性完成本轮所有专项代码与集成测试，全部完成后启动前后端并使用其本地数据库供统一审查；用户确认后才创建所有 Issue 的 PR。

本轮使用独立集成工作树，按 DAG 串行推进共享文件，每个 Issue 保留独立提交/分支及验证证据。下游以已通过局部验证的集成提交为前置，不再等待逐项 PR/main 合并；最终统一网页验收仍保留。未经最终确认不创建 PR、不合并 main、不关闭 Issue。

初始 PI-01 已在 a3906f2 实现；24 例作者标注继续 proposed，真实模型/人工语义评测仍 NOT_RUN。运行时与记忆能力必须由实际持久存储/故障注入证明，不能用快照代替。真实本地数据库启动需要本机执行环境及路径；云端合成库不冒充用户现有数据。

## 阶段验收

- 核心会话：03/05/06/07/08，证实预算、归属、幂等、取消与重启不自动付费执行。
- 研究记忆：09/10/11，证实召回、失效、停用、候选等级与压缩条件保留。
- 基础复核：12/13，证实关联去重、未知费用、逐条语义与任务状态分离。
- 可选试点：14，只有标注样本、材料授权、费用上限及收益对照齐备才启用。
- 终验：15，分别记录 fixture / 真实模型、设备、浏览器、本地/云端与实际 SHA；隔离演练双库恢复和新任务路由回退。

执行状态见 [EXECUTION-STATE.json](EXECUTION-STATE.json)。初始节点 Plan 见 [PI-01.md](PI-01.md)。

## 本轮集成交付状态（2026-12-04T18:44:47+08:00）

#125–#139 代码已统一实现；测试提交 `3f93e556543c28ebe5ceced08844feebcbcc42ec`，21 项命令通过。详见 [IMPLEMENTATION-REPORT.md](IMPLEMENTATION-REPORT.md) 与 [LOCAL-REVIEW.md](LOCAL-REVIEW.md)。

没有合入 main 或创建 PR。用户将在全部代码完成后提供本机目录、SQLite 路径与执行环境，随后真实网页审查，确认后再提交 PR。人工 gold、真实模型、真实 Windows 库与 #138 补读质量收益保持未验证；不把替代模型和合成材料结果冒充这些门槛通过。
