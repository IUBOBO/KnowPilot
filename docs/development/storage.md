# 本机数据、配置与共享工具

当前业务主库为 PostgreSQL，地址 127.0.0.1:18432，数据库 knowpilot；应用角色 knowpilot_app 非数据所有者、非超级用户、无 BYPASSRLS。Qdrant 为 127.0.0.1:16333。应用为 127.0.0.1:3000；均不直接公开到公网。

| 内容 | 当前位置 | 用途 |
|---|---|---|
| PG 数据与索引 | data/postgres | 用户、课题组、原业务、知识版本、权限、作业、审计和运行投影 |
| Qdrant 数据 | data/qdrant | 按权限收集候选后查询的向量/文本检索索引，可重建 |
| 原件/数据集/台账导入 | data/uploads、data/datasets、data/ledger-imports | 原始文件及业务文件 |
| 原业务 SQLite | data/knowpilot.db | 完整保留的 v61 导入锚点；PG 模式不回写业务 |
| Durable SQLite | data/knowpilot.db.research-runtime | 单写研究运行事件，稳定路径由 PG 登记 |
| 本机连接/QQ秘密 | data/services、.env | 本机配置，禁止提交和公开 |
| 工具/缓存/模型 | E:/tool/apps、E:/tool/cache、E:/tool/models | 多项目共享，目录含 KnowPilot 命名 |
| 临时过程/快照/演练 | tmp | 主线版本、历史文档、脚本、截图、测试库、协调备份 |

原业务导入验证 113 张非 FTS 表、5229 行，逐表计数/规范值摘要/外键核对，原 SQLite 保持。原有 677 条 1024 维向量已复用，无重复外部嵌入调用。当前 PG 结构到平台迁移 18；新增业务由 PG 保存，不能用旧 SQLite 覆盖回退。

本机 32GB RAM；开发过程中空闲内存曾不足 1.5GiB。首次本地嵌入模型加载加入内存门槛，低内存时保留关键词检索并显示降级，已建语义索引不被不完整新向量覆盖。没有为释放内存停止其他用户程序。OCR/重排/本地向量模型同时高负载仍需实际容量评估。

原安装位置、原件及配置保留。父目录仓库不参与此副本的提交。生产部署与备份边界见 operations.md。tmp 中的有效备份、版本和恢复演练数据须人工确认后再清理，不能整目录随意删除。
