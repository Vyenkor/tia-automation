import * as vscode from 'vscode';

export interface ReportTable {
  columns: string[];
  rows: Array<Array<string | number | null | undefined>>;
  /** Optional per-row link to open a file at a line. */
  links?: Array<{ path: string; line?: number } | undefined>;
}

export type ReportBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string; tone?: 'info' | 'warning' | 'error' }
  | { kind: 'list'; items: string[] }
  | { kind: 'pre'; text: string }
  | { kind: 'table'; table: ReportTable }
  | { kind: 'mermaid'; text: string };

export interface Report {
  title: string;
  subtitle?: string;
  blocks: ReportBlock[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderReportHtml(report: Report): string {
  const body = report.blocks
    .map((block) => {
      switch (block.kind) {
        case 'heading':
          return `<h2>${escapeHtml(block.text)}</h2>`;
        case 'paragraph': {
          const tone = block.tone ? ` notice notice-${block.tone}` : ' paragraph';
          return `<p class="${tone}">${escapeHtml(block.text).replace(/\n/g, '<br>')}</p>`;
        }
        case 'list':
          return `<ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
        case 'pre':
          return `<pre>${escapeHtml(block.text)}</pre>`;
        case 'mermaid':
          return `<pre class="mermaid">${escapeHtml(block.text)}</pre>`;
        case 'table': {
          const header = block.table.columns.map((column) => `<th>${escapeHtml(column)}</th>`).join('');
          const rows = block.table.rows
            .map((row, rowIndex) => {
              const link = block.table.links?.[rowIndex];
              const cells = row
                .map((cell, columnIndex) => {
                  const value = escapeHtml(cell === null || cell === undefined ? '' : String(cell));
                  if (link && columnIndex === 0) {
                    return `<td><a href="#" data-open-file="${escapeHtml(link.path)}" data-line="${link.line ?? 1}">${value}</a></td>`;
                  }
                  return `<td>${value}</td>`;
                })
                .join('');
              return `<tr>${cells}</tr>`;
            })
            .join('');
          return `<div class="table-wrap"><table><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table></div>`;
        }
      }
    })
    .join('\n');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root { color-scheme: light dark; }
  body { font-family: var(--vscode-font-family, "Segoe UI", sans-serif); font-size: 13px; color: var(--vscode-foreground, #222); background: var(--vscode-editor-background, #fff); padding: 16px 22px 40px; line-height: 1.55; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  h2 { font-size: 14px; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 1px solid var(--vscode-panel-border, #ddd); }
  .subtitle { color: var(--vscode-descriptionForeground, #666); font-size: 12px; margin-bottom: 12px; }
  .notice { padding: 8px 10px; border-radius: 4px; border-left: 3px solid var(--vscode-focusBorder, #09f); background: var(--vscode-textBlockQuote-background, rgba(127,127,127,.1)); }
  .notice-warning { border-left-color: var(--vscode-editorWarning-foreground, #b58900); }
  .notice-error { border-left-color: var(--vscode-errorForeground, #d33); }
  pre { background: var(--vscode-textCodeBlock-background, rgba(127,127,127,.12)); padding: 10px 12px; border-radius: 4px; overflow: auto; font-family: var(--vscode-editor-font-family, Consolas, monospace); font-size: 12px; white-space: pre; }
  pre.mermaid { border-left: 3px solid var(--vscode-charts-purple, #8a5cf5); }
  table { border-collapse: collapse; width: 100%; font-size: 12px; }
  th, td { border: 1px solid var(--vscode-panel-border, #ddd); padding: 4px 8px; text-align: left; vertical-align: top; }
  th { background: var(--vscode-keybindingTable-headerBackground, rgba(127,127,127,.12)); position: sticky; top: 0; }
  .table-wrap { overflow: auto; max-height: 65vh; }
  a { color: var(--vscode-textLink-foreground, #0969da); text-decoration: none; cursor: pointer; }
  a:hover { text-decoration: underline; }
  ul { margin: 6px 0; padding-left: 20px; }
</style>
</head>
<body>
  <h1>${escapeHtml(report.title)}</h1>
  ${report.subtitle ? `<div class="subtitle">${escapeHtml(report.subtitle)}</div>` : ''}
  ${body}
  <script>
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('[data-open-file]').forEach((el) => {
      el.addEventListener('click', (event) => {
        event.preventDefault();
        vscode.postMessage({ type: 'openFile', path: el.getAttribute('data-open-file'), line: Number(el.getAttribute('data-line') || 1) });
      });
    });
  </script>
</body>
</html>`;
}

export class ReportPanel {
  private panel: vscode.WebviewPanel | undefined;
  private pending: Report | undefined;
  onOpenFile: ((path: string, line: number) => void) | undefined;

  show(report: Report): void {
    this.pending = report;
    if (!this.panel) {
      const panel = vscode.window.createWebviewPanel(
        'tiaAutomation.report',
        report.title,
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true, retainContextWhenHidden: true }
      );
      this.panel = panel;
      panel.onDidDispose(() => {
        if (this.panel === panel) {
          this.panel = undefined;
        }
      });
      panel.webview.onDidReceiveMessage((message: unknown) => {
        if (
          message &&
          typeof message === 'object' &&
          (message as { type?: unknown }).type === 'openFile' &&
          typeof (message as { path?: unknown }).path === 'string'
        ) {
          const line = typeof (message as { line?: unknown }).line === 'number' ? (message as { line: number }).line : 1;
          this.onOpenFile?.((message as { path: string }).path, line);
        }
      });
    } else {
      this.panel.title = report.title;
      this.panel.reveal(vscode.ViewColumn.Beside, true);
    }
    this.panel.webview.html = renderReportHtml(report);
    void this.pending;
  }

  dispose(): void {
    this.panel?.dispose();
  }
}
