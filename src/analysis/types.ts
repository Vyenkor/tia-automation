export type AccessKind = 'read' | 'write' | 'readWrite' | 'unknown';

/** One access to a global (or, in local-only contexts, local) symbol. */
export interface SymbolSite {
  blockId: string;
  blockName: string;
  components: string[];
  /** Display form, e.g. `"Motor".Run` */
  name: string;
  access: AccessKind;
  writeKind?: string;
  /** 1-based TIA network number; undefined for text sources without networks. */
  network?: number;
  networkIndex?: number;
  /** 1-based source line. */
  line: number;
  language: string;
  local: boolean;
}

export interface CallSite {
  blockId: string;
  blockName: string;
  callee: string;
  instance?: string;
  network?: number;
  networkIndex?: number;
  line: number;
}

export interface StateTransition {
  from: string;
  to: string;
  toText: string;
  line: number;
}

export interface StateMachine {
  block: string;
  file: string;
  variable: string;
  start: string | null;
  states: string[];
  transitions: StateTransition[];
  noExit: string[];
  noEntry: string[];
  undefinedTargets: string[];
  unresolvedTransitions: number;
  line: number;
  truncated: boolean;
  mermaid: string;
}

export interface InterfaceMember {
  name: string;
  dataType: string;
  section: string;
  line: number;
  initialValue?: string;
  comment?: string;
  children?: InterfaceMember[];
}

export interface IndexedBlock {
  /** Relative file identifier (forward slashes), e.g. `Group/DemoFC.xml` */
  id: string;
  absPath: string;
  name: string;
  kind: string;
  language: string;
  blockType: string;
  number?: string;
  /** For instance DBs: name of the FB type (SimaticML InstanceOfName). */
  instanceOf?: string;
  /** OB class from SimaticML SecondaryType (ProgramCycle, CyclicInterrupt, Startup, ...). */
  secondaryType?: string;
  /** LAD/FBD assign coils: operand written by a coil element. */
  coils: Array<{ key: string; name: string; network?: number; line: number; rawName: string }>;
  /** Timer/counter/edge instruction instances referenced by this block. */
  instanceUses: Array<{ instruction: string; instance: string; local: boolean; network?: number; line: number }>;
  groupPath: string[];
  members: InterfaceMember[];
  calls: Array<{ callee: string; instance?: string; network?: number; networkIndex?: number; line: number }>;
  sites: SymbolSite[];
  stateMachines: StateMachine[];
  /** Text sources (`scl` / `s7dcl` SCL networks) for state machine extraction. */
  parseErrors: string[];
}

export interface OutputTable {
  columns: string[];
  rows: Array<Array<string | number | null>>;
}

export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function quoteComponent(name: string): string {
  return IDENTIFIER.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

export function formatSymbol(components: string[]): string {
  return components.map(quoteComponent).join('.');
}

export function normalizeComponent(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Parses a user supplied symbol path such as `"DB".Member`, `Motor`, `DB.Member`
 * into its components. Quotes are optional.
 */
export function parseSymbolPath(text: string): string[] {
  const components: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (ch === '.' && !quoted) {
      if (current.trim().length > 0) {
        components.push(current.trim());
      }
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) {
    components.push(current.trim());
  }
  return components;
}
