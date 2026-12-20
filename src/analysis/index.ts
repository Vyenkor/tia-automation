import * as fs from 'fs';
import * as path from 'path';
import { parseBlockFileName } from '../manifest';
import { parseBlockXml } from '../simaticml/block';
import { DbBlock, DbMember, LadBlock, LadNetwork } from '../simaticml/model';
import { parseSdSource } from '../simaticml/sd';
import { XmlNode, child, children, parseXml, textOf } from '../simaticml/xml';
import { analyzeSclBody, extractStateMachinesFromTokens, parseScl, SclToken, tokenizeScl } from './scl';
import {
  AccessKind,
  CallSite,
  IndexedBlock,
  InterfaceMember,
  StateMachine,
  SymbolSite,
  formatSymbol,
  normalizeComponent,
  parseSymbolPath,
} from './types';

export interface TagDef {
  name: string;
  address?: string;
  dataType?: string;
  comment?: string;
  table: string;
  file: string;
  line?: number;
}

export interface TagTableDef {
  name: string;
  file: string;
  tags: TagDef[];
}

export interface WorkspaceIndex {
  root: string;
  blocksDir: string;
  blocks: IndexedBlock[];
  byId: Map<string, IndexedBlock>;
  byName: Map<string, IndexedBlock[]>;
  tagTables: TagTableDef[];
  /** UDT definitions (interface members) keyed by lowercase name. */
  udts: Map<string, InterfaceMember[]>;
  /** Lookup for diagnostics and reporting: block id → messages. */
  parseErrors: Array<{ file: string; message: string }>;
}

const OUTPUT_PIN = /^(out\d*|q|qn|eno|et|et_|cv|cv_bcd|qu|qd|ret_val|value|result|out|done|error|status)$/i;
const INPUT_PIN = /^(in\d*|in|en|pre|pt|pv|r|s|d|cu|cd|clk|reset|set|operand|bit|i1|i2|v1|v2|start|stop|run|src|dest|len|pos|value|mode)$/i;
const FLOW_PIN = /^(in\d*|out\d*|pre|en|eno|EN|ENO|IN|Q|QN)$/;
const TIMER_EDGE_INSTRUCTIONS = new Set([
  'TON', 'TOF', 'TP', 'TONR', 'TON_TIME', 'TOF_TIME', 'CTU', 'CTD', 'CTUD',
  'R_TRIG', 'F_TRIG', 'P_TRIG', 'N_TRIG', 'PBOX', 'NBOX',
]);

function stripInstanceName(instance: string): string {
  const cleaned = instance.trim().replace(/^#/, '');
  const parsed = parseSymbolPath(cleaned);
  return parsed[0] ?? cleaned;
}

function pinAccess(pin: string): AccessKind {
  if (OUTPUT_PIN.test(pin)) {
    return 'write';
  }
  if (INPUT_PIN.test(pin)) {
    return 'read';
  }
  return FLOW_PIN.test(pin) ? 'read' : 'unknown';
}

function collectMembersFromXml(xml: string): InterfaceMember[] {
  let root: XmlNode;
  try {
    root = parseXml(xml);
  } catch {
    return [];
  }
  const block = root.children.find((node) => node.name.startsWith('SW.Blocks.') || node.name.startsWith('SW.Types.'));
  if (!block) {
    return [];
  }
  return interfaceMembersFromNode(child(child(block, 'AttributeList'), 'Interface'));
}

function interfaceMembersFromNode(iface: XmlNode | undefined): InterfaceMember[] {
  const sections = children(child(iface, 'Sections'), 'Section');
  const members: InterfaceMember[] = [];
  for (const section of sections) {
    const sectionName = section.attributes['Name'] ?? 'Static';
    for (const member of children(section, 'Member')) {
      const parsed = memberFromNode(member, sectionName);
      if (parsed) {
        members.push(parsed);
      }
    }
  }
  return members;
}

function memberFromNode(node: XmlNode, section: string): InterfaceMember | undefined {
  const name = node.attributes['Name'];
  if (!name) {
    return undefined;
  }
  const dataType = node.attributes['Datatype'] ?? '';
  const nested = children(node, 'Member').map((item) => memberFromNode(item, section)).filter((item): item is InterfaceMember => Boolean(item));
  return {
    name,
    dataType,
    section,
    line: node.line,
    initialValue: node.attributes['StartValue'],
    children: nested.length > 0 ? nested : undefined,
  };
}

function dbMembers(block: DbBlock): InterfaceMember[] {
  const convert = (member: DbMember): InterfaceMember => {
    const nested: InterfaceMember[] = [];
    for (const section of member.children ?? []) {
      for (const childMember of section.members) {
        nested.push(convert(childMember));
      }
    }
    return {
      name: member.name,
      dataType: member.datatype,
      section: 'Static',
      line: member.line,
      initialValue: member.startValue,
      comment: member.comment,
      children: nested.length > 0 ? nested : undefined,
    };
  };
  const result: InterfaceMember[] = [];
  for (const section of block.sections) {
    for (const member of section.members) {
      result.push(convert(member));
    }
  }
  return result;
}

interface FlatMember {
  name: string;
  lower: string;
}

function flattenMembers(members: InterfaceMember[], out: FlatMember[] = []): FlatMember[] {
  for (const member of members) {
    out.push({ name: member.name, lower: normalizeComponent(member.name) });
    if (member.children) {
      flattenMembers(member.children, out);
    }
  }
  return out;
}

function sanitizeOperandText(text: string): string {
  let value = text.trim().replace(/^#/, '');
  // Strip array indices and bit/slice suffixes; only the base path is indexed.
  const bracket = value.indexOf('[');
  if (bracket >= 0) {
    value = value.slice(0, bracket);
  }
  const slice = value.indexOf('.%');
  if (slice >= 0) {
    value = value.slice(0, slice);
  }
  return value.trim();
}

function isLiteralOperand(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return true;
  }
  if (/^['"]/.test(trimmed) && trimmed.length > 1 && trimmed[0] === "'") {
    return true;
  }
  if (/^(TRUE|FALSE|NULL)$/i.test(trimmed)) {
    return true;
  }
  if (/^[+-]?\d/.test(trimmed)) {
    return true;
  }
  if (/^(T|TIME|LT|LTIME|D|DATE|TOD|DT|DTL|B|BYTE|W|WORD|DW|DWORD|S5T|S5TIME|16|2|8)#/i.test(trimmed)) {
    return true;
  }
  return false;
}

function parseOperand(
  text: string,
  localNames: Set<string>,
  forceLocal?: boolean
): { components: string[]; local: boolean } | undefined {
  if (isLiteralOperand(text)) {
    return undefined;
  }
  const hadHash = text.trim().startsWith('#');
  const sanitized = sanitizeOperandText(text);
  if (!sanitized) {
    return undefined;
  }
  const components = parseSymbolPath(sanitized);
  if (components.length === 0) {
    return undefined;
  }
  const local = forceLocal ?? (hadHash || localNames.has(normalizeComponent(components[0])));
  return { components, local };
}

function indexLadNetwork(
  blockId: string,
  blockName: string,
  language: string,
  network: LadNetwork,
  localNames: Set<string>,
  scopeByText: Map<string, string>,
  sites: SymbolSite[],
  calls: Array<{ callee: string; instance?: string; network?: number; networkIndex?: number; line: number }>,
  coils: Array<{ key: string; name: string; network?: number; line: number; rawName: string }>,
  instanceUses: Array<{ instruction: string; instance: string; local: boolean; network?: number; line: number }>
): void {
  const networkNumber = network.index;
  const networkIndex = network.index - 1;
  const addSite = (text: string, access: AccessKind, line: number, writeKind?: string, forceLocal?: boolean) => {
    const parsed = parseOperand(text, localNames, forceLocal);
    if (!parsed) {
      return;
    }
    const scope = scopeByText.get(text.trim());
    const local = parsed.local || scope === 'LocalVariable' || scope === 'LocalConstant';
    sites.push({
      blockId,
      blockName,
      components: parsed.components,
      name: formatSymbol(parsed.components),
      access,
      writeKind,
      network: networkNumber,
      networkIndex,
      line,
      language,
      local,
    });
  };
  for (const part of network.parts) {
    const operands = network.operands[part.uid] ?? {};
    const instructionName = (part.callInfo?.name || part.name || '').toUpperCase();
    if (part.instance && TIMER_EDGE_INSTRUCTIONS.has(instructionName)) {
      instanceUses.push({
        instruction: instructionName,
        instance: stripInstanceName(part.instance),
        local: true,
        network: networkNumber,
        line: part.line,
      });
    }
    if (part.kind === 'call') {
      const info = part.callInfo;
      const callee = info?.name || part.name;
      const instance = info?.instance ?? part.instance;
      if (callee && callee !== 'Call') {
        calls.push({ callee, instance, network: networkNumber, networkIndex, line: part.line });
      }
      const sections = new Map<string, string>();
      for (const param of info?.parameters ?? []) {
        sections.set(param.name.toLowerCase(), param.section.toLowerCase());
      }
      for (const [pin, texts] of Object.entries(operands)) {
        const section = sections.get(pin.toLowerCase());
        const access: AccessKind = section === 'output' ? 'write' : section === 'inout' ? 'readWrite' : section ? 'read' : 'unknown';
        for (const text of texts) {
          addSite(text, access, part.line, access === 'write' ? 'assign' : undefined);
        }
      }
      continue;
    }
    if (part.kind === 'contact') {
      for (const texts of Object.values(operands)) {
        for (const text of texts) {
          addSite(text, 'read', part.line);
        }
      }
      continue;
    }
    if (part.kind === 'coil') {
      const texts = operands['operand'] ?? Object.values(operands).flat();
      for (const text of texts) {
        const kind = coilWriteKind(part.rawName);
        addSite(text, 'write', part.line, kind);
        const parsed = parseOperand(text, localNames);
        if (parsed && !parsed.local && kind === 'assign') {
          coils.push({
            key: parsed.components.map(normalizeComponent).join('.'),
            name: formatSymbol(parsed.components),
            network: networkNumber,
            line: part.line,
            rawName: part.rawName,
          });
        }
      }
      continue;
    }
    // Box instructions: input pins read, output pins written.
    for (const [pin, texts] of Object.entries(operands)) {
      if (FLOW_PIN.test(pin)) {
        continue;
      }
      for (const text of texts) {
        addSite(text, pinAccess(pin), part.line);
      }
    }
  }
}

function coilWriteKind(rawName: string): string {
  const upper = rawName.toUpperCase();
  if (upper.includes('S') && (upper.includes('COIL') || upper === 'S')) {
    return 'set';
  }
  if (upper.includes('R') && (upper.includes('COIL') || upper === 'R')) {
    return 'reset';
  }
  if (upper.includes('P')) {
    return 'edge';
  }
  if (upper.includes('N')) {
    return 'ned';
  }
  return 'assign';
}

function indexSclText(
  blockId: string,
  blockName: string,
  text: string,
  startLine: number,
  members: InterfaceMember[],
  sites: SymbolSite[],
  calls: Array<{ callee: string; instance?: string; network?: number; networkIndex?: number; line: number }>,
  stateMachines: StateMachine[],
  network?: { number: number; index: number },
  language = 'SCL',
  instanceUses?: Array<{ instruction: string; instance: string; local: boolean; network?: number; line: number }>
): void {
  const leadingNewlines = ((text.match(/^\s*/)?.[0].match(/\n/g) ?? []).length);
  const parsed = parseScl(text, Math.max(1, startLine - leadingNewlines));
  for (const call of parsed.calls) {
    calls.push({
      callee: call.callee,
      instance: call.instance,
      network: network?.number,
      networkIndex: network?.index,
      line: call.line,
    });
    if (call.instance && TIMER_EDGE_INSTRUCTIONS.has(call.callee.toUpperCase())) {
      instanceUses?.push({
        instruction: call.callee.toUpperCase(),
        instance: stripInstanceName(call.instance),
        local: call.instance.trim().startsWith('#') || Boolean(call.instanceLocal),
        network: network?.number,
        line: call.line,
      });
    }
  }
  for (const site of parsed.sites) {
    if (site.local) {
      continue;
    }
    sites.push({
      blockId,
      blockName,
      components: site.components,
      name: formatSymbol(site.components),
      access: site.access,
      line: site.line,
      language,
      local: false,
      network: network?.number,
      networkIndex: network?.index,
    });
  }
  if (parsed.bodyTokens.length > 0) {
    const machines = extractStateMachinesFromTokens(parsed.bodyTokens, blockName, blockId);
    stateMachines.push(...machines);
  }
  void members;
}

function indexXmlBlock(
  index: WorkspaceIndex,
  rel: string,
  absPath: string,
  text: string,
  name: string,
  groupPath: string[],
  diagnosticsOut: string[]
): void {
  // UDT (PlcStruct) XML: keep its interface for DB offset calculation.
  if (/<SW\.Types\.PlcStruct\b/.test(text)) {
    try {
      const root = parseXml(text);
      const udtNode = root.children.find((node) => node.name === 'SW.Types.PlcStruct');
      const udtName = textOf(child(child(udtNode, 'AttributeList'), 'Name'));
      if (udtNode && udtName) {
        index.udts.set(normalizeComponent(udtName), collectMembersFromXml(text));
        return;
      }
    } catch {
      // Fall through to the block parser for a diagnostic.
    }
  }
  // Tag table XML is not a block; collect it as a tag definition source.
  if (/<SW\.Tags\.PlcTagTable\b/.test(text)) {
    const parsedTable = parseTagTableXml(text, rel, name);
    if (parsedTable) {
      index.tagTables.push(parsedTable);
      return;
    }
  }
  let parsed;
  try {
    parsed = parseBlockXml(text);
  } catch (error) {
    diagnosticsOut.push(error instanceof Error ? error.message : String(error));
    return;
  }
  const members = parsed.kind === 'db' ? dbMembers(parsed) : collectMembersFromXml(text);
  const localNames = new Set(flattenMembers(members).map((m) => m.lower));
  const sites: SymbolSite[] = [];
  const calls: Array<{ callee: string; instance?: string; network?: number; networkIndex?: number; line: number }> = [];
  const stateMachines: StateMachine[] = [];
  const coils: IndexedBlock['coils'] = [];
  const instanceUses: IndexedBlock['instanceUses'] = [];
  if (parsed.kind === 'lad') {
    for (const network of parsed.networks) {
      if (network.code !== undefined) {
        const language = (network.language ?? parsed.meta.language ?? 'SCL').toUpperCase();
        if (language === 'SCL') {
          indexSclText(rel, parsed.meta.name, network.code, network.line, members, sites, calls, stateMachines, {
            number: network.index,
            index: network.index - 1,
          }, 'SCL', instanceUses);
        }
        continue;
      }
      const scopeByText = new Map<string, string>();
      for (const access of network.accesses) {
        if (!scopeByText.has(access.text.trim())) {
          scopeByText.set(access.text.trim(), access.scope);
        }
      }
      indexLadNetwork(rel, parsed.meta.name, parsed.meta.language || 'LAD', network, localNames, scopeByText, sites, calls, coils, instanceUses);
    }
  }
  const instanceMatch = text.match(/InstanceOfName\s*=\s*"([^"]+)"/) ?? text.match(/<InstanceOfName>([^<]+)<\/InstanceOfName>/);
  const secondaryMatch = text.match(/<SecondaryType>([^<]+)<\/SecondaryType>/);
  const block: IndexedBlock = {
    id: rel,
    absPath,
    name: parsed.meta.name || name,
    kind: 'xml',
    language: (parsed.meta.language || '').toUpperCase(),
    blockType: parsed.meta.blockType,
    number: parsed.meta.number,
    instanceOf: instanceMatch ? instanceMatch[1].trim() : undefined,
    secondaryType: secondaryMatch ? secondaryMatch[1].trim() : undefined,
    groupPath,
    members,
    calls,
    sites,
    stateMachines,
    coils,
    instanceUses,
    parseErrors: [],
  };
  index.blocks.push(block);
}

function parseTagTableXml(text: string, file: string, fallbackName: string): TagTableDef | undefined {
  let root: XmlNode;
  try {
    root = parseXml(text);
  } catch {
    return undefined;
  }
  const table = root.children.find((node) => node.name === 'SW.Tags.PlcTagTable');
  if (!table) {
    return undefined;
  }
  const attributes = child(table, 'AttributeList');
  const name = textOf(child(attributes, 'Name')) || fallbackName;
  const tags: TagDef[] = [];
  const tagNodes = collectDescendants(table, 'SW.Tags.PlcTag');
  for (const node of tagNodes) {
    const attrs = child(node, 'AttributeList');
    const tagName = textOf(child(attrs, 'Name'));
    if (!tagName) {
      continue;
    }
    tags.push({
      name: tagName,
      address: textOf(child(attrs, 'LogicalAddress')) || undefined,
      dataType: textOf(child(attrs, 'DataTypeName')) || undefined,
      comment: textOf(child(attrs, 'Comment')) || undefined,
      table: name,
      file,
      line: node.line,
    });
  }
  return { name, file, tags };
}

function collectDescendants(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const item of node.children) {
    if (item.name === name) {
      out.push(item);
    }
    collectDescendants(item, name, out);
  }
  return out;
}

function indexSdBlock(
  index: WorkspaceIndex,
  rel: string,
  absPath: string,
  text: string,
  resourceText: string | undefined,
  name: string,
  groupPath: string[],
  parseErrors: string[]
): void {
  let parsed: LadBlock;
  try {
    parsed = parseSdSource(text, resourceText);
  } catch (error) {
    parseErrors.push(error instanceof Error ? error.message : String(error));
    return;
  }
  // The SD parser does not expose the VAR interface; parseScl reads the same
  // header/section grammar and gives us member declarations.
  let members: InterfaceMember[] = [];
  try {
    members = parseScl(text).members;
  } catch {
    members = [];
  }
  const localNames = new Set(flattenMembers(members).map((m) => m.lower));
  const sites: SymbolSite[] = [];
  const calls: Array<{ callee: string; instance?: string; network?: number; networkIndex?: number; line: number }> = [];
  const stateMachines: StateMachine[] = [];
  const coils: IndexedBlock['coils'] = [];
  const instanceUses: IndexedBlock['instanceUses'] = [];
  for (const network of parsed.networks) {
    const language = (network.language ?? parsed.meta.language ?? 'LAD').toUpperCase();
    if (network.code !== undefined) {
      if (language === 'SCL') {
        indexSclText(rel, parsed.meta.name, network.code, network.line, members, sites, calls, stateMachines, {
          number: network.index,
          index: network.index - 1,
        }, 'SCL', instanceUses);
      }
      continue;
    }
    indexLadNetwork(rel, parsed.meta.name, language, network, localNames, new Map(), sites, calls, coils, instanceUses);
  }
  index.blocks.push({
    id: rel,
    absPath,
    name: parsed.meta.name || name,
    kind: 'sd',
    language: (parsed.meta.language || 'LAD').toUpperCase(),
    blockType: parsed.meta.blockType,
    number: parsed.meta.number,
    groupPath,
    members,
    calls,
    sites,
    stateMachines,
    coils,
    instanceUses,
    parseErrors: [],
  });
}

function indexTextBlock(
  index: WorkspaceIndex,
  rel: string,
  absPath: string,
  text: string,
  kind: 'scl' | 'db',
  name: string,
  groupPath: string[],
  parseErrors: string[]
): void {
  const parsed = parseScl(text);
  const sites: SymbolSite[] = [];
  const calls: Array<{ callee: string; instance?: string; network?: number; networkIndex?: number; line: number }> = [];
  const stateMachines: StateMachine[] = [];
  const instanceUses: IndexedBlock['instanceUses'] = [];
  if (kind === 'scl') {
    indexSclText(rel, parsed.name || name, text, 1, parsed.members, sites, calls, stateMachines, undefined, 'SCL', instanceUses);
  }
  index.blocks.push({
    id: rel,
    absPath,
    name: parsed.name || name,
    kind,
    language: kind === 'db' ? 'DB' : 'SCL',
    blockType: parsed.blockType === 'SCL' ? (kind === 'db' ? 'DB' : 'FC') : parsed.blockType,
    groupPath,
    members: parsed.members,
    calls,
    sites,
    stateMachines,
    coils: [],
    instanceUses,
    parseErrors,
  });
}

/** Walks the workspace `blocks/` directory and builds the offline reference index. */
export function buildWorkspaceIndex(root: string): WorkspaceIndex {
  const blocksDir = path.join(root, 'blocks');
  const index: WorkspaceIndex = {
    root,
    blocksDir,
    blocks: [],
    byId: new Map(),
    byName: new Map(),
    tagTables: [],
    udts: new Map(),
    parseErrors: [],
  };
  if (!fs.existsSync(blocksDir)) {
    return index;
  }
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && /\.(xml|scl|db|s7dcl)$/i.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(blocksDir);
  files.sort();
  for (const absPath of files) {
    const relToBlocks = path.relative(blocksDir, absPath).split(path.sep).join('/');
    const rel = path.relative(root, absPath).split(path.sep).join('/');
    const segments = relToBlocks.split('/');
    const fileName = segments[segments.length - 1];
    const groupPath = segments.slice(0, -1);
    const parsedName = parseBlockFileName(fileName);
    const fallbackName = parsedName ? parsedName.name : path.basename(fileName, path.extname(fileName));
    let text: string;
    try {
      text = fs.readFileSync(absPath, 'utf8');
    } catch (error) {
      index.parseErrors.push({ file: rel, message: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const before = index.blocks.length;
    const beforeTables = index.tagTables.length;
    const parseErrors: string[] = [];
    try {
      const ext = path.extname(fileName).toLowerCase();
      if (ext === '.xml') {
        indexXmlBlock(index, rel, absPath, text, fallbackName, groupPath, parseErrors);
      } else if (ext === '.s7dcl') {
        const resPath = absPath.slice(0, -'.s7dcl'.length) + '.s7res';
        const resource = fs.existsSync(resPath) ? fs.readFileSync(resPath, 'utf8') : undefined;
        indexSdBlock(index, rel, absPath, text, resource, fallbackName, groupPath, parseErrors);
      } else if (ext === '.scl') {
        indexTextBlock(index, rel, absPath, text, 'scl', fallbackName, groupPath, parseErrors);
      } else if (ext === '.db') {
        indexTextBlock(index, rel, absPath, text, 'db', fallbackName, groupPath, parseErrors);
      }
    } catch (error) {
      parseErrors.push(error instanceof Error ? error.message : String(error));
    }
    if (parseErrors.length > 0 && index.blocks.length === before && index.tagTables.length === beforeTables) {
      for (const message of parseErrors) {
        index.parseErrors.push({ file: rel, message });
      }
    }
  }
  for (const block of index.blocks) {
    index.byId.set(block.id, block);
    const key = normalizeComponent(block.name);
    const list = index.byName.get(key) ?? [];
    list.push(block);
    index.byName.set(key, list);
  }
  return index;
}

/** Parses a single block file's text into an IndexedBlock (used by preflight/tests). */
export function indexBlockFile(
  root: string,
  rel: string,
  text: string,
  resourceText?: string
): IndexedBlock | undefined {
  const tempIndex: WorkspaceIndex = {
    root,
    blocksDir: path.join(root, 'blocks'),
    blocks: [],
    byId: new Map(),
    byName: new Map(),
    tagTables: [],
    udts: new Map(),
    parseErrors: [],
  };
  const segments = rel.split('/');
  const fileName = segments[segments.length - 1];
  const groupPath = segments.slice(0, -1);
  const parsedName = parseBlockFileName(fileName);
  const fallbackName = parsedName ? parsedName.name : path.basename(fileName, path.extname(fileName));
  const absPath = path.join(root, ...rel.split('/'));
  const ext = path.extname(fileName).toLowerCase();
  const errors: string[] = [];
  if (ext === '.xml') {
    indexXmlBlock(tempIndex, rel, absPath, text, fallbackName, groupPath, errors);
  } else if (ext === '.s7dcl') {
    indexSdBlock(tempIndex, rel, absPath, text, resourceText, fallbackName, groupPath, errors);
  } else if (ext === '.scl') {
    indexTextBlock(tempIndex, rel, absPath, text, 'scl', fallbackName, groupPath, errors);
  } else if (ext === '.db') {
    indexTextBlock(tempIndex, rel, absPath, text, 'db', fallbackName, groupPath, errors);
  }
  const block = tempIndex.blocks[0];
  if (block && errors.length > 0) {
    block.parseErrors.push(...errors);
  }
  return block;
}

export function componentsMatch(query: string[], site: string[]): boolean {
  if (query.length === 0 || site.length === 0) {
    return false;
  }
  const a = query.map(normalizeComponent);
  const b = site.map(normalizeComponent);
  // Root must match. A whole-struct access overlaps any member access and vice versa.
  if (a[0] !== b[0]) {
    return false;
  }
  const min = Math.min(a.length, b.length);
  for (let i = 1; i < min; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

