import assert from 'node:assert/strict';
import { test } from 'node:test';
import { child, children, parseXml, textOf, XmlParseError } from '../src/simaticml/xml';

test('解析元素、属性、实体与子节点', () => {
  const root = parseXml(
    '<?xml version="1.0" encoding="utf-8"?>\n<Root a="1" b="&quot;x&quot;">\n  <Item name="A &amp; B" />\n  <Item name="C"><Text>hello &lt;world&gt;</Text></Item>\n</Root>'
  );
  assert.equal(root.name, 'Root');
  assert.equal(root.line, 2);
  assert.equal(root.attributes.a, '1');
  assert.equal(root.attributes.b, '"x"');
  const items = children(root, 'Item');
  assert.equal(items.length, 2);
  assert.equal(items[0].attributes.name, 'A & B');
  assert.equal(items[0].line, 3);
  assert.equal(textOf(child(items[1], 'Text')), 'hello <world>');
});

test('解析 CDATA、注释与自闭合标签', () => {
  const root = parseXml('<A><!-- note --><B><![CDATA[<raw>]]></B><C/></A>');
  assert.equal(textOf(child(root, 'B')), '<raw>');
  assert.equal(children(root, 'C').length, 1);
});

test('XML 语法错误带行列号', () => {
  assert.throws(
    () => parseXml('<A>\n  <B></A>'),
    (error: unknown) => {
      assert.ok(error instanceof XmlParseError);
      assert.match(error.message, /第 2 行/);
      return true;
    }
  );
});
