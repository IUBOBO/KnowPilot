# RAG 重构实施记录

2026-12-06 用户确认完整实施 [执行 PRD](../product/rag-refactor-execution-prd.md)。总 Issue [#167](https://github.com/IUBOBO/KnowPilot/issues/167)。在 E:/Agent/project3/new 单份本地 main 累积改动；不提交、不推送、不关闭 Issue。旧 PU/UX 任务及用户修改保留。

## 当前进度

2026-12-07：本轮授权工作已完成。GC-17/18采用受文档上下文约束的OCR术语校准，原始OCR及逐处推断记录保留，模型/检查点/阅读器警告贯通；固定同版40题OFFLINE_PASS，关键10/10、Recall/MRR/上下文均1.0，P95约1.42秒。100页复测PASS，122203ms/峰值约2.66GiB。计时移到左侧云端授权下方，1600/360浏览器检查通过。切换前联合备份与独立恢复、切换后153表/54原文件/703向量保留验证通过；本实验室新协议3会话默认rag-v2.1，旧run/客户端仍legacy。主应用已就绪，待人工界面验收；云生成预算0，不提交main。

| 包 | 前置 | 状态 | 主要验收/产物 |
|---|---|---|---|
| RAG-00 #168 | 当前源码 | 本地基线完成，待最终集成验收 | ART001；备份/隔离恢复、113个哈希锁定CPU依赖、30模型文件、12文档40题 |
| RAG-01 #169 | 00 | 契约实现/检查完成 | ART002；IR/证据v3与旧协议 |
| RAG-02 #170 | 01 | 完整本地语料与受限OCR校准通过 | ART003；真实离线扫描、四格式、原始OCR和推断记录 |
| RAG-03 #171 | 01 | 隔离检查完成 | ART004；增量迁移20/21、IR/RLS/哈希/不可变历史 |
| RAG-04 #172 | 02,03 | 核心与接口检查完成 | ART005；真token分块、表格行、跨页父段、原子激活/历史归档 |
| RAG-05 #173 | 04 | 授权/分批与真实本地重排通过 | ART006；源版本过滤/混合召回/重排 |
| RAG-06 #174 | 05 | 确定性核心检查通过，依赖真实重排待补 | ART007；跨页/FAQ条件/定义/去重预算/coverage |
| RAG-07 #175 | 06 | 双运行器模拟/旧续跑检查完成 | ART008；双研究链路/深读/兼容 |
| RAG-08 #176 | 01,03,07 | 原文/歧义/真实浏览器检查完成 | ART009；原件定位与分级 |
| RAG-09 #177 | 04–08 | 完整离线金标与压力通过，云生成未运行 | ART010；12文件40题、100页压力 |
| RAG-10 #178 | 07,08 | 作业/API/预览界面已检查 | ART011；接口/界面 |
| RAG-11 #179 | 03–10 | 实验室新任务默认启用，旧run保留原模式 | ART012；切前备份/独立恢复/数据保留 |
| RAG-12 #180 | 09,11 | 本地交付与运行恢复完成，待人工验收 | ART013；收敛与交付 |

## RAG-00 当前证据

- main e8e69813400259df2bb9d5dfc1bebb24dc64393a；577 项原未提交条目。新远程快照 tmp/versions/main-20261206-185202-e8e69813/main。
- 当前源码821文件复制并核对 SHA256：tmp/backups/rag-20261206-1852-source/manifest.json。
- 联合检查点：tmp/backups/rag-20261206-1852/manifest.json；148 PG表、61文件、1 Durable分区、2 Qdrant集合。
- 隔离恢复通过：tmp/restores/rag-20261206-1852/restore-result.json；独立数据库 knowpilot_restore_rag_20261206_1852、Qdrant16433；主实例18432/16333未覆盖。
- 服务端基线 typecheck 退出0：tmp/rag-baseline-typecheck.log。
- 硬件约32GiB内存、E盘余量约235GiB；读取时空闲约3.65GiB，低于PRD重解析启动阈值。重解析须等待资源，不调整阈值冒充可用。
- Python系统安装程序被自动审批拦截；改试官方完整ZIP分发（发布清单SHA256校验），不改全局PATH/注册表。兼容探针未完成前不记环境就绪。

后续实测：官方ZIP及专用venv已就绪；Docling2.156.0、RapidOCR3.10.0、ONNX1.32.0、torch2.15.0+cpu/torchvision0.29.2+cpu，torch.cuda=None。113个wheels以SHA256锁定（services/document-parser/requirements.lock）；模型仓库修订/30文件哈希见同目录models.lock.json。布局Apache2.0、表格/公式CDLA-Permissive2.0。未启用远程代码或云解析。

用户释放内存后，离线CPU探针双栏论文2页/扫描2页/跨页制度4页/DOCX均success，实际用时约20.6/4.3/4.5/0.02秒（首项含模型冷加载）；证据tmp/rag-refactor/docling-probe/result.json。此结果只证明兼容及代表文件可运行，不代表金标质量全通过。

早期rag-gold-v1的12文档/40题旧PG+Qdrant基线为Recall0.9167/MRR0.9236，保存在tmp/rag-refactor/attempt-20261206-2315-v1。修正两份合成PDF可视框/字形后，v1.1旧算法同步重测0.9375/0.9250，当前baseline-manifest.json对应v1.1；本轮OCR修复沿用该冻结版本及评分，不能混用早期基线夸大收益。最初CID未嵌入字体夹具的调查结果也保留，不作有效对比分母。

## RAG-01 当前证据

新增shared/document-ir.ts、rag-evidence.ts和契约夹具。TypeBox后再校验UTF-16边界、父链、页覆盖、坐标和跨版本身份；引用位置匹配与语义支持分别表达。旧SourceRefV2/EvidenceOpenRequest未重新定义。契约夹具、shared/server typecheck均退出0。实际PDF页索引/坐标映射仍由RAG-02/08验证。

## RAG-02/03 当前证据

新增TS解析适配/MD AST/TXT段落、Docling规范化及专用Python worker；真实受控扫描PDF约14.8秒，跨页末句night保留；Word无虚构页码、emoji边界、资源等待/非法ID/提前取消检查通过。真实初始化中取消在宽限内终止自己worker。日志tmp/rag-parser-check.log、tmp/rag-parser-cancel-check.log，server typecheck通过。

Windows本机实测：长期阻塞stdin的取消监听线程会使NumPy原生DLL初始化停住。保留一次JSONL命令/标准输出，宿主在任务专属tmp目录写带requestId的JSON取消控制文件，worker每0.5秒检查；超过5秒仅终止已登记child。移除阻塞监听后同一路径通过，临时诊断已移除。不影响外部API或既有作业/租约。

结构存储只在隔离恢复库升级20/21；原1–19迁移校验未变，重复升级通过。21修正INSERT RETURNING的新行可见性，不修改已应用20。候选对旧正式资料普通读者不可见、跨组拒绝、正式绑定后可读、绑定不可改派；原历史正文保留；制品哈希和不可变节点检查通过，证据tmp/rag-structure-check.log及对应tmp/rag-refactor/structure-*/result.json。主库仍未升级。

## RAG-04/05 当前证据

本地BGE tokenizer测量父子块；默认256/384、1200/2000、overlap0。分块参数变化不改变IR/全文，短禁止句/跨页例外/大表行/数字/emoji与真实单页兼容投影通过。长emoji用例发现二分切点可能停在同一代理对，已修复并由原例验证。tmp/rag-split-check.log为最终PASS；此前被终止的挂起尝试不作通过证据。

独立PG/Qdrant验证prepare不改正式三个指针、向量写入失败仍保旧、同事务激活与旧块归档/旧版本正文保留：tmp/rag-index-bridge-check.log PASS。追加22使同一IR在新分块策略版本中复用时按真实正式版本权限读取，原parse首个绑定不可改派；未修改20/21。

统一召回已换成source/revision/generation成组过滤，256源分批；集合内按分数去重、跨集合按名次合并，各通路FAQ只投一票。259源合成向量夹具的PG/Qdrant、三类型、授权/撤权、分批与范围检查通过；这些人工单位向量不代表语义质量。追加23修正被授权跨组来源的活动索引收据读取，候选/未活动代仍受限。

重排改用真实pair tokenizer限512，查询96/元信息32，相关正文窗口及可取消串行队列；超时不释放尚在推理的队列。首轮曾因内存不足未运行；本轮真实CPU重排、512窗口、相关段、超时串行、模型缺失降级和取消已通过，证据tmp/rag-ranking-real-resumed.log及tmp/rag-refactor/ranking-result.json。主库已在前序升级至25，当前界面恢复运行；原先资源等待日志仍保留，不作为本轮结果。

## RAG-06 当前证据

新增受权ContextAssembler、按source/revision/parse/node的跨度并集去重、可快照恢复的RunEvidenceBudget与宿主intent/已读覆盖。单批6000/深读4000/新证据24000计量使用UTF-8字节保守估算，标estimated；提供者usage和请求前预算继续独立负责，不宣称精确模型token。

独立合成原件/PG夹具通过：命中第3页主句补齐第4页高压例外/禁止独自操作及定义，区域定位不伪称字级；重复检索新证据计量0、账本恢复、预算不足partial/续读位置、只读数块不标全文、明确获准短文通读、FAQ完整条件/反例、来源scope/跨组拒绝、比较不足/空结果partial。证据tmp/rag-context-check.log和tmp/rag-refactor/context-*/result.json。真实生成Outcome尚未运行。

## 检查与交付约束

各包增加直接对应验收的最少夹具，先冻结口径，阶段汇总时复用前序结果。真实模型/QQ保持未运行，mock不等于实际答案质量。原数据/历史/旧引用无删除或重绑；新解析候选失败不改变正式指针。详细日志/截图/测试库归tmp；可复用源码和合成fixture进正式目录。

## RAG-07/08/10 当前证据

- 临时问答和 Durable 注册同一 retrieve_evidence/read_section/read_document；旧 run/旧客户端保持 legacy。新协议3及授权版本3明确 opt-in，整篇阅读单独记录授权；模型不能自己授予范围。未知目录外模型先阻断，等待适配验收。
- run profile、已绑定版本、跨度去重账本和宿主实际 coverage 随检查点保存；临时检查点只含引用/范围、保留证据号，不写原文；Durable 私有分区和身份不变。历史不重放；资料变化停发/rebase；历史授权有效时可读原版本。
- 长 FAQ 分批时优先完整条件/反例，预算不足 partial；后续批次单独编号、恢复时按规范字段范围重读。章节/全文按真实顺序续读，24000 新证据估算预算和请求usage分别计量。
- v3 resolver 不信客户端页码/坐标，按授权版本+IR+哈希重新定位。句子歧义不选第一处；PDF 原生文字层实际显示黄色高亮，扫描区域另用区域样式，语义支持始终不自称已验证。
- 新 API 在 documents/routes-v3.ts。document_parse_requests 仅作为请求收据/幂等/进度，实际执行复用 document_ingest_jobs、租约和 index_outbox。候选→预览→显式确认→完整索引→三指针 CAS；关闭窗口不取消，取消不会改正式版。仅改分块可复用同一IR。
- 实际后台 worker 另验：默认检索仍为legacy时，显式v3解析请求仍走新解析链路，完成后停在候选预览；不会落回旧摄入器提前替换正式版。已取消任务不重入执行，索引失败重试复用已保存IR。
- UI 三视图、token目标高级设置、父段、质量说明、任务中心、新授权和版本回退已接线。服务端实际PG/向量集成与浏览器合成API夹具分别验收。
- PASS：tmp/rag-research-check.log、tmp/rag-context-reader-check.log、tmp/rag-parse-jobs-check.log、tmp/rag-rollback-check.log、tmp/rag-resume-compat-check.log（71断言）；tmp/rag-refactor/ui/result.json 及截图。生成模型仅mock，向量状态机夹具使用单位向量；真实质量不在这些PASS内。

## RAG-09/11/12 当前证据与未完成项

- 主库已追加20–25，未改1–19校验。主库迁移前 tmp/backups/rag-pre-migration-20261206；升级后 tmp/backups/rag-schema25-20261206。153表、65文件、1 Durable、2向量集合恢复到独立 knowpilot_restore_rag_schema25_20261206 / Qdrant16533，通过；原库未被恢复覆盖。
- 数据保留：恢复迁移前库并投影原列，147旧表的原记录保留；54原数据文件哈希一致；703个真实向量及payload与恢复副本逐项一致。auth_sessions 的过期清理和last_seen变化单列；无业务原记录丢失。tmp/rag-refactor/preservation/result.json。
- 回退重新建立第3版而不覆盖第1/2版；错误generation拒绝。源码新写入收敛到IR；旧字符预览/直接重索引不能覆盖已结构化版本。旧读适配、原件、历史分区、旧引用保留。
- 完整金标执行器 scripts/eval-rag-refactor.ts 已有12文件哈希、40题、原口径Recall/MRR、RRF与重排池名次、上下文/引用/时延及明确失败状态；100页压力夹具已生成，执行器另列，不混分母。
- 前次NOT_RUN及8/10失败记录保留。本轮采用vision-metrics-v1后，12文件真实解析完成，40题均为本地cross_encoder；关键10/10、Recall/MRR/一般上下文均1.0、重复率0，77个唯一原生引用77/77、零伪精确，OFFLINE_PASS。真实生成Outcome/QQ仍未授权，预算0。
- 100页复测PASS：122203ms、峰值约2.66GiB；100页末尾及真实页码保留，11批/23988估算新证据token后partial并保留cursor。未降低4GiB启动线、8GiB进程上限、600秒超时或金标门槛。
- 样本字体/旋转可视框问题已单独修订为rag-gold-v1.1，题目/答案/检索评分不变，旧算法同步重测0.9375/0.9250。原样本、原0.91667/0.92361基线、失败记录全部归档；不以原版缺陷夸大收益。更大OCR候选未改善I/l误识，正式仍为small。
- 完整金标、真实重排和100页压力PASS后，已执行一次enable legacy-lab legacy。只为明确协议3授权的新任务启用rag-v2.1；旧客户端和旧run恢复仍legacy，不批量重解析旧资料。正式产品人工验收与云生成质量仍未结项。
- 切前联合备份tmp/backups/rag-ocr-before-default-20261206已独立恢复验证（153表/65文件/1 Durable/2集合）；切后再次验证153表原记录、54文件、703向量/payload保留。主应用health/ready通过，临时16433/16633已停止。
- shared/server/web typecheck、Web构建已通过；最新主线快照 main-20261206-212242-e8e69813，HEAD不变，无暂存/提交/推送。
