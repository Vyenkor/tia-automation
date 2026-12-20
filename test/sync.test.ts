import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { BridgeClient } from '../src/bridge';
import {
  Manifest,
  blockRelPath,
  hashBlockContent,
  kindForBlock,
  parseBlockFileName,
  readManifest,
  sha256,
} from '../src/manifest';
import { migrateLegacyBlockFiles, pullBlocks, pushBlocks } from '../src/sync';

const fixture = (name: string) =>
  fs.readFileSync(path.resolve(__dirname, '..', 'test', 'fixtures', name), 'utf8');

function withTempDir(run: (dir: string) => void | Promise<void>): Promise<void> | void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tia-sync-'));
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  try {
    const result = run(dir);
    if (result instanceof Promise) {
      return result.finally(cleanup);
    }
    cleanup();
  } catch (error) {
    cleanup();
    throw error;
  }
}

test('块文件名按导出格式映射，兼容旧版语言限定 XML 后缀', () => {
  assert.equal(kindForBlock('LAD'), 'sd');
  assert.equal(kindForBlock('FBD'), 'sd');
  assert.equal(kindForBlock('STL'), 'sd');
  assert.equal(kindForBlock('SCL'), 'scl');
  assert.equal(kindForBlock('DB', 'GlobalDB'), 'db');
  assert.equal(kindForBlock('DB', 'InstanceDB'), 'xml');
  assert.equal(kindForBlock('GRAPH'), 'xml');

  assert.equal(blockRelPath(['Group'], 'FC_Main', 'sd'), 'blocks/Group/FC_Main.s7dcl');
  assert.equal(blockRelPath(['Group'], 'Data', 'db'), 'blocks/Group/Data.db');
  assert.equal(blockRelPath(['Group'], 'Calc', 'scl'), 'blocks/Group/Calc.scl');
  assert.equal(blockRelPath(['Group'], 'Inst', 'xml'), 'blocks/Group/Inst.xml');

  assert.deepEqual(parseBlockFileName('FC_Main.s7dcl'), {
    name: 'FC_Main',
    kind: 'sd',
    suffix: 's7dcl',
  });
  assert.deepEqual(parseBlockFileName('Data.db'), { name: 'Data', kind: 'db', suffix: 'db' });
  assert.deepEqual(parseBlockFileName('Calc.scl'), { name: 'Calc', kind: 'scl', suffix: 'scl' });
  assert.deepEqual(parseBlockFileName('Inst.xml'), { name: 'Inst', kind: 'xml', suffix: 'xml' });
  assert.deepEqual(parseBlockFileName('Old.lad.xml'), {
    name: 'Old',
    kind: 'xml',
    suffix: 'lad.xml',
    legacy: true,
  });
  assert.equal(parseBlockFileName('FC_Main.s7res'), undefined);
  assert.equal(parseBlockFileName('readme.txt'), undefined);

  const dcl = '{ S7_PreferredLanguage := "LAD" }';
  assert.notEqual(hashBlockContent('sd', dcl, 'res-a'), hashBlockContent('sd', dcl, 'res-b'));
  assert.equal(hashBlockContent('sd', dcl, 'res-a'), hashBlockContent('sd', dcl, 'res-a'));
});

test('拉取按格式写入 .s7dcl+.s7res / .db / .scl / .xml 并记录 kind 与 language', async () => {
  await withTempDir(async (dir) => {
    const dcl = '{ S7_PreferredLanguage := "LAD" }\nFUNCTION "LadBlock" : Void\nNETWORK\nRUNG wire#powerrail\nContact( #A )\nCoil( #Q )\nEND_RUNG\nEND_NETWORK\nEND_FUNCTION\n';
    const res = 'MultiLingualTexts:\n  - id: MLC_1\n    zh-CN: 标题\n';
    const dbSource = 'DATA_BLOCK "DataBlock"\nVAR\n  Flag : Bool;\nEND_VAR\nEND_DATA_BLOCK\n';
    const manifest: Manifest = { projectPath: '', plc: '', blocks: {} };
    const bridge = {
      request: async (method: string) => {
        if (method === 'exportBlocks') {
          return {
            plc: 'PLC_1',
            blocks: [
              { name: 'LadBlock', groupPath: ['Group'], kind: 'sd', language: 'LAD', content: dcl, resourceContent: res, modifiedDate: 'm1' },
              { name: 'DataBlock', groupPath: ['Group'], kind: 'db', language: 'DB', content: dbSource, modifiedDate: 'm2' },
              { name: 'Util', groupPath: ['Group'], kind: 'scl', language: 'SCL', content: 'FUNCTION "Util" : Void\n', modifiedDate: 'm3' },
              { name: 'InstDB', groupPath: ['Group'], kind: 'xml', language: 'DB', content: fixture('db-basic.xml'), modifiedDate: 'm4' },
            ],
          };
        }
        throw new Error(`unexpected method ${method}`);
      },
    } as unknown as BridgeClient;

    const summary = await pullBlocks(bridge, dir, manifest, () => {});
    assert.equal(summary.written, 4);
    assert.equal(fs.readFileSync(path.join(dir, 'blocks', 'Group', 'LadBlock.s7dcl'), 'utf8'), dcl);
    assert.equal(fs.readFileSync(path.join(dir, 'blocks', 'Group', 'LadBlock.s7res'), 'utf8'), res);
    assert.equal(fs.existsSync(path.join(dir, 'blocks', 'Group', 'DataBlock.db')), true);
    assert.equal(fs.existsSync(path.join(dir, 'blocks', 'Group', 'Util.scl')), true);
    assert.equal(fs.existsSync(path.join(dir, 'blocks', 'Group', 'InstDB.xml')), true);

    assert.equal(manifest.blocks['blocks/Group/LadBlock.s7dcl'].kind, 'sd');
    assert.equal(manifest.blocks['blocks/Group/LadBlock.s7dcl'].language, 'LAD');
    assert.equal(
      manifest.blocks['blocks/Group/LadBlock.s7dcl'].hash,
      hashBlockContent('sd', dcl, res)
    );
    assert.equal(manifest.blocks['blocks/Group/DataBlock.db'].kind, 'db');
    assert.equal(manifest.blocks['blocks/Group/Util.scl'].kind, 'scl');
    assert.equal(manifest.blocks['blocks/Group/InstDB.xml'].language, 'DB');
    assert.equal(readManifest(dir).blocks['blocks/Group/LadBlock.s7dcl'].kind, 'sd');
  });
});

test('迁移旧版双后缀 XML 为普通 .xml，并报告目标冲突', () => {
  withTempDir((dir) => {
    const lad = fixture('lad-basic.xml');
    const db = fixture('db-basic.xml');
    const groupDir = path.join(dir, 'blocks', 'Group');
    fs.mkdirSync(groupDir, { recursive: true });
    fs.writeFileSync(path.join(groupDir, 'DemoFC.lad.xml'), lad);
    fs.writeFileSync(path.join(groupDir, 'DemoDB.db.xml'), db);
    fs.writeFileSync(path.join(groupDir, 'Same.lad.xml'), lad);
    fs.writeFileSync(path.join(groupDir, 'Same.xml'), lad);
    fs.writeFileSync(path.join(groupDir, 'Clash.lad.xml'), lad);
    fs.writeFileSync(path.join(groupDir, 'Clash.xml'), db);

    const manifest: Manifest = {
      projectPath: '',
      plc: 'PLC_1',
      blocks: {
        'blocks/Group/DemoFC.lad.xml': { name: 'DemoFC', groupPath: ['Group'], kind: 'xml', hash: sha256(lad), modifiedDate: 'm1' },
        'blocks/Group/DemoDB.db.xml': { name: 'DemoDB', groupPath: ['Group'], kind: 'xml', hash: sha256(db), modifiedDate: 'm2' },
        'blocks/Group/Same.lad.xml': { name: 'Same', groupPath: ['Group'], kind: 'xml', hash: sha256(lad), modifiedDate: 'm3' },
      },
    };
    const result = migrateLegacyBlockFiles(dir, manifest, () => {});

    assert.equal(fs.existsSync(path.join(groupDir, 'DemoFC.lad.xml')), false);
    assert.equal(fs.existsSync(path.join(groupDir, 'DemoFC.xml')), true);
    assert.equal(fs.existsSync(path.join(groupDir, 'DemoDB.xml')), true);
    assert.equal(fs.existsSync(path.join(groupDir, 'Same.lad.xml')), false);
    assert.equal(fs.existsSync(path.join(groupDir, 'Same.xml')), true);
    assert.equal(fs.existsSync(path.join(groupDir, 'Clash.lad.xml')), true);
    assert.equal(fs.existsSync(path.join(groupDir, 'Clash.xml')), true);
    assert.equal(result.conflicts.length, 1);
    assert.match(result.conflicts[0], /Clash/);

    assert.equal(manifest.blocks['blocks/Group/DemoFC.lad.xml'], undefined);
    assert.equal(manifest.blocks['blocks/Group/DemoFC.xml'].language, 'LAD');
    assert.equal(manifest.blocks['blocks/Group/DemoDB.xml'].language, 'DB');
    assert.equal(manifest.blocks['blocks/Group/Same.xml'].language, 'LAD');
  });
});

test('拉取新格式时替换未修改的旧 XML 文件，本地已修改则报告冲突', async () => {
  await withTempDir(async (dir) => {
    const oldXml = fixture('lad-basic.xml');
    const dcl = '{ S7_PreferredLanguage := "LAD" }\nFUNCTION "OldLad" : Void\nNETWORK\nEND_NETWORK\nEND_FUNCTION\n';
    const res = 'MultiLingualTexts:\n';
    const groupDir = path.join(dir, 'blocks', 'Group');
    fs.mkdirSync(groupDir, { recursive: true });
    fs.writeFileSync(path.join(groupDir, 'OldLad.xml'), oldXml);
    fs.writeFileSync(path.join(groupDir, 'Modified.xml'), oldXml);
    const manifest: Manifest = {
      projectPath: '',
      plc: 'PLC_1',
      blocks: {
        'blocks/Group/OldLad.xml': { name: 'OldLad', groupPath: ['Group'], kind: 'xml', language: 'LAD', hash: sha256(oldXml), modifiedDate: 'm1' },
        'blocks/Group/Modified.xml': { name: 'Modified', groupPath: ['Group'], kind: 'xml', language: 'LAD', hash: sha256('original'), modifiedDate: 'm2' },
      },
    };
    const bridge = {
      request: async (method: string) => {
        if (method === 'exportBlocks') {
          return {
            plc: 'PLC_1',
            blocks: [
              { name: 'OldLad', groupPath: ['Group'], kind: 'sd', language: 'LAD', content: dcl, resourceContent: res, modifiedDate: 'm1' },
              { name: 'Modified', groupPath: ['Group'], kind: 'sd', language: 'LAD', content: dcl, resourceContent: res, modifiedDate: 'm2' },
            ],
          };
        }
        throw new Error(`unexpected method ${method}`);
      },
    } as unknown as BridgeClient;

    const summary = await pullBlocks(bridge, dir, manifest, () => {});
    assert.equal(fs.existsSync(path.join(groupDir, 'OldLad.xml')), false);
    assert.equal(fs.existsSync(path.join(groupDir, 'OldLad.s7dcl')), true);
    assert.equal(fs.existsSync(path.join(groupDir, 'OldLad.s7res')), true);
    assert.equal(manifest.blocks['blocks/Group/OldLad.xml'], undefined);
    assert.equal(manifest.blocks['blocks/Group/OldLad.s7dcl'].kind, 'sd');
    // Local changes to the old file are protected.
    assert.equal(fs.existsSync(path.join(groupDir, 'Modified.xml')), true);
    assert.equal(fs.existsSync(path.join(groupDir, 'Modified.s7dcl')), false);
    assert.equal(summary.conflicts.length, 1);
    assert.match(summary.conflicts[0], /Modified\.xml/);
  });
});

test('推送识别 .s7dcl+.s7res，迁移旧文件并发送 resourceContent', async () => {
  await withTempDir(async (dir) => {
    const ladXml = fixture('lad-basic.xml');
    const dcl = '{ S7_PreferredLanguage := "LAD" }\nFUNCTION "NewLad" : Void\nNETWORK\nEND_NETWORK\nEND_FUNCTION\n';
    const res = 'MultiLingualTexts:\n  - id: MLC_1\n    zh-CN: 标题\n';
    const groupDir = path.join(dir, 'blocks', 'Group');
    fs.mkdirSync(groupDir, { recursive: true });
    fs.writeFileSync(path.join(groupDir, 'OldLad.lad.xml'), ladXml);
    const manifest: Manifest = {
      projectPath: '',
      plc: 'PLC_1',
      blocks: {
        'blocks/Group/OldLad.lad.xml': { name: 'OldLad', groupPath: ['Group'], kind: 'xml', hash: sha256(ladXml), modifiedDate: 'm1' },
      },
    };
    const pushed: Array<{ name: string; kind: string; content: string; resourceContent?: string }> = [];
    const bridge = {
      request: async (
        method: string,
        params?: { files?: Array<{ name: string; kind: string; content: string; resourceContent?: string }> }
      ) => {
        if (method === 'listBlocks') {
          return { plc: 'PLC_1', blocks: [] };
        }
        if (method === 'push') {
          for (const file of params?.files ?? []) {
            pushed.push({
              name: file.name,
              kind: file.kind,
              content: file.content,
              resourceContent: file.resourceContent,
            });
          }
          return {
            results: (params?.files ?? []).map((file) => ({
              name: file.name,
              groupPath: ['Group'],
              kind: file.kind,
              ok: true,
            })),
            saved: true,
          };
        }
        throw new Error(`unexpected method ${method}`);
      },
    } as unknown as BridgeClient;

    // 未修改的旧文件只迁移、不推送
    const first = await pushBlocks(bridge, dir, manifest, () => {});
    assert.equal(first.pushed, 0);
    assert.equal(fs.existsSync(path.join(groupDir, 'OldLad.lad.xml')), false);
    assert.equal(fs.existsSync(path.join(groupDir, 'OldLad.xml')), true);
    assert.equal(manifest.blocks['blocks/Group/OldLad.xml'].language, 'LAD');

    // 新增 SD 源文档块，应连同 .s7res 一起推送
    fs.writeFileSync(path.join(groupDir, 'NewLad.s7dcl'), dcl);
    fs.writeFileSync(path.join(groupDir, 'NewLad.s7res'), res);
    const second = await pushBlocks(bridge, dir, manifest, () => {});
    assert.equal(second.pushed, 1);
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].name, 'NewLad');
    assert.equal(pushed[0].kind, 'sd');
    assert.equal(pushed[0].content, dcl);
    assert.equal(pushed[0].resourceContent, res);
    assert.equal(manifest.blocks['blocks/Group/NewLad.s7dcl'].kind, 'sd');
    assert.equal(manifest.blocks['blocks/Group/NewLad.s7dcl'].language, 'LAD');
    assert.equal(
      manifest.blocks['blocks/Group/NewLad.s7dcl'].hash,
      hashBlockContent('sd', dcl, res)
    );
  });
});
