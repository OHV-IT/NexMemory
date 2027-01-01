import * as vscode from 'vscode';

export class Logger {
  readonly channel = vscode.window.createOutputChannel('NexMemory');

  private write(level: string, message: string): void {
    const stamp = new Date().toISOString();
    this.channel.appendLine(`[${stamp}] [${level}] ${message.replace(/(api[-_]?key|authorization|bearer)\s*[=:]\s*\S+/gi, '$1=[geschützt]')}`);
  }
  info(message: string): void { this.write('INFO', message); }
  warn(message: string): void { this.write('WARN', message); }
  error(message: string): void { this.write('ERROR', message); }
  debug(message: string): void { this.write('DEBUG', message); }
  trace(message: string): void { this.write('TRACE', message); }
  dispose(): void { this.channel.dispose(); }
}
