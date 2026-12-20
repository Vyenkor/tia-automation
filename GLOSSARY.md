# TIA Automation

VS Code 扩展的领域词汇：通过 TIA Portal Openness 在博途工程与本地工作区之间同步、编译和查看 PLC 程序块。

## 块与查看

**块（Block）**:
PLC 程序单元，包括 OB、FB、FC、DB 等；是同步与查看的基本对象。
_Avoid_: 程序、文件

**打开块**:
在 VS Code 编辑器中打开块在工作区里的可编辑文本文件（本地没有时先导出并写入工作区）。
_Avoid_: 预览、查看块

**浏览块**:
只读地渲染块的当前内容（梯形图图形、DB 接口表或高亮 SCL 源码），不修改工作区文件。
_Avoid_: 预览块、查看块、打开块

**梯形图（LAD，Ladder Diagram）**:
以电源轨、触点、线圈、功能框和并联分支按网络组织的 PLC 图形编程语言。

**数据块（DB，Data Block）**:
以数据结构定义为主的块（如全局 DB、实例 DB），块语言记为 `DB`，浏览时显示接口/声明表。

**块语言（Block Language）**:
块的编程语言（LAD / DB / SCL / FBD / STL / GRAPH 等）。与"块种类"（OB / FB / FC / DB）不同：块语言决定浏览时如何呈现（梯形图、接口表或原文）以及工作区文件名的语言后缀。
_Avoid_: 块类型（容易与块种类混淆）

**块导出格式（Export Format）**:
块落盘时的内容格式：`scl`（SCL 源码）、`db`（DB 源文本）、`sd`（SIMATIC SD 源文档 `.s7dcl` + `.s7res`）或 `xml`（SimaticML）。与块语言相关但不等同：例如 LAD 块通常为"语言 LAD、格式 sd"，SCL 生成源码失败回退时为"语言 SCL、格式 xml"（文件名为 `.xml`）。

**SD 源文档（SIMATIC Source Document）**:
TIA Portal V20+ 导出的文本图形源格式，LAD/FBD/STL 块由 `.s7dcl` 与配套多语言资源 `.s7res` 成对组成，可由 Openness 原生导出/导入。

**网络组态（Network Configuration）**:
项目的设备、接口、节点、子网、IO 系统与端口拓扑连接的总和；在本扩展中以工作区 `network/network.json` 表示期望组态，以博途项目当前状态为基线，二者差异经确认后应用到博途。

**网络视图 / 拓扑视图**:
网络视图按子网展示以太网接口节点与 IO 系统逻辑关系；拓扑视图按物理端口连接关系自上而下分层展示设备与端口连线（网线连接），端口固定显示在设备框底边。

**IO 传输区（Transfer Area）**:
网络接口上用于 IO 通信的地址传输区域，包含名称、类型、方向（IO设备传输 / IO控制器传输 / 双向传输）、两向长度以及本地/伙伴地址（起始地址与长度）；名称、类型、方向、长度与起始地址均可修改。

**上层 IO（Upstream IO）**:
IO 设备所连接的 IO 控制器所属的 IO 系统；在设备卡片中通过「操作模式 / IO 角色」定义设备为 IO 设备后，选择其上层 IO 控制器。

**SimaticML XML**:
TIA Portal 原生导出的块 XML 格式，既是博途导入的来源，也是本扩展梯形图预览与 agent 编写的唯一源格式。
_Avoid_: 块 XML、导出 XML
