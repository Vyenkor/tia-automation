import { componentsMatch, WorkspaceIndex } from './index';
import {
  AccessKind,
  IndexedBlock,
  StateMachine,
  SymbolSite,
  formatSymbol,
  normalizeComponent,
  parseSymbolPath,
} from './types';

export interface CallEdge {
  from: string;
  to: string;
  fromName: string;
  toName: string;
  network?: number;
  line: number;
}

export interface UnresolvedCall {
  caller: string;
  callerName: string;
  name: string;
  network?: number;
  line: number;
  reason: string;
}

export interface ReferenceRow {
  block: string;
  blockName: string;
  network?: number;
  line: number;
  access: AccessKind;
  symbol: string;
  language: string;
}

export interface TraceHop {
  depth: number;
  from: string;
  to: string;
  block: string;
  blockName: string;
  network?: number;
  line: number;
  writeKind?: string;
  kind?: 'unknown';
}

export interface ImpactRow {
  depth: number;
  kind: 'reader' | 'caller' | 'unknown';
  block: string;
  blockName: string;
  network?: number;
  line?: number;
  symbol?: string;
  path: string[];
}

export interface BlockTargetResult {
  block?: IndexedBlock;
  ambiguous?: IndexedBlock[];
}

export interface CallResolution {
  edges: CallEdge[];
  unresolved: UnresolvedCall[];
}

const isWrite = (site: SymbolSite): boolean => site.access === 'write' || site.access === 'readWrite';
const isRead = (site: SymbolSite): boolean => site.access === 'read' || site.access === 'readWrite' || site.access === 'unknown';

export function resolveBlock(index: WorkspaceIndex, target: string): BlockTargetResult {
  const trimmed = target.trim();
  if (!trimmed) {
    return {};
  }
  const byId = index.byId.get(trimmed) ?? index.byId.get(trimmed.replace(/\\/g, '/'));
  if (byId) {
    return { block: byId };
  }
  const matches = index.byName.get(normalizeComponent(trimmed)) ?? [];
  if (matches.length === 1) {
    return { block: matches[0] };
  }
  if (matches.length > 1) {
    return { ambiguous: matches };
  }
  return {};
}

function symbolTarget(site: { components: string[] } | string[]): string {
  const components = Array.isArray(site) ? site : site.components;
  return components.map(normalizeComponent).join('.');
}

function resolveCallTarget(index: WorkspaceIndex, calleeName: string): { block?: IndexedBlock; reason?: string } {
  const matches = index.byName.get(normalizeComponent(calleeName)) ?? [];
  if (matches.length === 0) {
    return { reason: '导出的块中不存在（可能是系统指令或缺少块导出）' };
  }
  if (matches.length > 1) {
    return { reason: '多个导出块同名，无法唯一确定' };
  }
  const block = matches[0];
  if (block.instanceOf) {
    const types = index.byName.get(normalizeComponent(block.instanceOf)) ?? [];
    if (types.length === 1 && types[0].blockType === 'FB') {
      return { block: types[0] };
    }
    return { reason: `实例 DB 的 FB 类型 ${block.instanceOf} 未唯一导出` };
  }
  return { block };
}

function callTargetName(call: { callee: string; instance?: string }): string {
  if (call.callee && call.callee.length > 0) {
    return call.callee;
  }
  return call.instance ?? '';
}

export function buildCallGraph(index: WorkspaceIndex): CallResolution {
  const edges: CallEdge[] = [];
  const unresolved: UnresolvedCall[] = [];
  for (const block of index.blocks) {
    for (const call of block.calls) {
      const name = callTargetName(call);
      if (!name) {
        continue;
      }
      const target = resolveCallTarget(index, name);
      if (target.block) {
        edges.push({
          from: block.id,
          to: target.block.id,
          fromName: block.name,
          toName: target.block.name,
          network: call.network,
          line: call.line,
        });
      } else {
        unresolved.push({
          caller: block.id,
          callerName: block.name,
          name,
          network: call.network,
          line: call.line,
          reason: target.reason ?? '未解析',
        });
      }
    }
  }
  return { edges, unresolved };
}

export function queryCallers(index: WorkspaceIndex, target: string): { rows: CallEdge[]; error?: string } {
  const resolved = resolveBlock(index, target);
  if (!resolved.block) {
    return { rows: [], error: resolved.ambiguous ? `多个块匹配 ${target}，请使用相对文件 ID` : `未找到块 ${target}` };
  }
  const graph = buildCallGraph(index);
  return { rows: graph.edges.filter((edge) => edge.to === resolved.block!.id) };
}

export function queryCallees(index: WorkspaceIndex, target: string): { rows: CallEdge[]; error?: string } {
  const resolved = resolveBlock(index, target);
  if (!resolved.block) {
    return { rows: [], error: resolved.ambiguous ? `多个块匹配 ${target}，请使用相对文件 ID` : `未找到块 ${target}` };
  }
  const graph = buildCallGraph(index);
  return { rows: graph.edges.filter((edge) => edge.from === resolved.block!.id) };
}

export function queryCallPaths(
  index: WorkspaceIndex,
  target: string,
  maxDepth = 20,
  maxRows = 200
): { rows: Array<{ path: string[] }>; truncated: boolean; cycles: number; error?: string } {
  const resolved = resolveBlock(index, target);
  if (!resolved.block) {
    return {
      rows: [],
      truncated: false,
      cycles: 0,
      error: resolved.ambiguous ? `多个块匹配 ${target}，请使用相对文件 ID` : `未找到块 ${target}`,
    };
  }
  const graph = buildCallGraph(index);
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = adjacency.get(edge.from) ?? [];
    if (!list.includes(edge.to)) {
      list.push(edge.to);
    }
    adjacency.set(edge.from, list);
  }
  const roots = index.blocks.filter((block) => block.blockType === 'OB').map((block) => block.id);
  if (roots.length === 0) {
    return { rows: [], truncated: false, cycles: 0, error: '导出中没有 OB 根，无法计算调用路径' };
  }
  const rows: Array<{ path: string[] }> = [];
  let visits = 0;
  let truncated = false;
  let cycles = 0;
  const walk = (id: string, pathSoFar: string[]) => {
    if (++visits > 10000 || rows.length >= maxRows) {
      truncated = true;
      return;
    }
    if (pathSoFar.includes(id)) {
      cycles++;
      return;
    }
    const next = [...pathSoFar, id];
    if (id === resolved.block!.id) {
      rows.push({ path: next });
      return;
    }
    const children = adjacency.get(id) ?? [];
    if (next.length - 1 >= maxDepth) {
      truncated = true;
      return;
    }
    for (const child of children) {
      walk(child, next);
    }
  };
  for (const root of roots) {
    walk(root, []);
  }
  return { rows, truncated, cycles };
}

export function queryUnreachable(index: WorkspaceIndex): { rows: IndexedBlock[]; error?: string } {
  const graph = buildCallGraph(index);
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const roots = index.blocks.filter((block) => block.blockType === 'OB').map((block) => block.id);
  if (roots.length === 0) {
    return { rows: [], error: '导出中没有 OB 根，无法计算可达性' };
  }
  const reached = new Set(roots);
  const queue = [...roots];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const child of adjacency.get(current) ?? []) {
      if (!reached.has(child)) {
        reached.add(child);
        queue.push(child);
      }
    }
  }
  return {
    rows: index.blocks.filter((block) => !reached.has(block.id) && (block.blockType === 'FC' || block.blockType === 'FB')),
  };
}

export function queryUnresolved(index: WorkspaceIndex): { rows: UnresolvedCall[] } {
  return { rows: buildCallGraph(index).unresolved };
}

export function queryReferences(index: WorkspaceIndex, symbolText: string): { rows: ReferenceRow[]; query: string; error?: string } {
  const query = parseSymbolPath(symbolText);
  if (query.length === 0) {
    return { rows: [], query: '', error: '请输入符号名，例如 "Motor".Run' };
  }
  const rows: ReferenceRow[] = [];
  for (const block of index.blocks) {
    for (const site of block.sites) {
      if (site.local || !componentsMatch(query, site.components)) {
        continue;
      }
      rows.push({
        block: block.id,
        blockName: block.name,
        network: site.network,
        line: site.line,
        access: site.access,
        symbol: site.name,
        language: site.language,
      });
    }
  }
  return { rows, query: formatSymbol(query) };
}

export function queryWriteOnly(index: WorkspaceIndex): { rows: Array<{ symbol: string; block: string; blockName: string; network?: number; line: number; access: AccessKind }> } {
  const allSites = index.blocks.flatMap((block) =>
    block.sites.filter((site) => !site.local).map((site) => ({ block, site }))
  );
  const rows: Array<{ symbol: string; block: string; blockName: string; network?: number; line: number; access: AccessKind }> = [];
  for (const { block, site } of allSites) {
    if (site.access !== 'write' && site.access !== 'readWrite') {
      continue;
    }
    const anyRead = allSites.some((other) => other.site.components.length > 0 && isRead(other.site) && componentsMatch(other.site.components, site.components) && other.site !== site);
    if (!anyRead) {
      rows.push({
        symbol: site.name,
        block: block.id,
        blockName: block.name,
        network: site.network,
        line: site.line,
        access: site.access,
      });
    }
  }
  return { rows };
}

export function queryReadOnlyUnwritten(index: WorkspaceIndex): { rows: Array<{ symbol: string; block: string; blockName: string; network?: number; line: number; readSites: number }> } {
  const allSites = index.blocks.flatMap((block) =>
    block.sites.filter((site) => !site.local).map((site) => ({ block, site }))
  );
  const seen = new Set<string>();
  const rows: Array<{ symbol: string; block: string; blockName: string; network?: number; line: number; readSites: number }> = [];
  for (const { block, site } of allSites) {
    if (!isRead(site)) {
      continue;
    }
    const key = symbolTarget(site);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const anyWrite = allSites.some((other) => isWrite(other.site) && componentsMatch(other.site.components, site.components));
    if (!anyWrite) {
      const readSites = allSites.filter((other) => componentsMatch(other.site.components, site.components)).length;
      rows.push({
        symbol: site.name,
        block: block.id,
        blockName: block.name,
        network: site.network,
        line: site.line,
        readSites,
      });
    }
  }
  return { rows };
}

export function queryUnusedDefinitions(index: WorkspaceIndex): {
  rows: Array<{ symbol: string; kind: string; file: string; line: number }>;
  notCovered: string[];
} {
  const allSites = index.blocks.flatMap((block) => block.sites.filter((site) => !site.local));
  const rows: Array<{ symbol: string; kind: string; file: string; line: number }> = [];
  const isUsed = (components: string[]) => allSites.some((site) => componentsMatch(site.components, components));
  for (const block of index.blocks) {
    if (block.kind === 'db' || block.blockType === 'GlobalDB' || block.blockType === 'DB') {
      const visit = (member: { name: string; children?: Array<{ name: string; children?: unknown[] }> }, path: string[]) => {
        const full = [block.name, ...path, member.name];
        if (!isUsed(full)) {
          rows.push({ symbol: formatSymbol(full), kind: 'db', file: block.id, line: findMemberLine(block, full), });
        }
        for (const child of member.children ?? []) {
          visit(child as { name: string; children?: Array<{ name: string; children?: unknown[] }> }, [...path, member.name]);
        }
      };
      for (const member of block.members) {
        visit(member as { name: string; children?: Array<{ name: string; children?: unknown[] }> }, []);
      }
    }
  }
  for (const table of index.tagTables) {
    for (const tag of table.tags) {
      const full = [tag.name];
      if (!isUsed(full)) {
        rows.push({ symbol: formatSymbol(full), kind: 'table', file: table.file, line: tag.line ?? 1 });
      }
    }
  }
  return {
    rows,
    notCovered: ['HMI、外部客户端、间接/动态调用和未导出的块', '未导出变量表时无法核对未使用的变量定义'],
  };
}

function findMemberLine(block: IndexedBlock, full: string[]): number {
  const wanted = full.slice(1).map(normalizeComponent);
  let best = 1;
  const walk = (members: typeof block.members, depth: number) => {
    for (const member of members) {
      if (normalizeComponent(member.name) === wanted[depth]) {
        best = member.line;
        if (member.children && depth + 1 < wanted.length) {
          walk(member.children, depth + 1);
        }
      }
    }
  };
  walk(block.members, 0);
  return best;
}

export function traceSymbol(
  index: WorkspaceIndex,
  symbolText: string,
  maxDepth = 3,
  maxRows = 2000
): { rows: TraceHop[]; target: string; truncated: boolean; unknownSites: number; error?: string } {
  const query = parseSymbolPath(symbolText);
  if (query.length === 0) {
    return { rows: [], target: '', truncated: false, unknownSites: 0, error: '请输入符号名' };
  }
  const allSites = index.blocks.flatMap((block) => block.sites.filter((site) => !site.local).map((site) => ({ block, site })));
  const writesByNetwork = new Map<string, Array<{ block: IndexedBlock; site: SymbolSite }>>();
  for (const entry of allSites) {
    if (!isWrite(entry.site) && entry.site.access !== 'unknown') {
      continue;
    }
    const key = `${entry.block.id}|${entry.site.networkIndex ?? 'x'}`;
    const list = writesByNetwork.get(key) ?? [];
    list.push(entry);
    writesByNetwork.set(key, list);
  }
  const rows: TraceHop[] = [];
  const pending: Array<{ components: string[]; display: string; depth: number }> = [{ components: query, display: formatSymbol(query), depth: 0 }];
  const reached = new Set<string>([symbolTarget(query)]);
  const unknownSites = new Set<SymbolSite>();
  let truncated = false;
  let visits = 0;
  while (pending.length > 0 && rows.length < maxRows) {
    const current = pending.shift()!;
    if (current.depth >= maxDepth) {
      continue;
    }
    const readers = allSites.filter((entry) => isRead(entry.site) && componentsMatch(current.components, entry.site.components));
    for (const reader of readers) {
      if (++visits > 10000) {
        truncated = true;
        break;
      }
      if (reader.site.access === 'unknown') {
        unknownSites.add(reader.site);
      }
      const writes = writesByNetwork.get(`${reader.block.id}|${reader.site.networkIndex ?? 'x'}`) ?? [];
      const reported = new Set<string>();
      for (const write of writes) {
        if (++visits > 10000) {
          truncated = true;
          break;
        }
        if (write.site.access === 'unknown') {
          unknownSites.add(write.site);
        }
        if (write.site.access === 'unknown' && (reader.site.access === 'unknown' || reported.has(symbolTarget(write.site)))) {
          continue;
        }
        if (write.site === reader.site || reported.has(`${write.site.name}|${write.site.writeKind ?? ''}`)) {
          continue;
        }
        reported.add(`${write.site.name}|${write.site.writeKind ?? ''}`);
        if (current.depth + 1 > maxDepth) {
          truncated = true;
          continue;
        }
        if (rows.length >= maxRows) {
          truncated = true;
          break;
        }
        rows.push({
          depth: current.depth + 1,
          from: current.display,
          to: write.site.name,
          block: write.block.id,
          blockName: write.block.name,
          network: write.site.network,
          line: write.site.line,
          writeKind: write.site.writeKind,
          kind: reader.site.access === 'unknown' || write.site.access === 'unknown' ? 'unknown' : undefined,
        });
        if (write.site.access === 'unknown') {
          continue;
        }
        const key = symbolTarget(write.site);
        if (!reached.has(key)) {
          reached.add(key);
          pending.push({ components: write.site.components, display: write.site.name, depth: current.depth + 1 });
        }
      }
    }
  }
  return { rows, target: formatSymbol(query), truncated, unknownSites: unknownSites.size };
}

export function impactSymbol(
  index: WorkspaceIndex,
  target: string,
  maxDepth = 3,
  maxRows = 2000
): { rows: ImpactRow[]; targetKind: 'symbol' | 'block'; truncated: boolean; error?: string } {
  const graph = buildCallGraph(index);
  const callers = new Map<string, CallEdge[]>();
  for (const edge of graph.edges) {
    const list = callers.get(edge.to) ?? [];
    list.push(edge);
    callers.set(edge.to, list);
  }
  const blockTarget = resolveBlock(index, target);
  const rows: ImpactRow[] = [];
  const pending: Array<{ id: string; depth: number; path: string[] }> = [];
  const visited = new Set<string>();
  let truncated = false;

  const follow = (id: string, depth: number, path: string[]) => {
    if (!visited.has(id)) {
      visited.add(id);
      pending.push({ id, depth, path });
    }
  };

  const allSites = index.blocks.flatMap((block) => block.sites.filter((site) => !site.local).map((site) => ({ block, site })));

  if (blockTarget.block) {
    const block = blockTarget.block;
    follow(block.id, 0, [block.id]);
    const writtenSymbols = new Map<string, string[]>();
    for (const site of block.sites) {
      if (!site.local && isWrite(site)) {
        writtenSymbols.set(symbolTarget(site), site.components);
      }
    }
    for (const [key, components] of writtenSymbols) {
      const reported = new Set<string>();
      for (const other of allSites) {
        if (other.block.id === block.id || !isRead(other.site) || !componentsMatch(other.site.components, components)) {
          continue;
        }
        const reportKey = `${other.block.id}|${other.site.networkIndex ?? 'x'}`;
        if (reported.has(reportKey)) {
          continue;
        }
        reported.add(reportKey);
        if (rows.length >= maxRows) {
          truncated = true;
          break;
        }
        rows.push({
          depth: 0,
          kind: other.site.access === 'unknown' ? 'unknown' : 'reader',
          block: other.block.id,
          blockName: other.block.name,
          network: other.site.network,
          line: other.site.line,
          symbol: formatSymbol(components),
          path: [block.id, key, other.block.id],
        });
      }
    }
  } else {
    const query = parseSymbolPath(target);
    if (query.length === 0) {
      return { rows: [], targetKind: 'symbol', truncated: false, error: `未找到块或符号：${target}` };
    }
    const reported = new Set<string>();
    for (const other of allSites) {
      if (!isRead(other.site) || !componentsMatch(other.site.components, query)) {
        continue;
      }
      const reportKey = `${other.block.id}|${other.site.networkIndex ?? 'x'}`;
      if (reported.has(reportKey)) {
        continue;
      }
      reported.add(reportKey);
      if (rows.length >= maxRows) {
        truncated = true;
        break;
      }
      rows.push({
        depth: 0,
        kind: other.site.access === 'unknown' ? 'unknown' : 'reader',
        block: other.block.id,
        blockName: other.block.name,
        network: other.site.network,
        line: other.site.line,
        symbol: other.site.name,
        path: [formatSymbol(query), other.block.id],
      });
      follow(other.block.id, 1, [formatSymbol(query), other.block.id]);
    }
  }

  const isBlockTarget = Boolean(blockTarget.block);
  while (pending.length > 0) {
    const current = pending.shift()!;
    const incoming = callers.get(current.id) ?? [];
    if (current.depth >= maxDepth) {
      if (incoming.length > 0) {
        truncated = true;
      }
      continue;
    }
    for (const edge of incoming) {
      const depth = current.depth + 1;
      const cleanPath = isBlockTarget ? [edge.from, ...current.path] : [...current.path, edge.from];
      if (rows.length >= maxRows) {
        truncated = true;
        break;
      }
      rows.push({
        depth,
        kind: 'caller',
        block: edge.from,
        blockName: edge.fromName,
        network: edge.network,
        line: edge.line,
        path: cleanPath,
      });
      follow(edge.from, depth, cleanPath);
    }
  }

  return {
    rows,
    targetKind: blockTarget.block ? 'block' : 'symbol',
    truncated,
  };
}

export function listStateMachines(index: WorkspaceIndex, target?: string): { rows: StateMachine[]; error?: string } {
  const all = index.blocks.flatMap((block) => block.stateMachines);
  if (!target || !target.trim()) {
    return { rows: all };
  }
  const resolved = resolveBlock(index, target);
  if (resolved.block) {
    return { rows: resolved.block.stateMachines };
  }
  if (resolved.ambiguous) {
    return { rows: [], error: `多个块匹配 ${target}，请使用相对文件 ID` };
  }
  return { rows: [], error: `未找到块 ${target}` };
}
