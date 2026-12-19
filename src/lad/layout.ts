import { LadNetwork, LadPart, LadWire } from '../simaticml/model';

export interface Point {
  x: number;
  y: number;
}

export interface LayoutPin {
  name: string;
  role: 'flow' | 'operand';
  dir: 'in' | 'out' | 'left' | 'right';
  operand?: string;
  connected: boolean;
  point: Point;
}

export interface LayoutPart {
  part: LadPart;
  x: number;
  y: number;
  width: number;
  height: number;
  row: number;
  col: number;
  kind: LadPart['kind'];
  label: string;
  instance?: string;
  boxLeft: number;
  boxRight: number;
  boxHeight: number;
  points: { in?: Point; out?: Point };
  pins: LayoutPin[];
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface NetworkLayout {
  width: number;
  height: number;
  railX: number;
  railTop: number;
  railBottom: number;
  parts: LayoutPart[];
  segments: Segment[];
  dataSegments: Segment[];
  openEnds: Segment[];
}

interface PinClass {
  role: 'flow' | 'operand';
  dir: 'in' | 'out' | 'left' | 'right';
}

interface FlowNet {
  uid: string;
  powerrail: boolean;
  openCon: boolean;
  drivers: string[]; // pin keys of flow-out pins
  sinks: string[]; // pin keys of flow-in pins
  wire: LadWire;
}

const RAIL_X = 32;
const COL_GAP = 44;
const ROW_PAD = 8;
const MIN_ROW_HEIGHT = 64;
const PIN_ROW_HEIGHT = 18;
const BOX_HEADER = 26;
const INSTANCE_LINE = 15;
const BOX_PADDING = 10;
const FONT_SIZE = 12;
const SYMBOL_HALF = 20;

const pinKey = (partUid: string, pin: string) => `${partUid}:${pin}`;

export function textWidth(text: string, fontSize = FONT_SIZE): number {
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

export function layoutNetwork(network: LadNetwork): NetworkLayout {
  const partByUid = new Map<string, LadPart>();
  const partOrder = new Map<string, number>();
  network.parts.forEach((part, index) => {
    partByUid.set(part.uid, part);
    partOrder.set(part.uid, index);
  });

  // Collect pins per part from wires plus declared call parameters.
  const pinsByPart = new Map<string, string[]>();
  const addPin = (uid: string, pin: string) => {
    const list = pinsByPart.get(uid) ?? [];
    if (!list.includes(pin)) {
      list.push(pin);
    }
    pinsByPart.set(uid, list);
  };

  for (const wire of network.wires) {
    for (const ref of wire.nameCons) {
      if (partByUid.has(ref.partUid)) {
        addPin(ref.partUid, ref.pin);
      }
    }
  }
  for (const part of network.parts) {
    if (part.kind === 'contact' || part.kind === 'coil') {
      addPin(part.uid, 'in');
      addPin(part.uid, 'out');
      addPin(part.uid, 'operand');
    } else if (part.kind === 'call' && part.callInfo) {
      for (const param of part.callInfo.parameters) {
        addPin(part.uid, param.name);
      }
    }
  }

  const classCache = new Map<string, PinClass>();
  const classify = (part: LadPart, pin: string): PinClass => {
    const key = pinKey(part.uid, pin);
    const cached = classCache.get(key);
    if (cached) {
      return cached;
    }
    const result = classifyPin(part, pin, network);
    classCache.set(key, result);
    return result;
  };

  // Build flow nets.
  const flowNets: FlowNet[] = [];
  const netByWire = new Map<string, FlowNet>();
  for (const wire of network.wires) {
    const drivers: string[] = [];
    const sinks: string[] = [];
    const seenOperandBinding = wire.identConUids.length > 0;
    for (const ref of wire.nameCons) {
      const part = partByUid.get(ref.partUid);
      if (!part) {
        continue;
      }
      const cls = classify(part, ref.pin);
      if (cls.role === 'flow') {
        if (cls.dir === 'out') {
          drivers.push(pinKey(ref.partUid, ref.pin));
        } else {
          sinks.push(pinKey(ref.partUid, ref.pin));
        }
      }
    }
    const isFlowNet = wire.powerrail || drivers.length > 0 || (sinks.length > 0 && !seenOperandBinding);
    if (!isFlowNet) {
      continue;
    }
    const net: FlowNet = {
      uid: wire.uid || `wire-${flowNets.length}`,
      powerrail: wire.powerrail,
      openCon: wire.openConUids.length > 0,
      drivers,
      sinks,
      wire,
    };
    flowNets.push(net);
    netByWire.set(wire.uid, net);
  }

  // Compute columns.
  const netColByUid = new Map<string, number>();
  const partCol = new Map<string, number>();
  for (const net of flowNets) {
    netColByUid.set(net.uid, net.powerrail ? 0 : 0);
  }
  const maxIterations = (network.parts.length + flowNets.length + 2) * 3;
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    let changed = false;
    for (const net of flowNets) {
      let next = net.powerrail ? 0 : 0;
      for (const driver of net.drivers) {
        const uid = driver.split(':')[0];
        const col = partCol.get(uid);
        if (col !== undefined) {
          next = Math.max(next, col);
        }
      }
      if (next !== netColByUid.get(net.uid)) {
        netColByUid.set(net.uid, next);
        changed = true;
      }
    }
    for (const part of network.parts) {
      let maxInput = -1;
      for (const pin of pinsByPart.get(part.uid) ?? []) {
        if (classify(part, pin).role !== 'flow' || classify(part, pin).dir !== 'in') {
          continue;
        }
        const net = findNetForPin(flowNets, part.uid, pin);
        if (net) {
          maxInput = Math.max(maxInput, netColByUid.get(net.uid) ?? 0);
        }
      }
      const next = maxInput >= 0 ? maxInput + 1 : 1;
      if (next !== partCol.get(part.uid)) {
        partCol.set(part.uid, next);
        changed = true;
      }
    }
    if (!changed) {
      break;
    }
  }

  // Row assignment.
  const pinRow = new Map<string, number>();
  const netRow = new Map<string, number>();
  const netDistributed = new Set<string>();
  let nextRow = 0;

  const distributeNet = (net: FlowNet, baseRow: number) => {
    if (netDistributed.has(net.uid)) {
      const current = netRow.get(net.uid) ?? baseRow;
      netRow.set(net.uid, Math.min(current, baseRow));
      return;
    }
    netDistributed.add(net.uid);
    netRow.set(net.uid, baseRow);
    net.sinks.forEach((sink, index) => {
      if (net.powerrail) {
        pinRow.set(sink, nextRow);
        nextRow++;
      } else if (index === 0) {
        pinRow.set(sink, baseRow);
      } else {
        nextRow = Math.max(nextRow, baseRow + 1);
        pinRow.set(sink, nextRow);
        nextRow++;
      }
    });
  };

  for (const net of flowNets) {
    if (net.powerrail) {
      distributeNet(net, nextRow);
    }
  }

  const orderedParts = [...network.parts].sort((a, b) => {
    const colDiff = (partCol.get(a.uid) ?? 1) - (partCol.get(b.uid) ?? 1);
    return colDiff !== 0 ? colDiff : (partOrder.get(a.uid) ?? 0) - (partOrder.get(b.uid) ?? 0);
  });

  const partRow = new Map<string, number>();
  for (const part of orderedParts) {
    const inputPins = (pinsByPart.get(part.uid) ?? []).filter((pin) => {
      const cls = classify(part, pin);
      return cls.role === 'flow' && cls.dir === 'in';
    });
    const inputRows = inputPins
      .map((pin) => pinRow.get(pinKey(part.uid, pin)))
      .filter((value): value is number => value !== undefined);
    const row = inputRows.length > 0 ? Math.min(...inputRows) : nextRow++;
    partRow.set(part.uid, row);

    const outputPins = (pinsByPart.get(part.uid) ?? []).filter((pin) => {
      const cls = classify(part, pin);
      return cls.role === 'flow' && cls.dir === 'out';
    });
    outputPins.forEach((pin, index) => {
      const key = pinKey(part.uid, pin);
      const pinRowValue = index === 0 ? row : nextRow++;
      pinRow.set(key, pinRowValue);
      const net = findNetForPin(flowNets, part.uid, pin);
      if (net) {
        distributeNet(net, pinRowValue);
      }
    });
  }

  // Build part geometry dimensions.
  interface PartDims {
    part: LadPart;
    leftPins: Array<{ pin: string; cls: PinClass }>;
    rightPins: Array<{ pin: string; cls: PinClass }>;
    operandPin?: { pin: string; cls: PinClass };
    label: string;
    width: number;
    height: number;
    boxWidth: number;
    boxHeight: number;
    leftLabelWidth: number;
    rightLabelWidth: number;
    col: number;
    row: number;
  }

  const dims = new Map<string, PartDims>();
  for (const part of network.parts) {
    const pins = pinsByPart.get(part.uid) ?? [];
    const operands = network.operands[part.uid] ?? {};
    const operandText = (pin: string) => (operands[pin]?.length ? operands[pin].join(' · ') : undefined);

    if (part.kind === 'contact' || part.kind === 'coil') {
      const label = operandText('operand') ?? '?';
      const width = Math.max(64, textWidth(label) + 18);
      dims.set(part.uid, {
        part,
        leftPins: [],
        rightPins: [],
        operandPin: { pin: 'operand', cls: { role: 'operand', dir: 'left' } },
        label,
        width,
        height: MIN_ROW_HEIGHT - 8,
        boxWidth: width,
        boxHeight: MIN_ROW_HEIGHT - 8,
        leftLabelWidth: 0,
        rightLabelWidth: 0,
        col: partCol.get(part.uid) ?? 1,
        row: partRow.get(part.uid) ?? 0,
      });
      continue;
    }

    const leftPins: Array<{ pin: string; cls: PinClass }> = [];
    const rightPins: Array<{ pin: string; cls: PinClass }> = [];
    for (const pin of pins) {
      const cls = classify(part, pin);
      if (cls.role === 'flow') {
        if (cls.dir === 'in') {
          leftPins.push({ pin, cls });
        } else {
          rightPins.push({ pin, cls });
        }
      } else if (cls.dir === 'right') {
        rightPins.push({ pin, cls });
      } else {
        leftPins.push({ pin, cls });
      }
    }
    leftPins.sort((a, b) => Number(b.cls.role === 'flow') - Number(a.cls.role === 'flow'));
    rightPins.sort((a, b) => Number(b.cls.role === 'flow') - Number(a.cls.role === 'flow'));

    const title = part.kind === 'call' ? part.name : part.rawName;
    const instance = part.instance;
    const leftNameW = Math.max(0, ...leftPins.map((p) => textWidth(p.pin, 11)));
    const rightNameW = Math.max(0, ...rightPins.map((p) => textWidth(p.pin, 11)));
    const titleW = Math.max(textWidth(title, 12), instance ? textWidth(instance, 10) : 0);
    const boxWidth = Math.max(96, titleW + 22, leftNameW + rightNameW + 34);
    const leftLabelWidth = Math.max(
      0,
      ...leftPins
        .filter((p) => p.cls.role === 'operand')
        .map((p) => textWidth(operandText(p.pin) ?? '', 11) + 10)
    );
    const rightLabelWidth = Math.max(
      0,
      ...rightPins
        .filter((p) => p.cls.role === 'operand')
        .map((p) => textWidth(operandText(p.pin) ?? '', 11) + 10)
    );
    const rowsCount = Math.max(leftPins.length, rightPins.length, 1);
    const header = BOX_HEADER + (instance ? INSTANCE_LINE : 0);
    const boxHeight = header + rowsCount * PIN_ROW_HEIGHT + BOX_PADDING;
    const width = leftLabelWidth + boxWidth + rightLabelWidth;

    dims.set(part.uid, {
      part,
      leftPins,
      rightPins,
      label: title,
      width,
      height: boxHeight,
      boxWidth,
      boxHeight,
      leftLabelWidth,
      rightLabelWidth,
      col: partCol.get(part.uid) ?? 1,
      row: partRow.get(part.uid) ?? 0,
    });
  }

  // Column x positions.
  const maxCol = Math.max(1, ...Array.from(dims.values()).map((item) => item.col));
  const colWidth: number[] = new Array(maxCol + 1).fill(0);
  for (const item of dims.values()) {
    colWidth[item.col] = Math.max(colWidth[item.col], item.width);
  }
  const colX: number[] = new Array(maxCol + 1).fill(RAIL_X);
  let cursorX = RAIL_X + 28;
  for (let col = 1; col <= maxCol; col++) {
    colX[col] = cursorX;
    cursorX += colWidth[col] + COL_GAP;
  }

  // Row bands.
  const usedRows = new Set<number>();
  for (const item of dims.values()) {
    usedRows.add(item.row);
  }
  for (const value of pinRow.values()) {
    usedRows.add(value);
  }
  const maxRow = usedRows.size > 0 ? Math.max(...usedRows) : 0;
  const bandHeight: number[] = new Array(maxRow + 1).fill(MIN_ROW_HEIGHT);
  for (const item of dims.values()) {
    if (item.part.kind !== 'contact' && item.part.kind !== 'coil') {
      bandHeight[item.row] = Math.max(bandHeight[item.row], item.height + ROW_PAD * 2);
    }
  }
  const bandTop: number[] = new Array(maxRow + 1).fill(0);
  let cursorY = ROW_PAD;
  for (let row = 0; row <= maxRow; row++) {
    bandTop[row] = cursorY;
    cursorY += bandHeight[row];
  }
  const totalBandHeight = cursorY;

  // Place parts.
  const layoutParts: LayoutPart[] = [];
  const layoutByUid = new Map<string, LayoutPart>();
  const flowPinPoints = new Map<string, Point>();
  const dataPinPoints = new Map<string, { point: Point; side: 'left' | 'right' }>();

  for (const part of network.parts) {
    const item = dims.get(part.uid)!;
    const x = colX[item.col] ?? colX[1];
    const bandCenter = bandTop[item.row] + bandHeight[item.row] / 2;
    const y = bandCenter - item.height / 2;
    const operands = network.operands[part.uid] ?? {};
    const pinDesc = (pin: string): string | undefined =>
      operands[pin]?.length ? operands[pin].join(' · ') : undefined;

    if (part.kind === 'contact' || part.kind === 'coil') {
      const centerX = x + item.width / 2;
      const centerY = bandCenter;
      const inPoint: Point = { x: centerX - SYMBOL_HALF, y: centerY };
      const outPoint: Point = { x: centerX + SYMBOL_HALF, y: centerY };
      const points: { in?: Point; out?: Point } = { in: inPoint };
      const outPinClassified = (pinsByPart.get(part.uid) ?? []).some((pin) => {
        const cls = classify(part, pin);
        return cls.role === 'flow' && cls.dir === 'out';
      });
      if (outPinClassified) {
        points.out = outPoint;
      }
      const pins: LayoutPin[] = [
        {
          name: 'in',
          role: 'flow',
          dir: 'in',
          connected: isPinWired(network, part.uid, 'in'),
          point: inPoint,
        },
        {
          name: 'operand',
          role: 'operand',
          dir: 'left',
          operand: pinDesc('operand'),
          connected: Boolean(pinDesc('operand')),
          point: { x: centerX, y: centerY },
        },
      ];
      if (points.out) {
        pins.push({
          name: 'out',
          role: 'flow',
          dir: 'out',
          connected: isPinWired(network, part.uid, 'out'),
          point: outPoint,
        });
      }
      const placed: LayoutPart = {
        part,
        x,
        y,
        width: item.width,
        height: item.height,
        row: item.row,
        col: item.col,
        kind: part.kind,
        label: item.label,
        instance: part.instance,
        boxLeft: 0,
        boxRight: 0,
        boxHeight: 0,
        points,
        pins,
      };
      layoutParts.push(placed);
      layoutByUid.set(part.uid, placed);
      for (const p of pins) {
        if (p.role === 'flow') {
          flowPinPoints.set(pinKey(part.uid, p.name), p.point);
        }
      }
      continue;
    }

    const boxX = x + item.leftLabelWidth;
    const header = BOX_HEADER + (part.instance ? INSTANCE_LINE : 0);
    const pins: LayoutPin[] = [];

    item.leftPins.forEach((entry, index) => {
      const py = y + header + index * PIN_ROW_HEIGHT + PIN_ROW_HEIGHT / 2;
      const point: Point = { x: boxX, y: py };
      const operand = entry.cls.role === 'operand' ? pinDesc(entry.pin) : undefined;
      const pin: LayoutPin = {
        name: entry.pin,
        role: entry.cls.role,
        dir: entry.cls.role === 'flow' ? 'in' : 'left',
        operand,
        connected: Boolean(operand) || isPinWired(network, part.uid, entry.pin),
        point,
      };
      pins.push(pin);
      if (entry.cls.role === 'flow') {
        flowPinPoints.set(pinKey(part.uid, entry.pin), point);
      } else {
        dataPinPoints.set(pinKey(part.uid, entry.pin), { point, side: 'left' });
      }
    });

    item.rightPins.forEach((entry, index) => {
      const py = y + header + index * PIN_ROW_HEIGHT + PIN_ROW_HEIGHT / 2;
      const point: Point = { x: boxX + item.boxWidth, y: py };
      const operand = entry.cls.role === 'operand' ? pinDesc(entry.pin) : undefined;
      const pin: LayoutPin = {
        name: entry.pin,
        role: entry.cls.role,
        dir: entry.cls.role === 'flow' ? 'out' : 'right',
        operand,
        connected: Boolean(operand) || isPinWired(network, part.uid, entry.pin),
        point,
      };
      pins.push(pin);
      if (entry.cls.role === 'flow') {
        flowPinPoints.set(pinKey(part.uid, entry.pin), point);
      } else {
        dataPinPoints.set(pinKey(part.uid, entry.pin), { point, side: 'right' });
      }
    });

    const placed: LayoutPart = {
      part,
      x,
      y,
      width: item.width,
      height: item.height,
      row: item.row,
      col: item.col,
      kind: part.kind,
      label: item.label,
      instance: part.instance,
      boxLeft: boxX,
      boxRight: boxX + item.boxWidth,
      boxHeight: item.boxHeight,
      points: {},
      pins,
    };
    layoutParts.push(placed);
    layoutByUid.set(part.uid, placed);
  }

  // Route flow wires.
  const segments: Segment[] = [];
  const openEnds: Segment[] = [];
  for (const net of flowNets) {
    const driverPoints = net.drivers
      .map((key) => flowPinPoints.get(key))
      .filter((value): value is Point => value !== undefined);
    const sinkPoints = net.sinks
      .map((key) => flowPinPoints.get(key))
      .filter((value): value is Point => value !== undefined);

    if (net.powerrail) {
      for (const sink of sinkPoints) {
        segments.push({ x1: RAIL_X, y1: sink.y, x2: sink.x, y2: sink.y });
      }
      continue;
    }

    if (driverPoints.length > 0 && sinkPoints.length > 0) {
      if (driverPoints.length === 1 && sinkPoints.length === 1 && driverPoints[0].y === sinkPoints[0].y) {
        segments.push({
          x1: driverPoints[0].x,
          y1: driverPoints[0].y,
          x2: sinkPoints[0].x,
          y2: sinkPoints[0].y,
        });
      } else {
        const maxDriverX = Math.max(...driverPoints.map((p) => p.x));
        const minSinkX = Math.min(...sinkPoints.map((p) => p.x));
        let trunkX: number;
        if (minSinkX - maxDriverX >= 24) {
          trunkX = (maxDriverX + minSinkX) / 2;
        } else if (minSinkX - maxDriverX >= 8) {
          trunkX = minSinkX - 6;
        } else {
          trunkX = maxDriverX + 8;
        }
        for (const driver of driverPoints) {
          segments.push({ x1: driver.x, y1: driver.y, x2: trunkX, y2: driver.y });
        }
        for (const sink of sinkPoints) {
          segments.push({ x1: trunkX, y1: sink.y, x2: sink.x, y2: sink.y });
        }
        const ys = [...driverPoints, ...sinkPoints].map((p) => p.y);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        if (maxY - minY > 0.5) {
          segments.push({ x1: trunkX, y1: minY, x2: trunkX, y2: maxY });
        }
      }
    } else if (driverPoints.length > 0 && net.openCon) {
      for (const driver of driverPoints) {
        openEnds.push({ x1: driver.x, y1: driver.y, x2: driver.x + 14, y2: driver.y });
      }
    }
  }

  // Open ends attached to pins wired to OpenCon (including operand pins like ET).
  for (const wire of network.wires) {
    if (wire.openConUids.length === 0 || wire.identConUids.length > 0 || wire.powerrail) {
      continue;
    }
    for (const ref of wire.nameCons) {
      const key = pinKey(ref.partUid, ref.pin);
      if (flowPinPoints.has(key)) {
        continue;
      }
      const pointInfo = dataPinPoints.get(key);
      if (!pointInfo) {
        continue;
      }
      const otherPins = wire.nameCons.filter((item) => item !== ref);
      if (otherPins.length > 0) {
        continue;
      }
      const dirSign = pointInfo.side === 'right' ? 1 : -1;
      openEnds.push({
        x1: pointInfo.point.x,
        y1: pointInfo.point.y,
        x2: pointInfo.point.x + dirSign * 14,
        y2: pointInfo.point.y,
      });
    }
  }

  // Data wires connecting two part pins directly.
  const dataSegments: Segment[] = [];
  for (const wire of network.wires) {
    if (wire.powerrail || wire.openConUids.length > 0 || wire.identConUids.length > 0) {
      continue;
    }
    const pins = wire.nameCons.filter((ref) => {
      const cls = partByUid.has(ref.partUid) ? classify(partByUid.get(ref.partUid)!, ref.pin) : null;
      return cls?.role === 'operand';
    });
    if (pins.length !== 2) {
      continue;
    }
    const left = dataPinPoints.get(pinKey(pins[0].partUid, pins[0].pin));
    const right = dataPinPoints.get(pinKey(pins[1].partUid, pins[1].pin));
    if (!left || !right) {
      continue;
    }
    const start = left.side === 'right' ? left.point : right.point;
    const end = left.side === 'right' ? right.point : left.point;
    if (start === end) {
      continue;
    }
    if (start.y === end.y) {
      dataSegments.push({ x1: start.x, y1: start.y, x2: end.x, y2: end.y });
    } else {
      const midX = end.x > start.x ? (start.x + end.x) / 2 : Math.max(start.x, end.x) + 16;
      dataSegments.push({ x1: start.x, y1: start.y, x2: midX, y2: start.y });
      dataSegments.push({ x1: midX, y1: start.y, x2: midX, y2: end.y });
      dataSegments.push({ x1: midX, y1: end.y, x2: end.x, y2: end.y });
    }
  }

  const maxPartRight = Math.max(
    RAIL_X + 60,
    ...layoutParts.map((item) => item.x + item.width)
  );
  const width = maxPartRight + 36;
  const height = Math.max(totalBandHeight + ROW_PAD, 80);
  const railTop = ROW_PAD;
  const railBottom = Math.max(railTop + 20, totalBandHeight - ROW_PAD);

  return {
    width,
    height,
    railX: RAIL_X,
    railTop,
    railBottom,
    parts: layoutParts,
    segments: segments.filter((s) => Math.abs(s.x1 - s.x2) > 0.01 || Math.abs(s.y1 - s.y2) > 0.01),
    dataSegments: dataSegments.filter((s) => Math.abs(s.x1 - s.x2) > 0.01 || Math.abs(s.y1 - s.y2) > 0.01),
    openEnds,
  };
}

function isPinWired(network: LadNetwork, partUid: string, pin: string): boolean {
  return network.wires.some((wire) =>
    wire.nameCons.some((ref) => ref.partUid === partUid && ref.pin === pin)
  );
}

function findNetForPin(nets: FlowNet[], partUid: string, pin: string): FlowNet | undefined {
  const key = pinKey(partUid, pin);
  return nets.find((net) => net.drivers.includes(key) || net.sinks.includes(key));
}

function classifyPin(part: LadPart, pin: string, network: LadNetwork): PinClass {
  const operands = network.operands[part.uid] ?? {};
  const operandBound = Boolean(operands[pin]?.length);
  const raw = part.rawName;
  const upper = raw.toUpperCase();

  if (part.kind === 'contact') {
    if (pin === 'in') return { role: 'flow', dir: 'in' };
    if (pin === 'out') return { role: 'flow', dir: 'out' };
    return { role: 'operand', dir: 'left' };
  }

  if (part.kind === 'coil') {
    if (pin === 'in') return { role: 'flow', dir: 'in' };
    if (pin === 'out') return { role: 'flow', dir: 'out' };
    return { role: 'operand', dir: 'left' };
  }

  if (part.kind === 'call') {
    if (pin === 'en' || pin === 'EN') return { role: 'flow', dir: 'in' };
    if (pin === 'eno' || pin === 'ENO') return { role: 'flow', dir: 'out' };
    const param = part.callInfo?.parameters.find((item) => item.name === pin);
    if (param && /output/i.test(param.section)) return { role: 'operand', dir: 'right' };
    return { role: 'operand', dir: 'left' };
  }

  if (upper === 'O' || upper === 'OR' || upper === 'AND' || upper === 'XOR') {
    if (/^in\d*$/i.test(pin)) return { role: 'flow', dir: 'in' };
    if (pin === 'out') return { role: 'flow', dir: 'out' };
    return { role: 'operand', dir: 'left' };
  }

  if (['EQ', 'NE', 'GT', 'GE', 'LT', 'LE'].includes(upper)) {
    if (pin === 'pre') return { role: 'flow', dir: 'in' };
    if (pin === 'out') return { role: 'flow', dir: 'out' };
    return { role: 'operand', dir: 'left' };
  }

  if (['TON', 'TOF', 'TP', 'TONR', 'TOFR'].includes(upper)) {
    if (pin === 'IN' || pin === 'EN' || pin === 'en') return { role: 'flow', dir: 'in' };
    if (pin === 'Q' || pin === 'ENO' || pin === 'eno') return { role: 'flow', dir: 'out' };
    if (pin === 'ET') return { role: 'operand', dir: 'right' };
    return { role: 'operand', dir: 'left' };
  }

  if (operandBound) {
    if (/^(out|OUT|ET|Q|QN|ENO|eno)/.test(pin) || /Out$/.test(pin)) {
      return { role: 'operand', dir: 'right' };
    }
    return { role: 'operand', dir: 'left' };
  }

  if (/^(in\d*|pre|en|EN|IN)$/.test(pin)) return { role: 'flow', dir: 'in' };
  if (/^(out\d*|eno|ENO|Q|QN)$/.test(pin)) return { role: 'flow', dir: 'out' };
  if (/^(out|OUT|ET|Q|QN|ENO)/.test(pin)) return { role: 'operand', dir: 'right' };
  return { role: 'operand', dir: 'left' };
}
