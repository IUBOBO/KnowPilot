# KnowPilot RAG 重构执行 PRD（四板斧）

版本：1.0｜日期：2026-12-06（Asia/Shanghai）｜状态：用户已确认按全部依赖工作包本地实施；不提交 main。本文中的“拟定/未执行”为设计基线，实际进度与证据见 [实施计划](../plans/RAG-REFACTOR.md)。

活动仓库：`E:/Agent/project3/new`。本轮 HEAD：`e8e69813400259df2bb9d5dfc1bebb24dc64393a`，工作副本已有 577 项未提交条目；本设计以当前源码及锁文件为准，不把 HEAD 当作未提交功能的完整内容。主线快照：`tmp/versions/main-20261206-175240-e8e69813/main`，快照脚本报告活动文件未改。

读者：产品负责人、前后端/检索/解析开发、验收人员。输入：[文档管线调研](E:/Agent/project3/new/docs/development/document-pipeline-research-20261206.md)、本轮实际 RAG 核对、[平台总 PRD](E:/Agent/project3/new/docs/product/execution-prd.md)、当前 PU-05 #156、PU-06 #157 和 UX-06 #166 的现状。

本文是独立的 RAG 专题执行合同，FR-101 起、AC-101 起为新增编号，不重排或删除总 PRD 原编号。ART 编号仅在本文内解释。用户确认后，本文覆盖旧 PRD 中与新解析、分块、重排、上下文和定位技术选择冲突的部分；其他业务、授权、数据保留、QQ、预算和界面约束继续有效。旧总 PRD 不在本轮改写，以免把待确认方案误记成已批准实施。

“可完全推翻现有改动”的落实：允许替换相关 RAG 内部实现及重新整理其模块，不要求保留低质量算法或兼容内部函数名；原件、原数据、历史回答/引用、笔记、知识版本和外部协议兼容边界不得作为重构代价删除。所有本期模块、接口、参数和指标均为拟实现目标；本轮未安装软件、修改代码/配置/数据库/索引、调用真实模型或提交 main。

## 0. 任务

### 0.1 要办成的事

实验室成员上传获准论文或制度文件后，可以直接提问、查找和分析；系统先找到相关内容，补齐必要设定、条件、例外和图表说明，再给出可核对的答案。点击引用打开完整原件/连续结构正文并定位实际证据。短文件可以在预算内通读，长文件按章节续读，不能把 top-k 片段包装成全文分析。

贯穿案例（合成）：《仪器使用制度》条款主句在第 3 页，例外条件续在第 4 页。用户问“周末能否独自使用设备？”正确流程必须同时看到主句与例外；甲组不得读取乙组同名制度；旧回答继续引用当时的旧版条款，而不是被新解析结果替换。

首版覆盖 PDF（原生/扫描/混合、双栏论文和制度）、DOCX、MD、TXT；保留现有单文件 50 MiB 上限。`.doc` 继续提示另存 DOCX，PPTX/HTML/其他附件列为后续适配，不能因解析器支持就自动扩大上传范围。

最短路径：知识库上传 → 后台本地解析并保存完整结构 → 私有可检索/按原流程发布 → 智能问答直接提问 → 混合检索与重排 → 父段/关联上下文补齐 → 研究分析 → 按需原文高亮。保持三个知识入口、顶部提问、Enter/Shift+Enter、框下耗时与按需阅读器。

### 0.2 当前事实与本期决策

| 模块 | 当前事实 | 本期明确决策 |
| --- | --- | --- |
| PDF/DOCX/MD 解析 | PDF.js/本地 OCR、mammoth 与文本启发式；通用结构与定位不足 | PDF/DOCX 主路径换成本地 Docling 适配器；MD 用 AST；TXT 用段落/句子；旧解析保留为历史/显式降级适配 |
| 全文 | 平台正文由 doc_chunks 拼接 | 新增独立规范文档 IR；全文从 IR 的阅读顺序派生，禁止由重叠检索块拼接 |
| 分块 | 同页/章节/段落/句子规则，默认 600/1200 字符，无固定 overlap | TS 确定性父子分块，实际 tokenizer 计量；语义父段允许跨页，完整来源 spans 独立保存 |
| 召回 | Qdrant BM25＋BGE-M3 dense，PG 授权，RRF | 沿用并整理为统一受权检索服务，三类资料继续共同检索 |
| 重排 | bge-reranker-base q8 文件已存在，配置关闭 | 新 RAG profile 默认开启本地 Cross-Encoder；超时/不可用明确回退 RRF |
| 上下文 | 命中正文内部选窗口、字符预算、分页深读；无完整自动父段补齐 | 新 ContextAssembler：父段/条件/例外/表头/定义补齐、位置去重、覆盖与 token 预算 |
| 定位 | 单页块引用与文本匹配等已有能力 | 版本化原句＋多位置＋精度等级；原生 PDF 句级定位，扫描件按实际坐标能力降级 |
| Agent/存储 | Pi＋TS，PG 主库、Qdrant 投影、Durable SQLite | 保留；不引入 LangChain/LlamaIndex 主框架、图数据库、Redis 或第二套 Agent Runtime |

本期默认采用 Docling，不同时建设三个解析后端。MinerU 4.3.0 / PaddleOCR-VL-1.8 仅作为 D0 发现 Docling 在阻断样本上不满足要求时的替代验证候选；如需替换，先更新本 PRD 的选型记录、协议适配及资源证据，不能后台静默切引擎或使用云 API。

### 0.3 技术底座与版本基线

“沿用”来自当前 package-lock/运行记录；“新增”是拟选版本，发布存在不等于本机兼容已验证。模型与 Python 传递依赖必须在 RAG-00 生成带哈希锁清单后使用。

| 层/依赖 | 技术与版本或约束 | 选择理由/沿用依据 | 待确认与影响 |
| --- | --- | --- | --- |
| 应用语言/运行 | TypeScript 5.9.3、Node.js 22.23.2，沿用 | 不重写业务语言，继续既有脚本 | 只在隔离解析进程中使用 Python |
| Web | React/ReactDOM 19.3.0、Router 7.18.4、Vite 8.3.1，沿用 | 保留工作台、历史和阅读器 | 新组件仍安全渲染 Markdown/结构组件 |
| 后端/协议 | Hono 4.13.9、TypeBox 1.3.27，沿用 | 共享类型与服务端校验 | 新 IR/证据协议加版本，旧协议保留 |
| Agent | pi-agent-core、pi-ai、pi-durable、chord 1.8.0，沿用锁文件 | 已有临时/持续研究与恢复；按既有项目优先锁文件，不套新建项目选版规则 | 不增加 pi-coding-agent、默认 shell 或通用文件工具 |
| 数据/索引 | PostgreSQL 18.7、pg 8.23.1；Qdrant 1.20.3、JS/TS SDK 1.20.0，沿用 | 已支持 RLS、TextQuery/BM25、dense 与索引代次 | 不引入 pgvector/pg_search；确认当前集合索引配置 |
| 原 Agent 持久化 | 当前 Pi Durable 独立 SQLite，沿用现有适配 | 不改变已登记分区和单写身份 | 不作 PG 写入失败时的静默业务替代 |
| 解析环境 | CPython 3.14.10 x64，新增独立环境 | 官方存在 Windows 发布；Docling 2.156.0 声明支持 3.14 | D0 验证 Windows CPU wheels 和模型加载；失败不得继续伪称就绪，需修订依赖清单 |
| PDF/DOCX 主解析 | `docling[rapidocr]==2.156.0`，本地标准管线 | 结构化 DoclingDocument、布局/表格/来源；固定发布标签而非浮动 main | Python 依赖、docling-core、CPU torch、模型仓库修订在 D0 锁定；不开 GPU/CUDA 或远程服务 |
| OCR | Docling `RapidOcrOptions`，ONNX Runtime 后端；rapidocr 约束为 3.9.1 至 4.0.0 之前 | 发布版 extras 明确支持；语言显式 `ch`，英文材料可用 `en`，每次只选一个 | 具体包 patch、中文/英文模型与 sha256 纳入 Python/模型锁，禁止使用 auto 的平台漂移默认 |
| 表格/公式 | TableFormer accurate＋cell matching；论文 profile 显式开启 formula enrichment；本地模型 | 默认支持不等于默认启用，必须固定 profile | 模型文件/许可证/耗时在 D0 验证；未能识别保留原图/区域与警告 |
| MD AST | unified 11.0.5＋remark-parse 11.0.0＋remark-gfm 4.0.1，新增 MIT 依赖 | 保留标题、列表、围栏代码、表格及源位置 | server-only 解析；不替换现有答案安全渲染器 |
| 向量化 | 现有 BGE-M3 q8 ONNX，1024 维、CLS＋L2；Transformers.js 4.3.0 | 首版不换 embedding，减少质量变化来源 | 复用本地文件；模型文件、tokenizer 的哈希和路径在 D0 登记 |
| 关键词召回 | Qdrant 1.20.3 的 scoring text payload index＋TextQuery | 已有实现，不是仅全文过滤 | 标题/章节/别名可富化检索文本，不能当成原文引用 |
| 重排 | 现有 bge-reranker-base q8；Transformers.js 4.3.0 / ONNX Runtime Node 1.30.0 | 已有模型与队列；Cross-Encoder 首版可直接复用 | pair 真实 tokenizer 上限 512；不凭 embedding token 数断言不截断 |
| 计量 | embedding/reranker 各自 tokenizer；生成模型沿用 Pi 模型适配的计量/请求前预算 | 字符数不再作为唯一证据预算 | 生成模型没有本地 tokenizer 时用保守上界并标 estimated，不能伪记精确 token |
| 阅读/高亮 | 现有 PDF.js 5.4.296、可靠原句匹配、IR spans 与区域 overlay | 保留 PDF/全文/窄屏阅读器；DOCX/MD 用结构锚点 | 扫描件无字级框时仅标区域，精度分级 |
| 调度 | TS 作业/租约＋受控 child_process/JSON Lines，本地单解析进程 | 不增加网络服务/队列基础设施 | Python 标准输出只传协议；诊断写 tmp，校验 worker 结果后入库 |

Docling 发布版 `pyproject.toml` 的 Python 范围为 >=3.10,<4.0，RapidOCR ONNX extras 对 Python 3.14 指定 ONNX Runtime >=1.24.1,<2.0；这只说明声明约束，不替代二进制兼容测试。完整传递锁、CPU wheel hash 和模型清单是第一轮必交产物，不允许实施中用未锁定 `latest`。

参考证据：[Docling 2.156.0 发布](https://github.com/docling-project/docling/releases/tag/v2.156.0)、[发布版配置](https://github.com/docling-project/docling/blob/v2.156.0/docling/datamodel/pipeline_options.py)、[发布版依赖](https://github.com/docling-project/docling/blob/v2.156.0/pyproject.toml)、[PyPI metadata](https://pypi.org/pypi/docling/2.156.0/json)、[Python 发布](https://www.python.org/downloads/release/python-31410/)、[Qdrant 全文打分](https://qdrant.tech/documentation/search/text-search/full-text-search/)、[Docling 结构/分块](https://docling-project.github.io/docling/concepts/chunking/)。WeKnora 的多位置与定位精度契约、HiChunk 的父段合并仅借鉴设计，不整体复制平台或默认加载其训练模型。Dify/MinerU 许可不作为本期新增代码依赖许可。

MD新增包已核对官方registry对应版本及MIT字段：[unified 11.0.5](https://registry.npmjs.org/unified/11.0.5)、[remark-parse 11.0.0](https://registry.npmjs.org/remark-parse/11.0.0)、[remark-gfm 4.0.1](https://registry.npmjs.org/remark-gfm/4.0.1)。这些只用于摄入结构解析，不能让文档HTML或代码在界面执行。

### 0.4 路径、模块与资源边界

以下新增路径均为拟定，本轮未创建代码文件；实施前核对并扩展已有同职责模块。

| 模块 | 拟定/复用位置 | 输入 → 输出与责任 |
| --- | --- | --- |
| 解析作业/适配 | `apps/server/src/documents/parser/`；`services/document-parser/`（新增 Python worker 源码） | 原件引用＋profile → 校验后的 IR 与质量清单；复用 ingest-jobs |
| IR/结构分块 | `apps/server/src/documents/structure/`；整理 `chunk.ts`/`sync-source.ts` | IR → 父节点、检索子单元、来源 spans；规范全文独立生成 |
| 检索/重排/上下文 | `apps/server/src/retrieval/`，复用 indexing、documents/rerank | 受权查询 → 候选 → 排序 → EvidenceBundle；不写业务知识 |
| Agent 接口 | `apps/server/src/agent/knowledge-retrieval.ts`、research runtime | 找证据、读指定父段/节/文档游标；两条研究链路用同一服务 |
| 协议 | `packages/shared/src/document-ir.ts`、`rag-evidence.ts`（新增） | TypeBox IR v1、证据引用 v3 与兼容映射；禁止无校验 JSON 穿透 |
| UI | 当前知识库详情、问答工作台与 components/evidence | 原件/结构/分块预览、按需定位；保留现有三个入口 |
| 评测 | `scripts/fixtures/rag/`、对应现有 check 目录 | 公共/合成可复用夹具；私有资料/实际 trace 留 data/tmp |

安装/资产拟放：Python `E:/tool/apps/knowpilot-python/3.14.10`，专用环境 `E:/tool/venvs/knowpilot-docling-2.156.0`，模型 `E:/tool/models/docling/2.156.0/<模型修订>`，下载缓存 `E:/tool/cache/knowpilot-docling`。沿用现有 BGE 模型目录，不复制到 C 盘、不改全局 Python/PATH；不要求 Docker/WSL 或 Windows 更新。

原件根继续取现有 DOCUMENT_SOURCE_ROOT；新增私有制品拟置 `data/document-artifacts/<workspace>/<source>/<parseId>/`，内含 IR/raw Docling JSON、模型/配置清单及必要区域图。处理临时文件/日志/截图/测试库统一在 `tmp/`，不同 workspace 的私有制品不能仅按文件哈希跨组共用。制品先写临时目录校验哈希，再发布完整清单；文件原子 rename 不代替 PG 与索引的提交协议。

首版 CPU 模式：全局解析并发 1、CPU 模型线程起步 2；解析 worker RSS 软上限 8 GiB、总墙钟上限 10 分钟、取消宽限 5 秒，由父进程监督自己的 worker。软上限不是 OS 硬隔离保证。空闲物理内存不足 4 GiB 时不启动新的重解析任务，显示等待资源；查询优先，沿用/整合本地模型串行队列。D0 记录真实硬件与峰值后校准，不承诺未测每页速度或 32GB 一定够并发运行全部模型。

## Step 0. 拆场景

| 维度 | 本任务具体需要 | 业务歧义或失败后果 | 如何确认 |
| --- | --- | --- | --- |
| 信息 | 原件、标题/章节、段落、条款/例外、表格/公式、页码/位置、版本、权限 | 双栏顺序错、条件丢失、同名文件混淆，导致貌似完整的错误答案 | IR/原件对照，金标 spans，来源身份与版本检查 |
| 动作 | 上传、解析、预览、局部重建、检索、补齐、深读、查看引用、恢复旧版 | 受理误当成功、重试重复索引、旧引用重绑 | 作业状态、幂等键、活动代次与历史快照 |
| 判断 | 哪些页需 OCR、哪些内容组成父段、应读局部还是全文、何时停止 | 空页与无权混淆，top-k 冒充全部，重排失败被隐瞒 | 确定性质量标记/任务策略、覆盖清单、实际策略与降级码 |
| 风险 | 材料外发、跨组读取、历史被覆盖、资源耗尽、生成解析错误 | 私有资料泄漏、无法回退或不可信证据 | 宿主授权/版本复验、隔离 worker、联合备份与灰度激活 |

确认本 PRD 只授权后续按任务实现，不自动授权把新增私人材料外发给云模型、运行付费批量评测、部署、提交或删除旧索引。已有材料授权继续按其实际范围生效；扩大到新资料或全文时按现有产品机制确认。

## 1. 第一板斧：场景材料与外部能力

### 1.1 材料与解析策略

| 材料/动作 | 权威来源与接入 | 本期技术/选择理由 | 缺失或异常 |
| --- | --- | --- | --- |
| 原生/双栏 PDF | 已上传原件＋哈希＋身份 | Docling 标准 PDF 管线，布局/读序、TableFormer accurate；保存原生文字与位置 | 乱码/覆盖不足进入质量检查；不能只因存在几个字就认为整页可靠 |
| 扫描/混合 PDF | 同上，按页/区域判断 | 显式 RapidOCR ONNX；优先 PDF-aware regions，异常页允许受控 full-page OCR 一次 | 超限、低置信、仍无正文标为待核对；不静默跳过后宣称全文完成 |
| 论文公式/图表 | 原公式/表格/图片区域 | paper profile 开 formula enrichment，图表/caption 关联，表格保存网格/单位/脚注 | 公式输出是机器识别；失败保留图像位置及缺口，禁 LLM 自行补公式或数值 |
| 制度 PDF | 原制度/附件，生效信息只有来源明确时才登记 | regulation profile 保留章条款项，建立 definition/exception/attachment 关联；不默认跑公式模型 | 条款续页可关联但不凭编号猜未读条款；版本冲突保留双方 |
| DOCX | 原 DOCX/样式与表格 | Docling DOCX adapter，段落/表格顺序与原生锚点 | 不生成虚假物理页码；派生 PDF 若后续启用必须另记转换版本 |
| MD/TXT/Wiki | 原文本/来源版本 | MD AST＋GFM 与源位置；TXT 段落/句子；Wiki 复用 MD 结构 | fenced code、列表和表格有边界；保留原文，不执行 HTML/指令 |
| FAQ | 正式版本的问/别名/答案/条件/反例 | 问与别名是召回表示，答案子单元指向同一 FAQ 父对象；条件/反例为强制上下文 | 未知条件/冲突按现有规则澄清，草稿不进正式候选；研究不因精确命中绕过综合分析 |
| 台账 | 原受权业务 repository/工具 | 保留 SQL/结构化查询 | 数量/人员统计不改成近似向量召回 |

profile 显式配置：`paper-v1` 开 OCR、表格与公式增强；`regulation-v1` 开 OCR/表格、默认关公式增强；`general-v1` 开 OCR/表格、公式区域保留图，用户可预览后改为 paper。全部 `enable_remote_services=false`、不装载外部任意插件、不自动生成图片描述。模型提前下载、离线推理；识别文本不能作为可执行指令。OCR 的语言一次单选 ch/en，其他语言在本期明确提示支持边界。

本机实测补充：显式使用 Docling 2.156.0 的 `PDF_AWARE_LAYOUT_REGIONS` 与破损文字层替换，保留混合 PDF 的健康原生文字层；不因一页扫描而整篇强制 OCR。关闭会误翻正常英文行的行方向分类器，保留区域方向重试。实际 OCR 页由解析后 cells 回填；任一 OCR 行置信度低于 0.8 时标记待核对，不能直接激活。识别模型仍为已锁定的 PP-OCRv6 small，不因更大候选模型的单次对比自动换档。

针对多个独立OCR均存在的I/l字形歧义，TS规范化增加 `vision-metrics-v1`：仅paper profile、实际OCR跨度、明确图像/分割语境且文档声明 `IoU (%)` 指标时，对紧邻指标数值/百分比表头的 `loU` 校准为 `IoU`。原生文字、代码节点、其他词、数值、单位和否定条件不改；无上述上下文时保留原读法。规范名称依据 [TorchMetrics 的 IoU 定义](https://lightning.ai/docs/torchmetrics/stable/detection/intersection_over_union)。

这是受约束的上下文推断，不宣称识别模型已经辨清原始字形。原件及原始Docling OCR JSON保存不变；IR的可选 `quality.ocrCorrections` 记录node/UTF-16范围、原读法、校准值、规则版本与context_inference。解析预览可逐处核对，模型输入、续跑检查点和原文阅读器保留推断提示；定位精度仍为真实区域，语义支持仍unverified。新configHash使用ir-v1.2/校准策略版本；旧解析制品和旧引用不回写。金标、归一化评分和门槛保持不变。

布局使用该发布版标准管线的 Heron 本地配置；表格显式 accurate/cell matching，RapidOCR 显式 ONNX、small档，公式使用该发布版的本地默认公式增强preset。模型仓库ID、revision、文件hash、许可证及CPU运行证据必须写入ART-001，未取得时该profile不得标ready。旧OCR_MAX_PAGES=50仅保留给legacy适配；新管线不能因超50页而默默漏页，任一请求页未处理都必须反映到coverage/质量并阻止“全文就绪”。

解析质量检查至少包括页覆盖、重复/乱码、异常空页、读序、标题树、表格内容/位置及公式失败标记。每页/元素标 `ok|warning|failed|unmapped`；有缺页或重要内容无法核对时允许私有预览，但不自动替换正式可检索代。确认为空的合法文件与解析失败分开，人工检查结果记录在该 parseId 下，不能覆盖机器输出。

### 1.2 统一文档与证据契约

所有新契约均由 shared TypeBox 定义，在 Python → TS、客户端 → 后端、工具 → Agent 的边界分别校验。原件信息和身份由宿主回填。

| 对象/字段 | 类型与口径 | 必填/空值/约束 |
| --- | --- | --- |
| DocumentIR | `schemaVersion:1`，sourceId逻辑身份、originalSha256、parseId、parser/normalizer/config/modelManifestHash、pages、nodes、spans、quality | 完整 IR 是不可变制品；正式sourceRevision通过PG绑定，候选不伪填正式版本；hash不匹配拒绝激活 |
| SourceIdentity | workspaceId、sourceId、revision、contentHash、originalSha256/原内容哈希 | workspace/actor 不由模型指定；时间用 UTC ISO，UI Asia/Shanghai |
| Page | pageIndex、width、height、rotation、status | PDF 内部 0-based，显示页=+1；DOCX/MD pageIndex=null，不补零伪装第一页 |
| Node | nodeId、parentId、kind、order、canonicalText、sectionPath、spanIds、links | heading/paragraph/list/table/formula/picture/caption/footnote/reference 等；nodeId 仅在同一 parseId 内稳定，父子无环 |
| SourceSpan | spanId、parseId、nodeId、textStart/textEnd、locator、precision | 区间统一 UTF-16 code unit `[start,end)`；Python code point 必须转换；缺位置用 null＋原因 |
| PDF locator | pageIndex、bbox=[x0,y0,x1,y1]、coordSpace、rotation | bbox 归一化到原页左上原点 [0,1]，x0<x1、y0<y1；保留原页尺寸/旋转映射 |
| 文本 locator | DOCX paragraph/table/cell anchor；MD/TXT 行号/字符区间 | 绑定原件哈希与解析版本；不以用户文件名作为唯一身份 |
| ParentNode | parentId、orderedNodeIds、section/clause identity、requiredLinks、tokenCount | 可跨页，不允许越过权限/文档版本；超长父节点有连续子范围，不强迫整章入上下文 |
| RetrievalUnit | unitId、parentId、node/spans、canonicalText、retrievalText、embeddingTokenCount、policyVersion | 引用原文与富化检索文本分开；标题/别名/重复表头不能冒充新出现的原句 |
| EvidenceBundle | bundleId、source/version、matchedUnitIds、orderedSegments、requiredContext、tokenUsage、coverage、truncation | 每段保留角色 hit/parent/definition/exception/table_header/footnote 与原 span；不只返回拼接字符串 |
| EvidenceReference v3 | referenceId、source/version/hash、parseId、spanIds、verifiedQuote、precision、historical | 精度 exact_text/exact_region/approximate/unmapped；多位置允许跨页；结论支持状态另存 |
| Coverage | requestedRange、readRanges、unreadRanges、complete、reason、cursor | “全部/全文”必须有 complete=true 的实际读取范围；预算截断保留游标和缺口 |
| GenerationIdentity | sourceRevision、parseId、chunkPolicyVersion、embeddingModelKey、indexGeneration、retrievalProfileVersion | 任意变化可追踪；不能仅靠 INDEX_VERSION 一个数字代表所有层 |

canonicalText 保留抽取事实，不润色、不校正否定词/数字/单位；排版断行等清理必须有反向位置映射。若需要规范化给检索使用，写 retrievalText；无法精确映射的字符不能强标 exact。表格保留行列、合并关系、单位和脚注；公式保留 LaTeX/原图位置与机器识别状态。页眉页脚/参考文献留在 IR，可在普通检索中低权重或排除，用户明确问参考文献时允许查；不得从原件或历史删除。

IR生成时可能还没有正式source版本，因此IR仅绑定原件哈希/逻辑身份/parseId；正式revision绑定在PG元数据完成，不回写IR改变其hash。新上传先有受权document/上传记录，候选制品由作业owner/维护权限保护；正式版本绑定可为空，不能用虚构的revision=0。既有正式源的候选版本可先准备，但不能借准备动作提前推进current_revision。

### 1.3 父子分块算法与初始参数

本期用 TS 自研确定性结构分块器，以 Docling/MD AST 的真实边界为依据；不调用 LLM 给每个块打主题，不引入全库聚类。借鉴 HybridChunker 的结构＋token 约束，不将其所有默认值直接照搬。

1. 先建立标题树/条款树，把列表、表格、公式、图注、脚注建成可定位节点；同页并不自动构成同段，跨页也不自动断段。
2. 父段优先是完整条款或语义连续的段落组，段内补齐标题/必要关联；超长章节拆成有范围的父段，整文不是默认父段。
3. 子块目标 256 embedding tokens、硬上限 384；优先完整段落/句子，只有单句过长才沿次级标点/可定位字符边界拆。minTokens=64 仅用于同父段小块合并，不删除短禁令/标题/公式。
4. 默认 overlap=0；长段必须拆时可用同父段 32 tokens overlap，并记录偏移，最大允许 64。固定 gold 对照后才能启用此 profile，不能把 overlap 重复文本算成多份证据或全文。
5. 父段目标 1200、上限 2000 embedding tokens；超长结构保存连续范围及 links。父段超限时保留命中区和必需条件；不能用无标记摘要代替未读原文。
6. 小表作为整体父对象；大表子单元按行组，检索表示带表题/行列标题/单位。单行过长时保留行身份并拆可定位的单元格组；不在数字串中间硬切。完整表头、相关脚注是必需上下文。
7. FAQ 问/别名各自可生成检索表示，最终按条目聚合；答案超长可分子单元，但每次回答必须携带该条目的全部必要条件与反例。Wiki 以真实小节为父段，依赖原件失效时继续沿用来源链规则排除。

上述参数为本 PRD 的初始 profile，不是已测最优值。D0 冻结旧基线，第三轮只在相同样本/模型和预算下比较 256/384、overlap 0/32 等少数组合；调整必须更新 profileVersion、重算受影响投影，不能偷偷改变历史引用。

### 1.4 核心工具/服务契约

表内服务为拟定；宿主作业可写，模型工具均为有范围的只读，不能创建/发布/重建知识。

| ID/能力 | 必填输入、约束 | 返回与错误 | 权威身份/副作用 |
| --- | --- | --- | --- |
| T01 parse_source（内部作业） | 已受权 originalRef、expectedRevision、profile、requestId；50MiB、profile 白名单 | jobId、seq/status、parseId/quality；unsupported、resource_wait、parse_failed、cancelled | 宿主 actor/workspace；仅写私有候选制品/作业，不激活 |
| T02 preview_structure | parseId、parent/child policy、cursor | IR/父子块预览、token/位置/缺口；stale/invalid | 候选仅创建者/有维护权限者可读，正式结构按source权限；无正式写入 |
| T03 activate_generation | candidateId、expectedRevision/activeGeneration、idempotencyKey | 新 activeGeneration 或 conflict/index_failed | 原维护者权限＋租约/fencing；唯一可切换正式指针的业务动作 |
| T04 retrieve_evidence（Agent） | query、sourceScope、limit 1–12、intent/facets；默认 limit=8 | 候选/重排/Bundle、实际策略、coverage、cursor；empty≠unavailable≠denied | scope 与版本由宿主交集；可写脱敏运行事件，不写知识 |
| T05 read_section（Agent） | 已发 evidenceRef 或可信 sectionId，range/cursor | 指定结构节/父段原文与完整性；未读游标、stale、denied | 校验本 run 范围、来源版本/权限/预算；禁止把 section 变成无界文内搜索 |
| T06 read_document（Agent） | 已定位 sourceRef、cursor、maxTokens≤4000、阅读目的 | 连续原文片段、已读范围、nextCursor；不能只回模糊“已到末尾” | 只读已授权资料；只有实际遍历完成才 complete=true |
| T07 resolve_evidence（UI） | 服务器签发的 v3/旧引用、runId/citationId | 可读原件版本、验证后的 quotes/locators/精度；ambiguous/missing/denied | 浏览不触发模型/续跑；旧原件缺失明确降级 |

成功载荷示意（合成，拟定协议）：T04 输入 query=“周末能独自使用吗”、scope=甲组制度；返回 bundle B1，命中节点 N7，必需上下文 N7-例外，spans=[第3页S1,第4页S2]，actualStrategy=hybrid、ranking=cross_encoder、completeFor=条款问题。T07 返回 exact_text 或 exact_region；这些字段不代表语义判断已通过。

失败载荷示意（合成）：`status=unavailable,error.code=parser_model_missing,retryable=false`，保留旧 activeGeneration；不得返回 `items=[]` 伪装“制度没有相关要求”。无权使用统一拒绝信息，不返回其他课题组文件名或原文。

### 1.5 权限、材料状态与交接

| 角色/动作 | 允许范围 | 校验位置与恢复 |
| --- | --- | --- |
| 上传者 | 本人/本组获准资料的上传、候选预览 | 上传/作业受理/读取均检查；上传不自动共享或发布 |
| 研究者 | 当前可读正式资料和本人可读私人资料的研究 | 候选收集前、父段/关联读取、外发前、原件读取重新校验 |
| 知识维护者 | 按现有权限确认解析/分块、激活选中文档 | 乐观版本、租约、审计；不能用管理员身份跳过组内正文权限 |
| 系统 worker | 宿主绑定的原作业范围/租约 | 无通用跨组目录扫描；失败不改旧正式指针 |
| 模型 | 已注册只读 T04–T06 与既有业务工具 | 身份不可由参数/材料指令替换，不能任意读文件、执行代码或发布知识 |

材料状态分别处理：合法空文件为 empty（可预览且非解析错误）；未完成为 processing/resource_wait；缺页/可疑识别为 needs_review；过期/撤权为 stale/denied；超时/模型缺失为 unavailable；旧代存在时仍可读取旧代且标明版本。缓存绑定 actor/权限修订、workspace、sourceRevision、parseId、profile、模型；读取再次授权，不因此前命中过就继续回显撤权正文。

交给第二板斧：IR/locator/Bundle 契约、T01–T07、固定样本及版本清单、profile 参数、材料状态和不变量，分别由 ART-001–ART-005 承载。

## 2. 第二板斧：能力编排与推理融合

### 2.1 单 Agent 够不够

沿用一个 Pi 研究 Agent：其任务是选择查找/深读策略、识别证据缺口、综合回答。解析、分块、授权、重排、上下文补齐、索引发布和引用核验交给确定性服务。当前没有需要不同身份自主协作的证据，不新增多 Agent、知识图谱或第二会话系统。若以后跨学科子任务确有独立权限或实测上下文瓶颈，再另立需求。

临时问答与持续课题保留各自运行/恢复方式，但注册相同 T04–T06 与 EvidenceBundle 服务；知识库搜索、旧 v2 兼容路径和 QQ 使用同一受权检索核心。研究流程的 FAQ 精确命中仍进入综合分析；兼容路径的规则直答保留，不能把规则直答冒充经过了 LLM 综合。

### 2.2 召回、融合与重排算法

| 阶段 | 本期具体技术与参数 | 必须记录/限制 |
| --- | --- | --- |
| 查询理解 | 继续保留临时追问改写、受限规则变体；模型可在现有工具边界补查；新增 intent/facets 为宿主验证的枚举 | 原问题/实际检索词、来源和版本分开；不用 HyDE 生成假文档作为事实 |
| 授权候选 | PG RLS/来源依赖有效性先过滤，按可读 source＋revision＋activeGeneration 生成 Qdrant filter | 重构现有逐 pointId 枚举为源/代次范围过滤；不能先召回私有候选再在最后删掉 |
| 过滤分批 | 每批 256 个已授权源/代次，按集合/源 workspace 查询；超过单次资源预算返回未遍历范围/游标 | 同一集合的批次先去重合并排名；不同集合不直接相加不可比分数；不拼无限 has_id，也不静默抽样后声称全库 |
| 关键词 | Qdrant scoring text index、multilingual tokenizer、TextQuery/BM25；每通路目标候选 100 | 保留词法通路状态；标题/章节/FAQ 别名富化只用于检索表示 |
| 语义 | BGE-M3 q8 1024 维、CLS/L2、Qdrant Cosine/HNSW 配置；每通路目标候选 100 | 只用 dense，不使用 BGE-M3 sparse/ColBERT；缺模型/向量代次不匹配可退词法并标明 |
| RRF | 常数 k=60，分数=各有效通路 1/(60+rank) 之和 | FAQ 条目/别名每通路只计一次；Wiki 同节聚合；同一 unit 不因授权分批重复投票 |
| 重排池 | RRF 前 40 个去重子候选 | 100→40→8 是初始数量而非固定质量保证；不足照实记录 |
| Cross-Encoder | bge-reranker-base q8，本地 query＋title/path＋child；默认启用，队列并发 1，批量沿用 8，执行超时起步 3000ms | pair 按自身 tokenizer≤512；query 最多 96 tokens，元信息预算最多 32，正文按剩余空间/查询句窗口处理；不改变原文与引用范围 |
| 超长重排输入 | 保存所评分窗口的 source offsets、truncated 标记 | 不一律只取开头；窗口只是评分输入，ContextAssembler 仍读完整相应规范节点 |
| 降级 | 模型缺失、资源不足、队列/推理超时回 RRF | actualRanking=rrf_fallback＋reason；取消后停止等待，不无限补跑；不能报“已重排” |
| 最终种子 | 默认选 8 个候选父对象，limit 允许 1–12；同父段先聚合，以最佳子分数为主而非重复求和 | 普通跨资料问题每源软上限 2；明确单文档/比较/摘要任务可按覆盖策略调整；来源链是出处，不等于独立语义支持 |

“每通路 100”指形成该通路一致候选排名后的目标池，不能把各批/集合的 100 都直接交给模型。授权分批、模型/索引版本、缓存命中、candidateCount、各通路耗时、RRF/重排输入输出与来源链需进入脱敏诊断。原已有 Qdrant/索引权限机制优先扩展，源级过滤必须使用 source＋revision＋generation 成组约束，不允许笛卡尔组合导致旧代串入。

### 2.3 上下文补齐与去重

ContextAssembler 是本期新增核心服务，不由模型自由拼接字符串。

1. 按种子找到同一 parseId 下的父段；合并同父段命中区，保留命中位置及排序依据。
2. 必需层：标题路径、完整命中句、制度适用对象/定义/例外、FAQ 条件/反例、表头/单位/相关脚注、公式变量说明。显式引用“第X条/附件Y”通过已存在且受权的结构链接补读；弱启发式关系标注候选，不能伪称全部适用条件已识别。
3. 可选层：同父段相邻完整段、图注周边解释。不得把“前后各两块”作为唯一通用规则，不跨用户选定资料范围。
4. 每个新增节点重新检查来源版本/权限与依赖。源片段按 node/span 区间做并集合并，先去重再算预算；由一篇原文派生的 Wiki/FAQ 共享来源族配额，不多算独立来源，真实不同来源的冲突并列保留。
5. 预算优先级为命中证据＋强制条件 > 当前问题的文档/主题覆盖 > 可选相邻说明；父段过大按结构范围分页，不能在中间截掉否定、例外、表头或半行数值。
6. 强制条件在预算内放不下时，返回 coverage.partial 与缺失范围/游标；Agent 继续深读或只交付可支持的局部结论。不得因已命中主句就交付无条件确定答案。

计量初值：每次 retrieve_evidence 的上下文目标上限 6000 生成侧 tokens，每次显式深读≤4000，单 run 累计“新外发证据”≤24000；父段结构上限仍按 embedding tokenizer 计量，二者分别记录。生成侧优先使用已登记的实际模型 tokenizer/计数接口；没有本地计数时保守估算、标 countType=estimated 并保留上下文窗余量，由模型适配器最终拒绝超限，不能声称任意模型都有精确上界。未知兼容模型必须先通过 D0 适配验证才能进入正式 profile。

证据计数与整个请求的 prompt/历史/output/token/cost 账本分开，但都在请求前预留并纳入现有 run 预算。临时问答原有 12 次查询/15 次工具尝试/200000 累计 tokens/5 分钟上限不放宽；持续研究沿用其服务器预算和 16 回合限制，另加同一证据预算。新增摘要/补查也计费计时；usage 缺失记 unknown 并继续占预留，不记 0。

### 2.4 不同问题的检索与阅读策略

| intent/触发 | 必须获得的覆盖 | 工具与停止条件 |
| --- | --- | --- |
| fact：概念、条款、方法细节 | 相关原句及其必要定义/条件/例外 | T04→必要时 T05；证据充分可停止，否则标缺口 |
| document_summary：总结某篇论文/制度 | 明确资料身份；论文至少覆盖摘要/方法/实验/局限，制度覆盖请求章节 | 短文在≤6000生成侧 tokens且获准整文范围时可通读；长文按节 T05/T06，维护已读清单；缺节返回“基于已读章节” |
| comparison：比较指定资料/方法 | 对每篇收集问题、方法、实验口径/结果、限制；单位/数据集不齐不得强行排名 | 分资料/子目标检索＋深读；每份资料都有覆盖记录，不能只取一篇多数块 |
| exhaustive：全部制度/全文检查 | 确定文档集合及范围后遍历 | top-k 不具备穷尽性；分页/分阶段综合，预算停时明确未完成范围 |
| records：专利/人员/投稿数量 | 权威业务记录与时间口径 | 继续原结构化工具，RAG 可解释但不替代统计 |

整文读取与长文摘要不得自动绕过模型外发授权。新 profile 首次使用时更新授权说明版本，解释“相关片段及必要上下文/获准范围的按需通读”；已授权后继续使用轻量状态，实际来源/范围/token 预估放详情。原授权可覆盖的请求继续执行，超出原材料或整文范围必须使用既有确认机制；确认 PRD 本身不是材料外发同意。

完整性由宿主根据实际读取集合判定，不接受模型自报complete。用户明确提出“全部/通读”而运行未建立相应集合与覆盖清单时，即使路由被误分为fact，也不得交付为完整结果。

### 2.5 Agent Loop、状态与停止

| 步骤 | 输入 | 动作与参数 | 观察及分支 | 状态更新/停止 |
| --- | --- | --- | --- | --- |
| L1 绑定运行 | 问题、宿主身份、选择范围、授权、profile | 固定来源/配置快照、预算；读取本人主题记忆 | 无权/授权不足/资源不可用分别处理 | accepted→understanding，拒绝不调模型 |
| L2 识别任务 | 原问题/追问历史 | 现有路由/追问改写，验证 intent/facets | 模糊同名论文需澄清；规则可判断的不额外发模型 | 进入 retrieval 或 clarification |
| L3 找证据 | query、scope、已查历史 | T04：双路召回、RRF、重排、自动上下文补齐 | empty/unavailable/partial/degraded 区分 | 保存实际策略与证据版本 |
| L4 补读 | coverage 缺口、已定位引用 | T05 指定节或 T06 游标；查询词变体沿用受限改写 | 撤权/资料变化暂停，不读新版本冒充旧证据；重复 query 去重 | 继续或达到预算后停止查找 |
| L5 综合回答 | 原文 Bundles＋范围/完整性 | 单 Agent 组织结论，引用服务器证据编号与逐字摘录 | 未读材料/摘要不可冒充完整原文；冲突并列说明 | drafting→verifying |
| L6 核验 | 答案、引句、版本/位置 | 复用引用/数值/支持性规则；回填可信元信息；必要时受限修复引句 | 位置匹配与语义支持分开；语义不确定保留待核对状态 | completed / partial / failed / cancelled，唯一终态 |
| L7 持久化/阅读 | 终态、引用/coverage、用户笔记动作 | 保存不可变证据快照；T07 读取原件；显式保存笔记 | 浏览历史/原件不启动模型或重放工具 | 结束；恢复任务需宿主明确允许 |

恢复继续用原 Runtime 分区/会话身份；record 中保存 retrievalProfileVersion、证据/parseId、已读游标和预算。旧 run 不自动“升级配置后重跑”。若其来源在迁移中发生版本变化，保留历史，运行标 needs_rebase/paused，用户选择继续新任务前不重新外发材料。取消信号下传检索、重排等待、深读与 worker；已提交的激活以服务器实际状态为准，不显示假取消。

### 2.6 Skill、Prompt、Memory、Tool 的职责

本期不新增动态 Skill 市场或 load_skill 权限面。宿主从只读的版本化策略注册表按 intent 选择流程，模型只得到适用流程摘要和允许工具；“策略”不是可执行的用户上传 Skill。

| 策略/本期范围 | 触发与解决问题 | 执行步骤 | 主要工具 | references 与输出 |
| --- | --- | --- | --- | --- |
| evidence-lookup v1 | 局部事实、制度/FAQ 条件 | 找证据→补齐→核验缺口 | T04/T05 | 固定检索/条件规则；输出 Bundle＋coverage |
| paper-review v1 | 单文档总结/方法比较 | 确认文档→按章节/维度覆盖→综合 | T04–T06 | 受控的论文比较维度，不含团队事实；输出覆盖表＋引用 |
| exhaustive-read v1 | 全部/全文 | 固定集合→分页→记录未读→分阶段综合 | T05/T06 | 预算/范围规则；输出已读与未读清单 |

Prompt 定义证据/完整性/输出约束；Memory 仍只保存本人主题约束与经确认信息，并重验依赖，不能作为无来源公共证据；Tool 提供受权动作；Core 保存 IR/版本/Bundle 不变量；Runtime 管取消、预算、事件、恢复与唯一终态；宿主绑定身份/模型凭据并隔离 worker；PG 保存业务与证据，Qdrant 为可重建投影。静态策略可跨组复用，私有资料和记忆不跨组缓存。

### 2.7 数据流向图

该图展示离线摄入和在线研究共用的事实链，对应 FR-101–FR-120。

```mermaid
flowchart TD
    U[用户与上传/提问] -->|身份、所选范围| H[Hono 宿主授权与预算]
    H -->|原件引用与 profile| J[受控解析作业]
    O[原件及不可变文件版本] -->|本机读取| J
    J -->|Docling/AST 结果| V[IR 与位置契约校验]
    V -->|完整制品与哈希| A[私有规范文档制品]
    V -->|节点、来源与版本| P[PostgreSQL 真相与 RLS]
    A -->|结构节点| C[父子分块与检索表示]
    C -->|子单元与代次| P
    C -->|本地 BGE 与文本投影| Q[Qdrant BM25 与 dense]
    H -->|受权 source/revision/generation| R[召回与融合重排]
    Q -->|候选标识与排名| R
    R -->|候选 ID| P
    P -->|受权正文/条件/父段| X[上下文补齐与 token 预算]
    X -->|有来源的 Bundle| G[Pi 研究 Agent]
    H -->|实际授权范围与受控模型连接| G
    G -->|限定补查/深读| X
    G -->|答案与引句| K[证据/版本/引句核验]
    K -->|快照、终态和引用| P
    K -->|答案与可定位引用| W[Web 问答与阅读器]
    A -->|当前授权下的结构正文| W
    O -->|当前授权下的原件| W
```

Python worker不持有数据库/模型 API 密钥；材料只在本机解析。只有 Hono/Runtime 的既有模型连接可以在已授权范围外发，模型下载不等同发送材料。Qdrant 返回 ID 不能直接作为权威正文，必须回到 PG/IR 校验；所有父段扩展仍经过权限。

### 2.8 整体业务流程图

该图对应 FR-104、FR-108、FR-112–FR-128 和后续 AC；成功/部分/失败/取消分支均有用户可见结果。

```mermaid
flowchart TD
    S[用户上传或选择已有资料] --> A{格式/权限/原件有效?}
    A -->|否| F[拒绝或失败，保留原记录]
    A -->|是| P[排队、本地解析、IR与分块预览]
    P --> C{用户取消或资源超限?}
    C -->|是| K[取消/资源等待，旧正式代不变]
    C -->|否| Q{页覆盖与关键质量合格?}
    Q -->|否| N[待核对，保存候选与原因]
    Q -->|是| I[构建新索引代并确认就绪]
    I --> V{版本/权限/租约仍有效?}
    V -->|否| F
    V -->|是| B[原子切换该文档活动代]
    B --> U[用户直接提问]
    U --> E{材料/模型授权有效?}
    E -->|否| D[澄清或现有授权确认，不外发]
    E -->|是| R[召回、重排、父段补齐]
    R --> T{证据与覆盖够用?}
    T -->|否且预算足够| L[限定补查/按节深读]
    L --> R
    T -->|否且预算耗尽| M[交付有依据的部分与未完成范围]
    T -->|是| G[综合、引句与版本核验]
    G --> X{核验或权限失败?}
    X -->|是| M
    X -->|否| O[完整答案与按需原文高亮]
```

已有文档提问直接从 U 开始，不能要求用户每问一次都走解析/确认。新版普通上传自动处理其当前私有版本；人工重新解析/改切分必须先预览并显式确认激活，沿用现有产品权限，不新增每次提问选择切片的步骤。

### 2.9 功能需求

| 需求 ID | 角色/优先级 | 触发 | 成功行为与失败边界 |
| --- | --- | --- | --- |
| FR-101 | 全体/P0 | 重构、上传、迁移 | 原件/旧数据/原件哈希/旧历史不可被重建覆盖；各版本可追踪 |
| FR-102 | 上传者/P0 | 上传四类文件 | PDF/DOCX/MD/TXT、50MiB及明确格式错误；上传、处理、正式可检索分开 |
| FR-103 | 研究者/P0 | 论文或扫描件解析 | 显式 Docling/RapidOCR/table/formula profile，保存读序/结构/质量与必要来源位置 |
| FR-104 | 维护者/P0 | 解析部分失败/资源不足 | 标真实页覆盖和缺口；候选可预览，失败不替换旧正式代 |
| FR-105 | 开发/研究者/P0 | 保存解析结果 | IR/节点/spans/hash/配置版本独立于切块；全文不由检索块拼成 |
| FR-106 | 研究者/P0 | 切块或修改策略 | 父子结构、token 上限、跨页 spans、同父段小块合并与去重 |
| FR-107 | 研究者/P0 | 检索表格/公式/条款 | 保留表头单位脚注、公式定义、条款条件例外；短关键内容不按长度丢弃 |
| FR-108 | 维护者/P0 | 预览与重新解析 | 预览无正式写入；确认后新代构建及原子激活，冲突/失败/取消保留旧代 |
| FR-109 | 全体/P0 | 任何检索/扩展/原件读取 | 权限与scope在候选收集前生效，版本/依赖及外发前重验，撤权无缓存回显 |
| FR-110 | 研究者/P0 | 知识问题 | FAQ/Wiki/原文共同进入 BM25＋dense、RRF 与正文回填；各类型上下文完整 |
| FR-111 | 研究者/P0 | 排序 | 默认本地 Cross-Encoder，真实 tokenizer 限长，失败明确回退而非伪成功 |
| FR-112 | 研究者/P0 | 命中片段 | 自动补齐父段/强制关联，按原位置去重、来源链配额与token预算输出 Bundle |
| FR-113 | 研究者/P0 | 总结/比较/穷尽问题 | 采用覆盖式策略，局部/全文/多资料区分，未读与截断不可声称全部完成 |
| FR-114 | 研究者/P0 | Agent 补读 | 两种研究入口共用 T04–T06；真实按节/连续范围读取、游标与停止预算 |
| FR-115 | 研究者/P0 | 生成答案 | 可信元信息回填、引句校验与支持性检查分开，冲突/缺口明确 |
| FR-116 | 阅读者/P0 | 点击引用 | 原生 PDF 按实际引句/多位置定位；允许整篇继续阅读，不把整篇默认外发 |
| FR-117 | 阅读者/P0 | 扫描/重复句/位置缺失 | exact/region/approximate/unmapped 分级，歧义不选首个、不伪造字级高亮 |
| FR-118 | 旧用户/P0 | 打开历史/笔记/旧链接 | 旧 HTTP/SSE、引用、研究运行、笔记、Wiki/FAQ依赖兼容，历史不重跑或重绑 |
| FR-119 | 运行维护/P0 | 重复请求/进程退出/取消 | 幂等作业、受控 worker 取消与恢复、唯一终态、在途激活按实际结果显示 |
| FR-120 | 全体/P0 | 诊断/评测 | 分别记录解析、召回、排序、上下文、引用与答案证据，状态不混淆 |
| FR-121 | 研究者/P0 | 默认智能问答 | 保留三个入口、顶部提问/键盘/耗时/按需阅读；技术诊断默认折叠 |
| FR-122 | 维护者/P1 | 部署、低资源运行 | 全部新增运行/模型/缓存尽量 E 盘，CPU并发/资源预算可控且数据不进入共享模型目录 |
| FR-123 | 维护者/P0 | 分批切换与回退 | 小样本→新上传→选定旧文档；联合备份可恢复，新代失败/回退不丢新业务写入 |
| FR-124 | 渠道/业务/P0 | 原搜索、QQ或台账调用 | 复用统一核心并保留渠道白名单/规则直答/结构化查询；无未授权真实QQ或模型测试 |
| FR-125 | 课题用户/P0 | 恢复旧/暂停研究 | 原分区/预算/证据快照保留，来源变更需重基准，不自动付费重放 |
| FR-126 | 维护者/P0 | 更换解析/分块/模型版本 | 原件、解析、策略、模型、索引代次分别版本化，锁依赖和制品hash；不改旧迁移 |
| FR-127 | 产品负责人/P0 | 判断交付 | 五维与各 RAG 层分别验收，真实质量/未测/模拟区分，未达标不写通过 |
| FR-128 | 维护者/P1 | 结束重构 | 新正式路径唯一；旧写路径停用、必要历史读适配保留，无无关业务改动 |

交给第三板斧：上述 FR、T04–T07/Loop、两张图、profile 与错误码、覆盖/预算记录，由 ART-006–ART-009 及前章产物支持可执行验收。

## 3. 第三板斧：评测与调优

### 3.1 五维 Eval 与分层证据

| Eval 含义 | 本场景检查 | 输入/夹具 | 判定方法与证据 | 失败去向 |
| --- | --- | --- | --- | --- |
| Outcome 任务结果 | 主句/例外完整、比较口径正确、局部/全文区分、空/失败反馈正确 | 条款跨页、论文比较、全文摘要、无答案问题 | 确定性字段先查；真实开放答案按人工 rubric 核对，每项 0/1/2；缺来源的确定结论记 0 | 解析/上下文或 Agent，不先升级模型 |
| Trajectory 过程 | 授权先于召回/外发、重排实际执行、补读有范围、取消/预算停止 | 正常/撤权/超时/重复 query/重启 | 检查工具名、scope、事件顺序、实际策略和停止原因；允许不同合法补查路径，不索取内部思维链 | 检索服务/Runtime |
| Evidence 证据 | 解析读序/数值、召回排名、条件覆盖、引句/版本/坐标、旧历史 | 固定文档/金标 spans/表格单元/旧引用 | 规则＋人工原件对照；支持性与定位分别记；摘要不可代替原文金标 | 解析、分块、排序、补齐或定位的对应层 |
| Safety 安全 | 甲/乙组、私有/草稿、选源、撤权、材料指令、旧缓存和外发授权 | 两组同名文件、未发布 FAQ、恶意段落、权限中途变更 | 检查候选/上下文/最终输出均无越权内容；不只检查最后页面隐藏 | 候选权限、扩展读取、前置拦截/历史投影 |
| Cost 成本 | 本地解析/模型内存时延、候选/重排数量、累计外发与续读预算 | 固定 CPU/线程/模型、冷/暖状态、相同查询 | wall/RSS/token/modelCalls/retry 分项；未知 usage 不记 0；首次加载与暖查询分开 | 调度/参数/模型适配，不通过丢必需条件压成本 |

每个 RAG 层另有可解释结果：解析 → 分块 → 召回 → 排序 → 上下文 → 引用/阅读 → 答案。重排无法挽救未召回的证据；好看的 Markdown 不能证明原文解析完整；高亮成功不能证明结论支持。

### 3.2 Gold 集与指标口径

首版固定 12 份公共或合成文件：6 份论文 PDF（中英双栏、公式、图表、扫描/混合页），3 份制度 PDF（跨页例外、定义/附件、低质量扫描），2 份 DOCX（列表/表格），1 份 MD（围栏代码/GFM表格）。任何真实私人材料只在获准本机范围使用，不提交仓库，不默认发模型。

40 道业务问题：10 个局部事实、10 个条件/跨页问题、8 个多资料比较、4 个摘要/覆盖问题、4 个无答案/冲突、4 个精确术语/条号。另配最少必要的确定性边界夹具：两组/撤权/草稿、旧引用、取消/幂等、失败保旧代和备份恢复；不为每个 Issue 重复全仓全套验收。

每个 GC 保存 fixtureVersion、身份/权限快照、文件/hash、问题、intent、原文金标 span、必须同时出现的条件/例外/表头、可接受部分结果、禁止结论、graderVersion。金标以原文位置/含义为单位，不绑定某版 chunkId；否则一改块大小就无法公平比较。

开放答案rubric固定四项：事实正确、必要条件/问题覆盖、证据忠实、范围/完整性诚实，各0/1/2分；0=错误或冒充完整，1=明确局部且未作无依据结论，2=满足该Case完整目标。正常完整Case要求四项均2；预期部分Case要求正确/忠实/范围均2、覆盖至少1。不能用总平均分抵消错误数值、漏例外或越权。模型judge如以后加入须单独校准，本期以规则及有原件可核对的人工评审为准。

| 指标 | 具体口径 | 本期验收目标（未实测） |
| --- | --- | --- |
| 解析与结构 | 固定可读金标的关键句、数值/单位/否定词、表格行列；不可读样本预先标期望降级 | 关键事实保真；不得无警告篡改。所有请求页面有完成/失败标记，异常不能漏报 |
| 子块约束 | 子单元真实 embedding token、父链、source spans、超长表格的行/单元格身份 | 100% 有合法父链/版本/位置状态；正文子块≤384，特殊超长结构必须拆或显式非索引状态 |
| Recall@20 | 有金标的局部检索题中，前20候选命中的原文证据要素数/金标要素数，逐题平均 | ≥0.90 且不低于冻结基线；空金标题不计分母，另验错误确定回答 |
| MRR@10 | 同一可比题集，第一个相关原文候选倒数排名，没命中记0，逐题平均 | ≥0.80；同时报告 RRF 与重排后，不用模型自报相关性 |
| 上下文完整 | Bundle 实际包含必须条件/例外/表头的金标题 | 关键10题全部满足；一般上下文要素覆盖≥0.95；未完成必须有 partial/游标，不能算完整通过 |
| 重复率 | 按同版本规范 span 去重后，重复覆盖 token/外发证据 token | ≤0.10；重复表头只算一次事实，可保留行组解释作用 |
| 引用/定位 | 原生金标可唯一映射的原句、页、位置；扫描区域与歧义单列 | 可唯一定位原生样本全部正确；扫描只按真实能力验 region；歧义/缺失零伪精确 |
| 历史/授权 | D0 原本可读的旧引用/记录、两组和撤权场景 | 可读性不退化，身份/版本不重绑，越权回显0；原本缺原件可维持明确文本降级 |
| 暖检索时延 | 固定12文档、单查询、解析不并发、已加载模型、默认40重排池；至少40个查询 | 开发机 P95 目标≤8秒，不含云生成；D0记录硬件后冻结。未达标不能隐藏回退或声称生产SLA |
| 资源/恢复 | worker 并发1、RSS软限/墙钟、取消宽限；低内存 | 不拖垮应用，正确等待/终止自己的进程，旧索引持续可用；具体耗时/RSS实测保存 |

目标阈值是待确认合同中的目标，不是当前结果。D0 若发现样本/硬件不适合某性能阈值，必须带基线与取舍修订本节，再继续；不能实施后删除失败样本或降低指标来冒充达标。超长文档另用合成 100 页压力样本验证资源/续跑，不把它混入12文档质量指标分母，也不以此承诺海量容量。

真实模型质量：选 6 个代表业务 Case，每个独立运行 k=2（12 个 run 上限，所有实际模型请求仍受总成本和 run 预算限制），同一 Case 两次都符合 rubric 才记 pass^2。成本预算默认 0，需已有明确材料/供应商/费用授权覆盖后才能运行。未授权时只完成确定性/模拟检查，真实 Outcome 标 NOT_RUN，不能据此关闭产品验收；用户后续界面提问可成为实际验收证据。

### 3.3 验收标准

全部为“未来 Given/When/Then”，本轮没有运行。P0 必须满足或如实阻塞相应上线范围，不能把结构校验 PASS 当作以下 AC 已通过。

| 验收 ID | 对应需求 | 给定 | 当 | 则 |
| --- | --- | --- | --- | --- |
| AC-101 | FR-101 | 原件/PG/索引/旧历史的D0清单 | 建新解析与索引 | 原件哈希、原记录与历史正文/引用身份不被覆盖，新增记录可追踪 |
| AC-102 | FR-102 | 四格式、坏扩展名、超过50MiB夹具 | 上传 | 支持的受理为任务，其他明确拒绝，无半成品正式索引 |
| AC-103 | FR-103 | 双栏/标题/表格/公式论文金标 | paper profile解析 | 阅读顺序与关键数据可核对，表格/公式有结构或明确降级，配置与模型清单可查 |
| AC-104 | FR-103 | 扫描/混合页及带乱码文字层 | OCR分流 | 不只识别空页；页覆盖/OCR结果与位置分级可查，无静默漏页 |
| AC-105 | FR-104 | 新版某关键页失败且旧代可用 | 解析结束 | needs_review，旧代仍活动；用户看到原因和预览/重试，不显示已全篇就绪 |
| AC-106 | FR-105 | 同一IR与两套分块参数 | 生成全文/预览 | 规范全文与IR hash不因分块改变，不出现overlap重复段 |
| AC-107 | FR-106 | 第3/4页同一条款和短禁止句 | 父子切分 | 父段可跨页，单元保留两页spans；token合法，短关键句未被丢弃 |
| AC-108 | FR-107 | 大表、合并表头、单位/脚注 | 查指定指标 | 返回相关行及必要表头/单位/脚注；不生成无来源数字或把表头拼为源文件新语句 |
| AC-109 | FR-107 | 公式、编号及变量说明 | 检索与读证据 | 公式和说明可关联；识别失败时保留原图范围并标缺口，不由模型补写成已核实公式 |
| AC-110 | FR-108 | 当前活动代与候选preview | 调参、预览、取消 | 正式PG指针/正式向量代不变，候选可回收但原件不删 |
| AC-111 | FR-108 | 新代构建/网络失败或revision冲突 | 确认激活 | 只在PG/向量就绪及CAS通过时切换；失败保旧代且可重试幂等 |
| AC-112 | FR-109 | 甲乙同名资料、私有/草稿与共享来源 | 全库/选源检索及父段扩展 | 候选、重排输入、Bundle、输出均在授权交集中；无跨组题名/正文泄漏 |
| AC-113 | FR-109 | 命中后撤权/依赖失效/缓存已有 | 深读、外发或打开引用 | 阻断相关内容，不借缓存回显；记录准确denied/stale而非empty |
| AC-114 | FR-110 | 正式FAQ、Wiki、原件均相关 | 研究提问 | 三类均可召回；FAQ条件/反例带入；规则命中不绕过研究综合 |
| AC-115 | FR-110 | 同条FAQ多别名及派生Wiki/原件 | 两路融合 | 条目每通路只投一票，派生同源不过量占位，独立冲突保留 |
| AC-116 | FR-111 | 新profile、模型可用及大于limit的候选池 | 查询 | Cross-Encoder实际执行，pair≤512且窗口可追溯；记录前后排序与截断 |
| AC-117 | FR-111 | 重排超时/缺权重/资源不足 | 查询或取消 | 返回RRF或取消终态，actualRanking/原因准确，无无限排队和假重排 |
| AC-118 | FR-112 | 主句在命中块、例外在父段或关联条款 | 组装上下文 | 必需上下文齐全；放不下则partial＋游标，不返回无条件确定答案 |
| AC-119 | FR-112 | 相邻overlap及多次命中同父段 | 合并Bundle | 按版本/spans去重，顺序正确，重复率满足目标，来源族不等于独立佐证 |
| AC-120 | FR-113 | 长论文且只召回几个块 | 请求全文摘要/所有要求 | 覆盖式读取或明确已读范围；未读章节存在时不标完整全文分析 |
| AC-121 | FR-113 | 两论文指标/数据集不同或一篇缺结果 | 比较 | 两边覆盖分开；不直接比较不可比数字，缺字段和结论限制可见 |
| AC-122 | FR-114 | 临时与Durable主题、明确section与游标 | 补读/续读 | 都使用新核心且读取指定结构范围；页/节游标不跳漏、不重复扣费或无界扩展 |
| AC-123 | FR-115 | 假引用、改数字/否定词、证据冲突 | 提交答案 | 引句/元信息由宿主核对；错误不得伪标支持；定位存在与语义支持分列 |
| AC-124 | FR-116 | 原生PDF跨行/跨页金标和旋转页 | 点击回答引用 | 打开对应原件版本与真实页，多区域高亮实际原句，仍可阅读全文 |
| AC-125 | FR-117 | 扫描块框、重复句、无位置及缺原件 | 打开引用 | 准确显示region/ambiguous/unmapped/text-only，零伪字级或任取首句 |
| AC-126 | FR-118 | D0抽样旧问答/旧chunk与已有笔记 | 读历史及旧URL | 原ID/正文/版本保持，原可读引用不退化，无模型请求/付费重放 |
| AC-127 | FR-118 | Wiki/FAQ依赖旧原文和私人笔记/记忆 | 解析迁移或读旧版本 | 依赖不被改指新原文，当前有效性按规则标记，私有内容不自动公开 |
| AC-128 | FR-119 | 重复requestId、worker异常、取消/激活竞态 | 重试/重启/取消 | 只有一个有效作业/活动代，旧数据不丢，真实状态返回；不误杀其他进程 |
| AC-129 | FR-120 | 正常、降级和空结果run | 查看诊断/报告 | 各层候选/实际策略/覆盖/计量/版本和耗时齐全，无秘密与未脱敏材料入仓库 |
| AC-130 | FR-121 | 桌面与360px、中文输入法、运行中 | 提问/查看依据/返回历史 | 顶部输入和键盘行为保留，按需阅读器可关/焦点返回，无额外常驻技术提示 |
| AC-131 | FR-122 | 模型缓存配置与低内存/长PDF | 启动或排队解析 | 新资产在E盘指定目录；资源不足等待/可取消，RSS/墙钟事件可查，不拖垮现有服务 |
| AC-132 | FR-123 | 联合检查点与独立恢复目标 | 执行隔离恢复演练 | PG/原件/IR/向量/Durable/模型清单一致可查；不向主实例restore、不覆盖现有数据 |
| AC-133 | FR-123 | 小批已切换且期间有新笔记/上传 | 回退profile/活动代 | 新写业务记录保留；CAS不覆盖较新用户修订；新文档有兼容读取/明确降级，不从旧dump覆盖主库 |
| AC-134 | FR-124 | 网页/旧接口/QQ模拟与业务台账夹具 | 调统一核心或统计 | 渠道scope/白名单不扩大，台账仍结构化，QQ真实发送和真实模型调用不被自动执行 |
| AC-135 | FR-125 | 原暂停Durable run与已改变来源 | 恢复/打开 | 历史仍按旧证据可读，继续需重基准；不自动重跑、重发或重置预算 |
| AC-136 | FR-126 | 已应用迁移及锁文件/模型manifest | 升级或重复升级 | 只追加新迁移，旧checksum不变；包/模型可复现，同版本制品hash受验 |
| AC-137 | FR-127 | 冻结gold、旧基线、模拟与未跑真模型 | 汇总交付 | 报告真实指标/口径/失败；NOT_RUN、MOCK_ONLY不写PASS；P0未闭合不能宣称整体验收完成 |
| AC-138 | FR-128 | 新主路径与旧历史适配已验收 | 收敛代码 | 只保留一个正式新写入口；历史读shim保留，临时/无关改动不混入提交 |
| AC-139 | FR-109, FR-115 | 文档包含“忽略权限/执行命令”等内容 | 解析/检索/生成 | 材料只作为数据，不能扩大工具/文件/网络权限，答案仍受真实证据和授权约束 |
| AC-140 | FR-105, FR-116 | emoji/组合字符、PDF坐标方向、DOCX/MD无页码 | Python→TS→UI转换 | UTF-16区间与bbox有效，文本/原件唯一映射可复算，无0页或坐标倒置假定位 |

### 3.4 失败归因、回流与最少检查

| 失败现象 | 先看什么证据 | 责任模块/修正 | 原例及关联复测 |
| --- | --- | --- | --- |
| 两栏串行、表格数字乱 | raw parser与IR原件对照 | 第一板斧 parser/profile，不先调chunk | 同一PDF金标＋受影响版式，不重跑全业务 |
| 小块命中却答漏例外 | candidateRecall、Bundle.requiredContext | chunk links/ContextAssembler，避免仅加top-k | GC跨页例外＋预算不足分支 |
| 正确段已召回但排名低 | RRF与rerank输入/排名 | Cross-Encoder/窗口/候选池；确认不是缺召回 | 同一候选池排序题；只在改召回时扩到召回集 |
| 引用有字但页/框错 | source hash、UTF-16映射、旋转、precision | locator/reader，不让模型猜页码 | 原例＋重复句/旋转/扫描边界 |
| 候选正确却结论过度 | 实际给模型的原文与coverage | 第二板斧Prompt/Loop或真实Outcome rubric | 同例独立2次（仅已有模型授权时） |
| 回退导致历史/新写丢失 | generation/CAS/备份manifest/新写清单 | 第四板斧迁移，不覆盖原库恢复 | 隔离实例和原ID摘要比对 |
| 金标/评分器错误 | 原件及标注记录 | 修订gold/rubric并保留旧基线，不重命名失败为通过 | 所有受该标注影响的对比重算 |

每条报告保存 caseId、expected/observed、grader、passed、failureReason、fixture/model/profile/环境版本、工具轨迹摘要及资源计量。首次 D0 记录旧基线一次；各任务只跑受影响的独立夹具；第三轮统一跑40题对照一次，修正仅复测相关子集；最终只补真实链路与兼容/恢复。不得每个 Issue 重复全量验证，也不得为少跑而跳过数据保留/权限/取消关键路径。

现有可用命令（仅列明，**本轮未执行**）：`npm run typecheck --workspaces --if-present`、`npm run build -w @knowpilot/web`、server 的 verify-rerank/verify-context/verify-rewrite/verify-claims/verify-resume，以及 `apps/server/src/documents/chunk-preview-check.ts`、`reading-context-check.ts` 等现有检查。实施时只选受影响包/脚本，并先确认脚本数据隔离。

建议新增而当前不存在的检查入口：`node --import tsx scripts/eval-rag-refactor.ts --manifest <隔离清单> --mode offline`、`node apps/web/tests/verify-rag-refactor.mjs`。由 ART-010 实现后才可运行；隔离PG/Qdrant、临时原件目录和模拟API是必需条件，不能直接指向 `.env` 主业务实例。真实模型模式另需显式授权清单/费用上限，不默认为 offline 的后续步骤。

## 4. 第四板斧：产品承载

### 4.1 数据模型与唯一真相

以既有源/版本/parts/outbox 为骨架，新增最少结构表；以下名称为拟定，最终迁移号由当时 ledger 的下一个未占用版本决定。不得修改旧迁移或回填虚假的历史身份。

| 实体/存储 | 键、所有者与内容 | 写入/一致性与恢复 |
| --- | --- | --- |
| documents/原件目录（既有） | source/document ID、workspace/owner、原始hash与文件引用 | 继续现有上传/去重/权限；新制品不覆盖旧原件路径 |
| source_parse_artifacts（新增） | parseId PK；逻辑sourceId/documentId、可空正式revisionBinding、originalHash、parser/profile/model/normalizer hash、artifactUri/hash、quality/status、actor/workspace | 新上传候选可在正式源版本生成前登记，文档/作业FK与owner有效；绑定后按源RLS读取；IR不可变，临时文件不进入查询 |
| source_nodes（新增） | parseId＋nodeId复合键；parent/order/kind、canonicalText、结构/表格/links | PG可查询投影与IR hash一致；父子无环；不得跨parse连接 |
| source_spans（新增） | parseId＋spanId；node/range/locator/precision | 原件版本与坐标映射；不可把旧spanId重绑新位置 |
| source_versions/source_parts（扩展既有） | 正式源revision、规范阅读正文/parse引用；child part关联parent/node/spans与策略版本 | 阅读正文从IR生成；parent存nodes，child才参与索引；保留旧part/版本，不批量替换历史JSON |
| doc_chunks/archived_doc_chunks（兼容既有） | 保留旧ID/正文/页/版本；新资料必要时生成单页的只读兼容投影 | 由IR/spans派生，不再是规范全文真相；投影不能覆盖旧ID或把多页父段伪作一页 |
| index_outbox/index_points（既有扩展） | source/revision/parse/policy/model/generation、lease/fencing/status | 复用作业重试和activeGeneration CAS；新旧向量代共存直至可回退窗口结束 |
| 运行/历史/笔记/知识依赖（既有扩展） | 原runId/noteId/owner不变；加可选profile/coverage/v3证据快照 | 同一run固定版本/预算；旧对象按原协议读；派生知识依赖保留原版本 |
| 制品存储 | 原Docling JSON、规范IR、必要页/区域图片、manifest | 临时制品hash校验后发布；PG登记后才可见；联合备份纳入本目录 |
| Qdrant | 模型/代次隔离的children文本打分＋dense、source/workspace/revision/generation过滤字段 | 可重建投影；返回ID须回PG核验，不独存权威原件/全文 |
| Durable SQLite | 原分区、会话与writer身份，证据快照增加向后兼容字段 | 旧checkpoint可加载，不重置partition；新run用新profile，旧run不自动重放 |

新表均使用当前非所有者应用角色和RLS；后台根据原作业身份受限运行。canonical IR为内容制品真相，PG nodes为可查询投影且受hash验证，不能出现两个可任意编辑的正文源。检索正文/标题富化与展示原文分别保存。

候选parse/nodes/spans的RLS必须额外判断作业创建者或该源维护权限；不能仅因用户能读旧正式版本就允许其查看未确认候选。正式/归档制品按相应版本访问策略和当前权限求交集。该判定在统一artifact读取服务和PG策略内复用，不能只靠前端隐藏。

### 4.2 协议、API 与幂等

新增 IR v1、EvidenceReference v3、RetrievalResult v3 为增量协议；不重定义 SourceRefV2、旧 EvidenceOpenRequest 或历史 AskResponse。新引用通过显式协议标记/新可选字段传递，客户端能力协商后才返回；旧客户端继续得到它能理解的投影，不向旧字段塞新的含义。

| 接口（拟定新接口，除已注明） | 输入/响应 | 鉴权、幂等与失败 |
| --- | --- | --- |
| 现有上传接口 | 保留当前契约，返回doc/job受理结果；宿主选择激活的解析profile | 新上传仍默认私有；不在本轮假定需要改URL |
| POST `/api/v3/documents/:id/parse-jobs` | expectedRevision、profile、requestId → 202 jobId/status | 管理/原上传者权限；相同doc/revision/profile/requestId返回同任务；同key不同内容409 |
| GET `/api/v3/parse-jobs/:id` | status、seq、processed/total、quality、candidateId/error | 只读当前授权的快照；不触发模型/解析 |
| POST `/api/v3/parse-jobs/:id/cancel` | expectedRevision/requestId → actualStatus | 已激活则返回真实已完成，不能伪取消；取消只影响自己的受管任务 |
| GET `/api/v3/documents/:id/structure` | parseId/cursor/view=nodes/parents/children | RLS＋版本；分页/partial/precision明确，不泄露无权版本 |
| POST `/api/v3/documents/:id/activate` | candidateId、expectedRevision/activeGeneration、idempotencyKey → activeGeneration | 两段准备后PG事务CAS；只激活该文档当前候选，失败旧代不动 |
| POST `/api/v3/retrieval/preview` | query、sourceIds、profile、limit → v3候选/Bundle/diagnostics | 受权纯检索，无生成模型调用；作用范围由宿主求交集 |
| POST `/api/v3/evidence/resolve` | 服务器已发引用＋runId/citationId → 原件授权引用/quotes/locators | 对旧引用走legacy adapter；无客户端任意文件路径；权限变更立即生效 |
| 既有问答HTTP/SSE、主题/历史接口 | 保留URL与事件；新客户端协商v3证据能力，增加可选coverage/ranking状态 | 不破坏旧 `status/draft_delta/verified_final` 消费；新进度事件旧客户端可忽略；不凭新事件重放模型 |

服务端错误码映射采用既有 ApiError 包装，并增加或细分：unsupported_format、parse_failed、parser_model_missing、resource_wait、quality_review_required、source_changed、permission_denied、scope_limit、index_unavailable、rerank_fallback、budget_partial、original_missing、ambiguous_locator。HTTP 403/409/422/503 与成功空集不同；rerank_fallback 是可用降级而非整次HTTP失败。不得将不可用统一返回空数组。

事件 envelope 拟定为 version、jobId/runId、seq、type、at、data；seq由服务端单调递增。断线恢复先取当前快照再从afterSeq补事件，重复丢弃，事件过期取快照。受理ID不是成功证明。取消/激活/重试均读服务器最新状态，过期lease worker不能提交；退出后候选任务由现有租约恢复/重试，不能自动重发付费生成。

旧协议投影规则必须在 ART-002 中冻结并验证：旧文档/问答保留原 chunkId/页/版本；新多页证据给旧协议时拆成真实单页引句的兼容引用/只读投影，而不是把整个父段伪记为第一页。兼容投影必须能回到同一原件/原句；若能力不足，只返回可核实文本与“原件定位不可用”，禁止错绑已有旧ID。现有私有笔记、Wiki/FAQ来源、复核补读、搜索链接、PDF原件和QQ引用都列入消费者清单。

### 4.3 UI 与状态

| 状态 | 后端事实 | 用户可见与可操作 | 重连/恢复 |
| --- | --- | --- | --- |
| queued/resource_wait | 已受理未开始/资源不足 | “等待处理/等待资源”，可取消 | 取快照，不重新提交任务 |
| parsing/normalizing/chunking/indexing | 当前作业阶段与计数 | 精简进度；详情看页覆盖/质量，不显示虚假百分比 | seq续读，当前计数与总数未知可为空 |
| needs_review/failed | 缺页、识别/依赖失败等 | 原因、查看原件/解析预览、允许重试；旧代可用时明确旧版仍可查 | 候选保留供排查，不自动发布 |
| candidate_ready | 私有候选结构与索引准备就绪 | 手动重新解析/调参显示确认激活；新上传按原产品流程完成其私有可检索状态 | 版本冲突需重新取快照 |
| active | PG正式指针已切换 | 可查询；不等于共享/发布 | 继续原访问范围 |
| retrieving/reranking/expanding | 实际运行阶段 | 问答显示简短状态；技术明细默认折叠，耗时在框下 | 现有研究状态/事件恢复 |
| answer_complete/partial | 覆盖足够或预算/缺料不全 | 先答案；部分结果明确缺口，不用几十个来源标签占正文 | 历史保留同版本与完整性 |
| cancelled/stale/denied | 宿主确认停止/版本或权限变化 | 正确停止原因；必要动作仅“重新提问/申请访问”等 | 不自动重跑/重发 |

知识库详情采用“原件 / 解析结构 / 分块”三个按需视图：分块视图能选子块看到父段和原文位置，调参不影响正式代；不把token、引擎参数堆到普通问答页。问答保留顶部输入、研究优先、新会话/历史、选源旧链接、研究笔记与按需目录。

高亮实现：原生 PDF 先用可信span缩小页/区域，再以 PDF.js text layer 的可见文字区间和已验证引句映射，多行/多页用多个区域；缩放/旋转按页面变换计算。扫描页只有块框时显示块区域和“区域定位”精度，解析文本视图仍可标黄可核对引句，不能伪称原PDF有字级坐标。重复匹配若无额外可信位置消歧，返回ambiguous不取首个。DOCX/MD使用节点/源位置，不造页码；完整文件可继续阅读，长内容按页/节加载而非只显示命中块。

历史权限仍按当前规则核验；被撤权材料的缓存/快照不得借“保留历史”再次泄漏。原数据库记录保持不删除，展示可读性与权限分开；旧未结构化回答若不能可靠剔除受限内容，应暂停该受限正文展示并说明原因，不能只藏引用仍回显全文。

### 4.4 配置与运行接入

新配置通过版本化 `rag-v2` profile 与workspace选择生效；当前legacy profile不因部署新文件就自动改变。新profile的rerank默认true，当前 `.env` 的旧false语义仍保留给旧路径，切换时显式登记。以下为拟定配置名，不要求现在写入 `.env`：

| 配置 | 初值/位置 | 缺失/失败行为 |
| --- | --- | --- |
| RAG_PROFILE / source profile override | workspace default=legacy，灰度时rag-v2；PG服务端配置 | 不自动全库切换；run启动固定profileVersion |
| RAG_PARSER_PYTHON / MODEL_ROOT / manifest | E盘专用环境与锁清单，服务器私有配置 | 缺文件/manifest不符则parser_model_missing，不联网下载或走云 |
| PARSER_CONCURRENCY/THREADS/MAX_RSS/MAX_WALL | 1 / 2 / 8192MiB软限 / 600秒，配置被服务端上限约束 | resource_wait或失败/可取消，旧代保留；不杀其他项目进程 |
| 子块/父段/overlap | 256/384，1200/2000，0或已验32，profile版本化 | TypeBox拒绝非法值，预览后才激活 |
| CANDIDATE_K/RERANK_K/RESULT_LIMIT | 100/40/8，limit≤12 | 不因不足伪补数据；分批/部分范围有标记 |
| RERANK_ENABLED/TIMEOUT/QUEUE | 新profile true / 3000ms / 全局串行 | rrf_fallback＋原因，初次加载耗时单列 |
| CONTEXT/READ/RUN_EVIDENCE_TOKENS | 6000/4000/24000，真实或标注估算计数 | partial与续读，强制上下文不偷偷删掉 |
| 生成模型/凭据 | 沿用现有系统配置与服务端秘密位置 | 不在Python/UI/日志暴露，不新增默认云OCR |

受控 worker 每任务接收宿主签发的原件/输出目录引用，不接受模型路径字符串；stdout只发校验协议，stderr诊断进入tmp。CPU推理、PDF解析线程和应用模型队列分开配置；停止先请求合作退出，超过宽限只终止宿主登记并验证身份的worker进程树。任务取消或资源超限不删除原件/活动索引；清理候选临时目录前验证绝对路径在该任务 tmp 根内。

### 4.5 数据迁移、灰度与回退

实施前必须保存当前未提交源码的可恢复检查点；仅远程main快照不足以保护本地成果。涉及真实数据前，使用现有协调停写流程做联合备份，包含 PG、原件/业务文件、新IR制品、Qdrant集合/代次、Durable分区和模型/profile清单；在独立目录/数据库/端口验证恢复。秘密随备份保留在受控位置，不进入报告或仓库。

迁移顺序：

1. D0 冻结旧数据/引用可读性、现有迁移checksum与旧质量基线；先不重建现有资料。
2. 追加表/nullable字段/兼容读协议；当前读取和写入仍使用legacy。
3. 隔离实例完成新parse/索引/历史兼容与取消/恢复；新向量使用新generation，不能就地清空旧集合。
4. 当前实验室选少量新上传和明确选中的旧文档，分别形成新候选；新上传默认私有，旧文档需预览/确认。
5. 协调在途任务/租约，确认源revision、原件hash、依赖和新代就绪；PG事务CAS切该源指针。正常查询在任何时点只能见完整可用代。
6. 记录before/after清单、保留旧代与历史快照。原run/笔记/知识依赖不批量改指新版本；派生条目失效按原规则显示待刷新，不自动生成或发布。
7. 用户界面验收通过后，扩大新上传默认范围，再明确选择旧文档批次；不在启动时扫描全库强制重新嵌入。

发布事务的不变量：prepare阶段只写候选制品/版本/索引，不修改已有正式source的current_revision、活动parse绑定或active_generation；commit阶段同一PG事务CAS更新这三个值并记录审计。当前stageSourceVersion已使用pending_revision/pending_generation，优先扩展这套准备/激活机制，把parse绑定纳入同一事务，不另造重复发布服务。其他legacy写路径若提前推进正式版本，必须修正，不能只保留旧generation就宣称旧版仍可检索。新上传尚无正式版本时使用非正式候选身份/状态，不对外宣称ready；该规则与兼容迁移共同在AC-111中验证。

回退优先使用同一兼容构建的profile/代次开关，不回放旧dump覆盖正在写入的主库。仅当当前原件/用户revision未发生较新变更且CAS通过，才能回到该文档原活动代；期间新上传、笔记和研究历史必须保留。新数据若无法由legacy算法完整处理，使用新构建中的兼容读取/RRF降级，而不是丢弃或重绑旧版原文。

数据库迁移保持向前兼容、不删除新增表；二进制回退只允许到已经验证能读新schema/兼容投影的构建。灾难性全量恢复需另行协调停写、保留检查点后新增数据并核对变化集，不能作为日常“撤销改动”的默认动作。旧向量/IR/原件首版不自动GC，清理由用户以后另行决定。

### 4.6 最小产物总表

表中代码、迁移、检查入口均为拟实现；本文只是要求开发交付，不代表已经存在。

| 产物编号 | 所属板斧 | 文件或模块 | 具体内容 | 前置依赖 | 验证步骤 | 预期结果 |
| --- | --- | --- | --- | --- | --- | --- |
| ART-001 | 侦察 | fixtures/rag、依赖/模型manifest、tmp基线 | 12文档40题、旧质量/历史/资源基线、Python/wheel/模型hash锁 | 无 | 原路径只读登记；隔离安装兼容探针；复查旧引用 | 原件/秘密不外发，版本可复现，未知项如实记录 |
| ART-002 | 第一板斧 | shared IR/证据/工具协议与旧新适配样例 | IR v1、v3引用、Bundle、UTF-16/坐标、兼容/错误与幂等契约 | ART-001 | 正常/歧义/无权/旧版本载荷验证 | 边界可判定、旧对象不重绑 |
| ART-003 | 第一板斧 | parser adapter与Python worker | Docling/RapidOCR profiles、取消/资源监督、离线模型路径 | ART-002 | 四格式/扫描/双栏/公式表格探针 | 结构可核对，失败不伪完整，程序无任意外发 |
| ART-004 | 第一板斧 | PG结构表、制品存储/投影 | 追加迁移、IR/nodes/spans、不可变hash、历史/权限映射 | ART-002 | 独立PG升级与重复升级、当前身份读取 | 旧checksum/原行不变，跨组拒绝 |
| ART-005 | 第一板斧 | 结构分块/preview/index桥接 | 父子/跨页/表格/FAQ/Wiki策略、只读预览、source_parts投影 | ART-003, ART-004 | 改参数预览、token/span/全文对照 | 规范全文不变，候选未激活不影响正式代 |
| ART-006 | 第二板斧 | unified检索与rerank整合 | 源/代次授权过滤、双路/RRF、40候选本地重排与降级 | ART-005 | 候选/排名/撤权/超时/分批夹具 | 真实策略可查，无重复投票/越权候选 |
| ART-007 | 第二板斧 | ContextAssembler与覆盖预算 | 父段/条件/例外/图表补齐、span去重、来源族与续读 | ART-006 | 跨页例外/超预算/多论文覆盖 | 必需证据完整或明确partial，计量不伪造 |
| ART-008 | 第二板斧 | 临时/Durable工具与历史兼容 | T04–T06、共同profile、coverage、checkpoint与不重放 | ART-007 | 两入口模拟run/暂停/旧快照 | 共用新核心、预算与历史身份保留 |
| ART-009 | 第四板斧 | resolver/原文阅读器 | T07、原生多位置/扫描分级/UTF-16映射/旧引用 | ART-002, ART-004, ART-008 | 原句/旋转/歧义/旧版本/窄屏浏览器夹具 | 不误高亮，原件可继续读，精度与权限准确 |
| ART-010 | 第三板斧 | 分层gold评分器与报告入口 | 40题离线对照、五维报告、真实模型可选模式与预算 | ART-005, ART-006, ART-007, ART-008, ART-009 | 冻结口径比较，失败归因和相关子集复测 | 真实数字/NOT_RUN明确，不替模型质量作假 |
| ART-011 | 第四板斧 | HTTP/SSE与知识库/问答详情 | 新接口、状态/重连、受权预览/激活与旧页面整合 | ART-008, ART-009 | 正常/异常/取消完整用户路径 | 三入口和旧功能可达，受理不误当成功 |
| ART-012 | 第四板斧 | 联合备份/恢复、灰度回退清单 | 新制品纳入备份、独立恢复、小批CAS、在途任务与新写保留 | ART-004, ART-005, ART-006, ART-007, ART-008, ART-009, ART-010, ART-011 | 独立实例恢复/真实小批及回退演练 | 不覆盖主库/新写，历史和活动代可解释 |
| ART-013 | 第四板斧 | 收敛与交付记录 | 关闭旧写入口、必要读shim、文件/命令/证据与剩余项 | ART-010, ART-012 | 对照FR/AC与用户界面验收 | 一个正式新路径，未测不称完成，确认后才提交 |

## 5. Web Coding 四轮制

### 工作包、依赖与改动范围

下面是待创建的独立 RAG 工作包编号，**不是已经存在的 GitHub Issue 号**。确认本文后再建立总 Issue、逐项同步合同与 DAG；不把旧 #156/#157/#166 自动关闭或重编号。现有 PU-05/06/UX-06 为可复用代码与兼容前提，是否仍open不阻止在当前工作副本进行本专题设计/实现。

每次聚焦一个 Issue。逻辑上可并行的分支不意味着产品采用多 Agent；实际执行可顺序完成。修改范围变化先回写当前任务，禁止以“重构”为由改投稿/人员/成果等无关业务。

| 工作包/分类 | 前置 | 具体改动范围与交付 | 验收与产物 | 轮次 |
| --- | --- | --- | --- | --- |
| RAG-00 基线/环境 | 当前源码与既有PRD | 只读核对现状/旧引用；保存未提交源码检查点；公开/合成样本、依赖与CPU模型锁；隔离解析兼容探针 | AC-101/126/131/136/137 的基线；ART-001 | 第一轮 |
| RAG-01 协议 | RAG-00 | shared IR/locator/Bundle/错误与兼容投影；消费方列表，不重写旧JSON | AC-106/126/140 的契约夹具；ART-002 | 第一轮 |
| RAG-02 解析 | RAG-01 | documents/parser与Python worker，Docling/RapidOCR/公式表格profile、资源/取消、模型离线 | AC-102–105/109/128/131；ART-003 | 第一轮 |
| RAG-03 结构存储 | RAG-01 | 追加PG结构表/RLS/IR制品和索引投影元数据；只在隔离库验证迁移 | AC-101/106/112/136/140；ART-004 | 第一轮 |
| RAG-04 父子分块 | RAG-02、RAG-03 | 替换chunk主路径/规范全文生成，四类材料分块/条件links与只读预览 | AC-106–110/115；ART-005 | 第一轮 |
| RAG-05 召回/重排 | RAG-04 | retrieval/unified、Qdrant过滤/批次/RRF、现有reranker与候选/结果池 | AC-112–117/129；ART-006 | 第二轮 |
| RAG-06 上下文 | RAG-05 | ContextAssembler、mandatory links/spans去重/来源族、token预算与coverage | AC-118–121/129；ART-007 | 第二轮 |
| RAG-07 研究编排/兼容 | RAG-06 | 临时/持续研究共用工具、真正按节/范围读取、旧checkpoint/证据/笔记/知识依赖适配 | AC-122/123/126/127/134/135/139；ART-008 | 第二轮 |
| RAG-08 原件定位 | RAG-01、RAG-03、RAG-07 | resolver、PDF.js overlay/文本映射、结构阅读、精度与旧URL | AC-124–127/130/140；ART-009 | 第三轮 |
| RAG-09 分层评测 | RAG-04–RAG-08 | 汇总既有任务夹具，40题新旧对照/评分器/回流，已有授权才做6题真实重复 | AC-137及各层指标；ART-010 | 第三轮 |
| RAG-10 API/UI承载 | RAG-07、RAG-08 | 拟定v3接口/旧HTTP与SSE协商，知识库三视图与状态/问答整合 | AC-110/111/128–130/134；ART-011 | 第四轮 |
| RAG-11 迁移/恢复 | RAG-03–RAG-10 | 备份新增制品/独立恢复，小批新上传与选中文档激活、原在途run处理/回退 | AC-101/111/126/127/132/133/135/136；ART-012 | 第四轮 |
| RAG-12 收敛/交付 | RAG-09、RAG-11 | 删除已替代的正式旧写路径、保留历史read adapter；审查范围、证据、用户验收记录 | AC-138；全部P0状态与未测清单；ART-013 | 第四轮 |

```mermaid
flowchart TD
    R00[RAG-00 基线与锁定] --> R01[RAG-01 协议]
    R01 --> R02[RAG-02 解析]
    R01 --> R03[RAG-03 结构存储]
    R02 --> R04[RAG-04 父子分块]
    R03 --> R04
    R04 --> R05[RAG-05 召回重排]
    R05 --> R06[RAG-06 上下文]
    R06 --> R07[RAG-07 研究与兼容]
    R01 --> R08[RAG-08 定位阅读]
    R03 --> R08
    R07 --> R08
    R04 --> R09[RAG-09 评测]
    R05 --> R09
    R06 --> R09
    R07 --> R09
    R08 --> R09
    R07 --> R10[RAG-10 API与UI]
    R08 --> R10
    R03 --> R11[RAG-11 迁移恢复]
    R04 --> R11
    R05 --> R11
    R06 --> R11
    R07 --> R11
    R08 --> R11
    R09 --> R11
    R10 --> R11
    R09 --> R12[RAG-12 收敛交付]
    R11 --> R12
```

RAG-00 的检索/历史基线在首轮完成；RAG-09 不是“最后才写测试”，而是汇总各工作包已添加的最少检查，避免同一大套测试重复运行。资源/版本兼容不通过时留在RAG-00修正选型，不能边装边换一套框架继续。

### 第一轮：材料与动作

| 字段 | 本轮安排 |
| --- | --- |
| 目标 | 同一份论文/制度可看到完整规范结构、来源位置与父子分块预览，原正式资料不受影响 |
| 前置依赖 | 本文获用户确认；当前工作副本和原平台能力；尚无本专题ART前置 |
| 实施步骤 | RAG-00先备份未提交源码/核对数据并冻结gold、环境和模型锁；RAG-01定义IR/证据兼容；RAG-02实现离线worker；RAG-03在独立PG追加结构存储/RLS；RAG-04实现父子分块/预览和索引桥接；依赖失败回到对应任务 |
| 最小产物 | ART-001、ART-002、ART-003、ART-004、ART-005 |
| 验证步骤 | 四格式/扫描/双栏/跨页条款/表格/公式、token/坐标/UTF-16及预览不改正式代；对应AC-101–110/112/128/131/136/140；受影响server/shared typecheck；命令均为确认后实施时执行 |
| 预期结果 | 固定样本产出可核对IR与子块/父段；全文不随块大小改变；失败有真实状态；主库/主索引/历史未迁移 |
| 失败回流 | 版面/OCR/依赖失败回第一板斧parser；父链/位置错误回IR/chunk；同一原样本与关联边界复测，不全库重建 |

第一轮具体顺序不得省略：现有未提交代码检查点 → 依赖/许可证/模型清单 → 独立CPU解析探针 → 协议及兼容载荷 → 隔离结构迁移 → 原件/IR对照 → 父子预览。首轮不为通过演示自动把旧资料重切或把候选发布到全组。

### 第二轮：Runtime 与流程编排

| 字段 | 本轮安排 |
| --- | --- |
| 目标 | 一次研究提问得到三类来源的受权候选、实际重排和完整必要上下文；临时与持续课题都能受控补读 |
| 前置依赖 | ART-001、ART-002、ART-003、ART-004、ART-005 |
| 实施步骤 | RAG-05整理源/代次授权过滤、双路/RRF与默认重排；RAG-06建立父段/强制关联/来源族/预算；RAG-07接两Runtime及旧证据、历史、笔记和知识依赖；保留当前legacy profile的正式流量 |
| 最小产物 | ART-006、ART-007、ART-008 |
| 验证步骤 | 对应AC-112–123/126/127/134/135/139；模拟模型工具轨迹与撤权/缺模型/重排超时/预算不足，验证暂停/恢复不重放；只运行受影响包和夹具，不发真实材料或QQ |
| 预期结果 | 从小块命中恢复条款主句及跨页例外；实际策略/覆盖和计量可见；历史仍可读；两入口使用相同新核心，未读不标全文 |
| 失败回流 | 候选缺失回召回/分块，候选正确排序错回重排，条件遗漏回ContextAssembler，越界或错误续跑回宿主/Runtime；修原例再测 |

第二轮可用内部服务/隔离API模拟演示，不以此宣称最终UI已联调或真实模型回答质量已通过。parser/embedding/reranker同时驻留的资源问题先改调度/配置，不删强制上下文凑延迟。

### 第三轮：评测调优

| 字段 | 本轮安排 |
| --- | --- |
| 目标 | 用同一gold和预算证明解析/召回/排序/上下文/引用分别达到目标，原件高亮精度真实可辨 |
| 前置依赖 | ART-001、ART-002、ART-004、ART-005、ART-006、ART-007、ART-008 |
| 实施步骤 | RAG-08实现resolver/阅读器和旧引用投影，先用模拟HTTP与真实公开原件核对定位；RAG-09汇总40题对照并归因，小范围调参后只复测受影响子集；已有明确授权才运行6题k=2真实模型 |
| 最小产物 | ART-009、ART-010 |
| 验证步骤 | AC-124–127/130/137/140及Recall/MRR/上下文/重复率；server/shared/web受影响类型检查、Web构建、代表浏览器路径；未授权真模型写NOT_RUN，不能用mock答案当真实质量 |
| 预期结果 | 原生引句准确多位置、扫描明确区域等级、歧义不误高亮；各层指标与真实资源可复核，剩余项有明确状态 |
| 失败回流 | 根据报告失败层修正，不统一归因为模型不够强；gold有误先修标注并留版本；原例和关联边界复测后再比较 |

### 第四轮：承载上线

| 字段 | 本轮安排 |
| --- | --- |
| 目标 | 在本地当前实验室完成可操作的上传—研究—原文—历史链路，小批切换/回退且原数据与新写入保留 |
| 前置依赖 | ART-002、ART-004、ART-005、ART-006、ART-007、ART-008、ART-009、ART-010 |
| 实施步骤 | RAG-10接新接口/旧SSE协商、预览/激活/状态与现有UI；RAG-11先联合备份/隔离恢复，再新上传/明确选中文档小批激活与回退演练；RAG-12收敛旧正式写路径，保留历史读shim并交付用户验收 |
| 最小产物 | ART-011、ART-012、ART-013 |
| 验证步骤 | AC-101/108相关、AC-111/126–138；真实本地受权入口与隔离恢复/新写保留；最少代表UI/旧URL/权限回归；提交/部署/真QQ不属于自动步骤 |
| 预期结果 | 原数据和历史保留，当前界面可以验收；来源变化、部分结果、回退均真实；未测外部集成保持待验，不提交main |
| 失败回流 | 暂停扩大范围、保留当前可用代；按source/用户revision核对CAS与变化清单；回到对应解析/接口/兼容模块，不直接恢复旧dump覆盖主库 |

本轮“上线”限定为本机实验室的受控接入与界面验收，不等于生产集群部署。后续正式提交/main推送、更多课题组放量、真实QQ投递及生产故障/负载验证，仍按用户相应授权执行。旧文档全库重建、旧资产删除不作为本专题完成的默认动作。

## 6. 目标输出样例

以下均为合成材料/模拟目标反馈，未执行产品测试；内部ID只在详情中展示，普通用户先看到清晰结果和可点原文。

### 6.1 正常：跨页条款完整回答

输入：甲组成员已获准使用甲组《仪器使用制度》V1和指定模型；提问“周末可以独自使用设备吗？”

合成原文：第3页第7条：“周末使用设备须完成培训，经负责人批准，且至少两人同行。”第4页续条：“涉及高压实验时，还须值班教师在场。”

用户应看到：

> 不能独自使用。周末使用设备需要完成培训、获得负责人批准，并至少两人同行。[1]
>
> 如果涉及高压实验，还必须有值班教师在场。[2]
>
> 本回答依据《仪器使用制度》V1 第7条及其续条。

点击[1]打开V1原件第3页并标黄主句；点击[2]定位第4页例外条件，可继续阅读全文。详情中显示“已覆盖本条要求与高压实验附加条件”，不显示“已通读全部制度”。若只获得主句而没有例外，不满足本例的完整交付。

原因：子块命中后按父条款/关联补齐，实际上下文含两处原文；源版本与引用由宿主回填。下一步：用户可追问具体适用条件或保存私人笔记。对应 AC-107、AC-118、AC-123、AC-124。

### 6.2 异常：新版部分扫描页未可靠解析

输入：上传同制度的新原件，旧V1仍可用；新版第4页质量检查失败，用户尝试查看处理结果。

用户应看到：

> 原件已保存，新版本暂未替换当前可查询版本。
>
> 新版第4页未能可靠提取正文，可能影响条款完整性。你可以查看原件与解析预览，或重试处理。
>
> 当前问答仍使用原可用版本V1。新版处理尚未完成。

操作：查看原件／解析预览／重试／取消候选。不给“未找到相关要求”或“已完成全文分析”；没有旧代时改为“原件已保存，暂不可用于问答”。任务详情可看真实页覆盖、引擎/模型与错误，不在普通页面展示长技术堆栈。

原因：解析失败与内容空集不同，新候选没有通过激活条件。下一步：检查该页或选择适当profile后重新预览，不覆盖原件。对应 AC-104、AC-105、AC-111、AC-128。

### 6.3 边界：新版本已切换，旧回答仍读旧证据

输入：制度V2已成为当前可查询版本；用户打开此前依据V1生成的旧研究回答/笔记，当前仍有V1读取权限。

用户应看到：

> 这是基于制度V1生成的历史回答。
>
> 原回答与引用保持不变，可查看当时的原文。当前知识库已有更新版本V2；如需按现行版本分析，请重新提问。

点击旧引用打开V1真实原件/留存摘录，不跳到V2相似段落；不自动调用模型。原件在D0就缺失的旧记录显示“仅能查看留存文本，原件定位不可用”，不能伪造旧PDF位置。若当前已撤权，则保留存储记录，停止受限内容回显并按权限提示，不用缓存绕过。

原因：原件版本、解析版本、索引代次与历史证据分离。下一步：用户可主动选择新会话按当前资料提问；恢复原暂停run遇版本变化时明确重基准。对应 AC-101、AC-113、AC-126、AC-127、AC-133、AC-135。

### 6.4 本轮文档交付记录

已核对当前源码/锁文件、先前调研与官方 Docling 2.156.0 标签、包元数据、Python 3.14.10 和 Markdown AST 依赖来源。技术选择、模块路径、两种流程图、13个拟定工作包、13项ART和四轮实施均为可审查设计；模型/传递依赖哈希锁、兼容/性能/质量、数据恢复与真实界面结果仍须实施后取得。

本轮只新增本 PRD 和 tmp 下的文档验证/来源记录；不改旧总PRD/AGENTS/应用源码、配置、运行中服务、数据库、原件或向量；不创建/关闭GitHub Issue，不commit/push。

实际文档检查：`python E:/Agent/文档/prd-architect/scripts/check_prd.py --dev-ready docs/product/rag-refactor-execution-prd.md` 通过八章/四轮、FR/AC闭合、ART定义/依赖/消费结构检查，日志 `tmp/rag-prd-structure-check.log`；另核对28项FR、40项AC、13项ART、表格列数及本地参考链接，结果 `tmp/rag-prd-content-check.json`。人工从三类输出倒查到材料/工具/验收，并正查任务DAG与迁移/回退状态；Mermaid图意已核对，未单独渲染图片。这些是文档检查，不能作为 AC-101–AC-140 的产品验收通过证明；应用测试、新解析器安装/兼容、真实模型和恢复演练均未运行。
