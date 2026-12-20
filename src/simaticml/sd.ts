import {
  BlockMeta,
  Diagnostic,
  LadBlock,
  LadCallInfo,
  LadNetwork,
  LadPart,
  LadPinRef,
  LadWire,
} from './model';

/**
 * Parser for SIMATIC SD source documents (.s7dcl + .s7res) as exported by
 * TIA Portal V20+ / Openness ExportAsDocuments. LAD networks are converted into
 * the same LadNetwork model used by the SimaticML XML renderer.
 */

const KNOWN_BOX_INSTRUCTIONS = new Set([
  'MOVE', 'ADD', 'SUB', 'MUL', 'DIV', 'MOD', 'INC', 'DEC', 'NEG', 'ABS', 'CALCULATE', 'CONVERT', 'CONV',
  'AND', 'XOR', 'INVERT', 'SHL', 'SHR', 'ROL', 'ROR', 'MIN', 'MAX', 'LIMIT', 'SEL', 'MUX', 'DEMUX',
  'SQR', 'SQRT', 'EXP', 'LN', 'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN', 'TRUNC', 'ROUND', 'CEIL', 'FLOOR',
  'FILLBLOCKI', 'MOVEBLOCKI', 'CHARS_TO_STRG', 'RCV_PTP',
  'SCALE_X', 'NORM_X', 'TON', 'TOF', 'TP', 'TONR', 'CTU', 'CTD', 'CTUD', 'PBOX', 'NBOX',
]);

interface Token {
  type: 'word' | 'operand' | 'string' | 'char' | 'wire' | 'symbol' | 'attrs';
  text: string;
  start: number;
  end: number;
  line: number;
  column: number;
}

export function parseS7Res(text: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!text) {
    return map;
  }
  const entries = new Map<string, Record<string, string>>();
  let current: Record<string, string> | undefined;
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine;
    const idMatch = line.match(/^\s*-\s*id\s*:\s*(.+?)\s*$/);
    if (idMatch) {
      const id = stripQuotes(idMatch[1]);
      current = {};
      entries.set(id, current);
      continue;
    }
    if (current) {
      const kv = line.match(/^\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (kv) {
        current[kv[1]] = stripQuotes(kv[2].trim());
      }
    }
  }
  for (const [id, texts] of entries) {
    const picked =
      texts['zh-CN'] ??
      texts['zh'] ??
      texts['en-US'] ??
      texts['en'] ??
      Object.values(texts).find((value) => value.length > 0);
    if (picked) {
      map.set(id, picked);
    }
  }
  return map;
}

export function parseSdSource(text: string, resourceText?: string): LadBlock {
  const tokens = lex(text);
  const resources = parseS7Res(resourceText);
  const diagnostics: Diagnostic[] = [];
  let headerAttrs: Record<string, string> = {};
  let index = 0;
  while (tokens[index]?.type === 'attrs') {
    headerAttrs = { ...headerAttrs, ...parseAttributes(tokens[index].text) };
    index++;
  }

  let blockKeyword = '';
  let blockType = 'FB';
  let name = '（未命名）';
  const header = tokens[index];
  if (header?.type === 'word') {
    blockKeyword = header.text.toUpperCase();
    blockType =
      blockKeyword === 'FUNCTION'
        ? 'FC'
        : blockKeyword === 'FUNCTION_BLOCK'
          ? 'FB'
          : blockKeyword === 'ORGANIZATION_BLOCK'
            ? 'OB'
            : blockKeyword === 'DATA_BLOCK'
              ? 'DB'
              : blockKeyword;
    index++;
    const nameToken = tokens[index];
    if (nameToken) {
      name = stripQuotes(nameToken.text);
      index++;
    }
    // Skip return type or inheritance clause until the next structural token.
    while (index < tokens.length) {
      const token = tokens[index];
      if (token.type === 'attrs' || token.type === 'word') {
        const upper = token.text.toUpperCase();
        if (token.type === 'attrs' || upper.startsWith('VAR') || upper === 'NETWORK' || upper.startsWith('END_')) {
          break;
        }
      }
      index++;
    }
  }

  const preferredLanguage =
    headerAttrs['S7_PreferredLanguage'] ?? headerAttrs['S7_EditorMode'] ?? '';
  const meta: BlockMeta = {
    blockType,
    name,
    number: headerAttrs['S7_BlockNumber'] ? resolveMlc(headerAttrs['S7_BlockNumber'], resources) : undefined,
    language: preferredLanguage || 'LAD',
    title: headerAttrs['S7_BlockTitle'] ? resolveMlc(headerAttrs['S7_BlockTitle'], resources) : undefined,
    comment: headerAttrs['S7_BlockComment'] ? resolveMlc(headerAttrs['S7_BlockComment'], resources) : undefined,
  };

  const networks: LadNetwork[] = [];
  let pendingAttrs: Record<string, string> = {};
  while (index < tokens.length) {
    const token = tokens[index];
    if (token.type === 'attrs') {
      pendingAttrs = { ...pendingAttrs, ...parseAttributes(token.text) };
      index++;
      continue;
    }
    if (token.type === 'word') {
      const upper = token.text.toUpperCase();
      if (upper.startsWith('VAR')) {
        index++;
        while (index < tokens.length && !(tokens[index].type === 'word' && tokens[index].text.toUpperCase() === 'END_VAR')) {
          index++;
        }
        index++;
        continue;
      }
      if (upper === 'NETWORK') {
        let end = index + 1;
        while (end < tokens.length && !(tokens[end].type === 'word' && tokens[end].text.toUpperCase() === 'END_NETWORK')) {
          end++;
        }
        const bodyStart = token.end;
        const bodyEnd = end < tokens.length ? tokens[end].start : text.length;
        const bodyText = text.slice(bodyStart, bodyEnd);
        const bodyTokens = tokens.slice(index + 1, end);
        const language = (
          pendingAttrs['S7_Language'] ??
          preferredLanguage ??
          ''
        ).toUpperCase();
        const title = pendingAttrs['S7_NetworkTitle']
          ? resolveMlc(pendingAttrs['S7_NetworkTitle'], resources)
          : '';
        const comment = pendingAttrs['S7_NetworkComment']
          ? resolveMlc(pendingAttrs['S7_NetworkComment'], resources)
          : '';
        networks.push(
          parseNetwork(bodyTokens, bodyText, text, language, title, comment, networks.length + 1, resources, diagnostics)
        );
        pendingAttrs = {};
        index = end < tokens.length ? end + 1 : tokens.length;
        continue;
      }
      if (upper.startsWith('END_')) {
        break;
      }
    }
    index++;
  }

  if (!preferredLanguage && networks.length > 0) {
    const first = networks.find((network) => network.code === undefined);
    meta.language = first ? 'LAD' : networks[0].code !== undefined ? 'SCL' : preferredLanguage;
  }

  return { kind: 'lad', meta, networks, diagnostics };
}

function parseNetwork(
  tokens: Token[],
  bodyText: string,
  source: string,
  language: string,
  title: string,
  comment: string,
  index: number,
  resources: Map<string, string>,
  diagnostics: Diagnostic[]
): LadNetwork {
  const hasRung = tokens.some((token) => token.type === 'word' && token.text.toUpperCase() === 'RUNG');
  const isLadder = language === 'LAD' || (language === '' && hasRung);
  const base: LadNetwork = {
    index,
    title,
    comment,
    line: tokens[0]?.line ?? 1,
    column: tokens[0]?.column ?? 1,
    empty: false,
    language: language || (isLadder ? 'LAD' : ''),
    accesses: [],
    parts: [],
    wires: [],
    operands: {},
    diagnostics: [],
  };
  if (!isLadder) {
    return { ...base, code: bodyText.trim() };
  }

  const parts: LadPart[] = [];
  const operands: Record<string, Record<string, string[]>> = {};
  const wireRecords = new Map<string, { key: string; powerrail: boolean; nameCons: LadPinRef[] }>();
  const ensureWire = (key: string) => {
    let record = wireRecords.get(key);
    if (!record) {
      record = { key, powerrail: key === 'powerrail', nameCons: [] };
      wireRecords.set(key, record);
    }
    if (key === 'powerrail') {
      record.powerrail = true;
    }
    return record;
  };
  const addEnd = (wireKey: string, partUid: string, pin: string, at: Token) => {
    ensureWire(wireKey).nameCons.push({ partUid, pin, line: at.line, column: at.column });
  };
  let partSeq = 0;
  let autoWireSeq = 0;
  const nextAutoWire = () => `__w${++autoWireSeq}`;

  let cursor = 0;
  while (cursor < tokens.length) {
    const token = tokens[cursor];
    if (!(token.type === 'word' && token.text.toUpperCase() === 'RUNG')) {
      cursor++;
      continue;
    }
    cursor++;
    let rungInputWire = 'powerrail';
    if (tokens[cursor]?.type === 'wire') {
      rungInputWire = tokens[cursor].text;
      cursor++;
    }
    let currentInWire = rungInputWire;
    let pendingOutput: { uid: string; pin: string } | undefined;
    let pendingTemplates: Record<string, string> = {};

    while (cursor < tokens.length && !(tokens[cursor].type === 'word' && tokens[cursor].text.toUpperCase() === 'END_RUNG')) {
      const current = tokens[cursor];
      if (current.type === 'attrs') {
        pendingTemplates = { ...pendingTemplates, ...parseTemplates(current.text) };
        cursor++;
        continue;
      }
      if (current.type === 'wire') {
        if (pendingOutput) {
          addEnd(current.text, pendingOutput.uid, pendingOutput.pin, current);
          pendingOutput = undefined;
        }
        currentInWire = current.text;
        cursor++;
        continue;
      }
      const element = tryParseElement(tokens, cursor, source);
      if (!element) {
        cursor++;
        continue;
      }
      cursor = element.nextIndex;
      if (pendingOutput) {
        const auto = nextAutoWire();
        addEnd(auto, pendingOutput.uid, pendingOutput.pin, current);
        pendingOutput = undefined;
        currentInWire = auto;
      }
      const created = createElement(
        element,
        String(++partSeq),
        pendingTemplates,
        tokens,
        diagnostics,
        resources,
        current
      );
      pendingTemplates = {};
      if (!created) {
        continue;
      }
      const part = created.part;
      parts.push(part);
      if (Object.keys(created.operands).length > 0) {
        operands[part.uid] = created.operands;
      }
      const inputWire = created.inputWire ?? currentInWire;
      if (created.inputPin) {
        addEnd(inputWire, part.uid, created.inputPin, current);
      }
      if (created.outputWire) {
        if (created.outputPin) {
          addEnd(created.outputWire, part.uid, created.outputPin, current);
        }
      } else if (created.outputPin) {
        pendingOutput = { uid: part.uid, pin: created.outputPin };
      }
    }

    let outputLabel: string | undefined;
    if (cursor < tokens.length && tokens[cursor].type === 'word' && tokens[cursor].text.toUpperCase() === 'END_RUNG') {
      cursor++;
      if (tokens[cursor]?.type === 'wire') {
        outputLabel = tokens[cursor].text;
        cursor++;
      }
    }
    if (pendingOutput && outputLabel) {
      addEnd(outputLabel, pendingOutput.uid, pendingOutput.pin, token);
    }
  }

  const wires: LadWire[] = [];
  for (const record of wireRecords.values()) {
    if (!record.powerrail && record.nameCons.length === 0) {
      continue;
    }
    wires.push({
      uid: record.key,
      powerrail: record.powerrail,
      openConUids: [],
      identConUids: [],
      nameCons: record.nameCons,
      line: 1,
      column: 1,
    });
  }

  return {
    ...base,
    empty: parts.length === 0 && wires.length === 0,
    parts,
    wires,
    operands,
  };
}

interface SdArg {
  name?: string;
  direction?: ':=' | '=>';
  value: string;
}

interface SdElement {
  name: string;
  instance?: string;
  args: SdArg[];
  nextIndex: number;
  line: number;
  column: number;
}

function tryParseElement(tokens: Token[], index: number, source: string): SdElement | undefined {
  const first = tokens[index];
  if (!first) {
    return undefined;
  }
  // #Instance.Name( ... )
  if (
    (first.type === 'operand' || first.type === 'string') &&
    tokens[index + 1]?.type === 'symbol' &&
    tokens[index + 1].text === '.' &&
    tokens[index + 2]?.type === 'word' &&
    tokens[index + 3]?.type === 'symbol' &&
    tokens[index + 3].text === '('
  ) {
    const args = parseArgs(tokens, index + 3, source);
    return {
      name: tokens[index + 2].text,
      instance: cleanInstance(first.text),
      args: args.args,
      nextIndex: args.nextIndex,
      line: first.line,
      column: first.column,
    };
  }
  // Name( ... ) — identifier or quoted block name
  if (
    (first.type === 'word' || first.type === 'string') &&
    tokens[index + 1]?.type === 'symbol' &&
    tokens[index + 1].text === '('
  ) {
    if (first.type === 'word' && ['IF', 'FOR', 'WHILE', 'CASE', 'RETURN'].includes(first.text.toUpperCase())) {
      return undefined;
    }
    const args = parseArgs(tokens, index + 1, source);
    return {
      name: first.type === 'string' ? stripQuotes(first.text) : first.text,
      args: args.args,
      nextIndex: args.nextIndex,
      line: first.line,
      column: first.column,
    };
  }
  return undefined;
}

function parseArgs(tokens: Token[], openIndex: number, source: string): { args: SdArg[]; nextIndex: number } {
  let depth = 0;
  let closeIndex = tokens.length;
  for (let i = openIndex; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === 'symbol' && token.text === '(') {
      depth++;
    } else if (token.type === 'symbol' && token.text === ')') {
      depth--;
      if (depth === 0) {
        closeIndex = i;
        break;
      }
    }
  }
  const inner = tokens.slice(openIndex + 1, closeIndex);
  const chunks: Token[][] = [];
  let current: Token[] = [];
  let innerDepth = 0;
  for (const token of inner) {
    if (token.type === 'symbol' && token.text === '(') {
      innerDepth++;
    } else if (token.type === 'symbol' && token.text === ')') {
      innerDepth--;
    }
    if (token.type === 'symbol' && token.text === ',' && innerDepth === 0) {
      chunks.push(current);
      current = [];
      continue;
    }
    current.push(token);
  }
  if (current.length > 0) {
    chunks.push(current);
  }

  const args: SdArg[] = [];
  for (const chunk of chunks) {
    if (chunk.length === 0) {
      continue;
    }
    const nameToken = chunk[0];
    const opToken = chunk[1];
    if (
      (nameToken.type === 'word' || nameToken.type === 'string') &&
      opToken?.type === 'symbol' &&
      (opToken.text === ':=' || opToken.text === '=>')
    ) {
      const value =
        chunk.length > 2
          ? source
              .slice(chunk[2].start, chunk[chunk.length - 1].end)
              .replace(/\s+/g, ' ')
              .trim()
          : '';
      args.push({ name: stripQuotes(nameToken.text), direction: opToken.text, value });
    } else {
      const value = source
        .slice(chunk[0].start, chunk[chunk.length - 1].end)
        .replace(/\s+/g, ' ')
        .trim();
      args.push({ value });
    }
  }
  return { args, nextIndex: Math.min(tokens.length, closeIndex + 1) };
}

function createElement(
  element: SdElement,
  uid: string,
  templates: Record<string, string>,
  tokens: Token[],
  diagnostics: Diagnostic[],
  resources: Map<string, string>,
  at: Token
): {
  part: LadPart;
  operands: Record<string, string[]>;
  inputPin?: string;
  outputPin?: string;
  inputWire?: string;
  outputWire?: string;
} | undefined {
  void tokens;
  const rawName = element.name;
  const upper = rawName.toUpperCase();
  const line = element.line ?? at.line;
  const column = element.column ?? at.column;
  const base = {
    uid,
    negated: false,
    templateValues: templates,
    line,
    column,
  };

  const operands: Record<string, string[]> = {};
  const setOperand = (pin: string, value: string) => {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      operands[pin] = [trimmed];
    }
  };

  // Contacts and coils.
  const contactMap: Record<string, { rawName: string; negated: boolean }> = {
    CONTACT: { rawName: 'Contact', negated: false },
    I_CONTACT: { rawName: 'Contact', negated: true },
    P_CONTACT: { rawName: 'PContact', negated: false },
    N_CONTACT: { rawName: 'NContact', negated: false },
    P_N_CONTACT: { rawName: 'Contact', negated: false },
  };
  if (upper === 'COIL' || upper === 'I_COIL' || /^[SRPN]_COIL$/.test(upper) || /^(SET|RESET)_COIL$/.test(upper)) {
    const raw =
      /^S(_COIL|ET_COIL)$/.test(upper)
        ? 'SCoil'
        : /^R(_COIL|ESET_COIL)$/.test(upper)
          ? 'RCoil'
          : upper === 'P_COIL'
            ? 'PCoil'
            : upper === 'N_COIL'
              ? 'NCoil'
              : 'Coil';
    const part: LadPart = {
      ...base,
      kind: 'coil',
      rawName: raw,
      name: raw,
      negated: upper === 'I_COIL',
      instance: undefined,
      callInfo: undefined,
    };
    const first = element.args[0];
    if (first) {
      const value = first.name && first.name.toLowerCase() === 'operand' ? first.value : first.name ? '' : first.value;
      setOperand('operand', value);
    }
    return { part, operands, inputPin: 'in', outputPin: 'out' };
  }
  if (contactMap[upper]) {
    const mapped = contactMap[upper];
    const part: LadPart = {
      ...base,
      kind: 'contact',
      rawName: mapped.rawName,
      name: mapped.rawName,
      negated: mapped.negated,
      instance: undefined,
      callInfo: undefined,
    };
    for (const arg of element.args) {
      if (arg.name) {
        if (arg.name.toLowerCase() === 'operand') {
          setOperand('operand', arg.value);
        } else if (arg.name.toLowerCase() === 'bit') {
          setOperand('bit', arg.value);
        }
      } else if (!operands['operand']) {
        setOperand('operand', arg.value);
      } else {
        setOperand('bit', arg.value);
      }
    }
    return { part, operands, inputPin: 'in', outputPin: 'out' };
  }

  const compareMap: Record<string, string> = {
    EQ_CONTACT: 'Eq',
    NE_CONTACT: 'Ne',
    GT_CONTACT: 'Gt',
    GE_CONTACT: 'Ge',
    LT_CONTACT: 'Lt',
    LE_CONTACT: 'Le',
  };
  if (compareMap[upper]) {
    const raw = compareMap[upper];
    const part: LadPart = {
      ...base,
      kind: 'box',
      rawName: raw,
      name: raw,
      negated: false,
      instance: undefined,
      callInfo: undefined,
    };
    element.args.forEach((arg, index) => {
      const pin = arg.name ?? (index === 0 ? 'in1' : 'in2');
      setOperand(pin, arg.value);
    });
    return { part, operands, inputPin: 'pre', outputPin: 'out' };
  }
  if (upper === 'NOT' || upper === 'INVERT') {
    const raw = upper === 'NOT' ? 'Not' : 'Invert';
    const part: LadPart = {
      ...base,
      kind: 'box',
      rawName: raw,
      name: raw,
      negated: false,
      instance: undefined,
      callInfo: undefined,
    };
    return { part, operands, inputPin: upper === 'NOT' ? 'pre' : 'en', outputPin: upper === 'NOT' ? 'out' : 'eno' };
  }
  if (upper === 'P_TRIG' || upper === 'PBOX') {
    const part: LadPart = {
      ...base,
      kind: 'box',
      rawName: 'PBox',
      name: 'PBox',
      negated: false,
      instance: element.instance,
      callInfo: undefined,
    };
    return { part, operands, inputPin: 'in', outputPin: 'out' };
  }
  if (upper === 'N_TRIG' || upper === 'NBOX') {
    const part: LadPart = {
      ...base,
      kind: 'box',
      rawName: 'NBox',
      name: 'NBox',
      negated: false,
      instance: element.instance,
      callInfo: undefined,
    };
    return { part, operands, inputPin: 'in', outputPin: 'out' };
  }

  // Known boxes and generic calls.
  const isKnownBox = KNOWN_BOX_INSTRUCTIONS.has(upper);
  const hasNamedArgs = element.args.some((arg) => Boolean(arg.name));
  const isCall = !isKnownBox && (Boolean(element.instance) || hasNamedArgs);
  let inputPin: string;
  let outputPin: string;
  if (isKnownBox) {
    if (upper === 'TON' || upper === 'TOF' || upper === 'TP' || upper === 'TONR') {
      inputPin = 'IN';
      outputPin = 'Q';
    } else if (upper === 'CTU') {
      inputPin = 'CU';
      outputPin = 'Q';
    } else if (upper === 'CTD') {
      inputPin = 'CD';
      outputPin = 'Q';
    } else if (upper === 'CTUD') {
      inputPin = 'CU';
      outputPin = 'QU';
    } else {
      inputPin = 'en';
      outputPin = 'eno';
    }
  } else {
    inputPin = 'en';
    outputPin = 'eno';
  }

  let inputWire: string | undefined;
  let outputWire: string | undefined;
  const parameters: Array<{ name: string; section: string; type?: string }> = [];
  for (const arg of element.args) {
    if (!arg.name) {
      continue;
    }
    const lower = arg.name.toLowerCase();
    if ((lower === 'en' || lower === 'eno') && arg.value.startsWith('wire#')) {
      const label = arg.value.slice('wire#'.length);
      if (lower === 'en') {
        inputWire = label;
      } else {
        outputWire = label;
      }
      continue;
    }
    if (isCall) {
      parameters.push({ name: arg.name, section: arg.direction === '=>' ? 'Output' : 'Input' });
    }
    setOperand(arg.name, resolveMlc(arg.value, resources));
  }

  let callInfo: LadCallInfo | undefined;
  if (isCall) {
    callInfo = {
      name: rawName,
      blockType: '',
      instance: element.instance,
      parameters,
    };
  }
  const part: LadPart = {
    ...base,
    kind: isCall ? 'call' : 'box',
    rawName: isCall ? 'Call' : rawName,
    name: isCall ? rawName : rawName,
    negated: false,
    instance: element.instance,
    callInfo,
  };
  if (!isKnownBox && !isCall && !hasNamedArgs) {
    diagnostics.push({
      severity: 'warning',
      line,
      column,
      message: `SD 文档中的指令 ${rawName} 将按通用功能框显示`,
    });
  }
  return { part, operands, inputPin, outputPin, inputWire, outputWire };
}

function lex(source: string): Token[] {
  const tokens: Token[] = [];
  let pos = 0;
  let line = 1;
  let column = 1;
  const length = source.length;

  const advance = (count: number) => {
    for (let i = 0; i < count && pos < length; i++) {
      if (source[pos] === '\n') {
        line++;
        column = 1;
      } else {
        column++;
      }
      pos++;
    }
  };
  const push = (type: Token['type'], start: number, end: number, startLine: number, startColumn: number, text?: string) => {
    tokens.push({
      type,
      text: text ?? source.slice(start, end),
      start,
      end,
      line: startLine,
      column: startColumn,
    });
  };

  if (source.charCodeAt(0) === 0xfeff) {
    advance(1);
  }
  while (pos < length) {
    const ch = source[pos];
    if (/\s/.test(ch)) {
      advance(1);
      continue;
    }
    if (source.startsWith('//', pos)) {
      while (pos < length && source[pos] !== '\n') {
        advance(1);
      }
      continue;
    }
    if (source.startsWith('(*', pos)) {
      const end = source.indexOf('*)', pos + 2);
      advance(end < 0 ? length - pos : end + 2 - pos);
      continue;
    }
    if (source.startsWith('/*', pos)) {
      const end = source.indexOf('*/', pos + 2);
      advance(end < 0 ? length - pos : end + 2 - pos);
      continue;
    }
    const start = pos;
    const startLine = line;
    const startColumn = column;
    if (ch === '{') {
      let depth = 0;
      let quote = '';
      while (pos < length) {
        const c = source[pos];
        if (quote) {
          if (c === quote) {
            quote = '';
          }
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === '{') {
          depth++;
        } else if (c === '}') {
          depth--;
          if (depth === 0) {
            advance(1);
            break;
          }
        }
        advance(1);
      }
      const inner = source.slice(start + 1, pos - 1);
      push('attrs', start, pos, startLine, startColumn, inner);
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      advance(1);
      while (pos < length) {
        if (source[pos] === quote) {
          if (source[pos + 1] === quote) {
            advance(2);
            continue;
          }
          advance(1);
          break;
        }
        if (source[pos] === '\\' && pos + 1 < length) {
          advance(2);
          continue;
        }
        advance(1);
      }
      push(quote === '"' ? 'string' : 'char', start, pos, startLine, startColumn);
      continue;
    }
    if (source.startsWith('wire#', pos)) {
      const match = source.slice(pos + 5).match(/^[A-Za-z_][A-Za-z0-9_]*/);
      if (match) {
        advance(5 + match[0].length);
        push('wire', start, pos, startLine, startColumn, match[0]);
        continue;
      }
    }
    if (ch === '#') {
      if (source[pos + 1] === '"') {
        advance(2);
        while (pos < length) {
          if (source[pos] === '"') {
            if (source[pos + 1] === '"') {
              advance(2);
              continue;
            }
            advance(1);
            break;
          }
          advance(1);
        }
        push('operand', start, pos, startLine, startColumn);
        continue;
      }
      const match = source.slice(pos + 1).match(/^[A-Za-z_][A-Za-z0-9_]*/);
      if (match) {
        advance(1 + match[0].length);
        push('operand', start, pos, startLine, startColumn);
        continue;
      }
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = pos;
      while (end < length && /[A-Za-z0-9_]/.test(source[end])) {
        end++;
      }
      if (source[end] === '#') {
        end++;
        while (end < length && /[A-Za-z0-9_]/.test(source[end])) {
          end++;
        }
      }
      advance(end - pos);
      push('word', start, pos, startLine, startColumn);
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let end = pos;
      while (end < length && /[0-9A-Za-z_#]/.test(source[end])) {
        end++;
      }
      if (source[end] === '.') {
        end++;
        while (end < length && /[0-9]/.test(source[end])) {
          end++;
        }
      }
      advance(end - pos);
      push('word', start, pos, startLine, startColumn);
      continue;
    }
    const two = source.slice(pos, pos + 2);
    if (two === ':=' || two === '=>') {
      advance(2);
      push('symbol', start, pos, startLine, startColumn);
      continue;
    }
    advance(1);
    push('symbol', start, pos, startLine, startColumn);
  }
  return tokens;
}

function parseAttributes(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  const pattern = /([A-Za-z0-9_]+)\s*:=\s*("(?:[^"]|"")*"|'(?:[^']|'')*'|[^;\n}]+)/g;
  for (const match of text.matchAll(pattern)) {
    result[match[1]] = stripQuotes(match[2].trim());
  }
  return result;
}

function parseTemplates(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  const raw = parseAttributes(text)['S7_Templates'];
  if (!raw) {
    return result;
  }
  for (const item of raw.split(';')) {
    const match = item.match(/^\s*([A-Za-z0-9_]+)\s*:=\s*(.+?)\s*$/);
    if (match) {
      result[match[1]] = stripQuotes(match[2].trim());
    }
  }
  return result;
}

function resolveMlc(value: string, resources: Map<string, string>): string {
  const trimmed = value.trim();
  if (/^MLC_[0-9A-Za-z_]+$/.test(trimmed)) {
    return resources.get(trimmed) ?? trimmed;
  }
  return trimmed;
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function cleanInstance(value: string): string {
  return stripQuotes(value.replace(/^#/, ''));
}
