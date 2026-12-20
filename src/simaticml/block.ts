import {
  DbBlock,
  DbMember,
  DbSection,
  Diagnostic,
  LadAccess,
  LadBlock,
  LadCallInfo,
  LadNetwork,
  LadPart,
  LadWire,
  ParsedBlock,
  UnsupportedBlock,
} from './model';
import { XmlNode, child, children, descendants, parseXml, textOf } from './xml';

const RECOGNIZED_CONTACTS = new Set(['Contact', 'PContact', 'NContact', 'Contact_P', 'Contact_N']);

const LAD_FLOW_PIN = /^(in\d*|out\d*|pre|en|eno|EN|ENO|IN|Q|QN)$/;

export function isFlowPinName(pin: string): boolean {
  return LAD_FLOW_PIN.test(pin);
}

/** Reads a block's programming language from SimaticML content, with DB type fallback. */
export function detectBlockLanguage(xml: string): string | undefined {
  try {
    const parsed = parseBlockXml(xml);
    const language = parsed.meta.language.trim().toUpperCase();
    if (language) {
      return language;
    }
    if (/DB$/.test(parsed.meta.blockType)) {
      return 'DB';
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function parseBlockXml(xml: string): ParsedBlock {
  const document = parseXml(xml);
  const blockNode = document.children.find((item) => item.name.startsWith('SW.Blocks.'));
  if (!blockNode) {
    throw new BlockStructureError('未找到 SW.Blocks.* 块元素', document.line, document.column);
  }

  const attributeList = child(blockNode, 'AttributeList');
  const blockType = blockNode.name.slice('SW.Blocks.'.length);
  const language = textOf(child(attributeList, 'ProgrammingLanguage'));
  const meta = {
    blockType,
    name: textOf(child(attributeList, 'Name')) || '（未命名）',
    number: textOf(child(attributeList, 'Number')) || undefined,
    language,
    title: multilingualText(blockNode, 'Title'),
    comment: multilingualText(blockNode, 'Comment'),
  };

  if (language.toUpperCase() === 'LAD') {
    const diagnostics: Diagnostic[] = [];
    const objectList = child(blockNode, 'ObjectList');
    const networks: LadNetwork[] = [];
    const compileUnits = children(objectList, 'SW.Blocks.CompileUnit');
    compileUnits.forEach((unit, index) => {
      networks.push(parseNetwork(unit, index + 1));
    });
    const block: LadBlock = { kind: 'lad', meta, networks, diagnostics };
    return block;
  }

  if (language.toUpperCase() === 'DB' || /DB$/.test(blockType)) {
    const diagnostics: Diagnostic[] = [];
    const iface = child(attributeList, 'Interface');
    const sectionsNode = child(iface, 'Sections');
    const sections = sectionsNode ? parseDbSections(sectionsNode) : [];
    if (!sectionsNode) {
      diagnostics.push({
        severity: 'error',
        line: blockNode.line,
        column: blockNode.column,
        message: 'DB 块缺少 Interface/Sections 定义',
      });
    }
    const block: DbBlock = { kind: 'db', meta, sections, diagnostics };
    return block;
  }

  const unsupported: UnsupportedBlock = {
    kind: 'unsupported',
    meta,
    reason: `暂不支持 ${language || blockType} 块的图形预览`,
    diagnostics: [],
  };
  return unsupported;
}

export class BlockStructureError extends Error {
  constructor(
    message: string,
    public readonly line: number,
    public readonly column: number
  ) {
    super(message);
    this.name = 'BlockStructureError';
  }
}

function parseNetwork(unit: XmlNode, index: number): LadNetwork {
  const diagnostics: Diagnostic[] = [];
  const network: LadNetwork = {
    index,
    title: multilingualText(unit, 'Title') ?? '',
    comment: multilingualText(unit, 'Comment') ?? '',
    line: unit.line,
    column: unit.column,
    empty: true,
    accesses: [],
    parts: [],
    wires: [],
    operands: {},
    diagnostics,
  };

  const attributeList = child(unit, 'AttributeList');
  const networkSource = child(attributeList, 'NetworkSource');
  const flgNet = child(networkSource, 'FlgNet');
  if (!flgNet) {
    return network;
  }

  const partsNode = child(flgNet, 'Parts');
  const wiresNode = child(flgNet, 'Wires');
  const uidKinds = new Map<string, string>();
  const accessByUid = new Map<string, LadAccess>();
  const partByUid = new Map<string, LadPart>();

  const registerUid = (uid: string, kind: string, node: XmlNode) => {
    if (!uid) {
      diagnostics.push(errorAt(node, `${kind} 缺少 UId 属性`));
      return;
    }
    const previous = uidKinds.get(uid);
    if (previous) {
      diagnostics.push({
        severity: 'warning',
        line: node.line,
        column: node.column,
        message: `UId=${uid} 重复（已用于${previous}）`,
      });
      return;
    }
    uidKinds.set(uid, kind);
  };

  for (const node of partsNode?.children ?? []) {
    if (node.name === 'Access') {
      const access = parseAccess(node);
      registerUid(access.uid, ' Access', node);
      if (access.uid) {
        accessByUid.set(access.uid, access);
      }
      network.accesses.push(access);
    } else if (node.name === 'Part') {
      const part = parsePart(node, diagnostics);
      registerUid(part.uid, ' Part', node);
      if (part.uid) {
        partByUid.set(part.uid, part);
      }
      network.parts.push(part);
    } else if (node.name === 'Call') {
      const call = parseCall(node, diagnostics);
      registerUid(call.uid, ' Call', node);
      if (call.uid) {
        partByUid.set(call.uid, call);
      }
      network.parts.push(call);
    } else if (node.name !== 'NameCon') {
      diagnostics.push({
        severity: 'warning',
        line: node.line,
        column: node.column,
        message: `Parts 中存在未识别的元素 <${node.name}>`,
      });
    }
  }

  const wireUids = new Set<string>();
  for (const wireNode of children(wiresNode, 'Wire')) {
    const wire = parseWire(wireNode, diagnostics);
    if (wire.uid) {
      if (wireUids.has(wire.uid) || uidKinds.has(wire.uid)) {
        diagnostics.push({
          severity: 'warning',
          line: wireNode.line,
          column: wireNode.column,
          message: `UId=${wire.uid} 重复`,
        });
      } else {
        wireUids.add(wire.uid);
      }
    }
    network.wires.push(wire);
  }

  let hasPowerrail = false;
  for (const wire of network.wires) {
    if (wire.powerrail) {
      hasPowerrail = true;
    }
    const boundAccesses = wire.identConUids
      .map((uid) => accessByUid.get(uid))
      .filter((value): value is LadAccess => value !== undefined);
    for (const uid of wire.identConUids) {
      if (!accessByUid.has(uid)) {
        diagnostics.push({
          severity: 'error',
          line: wire.line,
          column: wire.column,
          message: `Wire UId=${wire.uid} 的 IdentCon 引用了不存在的 Access UId=${uid}`,
        });
      }
    }

    for (const pinRef of wire.nameCons) {
      const part = partByUid.get(pinRef.partUid);
      if (!part) {
        diagnostics.push({
          severity: 'error',
          line: pinRef.line,
          column: pinRef.column,
          message: `Wire UId=${wire.uid} 的 NameCon 引用了不存在的部件 UId=${pinRef.partUid}`,
        });
        continue;
      }

      if (boundAccesses.length > 0) {
        const byPin = (network.operands[part.uid] ??= {});
        const texts = byPin[pinRef.pin] ?? [];
        for (const access of boundAccesses) {
          if (!texts.includes(access.text)) {
            texts.push(access.text);
          }
        }
        byPin[pinRef.pin] = texts;
      }

      if (part.kind === 'call') {
        validateCallPin(part, pinRef.pin, pinRef, diagnostics);
      }
    }

    if (!wire.powerrail && !wire.openConUids.length && !wire.identConUids.length && wire.nameCons.length < 2) {
      diagnostics.push({
        severity: 'warning',
        line: wire.line,
        column: wire.column,
        message: `Wire UId=${wire.uid} 的端点不足`,
      });
    }
  }

  for (const part of network.parts) {
    if (part.kind === 'contact' || part.kind === 'coil') {
      const operand = network.operands[part.uid]?.['operand'];
      if (!operand || operand.length === 0) {
        diagnostics.push({
          severity: 'error',
          line: part.line,
          column: part.column,
          message: `${part.rawName} (UId=${part.uid}) 缺少操作数（operand 未连接到 Access）`,
        });
      }
    }
  }

  if (network.parts.length > 0 && !hasPowerrail) {
    diagnostics.push({
      severity: 'error',
      line: flgNet.line,
      column: flgNet.column,
      message: '程序段缺少电源轨（Powerrail）',
    });
  }

  network.empty = network.parts.length === 0 && network.wires.length === 0;
  return network;
}

function parsePart(node: XmlNode, diagnostics: Diagnostic[]): LadPart {
  const rawName = node.attributes['Name'] ?? '';
  const templateValues: Record<string, string> = {};
  let negated = false;
  let instance: string | undefined;

  for (const item of node.children) {
    if (item.name === 'Negated' && item.attributes['Name'] === 'operand') {
      negated = true;
    } else if (item.name === 'TemplateValue') {
      templateValues[item.attributes['Name'] ?? ''] = textOf(item);
    }
  }
  const instanceNode = node.children.find((item) => item.name === 'Instance') ?? descendants(node, 'Instance')[0];
  if (instanceNode) {
    instance = instanceName(instanceNode);
  }
  const commentNode = child(node, 'Comment');
  const comment = commentNode ? collectText(commentNode).replace(/\s+/g, ' ').trim() : undefined;

  let kind: LadPart['kind'] = 'box';
  if (RECOGNIZED_CONTACTS.has(rawName)) {
    kind = 'contact';
  } else if (rawName.endsWith('Coil')) {
    kind = 'coil';
  } else if (/Contact$/.test(rawName)) {
    kind = 'contact';
    diagnostics.push({
      severity: 'warning',
      line: node.line,
      column: node.column,
      message: `未识别的触点类型 ${rawName}，按普通触点显示`,
    });
  }

  return {
    uid: node.attributes['UId'] ?? '',
    kind,
    rawName,
    name: rawName,
    negated,
    instance,
    callInfo: undefined,
    templateValues,
    comment: comment || undefined,
    line: node.line,
    column: node.column,
  };
}

function collectText(node: XmlNode): string {
  let text = node.text;
  for (const item of node.children) {
    text += ' ' + collectText(item);
  }
  return text;
}

function parseCall(node: XmlNode, diagnostics: Diagnostic[]): LadPart {
  const callInfoNode = child(node, 'CallInfo');
  let callInfo: LadCallInfo = { name: '', blockType: '', parameters: [] };
  if (!callInfoNode) {
    diagnostics.push(errorAt(node, 'Call 缺少 CallInfo'));
  } else {
    const parameters = children(callInfoNode, 'Parameter').map((param) => ({
      name: param.attributes['Name'] ?? '',
      section: param.attributes['Section'] ?? '',
      type: param.attributes['Type'],
    }));
    const instanceNode = child(callInfoNode, 'Instance') ?? descendants(callInfoNode, 'Instance')[0];
    callInfo = {
      name: callInfoNode.attributes['Name'] ?? '',
      blockType: callInfoNode.attributes['BlockType'] ?? '',
      instance: instanceNode ? instanceName(instanceNode) : undefined,
      parameters,
    };
    if (!callInfo.name) {
      diagnostics.push(errorAt(node, 'CallInfo 缺少 Name'));
    }
  }
  const callCommentNode = child(node, 'Comment');
  const callComment = callCommentNode ? collectText(callCommentNode).replace(/\s+/g, ' ').trim() : undefined;

  return {
    uid: node.attributes['UId'] ?? '',
    kind: 'call',
    rawName: 'Call',
    name: callInfo.name || 'Call',
    negated: false,
    instance: callInfo.instance,
    callInfo,
    templateValues: {},
    comment: callComment || undefined,
    line: node.line,
    column: node.column,
  };
}

function validateCallPin(part: LadPart, pin: string, at: { line: number; column: number }, diagnostics: Diagnostic[]): void {
  const info = part.callInfo;
  if (!info) {
    return;
  }
  if (pin === 'en' || pin === 'eno') {
    return;
  }
  if (!info.parameters.some((param) => param.name === pin)) {
    diagnostics.push({
      severity: 'error',
      line: at.line,
      column: at.column,
      message: `调用 ${part.name} 的引脚 ${pin} 未在 CallInfo/Parameter 中声明`,
    });
  }
}

function instanceName(node: XmlNode): string {
  const components = children(child(node, 'Components') ?? node, 'Component').map((item) => item.attributes['Name'] ?? '');
  return components.filter(Boolean).join('.');
}

function parseAccess(node: XmlNode): LadAccess {
  return {
    uid: node.attributes['UId'] ?? '',
    scope: node.attributes['Scope'] ?? '',
    text: formatAccess(node),
    line: node.line,
    column: node.column,
  };
}

export function formatAccess(node: XmlNode): string {
  const scope = node.attributes['Scope'] ?? '';
  const symbol = child(node, 'Symbol');
  if (symbol) {
    const names = children(symbol, 'Component').map(componentText).filter(Boolean);
    const text = names.join('.');
    return scope === 'LocalVariable' || scope === 'LocalConstant' ? `#${text}` : text;
  }

  const constant = child(node, 'Constant');
  if (constant) {
    const value = textOf(child(constant, 'ConstantValue'));
    if (value) {
      return value;
    }
    if (constant.attributes['Name']) {
      return constant.attributes['Name'];
    }
    const name = textOf(child(constant, 'Name'));
    if (name) {
      return name;
    }
    return textOf(constant);
  }

  const directComponents = children(node, 'Component').map(componentText).filter(Boolean);
  if (directComponents.length > 0) {
    return directComponents.join('.');
  }
  return textOf(node) || scope;
}

function componentText(node: XmlNode): string {
  let text = node.attributes['Name'] ?? '';
  for (const item of node.children) {
    if (item.name === 'Access') {
      text += `[${formatAccess(item)}]`;
    }
  }
  return text;
}

function parseWire(node: XmlNode, diagnostics: Diagnostic[]): LadWire {
  const wire: LadWire = {
    uid: node.attributes['UId'] ?? '',
    powerrail: false,
    openConUids: [],
    identConUids: [],
    nameCons: [],
    line: node.line,
    column: node.column,
  };

  for (const endpoint of node.children) {
    switch (endpoint.name) {
      case 'Powerrail':
        wire.powerrail = true;
        break;
      case 'OpenCon':
      case 'Openbranch':
        wire.openConUids.push(endpoint.attributes['UId'] ?? '');
        break;
      case 'IdentCon':
        wire.identConUids.push(endpoint.attributes['UId'] ?? '');
        break;
      case 'NameCon':
        wire.nameCons.push({
          partUid: endpoint.attributes['UId'] ?? '',
          pin: endpoint.attributes['Name'] ?? '',
          line: endpoint.line,
          column: endpoint.column,
        });
        break;
      default:
        diagnostics.push({
          severity: 'warning',
          line: endpoint.line,
          column: endpoint.column,
          message: `Wire UId=${wire.uid} 中存在未识别的端点 <${endpoint.name}>`,
        });
    }
  }
  return wire;
}

function parseDbSections(sectionsNode: XmlNode): DbSection[] {
  return children(sectionsNode, 'Section').map((section) => ({
    name: section.attributes['Name'] ?? '',
    members: children(section, 'Member').map(parseDbMember),
  }));
}

function parseDbMember(node: XmlNode): DbMember {
  const member: DbMember = {
    name: node.attributes['Name'] ?? '',
    datatype: node.attributes['Datatype'] ?? '',
    remanence: node.attributes['Remanence'],
    accessibility: node.attributes['Accessibility'],
    line: node.line,
    column: node.column,
    children: [],
  };

  const startValue = textOf(child(node, 'StartValue'));
  if (startValue) {
    member.startValue = startValue;
  }

  const comment = child(node, 'Comment');
  if (comment) {
    member.comment = pickMultiLanguageText(children(comment, 'MultiLanguageText'));
  }

  const directChildren = children(node, 'Member').map(parseDbMember);
  if (directChildren.length > 0) {
    member.children.push({ name: '', members: directChildren });
  }

  const nested = child(node, 'Sections');
  if (nested) {
    member.children.push(...parseDbSections(nested));
  }
  return member;
}

function multilingualText(owner: XmlNode, compositionName: string): string | undefined {
  const objectList = child(owner, 'ObjectList');
  const texts = children(objectList, 'MultilingualText').filter(
    (item) => item.attributes['CompositionName'] === compositionName
  );
  for (const textNode of texts) {
    const items: XmlNode[] = [];
    for (const list of children(textNode, 'ObjectList')) {
      items.push(...children(list, 'MultilingualTextItem'));
    }
    const pairs = items.map((item) => {
      const attrs = child(item, 'AttributeList');
      return {
        culture: textOf(child(attrs, 'Culture')),
        text: textOf(child(attrs, 'Text')),
      };
    });
    const picked = pickCulture(pairs);
    if (picked) {
      return picked;
    }
  }
  return undefined;
}

function pickMultiLanguageText(nodes: XmlNode[]): string | undefined {
  return pickCulture(
    nodes.map((node) => ({
      culture: node.attributes['Lang'] ?? '',
      text: textOf(node),
    }))
  );
}

function pickCulture(pairs: Array<{ culture: string; text: string }>): string | undefined {
  for (const preferred of ['zh-CN', 'en-US']) {
    const hit = pairs.find((pair) => pair.culture === preferred && pair.text);
    if (hit) {
      return hit.text;
    }
  }
  const first = pairs.find((pair) => pair.text);
  return first?.text;
}

function errorAt(node: XmlNode, message: string): Diagnostic {
  return { severity: 'error', line: node.line, column: node.column, message };
}
