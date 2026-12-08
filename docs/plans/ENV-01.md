# ENV-01 #151：Windows 本地数据库环境

用户已授权完整执行全部任务，仍不更新 Windows。Docker 暂缓；本地开发改用官方 Windows 二进制，生产容器方案保留。此调整不迁移应用数据，不更换数据库版本。

PostgreSQL 18.7 来自 EDB 官方压缩包并核对官方 SHA-256；Qdrant 1.20.3 来自官方 GitHub Release 并核对 asset digest。程序分别位于 E:/tool/apps/postgresql-18.7 和 qdrant-1.20.3，下载缓存位于 E:/tool/cache/downloads。只监听本机 18432、16333/16334，使用独立 data/postgres、data/qdrant；凭据位于忽略的 data/services，日志归 tmp/services。

执行顺序：校验安装包、启动低资源实例、核对版本与健康、写入隔离合成样本、停止/重启并核对样本、记录实际结果后释放 PU-01。只操作本项目进程，不修改系统服务/Windows，不中止其他应用。原 SQLite 和原件不变。

启动/停止：scripts/dev/local-services.ps1 -Action start|stop|status。安装包校验通过，PG/Qdrant 版本和健康检查通过，隔离合成数据写入后实际停止/重启/读取通过。证据：tmp/environment/native-services.json。初选 PG 55432 绑定被系统拒绝，改用已验证可绑定的 18432；未更改系统端口策略。原业务 SQLite 未迁移。ENV-01 本地依赖已具备，Issue 保持 open，待最终人工验收及确认提交。

<!-- local-implementation -->
## 当前本地实施状态（2026-12-06）

官方Windows原生PG18.7/Qdrant1.20.3持久运行；未更新Windows、未安装Docker。

本地代码尚未提交/推送，Issue保持开放。对应AC及证据见 docs/development/implementation-report.md，操作步骤见 docs/development/ui-acceptance.md。真实模型、真实QQ和生产容器没有冒充通过。
<!-- /local-implementation -->
