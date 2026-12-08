# RAG 重构本地验收

2026-12-07（本轮开始于12月6日）。代码位于 `E:/Agent/project3/new`，未提交 main。总任务 #167，子任务 #168–#180。实施记录见 [RAG-REFACTOR](../plans/RAG-REFACTOR.md)，产品合同见 [执行 PRD](../product/rag-refactor-execution-prd.md)。

## 当前可验收的界面

本地地址 `http://127.0.0.1:3000`。

1. 知识库 → 打开自己维护的原始文档 → 资料管理 → **文档解析与分块**。选择论文/制度/通用和 OCR 语言，生成候选；候选阶段不替换正式版本。
2. 在 **完整解析正文 / 章节与结构 / 检索分块** 切换。正文来自规范 IR，不由重叠切片拼接；子块可展开所属父段。高级设置可调整 token 目标并复用就绪结构重新分块，无需再次 OCR。
3. 确认建立新版本索引后，在任务中心查看进度。只有完整向量及索引确认后才切换正式解析、版本、索引代；失败或取消保留旧版。关闭窗口继续后台任务，取消须明确点击。
4. 智能问答保持顶部输入：Enter 发送、Shift+Enter 换行，输入法合成期间不发送。耗时位于左侧“云端已授权”下方；运行中突出状态并持续计时，完成后保留检索/总耗时。新授权说明包含必要父段、定义、条件和例外；整文连续读取另有明确勾选。
5. 引用打开右侧阅读器：完整可读正文及唯一原句高亮，PDF 原件显示物理页。扫描区域与文字句子使用不同样式；重复句不自动选第一处，Word/MD 不虚构页码。
6. 版本记录保留旧正文及旧引用。文档维护者可查看历史版本并以该内容建立新的回退版本；Wiki/FAQ 保留原编辑/回滚提案流程。

## 当前启用范围

主库保持迁移25；原数据、原件、历史和向量保留。**本实验室（legacy-lab）明确协议3授权的新会话默认已启用 rag-v2.1**。原标准完整离线金标、真实重排、100页压力均通过后，已先备份并隔离恢复验证，再执行默认切换。旧客户端、旧检查点、旧 Durable 分区继续原profile；合成界面验收工作区仍legacy，没有批量重解析旧资料。

手动维护资料的新版候选、预览和确认入口可使用。PDF/OCR 在内存不足 4 GiB 时仍显示等待；本轮使用仓库合成材料、独立恢复库和隔离Qdrant，没有批量重解析旧资料，也没有关闭其他软件。

本地应用已恢复且health/ready通过，地址为 `http://127.0.0.1:3000`。隔离验收服务16433/16633已停止，数据和恢复结果保留在tmp；主服务18432/16333保持运行。

## 已通过的检查

| 范围 | 实际证据 |
|---|---|
| IR、UTF-16、版本及旧协议 | shared契约夹具（结果见实施记录），`tmp/rag-protocol-typecheck.log` 及 `tmp/rag-final-typecheck.log` |
| 本地解析环境/受控扫描 | 前序 Docling/OCR 探针及真实扫描约14.8秒；`tmp/rag-parser-check.log`、`tmp/rag-parser-cancel-check.log` |
| 分块/结构/不可变存储 | BGE tokenizer、跨页父段、表格行、短禁止句、跨度/旧引用/RLS；`tmp/rag-split-check.log`、`tmp/rag-structure-check.log` |
| 授权与召回 | 259 来源、256 分批、三类型、共享/撤权/跨集合名次；`tmp/rag-ranking-authorization-check.log`。单位向量不代表语义质量 |
| 上下文与读取 | 跨页例外/定义、FAQ 条件/反例、长 FAQ 分批及引用快照恢复、预算和 coverage；`tmp/rag-context-reader-check.log` |
| 两种研究执行器 | 实际临时和 Durable 运行流程，模拟生成模型，三类资料进入上下文，历史不重放、版本变化暂停、旧版历史引用可读；`tmp/rag-research-check.log` |
| 任务与恢复 | 实际 PG/Qdrant、复用作业租约、候选不发布、幂等、取消、复用 IR、制品根重定位；`tmp/rag-parse-jobs-check.log`；旧续跑71条断言 `tmp/rag-resume-compat-check.log` |
| 原子切换与回退 | 三指针 CAS、向量失败保旧、旧块归档、以旧内容建立第3版；`tmp/rag-rollback-check.log`，单位向量仅验证状态机 |
| 真实浏览器 | 合成 API 夹具；预览/父段/完整正文/确认、Enter/Shift+Enter、原生 PDF 高亮、360/1600布局；`tmp/rag-refactor/ui/result.json` 和同目录截图。服务器集成另由上述 PG 检查覆盖 |
| 数据保留 | 切换前备份恢复至独立DB，153张表原记录保留、54原文件哈希一致、703向量及payload逐项一致；`tmp/rag-refactor/preservation/result.json`。本轮无额外异常原记录变化 |
| 联合恢复 | `tmp/backups/rag-ocr-before-default-20261206/manifest.json`；153表、65文件、1 Durable、2向量集合；实际恢复证据 `tmp/restores/rag-ocr-before-default-20261206/restore-result.json` |

## 本轮真实本地评测（2026-12-06至07日）

- 真实重排：通过512-token配对、查询相关正文窗口、CPU串行、超时后不并发、取消和模型缺失降级；259来源授权/分批/撤权另行检查。`tmp/rag-refactor/ranking-result.json`；`tmp/rag-ranking-real-resumed.log`。
- 同一12文档40题，局部检索24题计分：Recall@20 **1.00000**（同版旧算法基线0.93750）、MRR@10 **1.00000**（基线0.92500）、RRF池MRR **0.97222**；40题均实际使用本地Cross-Encoder，暖P95 **1422.21ms**，无并发解析。
- 上下文：一般要素覆盖 **1.00000**，重复率 **0**；关键条件 **10/10**。GC-17/18与其余原有金标均按原评分完成，整体为 **OFFLINE_PASS**。题目、原文件、答案、归一化评分、阈值及基线哈希在本轮保持不变。
- 引用独立按原件金标验证：77个可唯一定位的原生引用 **77/77** 页码/区域正确，伪精确 **0**。跨节点/跨页映射、中文短标题、重复句不选首处的定向回归通过。没有把原文定位成功当成答案语义验证。
- 100页独立压力复跑：**PASS**，实际 **122203ms**，峰值 **2855223296 bytes（约2.66GiB）**；100页末尾标记及页码映射全部保留；分11批读到23988个估算新证据token后停止，保持partial与续读cursor，不冒充全文读完。`tmp/rag-refactor/pressure/result.json`、`tmp/rag-ocr-pressure.log`。
- 前序已修复OCR方向分类器误翻、混合PDF全篇OCR、MD表格结构、跨节点引句及中文短标题。本轮针对I/l字形歧义，增加paper/OCR跨度/明确图像指标语境的上下文校准，仅对已声明IoU百分比指标的误识术语生效；paper-3为2处、paper-4为1处。原生文字、其他词、代码节点、数值、单位和否定条件保持不变。详见PRD的vision-metrics-v1与IR逐处ocrCorrections。
- 原始Docling JSON不改写，并随正式制品持久保存；校准记录明确context_inference。模型输入、检查点恢复和阅读器均带未经人工核对的说明，扫描仍只按区域定位，不宣称字级精确或语义已验证。定向规则/反例与真实PG/Qdrant/原始OCR留存检查通过：`tmp/rag-ocr-calibration-after.log`、`tmp/rag-ocr-audit-check.log`。
- 对比了缩放/裁切/二值化、PP-OCRv4/v5英文、v6 medium与独立Tesseract识别；均仍出现相同I/l误读。正式继续使用锁定的RapidOCR small，没有新增生产OCR依赖。此修复是有边界的术语推断，不是通用OCR任意词纠错，也不宣称识别器本身已辨清字形。
- 计时位置：左侧云端授权下方，运行时高对比状态与实时用时，完成后保留检索/总耗时；1600和360宽度均通过，无横向溢出，Enter/Shift+Enter、原件高亮及历史阅读回归通过。截图 `tmp/rag-refactor/ui/timing-running-desktop.png`、`timing-running-360.png`；`tmp/rag-ocr-ui-check.log`。Shared/Server/Web类型检查、Web构建通过。

原冻结样本有两处制作错误：中文扫描使用无中文字形字体、旋转页内容落在可视框外。原12文件、基线及失败记录完整归档于 `tmp/rag-refactor/attempt-20261206-2315-v1`；只修正这两份合成PDF，题目、答案、检索归一化评分及阈值不变，版本为 `rag-gold-v1.1`，旧算法也在新版本重新测量。引用评测另修复了原先漏掉未匹配样本的分母，安全的unmatched不记为伪精确；摘要评测显式持有合成全文授权。修订记录为 `tmp/rag-refactor/fixture-repair-receipt.json`；原基线0.91667/0.92361只用于归档，不混入新版本的比较。

完整机器报告为 `tmp/rag-refactor/evaluation/result.json`，最终日志 `tmp/rag-ocr-full-evaluation.log`。前轮8/10失败记录保留于 `tmp/rag-refactor/attempt-before-ocr-calibration-20261206`；本轮没有删除失败记录或改变金标。脚本在质量失败时返回非零；启用命令同时检查完整金标、真实重排和100页压力三个结果。

## 人工验收与未运行项

- 真实生成质量6 Case×2、任何真实外部模型和 QQ：**NOT_RUN**，成本授权为0。模拟工具链通过不能替代答案语义质量。
- 产品界面仍待用户验收；所有Issue保持open，未提交或推送main。现有旧资料未批量重解析；需要新版OCR规范化时使用文档解析预览并确认新版本，旧版本与旧引用保留。

本轮切换前联合备份为 `tmp/backups/rag-ocr-before-default-20261206`（153表、65文件、1 Durable、2向量集合），已实际恢复到独立DB与16633。切换后再次验证153表原记录、54文件和703向量/payload保留；没有用旧dump覆盖主库。`tmp/rag-refactor/ocr-repair/profile-admission.json`另验新协议3会话rag-v2、旧客户端legacy、旧任务恢复legacy，无云调用。

## 复测与回退

先保证约6 GiB可用，按需停止本地应用减少并发解析，再启动独立恢复 Qdrant（16433）供隔离评测。所有命令从仓库根执行，先加载 `scripts/dev/use-workspace.ps1`。

```powershell
pwsh -NoProfile -File scripts/dev/restore-sandbox.ps1 -Name restore-service-rag
node --env-file=.env --import tsx scripts/rag-ranking-check.ts
npm run rag:eval
npm run rag:pressure
npm run rag:profile -- status
```

完整离线结果必须为 `OFFLINE_PASS`，且真实重排和100页压力均PASS，才可执行 `npm run rag:profile -- enable <workspaceId> legacy`；影响后续明确协议3授权的新任务，既有任务继续原profile。本轮已满足条件并对legacy-lab执行一次启用。回退默认profile使用 `npm run rag:profile -- disable legacy-lab rag-v2`，正式数据仍保留，不将旧dump覆盖当前库。
