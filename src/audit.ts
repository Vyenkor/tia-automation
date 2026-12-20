import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { digestValue } from './canonical';

/**
 * Append-only audit chain, modelled after the Automation Engineering Workbench:
 * one JSON record per line, each carrying the SHA-256 of the previous record
 * (`canonical JSON`, sorted keys). Editing or removing a middle record breaks
 * the chain and is reported by verifyAudit().
 */
export const AUDIT_RELATIVE_PATH = '.tia-automation/audit/audit.jsonl';
export const AUDIT_GENESIS = '0'.repeat(64);

export type AuditActor = 'mcp' | 'workbench' | 'extension';

export interface AuditRecord {
  index: number;
  timestamp: string;
  actor: AuditActor;
  tool: string;
  action: string;
  requestId: string;
  decision?: string;
  planHash?: string;
  outcome?: string;
  details?: Record<string, unknown>;
  previousHash: string;
  hash: string;
}

export interface AuditEntryInput {
  actor?: AuditActor;
  tool: string;
  action: string;
  requestId?: string;
  decision?: string;
  planHash?: string;
  outcome?: string;
  details?: Record<string, unknown>;
}

export interface AuditVerification {
  ok: boolean;
  count: number;
  file: string;
  lastHash: string;
  errors: Array<{ line: number; message: string }>;
}

export function auditLogPath(root: string): string {
  return path.join(root, ...AUDIT_RELATIVE_PATH.split('/'));
}

export function auditRecordHash(record: Omit<AuditRecord, 'hash'>): string {
  const { index, timestamp, actor, tool, action, requestId, decision, planHash, outcome, details, previousHash } = record;
  return digestValue({
    index,
    timestamp,
    actor,
    tool,
    action,
    requestId,
    decision,
    planHash,
    outcome,
    details,
    previousHash,
  });
}

function readCompleteLines(file: string): string[] {
  if (!fs.existsSync(file)) {
    return [];
  }
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

export function readAudit(root: string): AuditRecord[] {
  const records: AuditRecord[] = [];
  for (const line of readCompleteLines(auditLogPath(root))) {
    if (!line.trim()) {
      continue;
    }
    try {
      records.push(JSON.parse(line) as AuditRecord);
    } catch {
      // Malformed trailing line is reported by verifyAudit; readers keep going.
    }
  }
  return records;
}

export function appendAudit(root: string, input: AuditEntryInput): AuditRecord {
  const file = auditLogPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const records = readAudit(root);
  const previous = records[records.length - 1];
  const base: Omit<AuditRecord, 'hash'> = {
    index: previous ? previous.index + 1 : 1,
    timestamp: new Date().toISOString(),
    actor: input.actor ?? 'extension',
    tool: input.tool,
    action: input.action,
    requestId: input.requestId ?? newRequestId(),
    decision: input.decision,
    planHash: input.planHash,
    outcome: input.outcome,
    details: input.details,
    previousHash: previous ? previous.hash : AUDIT_GENESIS,
  };
  const record: AuditRecord = { ...base, hash: auditRecordHash(base) };
  const needsLeadingNewline = fs.existsSync(file) && fs.statSync(file).size > 0 && !fs.readFileSync(file, 'utf8').endsWith('\n');
  fs.appendFileSync(file, (needsLeadingNewline ? '\n' : '') + JSON.stringify(record) + '\n', 'utf8');
  return record;
}

export function verifyAudit(root: string): AuditVerification {
  const file = auditLogPath(root);
  const errors: AuditVerification['errors'] = [];
  const lines = readCompleteLines(file);
  let previousHash = AUDIT_GENESIS;
  let previousIndex = 0;
  let count = 0;
  lines.forEach((line, offset) => {
    const lineNumber = offset + 1;
    if (!line.trim()) {
      return;
    }
    let record: AuditRecord;
    try {
      record = JSON.parse(line) as AuditRecord;
    } catch {
      errors.push({ line: lineNumber, message: '无法解析为 JSON' });
      previousHash = '';
      return;
    }
    if (record.index !== previousIndex + 1) {
      errors.push({ line: lineNumber, message: `序号不连续：期望 ${previousIndex + 1}，实际 ${record.index}` });
    }
    if (record.previousHash !== previousHash) {
      errors.push({ line: lineNumber, message: 'previousHash 与上一条记录不匹配' });
    }
    const { hash, ...rest } = record;
    if (auditRecordHash(rest) !== hash) {
      errors.push({ line: lineNumber, message: '记录内容与 hash 不一致（记录已被修改）' });
    }
    previousHash = hash ?? '';
    previousIndex = record.index ?? previousIndex + 1;
    count++;
  });
  return { ok: errors.length === 0, count, file, lastHash: previousHash, errors };
}

export function newRequestId(): string {
  return crypto.randomBytes(16).toString('hex');
}
