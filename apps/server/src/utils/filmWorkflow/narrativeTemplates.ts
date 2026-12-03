// 306 叙事模式库。视觉语言与叙事模式可以独立组合。
export const narrativeTemplates = [
  { id: "mythCorrection", domain: "science", name: "反常识纠错", suitable: "有明确且可检验的常见误解",
    beats: ["复述常见认知", "给出反例", "解释真实机制", "重述更新后的认知"], adjustable: "可增加反例或略去重复举例", unsuitable: "没有可证伪的误解" },
  { id: "mechanismBreakdown", domain: "science", name: "原理拆解", suitable: "现象背后的机制可以逐层解释",
    beats: ["呈现现象", "拆解机制", "用类比连接陌生概念", "用观察或实验验证"], adjustable: "按受众调整机制层数及类比", unsuitable: "机制尚无可靠解释" },
  { id: "scaleComparison", domain: "science", name: "尺度对比", suitable: "关键差异可以用一致单位和熟悉基准呈现",
    beats: ["建立熟悉基准", "递进放大或缩小", "交代关键差异与口径", "回到原问题"], adjustable: "可调整基准和对照级数", unsuitable: "对比条件不一致或数据不足" },
  { id: "processDemo", domain: "science", name: "过程演示", suitable: "过程有明确输入、阶段和可观察的变化",
    beats: ["交代起点", "逐步演示变化", "指出关键转折", "展示结果"], adjustable: "可合并重复步骤或拆开关键步骤", unsuitable: "重点是并行关系且没有明确推进顺序" },
  { id: "chronology", domain: "history", name: "时间顺序", suitable: "事件序列和先后关系有可靠依据",
    beats: ["交代起因", "按时间追踪经过", "说明结果", "交代影响"], adjustable: "可压缩背景并按史料密度选择节点", unsuitable: "关键事件的先后关系无法核实" },
  { id: "turningPoint", domain: "history", name: "关键转折", suitable: "存在可用证据支持的转折点",
    beats: ["建立原有局面", "定位转折事件", "说明由此出现的分岔", "交代新局面"], adjustable: "可比较多个分岔或集中讲最重要的一条", unsuitable: "长期渐变中无法定位可信转折" },
  { id: "multiplePerspectives", domain: "history", name: "多视角对照", suitable: "至少两方的视角均有材料支撑",
    beats: ["交代甲方目标及限制", "交代乙方目标及限制", "在共同事件中对照"], adjustable: "可交换视角顺序或增加有证据的第三方", unsuitable: "关键视角缺乏史料，或对照会制造虚假对等" },
  { id: "causalChain", domain: "history", name: "因果推演", suitable: "可分辨初始条件、传导机制和有依据的后果",
    beats: ["交代初始条件", "沿有证据的因果链逐步推演", "交代结论与不确定处"], adjustable: "可拆分复杂因果或并列替代解释", unsuitable: "只有时间先后，没有因果证据" },
] as const;
