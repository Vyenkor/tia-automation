import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Manifest } from './manifest';

export interface CompileMessage {
  description: string;
  path?: string;
  state: string;
  dateTime?: string;
}

export interface CompileResult {
  plc: string;
  state: string;
  errorCount: number;
  warningCount: number;
  messages: CompileMessage[];
  saveError?: string;
}

export function applyCompileResult(
  root: string,
  manifest: Manifest,
  result: CompileResult,
  collection: vscode.DiagnosticCollection,
  log: (line: string) => void
): void {
  collection.clear();

  const entries = Object.entries(manifest.blocks)
    .map(([rel, entry]) => ({ rel, entry }))
    .sort((a, b) => b.entry.name.length - a.entry.name.length);

  const diagnosticsByFile = new Map<string, vscode.Diagnostic[]>();

  for (const message of result.messages) {
    const description = message.description ?? '';
    const messagePath = message.path ?? '';
    log(`[compile][${message.state}] ${messagePath ? messagePath + ' - ' : ''}${description}`);

    const matched = entries.find(({ entry }) => containsBlockName(description, messagePath, entry.name));
    if (!matched) {
      continue;
    }

    const abs = path.join(root, ...matched.rel.split('/'));
    if (!fs.existsSync(abs)) {
      continue;
    }

    const location = parseLineColumn(`${description} ${messagePath}`);
    const text = fs.readFileSync(abs, 'utf8');
    const lineCount = Math.max(0, text.split('\n').length - 1);
    const line = location.line === undefined ? 0 : Math.min(Math.max(0, location.line), lineCount);
    const column = location.column ?? 0;

    const severity = toSeverity(message.state);
    const range = new vscode.Range(line, column, line, column + 1);
    const diagnostic = new vscode.Diagnostic(range, description || '编译消息', severity);
    diagnostic.source = 'TIA Portal';

    const list = diagnosticsByFile.get(abs) ?? [];
    list.push(diagnostic);
    diagnosticsByFile.set(abs, list);
  }

  for (const [abs, diagnostics] of diagnosticsByFile) {
    collection.set(vscode.Uri.file(abs), diagnostics);
  }
}

function containsBlockName(description: string, messagePath: string, name: string): boolean {
  const text = `${description} ${messagePath}`;
  if (!text.includes(name)) {
    return false;
  }
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|[^A-Za-z0-9_])${escaped}([^A-Za-z0-9_]|$)`);
  return pattern.test(text);
}

function parseLineColumn(text: string): { line?: number; column?: number } {
  const patterns: Array<[RegExp, boolean]> = [
    [/line\s*[:#]?\s*(\d+)(?:\s*[,，]\s*(?:column|col)\s*[:#]?\s*(\d+))?/i, true],
    [/行\s*[:：]?\s*(\d+)(?:\s*[,，]\s*列\s*[:：]?\s*(\d+))?/, true],
    [/[（(](\d+)\s*[,，:：]\s*(\d+)[）)]/, true],
  ];

  for (const [pattern, oneBased] of patterns) {
    const match = pattern.exec(text);
    if (match) {
      const line = Number(match[1]) - (oneBased ? 1 : 0);
      const column = match[2] ? Number(match[2]) - (oneBased ? 1 : 0) : 0;
      if (Number.isFinite(line) && line >= 0) {
        return { line, column: Number.isFinite(column) && column >= 0 ? column : 0 };
      }
    }
  }
  return {};
}

function toSeverity(state: string): vscode.DiagnosticSeverity {
  const normalized = state.toLowerCase();
  if (normalized.includes('error')) {
    return vscode.DiagnosticSeverity.Error;
  }
  if (normalized.includes('warning')) {
    return vscode.DiagnosticSeverity.Warning;
  }
  return vscode.DiagnosticSeverity.Information;
}
