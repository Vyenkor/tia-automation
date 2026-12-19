import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Manifest, ManifestEntry, blockKey, blockRelPath, sha256 } from './manifest';
import { RemoteMeta } from './sync';

export interface PlcElement {
  type: 'plc';
  name: string;
  model: GroupModel;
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

export type TiaTreeNode = PlcElement | GroupElement | BlockElement | MessageElement;

interface GroupModel {
  groups: Map<string, GroupModel>;
  blocks: RemoteMeta[];
}

interface BlockStatus {
  label: string;
  rel?: string;
  tooltip: string;
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function blockIcon(language: string): string {
  const lang = language.toUpperCase();
  if (lang.endsWith('DB')) {
    return 'database';
  }
  if (lang === 'SCL' || lang === 'STL') {
    return 'symbol-method';
  }
  return 'circuit-board';
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN');
}

function computeStatus(
  meta: RemoteMeta,
  entry: ManifestEntry | undefined,
  rootPath: string
): BlockStatus {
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
    let localHash = '';
    try {
      localHash = sha256(fs.readFileSync(abs));
    } catch {
      localHash = '';
    }
    if (localHash !== entry.hash) {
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
    `状态: ${label}`,
    `远程修改时间: ${formatDate(meta.modifiedDate)}`,
    `本地文件: ${rel ?? '（尚未拉取）'}`,
  ];
  if (notExportable) {
    lines.push('块不一致，需先编译 PLC 后重新拉取');
  }

  return { label, rel, tooltip: lines.join('\n') };
}

export class TiaTreeProvider implements vscode.TreeDataProvider<TiaTreeNode> {
  private readonly emitter = new vscode.EventEmitter<TiaTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this.emitter.event;

  private root: PlcElement | undefined;
  private statuses = new Map<string, BlockStatus>();

  setDisconnected(): void {
    this.root = undefined;
    this.statuses = new Map();
    this.emitter.fire();
  }

  setData(plcName: string, blocks: RemoteMeta[], manifest: Manifest, rootPath: string): void {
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

    this.root = { type: 'plc', name: plcName, model };
    this.statuses = statuses;
    this.emitter.fire();
  }

  refresh(): void {
    this.emitter.fire();
  }

  getTreeItem(node: TiaTreeNode): vscode.TreeItem {
    if (node.type === 'plc') {
      const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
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

    const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
    item.iconPath = new vscode.ThemeIcon('info');
    item.contextValue = 'tiaMessage';
    return item;
  }

  getChildren(node?: TiaTreeNode): TiaTreeNode[] {
    if (!node) {
      return this.root ? [this.root] : [];
    }
    if (node.type !== 'plc' && node.type !== 'group') {
      return [];
    }

    const children: TiaTreeNode[] = [];
    const groupNames = Array.from(node.model.groups.keys()).sort(compareNames);
    for (const name of groupNames) {
      const model = node.model.groups.get(name);
      if (!model) {
        continue;
      }
      const groupPath = node.type === 'plc' ? [name] : [...node.path, name];
      children.push({ type: 'group', name, path: groupPath, model });
    }

    const blocks = [...node.model.blocks].sort((a, b) => compareNames(a.name, b.name));
    for (const meta of blocks) {
      children.push({ type: 'block', meta });
    }

    if (children.length === 0) {
      children.push({ type: 'message', label: '没有程序块' });
    }
    return children;
  }
}
