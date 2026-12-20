import * as vscode from 'vscode';
import { NetworkConfigFile, NetworkEditAction } from './config';
import { NetworkViewState, buildNetworkDocument } from './html';

export class NetworkPanel {
  private panel: vscode.WebviewPanel | undefined;
  private config: NetworkConfigFile | undefined;
  private state: NetworkViewState = { activeView: 'network' };
  onEdit: ((action: NetworkEditAction) => void | Promise<void>) | undefined;
  onCommand: ((command: string) => void | Promise<void>) | undefined;

  show(config: NetworkConfigFile, activeView?: 'network' | 'topology', patch: Partial<NetworkViewState> = {}): void {
    this.config = config;
    this.state = { ...this.state, ...patch };
    if (activeView) {
      this.state.activeView = activeView;
    }
    if (!this.panel) {
      const panel = vscode.window.createWebviewPanel(
        'tiaAutomation.networkView',
        '设备和网络',
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true, retainContextWhenHidden: true }
      );
      this.panel = panel;
      panel.onDidDispose(() => {
        if (this.panel === panel) {
          this.panel = undefined;
        }
      });
      panel.webview.onDidReceiveMessage((message: unknown) => {
        if (!message || typeof message !== 'object') {
          return;
        }
        const type = (message as { type?: unknown }).type;
        if (type === 'setView') {
          const view = (message as { view?: unknown }).view;
          if (view === 'network' || view === 'topology') {
            this.state.activeView = view;
            if (this.config) {
              this.update(this.config);
            }
          }
        } else if (type === 'networkCommand') {
          const command = (message as { command?: unknown }).command;
          if (typeof command === 'string') {
            void this.onCommand?.(command);
          }
        } else if (type === 'networkEdit') {
          const action = (message as { action?: unknown }).action as NetworkEditAction | undefined;
          if (action && typeof action === 'object') {
            void this.onEdit?.(action);
          }
        }
      });
    } else {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
    }
    this.render();
  }

  update(config: NetworkConfigFile, patch: Partial<NetworkViewState> = {}): void {
    this.config = config;
    if ('notice' in patch || 'warning' in patch || 'busy' in patch) {
      this.state = {
        ...this.state,
        notice: 'notice' in patch ? patch.notice : this.state.notice,
        warning: 'warning' in patch ? patch.warning : this.state.warning,
        busy: 'busy' in patch ? patch.busy : this.state.busy,
      };
    }
    if (this.panel) {
      this.render();
    }
  }

  setState(patch: Partial<NetworkViewState>): void {
    this.state = { ...this.state, ...patch };
    if (this.panel && this.config) {
      this.render();
    }
  }

  get activeView(): 'network' | 'topology' {
    return this.state.activeView;
  }

  get isOpen(): boolean {
    return Boolean(this.panel);
  }

  private render(): void {
    if (!this.panel || !this.config) {
      return;
    }
    this.panel.title = '设备和网络';
    this.panel.webview.html = buildNetworkDocument(this.config, this.state);
  }

  dispose(): void {
    this.panel?.dispose();
  }
}
