import { LayoutPart, NetworkLayout, Segment, wrapText } from '../lad/layout';
import { LadNetwork } from '../simaticml/model';

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const n = (value: number) => Number(value.toFixed(1));

const COMPARE_MARKS: Record<string, string> = {
  EQ: '==',
  NE: '<>',
  GT: '>',
  GE: '>=',
  LT: '<',
  LE: '<=',
};

export function renderNetworkSvg(network: LadNetwork, layout: NetworkLayout): string {
  const parts: string[] = [];
  const label = `程序段 ${network.index}${network.title ? ' ' + network.title : ''}`;
  parts.push(
    `<svg class="lad-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(layout.width)} ${n(
      layout.height
    )}" width="${n(layout.width)}" height="${n(layout.height)}" role="img" aria-label="${escapeXml(
      label
    )}" data-network="${network.index}">`
  );

  parts.push(
    `<line class="rail" x1="${n(layout.railX)}" y1="${n(layout.railTop)}" x2="${n(layout.railX)}" y2="${n(
      layout.railBottom
    )}" />`
  );
  parts.push(
    `<line class="rail rail-right" x1="${n(layout.rightRailX)}" y1="${n(layout.railTop)}" x2="${n(
      layout.rightRailX
    )}" y2="${n(layout.railBottom)}" />`
  );

  for (const segment of layout.segments) {
    parts.push(renderSegment(segment, 'wire'));
  }
  for (const segment of layout.dataSegments) {
    parts.push(renderSegment(segment, 'wire wire-data'));
  }
  for (const segment of layout.openEnds) {
    parts.push(renderSegment(segment, 'wire wire-open'));
  }
  for (const junction of layout.junctions) {
    parts.push(`<circle class="junction" cx="${n(junction.x)}" cy="${n(junction.y)}" r="2.6" />`);
  }
  for (const pin of layout.openPins) {
    parts.push(`<circle class="open-pin" cx="${n(pin.x)}" cy="${n(pin.y)}" r="3" />`);
  }

  for (const part of layout.parts) {
    parts.push(renderPart(part));
  }

  parts.push('</svg>');
  return parts.join('\n');
}

function renderSegment(segment: Segment, className: string): string {
  const net = segment.net ? ` data-net="${escapeXml(segment.net)}"` : '';
  return `<line class="${className}"${net} x1="${n(segment.x1)}" y1="${n(segment.y1)}" x2="${n(segment.x2)}" y2="${n(segment.y2)}" />`;
}

function renderPart(part: LayoutPart): string {
  const kindClass = part.kind === 'call' ? 'lad-part-call' : part.kind === 'box' ? 'lad-part-box' : `lad-part-${part.kind}`;
  const classes = ['lad-part', kindClass, `lad-${part.symbol}`];
  if (part.unknown) {
    classes.push('lad-unknown');
  }
  if (part.kind === 'call') {
    classes.push('lad-call');
  }
  const attrs: string[] = [
    `class="${classes.join(' ')}"`,
    `data-uid="${escapeXml(part.uid)}"`,
    `data-operand="${escapeXml(part.operand ?? '')}"`,
    `data-nets="${escapeXml(part.nets.join(' '))}"`,
  ];
  if (part.kind === 'call') {
    attrs.push(`data-call="${escapeXml(part.part.callInfo?.name || part.title || '')}"`);
  }
  const titleText = partTitle(part);
  const title = `<title>${escapeXml(titleText)}</title>`;

  let body: string;
  if (part.symbol === 'compare' || part.symbol === 'not') {
    body = renderCompareOrNot(part);
  } else if (part.kind === 'contact' || part.kind === 'coil') {
    body = renderSymbolPart(part);
  } else {
    body = renderBoxPart(part);
  }
  return `<g ${attrs.join(' ')}>${title}\n${body}\n</g>`;
}

function partTitle(part: LayoutPart): string {
  const lines: string[] = [];
  const name = part.kind === 'call' ? `CALL ${part.part.callInfo?.name || part.title}` : part.part.rawName;
  const instance = part.instance ? ` (${part.instance})` : '';
  lines.push(`${name}${instance} [UId=${part.uid}]`);
  if (part.operand && part.kind !== 'contact' && part.kind !== 'coil') {
    lines.push(part.operand);
  }
  if (part.comment) {
    lines.push(part.comment);
  }
  return lines.join('\n');
}

function renderText(
  lines: string[],
  className: string,
  x: number,
  firstBaseline: number,
  anchor: 'start' | 'middle' | 'end',
  dy = 16,
  extra = ''
): string {
  const filtered = lines.length > 0 ? lines : [''];
  const safeX = n(x);
  const anchorAttr = anchor === 'start' ? '' : ` text-anchor="${anchor}"`;
  if (filtered.length === 1) {
    return `<text class="${className}" x="${safeX}" y="${n(firstBaseline)}"${anchorAttr}${extra}>${escapeXml(
      filtered[0]
    )}</text>`;
  }
  const spans = filtered
    .map(
      (line, index) =>
        `<tspan x="${safeX}" dy="${index === 0 ? 0 : dy}">${escapeXml(line)}</tspan>`
    )
    .join('');
  return `<text class="${className}" x="${safeX}" y="${n(firstBaseline)}"${anchorAttr}${extra}>${spans}</text>`;
}

function renderSymbolPart(part: LayoutPart): string {
  const cx = part.x;
  const cy = part.y;
  const out: string[] = [];
  const operandLines = wrapText(part.operand ?? '?', 22);
  if (part.symbol.startsWith('contact-')) {
    out.push(renderText(operandLines, 'operand-label', cx, cy - 25 - (operandLines.length - 1) * 16, 'middle'));
    out.push(
      `<path class="symbol" d="M ${n(cx - 30)} ${n(cy)} H ${n(cx - 8)} M ${n(cx + 8)} ${n(cy)} H ${n(
        cx + 30
      )} M ${n(cx - 8)} ${n(cy - 15)} V ${n(cy + 15)} M ${n(cx + 8)} ${n(cy - 15)} V ${n(cy + 15)}" />`
    );
    if (part.symbol === 'contact-nc') {
      out.push(
        `<line class="symbol-negation" x1="${n(cx - 7)}" y1="${n(cy + 12)}" x2="${n(cx + 7)}" y2="${n(
          cy - 12
        )}" />`
      );
    }
    if (part.symbol === 'contact-positive' || part.symbol === 'contact-negative') {
      out.push(
        renderText([part.symbol === 'contact-positive' ? 'P' : 'N'], 'symbol-mark', cx, cy + 5, 'middle')
      );
    }
    const lowerY = cy + 34;
    const lowerLines = part.lowerOperand ? wrapText(part.lowerOperand, 22) : [];
    if (lowerLines.length > 0) {
      out.push(renderText(lowerLines, 'edge-memory', cx, lowerY, 'middle'));
    }
    if (part.comment) {
      const commentLines = wrapText(part.comment, 24);
      const commentY = lowerY + (lowerLines.length > 0 ? lowerLines.length * 16 : 0);
      out.push(renderText(commentLines, 'symbol-comment', cx, commentY, 'middle'));
    }
    return out.join('\n');
  }

  // Coil
  out.push(renderText(operandLines, 'operand-label', cx, cy - 25 - (operandLines.length - 1) * 16, 'middle'));
  out.push(
    `<path class="symbol" d="M ${n(cx - 30)} ${n(cy)} H ${n(cx - 15)} M ${n(cx + 15)} ${n(cy)} H ${n(
      cx + 30
    )} M ${n(cx - 6)} ${n(cy - 15)} Q ${n(cx - 24)} ${n(cy)} ${n(cx - 6)} ${n(cy + 15)} M ${n(cx + 6)} ${n(
      cy - 15
    )} Q ${n(cx + 24)} ${n(cy)} ${n(cx + 6)} ${n(cy + 15)}" />`
  );
  if (part.symbol === 'coil-negated') {
    out.push(
      `<line class="symbol-negation" x1="${n(cx - 6)}" y1="${n(cy + 12)}" x2="${n(cx + 6)}" y2="${n(
        cy - 12
      )}" />`
    );
  }
  const mark =
    part.symbol === 'coil-set'
      ? 'S'
      : part.symbol === 'coil-reset'
        ? 'R'
        : part.symbol === 'coil-positive'
          ? 'P'
          : part.symbol === 'coil-negative'
            ? 'N'
            : '';
  if (mark) {
    out.push(renderText([mark], 'symbol-mark', cx, cy + 5, 'middle'));
  }
  const lowerY = cy + 34;
  if (part.comment) {
    const commentLines = wrapText(part.comment, 24);
    out.push(renderText(commentLines, 'symbol-comment', cx, lowerY, 'middle'));
  }
  return out.join('\n');
}

function renderCompareOrNot(part: LayoutPart): string {
  const cx = part.x;
  const cy = part.y;
  const out: string[] = [];
  const operandLines = wrapText(part.operand ?? '', 22);
  if (part.operand) {
    out.push(renderText(operandLines, 'operand-label', cx, cy - 39 - (operandLines.length - 1) * 16, 'middle'));
  }
  const plate = part.symbol === 'compare' ? 26 : 22;
  const plateHalf = part.symbol === 'compare' ? 26 : 15;
  const outer = part.symbol === 'compare' ? 42 : 36;
  out.push(
    `<path class="symbol" d="M ${n(cx - outer)} ${n(cy)} H ${n(cx - plate)} M ${n(cx + plate)} ${n(cy)} H ${n(
      cx + outer
    )} M ${n(cx - plate)} ${n(cy - plateHalf)} V ${n(cy + plateHalf)} M ${n(cx + plate)} ${n(
      cy - plateHalf
    )} V ${n(cy + plateHalf)}" />`
  );
  if (part.symbol === 'compare') {
    const mark = COMPARE_MARKS[(part.part.rawName ?? '').toUpperCase()] ?? '==';
    out.push(renderText([mark], 'symbol-mark', cx, cy - 2, 'middle'));
    if (part.preset) {
      out.push(renderText(wrapText(part.preset, 12), 'instruction-type', cx, cy + 17, 'middle', 12));
    }
  } else {
    out.push(renderText(['NOT'], 'symbol-mark', cx, cy + 5, 'middle'));
  }
  const lowerY = cy + (part.symbol === 'compare' ? 49 : 34);
  const lowerLines = part.lowerOperand ? wrapText(part.lowerOperand, 22) : [];
  if (lowerLines.length > 0) {
    out.push(renderText(lowerLines, 'compare-operand', cx, lowerY, 'middle'));
  }
  if (part.comment) {
    const commentLines = wrapText(part.comment, 24);
    const commentY = lowerY + (lowerLines.length > 0 ? lowerLines.length * 16 : 0);
    out.push(renderText(commentLines, 'symbol-comment', cx, commentY, 'middle'));
  }
  return out.join('\n');
}

function renderBoxPart(part: LayoutPart): string {
  const out: string[] = [];
  const box = part.box;
  const left = box.left;
  const right = box.right;
  const top = box.top;
  const width = right - left;
  const height = box.bottom - top;

  out.push(
    `<rect class="box" x="${n(left)}" y="${n(top)}" width="${n(width)}" height="${n(height)}" rx="2" />`
  );
  out.push(
    `<line class="box-divider" x1="${n(left)}" y1="${n(top + box.header)}" x2="${n(right)}" y2="${n(
      top + box.header
    )}" />`
  );

  if (part.instance) {
    const instanceLines = wrapText(part.instance, 24);
    const baseline = top - 8 - (instanceLines.length - 1) * 14;
    out.push(renderText(instanceLines, 'instance', part.x, baseline, 'middle', 14));
  }

  const titleLines = wrapText(part.title ?? '', 22);
  out.push(renderText(titleLines, 'instruction-name', part.x, top + 19, 'middle'));

  if (part.preset) {
    const presetLines = wrapText(part.preset, 22);
    const baseline = top + box.header - 7 - (presetLines.length - 1) * 16;
    out.push(renderText(presetLines, 'instruction-type', part.x, baseline, 'middle'));
  }

  for (const pin of part.pins) {
    if (pin.role === 'operand' && part.kind === 'contact') {
      continue;
    }
    const isLeft = pin.dir === 'left' || pin.dir === 'in';
    const edge = isLeft ? left : right;
    const outer = edge + (isLeft ? -16 : 16);
    const py = pin.point.y;
    out.push(`<path class="pin" d="M ${n(edge)} ${n(py)} H ${n(outer)}" />`);
    const nameX = edge + (isLeft ? 8 : -8);
    out.push(renderText([pin.label], 'pin-name', nameX, py + 4, isLeft ? 'start' : 'end'));

    let valueText = pin.operand ?? '';
    let valueClass = 'pin-value';
    if (pin.mark === 'open') {
      valueText = '×';
      valueClass = 'pin-open';
    } else if (pin.mark === 'unresolved') {
      valueText = '?';
      valueClass = 'pin-unresolved';
    }
    if (valueText.length > 0) {
      const lines = wrapText(valueText, 18);
      const valueX = outer + (isLeft ? -5 : 5);
      const firstBaseline = py + 4 - (lines.length - 1) * 8;
      const value = renderText(lines, valueClass, valueX, firstBaseline, isLeft ? 'end' : 'start');
      if (pin.mark) {
        const meaning = pin.mark === 'open' ? '未连接' : '操作数未解析';
        out.push(
          `<g data-pin="${escapeXml(pin.label)}"><title>${escapeXml(pin.label + '：' + meaning)}</title>${value}</g>`
        );
      } else {
        out.push(value);
      }
    }
  }

  const lowerY = part.box.bottom + 16;
  const lowerLines = part.lowerOperand ? wrapText(part.lowerOperand, 22) : [];
  if (lowerLines.length > 0) {
    out.push(renderText(lowerLines, 'edge-memory', part.x, lowerY, 'middle'));
  }
  if (part.comment) {
    const commentLines = wrapText(part.comment, 24);
    const commentY = lowerY + (lowerLines.length > 0 ? lowerLines.length * 16 : 0);
    out.push(renderText(commentLines, 'symbol-comment', part.x, commentY, 'middle'));
  }
  return out.join('\n');
}
