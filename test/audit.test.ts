import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { appendAudit, auditLogPath, readAudit, verifyAudit } from '../src/audit';

function withTemp(run: (root: string) => void) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tia-audit-'));
  try {
    run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('审计链：追加记录、哈希链接与校验', () => {
  withTemp((root) => {
    const first = appendAudit(root, { tool: 'push', action: 'approval', decision: 'approved', planHash: 'a'.repeat(64) });
    const second = appendAudit(root, { tool: 'push', action: 'start', requestId: first.requestId, planHash: 'a'.repeat(64) });
    const third = appendAudit(root, { tool: 'push', action: 'end', requestId: first.requestId, planHash: 'a'.repeat(64), outcome: 'succeeded' });
    assert.equal(first.index, 1);
    assert.equal(first.previousHash, '0'.repeat(64));
    assert.equal(second.previousHash, first.hash);
    assert.equal(third.previousHash, second.hash);
    assert.equal(third.index, 3);

    const report = verifyAudit(root);
    assert.equal(report.ok, true);
    assert.equal(report.count, 3);
    assert.equal(readAudit(root).length, 3);
  });
});

test('审计链：篡改中间记录后校验失败', () => {
  withTemp((root) => {
    appendAudit(root, { tool: 'push', action: 'approval', decision: 'approved' });
    appendAudit(root, { tool: 'push', action: 'start' });
    appendAudit(root, { tool: 'push', action: 'end', outcome: 'succeeded' });
    const file = auditLogPath(root);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    const record = JSON.parse(lines[1]) as { outcome?: string };
    record.outcome = 'tampered';
    lines[1] = JSON.stringify(record);
    fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8');
    const report = verifyAudit(root);
    assert.equal(report.ok, false);
    assert.ok(report.errors.some((error) => error.message.includes('hash')));
  });
});
