import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { parseBlockXml } from '../src/simaticml/block';
import { DbBlock, LadBlock } from '../src/simaticml/model';

const fixture = (name: string) =>
  fs.readFileSync(path.resolve(__dirname, '..', 'test', 'fixtures', name), 'utf8');

test('解析 LAD 块的元数据、网络标题与元素', () => {
  const parsed = parseBlockXml(fixture('lad-basic.xml'));
  assert.equal(parsed.kind, 'lad');
  const block = parsed as LadBlock;
  assert.equal(block.meta.blockType, 'FC');
  assert.equal(block.meta.name, 'DemoFC');
  assert.equal(block.meta.number, '10');
  assert.equal(block.meta.language, 'LAD');
  assert.equal(block.meta.comment, '演示块注释');
  assert.equal(block.networks.length, 4);
  assert.equal(block.diagnostics.length, 0);
  assert.equal(block.networks[0].diagnostics.length, 0);

  const first = block.networks[0];
  assert.equal(first.title, '启停');
  assert.equal(first.parts.length, 3);
  assert.equal(first.parts[1].negated, true);
  assert.deepEqual(first.operands[first.parts[0].uid]['operand'], ['#Start']);
  assert.deepEqual(first.operands[first.parts[2].uid]['operand'], ['#Lamp']);

  const second = block.networks[1];
  assert.equal(second.parts[2].rawName, 'O');
  assert.equal(second.parts[2].templateValues['Card'], '2');

  const third = block.networks[2];
  const timer = third.parts.find((part) => part.rawName === 'TON');
  assert.ok(timer);
  assert.equal(timer.instance, 'TimerInst');
  assert.deepEqual(third.operands[timer!.uid]['PT'], ['T#3s']);

  const fourth = block.networks[3];
  const call = fourth.parts.find((part) => part.kind === 'call');
  assert.ok(call);
  assert.equal(call!.callInfo?.name, 'HelperFC');
  assert.equal(call!.callInfo?.parameters.length, 2);
  assert.deepEqual(fourth.operands[call!.uid]['Enable'], ['#Start']);
});

test('解析 DB 块接口分区、成员与嵌套结构', () => {
  const parsed = parseBlockXml(fixture('db-basic.xml'));
  assert.equal(parsed.kind, 'db');
  const block = parsed as DbBlock;
  assert.equal(block.meta.name, 'DemoDB');
  assert.equal(block.meta.comment, 'Demo data block');
  assert.equal(block.diagnostics.length, 0);
  const names = block.sections.map((section) => section.name);
  assert.deepEqual(names, ['Input', 'Output', 'InOut', 'Static', 'Temp', 'Constant']);

  const staticSection = block.sections.find((section) => section.name === 'Static')!;
  const motor = staticSection.members[0];
  assert.equal(motor.name, 'Motor');
  assert.equal(motor.datatype, '"typeMotor"');
  assert.equal(motor.comment, 'Motor data');
  assert.equal(motor.children[0].members[0].name, 'Run');
  const count = staticSection.members[1];
  assert.equal(count.startValue, '5');
  assert.equal(count.comment, 'Counter value');
  const nested = staticSection.members[2];
  assert.equal(nested.datatype, 'Struct');
  assert.equal(nested.children[0].members[0].name, 'Flag');
  assert.equal(nested.children[0].members[1].children[0].members[0].name, 'Value');
});

test('检测 LAD 校验错误：缺少操作数、悬空引用、调用未声明引脚、重复 UId', () => {
  const xml = `<?xml version="1.0"?>
<Document><SW.Blocks.FC ID="0">
  <AttributeList><Name>Bad</Name><ProgrammingLanguage>LAD</ProgrammingLanguage></AttributeList>
  <ObjectList>
    <SW.Blocks.CompileUnit ID="1" CompositionName="CompileUnits">
      <AttributeList><NetworkSource>
        <FlgNet>
          <Parts>
            <Access Scope="GlobalVariable" UId="21"><Symbol><Component Name="A" /></Symbol></Access>
            <Part Name="Contact" UId="22" />
            <Part Name="Contact" UId="22" />
            <Call UId="23"><CallInfo Name="X" BlockType="FC" /></Call>
          </Parts>
          <Wires>
            <Wire UId="24"><Powerrail /><NameCon UId="22" Name="in" /></Wire>
            <Wire UId="25"><IdentCon UId="99" /><NameCon UId="22" Name="operand" /></Wire>
            <Wire UId="26"><NameCon UId="23" Name="en" /><NameCon UId="42" Name="in" /></Wire>
            <Wire UId="27"><NameCon UId="23" Name="Unknown" /><OpenCon UId="28" /></Wire>
          </Wires>
        </FlgNet>
      </NetworkSource></AttributeList>
    </SW.Blocks.CompileUnit>
  </ObjectList>
</SW.Blocks.FC></Document>`;
  const parsed = parseBlockXml(xml) as LadBlock;
  const messages = parsed.networks[0].diagnostics.map((item) => item.message).join('\n');
  assert.match(messages, /UId=22 重复/);
  assert.match(messages, /不存在的 Access UId=99/);
  assert.match(messages, /不存在的部件 UId=42/);
  assert.match(messages, /引脚 Unknown 未在 CallInfo\/Parameter 中声明/);
});

test('缺少电源轨与未知触点类型警告', () => {
  const xml = `<?xml version="1.0"?>
<Document><SW.Blocks.FC ID="0">
  <AttributeList><Name>Bad2</Name><ProgrammingLanguage>LAD</ProgrammingLanguage></AttributeList>
  <ObjectList>
    <SW.Blocks.CompileUnit ID="1" CompositionName="CompileUnits">
      <AttributeList><NetworkSource>
        <FlgNet>
          <Parts>
            <Access Scope="GlobalVariable" UId="21"><Symbol><Component Name="A" /></Symbol></Access>
            <Access Scope="GlobalVariable" UId="22"><Symbol><Component Name="Q" /></Symbol></Access>
            <Part Name="FooContact" UId="23" />
            <Part Name="Coil" UId="24" />
          </Parts>
          <Wires>
            <Wire UId="25"><NameCon UId="23" Name="in" /></Wire>
            <Wire UId="26"><IdentCon UId="21" /><NameCon UId="23" Name="operand" /></Wire>
            <Wire UId="27"><NameCon UId="23" Name="out" /><NameCon UId="24" Name="in" /></Wire>
            <Wire UId="28"><IdentCon UId="21" /><NameCon UId="24" Name="operand" /></Wire>
          </Wires>
        </FlgNet>
      </NetworkSource></AttributeList>
    </SW.Blocks.CompileUnit>
  </ObjectList>
</SW.Blocks.FC></Document>`;
  const parsed = parseBlockXml(xml) as LadBlock;
  const messages = parsed.networks[0].diagnostics.map((item) => item.message).join('\n');
  assert.match(messages, /缺少电源轨/);
  assert.match(messages, /未识别的触点类型 FooContact/);
});

test('标准边沿触点与 Openbranch 端点不再误告警', () => {
  const xml = `<?xml version="1.0"?>
<Document><SW.Blocks.FC ID="0">
  <AttributeList><Name>Edge</Name><ProgrammingLanguage>LAD</ProgrammingLanguage></AttributeList>
  <ObjectList>
    <SW.Blocks.CompileUnit ID="1" CompositionName="CompileUnits">
      <AttributeList><NetworkSource>
        <FlgNet>
          <Parts>
            <Access Scope="GlobalVariable" UId="21"><Symbol><Component Name="A" /></Symbol></Access>
            <Part Name="PContact" UId="22" />
            <Part Name="NContact" UId="23" />
          </Parts>
          <Wires>
            <Wire UId="24"><Powerrail /><NameCon UId="22" Name="in" /></Wire>
            <Wire UId="25"><IdentCon UId="21" /><NameCon UId="22" Name="operand" /></Wire>
            <Wire UId="26"><NameCon UId="22" Name="out" /><NameCon UId="23" Name="in" /></Wire>
            <Wire UId="27"><IdentCon UId="21" /><NameCon UId="23" Name="operand" /></Wire>
            <Wire UId="28"><NameCon UId="23" Name="out" /><Openbranch UId="29" /></Wire>
          </Wires>
        </FlgNet>
      </NetworkSource></AttributeList>
    </SW.Blocks.CompileUnit>
  </ObjectList>
</SW.Blocks.FC></Document>`;
  const parsed = parseBlockXml(xml) as LadBlock;
  const network = parsed.networks[0];
  assert.equal(network.diagnostics.some((item) => /未识别/.test(item.message)), false);
  assert.equal(network.parts[0].kind, 'contact');
  assert.equal(network.parts[1].kind, 'contact');
  assert.deepEqual(network.wires.at(-1)?.openConUids, ['29']);
});
