export interface SourceLine {
  line: number;
  column: number;
}

export interface Diagnostic extends SourceLine {
  severity: 'error' | 'warning';
  message: string;
}

export interface BlockMeta {
  blockType: string;
  name: string;
  number?: string;
  language: string;
  title?: string;
  comment?: string;
}

export interface LadAccess extends SourceLine {
  uid: string;
  scope: string;
  text: string;
}

export interface LadCallParameter {
  name: string;
  section: string;
  type?: string;
}

export interface LadCallInfo {
  name: string;
  blockType: string;
  instance?: string;
  parameters: LadCallParameter[];
}

export interface LadPart extends SourceLine {
  uid: string;
  kind: 'contact' | 'coil' | 'box' | 'call';
  rawName: string;
  name: string;
  negated: boolean;
  instance?: string;
  callInfo?: LadCallInfo;
  templateValues: Record<string, string>;
  comment?: string;
}

export interface LadPinRef extends SourceLine {
  partUid: string;
  pin: string;
}

export interface LadWire extends SourceLine {
  uid: string;
  powerrail: boolean;
  openConUids: string[];
  identConUids: string[];
  nameCons: LadPinRef[];
}

export interface LadNetwork extends SourceLine {
  index: number;
  title: string;
  comment: string;
  empty: boolean;
  /** Non-LAD network body (SCL/STL/FBD source in SD documents) shown as text. */
  code?: string;
  /** Programming language of this network (e.g. LAD, FBD, SCL, STL). */
  language?: string;
  accesses: LadAccess[];
  parts: LadPart[];
  wires: LadWire[];
  /** partUid -> pin -> operand texts bound via IdentCon wires */
  operands: Record<string, Record<string, string[]>>;
  diagnostics: Diagnostic[];
}

export interface DbMember extends SourceLine {
  name: string;
  datatype: string;
  startValue?: string;
  remanence?: string;
  accessibility?: string;
  comment?: string;
  children: DbSection[];
}

export interface DbSection {
  name: string;
  members: DbMember[];
}

export interface LadBlock {
  kind: 'lad';
  meta: BlockMeta;
  networks: LadNetwork[];
  diagnostics: Diagnostic[];
}

export interface DbBlock {
  kind: 'db';
  meta: BlockMeta;
  sections: DbSection[];
  diagnostics: Diagnostic[];
}

export interface UnsupportedBlock {
  kind: 'unsupported';
  meta: BlockMeta;
  reason: string;
  diagnostics: Diagnostic[];
}

export type ParsedBlock = LadBlock | DbBlock | UnsupportedBlock;
