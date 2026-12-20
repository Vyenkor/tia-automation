import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Manifest, ManifestEntry, blockKey, blockRelPath, hashBlockFiles } from './manifest';
import {
  HmiSoftwareMeta,
  LibraryDescriptor,
  LibraryFolder,
  LibraryItem,
  ProjectObjects,
  isLibraryFolder,
} from './projectObjects';
import { NetworkSnapshot } from './network/config';
import { RemoteMeta } from './sync';

export interface PlcElement {
  type: 'plc';
  name: string;
  model: GroupModel;
}

export interface ProjectElement {
  type: 'project';
  name: string;
  plc: PlcElement;
}

export interface DevicesNetworkElement {
  type: 'devicesNetwork';
  name: string;
}

export type NetworkEntryKey = 'network' | 'topology' | 'config';

export interface NetworkEntryElement {
  type: 'networkEntry';
  key: NetworkEntryKey;
  label: string;
}

export interface GroupElement {
  type: 'group';
  name: string;
  path: string[];
  model: GroupModel;
}

export interface BlockElement {
  type: 'block';
  meta: RemoteMeta;
}

export interface MessageElement {
  type: 'message';
  label: string;
}

export interface FolderElement {
  type: 'folder';
  id: string;
  label: string;
  icon?: string;
  description?: string;
  tooltip?: string;
  contextValue?: string;
  children: TiaTreeNode[];
}

export interface InfoLeafElement {
  type: 'info';
  label: string;
  icon?: string;
  description?: string;
  tooltip?: string;
  contextValue?: string;
}

export type DetailCategory = 'tagTable' | 'watchTable' | 'forceTable' | 'hmiTagTable' | 'hmiScreen';

export interface DetailRequest {
  category: DetailCategory;
  name: string;
  groupPath: string[];
  unitName?: string;
  safetyUnit?: boolean;
  hmiName?: string;
  hmiKind?: string;
}

export interface DetailTableElement {
  type: 'detailTable';
  category: DetailCategory;
  label: string;
  icon: string;
  description?: string;
  tooltip?: string;
  contextValue?: string;
  request: DetailRequest;
}

export type TiaTreeNode =
  | ProjectElement
  | PlcElement
  | DevicesNetworkElement
  | NetworkEntryElement
  | GroupElement
  | BlockElement
  | MessageElement
  | FolderElement
  | InfoLeafElement
  | DetailTableElement;

interface GroupModel {
  groups: Map<string, GroupModel>;
  blocks: RemoteMeta[];
}

interface BlockStatus {
  label: string;
  rel?: string;
  tooltip: string;
}

export type DetailLoader = (request: DetailRequest) => Promise<Array<Record<string, unknown>>>;

export interface TreeDataOptions {
  objects?: ProjectObjects;
  snapshot?: NetworkSnapshot;
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function blockIcon(language: string): string {
  const lang = language.toUpperCase();
  if (lang === 'DB' || lang.endsWith('DB')) {
    return 'database';
  }
  switch (lang) {
    case 'SCL':
      return 'symbol-method';
    case 'STL':
      return 'list-ordered';
    case 'FBD':
      return 'type-hierarchy';
    case 'LAD':
      return 'circuit-board';
    case 'GRAPH':
      return 'git-commit';
    default:
      return 'file-code';
  }
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN');
}

function computeStatus(meta: RemoteMeta, entry: ManifestEntry | undefined, rootPath: string): BlockStatus {
  let rel: string | undefined;
  let abs: string | undefined;
  if (entry) {
    rel = blockRelPath(entry.groupPath, entry.name, entry.kind);
    abs = rootPath ? path.join(rootPath, ...rel.split('/')) : undefined;
  }

  const notExportable = meta.consistent === false && meta.language.toUpperCase() !== 'SCL';
  let label: string;
  if (notExportable) {
    label = '不可导出';
  } else if (!entry || !abs || !fs.existsSync(abs)) {
    label = '未拉取';
  } else {
    const localHash = rootPath ? hashBlockFiles(rootPath, rel!) : undefined;
    if (!localHash || localHash !== entry.hash) {
      label = '本地已修改';
    } else if (entry.modifiedDate !== meta.modifiedDate) {
      label = '远程已修改';
    } else {
      label = '已同步';
    }
  }

  const lines = [
    `名称: ${meta.name}`,
    `语言: ${meta.language}`,
    meta.blockType ? `块类型: ${meta.blockType}` : '',
    `状态: ${label}`,
    `远程修改时间: ${formatDate(meta.modifiedDate)}`,
    `本地文件: ${rel ?? '（尚未拉取）'}`,
  ].filter((line) => line.length > 0);
  if (notExportable) {
    lines.push('块不一致，需先编译 PLC 后重新拉取');
  }

  return { label, rel, tooltip: lines.join('\n') };
}

interface FolderBuild {
  name: string;
  path: string[];
  folders: Map<string, FolderBuild>;
  children: Array<{ order: number; node: TiaTreeNode }>;
}

function buildFolders(
  entries: Array<{ groupPath: string[]; make: () => TiaTreeNode }>,
  idPrefix: string,
  icon: string
): TiaTreeNode[] {
  const root: FolderBuild = { name: '', path: [], folders: new Map(), children: [] };
  for (const entry of entries) {
    let current = root;
    entry.groupPath.forEach((segment, index) => {
      let folder = current.folders.get(segment);
      if (!folder) {
        folder = {
          name: segment,
          path: [...current.path, segment],
          folders: new Map(),
          children: [],
        };
        current.folders.set(segment, folder);
      }
      current = folder;
      void index;
    });
    current.children.push({ order: current.children.length, node: entry.make() });
  }
  const convert = (build: FolderBuild, depth: number): TiaTreeNode[] => {
    const nodes: TiaTreeNode[] = [];
    const folderNames = Array.from(build.folders.values()).sort((a, b) => compareNames(a.name, b.name));
    for (const folder of folderNames) {
      const id = `${idPrefix}:${folder.path.join('/')}`;
      nodes.push({
        type: 'folder',
        id,
        label: folder.name,
        icon,
        contextValue: 'tiaFolder',
        children: convert(folder, depth + 1),
      });
    }
    const children = [...build.children].sort((a, b) => compareNames(nodeLabel(a.node), nodeLabel(b.node)));
    children.forEach((child, index) => nodes.splice(Math.min(index, nodes.length), 0, child.node));
    return nodes;
  };
  return convert(root, 0);
}

function nodeLabel(node: TiaTreeNode): string {
  switch (node.type) {
    case 'block':
      return node.meta.name;
    case 'folder':
      return node.label;
    case 'info':
      return node.label;
    case 'detailTable':
      return node.label;
    case 'message':
      return node.label;
    case 'group':
      return node.name;
    case 'plc':
      return node.name;
    case 'project':
      return node.name;
    default:
      return '';
  }
}

function libraryItemToNode(item: LibraryItem | LibraryFolder, idPrefix: string): TiaTreeNode {
  if (isLibraryFolder(item)) {
    return {
      type: 'folder',
      id: `${idPrefix}:${(item.path ?? [item.name]).join('/')}`,
      label: item.name,
      icon: 'library',
      contextValue: 'tiaLibraryFolder',
      children: (item.items ?? []).map((child, index) => libraryItemToNode(child, `${idPrefix}:${index}`)),
    };
  }
  return {
    type: 'info',
    label: item.name,
    icon: item.kind === 'MasterCopy' ? 'package' : 'symbol-class',
    description: item.kind === 'MasterCopy' ? '主副本' : item.kind === 'Type' ? '类型' : undefined,
  };
}

function libraryToChildren(library: LibraryDescriptor, idPrefix: string): TiaTreeNode[] {
  const children: TiaTreeNode[] = [];
  if (library.typeFolders) {
    children.push(libraryItemToNode(library.typeFolders, `${idPrefix}:types`));
  }
  if (library.masterCopyFolders) {
    children.push(libraryItemToNode(library.masterCopyFolders, `${idPrefix}:masters`));
  }
  if (children.length === 0) {
    children.push({ type: 'message', label: '库中没有可显示的类型或主副本' });
  }
  return children;
}

export class TiaTreeProvider implements vscode.TreeDataProvider<TiaTreeNode> {
  private readonly emitter = new vscode.EventEmitter<TiaTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this.emitter.event;

  private root: ProjectElement | undefined;
  private statuses = new Map<string, BlockStatus>();
  private plcChildren: TiaTreeNode[] = [];
  private rootChildren: TiaTreeNode[] = [];
  private detailLoader: DetailLoader | undefined;
  private detailCache = new Map<string, TiaTreeNode[]>();
  private snapshot: NetworkSnapshot | undefined;

  setDetailLoader(loader: DetailLoader): void {
    this.detailLoader = loader;
  }

  setDisconnected(): void {
    this.root = undefined;
    this.statuses = new Map();
    this.plcChildren = [];
    this.rootChildren = [];
    this.detailCache.clear();
    this.snapshot = undefined;
    this.emitter.fire();
  }

  setData(
    plcName: string,
    blocks: RemoteMeta[],
    manifest: Manifest,
    rootPath: string,
    options: TreeDataOptions = {}
  ): void {
    this.detailCache.clear();
    this.snapshot = options.snapshot;
    const model: GroupModel = { groups: new Map(), blocks: [] };
    const statuses = new Map<string, BlockStatus>();
    const entryByKey = new Map<string, ManifestEntry>();
    for (const entry of Object.values(manifest.blocks)) {
      entryByKey.set(blockKey(entry.groupPath, entry.name), entry);
    }

    for (const meta of blocks) {
      let current = model;
      for (const segment of meta.groupPath) {
        let group = current.groups.get(segment);
        if (!group) {
          group = { groups: new Map(), blocks: [] };
          current.groups.set(segment, group);
        }
        current = group;
      }
      current.blocks.push(meta);

      const key = blockKey(meta.groupPath, meta.name);
      statuses.set(key, computeStatus(meta, entryByKey.get(key), rootPath));
    }

    const projectName = manifest.projectPath ? path.basename(manifest.projectPath) : rootPath ? path.basename(rootPath) : 'TIA 项目';
    const plcNode: PlcElement = {
      type: 'plc',
      name: plcName,
      model,
    };
    this.root = {
      type: 'project',
      name: projectName || 'TIA 项目',
      plc: plcNode,
    };
    this.statuses = statuses;

    const objects = options.objects;
    if (objects) {
      this.plcChildren = this.buildPlcChildren(plcNode, model, objects, blocks);
      this.rootChildren = this.buildRootChildren(objects, options.snapshot);
    } else {
      this.plcChildren = this.blockTreeChildren(model, []);
      this.rootChildren = [{ type: 'devicesNetwork', name: '设备和网络' }];
    }
    this.emitter.fire();
  }

  private blocksModel(blocks: RemoteMeta[]): GroupModel {
    const model: GroupModel = { groups: new Map(), blocks: [] };
    for (const meta of blocks) {
      let current = model;
      for (const segment of meta.groupPath) {
        let group = current.groups.get(segment);
        if (!group) {
          group = { groups: new Map(), blocks: [] };
          current.groups.set(segment, group);
        }
        current = group;
      }
      current.blocks.push(meta);
    }
    return model;
  }

  private blockTreeChildren(model: GroupModel, parentPath: string[]): TiaTreeNode[] {
    const children: TiaTreeNode[] = [];
    const groupNames = Array.from(model.groups.keys()).sort(compareNames);
    for (const name of groupNames) {
      const groupModel = model.groups.get(name);
      if (!groupModel) {
        continue;
      }
      const groupPath = [...parentPath, name];
      children.push({ type: 'group', name, path: groupPath, model: groupModel });
    }
    const blocks = [...model.blocks].sort((a, b) => compareNames(a.name, b.name));
    for (const meta of blocks) {
      children.push({ type: 'block', meta });
    }
    return children;
  }

  private buildPlcChildren(
    plcNode: PlcElement,
    model: GroupModel,
    objects: ProjectObjects,
    blocks: RemoteMeta[]
  ): TiaTreeNode[] {
    const categories: TiaTreeNode[] = [];

    // Program blocks (existing group/block tree with sync status).
    const blockChildren = this.blockTreeChildren(model, []);
    if (blockChildren.length === 0) {
      blockChildren.push({ type: 'message', label: '没有程序块' });
    }
    categories.push({
      type: 'folder',
      id: 'plc:blocks',
      label: '程序块',
      icon: 'symbol-event',
      description: `${blocks.length}`,
      contextValue: 'tiaBlocksCategory',
      children: blockChildren,
    });

    // Tag tables.
    const tagTables = objects.tagTables ?? [];
    const tagChildren = buildFolders(
      tagTables.map((table) => ({
        groupPath: table.groupPath,
        make: (): DetailTableElement => ({
          type: 'detailTable',
          category: 'tagTable',
          label: table.name,
          icon: 'symbol-variable',
          description: `${table.tagCount ?? 0} 个变量${table.isDefault ? ' · 默认' : ''}`,
          tooltip: `变量表 ${[...table.groupPath, table.name].join('/')}\n变量数: ${table.tagCount ?? 0}`,
          contextValue: 'tiaTagTable',
          request: { category: 'tagTable', name: table.name, groupPath: table.groupPath },
        }),
      })),
      'plc:tags',
      'folder'
    );
    categories.push(this.categoryFolder('plc:tagTables', '变量表', 'symbol-variable', tagChildren, `${tagTables.length} 张`));

    // Watch tables.
    const watchTables = objects.watchTables ?? [];
    const watchChildren = buildFolders(
      watchTables.map((table) => ({
        groupPath: table.groupPath,
        make: (): DetailTableElement => ({
          type: 'detailTable',
          category: 'watchTable',
          label: table.name,
          icon: 'eye',
          description: `${table.entryCount ?? 0} 行`,
          contextValue: 'tiaWatchTable',
          request: { category: 'watchTable', name: table.name, groupPath: table.groupPath },
        }),
      })),
      'plc:watch',
      'folder'
    );
    categories.push(this.categoryFolder('plc:watchTables', '监控表', 'eye', watchChildren, `${watchTables.length} 张`));

    // Force tables.
    const forceTables = objects.forceTables ?? [];
    const forceChildren = buildFolders(
      forceTables.map((table) => ({
        groupPath: table.groupPath,
        make: (): DetailTableElement => ({
          type: 'detailTable',
          category: 'forceTable',
          label: table.name,
          icon: 'pin',
          description: `${table.entryCount ?? 0} 行`,
          contextValue: 'tiaForceTable',
          request: { category: 'forceTable', name: table.name, groupPath: table.groupPath },
        }),
      })),
      'plc:force',
      'folder'
    );
    categories.push(this.categoryFolder('plc:forceTables', '强制表', 'pin', forceChildren, `${forceTables.length} 张`));

    // PLC data types (UDT / Struct).
    const types = objects.types ?? [];
    const typeChildren = buildFolders(
      types.map((type) => ({
        groupPath: type.groupPath,
        make: (): InfoLeafElement => ({
          type: 'info',
          label: type.name,
          icon: 'symbol-structure',
          description: type.typeKind ? type.typeKind.replace(/^Plc/, '') : undefined,
          tooltip: `数据类型 ${[...type.groupPath, type.name].join('/')}\n类型: ${type.typeKind ?? ''}\n修改时间: ${formatDate(type.modifiedDate ?? '')}`,
          contextValue: 'tiaType',
        }),
      })),
      'plc:types',
      'folder'
    );
    categories.push(this.categoryFolder('plc:typeCategory', 'PLC 数据类型', 'symbol-structure', typeChildren, `${types.length} 个`));

    // Software units.
    const units = objects.softwareUnits ?? [];
    const unitNodes: TiaTreeNode[] = units.map((unit) => {
      const unitBlockModel = this.blocksModel(unit.blocks);
      const blockChildrenForUnit = this.blockTreeChildren(unitBlockModel, []);
      const unitCategories: TiaTreeNode[] = [
        this.categoryFolder(
          `unit:${unit.name}:blocks`,
          '程序块',
          'symbol-event',
          blockChildrenForUnit.length > 0
            ? blockChildrenForUnit
            : [{ type: 'message', label: '没有程序块' }],
          `${unit.blocks.length}`
        ),
        this.categoryFolder(
          `unit:${unit.name}:types`,
          '数据类型',
          'symbol-structure',
          unit.types.length > 0
            ? unit.types.map((type) => ({
                type: 'info' as const,
                label: type.name,
                icon: 'symbol-structure',
                description: type.typeKind ? type.typeKind.replace(/^Plc/, '') : undefined,
              }))
            : [{ type: 'message', label: '没有数据类型' }],
          `${unit.types.length}`
        ),
        this.categoryFolder(
          `unit:${unit.name}:tags`,
          '变量表',
          'symbol-variable',
          buildFolders(
            unit.tagTables.map((table) => ({
              groupPath: table.groupPath,
              make: (): DetailTableElement => ({
                type: 'detailTable',
                category: 'tagTable',
                label: table.name,
                icon: 'symbol-variable',
                description: `${table.tagCount ?? 0} 个变量`,
                request: {
                  category: 'tagTable',
                  name: table.name,
                  groupPath: table.groupPath,
                  unitName: unit.name,
                  safetyUnit: unit.kind === 'safety',
                },
              }),
            })),
            `unit:${unit.name}:tags`,
            'folder'
          ),
          `${unit.tagTables.length} 张`
        ),
      ];
      return {
        type: 'folder',
        id: `unit:${unit.name}`,
        label: unit.name,
        icon: unit.kind === 'safety' ? 'shield' : 'package',
        description: unit.kind === 'safety' ? '安全单元' : '软件单元',
        tooltip: `软件单元: ${unit.name}（${unit.kind === 'safety' ? '安全单元' : '普通单元'}）`,
        contextValue: 'tiaSoftwareUnit',
        children: unitCategories,
      };
    });
    if (unitNodes.length === 0) {
      unitNodes.push({ type: 'message', label: '没有软件单元' });
    }
    categories.push(this.categoryFolder('plc:units', '软件单元', 'package', unitNodes, `${units.length} 个`));

    // Technology objects.
    const techObjects = objects.technologyObjects ?? [];
    const techNodes = buildFolders(
      techObjects.map((item) => ({
        groupPath: item.groupPath ?? [],
        make: (): InfoLeafElement => ({
          type: 'info',
          label: item.name,
          icon: 'settings-gear',
          description: item.itemKind,
          tooltip: `工艺对象: ${item.name}`,
        }),
      })),
      'plc:tech',
      'folder'
    );
    categories.push(this.categoryFolder('plc:technologyObjects', '工艺对象', 'settings-gear', techNodes, `${techObjects.length} 个`));

    // PLC alarm text lists.
    const alarmLists = objects.alarmTextLists ?? [];
    categories.push(
      this.categoryFolder(
        'plc:alarmTextLists',
        '报警文本列表',
        'comment-discussion',
        alarmLists.length > 0
          ? alarmLists.map((item) => ({
              type: 'info' as const,
              label: item.name,
              icon: 'comment-discussion',
              description: item.kind === 'system' ? '系统' : item.kind === 'user' ? '用户' : undefined,
            }))
          : [{ type: 'message', label: '没有报警文本列表' }],
        `${alarmLists.length} 个`
      )
    );

    // Safety category: safety blocks, tags (via safety tables), safety units.
    categories.push(this.buildSafetyCategory(objects, blocks, units));

    void plcNode;
    return categories;
  }

  private buildSafetyCategory(objects: ProjectObjects, blocks: RemoteMeta[], units: ProjectObjects['softwareUnits']): TiaTreeNode {
    const children: TiaTreeNode[] = [];
    const safetyBlocks = blocks.filter((block) => (block as RemoteMeta & { isSafety?: boolean }).isSafety);
    if (safetyBlocks.length > 0) {
      children.push(
        this.categoryFolder(
          'plc:safety:blocks',
          '安全程序块',
          'shield',
          safetyBlocks.map((meta) => ({ type: 'block' as const, meta })),
          `${safetyBlocks.length}`
        )
      );
    }
    const safetyUnits = (units ?? []).filter((unit) => unit.kind === 'safety');
    for (const unit of safetyUnits) {
      children.push({
        type: 'folder',
        id: `safety-unit:${unit.name}`,
        label: unit.name,
        icon: 'shield',
        description: '安全单元',
        children: unit.blocks.length > 0
          ? unit.blocks.map((block) => ({
              type: 'info' as const,
              label: block.name,
              icon: blockIcon(block.language),
              description: block.language,
            }))
          : [{ type: 'message', label: '没有安全程序块' }],
      });
    }
    const safetyTags = (objects.tagTables ?? []).filter((table) => table.isDefault);
    void safetyTags;
    if (children.length === 0) {
      children.push({ type: 'message', label: '未检测到安全程序或安全单元' });
    }
    return {
      type: 'folder',
      id: 'plc:safety',
      label: '安全程序 (Safety)',
      icon: 'shield',
      children,
    };
  }

  private categoryFolder(
    id: string,
    label: string,
    icon: string,
    children: TiaTreeNode[],
    description?: string
  ): FolderElement {
    return {
      type: 'folder',
      id,
      label,
      icon,
      description,
      tooltip: description ? `${label}（${description}）` : label,
      contextValue: 'tiaCategory',
      children,
    };
  }

  private buildRootChildren(objects: ProjectObjects, snapshot?: NetworkSnapshot): TiaTreeNode[] {
    const children: TiaTreeNode[] = [{ type: 'devicesNetwork', name: '设备和网络' }];
    void snapshot;
    for (const hmi of objects.hmi ?? []) {
      children.push(this.buildHmiNode(hmi));
    }
    const libraryChildren: TiaTreeNode[] = [];
    if (objects.projectLibrary) {
      libraryChildren.push({
        type: 'folder',
        id: 'library:project',
        label: '项目库',
        icon: 'library',
        children: libraryToChildren(objects.projectLibrary, 'library:project'),
      });
    }
    for (const library of objects.globalLibraries ?? []) {
      libraryChildren.push({
        type: 'folder',
        id: `library:global:${library.name}`,
        label: `全局库 · ${library.name}`,
        icon: 'library',
        description: library.path,
        tooltip: library.path ? `${library.name}\n${library.path}` : library.name,
        children: libraryToChildren(library, `library:global:${library.name}`),
      });
    }
    if (libraryChildren.length === 0) {
      libraryChildren.push({ type: 'message', label: '没有项目库或全局库' });
    }
    children.push({
      type: 'folder',
      id: 'libraries',
      label: '库',
      icon: 'library',
      children: libraryChildren,
    });
    return children;
  }

  private buildHmiNode(hmi: HmiSoftwareMeta): FolderElement {
    const screens = buildFolders(
      (hmi.screens ?? []).map((screen) => ({
        groupPath: screen.groupPath ?? [],
        make: (): DetailTableElement => ({
          type: 'detailTable',
          category: 'hmiScreen',
          label: screen.name,
          icon: 'browser',
          request: {
            category: 'hmiScreen',
            name: screen.name,
            groupPath: screen.groupPath ?? [],
            hmiName: hmi.name,
            hmiKind: hmi.kind,
          },
        }),
      })),
      `hmi:${hmi.name}:screens`,
      'folder'
    );
    const tagTables = buildFolders(
      (hmi.tagTables ?? []).map((table) => ({
        groupPath: table.groupPath ?? [],
        make: (): DetailTableElement => ({
          type: 'detailTable',
          category: 'hmiTagTable',
          label: table.name,
          icon: 'symbol-variable',
          description: `${table.tagCount ?? 0} 个变量`,
          request: {
            category: 'hmiTagTable',
            name: table.name,
            groupPath: table.groupPath ?? [],
            hmiName: hmi.name,
            hmiKind: hmi.kind,
          },
        }),
      })),
      `hmi:${hmi.name}:tags`,
      'folder'
    );
    const alarms = (hmi.alarms ?? []).map((alarm) => ({
      type: 'info' as const,
      label: alarm.name,
      icon: 'warning',
      description: alarm.kind,
    }));
    const scripts = (hmi.scripts ?? []).map((script) => ({
      type: 'info' as const,
      label: script.name,
      icon: 'code',
    }));
    const connections = (hmi.connections ?? []).map((connection) => ({
      type: 'info' as const,
      label: connection.name,
      icon: 'plug',
    }));
    return {
      type: 'folder',
      id: `hmi:${hmi.name}`,
      label: `HMI · ${hmi.name}`,
      icon: 'device-mobile',
      description: hmi.kind === 'unified' ? 'WinCC Unified' : '经典 WinCC',
      tooltip: `HMI 软件: ${hmi.name}\n设备: ${hmi.deviceName ?? ''}\n类型: ${hmi.kind === 'unified' ? 'WinCC Unified' : '经典 WinCC'}`,
      contextValue: 'tiaHmi',
      children: [
        this.categoryFolder(`hmi:${hmi.name}:screens`, '画面', 'browser', screens, `${(hmi.screens ?? []).length}`),
        this.categoryFolder(`hmi:${hmi.name}:tags`, '变量表', 'symbol-variable', tagTables, `${(hmi.tagTables ?? []).length}`),
        this.categoryFolder(`hmi:${hmi.name}:alarms`, '报警', 'warning', alarms, `${alarms.length}`),
        this.categoryFolder(`hmi:${hmi.name}:scripts`, '脚本', 'code', scripts, `${scripts.length}`),
        this.categoryFolder(`hmi:${hmi.name}:connections`, '连接', 'plug', connections, `${connections.length}`),
      ],
    };
  }

  refresh(): void {
    this.emitter.fire();
  }

  getTreeItem(node: TiaTreeNode): vscode.TreeItem {
    if (node.type === 'project') {
      const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `project:${node.name}`;
      item.iconPath = new vscode.ThemeIcon('repo');
      item.description = 'TIA 项目';
      item.tooltip = `TIA 项目: ${node.name}`;
      item.contextValue = 'tiaProject';
      return item;
    }

    if (node.type === 'devicesNetwork') {
      const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
      item.id = 'devices-network';
      item.iconPath = new vscode.ThemeIcon('globe');
      item.description = '';
      item.tooltip = '设备和网络（网络视图 / 拓扑视图 / network.json）';
      item.contextValue = 'tiaDevicesNetwork';
      return item;
    }

    if (node.type === 'networkEntry') {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
      item.id = `network-entry:${node.key}`;
      item.iconPath = new vscode.ThemeIcon(
        node.key === 'network' ? 'globe' : node.key === 'topology' ? 'type-hierarchy' : 'json'
      );
      item.tooltip =
        node.key === 'config'
          ? '打开工作区 network/network.json（可编辑后应用到博途）'
          : node.key === 'network'
            ? '打开网络视图（子网、接口节点、IP、IO 系统）'
            : '打开拓扑视图（物理端口连线）';
      item.command = {
        command: 'tia-automation.openNetworkView',
        title: node.label,
        arguments: [node.key],
      };
      return item;
    }

    if (node.type === 'plc') {
      const item = new vscode.TreeItem(`PLC · ${node.name}`, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `plc:${node.name}`;
      item.iconPath = new vscode.ThemeIcon('server');
      item.description = 'PLC';
      item.tooltip = `TIA 项目 PLC: ${node.name}`;
      item.contextValue = 'tiaPlc';
      return item;
    }

    if (node.type === 'group') {
      const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = `group:${node.path.join('/')}`;
      item.iconPath = new vscode.ThemeIcon('folder');
      item.contextValue = 'tiaGroup';
      return item;
    }

    if (node.type === 'block') {
      const meta = node.meta;
      const status = this.statuses.get(blockKey(meta.groupPath, meta.name));
      const item = new vscode.TreeItem(meta.name, vscode.TreeItemCollapsibleState.None);
      item.id = `block:${blockKey(meta.groupPath, meta.name)}`;
      item.iconPath = new vscode.ThemeIcon(blockIcon(meta.language));
      item.description = status?.label;
      item.tooltip = status?.tooltip;
      item.contextValue = 'tiaBlock';
      item.command = {
        command: 'tia-automation.openBlock',
        title: '打开块',
        arguments: [node],
      };
      return item;
    }

    if (node.type === 'folder') {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = node.id;
      if (node.icon) {
        item.iconPath = new vscode.ThemeIcon(node.icon);
      }
      item.description = node.description;
      item.tooltip = node.tooltip ?? node.label;
      item.contextValue = node.contextValue ?? 'tiaFolder';
      return item;
    }

    if (node.type === 'info') {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
      item.iconPath = new vscode.ThemeIcon(node.icon ?? 'info');
      item.description = node.description;
      item.tooltip = node.tooltip ?? node.label;
      item.contextValue = node.contextValue ?? 'tiaInfo';
      return item;
    }

    if (node.type === 'detailTable') {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = `detail:${node.category}:${node.request.hmiName ?? node.request.unitName ?? ''}:${node.request.groupPath.join('/')}:${node.label}`;
      item.iconPath = new vscode.ThemeIcon(node.icon);
      item.description = node.description;
      item.tooltip = node.tooltip ?? node.label;
      item.contextValue = node.contextValue ?? 'tiaDetailTable';
      return item;
    }

    const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
    item.iconPath = new vscode.ThemeIcon('info');
    item.contextValue = 'tiaMessage';
    return item;
  }

  async getChildren(node?: TiaTreeNode): Promise<TiaTreeNode[]> {
    if (!node) {
      return this.root ? [this.root] : [];
    }
    if (node.type === 'project') {
      return [this.rootChildren[0] ?? { type: 'devicesNetwork', name: '设备和网络' }, node.plc, ...this.rootChildren.slice(1)];
    }
    if (node.type === 'devicesNetwork') {
      const children: TiaTreeNode[] = [
        { type: 'networkEntry', key: 'network', label: '网络视图' },
        { type: 'networkEntry', key: 'topology', label: '拓扑视图' },
        { type: 'networkEntry', key: 'config', label: '网络组态 (network.json)' },
      ];
      if (this.snapshot) {
        const devices = this.snapshot.devices ?? [];
        const subnets = this.snapshot.subnets ?? [];
        children.push({
          type: 'folder',
          id: 'hardware:devices',
          label: '设备',
          icon: 'device-desktop',
          description: `${devices.length}`,
          children:
            devices.length > 0
              ? devices.map((device) => ({
                  type: 'info' as const,
                  label: device.displayName || device.name,
                  icon: 'device-desktop',
                  description: device.typeName,
                  tooltip: `设备: ${device.name}\n类型: ${device.typeName}`,
                }))
              : [{ type: 'message' as const, label: '没有设备' }],
        });
        children.push({
          type: 'folder',
          id: 'hardware:subnets',
          label: '子网',
          icon: 'globe',
          description: `${subnets.length}`,
          children:
            subnets.length > 0
              ? subnets.map((subnet) => ({
                  type: 'info' as const,
                  label: subnet.name,
                  icon: 'globe',
                  description: subnet.netType,
                }))
              : [{ type: 'message' as const, label: '没有子网' }],
        });
      }
      return children;
    }
    if (node.type === 'plc') {
      return this.plcChildren.length > 0
        ? this.plcChildren
        : this.blockTreeChildren(node.model, []);
    }
    if (node.type === 'folder') {
      return node.children;
    }
    if (node.type === 'group') {
      const children: TiaTreeNode[] = [];
      const groupNames = Array.from(node.model.groups.keys()).sort(compareNames);
      for (const name of groupNames) {
        const model = node.model.groups.get(name);
        if (!model) {
          continue;
        }
        const groupPath = [...node.path, name];
        children.push({ type: 'group', name, path: groupPath, model });
      }
      const blocks = [...node.model.blocks].sort((a, b) => compareNames(a.name, b.name));
      for (const meta of blocks) {
        children.push({ type: 'block', meta });
      }
      if (children.length === 0) {
        children.push({ type: 'message', label: '没有内容' });
      }
      return children;
    }
    if (node.type === 'detailTable') {
      return this.loadDetail(node);
    }
    return [];
  }

  private async loadDetail(node: DetailTableElement): Promise<TiaTreeNode[]> {
    const cacheKey = `${node.category}:${node.request.hmiName ?? node.request.unitName ?? ''}:${node.request.groupPath.join('/')}:${node.label}`;
    const cached = this.detailCache.get(cacheKey);
    if (cached) {
      return cached;
    }
    if (!this.detailLoader) {
      return [{ type: 'message', label: '尚未连接 TIA 项目，无法读取明细' }];
    }
    let rows: Array<Record<string, unknown>>;
    try {
      rows = await this.detailLoader(node.request);
    } catch (error) {
      return [{ type: 'message', label: `读取失败: ${error instanceof Error ? error.message : String(error)}` }];
    }
    const children: TiaTreeNode[] = rows.map((row) => {
      const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));
      if (node.category === 'tagTable') {
        const comment = text(row.comment);
        return {
          type: 'info',
          label: text(row.name),
          icon: row.isSafety ? 'shield' : 'symbol-field',
          description: [text(row.address), text(row.dataType)].filter(Boolean).join(' · '),
          tooltip: [`名称: ${text(row.name)}`, `地址: ${text(row.address)}`, `类型: ${text(row.dataType)}`, comment ? `注释: ${comment}` : '']
            .filter(Boolean)
            .join('\n'),
        };
      }
      if (node.category === 'watchTable' || node.category === 'forceTable') {
        const extra = node.category === 'forceTable' ? text(row.forceValue) : text(row.modifyValue);
        return {
          type: 'info',
          label: text(row.address) || text(row.name),
          icon: node.category === 'forceTable' ? 'pin' : 'eye',
          description: `${text(row.name)}${extra ? ` · ${extra}` : ''}`,
          tooltip: Object.entries(row)
            .map(([key, value]) => `${key}: ${text(value)}`)
            .join('\n'),
        };
      }
      if (node.category === 'hmiTagTable') {
        return { type: 'info', label: text(row.name), icon: 'symbol-variable' };
      }
      return {
        type: 'info',
        label: text(row.name),
        icon: 'symbol-misc',
        description: text(row.type),
      };
    });
    if (children.length === 0) {
      children.push({ type: 'message', label: '（空）' });
    }
    this.detailCache.set(cacheKey, children);
    return children;
  }
}
