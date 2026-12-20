import * as vscode from 'vscode';
import { PreviewDocument } from './document';

export interface PreviewTarget {
  kind: 'remote' | 'local';
  build: (notice?: string) => Promise<PreviewDocument> | PreviewDocument;
  /** Re-export and rebuild for remote previews; resolves to the new document. */
  refresh?: () => Promise<PreviewDocument>;
}

export class BlockPreviewPanel {
  private panel: vscode.WebviewPanel | undefined;
  private target: PreviewTarget | undefined;
  private notice: string | undefined;
  private buildToken = 0;
  onOpenBlock: ((name: string) => void | Promise<void>) | undefined;

  show(target: PreviewTarget, document: PreviewDocument, notice?: string): void {
    this.target = target;
    this.notice = notice;
    if (!this.panel) {
      const panel = vscode.window.createWebviewPanel(
        'tiaAutomation.blockPreview',
        document.title,
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true, retainContextWhenHidden: true }
      );
      this.panel = panel;
      panel.onDidDispose(() => {
        if (this.panel === panel) {
          this.panel = undefined;
          this.target = undefined;
          this.notice = undefined;
        }
      });
      panel.webview.onDidReceiveMessage((message: unknown) => {
        if (isRefreshMessage(message)) {
          void this.refresh();
        } else if (isOpenBlockMessage(message)) {
          void this.onOpenBlock?.(message.name);
        }
      });
    } else {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
    }
    this.update(document);
  }

  update(document: PreviewDocument): void {
    if (!this.panel) {
      return;
    }
    this.panel.title = document.title;
    this.panel.webview.html = document.html;
  }

  get currentTarget(): PreviewTarget | undefined {
    return this.target;
  }

  get currentNotice(): string | undefined {
    return this.notice;
  }

  async setNotice(notice: string | undefined): Promise<void> {
    if (!this.panel || !this.target) {
      return;
    }
    this.notice = notice;
    await this.rebuild(notice);
  }

  async reload(): Promise<void> {
    if (!this.target) {
      return;
    }
    await this.rebuild(this.notice);
  }

  async refresh(): Promise<void> {
    if (!this.target?.refresh) {
      return;
    }
    const token = ++this.buildToken;
    try {
      const document = await this.target.refresh();
      if (token === this.buildToken) {
        this.notice = undefined;
        this.update(document);
      }
    } catch {
      if (token === this.buildToken) {
        await this.rebuild('刷新失败，显示的内容可能已过期');
      }
    }
  }

  private async rebuild(notice?: string): Promise<void> {
    if (!this.target) {
      return;
    }
    const target = this.target;
    const token = ++this.buildToken;
    try {
      const document = await target.build(notice);
      if (token === this.buildToken && this.target === target) {
        this.update(document);
      }
    } catch {
      // Keeping the previous rendered document is preferable to a blank panel.
    }
  }

  dispose(): void {
    this.panel?.dispose();
  }
}

function isRefreshMessage(message: unknown): message is { type: 'refresh' } {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as { type?: unknown }).type === 'refresh'
  );
}

function isOpenBlockMessage(message: unknown): message is { type: 'openBlock'; name: string } {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as { type?: unknown }).type === 'openBlock' &&
    typeof (message as { name?: unknown }).name === 'string'
  );
}
