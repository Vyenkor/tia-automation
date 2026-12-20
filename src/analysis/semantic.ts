import * as fs from 'fs';
import { componentsMatch, WorkspaceIndex } from './index';
import { buildCallGraph } from './references';
import { IndexedBlock, SymbolSite, normalizeComponent } from './types';
import { parseScl } from './scl';

export interface AnalysisFinding {
  /** Relative file identifier (same as IndexedBlock.id) or workspace path for non-block files. */
  file: string;
  absPath?: string;
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'info';
  rule: string;
  message: string;
}

export interface AnalysisOptions {
  semanticRules?: boolean;
  lint?: boolean;
  maxLineLength?: number;
  maxNesting?: number;
  disabledRules?: string[];
}

export function runSemanticRules(index: WorkspaceIndex, disabled: Set<string> = new Set()): AnalysisFinding[] {
  const findings: AnalysisFinding[] = [];
  const add = (block: IndexedBlock, line: number, rule: string, message: string, severity: AnalysisFinding['severity'] = 'warning') => {
    if (disabled.has(rule)) {
      return;
    }
    findings.push({ file: block.id, absPath: block.absPath, line: Math.max(1, line), column: 1, severity, rule, message });
  };

  // 1. Timer / edge instances declared in Temp.
  for (const block of index.blocks) {
    const tempNames = new Set<string>();
    const collect = (members: IndexedBlock['members'], inTemp: boolean) => {
      for (const member of members) {
        if (inTemp) {
          tempNames.add(normalizeComponent(member.name));
        }
        if (member.children) {
          collect(member.children, inTemp);
        }
      }
    };
    collect(block.members.filter((member) => member.section === 'Temp' || member.section === 'TempConstant'), true);
    if (tempNames.size === 0) {
      continue;
    }
    for (const use of block.instanceUses) {
      const instance = normalizeComponent(use.instance.replace(/^#/, '').split('.')[0]);
      if (tempNames.has(instance)) {
        add(
          block,
          use.line,
          'temp-instance',
          `定时器/边沿/计数器指令 ${use.instruction} 的实例 ${use.instance} 声明在 Temp 区；Temp 变量不保持，断电或调用间会丢失实例状态，应改为 Static 或多重实例。`
        );
      }
    }
  }

  // 2. Multiple assign coils driving the same output.
  const coilsByKey = new Map<string, Array<{ block: IndexedBlock; coil: IndexedBlock['coils'][number] }>>();
  for (const block of index.blocks) {
    for (const coil of block.coils) {
      const list = coilsByKey.get(coil.key) ?? [];
      list.push({ block, coil });
      coilsByKey.set(coil.key, list);
    }
  }
  for (const [, list] of coilsByKey) {
    if (list.length <= 1) {
      continue;
    }
    const locations = list.map((item) => `${item.block.name}${item.coil.network ? ` 程序段 ${item.coil.network}` : ''}`).join('、');
    for (const item of list.slice(1)) {
      add(
        item.block,
        item.coil.line,
        'multi-assign-coil',
        `输出 ${item.coil.name} 在多个赋值线圈中被驱动（${locations}）。后执行的线圈会覆盖前一结果，请核对是否应使用置位/复位线圈或合并逻辑。`
      );
    }
  }

  // 3. Program cycle and cyclic interrupt both access the same symbol with a write somewhere.
  const graph = buildCallGraph(index);
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const reachableFrom = (roots: string[]): Set<string> => {
    const reached = new Set(roots);
    const queue = [...roots];
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const next of adjacency.get(id) ?? []) {
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    return reached;
  };
  const obClass = (block: IndexedBlock): 'ProgramCycle' | 'CyclicInterrupt' | undefined => {
    if (block.blockType !== 'OB') {
      return undefined;
    }
    const secondary = (block.secondaryType ?? '').toLowerCase();
    if (secondary === 'programcycle') {
      return 'ProgramCycle';
    }
    if (secondary === 'cyclicinterrupt') {
      return 'CyclicInterrupt';
    }
    const number = Number(block.number);
    if (Number.isFinite(number) && block.number !== undefined) {
      if (number === 1) {
        return 'ProgramCycle';
      }
      if (number >= 30 && number <= 38) {
        return 'CyclicInterrupt';
      }
    }
    if (/^ob\s*1\b|main|主程序/i.test(block.name)) {
      return 'ProgramCycle';
    }
    if (/cyclic|循环中断/i.test(block.name)) {
      return 'CyclicInterrupt';
    }
    return undefined;
  };
  const cycleRoots = index.blocks.filter((block) => obClass(block) === 'ProgramCycle').map((block) => block.id);
  const interruptRoots = index.blocks.filter((block) => obClass(block) === 'CyclicInterrupt');
  if (cycleRoots.length > 0 && interruptRoots.length > 0) {
    const cycleReached = reachableFrom(cycleRoots);
    const writes = (site: SymbolSite) => site.access === 'write' || site.access === 'readWrite';
    const globalSites = (ids: Set<string>) =>
      index.blocks
        .filter((block) => ids.has(block.id))
        .flatMap((block) => block.sites.filter((site) => !site.local).map((site) => ({ block, site })));
    const cycleSites = globalSites(cycleReached);
    for (const interrupt of interruptRoots) {
      const context = reachableFrom([interrupt.id]);
      const reported = new Set<string>();
      const interruptSites = globalSites(context);
      for (const entry of interruptSites.sort((a, b) => Number(writes(b.site)) - Number(writes(a.site)))) {
        for (const cycleEntry of cycleSites) {
          if (!writes(entry.site) && !writes(cycleEntry.site)) {
            continue;
          }
          if (!componentsMatch(entry.site.components, cycleEntry.site.components)) {
            continue;
          }
          const key = entry.site.components.map(normalizeComponent).join('.');
          if (reported.has(key)) {
            continue;
          }
          reported.add(key);
          const location = writes(entry.site) ? entry : cycleEntry;
          add(
            location.block,
            location.site.line,
            'cross-ob-shared-write',
            `符号 ${location.site.name} 同时被主循环（${cycleEntry.block.name}.${cycleEntry.site.name}）和循环中断 OB ${interrupt.name}（${entry.block.name}.${entry.site.name}）读写；两个扫描周期并发访问同一点可能导致数据竞争，请确认是否需要一致性保护。`
          );
        }
      }
    }
  }

  // 4. CASE state machines with states that cannot be left or targets that are not defined.
  for (const block of index.blocks) {
    for (const machine of block.stateMachines) {
      if (machine.noExit.length > 0) {
        add(
          block,
          machine.line,
          'case-no-exit',
          `CASE 状态机 ${machine.variable} 中的状态 ${machine.noExit.join('、')} 没有任何转移出口（可能卡死在该步）。` +
            (machine.unresolvedTransitions > 0 ? `另有 ${machine.unresolvedTransitions} 个未能静态解析的转移，请人工核对。` : '')
        );
      }
      if (machine.undefinedTargets.length > 0) {
        add(
          block,
          machine.line,
          'case-undefined-target',
          `CASE 状态机 ${machine.variable} 转移到了未定义的状态：${machine.undefinedTargets.join('、')}。`
        );
      }
    }
  }

  return findings;
}

export function runSclLint(index: WorkspaceIndex, options: AnalysisOptions = {}): AnalysisFinding[] {
  const findings: AnalysisFinding[] = [];
  const disabled = new Set((options.disabledRules ?? []).map((rule) => rule.toUpperCase()));
  const maxLineLength = options.maxLineLength ?? 120;
  const maxNesting = options.maxNesting ?? 5;
  const add = (block: IndexedBlock, line: number, rule: string, message: string, severity: AnalysisFinding['severity']) => {
    if (disabled.has(rule.toUpperCase())) {
      return;
    }
    findings.push({ file: block.id, absPath: block.absPath, line: Math.max(1, line), column: 1, severity, rule, message });
  };
  const files: Array<{ rel: string; absPath: string; text: string; block: IndexedBlock }> = [];
  for (const block of index.blocks) {
    if (block.kind === 'scl') {
      try {
        files.push({ rel: block.id, absPath: block.absPath, text: fs.readFileSync(block.absPath, 'utf8'), block });
      } catch {
        // ignore unreadable files; parseErrors already carries IO failures
      }
    }
  }
  for (const file of files) {
    const lines = file.text.replace(/^\uFEFF/, '').split(/\r?\n/);
    lines.forEach((line, index) => {
      const lineNumber = index + 1;
      if (line.replace(/\t/g, '    ').length > maxLineLength) {
        add(file.block, lineNumber, 'SCL001', `行长度超过 ${maxLineLength} 个字符。`, 'warning');
      }
      if (/\/\/.*\b(TODO|FIXME|XXX)\b/i.test(line)) {
        add(file.block, lineNumber, 'SCL002', '源码中留有 TODO/FIXME 标记。', 'info');
      }
    });
    // Nesting depth of control structures.
    const parsed = parseScl(file.text);
    let depth = 0;
    let reportedDepth = 0;
    for (const token of parsed.tokens) {
      if (token.type !== 'ident') {
        continue;
      }
      const upper = token.value.toUpperCase();
      if (/^(IF|FOR|WHILE|REPEAT|CASE)$/.test(upper)) {
        depth++;
        if (depth > maxNesting && reportedDepth !== depth) {
          reportedDepth = depth;
          add(file.block, token.line, 'SCL003', `控制结构嵌套深度 ${depth} 超过上限 ${maxNesting}。`, 'warning');
        }
      } else if (/^(END_IF|END_FOR|END_WHILE|END_REPEAT|END_CASE)$/.test(upper)) {
        depth = Math.max(0, depth - 1);
      }
    }
  }
  return findings;
}

export function analyzeWorkspace(index: WorkspaceIndex, options: AnalysisOptions = {}): AnalysisFinding[] {
  const disabled = new Set((options.disabledRules ?? []).map((rule) => rule.toLowerCase()));
  const findings: AnalysisFinding[] = [];
  if (options.semanticRules !== false) {
    findings.push(...runSemanticRules(index, disabled));
  }
  if (options.lint) {
    findings.push(...runSclLint(index, options));
  }
  return findings;
}
