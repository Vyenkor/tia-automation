# 设计决策记录（DECISIONS）

记录 `tia-automation` 插件初始搭建时经拷问确认的决策，日期 2026-12-19。

## 元信息

| 字段 | 值 |
|------|-----|
| `displayName` | `tiaAutomation` |
| `name`（标识符） | `tia-automation` |
| `publisher` | `WeixiQi` |
| `author` | `Weixi Qi` |
| `description` | `此为测试版插件待补充` |
| 命令/配置前缀 | `tia-automation.*` |
| 版本 | `0.0.1` |
| 许可证 | MIT，Copyright (c) 2026 Weixi Qi |
| 分发方式 | 计划发布到 VS Marketplace |

## 功能与技术选型

- **第一版功能定位**：纯骨架，只注册示例命令，功能后续迭代。
- **语言与构建**：TypeScript + esbuild 打包，`tsc --noEmit` 做类型检查。
- **命令**：`tia-automation.hello`，命令面板标题 `TIA Automation: Hello`，弹出
  `Hello from tiaAutomation!`。
- **激活方式**：`activationEvents: []`（VSCode ≥ 1.74 由 `contributes.commands` 自动激活），
  `engines.vscode: "^1.85.0"`，`main: "./dist/extension.js"`。
- **第一版不加**：设置项 `configuration`、菜单 `menus`、侧边栏 `views`、状态栏。
- **工程结构**：单文件 `src/extension.ts`；全部依赖为 devDependencies：
  `typescript`、`esbuild`、`@types/vscode`、`@types/node`；
  scripts：`typecheck`、`build`、`watch`、`vscode:prepublish`；
  含 `.vscode/launch.json` 与 `tasks.json`（F5 先 build 再启动扩展开发主机）。
- **不包含**单元测试脚手架（Mocha）。
- **附属文件**：`icon.png`（128×128 占位图标）、`README.md`、`CHANGELOG.md`、
  `LICENSE`、`.vscodeignore`；初始化本地 git，`repository` 暂留空。

## 注意事项

- `publisher` 必须与 Azure DevOps 上注册的 Publisher ID 完全一致；
  发布前若 vsce 报错，首先检查此处及大小写（Marketplace 惯例全小写）。
- Marketplace 发布后 Publisher ID 不可更改；已发布版本号不可复用。
- `icon.png`、`README.md`、`CHANGELOG.md`、`.vscodeignore`、`repository` 后续可随时修改。

---

# 博途编程与编译集成（2026-12-19 拷问确认）

参考项目：`asckye/automation-engineering-workbench`（MCP 服务器 + 桌面 Workbench，基于
TIA Portal Openness SDK；本处只借鉴其架构与安全思路，不直接复用其运行时）。

## 定位与形态

- **插件形态**：本仓库继续作为 VS Code 扩展；新增 `bridge/` 存放**自研精简 C# Openness
  桥接进程**（`TiaAutomation.Bridge.csproj`，`net48`，引用
  `D:\TIAV21\Portal V21\PublicAPI\V21\net48\Siemens.Engineering.*.dll`，`Private=False`，
  运行时通过 `AssemblyResolve` 从 TIA 安装目录加载）。
- **构建**：安装 .NET 8 SDK 编译桥接（`net48` 目标，NuGet 引入
  `Microsoft.NETFramework.ReferenceAssemblies`），产物输出到扩展根目录 `bin/`；
  `npm run build` 依次构建桥接与扩展（esbuild）。
- **通信协议**：扩展通过子进程启动桥接，使用**换行分隔 JSON 的 stdio 协议**
  （`{id, method, params}` → `{id, ok, result | error}`）。
- **版本范围**：仅支持 **TIA Portal V21**（架构上预留版本配置，后续再扩）。
- **功能范围**：离线**编程 + 编译**；**不含**下载到 PLC、在线连接、PLCSIM。
- **界面**：界面文字中文；命令前缀沿用 `tia-automation.*`。

## 连接体验

- **状态栏长条**：位于 VS Code 底部状态栏。
  - 未连接时点击：首次弹出文件选择框选 `.ap21`（路径记入 `workspaceState`，之后复用）
    → 用 Openness **无界面模式**（`TiaPortalMode.WithoutUserInterface`）启动并打开项目。
  - 状态：连接中 / 已连接（显示所选 PLC）/ 连接失败（悬停显示原因，点击重试）。
  - 已连接时点击弹快捷菜单：拉取 / 推送 / 同步并编译 / 切换 PLC / 断开。
- **PLC 绑定**：默认绑定项目中的第一个 PLC，可在快捷菜单/命令中切换。
- 若项目正被手工打开的 TIA Portal 占用，无界面打开会失败，状态栏需提示原因。

## 双向同步

- **工作区目录**：`blocks/<TIA 组路径>/<块名>`，按组结构镜像。
- **格式**：
  - SCL 块：导出为可编辑的 `.scl`（`PlcExternalSourceSystemGroup.GenerateSource`）。
  - LAD / FBD / DB / UDT 等：导出为 SimaticML `.xml`（`PlcBlock.Export`，可导入回写，
    不保证手工可编辑）。
- **推送**：
  - 仅处理新增 / 修改的块；**绝不因工作区文件消失而删除 TIA 中的块**。
  - `.scl`：`ExternalSources.CreateFromFile` → `GenerateBlocksFromSource`；
    `.xml`：`PlcBlockComposition.Import(..., ImportOptions.Override)`。
  - 推送成功后 `Project.Save()`。
- **拉取保护**：本地文件存在未推送修改（哈希与清单不一致）时拒绝覆盖并提示。
- **哈希清单**：工作区 `.tia-automation/manifest.json`，记录项目路径、PLC 名、块相对路径、
  类型、哈希。
- **冲突检测**：推送前用 `listBlocks` 获取 TIA 当前块元数据（`ModifiedDate`）与清单记录比对：
  TIA 侧已被改动或块已不存在则拒绝覆盖并提示；新文件若在 TIA 中已存在同名块也拒绝。
  本地修改与否用清单中的文件内容 SHA-256 判断。
- **触发方式**：手动命令（拉取 / 推送 / 同步并编译），不做保存自动推送或定时轮询。

## 编译与诊断

- 每次编译**整个所选 PLC 的软件**（`PlcSoftware.GetService<ICompilable>().Compile()`）。
- 编译消息写入 VS Code「问题」面板（按块名匹配到工作区文件；从消息文本尽力解析行号，
  无法解析时定位到文件开头），同时输出到日志通道；状态栏提示成功/失败及错误/警告数量。
- 编译后保存项目。

## 已知 API 事实（实现约束）

- V21 的 Openness 程序集拆分为 `Siemens.Engineering.Base.dll` 与
  `Siemens.Engineering.Step7.dll`，不在 GAC，需运行时解析加载。
- 源生成 `GenerateSource` 仅支持 SCL/STL 块及 DB/UDT（LAD/FBD 会拒绝），输出文件需为新文件；
  非 SCL 块统一走 XML 导出。
- `CompilerResultMessage` 只有 `Description` / `Path` / `State` / `DateTime` 等字段，无独立行号
  字段，因此行号只能从文本中尽力解析。
- 不一致（`PlcBlock.IsConsistent == false`）的块无法 `Export`（TIA 报 "Inconsistent blocks
  and PLC data types (UDT) cannot be exported"），但 `GenerateSource` 仍可导出 SCL/STL/DB/UDT
  源；因此非 SCL 块拉取失败时提示「先编译」，并可在提示中一键「编译后重新拉取」。
- 注册 `AssemblyResolve` 的方法不得同时直接引用 `Siemens.Engineering` 类型，需拆分为两个
  `[MethodImpl(NoInlining)]` 方法。

---

# TIA 编程语言支持（2026-12-19 拷问确认）

参考插件：`MariuszCzyrnek.tia-viewer`（CMsoft Viewer for TiaPortal）。其实测贡献 4 种语言
（`.scl`/`.s7dcl`/`.db`/`.s7res`）的 TextMate 语法与语言配置，无 snippets；其余主要是
LAD/FBD/GRAPH 图形查看器与在线功能。注意该插件 v2.0.0 起为商业闭源 EULA（仅早期
≤1.1.104 为 MIT），因此**只借鉴语法点，全部原创编写**，不复制其文件内容。

## 范围

- 仅做**语言基础支持**：注册语言 + TextMate 语法高亮 + 语言配置。
- 不做：snippets、LSP/代码补全/悬停、LAD/FBD/GRAPH 图形查看器。
- 本轮**不改桥接导出格式**；非 SCL 块仍导出 `.xml`，语言支持对手工放入或未来导出的文件生效。

## 语言与文件类型

| 语言 ID | 扩展名 | 语法覆盖 |
|---|---|---|
| `tia-automation-scl` | `.scl` | 注释（`//`、`(* *)`）、`{...}` 属性块、字符串、块声明、段/控制/运算符关键字、数据类型、TRUE/FALSE、进制/时间/数值字面量、`#var` 局部变量、`:=`/`=>`；补充 V21 常用声明与类型 |
| `tia-automation-s7dcl` | `.s7dcl` | SCL 全部语法点 + `NETWORK/END_NETWORK/RUNG/END_RUNG/TITLE`、逻辑元件（`Contact/Coil/P_Trig/N_Trig/S_SR...`）、`wire#` 标识符 |
| `tia-automation-s7db` | `.db` | SCL 子集（注释、属性、字符串、块声明、段/类型/常量/数值/局部变量、`:=`） |
| `tia-automation-s7res` | `.s7res` | `MultiLingualTexts:`、`- id:`、语言代码条目（如 `de-DE:`/`en-US:`）、其他键与引号字符串、`#` 注释 |

- 语言 ID 使用独立命名空间 `tia-automation-*`，避免与参考插件 `tia-*` 同时安装时冲突。
- 语法文件与语言配置放仓库根目录 `syntaxes/`，通过 `package.json` 的
  `contributes.languages` / `contributes.grammars` 注册；打包 `.vsix` 时自动包含。

## 语言配置增强

- 注释：`//`、`(* *)`；括号 `{}`、`[]`、`()`；`'`、`"` 自动闭合与包裹。
- 额外：`REGION`/`END_REGION` 折叠标记、`wordPattern`、基础缩进规则（SCL/DCL/DB 按
  `VAR_*/STRUCT/IF...THEN/CASE...OF/FOR...DO` 等增加缩进，`END_*`/`ELSE/ELSIF` 减少缩进；
  s7res 按行尾冒号增加缩进）。

---

# 对齐 Gunders89.vscode-scl 功能（2026-12-19 确认）

参考插件：`Gunders89.vscode-scl`（Siemens SCL，v0.2.1，MIT License）。该插件为纯声明式扩展，
无 JS 代码与命令，仅包含：语言注册（`siemensscl`，扩展名 `.scl`/`.SCL`/`.udt`/`.TcPOU`/
`.TcGVL`/`.db`）、TextMate 语法、语言配置、snippets（控制/声明/模板片段、约 86 个类型转换
片段、55 个 `S7_*` 系统属性片段）。

## 本插件对齐范围

- **代码片段**：新增 `snippets/tia-scl.json`（155 条），注册到 `tia-automation-scl` 与
  `tia-automation-s7db`（对应参考插件的 `.db`）。前缀与参考插件保持兼容，说明文字改为中文；
  修正参考插件中的片段错误（如 `wstring_to_string` 函数体误写为 `wstring_to_lreal`）。
- **语法增强**（`tia-scl` 与 `tia-s7db`）：内置函数（`ABS`、`SEL`、`ROL` 等）、类型转换
  函数（规则化匹配 `x_to_y`）、`S7_*`/`External*`/`LibVersion`/`InstructionName` 属性、
  `REGION`/`END_REGION` 后区域名、声明行变量名、运算符与分号、多语言注释 `(/* */)`、
  单引号字符串 `$'` 与 `\` 转义、`FUNCTION` 返回类型、`CONST`/`END_CONST`、`LABEL`/
  `END_LABEL`、`TON_TIME`/`TOF_TIME`/`TP_TIME`/`S5TIME`/`DTL` 等类型。
- **文件关联**：`tia-automation-scl` 扩展名增加 `.SCL`、`.udt`、`.TcPOU`、`.TcGVL`；
  `.db` 仍归 `tia-automation-s7db`（不合并到 SCL 语言，避免与既有分工冲突）。
  `.TcPOU`/`.TcGVL` 仅做扩展名关联，不解析其 XML 外壳（与参考插件一致）。
- **语言配置**：缩进规则补充 `CONST`、`CASE` 数字分支标签、`END_CONST`/`END_TYPE`/
  `END_LABEL`；scl/s7dcl/s7db 配置保持一致。
- **不做**：不引入参考插件的语言 ID/scope（`siemensscl`/`source.scl`），避免与已安装的
  参考插件冲突；不添加其图标等其他资源。

---

# VS Code UI 与 TIA 资源树（2026-12-19 拷问确认）

## 活动栏与视图

- 在活动栏新增自定义容器：ID `tiaAutomation`，标题 `TIA Portal`，图标为原创 24×24 单色
  SVG（`resources/tia-activity.svg`，随主题着色）。
- 容器内单个原生 TreeView 视图：ID `tiaAutomation.explorer`，名称 `TIA 资源管理器`，启用
  「全部折叠」。不采用 Webview；命令面板命令保留。
- 未连接 / 连接中 / 连接失败时通过 `viewsWelcome` 显示状态说明与按钮（连接 / 重试），状态由
  上下文键 `tiaAutomation.state`（`disconnected`/`connecting`/`connected`/`error`）驱动。

## 启动与连接

- `activationEvents` 使用 `onStartupFinished`：VS Code 启动完成后自动激活，状态栏与活动栏
  图标自动出现；启动时不自动连接博途，无自动连接历史项目。
- 点击底部状态栏：
  - 未连接 / 连接失败时：选择或复用 `.ap21` 项目 → 无界面模式启动博途并打开项目 →
    调用 `listBlocks` 读取程序块元数据 → 填充资源树。
  - 连接中：状态栏显示连接中，资源树欢迎视图显示「正在连接…」。
  - 已连接时：保持原有快捷菜单（拉取 / 推送 / 同步并编译 / 切换 PLC / 断开）。

## 资源树

- 范围：当前所选 PLC 的程序块（OB / FB / FC / DB，即 `listBlocks` 全量）；本轮不包含
  PLC 数据类型（UDT）与外部源。
- 层级：根节点为 PLC 名称 → 按博途 `groupPath` 镜像的文件夹组 → 块叶子；组节点在前、
  块节点在后，各自按名称升序（不区分大小写、自然数字序）。
- 块节点：图标按语言/类型区分（DB 用 `database`，SCL/STL 用 `symbol-method`，其余如
  LAD/FBD 用 `circuit-board`）；描述显示同步状态：`已同步` / `本地已修改` /
  `远程已修改` / `未拉取` / `不可导出`（非 SCL 且 `IsConsistent == false`）；悬停提示显示
  名称、语言、状态、远程修改时间、本地相对路径；`不可导出` 另提示需先编译。
- 点击块节点：本地已有对应文件（优先按清单记录路径）则直接打开，不覆盖本地修改；本地没有
  文件则按需单块导出到 `blocks/`、写入清单并打开；导出失败提示原因并提供「编译后重试」。
- 右键菜单：块节点为「打开 / 拉取此块 / 刷新」；组节点与 PLC 节点为「拉取 / 推送 / 刷新」。
  「拉取此块」遵循与批量拉取相同的本地修改冲突保护。
- 标题栏按钮：未连接时「连接」；已连接时「拉取 / 推送 / 同步并编译 / 切换 PLC / 刷新 / 断开」。

## 刷新策略

- 手动触发，不轮询博途：连接完成、切换 PLC、推送、同步并编译、编译完成后重新调用
  `listBlocks` 刷新资源树；拉取与单块导出后使用缓存元数据 + 新清单刷新本地状态；断开后清空
  资源树并显示欢迎视图；「刷新」按钮手动重读 `listBlocks`。
- 连接失败或桥接进程异常退出时清空资源树并进入错误欢迎视图。

## 桥接协议增量（向后兼容）

- `listBlocks` 返回的每个块新增 `consistent`（`PlcBlock.IsConsistent`）字段。
- `exportBlocks` 支持可选参数 `name` 与 `groupPath`，仅导出指定组下的指定块；不传时保持
  原全量导出行为。

---

# 连接方式修正：附加已打开的博途项目（2026-12-19）

用户澄清：点击连接应通过 TIA Openness 读取**已打开**的博途程序，而不是选择 `.ap21` 文件后
打开。本节取代前文「点击状态栏弹出文件选择框、无界面模式启动并打开项目」的连接方式。

- `connect` 协议方法不再接收 `projectPath`：桥接调用 `TiaPortal.GetProcesses()` 遍历正在
  运行的 TIA Portal 进程，对每个进程 `Attach()`，在其 `Projects` 中选取第一个包含 PLC 的
  已打开项目，并返回 `{ projectPath, plcs, selectedPlc }`（`projectPath` 取自附加项目的
  `Project.Path.FullName`）。
- 错误码：`tia_not_running`（没有运行中的 TIA Portal）、`no_open_project`（运行中的博途
  未打开项目）、`attach_failed`（附加失败，如权限/Openness 未授权）。
- 断开连接时不调用 `Project.Close()`（避免关闭用户正在编辑的项目），仅释放/释放附加的
  `TiaPortal` 实例；下次连接重新 `GetProcesses()`/`Attach()`。
- 扩展不再使用文件选择框与 `workspaceState` 项目路径；连接不要求先打开工作区文件夹
  （资源树以「未拉取」状态展示远程块），拉取/推送/编译等涉及 `blocks/` 的操作仍要求工作区。
- 已在本机正在运行的 TIA Portal V21（含 2 个 PLC 的项目）上验证：`connect` 成功附加并
  返回项目路径与 PLC 列表，`listBlocks` 返回 69 个程序块（含 `consistent` 字段）。

---

# 块查看器与梯形图浏览（2026-12-19 拷问确认）

参考插件：`MariuszCzyrnek.tia-viewer`（CMsoft Viewer for TiaPortal）。该插件免费版覆盖
LAD/FBD、GRAPH、SCL/STL、DB/UDT 接口表与标签表；v2.0.0 起为闭源商业 EULA（仅早期
≤1.1.104 为 MIT），本轮**只借鉴功能与交互，不复制其代码**。本节仅放开「LAD 图形查看」，
前文语言支持章节中「不做 LAD/FBD/GRAPH 图形查看器」的限制就 LAD 浏览而言被本节取代；
整体仍保持离线编程 + 编译范围，不含在线/下载。

## 范围

- 首版仅**查看**三类块：**梯形图（LAD）**、**DB 块**、**SCL 块**。
- FBD / GRAPH / STL / UDT / 标签表首版不做图形化，架构上为 FBD 预留（与 LAD 同属
  SimaticML 元件 + 连线结构）。不支持的块类型若可导出，显示「暂不支持图形预览」+ 只读
  源文本 / XML 原文；导出失败则报错并提供「编译后重试」。
- 查看只读：不做图形拖拽编辑，编写只在文本文件中进行（agent / 用户改源文件）。
- 不全局接管 `.xml` 默认打开方式；本地预览入口只对工作区 `blocks/` 下的 `.xml` /
  `.scl` / `.db` 提供。

## 源格式与 agent 编写

- 梯形图唯一源格式为 TIA 原生 **SimaticML XML**（`PlcBlock.Export` 产物），首版不新造
  简化梯形 DSL；预览直接解析该 XML，agent 编写 / 修改 `.xml`，沿用现有推送
  （`PlcBlockComposition.Import(..., ImportOptions.Override)`）回写博途。DSL 留待后续迭代。
- 仓库 `docs/` 提供梯形图 / DB 的 SimaticML 格式说明与最小可复制示例供 agent 阅读；
  agent 通过读写 `blocks/` 下的文件 + 文档模板 + 校验命令工作。
- 本轮不做 MCP 服务器或 CLI 工具。
- 仓库只提交手工最小样例；真实项目导出的块 XML 可能含项目代码，不提交入库，只在本机
  用真实项目手动验证。

## 入口与数据来源

- **资源树块节点右键「浏览块」**（紧跟在「打开块」之后，`view/item/context` 组 `1_open@2`，
  命令 `tia-automation.browseBlock`）：通过桥接 `exportBlocks`（带 `name` + `groupPath`）
  实时单块导出到内存直接渲染，不写入工作区文件；未拉取的块也能看，内容始终是博途当前
  状态。不一致导致导出失败时提示并提供「编译后重试」。
- **本地文件**：资源管理器右键与编辑器标题栏提供「浏览块」（命令
  `tia-automation.browseBlockFile`），只对 `blocks/` 下的 `.xml` / `.scl` / `.db` 出现，
  纯离线解析本地文件；保存源文件后自动刷新预览。
- 现有左键点击块 =「打开块」行为保持不变。
- **预览面板**：编辑器旁侧（Beside）打开的单一复用面板，同一时刻只显示一个块，再次浏览
  其他块替换内容、标题随块名更新；远程与本地共用。远程预览提供手动刷新按钮。
- **断开连接**：已打开的远程预览保留当前内容并显示「已断开连接，内容可能过期」提示，
  不自动关闭、不自动刷新。
- 统一术语「浏览块」（见 `GLOSSARY.md`），不再使用「预览块 / 查看块」。

## 渲染

- **LAD**：结构等价而非像素级复刻。按 SimaticML 逻辑连接自动布局：电源轨、串联、并联
  分支、常开 / 常闭 / 取反触点、线圈、置位 / 复位、调用框与功能框及命名引脚；显示网络
  标题与注释；支持缩放 / 平移。未特判的指令一律画成带名称与引脚的通用功能框，不报错。
- **DB**：以 TIA 风格接口 / 声明表显示（按 Input / Output / InOut / Static / Temp /
  Constant 分区，列含名称、数据类型、起始值、注释等），从 SimaticML XML 解析；首版 UDT
  类型只显示类型名不展开；解析失败时回退 `.db` 源码或原始 XML。
- **SCL**：在同一个预览面板中只读显示并带 SCL 语法高亮；本地已拉取的 `.scl` 用 VS Code
  编辑器打开时仍由现有语言支持高亮。

## 校验与推送

- 预览与校验共用同一解析器。新增命令「TIA: 校验块」（命令面板 + `blocks/**/*.xml` 编辑器
  标题按钮），把结构 / 连线 / 引脚 / UID 错误写入 VS Code「问题」面板并带文件与行号；
  本地文件保存时自动校验并刷新预览；预览面板内同时显示错误摘要。
- 推送前对 `.xml` 做同样校验：有错的文件标为失败并给出精确原因，继续推送其他合法文件。
- 验收包含 agent 新建的合法 LAD XML 可推送并在博途中正常打开。

## 测试与验收

- 引入 Node 内置 `node:test` 最小自动化测试（不引入 Mocha 等框架）：解析、LAD 元素识别
  与布局、DB 接口表解析做成可测试的纯函数模块并覆盖；Webview 渲染 UI 仍手动在扩展开发
  主机验证。
- 验收标准（6 条）：
  1. 已连接博途且资源树已加载：右键任一 LAD 块 →「浏览块」→ 旁侧面板渲染网络（电源轨、
     常开/常闭/取反触点、线圈、置位/复位、并联分支、调用框/功能框及引脚），工作区不新增
     或修改文件。
  2. 未拉取的 DB 块 →「浏览块」显示 TIA 风格接口表；未拉取的 SCL 块 → 显示只读高亮源码。
  3. 不一致的非 SCL 块 → 预览失败并提示「编译后重试」。
  4. `blocks/` 下的 `.xml` / `.scl` / `.db` 文件可离线浏览块，保存源文件后预览自动刷新。
  5. agent 编写/修改块 XML 后运行「TIA: 校验块」错误进入「问题」面板；推送前校验拒绝
     结构错误的 `.xml` 并报告失败；合法的 agent 新建 LAD XML 可推送并在博途中正常打开。
  6. 断开连接后远程预览保留并提示可能过期；不支持图形化的类型回退只读原文或提示暂不支持。
- 实现完成后同步更新 `README.md`、`CHANGELOG.md`、`docs/DECISIONS.md`，并继续维护
  `GLOSSARY.md`；版本号暂不 bump（保持 `0.0.1`）。
