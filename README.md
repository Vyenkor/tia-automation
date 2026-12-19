# tiaAutomation

VS Code 扩展：通过 TIA Portal Openness（V21）与西门子博途项目进行离线**编程与编译**。

## 功能

- **活动栏 TIA 资源管理器**：活动栏 `TIA Portal` 图标打开侧边栏视图，按 PLC → 块组 → 块展示博途程序块与同步状态（已同步 / 本地已修改 / 远程已修改 / 未拉取 / 不可导出）；点击块打开本地文件，未拉取时按需导出。
- **启动自动激活**：打开 VS Code 后扩展自动激活（`onStartupFinished`），状态栏与活动栏图标自动显示；不会自动连接博途。
- **状态栏一键连接**：点击底部 `TIA: 未连接`（或连接失败）→ 通过 TIA Openness 附加到正在运行的博途并读取当前已打开项目的程序块列表（无需选择文件；请先在博途中打开项目）。
- **快捷菜单**：已连接时点击状态栏可拉取 / 推送 / 同步并编译 / 切换 PLC / 断开；资源树标题栏提供连接 / 拉取 / 推送 / 同步并编译 / 切换 PLC / 刷新 / 断开按钮，树节点提供右键菜单。
- **浏览块（只读查看）**：
  - TIA 资源树块节点右键「浏览块」：通过桥接实时单块导出到内存并渲染，不写入工作区文件，未拉取的块也能看。
  - **梯形图（LAD）**：按 SimaticML 逻辑连接自动布局，绘制电源轨、常开/常闭触点、线圈、置位/复位、并联分支（`O` 框）、调用框/功能框及引脚，支持缩放与拖拽平移；未特判的指令以通用功能框显示。
  - **DB 块**：TIA 风格接口/声明表（Input / Output / InOut / Static / Temp / Constant 分区，含数据类型、起始值、保持性、注释，嵌套结构缩进显示）。
  - **SCL 块**：只读语法高亮源码。
  - 工作区 `blocks/` 下的 `.xml` / `.scl` / `.db` 文件：资源管理器右键或编辑器标题栏「浏览块」离线预览，保存后自动刷新；断开连接后远程预览保留并提示内容可能过期。
  - 浏览入口统一复用编辑器旁侧的一个预览面板；FBD / GRAPH / STL / UDT 等暂不做图形化，可导出时回退显示只读原文。
- **校验与 agent 编写**：命令「TIA: 校验块」（`blocks/**/*.xml` 编辑器标题按钮与命令面板）校验结构、连线、引脚与 UId，结果写入「问题」面板；保存 `.xml` 时自动校验；推送前对 `.xml` 自动校验，有错的文件拒绝推送并报告原因。梯形图 / DB 的 SimaticML 格式说明与可复制示例见 [`docs/simaticml-format.md`](docs/simaticml-format.md) 与 `docs/examples/`。
- **双向同步**：
  - 拉取：按 TIA 组结构导出到工作区 `blocks/<组路径>/<块名>`；SCL 块为可编辑 `.scl`，其余块为 SimaticML `.xml`。
  - 推送：只推送新增/修改的 `.scl` / `.xml`；绝不因工作区文件消失而删除 TIA 中的块；TIA 侧被改动或本地有未推送修改时拒绝覆盖并提示。
- **编译**：编译所选 PLC 的整个软件，消息进入 VS Code「问题」面板并在输出面板显示。
- 示例命令 `TIA Automation: Hello`（`tia-automation.hello`）。

## 语言支持

参考 [Gunders89.vscode-scl](https://marketplace.visualstudio.com/items?itemName=Gunders89.vscode-scl)（MIT）对齐其功能，全部语法与片段为原创/整理实现：

- `.scl` / `.SCL` / `.udt` / `.TcPOU` / `.TcGVL`：Siemens SCL 语法高亮（语言 ID `tia-automation-scl`）
- `.s7dcl`：Siemens S7 声明（V20/V21 SIMATIC SD，语言 ID `tia-automation-s7dcl`）
- `.db`：Siemens S7 数据块/UDT 源（语言 ID `tia-automation-s7db`）
- `.s7res`：Siemens S7 多语言资源（语言 ID `tia-automation-s7res`）

语法覆盖：注释（`//`、`(* *)`、`(/* */)`）、`{...}` 属性块与 `S7_*` 系统属性、字符串（`''`/`$'`/`\` 转义）、块声明（含函数返回类型）、段/控制/运算符关键字、数据类型、TRUE/FALSE/NULL、进制/时间/数值字面量、`#` 局部变量、声明变量名、内置函数、类型转换函数（`DINT_TO_REAL` 等）、`REGION/END_REGION` 及区域名、运算符与分号。

代码片段（155 条，前缀与参考插件兼容）：

- 控制结构/声明/模板：`if`、`ife`、`iff`、`iffe`、`case`、`for`、`while`、`repeat`、`nvar`、`struct`、`arr`、`varat`、`region`、`fb`、`fn`
- 类型转换：`bo2b`、`di2r`、`i2s`、`s2i`、`ws2s` 等
- S7 系统属性：`S7_a_type`、`S7_m_c`、`S7_xqc` 等

语言配置支持注释、括号与引号自动闭合、`REGION/END_REGION` 折叠、`wordPattern` 及基础缩进规则（含 `CONST`、`CASE` 分支标签等）。

## 前置条件

- Windows 上已安装 TIA Portal V21，当前账户属于 `Siemens TIA Openness` 组。
- 连接前需在 TIA Portal 中打开项目（插件通过 Openness 附加到已运行的博途，不会关闭你的项目）。
- 开发构建需要 .NET 8 SDK（用于编译 `bridge/`）和 Node.js。

## 开发

```bash
npm install
npm run build      # 构建 C# 桥接（复制到 bin/）并用 esbuild 打包扩展
npm run typecheck  # TypeScript 类型检查
npm test           # 运行 node:test 单元测试（解析 / 布局 / DB 表 / 预览文档）
npm run watch      # 仅监听并重新打包扩展
```

TIA Portal 安装路径默认 `D:\TIAV21\Portal V21`，可在设置 `tiaAutomation.tiaPortalLocation` 中修改；构建 bridge 时可用环境变量 `TIA_PORTAL_LOCATION` 覆盖。

扩展设置中写入同步清单 `.tia-automation/manifest.json`。在 VS Code 中打开本目录，按 `F5` 启动扩展开发主机。

## 目录结构

- `src/`：扩展源码（状态栏、命令、资源树、同步、诊断、桥接客户端）
- `bridge/`：C# Openness 桥接进程（net48，stdio 换行分隔 JSON 协议）
- `resources/`：活动栏图标等资源
- `syntaxes/`、`snippets/`：TIA 编程语言语法与代码片段
- `docs/DECISIONS.md`：设计决策记录
- `docs/simaticml-format.md`、`docs/examples/`：SimaticML 块 XML 格式说明与 agent 可复制的最小示例
- `test/`：`node:test` 单元测试与最小 SimaticML 测试样例

## 范围与限制

- 仅支持 TIA Portal V21；仅离线编程 + 编译，不含下载到 PLC、在线连接、PLCSIM。
- 块浏览为只读，不做图形化编辑；首版图形化仅覆盖 LAD，DB 为接口表、SCL 为高亮源码，FBD / GRAPH / STL / UDT 回退显示原文。
- 同步范围是所选 PLC 的块（含组结构）；不自动删除 TIA 中的块。
- 非 SCL 块（LAD/FBD/DB 等）只有在 TIA 中处于一致状态时才能导出；若拉取时提示块不一致，请先执行编译（或点击提示中的「编译后重新拉取」）。

## 打包与发布

```bash
npx @vscode/vsce package   # 生成 .vsix
npx @vscode/vsce publish   # 发布到 VS Marketplace（需 Azure DevOps PAT）
```
