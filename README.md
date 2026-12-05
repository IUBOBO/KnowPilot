# KnowPilot

KnowPilot 是面向高校实验室的科研知识协作 Agent。团队可以自托管知识库，在论文、实验资料和业务台账中检索证据，追溯问答引用，并管理科研成果与个人成长记录。

## 项目功能

| 功能 | 可以做什么 |
| --- | --- |
| 知识库与统一检索 | 批量上传 PDF、DOCX、Markdown 和 TXT，后台解析并显示处理状态。统一检索支持按材料筛选、查看命中片段，以及在阅读器中核对 PDF 页码和原文。 |
| 知识问答 | Pi Agent 调用检索与业务工具，从可访问的资料中收集证据。回答附带可查看的引用，支持多轮追问。管理员可查看运行 Trace。 |
| 知识沉淀与研究笔记 | 核对原文及上下文，补充依据并逐条确认知识草稿。研究笔记默认私有，支持 Markdown 和 PDF 导出，保存失败时保留编辑内容。 |
| 科研指导与成长 | 按人归档导师意见和学生回应，核对来源，关联投稿、专利与毕业条件。经过授权的记录可作为科研建议的依据。 |
| 人员与成果台账 | 管理人员、投稿、专利及学位论文。Excel 导入支持预检、列映射和问题行复核，也可按人查看成果及来源。期刊库记录年度影响因子与学科分区。 |
| 运行管理 | 按角色配置权限，从管理概览定位索引或解析失败及待处理反馈，并查看模型用量和预算。 |

[知识草稿与原文对照](docs/verification/knowledge-layout/草稿与原文上下文-1280.png) · [人员成果工作台](docs/verification/workspace-improvements/controls/outcomes-1366-light.png) · [期刊分区库](docs/verification/workspace-improvements/journals/journals-1280-light.png)

## Agent 与检索

- **Agent 运行**由 Pi Agent 管理工具调用。服务端校验工具参数，按访问权限收集证据，并记录运行事件供 Trace 查看。
- **混合检索**使用 SQLite FTS5/BM25 关键词召回、本地向量召回和 RRF 排名融合，可选 Cross-Encoder 重排。向量以 Float32 BLOB 存在 SQLite 中，由服务进程计算相似度。模型权重缺失时仍可使用关键词检索。
- **证据与入库**通过文档片段和业务记录回填引用。知识草稿经人工确认后才能进入正式知识，研究笔记可以保留回答及其来源。

## 本地启动

需要 **Node.js 22.19 或更高版本**与 npm。以下命令均在仓库根目录执行。

1. 安装依赖。

   ```sh
   npm ci
   ```

2. 将 [`.env.example`](.env.example) 复制为 `.env`，设置 `KNOWPILOT_ADMIN_USER` 和 `KNOWPILOT_ADMIN_PASSWORD`。服务启动时会迁移数据库，并在用户表为空时创建初始管理员。
3. 在两个终端分别运行。

   ```sh
   npm run dev:server
   npm run dev:web
   ```

4. 打开 [网页端](http://localhost:5173)并登录。可通过[后端健康检查](http://127.0.0.1:3000/health)确认服务状态。

可以先在知识库上传一份 PDF，待后台解析完成后到「统一检索」搜索，再打开命中原文。配置模型后，可到「知识问答」就同一份资料提问并核对引用。

### 可选配置

- **模型问答**在 `.env` 中设置 `DEEPSEEK_API_KEY`，用于问答、知识草稿与数据集整理计划。配置的模型服务可能接收问题及相关证据片段。
- **本地向量**运行 `npm run fetch-model -w @knowpilot/server` 下载向量模型。对已有资料运行 `npm run embed -w @knowpilot/server` 补建向量。需要重排时，可运行 `npm run fetch-reranker-model -w @knowpilot/server` 并将 `KNOWPILOT_RERANK_ENABLED` 设为 `1`。
- **期刊数据**支持在页面录入，也可运行 `npm run seed-journals -w @knowpilot/server -- --file path/to/journals.json` 导入有权使用的本地数据。输入结构见[虚构测试样例](apps/server/src/submissions/seed/journals.example.json)。

## 项目结构

| 路径 | 内容 |
| --- | --- |
| [`apps/web`](apps/web) | React、TypeScript、Vite 前端，包含检索、问答、原文阅读器及科研工作台。 |
| [`apps/server`](apps/server) | Hono API、SQLite 迁移、Pi Agent、检索和业务服务。 |
| [`packages/shared`](packages/shared) | 前后端共享的 TypeScript 类型、TypeBox 数据协议及结构化回答协议。 |

数据库、上传原件与数据集默认保存在 `data/`，模型权重默认保存在 `.cache/huggingface/`。迁移存储位置时可在 `.env` 中设置 `DB_PATH`、`UPLOAD_DIR`、`DATA_ROOT` 和 `HF_HOME`。已有实例升级前请备份数据库与上传原件。公开部署请配置 HTTPS 和 `COOKIE_SECURE=1`，并检查访问权限。

## 构建与验证

```sh
npm run typecheck
npm run build -w @knowpilot/web
npm run verify:growth
npm run verify-document-ingest-jobs -w @knowpilot/server
npm run verify-knowledge -w @knowpilot/server
npm run verify-journal -w @knowpilot/server
npm run verify-auth -w @knowpilot/server
```

[近期界面与功能验收](docs/verification/workspace-improvements/验收记录.md) · [项目路线图](ROADMAP.md)

## 原件路径与独立代码目录

复用旧数据库时，同时保留 DB_PATH、UPLOAD_DIR 和旧记录的相对路径基准。若代码目录改变，在本机 .env 中设置 DOCUMENT_SOURCE_ROOT 为原项目的绝对目录；未设置时仍沿用当前代码根目录。新上传、入库、去重、读取和删除共用这个基准，不需要批量改写旧记录。UPLOAD_DIR 的目录边界校验仍保留。

本地启动也可显式传入：

```sh
npm run review:local -- --db "<已有数据库绝对路径>" --source-root "<原项目绝对目录>" --port 3087
```

先在隔离库运行 `npm run verify-document-sources -w @knowpilot/server`。该检查不读取用户材料，也不调用模型。
