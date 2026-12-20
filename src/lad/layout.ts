import { LadNetwork, LadPart, LadWire } from '../simaticml/model';

export interface Point {
  x: number;
  y: number;
}

export type PinMark = 'open' | 'unresolved';

export interface LayoutPin {
  name: string;
  label: string;
  role: 'flow' | 'operand';
  dir: 'in' | 'out' | 'left' | 'right';
  operand?: string;
  connected: boolean;
  open: boolean;
  mark?: PinMark;
  point: Point;
}

export type PartSymbol =
  | 'contact-no'
  | 'contact-nc'
  | 'contact-positive'
  | 'contact-negative'
  | 'coil'
  | 'coil-negated'
  | 'coil-set'
  | 'coil-reset'
  | 'coil-positive'
  | 'coil-negative'
  | 'compare'
  | 'not'
  | 'box';

export interface BoxRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  header: number;
}

export interface LayoutPart {
  part: LadPart;
  uid: string;
  x: number;
  y: number;
  width: number;
  height: number;
  row: number;
  col: number;
  kind: LadPart['kind'];
  symbol: PartSymbol;
  label: string;
  operand?: string;
  lowerOperand?: string;
  comment?: string;
  instance?: string;
  title?: string;
  preset?: string;
  box: BoxRect;
  boxLeft: number;
  boxRight: number;
  boxHeight: number;
  points: { in?: Point; out?: Point };
  pins: LayoutPin[];
  nets: string[];
  unknown?: boolean;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  net?: string;
}

export interface NetworkLayout {
  width: number;
  height: number;
  railX: number;
  railTop: number;
  railBottom: number;
  rightRailX: number;
  parts: LayoutPart[];
  segments: Segment[];
  dataSegments: Segment[];
  openEnds: Segment[];
  junctions: Point[];
  openPins: Point[];
  openMarkCount: number;
  unresolvedMarkCount: number;
  unknownParts: string[];
}

const RAIL_X = 24;
const COL_START = 52;
const MIN_WIDTH = 640;
const RIGHT_RAIL_MARGIN = 12;
const LANE_STEP = 10;
const SYMBOL_HALF = 30;
const COMPARE_HALF = 42;
const NOT_HALF = 36;
const OPEN_STUB = 18;

const BOX_INSTRUCTIONS = new Set([
  'MOVE', 'ADD', 'SUB', 'MUL', 'DIV', 'MOD', 'INC', 'DEC', 'NEG', 'ABS', 'CALCULATE', 'CONVERT', 'CONV',
  'AND', 'XOR', 'INVERT', 'SHL', 'SHR', 'ROL', 'ROR', 'MIN', 'MAX', 'LIMIT', 'SEL', 'MUX', 'DEMUX',
  'SQR', 'SQRT', 'EXP', 'LN', 'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN', 'TRUNC', 'ROUND', 'CEIL', 'FLOOR',
  'FILLBLOCKI', 'MOVEBLOCKI', 'CHARS_TO_STRG', 'RCV_PTP',
  'SCALE_X', 'NORM_X', 'TON', 'TOF', 'TP', 'TONR', 'CTU', 'CTD', 'CTUD', 'PBOX', 'NBOX',
]);

const COMPARE_NAMES = new Map([
  ['EQ', '=='],
  ['NE', '<>'],
  ['GT', '>'],
  ['GE', '>='],
  ['LT', '<'],
  ['LE', '<='],
]);

const TIMER_NAMES = new Set(['TON', 'TOF', 'TP', 'TONR']);
const COUNTER_NAMES = new Set(['CTU', 'CTD', 'CTUD']);

const pinKey = (partUid: string, pin: string) => `${partUid}:${pin.toLowerCase()}`;

export function textWidth(text: string, fontSize = 12): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x2e80) {
      width += fontSize;
    } else if (/[WM@#%&]/.test(ch)) {
      width += fontSize * 0.85;
    } else if (/[il1.,:;'|!]/.test(ch)) {
      width += fontSize * 0.35;
    } else {
      width += fontSize * 0.62;
    }
  }
  return width;
}

/** Wraps text into lines of at most `width` characters, preferring breaks around names. */
export function wrapText(text: string, width: number): string[] {
  const result: string[] = [];
  for (const source of text.replace(/\r/g, '').split('\n')) {
    const chars = Array.from(source);
    if (chars.length === 0) {
      result.push('');
      continue;
    }
    let line = '';
    let breakAt = -1;
    let quoted = false;
    for (const next of chars) {
      if (line.length > 0 && (next === '%' || (next === '"' && !quoted) || line.endsWith('.') || line.endsWith('_'))) {
        breakAt = line.length;
      }
      if (line.length === width) {
        const end = breakAt > 0 ? breakAt : width;
        result.push(line.slice(0, end));
        line = line.slice(end);
        breakAt = -1;
      }
      if (next === '"') {
        quoted = !quoted;
      }
      line += next;
    }
    if (line.length > 0) {
      result.push(line);
    }
  }
  return result.length > 0 ? result : [''];
}

interface PinState {
  name: string;
  label: string;
  output: boolean;
  flow: boolean;
  section: string;
  type: string;
  operand?: string;
  connected: boolean;
  open: boolean;
  assigned: boolean;
  mark?: PinMark;
  point: Point;
}

interface NodeInfo {
  part: LadPart;
  uid: string;
  drawKind: 'contact' | 'coil' | 'box' | 'call';
  symbol: PartSymbol;
  boxLike: boolean;
  unknown: boolean;
  pins: Map<string, PinState>;
  order: string[];
  leftPins: PinState[];
  rightPins: PinState[];
  operandText?: string;
  lowerOperand?: string;
  commentText: string;
  title: string;
  preset: string;
  instance?: string;
  x: number;
  y: number;
  row: number;
  col: number;
  width: number;
  height: number;
  cellWidth: number;
  leftExtent: number;
  rightExtent: number;
  above: number;
  below: number;
  half: number;
  pinRowOffset: number[];
  rowSpan: number;
  rowsAbove: number;
  rowsBelow: number;
  header: number;
  boxLeft: number;
  boxRight: number;
  boxTop: number;
  boxBottom: number;
  boxWidth: number;
  boxHeight: number;
  nets: string[];
  exposed: LayoutPin[];
  index: number;
}

interface Endpoint {
  type: 'powerrail' | 'ident' | 'name' | 'open';
  partUid?: string;
  pin?: string;
  uid?: string;
}

interface ContractedWire {
  uid: string;
  endpoints: Endpoint[];
}

interface NetEndpoint {
  node: NodeInfo;
  pin: PinState;
  output: boolean;
}

interface NetInfo {
  id: string;
  wireUid: string;
  rail: boolean;
  open: boolean;
  isFlow: boolean;
  endpoints: NetEndpoint[];
  gap?: number;
  lane?: number;
  minY: number;
  maxY: number;
}

export function layoutNetwork(network: LadNetwork): NetworkLayout {
  const partByUid = new Map<string, LadPart>();
  for (const part of network.parts) {
    partByUid.set(part.uid, part);
  }

  // 1. Pure routing parts (OR merge boxes, connector wires) are contracted into wires,
  //    matching TIA Portal's view where parallel branches meet directly.
  const routingIds = new Set(
    network.parts.filter((part) => isRoutingPart(part, network.wires)).map((part) => part.uid)
  );
  const joinedWires = contractRoutingWires(network.wires, routingIds);

  // 2. Build nodes and their pins.
  const nodes: NodeInfo[] = [];
  const nodeByUid = new Map<string, NodeInfo>();
  const unknownParts = new Set<string>();
  network.parts.forEach((part, index) => {
    if (routingIds.has(part.uid)) {
      return;
    }
    const node = createNode(part, index, network, unknownParts);
    nodes.push(node);
    nodeByUid.set(part.uid, node);
  });

  // Complete pins from wires that reference pins not listed by defaults/parameters.
  for (const wire of joinedWires) {
    for (const endpoint of wire.endpoints) {
      if (endpoint.type !== 'name' || !endpoint.partUid || endpoint.pin === undefined) {
        continue;
      }
      const node = nodeByUid.get(endpoint.partUid);
      if (!node) {
        continue;
      }
      ensurePin(node, endpoint.pin);
    }
  }

  // Operand bindings and connection flags.
  for (const node of nodes) {
    const operands = network.operands[node.uid] ?? {};
    for (const pinName of Object.keys(operands)) {
      ensurePin(node, pinName);
    }
    for (const pin of node.pins.values()) {
      const value = findOperand(operands, pin.name);
      if (value) {
        pin.operand = value;
      }
    }
  }
  for (const wire of joinedWires) {
    const ident = wire.endpoints.some((endpoint) => endpoint.type === 'ident');
    const open = wire.endpoints.some((endpoint) => endpoint.type === 'open');
    const rail = wire.endpoints.some((endpoint) => endpoint.type === 'powerrail');
    const nameEnds = wire.endpoints.filter(
      (endpoint): endpoint is Required<Pick<Endpoint, 'partUid' | 'pin'>> & Endpoint =>
        endpoint.type === 'name' && endpoint.partUid !== undefined && endpoint.pin !== undefined
    );
    for (const endpoint of nameEnds) {
      const node = nodeByUid.get(endpoint.partUid);
      const pin = node?.pins.get(endpoint.pin.toLowerCase());
      if (!node || !pin) {
        continue;
      }
      if (ident) {
        pin.assigned = true;
      }
      if (open) {
        pin.open = true;
      }
      if (rail) {
        pin.connected = true;
      }
      if (!ident) {
        for (const other of nameEnds) {
          if (other.partUid !== endpoint.partUid || other.pin.toLowerCase() !== endpoint.pin.toLowerCase()) {
            pin.connected = true;
          }
        }
      }
    }
  }

  // Fold the hidden `pre` power-flow pin into the block's entry pin.
  const preAlias = new Map<string, string>(); // `${uid}:pre` -> entry pin lower name
  for (const node of nodes) {
    if (!node.boxLike) {
      continue;
    }
    const pre = node.pins.get('pre');
    if (!pre) {
      continue;
    }
    const entry = findEntryPin(node);
    if (entry) {
      entry.connected = entry.connected || pre.connected;
      entry.open = entry.open || pre.open;
      entry.assigned = entry.assigned || pre.assigned;
      if (!entry.operand && pre.operand) {
        entry.operand = pre.operand;
      }
      preAlias.set(node.uid, entry.name.toLowerCase());
      node.pins.delete('pre');
      node.order = node.order.filter((key) => key !== 'pre');
    }
  }
  const resolvePinKey = (node: NodeInfo, pinName: string): string => {
    const lower = pinName.toLowerCase();
    if (lower === 'pre' && preAlias.has(node.uid)) {
      return preAlias.get(node.uid)!;
    }
    return lower;
  };

  // Operand text specialisation for symbols.
  for (const node of nodes) {
    const operands = network.operands[node.uid] ?? {};
    if (node.drawKind === 'contact' || node.drawKind === 'coil') {
      node.operandText = findOperand(operands, 'operand');
      const operandPin = node.pins.get('operand');
      if (operandPin) {
        operandPin.operand = node.operandText;
      }
      if (node.symbol === 'contact-positive' || node.symbol === 'contact-negative') {
        node.lowerOperand = findOperand(operands, 'bit');
      }
    } else if (node.symbol === 'compare') {
      node.operandText = findOperand(operands, 'in1');
      node.lowerOperand = findOperand(operands, 'in2');
      const in1 = node.pins.get('in1');
      const in2 = node.pins.get('in2');
      if (in1) in1.operand = node.operandText;
      if (in2) in2.operand = node.lowerOperand;
    }
  }

  // 3. Graph edges and nets from contracted wires.
  const successors = new Map<string, string[]>();
  const ensureSuccessor = (id: string) => {
    if (!successors.has(id)) {
      successors.set(id, []);
    }
    return successors.get(id)!;
  };
  for (const node of nodes) {
    ensureSuccessor(node.uid);
  }
  const addEdge = (from: string, to: string) => {
    if (from === to) {
      return;
    }
    const list = ensureSuccessor(from);
    if (!list.includes(to)) {
      list.push(to);
    }
  };

  const nets: NetInfo[] = [];
  let netSeq = 0;
  for (const wire of joinedWires) {
    const ident = wire.endpoints.some((endpoint) => endpoint.type === 'ident');
    if (ident) {
      continue;
    }
    const rail = wire.endpoints.some((endpoint) => endpoint.type === 'powerrail');
    if (rail) {
      ensureSuccessor('Powerrail');
    }
    const open = wire.endpoints.some((endpoint) => endpoint.type === 'open');
    const endpoints: NetEndpoint[] = [];
    for (const endpoint of wire.endpoints) {
      if (endpoint.type !== 'name' || !endpoint.partUid || endpoint.pin === undefined) {
        continue;
      }
      const node = nodeByUid.get(endpoint.partUid);
      if (!node) {
        continue;
      }
      const pin = node.pins.get(resolvePinKey(node, endpoint.pin));
      if (!pin) {
        continue;
      }
      endpoints.push({ node, pin, output: pin.output });
    }
    if (endpoints.length === 0 && !rail) {
      continue;
    }
    if (rail) {
      for (const endpoint of endpoints) {
        if (!endpoint.output) {
          addEdge('Powerrail', endpoint.node.uid);
        }
      }
    }
    const outputs = endpoints.filter((endpoint) => endpoint.output);
    const inputs = endpoints.filter((endpoint) => !endpoint.output);
    for (const source of outputs) {
      for (const target of inputs) {
        if (source.node.uid !== target.node.uid) {
          addEdge(source.node.uid, target.node.uid);
        }
      }
    }
    if (endpoints.length < 2 && !rail && !open) {
      continue;
    }
    if (endpoints.length === 0) {
      continue;
    }
    const id = `n${netSeq++}`;
    const isFlow = rail || endpoints.some((endpoint) => endpoint.pin.flow);
    const net: NetInfo = { id, wireUid: wire.uid, rail, open, isFlow, endpoints, minY: 0, maxY: 0 };
    nets.push(net);
  }

  // 4. Layered grid: column = longest path from the rail, row = primary-branch-first DFS.
  const columnByUid = assignColumns(successors);
  const rowByUid = assignRows(successors, nodes);
  let maxCol = 1;
  let maxRow = 0;
  for (const node of nodes) {
    node.col = Math.max(1, columnByUid.get(node.uid) ?? 1);
    node.row = rowByUid.get(node.uid) ?? 0;
    maxCol = Math.max(maxCol, node.col);
    maxRow = Math.max(maxRow, node.row);
  }
  // A merge/feedback can place two instructions in one cell; the later one takes its own row.
  const usedCells = new Set<string>();
  let nextRow = maxRow + 1;
  for (const node of nodes) {
    let key = `${node.col}:${node.row}`;
    while (usedCells.has(key)) {
      node.row = nextRow++;
      key = `${node.col}:${node.row}`;
    }
    usedCells.add(key);
    maxRow = Math.max(maxRow, node.row);
  }

  // 5. Measure each node (widths/heights from text and pins).
  for (const node of nodes) {
    measureNode(node);
  }

  // Row bands: all parts on one row share the same baseline (symbol centre / first pin row).
  const rowMaxAbove = new Array<number>(maxRow + 1).fill(0);
  const rowMaxBelow = new Array<number>(maxRow + 1).fill(0);
  for (const node of nodes) {
    rowMaxAbove[node.row] = Math.max(rowMaxAbove[node.row], node.above);
    rowMaxBelow[node.row] = Math.max(rowMaxBelow[node.row], node.below);
  }
  const rowBaseline = new Array<number>(maxRow + 1).fill(0);
  let cursorY = 14;
  for (let row = 0; row <= maxRow; row++) {
    rowBaseline[row] = cursorY + rowMaxAbove[row];
    cursorY += rowMaxAbove[row] + rowMaxBelow[row] + 16;
  }

  // Column x positions, then shifted if a gap needs more lanes for wires.
  const colWidth = new Array<number>(maxCol + 1).fill(0);
  for (const node of nodes) {
    colWidth[node.col] = Math.max(colWidth[node.col], node.cellWidth);
  }
  const colX = new Array<number>(maxCol + 1).fill(COL_START);
  let cursorX = COL_START;
  for (let col = 1; col <= maxCol; col++) {
    colX[col] = cursorX + colWidth[col] / 2;
    cursorX += colWidth[col];
  }
  for (const node of nodes) {
    node.y = rowBaseline[node.row];
    node.x = colX[node.col];
  }
  for (const node of nodes) {
    placeNodeGeometry(node);
  }

  // 6. Allocate vertical wire lanes in the gaps between columns.
  const laneXs = new Map<number, number[]>();
  const gapDelta = new Map<number, number>();
  for (const net of nets) {
    net.minY = Math.min(...net.endpoints.map((endpoint) => endpoint.pin.point.y));
    net.maxY = Math.max(...net.endpoints.map((endpoint) => endpoint.pin.point.y));
  }
  const laneRequests = new Map<number, NetInfo[]>();
  for (const net of nets) {
    if (net.rail || net.endpoints.length < 2 || net.maxY - net.minY < 0.5) {
      continue;
    }
    if (net.open && net.endpoints.length === 1) {
      continue;
    }
    const outputs = net.endpoints.filter((endpoint) => endpoint.output);
    const inputs = net.endpoints.filter((endpoint) => !endpoint.output);
    let gap: number;
    if (outputs.length > 0 && inputs.length > 0) {
      const maxSourceCol = Math.max(...outputs.map((endpoint) => endpoint.node.col));
      const minTargetCol = Math.min(...inputs.map((endpoint) => endpoint.node.col));
      gap = maxSourceCol < minTargetCol ? maxSourceCol : maxSourceCol;
    } else if (outputs.length > 0) {
      gap = Math.max(...outputs.map((endpoint) => endpoint.node.col));
    } else {
      gap = Math.max(1, Math.min(...inputs.map((endpoint) => endpoint.node.col)) - 1);
    }
    net.gap = gap;
    const list = laneRequests.get(gap) ?? [];
    list.push(net);
    laneRequests.set(gap, list);
  }
  const gapLeftOf = (gap: number): number => {
    const members = nodes.filter((node) => node.col === gap);
    return members.length > 0 ? Math.max(...members.map((node) => node.x + node.rightExtent)) + 8 : COL_START;
  };
  const gapRightOf = (gap: number, fallbackLeft: number): number => {
    const members = nodes.filter((node) => node.col === gap + 1);
    return members.length > 0 ? Math.min(...members.map((node) => node.x - node.leftExtent)) - 8 : fallbackLeft + 60;
  };
  for (const gap of [...laneRequests.keys()].sort((a, b) => a - b)) {
    const list = laneRequests.get(gap)!;
    list.sort((a, b) => a.minY - b.minY || a.maxY - b.maxY);
    const laneLastY: number[] = [];
    for (const net of list) {
      let lane = laneLastY.findIndex((lastY) => lastY < net.minY - 4);
      if (lane < 0) {
        lane = laneLastY.length;
        laneLastY.push(net.maxY);
      } else {
        laneLastY[lane] = net.maxY;
      }
      net.lane = lane;
    }
    const laneCount = laneLastY.length;
    const required = Math.max(0, (laneCount - 1) * LANE_STEP) + 14;
    const natural = gapRightOf(gap, gapLeftOf(gap)) - gapLeftOf(gap);
    if (natural < required) {
      gapDelta.set(gap, required - natural);
    }
  }
  if (gapDelta.size > 0) {
    const shiftByCol = new Array<number>(maxCol + 1).fill(0);
    let cumulative = 0;
    for (let col = 1; col <= maxCol; col++) {
      if (col > 1 && gapDelta.has(col - 1)) {
        cumulative += gapDelta.get(col - 1)!;
      }
      shiftByCol[col] = cumulative;
    }
    for (const node of nodes) {
      node.x += shiftByCol[node.col];
    }
    for (const node of nodes) {
      placeNodeGeometry(node);
    }
  }
  for (const gap of [...laneRequests.keys()].sort((a, b) => a - b)) {
    const list = laneRequests.get(gap)!;
    const laneCount = Math.max(...list.map((net) => (net.lane ?? 0) + 1));
    const left = gapLeftOf(gap);
    const right = Math.max(left + 20, gapRightOf(gap, left));
    const span = (laneCount - 1) * LANE_STEP;
    const start = left + (right - left - span) / 2;
    const xs: number[] = [];
    for (let i = 0; i < laneCount; i++) {
      xs.push(start + i * LANE_STEP);
    }
    laneXs.set(gap, xs);
  }

  // 7. Canvas size and right rail.
  let maxRight = RAIL_X + 80;
  for (const node of nodes) {
    maxRight = Math.max(maxRight, node.x + node.rightExtent);
  }
  const width = Math.max(MIN_WIDTH, Math.ceil(maxRight + 32));
  const rightRailX = width - RIGHT_RAIL_MARGIN;
  const height = Math.max(120, Math.ceil(cursorY + 14));
  const railTop = 14;
  const railBottom = height - 14;

  // 8. Draw wires, marks and terminal continuations.
  const segments: Segment[] = [];
  const dataSegments: Segment[] = [];
  const openEnds: Segment[] = [];
  const junctions: Point[] = [];
  const openPins: Point[] = [];
  const usedPinKeys = new Set<string>();
  for (const net of nets) {
    for (const endpoint of net.endpoints) {
      usedPinKeys.add(pinKey(endpoint.node.uid, endpoint.pin.name));
    }
  }
  const addPartNet = (node: NodeInfo, netId: string) => {
    if (!node.nets.includes(netId)) {
      node.nets.push(netId);
    }
  };

  for (const net of nets) {
    const target = net.isFlow ? segments : dataSegments;
    const endpoints = net.endpoints;
    if (endpoints.length === 0) {
      continue;
    }
    if (net.open && endpoints.length === 1 && endpoints[0].pin.flow) {
      const endpoint = endpoints[0];
      const direction = endpoint.output ? 1 : -1;
      const stub: Segment = {
        x1: endpoint.pin.point.x,
        y1: endpoint.pin.point.y,
        x2: endpoint.pin.point.x + direction * OPEN_STUB,
        y2: endpoint.pin.point.y,
        net: net.id,
      };
      openEnds.push(stub);
      openPins.push({ x: stub.x2, y: stub.y2 });
      addPartNet(endpoint.node, net.id);
      continue;
    }
    if (net.rail) {
      for (const endpoint of endpoints) {
        if (endpoint.pin.point.x > RAIL_X + 1) {
          target.push({
            x1: RAIL_X,
            y1: endpoint.pin.point.y,
            x2: endpoint.pin.point.x,
            y2: endpoint.pin.point.y,
            net: net.id,
          });
        }
        addPartNet(endpoint.node, net.id);
      }
      continue;
    }
    if (endpoints.length < 2) {
      continue;
    }
    for (const endpoint of endpoints) {
      addPartNet(endpoint.node, net.id);
    }
    const ys = endpoints.map((endpoint) => endpoint.pin.point.y);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    if (maxY - minY < 0.5) {
      const xs = endpoints.map((endpoint) => endpoint.pin.point.x);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      if (maxX - minX > 0.5) {
        target.push({ x1: minX, y1: endpoints[0].pin.point.y, x2: maxX, y2: endpoints[0].pin.point.y, net: net.id });
      }
      continue;
    }
    const outputs = endpoints.filter((endpoint) => endpoint.output);
    const inputs = endpoints.filter((endpoint) => !endpoint.output);
    let busX: number;
    if (net.gap !== undefined && net.lane !== undefined) {
      const lanes = laneXs.get(net.gap);
      busX = lanes ? lanes[Math.min(net.lane, lanes.length - 1)] : (Math.min(...inputs.map((endpoint) => endpoint.pin.point.x)) + Math.max(...outputs.map((endpoint) => endpoint.pin.point.x))) / 2;
    } else if (outputs.length > 0 && inputs.length > 0) {
      busX = (Math.max(...outputs.map((endpoint) => endpoint.pin.point.x)) + Math.min(...inputs.map((endpoint) => endpoint.pin.point.x))) / 2;
    } else if (outputs.length > 0) {
      busX = Math.max(...outputs.map((endpoint) => endpoint.pin.point.x)) + 20;
    } else {
      busX = Math.min(...inputs.map((endpoint) => endpoint.pin.point.x)) - 20;
    }
    for (const endpoint of endpoints) {
      const px = endpoint.pin.point.x;
      if (Math.abs(px - busX) > 0.5) {
        target.push({
          x1: Math.min(px, busX),
          y1: endpoint.pin.point.y,
          x2: Math.max(px, busX),
          y2: endpoint.pin.point.y,
          net: net.id,
        });
      }
    }
    target.push({ x1: busX, y1: minY, x2: busX, y2: maxY, net: net.id });
    if (endpoints.length > 1) {
      const distinct = [...new Set(ys.map((y) => Math.round(y * 10) / 10))].sort((a, b) => a - b);
      for (const y of distinct) {
        const horizontalArms = endpoints.filter((endpoint) => Math.abs(endpoint.pin.point.y - y) < 0.5).length;
        const verticalArms = (y > minY + 0.01 ? 1 : 0) + (y < maxY - 0.01 ? 1 : 0);
        if (horizontalArms + verticalArms >= 3 && !junctions.some((point) => Math.abs(point.x - busX) < 0.5 && Math.abs(point.y - y) < 0.5)) {
          junctions.push({ x: busX, y });
        }
      }
    }
  }

  // Unconnected pins and terminal continuations to the right rail.
  for (const node of nodes) {
    if (!node.boxLike) {
      continue;
    }
    const entry = findEntryPin(node);
    for (const pin of node.pins.values()) {
      if (pin.mark) {
        continue;
      }
      if (!pin.connected && !pin.operand) {
        const flowOutput = pin.output && isFlowOutputName(pin);
        const openStubFlow = pin.open && (flowOutput || (pin === entry && !pin.output));
        if (!openStubFlow) {
          pin.mark = 'open';
        }
      }
      if (pin.assigned && !pin.operand && !pin.mark) {
        pin.mark = 'unresolved';
      }
    }
    // A terminal flow output (ENO/Q/QU/QD) continues to the right power rail instead of showing ×.
    const terminal = [...node.rightPins].find(
      (pin) =>
        pin.mark === 'open' &&
        pin.flow &&
        pin.output &&
        (isFlowOutputName(pin) || pin.label.toUpperCase() === 'Q')
    );
    if (terminal) {
      terminal.mark = undefined;
      const netId = `t-${node.uid}`;
      segments.push({ x1: terminal.point.x, y1: terminal.point.y, x2: rightRailX, y2: terminal.point.y, net: netId });
      if (!node.nets.includes(netId)) {
        node.nets.push(netId);
      }
    }
  }
  for (const node of nodes) {
    if (node.drawKind !== 'coil') {
      continue;
    }
    const outPin = node.pins.get('out');
    if (!outPin) {
      continue;
    }
    if (!usedPinKeys.has(pinKey(node.uid, 'out'))) {
      const netId = `t-${node.uid}`;
      segments.push({ x1: outPin.point.x, y1: outPin.point.y, x2: rightRailX, y2: outPin.point.y, net: netId });
      if (!node.nets.includes(netId)) {
        node.nets.push(netId);
      }
    }
  }
  for (const node of nodes) {
    for (const pin of node.pins.values()) {
      if (pin.assigned && !pin.operand && !pin.mark) {
        pin.mark = 'unresolved';
      }
    }
  }

  // 9. Expose layout results.
  const parts: LayoutPart[] = [];
  let openMarkCount = 0;
  let unresolvedMarkCount = 0;
  for (const node of nodes) {
    const exposed: LayoutPin[] = [];
    for (const key of node.order) {
      const pin = node.pins.get(key);
      if (!pin) {
        continue;
      }
      if (node.symbol === 'compare' || node.symbol === 'not') {
        continue;
      }
      const isOperandDisplay =
        (node.drawKind === 'contact' || node.drawKind === 'coil') && key === 'operand';
      if (isOperandDisplay) {
        if (!pin.operand) {
          pin.mark = 'unresolved';
        }
        exposed.push({
          name: pin.name,
          label: pin.label,
          role: 'operand',
          dir: 'left',
          operand: pin.operand,
          connected: pin.connected,
          open: pin.open,
          mark: pin.mark,
          point: pin.point,
        });
        continue;
      }
      const role: LayoutPin['role'] = pin.flow ? 'flow' : 'operand';
      const dir: LayoutPin['dir'] =
        role === 'flow' ? (pin.output ? 'out' : 'in') : pin.output ? 'right' : 'left';
      exposed.push({
        name: pin.name,
        label: pin.label,
        role,
        dir,
        operand: pin.operand,
        connected: pin.connected,
        open: pin.open,
        mark: pin.mark,
        point: pin.point,
      });
    }
    if (node.symbol === 'compare' || node.symbol === 'not') {
      for (const [name, value] of [
        ['pre', undefined],
        ['out', undefined],
      ] as const) {
        const pin = node.pins.get(name);
        if (pin) {
          exposed.push({
            name: pin.name,
            label: pin.label,
            role: 'flow',
            dir: pin.output ? 'out' : 'in',
            connected: pin.connected,
            open: pin.open,
            point: pin.point,
          });
        }
      }
      if (node.symbol === 'compare') {
        for (const [name, value] of [
          ['in1', node.operandText],
          ['in2', node.lowerOperand],
        ] as const) {
          const pin = node.pins.get(name);
          if (pin) {
            if (!value) {
              pin.mark = 'unresolved';
            }
            exposed.push({
              name: pin.name,
              label: pin.label,
              role: 'operand',
              dir: 'left',
              operand: value,
              connected: Boolean(value),
              open: pin.open,
              mark: pin.mark,
              point: pin.point,
            });
          }
        }
      }
    }
    for (const pin of exposed) {
      if (pin.mark === 'open') openMarkCount++;
      if (pin.mark === 'unresolved') unresolvedMarkCount++;
    }
    node.exposed = exposed;
    const label =
      node.drawKind === 'contact' || node.drawKind === 'coil'
        ? node.operandText ?? '?'
        : node.symbol === 'compare'
          ? node.operandText ?? '?'
          : node.title;
    parts.push({
      part: node.part,
      uid: node.uid,
      x: node.x,
      y: node.y,
      width: node.boxLike ? node.boxWidth : node.cellWidth,
      height: node.above + node.below,
      row: node.row,
      col: node.col,
      kind: node.part.kind,
      symbol: node.symbol,
      label,
      operand: node.operandText,
      lowerOperand: node.lowerOperand,
      comment: node.commentText || undefined,
      instance: node.instance,
      title: node.title,
      preset: node.preset || undefined,
      box: {
        left: node.boxLeft,
        right: node.boxRight,
        top: node.boxTop,
        bottom: node.boxBottom,
        header: node.header,
      },
      boxLeft: node.boxLeft,
      boxRight: node.boxRight,
      boxHeight: node.boxHeight,
      points: collectSymbolPoints(node),
      pins: exposed,
      nets: node.nets,
      unknown: node.unknown || undefined,
    });
  }

  return {
    width,
    height,
    railX: RAIL_X,
    railTop,
    railBottom,
    rightRailX,
    parts,
    segments: dedupeSegments(segments),
    dataSegments: dedupeSegments(dataSegments),
    openEnds,
    junctions,
    openPins,
    openMarkCount,
    unresolvedMarkCount,
    unknownParts: [...unknownParts].sort((a, b) => a.localeCompare(b)),
  };
}

function collectSymbolPoints(node: NodeInfo): { in?: Point; out?: Point } {
  if (node.boxLike) {
    return {};
  }
  let inPoint: Point | undefined;
  let outPoint: Point | undefined;
  for (const pin of node.pins.values()) {
    if (!pin.flow) {
      continue;
    }
    if (pin.output && !outPoint) {
      outPoint = pin.point;
    } else if (!pin.output && !inPoint) {
      inPoint = pin.point;
    }
  }
  return { in: inPoint, out: outPoint };
}

function dedupeSegments(segments: Segment[]): Segment[] {
  const seen = new Set<string>();
  const result: Segment[] = [];
  for (const segment of segments) {
    const key = `${segment.x1.toFixed(1)},${segment.y1.toFixed(1)},${segment.x2.toFixed(1)},${segment.y2.toFixed(1)},${segment.net ?? ''}`;
    if (seen.has(key)) {
      continue;
    }
    if (Math.abs(segment.x1 - segment.x2) < 0.01 && Math.abs(segment.y1 - segment.y2) < 0.01) {
      continue;
    }
    seen.add(key);
    result.push(segment);
  }
  return result;
}

function findOperand(operands: Record<string, string[]>, pin: string): string | undefined {
  for (const [key, values] of Object.entries(operands)) {
    if (key.toLowerCase() === pin.toLowerCase() && values.length > 0) {
      return values.join(' · ');
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Routing part contraction
// ---------------------------------------------------------------------------

function isRoutingPart(part: LadPart, wires: LadWire[]): boolean {
  if (part.kind === 'call') {
    return false;
  }
  const name = part.rawName;
  if (name === 'O' || name === 'Or' || name === 'Wire' || name === 'BranchWire') {
    return true;
  }
  if (name !== '' && name !== 'Connector') {
    return false;
  }
  const connected = wires.filter((wire) => wire.nameCons.some((ref) => ref.partUid === part.uid));
  if (connected.some((wire) => wire.identConUids.length > 0)) {
    return false;
  }
  const pins = connected.flatMap((wire) =>
    wire.nameCons.filter((ref) => ref.partUid === part.uid).map((ref) => ref.pin.toLowerCase())
  );
  return (
    pins.length > 0 &&
    pins.some((pin) => /^in\d*$/.test(pin)) &&
    pins.some((pin) => /^out\d*$/.test(pin)) &&
    pins.every((pin) => /^in\d*$/.test(pin) || /^out\d*$/.test(pin))
  );
}

function toEndpoints(wire: LadWire): Endpoint[] {
  const endpoints: Endpoint[] = [];
  if (wire.powerrail) {
    endpoints.push({ type: 'powerrail' });
  }
  for (const ref of wire.nameCons) {
    endpoints.push({ type: 'name', partUid: ref.partUid, pin: ref.pin });
  }
  for (const uid of wire.identConUids) {
    endpoints.push({ type: 'ident', uid });
  }
  for (const uid of wire.openConUids) {
    endpoints.push({ type: 'open', uid });
  }
  return endpoints;
}

function contractRoutingWires(wires: LadWire[], routingIds: Set<string>): ContractedWire[] {
  const joined: ContractedWire[] = wires.map((wire, index) => ({
    uid: wire.uid || `wire-${index}`,
    endpoints: toEndpoints(wire),
  }));
  for (const routeId of routingIds) {
    const connected = joined.filter((wire) =>
      wire.endpoints.some((endpoint) => endpoint.type === 'name' && endpoint.partUid === routeId)
    );
    if (connected.length === 0) {
      continue;
    }
    const seen = new Set<string>();
    const endpoints: Endpoint[] = [];
    for (const wire of connected) {
      for (const endpoint of wire.endpoints) {
        if (endpoint.type === 'name' && endpoint.partUid === routeId) {
          continue;
        }
        const key = endpointKey(endpoint);
        if (!seen.has(key)) {
          seen.add(key);
          endpoints.push(endpoint);
        }
      }
    }
    const firstIndex = joined.indexOf(connected[0]);
    const merged: ContractedWire = { uid: connected[0].uid, endpoints };
    joined.splice(firstIndex, 1, merged);
    for (let index = joined.length - 1; index > firstIndex; index--) {
      if (connected.includes(joined[index])) {
        joined.splice(index, 1);
      }
    }
  }
  return joined;
}

function endpointKey(endpoint: Endpoint): string {
  if (endpoint.type === 'name') {
    return `name:${endpoint.partUid}:${(endpoint.pin ?? '').toLowerCase()}`;
  }
  if (endpoint.type === 'ident') {
    return `ident:${endpoint.uid}`;
  }
  if (endpoint.type === 'open') {
    return `open:${endpoint.uid}`;
  }
  return 'powerrail';
}

// ---------------------------------------------------------------------------
// Node and pin creation
// ---------------------------------------------------------------------------

function symbolOf(part: LadPart): PartSymbol {
  if (part.kind === 'contact') {
    if (part.rawName === 'PContact' || part.rawName === 'Contact_P') return 'contact-positive';
    if (part.rawName === 'NContact' || part.rawName === 'Contact_N') return 'contact-negative';
    return part.negated ? 'contact-nc' : 'contact-no';
  }
  if (part.kind === 'coil') {
    if (part.rawName === 'SCoil' || part.rawName === 'SetCoil' || part.rawName === 'SetIECTimerCoil') return 'coil-set';
    if (part.rawName === 'RCoil' || part.rawName === 'ResetCoil' || part.rawName === 'ResetIECTimerCoil') return 'coil-reset';
    if (part.rawName === 'PCoil') return 'coil-positive';
    if (part.rawName === 'NCoil') return 'coil-negative';
    return part.negated ? 'coil-negated' : 'coil';
  }
  if (part.kind === 'box') {
    const upper = part.rawName.toUpperCase();
    if (COMPARE_NAMES.has(upper)) return 'compare';
    if (upper === 'NOT') return 'not';
  }
  return 'box';
}

function createNode(part: LadPart, order: number, network: LadNetwork, unknownParts: Set<string>): NodeInfo {
  void network;
  const symbol = symbolOf(part);
  const boxLike = symbol === 'box';
  const drawKind: NodeInfo['drawKind'] =
    part.kind === 'contact' || part.kind === 'coil' || part.kind === 'call' ? part.kind : 'box';
  const upper = part.rawName.toUpperCase();
  const unknown = boxLike && part.kind === 'box' && !BOX_INSTRUCTIONS.has(upper);
  if (unknown) {
    unknownParts.add(part.rawName);
  }
  const title = part.kind === 'call'
    ? part.callInfo?.name || part.name
    : part.rawName === 'PBox'
      ? 'P_TRIG'
      : part.rawName === 'NBox'
        ? 'N_TRIG'
        : part.rawName === 'FillBlockI'
          ? 'FILL_BLK'
          : part.rawName === 'MoveBlockI'
            ? 'MOVE_BLK'
            : BOX_INSTRUCTIONS.has(upper)
              ? upper
              : part.rawName;
  const preset = Object.entries(part.templateValues)
    .filter(([key, value]) => key.toLowerCase() !== 'card' && key.toLowerCase() !== 'cardinality' && value.length > 0)
    .map(([, value]) => value)
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(' → ');
  const node: NodeInfo = {
    part,
    uid: part.uid,
    drawKind,
    symbol,
    boxLike,
    unknown,
    pins: new Map(),
    order: [],
    leftPins: [],
    rightPins: [],
    commentText: part.comment ?? '',
    title,
    preset,
    instance: part.instance ?? (part.kind === 'call' ? part.callInfo?.instance : undefined),
    x: 0,
    y: 0,
    row: 0,
    col: 1,
    width: 0,
    height: 0,
    cellWidth: 0,
    leftExtent: 0,
    rightExtent: 0,
    above: 0,
    below: 0,
    half: SYMBOL_HALF,
    pinRowOffset: [],
    rowSpan: 0,
    rowsAbove: 0,
    rowsBelow: 0,
    header: 28,
    boxLeft: 0,
    boxRight: 0,
    boxTop: 0,
    boxBottom: 0,
    boxWidth: 0,
    boxHeight: 0,
    nets: [],
    exposed: [],
    index: order,
  };

  const add = (name: string) => addPin(node, name);
  if (part.kind === 'contact' || part.kind === 'coil') {
    add('in');
    add('out');
    add('operand');
  } else if (symbol === 'compare') {
    add('pre');
    add('out');
    add('in1');
    add('in2');
  } else if (symbol === 'not') {
    add('pre');
    add('out');
  } else if (part.kind === 'call') {
    add('en');
    add('eno');
    for (const parameter of part.callInfo?.parameters ?? []) {
      add(parameter.name);
    }
  } else {
    for (const name of defaultPins(part)) {
      add(name);
    }
  }
  return node;
}

function defaultPins(part: LadPart): string[] {
  const upper = part.rawName.toUpperCase();
  if (!BOX_INSTRUCTIONS.has(upper)) {
    return [];
  }
  switch (upper) {
    case 'FILLBLOCKI':
    case 'MOVEBLOCKI':
      return ['en', 'eno', 'in', 'count', 'out'];
    case 'CHARS_TO_STRG':
      return ['en', 'eno', 'Chars', 'pChars', 'Cnt', 'Strg'];
    case 'RCV_PTP':
      return ['en', 'eno', 'EN_R', 'PORT', 'BUFFER', 'NDR', 'ERROR', 'STATUS', 'LENGTH'];
    case 'PBOX':
    case 'NBOX':
      return ['in', 'out'];
    case 'TON':
    case 'TOF':
    case 'TP':
      return ['IN', 'PT', 'Q', 'ET'];
    case 'TONR':
      return ['IN', 'R', 'PT', 'Q', 'ET'];
    case 'CTU':
      return ['CU', 'R', 'PV', 'Q', 'CV'];
    case 'CTD':
      return ['CD', 'LD', 'PV', 'Q', 'CV'];
    case 'CTUD':
      return ['CU', 'CD', 'R', 'LD', 'PV', 'QU', 'QD', 'CV'];
    default: {
      const pins = ['en', 'eno'];
      let count = upper === 'MOVE' ? 1 : 2;
      const cardinality = Number.parseInt(part.templateValues['Card'] ?? '', 10);
      if (Number.isFinite(cardinality) && cardinality > 0) {
        count = cardinality;
      }
      if (upper === 'MOVE') {
        pins.push('in');
        for (let index = 1; index <= count; index++) {
          pins.push(`out${index}`);
        }
      } else if (['ADD', 'SUB', 'MUL', 'DIV', 'MOD', 'AND', 'XOR'].includes(upper)) {
        for (let index = 1; index <= count; index++) {
          pins.push(`in${index}`);
        }
        pins.push('out');
      }
      return pins;
    }
  }
}

function pinLabelFor(node: NodeInfo, name: string): string {
  const upper = node.part.rawName.toUpperCase();
  if (node.part.kind === 'call') {
    return name.toLowerCase() === 'en' ? 'EN' : name.toLowerCase() === 'eno' ? 'ENO' : name;
  }
  if (upper === 'PBOX' || upper === 'NBOX') {
    const lower = name.toLowerCase();
    if (lower === 'in') return 'CLK';
    if (lower === 'out') return 'Q';
  }
  if (node.part.kind === 'contact' || node.part.kind === 'coil') {
    return name;
  }
  return /[A-Z]/.test(name) ? name : name.toUpperCase();
}

function ensurePin(node: NodeInfo, name: string): PinState {
  const lower = name.toLowerCase();
  const existing = node.pins.get(lower);
  if (existing) {
    return existing;
  }
  return addPin(node, name);
}

function addPin(node: NodeInfo, name: string): PinState {
  const lower = name.toLowerCase();
  const existing = node.pins.get(lower);
  if (existing) {
    return existing;
  }
  const part = node.part;
  const rawUpper = part.rawName.toUpperCase();
  let output = false;
  let section = '';
  let type = '';
  let flow = false;

  if (part.kind === 'contact' || part.kind === 'coil') {
    output = lower === 'out';
    flow = lower === 'in' || lower === 'out';
  } else if (node.symbol === 'compare' || node.symbol === 'not') {
    output = lower === 'out' || lower === 'eno';
    flow = true;
  } else if (part.kind === 'call') {
    const parameter = part.callInfo?.parameters.find((item) => item.name.toLowerCase() === lower);
    section = parameter?.section ?? '';
    type = parameter?.type ?? '';
    output =
      section === 'Output' ||
      section === 'Return' ||
      (section === '' && isOutputPin(part.callInfo?.name || part.name, lower));
    flow = lower === 'en' || lower === 'eno';
  } else {
    if (lower === 'pre') {
      flow = true;
      output = false;
    } else if (lower === 'en' || lower === 'eno') {
      flow = true;
      output = lower === 'eno';
    } else if (rawUpper === 'PBOX' || rawUpper === 'NBOX') {
      flow = true;
      output = lower === 'out';
    } else if (TIMER_NAMES.has(rawUpper)) {
      if (lower === 'in') {
        flow = true;
        type = 'Bool';
        output = false;
      } else if (lower === 'q') {
        flow = true;
        output = true;
      } else if (rawUpper === 'TONR' && lower === 'r') {
        flow = true;
        output = false;
      }
      if (lower === 'q' || lower === 'et' || lower === 'eno') output = true;
    } else if (COUNTER_NAMES.has(rawUpper)) {
      if (lower === 'cu' || lower === 'cd' || lower === 'r' || lower === 'ld') {
        flow = true;
        type = 'Bool';
        output = false;
      }
      if (lower === 'q' || lower === 'qu' || lower === 'qd' || lower === 'cv' || lower === 'eno') output = true;
      if (lower === 'q' || lower === 'qu' || lower === 'qd') flow = true;
    } else {
      output = isOutputPin(rawUpper, lower);
    }
  }
  if (part.kind === 'call' && section.length === 0 && lower !== 'en' && lower !== 'eno') {
    output = false;
  }
  const pin: PinState = {
    name,
    label: pinLabelFor(node, name),
    output,
    flow,
    section,
    type,
    connected: false,
    open: false,
    assigned: false,
    point: { x: 0, y: 0 },
  };
  node.pins.set(lower, pin);
  node.order.push(lower);
  return pin;
}

function isFlowOutputName(pin: PinState): boolean {
  const upper = pin.name.toUpperCase();
  return upper === 'ENO' || upper === 'Q' || upper === 'QU' || upper === 'QD';
}

function isOutputPin(instruction: string, pinLower: string): boolean {
  if (instruction === 'CHARS_TO_STRG' && pinLower === 'strg') return true;
  if (instruction === 'RCV_PTP' && ['ndr', 'error', 'status', 'length'].includes(pinLower)) return true;
  if (['out', 'eno', 'q', 'qu', 'qd', 'et', 'cv', 'ret_val', 'output'].includes(pinLower)) return true;
  return /^out\d+$/.test(pinLower);
}

function findEntryPin(node: NodeInfo): PinState | undefined {
  const byName = (name: string) => node.pins.get(name.toLowerCase());
  const en = byName('en');
  if (en) {
    return en;
  }
  for (const key of node.order) {
    const pin = node.pins.get(key);
    if (!pin || pin.output) {
      continue;
    }
    if (pin.type.toLowerCase() === 'bool' || ['IN', 'CLK', 'CU', 'CD'].includes(pin.name.toUpperCase())) {
      return pin;
    }
  }
  for (const key of node.order) {
    const pin = node.pins.get(key);
    if (pin && !pin.output && pin.flow) {
      return pin;
    }
  }
  for (const key of node.order) {
    const pin = node.pins.get(key);
    if (pin && !pin.output) {
      return pin;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Grid layout
// ---------------------------------------------------------------------------

function assignColumns(successors: Map<string, string[]>): Map<string, number> {
  const predecessors = new Map<string, string[]>();
  for (const id of successors.keys()) {
    predecessors.set(id, []);
  }
  for (const [from, targets] of successors) {
    for (const to of targets) {
      const list = predecessors.get(to);
      if (list) {
        list.push(from);
      }
    }
  }
  const column = new Map<string, number>();
  const columnOf = (node: string): number => {
    const existing = column.get(node);
    if (existing !== undefined) {
      return existing;
    }
    column.set(node, 0); // tentative value breaks degenerate cycles
    let best = 0;
    for (const predecessor of predecessors.get(node) ?? []) {
      best = Math.max(best, columnOf(predecessor) + 1);
    }
    column.set(node, best);
    return best;
  };
  for (const id of successors.keys()) {
    columnOf(id);
  }
  return column;
}

function assignRows(successors: Map<string, string[]>, nodes: NodeInfo[]): Map<string, number> {
  const rows = new Map<string, number>();
  let nextRow = 0;
  const visit = (id: string, preferredRow: number) => {
    if (rows.has(id)) {
      return;
    }
    rows.set(id, preferredRow);
    let first = true;
    for (const successor of successors.get(id) ?? []) {
      if (rows.has(successor)) {
        continue;
      }
      if (first) {
        visit(successor, preferredRow);
        first = false;
      } else {
        nextRow++;
        visit(successor, nextRow);
      }
    }
  };
  const hasPredecessors = new Set<string>();
  for (const targets of successors.values()) {
    for (const target of targets) {
      hasPredecessors.add(target);
    }
  }
  const start = successors.has('Powerrail')
    ? 'Powerrail'
    : nodes.find((node) => !hasPredecessors.has(node.uid))?.uid ?? nodes[0]?.uid;
  if (start !== undefined) {
    visit(start, 0);
  }
  let maxRow = 0;
  for (const row of rows.values()) {
    maxRow = Math.max(maxRow, row);
  }
  for (const node of nodes) {
    if (!rows.has(node.uid)) {
      nextRow = Math.max(nextRow, maxRow + 1);
      visit(node.uid, nextRow);
      maxRow = Math.max(maxRow, nextRow);
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

function measureNode(node: NodeInfo): void {
  const linesWidth = (lines: string[], fontSize: number) =>
    lines.reduce((width, line) => Math.max(width, textWidth(line, fontSize)), 0);

  if (!node.boxLike) {
    const isCompare = node.symbol === 'compare';
    const isNot = node.symbol === 'not';
    node.half = isCompare ? COMPARE_HALF : isNot ? NOT_HALF : SYMBOL_HALF;
    const operandLines = wrapText(node.operandText ?? '?', 22);
    const lowerLines = node.lowerOperand ? wrapText(node.lowerOperand, 22) : [];
    const commentLines = node.commentText ? wrapText(node.commentText, 24) : [];
    const symbolText = Math.max(
      linesWidth(operandLines, 12),
      linesWidth(lowerLines, 11),
      linesWidth(commentLines, 11),
      node.preset ? textWidth(node.preset, 10) : 0
    );
    node.leftExtent = Math.max(node.half, Math.ceil(symbolText / 2) + 6);
    node.rightExtent = node.leftExtent;
    node.cellWidth = Math.max(130, symbolText + 36);
    if (isCompare) {
      node.above = 52 + (operandLines.length - 1) * 16;
      node.below = Math.max(58, (lowerLines.length + commentLines.length) * 16 + 42);
    } else {
      node.above = 42 + (operandLines.length - 1) * 16;
      node.below = Math.max(34, (lowerLines.length + commentLines.length) * 16 + 28);
    }
    node.width = node.cellWidth;
    node.height = node.above + node.below;
    return;
  }

  // Box / call: split pins into left and right sides, EN/ENO first.
  const ordered = node.order
    .map((key) => node.pins.get(key)!)
    .filter((pin) => pin !== undefined)
    .sort((a, b) => {
      const priority = (pin: PinState) => (['en', 'eno'].includes(pin.name.toLowerCase()) ? 0 : 1);
      return priority(a) - priority(b);
    });
  node.leftPins = ordered.filter((pin) => !pin.output);
  node.rightPins = ordered.filter((pin) => pin.output);
  const rows = Math.max(node.leftPins.length, node.rightPins.length, 1);

  const titleLines = wrapText(node.title, 22);
  const presetLines = node.preset ? wrapText(node.preset, 22) : [];
  node.header = 28 + (titleLines.length - 1) * 16 + presetLines.length * 16;

  const pinLines = (pin: PinState | undefined) => (pin?.operand ? wrapText(pin.operand, 18).length : 1);
  const rowHeights: number[] = [];
  const pinRowOffset: number[] = [];
  for (let index = 0; index < rows; index++) {
    const lines = Math.max(pinLines(node.leftPins[index]), pinLines(node.rightPins[index]), 1);
    rowHeights.push(Math.max(28, lines * 15 + 8));
    if (index === 0) {
      pinRowOffset.push(0);
    } else {
      pinRowOffset.push(pinRowOffset[index - 1] + (rowHeights[index - 1] + rowHeights[index]) / 2);
    }
  }
  node.pinRowOffset = pinRowOffset;
  node.rowSpan = pinRowOffset[rows - 1] ?? 0;
  node.rowsAbove = rowHeights[0] / 2 - 14;
  const lastHeight = rowHeights[rows - 1];
  node.rowsBelow = lastHeight - lastHeight / 2 - 14;

  const titleWidth = Math.max(
    linesWidth(titleLines, 12),
    presetLines.length > 0 ? linesWidth(presetLines, 10) : 0
  );
  const leftNameWidth = Math.max(0, ...node.leftPins.map((pin) => textWidth(pin.label, 11)));
  const rightNameWidth = Math.max(0, ...node.rightPins.map((pin) => textWidth(pin.label, 11)));
  let boxWidth = Math.max(120, titleWidth + 24, leftNameWidth + rightNameWidth + 28);
  boxWidth = Math.min(280, boxWidth);
  if (boxWidth % 2 !== 0) boxWidth++;
  node.boxWidth = boxWidth;

  const leftLabelWidth = Math.max(
    28,
    ...node.leftPins.map((pin) => (pin.operand ? linesWidth(wrapText(pin.operand, 18), 11) + 22 : 28))
  );
  const rightLabelWidth = Math.max(
    28,
    ...node.rightPins.map((pin) => (pin.operand ? linesWidth(wrapText(pin.operand, 18), 11) + 22 : 28))
  );
  const instanceLines = node.instance ? wrapText(node.instance, 24) : [];
  const commentLines = node.commentText ? wrapText(node.commentText, 24) : [];
  const boxTextWidth = Math.max(
    boxWidth,
    linesWidth(instanceLines, 11),
    titleWidth,
    ...node.leftPins.map((pin) => pin.operand ? linesWidth(wrapText(pin.operand, 18), 11) : 0),
    ...node.rightPins.map((pin) => pin.operand ? linesWidth(wrapText(pin.operand, 18), 11) : 0)
  );
  const half = boxWidth / 2;
  node.leftExtent = Math.max(half + leftLabelWidth, Math.ceil(boxTextWidth / 2));
  node.rightExtent = Math.max(half + rightLabelWidth, Math.ceil(boxTextWidth / 2));
  node.cellWidth = Math.max(boxWidth + 2 * Math.max(leftLabelWidth, rightLabelWidth), boxTextWidth) + 24;
  node.header = 28 + (titleLines.length - 1) * 16 + presetLines.length * 16;
  node.boxHeight = node.header + 16 + node.rowsAbove + node.rowSpan + node.rowsBelow + 16;
  node.above = node.header + 16 + node.rowsAbove + (instanceLines.length > 0 ? instanceLines.length * 14 + 8 : 0);
  node.below = node.rowSpan + node.rowsBelow + 16 + (commentLines.length > 0 ? commentLines.length * 16 + 8 : 0);
  node.width = boxWidth;
  node.height = node.above + node.below;
}

function placeNodeGeometry(node: NodeInfo): void {
  if (!node.boxLike) {
    for (const pin of node.pins.values()) {
      const upper = pin.name.toLowerCase();
      if (upper === 'operand' || (node.symbol === 'compare' && (upper === 'in1' || upper === 'in2'))) {
        pin.point = { x: node.x, y: node.y + (upper === 'in2' ? 49 : 0) };
      } else if (node.symbol === 'compare' || node.symbol === 'not') {
        // Only the symbol's flow leads are drawn; inputs are on the left lead, outputs on the right.
        if (pin.output) {
          pin.point = { x: node.x + node.half, y: node.y };
        } else {
          pin.point = { x: node.x - node.half, y: node.y };
        }
      } else {
        pin.point = { x: node.x + (pin.output ? node.half : -node.half), y: node.y };
      }
    }
    return;
  }
  node.boxLeft = node.x - node.boxWidth / 2;
  node.boxRight = node.x + node.boxWidth / 2;
  node.boxTop = node.y - node.rowsAbove - node.header - 16;
  node.boxBottom = node.boxTop + node.boxHeight;
  node.leftPins.forEach((pin, index) => {
    pin.point = { x: node.boxLeft, y: node.y + (node.pinRowOffset[index] ?? 0) };
  });
  node.rightPins.forEach((pin, index) => {
    pin.point = { x: node.boxRight, y: node.y + (node.pinRowOffset[index] ?? 0) };
  });
}
