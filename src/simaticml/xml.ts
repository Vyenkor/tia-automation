export interface XmlNode {
  name: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  text: string;
  line: number;
  column: number;
}

export class XmlParseError extends Error {
  constructor(
    message: string,
    public readonly line: number,
    public readonly column: number
  ) {
    super(message);
    this.name = 'XmlParseError';
  }
}

export function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((item) => item.name === name);
}

export function children(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((item) => item.name === name) : [];
}

export function descendants(node: XmlNode | undefined, name: string): XmlNode[] {
  const result: XmlNode[] = [];
  const walk = (current: XmlNode) => {
    for (const item of current.children) {
      if (item.name === name) {
        result.push(item);
      }
      walk(item);
    }
  };
  if (node) {
    walk(node);
  }
  return result;
}

export function textOf(node: XmlNode | undefined): string {
  return node ? node.text.trim() : '';
}

export function parseXml(source: string): XmlNode {
  const parser = new Parser(source);
  return parser.parseDocument();
}

class Parser {
  private pos = 0;
  private line = 1;
  private column = 1;

  constructor(private readonly source: string) {
    if (source.charCodeAt(0) === 0xfeff) {
      this.pos = 1;
    }
  }

  parseDocument(): XmlNode {
    const roots: XmlNode[] = [];
    while (this.pos < this.source.length) {
      this.skipWhitespace();
      if (this.pos >= this.source.length) {
        break;
      }
      if (this.source.startsWith('<?', this.pos)) {
        this.skipUntil('?>');
      } else if (this.source.startsWith('<!--', this.pos)) {
        this.skipUntil('-->');
      } else if (this.source.startsWith('<!DOCTYPE', this.pos)) {
        this.skipDoctype();
      } else if (this.source[this.pos] === '<') {
        roots.push(this.parseElement());
      } else {
        this.fail('文档根节点之外存在文本内容');
      }
    }

    if (roots.length === 0) {
      this.fail('XML 为空或不包含根元素');
    }
    return roots[0];
  }

  private parseElement(): XmlNode {
    const startLine = this.line;
    const startColumn = this.column;
    this.expect('<');
    const name = this.readName();
    if (!name) {
      this.fail('无效的元素名称');
    }

    const attributes: Record<string, string> = {};
    for (;;) {
      this.skipWhitespace();
      if (this.source.startsWith('/>', this.pos)) {
        this.advance(2);
        return { name, attributes, children: [], text: '', line: startLine, column: startColumn };
      }
      if (this.source[this.pos] === '>') {
        this.advance(1);
        break;
      }
      const attrName = this.readName();
      if (!attrName) {
        this.fail(`元素 <${name}> 的属性名无效`);
      }
      this.skipWhitespace();
      if (this.source[this.pos] !== '=') {
        this.fail(`属性 ${attrName} 缺少 "="`);
      }
      this.advance(1);
      this.skipWhitespace();
      const quote = this.source[this.pos];
      if (quote !== '"' && quote !== "'") {
        this.fail(`属性 ${attrName} 的值缺少引号`);
      }
      this.advance(1);
      const valueStart = this.pos;
      while (this.pos < this.source.length && this.source[this.pos] !== quote) {
        if (this.source[this.pos] === '<') {
          this.fail(`属性 ${attrName} 的值中包含未转义的 "<"`);
        }
        this.advance(1);
      }
      if (this.pos >= this.source.length) {
        this.fail(`属性 ${attrName} 的值未闭合`);
      }
      const rawValue = this.source.slice(valueStart, this.pos);
      this.advance(1);
      attributes[attrName] = decodeEntities(rawValue, this, startLine);
    }

    const node: XmlNode = {
      name,
      attributes,
      children: [],
      text: '',
      line: startLine,
      column: startColumn,
    };

    for (;;) {
      if (this.pos >= this.source.length) {
        this.fail(`元素 <${name}> 未闭合`, startLine, startColumn);
      }
      if (this.source.startsWith('</', this.pos)) {
        this.advance(2);
        const closeName = this.readName();
        this.skipWhitespace();
        if (this.source[this.pos] !== '>') {
          this.fail(`结束标签 </${closeName}> 缺少 ">"`);
        }
        this.advance(1);
        if (closeName !== name) {
          this.fail(`结束标签 </${closeName}> 与开始标签 <${name}> 不匹配`, startLine, startColumn);
        }
        return node;
      }
      if (this.source.startsWith('<!--', this.pos)) {
        this.skipUntil('-->');
      } else if (this.source.startsWith('<![CDATA[', this.pos)) {
        this.advance(9);
        const end = this.source.indexOf(']]>', this.pos);
        if (end < 0) {
          this.fail('CDATA 段未闭合');
        }
        node.text += this.source.slice(this.pos, end);
        this.advance(end - this.pos + 3);
      } else if (this.source.startsWith('<?', this.pos)) {
        this.skipUntil('?>');
      } else if (this.source[this.pos] === '<') {
        node.children.push(this.parseElement());
      } else {
        const textStart = this.pos;
        while (this.pos < this.source.length && this.source[this.pos] !== '<') {
          this.advance(1);
        }
        const raw = this.source.slice(textStart, this.pos);
        const line = this.line;
        node.text += decodeEntities(raw, this, line);
      }
    }
  }

  private readName(): string {
    const start = this.pos;
    while (this.pos < this.source.length) {
      const ch = this.source[this.pos];
      if (ch === '>' || ch === '/' || ch === '=' || ch === '<' || ch === '"' || ch === "'" || /\s/.test(ch)) {
        break;
      }
      this.advance(1);
    }
    return this.source.slice(start, this.pos);
  }

  private skipWhitespace(): void {
    while (this.pos < this.source.length && /\s/.test(this.source[this.pos])) {
      this.advance(1);
    }
  }

  private skipUntil(marker: string): void {
    const end = this.source.indexOf(marker, this.pos);
    if (end < 0) {
      this.fail(`缺少 ${marker}`);
    }
    this.advance(end - this.pos + marker.length);
  }

  private skipDoctype(): void {
    let depth = 0;
    while (this.pos < this.source.length) {
      const ch = this.source[this.pos];
      if (ch === '<') {
        depth++;
      } else if (ch === '>') {
        depth--;
        this.advance(1);
        if (depth === 0) {
          return;
        }
        continue;
      }
      this.advance(1);
    }
    this.fail('DOCTYPE 未闭合');
  }

  private expect(marker: string): void {
    if (!this.source.startsWith(marker, this.pos)) {
      this.fail(`期望 "${marker}"`);
    }
    this.advance(marker.length);
  }

  private advance(count: number): void {
    for (let i = 0; i < count && this.pos < this.source.length; i++) {
      const ch = this.source[this.pos];
      if (ch === '\n') {
        this.line++;
        this.column = 1;
      } else {
        this.column++;
      }
      this.pos++;
    }
  }

  fail(message: string, line = this.line, column = this.column): never {
    throw new XmlParseError(`${message}（第 ${line} 行，第 ${column} 列）`, line, column);
  }
}

function decodeEntities(text: string, parser: { fail(message: string, line?: number, column?: number): never }, line: number): string {
  if (!text.includes('&')) {
    return text;
  }
  return text.replace(/&([^;]+);/g, (match, entity: string) => {
    switch (entity) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'amp':
        return '&';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
          const code = Number.parseInt(entity.slice(2), 16);
          if (Number.isFinite(code)) {
            return String.fromCodePoint(code);
          }
        } else if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10);
          if (Number.isFinite(code)) {
            return String.fromCodePoint(code);
          }
        }
        parser.fail(`无法识别的实体 ${match}`, line);
      }
    }
  });
}
