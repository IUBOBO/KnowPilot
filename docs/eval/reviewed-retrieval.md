# 人工审核 RAG 检索评测：基线和候选怎么比

评测报告分别记录资料快照、实际计分的已审核题集指纹、检索配置和相关源码指纹。资料和题集必须一致才生成前后对比；检索配置或代码可以是有意改变的实验变量。题集指纹覆盖题号、题目原文和每条参考证据的文档 ID、内容版本、页码及原文。重排题目或参考证据不影响指纹，未参与评分的草稿不计入。

在仓库根目录运行（将路径替换为你的本地评测文件，不要提交私有题目或报告）：

```sh
npm run eval-reviewed-retrieval -w @knowpilot/server -- --cases /path/to/reviewed.json --report /path/to/baseline.json
npm run eval-reviewed-retrieval -w @knowpilot/server -- --cases /path/to/reviewed.json --report /path/to/candidate.json --baseline /path/to/baseline.json
npm run verify-reviewed-dataset -w @knowpilot/server
```

- 没有题集指纹的旧报告仍可阅读，但不能作为自动对比基线。用原已审核题集、资料快照和基线检索实现重新生成；不能补写一个当前题集指纹让旧报告通过。如果原始条件无法恢复，将结果作为新的基线。
- 更换题集后，分别查看两份报告，不能用两份汇总指标的差值宣称检索器改善；要比较请固定同一批题重新跑基线与候选。
- MRR@8 衡量已审核参考片段的位置，不等于答案正确率或真实模型的业务效果。

设计参考：[Langfuse 的实验对比说明](https://langfuse.com/docs/evaluation/experiments/compare-experiments)。本实现仅复用固定题集版本的思路，没有引入外部服务或依赖。
