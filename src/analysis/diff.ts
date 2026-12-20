import * as fs from 'fs';
import * as path from 'path';
import { indexBlockFile } from './index';
import { describeLadNetwork } from './ladText';
import { IndexedBlock, InterfaceMember } from './types';
import { parseBlockXml } from '../simaticml/block';
import { parseSdSource } from '../simaticml/sd';
import { LadBlock } from '../simaticml/model';

export interface InterfaceDiffRow {
  path: string;
  status: 'added' | 'removed' | 'changed' | 'same';
  leftType?: string;
  rightType?: string;
  leftInitial?: string;
  rightInitial?: string;
  leftSection?: string;
  rightSection?: string;
}

export interface NetworkDiffRow {
  index: number;
  title: string;
  status: 'same' | 'changed' | 'added' | 'removed';
  leftLines: string[];
  rightLines: string[];
}

export interface LineDiffRow {
  kind: 'same' | 'add' | 'del';
  leftLine?: number;
  rightLine?: number;
  text: string;
}

export interface BlockDiffResult {
  left: { id: string; name: string; language: string };
  right: { id: string; name: string; language: string };
  interfaceRows: InterfaceDiffRow[];
  networkRows: NetworkDiffRow[];
  lineDiff: LineDiffRow[];
  summary: {
    interfaceChanged: number;
    networksChanged: number;
    linesAdded: number;
    linesRemoved: number;
  };
}

export function flattenInterfaceMembers(members: InterfaceMember[], prefix = ''): Map<string, InterfaceMember> {
  const map = new Map<string, InterfaceMember>();
  for (const member of members) {
    const key = prefix ? `${prefix}.${member.name}` : member.name;
    map.set(key, member);
    if (member.children) {
      for (const [childKey, child] of flattenInterfaceMembers(member.children, key)) {
        map.set(childKey, child);
      }
    }
  }
  return map;
}

function compareInterface(left: IndexedBlock, right: IndexedBlock): InterfaceDiffRow[] {
  const a = flattenInterfaceMembers(left.members);
  const b = flattenInterfaceMembers(right.members);
  const keys = [...new Set([...a.keys(), ...b.keys()])];
  const rows: InterfaceDiffRow[] = [];
  for (const key of keys) {
    const leftMember = a.get(key);
    const rightMember = b.get(key);
    if (leftMember && !rightMember) {
      rows.push({ path: key, status: 'removed', leftType: leftMember.dataType, leftInitial: leftMember.initialValue, leftSection: leftMember.section });
    } else if (!leftMember && rightMember) {
      rows.push({ path: key, status: 'added', rightType: rightMember.dataType, rightInitial: rightMember.initialValue, rightSection: rightMember.section });
    } else if (leftMember && rightMember) {
      const changed =
        leftMember.dataType.trim().toLowerCase() !== rightMember.dataType.trim().toLowerCase() ||
        (leftMember.initialValue ?? '') !== (rightMember.initialValue ?? '') ||
        leftMember.section !== rightMember.section;
      rows.push({
        path: key,
        status: changed ? 'changed' : 'same',
        leftType: leftMember.dataType,
        rightType: rightMember.dataType,
        leftInitial: leftMember.initialValue,
        rightInitial: rightMember.initialValue,
        leftSection: leftMember.section,
        rightSection: rightMember.section,
      });
    }
  }
  return rows;
}

function networkLinesOf(absPath: string, language: string): Array<{ index: number; title: string; lines: string[] }> {
  const ext = path.extname(absPath).toLowerCase();
  const text = fs.readFileSync(absPath, 'utf8');
  try {
    if (ext === '.xml') {
      const parsed = parseBlockXml(text);
      if (parsed.kind === 'lad') {
        return parsed.networks.map((network) => {
          const described = describeLadNetwork(network);
          return { index: described.network, title: described.title, lines: described.lines };
        });
      }
      return [];
    }
    if (ext === '.s7dcl') {
      const resPath = absPath.slice(0, -'.s7dcl'.length) + '.s7res';
      const resource = fs.existsSync(resPath) ? fs.readFileSync(resPath, 'utf8') : undefined;
      const parsed: LadBlock = parseSdSource(text, resource);
      return parsed.networks.map((network) => {
        const described = describeLadNetwork(network);
        return { index: described.network, title: described.title, lines: described.lines };
      });
    }
  } catch {
    return [];
  }
  void language;
  return [];
}

export function diffLines(leftText: string, rightText: string): LineDiffRow[] {
  const left = leftText.replace(/^\uFEFF/, '').split(/\r?\n/);
  const right = rightText.replace(/^\uFEFF/, '').split(/\r?\n/);
  const n = left.length;
  const m = right.length;
  // LCS table over trimmed lines (bounded to avoid pathological memory use).
  if (n * m > 4_000_000) {
    return [];
  }
  const table: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i][j] = left[i].trim() === right[j].trim() ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const rows: LineDiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (left[i].trim() === right[j].trim()) {
      rows.push({ kind: 'same', leftLine: i + 1, rightLine: j + 1, text: left[i] });
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      rows.push({ kind: 'del', leftLine: i + 1, text: left[i] });
      i++;
    } else {
      rows.push({ kind: 'add', rightLine: j + 1, text: right[j] });
      j++;
    }
  }
  while (i < n) {
    rows.push({ kind: 'del', leftLine: i + 1, text: left[i] });
    i++;
  }
  while (j < m) {
    rows.push({ kind: 'add', rightLine: j + 1, text: right[j] });
    j++;
  }
  return rows;
}

export function compareBlockFiles(root: string, leftRel: string, rightRel: string): BlockDiffResult {
  const read = (rel: string) => {
    const absPath = path.join(root, ...rel.split('/'));
    const text = fs.readFileSync(absPath, 'utf8');
    let resource: string | undefined;
    if (rel.toLowerCase().endsWith('.s7dcl')) {
      const resPath = absPath.slice(0, -'.s7dcl'.length) + '.s7res';
      resource = fs.existsSync(resPath) ? fs.readFileSync(resPath, 'utf8') : undefined;
    }
    return { absPath, text, resource };
  };
  const leftFile = read(leftRel);
  const rightFile = read(rightRel);
  const left = indexBlockFile(root, leftRel, leftFile.text, leftFile.resource);
  const right = indexBlockFile(root, rightRel, rightFile.text, rightFile.resource);
  if (!left || !right) {
    throw new Error('无法解析要比较的块文件');
  }
  const interfaceRows = compareInterface(left, right);
  const leftNetworks = networkLinesOf(leftFile.absPath, left.language);
  const rightNetworks = networkLinesOf(rightFile.absPath, right.language);
  const networkRows: NetworkDiffRow[] = [];
  const maxNetworks = Math.max(leftNetworks.length, rightNetworks.length);
  for (let index = 0; index < maxNetworks; index++) {
    const a = leftNetworks[index];
    const b = rightNetworks[index];
    if (a && !b) {
      networkRows.push({ index: index + 1, title: a.title, status: 'removed', leftLines: a.lines, rightLines: [] });
    } else if (!a && b) {
      networkRows.push({ index: index + 1, title: b.title, status: 'added', leftLines: [], rightLines: b.lines });
    } else if (a && b) {
      const same = a.lines.length === b.lines.length && a.lines.every((line, i) => line === b.lines[i]);
      networkRows.push({ index: index + 1, title: b.title || a.title, status: same ? 'same' : 'changed', leftLines: a.lines, rightLines: b.lines });
    }
  }
  const isGraphical = leftNetworks.length > 0 || rightNetworks.length > 0;
  const lineDiff = isGraphical ? [] : diffLines(leftFile.text, rightFile.text);
  return {
    left: { id: left.id, name: left.name, language: left.language },
    right: { id: right.id, name: right.name, language: right.language },
    interfaceRows,
    networkRows,
    lineDiff,
    summary: {
      interfaceChanged: interfaceRows.filter((row) => row.status !== 'same').length,
      networksChanged: networkRows.filter((row) => row.status !== 'same').length,
      linesAdded: lineDiff.filter((row) => row.kind === 'add').length,
      linesRemoved: lineDiff.filter((row) => row.kind === 'del').length,
    },
  };
}
