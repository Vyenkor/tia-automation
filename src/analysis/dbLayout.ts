import * as fs from 'fs';
import { WorkspaceIndex } from './index';
import { InterfaceMember, normalizeComponent } from './types';

export interface DbLayoutRow {
  symbolPath: string;
  s7Address: string;
  byteOffset: number;
  bitOffset: number | '';
  sizeBits: number;
  dataType: string;
  startValue: string;
  comment: string;
}

export interface DbLayoutResult {
  dbName: string;
  dbNumber?: string;
  memoryLayout: string;
  sizeBytes: number;
  rows: DbLayoutRow[];
  udtsUsed: string[];
  warnings: string[];
}

export class DbLayoutError extends Error {
  constructor(
    public readonly member: string,
    public readonly dataType: string,
    public readonly reason: string
  ) {
    super(`${member} (${dataType}): ${reason}`);
    this.name = 'DbLayoutError';
  }
}

const MAX_ROWS = 10000;
const STRING_TYPE = /^(W?String)(?:\s*\[\s*([+-]?\d+)\s*\])?$/i;
const ARRAY_TYPE = /^Array\s*\[([^\]]+)\]\s+of\s+(.+)$/i;
const RANGE = /^\s*([+-]?\d+)\s*\.\.\s*([+-]?\d+)\s*$/;

function scalarBits(type: string): number {
  switch (type.toUpperCase()) {
    case 'BOOL':
      return 1;
    case 'BYTE':
    case 'CHAR':
    case 'SINT':
    case 'USINT':
      return 8;
    case 'INT':
    case 'UINT':
    case 'WORD':
    case 'DATE':
    case 'S5TIME':
    case 'WCHAR':
      return 16;
    case 'DINT':
    case 'UDINT':
    case 'DWORD':
    case 'REAL':
    case 'TIME':
    case 'TIME_OF_DAY':
    case 'TOD':
      return 32;
    case 'LINT':
    case 'ULINT':
    case 'LWORD':
    case 'LREAL':
    case 'LTIME':
    case 'LTIME_OF_DAY':
    case 'LTOD':
    case 'LDT':
    case 'LDATE_AND_TIME':
    case 'DT':
    case 'DATE_AND_TIME':
      return 64;
    case 'DTL':
      return 96;
    default:
      return 0;
  }
}

function evenByte(bits: number): number {
  return Math.ceil(bits / 16) * 16;
}

function startBit(cursor: number, bits: number): number {
  if (bits === 1) {
    return cursor;
  }
  if (bits === 8) {
    return Math.ceil(cursor / 8) * 8;
  }
  return evenByte(cursor);
}

function stringBytes(type: string, path: string): number {
  const match = STRING_TYPE.exec(type);
  if (!match) {
    return 0;
  }
  const wide = match[1].toUpperCase().startsWith('W');
  let capacity = 254;
  const max = wide ? 16382 : 254;
  if (match[2] !== undefined) {
    capacity = Number.parseInt(match[2], 10);
    if (!Number.isFinite(capacity) || capacity < 1 || capacity > max) {
      throw new DbLayoutError(path, type, `${wide ? 'WString' : 'String'} 长度必须在 1..${max} 之间`);
    }
  }
  return wide ? 4 + 2 * capacity : 2 + capacity;
}

function segment(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

interface PendingContainer {
  finish: () => void;
}

/**
 * Computes the absolute addresses of a standard-access global DB, following
 * the layout rules documented by the Automation Engineering Workbench:
 * Bools pack continuously; byte-sized scalars start on a byte boundary; word
 * and larger scalars, Struct, UDT and Array start on an even byte boundary and
 * end on an even byte boundary. 64-bit types are rejected because their
 * alignment is not confirmed.
 */
export function computeDbLayout(
  blockName: string,
  members: InterfaceMember[],
  options: {
    dbNumber?: string;
    memoryLayout?: string;
    udts?: Map<string, InterfaceMember[]>;
    warnings?: string[];
  } = {}
): DbLayoutResult {
  const memoryLayout = options.memoryLayout ?? 'Standard';
  if (memoryLayout.toLowerCase() !== 'standard') {
    throw new Error('仅支持标准访问（Standard）的全局 DB；优化访问的 DB 没有固定绝对地址。');
  }
  const udts = options.udts ?? new Map<string, InterfaceMember[]>();
  const rows: DbLayoutRow[] = [];
  const udtsUsed = new Set<string>();
  const warnings = options.warnings ?? [];
  const dbNumber = options.dbNumber ?? '';
  const prefix = dbNumber ? `DB${dbNumber}` : 'DB';
  let cursor = 0;
  const active = new Set<string>();

  const pushRow = (
    symbolPath: string,
    start: number,
    dataType: string,
    bits: number | undefined,
    startValue: string,
    comment: string,
    scalar = 0
  ): DbLayoutRow => {
    if (rows.length >= MAX_ROWS) {
      throw new Error(`偏移表超过 ${MAX_ROWS} 行，请拆分 DB 后计算`);
    }
    const byteOffset = Math.floor(start / 8);
    let s7Address: string;
    if (scalar === 1) {
      s7Address = `${prefix}.DBX${byteOffset}.${start % 8}`;
    } else if (bits === 8) {
      s7Address = `${prefix}.DBB${byteOffset}`;
    } else if (bits === 16) {
      s7Address = `${prefix}.DBW${byteOffset}`;
    } else if (bits === 32) {
      s7Address = `${prefix}.DBD${byteOffset}`;
    } else if (bits === 64) {
      s7Address = `${prefix}.DBD${byteOffset}`;
    } else {
      s7Address = `${prefix}.DBB${byteOffset}`;
    }
    const row: DbLayoutRow = {
      symbolPath,
      s7Address,
      byteOffset,
      bitOffset: scalar === 1 ? start % 8 : '',
      sizeBits: bits ?? 0,
      dataType,
      startValue,
      comment,
    };
    rows.push(row);
    return row;
  };

  const placeMembers = (list: InterfaceMember[], pathPrefix: string, overrides?: InterfaceMember[]) => {
    const overrideByName = new Map<string, InterfaceMember>();
    for (const item of overrides ?? []) {
      overrideByName.set(normalizeComponent(item.name), item);
    }
    let previousOddString: { path: string; type: string } | undefined;
    for (const member of list) {
      const path = `${pathPrefix}.${segment(member.name)}`;
      const type = (member.dataType ?? '').trim();
      const bits = scalarBits(type);
      if (previousOddString && (bits === 1 || bits === 8)) {
        throw new DbLayoutError(previousOddString.path, previousOddString.type, '奇数长度的 String 之后的 Bool/字节成员存在未确认的填充规则');
      }
      if (type.toUpperCase() === 'STRING' || STRING_TYPE.test(type)) {
        const match = STRING_TYPE.exec(type);
        const wide = match?.[1]?.toUpperCase().startsWith('W') ?? false;
        const capacity = match?.[2] !== undefined ? Number.parseInt(match[2], 10) : 254;
        previousOddString = !wide && capacity % 2 !== 0 ? { path, type } : undefined;
      } else {
        previousOddString = undefined;
      }
      const override = overrideByName.get(normalizeComponent(member.name));
      const startValue = override?.initialValue ?? member.initialValue ?? '';
      const comment = override?.comment ?? member.comment ?? '';
      if (bits === 64) {
        throw new DbLayoutError(path, type, '八字节类型的对齐规则尚未确认，暂不计算偏移');
      }
      const start = startBit(cursor, bits);
      cursor = start;
      if (bits !== 0) {
        pushRow(path, start, type, bits, startValue, comment, bits === 1 ? 1 : 0);
        cursor = start + bits;
        continue;
      }
      const bytes = stringBytes(type, path);
      if (bytes > 0) {
        pushRow(path, start, type, bytes * 8, startValue, comment);
        cursor = start + bytes * 8;
        continue;
      }
      const arrayMatch = ARRAY_TYPE.exec(type);
      const udtMatch = /^"(.+)"$/.exec(type);
      if (arrayMatch) {
        const arrayStart = evenByte(cursor);
        cursor = arrayStart;
        const row = pushRow(path, arrayStart, type, undefined, startValue, comment);
        const ranges = arrayMatch[1].split(',').map((part) => {
          const range = RANGE.exec(part);
          if (!range) {
            throw new DbLayoutError(path, type, `无法解析数组下标范围 "${part}"`);
          }
          const low = Number.parseInt(range[1], 10);
          const high = Number.parseInt(range[2], 10);
          if (high < low) {
            throw new DbLayoutError(path, type, `数组下标范围无效 "${part}"`);
          }
          return { low, high };
        });
        const total = ranges.reduce((count, range) => count * (range.high - range.low + 1), 1);
        if (total > MAX_ROWS) {
          throw new DbLayoutError(path, type, `数组元素数量 ${total} 超过上限`);
        }
        const elementType = arrayMatch[2].trim();
        const indices: number[] = ranges.map((range) => range.low);
        for (let element = 0; element < total; element++) {
          const indexText = indices.map((value, dim) => {
            const name = value;
            void dim;
            return String(name);
          });
          const elementPath = `${path}[${indexText.join(',')}]`;
          // Advance odometer.
          for (let dim = ranges.length - 1; dim >= 0; dim--) {
            indices[dim]++;
            if (indices[dim] <= ranges[dim].high) {
              break;
            }
            indices[dim] = ranges[dim].low;
          }
          const elementMember: InterfaceMember = {
            name: elementPath.slice(path.length),
            dataType: elementType,
            section: member.section,
            line: member.line,
            initialValue: startValue,
            comment,
          };
          placeSingle(elementPath, elementMember, type, startValue, comment);
        }
        cursor = evenByte(cursor);
        row.sizeBits = cursor - arrayStart;
        continue;
      }
      if (type.toUpperCase() === 'STRUCT' || udtMatch) {
        const structStart = evenByte(cursor);
        cursor = structStart;
        const row = pushRow(path, structStart, type, undefined, startValue, comment);
        let children: InterfaceMember[];
        if (udtMatch) {
          const udtName = udtMatch[1].replace(/""/g, '"');
          const definition = udts.get(normalizeComponent(udtName));
          if (!definition) {
            throw new DbLayoutError(path, type, `缺少 UDT "${udtName}" 的导出，无法解析成员偏移`);
          }
          if (active.has(normalizeComponent(udtName))) {
            throw new DbLayoutError(path, type, `UDT "${udtName}" 存在循环引用`);
          }
          active.add(normalizeComponent(udtName));
          udtsUsed.add(udtName);
          children = definition;
        } else {
          children = member.children ?? [];
        }
        const nestedOverrides = override?.children;
        placeMembers(children, path, nestedOverrides);
        if (udtMatch) {
          active.delete(normalizeComponent(udtMatch[1].replace(/""/g, '"')));
        }
        cursor = evenByte(cursor);
        row.sizeBits = cursor - structStart;
        continue;
      }
      throw new DbLayoutError(path, type, '该类型没有已确认的标准访问布局规则');
    }
  };

  // Places one array element by delegating to a one-member member list while
  // keeping the cursor in the enclosing scope.
  const placeSingle = (path: string, member: InterfaceMember, arrayType: string, startValue: string, comment: string) => {
    const type = member.dataType.trim();
    const bits = scalarBits(type);
    if (bits === 64) {
      throw new DbLayoutError(path, type, '八字节类型的对齐规则尚未确认，暂不计算偏移');
    }
    const start = startBit(cursor, bits);
    cursor = start;
    if (bits !== 0) {
      pushRow(path, start, type, bits, startValue, comment, bits === 1 ? 1 : 0);
      cursor = start + bits;
      return;
    }
    const bytes = stringBytes(type, path);
    if (bytes > 0) {
      pushRow(path, start, type, bytes * 8, startValue, comment);
      cursor = start + bytes * 8;
      return;
    }
    const udtMatch = /^"(.+)"$/.exec(type);
    if (type.toUpperCase() === 'STRUCT' || udtMatch) {
      const structStart = evenByte(cursor);
      cursor = structStart;
      const row = pushRow(path, structStart, type, undefined, startValue, comment);
      let children: InterfaceMember[];
      if (udtMatch) {
        const udtName = udtMatch[1].replace(/""/g, '"');
        const definition = udts.get(normalizeComponent(udtName));
        if (!definition) {
          throw new DbLayoutError(path, type, `缺少 UDT "${udtName}" 的导出，无法解析成员偏移`);
        }
        if (active.has(normalizeComponent(udtName))) {
          throw new DbLayoutError(path, type, `UDT "${udtName}" 存在循环引用`);
        }
        active.add(normalizeComponent(udtName));
        udtsUsed.add(udtName);
        children = definition;
      } else {
        children = member.children ?? [];
      }
      placeMembers(children, path);
      if (udtMatch) {
        active.delete(normalizeComponent(udtMatch[1].replace(/""/g, '"')));
      }
      cursor = evenByte(cursor);
      row.sizeBits = cursor - structStart;
      return;
    }
    throw new DbLayoutError(path, arrayType, `数组元素类型 ${type} 没有已确认的布局规则`);
  };

  placeMembers(members, `"${blockName.replace(/"/g, '""')}"`, undefined);
  cursor = evenByte(cursor);
  return {
    dbName: blockName,
    dbNumber: options.dbNumber,
    memoryLayout,
    sizeBytes: cursor / 8,
    rows,
    udtsUsed: [...udtsUsed].sort(),
    warnings,
  };
}

/** Reads the memory layout attribute from a DB export file. */
export function detectMemoryLayout(block: { absPath: string; kind: string; name: string }): string {
  try {
    const text = fs.readFileSync(block.absPath, 'utf8');
    const source = text.match(/S7_Optimized_Access\s*:=\s*['"]?(TRUE|FALSE)['"]?/i);
    if (source) {
      return source[1].toUpperCase() === 'TRUE' ? 'Optimized' : 'Standard';
    }
    const xml = text.match(/<MemoryLayout>\s*([^<]+?)\s*<\/MemoryLayout>/i);
    if (xml) {
      return xml[1];
    }
    const optimized = text.match(/<S7_Optimized_Access>\s*([^<]+?)\s*<\/S7_Optimized_Access>/i);
    if (optimized) {
      return optimized[1].toUpperCase() === 'TRUE' ? 'Optimized' : 'Standard';
    }
  } catch {
    // fall through
  }
  return 'Standard';
}

export function buildDbLayout(index: WorkspaceIndex, blockId: string): DbLayoutResult {
  const block = index.byId.get(blockId);
  if (!block) {
    throw new Error(`未找到 DB 文件 ${blockId}`);
  }
  if (block.kind !== 'db' && !/DB$/i.test(block.blockType) && block.blockType !== 'GlobalDB') {
    throw new Error(`${block.name} 不是全局数据块，无法生成标准访问偏移表`);
  }
  if (block.kind === 'xml' && block.blockType !== 'GlobalDB') {
    throw new Error(`${block.name} 不是全局数据块（GlobalDB），无法生成标准访问偏移表`);
  }
  const memoryLayout = detectMemoryLayout(block);
  const warnings: string[] = [];
  if (block.kind !== 'xml') {
    // In SCL/DB source the optimized access attribute may be absent; assume Standard with a note.
    warnings.push('偏移表按标准访问（非优化）DB 计算；若该 DB 实际为优化访问，绝对地址无效。');
  }
  return computeDbLayout(block.name, block.members, {
    dbNumber: block.number,
    memoryLayout,
    udts: index.udts,
    warnings,
  });
}
