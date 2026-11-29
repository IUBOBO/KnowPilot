# KnowPilot V3 规划索引

状态：规划 PR #57 已合并，本轮已授权 Coordinator 在通过验收后自主提交、合并并关闭对应 Issue。

规划日期：2026-11-29  
规划基线：f723ce98a65e2cff805c46fff05cdec29c6af249（创建本规划分支时与 main 完全一致）

## 审核顺序

1. [基线审计](BASELINE.md)：确认 V2 交付状态、当前源码事实和开工门禁。
2. [Master Plan](MASTER-PLAN.md)：产品边界、完整流程、架构职责和阶段交付。
3. [依赖 DAG](DEPENDENCIES.json)：任务依赖、可并行范围和阶段门禁。
4. [执行状态](EXECUTION-STATE.json)：规划状态、基线和审批状态。
5. [18 份独立 Plan](V3-01.md 至 V3-18.md)：每个候选 Issue 的范围、输入输出、前后端职责、步骤、测试和验收。

## 稳定任务编号

| 稳定编号 | 主题 | 优先级 |
|---|---|---|
| [V3-01](https://github.com/IUBOBO/KnowPilot/issues/58) | 组会领域模型与权限契约 | P0 |
| [V3-02](https://github.com/IUBOBO/KnowPilot/issues/59) | 固定双周周期与组会调度 | P0 |
| [V3-03](https://github.com/IUBOBO/KnowPilot/issues/60) | 外部群聊组会安排适配器 | P1，平台验证门禁 |
| [V3-04](https://github.com/IUBOBO/KnowPilot/issues/61) | 组会实例与参与成员管理 | P0 |
| [V3-05](https://github.com/IUBOBO/KnowPilot/issues/62) | 会后个人内容与私有材料 | P0 |
| [V3-06](https://github.com/IUBOBO/KnowPilot/issues/63) | 个人组会记录提取 Agent | P0 |
| [V3-07](https://github.com/IUBOBO/KnowPilot/issues/64) | 个人记录编辑、确认与版本 | P0 |
| [V3-08](https://github.com/IUBOBO/KnowPilot/issues/65) | 导师反馈录入、提取与确认 | P0 |
| [V3-09](https://github.com/IUBOBO/KnowPilot/issues/66) | 跨组会科研待办 | P0 |
| [V3-10](https://github.com/IUBOBO/KnowPilot/issues/67) | 周期内科研进展更新与材料分析 | P0 |
| [V3-11](https://github.com/IUBOBO/KnowPilot/issues/68) | 科研历史与成长指标 | P0 |
| [V3-12](https://github.com/IUBOBO/KnowPilot/issues/69) | 学生端组会与进展界面 | P0 |
| [V3-13](https://github.com/IUBOBO/KnowPilot/issues/70) | 导师端工作台与成员档案 | P0 |
| [V3-14](https://github.com/IUBOBO/KnowPilot/issues/71) | 历史科研分析与优化建议 Agent | P0 |
| [V3-15](https://github.com/IUBOBO/KnowPilot/issues/72) | 下次组会准备报告 | P1 |
| [V3-16](https://github.com/IUBOBO/KnowPilot/issues/73) | 持久化巡检与站内通知 | P1 |
| [V3-17](https://github.com/IUBOBO/KnowPilot/issues/74) | 外部通知渠道适配器 | P2，可选增强 |
| [V3-18](https://github.com/IUBOBO/KnowPilot/issues/75) | 全链路质量、安全与验收 | P0，贯穿全程 |

稳定编号不是 GitHub Issue 编号。点击稳定编号可查看对应的正式 GitHub Issue。

## 关键规则

- 一次组会对应多份个人记录；个人记录必须由本人确认后才进入正式历史。
- 导师反馈支持导师手动录入，以及 Agent 从有明确来源/说话人归属的材料中提取后由导师确认。
- 学生在双周周期内自主更新进展，自主选择文字、文件或链接；不强制上传成果。
- 没有进度更新只显示“尚未更新”，不等同于未完成或负面评价。
- 不区分任务类型；科研任务统一管理，截止时间和材料均按实际情况填写。
- 成长曲线由确定性业务数据计算，不做 AI 能力评分或学生排名。
- 组会私有材料不自动进入 V2 公共知识索引。
- 外部群聊和外部通知均可替换；平台不可用不得阻塞核心组会流程。
- 功能实施使用独立工作树与隔离数据；正式发布与生产部署另行授权。
