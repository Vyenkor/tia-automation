import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutNetwork } from '../src/lad/layout';
import { parseDbSource } from '../src/simaticml/dbsource';
import { parseS7Res, parseSdSource } from '../src/simaticml/sd';
import { buildPreviewFromDbSource, buildPreviewFromSd } from '../src/preview/document';
import { renderNetworkSvg } from '../src/preview/svg';

const SD = `{ S7_BlockTitle := "MLC_T"; S7_BlockComment := "MLC_C"; S7_PreferredLanguage := "LAD"; S7_Optimized := "TRUE" }
FUNCTION "DemoSd" : Void
    VAR_INPUT
        "A" : Bool;
        B : Bool;
    END_VAR
    VAR_OUTPUT
        Q : Bool;
    END_VAR
    { S7_Language := "LAD"; S7_NetworkTitle := "MLC_N1"; S7_NetworkComment := "MLC_N1C" }
    NETWORK
        RUNG wire#powerrail
            Contact( #"A" )
            Contact( #B )
            Coil( #Q )
        END_RUNG
    END_NETWORK
    { S7_Language := "LAD"; S7_NetworkTitle := "MLC_N2" }
    NETWORK
        RUNG wire#powerrail
            Contact( #"A" )
            wire#w1
            Coil( #Q )
        END_RUNG
        RUNG wire#powerrail
            Contact( #B )
        END_RUNG wire#w1
    END_NETWORK
    { S7_Language := "LAD"; S7_NetworkTitle := "MLC_N3" }
    NETWORK
        RUNG wire#powerrail
            { S7_Templates := "SrcType := Int" }
            GT_Contact(
                in1 := #VAL,
                in2 := 100
            )
            Coil( #Q )
        END_RUNG
    END_NETWORK
    { S7_Language := "LAD"; S7_NetworkTitle := "MLC_N4" }
    NETWORK
        RUNG wire#powerrail
            Contact( #"A" )
            #tonInst.TON(
                pt := T#500ms,
                et =>
            )
            Coil( #Q )
        END_RUNG
    END_NETWORK
    { S7_Language := "LAD"; S7_NetworkTitle := "MLC_N5" }
    NETWORK
        RUNG wire#powerrail
            Move(
                in := 42,
                out1 => #DST
            )
        END_RUNG
    END_NETWORK
    { S7_Language := "LAD"; S7_NetworkTitle := "MLC_N6" }
    NETWORK
        RUNG wire#powerrail
            Contact( #"A" )
            Not()
            Coil( #Q )
        END_RUNG
    END_NETWORK
    { S7_Language := "SCL" }
    NETWORK
        #Q := #A AND #B;
    END_NETWORK
END_FUNCTION
`;

const RES = `MultiLingualTexts:
  - id: MLC_T
    zh-CN: 演示SD块
  - id: MLC_C
    zh-CN: 块注释
  - id: MLC_N1
    zh-CN: 串联
  - id: MLC_N1C
    zh-CN: 串联注释
  - id: MLC_N2
    zh-CN: 并联
  - id: MLC_N3
    zh-CN: 比较
  - id: MLC_N4
    zh-CN: 定时器
  - id: MLC_N5
    zh-CN: 传送
  - id: MLC_N6
    zh-CN: 取反
`;

test('解析 .s7dcl + .s7res：元数据、标题注释、混合网络', () => {
  const resources = parseS7Res(RES);
  assert.equal(resources.get('MLC_T'), '演示SD块');
  const block = parseSdSource(SD, RES);
  assert.equal(block.meta.blockType, 'FC');
  assert.equal(block.meta.name, 'DemoSd');
  assert.equal(block.meta.language, 'LAD');
  assert.equal(block.meta.title, '演示SD块');
  assert.equal(block.meta.comment, '块注释');
  assert.equal(block.networks.length, 7);
  assert.equal(block.networks[0].title, '串联');
  assert.equal(block.networks[0].comment, '串联注释');
  assert.match(block.networks[6].code ?? '', /#Q := #A AND #B;/);
  assert.equal(block.networks[6].language, 'SCL');
});

test('SD 串联/并联网络转换为梯形图模型并布局', () => {
  const block = parseSdSource(SD, RES);
  const series = layoutNetwork(block.networks[0]);
  assert.equal(series.parts.length, 3);
  assert.deepEqual(series.parts.map((part) => part.col), [1, 2, 3]);
  assert.deepEqual(series.parts.map((part) => part.row), [0, 0, 0]);
  assert.equal(series.parts[0].operand, '#"A"');
  assert.ok(series.segments.length >= 3);

  const parallel = layoutNetwork(block.networks[1]);
  assert.equal(parallel.parts.length, 3);
  const contacts = parallel.parts.filter((part) => part.kind === 'contact');
  const coil = parallel.parts.find((part) => part.kind === 'coil')!;
  const top = contacts.find((part) => part.row === 0)!;
  const bottom = contacts.find((part) => part.row === 1)!;
  assert.ok(top && bottom);
  assert.ok(bottom.y > top.y);
  assert.equal(top.col, 1);
  assert.equal(bottom.col, 1);
  assert.equal(coil.col, 2);
  assert.equal(coil.row, 0);
  assert.ok(parallel.segments.some((segment) => Math.abs(segment.x1 - segment.x2) < 0.01 && Math.abs(segment.y1 - segment.y2) > 10));
  assert.ok(parallel.junctions.length >= 1);
});

test('SD 比较、定时器、Move、Not 指令映射', () => {
  const block = parseSdSource(SD, RES);

  const compare = layoutNetwork(block.networks[2]);
  const gt = compare.parts.find((part) => part.symbol === 'compare')!;
  assert.equal(gt.part.rawName, 'Gt');
  assert.equal(gt.operand, '#VAL');
  assert.equal(gt.lowerOperand, '100');
  assert.equal(gt.preset, 'Int');

  const timerLayout = layoutNetwork(block.networks[3]);
  const timer = timerLayout.parts.find((part) => part.part.rawName === 'TON')!;
  assert.equal(timer.instance, 'tonInst');
  const pt = timer.pins.find((pin) => pin.name.toUpperCase() === 'PT')!;
  assert.equal(pt.operand, 'T#500ms');
  const et = timer.pins.find((pin) => pin.name.toUpperCase() === 'ET')!;
  assert.equal(et.mark, 'open');
  const qPin = timer.pins.find((pin) => pin.name.toUpperCase() === 'Q')!;
  assert.equal(qPin.role, 'flow');
  assert.ok(qPin.connected);

  const moveLayout = layoutNetwork(block.networks[4]);
  const move = moveLayout.parts.find((part) => part.part.rawName === 'Move')!;
  assert.equal(move.pins.find((pin) => pin.name.toLowerCase() === 'in')?.operand, '42');
  assert.equal(move.pins.find((pin) => pin.name.toLowerCase() === 'out1')?.operand, '#DST');

  const notLayout = layoutNetwork(block.networks[5]);
  const not = notLayout.parts.find((part) => part.symbol === 'not')!;
  assert.ok(not);
  assert.equal(not.col, 2);
});

test('SD 预览文档渲染 SVG 与 SCL 代码程序段', () => {
  const doc = buildPreviewFromSd(SD, RES, { name: 'DemoSd', sourceLabel: 'blocks/DemoSd.s7dcl' });
  assert.equal(doc.kind, 'lad');
  assert.equal(doc.title, 'DemoSd (FC)');
  assert.match(doc.html, /<svg class="lad-svg"/);
  assert.match(doc.html, /串联/);
  assert.match(doc.html, /串联注释/);
  assert.match(doc.html, /lad-compare/);
  assert.match(doc.html, /TON/);
  assert.match(doc.html, /#Q := #A AND #B;/);
  assert.match(doc.html, /SCL/);
  const network = parseSdSource(SD, RES).networks[0];
  const svg = renderNetworkSvg(network, layoutNetwork(network));
  assert.match(svg, /^<svg class="lad-svg"/);
});

test('解析 DB 源文本并渲染接口表', () => {
  const source = `DATA_BLOCK "DemoDbSrc"
{ S7_Optimized_Access := 'TRUE' }
VERSION : 0.1
NON_RETAIN
VAR
    Motor : Struct
        Run : Bool; // 运行
        Speed : Real;
    END_STRUCT;
    Count : Int; // 计数
    Arr : Array[0..2] of Int;
END_VAR
BEGIN
END_DATA_BLOCK
`;
  const block = parseDbSource(source);
  assert.equal(block.meta.name, 'DemoDbSrc');
  assert.equal(block.sections.length, 1);
  const staticSection = block.sections[0];
  assert.equal(staticSection.name, 'Static');
  assert.deepEqual(staticSection.members.map((member) => member.name), ['Motor', 'Count', 'Arr']);
  const motor = staticSection.members[0];
  assert.equal(motor.datatype, 'Struct');
  assert.deepEqual(motor.children[0].members.map((member) => member.name), ['Run', 'Speed']);
  assert.equal(motor.children[0].members[0].comment, '运行');
  assert.equal(staticSection.members[1].comment, '计数');
  assert.equal(staticSection.members[2].datatype, 'Array[0..2] of Int');

  const doc = buildPreviewFromDbSource(source, { name: 'DemoDbSrc' });
  assert.equal(doc.kind, 'db');
  assert.match(doc.html, /DemoDbSrc/);
  assert.match(doc.html, /<th>名称<\/th>/);
  assert.match(doc.html, /Motor/);
  assert.match(doc.html, /Speed/);
  assert.match(doc.html, /计数/);
});
