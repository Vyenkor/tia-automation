import { escapeXml } from './svg';

const SCL_KEYWORDS = new Set([
  'IF', 'THEN', 'ELSE', 'ELSIF', 'END_IF', 'CASE', 'OF', 'END_CASE', 'FOR', 'TO', 'BY', 'DO', 'END_FOR',
  'WHILE', 'END_WHILE', 'REPEAT', 'UNTIL', 'END_REPEAT', 'RETURN', 'EXIT', 'CONTINUE', 'GOTO',
  'AND', 'OR', 'XOR', 'NOT', 'MOD', 'TRUE', 'FALSE', 'NULL', 'CONST', 'END_CONST', 'LABEL', 'END_LABEL',
  'REGION', 'END_REGION',
]);

const SCL_BLOCK_KEYWORDS = new Set([
  'FUNCTION', 'END_FUNCTION', 'FUNCTION_BLOCK', 'END_FUNCTION_BLOCK', 'DATA_BLOCK', 'END_DATA_BLOCK',
  'ORGANIZATION_BLOCK', 'END_ORGANIZATION_BLOCK', 'VAR', 'VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT',
  'VAR_TEMP', 'VAR_STAT', 'VAR_CONSTANT', 'VAR_GLOBAL', 'END_VAR', 'TYPE', 'END_TYPE', 'STRUCT', 'END_STRUCT',
  'VERSION', 'TITLE', 'NAME', 'AUTHOR', 'FAMILY', 'NON_RETAIN', 'RETAIN', 'CONSTANT',
]);

const SCL_TYPES = new Set([
  'BOOL', 'BYTE', 'WORD', 'DWORD', 'LWORD', 'SINT', 'USINT', 'INT', 'UINT', 'DINT', 'UDINT', 'LINT', 'ULINT',
  'REAL', 'LREAL', 'STRING', 'WSTRING', 'CHAR', 'WCHAR', 'TIME', 'LTIME', 'DATE', 'TIME_OF_DAY', 'TOD',
  'DATE_AND_TIME', 'DT', 'DTL', 'S5TIME', 'S5TIME', 'POINTER', 'ANY', 'VARIANT', 'VOID', 'ARRAY',
]);

export function highlightScl(source: string): string {
  let html = '';
  let i = 0;
  const length = source.length;

  const pushText = (text: string, cls?: string) => {
    const escaped = escapeXml(text);
    html += cls ? `<span class="${cls}">${escaped}</span>` : escaped;
  };

  while (i < length) {
    const ch = source[i];

    if (ch === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      const stop = end < 0 ? length : end;
      pushText(source.slice(i, stop), 'tok-comment');
      i = stop;
      continue;
    }

    if (ch === '(' && source[i + 1] === '*' && source[i + 2] !== '/') {
      const end = source.indexOf('*)', i + 2);
      const stop = end < 0 ? length : end + 2;
      pushText(source.slice(i, stop), 'tok-comment');
      i = stop;
      continue;
    }

    if (ch === '(' && source.slice(i, i + 3) === '(/*') {
      const end = source.indexOf('*/)', i + 3);
      const stop = end < 0 ? length : end + 3;
      pushText(source.slice(i, stop), 'tok-comment');
      i = stop;
      continue;
    }

    if (ch === "'") {
      let j = i + 1;
      while (j < length) {
        if (source[j] === '$' && j + 1 < length) {
          j += 2;
          continue;
        }
        if (source[j] === "'") {
          if (source[j + 1] === "'") {
            j += 2;
            continue;
          }
          j++;
          break;
        }
        j++;
      }
      pushText(source.slice(i, j), 'tok-string');
      i = j;
      continue;
    }

    if (ch === '"') {
      const end = source.indexOf('"', i + 1);
      const stop = end < 0 ? length : end + 1;
      pushText(source.slice(i, stop), 'tok-string');
      i = stop;
      continue;
    }

    if (ch === '{') {
      const end = source.indexOf('}', i + 1);
      const stop = end < 0 ? length : end + 1;
      pushText(source.slice(i, stop), 'tok-attr');
      i = stop;
      continue;
    }

    if (ch === '#') {
      let j = i + 1;
      while (j < length && /[A-Za-z0-9_.]/.test(source[j])) {
        j++;
      }
      pushText(source.slice(i, j), 'tok-var');
      i = j;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < length && /[A-Za-z0-9_#.]/.test(source[j])) {
        j++;
      }
      pushText(source.slice(i, j), 'tok-number');
      i = j;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < length && /[A-Za-z0-9_]/.test(source[j])) {
        j++;
      }
      const word = source.slice(i, j);
      const upper = word.toUpperCase();
      if (SCL_BLOCK_KEYWORDS.has(upper)) {
        pushText(word, 'tok-keyword');
      } else if (SCL_KEYWORDS.has(upper)) {
        pushText(word, 'tok-keyword');
      } else if (SCL_TYPES.has(upper)) {
        pushText(word, 'tok-type');
      } else {
        pushText(word);
      }
      i = j;
      continue;
    }

    if (/[=<>:+\-*/&|^~]/.test(ch)) {
      let j = i + 1;
      while (j < length && /[=<>:+\-*/&|^~]/.test(source[j])) {
        j++;
      }
      pushText(source.slice(i, j), 'tok-operator');
      i = j;
      continue;
    }

    pushText(ch);
    i++;
  }

  return html;
}
