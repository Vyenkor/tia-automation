import { layoutNetwork } from '../lad/layout';
import { parseBlockXml } from '../simaticml/block';
import {
  BlockMeta,
  DbBlock,
  DbMember,
  Diagnostic,
  LadBlock,
  ParsedBlock,
} from '../simaticml/model';
import { XmlParseError } from '../simaticml/xml';
import { highlightScl } from './highlight';
import { escapeXml, renderNetworkSvg } from './svg';

export interface PreviewOptions {
  name?: string;
  sourceLabel?: string;
  notice?: string;
  canRefresh?: boolean;
}

export interface PreviewDocument {
  kind: 'lad' | 'db' | 'source' | 'unsupported' | 'error';
  title: string;
  html: string;
  diagnostics: Diagnostic[];
  rawText: string;
  meta?: BlockMeta;
}

const MAX_RAW_DISPLAY = 200000;

export function buildPreviewFromXml(xml: string, options: PreviewOptions = {}): PreviewDocument {
  let parsed: ParsedBlock;
  try {
    parsed = parseBlockXml(xml);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const line = error instanceof XmlParseError ? error.line : 1;
    const column = error instanceof XmlParseError ? error.column : 1;
    const diagnostic: Diagnostic = { severity: 'error', line, column, message };
    const title = options.name ?? '块';
    const html = renderPage({
      title,
      badges: [],
      subtitle: options.sourceLabel ?? '',
      notice: options.notice,
      diagnostics: [diagnostic],
      canRefresh: options.canRefresh,
      body: `<div class="notice notice-error">无法解析 SimaticML XML：${escapeHtml(message)}</div>${renderCodeBlock('XML 原文', xml)}`,
    });
    return { kind: 'error', title, html, diagnostics: [diagnostic], rawText: xml };
  }

  if (parsed.kind === 'lad') {
    return renderLadDocument(parsed, xml, options);
  }
  if (parsed.kind === 'db') {
    return renderDbDocument(parsed, xml, options);
  }

  const diagnostics = parsed.diagnostics;
  const title = formatTitle(parsed.meta, options.name);
  const html = renderPage({
    title,
    badges: badgesFor(parsed.meta),
    subtitle: options.sourceLabel ?? '',
    notice: options.notice,
    diagnostics,
    canRefresh: options.canRefresh,
    body: `<div class="notice notice-info">${escapeHtml(parsed.reason)}。以下显示只读原文。</div>${renderCodeBlock('块 XML 原文', xml)}`,
  });
  return { kind: 'unsupported', title, html, diagnostics, rawText: xml, meta: parsed.meta };
}

export function buildErrorDocument(
  title: string,
  message: string,
  options: PreviewOptions & { rawText?: string } = {}
): PreviewDocument {
  const diagnostic: Diagnostic = { severity: 'error', line: 1, column: 1, message };
  const body =
    `<div class="notice notice-error">${escapeHtml(message)}</div>` +
    (options.rawText ? renderCodeBlock('原文', options.rawText) : '');
  const html = renderPage({
    title,
    badges: [],
    subtitle: options.sourceLabel ?? '',
    notice: options.notice,
    diagnostics: [diagnostic],
    canRefresh: options.canRefresh,
    body,
  });
  return { kind: 'error', title, html, diagnostics: [diagnostic], rawText: options.rawText ?? '' };
}

export function buildPreviewFromSource(
  text: string,
  language: 'scl' | 's7db',
  options: PreviewOptions = {}
): PreviewDocument {
  const title = options.name ?? (language === 'scl' ? 'SCL 块' : 'DB 源文件');
  const badges = [language === 'scl' ? 'SCL' : 'S7DB'];
  const html = renderPage({
    title,
    badges,
    subtitle: options.sourceLabel ?? '',
    notice: options.notice,
    diagnostics: [],
    canRefresh: options.canRefresh,
    body: `<section class="source-block"><pre class="code"><code>${highlightScl(text)}</code></pre></section>`,
  });
  return { kind: 'source', title, html, diagnostics: [], rawText: text };
}

function renderLadDocument(block: LadBlock, xml: string, options: PreviewOptions): PreviewDocument {
  const diagnostics = [
    ...block.diagnostics,
    ...block.networks.flatMap((network) => network.diagnostics),
  ];
  const networksHtml = block.networks
    .map((network) => {
      const hasError = network.diagnostics.some((item) => item.severity === 'error');
      const header = `<div class="network-header"><span class="network-no">程序段 ${network.index}</span>${
        network.title ? `<span class="network-title">${escapeHtml(network.title)}</span>` : ''
      }${hasError ? '<span class="badge badge-error">有错误</span>' : ''}</div>`;
      const comment = network.comment
        ? `<div class="network-comment">${escapeHtml(network.comment)}</div>`
        : '';
      let body: string;
      if (network.empty) {
        body = '<div class="empty-network">空程序段</div>';
      } else {
        const layout = layoutNetwork(network);
        body = `<div class="network-scroll">${renderNetworkSvg(network, layout)}</div>`;
      }
      return `<section class="network">${header}${comment}${body}</section>`;
    })
    .join('\n');

  const title = formatTitle(block.meta, options.name);
  const html = renderPage({
    title,
    badges: badgesFor(block.meta),
    subtitle: options.sourceLabel ?? '',
    notice: options.notice,
    diagnostics,
    showZoom: true,
    canRefresh: options.canRefresh,
    body: block.networks.length > 0 ? networksHtml : '<div class="empty-network">该块没有程序段</div>',
  });
  return { kind: 'lad', title, html, diagnostics, rawText: xml, meta: block.meta };
}

function renderDbDocument(block: DbBlock, xml: string, options: PreviewOptions): PreviewDocument {
  const diagnostics = block.diagnostics;
  const sectionsHtml = block.sections
    .map((section) => {
      const rows: string[] = [];
      for (const member of section.members) {
        appendMemberRows(member, 0, rows);
      }
      const table =
        rows.length > 0
          ? `<table class="db-table"><thead><tr><th>名称</th><th>数据类型</th><th>起始值</th><th>保持性</th><th>注释</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
          : '<div class="empty-network">（无成员）</div>';
      return `<section class="db-section"><h2 class="db-section-title">${escapeHtml(section.name || '未命名分区')}</h2>${table}</section>`;
    })
    .join('\n');

  const title = formatTitle(block.meta, options.name);
  const html = renderPage({
    title,
    badges: badgesFor(block.meta),
    subtitle: options.sourceLabel ?? '',
    notice: options.notice,
    diagnostics,
    canRefresh: options.canRefresh,
    body: block.sections.length > 0 ? sectionsHtml : '<div class="empty-network">该 DB 块没有接口定义</div>',
  });
  return { kind: 'db', title, html, diagnostics, rawText: xml, meta: block.meta };
}

function appendMemberRows(member: DbMember, depth: number, rows: string[]): void {
  const indent = depth * 18;
  rows.push(
    `<tr><td class="col-name" style="padding-left:${12 + indent}px">${escapeHtml(member.name)}</td>` +
      `<td class="col-type">${escapeHtml(member.datatype)}</td>` +
      `<td class="col-value">${escapeHtml(member.startValue ?? '')}</td>` +
      `<td class="col-retain">${escapeHtml(formatRemanence(member.remanence))}</td>` +
      `<td class="col-comment">${escapeHtml(member.comment ?? '').replace(/\n/g, '<br>')}</td></tr>`
  );
  for (const section of member.children) {
    for (const child of section.members) {
      appendMemberRows(child, depth + 1, rows);
    }
  }
}

function formatRemanence(remanence: string | undefined): string {
  if (!remanence) return '';
  if (remanence === 'Retain') return '保持';
  if (remanence === 'NonRetain') return '非保持';
  return remanence;
}

function renderCodeBlock(title: string, content: string): string {
  const truncated = content.length > MAX_RAW_DISPLAY;
  const shown = truncated ? content.slice(0, MAX_RAW_DISPLAY) : content;
  const note = truncated ? `<div class="notice notice-info">内容过长，仅显示前 ${MAX_RAW_DISPLAY} 个字符。</div>` : '';
  return `${note}<section class="source-block"><h2 class="source-title">${escapeHtml(title)}</h2><pre class="code"><code>${escapeHtml(shown)}</code></pre></section>`;
}

function formatTitle(meta: BlockMeta, fallbackName?: string): string {
  const name = meta.name || fallbackName || '（未命名块）';
  return meta.number ? `${name} (${meta.blockType} ${meta.number})` : `${name} (${meta.blockType})`;
}

function badgesFor(meta: BlockMeta): string[] {
  return [meta.blockType, meta.language].filter((item): item is string => Boolean(item));
}

interface PageInput {
  title: string;
  badges: string[];
  subtitle: string;
  notice?: string;
  diagnostics: Diagnostic[];
  body: string;
  showZoom?: boolean;
  canRefresh?: boolean;
}

function renderPage(input: PageInput): string {
  const badges = input.badges
    .map((badge) => `<span class="badge">${escapeHtml(badge)}</span>`)
    .join('');
  const zoomControls = input.showZoom
    ? '<button type="button" data-zoom="out" title="缩小">−</button><span id="zoom-label">100%</span><button type="button" data-zoom="in" title="放大">+</button><button type="button" data-zoom="reset" title="重置缩放">重置</button>'
    : '';
  const refreshButton = input.canRefresh
    ? '<button type="button" data-action="refresh" title="重新从 TIA 导出当前块">刷新</button>'
    : '';
  const toolbar = zoomControls || refreshButton;
  const zoomBar = toolbar ? `<div class="toolbar">${zoomControls}${refreshButton}</div>` : '';
  const notice = input.notice
    ? `<div class="notice notice-warning">${escapeHtml(input.notice)}</div>`
    : '';
  const diagnostics = renderDiagnostics(input.diagnostics);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<title>${escapeHtml(input.title)}</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<header class="block-header">
  <div class="title-row"><span class="title">${escapeHtml(input.title)}</span>${badges}</div>
  ${input.subtitle ? `<div class="subtitle">${escapeHtml(input.subtitle)}</div>` : ''}
  ${zoomBar}
</header>
${notice}
${diagnostics}
<main>${input.body}</main>
${input.showZoom || input.canRefresh ? `<script>${PAGE_SCRIPT}</script>` : ''}
</body>
</html>`;
}

function renderDiagnostics(diagnostics: Diagnostic[]): string {
  if (diagnostics.length === 0) {
    return '';
  }
  const errors = diagnostics.filter((item) => item.severity === 'error').length;
  const warnings = diagnostics.length - errors;
  const items = diagnostics
    .map(
      (item) =>
        `<li class="diag-${item.severity}">第 ${item.line} 行，第 ${item.column} 列：${escapeHtml(item.message)}</li>`
    )
    .join('\n');
  return `<section class="diagnostics"><h2>校验问题（错误 ${errors}，警告 ${warnings}）</h2><ul>${items}</ul></section>`;
}

function escapeHtml(text: string): string {
  return escapeXml(text);
}

const PAGE_CSS = `
:root {
  color-scheme: light dark;
  --bg: var(--vscode-editor-background, #ffffff);
  --fg: var(--vscode-editor-foreground, #1e1e1e);
  --muted: var(--vscode-descriptionForeground, #6a6a6a);
  --border: var(--vscode-editorWidget-border, #c8c8c8);
  --panel: var(--vscode-editorWidget-background, #f6f6f6);
  --accent: var(--vscode-textLink-foreground, #0b63c5);
  --error: var(--vscode-errorForeground, #c72e2e);
  --warning: var(--vscode-editorWarning-foreground, #b7791f);
  --code-bg: var(--vscode-textCodeBlock-background, #f2f2f2);
}
* { box-sizing: border-box; }
body {
  margin: 0; padding: 0; background: var(--bg); color: var(--fg);
  font-family: var(--vscode-font-family, "Segoe UI", "Microsoft YaHei", sans-serif);
  font-size: var(--vscode-font-size, 13px); line-height: 1.5;
}
.block-header { position: sticky; top: 0; z-index: 5; padding: 10px 16px; background: var(--bg); border-bottom: 1px solid var(--border); }
.title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.title { font-size: 16px; font-weight: 600; }
.badge { font-size: 11px; padding: 1px 6px; border-radius: 3px; border: 1px solid var(--border); background: var(--panel); color: var(--muted); }
.badge-error { color: var(--error); border-color: var(--error); }
.subtitle { margin-top: 4px; color: var(--muted); font-size: 12px; word-break: break-all; }
.toolbar { margin-top: 8px; display: flex; align-items: center; gap: 6px; }
.toolbar button { cursor: pointer; padding: 2px 9px; border-radius: 3px; border: 1px solid var(--border); background: var(--panel); color: var(--fg); }
.toolbar button:hover { background: var(--vscode-toolbar-hoverBackground, #e0e0e0); }
.notice { margin: 10px 16px 0; padding: 8px 12px; border-radius: 4px; border: 1px solid var(--border); background: var(--panel); }
.notice-error { border-color: var(--error); color: var(--error); }
.notice-warning { border-color: var(--warning); }
.notice-info { color: var(--muted); }
main { padding: 12px 16px 32px; }
.diagnostics { margin: 10px 16px 0; padding: 8px 12px; border: 1px solid var(--error); border-radius: 4px; background: var(--panel); }
.diagnostics h2 { margin: 0 0 6px; font-size: 13px; }
.diagnostics ul { margin: 0; padding-left: 20px; }
.diagnostics li { margin: 2px 0; }
.diag-error { color: var(--error); }
.diag-warning { color: var(--warning); }
.network { margin: 0 0 18px; border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
.network-header { display: flex; align-items: center; gap: 10px; padding: 6px 12px; background: var(--panel); border-bottom: 1px solid var(--border); }
.network-no { font-weight: 600; }
.network-title { color: var(--fg); }
.network-comment { padding: 6px 12px; color: var(--muted); white-space: pre-wrap; border-bottom: 1px dashed var(--border); }
.network-scroll { overflow: auto; padding: 8px; cursor: grab; }
.network-scroll:active { cursor: grabbing; }
.empty-network { padding: 12px; color: var(--muted); }
.lad-svg { display: block; color: var(--fg); }
.lad-svg .rail { stroke: var(--fg); stroke-width: 2.5; }
.wire { stroke: var(--fg); stroke-width: 1.5; fill: none; }
.wire-data { stroke-dasharray: 4 3; }
.wire-open { stroke-dasharray: 2 3; color: var(--muted); }
.symbol { stroke: var(--fg); stroke-width: 2; fill: none; }
.symbol-negation { stroke: var(--fg); stroke-width: 1.8; }
.symbol-mark { font-size: 10px; font-weight: 700; fill: var(--accent); }
.operand-label { font-size: 11px; fill: var(--fg); }
.pin-name { font-size: 10px; fill: var(--muted); }
.box { fill: var(--panel); stroke: var(--fg); stroke-width: 1.5; }
.box-header-line { stroke: var(--border); stroke-width: 1; }
.box-title { font-size: 12px; font-weight: 600; fill: var(--fg); }
.box-instance { font-size: 10px; fill: var(--muted); }
.db-section { margin-bottom: 16px; }
.db-section-title { font-size: 13px; margin: 0 0 6px; padding: 4px 8px; background: var(--panel); border: 1px solid var(--border); border-bottom: none; border-radius: 4px 4px 0 0; }
.db-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.db-table th, .db-table td { border: 1px solid var(--border); padding: 4px 8px; text-align: left; vertical-align: top; }
.db-table th { background: var(--panel); font-weight: 600; }
.col-name { white-space: nowrap; }
.col-type { font-family: var(--vscode-editor-font-family, Consolas, monospace); white-space: nowrap; }
.col-value { font-family: var(--vscode-editor-font-family, Consolas, monospace); white-space: pre-wrap; }
.col-retain { white-space: nowrap; }
.col-comment { color: var(--muted); }
.source-block { margin-top: 12px; }
.source-title { font-size: 13px; margin: 0 0 6px; }
.code { margin: 0; padding: 12px; background: var(--code-bg); border: 1px solid var(--border); border-radius: 4px; overflow: auto; font-family: var(--vscode-editor-font-family, Consolas, monospace); font-size: 12px; line-height: 1.5; white-space: pre; }
.tok-comment { color: var(--vscode-editorLineNumber-foreground, #6a9955); font-style: italic; }
.tok-string { color: var(--vscode-debugTokenExpression-string, #b8562f); }
.tok-keyword { color: var(--vscode-debugTokenExpression-name, #2158a8); font-weight: 600; }
.tok-type { color: var(--vscode-debugTokenExpression-type, #16825d); }
.tok-number { color: var(--vscode-debugTokenExpression-number, #9a6a00); }
.tok-var { color: var(--vscode-debugTokenExpression-value, #8a3ffc); }
.tok-operator { color: var(--vscode-editor-foreground, #444); }
.tok-attr { color: var(--vscode-debugTokenExpression-boolean, #9a6a00); }
`;

const PAGE_SCRIPT = `
(function () {
  var vscodeApi = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
  document.querySelectorAll('[data-action="refresh"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (vscodeApi) { vscodeApi.postMessage({ type: 'refresh' }); }
    });
  });
  var zoom = 1;
  var MIN = 0.25, MAX = 4, STEP = 0.15;
  var svgs = Array.prototype.slice.call(document.querySelectorAll('svg.lad-svg'));
  svgs.forEach(function (svg) {
    svg.dataset.baseW = svg.getAttribute('width');
    svg.dataset.baseH = svg.getAttribute('height');
    svg.style.transformOrigin = '0 0';
  });
  var label = document.getElementById('zoom-label');
  function apply() {
    svgs.forEach(function (svg) {
      var w = parseFloat(svg.dataset.baseW), h = parseFloat(svg.dataset.baseH);
      svg.style.width = (w * zoom) + 'px';
      svg.style.height = (h * zoom) + 'px';
    });
    if (label) { label.textContent = Math.round(zoom * 100) + '%'; }
  }
  function setZoom(next) {
    zoom = Math.max(MIN, Math.min(MAX, next));
    apply();
  }
  document.querySelectorAll('[data-zoom]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var action = btn.getAttribute('data-zoom');
      if (action === 'in') setZoom(zoom + STEP);
      else if (action === 'out') setZoom(zoom - STEP);
      else setZoom(1);
    });
  });
  document.addEventListener('wheel', function (event) {
    if (!event.ctrlKey) return;
    if (!event.target || !event.target.closest || !event.target.closest('.lad-svg')) return;
    event.preventDefault();
    setZoom(zoom + (event.deltaY < 0 ? STEP : -STEP));
  }, { passive: false });
  document.querySelectorAll('.network-scroll').forEach(function (scroller) {
    var dragging = false, startX = 0, startY = 0, startLeft = 0, startTop = 0;
    scroller.addEventListener('mousedown', function (event) {
      if (event.button !== 0) return;
      dragging = true;
      startX = event.clientX; startY = event.clientY;
      startLeft = scroller.scrollLeft; startTop = scroller.scrollTop;
      event.preventDefault();
    });
    window.addEventListener('mousemove', function (event) {
      if (!dragging) return;
      scroller.scrollLeft = startLeft - (event.clientX - startX);
      scroller.scrollTop = startTop - (event.clientY - startY);
    });
    window.addEventListener('mouseup', function () { dragging = false; });
  });
  apply();
})();
`;
