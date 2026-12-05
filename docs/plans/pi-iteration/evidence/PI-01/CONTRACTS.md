# PI-01 工具与状态基线契约

代码依据为 baseline.json 指定的固定 SHA。以下是现有接口含义及后续验收要求，未声明新的 HTTP API 或生产 ResearchState 实现。

| 动作 | 实际入口/输入 | 成功时可检查的输出 | 拒绝/失败边界 |
|---|---|---|---|
| 检索 | `createRetrieveTool` / retrieve；query 必填，mode/material/limit 等可选；范围由服务端依赖注入 | EvidencePool 的可靠 documentId/chunkId/sourceVersion、题名、页码、证据号和窗口 | SDK 参数校验拒绝非法枚举/缺参；范围重验；空结果、降级、预算耗尽分别记录。不能用直接调 execute 冒充完整 SDK 调度校验 |
| 回读 | `createReadPaperTool` / read_paper；evidence_id 必须已在本次池中；section/full；section 需 query，full 可用 from | 本文档实际解析文本、来源版本、页码、是否还有未读/截断信息 | 非文档锚点、超选定范围、版本变化或无更多文本拒绝；不能读取另一文档兜底 |
| 复核提交 | 现有 answer-review 的 submit_review；statement 属于原回答；三类 verdict；引用属于本次目录 | 有效逐条主张、理由、原文摘录；原回答保留 | 非法引用/不匹配摘录剔除，零有效条目失败。匹配摘录不代表语义支持整条主张 |
| 正式知识确认 | 现有 knowledge 草稿确认与 admit | 授权、修订、可定位证据及生命周期检查通过后人工入库 | 私有笔记和未确认草稿不进入公共索引；来源变化/冲突不得靠模型自动确认 |

## 三种证据需要分开记录

1. **文字匹配**：`quoteMatchesEvidence` 仅确定摘录存在且符合最小长度，不判对象/范围/语义。
2. **来源有效性**：当前归属、授权、文档/块关系与版本；即使文字仍出现，旧来源也可能失效。
3. **语义支持**：主体、关系、数量、单位、限制、否定与完整主张是否一致。24 例中的预期由作者提出，尚待人工审查；没有调用真实模型。

合成 D1 同页列两个资助编号。`PI-O3` 的摘录存在，但“仅受第一项资助”与完整同页第二项资助冲突。`PI-N1` 的完整记录明确为零，`PI-N2` 的金额缺失不可当零。`PI-W4` 页码可靠但摘录不匹配，应打开原页并提示未匹配，不能显示自动核对通过。

## 状态快照夹具

`state-fixture.ts` 定义测试形状：目标、documentScope、约束、可靠对象、claims 候选状态与语义判定、来源/版本、查询经历、未解项、nextActions、budgetLedgerRef、12 轮历史。

`check.ts` 把它写入 mkdtemp 创建的独立 SQLite 快照表，关闭连接，再用 `state-worker.ts` 新进程只读重开。该表不加入业务迁移，不被生产代码引用，不启动 Harness。其 owner/thread 条件只验证夹具定位，**不证明产品鉴权、会话恢复、请求幂等、执行恢复或预算持久化已完成**。

8 组真正的恢复场景见 `recovery-scenarios.ts`，各有提交边界、动作、预期及负责 Issue，当前统一 NOT_IMPLEMENTED。后续必须实际关闭/重开 Harness 并故障注入，不能用本快照测试代替。

## 运行与复现

仓库根目录：

```bash
npm ci --ignore-scripts
npm run verify-pi-baseline -w @knowpilot/server -- --require-frozen --report ../../tmp/pi-01/fixture-report.json
```

报告路径相对 server 工作目录；`--require-frozen` 仅用于 PI-01，保证 24 个原生产/锁文件与初始 SHA 一致。未来 SDK/业务节点允许受控差异，默认命令报告 changedFrozenPaths，不把初始哈希当永久版本锁定。

当前 Windows 生成的锁文件在本 Linux 环境未安装平台可选二进制。补齐平台组件后应重新 npm ci 恢复原依赖树，再仅覆盖匹配版本的平台包；验证已安装的所有锁内包版本与 package-lock 一致。不得以 npm install --no-save 的重新解析结果作为原基线。

fixture 用 keyword/无模型时词法回退，关闭 reranker、rewrite、OCR，所有路径位于临时目录，测试结束清理；额外 global fetch 拦截器拒绝意外请求。真实模型质量、真实 embedding 和 Windows 文件占用分别保留 NOT_RUN。
