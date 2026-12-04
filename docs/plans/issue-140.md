# Issue #140 — 问答与证据阅读布局

- 授权：用户已确认草案，要求实现并启动本地网页实测。
- Issue：https://github.com/IUBOBO/KnowPilot/issues/140；关联 #2、#4、#49。
- 基线：819b9e58bf88365be30763d7565fd7b1ef292675；分支 codex/fix-reader-layout-140。

## 方案与文件边界

局部解除问答正文/列表的 68ch 限制，不改其他长文页面的阅读行宽。按容器实际可用宽度决定侧栏或抽屉，阅读器关闭时恢复单列。全屏使用 Modal 的显式局部样式类：宽 min(92vw,1280px)、高 92dvh；窄屏使用满视口抽屉。样式不依赖 PDF 控件或成功状态，普通文字保持居中可读行宽。继续使用既有焦点管理、引用、PDF 页码/缩放状态与资源回收。

涉及问答局部 CSS、共享阅读器及其窄屏选择、Modal 可选样式类、PDF 局部 CSS 和合成浏览器夹具。无 API、数据库或模型改动；不增加依赖。

## 验证与恢复

先用合成 PDF 与真实浏览器记录原代码的窄正文/失败全屏回归，再检查 1366/1920 与 360/768、加载/成功/失败/权限、打开/关闭/全屏/返回、PDF 页码缩放、键盘焦点、溢出与零模型调用。保存同输入同视口截图。运行类型/构建及既有阅读器、问答回归。回滚仅需还原本分支展示文件；用户数据无变更。

## 进度

- [x] 核对样式与组件，确认失败状态 460px、成功状态 1200px 的宽度分歧。
- [x] 新浏览器回归先失败后修复：原代码可用宽度 1276px 而正文约 585px，修复后填满可用内容宽度。
- [x] 类型/构建与既有回归、截图通过；本地部署随两项集成进行。
- [ ] 用户网页实测；Issue 保持开放。

## 实测记录

Windows / Node 22.23.2 / Edge，真实浏览器、合成 PDF 和隔离 SQLite；无外部模型调用。

| 命令 | 结果 |
| --- | --- |
| node --import tsx apps/web/tests/verify-reader-layout.mjs | PASS：1366/1920 宽度，加载/成功/失败/权限，全屏/返回、页码与缩放，360/768，焦点和回答保留、零模型调用 |
| npm run typecheck | PASS：三个工作区 |
| npm run build -w @knowpilot/web | PASS |
| node --import tsx apps/web/tests/verify-evidence-reader.mjs | PASS：授权、历史、定位、竞态、键盘与窄屏 |
| node --import tsx apps/web/tests/verify-pdf-preview.mjs | PASS：生产构建、Hono/SQLite、200/401/404、26 个 PDF worker 启动与释放、双栏/扫描件/图层/中文及页码高亮 |
| node --import tsx apps/web/tests/verify-ask-shell.mjs | PASS：响应式、Markdown/MathML、流式、错误/取消、原文、复核/反馈/历史/续跑及焦点 |

旧问答测试的复核请求断言仍使用 Pi 升级前格式，漏掉 clientRequestId；本次仅同步断言并校验 UUID，保留原业务字段的精确比较。没有因此改动业务请求。

截图存本机输出目录，同回答同视口有修复前后对照；已人工查看桌面全屏。用户真实库网页实测仍待进行，不自动关闭 Issue。
