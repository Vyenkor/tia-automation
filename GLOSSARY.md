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

**SimaticML XML**:
TIA Portal 原生导出的块 XML 格式，既是博途导入的来源，也是本扩展梯形图预览与 agent 编写的唯一源格式。
_Avoid_: 块 XML、导出 XML
