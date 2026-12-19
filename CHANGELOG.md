# Changelog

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
