# 仓库目录与模块边界

当前根目录是`E:/Agent/project3/new`，对应远程仓库根，未来提交时不额外套一层new。代码来自main e8e69813400259df2bb9d5dfc1bebb24dc64393a。PRD中的ecb2df3为调研时历史引用；本轮执行以本目录基线为准，保留主线已有修复。

```text
new/
  apps/
    server/             Hono应用、领域服务与现有检查
    web/                React工作台、页面、组件与UI检查
  packages/shared/      TS/TypeBox协议与公共类型
  scripts/
    dev/                快照、临时环境与任务检查
    fixtures/           可重复使用的合成测试材料
  docs/
    product/            当前执行PRD
    architecture/       目录边界与已确认架构
    development/        开发流程、最少验收、数据约定
    issues/             Issue镜像、catalog.json和DAG
    plans/              当前工作包与第一轮计划
  data/                 本机真实数据与导入登记，Git忽略
  tmp/                  主线快照、历史文档、临时脚本、日志、截图、测试库
  .github/              Issue模板；按需增加CI
  .env                  本机秘密和路径，Git忽略
  AGENTS.md             开工时必读的简短规则
  README.md             用户与开发入口
  ROADMAP.md            当前轮次与任务入口
  PLANS.md              当前Plan格式
  package*.json         工作区和锁定依赖
```

## 当前保留与按Issue引入的模块

| 职责 | 当前复用 | 新能力由哪个Issue引入 |
|---|---|---|
| 身份与数据访问 | server/src/auth、db | PU-01工作区/RLS；PU-02异步PG repository与迁移 |
| 摄入/解析/OCR/分块 | server/src/documents | PU-04索引同步；PU-05解析报告/预览 |
| 检索与证据 | server/src/retrieval、documents/search/ranking-text | PU-06三类来源统一检索；Qdrant适配在server/src/indexing，统一检索在retrieval/unified；HTTP入口复用该服务 |
| 知识提案 | server/src/knowledge | PU-07新增wiki领域；PU-08新增faq领域，共用草稿/来源/审核基础 |
| Agent/主题/记忆 | server/src/agent、research、research-notes | PU-03稳定分区、单写执行和PG投影 |
| 渠道接入 | 当前问答应用服务 | PU-12新增server/src/im/qq，入口不复制第二套RAG |
| 原科研业务 | submissions、people、growth、datasets、uploads等现有模块 | PU-02迁库；PU-11整理UI，保留原操作与停用状态 |
| Web | src/pages、components、pages/ask、components/evidence | PU-09设计token/布局；PU-10工作台；PU-11知识和业务页面 |
| shared | 当前来源/回答/研究类型 | 新增workspace/wiki/faq协议时版本化，旧HTTP/SSE兼容 |
| 部署 | 现有启动与备份脚本 | ENV-01/PU-13需要真实配置时才新增deploy目录 |

本轮没有全量重命名apps/server、apps/web、packages/shared，避免只因目录名改变破坏脚本、包名和接口。新模块按领域放置，HTTP路由/服务/repository在同领域内分工；已有相同职责优先扩展，不同时存在两份业务真相源。公共抽象只有出现真实复用后才抽取。

历史docs已移到tmp/history/docs，完整main快照也保留原结构。现有PI离线检查仍需要的冻结JSON已移到其fixtures旁，代码读取位置同步更新；没有删掉测试所需材料。

## 文件与数据去向

源码、共享契约、可复用合成fixture和必要配置示例可提交。秘密和真实数据留在data/.env；下载缓存、模型和Docker公共存储复用E:/tool。项目临时过程文件全部进入tmp。

node_modules与dist属于标准依赖/构建生成目录，由包工具管理并忽略提交；不要在这些目录放人工维护内容。当前已按新仓库锁文件安装独立依赖，并构建/启动本地应用；不能把父目录node_modules中的shared链接误当新仓库依赖。

当前已引入 workspaces（身份与RLS）、indexing（Qdrant/outbox）、im/qq（QQ官方接入）、operations（协调检查点），以及deploy配置。documents/chunk-preview负责预览，正式块在索引确认后切换；knowledge共用Wiki/FAQ提案、审核与模型授权任务。
