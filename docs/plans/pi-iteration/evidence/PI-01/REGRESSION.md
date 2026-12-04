# PI-01 实施与回归证据

基线：`8d19eee6e3e684160c73c586f1589fe11a7083c6`。验证对象为本分支的测试/文档工作树；24 个冻结生产源码及锁文件 SHA-256 无变化，见 baseline.json。记录时间：2026-12-04 17:16 +0800。

## 改动与结果

- 新增 6 类各 4 例合成材料/候选标注，适配既有 GcCase/scoreCase；未改写既有 GC 用例或评分器。
- 复用真实 retrieve/read_paper，验证合法省略 optional、SDK 拒绝非法枚举/缺参、同页两个资助、来源版本和资料范围；没有模型生成答案。
- 保存 ResearchState 测试快照后关闭库，用新进程只读重开；12 轮历史、引用、候选等级和未解项保持。只证明夹具序列化，不代表 Durable 产品恢复。
- 8 组持久化场景给出崩溃提交边界、动作、预期、AC 与下游 Issue，当前 NOT_IMPLEMENTED。
- #119 注入三次 EBUSY：数据库/词法/向量删除即时生效，其余向量可用，文件重试不重载剩余索引，解除占用后清理成功。
- #120/#121 复用原浏览器回归：空闲 25 秒无额外轮询，面板开/关均如此；跨标签上传在聚焦后发现并恢复轮询；笔记保存重试保留请求、本地冲突文字不丢、取消离开/放弃修改可用。
- #115/#116 继续按原脚本验证：v56 旧库备份/升级、权限、年度影响因子合法 0/缺失、名称/ISSN/简称、多学科与来源；浏览器桌面/360px、亮暗模式和年度选择通过。未关闭原 Issue。

## 实际命令

| 命令 | 结果 / exit | 首轮完成耗时 |
|---|---|---|
| `npm run typecheck` | PASS / 0 | 26.953 s |
| `npm run verify-answer-review -w @knowpilot/server` | PASS / 0 | 0.914 s |
| `npm run verify-resume -w @knowpilot/server` | PASS / 0 | 5.67 s |
| `npm run verify-eval -w @knowpilot/server` | PASS / 0 | 2.176 s |
| `npm run verify-auth -w @knowpilot/server` | PASS / 0 | 5.433 s |
| `npm run verify-knowledge -w @knowpilot/server` | PASS / 0 | 3.51 s |
| `npm run verify-budget -w @knowpilot/server` | PASS / 0 | 2.325 s |
| `npm run verify-context -w @knowpilot/server` | PASS / 0 | 0.538 s |
| `npm run verify-trace -w @knowpilot/server` | PASS / 0 | 3.641 s |
| `npm run build -w @knowpilot/web` | PASS / 0 | 1.932 s |
| `node --import tsx apps/web/tests/verify-review-flows.mjs` | PASS / 0 | 8.975 s |
| `npm run verify-journal -w @knowpilot/server` | PASS / 0 | 0.975 s |
| `node --import tsx apps/web/tests/verify-journal-metrics.mjs --browser` | PASS / 0 | 12.473 s |
| `npm run verify-pi-baseline -w @knowpilot/server -- --require-frozen --report ../../tmp/pi-01/fixture-report.json` | PASS / 0 | 见 fixture-report.json |

原检查汇总：续跑 71 项、权限 298 项、知识确认 62/62、预算/终态 42 项、上下文 36 项、期刊 75 项通过；复核、Trace 和 Eval 按各自脚本退出 0。涉及拒绝/冲突的 403/409 和 EBUSY 日志来自预期负向场景，不作为成功产品操作展示。

## 环境与首次失败

- Linux x64，Node v24.22.3，npm 11.19.1。Pi Core/AI 0.87.1、TypeBox 1.3.27；Durable 未安装。真实科研资料、模型 API 和真实 embedding 未使用。
- npm ci --ignore-scripts 初次完成，但缺 Linux 原生可选组件，8 个运行检查因 esbuild 缺失未开始；类型检查通过。Web 初次因 Rolldown 缺失未构建。均为环境失败，未记业务 PASS。
- 一次 no-save 补装重新解析了部分临时依赖；随后重新 npm ci 恢复锁内树，只覆盖隔离保存的匹配平台二进制。逐包比较 340 个已安装锁内包，版本差异为 0，锁文件未修改。
- 额外 Linux 平台包：@esbuild/linux-x64 0.28.2、@rolldown/binding-linux-x64-gnu 1.2.11、@napi-rs/canvas-linux-x64-gnu 0.1.100、@img/sharp-linux-x64 0.35.5、@img/sharp-libvips-linux-x64 1.3.4、lightningcss-linux-x64-gnu（与父包 optional 声明一致）。这是本次执行环境补充，不是产品新增依赖。
- 初始 /usr/bin/chromium 只有 launcher，本体缺失；Playwright CDN 下载又被网关拒绝。最后使用仓库外临时安装的 @sparticuz/chromium 158.0.0（MIT），实际 Chromium 158.0.8127.0，配合既有 Playwright 1.57.0 执行成功。未给浏览器增加 disable-web-security 等放宽参数。
- 两组浏览器回归均使用 KP_UI_PLAYWRIGHT 指向独立 Playwright，KP_UI_BROWSER 指向隔离浏览器；旧问题脚本的临时库/假模型服务只监听本机。首次失败记录保留在 tmp/pi-01/baseline 和 locked-baseline，不混入成功结果。

## 原 Issue 的证据与状态

| Issue | 本次实际核对 | 保留的待办 |
|---|---|---|
| #119 | 真实删除服务、Linux EBUSY 注入、剩余索引复用 | Windows 真实文件占用未测；不自动关闭 |
| #120 | 真实浏览器时钟/请求计数、跨标签上传/聚焦 | 本机 Windows 浏览器未测；不自动关闭 |
| #121 | 真实浏览器失败重试、修订冲突、离开取消/放弃 | 本机 Windows 浏览器未测；不自动关闭 |
| #115/#116 | 原服务与浏览器脚本通过，旧库迁移及桌面/窄屏亮暗回归 | 本轮不重开需求、不自动关闭 |

## 未验证与发布边界

- 24 个候选语义预期：**人工审查 NOT_RUN，所有标签 proposed**。现有评分器没有实际观测时输出 24 个 INCOMPLETE，每个模型/人工项 NOT_RUN；不能解释为 24 题答案正确。
- 真实模型语义质量、真实 embedding、Windows 实机、生产部署均 NOT_RUN。测试中虚构 usage/费用只是夹具，不代表真实付费。
- Durable 执行/产品恢复、提交幂等、长期记忆、撤权摘要清理、受控压缩等由后续 Issue 实现；8 组场景未被快照测试替代。
- 用户审查前不创建/合并 PR，不关闭 #125，不释放其业务下游。审查入口见 REVIEW.md；通过后按用户指定 PR 审查模板提交证据。

## 浏览器证据

截图仅含合成账号和测试内容，证明旧功能仍可用，本次没有改动产品界面。

![笔记冲突保留本地文字](note-conflict.png)

![上传任务聚焦后同步](upload-resume.png)
