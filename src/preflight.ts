import * as fs from 'fs';
import * as path from 'path';
import { digestValue } from './canonical';
import { listBlockFiles, RemoteMeta } from './sync';
import {
  BlockExportKind,
  Manifest,
  ManifestEntry,
  blockCompanionRelPath,
  blockKey,
  blockRelPath,
  hashBlockContent,
  parseBlockFileName,
} from './manifest';
import { parseBlockXml } from './simaticml/block';
import { parseSdSource } from './simaticml/sd';
import { validateBlockXml } from './simaticml/validate';
import { buildWorkspaceIndex, WorkspaceIndex } from './analysis/index';
import { analyzeWorkspace, AnalysisFinding, AnalysisOptions } from './analysis/semantic';
import { detectBlockLanguage } from './simaticml/block';

export interface PushPlanFile {
  rel: string;
  name: string;
  groupPath: string[];
  kind: BlockExportKind;
  action: 'create' | 'overwrite';
  contentHash: string;
  size: number;
  language?: string;
  remoteModifiedDate?: string;
}

export interface PlanTargetState {
  exists: boolean;
  modifiedDate?: string;
  consistent?: boolean;
  language?: string;
}

export interface PushPlan {
  schema: 'tia-automation.push-plan/1';
  planVersion: 1;
  planId: string;
  planHash: string;
  createdAt: string;
  projectPath: string;
  plc: string;
  files: PushPlanFile[];
  targetState: Record<string, PlanTargetState>;
}

export interface PreflightItem {
  rel: string;
  name: string;
  groupPath: string[];
  kind: BlockExportKind;
  status: 'unchanged' | 'push' | 'conflict' | 'blocked';
  reason?: string;
  contentHash?: string;
  action?: 'create' | 'overwrite';
  findings: AnalysisFinding[];
}

export interface PreflightResult {
  items: PreflightItem[];
  findings: AnalysisFinding[];
  errors: number;
  warnings: number;
  conflicts: string[];
  blockers: string[];
  plan?: PushPlan;
  planBase: Omit<PushPlan, 'planId' | 'planHash' | 'createdAt'>;
  index: WorkspaceIndex;
}

export interface PreflightOptions {
  root: string;
  manifest: Manifest;
  remoteBlocks: RemoteMeta[];
  projectPath?: string;
  plc?: string;
  semanticRules?: boolean;
  lint?: boolean;
  disabledRules?: string[];
  /** Offline preview: no TIA metadata is available, so remote conflicts are not evaluated. */
  offline?: boolean;
}

function toManifestEntry(meta: RemoteMeta): ManifestEntry {
  return {
    name: meta.name,
    groupPath: meta.groupPath,
    kind: 'xml',
    language: meta.language,
    hash: '',
    modifiedDate: meta.modifiedDate,
  };
}

function canonicalLanguage(value: string | undefined): string {
  return (value ?? '').trim().toUpperCase();
}

export function computePlanHash(base: Omit<PushPlan, 'planId' | 'planHash' | 'createdAt'>): string {
  return digestValue(base);
}

export function buildPushPlan(base: Omit<PushPlan, 'planId' | 'planHash' | 'createdAt'>, now = new Date()): PushPlan {
  const planHash = computePlanHash(base);
  return {
    ...base,
    planId: planHash.slice(0, 16),
    planHash,
    createdAt: now.toISOString(),
  };
}

/** Returns human-readable reasons why a previously approved plan no longer matches TIA. */
export function checkPlanStale(
  plan: PushPlan,
  current: { projectPath: string; plc: string; remoteBlocks: RemoteMeta[] }
): string[] {
  const reasons: string[] = [];
  if (plan.projectPath && current.projectPath && plan.projectPath !== current.projectPath) {
    reasons.push(`项目已变化：批准时为 ${plan.projectPath}，当前为 ${current.projectPath}`);
  }
  if (plan.plc && current.plc && plan.plc !== current.plc) {
    reasons.push(`PLC 已切换：批准时为 ${plan.plc}，当前为 ${current.plc}`);
  }
  const remoteByKey = new Map<string, RemoteMeta>();
  for (const meta of current.remoteBlocks) {
    remoteByKey.set(blockKey(meta.groupPath, meta.name), meta);
  }
  for (const file of plan.files) {
    const key = `${file.groupPath.join('/')}|${file.name}`;
    const expected = plan.targetState[key];
    const remote = remoteByKey.get(blockKey(file.groupPath, file.name));
    if (file.action === 'create') {
      if (remote) {
        reasons.push(`${file.rel}：批准时目标不存在，当前 TIA 中已存在同名块`);
      }
      continue;
    }
    if (!remote) {
      reasons.push(`${file.rel}：批准时目标存在，当前 TIA 中该块已不存在`);
      continue;
    }
    if (expected?.modifiedDate !== remote.modifiedDate) {
      reasons.push(`${file.rel}：TIA 侧修改时间已变化（批准时 ${expected?.modifiedDate ?? '?'}，当前 ${remote.modifiedDate}）`);
    }
    if (expected?.consistent !== undefined && remote.consistent !== undefined && expected.consistent !== remote.consistent) {
      reasons.push(`${file.rel}：TIA 侧一致性状态已变化`);
    }
  }
  return reasons;
}

function localFindingsForFile(
  rel: string,
  abs: string,
  kind: BlockExportKind,
  content: string,
  root: string
): AnalysisFinding[] {
  const findings: AnalysisFinding[] = [];
  const add = (line: number, column: number, severity: AnalysisFinding['severity'], rule: string, message: string) => {
    findings.push({ file: rel, absPath: abs, line, column, severity, rule, message });
  };
  if (kind === 'xml') {
    for (const diagnostic of validateBlockXml(content)) {
      add(diagnostic.line, diagnostic.column, diagnostic.severity, 'block-structure', diagnostic.message);
    }
  } else if (kind === 'sd') {
    const resPath = abs.slice(0, -'.s7dcl'.length) + '.s7res';
    if (!fs.existsSync(resPath)) {
      add(1, 1, 'warning', 'sd-resource-missing', '缺少配套的 .s7res 资源文件；多语言标题和注释可能丢失');
    }
    try {
      const parsed = parseSdSource(content, fs.existsSync(resPath) ? fs.readFileSync(resPath, 'utf8') : undefined);
      for (const diagnostic of parsed.diagnostics) {
        add(diagnostic.line, diagnostic.column, diagnostic.severity, 'sd-structure', diagnostic.message);
      }
      for (const network of parsed.networks) {
        for (const diagnostic of network.diagnostics) {
          add(diagnostic.line, diagnostic.column, diagnostic.severity, 'sd-network', diagnostic.message);
        }
      }
    } catch (error) {
      add(1, 1, 'error', 'sd-parse', error instanceof Error ? error.message : String(error));
    }
  } else if (kind === 'db') {
    // Duplicate member declarations in one section are rejected by TIA on import.
    const seen = new Map<string, number>();
    const lines = content.split(/\r?\n/);
    lines.forEach((line, index) => {
      const match = line.match(/^\s*("?[A-Za-z_][\w ]*"?)\s*:\s*[^=]+?;?\s*$/);
      if (match) {
        const name = match[1].replace(/"/g, '').trim().toLowerCase();
        if (seen.has(name)) {
          add(index + 1, 1, 'error', 'db-duplicate-member', `成员 ${match[1].trim()} 重复声明（首次在第 ${seen.get(name)} 行）`);
        } else {
          seen.set(name, index + 1);
        }
      }
    });
  } else if (kind === 'scl') {
    const header = content.match(/^\s*(?:FUNCTION_BLOCK|FUNCTION|ORGANIZATION_BLOCK|DATA_BLOCK|TYPE)\s+(?:"[^"]+"|[A-Za-z_]\w*)/m);
    if (!header && content.trim().length > 0 && !/^\s*\{/.test(content)) {
      add(1, 1, 'error', 'scl-header', 'SCL 源缺少块声明（FUNCTION / FUNCTION_BLOCK / DATA_BLOCK 等）');
    }
  }
  void root;
  return findings;
}

/**
 * Runs the read-only preflight for a push: classifies every changed block,
 * validates the local files, runs semantic rules over the whole workspace and
 * computes a deterministic push plan with its plan hash.
 */
export function runPreflight(options: PreflightOptions): PreflightResult {
  const { root, manifest, remoteBlocks } = options;
  const blocksDir = path.join(root, 'blocks');
  const items: PreflightItem[] = [];
  const conflicts: string[] = [];
  const blockers: string[] = [];
  const analysisOptions: AnalysisOptions = {
    semanticRules: options.semanticRules !== false,
    lint: options.lint,
    disabledRules: options.disabledRules,
  };
  const index = buildWorkspaceIndex(root);
  const semanticFindings = analyzeWorkspace(index, analysisOptions);
  const findingsByFile = new Map<string, AnalysisFinding[]>();
  for (const finding of semanticFindings) {
    const list = findingsByFile.get(finding.file) ?? [];
    list.push(finding);
    findingsByFile.set(finding.file, list);
  }
  const allFindings: AnalysisFinding[] = [...semanticFindings];

  const entryByKey = new Map<string, ManifestEntry>();
  for (const entry of Object.values(manifest.blocks)) {
    entryByKey.set(blockKey(entry.groupPath, entry.name), entry);
  }
  const remoteByKey = new Map<string, RemoteMeta>();
  for (const meta of remoteBlocks) {
    remoteByKey.set(blockKey(meta.groupPath, meta.name), meta);
  }

  const planFiles: PushPlanFile[] = [];
  const targetState: Record<string, PlanTargetState> = {};
  const localValidation: AnalysisFinding[] = [];

  if (fs.existsSync(blocksDir)) {
    for (const rel of listBlockFiles(blocksDir)) {
      const sub = rel.split('/').slice(1);
      const fileName = sub[sub.length - 1];
      const parsedName = parseBlockFileName(fileName);
      if (!parsedName) {
        continue;
      }
      const { name, kind } = parsedName;
      const groupPath = sub.slice(0, -1);
      const abs = path.join(root, ...rel.split('/'));
      let content: string;
      try {
        content = fs.readFileSync(abs, 'utf8');
      } catch (error) {
        const message = `读取失败: ${error instanceof Error ? error.message : String(error)}`;
        blockers.push(`${rel}：${message}`);
        items.push({ rel, name, groupPath, kind, status: 'blocked', reason: message, findings: [] });
        continue;
      }
      let resource: string | undefined;
      if (kind === 'sd') {
        const companionRel = blockCompanionRelPath(rel);
        const companionAbs = companionRel ? path.join(root, ...companionRel.split('/')) : undefined;
        if (companionAbs && fs.existsSync(companionAbs)) {
          resource = fs.readFileSync(companionAbs, 'utf8');
        }
      }
      const contentHash = hashBlockContent(kind, content, resource);
      const entry = manifest.blocks[rel] ?? entryByKey.get(blockKey(groupPath, name));
      if (entry && entry.hash === contentHash) {
        items.push({ rel, name, groupPath, kind, status: 'unchanged', contentHash, findings: [] });
        continue;
      }
      const fileFindings = localFindingsForFile(rel, abs, kind, content, root);
      localValidation.push(...fileFindings);
      const semantic = findingsByFile.get(rel) ?? [];
      const findings = [...fileFindings, ...semantic];
      const errors = findings.filter((item) => item.severity === 'error');
      const remote = remoteByKey.get(blockKey(groupPath, name));
      const item: PreflightItem = { rel, name, groupPath, kind, status: 'push', findings, contentHash };
      if (options.offline) {
        item.action = entry ? 'overwrite' : 'create';
      } else if (entry) {
        if (!remote) {
          item.status = 'conflict';
          item.reason = 'TIA 中该块已不存在';
        } else if (remote.modifiedDate !== entry.modifiedDate) {
          item.status = 'conflict';
          item.reason = 'TIA 侧已被修改（请先拉取或核对）';
        } else {
          item.action = 'overwrite';
        }
      } else if (remote) {
        item.status = 'conflict';
        item.reason = 'TIA 中已存在同名块但清单无记录';
      } else {
        item.action = 'create';
      }
      if (item.status === 'conflict') {
        conflicts.push(`${rel}：${item.reason}`);
        blockers.push(`${rel}：${item.reason}`);
      } else if (errors.length > 0) {
        item.status = 'blocked';
        item.reason = errors[0].message;
        blockers.push(`${rel}：${errors[0].message}${errors.length > 1 ? ` 等 ${errors.length} 个错误` : ''}`);
      } else {
        const language = canonicalLanguage(entry?.language) || detectLanguageForFile(kind, content) || canonicalLanguage(remote?.language) || undefined;
        planFiles.push({
          rel,
          name,
          groupPath,
          kind,
          action: item.action ?? 'create',
          contentHash,
          size: Buffer.byteLength(content, 'utf8') + (resource ? Buffer.byteLength(resource, 'utf8') : 0),
          language,
          remoteModifiedDate: remote?.modifiedDate,
        });
        const key = `${groupPath.join('/')}|${name}`;
        targetState[key] = remote
          ? {
              exists: true,
              modifiedDate: remote.modifiedDate,
              consistent: remote.consistent,
              language: canonicalLanguage(remote.language),
            }
          : entry
            ? { exists: true, modifiedDate: entry.modifiedDate, language: canonicalLanguage(entry.language) }
            : { exists: false };
      }
      items.push(item);
    }
  }

  planFiles.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const planBase: PreflightResult['planBase'] = {
    schema: 'tia-automation.push-plan/1',
    planVersion: 1,
    projectPath: options.projectPath ?? manifest.projectPath ?? '',
    plc: options.plc ?? manifest.plc ?? '',
    files: planFiles,
    targetState,
  };
  const all = [...allFindings, ...localValidation];
  const result: PreflightResult = {
    items,
    findings: all,
    errors: all.filter((item) => item.severity === 'error').length,
    warnings: all.filter((item) => item.severity === 'warning').length,
    conflicts,
    blockers,
    planBase,
    index,
  };
  if (planFiles.length > 0 && blockers.length === 0) {
    result.plan = buildPushPlan(planBase);
  }
  return result;
}

function detectLanguageForFile(kind: BlockExportKind, content: string): string | undefined {
  if (kind === 'scl') {
    return 'SCL';
  }
  if (kind === 'db') {
    return 'DB';
  }
  if (kind === 'sd') {
    const match = content.match(/S7_(?:PreferredLanguage|Language)\s*:=\s*"([^"]+)"/i);
    return match?.[1]?.toUpperCase();
  }
  return detectBlockLanguage(content);
}

/** Builds a manifest entry skeleton for tests and callers. */
export function manifestEntryFor(meta: RemoteMeta): ManifestEntry {
  return toManifestEntry(meta);
}

/** Convenience helper used by the extension to describe a planned file for the approval card. */
export function describePlanFile(file: PushPlanFile): string {
  const target = [...file.groupPath, file.name].join('/');
  const action = file.action === 'create' ? '新建' : '覆盖';
  return `${action} ${target} [${file.kind}] sha256=${file.contentHash.slice(0, 12)}… (${file.size} 字节)`;
}

export function plannedRelPath(file: PushPlanFile): string {
  return blockRelPath(file.groupPath, file.name, file.kind);
}

export function inlineValidateBlockXml(xml: string) {
  try {
    parseBlockXml(xml);
    return validateBlockXml(xml);
  } catch {
    return validateBlockXml(xml);
  }
}
