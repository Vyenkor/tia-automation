# Changelog

## [0.7.0] - 2026-12-20

### Added

- **工程对象树**：连接后侧边栏展示完整工程对象类别——程序块（按块组，保留同步状态）、变量表、监控表、强制表、PLC 数据类型（UDT/Struct）、软件单元与安全单元（含其程序块/数据类型/变量表）、工艺对象、报警文本列表、安全程序 (Safety)；项目级展示经典 WinCC 与 WinCC Unified 的 HMI（画面、变量表、报警、脚本、连接）、项目库与全局库（类型/主副本文件夹递归）、从博途读取的设备与子网；变量、表项、画面项在展开节点时按需读取（桥接新增 `listProjectObjects`、`getProjectObjectDetail`、`getIoAddresses`，跨程序集 API 使用反射读取）
- **校验与导入保护**：推送改为「只读预检 → 确定性计划与 planHash → 模态人工批准 → 批准后复核（PLAN_STALE）→ 执行一次 → 读回验证 → 哈希链审计」工作流；预检覆盖 SimaticML 结构、`.s7dcl` 解析与 `.s7res` 配套、DB 重复成员、SCL 头部声明、语义规则与 SCL 规范；读回不一致的块不更新本地清单；结果未知的写入记录到 `.tia-automation/unsettled.json` 且不自动重试，可由「核对未确认写入」按内容哈希回读结算
- **哈希链审计日志**：审批、开始、结束、结算与组件库操作追加到 `.tia-automation/audit/audit.jsonl`（规范 JSON SHA-256 + previousHash 链），命令「查看/校验审计日志」可校验篡改并查看最近记录
- **离线分析**：命令「离线分析」支持块清单、调用者/被调用/调用路径/不可达块/未解析调用、符号引用、信号追踪、影响面、未使用定义、只读未写、只写未读与 SCL 状态机；状态机提取 CASE 状态、转移、行号、Mermaid 文本并标记无出口/无入口/未定义目标
- **语义诊断**：保存块文件时自动写入「问题」面板（`temp-instance`、`multi-assign-coil`、`cross-ob-shared-write`、`case-no-exit`、`case-undefined-target`、`SCL001`–`SCL003`）
- **交付物与分析视图**：DB 标准访问偏移表（支持 Bool 位打包、Struct/UDT/Array/String，导出 CSV + XLSX）、LAD 逻辑布尔表达式、块差异比较（接口 + 逐程序段表达式/文本行）、IO 对账表（XLSX 4 个工作表 + 4 份 CSV + summary.json）、组件库包提取（耦合分析、packageHash 批准、原始导出字节 + 清单 ZIP）
- 新增命令：导入前检查（预检）、推送预览（不写入）、校验工作区块（离线）、离线分析、查看 SCL 状态机、计算 DB 偏移表、查看 LAD 逻辑表达式、比较块差异、导出 IO 对账表、查看/校验审计日志、核对未确认写入、提取组件库包
- 新增设置：`tiaAutomation.requirePushApproval`（推送人工批准，默认开启）、`tiaAutomation.semanticRules`（离线语义规则，默认开启）

### Changed

- 推送失败/冲突时不再只给出汇总信息：预检阻止时在报告面板列出每个阻止项与原因，并同步到问题面板
- Bridge 新增工程对象目录、对象明细与硬件 IO 地址读取接口；`WalkBlockMetadata` 补充块编号、专有技术保护与安全块标记


## [0.6.1] - 2026-12-20

### Added

- 自动将桥接程序 `TiaAutomation.Bridge.exe` 写入 TIA Portal Openness 防火墙白名单（`HKLM\SOFTWARE\Siemens\Automation\Openness\AllowList\TiaAutomation.Bridge.exe`，按路径 + 最后修改时间 + SHA-256 注册）：连接 TIA 前自动检查/尝试写入，避免每次打开 VS Code 都弹出「允许 Openness 访问」确认框
- 新增命令「TIA Automation: 允许 Openness 访问（加入白名单）」与脚本 `npm run openness:whitelist`；当 VS Code 未以管理员权限运行时，命令会请求一次 UAC 提权后写入当前版本桥接程序的条目（重建/升级后哈希与时间戳变化，需要重新注册）

## [0.6.0] - 2026-12-20

### Changed

- 网络组态改为实时同步：Webview 编辑与保存 `network.json` 后自动读取博途当前组态、计算差异并逐项写入、回读校验与 `Project.Save()`，不再需要手动确认「预览变更并应用」；所有网络操作进入串行队列避免连续编辑竞态；保留基线摘要校验（博途侧已变化时拒绝同步并提示先「从博途读取」）；失败项在面板提示原因，下次编辑会自动重试未同步项；工具按钮改为「立即同步到博途」
- 新增子网类型改为下拉选择，按 TIA 子网 TypeIdentifier 提供 Ethernet/PROFINET、PROFIBUS、MPI、PTP（点对点）、AS-i；创建子网时按所选类型写入并回读校验
- 设备卡片新增「操作模式 / IO 角色」选择（无 / IO 控制器 / IO 设备），桥接写入 `NetworkInterface.InterfaceOperatingMode` 并回读；IO 设备卡片直接显示上层 IO 控制器（所属 IO 系统）选择，列出系统名与控制器名称
- 切换操作模式时按安全顺序生成差异：先断开 IO 设备连接/删除原 IO 系统，再设置操作模式；设备卡片的 IO 连接器选择移出折叠区直接显示
- IO 传输区支持编辑名称、类型（`TransferAreaType`）、方向（名称对齐博途：IO设备传输 / IO控制器传输 / 双向传输）、两向传输长度（IO设备→IO控制器、IO控制器→IO设备）与本地/伙伴起始地址；桥接 `setTransferArea` 支持名称、类型与长度并逐项回读；重命名后通过 `originalName` 维持差异匹配

### Fixed

- 修复重命名子网、删除子网、IO 系统「×」删除无效：VS Code Webview 不支持 `window.prompt/confirm/alert`，改为面板内自定义模态对话框（重命名输入、删除确认、错误提示）
- 新增控制器接口重复归属、操作模式切换、子网类型选择、IO 传输区名称/类型/长度编辑与模态对话框单元测试

## [0.5.1] - 2026-12-20

### Fixed

- 新增 IO 系统时只列出尚未分配 IO 系统的控制器接口；对已有 IO 系统的控制器接口拒绝重复添加并提示先删除原 IO 系统或改用其他控制器接口，修复添加后无法导入博途（`该控制器已有 IO 系统`）的问题
- 删除 IO 系统后若仍有其他 IO 系统归属同一控制器接口则恢复其引用；差异计算检测同一控制器接口同时属于多个 IO 系统并提前报错阻止应用
- 应用变更失败时在网络视图提示中直接列出失败操作与原因，便于定位导入博途失败项

### Changed

- 拓扑视图连线改为正交折线并自动绕开设备卡片（A* 路由，与卡片保持 8px 间距），不再穿过或与设备卡片重叠；端口仍固定在设备框底边，连接/断开后位置不变
- 新增控制器接口重复归属、IO 系统拒绝重复添加与拓扑折线避开卡片的单元测试

## [0.5.0] - 2026-12-20

### Changed

- 网络视图只显示以太网/PROFINET 节点，隐藏 MPI/DP 等非以太网接口节点（修复 HMI 等设备多出一张卡片的问题）
- 网络视图设备标题改用博途网络视图名称（有 PLC 软件的设备取 PLC 名称，如 `PLC_1`；其余取设备名，如 `HMI_1`），内部 locator 仍用 Openness 设备名；顺带修复网关属性误读 `UseRouter` 显示 `False` 的问题
- 拓扑视图改为按物理端口连接关系自上而下分层布局（IO 控制器/首台设备为根，同层按博途设备顺序，无连接设备排最后），层级以「从博途读取」为基线写入 `layout.levels`，编辑连线不移动设备与端口
- 拓扑视图端口固定显示在设备框底边，连接线改为直线，单击空闲端口再单击下一个空闲端口连接；双击连接线直接断开拓扑链路（不再单击断开、不弹确认框）
- 新增「IO 传输区」区块（网络视图最下方）：按设备/接口列出传输区名称、类型、方向、本地地址（类型/起始地址/长度）与伙伴地址；可修改方向（本地→伙伴 / 伙伴→本地 / 双向，切换时自动保持原传输长度调整两向长度）以及本地/伙伴起始地址，改动沿用 `network.json` 编辑与「预览变更并应用」流程
- 桥接 `getNetworkConfig` 新增返回设备 `displayName` 与各接口 `transferAreas`；`applyNetworkPlan` 新增 `setTransferArea` 操作（方向、两向长度、本地/伙伴起始地址，逐项回读校验）
- 基线摘要 `tiaDigest` 纳入显示名称与 IO 传输区；升级后旧 `network.json` 需重新执行「从博途读取」
- 新增网络视图过滤/显示名称、拓扑布局与端口固定、IO 传输区编辑/差异/渲染单元测试

## [0.4.0] - 2026-12-19

### Added

- 项目树新增「设备和网络」模块：项目根节点下包含「设备和网络」（网络视图 / 拓扑视图 / 网络组态 network.json）与「PLC 程序块」
- 网络视图：按子网展示接口节点（IP、子网掩码、网关、PROFINET 设备名、IO 控制器）与 IO 系统/IO 连接器，支持节点编辑、子网新增/重命名/删除、IO 系统新增/删除与连接器分配
- 拓扑视图：渲染设备物理端口与端口连线，支持点击两个空闲端口连接链路、点击链路断开、拖拽平移，端口按对端位置自动选择左右侧
- `network/network.json` 双向同步：从博途读取生成组态（含基线摘要 `tiaDigest`），Webview 编辑实时写回文件，编辑并保存 JSON 后面板自动刷新
- 网络组态回写：`预览变更并应用` 先校验基线、显示差异确认对话框，再通过桥接新方法 `getNetworkConfig` / `applyNetworkPlan` 逐项写入 Openness（子网、节点挂接、节点地址属性、IO 系统与 IO 设备连接、端口拓扑链路），回读校验并保存项目；失败项报告且保留工作区组态
- 桥接读取项目设备（含设备组与未分组设备）、DeviceItem 层级、网络接口、节点、IO 系统与端口拓扑，并按属性名启发式解析 IP/掩码/网关/PROFINET 设备名
- 新增命令「打开设备和网络视图」「同步网络组态（博途 → 工作区）」「应用网络组态（工作区 → 博途）」及对应网络组态编辑/差异/渲染单元测试

## [0.3.0] - 2026-12-19

### Changed

- 非 SCL 块的落盘格式对齐 tia-viewer / tia-import 的源格式体系：
  - LAD / FBD / STL → `<块名>.s7dcl` + `<块名>.s7res`（桥接改用 Openness `ExportAsDocuments` 原生导出，推送用 `PlcBlockComposition.ImportFromDocuments` 原生导回，无需本地转回 XML）
  - GlobalDB → `<块名>.db`（`GenerateSource` 的 `DATA_BLOCK` 源文本，推送经外部源导入）；InstanceDB / GRAPH / 其他及回退 → SimaticML `<块名>.xml`
  - SCL 仍为 `<块名>.scl`；清单 `kind` 扩展为 `scl | db | sd | xml`，SD 块的哈希同时覆盖 `.s7dcl` 与 `.s7res`
- 旧版双后缀 `.lad.xml` / `.db.xml` / `.fbd.xml` / `.stl.xml` / `.graph.xml` / `.scl.xml` 在拉取、推送、单块导出时自动迁移为 `.xml` 并更新清单；块格式升级时自动替换未修改的旧格式文件，本地已修改则保护并报告冲突
- 新增 SIMATIC SD 文本解析与本地预览：`.s7dcl` + `.s7res` 的 LAD 网络转换为梯形图模型渲染（支持串联、并联分支、比较块、定时器/计数器、Move/Add 等指令、调用与 MLC 多语言标题/注释），SCL/FBD/STL 网络显示源码；新增 `.db` 源文本解析渲染 DB 接口表
- 桥接 `listBlocks`/`exportBlocks` 返回 `blockType`（如 `GlobalDB` / `InstanceDB`），资源树按 LAD / FBD / STL / SCL / DB / GRAPH 使用不同图标；检测到 Material Icon Theme 时自动补充 `.s7dcl` / `.s7res` / `.scl` / `.db` / `.udt` 文件图标关联（新增设置 `tiaAutomation.autoConfigureFileIcons` 与命令「配置块文件图标」）

## [0.2.1] - 2026-12-19

### Changed

- 非 SCL 块按块语言使用双后缀落盘：LAD → `.lad.xml`、DB → `.db.xml`、FBD → `.fbd.xml`、STL → `.stl.xml`、GRAPH → `.graph.xml`，SCL 生成源码失败回退 `.scl.xml`，未知语言保持 `.xml`；清单新增 `language` 字段（`kind` 继续表示导出格式 `scl | xml`）
- 拉取、推送、单块导出时自动迁移 `blocks/` 下旧的 `<块名>.xml`：按 XML 内容识别语言重命名并更新清单；目标已存在且内容相同则去重，内容不同则保留旧文件并报告冲突；纯浏览/打开不修改文件
- 推送扫描与本地块查找支持双后缀块名解析，手工放入的 `.xml` 仍可推送；桥接对数据块类型（`GlobalDB`/`InstanceDB` 等）统一返回语言 `DB`

## [0.2.0] - 2026-12-19

### Added

- LAD 梯形图查看器升级（借鉴 `asckye/automation-engineering-workbench`）：
  - 布局改为分层网格：先合并 `O` / `Or` / `Wire` / `BranchWire` / `Connector` 等纯布线元件再构图，列取从电源轨出发的最长路径，行按主干优先深度优先分配；并联分支以竖线汇合，仅在 T 形汇合处绘制节点，末端线圈/功能块输出延伸至右母线
  - 新符号：上升沿/下降沿触点（P/N）、比较块（`==` / `<>` / `>` / `>=` / `<` / `<=` 与类型行）、取反块（`NOT`）、取反/边沿线圈；功能框按常见指令补全默认引脚并按行高排版，支持多行操作数换行、实例名与注释
  - 引脚状态：未连接引脚显示 `×`、操作数无法解析显示 `?` 并出图例；无法识别的指令以通用功能框显示并在页尾列出渲染说明；单程序段渲染失败不影响其他程序段
  - 查看流程：工具栏新增适应宽度、重置、折叠/展开全部、跨程序段查找变量/操作数（Enter 切换匹配）；每个程序段可单独折叠；点击元件高亮同名变量引用及直接相连的网络连线；双击调用框打开被调用块（远程已连接时实时导出，本地按清单/`blocks/` 查找）；缩放支持 Ctrl+滚轮围绕指针并保留刷新前的缩放、适应宽度与折叠状态
- 解析器识别标准边沿触点 `PContact` / `NContact` / `Contact_P` / `Contact_N`（不再误报“未识别触点”），支持 `Openbranch` 悬空端与元件注释

## [0.1.0] - 2026-12-19

### Added

- 块查看器「浏览块」：TIA 资源树块右键实时单块导出到内存并只读渲染（不落盘、未拉取可用）；`blocks/` 下 `.xml` / `.scl` / `.db` 支持资源管理器右键与编辑器标题栏离线浏览，保存后自动刷新；断开连接后保留远程预览并提示可能过期
- LAD 梯形图图形预览：电源轨、常开/常闭/取反触点、线圈/置位/复位、并联分支（`O` 框）、调用框/功能框与引脚、网络标题/注释，支持缩放与拖拽平移，未知指令以通用功能框兜底
- DB 块接口表预览（Input/Output/InOut/Static/Temp/Constant 分区、起始值、保持性、注释、嵌套结构）与 SCL 只读高亮源码预览；不支持图形化的类型回退显示只读原文
- 「TIA: 校验块」命令、保存自动校验与推送前校验：检查 XML 结构、UId 重复/悬空引用、缺少操作数、未声明调用引脚、缺少电源轨等，错误写入「问题」面板；推送前拒绝有结构错误的 `.xml`
- SimaticML 格式文档 `docs/simaticml-format.md` 与最小示例 `docs/examples/`；`npm test`（Node 内置 `node:test`）覆盖解析、LAD 布局、DB 接口表与预览文档
- 连接方式改为通过 TIA Openness 附加到正在运行且已打开项目的 TIA Portal（`GetProcesses` / `Attach`），读取已打开项目；不再弹出文件选择框、不再无界面启动打开项目；断开时不关闭用户的博途项目
- 活动栏 `TIA Portal` 容器与「TIA 资源管理器」原生树视图：PLC → 块组 → 块，显示同步状态、按需拉取并打开块，标题栏按钮与右键菜单集成插件功能
- 启动自动激活（`onStartupFinished`）与资源树欢迎/连接/错误状态视图
- 连接后自动读取程序块列表并填充资源树；推送/编译/切换 PLC 后自动刷新
- 桥接协议增量：`listBlocks` 增加 `consistent` 字段，`exportBlocks` 支持按块名+组路径单块导出
- TIA 编程语言基础支持：`.scl`、`.s7dcl`、`.db`、`.s7res` 的原创 TextMate 语法高亮与语言配置（注释、括号/引号自动闭合、REGION 折叠、缩进规则）
- SCL 代码片段 155 条（控制结构/声明/函数块与函数模板、类型转换函数、S7 系统属性），前缀与 Gunders89.vscode-scl 兼容
- SCL/S7DB 语法增强：内置函数、类型转换函数、系统属性、REGION 区域名、声明变量名、运算符与分号、多语言注释 `(/* */)`、字符串 `$'`/`\` 转义、函数返回类型
- SCL 语言新增 `.udt`、`.TcPOU`、`.TcGVL` 文件关联
- 状态栏连接 TIA Portal V21 项目（无界面 Openness 模式）与快捷操作菜单
- C# Openness 桥接进程（`bridge/`），stdio JSON 协议：连接、列出块、导出块、推送块、编译
- 工作区双向同步：SCL 导出为 `.scl`，其余块导出为 `.xml`；哈希与修改时间冲突保护
- 编译诊断显示在 VS Code「问题」面板

## [0.0.1] - 2026-12-19

### Added

- 插件骨架
- 示例命令 `TIA Automation: Hello`（`tia-automation.hello`）
