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
