import * as vscode from 'vscode';
import { ConnectionProfile } from '../types';

export class ConfigurationService {
  private readonly config = vscode.workspace.getConfiguration('nexMemory');

  get<T>(key: string, defaultValue: T): T {
    return this.config.get<T>(key, defaultValue);
  }

  getActiveProfile(profiles: ConnectionProfile[]): ConnectionProfile | undefined {
    const id = this.get<string>('activeProfile', 'default');
    return profiles.find((profile) => profile.id === id) ?? profiles[0];
  }

  async update(key: string, value: unknown): Promise<void> {
    await vscode.workspace.getConfiguration('nexMemory').update(key, value, vscode.ConfigurationTarget.Workspace);
  }

  async reset(): Promise<void> {
    for (const key of [
      'enabled', 'activeProfile', 'autoInitialize', 'autoCreateBank', 'autoRegisterMcp',
      'projectDetection', 'fallbackDetection', 'globalMemory.enabled', 'globalMemory.bankId',
      'projectMemory.enabled', 'projectMemory.autoSeed', 'memory.language', 'connection.timeout',
      'connection.maxRetries', 'connection.autoReconnect', 'remote.enabled',
      'security.requireWorkspaceTrust', 'security.secretProtection', 'statusBar.enabled',
      'notifications.enabled', 'logging.level'
    ]) {
      await this.update(key, undefined);
    }
  }
}
