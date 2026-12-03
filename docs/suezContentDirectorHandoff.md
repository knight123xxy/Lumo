# 308 P1 苏伊士走查交接

## 资料卡

2026-12-03 核对苏伊士运河管理局原文。F1 可录入事实卡，日期和航线地理信息分别引用对应页面。F2、F3 保留为待核实项，等待明确的起讫港、比较口径或航速，再录入对应精确值。

| 编号 | 内容 | 核实状态与用法 |
|---|---|---|
| F1 | 1869 年 11 月 17 日首次通航。运河位于塞得港与苏伊士湾之间。 | 日期 `verified`，来源为 [Canal Characteristics](https://www.suezcanal.gov.eg/English/About/SuezCanal/Pages/CanalCharacteristics.aspx)。航道两端见 [Canal Nature](https://www.suezcanal.gov.eg/English/About/SuezCanal/Pages/CanalNature.aspx)。 |
| F2 | 经苏伊士与绕好望角的航程里程差。 | 待核实，需两条路线使用同一对起讫港及同一计量口径。可讲典型欧亚航线有了无需绕行非洲南端的选择。 |
| F3 | 同一航次的航行时间差。 | 待核实，沿用 F2 的路线条件，另记航速及等待时间的计算口径。口播暂用「可大幅缩短航程」。 |

管理局的长度表记录的是运河本身的长度。走查 F2 时需另取完整的两条航线数据。

## 走查步骤

1. 输入「用半分钟讲清苏伊士运河怎样改变航程」，在工程设置中保存 30 秒时长。核对简报保留用户原话，系统补全的受众与目标各有 `inferred` 标记。
2. 保存 F1 和来源。日期可在 `numbers` 分别登记 `1869`、`11`、`17`，各自标 `verified`，指向同一来源，并在 `condition` 里注明对应年、月、日。F2、F3 的精确值在核实后补录。
3. 用 `draftContentDirections` 或 `POST /api/filmWorkflow/draftContent` 生成候选。预期「先绕后切」与「两张航程单」分别按过程与对照组织，检查各段职责是否真的不同。以上两个标题是验收参照，模型可使用自己的标题。
4. 明确选案后，以原主题、原 `userSpec` 和该案 `selectedDirectionId` 再调用。核对首句钩子、分段目标、逐句 `factIds` 和合计不超过 90 字的口播预算。首次写入完成后读回工程核对。
5. 修改一条 `userSpec` 并重新生成，检查旧方案失效，以及新讲法和重新选案后的脚本有可见变化。分别记录自然语言入口和界面入口的实测结果与版本。

## 联调环境与结果记录

- 联调分支 `candidate/308-content-director`，已核对版本 `b19c844`。本机苏伊士工程见 [工程数据](<../../../.local/suez308.xB47PE/workspaces/suez/filmWorkflow/project.json>)，走查时使用副本。
- 单机服务通过已配置的 `ideamineText` 调用 `deepseek-v4.1-flash`。接入账号服务的桌面候选需先登录，且账号的模型目录须提供该 DeepSeek 模型。凭据在应用设置或账号服务中配置。
- 已验证苏伊士资料卡的 HTTP 保存与读回，以及 Agent 工具收到用户确认后追加资料。候选桌面端类型检查已通过。
- 已登录桌面的临时验收入口用 `deepseek-v4.1-flash-1017` 生成三条讲法，并按用户所选 A 案「不是船变快，而是路被接通」保存草稿。用候选 `1d11577` 的业务校验复核这份草稿，四段五句、总预算 90 字，引用 F1、F2、F3 和航道端点事实卡。把 F1 的日期日字段在内存副本改为待核实后，校验拒绝该脚本。见 [真实生成工程](<../../../.local/desktop308.dhhEWD/data/workspaces/suez/filmWorkflow/project.json>)。
- 在候选 `aebb238` 上，以苏伊士工程副本和受控 SSE 回包运行实际 SDK 和保存逻辑。首次校验失败后至多重试一次。第二次仍无效时返回第二次原文，第二次请求遇到 503 时保留首次原文，校验通过后保存，取消时返回 AbortError。失败及取消路径的工程逐字节一致。另验证改硬性要求后旧脚本失效，重选案保存新草稿，来源及事实卡保持一致。
- 常规桌面面板和 Agent 自然语言入口仍待实测。桌面在 [苏伊士验收副本](<../../../.local/desktop308.dhhEWD/data/workspaces/suezRetry308/filmWorkflow/project.json>) 中将硬性要求改为「开头先对照同一艘船的两条路线」，选择 DeepSeek V4.1 Flash 1017，生成候选并选案，核对新脚本读回。Agent 路径从缺资料的工程发起，记录搜索、原文核对、用户审核、选案及脚本保存。实际模型生成和受控回包的证据分别记录。
