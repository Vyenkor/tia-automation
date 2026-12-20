import * as fs from 'fs';
import * as path from 'path';
import { appendAudit, newRequestId, readAudit } from './audit';
import { BridgeClient } from './bridge';
import {
  BlockExportKind,
  Manifest,
  hashBlockContent,
  hashBlockFiles,
} from './manifest';
import { checkPlanStale, PreflightResult, PushPlan, runPreflight } from './preflight';
import { ListBlocksResponse, PushSummary, RemoteMeta } from './sync';

export interface UnsettledFile {
  rel: string;
  name: string;
  groupPath: string[];
  kind: BlockExportKind;
  contentHash: string;
  action: 'create' | 'overwrite';
}

export interface UnsettledEntry {
  requestId: string;
  planHash: string;
  createdAt: string;
  files: UnsettledFile[];
  settled?: { outcome: 'applied' | 'not-applied'; verifiedAt: string };
}

export interface PushStages {
  write: 'done' | 'failed' | 'partial' | 'unknown' | 'not-done' | 'not-applicable';
  readback: 'done' | 'failed' | 'partial' | 'unknown' | 'not-done' | 'not-applicable';
  compile: 'done' | 'failed' | 'partial' | 'unknown' | 'not-done' | 'not-applicable';
  save: 'done' | 'failed' | 'partial' | 'unknown' | 'not-done' | 'not-applicable';
  download: 'done' | 'failed' | 'partial' | 'unknown' | 'not-done' | 'not-applicable';
  behavior: 'done' | 'failed' | 'partial' | 'unknown' | 'not-done' | 'not-applicable';
}

export interface PushWorkflowResult {
  status: 'noop' | 'blocked' | 'rejected' | 'stale' | 'done' | 'partial' | 'failed' | 'unknown';
  summary: PushSummary;
  stages?: PushStages;
  requestId?: string;
  plan?: PushPlan;
  preflight?: PreflightResult;
  reasons?: string[];
  readbackFailed?: string[];
}

export interface PushWorkflowDeps {
  bridge: BridgeClient;
  root: string;
  manifest: Manifest;
  projectPath: string;
  plc: string;
  log: (line: string) => void;
  approve: (plan: PushPlan, preflight: PreflightResult) => Promise<boolean>;
  semanticRules?: boolean;
  lint?: boolean;
}

interface PushResponse {
  results: Array<{ name: string; groupPath: string[]; kind: string; ok: boolean; error?: string }>;
  saved: boolean;
  saveError?: string;
}

export const UNSETTLED_RELATIVE_PATH = '.tia-automation/unsettled.json';

export function unsettledPath(root: string): string {
  return path.join(root, ...UNSETTLED_RELATIVE_PATH.split('/'));
}

export function readUnsettled(root: string): UnsettledEntry[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(unsettledPath(root), 'utf8')) as UnsettledEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeUnsettled(root: string, entries: UnsettledEntry[]): void {
  const file = unsettledPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(entries, null, 2) + '\n', 'utf8');
}

export function recordUnsettled(root: string, plan: PushPlan, requestId: string): void {
  const entries = readUnsettled(root);
  entries.push({
    requestId,
    planHash: plan.planHash,
    createdAt: new Date().toISOString(),
    files: plan.files.map((file) => ({
      rel: file.rel,
      name: file.name,
      groupPath: file.groupPath,
      kind: file.kind,
      contentHash: file.contentHash,
      action: file.action,
    })),
  });
  writeUnsettled(root, entries);
}

function readResource(root: string, rel: string): string | undefined {
  if (!rel.toLowerCase().endsWith('.s7dcl')) {
    return undefined;
  }
  const resRel = rel.slice(0, -'.s7dcl'.length) + '.s7res';
  const abs = path.join(root, ...resRel.split('/'));
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : undefined;
}

function sameGroup(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((segment, index) => segment === right[index]);
}

function stages(partial: Partial<PushStages>): PushStages {
  return {
    write: 'not-done',
    readback: 'not-done',
    compile: 'not-done',
    save: 'not-done',
    download: 'not-applicable',
    behavior: 'not-applicable',
    ...partial,
  };
}

/**
 * Guarded push workflow modelled after the Automation Engineering Workbench:
 * preflight → deterministic plan hash → explicit human approval → staleness
 * re-check → execute once → readback verification → audit chain. A transport
 * failure during execution is recorded as an unsettled (unknown) write and is
 * never retried automatically.
 */
export async function pushWithApproval(deps: PushWorkflowDeps): Promise<PushWorkflowResult> {
  const { bridge, root, manifest, log } = deps;
  const summary: PushSummary = { pushed: 0, unchanged: 0, conflicts: [], failed: [] };
  const metaResponse = await bridge.request<ListBlocksResponse>('listBlocks');
  manifest.plc = metaResponse.plc;
  const remoteBlocks = metaResponse.blocks;

  const preflight = runPreflight({
    root,
    manifest,
    remoteBlocks,
    projectPath: deps.projectPath,
    plc: deps.plc,
    semanticRules: deps.semanticRules,
    lint: deps.lint,
  });
  summary.unchanged = preflight.items.filter((item) => item.status === 'unchanged').length;
  summary.conflicts = [...preflight.conflicts];
  if (preflight.blockers.length > 0) {
    log('[push] 导入前检查未通过：');
    preflight.blockers.forEach((reason) => log(`[push]   ${reason}`));
    return { status: 'blocked', summary, preflight, reasons: preflight.blockers };
  }
  const plan = preflight.plan;
  if (!plan || plan.files.length === 0) {
    log('[push] 没有需要推送的变更');
    return { status: 'noop', summary, preflight, plan: undefined };
  }
  log(`[push] 预检通过：${plan.files.length} 个块待推送，planHash=${plan.planHash}`);

  const decision = await deps.approve(plan, preflight);
  if (!decision) {
    appendAudit(root, {
      tool: 'push',
      action: 'approval',
      decision: 'denied',
      planHash: plan.planHash,
      outcome: 'rejected',
      details: { files: plan.files.map((file) => file.rel) },
    });
    return { status: 'rejected', summary, preflight, plan, reasons: ['用户拒绝了推送'] };
  }
  appendAudit(root, {
    tool: 'push',
    action: 'approval',
    decision: 'approved',
    planHash: plan.planHash,
    details: { files: plan.files.map((file) => file.rel) },
  });

  // Re-check TIA state after approval: any change makes the plan stale.
  let freshMeta: ListBlocksResponse;
  try {
    freshMeta = await bridge.request<ListBlocksResponse>('listBlocks');
  } catch (error) {
    const reason = `批准后无法重新读取 TIA 状态：${error instanceof Error ? error.message : String(error)}`;
    appendAudit(root, { tool: 'push', action: 'end', planHash: plan.planHash, outcome: 'rejected', details: { reason } });
    return { status: 'stale', summary, preflight, plan, reasons: [reason] };
  }
  const staleReasons = checkPlanStale(plan, {
    projectPath: deps.projectPath,
    plc: freshMeta.plc || deps.plc,
    remoteBlocks: freshMeta.blocks,
  });
  if (staleReasons.length > 0) {
    appendAudit(root, {
      tool: 'push',
      action: 'end',
      planHash: plan.planHash,
      outcome: 'rejected',
      details: { code: 'PLAN_STALE', reasons: staleReasons },
    });
    return { status: 'stale', summary, preflight, plan, reasons: staleReasons };
  }

  // Re-read local files and verify content hashes have not changed since preview.
  const files: Array<{ name: string; groupPath: string[]; kind: BlockExportKind; content: string; resourceContent?: string }> = [];
  for (const planned of plan.files) {
    const abs = path.join(root, ...planned.rel.split('/'));
    if (!fs.existsSync(abs)) {
      const reason = `${planned.rel} 在批准后被删除`;
      appendAudit(root, { tool: 'push', action: 'end', planHash: plan.planHash, outcome: 'rejected', details: { code: 'PLAN_STALE', reasons: [reason] } });
      return { status: 'stale', summary, preflight, plan, reasons: [reason] };
    }
    const content = fs.readFileSync(abs, 'utf8');
    const resource = readResource(root, planned.rel);
    const hash = hashBlockContent(planned.kind, content, resource);
    if (hash !== planned.contentHash) {
      const reason = `${planned.rel} 在批准后已被修改（内容哈希变化）`;
      appendAudit(root, { tool: 'push', action: 'end', planHash: plan.planHash, outcome: 'rejected', details: { code: 'PLAN_STALE', reasons: [reason] } });
      return { status: 'stale', summary, preflight, plan, reasons: [reason] };
    }
    files.push({
      name: planned.name,
      groupPath: planned.groupPath,
      kind: planned.kind,
      content,
      resourceContent: resource,
    });
  }

  const requestId = newRequestId();
  appendAudit(root, {
    tool: 'push',
    action: 'start',
    requestId,
    planHash: plan.planHash,
    details: { files: plan.files.map((file) => ({ rel: file.rel, action: file.action, contentHash: file.contentHash })) },
  });

  let response: PushResponse;
  try {
    response = await bridge.request<PushResponse>('push', { files, save: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`[push] 执行结果未知: ${message}`);
    recordUnsettled(root, plan, requestId);
    appendAudit(root, {
      tool: 'push',
      action: 'end',
      requestId,
      planHash: plan.planHash,
      outcome: 'unknown',
      details: { code: 'OUTCOME_UNKNOWN', message },
    });
    summary.failed.push(`执行结果未知（请求 ${requestId}）：${message}`);
    return {
      status: 'unknown',
      summary,
      requestId,
      plan,
      preflight,
      stages: stages({ write: 'unknown', readback: 'unknown', save: 'unknown' }),
      reasons: ['推送执行期间桥接中断或异常，写入结果未知；不会自动重试。请使用「核对未确认写入」命令确认 TIA 侧实际状态。'],
    };
  }

  summary.saveError = response.saveError;
  // Read back the imported blocks to verify presence and consistency.
  let readbackMeta: Map<string, RemoteMeta> | undefined;
  try {
    const refreshed = await bridge.request<ListBlocksResponse>('listBlocks');
    readbackMeta = new Map<string, RemoteMeta>();
    for (const meta of refreshed.blocks) {
      readbackMeta.set(`${meta.groupPath.join('/')}|${meta.name}`, meta);
    }
  } catch (error) {
    log(`[push] 推送后读回失败: ${error instanceof Error ? error.message : String(error)}`);
  }
  const readbackFailed: string[] = [];
  let okCount = 0;
  let failedCount = 0;
  response.results.forEach((result, index) => {
    const planned = plan.files[index];
    if (!planned) {
      return;
    }
    if (!result.ok) {
      failedCount++;
      summary.failed.push(`${planned.rel}: ${result.error ?? '推送失败'}`);
      return;
    }
    okCount++;
    const meta = readbackMeta?.get(`${planned.groupPath.join('/')}|${planned.name}`);
    if (!readbackMeta) {
      readbackFailed.push(`${planned.rel}：无法读回 TIA 元数据`);
      return;
    }
    if (!meta) {
      readbackFailed.push(`${planned.rel}：TIA 中未找到导入后的块`);
      return;
    }
    if (meta.consistent === false) {
      readbackFailed.push(`${planned.rel}：导入后块不一致（需编译），未更新本地清单`);
      return;
    }
    manifest.blocks[planned.rel] = {
      name: planned.name,
      groupPath: planned.groupPath,
      kind: planned.kind,
      language: planned.language ?? meta.language,
      hash: planned.contentHash,
      modifiedDate: meta.modifiedDate,
    };
    summary.pushed++;
  });

  const writeStage: PushStages['write'] = okCount === plan.files.length ? 'done' : okCount > 0 ? 'partial' : 'failed';
  const readbackStage: PushStages['readback'] =
    !readbackMeta || readbackFailed.length === plan.files.length
      ? readbackMeta
        ? 'failed'
        : 'unknown'
      : readbackFailed.length > 0
        ? 'partial'
        : 'done';
  const saveStage: PushStages['save'] = response.saveError ? 'failed' : response.saved ? 'done' : 'not-done';
  const computedStages = stages({ write: writeStage, readback: readbackStage, save: saveStage });
  const outcome = okCount === plan.files.length && readbackFailed.length === 0 ? 'succeeded' : okCount > 0 ? 'partial' : 'failed';
  appendAudit(root, {
    tool: 'push',
    action: 'end',
    requestId,
    planHash: plan.planHash,
    outcome,
    details: {
      stages: computedStages,
      pushed: summary.pushed,
      failed: failedCount,
      readbackFailed,
      saveError: response.saveError,
    },
  });
  const status: PushWorkflowResult['status'] =
    okCount === plan.files.length && readbackFailed.length === 0
      ? 'done'
      : okCount > 0
        ? 'partial'
        : 'failed';
  return { status, summary, stages: computedStages, requestId, plan, preflight, readbackFailed };
}

export interface SettleResult {
  requestId: string;
  outcome: 'applied' | 'not-applied' | 'unknown';
  detail: string;
}

/**
 * Re-reads the TIA project to settle writes whose outcome was unknown.
 * Compares exported block content hashes with the planned content.
 */
export async function settleUnsettled(
  bridge: BridgeClient,
  root: string,
  log: (line: string) => void
): Promise<SettleResult[]> {
  const entries = readUnsettled(root);
  const results: SettleResult[] = [];
  for (const entry of entries) {
    if (entry.settled) {
      continue;
    }
    let applied = 0;
    let notApplied = 0;
    let unknown = 0;
    const details: string[] = [];
    for (const file of entry.files) {
      try {
        const response = await bridge.request<{ plc: string; blocks: Array<{ name: string; groupPath: string[]; kind: string; content?: string; resourceContent?: string; error?: string }> }>(
          'exportBlocks',
          { name: file.name, groupPath: file.groupPath }
        );
        const block = response.blocks.find((item) => item.name === file.name && sameGroup(item.groupPath, file.groupPath));
        if (!block) {
          notApplied++;
          details.push(`${file.rel}: 未找到`);
          continue;
        }
        if (block.kind === 'error' || !block.content) {
          unknown++;
          details.push(`${file.rel}: 读取失败 ${block.error ?? ''}`);
          continue;
        }
        const hash = hashBlockContent(block.kind as BlockExportKind, block.content, block.resourceContent);
        if (hash === file.contentHash) {
          applied++;
          details.push(`${file.rel}: 内容一致`);
        } else {
          unknown++;
          details.push(`${file.rel}: 内容与本地不一致`);
        }
      } catch (error) {
        unknown++;
        details.push(`${file.rel}: 读取异常 ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const outcome: SettleResult['outcome'] = unknown > 0 ? 'unknown' : applied === entry.files.length ? 'applied' : notApplied === entry.files.length ? 'not-applied' : 'unknown';
    if (outcome !== 'unknown') {
      entry.settled = { outcome, verifiedAt: new Date().toISOString() };
    }
    const detail = details.join('；');
    log(`[settle] ${entry.requestId}: ${outcome} — ${detail}`);
    appendAudit(root, {
      tool: 'push',
      action: 'settle',
      requestId: entry.requestId,
      planHash: entry.planHash,
      outcome,
      details: { detail },
    });
    results.push({ requestId: entry.requestId, outcome, detail });
  }
  writeUnsettled(root, entries);
  return results;
}

export function hasAuditRequest(root: string, requestId: string): boolean {
  return readAudit(root).some((record) => record.requestId === requestId);
}

export { hashBlockFiles };
