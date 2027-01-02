import * as vscode from 'vscode';
import { ConnectionProfile, ProjectInfo } from '../types';

export class McpDefinitionProvider implements vscode.McpServerDefinitionProvider {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeMcpServerDefinitions = this.emitter.event;
  private profiles: ConnectionProfile[] = [];
  private projects: ProjectInfo[] = [];
  private secretHeaders: Record<string, Record<string, string>> = {};
  private activeId: string | undefined;
  private globalBankId = 'global';
  private mode: 'central' | 'separate' | 'disabled' = 'central';
  private centralUrl: string | undefined;

  setState(profiles: ConnectionProfile[], projects: ProjectInfo[], secretHeaders?: Record<string, Record<string, string>>, activeId?: string, globalBankId = 'global', mode: 'central' | 'separate' | 'disabled' = 'central', centralUrl?: string): void {
    this.profiles = profiles;
    this.projects = projects;
    if (secretHeaders) this.secretHeaders = secretHeaders;
    this.activeId = activeId;
    this.globalBankId = globalBankId;
    this.mode = mode;
    this.centralUrl = centralUrl;
    this.emitter.fire();
  }

  provideMcpServerDefinitions(): vscode.ProviderResult<vscode.McpServerDefinition[]> {
    const definitions: vscode.McpServerDefinition[] = [];
    if (this.mode === 'disabled') return definitions;
    if (this.mode === 'central') {
      if (!this.centralUrl) return definitions;
      const bridgePath = require('node:path').join(__dirname, 'nexmemory-mcp-bridge.cjs');
      definitions.push(new vscode.McpStdioServerDefinition(
        'NexMemory',
        process.execPath,
        [bridgePath, '--url', this.centralUrl],
        undefined,
        '1.0.0'
      ));
      return definitions;
    }
    const active = (this.activeId ? this.profiles.find((profile) => profile.id === this.activeId) : undefined)
      ?? this.profiles.find((profile) => profile.enabled)
      ?? this.profiles[0];
    if (!active) return definitions;

    const headers = this.secretHeaders[active.id];
    const globalUrl = `${active.serverUrl.replace(/\/+$/, '')}${active.mcpBasePath.replace(/\/+$/, '')}/${encodeURIComponent(this.activeGlobalBankId())}/`;
    if (this.activeGlobalBankId()) {
      definitions.push(new vscode.McpHttpServerDefinition(
        'NexMemory – Global',
        vscode.Uri.parse(globalUrl),
        headers,
        '1.0.0'
      ));
    }
    for (const project of this.projects) {
      if (!project.bankId) continue;
      if (project.bankId === this.activeGlobalBankId()) continue;
      const url = `${active.serverUrl.replace(/\/+$/, '')}${active.mcpBasePath.replace(/\/+$/, '')}/${encodeURIComponent(project.bankId)}/`;
      definitions.push(new vscode.McpHttpServerDefinition(
        `NexMemory – ${project.name}`,
        vscode.Uri.parse(url),
        headers,
        '1.0.0'
      ));
    }
    return definitions;
  }

  private activeGlobalBankId(): string {
    return this.globalBankId;
  }

  resolveMcpServerDefinition(server: vscode.McpServerDefinition): vscode.ProviderResult<vscode.McpServerDefinition> {
    return server;
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
