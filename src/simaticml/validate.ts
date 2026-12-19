import { parseBlockXml } from './block';
import { Diagnostic } from './model';
import { XmlParseError } from './xml';

export function validateBlockXml(xml: string): Diagnostic[] {
  try {
    const parsed = parseBlockXml(xml);
    if (parsed.kind === 'lad') {
      return [...parsed.diagnostics, ...parsed.networks.flatMap((network) => network.diagnostics)];
    }
    if (parsed.kind === 'db') {
      return parsed.diagnostics;
    }
    return [];
  } catch (error) {
    if (error instanceof XmlParseError) {
      return [{ severity: 'error', line: error.line, column: error.column, message: error.message }];
    }
    return [
      {
        severity: 'error',
        line: 1,
        column: 1,
        message: error instanceof Error ? error.message : String(error),
      },
    ];
  }
}

export function formatDiagnostic(diagnostic: Diagnostic): string {
  return `第 ${diagnostic.line} 行，第 ${diagnostic.column} 列：${diagnostic.message}`;
}
