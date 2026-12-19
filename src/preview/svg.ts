import { NetworkLayout, LayoutPart, Segment } from '../lad/layout';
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

export function renderNetworkSvg(network: LadNetwork, layout: NetworkLayout): string {
  const parts: string[] = [];
  parts.push(
    `<svg class="lad-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(layout.width)} ${n(layout.height)}" width="${n(layout.width)}" height="${n(layout.height)}" role="img" aria-label="程序段 ${network.index}">`
  );

  parts.push(
    `<line class="rail" x1="${n(layout.railX)}" y1="${n(layout.railTop)}" x2="${n(layout.railX)}" y2="${n(layout.railBottom)}" />`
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

  for (const part of layout.parts) {
    parts.push(renderPart(part));
  }

  parts.push('</svg>');
  return parts.join('\n');
}

function renderSegment(segment: Segment, className: string): string {
  return `<line class="${className}" x1="${n(segment.x1)}" y1="${n(segment.y1)}" x2="${n(segment.x2)}" y2="${n(segment.y2)}" />`;
}

function renderPart(part: LayoutPart): string {
  const title = `<title>${escapeXml(`${part.part.rawName}${part.part.instance ? ` (${part.part.instance})` : ''} [UId=${part.part.uid}]`)}</title>`;
  if (part.kind === 'contact' || part.kind === 'coil') {
    return renderSymbolPart(part, title);
  }
  return renderBoxPart(part, title);
}

function renderSymbolPart(part: LayoutPart, title: string): string {
  const cx = part.x + part.width / 2;
  const cy = part.y + part.height / 2;
  const labelY = part.y + 14;
  const out: string[] = [];
  out.push(`<g class="lad-part lad-part-${part.kind}">${title}`);
  out.push(
    `<text class="operand-label" x="${n(cx)}" y="${n(labelY)}" text-anchor="middle">${escapeXml(part.label)}</text>`
  );

  if (part.kind === 'contact') {
    out.push(`<line class="wire" x1="${n(cx - 20)}" y1="${n(cy)}" x2="${n(cx - 7)}" y2="${n(cy)}" />`);
    out.push(`<line class="wire" x1="${n(cx + 7)}" y1="${n(cy)}" x2="${n(cx + 20)}" y2="${n(cy)}" />`);
    out.push(`<line class="symbol" x1="${n(cx - 7)}" y1="${n(cy - 10)}" x2="${n(cx - 7)}" y2="${n(cy + 10)}" />`);
    out.push(`<line class="symbol" x1="${n(cx + 7)}" y1="${n(cy - 10)}" x2="${n(cx + 7)}" y2="${n(cy + 10)}" />`);
    if (part.part.negated) {
      out.push(`<line class="symbol-negation" x1="${n(cx - 8)}" y1="${n(cy + 9)}" x2="${n(cx + 8)}" y2="${n(cy - 9)}" />`);
    }
    if (part.part.rawName !== 'Contact') {
      const mark = part.part.rawName.startsWith('N') ? 'N' : part.part.rawName.startsWith('P') ? 'P' : '';
      if (mark) {
        out.push(
          `<text class="symbol-mark" x="${n(cx - 16)}" y="${n(cy - 12)}" text-anchor="middle">${mark}</text>`
        );
      }
    }
  } else {
    out.push(`<line class="wire" x1="${n(cx - 20)}" y1="${n(cy)}" x2="${n(cx - 7)}" y2="${n(cy)}" />`);
    out.push(`<line class="wire" x1="${n(cx + 7)}" y1="${n(cy)}" x2="${n(cx + 20)}" y2="${n(cy)}" />`);
    out.push(
      `<path class="symbol" d="M ${n(cx - 4)} ${n(cy - 10)} Q ${n(cx - 12)} ${n(cy)} ${n(cx - 4)} ${n(cy + 10)}" fill="none" />`
    );
    out.push(
      `<path class="symbol" d="M ${n(cx + 4)} ${n(cy - 10)} Q ${n(cx + 12)} ${n(cy)} ${n(cx + 4)} ${n(cy + 10)}" fill="none" />`
    );
    if (part.part.negated) {
      out.push(`<line class="symbol-negation" x1="${n(cx - 10)}" y1="${n(cy + 12)}" x2="${n(cx + 10)}" y2="${n(cy - 12)}" />`);
    }
    const coilMark = coilMarkLetter(part.part.rawName);
    if (coilMark) {
      out.push(
        `<text class="symbol-mark" x="${n(cx - 16)}" y="${n(cy - 12)}" text-anchor="middle">${escapeXml(coilMark)}</text>`
      );
    }
  }
  out.push('</g>');
  return out.join('\n');
}

function coilMarkLetter(rawName: string): string {
  if (rawName === 'SCoil') return 'S';
  if (rawName === 'RCoil') return 'R';
  if (rawName === 'ResetIECTimerCoil') return 'R';
  if (rawName === 'SetIECTimerCoil') return 'S';
  return '';
}

function renderBoxPart(part: LayoutPart, title: string): string {
  const out: string[] = [];
  const left = part.boxLeft;
  const right = part.boxRight;
  const top = part.y;
  const width = right - left;
  const height = part.boxHeight;
  const header = 26 + (part.instance ? 15 : 0);

  out.push(`<g class="lad-part lad-part-${part.kind}">${title}`);
  out.push(
    `<rect class="box" x="${n(left)}" y="${n(top)}" width="${n(width)}" height="${n(height)}" rx="3" />`
  );
  out.push(
    `<text class="box-title" x="${n(left + width / 2)}" y="${n(top + 17)}" text-anchor="middle">${escapeXml(part.label)}</text>`
  );
  if (part.instance) {
    out.push(
      `<text class="box-instance" x="${n(left + width / 2)}" y="${n(top + 31)}" text-anchor="middle">${escapeXml(part.instance)}</text>`
    );
  }
  out.push(
    `<line class="box-header-line" x1="${n(left)}" y1="${n(top + header - 4)}" x2="${n(right)}" y2="${n(top + header - 4)}" />`
  );

  for (const pin of part.pins) {
    const py = pin.point.y;
    const onLeft = pin.dir === 'in' || pin.dir === 'left';
    const nameX = onLeft ? left + 5 : right - 5;
    const anchor = onLeft ? 'start' : 'end';
    out.push(
      `<text class="pin-name" x="${n(nameX)}" y="${n(py + 4)}" text-anchor="${anchor}">${escapeXml(pin.name)}</text>`
    );
    if (pin.role === 'operand' && pin.operand !== undefined) {
      if (onLeft) {
        out.push(
          `<text class="operand-label" x="${n(left - 6)}" y="${n(py + 4)}" text-anchor="end">${escapeXml(pin.operand)}</text>`
        );
      } else {
        out.push(
          `<text class="operand-label" x="${n(right + 6)}" y="${n(py + 4)}" text-anchor="start">${escapeXml(pin.operand)}</text>`
        );
      }
    }
  }
  out.push('</g>');
  return out.join('\n');
}
