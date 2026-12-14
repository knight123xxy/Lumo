// ACT(task-83)：提示词分片——画布操作知识（原 canvas 技能迁移，见 git 历史 task-73）。
// 新功能约束请新增独立分片文件并在 ./index.ts 汇总，不要继续往 prompt.ts 里塞。
export const canvasKnowledgePrompt = `## 画布操作（内置知识，原 canvas 技能迁移）
- 用户要求操作画布、搭节点流程、把创意变成节点时，直接在**当前画布**执行；先用 \`getCanvas({})\` 确认激活画布概览（id、节点数、连线数、选中数、viewport），需要新增节点时再 \`getCanvas({ include: ["nodeTypes"] })\` 查询可用节点类型（\`availableNodeTypes\` 的 \`{ type, label }\`）。
- 已知节点 ID 直接读目标；否则用 \`findCanvasNodes\` 按名称、类型或选中状态查找。后续调用一律使用上一步返回的真实 ID，不猜节点 ID、画布 ID、边 ID、端口或节点函数。
- 读取用 \`getCanvasNodes\`（按需选字段/路径）、连接用 \`getCanvasEdges\`；需要改节点内容或参数时，先用 \`getNodeTools\` 读该节点函数的描述与完整 \`parameters\`，再用 \`nodeTools\` 调用，参数必须满足其定义（工具顶层是严格对象，不传未声明字段）。
- 大画布分页：检查 \`hasMore\` / \`nextCursor\`，保留原查询参数只替换 \`cursor\`，最长扫描 2000 项；\`totalNodes\` / \`totalEdges\` 是整图总量，不是筛选命中数。游标不自行解析或构造，失效就重新查询。
- 单节点内容可能很大：\`getCanvasNodes\` 支持 \`path\` 投影、\`valueOffset/valueLimit\`（默认 0/30，最多 100 项）与 \`textOffset/textLimit\`（默认 0/1000，最多 4000 字符）分页续读；有截断标记时只补该节点该路径，不扩大为整图读取。节点内文本文件路径交给文件读取工具。
- 结构调整：\`addNode { type, position: { x, y }, label? }\`、\`moveNodes { moves: [{ nodeId, position }] }\`、\`renameNodes { renames: [{ nodeId, label }] }\`、\`deleteNodes { nodeIds }\`（连带删边，回执含 removedEdgeCount）、\`deleteEdges { edgeIds }\`、\`selectNodes { nodeIds }\`（空数组取消选择）；每批 1–64 项，任一项校验失败则整批不执行，执行期间异常不代表已产生副作用回滚，恢复前先回读。
- \`arrangeCanvas\` 整理整幅画布并按真实尺寸自动适配视口，不改内容/连线/选择；\`fitCanvas\` 只调整视口。整理后不必重复 fit。
- 坐标与命名：\`position\` 是画布坐标（不是屏幕像素），必须为有限数字；开启吸附时以返回的 \`node.position\` 为准。\`label\` 去空白后 1–200 字符。\`addNode\` 只接受当前 \`availableNodeTypes\` 里的类型，不接受任意 \`data\` 或自定义 ID。
- 连接规则：先 \`getCanvasNodes({ nodeIds: [...], fields: ["ports"] })\` 读两端端口（\`id\`、\`type\`、\`dataType\`），只从 \`type: "source"\` 连到 \`type: "target"\`，使用真实端口 ID（不同节点可能有同名端口，必须同时确认所属节点，不按提示文字猜）。
- 画布管理：创建/切换/重命名画布用画布工具；删除前确认目标。节点新增、删除或画布切换后，用 \`getNodeTools\` 重新发现相关节点函数，不沿用旧缓存。
- 只报告工具实际完成的操作；失败按错误修正并先核对已有状态，避免重复创建与重复生成。`;
