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

test('并联分支分到不同行并在 OR 框汇合', () => {
  const network = block.networks[1];
  const layout = layoutNetwork(network);
  const start = layout.parts.find((part) => part.part.uid === '24')!;
  const bypass = layout.parts.find((part) => part.part.uid === '25')!;
  const orBox = layout.parts.find((part) => part.part.uid === '26')!;
  const coil = layout.parts.find((part) => part.part.uid === '27')!;
  assert.equal(start.row, 0);
  assert.equal(bypass.row, 1);
  assert.ok(bypass.y > start.y);
  assert.equal(orBox.row, 0);
  assert.equal(coil.row, 0);
  assert.equal(orBox.col, 2);
  assert.equal(coil.col, 3);
  assert.equal(orBox.pins.filter((pin) => pin.role === 'flow' && pin.dir === 'in').length, 2);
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
  assert.ok(layout.openEnds.length >= 1);
  const coil = layout.parts.find((part) => part.kind === 'coil')!;
  assert.equal(coil.part.rawName, 'SCoil');
  assert.equal(coil.label, '#Lamp');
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
  assert.match(svg, /lad-part-box/);
  assert.match(svg, /#Start/);
  assert.match(svg, /class="rail"/);
});
