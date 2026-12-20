import * as crypto from 'crypto';
import * as fs from 'fs';
import { digestValue } from '../canonical';
import { WorkspaceIndex } from './index';
import { buildCallGraph } from './references';
import { IndexedBlock } from './types';

export interface LibraryCandidate {
  block: IndexedBlock;
  /** Number of accesses to global tags/DBs from this block or its call closure. */
  coupling: number;
  /** Blocks reachable through resolved calls, including the block itself. */
  closure: string[];
  unresolvedCalls: string[];
  pure: boolean;
  reasons: string[];
}

export interface LibraryPackageFile {
  blockId: string;
  blockName: string;
  language: string;
  kind: string;
  rel: string;
  contentHash: string;
  files: Array<{ name: string; data: Buffer }>;
}

export interface LibraryPackagePlan {
  schema: 'tia-automation.component-library/1';
  name: string;
  createdAt: string;
  packageHash: string;
  files: Array<{ blockId: string; blockName: string; language: string; kind: string; rel: string; contentHash: string }>;
}

function closureOf(index: WorkspaceIndex, start: string, edges: Map<string, string[]>): string[] {
  const seen = new Set<string>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of edges.get(current) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen];
}

/**
 * Finds FB/FC blocks that can be turned into a reusable component-library
 * package: the block and every block in its resolved call closure must not
 * touch global tags/data blocks directly (only their interface).
 */
export function analyzeLibraryCandidates(index: WorkspaceIndex): LibraryCandidate[] {
  const graph = buildCallGraph(index);
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const unresolvedByBlock = new Map<string, string[]>();
  for (const unresolved of graph.unresolved) {
    const list = unresolvedByBlock.get(unresolved.caller) ?? [];
    list.push(unresolved.name);
    unresolvedByBlock.set(unresolved.caller, list);
  }
  const candidates: LibraryCandidate[] = [];
  for (const block of index.blocks) {
    if (block.blockType !== 'FB' && block.blockType !== 'FC') {
      continue;
    }
    const closureIds = closureOf(index, block.id, adjacency);
    const closure = closureIds
      .map((id) => index.byId.get(id))
      .filter((item): item is IndexedBlock => Boolean(item));
    const reasons: string[] = [];
    let coupling = 0;
    for (const member of closure) {
      const globalSites = member.sites.filter((site) => !site.local);
      coupling += globalSites.length;
      if (globalSites.length > 0) {
        reasons.push(`${member.name} 直接访问全局符号 ${globalSites.length} 处（如 ${globalSites[0].name}）`);
      }
      if (member.parseErrors.length > 0) {
        reasons.push(`${member.name} 解析不完整: ${member.parseErrors[0]}`);
      }
    }
    const unresolvedCalls = closure.flatMap((member) => unresolvedByBlock.get(member.id) ?? []);
    const systemInstructions = new Set(
      'TON TOF TP TONR CTU CTD CTUD R_TRIG F_TRIG P_TRIG N_TRIG TON_TIME TOF_TIME'.split(' ')
    );
    const nonSystemUnresolved = unresolvedCalls.filter((name) => !systemInstructions.has(name.toUpperCase()));
    if (nonSystemUnresolved.length > 0) {
      reasons.push(`存在未解析调用（闭包可能不完整）: ${[...new Set(nonSystemUnresolved)].join('、')}`);
    }
    candidates.push({
      block,
      coupling,
      closure: closureIds,
      unresolvedCalls: [...new Set(unresolvedCalls)],
      pure: reasons.length === 0,
      reasons,
    });
  }
  return candidates.sort((a, b) => a.block.name.localeCompare(b.block.name));
}

function readBlockFiles(index: WorkspaceIndex, block: IndexedBlock): Array<{ name: string; data: Buffer }> {
  const files: Array<{ name: string; data: Buffer }> = [];
  const relFromBlocks = block.id.startsWith('blocks/') ? block.id.slice('blocks/'.length) : block.id;
  const main = fs.readFileSync(block.absPath);
  files.push({ name: relFromBlocks, data: main });
  if (block.kind === 'sd') {
    const resPath = block.absPath.slice(0, -'.s7dcl'.length) + '.s7res';
    if (fs.existsSync(resPath)) {
      files.push({ name: relFromBlocks.slice(0, -'.s7dcl'.length) + '.s7res', data: fs.readFileSync(resPath) });
    }
  }
  void index;
  return files;
}

/** Builds a deterministic package plan for the selected blocks and their call closure. */
export function buildLibraryPackage(
  index: WorkspaceIndex,
  blockIds: string[],
  name: string,
  now = new Date()
): { plan: LibraryPackagePlan; files: LibraryPackageFile[]; manifest: Record<string, unknown> } {
  const graph = buildCallGraph(index);
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const closureIds = new Set<string>();
  for (const id of blockIds) {
    for (const member of closureOf(index, id, adjacency)) {
      closureIds.add(member);
    }
  }
  const files: LibraryPackageFile[] = [];
  for (const id of [...closureIds].sort()) {
    const block = index.byId.get(id);
    if (!block) {
      continue;
    }
    const raw = readBlockFiles(index, block);
    const contentHash = digestValue(raw.map((file) => ({ name: file.name, sha256: crypto.createHash('sha256').update(file.data).digest('hex') })));
    files.push({
      blockId: block.id,
      blockName: block.name,
      language: block.language,
      kind: block.kind,
      rel: block.id,
      contentHash,
      files: raw,
    });
  }
  const packageHash = digestValue({
    schema: 'tia-automation.component-library/1',
    name,
    files: files.map((file) => ({ blockId: file.blockId, contentHash: file.contentHash })),
  });
  const plan: LibraryPackagePlan = {
    schema: 'tia-automation.component-library/1',
    name,
    createdAt: now.toISOString(),
    packageHash,
    files: files.map((file) => ({
      blockId: file.blockId,
      blockName: file.blockName,
      language: file.language,
      kind: file.kind,
      rel: file.rel,
      contentHash: file.contentHash,
    })),
  };
  const manifest = {
    schema: plan.schema,
    name,
    packageHash,
    createdAt: plan.createdAt,
    blocks: plan.files,
  };
  return { plan, files, manifest };
}
