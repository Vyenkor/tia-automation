import { AuditRecord, AuditVerification } from '../audit';
import { DbLayoutResult } from './dbLayout';
import { BlockDiffResult } from './diff';
import { WorkspaceIndex } from './index';
import { LadNetworkText } from './ladText';
import { PreflightResult } from '../preflight';
import { IoListResult } from '../ioList';
import { Report, ReportBlock, ReportTable } from './panel';
import {
  impactSymbol,
  listStateMachines,
  queryCallers,
  queryCallees,
  queryCallPaths,
  queryReadOnlyUnwritten,
  queryReferences,
  queryUnreachable,
  queryUnresolved,
  queryUnusedDefinitions,
  queryWriteOnly,
  resolveBlock,
  traceSymbol,
} from './references';
import { AnalysisFinding } from './semantic';
import { IndexedBlock } from './types';

export function blockLink(block: IndexedBlock | undefined, line = 1): { path: string; line: number } | undefined {
  return block ? { path: block.absPath, line } : undefined;
}

export function findingsTable(findings: AnalysisFinding[], columnsLabel = true): ReportTable {
  const severityLabel: Record<string, string> = { error: '错误', warning: '警告', info: '提示' };
  return {
    columns: columnsLabel ? ['文件', '行', '级别', '规则', '说明'] : ['行', '级别', '规则', '说明'],
    rows: findings.map((finding) => [
      columnsLabel ? finding.file : '',
      finding.line,
      severityLabel[finding.severity] ?? finding.severity,
      finding.rule,
      finding.message,
    ].slice(columnsLabel ? 0 : 1)),
    links: findings.map((finding) => (finding.absPath ? { path: finding.absPath, line: finding.line } : undefined)),
  };
}

export function reportPreflight(result: PreflightResult, title = '导入前检查与推送预览'): Report {
  const blocks: ReportBlock[] = [];
  if (result.blockers.length > 0) {
    blocks.push({ kind: 'paragraph', tone: 'error', text: `存在 ${result.blockers.length} 项阻止推送的问题，已阻止写入。` });
    blocks.push({ kind: 'list', items: result.blockers });
  } else if (result.plan) {
    blocks.push({
      kind: 'paragraph',
      tone: 'info',
      text: `预检通过：将推送 ${result.plan.files.length} 个块（新建 ${result.plan.files.filter((f) => f.action === 'create').length}，覆盖 ${result.plan.files.filter((f) => f.action === 'overwrite').length}）。`,
    });
    blocks.push({ kind: 'list', items: [`planHash: ${result.plan.planHash}`, `planId: ${result.plan.planId}`] });
    blocks.push({
      kind: 'table',
      table: {
        columns: ['动作', '块', '格式', '相对路径', '内容哈希', '大小(字节)'],
        rows: result.plan.files.map((file) => [
          file.action === 'create' ? '新建' : '覆盖',
          [...file.groupPath, file.name].join('/'),
          file.kind,
          file.rel,
          file.contentHash.slice(0, 16) + '…',
          file.size,
        ]),
      },
    });
  } else {
    blocks.push({ kind: 'paragraph', text: '没有需要推送的新增或修改块。' });
  }
  const items = result.items.filter((item) => item.status !== 'unchanged');
  if (items.length > 0) {
    blocks.push({ kind: 'heading', text: '块状态' });
    blocks.push({
      kind: 'table',
      table: {
        columns: ['文件', '块', '格式', '状态', '说明'],
        rows: items.map((item) => [
          item.rel,
          [...item.groupPath, item.name].join('/'),
          item.kind,
          item.status === 'push' ? (item.action === 'overwrite' ? '将覆盖' : '将新建') : item.status === 'conflict' ? '冲突' : '阻止',
          item.reason ?? '',
        ]),
        links: items.map((item) => {
          const block = result.index.byId.get(item.rel);
          return block ? { path: block.absPath, line: 1 } : undefined;
        }),
      },
    });
  }
  if (result.findings.length > 0) {
    blocks.push({ kind: 'heading', text: `检查结果（错误 ${result.errors}，警告 ${result.warnings}，共 ${result.findings.length} 条）` });
    blocks.push({ kind: 'table', table: findingsTable(result.findings) });
  } else {
    blocks.push({ kind: 'paragraph', text: '未发现结构、语义或规范问题。' });
  }
  return {
    title,
    subtitle: '只读预检：不写入 TIA 工程。检查项包括 SimaticML 结构、.s7dcl/.s7res、DB 重复成员、语义规则（Temp 实例、多线圈、跨 OB 周期写、CASE 死步）与 SCL 规范。',
    blocks,
  };
}

export function reportReferenceAnalysis(index: WorkspaceIndex, action: string, target: string): Report {
  const blocks: ReportBlock[] = [];
  const titleMap: Record<string, string> = {
    summary: '块清单',
    callers: '调用者',
    callees: '被调用块',
    callPaths: '调用路径',
    unreachable: '不可达块',
    unresolved: '未解析调用',
    references: '符号引用',
    writeOnly: '只写未读',
    readOnlyUnwritten: '只读未写',
    unusedDefinitions: '未使用定义',
    trace: '信号追踪',
    impact: '影响面',
    stateMachines: 'SCL 状态机',
  };
  const title = `离线分析 · ${titleMap[action] ?? action}`;
  const subtitle = `导出目录: ${index.blocksDir}（索引 ${index.blocks.length} 个块，解析失败 ${index.parseErrors.length} 个）`;
  const blockMap = index.byId;
  const link = (id: string, line = 1) => {
    const block = blockMap.get(id);
    return block ? { path: block.absPath, line } : undefined;
  };
  switch (action) {
    case 'summary':
    case 'blocks': {
      blocks.push({
        kind: 'table',
        table: {
          columns: ['文件', '块名', '类型', '语言', '调用数', '符号访问数', '状态机'],
          rows: index.blocks.map((block) => [
            block.id,
            block.name,
            block.blockType,
            block.language,
            block.calls.length,
            block.sites.length,
            block.stateMachines.length,
          ]),
          links: index.blocks.map((block) => ({ path: block.absPath, line: 1 })),
        },
      });
      break;
    }
    case 'callers':
    case 'callees': {
      const result = action === 'callers' ? queryCallers(index, target) : queryCallees(index, target);
      if (result.error) {
        blocks.push({ kind: 'paragraph', tone: 'error', text: result.error });
        break;
      }
      blocks.push({
        kind: 'table',
        table: {
          columns: ['调用方', '被调用方', '程序段', '行'],
          rows: result.rows.map((edge) => [
            `${edge.fromName} (${edge.from})`,
            `${edge.toName} (${edge.to})`,
            edge.network ?? '',
            edge.line,
          ]),
          links: result.rows.map((edge) => link(action === 'callers' ? edge.from : edge.to, edge.line)),
        },
      });
      break;
    }
    case 'callPaths': {
      const result = queryCallPaths(index, target);
      if (result.error) {
        blocks.push({ kind: 'paragraph', tone: 'error', text: result.error });
        break;
      }
      blocks.push({
        kind: 'table',
        table: {
          columns: ['#', '路径'],
          rows: result.rows.map((row, index) => [index + 1, row.path.join(' → ')]),
        },
      });
      if (result.truncated) {
        blocks.push({ kind: 'paragraph', tone: 'warning', text: '调用路径过多，结果已截断。' });
      }
      break;
    }
    case 'unreachable': {
      const result = queryUnreachable(index);
      if (result.error) {
        blocks.push({ kind: 'paragraph', tone: 'error', text: result.error });
        break;
      }
      blocks.push({ kind: 'paragraph', text: '以下 FC/FB 未从导出中的 OB 根经显式调用到达；不代表一定是死代码（可能被 HMI、外部或动态调用）。' });
      blocks.push({
        kind: 'table',
        table: {
          columns: ['文件', '块名', '类型'],
          rows: result.rows.map((block) => [block.id, block.name, block.blockType]),
          links: result.rows.map((block) => ({ path: block.absPath, line: 1 })),
        },
      });
      break;
    }
    case 'unresolved': {
      const result = queryUnresolved(index);
      blocks.push({
        kind: 'table',
        table: {
          columns: ['调用方', '目标', '程序段', '行', '原因'],
          rows: result.rows.map((row) => [
            `${row.callerName} (${row.caller})`,
            row.name,
            row.network ?? '',
            row.line,
            row.reason,
          ]),
          links: result.rows.map((row) => link(row.caller, row.line)),
        },
      });
      break;
    }
    case 'references':
    case 'accesses': {
      const result = queryReferences(index, target);
      if (result.error) {
        blocks.push({ kind: 'paragraph', tone: 'error', text: result.error });
        break;
      }
      blocks.push({
        kind: 'table',
        table: {
          columns: ['文件', '块', '程序段', '行', '访问', '符号'],
          rows: result.rows.map((row) => [
            row.block,
            row.blockName,
            row.network ?? '',
            row.line,
            row.access === 'write' ? '写' : row.access === 'read' ? '读' : row.access === 'readWrite' ? '读写' : '未知',
            row.symbol,
          ]),
          links: result.rows.map((row) => link(row.block, row.line)),
        },
      });
      if (result.rows.length === 0) {
        blocks.push({ kind: 'paragraph', text: '给定导出范围内未找到该符号的引用（离线分析不覆盖 HMI、外部客户端、间接/动态调用）。' });
      }
      break;
    }
    case 'writeOnly': {
      const result = queryWriteOnly(index);
      blocks.push({
        kind: 'table',
        table: {
          columns: ['符号', '文件', '程序段', '行'],
          rows: result.rows.map((row) => [row.symbol, row.block, row.network ?? '', row.line]),
          links: result.rows.map((row) => link(row.block, row.line)),
        },
      });
      break;
    }
    case 'readOnlyUnwritten': {
      const result = queryReadOnlyUnwritten(index);
      blocks.push({
        kind: 'table',
        table: {
          columns: ['符号', '首次读取文件', '程序段', '行', '读取点'],
          rows: result.rows.map((row) => [row.symbol, row.block, row.network ?? '', row.line, row.readSites]),
          links: result.rows.map((row) => link(row.block, row.line)),
        },
      });
      break;
    }
    case 'unusedDefinitions': {
      const result = queryUnusedDefinitions(index);
      blocks.push({
        kind: 'table',
        table: {
          columns: ['符号', '来源', '文件', '行'],
          rows: result.rows.map((row) => [row.symbol, row.kind === 'db' ? 'DB 成员' : '变量表', row.file, row.line]),
          links: result.rows.map((row) => link(row.file, row.line)),
        },
      });
      blocks.push({ kind: 'paragraph', tone: 'warning', text: `未覆盖范围：${result.notCovered.join('；')}` });
      break;
    }
    case 'trace': {
      const result = traceSymbol(index, target);
      if (result.error) {
        blocks.push({ kind: 'paragraph', tone: 'error', text: result.error });
        break;
      }
      blocks.push({ kind: 'paragraph', text: `从 ${result.target} 出发，按“同程序段内 读 → 写”追踪（最多 3 跳）。每跳给出同程序段写出的符号。` });
      blocks.push({
        kind: 'table',
        table: {
          columns: ['跳', '来源符号', '写出符号', '块', '程序段', '行', '写入类型'],
          rows: result.rows.map((hop) => [
            hop.depth,
            hop.from,
            hop.to,
            `${hop.blockName} (${hop.block})`,
            hop.network ?? '',
            hop.line,
            `${hop.writeKind ?? ''}${hop.kind === 'unknown' ? '（方向未知）' : ''}`,
          ]),
          links: result.rows.map((hop) => link(hop.block, hop.line)),
        },
      });
      if (result.unknownSites > 0) {
        blocks.push({ kind: 'paragraph', tone: 'warning', text: `有 ${result.unknownSites} 个方向未知的访问（可能为读或写），相关跳已标记为 Unknown。` });
      }
      if (result.truncated) {
        blocks.push({ kind: 'paragraph', tone: 'warning', text: '结果达到深度或数量上限，已截断。' });
      }
      break;
    }
    case 'impact': {
      const result = impactSymbol(index, target);
      if (result.error) {
        blocks.push({ kind: 'paragraph', tone: 'error', text: result.error });
        break;
      }
      blocks.push({ kind: 'paragraph', text: `目标类型：${result.targetKind === 'block' ? '块' : '符号'}。列出直接读取者及逐级调用者。` });
      blocks.push({
        kind: 'table',
        table: {
          columns: ['深度', '类型', '块', '程序段', '行', '路径'],
          rows: result.rows.map((row) => [
            row.depth,
            row.kind === 'reader' ? '读取者' : row.kind === 'caller' ? '调用者' : '方向未知',
            `${row.blockName} (${row.block})`,
            row.network ?? '',
            row.line ?? '',
            row.path.join(' → '),
          ]),
          links: result.rows.map((row) => link(row.block, row.line ?? 1)),
        },
      });
      if (result.truncated) {
        blocks.push({ kind: 'paragraph', tone: 'warning', text: '结果达到深度或数量上限，已截断。' });
      }
      break;
    }
    case 'stateMachines': {
      const result = listStateMachines(index, target);
      if (result.error) {
        blocks.push({ kind: 'paragraph', tone: 'error', text: result.error });
        break;
      }
      if (result.rows.length === 0) {
        blocks.push({ kind: 'paragraph', text: '未从 SCL CASE 中提取到状态机。仅支持 SCL 文本或 `.s7dcl`/SimaticML 中的 SCL 网络中的 CASE 语句。' });
        break;
      }
      for (const machine of result.rows) {
        blocks.push({ kind: 'heading', text: `${machine.block} · ${machine.variable}（${machine.file}，第 ${machine.line} 行）` });
        const summary = [
          `状态 ${machine.states.length} 个`,
          machine.start ? `起始（最小标签/首个）: ${machine.start}` : '',
          machine.noExit.length > 0 ? `无出口: ${machine.noExit.join('、')}` : '',
          machine.noEntry.length > 0 ? `无入口: ${machine.noEntry.join('、')}` : '',
          machine.undefinedTargets.length > 0 ? `未定义目标: ${machine.undefinedTargets.join('、')}` : '',
          machine.unresolvedTransitions > 0 ? `未解析转移: ${machine.unresolvedTransitions}` : '',
        ].filter(Boolean);
        blocks.push({ kind: 'paragraph', tone: machine.noExit.length > 0 || machine.undefinedTargets.length > 0 ? 'warning' : 'info', text: summary.join('；') });
        blocks.push({
          kind: 'table',
          table: {
            columns: ['从', '到', '赋值文本', '行'],
            rows: machine.transitions.map((transition) => [transition.from, transition.to, transition.toText, transition.line]),
            links: machine.transitions.map((transition) => link(machine.file, transition.line)),
          },
        });
        blocks.push({ kind: 'mermaid', text: machine.mermaid });
      }
      break;
    }
    default:
      blocks.push({ kind: 'paragraph', tone: 'error', text: `未知分析操作: ${action}` });
  }
  if (index.parseErrors.length > 0) {
    blocks.push({ kind: 'heading', text: '解析失败的文件' });
    blocks.push({ kind: 'list', items: index.parseErrors.map((error) => `${error.file}: ${error.message}`) });
  }
  return { title, subtitle, blocks };
}

export function reportDbLayout(blockName: string, result: DbLayoutResult, absPath?: string, rowsLimit = 2000): Report {
  const blocks: ReportBlock[] = [];
  blocks.push({
    kind: 'paragraph',
    tone: 'info',
    text: `DB ${result.dbName}${result.dbNumber ? ` (DB${result.dbNumber})` : ''} · 布局 ${result.memoryLayout} · 总大小 ${result.sizeBytes} 字节 · UDT: ${result.udtsUsed.join('、') || '无'}`,
  });
  for (const warning of result.warnings) {
    blocks.push({ kind: 'paragraph', tone: 'warning', text: warning });
  }
  blocks.push({
    kind: 'table',
    table: {
      columns: ['符号路径', 'S7 地址', '字节偏移', '位偏移', '大小(bit)', '数据类型', '起始值', '注释'],
      rows: result.rows.slice(0, rowsLimit).map((row) => [
        row.symbolPath,
        row.s7Address,
        row.byteOffset,
        row.bitOffset,
        row.sizeBits,
        row.dataType,
        row.startValue,
        row.comment,
      ]),
      links: absPath ? result.rows.slice(0, rowsLimit).map(() => ({ path: absPath, line: 1 })) : undefined,
    },
  });
  if (result.rows.length > rowsLimit) {
    blocks.push({ kind: 'paragraph', tone: 'warning', text: `仅显示前 ${rowsLimit} 行，共 ${result.rows.length} 行；完整数据请导出 CSV/XLSX。` });
  }
  blocks.push({
    kind: 'paragraph',
    text: '规则：Bool 连续按位打包；8 位类型从字节边界开始；16/32/96 位类型、Struct、UDT、Array 从偶数字节边界开始并在偶数字节边界结束；64 位类型暂不计算。仅适用于标准访问（非优化）全局 DB。',
  });
  void blockName;
  return { title: `DB 偏移表 · ${result.dbName}`, subtitle: '导出地址供 SCADA / MES / 第三方触摸屏通信核对', blocks };
}

export function reportLadText(fileLabel: string, networks: LadNetworkText[]): Report {
  const blocks: ReportBlock[] = [];
  const allFindings = networks.flatMap((network) => network.findings);
  if (allFindings.length > 0) {
    blocks.push({ kind: 'paragraph', tone: 'warning', text: allFindings.join('；') });
  }
  for (const network of networks) {
    blocks.push({ kind: 'heading', text: `程序段 ${network.network}${network.title ? ` · ${network.title}` : ''}` });
    blocks.push({ kind: 'pre', text: network.lines.length > 0 ? network.lines.join('\n') : '（空）' });
  }
  return { title: `LAD 逻辑表达式 · ${fileLabel}`, subtitle: '串联为 AND，并联分支在汇合点合并为 OR；未识别的指令保留为符号调用', blocks };
}

export function reportBlockDiff(diff: BlockDiffResult): Report {
  const blocks: ReportBlock[] = [];
  blocks.push({
    kind: 'paragraph',
    tone: 'info',
    text: `接口差异 ${diff.summary.interfaceChanged} 项；网络差异 ${diff.summary.networksChanged} 个；文本新增 ${diff.summary.linesAdded} 行，删除 ${diff.summary.linesRemoved} 行。`,
  });
  const interfaceRows = diff.interfaceRows.filter((row) => row.status !== 'same');
  if (interfaceRows.length > 0) {
    const label: Record<string, string> = { added: '新增', removed: '删除', changed: '变更', same: '相同' };
    blocks.push({ kind: 'heading', text: '接口差异' });
    blocks.push({
      kind: 'table',
      table: {
        columns: ['成员路径', '变化', '左侧类型/起始值', '右侧类型/起始值', '左侧分区', '右侧分区'],
        rows: interfaceRows.map((row) => [
          row.path,
          label[row.status],
          `${row.leftType ?? ''}${row.leftInitial ? ` := ${row.leftInitial}` : ''}`,
          `${row.rightType ?? ''}${row.rightInitial ? ` := ${row.rightInitial}` : ''}`,
          row.leftSection ?? '',
          row.rightSection ?? '',
        ]),
      },
    });
  } else {
    blocks.push({ kind: 'paragraph', text: '接口无差异。' });
  }
  const changedNetworks = diff.networkRows.filter((row) => row.status !== 'same');
  if (changedNetworks.length > 0) {
    const label: Record<string, string> = { added: '新增', removed: '删除', changed: '变更', same: '相同' };
    blocks.push({ kind: 'heading', text: '程序段差异（逻辑表达式）' });
    blocks.push({
      kind: 'table',
      table: {
        columns: ['程序段', '标题', '变化', '左侧', '右侧'],
        rows: changedNetworks.map((row) => [
          row.index,
          row.title,
          label[row.status],
          row.leftLines.join('\n') || '（无）',
          row.rightLines.join('\n') || '（无）',
        ]),
      },
    });
  }
  if (diff.lineDiff.length > 0) {
    const added = diff.lineDiff.filter((row) => row.kind === 'add');
    const removed = diff.lineDiff.filter((row) => row.kind === 'del');
    if (added.length > 0) {
      blocks.push({ kind: 'heading', text: '新增行（右侧）' });
      blocks.push({ kind: 'pre', text: added.map((row) => `+ ${row.rightLine}: ${row.text}`).join('\n') });
    }
    if (removed.length > 0) {
      blocks.push({ kind: 'heading', text: '删除行（左侧）' });
      blocks.push({ kind: 'pre', text: removed.map((row) => `- ${row.leftLine}: ${row.text}`).join('\n') });
    }
  }
  return {
    title: `块差异 · ${diff.left.name} ↔ ${diff.right.name}`,
    subtitle: `左侧: ${diff.left.id}（${diff.left.language}）  右侧: ${diff.right.id}（${diff.right.language}）`,
    blocks,
  };
}

export function reportIoList(result: IoListResult, files?: string[]): Report {
  const blocks: ReportBlock[] = [];
  if (files && files.length > 0) {
    blocks.push({ kind: 'paragraph', tone: 'info', text: `已导出文件：\n${files.join('\n')}` });
  }
  blocks.push({
    kind: 'paragraph',
    text: `硬件范围 ${result.counts.hardwareRanges}（非 IO ${result.counts.nonIoHardwareRanges}），变量 ${result.counts.tags}（非 IO ${result.counts.notIo}），已对齐 ${result.counts.alignedTags}，冲突 ${result.counts.addressConflicts}，有变量无硬件 ${result.counts.tagsWithoutHardware}，有硬件无变量 ${result.counts.hardwareWithoutTags}。`,
  });
  blocks.push({ kind: 'heading', text: 'IO 点表' });
  blocks.push({
    kind: 'table',
    table: {
      columns: ['站/表', '槽', '位置', '类型', '地址', '字节', '变量表', '变量', '数据类型', '注释', '模块', '订货号', '备注'],
      rows: result.rows.slice(0, 500).map((row) => [
        row.station,
        row.slot,
        row.ownerPath,
        row.ioType,
        row.address,
        row.byteOffset,
        row.tagTable,
        row.tagName,
        row.dataType,
        row.comment,
        row.moduleType,
        row.orderNumber,
        row.note,
      ]),
    },
  });
  if (result.rows.length > 500) {
    blocks.push({ kind: 'paragraph', tone: 'warning', text: `仅显示前 500 行，共 ${result.rows.length} 行；完整数据见导出的 XLSX/CSV。` });
  }
  if (result.conflicts.length > 0) {
    blocks.push({ kind: 'heading', text: `地址冲突（${result.conflicts.length}）` });
    blocks.push({
      kind: 'table',
      table: {
        columns: ['类型', '左', '右', '起始位', '长度(bit)', '说明'],
        rows: result.conflicts.map((conflict) => [conflict.kind, conflict.left, conflict.right, conflict.startBit, conflict.lengthBits, conflict.description]),
      },
    });
  }
  if (result.tagsWithoutHardware.length > 0) {
    blocks.push({ kind: 'heading', text: `有变量无硬件（${result.tagsWithoutHardware.length}）` });
    blocks.push({
      kind: 'table',
      table: {
        columns: ['变量表', '变量', '地址', '数据类型'],
        rows: result.tagsWithoutHardware.map((tag) => [tag.table, tag.name, tag.address, tag.dataType]),
      },
    });
  }
  if (result.hardwareWithoutTags.length > 0) {
    blocks.push({ kind: 'heading', text: `有硬件无变量（${result.hardwareWithoutTags.length}）` });
    blocks.push({
      kind: 'table',
      table: {
        columns: ['站', '槽', '位置', '类型', '起始字节', '字节数', '模块', '订货号'],
        rows: result.hardwareWithoutTags.map((gap) => [gap.station, gap.slot, gap.ownerPath, gap.ioType, gap.startByte, gap.lengthBytes, gap.moduleType, gap.orderNumber]),
      },
    });
  }
  if (result.notRead.length > 0) {
    blocks.push({ kind: 'heading', text: '未读到' });
    blocks.push({ kind: 'list', items: result.notRead.map((item) => `${item.name} ${item.address}: ${item.reason}`) });
  }
  return { title: 'IO 对账表', subtitle: '对齐机架槽位、模块地址范围与 PLC 变量表（只读）', blocks };
}

export function reportAudit(records: AuditRecord[], verification: AuditVerification): Report {
  const blocks: ReportBlock[] = [];
  blocks.push({
    kind: 'paragraph',
    tone: verification.ok ? 'info' : 'error',
    text: verification.ok
      ? `审计链校验通过：共 ${verification.count} 条记录，链尾哈希 ${verification.lastHash}。`
      : `审计链校验失败：${verification.errors.length} 处异常（共 ${verification.count} 条可解析记录）。哈希链只能验证留存记录间的连续性，不能证明日志未被整体删除。`,
  });
  if (!verification.ok) {
    blocks.push({ kind: 'list', items: verification.errors.map((error) => `第 ${error.line} 行：${error.message}`) });
  }
  const recent = [...records].reverse().slice(0, 100);
  blocks.push({ kind: 'heading', text: '最近记录' });
  blocks.push({
    kind: 'table',
    table: {
      columns: ['#', '时间', '工具', '动作', '决定/结果', 'planHash', 'requestId'],
      rows: recent.map((record) => [
        record.index,
        record.timestamp,
        record.tool,
        record.action,
        record.decision ?? record.outcome ?? '',
        record.planHash ? record.planHash.slice(0, 16) + '…' : '',
        record.requestId,
      ]),
    },
  });
  return { title: '审计日志', subtitle: verification.file, blocks };
}

export function resolveAnalysisTarget(index: WorkspaceIndex, target: string): IndexedBlock | undefined {
  return resolveBlock(index, target).block;
}
