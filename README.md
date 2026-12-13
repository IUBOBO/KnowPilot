# KnowPilot

实验室知识协作平台。React / TypeScript、Hono、Pi Agent、TypeBox；PostgreSQL 管理业务与权限，Qdrant 管理可重建检索索引，Pi Durable 保留独立 SQLite 运行分区。

## 当前本地验收

活动目录 `E:/Agent/project3/new`，服务入口 **http://127.0.0.1:3000**。沿用原账号登录；左侧「课题组与成员」可切换到「界面验收（合成资料）」体验原文、Wiki、FAQ 的独立样例，或回到原实验室查看已有数据。

知识区已合并为**智能问答、知识库、草稿与审核**，全局搜索和任务中心位于顶部；旧功能、原记录及旧链接接入新入口。见 [三入口交付与验收](docs/development/navigation-consolidation.md)。

- [界面验收步骤](docs/development/ui-acceptance.md)：工作台、选源检索、提案审核、版本回滚、分块预览、处理任务与 QQ 配置。
- [本轮实现与45项验收状态](docs/development/implementation-report.md)：已验证、模拟验证和未执行项分别登记。
- [启动、备份、恢复与回退](docs/development/operations.md)：路径、命令和演练结果。
- [执行PRD](docs/product/execution-prd.md)、[Issue依赖与DAG](docs/issues/README.md)、[目录边界](docs/architecture/layout.md)。

本轮合入范围、各 Issue 的验收依据和剩余条件见 [GitHub 交付核对表](docs/development/release-20261208.md)。真实 QQ 沙箱投递、外部生成模型质量和生产容器运行分别记录。

## 本地运行

Windows PowerShell，在本目录执行：

```powershell
. .\scripts\dev\use-workspace.ps1
npm run services:status
npm run migrate
npm run build -w @knowpilot/web
npm run start:local
```

停止应用用 `npm run stop:local`；它先收拢请求和任务，数据库服务继续运行。查看状态用 `npm run status:local`。原生 PostgreSQL/Qdrant 已在 E 盘安装，本次没有更新 Windows 或安装 Docker。

开发使用 `npm run dev:server` 和 `npm run dev:web`，接口与页面均使用既有工作区脚本。检查命令以 package.json 为准，根目录没有 `build` 脚本。

## QQ 本地单群问答

1. 用手机 QQ 把官方机器人加入目标群，群权限选择「仅获取 @ 机器人消息」。在 QQ 开放平台为该机器人选择 WebSocket 接收事件。
2. 在 KnowPilot「QQ 机器人」页用工作区管理员账号保存 AppID 和 AppSecret，启用消息接收并保存。刷新查看连接状态。本机服务需要持续运行并能访问腾讯。
3. 在目标群 @ 一次机器人。首次消息用于识别群。在设置页刷新，选择对应群 OpenID，勾选允许该群所有成员阅读的正式资料，启用群问答并保存；在连接设置勾选「允许机器人回复提问」。
4. 群成员再次 @ 机器人并输入问题。命中标准 FAQ 时直接给答案，否则返回至多两条带出处的相关原文；证据不足时提示补充问题。群成员无需注册或绑定 KnowPilot。

可选本机模型可帮助挑选与问题相关的原句。将一个兼容 OpenAI Chat Completions 的本机模型服务运行在 `http://127.0.0.1:8080`，在本地 `.env` 设置 `KNOWPILOT_QQ_LOCAL_MODEL` 为该服务已加载的模型名并重启后端。默认使用程序选句。服务器核对模型返回的原句编号，超时或格式错误时使用默认选句方式。

## 数据与模型

PG 是当前唯一业务写入源；原 `data/knowpilot.db` 保留作为旧数据锚点。研究分区登记在 PG，运行事件仍存独立 Durable SQLite。原件、业务数据库和检索数据在 `data`；本机秘密在 `.env` 与 `data/services`；共享模型、工具和缓存在 `E:/tool`。全部被 Git 忽略。临时过程、截图、主线快照、测试库和备份在 `tmp`。

FAQ 仅在人工维护的标准问/相似问精确命中、条件已确认且答案唯一时直接回答；其他问题共同检索文档、Wiki、FAQ。外部模型生成须在界面确认资料、供应商和预算，候选先保存为私人草稿。未经审核的草稿不进入团队索引。

## 协作

按 Issue 依赖推进，遵守 [AGENTS.md](AGENTS.md) 和 [最少验收规则](docs/development/acceptance.md)。本地单份 main，修改前保存远程 main 时间快照；用户确认后才提交、推送或结项。父目录原仓库、原始资料与旧分支保留。
