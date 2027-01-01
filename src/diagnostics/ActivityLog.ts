import * as vscode from 'vscode';

export interface ActivityEntry {
  timestamp: string;
  event: string;
  bankId: string;
  operation: 'recall' | 'retain' | 'reflect' | 'context' | 'tool' | 'mcp';
  found?: number;
  tokens?: number;
  responseMs?: number;
  success: boolean;
  error?: string;
  cacheHit?: boolean;
}

export class ActivityLog {
  private entries: ActivityEntry[] = [];
  private readonly key = 'nexMemory.activityLog';

  constructor(private readonly context: vscode.ExtensionContext) {
    this.entries = context.globalState.get<ActivityEntry[]>(this.key, []);
  }

  add(entry: ActivityEntry): void {
    this.entries.unshift(entry);
    this.entries = this.entries.slice(0, 500);
    void this.context.globalState.update(this.key, this.entries);
  }

  getAll(): ActivityEntry[] {
    return [...this.entries];
  }

  clear(): void {
    this.entries = [];
    void this.context.globalState.update(this.key, []);
  }

  dispose(): void {}
}
