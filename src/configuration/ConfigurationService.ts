import * as vscode from 'vscode';
import { ConnectionProfile } from '../types';

export class ConfigurationService {
  get<T>(key: string, defaultValue: T): T {
    const value = vscode.workspace.getConfiguration('nexMemory').get<T>(key, defaultValue);
    if (key === 'recall.budget') {
      return (typeof value === 'string' && (value === 'low' || value === 'mid' || value === 'high') ? value : 'mid') as T;
    }
    return value;
  }

  getActiveProfile(profiles: ConnectionProfile[]): ConnectionProfile | undefined {
    const id = this.get<string>('activeProfile', 'default');
    return profiles.find((profile) => profile.id === id) ?? profiles[0];
  }

  async update(key: string, value: unknown): Promise<void> {
    await vscode.workspace.getConfiguration('nexMemory').update(key, value, vscode.ConfigurationTarget.Workspace);
  }

  async migrateRecallBudget(): Promise<void> {
    const configuration = vscode.workspace.getConfiguration('nexMemory');
    const value = configuration.get<unknown>('recall.budget');
    if (value !== 'low' && value !== 'mid' && value !== 'high') {
      if (typeof configuration.update === 'function') {
        await configuration.update('recall.budget', 'mid', vscode.ConfigurationTarget.Workspace);
      }
    }
  }

  async reset(): Promise<void> {
    for (const key of [
      'enabled', 'activeProfile', 'autoInitialize', 'autoCreateBank', 'autoRegisterMcp',
      'projectDetection', 'fallbackDetection', 'globalMemory.enabled', 'globalMemory.bankId', 'globalMemory.protected',
      'projectMemory.enabled', 'projectMemory.autoSeed', 'memory.language', 'connection.timeout',
      'connection.maxRetries', 'connection.autoReconnect', 'remote.enabled',
      'security.requireWorkspaceTrust', 'security.secretProtection', 'statusBar.enabled',
      'notifications.enabled', 'logging.level',
      'cache.enabled', 'cache.persist', 'cache.autoSync', 'cache.syncOnStart',
      'cache.syncOnProjectChange', 'cache.syncOnSettings', 'cache.backgroundSync',
      'cache.backgroundIntervalSeconds', 'cache.maxAgeDays', 'cache.offlineEnabled',
      'recall.budget', 'recall.maxTokens',
      'mcp.mode',
      'mcp.tools.recall_global', 'mcp.tools.recall_project', 'mcp.tools.recall_all',
      'mcp.tools.retain_global', 'mcp.tools.retain_project', 'mcp.tools.retain_auto',
      'mcp.tools.reflect_global', 'mcp.tools.reflect_project', 'mcp.tools.memory_status'
    ]) {
      await this.update(key, undefined);
    }
  }
}
