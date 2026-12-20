# SimaticML 块 XML 格式与编写指南

本文档说明 `tiaAutomation` 的「浏览块 / 校验块」所解析的 SimaticML XML 结构，并提供 agent 可直接复制修改的最小示例。**SimaticML XML 是梯形图（LAD）与 DB 块浏览的唯一源格式**，写出的 `.xml` 可直接放在工作区 `blocks/<组路径>/<块名>.xml` 并通过现有「推送」写回博途。

可复制示例：

- `docs/examples/lad-demo-fc.xml`：最小 LAD FC（三程序段：串联触点和线圈、并联 `O` 框、置位/复位线圈）
- `docs/examples/db-demo.xml`：最小 GlobalDB（静态成员、嵌套结构、起始值与注释）

## 1. 文件骨架

```xml
<?xml version="1.0" encoding="utf-8"?>
<Document>
  <Engineering version="V21" />
  <SW.Blocks.FC ID="0">
    <AttributeList>
      ...
      <ProgrammingLanguage>LAD</ProgrammingLanguage>
      <Name>DemoLadderFC</Name>
      <Number>100</Number>
      ...
    </AttributeList>
    <ObjectList> ... </ObjectList>
  </SW.Blocks.FC>
</Document>
```

- 根元素 `<Document>` 下必须有一个 `SW.Blocks.*` 块元素：`SW.Blocks.FC`、`SW.Blocks.FB`、`SW.Blocks.OB`、`SW.Blocks.GlobalDB`、`SW.Blocks.InstanceDB` 等。
- 块元数据在 `<AttributeList>`：`<Name>`、`<Number>`、`<ProgrammingLanguage>`（`LAD` / `DB` / `SCL` ...）、`<Interface>`。
- 可翻译文本结构：

```xml
<MultilingualText ID="6" CompositionName="Title">
  <ObjectList>
    <MultilingualTextItem ID="7" CompositionName="Items">
      <AttributeList>
        <Culture>en-US</Culture>
        <Text>Start / Stop</Text>
      </AttributeList>
    </MultilingualTextItem>
  </ObjectList>
</MultilingualText>
```

  浏览时优先显示 `zh-CN`，其次 `en-US`，否则取第一个有内容的文本。
- 新建 FC 建议保留真实导出中的字段：`AutoNumber`、`HeaderAuthor/HeaderFamily/HeaderName/HeaderVersion`、`Interface`（Input / Output / InOut / Temp / Constant / Return）、`IsIECCheckEnabled`、`MemoryLayout`、`Name`、`Namespace`、`Number`、`ProgrammingLanguage`、`SetENOAutomatically`、`UDABlockProperties`、`UDAEnableTagReadback`。完整模板见 `docs/examples/lad-demo-fc.xml`。

## 2. LAD 网络结构

每个程序段是一个 `SW.Blocks.CompileUnit`（放在块的 `<ObjectList>` 下，按顺序对应程序段 1、2、3…），其 `AttributeList` 内含 `<NetworkSource>`（网络逻辑）与 `<ProgrammingLanguage>LAD</ProgrammingLanguage>`；网络标题 / 注释放在该 CompileUnit 的 `<ObjectList>` 中 `CompositionName="Title"` / `"Comment"` 的 `MultilingualText` 里。

```xml
<SW.Blocks.CompileUnit ID="5" CompositionName="CompileUnits">
  <AttributeList>
    <NetworkSource>
      <FlgNet xmlns="http://www.siemens.com/automation/Openness/SW/NetworkSource/FlgNet/v5">
        <Parts> ... </Parts>
        <Wires> ... </Wires>
      </FlgNet>
    </NetworkSource>
    <ProgrammingLanguage>LAD</ProgrammingLanguage>
  </AttributeList>
  <ObjectList> ... Title / Comment ... </ObjectList>
</SW.Blocks.CompileUnit>
```

### 2.1 Parts：操作数与元件

`<Parts>` 内的每个元素都必须有在本网络内唯一的 `UId`（建议从 `21` 开始递增）。`UId` 在一个网络内重复是校验错误。

**Access（操作数）**

```xml
<Access Scope="LocalVariable" UId="21">
  <Symbol><Component Name="Start" /></Symbol>
</Access>
<Access Scope="GlobalVariable" UId="22">
  <Symbol>
    <Component Name="UN01_DB" />
    <Component Name="PackML_Sts" />
    <Component Name="cmd_Stop" />
  </Symbol>
</Access>
<Access Scope="LiteralConstant" UId="23">
  <Constant><ConstantType>Bool</ConstantType><ConstantValue>FALSE</ConstantValue></Constant>
</Access>
<Access Scope="TypedConstant" UId="24">
  <Constant><ConstantValue>T#3s</ConstantValue></Constant>
</Access>
```

- `LocalVariable`：显示为 `#Name`，多级 `Component` 以 `.` 连接。
- `GlobalVariable`：显示为 `DB.成员.子成员`。
- `GlobalConstant`：`<Constant Name="CONST_NAME" />`。
- `LiteralConstant` / `TypedConstant`：显示 `ConstantValue`（`TRUE`、`T#3s`、`16#FFFF` 等）。
- 数组下标等嵌套访问可写成 `<Component Name="arr"><Access Scope="GlobalConstant"><Constant Name="IDX" /></Access></Component>`，浏览时显示为 `arr[IDX]`。

**Part（梯形图元件）**

```xml
<Part Name="Contact" UId="24" />
<Part Name="Contact" UId="25">
  <Negated Name="operand" />
</Part>
<Part Name="Coil" UId="26" />
<Part Name="O" UId="27">
  <TemplateValue Name="Card" Type="Cardinality">2</TemplateValue>
</Part>
<Part Name="TON" Version="1.0" UId="28">
  <Instance Scope="LocalVariable" UId="29">
    <Component Name="TimerInst" />
  </Instance>
  <TemplateValue Name="time_type" Type="Type">Time</TemplateValue>
</Part>
```

| Name | 说明 | 引脚（NameCon 的 Name） |
|---|---|---|
| `Contact` | 常开触点；`<Negated Name="operand" />` 为常闭 | `in`、`out`、`operand` |
| `PContact` / `NContact`（或 `Contact_P` / `Contact_N`） | 上升沿 / 下降沿触点，边沿存储位接 `bit` | `in`、`out`、`operand`、`bit` |
| `Coil` / `SCoil` / `RCoil` / `PCoil` / `NCoil` / `ResetIECTimerCoil` | 线圈 / 置位 / 复位 / 边沿线圈 | `in`、`operand` |
| `O` | 并联分支汇合（浏览时自动折叠为分支线与汇合点，不画成方框） | `in1`…`inN`（数量由 `TemplateValue Card` 给出）、`out` |
| `Eq` / `Ne` / `Gt` / `Ge` / `Lt` / `Le` | 比较块（`==` / `<>` / `>` / `>=` / `<` / `<=`） | `pre`（能流输入）、`in1`、`in2`、`out` |
| `Not` | 取反块（`NOT`） | `pre`（能流输入）、`out` |
| `TON` / `TOF` / `TP` / `TONR` / `CTU` / `CTD` / `CTUD` | 定时器 / 计数器框，`<Instance>` 为实例名 | `IN`/`CU`/`CD`…（能流或条件输入）、`PT`/`PV`、`Q`/`QU`/`QD`（能流输出）、`ET`/`CV` |
| 其他指令 | 通用功能框（常见指令按默认引脚绘制，未知指令兜底并在页尾列出） | 由 NameCon 引用的引脚名决定 |

> 未列出的指令在浏览时一律画成带名称与引脚的通用功能框；未连接的功能框引脚显示 `×`，操作数无法解析显示 `?`，单端 `OpenCon`/`Openbranch` 能流引脚画悬空端。

**Call（块调用）**

```xml
<Call UId="30">
  <CallInfo Name="LPMLV30_ConfigureDisabledStates" BlockType="FC">
    <Parameter Name="HoldingDisable" Section="Input" Type="Bool" />
    <Parameter Name="disabledStates" Section="Output" Type="DInt" />
  </CallInfo>
</Call>
```

- FB 调用时 `<CallInfo>` 内还有 `<Instance Scope="..." UId="..."><Component Name="实例名" /></Instance>`。
- 引脚：`en`（能流输入）、`eno`（能流输出），其余引脚**必须**在 `<Parameter>` 中声明（`Section` 为 `Input` 或 `Output`；Input 显示在框左侧，Output 显示在右侧）。

### 2.2 Wires：接线

每条 `<Wire UId="...">` 内列出该导线连接的端点：

```xml
<Wire UId="31">
  <Powerrail />
  <NameCon UId="24" Name="in" />
  <NameCon UId="25" Name="in" />
</Wire>
<Wire UId="32">
  <IdentCon UId="21" />
  <NameCon UId="24" Name="operand" />
</Wire>
<Wire UId="33">
  <NameCon UId="24" Name="out" />
  <NameCon UId="26" Name="in" />
</Wire>
<Wire UId="34">
  <NameCon UId="28" Name="ET" />
  <OpenCon UId="35" />
</Wire>
```

- `<Powerrail />`：电源轨（能流起点）。非空程序段必须且建议只有一条带 `Powerrail` 的导线。
- `<NameCon UId="..." Name="..." />`：连接到某个 Part / Call 的引脚。
- `<IdentCon UId="..." />`：连接操作数（Access）。`<IdentCon UId="21" />` 与 `<NameCon UId="24" Name="operand" />` 放在同一条 Wire 中，表示把 Access 21 绑定到 24 的 `operand` 引脚。
- `<OpenCon UId="..." />`：悬空端（未连接引脚，如定时器 `ET`）。

接线规则：

1. **电源轨 → 串联链 → 线圈 / 框能流输出**：例如 `Powerrail` 接第一个触点的 `in`，触点 `out` 接下一个触点的 `in`，最后接线圈的 `in`。
2. **并联分支**：在同一个元件输出（或 `Powerrail`）的同一条 `Wire` 中列出多个 `NameCon ... Name="in"`（或框的多个能流输入引脚）；多个分支汇合使用 `O` 框（各分支输出接 `in1`/`in2`…，`out` 接下游），浏览时自动按分支线与汇合点绘制。
3. **操作数绑定**：触点与线圈的 `operand` 必须通过 `IdentCon + NameCon` 绑定到一个 `Access`；框的输入操作数（如 `Eq.in1`、`TON.PT`、Call 的 Input 参数）同样用 `IdentCon + NameCon` 绑定。未连接的输出引脚可用 `OpenCon`。
4. 每个 `Access` / 部件 / 导线使用不同的 `UId`；导线中引用的 `UId` 必须存在。
5. 标签、实例名需在该 PLC 中真实存在（或使用本块的接口变量），否则推送到博途后编译会报错。

## 3. DB 块结构

DB 块（`SW.Blocks.GlobalDB` / `SW.Blocks.InstanceDB`）不使用 `FlgNet`，而是在 `<AttributeList><Interface><Sections>` 中声明成员：

```xml
<Interface>
  <Sections xmlns="http://www.siemens.com/automation/Openness/SW/Interface/v5">
    <Section Name="Static">
      <Member Name="Motor" Datatype="Struct" Remanence="NonRetain" Accessibility="Public">
        <Comment>
          <MultiLanguageText Lang="en-US">Motor data</MultiLanguageText>
        </Comment>
        <Member Name="Run" Datatype="Bool" />
        <Member Name="Speed" Datatype="Real">
          <StartValue>0.0</StartValue>
        </Member>
      </Member>
      <Member Name="Count" Datatype="DInt">
        <StartValue>5</StartValue>
      </Member>
    </Section>
  </Sections>
</Interface>
```

- 分区名（`<Section Name>`）：`Input`、`Output`、`InOut`、`Static`、`Temp`、`Constant`；DB 中通常只有 `Static`（实例 DB 还可能包含接口分区）。
- 成员属性：`Name`、`Datatype`（带引号类型写作 `&quot;typeName&quot;`）、`Remanence`（`Retain` / `NonRetain`）、`Accessibility`；子元素 `StartValue`、`Comment/MultiLanguageText[@Lang]`。
- 嵌套结构：`Datatype="Struct"` 的成员直接在 `<Member>` 内部嵌套子 `<Member>`（如上例 `Motor` 下的 `Run`、`Speed`）。
- UDT / 类型的展开：`Datatype="&quot;typeName&quot;"` 的成员用 `<Sections><Section Name="None">` 包住展开后的成员；实例 DB 的接口分区也用 `<Sections>`（`Input` / `Output` / `Static` 等）。浏览时两种嵌套都会缩进显示。

## 4. 校验规则（「TIA: 校验块」/ 预览 / 推送前校验）

校验器与预览共用同一解析器，错误进入「问题」面板并带行列号：

- XML 语法错误（未闭合标签、非法实体等）。
- 缺少 `SW.Blocks.*` 根元素 / `Call` 缺少 `CallInfo`。
- 网络内 `UId` 重复、导线引用不存在的 `Access` 或部件 `UId`。
- 触点 / 线圈缺少 `operand` 操作数绑定。
- Call 使用了未在 `CallInfo/Parameter` 中声明的引脚（`en` / `eno` 除外）。
- 非空程序段缺少 `Powerrail` 电源轨。
- 导线端点不足、未识别的元素或触点类型（警告）。

推送 `.xml` 前会自动执行同一校验：存在错误的文件不会发送给博途，并会在推送结果与输出面板中报告失败原因；只有警告的文件照常推送并记录警告。

## 5. 用 agent 编写与回写的最小流程

1. 将 `docs/examples/lad-demo-fc.xml` 复制到工作区 `blocks/<组路径>/<块名>.xml`（例如 `blocks/Demos/MyLadFC.xml`），修改 `<Name>`、`<Number>`、`<Interface>` 与程序段。从博途拉取的块按源格式落盘：SCL → `.scl`；LAD / FBD / STL → `.s7dcl` + `.s7res`（SIMATIC SD 文档）；GlobalDB → `.db`（`DATA_BLOCK` 源文本）；InstanceDB / GRAPH / 其他及回退 → SimaticML `.xml`。手工放入的 `.xml`、`.s7dcl`、`.db` 均兼容。
2. 在 VS Code 中运行命令「TIA: 校验块」（或保存文件自动校验），根据「问题」面板修正错误。
3. 右键文件选择「浏览块」离线查看渲染结果；连接博途后可在 TIA 资源树右键任意块「浏览块」查看实时导出。
4. 执行「推送」：校验通过的 `.xml` 通过 `PlcBlockComposition.Import(..., ImportOptions.Override)` 导入博途；随后可「编译」在博途中验证。
