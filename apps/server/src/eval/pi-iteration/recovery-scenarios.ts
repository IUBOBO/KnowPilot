/** Acceptance inputs for downstream runtimes, not an implementation or successful test report. */
export const RECOVERY_SCENARIOS = [
  {
    id: 'PI-R1', ac: ['AC-011'], issues: [128, 132], status: 'NOT_IMPLEMENTED',
    boundary: '12 轮对话与工作状态已保存，退出原标签页并清空浏览器缓存后重新登录',
    actions: ['关闭并重开 Harness/存储', '重新登录 A 并打开 T1', 'B 请求 A 的主题'],
    expected: ['恢复历史/当前对象/缺口，模型调用增量为 0', 'B 不读取私有历史，通用拒绝不暴露存在性'],
  },
  {
    id: 'PI-R2', ac: ['AC-007', 'AC-010', 'AC-015'], issues: [128, 129, 130, 139], status: 'NOT_IMPLEMENTED',
    boundary: '分别在提交前、submission 提交后响应前、生成完成后业务投影前退出进程',
    actions: ['每个边界使用独立库启动子进程', '在持久提交信号后杀死进程并重开', '只恢复展示，再显式继续'],
    expected: ['稳定提交与幂等投影可对账重建', '不隐式重启付费调用；若外部请求重发，额外费用如实记录', '预算不清零，不重放入库/文件副作用'],
  },
  {
    id: 'PI-R3', ac: ['AC-015'], issues: [129], status: 'NOT_IMPLEMENTED',
    boundary: '同请求已持久提交，但客户端未收到响应',
    actions: ['同用户/会话/输入/键并发提交', '关闭重开后同键重发', '改变输入或范围复用同键'],
    expected: ['返回同一 submission，逻辑提交为 1', '不同输入同键明确冲突；主动重做新 attempt'],
  },
  {
    id: 'PI-R4', ac: ['AC-011', 'AC-012'], issues: [132, 133], status: 'NOT_IMPLEMENTED',
    boundary: 'T1 保存 D1，T2 尚无对象；另有其他用户的主题',
    actions: ['关闭重开后在 T1 追问“另一项资助”', '切换 T2 重复相同问题', '打开/提交一个主题时保持另一主题 pending'],
    expected: ['T1 只使用本主题可靠对象', 'T2 要求选择，不借用 T1 或其他用户', '不顺带执行未获继续许可的其他 pending'],
  },
  {
    id: 'PI-R5', ac: ['AC-002', 'AC-013'], issues: [131, 133, 135], status: 'NOT_IMPLEMENTED',
    boundary: '历史工具正文、工作状态和摘要含 D1 的私有事实，随后撤权',
    actions: ['关闭重开后继续、重试和压缩', '检查替代上游实际收到的每个请求'],
    expected: ['正文和派生私有事实均不外发', '记忆及依赖摘要失效，当前可见范围内解释缺口'],
  },
  {
    id: 'PI-R6', ac: ['AC-012', 'AC-013'], issues: [133], status: 'NOT_IMPLEMENTED',
    boundary: 'V1 语料曾无结果，随后语料/范围变化或用户提出新的检索意图',
    actions: ['关闭重开后请求“最新”', '新增可匹配材料或改变权限后再查询'],
    expected: ['重新检索并能发现新增材料', '旧无结果不变成永久跳过策略'],
  },
  {
    id: 'PI-R7', ac: ['AC-014', 'AC-013'], issues: [134, 135], status: 'NOT_IMPLEMENTED',
    boundary: '记忆及其摘要已保存，用户纠正 revision 后停用',
    actions: ['旧 revision 再保存', '重复停用', '关闭重开后继续/重试/摘要'],
    expected: ['冲突保留本地文字，重复停用幂等', '最新修订生效，停用项和派生摘要不注入', '逻辑遗忘不声称物理删除'],
  },
  {
    id: 'PI-R8', ac: ['AC-004', 'AC-016', 'AC-013'], issues: [127, 135], status: 'NOT_IMPLEMENTED',
    boundary: '长会话含两项资助、否定条件、V1 引用、候选事实和未解项',
    actions: ['触发受控压缩并保存', '关闭重开后继续', '撤权或预算不足时再次压缩'],
    expected: ['目标、对象、引用版本、限制和未解项保留', '候选不升为确认事实', '预算不足不发送请求，撤权内容不外发'],
  },
] as const;
