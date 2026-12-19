import * as cp from 'child_process';
import * as fs from 'fs';
import * as vscode from 'vscode';

export class BridgeError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'BridgeError';
  }
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

interface BridgeResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: { code?: string; message?: string };
}

export class BridgeClient {
  private proc?: cp.ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private buffer = '';
  private intentionalStop = false;

  constructor(
    private readonly exePath: string,
    private readonly tiaLocation: string,
    private readonly output: vscode.OutputChannel,
    private readonly onExit: (message: string) => void
  ) {}

  isRunning(): boolean {
    return !!this.proc && this.proc.exitCode === null;
  }

  private ensureStarted(): void {
    if (this.isRunning()) {
      return;
    }

    if (!fs.existsSync(this.exePath)) {
      throw new BridgeError(
        'bridge_missing',
        `未找到桥接程序: ${this.exePath}。请先执行 npm run build 构建 bridge。`
      );
    }

    this.intentionalStop = false;
    const proc = cp.spawn(this.exePath, ['--tia-portal-location', this.tiaLocation], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc = proc;
    this.buffer = '';

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let index = this.buffer.indexOf('\n');
      while (index >= 0) {
        const line = this.buffer.slice(0, index).trim();
        this.buffer = this.buffer.slice(index + 1);
        if (line) {
          this.handleLine(line);
        }
        index = this.buffer.indexOf('\n');
      }
    });

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => {
      this.output.append(`[bridge] ${chunk}`);
    });

    proc.on('error', (error) => {
      this.output.appendLine(`[bridge] 启动失败: ${error.message}`);
      this.failAll(`桥接进程启动失败: ${error.message}`);
    });

    proc.on('exit', (code, signal) => {
      if (this.proc === proc) {
        this.proc = undefined;
      }
      const message = `桥接进程已退出 (code=${code}, signal=${signal})`;
      this.output.appendLine(`[bridge] ${message}`);
      this.failAll(message);
      if (!this.intentionalStop) {
        this.onExit(message);
      }
    });
  }

  private handleLine(line: string): void {
    let response: BridgeResponse;
    try {
      response = JSON.parse(line) as BridgeResponse;
    } catch {
      this.output.appendLine(`[bridge] 无法解析输出: ${line.slice(0, 200)}`);
      return;
    }

    const pending = this.pending.get(response.id);
    if (!pending) {
      return;
    }
    this.pending.delete(response.id);

    if (response.ok) {
      pending.resolve(response.result);
    } else {
      pending.reject(
        new BridgeError(response.error?.code ?? 'bridge_error', response.error?.message ?? '未知错误')
      );
    }
  }

  private failAll(message: string): void {
    for (const pending of this.pending.values()) {
      pending.reject(new BridgeError('bridge_exited', message));
    }
    this.pending.clear();
  }

  request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.ensureStarted();
    const id = this.nextId++;
    const line = JSON.stringify({ id, method, params }) + '\n';

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      try {
        this.proc!.stdin.write(line, 'utf8');
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  stop(): void {
    this.intentionalStop = true;
    this.failAll('已断开连接');
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = undefined;
    }
  }
}
