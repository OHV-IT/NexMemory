import * as vscode from 'vscode';
import { ExtensionController } from './core/ExtensionController';

let controller: ExtensionController | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  controller = new ExtensionController(context);

  const register = (id: string, callback: (...args: unknown[]) => unknown | Thenable<unknown>) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, callback));

  register('nexMemory.openSettings', () => controller?.openSettings());
  register('nexMemory.statusMenu', () => controller?.showStatusMenu());
  register('nexMemory.openOverview', () => controller?.openSettings());
  register('nexMemory.configureConnection', () => controller?.openSettings());
  register('nexMemory.testConnection', () => controller?.testConnection());
  register('nexMemory.setApiKey', () => controller?.setApiKey());
  register('nexMemory.removeApiKey', () => controller?.removeApiKey());
  register('nexMemory.initializeProject', () => controller?.initialize());
  register('nexMemory.redetectProject', () => controller?.initialize());
  register('nexMemory.createBank', () => controller?.createBank());
  register('nexMemory.selectBank', () => controller?.selectBank());
  register('nexMemory.manageBanks', () => controller?.openSettings());
  register('nexMemory.removeProjectMapping', () => controller?.removeProjectMapping());
  register('nexMemory.retainMemory', () => controller?.retainMemory());
  register('nexMemory.recallMemory', () => controller?.recallMemory());
  register('nexMemory.reflect', () => controller?.reflect());
  register('nexMemory.refreshMcp', () => controller?.registerMcp());
  register('nexMemory.runDiagnostics', () => controller?.diagnose());
  register('nexMemory.openLog', () => controller?.openLog());
  register('nexMemory.resetSettings', () => controller?.resetSettings());
  register('nexMemory.openActivity', () => controller?.openSettings('Aktivitätsprotokoll'));
  register('nexMemory.installHooks', () => controller?.installHooks());
  register('nexMemory.removeHooks', () => controller?.removeHooks());
  register('nexMemory.clearActivity', () => controller?.clearActivity());
  register('nexMemory.checkAgentIntegration', () => controller?.checkAgentIntegration());

  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => {
    controller?.watchGit();
    void controller?.initialize();
  }));
  context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => { void controller?.initialize(); }));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(() => controller?.initialize()));
  await controller.start();
}

export function deactivate(): void {
  controller?.dispose();
}
