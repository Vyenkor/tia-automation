import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { analyzeLibraryCandidates, buildLibraryPackage } from '../src/analysis/library';
import { buildWorkspaceIndex } from '../src/analysis/index';
import { buildZip } from '../src/xlsx';

const PURE_FC = `FUNCTION "Scale" : Void
VAR_INPUT
    X : Real;
END_VAR
VAR_OUTPUT
    Y : Real;
END_VAR
BEGIN
    #Y := #X * 2.0;
END_FUNCTION
`;

const COUPLED_FC = `FUNCTION "Impure" : Void
BEGIN
    "Motor".Run := TRUE;
END_FUNCTION
`;

const CALLING_FC = `FUNCTION "Wrapper" : Void
BEGIN
    "Scale"();
END_FUNCTION
`;

test('组件库候选：按闭包内的全局耦合与未解析调用判断', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tia-library-'));
  try {
    for (const [rel, content] of Object.entries({
      'blocks/Lib/Scale.scl': PURE_FC,
      'blocks/Lib/Impure.scl': COUPLED_FC,
      'blocks/Lib/Wrapper.scl': CALLING_FC,
    })) {
      const abs = path.join(root, ...rel.split('/'));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content, 'utf8');
    }
    const index = buildWorkspaceIndex(root);
    const candidates = analyzeLibraryCandidates(index);
    const byName = new Map(candidates.map((candidate) => [candidate.block.name, candidate]));
    assert.equal(byName.get('Scale')?.pure, true);
    assert.equal(byName.get('Impure')?.pure, false);
    assert.ok(byName.get('Impure')?.reasons.some((reason) => reason.includes('全局符号')));
    assert.equal(byName.get('Wrapper')?.pure, true);
    assert.deepEqual(byName.get('Wrapper')?.closure.sort(), ['blocks/Lib/Scale.scl', 'blocks/Lib/Wrapper.scl'].sort());

    const first = buildLibraryPackage(index, ['blocks/Lib/Wrapper.scl'], 'demo');
    const second = buildLibraryPackage(index, ['blocks/Lib/Wrapper.scl'], 'demo');
    assert.equal(first.plan.packageHash, second.plan.packageHash);
    assert.equal(first.files.length, 2);
    const zip = buildZip([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(first.manifest), 'utf8') },
      ...first.files.flatMap((file) => file.files.map((item) => ({ name: item.name, data: item.data }))),
    ]);
    assert.equal(zip.readUInt32LE(0), 0x04034b50);
    assert.ok(zip.includes(Buffer.from('blocks/Lib/Scale.scl')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
