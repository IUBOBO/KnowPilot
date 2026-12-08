# 本地文档解析 worker

TypeScript 宿主调用一次 Python 子进程，JSONL 传入原件路径与固定配置，规范化为不可变 DocumentIR。没有独立 Python HTTP 服务、数据库连接或云解析。

- Python 3.14.10；Docling 2.156.0；RapidOCR 3.10.0＋ONNX Runtime 1.32.0；torch 2.15.0+cpu。直接依赖及所有传递 wheels 的 SHA256 见 `requirements.lock`，资产修订、大小、哈希和许可证见 `models.lock.json`。
- 默认环境 `E:/tool/venvs/knowpilot-docling-2.156.0`，模型 `E:/tool/models/docling/2.156.0`，缓存 `E:/tool/cache/knowpilot-docling`。TS/前端和业务继续使用原框架。
- 论文开启公式模型；制度/通用采用结构、表格和 OCR。MD 使用 unified/remark AST，TXT 按段处理。原件、规范全文、检索父子单元与展示引用分别保存。
- 单 worker、CPU 2 线程；启动可用内存至少 4 GiB，RSS 软限 8 GiB，墙钟 600 秒。任务目录在项目 `tmp/parser-jobs`；取消控制文件带 requestId，5 秒后仅终止自己登记的子进程。Windows 上不使用长期阻塞 stdin 的监听线程。
- 运行前验证锁定清单及模型哈希；禁用远端模型、插件和网络下载。worker 只接收白名单环境变量，私有资料不写公开 trace。
- Docling/OCR/公式识别成功不等于事实或公式语义正确。异常页、OCR 页、质量提示与定位精度会保留，非 ready 候选不能激活。

安装/补齐共享资产使用 `scripts/dev/lock-parser-dependencies.mjs`、`provision-parser-models.py`；正常解析不会自动安装或联网。完整金标及100页压力结果见 `docs/development/rag-acceptance.md`，模拟回答不作为真实生成质量验收。

TS规范化的 `vision-metrics-v1` 仅在paper、OCR跨度和明确图像指标上下文中校准I/l歧义，原始OCR JSON不变。IR保留逐处原读法/校准值/范围与context_inference，预览、模型、检查点、阅读器均提示推断边界。没有词表替换数值/否定条件，没有静默启用大模型；更换OCR候选的比较资产仅留在E:/tool，正式仍用锁定small。检查：`node --import tsx apps/server/src/documents/structure/ocr-calibration-check.ts`；实际PG/向量/原始OCR留存：`node --env-file=.env --import tsx scripts/rag-ocr-audit-check.ts`。
