# 本地运行、协调备份与回退

## 路径和运行

仓库 E:/Agent/project3/new；原生 PG18.7、Qdrant1.20.3 在 E:/tool/apps，主实例端口为 18432、16333，应用为 3000。Node 沿用已有22.23.2；模型、工具、缓存放 E:/tool。本次没有更新 Windows、安装 Docker/WSL 或重启系统。

```powershell
. .\scripts\dev\use-workspace.ps1
npm run services:status
npm run status:local
npm run start:local
# 先收拢请求和任务，数据库继续运行
npm run stop:local
```

配置在 .env 与 data/services。PG 为唯一业务写入源；原业务 SQLite 保留，不作为 PG 故障时的静默写入替代。结构变更由 npm run migrate 先备份、再加锁增量升级；结构不匹配拒绝启动，已应用校验和不重写。

## 联合检查点

在应用运行时执行，目标目录必须不存在：

```powershell
npm run backup:platform -- backup tmp/backups/新的版本号
```

本机维护文件先阻断新 API，收拢请求、消费者和 Durable 执行。取得空闲回执后导出 PG、备份登记分区、复制原件/业务文件、下载 Qdrant 快照并保存集合/别名、模型清单和配置。尾部复核回执及表摘要，才标 joint。释放后恢复消费者，付费任务不会无条件自动续跑。

未确认停写时分别复制的组件不能称为联合备份。失败不生成成功清单。脚本拒绝覆盖目录、未登记运行分区和不安全路径。单机 checkpoint 没有连续 WAL/PITR，不代表高可用。

备份含本机秘密，禁止提交或公开。当前检查点在 tmp；确定长期保留策略后应复制到独立介质。清理 tmp 前保留有效备份、源码版本和仍需的恢复数据。

## 隔离恢复与回退

启动 tmp 内独立空 Qdrant，只恢复到不存在的新目录/新 PG 数据库：

```powershell
pwsh -NoProfile -File scripts/dev/restore-sandbox.ps1 -Action start -Name restore-service-demo
npm run backup:platform -- restore tmp/backups/版本号 tmp/restored-demo knowpilot_restore_demo http://127.0.0.1:16433
pwsh -NoProfile -File scripts/dev/restore-sandbox.ps1 -Action stop -Name restore-service-demo
```

已有目录/数据库、主 Qdrant 或非空向量目标均拒绝覆盖。验证全部表计数/摘要、文件 SHA、Durable 完整性和检索点数；只改恢复副本的运行路径。恢复结果给出新的配置路径，不能把原 .env 的绝对路径直接复制过去。

切换后新增/编辑/任务/用量的保存：

```powershell
npm run backup:platform -- rollback-export tmp/backups/切换基线 tmp/backups/新的回退保存点
```

它生成当前完整联合检查点和变化表清单，保存切换后的业务，不用旧 SQLite 整库覆盖。变化表目录不是 PG 到旧 SQLite 的逐行逆迁移工具；回退代码应保留兼容的 PG，先在隔离恢复点演练。

2026-12-05 的演练覆盖142表、60文件、1个合成Durable分区、2个检索集合，备份约6.3秒、恢复约4.9秒；恢复后验证稳定路径、已完成任务不重复调用模型、三类来源检索。组级限额迁移后的最终检查点见实施报告。单次耗时不是生产RTO承诺。

2026-12-06 的单机隔离演练保留了同一检查点和实际恢复日志。按 UTC，协调停写回执为 16:09:49.557（12 月 5 日），恢复命令日志创建于 16:10:29.248，恢复库的应用检查在 16:11:48.802 通过。以该次恢复命令启动作为模拟故障时点，检查点距故障 **39.7 秒**（演练 RPO），至应用检查通过 **79.6 秒**（演练 RTO，含验证等待）。其中数据恢复过程为 4.249 秒。应用检查覆盖 Durable 身份、已完成任务打开以及三类来源检索。依据为 `tmp/backups/platform-ready-20261206/manifest.json`、`tmp/platform-ready-restore.log` 及 `tmp/restored-platform-ready-20261206/application-recovery-check.json`。实际故障时的数据窗口取决于最近一次可用的联合备份，目前没有连续 WAL 恢复承诺。

## 生产配置边界

deploy 固定 Node22.23.2 / PG18.7 / Qdrant1.20.3，使用持久数据/模型卷；应用仅向宿主回环暴露3000，数据库无宿主公网端口。生产另配 TLS、COOKIE_SECURE 和 QQ 官方域名准入。

2026-12-10 已在隔离的 Linux ARM64 Compose 环境构建镜像，恢复联合检查点并验证应用就绪、原件、历史和检索。首次部署需准备可写卷和独立的 owner/app 凭据，再用 `provision-postgres.ts` 导入或迁移原库。应用角色不能拥有表或绕过 RLS。Compose 默认读取 `deploy/.env.production`，隔离部署可用 `KNOWPILOT_APP_ENV_FILE` 指定独立配置文件。[本轮演练结果](agent-reliability-acceptance.md)

备份主机需提供兼容 PG18 的 `pg_dump` 和 `pg_restore`。Unix 环境可使用 PATH，或用 `KNOWPILOT_PG_BIN` 指定客户端目录。恢复回执中的 `DB_PATH` 指向恢复副本，把它和回执中的存储路径一起用于启动验证。

构建上下文仅纳入应用源码、依赖清单、脚本和解析 worker。镜像中的 PDF/DOCX 解析还需要同平台的 Python 环境和已校验模型，可通过 `RAG_PARSER_PYTHON` 和 `RAG_PARSER_MODEL_ROOT` 指定容器内路径。历史 OCR 验收使用 Windows 上的锁定解析环境。本次 ARM64 演练验证了 TXT 原件、检索和恢复。

当前为一台 API/单个研究执行器的拓扑。多课题组隔离不等同于多节点高可用；跨主机 Durable 调度与生产负载评估仍属上线前事项。
