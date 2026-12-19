import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { BridgeClient } from './bridge';
import { CompileResult, applyCompileResult } from './diagnostics';
import { blockKey, blockRelPath, readManifest, writeManifest } from './manifest';
import {
  buildErrorDocument,
  buildPreviewFromSource,
  buildPreviewFromXml,
  PreviewDocument,
} from './preview/document';
import { BlockPreviewPanel, PreviewTarget } from './preview/panel';
import { Diagnostic as BlockDiagnostic } from './simaticml/model';
import { validateBlockXml } from './simaticml/validate';
import {
  ListBlocksResponse,
  RemoteBlock,
  RemoteMeta,
  exportSingleBlock,
  fetchRemoteBlock,
  pullBlocks,
  pushBlocks,
} from './sync';
import { BlockElement, TiaTreeProvider } from './tree';

type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

const DEFAULT_TIA_LOCATION = 'D:\\TIAV21\\Portal V21';

let deactivateHook: (() => Promise<void>) | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const hello = vscode.commands.registerCommand('tia-automation.hello', () => {
    vscode.window.showInformationMessage('Hello from tiaAutomation!');
  });
  context.subscriptions.push(hello);

  const output = vscode.window.createOutputChannel('TIA Automation');
  const diagnostics = vscode.languages.createDiagnosticCollection('tiaAutomation');
  const blockDiagnostics = vscode.languages.createDiagnosticCollection('tiaAutomationBlock');
  const previewPanel = new BlockPreviewPanel();
  let localPreviewPath: string | undefined;
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  const treeProvider = new TiaTreeProvider();
  const treeView = vscode.window.createTreeView('tiaAutomation.explorer', {
    treeDataProvider: treeProvider,
    showCollapseAll: true,
  });

  let state: ConnectionState = 'disconnected';
  let selectedPlc = '';
  let availablePlcs: string[] = [];
  let currentProjectPath = '';
  let remoteBlocks: RemoteMeta[] = [];
  let lastError = '';
  let bridge: BridgeClient | undefined;

  const log = (line: string) => output.appendLine(line);
  const formatError = (error: unknown) => (error instanceof Error ? error.message : String(error));

  const updateStatusBar = () => {
    switch (state) {
      case 'connected':
        statusBar.text = `$(check) TIA: 已连接 · ${selectedPlc}`;
        statusBar.tooltip = '点击打开操作菜单（拉取 / 推送 / 同步并编译 / 切换 PLC / 断开）';
        statusBar.command = 'tia-automation.statusBarClick';
        break;
      case 'connecting':
        statusBar.text = '$(sync~spin) TIA: 连接中…';
        statusBar.tooltip = '正在打开 TIA Portal 项目（首次启动可能需要一分钟）';
        statusBar.command = 'tia-automation.statusBarClick';
        break;
      case 'error':
        statusBar.text = '$(error) TIA: 连接失败';
        statusBar.tooltip = `${lastError}\n点击重试连接`;
        statusBar.command = 'tia-automation.connect';
        break;
      default:
        statusBar.text = '$(plug) TIA: 未连接';
        statusBar.tooltip = '点击连接 TIA Portal 项目';
        statusBar.command = 'tia-automation.connect';
        break;
    }
    statusBar.show();
    void vscode.commands.executeCommand('setContext', 'tiaAutomation.state', state);
  };

  const getBridge = (): BridgeClient => {
    if (!bridge) {
      const config = vscode.workspace.getConfiguration('tiaAutomation');
      const tiaLocation = config.get<string>('tiaPortalLocation') || DEFAULT_TIA_LOCATION;
      const exePath = path.join(context.extensionPath, 'bin', 'TiaAutomation.Bridge.exe');
      bridge = new BridgeClient(exePath, tiaLocation, output, (message) => {
        if (state === 'connected' || state === 'connecting') {
          const wasConnected = state === 'connected';
          state = 'error';
          lastError = message;
          selectedPlc = '';
          availablePlcs = [];
          remoteBlocks = [];
          updateStatusBar();
          updateTree();
          if (wasConnected && previewPanel.currentTarget?.kind === 'remote') {
            void previewPanel.setNotice('已断开连接，内容可能过期');
          }
        }
      });
    }
    return bridge;
  };

  const updateTree = (): void => {
    if (state === 'connected') {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const manifest = root ? readManifest(root) : { projectPath: '', plc: '', blocks: {} };
      treeProvider.setData(selectedPlc, remoteBlocks, manifest, root ?? '');
    } else {
      treeProvider.setDisconnected();
    }
  };

  const refreshRemoteBlocks = async (): Promise<void> => {
    const response = await getBridge().request<ListBlocksResponse>('listBlocks');
    remoteBlocks = response.blocks;
    if (response.plc) {
      selectedPlc = response.plc;
    }
    log(`[tree] 已读取 ${remoteBlocks.length} 个程序块`);
    updateTree();
  };

  const safeRefreshRemoteBlocks = async (): Promise<void> => {
    try {
      await refreshRemoteBlocks();
    } catch (error) {
      log(`[tree] 刷新失败: ${formatError(error)}`);
    }
  };

  const requireWorkspace = (): string | undefined => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      vscode.window.showErrorMessage('请先在 VS Code 中打开一个工作区文件夹');
      return undefined;
    }
    return folder.uri.fsPath;
  };

  const requireConnected = (): boolean => {
    if (state !== 'connected') {
      vscode.window.showWarningMessage('尚未连接 TIA 项目，请先点击底部状态栏连接');
      return false;
    }
    return true;
  };

  const workspaceRoot = (): string | undefined => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

  const isInBlocksFolder = (fsPath: string): boolean => {
    const root = workspaceRoot();
    if (!root) {
      return false;
    }
    const relative = path.relative(root, fsPath);
    return relative === 'blocks' || relative.startsWith('blocks' + path.sep);
  };

  const isBlockXmlPath = (fsPath: string): boolean =>
    isInBlocksFolder(fsPath) && path.extname(fsPath).toLowerCase() === '.xml';

  const relativePathLabel = (fsPath: string): string => {
    const root = workspaceRoot();
    if (root) {
      const relative = path.relative(root, fsPath);
      if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
        return relative.split(path.sep).join('/');
      }
    }
    return path.basename(fsPath);
  };

  const resolveEditorUri = (arg?: unknown): vscode.Uri | undefined => {
    if (arg && typeof arg === 'object' && 'fsPath' in arg && 'scheme' in arg) {
      return arg as vscode.Uri;
    }
    return vscode.window.activeTextEditor?.document.uri;
  };

  const applyValidationDiagnostics = (uri: vscode.Uri, items: BlockDiagnostic[]): void => {
    const converted = items.map((item) => {
      const line = Math.max(0, item.line - 1);
      const column = Math.max(0, item.column - 1);
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(line, column, line, column + 1),
        item.message,
        item.severity === 'error'
          ? vscode.DiagnosticSeverity.Error
          : vscode.DiagnosticSeverity.Warning
      );
      diagnostic.source = 'TIA Automation';
      return diagnostic;
    });
    blockDiagnostics.set(uri, converted);
  };

  const validateActiveBlock = async (arg?: unknown): Promise<void> => {
    const uri = resolveEditorUri(arg);
    if (!uri || uri.scheme !== 'file') {
      vscode.window.showWarningMessage('请先打开工作区 blocks/ 下的块 XML 文件');
      return;
    }
    if (!isBlockXmlPath(uri.fsPath)) {
      vscode.window.showWarningMessage('「TIA: 校验块」仅适用于工作区 blocks/ 下的 .xml 块文件');
      return;
    }
    try {
      const activeDocument = vscode.window.activeTextEditor?.document;
      const text =
        activeDocument && activeDocument.uri.fsPath === uri.fsPath
          ? activeDocument.getText()
          : fs.readFileSync(uri.fsPath, 'utf8');
      const items = validateBlockXml(text);
      applyValidationDiagnostics(uri, items);
      const errors = items.filter((item) => item.severity === 'error').length;
      const warnings = items.length - errors;
      if (errors > 0) {
        vscode.window.showErrorMessage(`校验失败：${errors} 个错误，${warnings} 个警告（详见「问题」面板）`);
      } else if (warnings > 0) {
        vscode.window.showWarningMessage(`校验通过，但有 ${warnings} 个警告（详见「问题」面板）`);
      } else {
        vscode.window.showInformationMessage('校验通过：未发现问题');
      }
    } catch (error) {
      vscode.window.showErrorMessage(`校验块失败: ${formatError(error)}`);
    }
  };

  const renderRemoteDocument = (
    meta: RemoteMeta,
    plcName: string,
    block: RemoteBlock,
    notice: string | undefined,
    stale: boolean
  ): PreviewDocument => {
    const pathLabel = [...meta.groupPath, meta.name].join('/');
    const sourceLabel = `PLC ${plcName} · ${pathLabel}${stale ? '（上次导出，可能已过期）' : '（实时导出）'}`;
    if (block.kind === 'scl') {
      return buildPreviewFromSource(block.content ?? '', 'scl', {
        name: block.name,
        sourceLabel,
        notice,
        canRefresh: true,
      });
    }
    return buildPreviewFromXml(block.content ?? '', {
      name: block.name,
      sourceLabel,
      notice,
      canRefresh: true,
    });
  };

  const createRemoteTarget = (meta: RemoteMeta): PreviewTarget => {
    const plcName = selectedPlc;
    let cached: RemoteBlock | undefined;
    return {
      kind: 'remote',
      build: async (notice?: string) => {
        if (notice !== undefined && cached) {
          return renderRemoteDocument(meta, plcName, cached, notice, true);
        }
        const block = await fetchRemoteBlock(getBridge(), meta.name, meta.groupPath);
        cached = block;
        return renderRemoteDocument(meta, plcName, block, notice, false);
      },
      refresh: async () => {
        const block = await fetchRemoteBlock(getBridge(), meta.name, meta.groupPath);
        cached = block;
        return renderRemoteDocument(meta, plcName, block, undefined, false);
      },
    };
  };

  const openRemotePreview = async (meta: RemoteMeta, allowCompileRetry: boolean): Promise<void> => {
    const target = createRemoteTarget(meta);
    try {
      output.show(true);
      log(`[browse] 实时导出块 ${meta.name}…`);
      const document = await target.build();
      localPreviewPath = undefined;
      previewPanel.show(target, document);
      log(`[browse] 已渲染块 ${meta.name}`);
    } catch (error) {
      const message = formatError(error);
      log(`[browse] 浏览块 ${meta.name} 失败: ${message}`);
      const sourceLabel = `PLC ${selectedPlc} · ${[...meta.groupPath, meta.name].join('/')}`;
      localPreviewPath = undefined;
      previewPanel.show(
        target,
        buildErrorDocument(meta.name, `浏览块失败：${message}`, { sourceLabel, canRefresh: true })
      );
      if (allowCompileRetry) {
        const choice = await vscode.window.showErrorMessage(
          `浏览块 ${meta.name} 失败: ${message}`,
          '编译后重试'
        );
        if (choice === '编译后重试') {
          const compiled = await compile();
          if (compiled && state === 'connected') {
            await openRemotePreview(meta, false);
          }
        }
      } else {
        vscode.window.showErrorMessage(`浏览块 ${meta.name} 失败: ${message}`);
      }
    }
  };

  const browseBlock = async (element?: BlockElement): Promise<void> => {
    if (!element || element.type !== 'block') {
      return;
    }
    if (!requireConnected()) {
      return;
    }
    await openRemotePreview(element.meta, true);
  };

  const buildLocalDocument = (fsPath: string, notice?: string): PreviewDocument => {
    const text = fs.readFileSync(fsPath, 'utf8');
    const ext = path.extname(fsPath).toLowerCase();
    const name = path.basename(fsPath, ext);
    const sourceLabel = relativePathLabel(fsPath);
    if (ext === '.scl') {
      return buildPreviewFromSource(text, 'scl', { name, sourceLabel, notice });
    }
    if (ext === '.db') {
      return buildPreviewFromSource(text, 's7db', { name, sourceLabel, notice });
    }
    return buildPreviewFromXml(text, { name, sourceLabel, notice });
  };

  const browseBlockFile = async (arg?: unknown): Promise<void> => {
    const uri = resolveEditorUri(arg);
    if (!uri || uri.scheme !== 'file') {
      vscode.window.showWarningMessage('请先打开工作区 blocks/ 下的块文件');
      return;
    }
    const fsPath = uri.fsPath;
    if (!isInBlocksFolder(fsPath)) {
      vscode.window.showWarningMessage('「浏览块」仅适用于工作区 blocks/ 目录下的块文件');
      return;
    }
    const ext = path.extname(fsPath).toLowerCase();
    if (ext !== '.xml' && ext !== '.scl' && ext !== '.db') {
      vscode.window.showWarningMessage('仅支持浏览 .xml / .scl / .db 块文件');
      return;
    }
    try {
      const target: PreviewTarget = {
        kind: 'local',
        build: (notice?: string) => buildLocalDocument(fsPath, notice),
      };
      const document = await target.build();
      localPreviewPath = fsPath;
      previewPanel.show(target, document);
    } catch (error) {
      const message = formatError(error);
      log(`[browse] 打开本地块失败 ${fsPath}: ${message}`);
      vscode.window.showErrorMessage(`浏览块失败: ${message}`);
    }
  };

  const connect = async (): Promise<void> => {
    if (state === 'connecting' || state === 'connected') {
      return;
    }

    state = 'connecting';
    lastError = '';
    updateStatusBar();

    try {
      const result = await getBridge().request<{
        projectPath: string;
        plcs: string[];
        selectedPlc: string;
      }>('connect');

      availablePlcs = result.plcs;
      selectedPlc = result.selectedPlc;
      currentProjectPath = result.projectPath;

      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (root) {
        const manifest = readManifest(root);
        manifest.projectPath = result.projectPath;
        manifest.plc = selectedPlc;
        writeManifest(root, manifest);
      }

      const listResponse = await getBridge().request<ListBlocksResponse>('listBlocks');
      remoteBlocks = listResponse.blocks;
      if (listResponse.plc) {
        selectedPlc = listResponse.plc;
      }

      state = 'connected';
      updateStatusBar();
      updateTree();
      output.show(true);
      log(`[connect] 已连接已打开的博途项目: ${result.projectPath}，PLC: ${selectedPlc}，已读取 ${remoteBlocks.length} 个程序块`);
      vscode.window.showInformationMessage(
        `已连接博途项目，PLC: ${selectedPlc}（${remoteBlocks.length} 个程序块）`
      );
    } catch (error) {
      state = 'error';
      lastError = formatError(error);
      remoteBlocks = [];
      updateStatusBar();
      updateTree();
      log(`[connect] 失败: ${lastError}`);
      vscode.window.showErrorMessage(`连接 TIA 项目失败: ${lastError}`);
    }
  };

  const disconnect = async (): Promise<void> => {
    if (state === 'disconnected') {
      return;
    }
    try {
      if (bridge?.isRunning()) {
        await bridge.request('disconnect');
      }
    } catch (error) {
      log(`[disconnect] ${formatError(error)}`);
    }
    bridge?.stop();
    state = 'disconnected';
    selectedPlc = '';
    availablePlcs = [];
    remoteBlocks = [];
    lastError = '';
    diagnostics.clear();
    updateStatusBar();
    updateTree();
    log('[disconnect] 已断开连接');
    if (previewPanel.currentTarget?.kind === 'remote') {
      void previewPanel.setNotice('已断开连接，内容可能过期');
    }
  };

  const selectPlc = async (): Promise<void> => {
    if (!requireConnected()) {
      return;
    }
    if (availablePlcs.length <= 1) {
      vscode.window.showInformationMessage('当前项目只有一个 PLC');
      return;
    }
    const picked = await vscode.window.showQuickPick(
      availablePlcs.map((name) => ({ label: name, picked: name === selectedPlc })),
      { placeHolder: '选择要绑定的 PLC' }
    );
    if (!picked || picked.label === selectedPlc) {
      return;
    }
    try {
      await getBridge().request('selectPlc', { plcName: picked.label });
      selectedPlc = picked.label;
      updateStatusBar();
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (root) {
        const manifest = readManifest(root);
        manifest.plc = selectedPlc;
        manifest.blocks = {};
        writeManifest(root, manifest);
      }
      await refreshRemoteBlocks();
      vscode.window.showInformationMessage(`已切换到 PLC: ${selectedPlc}`);
    } catch (error) {
      vscode.window.showErrorMessage(`切换 PLC 失败: ${formatError(error)}`);
    }
  };

  const pull = async (): Promise<boolean> => {
    const root = requireWorkspace();
    if (!root || !requireConnected()) {
      return false;
    }
    try {
      output.show(true);
      log('[pull] 开始拉取…');
      const manifest = readManifest(root);
      manifest.projectPath = currentProjectPath;
      manifest.plc = selectedPlc;
      const summary = await pullBlocks(getBridge(), root, manifest, log);
      const message =
        `拉取完成：写入 ${summary.written}，未变化 ${summary.unchanged}，` +
        `冲突 ${summary.conflicts.length}，跳过 ${summary.skipped.length}`;
      log(`[pull] ${message}`);
      summary.conflicts.forEach((item) => log(`[pull] 冲突: ${item}`));
      summary.skipped.forEach((item) => log(`[pull] 跳过: ${item}`));
      updateTree();

      if (summary.skipped.length > 0) {
        void vscode.window
          .showWarningMessage(`${message}（详情见输出面板）`, '编译后重新拉取')
          .then(async (choice) => {
            if (choice === '编译后重新拉取') {
              const compiled = await compile();
              if (compiled && state === 'connected') {
                await pull();
              }
            }
          });
      } else if (summary.conflicts.length > 0) {
        vscode.window.showWarningMessage(`${message}（详情见输出面板）`);
      } else {
        vscode.window.showInformationMessage(message);
      }
      return true;
    } catch (error) {
      log(`[pull] 失败: ${formatError(error)}`);
      vscode.window.showErrorMessage(`拉取失败: ${formatError(error)}`);
      return false;
    }
  };

  const push = async (): Promise<boolean> => {
    const root = requireWorkspace();
    if (!root || !requireConnected()) {
      return false;
    }
    try {
      output.show(true);
      log('[push] 开始推送…');
      const manifest = readManifest(root);
      manifest.projectPath = currentProjectPath;
      manifest.plc = selectedPlc;
      const summary = await pushBlocks(getBridge(), root, manifest, log);
      const message =
        `推送完成：推送 ${summary.pushed}，未变化 ${summary.unchanged}，` +
        `冲突 ${summary.conflicts.length}，失败 ${summary.failed.length}`;
      log(`[push] ${message}`);
      summary.conflicts.forEach((item) => log(`[push] 冲突: ${item}`));
      summary.failed.forEach((item) => log(`[push] 失败: ${item}`));
      if (summary.saveError) {
        log(`[push] 保存项目失败: ${summary.saveError}`);
      }
      await safeRefreshRemoteBlocks();

      if (summary.conflicts.length > 0 || summary.failed.length > 0 || summary.saveError) {
        vscode.window.showWarningMessage(`${message}（详情见输出面板）`);
      } else {
        vscode.window.showInformationMessage(message);
      }
      return true;
    } catch (error) {
      log(`[push] 失败: ${formatError(error)}`);
      vscode.window.showErrorMessage(`推送失败: ${formatError(error)}`);
      return false;
    }
  };

  const compile = async (): Promise<boolean> => {
    const root = requireWorkspace();
    if (!root || !requireConnected()) {
      return false;
    }
    try {
      output.show(true);
      log('[compile] 开始编译…');
      const result = await getBridge().request<CompileResult>('compile');
      const manifest = readManifest(root);
      applyCompileResult(root, manifest, result, diagnostics, log);
      const message =
        `编译${isSuccess(result) ? '成功' : result.errorCount > 0 ? '失败' : '完成'}：` +
        `${result.state}（错误 ${result.errorCount}，警告 ${result.warningCount}）`;
      log(`[compile] ${message}`);
      if (result.saveError) {
        log(`[compile] 保存项目失败: ${result.saveError}`);
      }
      await safeRefreshRemoteBlocks();

      if (result.errorCount > 0 || /error/i.test(result.state)) {
        vscode.window.showErrorMessage(message);
      } else if (result.warningCount > 0 || /warning/i.test(result.state)) {
        vscode.window.showWarningMessage(message);
      } else {
        vscode.window.showInformationMessage(message);
      }
      return true;
    } catch (error) {
      log(`[compile] 失败: ${formatError(error)}`);
      vscode.window.showErrorMessage(`编译失败: ${formatError(error)}`);
      return false;
    }
  };

  const openLocalFile = async (abs: string): Promise<void> => {
    await vscode.window.showTextDocument(vscode.Uri.file(abs), { preview: false });
  };

  const exportBlockAndUpdate = async (
    meta: RemoteMeta,
    openAfterExport: boolean,
    allowCompileRetry: boolean
  ): Promise<boolean> => {
    const root = requireWorkspace();
    if (!root || !requireConnected()) {
      return false;
    }
    try {
      output.show(true);
      const manifest = readManifest(root);
      const outcome = await exportSingleBlock(
        getBridge(),
        root,
        manifest,
        meta.name,
        meta.groupPath,
        log
      );
      if (outcome.status === 'conflict') {
        vscode.window.showWarningMessage(outcome.message);
        return false;
      }
      if (outcome.status === 'error') {
        log(`[pull] 拉取块失败 ${meta.name}: ${outcome.message}`);
        if (allowCompileRetry) {
          const choice = await vscode.window.showErrorMessage(
            `拉取块 ${meta.name} 失败: ${outcome.message}`,
            '编译后重试'
          );
          if (choice === '编译后重试') {
            const compiled = await compile();
            if (compiled && state === 'connected') {
              return exportBlockAndUpdate(meta, openAfterExport, false);
            }
          }
        } else {
          vscode.window.showErrorMessage(`拉取块 ${meta.name} 失败: ${outcome.message}`);
        }
        return false;
      }

      updateTree();
      if (openAfterExport && outcome.abs) {
        await openLocalFile(outcome.abs);
      }
      return true;
    } catch (error) {
      log(`[pull] 拉取块失败: ${formatError(error)}`);
      vscode.window.showErrorMessage(`拉取块失败: ${formatError(error)}`);
      return false;
    }
  };

  const openBlock = async (element?: BlockElement): Promise<void> => {
    if (!element || element.type !== 'block') {
      return;
    }
    const root = requireWorkspace();
    if (!root || !requireConnected()) {
      return;
    }
    const meta = element.meta;
    const manifest = readManifest(root);
    const entryKey = blockKey(meta.groupPath, meta.name);
    const entry = Object.values(manifest.blocks).find(
      (item) => blockKey(item.groupPath, item.name) === entryKey
    );
    const expectedKind = meta.language.toUpperCase() === 'SCL' ? 'scl' : 'xml';
    const rel = entry
      ? blockRelPath(entry.groupPath, entry.name, entry.kind)
      : blockRelPath(meta.groupPath, meta.name, expectedKind);
    const abs = path.join(root, ...rel.split('/'));
    if (fs.existsSync(abs)) {
      await openLocalFile(abs);
      return;
    }
    await exportBlockAndUpdate(meta, true, true);
  };

  const pullBlock = async (element?: BlockElement): Promise<void> => {
    if (!element || element.type !== 'block') {
      return;
    }
    if (await exportBlockAndUpdate(element.meta, false, true)) {
      vscode.window.showInformationMessage(`已拉取块: ${element.meta.name}`);
    }
  };

  const refreshTree = async (): Promise<void> => {
    if (state !== 'connected') {
      updateTree();
      return;
    }
    try {
      output.show(true);
      await refreshRemoteBlocks();
    } catch (error) {
      log(`[tree] 刷新失败: ${formatError(error)}`);
      vscode.window.showErrorMessage(`刷新资源树失败: ${formatError(error)}`);
    }
  };

  const syncAndCompile = async (): Promise<void> => {
    await push();
    if (state === 'connected') {
      await compile();
    }
  };

  const statusBarClick = async (): Promise<void> => {
    if (state !== 'connected') {
      await connect();
      return;
    }

    type Action = 'pull' | 'push' | 'syncAndCompile' | 'selectPlc' | 'disconnect';
    const items: Array<vscode.QuickPickItem & { action: Action }> = [
      { label: '$(cloud-download) 拉取', description: '博途 → 工作区', action: 'pull' },
      { label: '$(cloud-upload) 推送', description: '工作区 → 博途', action: 'push' },
      { label: '$(gear) 同步并编译', description: '推送后编译整个 PLC', action: 'syncAndCompile' },
      { label: '$(list-flat) 切换 PLC', description: selectedPlc, action: 'selectPlc' },
      { label: '$(debug-disconnect) 断开', description: '', action: 'disconnect' },
    ];
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: `TIA 已连接 · ${selectedPlc}`,
    });
    if (!picked) {
      return;
    }

    switch (picked.action) {
      case 'pull':
        await pull();
        break;
      case 'push':
        await push();
        break;
      case 'syncAndCompile':
        await syncAndCompile();
        break;
      case 'selectPlc':
        await selectPlc();
        break;
      case 'disconnect':
        await disconnect();
        break;
    }
  };

  context.subscriptions.push(
    statusBar,
    output,
    diagnostics,
    blockDiagnostics,
    treeView,
    previewPanel,
    vscode.commands.registerCommand('tia-automation.statusBarClick', statusBarClick),
    vscode.commands.registerCommand('tia-automation.connect', connect),
    vscode.commands.registerCommand('tia-automation.disconnect', disconnect),
    vscode.commands.registerCommand('tia-automation.selectPlc', selectPlc),
    vscode.commands.registerCommand('tia-automation.pull', pull),
    vscode.commands.registerCommand('tia-automation.push', push),
    vscode.commands.registerCommand('tia-automation.compile', compile),
    vscode.commands.registerCommand('tia-automation.syncAndCompile', syncAndCompile),
    vscode.commands.registerCommand('tia-automation.refreshTree', refreshTree),
    vscode.commands.registerCommand('tia-automation.openBlock', openBlock),
    vscode.commands.registerCommand('tia-automation.pullBlock', pullBlock),
    vscode.commands.registerCommand('tia-automation.browseBlock', browseBlock),
    vscode.commands.registerCommand('tia-automation.browseBlockFile', browseBlockFile),
    vscode.commands.registerCommand('tia-automation.validateBlock', validateActiveBlock),
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (document.uri.scheme !== 'file') {
        return;
      }
      const fsPath = document.uri.fsPath;
      if (isBlockXmlPath(fsPath)) {
        applyValidationDiagnostics(document.uri, validateBlockXml(document.getText()));
      }
      if (localPreviewPath === fsPath && previewPanel.currentTarget?.kind === 'local') {
        void previewPanel.reload();
      }
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      if (document.uri.scheme === 'file' && isBlockXmlPath(document.uri.fsPath)) {
        blockDiagnostics.delete(document.uri);
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('tiaAutomation.tiaPortalLocation') && state === 'disconnected') {
        bridge?.stop();
        bridge = undefined;
      }
    })
  );

  updateStatusBar();

  deactivateHook = async () => {
    await disconnect();
    previewPanel.dispose();
    bridge?.stop();
  };
}

function isSuccess(result: CompileResult): boolean {
  return result.errorCount === 0 && !/error/i.test(result.state);
}

export async function deactivate(): Promise<void> {
  await deactivateHook?.();
  deactivateHook = undefined;
}
