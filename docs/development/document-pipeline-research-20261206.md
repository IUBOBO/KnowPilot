# KnowPilot 文档解析、分块与研究检索重构调研

调研日：2026-12-06。范围：论文 PDF、制度文件、DOCX、Markdown/TXT，以及研究分析中的检索、上下文组装和原文阅读。本文是重构建议，未实施重构。

活动目录 `E:/Agent/project3/new`，基线 `e8e69813400259df2bb9d5dfc1bebb24dc64393a`。已核对当前工作副本、父子 AGENTS、ROADMAP、PLANS 和 GitHub #156/#157/#166；保留全部既有未提交改动。开工主线快照：`tmp/versions/main-20261206-172733-e8e69813/main`，脚本报告 `activeTreeModified=false`。本轮不安装解析器、不重新解析或外发私人材料、不重建索引、不迁移数据库、不提交 main。

证据分为：当前源码中可确认的事实、官方项目/论文公开描述、对 KnowPilot 的设计建议。论文结果不等同本机效果，检索定位成功也不等同答案结论得到语义证明。

## 1. 先回答：究竟检索块、章节还是整个文档

常见且适合本项目的模式是：**索引较小的检索单元，命中后组装足够完整的证据上下文，阅读时打开更大范围的原文并定位证据。** 三者不必等长，也不应由同一个 chunk 字段承担全部职责。

| 层次 | 处理对象 | 用途 | 本项目建议 |
| --- | --- | --- | --- |
| 原件与规范解析 | 完整 PDF/DOCX/MD、页面、章节、段落、表格、公式及定位信息 | 保存内容与版面真相；支持重新切块和原文阅读 | 独立、不可变、版本化保存 |
| 检索单元 | 段落/子段、条款、表格行组、Wiki 小节、FAQ 问答表达 | 让关键词/向量索引找到具体相关位置 | 相对小且可独立理解；标题路径进入检索表示 |
| 模型上下文 | 命中单元所属父段、必要的相邻段、条件/例外、相关表头/图注 | 让模型获得完整证据后分析 | 按问题、结构和预算组装；与检索块分别设计 |
| 用户阅读 | 完整原件或连续的本节/本页正文 | 阅读背景、核对关键语句 | 默认回答；点击引用后打开原文，支持整篇阅读和准确定位 |

“检索每一个块”通常指索引里的候选单位是块，**不是每次把所有块逐个交给大模型阅读**。关键词检索和向量索引负责找候选；之后仅对候选重排、回填正文和组装上下文。微软官方同样把 RAG 主检索索引设计在 chunk 上，并关联 parent 元数据。[微软父子索引](https://learn.microsoft.com/en-us/azure/search/search-how-to-define-index-projections)

命中一个块后，也不应无条件把所属论文全部发给模型。短文件且问题要求通读、预算允许时可以全文输入；长论文/长制度需要章节覆盖、分页深读或分阶段汇总。界面能打开全文，不意味着模型已经读过全文，更不能把几个命中片段的分析标成“通读全文”。

例：某制度第 7 条主句在第 3 页，例外条件在第 4 页。检索可以先命中主句，但模型证据必须补齐相应例外；引用仍分别记录真实页码。用户点击引用时，可以看到整个条款或整份制度，关键原句高亮。不能为了保住单一 page 字段就永远切断条款，也不能把两个页面伪记成一个页码。

## 2. 当前实现：哪些可复用，哪些确实需要重构

以下是源码审查结论，未据此宣称用户全部 PDF 都解析错误。

| 当前能力/限制 | 源码证据 | 判断 |
| --- | --- | --- |
| 已支持 PDF、DOCX、MD、TXT；老 `.doc` 明确提示转为 DOCX | [extract.ts](E:/Agent/project3/new/apps/server/src/documents/extract.ts:108)、[upload.ts](E:/Agent/project3/new/apps/server/src/documents/upload.ts:22) | 格式分派和明确失败状态可复用；其他格式不能直接宣称支持 |
| PDF 基于 pdfjs 文字项、坐标、字号和启发式规则重排行/识别标题与表格；扫描空页可 OCR；DOCX 用 mammoth | [extract.ts](E:/Agent/project3/new/apps/server/src/documents/extract.ts:306) | 已有实际能力，但不是完整的版面理解管线；复杂双栏、表格、公式应按样本评估 |
| OCR 目标主要来自没有文字行的页面 | [extract.ts](E:/Agent/project3/new/apps/server/src/documents/extract.ts:208) | “文字层存在但乱码/顺序错”不等同空页；需要质量诊断与按页回退策略 |
| 通用 ParsedBlock 只有 heading/body/table、单页码、章节路径；有特定分式来源扩展，但没有通用元素/文字 span 坐标契约 | [extract.ts](E:/Agent/project3/new/apps/server/src/documents/extract.ts:42) | 不能据此支持所有文字、公式和图片的精确版面高亮；需独立规范结构层 |
| 按章节/段落/句子切分，表格独立；超大表按行拆并重复表头；小块尝试合并 | [chunk.ts](E:/Agent/project3/new/apps/server/src/documents/chunk.ts:61) | 这些边界意识值得保留；不是完全随机硬切 |
| 检索块强制不跨页，默认中文 600 字/西文 1200 字符、小块阈值 80、表格 2000 字符 | [chunk.ts](E:/Agent/project3/new/apps/server/src/documents/chunk.ts:88)、[配置](E:/Agent/project3/new/packages/shared/src/chunk-preview.ts:7) | 页码定位与语义边界耦合；字符阈值是启发式，不能替代实际 tokenizer 和模型上限 |
| 平台文档正文由 `chunks.map(...).join(...)` 构成，索引 part 对应旧 doc_chunks | [sync-source.ts](E:/Agent/project3/new/apps/server/src/documents/sync-source.ts:14) | 规范全文与检索投影没有充分解耦；以后加入重叠块还可能把阅读正文拼重复，应优先改这里 |
| PG 权限过滤/正文回填，Qdrant dense 与打分文本检索、RRF、可选重排、来源链归组已存在 | [unified.ts](E:/Agent/project3/new/apps/server/src/retrieval/unified.ts)、[qdrant.ts](E:/Agent/project3/new/apps/server/src/indexing/qdrant.ts) | 保留该底座；不能因其他项目某个驱动没有 BM25 就误判本项目没有关键词打分 |
| 研究流程共同检索 FAQ、Wiki、原文；FAQ 条件与反例随答案提供；有按来源预算和查询窗口 | [knowledge-retrieval.ts](E:/Agent/project3/new/apps/server/src/agent/knowledge-retrieval.ts:25)、[knowledge-sources.ts](E:/Agent/project3/new/apps/server/src/agent/knowledge-sources.ts) | 三类接入和预算可复用；现有窗口主要在命中正文内部选择，不能视为已实现完整父段扩展 |
| 已有 read_paper 分页深读；其中 section 分支实际是在所属资料内再检索 | [knowledge-retrieval.ts](E:/Agent/project3/new/apps/server/src/agent/knowledge-retrieval.ts:109) | 深读工具保留；需让“读某节”对应明确结构范围，而不只是换一次查询 |
| 阅读器可展开本页/本节/邻近内容；历史引用有隔离；当前 PDF 邻域按同页返回，无页码长节最多 25 块 | [repo.ts](E:/Agent/project3/new/apps/server/src/documents/repo.ts:322) | 是阅读层扩展，不能当作模型已经获得相同上下文；旧历史行为必须保留 |

当前证据预算包括单次检索 8000 字符、整次运行 60000 字符；超预算窗口策略使用单条 2000 字符等限制，低于总预算时原样提供候选文本。它们是字符预算，不是准确 token 预算，也不意味着每次真的提供这么多文字。[context-budget.ts](E:/Agent/project3/new/apps/server/src/agent/context-budget.ts:30)

既有本地审计记录曾发现某 17 页论文有 78 块、12 块不足 80 字；这是历史统计，不是本轮重新测量。短标题、公式和有效短条款都可能很短，不能只凭长度判错或删除。[此前审查记录](E:/Agent/project3/new/docs/development/reading-feedback.md)

优先问题因此是：**先把完整结构/原文定位建好，再设计检索与上下文，不是只把 600 改成 1000，或把整篇 PDF 一律送给模型。**

## 3. 开源项目与大厂架构参考

以下官方 release 和默认分支快照在 2026-12-06 核对。**发布版用于版本追踪，能力审阅来自表中固定 main 提交及在线官方文档；不能把 main 的全部能力反推为发布版已包含。** 这些是参考版本，不是立即安装/升级决定。

| 项目 | 已核实发布版 / 阅读快照 | 可借鉴的具体流程 | 适用边界 |
| --- | --- | --- | --- |
| 腾讯 WeKnora | [v0.9.1](https://github.com/Tencent/WeKnora/releases/tag/v0.9.1)，2026-11-24；main `2bb781eb` | [异步文档管线](https://github.com/Tencent/WeKnora/blob/2bb781eb6a25bc48c0d5b52d1d7ee259d8996a90/website-docs/02-architecture/03-document-pipeline.md)、[父子/邻域上下文装配](https://github.com/Tencent/WeKnora/blob/2bb781eb6a25bc48c0d5b52d1d7ee259d8996a90/internal/application/service/chat_pipeline/merge.go)、[独立原件定位契约](https://github.com/Tencent/WeKnora/blob/2bb781eb6a25bc48c0d5b52d1d7ee259d8996a90/internal/types/source_locator.go) | 父子分块是配置项，不是所有存量文档默认已使用；轻量 builtin PDF 不等于专门的科研表格/公式解析器 |
| Dify | [1.20.0](https://github.com/langgenius/dify/releases/tag/1.20.0)，2026-11-18；main `8394eb19` | [父子模式](https://docs.dify.ai/en/self-host/use-dify/knowledge/create-knowledge/chunking-and-cleaning-text.md)用子块匹配、父块作为上下文，父级可按段落或 Full Doc；检索和上下文传递分离 | 官方 Full Doc 有长度边界；不是允许任意长论文整文输入。内置 PDF 文本提取不能保证复杂版式完整 |
| RAGFlow | [v1.0.0](https://github.com/infiniflow/ragflow/releases/tag/v1.0.0)，2026-11-06；main `ab0327fd` | [按材料配置分块](https://github.com/infiniflow/ragflow/blob/ab0327fd7c51386d961ee506ad16016c96d335a5/docs/guides/agent/ingestion_pipeline/configure_chunker_component.md)，[区分候选与上下文 TopN](https://github.com/infiniflow/ragflow/blob/ab0327fd7c51386d961ee506ad16016c96d335a5/docs/guides/chat/chat_configuration.md)，DeepDOC/原件对照与可选父块回捞 | 候选池不等于最终送模型的片段数；解析服务/模型需要配置，不能将某个可选后端当固定默认 |
| Docling | [v2.156.0](https://github.com/docling-project/docling/releases/tag/v2.156.0)，2026-12-02；main `a0bd0155` | [DoclingDocument](https://github.com/docling-project/docling/blob/a0bd0155522ad8d058d78a642f65b7fb4335a652/docs/concepts/docling_document.md)保存元素、层级与来源；[HybridChunker](https://github.com/docling-project/docling/blob/a0bd0155522ad8d058d78a642f65b7fb4335a652/docs/concepts/chunking.md)在结构分块上施加 tokenizer 约束，模型输入可附真实标题/图注 | HybridChunker 的“混合”是结构与长度约束，不是混合检索。标准 PDF 的 OCR/表格开关默认开启，公式/code enrichment 默认关闭，需按论文场景另行处理 |
| MinerU | [4.3.0 发布](https://github.com/opendatalab/MinerU/releases/tag/mineru-4.3.0-released)，2026-12-01；main `a42ef86c` | [MiddleJson 2.0](https://github.com/opendatalab/MinerU/blob/a42ef86cf9a92406685607ace87eb953891b1d16/docs/next/middle-json/current-medium.md)表达页面、块、表格/公式及来源；Markdown/方便消费的内容视图从中派生 | 4.x 中间协议、CLI JSON、Structured Content 与旧 content_list 不可混用；块级 bbox 不能自动视为逐字定位 |
| 微软 GraphRAG | [官方查询架构](https://microsoft.github.io/graphrag/query/overview/)，在线文档 | 局部查询结合图谱信息与原文块；全局查询利用社区报告做多阶段综合；仍保留普通向量 RAG 对照 | 主要启发是区分事实查找和全局概览。全局图谱报告查询成本更高，不建议作为本轮解析重构的先决条件 |
| 微软 Azure AI Search / Foundry IQ | [结构化分块](https://learn.microsoft.com/en-us/azure/search/search-how-to-semantic-chunking)、[父子索引](https://learn.microsoft.com/en-us/azure/search/search-how-to-define-index-projections)，在线文档 | 先识别标题、段落等结构，再生成检索子文档，并保留父文档身份/元数据 | 这里作为厂商架构参考；托管云能力不是完整开源平台，本项目无须迁云或采购该服务 |

WeKnora 最值得借鉴的两点：

1. 父块、邻块扩展和最终去重属于检索之后的上下文装配；读全文的工具另有分页和预算，不把“支持全文”解释成默认一次发全文。[Merge](https://github.com/Tencent/WeKnora/blob/2bb781eb6a25bc48c0d5b52d1d7ee259d8996a90/internal/application/service/chat_pipeline/merge.go)、[read_document](https://github.com/Tencent/WeKnora/blob/2bb781eb6a25bc48c0d5b52d1d7ee259d8996a90/internal/agent/tools/read_document.go)
2. 位置绑定原件哈希、引用原句与多个来源区域，PDF 阅读器对精确、局部、重复/歧义和缺失映射分别处理。这比“找到第一个相同字符串就标黄”更适合科研文档。[SourceLocator](https://github.com/Tencent/WeKnora/blob/2bb781eb6a25bc48c0d5b52d1d7ee259d8996a90/internal/types/source_locator.go)、[PDF 定位验证](https://github.com/Tencent/WeKnora/blob/2bb781eb6a25bc48c0d5b52d1d7ee259d8996a90/frontend/src/utils/pdfSourceLocate.ts)

需要防止的后端误读：WeKnora 此快照的 Qdrant 关键词驱动用 MatchText/Scroll，而非 BM25 排名。[分后端官方说明](https://github.com/Tencent/WeKnora/blob/2bb781eb6a25bc48c0d5b52d1d7ee259d8996a90/website-docs/03-features/05-retrieval-engines.md) **本项目不同**：已有代码使用 scoring 文本索引和 TextQuery；本机只读根端点确认 Qdrant 1.20.3，官方已提供相应全文 BM25 查询机制。[Qdrant 官方全文检索](https://qdrant.tech/documentation/search/text-search/full-text-search/) 本轮只确认机制和服务版本，没有重跑本项目检索准确率实验。

复用许可也必须锁版本：本次 WeKnora、Docling 为 MIT，RAGFlow 为 Apache-2.0；Dify、MinerU 当前许可均有附加条件，模型权重/依赖也需分别检查。这里建议学习流程与接入解析器，不建议直接搬整个应用前端/后台来替换 KnowPilot。[WeKnora 许可](https://github.com/Tencent/WeKnora/blob/2bb781eb6a25bc48c0d5b52d1d7ee259d8996a90/LICENSE)、[Dify 许可](https://github.com/langgenius/dify/blob/8394eb190b16544e0d6c8b005fd18d7f07a00e71/LICENSE)、[RAGFlow 许可](https://github.com/infiniflow/ragflow/blob/ab0327fd7c51386d961ee506ad16016c96d335a5/LICENSE)、[Docling 许可](https://github.com/docling-project/docling/blob/a0bd0155522ad8d058d78a642f65b7fb4335a652/LICENSE)、[MinerU 许可](https://github.com/opendatalab/MinerU/blob/a42ef86cf9a92406685607ace87eb953891b1d16/LICENSE.md)

更细的路由、默认值、协议及 52 条一手链接记录在 [外部调研底稿](E:/Agent/project3/new/tmp/research/document-pipeline-open-source-20261206.md)，该文件位于 tmp，不作为已实施功能清单。

## 4. 近期论文与研究进展

论文日期按一手页面核实，不把基础论文冒充最新进展，不把公开榜单成绩当成本项目效果。

| 工作与已核对版本 | 实际研究内容 | 对本次重构的影响 |
| --- | --- | --- |
| [腾讯 HiChunk，ACL 2026](https://aclanthology.org/2026.acl-long.1372/)；[官方代码](https://github.com/TencentCloudADP/hichunk) | 层级文档结构、用于分块评估的 HiCBench、Auto-Merge 动态调整检索片段粒度 | 很贴近当前问题：叶子命中不必直接作为最终上下文。先实现确定性的父子关系，再比较是否值得引入其训练/结构化方法 |
| [PaddleOCR-VL-1.8，2026-12-02 预印本](https://arxiv.org/abs/2612.04209)；[官方模型卡](https://huggingface.co/PaddlePaddle/PaddleOCR-VL-1.8) | 两阶段解析、0.9B 识别模型、PP-DocLayoutV4 的几何定位及阅读顺序建模；面向复杂表格/公式等内容 | 最新候选之一，说明版面顺序和位置是核心能力；新发布模型仍需本机样本和运行成本对照，不能仅看厂商分数选型 |
| [OCR 基础模型时代综述，2026-11-03](https://arxiv.org/abs/2611.04874) | 梳理模块化、文档专用 VLM、混合流程等路线，并讨论漏字、生成幻觉、定位不足和推理成本 | 不把“生成流畅 Markdown”当成可靠解析；原图/原件对照、数字/否定词保真与坐标映射必须单独检验 |
| [学术长文分块比较，2026-07-02 预印本](https://arxiv.org/abs/2607.01852) | 在其学术长文与配置下，聚类式语义分块没有胜过较简单策略；文档预处理和问题类型影响结果 | 不应默认引入大模型/聚类分块。结构优先加有界长度可以作为低成本基线；结论限于该实验设置 |
| [PureDocBench，2026-09-27 v2](https://arxiv.org/abs/2605.07492v2) | 对同一内容提供干净、数字退化、真实退化条件，评估文字/表格/公式/读序 | 代表性样本必须包括扫描、压缩、倾斜和低质量页，不能只用清晰电子论文验收解析器 |
| [Late Chunking，2024 首发、2025-07 v3](https://arxiv.org/abs/2409.04701v3) | 先用长上下文模型获得 token 表示，再在 pooling 阶段切分成块向量，使块携带上文信息 | 解决向量表示失去上下文的问题；需要 token 级表示和合适模型接口，不是取整篇一个向量后“切开”，也不能代替原文结构与上下文扩展 |
| [Anthropic Contextual Retrieval，2024-09](https://www.anthropic.com/research/contextual-retrieval) | 在 chunk 的检索表示中加入解释它所属文档/背景的上下文，并结合关键词/向量与重排 | 可先确定性加入真实标题/章节路径；模型生成的背景说明要与原文分开，不能作为可逐字引用的权威证据，批量生成还会带来外发与费用 |
| [RAPTOR，2024](https://arxiv.org/abs/2401.18059)；[微软 GraphRAG 查询架构](https://microsoft.github.io/graphrag/query/overview/) | 前者做层级聚类摘要；后者区分原文/实体局部查询与社区报告全局查询 | 有利于讨论跨文档主题概览，但不应先用图谱工程替代基础解析。摘要/社区报告用于导航或综合，关键结论仍需落回原文 |
| [ColPali，2025-02 v6](https://arxiv.org/abs/2407.01449v6) | 利用页面图像的视觉表示进行文档检索，减少对纯文本抽取的依赖 | 可作为图表密集论文的后续补充召回。页面命中不是已得到精确原句；仍需回读页面/结构证据，多向量存储和视觉模型成本另算 |

上述核对以官方论文页面、部分正文和作者仓库为依据；没有复现这些论文实验，也未证明任何方法在 KnowPilot 上的准确率提升。公开模型/代码的可用性与可稳定部署、适配本机是不同问题。

## 5. 建议的新管线

```mermaid
flowchart TD
  A[上传并保留原件与文件版本] --> B[格式和页面质量分流]
  B --> C[本地版面解析 / 必要的 OCR]
  C --> D[规范文档：章节、元素、表格、公式、页码和坐标]
  D --> E[语义父段 / 子检索单元 / 来源 spans]
  E --> F[PG 权限与版本真相 + Qdrant 检索投影]
  Q[用户问题] --> G[识别问题类型和资料范围]
  G --> H[授权范围内关键词与向量召回]
  F --> H
  H --> I[融合与重排]
  I --> J[去重、父段扩展、关联条件与预算控制]
  D --> J
  J --> K[研究 Agent 按需深读并综合回答]
  K --> L[校验原句、版本与定位]
  L --> M[直接展示回答；按需全文阅读与高亮]
```

这里的“语义父段”是按标题、条款、段落、表格等真实结构建立的容器，不要求先用 LLM 为每段做主题判断。原件、规范解析、检索投影、模型上下文和阅读器各有边界；替换一个解析器或调整块大小不应同时重写全部模块。

### 5.1 不同格式分别怎么解析

| 材料 | 解析方法建议 | 必须保存的信息 |
| --- | --- | --- |
| 文字型论文 PDF | 版面结构解析，恢复双栏阅读顺序、章节、正文、图注、表格和公式；按页质量差异分流 | 页码、页面尺寸/旋转、元素框与顺序、文字 span；图/表/公式与说明的联系 |
| 扫描/混合 PDF | 对需要的页面或区域 OCR，不因已有少量文字层就认定整页可靠；必要时局部重识别 | OCR 引擎/版本、区域坐标、置信度/质量警告；保留原扫描图，不能用润色文字替代它 |
| 制度 PDF | 还原“章—条—款—项”、定义、适用对象、例外和附件；按内容登记版本/生效日期 | 条款身份、上下位关系、跨页 spans、适用条件；未能确认的日期不由模型猜测 |
| DOCX | 使用原生结构提取标题、段落、列表、表格、脚注和样式；不要先抹平成纯文本再猜结构 | 段落/表格锚点、标题路径、原件版本。DOCX 原生分页不稳定，不伪造 PDF 页码 |
| 老 DOC | 独立本地转换适配器可转 DOCX/PDF 后解析，原件与派生件分别记录；第一阶段也可继续明确提示另存 | 原始哈希、转换工具与版本、派生文件的对应关系 |
| MD/TXT | MD 用语法树保留标题、列表、代码围栏、表格和引用关系；TXT 按段落/句子组织 | 原始行号/字符位置、节点锚点、版本。代码中的 # 不能误认成正文标题 |
| PPTX/HTML/其他附件 | 根据实际样本再增加适配器；电子表格若属于原业务数据，继续使用已有业务导入 | 每种格式明确支持边界，不承诺“所有文件直接解析” |

推荐先验证 **Docling 作为统一结构解析主候选**，再对复杂中文论文/扫描件与 MinerU、PaddleOCR 比较。解析引擎通过适配器接入统一文档协议；最终谁成为默认引擎，应由代表材料的正确性、时延、内存、坐标输出和许可证共同决定。纯 TS 的轻量提取可以保留为低成本路线或明确标注的降级路线。

主应用、调度、权限、检索、Agent 和 UI 继续 TypeScript/TypeBox/Hono/React。第三方解析器即使用 Python，也仅是本地隔离 worker/服务，由 TS 调用，不把业务改写成 Python。CPU/GPU 并发、超时和模型路径需单独固定；本轮没有测得这些新解析器的本机资源需求，也没有安装它们。

### 5.2 规范文档结构：这次最值得新增的底座

规范结果应能表达：

- 文档/版本/原件哈希、解析器和配置版本、规范化版本。
- 页与尺寸；结构元素的稳定身份、类型、所属章节与阅读顺序。
- 正文、标题、列表、表格/单元格、公式、图片、图注、脚注、参考文献；无法识别的元素明确保留为未知区域。
- 每个元素/文字区间指向原件的一个或多个位置，包含页码、bbox 或 DOCX/MD 锚点；规范文本和原件之间的映射状态可检查。
- 表格保存行列/合并单元格/表头/单位/脚注，不只留一段 Markdown；公式保存可核实的表达与原图位置，不完整时保留降级状态。

完整解析结果必须独立于切块持久化。以后可以在相同规范结果上重新切块或替换 embedding，而无需反复做昂贵的 PDF 解析，也不让每次改切片都改变阅读器里的“全文”。

### 5.3 分块：按材料结构设计父子层级

| 内容 | 子检索单元 | 命中后应补齐的父级/关联内容 |
| --- | --- | --- |
| 论文正文 | 段落或少量连续句；表示中加入真实标题、章节路径 | 完整方法段、前置设定、相邻必要段落；不是自动扩为整篇 |
| 制度 | 完整条款中的子段/项；短条款可整条索引 | 适用对象、前置定义、例外、执行条件、被明确引用的关联条款/附件 |
| 表格 | 小表整表；大表按行组索引，每组带表头/单位/表题 | 相关行、完整表头、必要脚注；不能只给一串数字 |
| 公式/图 | 公式或图注与相邻说明建立链接；需要时另做视觉召回 | 变量定义、公式编号、说明段或图片区域，区分机器识别和人工可核实内容 |
| Wiki | 真实小节/段落 | 所属小节与其原始来源版本 |
| FAQ | 标准问/相似问用于召回，答案作为条目内容 | 同条目的适用条件、反例、版本；不能把条件切到索引之外 |

起步实验可以比较 256/512 token 子块、约 1000–2000 token 的父段上限，结构允许时再适当扩展；这些数字是**待验证起点，不是行业统一标准或已确认生产参数**。先尊重条款、完整句、表格和公式边界，最后才用长度限制兜底。embedding 和 reranker 分别遵守各自真实 tokenizer/输入上限，不能把汉字、字符、token 混为同一种计量。

父子策略下优先尝试不重叠；遇到长段必须拆分时，再比较 0/32/64 token 的局部 overlap，并保存偏移以去重。重叠不能污染规范全文、不能被计为多份独立证据。微软也把固定长度、结构化、语义与组合策略分别列为选项，其给出的长度/重叠只是起步建议。[官方分块说明](https://learn.microsoft.com/en-us/azure/search/vector-search-how-to-chunk-documents)

不再以“块必须不跨页”替代定位设计：允许一个语义单元包含多页 spans，引用记录具体位置列表；页码不是语义边界。一个很短但完整的禁止条款不能因为小于 80 字就删除，孤立页眉或页码则可不进入检索，但仍留在原件/解析层供核对。

## 6. 检索之后怎么让查找和分析一次完成

推荐把流程中的确定性步骤做好，Agent 只处理确实需要判断和追加调查的部分。

1. **范围与版本约束**：沿用 PG 权限、选定资料、发布状态及当前有效版本。补读父段和关联条款时再次检查范围，不能由一个允许的子块带出无权内容。
2. **候选召回**：关键词负责专有名词、公式号、条款号、缩写和精确表达；向量负责语义表达。继续使用现有 Qdrant 文本打分/dense/RRF，不为重构解析再换数据库。
3. **候选重排**：在限定数量的候选上判断相关性。候选数与最终上下文数分开，避免只有最先取出的少数块才有机会进入分析。现有重排是可配置项，不能在报告中默认它始终启用。
4. **结构扩展**：按 parent/section 和显式关联补齐完整证据。命中“方法”时补设定；命中“制度要求”时补条件和例外。相邻仅是线索，不无脑前后各拼几个块。
5. **去重与覆盖**：合并同父段/相同 spans 的命中，按文档、主题和来源链分配预算；同一原论文生成的 Wiki/FAQ 不能被当作三个独立佐证。不同来源的冲突不能去重抹掉。
6. **上下文组装**：在真实 token 预算下选择连续且可定位的原文段。必要时区分“检索表示、给模型的原文、生成摘要”；摘要用于导航时，继续保留回读原文的途径。
7. **研究分析与补查**：Agent 根据缺口调用限定资料内的章节深读/补查工具，再形成答案。不把每个解析、分块、重排环节都改成一个 Agent。
8. **结论与引用**：回答先给结论/分析，再提供按需证据。原句、版本、位置由宿主校验；引用匹配与语义支持分开，缺失条件或不能核实的数字明确说明。

不同问题应选择不同上下文策略：

| 问题 | 应如何取材料 | 不能混淆的边界 |
| --- | --- | --- |
| “这个术语/制度第几条说什么？” | 相关子块 + 完整定义/条款/例外 | 找到一段正文不等于适用条件已经齐全 |
| “总结这篇论文的方法和局限” | 明确论文身份，覆盖摘要/方法/实验/局限；短文可整文，长文按章节通读并分阶段综合 | top-k 的几个片段不等于全文总结 |
| “比较这几篇方法” | 对每篇分别覆盖问题、方法、数据/指标/设定和限制，再综合 | 不能只拿一篇的多数块，也不能把不同实验口径的数字直接排名 |
| “所有制度里有哪些要求？” | 先确定可访问文档集合，再覆盖式遍历或多阶段综合，并报告覆盖范围 | 向量 top-k 不能自动保证“全部” |
| “多少条专利/哪些人登记？” | 继续用原业务台账/结构化工具 | 记录统计不应被文档 RAG 的近似召回替代 |

## 7. 全文与高亮应怎样展示

保留已经确认的“左侧导航—中间研究问答—按需右侧阅读器”。用户直接提问，系统完成查找与分析，不新增必须先手动选块才能分析的操作。

- 默认展示完整分析答案。相同文件的多处证据归入该文件，避免十几个同名来源按钮挤占正文；每条引用仍可定位到不同语句/页。
- 点击引用，PDF 原件阅读器打开正确页，突出显示被引用的原句，并允许继续阅读整篇。结构化阅读可展示完整父段/本节；长节分页加载且明确是否节选。
- “检索词命中”与“回答实际引用的证据”是不同高亮。默认突出后者，不把整个子块、整个父段或查询中的每个词都涂黄。
- PDF 优先用版本化 source spans + bbox 定位；跨页/跨行可以有多个区域，正确处理旋转/缩放。DOCX/MD 使用可核对的节点/行号/字符锚点。
- 只有文本匹配映射时，要求规范化后能唯一对应原句。重复句、OCR 不确定、历史版本不符时明确“未能精确定位”，不给一个看似准确的首处高亮。
- “摘录在此处存在”仅说明位置，不能把它包装成结论已经证实；同时保留依据不足/冲突状态。

解析管理页宜提供三层对照：原件、规范解析结构、检索块/父段预览。普通用户只需上传和查看处理状态；需要检查问题时再打开详细对照，避免把技术参数堆到日常问答页。

## 8. 存储与模块如何适配当前架构

无需因为解析重构再增加一套业务库。

| 存储 | 建议保存什么 | 为什么 |
| --- | --- | --- |
| PostgreSQL | 已有用户/课题组/权限、文档与来源版本、规范结构的可查询元数据、父子/关联关系、source spans、索引作业状态、历史证据 | 可靠版本、权限、关联和事务仍在同一真相源；优先扩展已有 source_versions/source_parts，具体迁移在 PRD 中设计 |
| Qdrant | dense 向量、已采用的文本检索投影、过滤字段和对应版本/索引代次 | 作为可重建的检索投影，不作为原件或权威正文唯一存储 |
| 文件/制品存储 | 原始 PDF/DOCX/MD、派生预览、解析 JSON、页面/区域图像；按文档与解析版本保存 | 原件可恢复，昂贵的解析结果可复用；团队私有材料不混入共享模型缓存 |
| 独立 Durable SQLite | 原 Agent 持久运行/恢复状态 | 沿用现有边界；没有必要因分块重构删除它 |

模型资产继续放在 E 盘共享工具目录并明确命名；业务原件和派生制品沿用项目数据根。本轮没有新建真实数据目录或移动旧数据。

建议将现有模块渐进整理为下列职责，名称只是规划，实施时再核对已有可复用接口：

- `documents/extract` 对接 parser adapter，输出统一结构；外部解析 worker 不直接操作业务库。
- 独立规范结果/定位存储，再由 `documents/chunk` 生成父段及检索单元；`sync-source` 不再把 chunk 拼接当成唯一全文。
- `retrieval/unified` 继续负责授权召回与融合；增加结构化上下文组装能力，复用已有来源链、FAQ 决策与预算。
- `agent/knowledge-retrieval` 区分“找证据”和“读指定节/范围”，继承同一身份/预算和版本，不自行扩大外发范围。
- `shared` 增量、版本化扩展多位置引用和解析协议；Web 阅读器消费可靠位置，兼容旧单 page/chunk 引用。

## 9. 重构顺序与最低验收

这是建议依赖顺序，不是已经创建或实施的新 GitHub Issue。与原 PU-05/PU-06 相衔接，但应为本次独立需求建立新任务合同，避免用旧 UI 完成状态宣称解析重构也完成。

| 顺序 | 交付 | 依赖 | 最少可见验收 |
| --- | --- | --- | --- |
| D0 样本与现状 | 小型固定样本集、问题、已知正确证据位置 | 无 | 能复现双栏、跨页条款、表格、扫描页等实际问题；记录现状，不先全库重建 |
| D1 规范解析与适配 | 统一文档结构、位置/版本协议；候选解析器对照 | D0 | 原件与规范结果能对照，关键文字/数字/读序/表格可核对；坏页有状态 |
| D2 父子检索单元 | 材料特定切分、跨页 spans、去重和预览 | D1 | 条款条件/例外不丢，表头不丢；调块大小不改变规范全文 |
| D3 上下文组装 | 子块召回、父段扩展、覆盖/来源链/预算 | D2 | 检索命中之外必要原文可被补齐；FAQ/Wiki/原文仍共同参与，权限不扩大 |
| D4 引用与阅读 | 原句/multi-span/坐标、全文和历史兼容 | D1、D3 | 点击引用看到正确原件/位置；重复或失效映射不伪高亮；旧历史可读 |
| D5 分批切换 | 新代次索引、局部迁移与回退 | D1–D4 | 新文档先走新管线；旧文档按批次切换，失败仍有原索引，旧引用不被重绑 |

```mermaid
flowchart LR
  D0[样本与现状] --> D1[规范解析]
  D1 --> D2[父子分块]
  D2 --> D3[检索与上下文]
  D3 --> D4[引用与阅读]
  D1 --> D4
  D4 --> D5[分批切换与回退]
```

第一轮可用约 12 份代表文件、约 40 道问题建立一次性对照，而非每次运行全库验证。覆盖清晰/双栏/公式表格论文、扫描/混合页、制度跨页例外、DOCX 和 MD。问题标注“相关段落在哪、必须同时出现什么条件、哪些词/数字不能改变”。

检验分开记录：

1. 解析：正文读序、数字/否定词、表格行列、公式和定位是否保真；重要扫描退化案例单列。
2. 召回/排序：相关证据 Recall@k/排名；与相同语料和预算的旧实现比较，不只看“返回了几块”。
3. 上下文：条件/例外/表头覆盖、重复率、有效 token、每篇论文覆盖范围。
4. 引用/阅读：原件版本、原句与多位置对齐、重复句不误定位；旧历史保持可读。
5. 答案：条件与结论是否被真实证据支持，而不只是引用格式正确。真实模型实验另行明确资料范围/供应商/费用；本轮未运行。

权限泄漏、把新内容绑到旧引用、关键数字/否定词被无提示篡改属于阻断问题。其余质量阈值应在看过基线后确定，不能把推荐参数或公开模型分数写成本项目通过结果。未来授权候选收集/过滤规模也需要独立压测，不能只靠增加块数量承诺多课题组容量。

## 10. 建议结论与本轮边界

推荐路线：**本地结构化解析 + 独立规范文档 + 父子分块 + 关键词/向量混合召回与有界重排 + 按问题扩展上下文 + 原件全文阅读和精确证据高亮。**

优先复用现有 TS、PG/Qdrant、Agent、权限/来源链、预览/索引代次和历史；重点重构 extract 输出、规范结构持久化、chunk 与上下文组装、定位协议。第一轮不默认引入知识图谱、多 Agent 解析、逐块 LLM 摘要、所有文件全文送模型或全库重新嵌入。

后续索引切换必须区分原件版本、解析版本、分块策略版本、embedding 模型与索引代次；相同原件重新解析不能悄悄覆盖历史证据。沿用备份、旧块/证据归档、预览和正式激活机制，先小样本，再新上传，再少量旧文档，不先删除旧库或旧向量。

本轮实际完成的是源码审查、公开一手资料调研，以及本机 Qdrant 根端点版本只读核对（1.20.3）；仅新增本文及 tmp 中的研究记录/主线快照。没有运行业务测试、新解析器基准、重新嵌入、真实模型/QQ 调用、数据迁移或生产资源评估；没有提交代码、创建/关闭 Issue 或改动既有 PRD 合同。
