# tiaAutomation

VS Code 扩展：通过 TIA Portal Openness（V21）与西门子博途项目进行离线**编程与编译**。

## 功能

- **状态栏一键连接**：点击底部 `TIA: 未连接` → 首次选择 `.ap21` 项目 → 以无界面模式自动启动博途并打开项目。
- **快捷菜单**：已连接时点击状态栏可拉取 / 推送 / 同步并编译 / 切换 PLC / 断开。
- **双向同步**：
  - 拉取：按 TIA 组结构导出到工作区 `blocks/<组路径>/<块名>`；SCL 块为可编辑 `.scl`，其余块为 SimaticML `.xml`。
  - 推送：只推送新增/修改的 `.scl` / `.xml`；绝不因工作区文件消失而删除 TIA 中的块；TIA 侧被改动或本地有未推送修改时拒绝覆盖并提示。
- **编译**：编译所选 PLC 的整个软件，消息进入 VS Code「问题」面板并在输出面板显示。
- 示例命令 `TIA Automation: Hello`（`tia-automation.hello`）。

## 前置条件

- Windows 上已安装 TIA Portal V21，当前账户属于 `Siemens TIA Openness` 组。
- 开发构建需要 .NET 8 SDK（用于编译 `bridge/`）和 Node.js。

## 开发

```bash
npm install
npm run build      # 构建 C# 桥接（复制到 bin/）并用 esbuild 打包扩展
npm run typecheck  # TypeScript 类型检查
npm run watch      # 仅监听并重新打包扩展
```

TIA Portal 安装路径默认 `D:\TIAV21\Portal V21`，可在设置 `tiaAutomation.tiaPortalLocation` 中修改；构建 bridge 时可用环境变量 `TIA_PORTAL_LOCATION` 覆盖。

扩展设置中写入同步清单 `.tia-automation/manifest.json`。在 VS Code 中打开本目录，按 `F5` 启动扩展开发主机。

## 目录结构

- `src/`：扩展源码（状态栏、命令、同步、诊断、桥接客户端）
- `bridge/`：C# Openness 桥接进程（net48，stdio 换行分隔 JSON 协议）
- `docs/DECISIONS.md`：设计决策记录

## 范围与限制

- 仅支持 TIA Portal V21；仅离线编程 + 编译，不含下载到 PLC、在线连接、PLCSIM。
- 同步范围是所选 PLC 的块（含组结构）；不自动删除 TIA 中的块。
- 非 SCL 块（LAD/FBD/DB 等）只有在 TIA 中处于一致状态时才能导出；若拉取时提示块不一致，请先执行编译（或点击提示中的「编译后重新拉取」）。

## 打包与发布

```bash
npx @vscode/vsce package   # 生成 .vsix
npx @vscode/vsce publish   # 发布到 VS Marketplace（需 Azure DevOps PAT）
```
