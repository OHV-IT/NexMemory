import * as vscode from 'vscode';
import { ConnectionProfile, ProjectInfo } from '../types';

export class McpDefinitionProvider implements vscode.McpServerDefinitionProvider {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeMcpServerDefinitions = this.emitter.event;
  private profiles: ConnectionProfile[] = [];
  private projects: ProjectInfo[] = [];
  private secretHeaders: Record<string, Record<string, string>> = {};
  private activeId: string | undefined;

  setState(profiles: ConnectionProfile[], projects: ProjectInfo[], secretHeaders: Record<string, Record<string, string>> = {}, activeId?: string): void {
    this.profiles = profiles;
    this.projects = projects;
    this.secretHeaders = secretHeaders;
    this.activeId = activeId;
    this.emitter.fire();
  }

  provideMcpServerDefinitions(): vscode.ProviderResult<vscode.McpServerDefinition[]> {
    const definitions: vscode.McpServerDefinition[] = [];
    const active = (this.activeId ? this.profiles.find((profile) => profile.id === this.activeId) : undefined)
      ?? this.profiles.find((profile) => profile.enabled)
      ?? this.profiles[0];
    if (!active) return definitions;

    for (const project of this.projects) {
      if (!project.bankId) continue;
      const url = `${active.serverUrl.replace(/\/+$/, '')}${active.mcpBasePath.replace(/\/+$/, '')}/${encodeURIComponent(project.bankId)}/`;
      definitions.push(new vscode.McpHttpServerDefinition(
        `NexMemory – ${project.name}`,
        vscode.Uri.parse(url),
        this.secretHeaders[active.id],
        '1.0.0'
      ));
    }
    if (active && this.projects.length === 0) {
      const url = `${active.serverUrl.replace(/\/+$/, '')}${active.mcpBasePath.replace(/\/+$/, '')}/global/`;
      definitions.push(new vscode.McpHttpServerDefinition(
        'NexMemory – Global',
        vscode.Uri.parse(url),
        this.secretHeaders[active.id],
        '1.0.0'
      ));
    }
    return definitions;
  }

  resolveMcpServerDefinition(server: vscode.McpServerDefinition): vscode.ProviderResult<vscode.McpServerDefinition> {
    return server;
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
