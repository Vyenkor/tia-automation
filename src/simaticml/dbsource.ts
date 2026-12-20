import { BlockMeta, DbBlock, DbMember, DbSection, Diagnostic } from './model';

/**
 * Minimal parser for text data block sources (.db) produced by
 * Openness GenerateSource (`DATA_BLOCK "Name" ... VAR ... END_VAR ... END_DATA_BLOCK`).
 */
export function parseDbSource(text: string): DbBlock {
  const source = text.replace(/^\uFEFF/, '');
  const lines = source.split(/\r?\n/);
  const diagnostics: Diagnostic[] = [];
  let name = '（未命名）';
  for (const line of lines) {
    const match = line.match(/^\s*DATA_BLOCK\s+(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/i);
    if (match) {
      name = match[1] ?? match[2];
      break;
    }
  }
  const meta: BlockMeta = {
    blockType: 'GlobalDB',
    name,
    language: 'DB',
  };

  const sections: DbSection[] = [];
  let currentSection: DbSection | undefined;
  let inVar = false;
  let frames: Array<{ members: DbMember[] }> = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const rawLine = lines[lineIndex];
    const commentIndex = findLineComment(rawLine);
    const code = (commentIndex >= 0 ? rawLine.slice(0, commentIndex) : rawLine).trim();
    const trailingComment = commentIndex >= 0 ? rawLine.slice(commentIndex + 2).trim() : '';
    if (code.length === 0) {
      continue;
    }
    if (code.startsWith('{') || code.startsWith('(*')) {
      continue;
    }
    const varStart = code.match(/^VAR(?:\s+RETAIN)?(?:_([A-Z_]+))?$/i);
    if (varStart && !inVar) {
      const sectionName = mapSection(varStart[1]);
      currentSection = sections.find((section) => section.name === sectionName);
      if (!currentSection) {
        currentSection = { name: sectionName, members: [] };
        sections.push(currentSection);
      }
      inVar = true;
      frames = [{ members: currentSection.members }];
      continue;
    }
    if (/^END_VAR$/i.test(code)) {
      inVar = false;
      frames = [];
      continue;
    }
    if (!inVar) {
      continue;
    }
    if (/^END_STRUCT\b/i.test(code)) {
      if (frames.length > 1) {
        frames.pop();
      }
      continue;
    }
    if (/^(BEGIN|END_DATA_BLOCK)\b/i.test(code)) {
      inVar = false;
      continue;
    }
    if (code.startsWith('//') || code.startsWith('(*')) {
      continue;
    }
    if (/^(VERSION|NON_RETAIN|RETAIN|TITLE|AUTHOR|FAMILY|NAME)\b/i.test(code)) {
      continue;
    }
    const declaration = code.match(/^(.+?)\s*:\s*(.+?)\s*;?$/);
    if (!declaration) {
      continue;
    }
    const rawName = declaration[1].trim();
    const datatype = declaration[2].trim();
    if (rawName.includes(':=') || rawName.length === 0) {
      continue;
    }
    const member: DbMember = {
      name: stripQuotes(rawName),
      datatype,
      comment: trailingComment || undefined,
      line: lineIndex + 1,
      column: 1,
      children: [],
    };
    const frame = frames[frames.length - 1];
    if (frame) {
      frame.members.push(member);
    }
    if (/^Struct$/i.test(datatype)) {
      const childSection: DbSection = { name: '', members: [] };
      member.children.push(childSection);
      frames.push({ members: childSection.members });
    }
  }

  return { kind: 'db', meta, sections, diagnostics };
}

function mapSection(suffix: string | undefined): string {
  switch ((suffix ?? '').toUpperCase()) {
    case 'INPUT':
      return 'Input';
    case 'OUTPUT':
      return 'Output';
    case 'IN_OUT':
    case 'INOUT':
      return 'InOut';
    case 'TEMP':
      return 'Temp';
    case 'CONSTANT':
      return 'Constant';
    default:
      return 'Static';
  }
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed;
}

function findLineComment(line: string): number {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') {
      return i;
    }
  }
  return -1;
}
