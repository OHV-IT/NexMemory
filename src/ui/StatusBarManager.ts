import * as vscode from 'vscode';

export class StatusBarManager {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);

  constructor() {
    this.item.command = 'nexMemory.statusMenu';
  }

  setState(text: string, icon = 'database', tooltip?: string): void {
    this.item.text = `$(${icon}) NexMemory: ${text}`;
    this.item.tooltip = tooltip ?? 'NexMemory';
    this.item.show();
  }
  dispose(): void { this.item.dispose(); }
}
