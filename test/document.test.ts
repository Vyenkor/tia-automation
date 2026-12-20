import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { buildPreviewFromSource, buildPreviewFromXml } from '../src/preview/document';
import { highlightScl } from '../src/preview/highlight';

const fixture = (name: string) =>
  fs.readFileSync(path.resolve(__dirname, '..', 'test', 'fixtures', name), 'utf8');

test('LAD 预览文档包含标题、网络标题与 SVG', () => {
  const doc = buildPreviewFromXml(fixture('lad-basic.xml'), { sourceLabel: '实时导出' });
  assert.equal(doc.kind, 'lad');
  assert.equal(doc.title, 'DemoFC (FC 10)');
  assert.equal(doc.diagnostics.length, 0);
  assert.match(doc.html, /程序段 1/);
  assert.match(doc.html, /启停/);
  assert.match(doc.html, /<svg class="lad-svg"/);
  assert.match(doc.html, /实时导出/);
  assert.match(doc.html, /data-zoom="in"/);
  assert.match(doc.html, /data-fit="toggle"/);
  assert.match(doc.html, /data-collapse="1"/);
  assert.match(doc.html, /id="lad-search"/);
  assert.match(doc.html, /class="network-body"/);
});

test('DB 预览文档渲染接口表并保留注释与起始值', () => {
  const doc = buildPreviewFromXml(fixture('db-basic.xml'));
  assert.equal(doc.kind, 'db');
  assert.equal(doc.title, 'DemoDB (GlobalDB 5)');
  assert.match(doc.html, /<h2 class="db-section-title">Static<\/h2>/);
  assert.match(doc.html, /Motor data/);
  assert.match(doc.html, /Counter value/);
  assert.match(doc.html, />5</);
  assert.match(doc.html, /MAX_SPEED/);
  assert.match(doc.html, /1500\.0/);
  assert.match(doc.html, /非保持/);
});

test('SCL 源码预览做 HTML 转义与语法高亮', () => {
  const html = highlightScl("IF #Start AND 'a<b' THEN\n  // note\n  #Lamp := TRUE; (* end *)\nEND_IF;");
  assert.match(html, /tok-keyword">IF</);
  assert.match(html, /tok-var">#Start</);
  assert.match(html, /tok-string">&apos;a&lt;b&apos;</);
  assert.match(html, /tok-comment">\/\/ note/);
  assert.match(html, /tok-comment">\(\* end \*\)/);
  assert.ok(!html.includes("'a<b'"));

  const doc = buildPreviewFromSource('FUNCTION "Demo" : Void\nBEGIN\nEND_FUNCTION', 'scl', { name: 'Demo' });
  assert.equal(doc.kind, 'source');
  assert.match(doc.html, /tok-keyword">FUNCTION</);
  assert.match(doc.html, /Demo/);
});

test('XML 解析失败时生成错误诊断与原文回退', () => {
  const doc = buildPreviewFromXml('<Document><SW.Blocks.FC><AttributeList></Document>', { name: 'Broken' });
  assert.equal(doc.kind, 'error');
  assert.equal(doc.diagnostics[0].severity, 'error');
  assert.match(doc.html, /无法解析 SimaticML XML/);
  assert.match(doc.html, /XML 原文/);
});

test('不支持的块类型回退显示原文与原因', () => {
  const xml = `<?xml version="1.0"?><Document><SW.Blocks.FC ID="0"><AttributeList><Name>StlBlock</Name><ProgrammingLanguage>STL</ProgrammingLanguage></AttributeList><ObjectList /></SW.Blocks.FC></Document>`;
  const doc = buildPreviewFromXml(xml);
  assert.equal(doc.kind, 'unsupported');
  assert.match(doc.html, /暂不支持 STL 块的图形预览/);
  assert.match(doc.html, /StlBlock/);
  assert.match(doc.html, /块 XML 原文/);
});
