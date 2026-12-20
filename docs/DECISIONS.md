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

---

# 梯形图查看器优化（2026-12-19 借鉴 automation-engineering-workbench）

参考 `asckye/automation-engineering-workbench` 的 `PlcLadderDrawing` / `LadLayoutEngine` /
`PlcProgramRenderer` 渲染思路，只借鉴方法与规则，全部 TypeScript 原创实现：

- **解析 → 逻辑图**：解析器补充识别标准边沿触点与 `Openbranch`；布局前把 `O` / `Or` / `Wire` /
  `BranchWire` / 仅含 `in*`/`out*` 引脚的 `Connector` 等纯布线元件两端接线合并，使其不显示为
  方框，而是真正的并联分支与汇合点。
- **分层网格布局**：以电源轨为起点建图；列号取从起点出发的最长前驱路径（分支汇合点对齐到最晚
  输入右侧一列）；行号用主干优先 DFS（每个分叉第一个后继继承当前行，其余分支逐行下移，汇合点
  保持首次到达的行）。同一格出现多个元件时后者另起一行。
- **几何与布线**：按文字宽度/换行和引脚行高测量元件尺寸；同一行共用基线；列间空隙按各网络的
  竖直分支线做车道分配，空隙不足时整体右移后续列；导线由水平段 + 竖直总线组成，T 形汇合画
  节点；末端线圈与功能块能流输出（`ENO`/`Q`/`QU`/`QD`）连到右母线；未连接引脚标 `×`，未解析
  操作数标 `?`，单端 `OpenCon`/`Openbranch` 能流引脚画悬空短线与圆点。
- **展示与交互（VS Code Webview）**：输出保持 SVG 图元并带 `data-uid` / `data-operand` /
  `data-nets` / `data-net` / `data-call` 标识；工具栏提供缩放、适应宽度、重置、折叠/展开全部、
  跨程序段查找；程序段可单独折叠；点击元件高亮同名引用与相连连线，双击调用框请求扩展打开被
  调用块；使用 `acquireVsCodeApi().setState` 在保存自动刷新后保留缩放、适应宽度与折叠状态。
- **不做**：不引入 WPF/桌面端、不做在线监控能流、不做图形编辑，也不复制参考仓库代码。

---

# 块语言分类与工作区文件命名（2026-12-19 拷问确认）

博途导出的块只有 SCL 走源码生成得到 `.scl`，其余都是 `.xml`；为了在磁盘上区分梯形图与数据块等类型：

- **划分维度**：按**块语言**（LAD / DB / FBD / STL / GRAPH / SCL）划分；块种类（OB/FB/FC/DB）继续仅在资源树/元数据展示，不进入文件名。
- **文件后缀**：非 SCL 统一使用双后缀并保留 `.xml` 结尾：LAD → `<块名>.lad.xml`、DB → `<块名>.db.xml`、FBD → `.fbd.xml`、STL → `.stl.xml`、GRAPH → `.graph.xml`；SCL 生成源码失败回退导出 XML 时用 `<块名>.scl.xml`；未知/空语言维持 `<块名>.xml`。
- **清单**：`manifest.json` 的条目保留 `kind` 表示导出格式（`scl | xml`），新增 `language` 记录块语言（旧清单缺省时通过 XML 内容或远程元数据补全）；桥接对 `GlobalDB`/`InstanceDB` 等数据块类型统一返回语言 `DB`。
- **旧文件迁移**：在拉取、推送（扫描候选前）、单块导出时自动把 `blocks/` 下旧的 `<块名>.xml` 按 XML 内容识别语言后重命名为相应双后缀并更新清单；目标文件已存在时内容哈希相同则删除旧重复文件并更新清单，内容不同则保留旧文件、不改名并报告冲突；纯浏览/打开不修改工作区文件。
- **兼容**：手工放入 `blocks/` 的 `.xml` 与双后缀 `.xml` 均可被扫描、校验、推送，块名通过剥离已知语言后缀解析；浏览/校验/推送始终以 XML 内容（`ProgrammingLanguage` / `SW.Blocks.*`）为准，后缀不一致不阻断。
- **不做**：不把 `.xml` 改成会与现有 `.db`（S7DB 语言）冲突的单后缀，也不做目录分层分组。

---

# 块源格式对齐 tia-viewer / tia-import（2026-12-19 拷问确认，取代上节双后缀方案）

博途读取出的块只有 SCL 走源码生成，其余均为 XML；为与 `MariuszCzyrnek.tia-viewer` 及其配套
`tia-import` 的源格式体系一致，改用 Openness 原生源格式而非本地 XML 双向转换：

- **落盘格式**：SCL → `.scl`（`GenerateSource`）；LAD/FBD/STL → `.s7dcl` + `.s7res`（V20+
  `PlcBlock.ExportAsDocuments` 原生导出 SD 文档）；GlobalDB → `.db`（`GenerateSource` 的
  `DATA_BLOCK` 源文本）；InstanceDB / GRAPH / 其他及导出失败回退 → SimaticML `.xml`。
- **上传方式**：`.s7dcl`+`.s7res` 通过 `PlcBlockComposition.ImportFromDocuments`（`Override`）
  原生导回；`.db`/`.scl` 走外部源 `GenerateBlocksFromSource`；`.xml` 走 `Blocks.Import`。
  不做本地 XML↔SD 双向转换器，避免重写西门子格式语义。
- **清单**：`kind` 扩展为 `scl | db | sd | xml`，`language` 记录块语言；SD 块的 `hash` 同时
  覆盖 `.s7dcl` 与 `.s7res`（主文件 + `\0` + 资源文件），推送与状态检测以此判断本地修改。
- **旧文件迁移**：拉取/推送/单块导出时把上一版创建的双后缀 XML（`.lad.xml`/`.db.xml` 等）
  重命名为 `.xml`（同内容去重、不同内容报冲突）；块格式升级（例如旧 `.xml` → `.s7dcl`）时，
  若旧格式文件未修改则自动删除并写入新格式，本地已修改则保护旧文件并报告冲突。
- **本地预览**：新增 `.s7dcl`+`.s7res` 解析（LAD 网络转成与 SimaticML 相同的 `LadNetwork`
  模型后复用原布局/SVG 渲染；比较块、定时器/计数器、Move/Add、调用、MLC 多语言资源；SCL/
  FBD/STL 网络回退显示源码）与 `.db` 源文本解析（`DATA_BLOCK ... VAR ... END_VAR` → 接口表）；
  `.xml` 原有解析/校验/渲染保留兼容。
- **桥接元数据**：`listBlocks`/`exportBlocks` 增加 `blockType`（`GlobalDB`/`InstanceDB`/`FC`/
  `FB`/`OB` 等），供插件预测文件名（GlobalDB→`.db`，InstanceDB→`.xml`）与展示图标。
- **图标**：资源树块节点按语言使用不同 ThemeIcon（LAD/FBD/STL/SCL/DB/GRAPH）；检测到
  Material Icon Theme 时在用户设置 `material-icon-theme.files.associations` 中补充缺失的
  `.s7dcl`→flow、`.s7res`→json、`.scl`→console、`.db`/`.udt`→database 关联（可用
  `tiaAutomation.autoConfigureFileIcons=false` 关闭，或命令「配置块文件图标」手动执行）。

---

# 设备和网络模块（2026-12-19 拷问确认）

在 TIA 资源管理器中新增「设备和网络」模块，支持网络视图、拓扑视图与组态回写：

- **项目树结构**：视图根节点改为项目根，其下包含「设备和网络」（展开为网络视图、拓扑视图、
  网络组态 `network/network.json`）与「PLC 程序块」（原有 PLC → 组 → 块树）。
- **组态载体与双向同步**：从博途读取后生成工作区 `network/network.json`，包含
  `schemaVersion`、`subnets`、`ioSystems`、`devices`、`portLinks` 与基线摘要 `tiaDigest`；
  Webview 中的编辑动作（节点字段/子网/IO 系统/端口连接）由扩展直接写入 JSON 并刷新视图；
  在 VS Code 中编辑并保存 JSON 后 Webview 重新加载，形成双向同步。
- **视图渲染**：网络视图按子网分组展示节点卡片、控制器/IO 系统/连接器与子网管理表单；
  拓扑视图以 SVG 渲染设备端口与链路，端口按对端设备位置选择左右侧，点击空闲端口两两连接、
  点击链路断开。
- **可写范围**：仅调整现有设备的网络组态——子网创建/改名/删除、节点加入/移出子网、节点
  IP/子网掩码/网关/PROFINET 设备名、IO 系统创建/删除、IO 设备连接/断开、端口拓扑连接/断开；
  不创建设备、不增删模块、不改订货号。
- **应用安全**：每次应用前重新从博途读取当前组态并计算摘要，与 JSON 中 `tiaDigest` 不一致时
  拒绝覆盖并提示先重新读取；差异以按安全顺序排列的操作清单展示并需用户模态确认；桥接逐项
  执行并回读校验（含 `PresentName`/属性/子网/IO 系统/端口连接状态），成功则 `Project.Save()`；
  任一操作失败逐项返回错误并保留工作区组态，部分成功时仍更新基线摘要以便重试。
- **桥接协议**：新增 `getNetworkConfig`（读取设备/接口/节点/子网/IO 系统/端口连接）与
  `applyNetworkPlan`（执行操作清单并返回逐项结果、保存状态与最新快照）；节点地址属性因
  Openness 动态属性名差异通过 `GetAttributeInfos()` 按字段启发式匹配并在写入后回读验证。
- **已知限制**：未创建设备/模块；不支持更改现有 IO 系统的控制器归属；FBD 网络在本地预览中
  仍以源码显示；真实博途上的写入需连接 TIA Portal V21 验收。

---

# 设备和网络模块优化（2026-12-20 拷问确认）

针对网络视图不准确、拓扑视图交互/布局不符合预期、缺少 IO 传输区的问题：

- **网络视图节点过滤**：仅显示以太网/PROFINET 节点（`nodeType = Ethernet`），MPI/DP 等非以太网
  接口节点（如 `HMI_2.MPI/DP_CP_1`）不在网络视图生成卡片。
- **设备显示名称**：桥接为每台设备返回 `displayName`——包含 PLC 软件的设备取 PLC 名称
  （如 `PLC_1`、`PLC_2`），其余取设备名（如 `HMI_1`、`HMI_2`）；网络视图与拓扑视图标题使用
  `displayName`，定位与回写操作仍使用 Openness `Device.Name`。同时修正网关属性启发式规则，
  不再把布尔属性 `UseRouter` 误读为网关（无 `RouterAddress` 时显示为空）。
- **拓扑布局**：按物理端口连接关系 BFS 分层，IO 控制器（无则首台设备）为根置顶，同层按博途
  设备顺序从左到右，未连接设备（孤立设备）按博途顺序排在最后一行；层级在「从博途读取」时
  计算并写入 `network.json` 的 `layout.levels`，编辑连线/断开不重新计算布局、不移动设备与端口；
  应用成功或重新读取后按博途返回结果重算。
- **拓扑端口与交互**：所有端口固定在设备框底边水平排列，位置仅由静态布局与端口序号决定；
  连接线为直线（`M … L …`，绘制在设备框上方以便直达端口圆点）；单击空闲端口选中，再单击
  下一个空闲端口即连接（无弹窗），单击已占用端口仅提示；双击连接线直接删除链路（无确认框，
  只写入工作区 `network.json`，写回博途仍走「预览变更并应用」确认流程）。
- **IO 传输区**：桥接 `getNetworkConfig` 返回各接口 `transferAreas`（名称、类型、方向、
  `localToPartnerLength`、`partnerToLocalLength`、位置号、本地/伙伴地址列表含 IO 类型/起始地址/
  长度）；网络视图最下方新增「IO 传输区」区块，按设备/接口分组展示全部字段，可编辑方向
  （`LocalToPartner` 本地→伙伴 / `PartnerToLocal` 伙伴→本地 / `Bidirectional` 双向，切换方向时
  以原最大长度自动调整两向长度）与本地/伙伴起始地址（非负整数），长度与类型只读；改动走
  `network.json` 编辑与现有差异/确认/回读应用流程，新增 `setTransferArea` 桥接操作。
- **基线摘要**：`tiaDigest` 纳入 `displayName` 与 `transferAreas`，升级后旧的 `network.json`
  需重新「从博途读取」。
- **已知限制**：未在配置了 IO 传输区的真实博途项目上验证 `setTransferArea` 写入（当前验收项目
  `TransferAreas` 均为 0）；传输区编辑目前针对每个地址列表的第一项（通常仅一项）。

---

# 设备和网络模块修正（2026-12-20 用户验收反馈）

- **IO 系统唯一归属**：一个 IO 控制器接口只能属于一个 IO 系统（Openness
  `IoController.CreateIoSystem` 在已有 IO 系统时拒绝）。网络视图「新增 IO 系统」表单只列出未分配
  IO 系统的控制器接口；`addIoSystem` 编辑动作对已有 IO 系统的控制器返回明确错误；删除 IO 系统时若
  仍有其他系统归属该控制器则恢复引用；差异计算检测同一控制器接口属于多个 IO 系统并报错阻止应用，
  避免生成必失败的 `createIoSystem` 操作。
- **应用失败可见**：`预览变更并应用` 部分失败时，提示信息附带失败操作描述与桥接错误原因。
- **拓扑连线避让**：撤回"直线连线"决定，改为正交折线并使用 A* 在网格上自动绕开设备卡片（路线与
  卡片保持 8px 间距，端口仍固定在底边、位置不随连线变化），确保连线不穿过或覆盖设备卡片。

---

# 设备和网络模块实时同步与组态增强（2026-12-20 用户需求）

- **实时同步**：取消「预览变更并应用」的确认步骤；Webview 每次编辑与保存 `network.json` 后都自动
  读取博途快照、校验基线摘要、计算差异、通过 `applyNetworkPlan` 逐项写入并保存项目；编辑与同步
  进入同一条串行队列，避免连续操作竞态；基线不一致仍拒绝同步并提示「从博途读取」；失败项保留
  工作区期望态并更新摘要，下次编辑自动重试；工具栏按钮改为「立即同步到博途」用于手动重试。
- **子网类型**：新增子网的表单改为类型下拉，按 TIA 子网 TypeIdentifier 提供
  `System:Subnet.Ethernet` / `.Profibus` / `.Mpi` / `.Ptp` / `.Asi`；配置模型与摘要记录
  `typeIdentifier`，桥接 `createSubnet` 使用所选类型创建并回读校验。
- **自定义模态对话框**：VS Code Webview 不支持 `window.prompt/confirm/alert`，导致重命名子网、
  删除子网、IO 系统「×」删除与输入校验无响应；改为面板内 HTML 模态对话框（输入/确认/提示）。
- **操作模式与上层 IO**：设备卡片新增「操作模式 / IO 角色」（None / IoController / IoDevice），
  桥接通过 `NetworkInterface.InterfaceOperatingMode` 写入并回读；IO 设备卡片直接显示「上层 IO
  控制器」下拉（所属 IO 系统，列出系统名与控制器名称），通过现有 `connectIoDevice` /
  `disconnectIoDevice` 写入；切换模式时按安全顺序生成断开连接器、删除/清理关联 IO 系统、
  设置操作模式操作。
- **IO 传输区**：可编辑名称、类型（`TransferAreaType`）、方向（标签为博途命名：IO设备传输 /
  IO控制器传输 / 双向传输）、`LocalToPartnerLength` / `PartnerToLocalLength` 以及本地/伙伴
  起始地址；桥接 `setTransferArea` 增加 name/type 设置并逐项回读；传输区重命名通过
  `originalName` 维持与博途当前项的差异匹配。
- **已知限制**：操作模式切换（如 S7-1500 设为 IO 设备）与 IO 传输区新字段的真实写入尚未在带
  IO 设备/传输区的博途项目上实测，失败时会在面板显示桥接错误原因。
