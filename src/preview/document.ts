import { NetworkLayout, layoutNetwork } from '../lad/layout';
import { parseBlockXml } from '../simaticml/block';
import { parseDbSource } from '../simaticml/dbsource';
import {
  BlockMeta,
  DbBlock,
  DbMember,
  Diagnostic,
  LadBlock,
  ParsedBlock,
} from '../simaticml/model';
import { parseSdSource } from '../simaticml/sd';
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

export function buildPreviewFromSd(
  text: string,
  resourceText: string | undefined,
  options: PreviewOptions = {}
): PreviewDocument {
  try {
    const block = parseSdSource(text, resourceText);
    if (block.meta.blockType === 'DB') {
      return buildPreviewFromSource(text, 's7db', options);
    }
    return renderLadDocument(block, text, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const diagnostic: Diagnostic = { severity: 'error', line: 1, column: 1, message };
    const title = options.name ?? 'SD 块';
    const html = renderPage({
      title,
      badges: ['SD'],
      subtitle: options.sourceLabel ?? '',
      notice: options.notice,
      diagnostics: [diagnostic],
      canRefresh: options.canRefresh,
      body: `<div class="notice notice-error">无法解析 SIMATIC SD 文档：${escapeHtml(message)}</div>${renderCodeBlock('源码', text)}`,
    });
    return { kind: 'error', title, html, diagnostics: [diagnostic], rawText: text };
  }
}

export function buildPreviewFromDbSource(text: string, options: PreviewOptions = {}): PreviewDocument {
  try {
    const block = parseDbSource(text);
    return renderDbDocument(block, text, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const diagnostic: Diagnostic = { severity: 'error', line: 1, column: 1, message };
    const title = options.name ?? 'DB 块';
    const html = renderPage({
      title,
      badges: ['DB'],
      subtitle: options.sourceLabel ?? '',
      notice: options.notice,
      diagnostics: [diagnostic],
      canRefresh: options.canRefresh,
      body: `<div class="notice notice-error">无法解析 DB 源文件：${escapeHtml(message)}</div>${renderCodeBlock('源码', text)}`,
    });
    return { kind: 'error', title, html, diagnostics: [diagnostic], rawText: text };
  }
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
  let hasOpenPins = false;
  let hasUnresolvedPins = false;
  const unknownParts = new Set<string>();
  const networksHtml = block.networks
    .map((network) => {
      const hasError = network.diagnostics.some((item) => item.severity === 'error');
      const header = `<div class="network-header"><button type="button" class="network-toggle" data-collapse="${
        network.index
      }" aria-expanded="true" title="折叠 / 展开程序段" aria-label="折叠或展开程序段 ${
        network.index
      }">▾</button><span class="network-no">程序段 ${network.index}</span>${
        network.title ? `<span class="network-title">${escapeHtml(network.title)}</span>` : ''
      }${
        network.code !== undefined && network.language
          ? `<span class="badge">${escapeHtml(network.language)}</span>`
          : ''
      }${hasError ? '<span class="badge badge-error">有错误</span>' : ''}</div>`;
      const comment = network.comment
        ? `<div class="network-comment">${escapeHtml(network.comment)}</div>`
        : '';
      let body: string;
      if (network.empty) {
        body = '<div class="empty-network">空程序段</div>';
      } else if (network.code !== undefined) {
        body = `<section class="source-block"><pre class="code"><code>${escapeHtml(network.code)}</code></pre></section>`;
      } else {
        try {
          const layout: NetworkLayout = layoutNetwork(network);
          if (layout.openMarkCount > 0) {
            hasOpenPins = true;
          }
          if (layout.unresolvedMarkCount > 0) {
            hasUnresolvedPins = true;
          }
          for (const name of layout.unknownParts) {
            unknownParts.add(name);
          }
          body = `<div class="network-scroll">${renderNetworkSvg(network, layout)}</div>`;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          body = `<div class="notice notice-error">程序段 ${network.index} 渲染失败：${escapeHtml(message)}</div>`;
        }
      }
      return `<section class="network" data-network="${network.index}">${header}<div class="network-body">${comment}${body}</div></section>`;
    })
    .join('\n');

  const legendItems: string[] = [];
  if (hasOpenPins) {
    legendItems.push('<span><span class="legend-mark">×</span> 引脚未连接</span>');
  }
  if (hasUnresolvedPins) {
    legendItems.push('<span><span class="legend-mark">?</span> 操作数无法解析</span>');
  }
  const legend =
    legendItems.length > 0 ? `<div class="lad-legend">${legendItems.join('')}</div>` : '';
  const notes =
    unknownParts.size > 0
      ? `<aside class="render-notes"><strong>渲染说明</strong>：以下指令按通用功能框显示：${escapeHtml(
          [...unknownParts].sort((a, b) => a.localeCompare(b)).join(', ')
        )}</aside>`
      : '';

  const title = formatTitle(block.meta, options.name);
  const html = renderPage({
    title,
    badges: badgesFor(block.meta),
    subtitle: options.sourceLabel ?? '',
    notice: options.notice,
    diagnostics,
    showZoom: true,
    canRefresh: options.canRefresh,
    body:
      (block.networks.length > 0 ? `${legend}${networksHtml}` : '<div class="empty-network">该块没有程序段</div>') +
      notes,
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
  const refreshButton = input.canRefresh
    ? '<button type="button" data-action="refresh" title="重新从 TIA 导出当前块">刷新</button>'
    : '';
  const ladderControls = input.showZoom
    ? `<div class="toolbar-group" role="group" aria-label="缩放">
        <button type="button" data-zoom="out" title="缩小">−</button>
        <span id="zoom-label">100%</span>
        <button type="button" data-zoom="in" title="放大">+</button>
        <button type="button" data-zoom="reset" title="恢复 100%">重置</button>
        <button type="button" data-fit="toggle" title="按面板宽度适应显示" aria-pressed="false">适应宽度</button>
      </div>
      <div class="toolbar-group" role="group" aria-label="程序段">
        <button type="button" data-collapse-all="toggle" title="折叠或展开全部程序段">折叠全部</button>
      </div>
      <div class="toolbar-group toolbar-search" role="group" aria-label="查找">
        <input type="search" id="lad-search" placeholder="查找变量 / 操作数" aria-label="查找变量或操作数" />
        <span id="search-count" class="search-count"></span>
        <button type="button" data-search="prev" title="上一个匹配 (Shift+Enter)">▲</button>
        <button type="button" data-search="next" title="下一个匹配 (Enter)">▼</button>
      </div>
      <span id="lad-selection" class="selection-info" aria-live="polite"></span>`
    : '';
  const toolbar = ladderControls || refreshButton;
  const zoomBar = toolbar ? `<div class="toolbar">${ladderControls}${refreshButton}</div>` : '';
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
  --input-bg: var(--vscode-input-background, #ffffff);
  --input-fg: var(--vscode-input-foreground, #1e1e1e);
  --input-border: var(--vscode-input-border, #c8c8c8);
  --focus: var(--vscode-focusBorder, #0b63c5);
  --button-hover: var(--vscode-toolbar-hoverBackground, #e0e0e0);
  --button-active: var(--vscode-button-background, #0b63c5);
  --button-active-fg: var(--vscode-button-foreground, #ffffff);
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
.toolbar { margin-top: 8px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.toolbar-group { display: flex; align-items: center; gap: 4px; }
.toolbar button { cursor: pointer; padding: 2px 9px; border-radius: 3px; border: 1px solid var(--border); background: var(--panel); color: var(--fg); }
.toolbar button:hover { background: var(--button-hover); }
.toolbar button:focus-visible { outline: 1px solid var(--focus); outline-offset: 1px; }
.toolbar button.active { background: var(--button-active); color: var(--button-active-fg); border-color: var(--button-active); }
.toolbar-search input { width: 180px; padding: 2px 7px; border-radius: 3px; border: 1px solid var(--input-border); background: var(--input-bg); color: var(--input-fg); font-size: 12px; }
.toolbar-search input:focus { outline: 1px solid var(--focus); outline-offset: -1px; }
.search-count { min-width: 32px; font-size: 11px; color: var(--muted); text-align: center; }
.selection-info { font-size: 12px; color: var(--accent); max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-left: auto; }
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
.lad-legend { display: flex; gap: 16px; flex-wrap: wrap; margin: 0 0 8px; color: var(--muted); font-size: 12px; }
.legend-mark { display: inline-block; width: 14px; text-align: center; font-weight: 700; color: var(--warning); }
.render-notes { margin-top: 14px; padding: 8px 12px; border: 1px dashed var(--border); border-radius: 4px; color: var(--muted); font-size: 12px; }
.network { margin: 0 0 18px; border: 1px solid var(--border); border-radius: 4px; overflow: hidden; scroll-margin-top: 120px; }
.network-header { display: flex; align-items: center; gap: 8px; padding: 5px 10px; background: var(--panel); border-bottom: 1px solid var(--border); }
.network.collapsed .network-header { border-bottom: none; }
.network.collapsed .network-body { display: none; }
.network-toggle { cursor: pointer; border: 1px solid transparent; background: transparent; color: var(--muted); padding: 0 4px; border-radius: 3px; font-size: 12px; line-height: 1.4; }
.network-toggle:hover { background: var(--button-hover); color: var(--fg); }
.network-toggle:focus-visible { outline: 1px solid var(--focus); }
.network-toggle[aria-expanded="false"] { transform: rotate(-90deg); }
.network-no { font-weight: 600; }
.network-title { color: var(--fg); }
.network-comment { padding: 6px 12px; color: var(--muted); white-space: pre-wrap; border-bottom: 1px dashed var(--border); }
.network-scroll { overflow: auto; padding: 10px; cursor: grab; }
.network-scroll.panning { cursor: grabbing; user-select: none; }
.empty-network { padding: 12px; color: var(--muted); }
.lad-svg { display: block; font-family: var(--vscode-editor-font-family, Consolas, monospace); user-select: none; }
.lad-svg .rail { stroke: var(--fg); stroke-width: 2.4; }
.wire { stroke: var(--fg); stroke-width: 1.5; fill: none; }
.wire-data { stroke: var(--muted); stroke-dasharray: 4 3; }
.wire-open { stroke: var(--muted); stroke-dasharray: 2 3; }
.wire.net-hit { stroke: var(--accent); stroke-width: 2.4; }
.junction { fill: var(--fg); }
.open-pin { fill: var(--bg); stroke: var(--warning); stroke-width: 1.5; }
.symbol { stroke: var(--fg); stroke-width: 2; fill: none; }
.symbol-negation { stroke: var(--fg); stroke-width: 1.8; }
.symbol-mark { font-size: 11px; font-weight: 700; fill: var(--accent); }
.operand-label { font-size: 12px; fill: var(--fg); }
.edge-memory { font-size: 11px; fill: var(--accent); }
.compare-operand { font-size: 11px; fill: var(--accent); }
.symbol-comment { font-size: 11px; fill: var(--muted); }
.instruction-type { font-size: 10px; fill: var(--muted); }
.box { fill: var(--panel); stroke: var(--fg); stroke-width: 1.5; }
.box-divider { stroke: var(--border); stroke-width: 1; }
.pin { stroke: var(--fg); stroke-width: 1.4; fill: none; }
.pin-name { font-size: 10px; fill: var(--muted); }
.pin-value { font-size: 11px; fill: var(--accent); }
.pin-open, .pin-unresolved { font-size: 11px; font-weight: 700; fill: var(--warning); }
.instance { font-size: 10px; fill: var(--muted); }
.instruction-name { font-size: 12px; font-weight: 600; fill: var(--fg); }
.lad-part { cursor: pointer; }
.lad-part:hover .symbol, .lad-part:hover .box { stroke: var(--accent); }
.lad-part.selected .symbol, .lad-part.selected .box { stroke: var(--accent); stroke-width: 2.8; }
.lad-part.ref-hit .symbol, .lad-part.ref-hit .box { stroke: var(--accent); stroke-dasharray: 4 2; }
.lad-part.ref-hit .operand-label, .lad-part.ref-hit .pin-value { fill: var(--accent); font-weight: 600; }
.lad-part.search-hit .symbol, .lad-part.search-hit .box { stroke: var(--warning); stroke-width: 2.4; }
.lad-part.search-current .symbol, .lad-part.search-current .box { stroke: var(--warning); stroke-width: 3.4; }
.lad-part.lad-unknown .box { stroke-dasharray: 5 3; }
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
  var state = { zoom: 1, fit: false, collapsed: [] };
  if (vscodeApi && typeof vscodeApi.getState === 'function') {
    var saved = vscodeApi.getState();
    if (saved && typeof saved === 'object') {
      if (typeof saved.zoom === 'number' && isFinite(saved.zoom)) { state.zoom = saved.zoom; }
      if (typeof saved.fit === 'boolean') { state.fit = saved.fit; }
      if (Array.isArray(saved.collapsed)) { state.collapsed = saved.collapsed.slice(); }
    }
  }
  function saveState() {
    if (vscodeApi && typeof vscodeApi.setState === 'function') {
      vscodeApi.setState({ zoom: state.zoom, fit: state.fit, collapsed: state.collapsed });
    }
  }

  document.querySelectorAll('[data-action="refresh"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (vscodeApi) { vscodeApi.postMessage({ type: 'refresh' }); }
    });
  });

  var MIN = 0.25, MAX = 4, STEP = 0.15;
  var svgs = Array.prototype.slice.call(document.querySelectorAll('svg.lad-svg'));
  svgs.forEach(function (svg) {
    svg.dataset.baseW = svg.getAttribute('width');
    svg.dataset.baseH = svg.getAttribute('height');
    svg.style.transformOrigin = '0 0';
  });
  var label = document.getElementById('zoom-label');
  var fitButton = document.querySelector('[data-fit="toggle"]');

  function scrollerOf(svg) {
    return svg.closest ? svg.closest('.network-scroll') : null;
  }
  function applySizes() {
    svgs.forEach(function (svg) {
      var w = parseFloat(svg.dataset.baseW), h = parseFloat(svg.dataset.baseH);
      var scale = state.zoom;
      if (state.fit) {
        var scroller = scrollerOf(svg);
        var available = scroller ? Math.max(120, scroller.clientWidth - 22) : w;
        scale = Math.min(1, available / w);
      }
      svg.style.width = Math.max(1, w * scale) + 'px';
      svg.style.height = Math.max(1, h * scale) + 'px';
    });
    if (label) { label.textContent = state.fit ? '适应' : Math.round(state.zoom * 100) + '%'; }
    if (fitButton) {
      fitButton.setAttribute('aria-pressed', state.fit ? 'true' : 'false');
      fitButton.classList.toggle('active', state.fit);
    }
  }
  function setZoom(next) {
    state.fit = false;
    state.zoom = Math.max(MIN, Math.min(MAX, Math.round(next * 100) / 100));
    applySizes();
    saveState();
  }

  document.querySelectorAll('[data-zoom]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var action = btn.getAttribute('data-zoom');
      var base = state.fit ? 1 : state.zoom;
      if (action === 'in') { setZoom(base + STEP); }
      else if (action === 'out') { setZoom(base - STEP); }
      else { setZoom(1); }
    });
  });
  if (fitButton) {
    fitButton.addEventListener('click', function () {
      state.fit = !state.fit;
      applySizes();
      saveState();
    });
  }
  document.addEventListener('wheel', function (event) {
    if (!event.ctrlKey) { return; }
    var target = event.target;
    var svg = target && target.closest ? target.closest('svg.lad-svg') : null;
    if (!svg) { return; }
    event.preventDefault();
    var scroller = scrollerOf(svg);
    var before = svg.getBoundingClientRect();
    var fx = before.width > 0 ? (event.clientX - before.left) / before.width : 0.5;
    var fy = before.height > 0 ? (event.clientY - before.top) / before.height : 0.5;
    var base = state.fit ? 1 : state.zoom;
    setZoom(base + (event.deltaY < 0 ? STEP : -STEP));
    var after = svg.getBoundingClientRect();
    if (scroller) {
      scroller.scrollLeft += (after.left + fx * after.width) - event.clientX;
      scroller.scrollTop += (after.top + fy * after.height) - event.clientY;
    }
  }, { passive: false });
  window.addEventListener('resize', function () {
    if (state.fit) { applySizes(); }
  });

  // Network collapse / expand.
  function setCollapsed(network, collapsed) {
    var index = parseInt(network.getAttribute('data-network'), 10);
    network.classList.toggle('collapsed', collapsed);
    var btn = network.querySelector('.network-toggle');
    if (btn) { btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true'); }
    if (collapsed) {
      if (state.collapsed.indexOf(index) < 0) { state.collapsed.push(index); }
    } else {
      state.collapsed = state.collapsed.filter(function (item) { return item !== index; });
    }
    saveState();
  }
  var collapseAll = document.querySelector('[data-collapse-all="toggle"]');
  function updateCollapseAllLabel() {
    if (!collapseAll) { return; }
    var networks = Array.prototype.slice.call(document.querySelectorAll('.network'));
    var anyOpen = networks.some(function (item) { return !item.classList.contains('collapsed'); });
    collapseAll.textContent = anyOpen ? '折叠全部' : '展开全部';
  }
  document.querySelectorAll('.network').forEach(function (network) {
    var index = parseInt(network.getAttribute('data-network'), 10);
    var toggle = network.querySelector('.network-toggle');
    if (toggle) {
      toggle.addEventListener('click', function () {
        setCollapsed(network, !network.classList.contains('collapsed'));
        updateCollapseAllLabel();
      });
    }
    if (state.collapsed.indexOf(index) >= 0) { setCollapsed(network, true); }
  });
  if (collapseAll) {
    collapseAll.addEventListener('click', function () {
      var networks = Array.prototype.slice.call(document.querySelectorAll('.network'));
      var anyOpen = networks.some(function (item) { return !item.classList.contains('collapsed'); });
      networks.forEach(function (item) { setCollapsed(item, anyOpen); });
      updateCollapseAllLabel();
    });
  }
  updateCollapseAllLabel();

  // Drag to pan.
  document.querySelectorAll('.network-scroll').forEach(function (scroller) {
    var dragging = false, moved = false, startX = 0, startY = 0, startLeft = 0, startTop = 0;
    scroller.addEventListener('mousedown', function (event) {
      if (event.button !== 0) { return; }
      var target = event.target;
      if (target && target.closest && target.closest('.lad-part')) { return; }
      dragging = true; moved = false;
      startX = event.clientX; startY = event.clientY;
      startLeft = scroller.scrollLeft; startTop = scroller.scrollTop;
      event.preventDefault();
    });
    window.addEventListener('mousemove', function (event) {
      if (!dragging) { return; }
      var dx = event.clientX - startX, dy = event.clientY - startY;
      if (!moved && Math.abs(dx) + Math.abs(dy) <= 2) { return; }
      moved = true;
      scroller.classList.add('panning');
      scroller.scrollLeft = startLeft - dx;
      scroller.scrollTop = startTop - dy;
    });
    window.addEventListener('mouseup', function () {
      dragging = false;
      scroller.classList.remove('panning');
    });
  });

  // Select a part: highlight same-variable references and directly connected nets.
  var selectionInfo = document.getElementById('lad-selection');
  function clearSelection() {
    document.querySelectorAll('.lad-part.selected, .lad-part.ref-hit, .wire.net-hit, .wire-data.net-hit').forEach(function (el) {
      el.classList.remove('selected', 'ref-hit', 'net-hit');
    });
    if (selectionInfo) { selectionInfo.textContent = ''; }
  }
  function selectPart(part) {
    var wasSelected = part.classList.contains('selected');
    clearSelection();
    if (wasSelected) { return; }
    part.classList.add('selected');
    var network = part.closest('.network');
    var scope = network || document;
    var operand = part.getAttribute('data-operand') || '';
    var refs = 0;
    if (operand) {
      scope.querySelectorAll('.lad-part').forEach(function (item) {
        if (item !== part && item.getAttribute('data-operand') === operand) {
          item.classList.add('ref-hit');
          refs++;
        }
      });
    }
    var nets = (part.getAttribute('data-nets') || '').split(/\\s+/).filter(Boolean);
    if (nets.length > 0) {
      scope.querySelectorAll('.wire, .wire-data').forEach(function (wire) {
        var net = wire.getAttribute('data-net');
        if (net && nets.indexOf(net) >= 0) { wire.classList.add('net-hit'); }
      });
    }
    if (selectionInfo) {
      var titleNode = part.querySelector('.instruction-name');
      var name = operand || (titleNode ? titleNode.textContent : '');
      selectionInfo.textContent = '已选: ' + (name || '元件') + (operand ? ' · 同名引用 ' + refs + ' 处' : '');
    }
  }
  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || !target.closest) { return; }
    var part = target.closest('.lad-part');
    if (part) { selectPart(part); return; }
    if (target.closest('.lad-svg') || target.closest('.network-scroll')) {
      if (!target.closest('button')) { clearSelection(); }
    }
  });
  document.addEventListener('dblclick', function (event) {
    var target = event.target;
    var part = target && target.closest ? target.closest('.lad-part.lad-call') : null;
    if (part && vscodeApi) {
      var name = part.getAttribute('data-call');
      if (name) { vscodeApi.postMessage({ type: 'openBlock', name: name }); }
    }
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') { clearSelection(); }
  });

  // Find variables / operands across networks.
  var searchInput = document.getElementById('lad-search');
  var searchCount = document.getElementById('search-count');
  var hits = [], hitIndex = -1;
  function markSearchCurrent() {
    hits.forEach(function (el, index) { el.classList.toggle('search-current', index === hitIndex); });
    if (hits.length > 0) {
      var el = hits[hitIndex];
      var network = el.closest('.network');
      if (network && network.classList.contains('collapsed')) {
        var index = parseInt(network.getAttribute('data-network'), 10);
        network.classList.remove('collapsed');
        var btn = network.querySelector('.network-toggle');
        if (btn) { btn.setAttribute('aria-expanded', 'true'); }
        state.collapsed = state.collapsed.filter(function (item) { return item !== index; });
        updateCollapseAllLabel();
      }
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    }
    if (searchCount) { searchCount.textContent = hits.length > 0 ? (hitIndex + 1) + '/' + hits.length : '0'; }
  }
  function runSearch(query) {
    hits.forEach(function (el) { el.classList.remove('search-hit', 'search-current'); });
    hits = []; hitIndex = -1;
    var needle = (query || '').trim().toLowerCase();
    if (!needle) { if (searchCount) { searchCount.textContent = ''; } return; }
    document.querySelectorAll('.network .lad-part').forEach(function (part) {
      var text = ((part.getAttribute('data-operand') || '') + ' ' + part.textContent).toLowerCase();
      if (text.indexOf(needle) >= 0) {
        part.classList.add('search-hit');
        hits.push(part);
      }
    });
    if (hits.length > 0) { hitIndex = 0; markSearchCurrent(); }
    else if (searchCount) { searchCount.textContent = '0'; }
  }
  if (searchInput) {
    var searchTimer = null;
    searchInput.addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { runSearch(searchInput.value); }, 120);
    });
    searchInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (hits.length === 0) { runSearch(searchInput.value); return; }
        hitIndex = (hitIndex + (event.shiftKey ? -1 : 1) + hits.length) % hits.length;
        markSearchCurrent();
      } else if (event.key === 'Escape') {
        searchInput.value = '';
        runSearch('');
        searchInput.blur();
      }
    });
  }
  document.querySelectorAll('[data-search]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (hits.length === 0) { if (searchInput && searchInput.value) { runSearch(searchInput.value); } return; }
      var step = btn.getAttribute('data-search') === 'prev' ? -1 : 1;
      hitIndex = (hitIndex + step + hits.length) % hits.length;
      markSearchCurrent();
    });
  });

  applySizes();
})();
`;
