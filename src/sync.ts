import * as fs from 'fs';
import * as path from 'path';
import { BridgeClient } from './bridge';
import {
  Manifest,
  ManifestEntry,
  blockKey,
  blockRelPath,
  sha256,
  writeManifest,
} from './manifest';
import { formatDiagnostic, validateBlockXml } from './simaticml/validate';

export interface RemoteBlock {
  name: string;
  groupPath: string[];
  kind: 'scl' | 'xml' | 'error';
  language?: string;
  modifiedDate?: string;
  content?: string;
  error?: string;
}

export interface RemoteMeta {
  name: string;
  groupPath: string[];
  language: string;
  modifiedDate: string;
  consistent?: boolean;
}

export type SingleExportOutcome =
  | { status: 'written'; rel: string; abs: string; kind: 'scl' | 'xml' }
  | { status: 'conflict'; message: string }
  | { status: 'error'; message: string };

export interface PushItemResult {
  name: string;
  groupPath: string[];
  kind: string;
  ok: boolean;
  error?: string;
}

export interface PullSummary {
  written: number;
  unchanged: number;
  conflicts: string[];
  skipped: string[];
}

export interface PushSummary {
  pushed: number;
  unchanged: number;
  conflicts: string[];
  failed: string[];
  saveError?: string;
}

interface ExportBlocksResponse {
  plc: string;
  blocks: RemoteBlock[];
}

export interface ListBlocksResponse {
  plc: string;
  blocks: RemoteMeta[];
}

interface PushResponse {
  results: PushItemResult[];
  saved: boolean;
  saveError?: string;
}

export async function pullBlocks(
  bridge: BridgeClient,
  root: string,
  manifest: Manifest,
  log: (line: string) => void
): Promise<PullSummary> {
  const response = await bridge.request<ExportBlocksResponse>('exportBlocks');
  const summary: PullSummary = { written: 0, unchanged: 0, conflicts: [], skipped: [] };
  manifest.plc = response.plc;

  for (const block of response.blocks) {
    if (block.kind === 'error') {
      summary.skipped.push(`${block.name}: ${block.error ?? '导出失败'}`);
      continue;
    }

    const rel = blockRelPath(block.groupPath, block.name, block.kind);
    const content = block.content ?? '';
    const bytes = Buffer.from(content, 'utf8');
    const newHash = sha256(bytes);
    const abs = path.join(root, ...rel.split('/'));
    const entry = manifest.blocks[rel];

    if (fs.existsSync(abs)) {
      const localHash = sha256(fs.readFileSync(abs));
      if (localHash === newHash) {
        manifest.blocks[rel] = toEntry(block, newHash);
        summary.unchanged++;
        continue;
      }
      const localModified = !entry || localHash !== entry.hash;
      if (localModified) {
        summary.conflicts.push(rel);
        log(`[pull] 拒绝覆盖本地已修改文件: ${rel}`);
        continue;
      }
    }

    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, bytes);
    manifest.blocks[rel] = toEntry(block, newHash);
    summary.written++;
  }

  writeManifest(root, manifest);
  return summary;
}

export async function pushBlocks(
  bridge: BridgeClient,
  root: string,
  manifest: Manifest,
  log: (line: string) => void
): Promise<PushSummary> {
  const summary: PushSummary = { pushed: 0, unchanged: 0, conflicts: [], failed: [] };
  const blocksDir = path.join(root, 'blocks');
  if (!fs.existsSync(blocksDir)) {
    log('[push] 工作区没有 blocks 目录，无可推送内容');
    return summary;
  }

  interface Candidate {
    rel: string;
    abs: string;
    name: string;
    groupPath: string[];
    kind: 'scl' | 'xml';
    hash: string;
    entry?: ManifestEntry;
  }

  const candidates: Candidate[] = [];
  for (const rel of listBlockFiles(blocksDir)) {
    const sub = rel.split('/').slice(1);
    const fileName = sub[sub.length - 1];
    const ext = path.extname(fileName).toLowerCase();
    if (ext !== '.scl' && ext !== '.xml') {
      continue;
    }
    const kind = ext.slice(1) as 'scl' | 'xml';
    const name = fileName.slice(0, -ext.length);
    const groupPath = sub.slice(0, -1);
    const abs = path.join(root, ...rel.split('/'));
    const hash = sha256(fs.readFileSync(abs));
    const entry = manifest.blocks[rel];
    if (entry && entry.hash === hash) {
      summary.unchanged++;
      continue;
    }
    candidates.push({ rel, abs, name, groupPath, kind, hash, entry });
  }

  if (candidates.length === 0) {
    log('[push] 没有新增或修改的块');
    return summary;
  }

  const metaResponse = await bridge.request<ListBlocksResponse>('listBlocks');
  manifest.plc = metaResponse.plc;
  const remoteByKey = new Map<string, RemoteMeta>();
  for (const meta of metaResponse.blocks) {
    remoteByKey.set(blockKey(meta.groupPath, meta.name), meta);
  }

  const toPush: Candidate[] = [];
  for (const candidate of candidates) {
    const remote = remoteByKey.get(blockKey(candidate.groupPath, candidate.name));
    if (candidate.entry) {
      if (!remote) {
        summary.conflicts.push(`${candidate.rel}（TIA 中该块已不存在）`);
        continue;
      }
      if (remote.modifiedDate !== candidate.entry.modifiedDate) {
        summary.conflicts.push(`${candidate.rel}（TIA 侧已被修改）`);
        continue;
      }
    } else if (remote) {
      summary.conflicts.push(`${candidate.rel}（TIA 中已存在同名块但清单无记录）`);
      continue;
    }
    toPush.push(candidate);
  }

  const validated: Candidate[] = [];
  for (const candidate of toPush) {
    const content = fs.readFileSync(candidate.abs, 'utf8');
    if (candidate.kind === 'xml') {
      const diagnostics = validateBlockXml(content);
      const errors = diagnostics.filter((item) => item.severity === 'error');
      if (errors.length > 0) {
        log(`[push] 校验失败 ${candidate.rel}: ${errors.map(formatDiagnostic).join('；')}`);
        const extra = errors.length > 1 ? ` 等 ${errors.length} 处` : '';
        summary.failed.push(`${candidate.rel}（校验失败：${formatDiagnostic(errors[0])}${extra}）`);
        continue;
      }
      diagnostics
        .filter((item) => item.severity === 'warning')
        .forEach((item) => log(`[push] 校验警告 ${candidate.rel}: ${formatDiagnostic(item)}`));
    }
    validated.push(candidate);
  }

  if (validated.length > 0) {
    const files = validated.map((c) => ({
      name: c.name,
      groupPath: c.groupPath,
      kind: c.kind,
      content: fs.readFileSync(c.abs, 'utf8'),
    }));

    const pushResponse = await bridge.request<PushResponse>('push', { files, save: true });
    summary.saveError = pushResponse.saveError;

    let freshMeta: Map<string, RemoteMeta> | undefined;
    if (pushResponse.results.some((r) => r.ok)) {
      try {
        const refreshed = await bridge.request<ListBlocksResponse>('listBlocks');
        freshMeta = new Map<string, RemoteMeta>();
        for (const meta of refreshed.blocks) {
          freshMeta.set(blockKey(meta.groupPath, meta.name), meta);
        }
      } catch (error) {
        log(`[push] 推送后刷新元数据失败: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    pushResponse.results.forEach((result, index) => {
      const candidate = validated[index];
      if (!candidate) {
        return;
      }
      if (result.ok) {
        const meta = freshMeta?.get(blockKey(candidate.groupPath, candidate.name));
        manifest.blocks[candidate.rel] = {
          name: candidate.name,
          groupPath: candidate.groupPath,
          kind: candidate.kind,
          hash: candidate.hash,
          modifiedDate: meta?.modifiedDate ?? '',
        };
        summary.pushed++;
      } else {
        summary.failed.push(`${candidate.rel}: ${result.error ?? '推送失败'}`);
      }
    });
  }

  writeManifest(root, manifest);
  return summary;
}

export async function fetchRemoteBlock(
  bridge: BridgeClient,
  name: string,
  groupPath: string[]
): Promise<RemoteBlock> {
  const response = await bridge.request<ExportBlocksResponse>('exportBlocks', { name, groupPath });
  const block = response.blocks.find((b) => b.name === name && sameGroupPath(b.groupPath, groupPath));
  if (!block) {
    throw new Error('在 TIA 中未找到该块');
  }
  if (block.kind === 'error') {
    throw new Error(block.error ?? '导出失败');
  }
  return block;
}

export async function exportSingleBlock(
  bridge: BridgeClient,
  root: string,
  manifest: Manifest,
  name: string,
  groupPath: string[],
  log: (line: string) => void
): Promise<SingleExportOutcome> {
  const response = await bridge.request<ExportBlocksResponse>('exportBlocks', { name, groupPath });
  manifest.plc = response.plc;
  const block = response.blocks.find((b) => b.name === name && sameGroupPath(b.groupPath, groupPath));
  if (!block) {
    return { status: 'error', message: '在 TIA 中未找到该块' };
  }
  if (block.kind === 'error') {
    return { status: 'error', message: block.error ?? '导出失败' };
  }

  const rel = blockRelPath(block.groupPath, block.name, block.kind);
  const content = block.content ?? '';
  const bytes = Buffer.from(content, 'utf8');
  const newHash = sha256(bytes);
  const abs = path.join(root, ...rel.split('/'));
  const entry = manifest.blocks[rel];

  if (fs.existsSync(abs)) {
    const localHash = sha256(fs.readFileSync(abs));
    if (localHash !== newHash) {
      const localModified = !entry || localHash !== entry.hash;
      if (localModified) {
        log(`[pull] 拒绝覆盖本地已修改文件: ${rel}`);
        return { status: 'conflict', message: `本地文件已修改，已取消覆盖: ${rel}` };
      }
    }
  }

  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, bytes);
  manifest.blocks[rel] = toEntry(block, newHash);
  writeManifest(root, manifest);
  log(`[pull] 已拉取块: ${rel}`);
  return { status: 'written', rel, abs, kind: block.kind };
}

function sameGroupPath(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((segment, index) => segment === right[index]);
}

function toEntry(block: RemoteBlock, hash: string): ManifestEntry {
  return {
    name: block.name,
    groupPath: block.groupPath,
    kind: block.kind === 'error' ? 'xml' : block.kind,
    hash,
    modifiedDate: block.modifiedDate ?? '',
  };
}

function listBlockFiles(blocksDir: string): string[] {
  const files: string[] = [];

  const walk = (dir: string, relative: string[]) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), [...relative, entry.name]);
      } else if (entry.isFile()) {
        files.push(['blocks', ...relative, entry.name].join('/'));
      }
    }
  };

  walk(blocksDir, []);
  return files;
}
