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

01 通过并按实际合并 SHA 回归后，02/03/07/12 可独立推进；08 与 09 在 06 后可并行。并行是代码边界的安排，不要求使用多个 Agent。shared、app.ts、数据库迁移和同一执行器文件串行修改。

## 执行与审查

每个 Issue 独立分支，按 Plan、Issue、实际 diff、验收证据四层核对。用户本轮要求逐步完成并带其审查：先交付当前节点的改动、测试、未验项和审查入口；用户审查后再按指定模板整理 PR。不得提前合并或关闭 Issue，未合入的节点不释放有硬依赖的业务实现。

01 的材料标注由代码作者提出；在用户人工核对前统一为 `proposed`，不能当人工金标准。无模型观测的语义评测为 NOT_RUN；尚未接入 Durable 的恢复场景为 NOT_IMPLEMENTED。只保存/重开测试快照不等于已实现产品会话恢复。

## 阶段验收

- 核心会话：03/05/06/07/08，证实预算、归属、幂等、取消与重启不自动付费执行。
- 研究记忆：09/10/11，证实召回、失效、停用、候选等级与压缩条件保留。
- 基础复核：12/13，证实关联去重、未知费用、逐条语义与任务状态分离。
- 可选试点：14，只有标注样本、材料授权、费用上限及收益对照齐备才启用。
- 终验：15，分别记录 fixture / 真实模型、设备、浏览器、本地/云端与实际 SHA；隔离演练双库恢复和新任务路由回退。

执行状态见 [EXECUTION-STATE.json](EXECUTION-STATE.json)。初始节点 Plan 见 [PI-01.md](PI-01.md)。
