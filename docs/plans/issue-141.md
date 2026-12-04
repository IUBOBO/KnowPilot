# Issue #141 — 原件路径兼容与失败诊断

- 已获授权：用户确认 Issue 草案并要求提交、实现及本地实测。
- Issue：https://github.com/IUBOBO/KnowPilot/issues/141；关联 #5、#139。
- 基线：819b9e58bf88365be30763d7565fd7b1ef292675；独立分支 codex/fix-original-path-141。

## 范围与方案

复用原件接口、文档上传/解析/删除服务。增加可选 DOCUMENT_SOURCE_ROOT，默认仍为代码根；指定后，历史与新记录统一相对这个稳定目录保存和解析原件路径。UPLOAD_DIR 仍是授权文件边界。绝对路径保留，权限、版本重验和删除保护不放宽。不迁移或批量改写数据库，不自动重建索引。

路径辅助函数由原件接口、上传、入库、重复上传、删除和维护脚本共用。前端区分登录失效、访问不可用、服务异常及网络错误；管理员通过请求编号查询诊断，界面不展示服务器路径。配置示例、README 和本地启动说明同步更新。

## 文件与验证

预计涉及 config.ts、documents/source-path.ts、原件路由、upload/ingest/ingest-jobs/delete/reindex-stale-cli、PDF 错误展示及本地说明。新增隔离 SQLite/临时文件测试，先复现换代码目录后的 500，再检查旧相对路径、合法绝对路径、新上传/去重/入库/删除、重开数据库、缺失和越界文件、匿名/禁用账号。运行类型检查、文档任务及权限回归。真实库只读验证原件响应字节与磁盘哈希，不调用外部模型。

## 风险与恢复

必须显式为旧库配置它原有的路径根；不猜测文件名或绕过上传边界。默认配置兼容旧安装。数据升级前已有备份，部署前再做联合备份；本次无 schema 变更。回退代码及新增配置即可，不回滚用户数据。

## 进度

- [x] 复核已有实现及调用者，确认原件存在且错误来自路径边界。
- [x] 隔离复现与修复：原代码换目录读取返回 500，修复后返回 200 且字节一致。
- [ ] 自动回归、真实库只读验证和本地部署。
- [ ] 用户网页实测；Issue 保持开放。

## 已运行检查

Windows，Node 22.23.2，Edge，本机隔离 SQLite 与合成文件；无外部模型调用。

| 实际命令 | 结果 |
| --- | --- |
| npm run typecheck | PASS：server/web/shared |
| npm run verify-document-sources -w @knowpilot/server | PASS：两个代码目录、旧相对/绝对路径、新上传/真实后台解析/删除、数据库重开、缺失/越界、匿名访问 |
| npm run verify-document-ingest-jobs -w @knowpilot/server | PASS：原解析/删除/重试与缓存回归 |
| npm run verify-auth -w @knowpilot/server | PASS |
| node --import tsx apps/web/tests/verify-pdf-errors.mjs | PASS：500、401、403、404、网络失败及损坏 PDF；请求编号安全展示 |

配置与业务存储无 schema 改动。真实库的只读原件校验与用户网页实测将在两项修复集成后进行；尚未声明全部验收完成。
