import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { validateBlockXml } from '../src/simaticml/validate';

const repoRoot = path.resolve(__dirname, '..');

test('示例 LAD 与 DB XML 校验通过', () => {
  const lad = fs.readFileSync(path.join(repoRoot, 'docs', 'examples', 'lad-demo-fc.xml'), 'utf8');
  const db = fs.readFileSync(path.join(repoRoot, 'docs', 'examples', 'db-demo.xml'), 'utf8');
  assert.deepEqual(validateBlockXml(lad), []);
  assert.deepEqual(validateBlockXml(db), []);
});

test('XML 语法错误转换为带行列号的诊断', () => {
  const diagnostics = validateBlockXml('<Document>\n  <SW.Blocks.FC></Document>');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].severity, 'error');
  assert.ok(diagnostics[0].line >= 1);
  assert.match(diagnostics[0].message, /不匹配|未闭合/);
});

test('LAD 结构错误返回错误诊断', () => {
  const xml = `<?xml version="1.0"?>
<Document><SW.Blocks.FC ID="0">
  <AttributeList><Name>Bad</Name><ProgrammingLanguage>LAD</ProgrammingLanguage></AttributeList>
  <ObjectList><SW.Blocks.CompileUnit ID="1" CompositionName="CompileUnits"><AttributeList><NetworkSource>
    <FlgNet><Parts><Part Name="Contact" UId="22" /></Parts><Wires /></FlgNet>
  </NetworkSource></AttributeList></SW.Blocks.CompileUnit></ObjectList>
</SW.Blocks.FC></Document>`;
  const diagnostics = validateBlockXml(xml);
  const errors = diagnostics.filter((item) => item.severity === 'error').map((item) => item.message);
  assert.ok(errors.some((message) => message.includes('缺少操作数')));
  assert.ok(errors.some((message) => message.includes('缺少电源轨')));
});
