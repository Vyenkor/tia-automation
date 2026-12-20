import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { layoutNetwork } from '../src/lad/layout';
import { parseBlockXml } from '../src/simaticml/block';
import { LadBlock } from '../src/simaticml/model';
import { renderNetworkSvg } from '../src/preview/svg';

const fixture = (name: string) =>
  fs.readFileSync(path.resolve(__dirname, '..', 'test', 'fixtures', name), 'utf8');

const block = parseBlockXml(fixture('lad-basic.xml')) as LadBlock;

test('串联网络按列递增、同一行布局并生成连线', () => {
  const network = block.networks[0];
  const layout = layoutNetwork(network);
  assert.equal(layout.parts.length, 3);
  const contacts = layout.parts.filter((part) => part.kind === 'contact');
  const coils = layout.parts.filter((part) => part.kind === 'coil');
  assert.equal(contacts.length, 2);
  assert.equal(coils.length, 1);
  assert.equal(contacts[0].col, 1);
  assert.equal(contacts[1].col, 2);
  assert.equal(coils[0].col, 3);
  assert.equal(contacts[0].row, 0);
  assert.equal(contacts[1].row, 0);
  assert.equal(coils[0].row, 0);
  assert.ok(contacts[0].x < contacts[1].x && contacts[1].x < coils[0].x);
  assert.ok(layout.segments.length >= 3);
  for (const part of layout.parts) {
    assert.ok(Number.isFinite(part.x) && Number.isFinite(part.y));
  }
});

test('并联分支折叠 O 框、分到不同行并在汇合点相连', () => {
  const network = block.networks[1];
  const layout = layoutNetwork(network);
  assert.equal(layout.parts.length, 3);
  assert.equal(layout.parts.some((part) => part.part.uid === '26'), false);
  const start = layout.parts.find((part) => part.part.uid === '24')!;
  const bypass = layout.parts.find((part) => part.part.uid === '25')!;
  const coil = layout.parts.find((part) => part.part.uid === '27')!;
  assert.equal(start.row, 0);
  assert.equal(bypass.row, 1);
  assert.ok(bypass.y > start.y);
  assert.equal(start.col, 1);
  assert.equal(bypass.col, 1);
  assert.equal(coil.row, 0);
  assert.equal(coil.col, 2);
  assert.ok(coil.x > start.x && coil.x > bypass.x);
  assert.ok(
    layout.segments.some((segment) => Math.abs(segment.x1 - segment.x2) < 0.01 && Math.abs(segment.y1 - segment.y2) > 10),
    '汇合处应有竖直分支线'
  );
  assert.ok(layout.junctions.length >= 1);
  assert.ok(
    layout.segments.some((segment) => Math.abs(segment.x2 - layout.rightRailX) < 0.01),
    '末端线圈应引到右母线'
  );
});

test('TON 与 SCoil 网络：定时器实例、引脚与操作数', () => {
  const network = block.networks[2];
  const layout = layoutNetwork(network);
  const timer = layout.parts.find((part) => part.part.rawName === 'TON')!;
  assert.equal(timer.instance, 'TimerInst');
  assert.equal(timer.label, 'TON');
  const pinNames = timer.pins.map((pin) => `${pin.name}:${pin.role}:${pin.operand ?? ''}`);
  assert.ok(pinNames.includes('IN:flow:'));
  assert.ok(pinNames.includes('PT:operand:T#3s'));
  assert.ok(pinNames.includes('Q:flow:'));
  assert.ok(pinNames.includes('ET:operand:'));
  const et = timer.pins.find((pin) => pin.name === 'ET')!;
  assert.equal(et.mark, 'open');
  assert.ok(layout.openMarkCount >= 1);
  const coil = layout.parts.find((part) => part.kind === 'coil')!;
  assert.equal(coil.part.rawName, 'SCoil');
  assert.equal(coil.label, '#Lamp');
});

test('比较块、上升沿触点与取反块按符号绘制', () => {
  const xml = `<?xml version="1.0"?>
<Document><SW.Blocks.FC ID="0">
  <AttributeList><Name>SymbolFC</Name><ProgrammingLanguage>LAD</ProgrammingLanguage></AttributeList>
  <ObjectList>
    <SW.Blocks.CompileUnit ID="1" CompositionName="CompileUnits">
      <AttributeList><NetworkSource>
        <FlgNet>
          <Parts>
            <Access Scope="LocalVariable" UId="21"><Symbol><Component Name="A" /></Symbol></Access>
            <Access Scope="LocalVariable" UId="22"><Symbol><Component Name="B" /></Symbol></Access>
            <Access Scope="LocalVariable" UId="23"><Symbol><Component Name="EdgeBit" /></Symbol></Access>
            <Access Scope="LocalVariable" UId="24"><Symbol><Component Name="Out" /></Symbol></Access>
            <Part Name="Eq" UId="25"><TemplateValue Name="Type" Type="Type">Int</TemplateValue></Part>
            <Part Name="PContact" UId="26" />
            <Part Name="Not" UId="27" />
            <Part Name="Coil" UId="28" />
          </Parts>
          <Wires>
            <Wire UId="29"><Powerrail /><NameCon UId="25" Name="pre" /></Wire>
            <Wire UId="30"><IdentCon UId="21" /><NameCon UId="25" Name="in1" /></Wire>
            <Wire UId="31"><IdentCon UId="22" /><NameCon UId="25" Name="in2" /></Wire>
            <Wire UId="32"><NameCon UId="25" Name="out" /><NameCon UId="26" Name="in" /></Wire>
            <Wire UId="33"><IdentCon UId="23" /><NameCon UId="26" Name="operand" /></Wire>
            <Wire UId="34"><IdentCon UId="24" /><NameCon UId="26" Name="bit" /></Wire>
            <Wire UId="35"><NameCon UId="26" Name="out" /><NameCon UId="27" Name="pre" /></Wire>
            <Wire UId="36"><NameCon UId="27" Name="out" /><NameCon UId="28" Name="in" /></Wire>
            <Wire UId="37"><IdentCon UId="24" /><NameCon UId="28" Name="operand" /></Wire>
          </Wires>
        </FlgNet>
      </NetworkSource></AttributeList>
    </SW.Blocks.CompileUnit>
  </ObjectList>
</SW.Blocks.FC></Document>`;
  const parsed = parseBlockXml(xml) as LadBlock;
  assert.equal(parsed.networks[0].diagnostics.some((item) => /未识别/.test(item.message)), false);
  const layout = layoutNetwork(parsed.networks[0]);
  const compare = layout.parts.find((part) => part.part.uid === '25')!;
  assert.equal(compare.symbol, 'compare');
  assert.equal(compare.operand, '#A');
  assert.equal(compare.lowerOperand, '#B');
  assert.equal(compare.preset, 'Int');
  const edge = layout.parts.find((part) => part.part.uid === '26')!;
  assert.equal(edge.symbol, 'contact-positive');
  assert.equal(edge.lowerOperand, '#Out');
  const not = layout.parts.find((part) => part.part.uid === '27')!;
  assert.equal(not.symbol, 'not');
  assert.equal(not.col, 3);
  const svg = renderNetworkSvg(parsed.networks[0], layout);
  assert.match(svg, /lad-compare/);
  assert.match(svg, /==/);
  assert.match(svg, /lad-not/);
  assert.match(svg, /NOT/);
  assert.match(svg, />P</);
});

test('调用网络：按 Input/Output 分区显示参数引脚', () => {
  const network = block.networks[3];
  const layout = layoutNetwork(network);
  const call = layout.parts.find((part) => part.kind === 'call')!;
  assert.equal(call.label, 'HelperFC');
  const enable = call.pins.find((pin) => pin.name === 'Enable')!;
  const done = call.pins.find((pin) => pin.name === 'Done')!;
  assert.equal(enable.dir, 'left');
  assert.equal(enable.operand, '#Start');
  assert.equal(done.dir, 'right');
  assert.ok(enable.point.x < done.point.x);
});

test('SVG 渲染包含触点、线圈、框与操作数', () => {
  const network = block.networks[1];
  const svg = renderNetworkSvg(network, layoutNetwork(network));
  assert.match(svg, /^<svg class="lad-svg"/);
  assert.match(svg, /lad-part-contact/);
  assert.match(svg, /lad-part-coil/);
  assert.match(svg, /#Start/);
  assert.match(svg, /class="rail"/);
  assert.match(svg, /class="junction"/);
  assert.match(svg, /data-net=/);
  const tonSvg = renderNetworkSvg(block.networks[2], layoutNetwork(block.networks[2]));
  assert.match(tonSvg, /lad-part-box/);
  assert.match(tonSvg, /class="pin-open"/);
  assert.match(tonSvg, /TimerInst/);
});
