import * as vscode from 'vscode';
import { ConfigurationService } from '../configuration/ConfigurationService';
import { SecretManager } from '../configuration/SecretManager';
import { HindsightClient } from '../hindsight/HindsightClient';
import { ProjectDetector } from '../projects/ProjectDetector';
import { McpDefinitionProvider } from '../mcp/McpDefinitionProvider';
import { ConnectionProfile, ProjectInfo } from '../types';
import { Logger } from '../diagnostics/Logger';
import { SettingsPanel } from '../ui/SettingsPanel';
import { StatusBarManager } from '../ui/StatusBarManager';

export class ExtensionController {
  private readonly projectKey = 'nexMemory.projectMappings';
  private readonly profileKey = 'nexMemory.connectionProfiles';
  private readonly logger: Logger;
  private readonly secrets: SecretManager;
  private readonly configuration: ConfigurationService;
  private readonly detector: ProjectDetector;
  private readonly mcpProvider: McpDefinitionProvider;
  private readonly statusBar: StatusBarManager;
  private readonly settings: SettingsPanel;
  private projects: ProjectInfo[] = [];
  private profiles: ConnectionProfile[] = [];
  private initializing = false;
  private disposables: vscode.Disposable[] = [];
  private mcpRegistration: vscode.Disposable | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext
  ) {
    this.logger = new Logger();
    this.secrets = new SecretManager(context.secrets);
    this.configuration = new ConfigurationService();
    this.detector = new ProjectDetector(this.logger);
    this.mcpProvider = new McpDefinitionProvider();
    this.statusBar = new StatusBarManager();
    this.settings = new SettingsPanel(context.extensionUri, this.configuration, {
      getProfiles: () => this.profiles,
      saveProfiles: (profiles, activeId) => this.saveProfiles(profiles, activeId),
      testProfile: (profile, apiKey) => this.testProfile(profile, apiKey),
      setApiKey: (profileId, value) => this.setApiKeyForProfile(profileId, value),
      removeApiKey: (profileId) => this.removeApiKeyForProfile(profileId),
      listBanks: (profileId) => this.listBanks(profileId),
      loadMission: (bankId, mission) => this.loadMission(bankId, mission),
      saveMission: (bankId, mission, value) => this.saveMission(bankId, mission, value),
      getProjects: () => this.projects,
      refresh: () => this.initialize()
    });
  }

  async start(): Promise<void> {
    this.profiles = this.context.workspaceState.get<ConnectionProfile[]>(this.profileKey) ?? [this.defaultProfile()];
    this.projects = this.context.workspaceState.get<ProjectInfo[]>(this.projectKey) ?? [];
    this.statusBar.setState(this.configuration.get<boolean>('enabled', true) ? 'Verbinde' : 'Deaktiviert', this.configuration.get<boolean>('enabled', true) ? 'sync~spin' : 'circle-slash');
    await this.registerMcp();
    await this.initialize();
  }

  getProfiles(): ConnectionProfile[] {
    return this.profiles;
  }

  async saveProfiles(profiles: ConnectionProfile[], activeId: string): Promise<void> {
    this.profiles = profiles;
    await this.context.workspaceState.update(this.profileKey, profiles);
    await vscode.workspace.getConfiguration('nexMemory').update('activeProfile', activeId, vscode.ConfigurationTarget.Workspace);
    await this.initialize();
  }

  async testProfile(profile: ConnectionProfile, apiKey?: string): Promise<{ ok: boolean; status?: number; error?: string }> {
    const saved = this.profiles.find((item) => item.id === profile.id);
    let override = apiKey;
    if (!override && saved && saved.serverUrl === profile.serverUrl) {
      override = await this.secrets.get(profile.id);
    }
    const client = new HindsightClient(profile, this.secrets, this.logger, override);
    const result = await client.test();
    return result;
  }

  async setApiKeyForProfile(profileId: string, value: string): Promise<void> {
    await this.secrets.set(profileId, value);
  }

  async removeApiKeyForProfile(profileId: string): Promise<void> {
    await this.secrets.delete(profileId);
  }

  async listBanks(profileId?: string): Promise<unknown[]> {
    let profile = profileId ? this.profiles.find((item) => item.id === profileId) : this.configuration.getActiveProfile(this.profiles);
    if (!profile) return [];
    const result = await new HindsightClient(profile, this.secrets, this.logger).listBanks();
    return result.ok ? result.data ?? [] : [];
  }

  async loadMission(bankId: string, mission: 'retain_mission' | 'observations_mission' | 'reflect_mission'): Promise<string> {
    const profile = this.configuration.getActiveProfile(this.profiles);
    if (!profile) return '';
    const result = await new HindsightClient(profile, this.secrets, this.logger).getBank(bankId);
    if (!result.ok || !result.data) return '';
    const value = result.data[mission];
    return typeof value === 'string' ? value : '';
  }

  async saveMission(bankId: string, mission: 'retain_mission' | 'observations_mission' | 'reflect_mission', value: string): Promise<void> {
    const profile = this.configuration.getActiveProfile(this.profiles);
    if (!profile) throw new Error('Kein aktives Verbindungsprofil');
    const client = new HindsightClient(profile, this.secrets, this.logger);
    const current = await client.getBank(bankId);
    if (!current.ok || !current.data) throw new Error(current.error ?? 'Speicherbank konnte nicht geladen werden');
    const { bank_id: _bankId, created_at: _createdAt, updated_at: _updatedAt, ...config } =
      { ...current.data, [mission]: value };
    const result = await client.updateBank(bankId, config);
    if (!result.ok) throw new Error(result.error ?? 'Mission konnte nicht gespeichert werden');
  }

  private defaultProfile(): ConnectionProfile {
    return {
      id: 'default',
      name: 'Standard',
      serverUrl: '',
      apiBasePath: '/v1/default',
      mcpBasePath: '/mcp',
      authMethod: 'none',
      timeout: this.configuration.get<number>('connection.timeout', 15000),
      maxRetries: this.configuration.get<number>('connection.maxRetries', 3),
      enabled: true
    };
  }

  private client(): HindsightClient | undefined {
    const profile = this.configuration.getActiveProfile(this.profiles);
    return profile ? new HindsightClient(profile, this.secrets, this.logger) : undefined;
  }

  async registerMcp(): Promise<void> {
    if (!this.configuration.get<boolean>('autoRegisterMcp', true)) return;
    this.mcpProvider.setState(this.profiles, this.projects);
    this.mcpRegistration?.dispose();
    this.mcpRegistration = vscode.lm.registerMcpServerDefinitionProvider('nexMemory.mcp', this.mcpProvider);
    this.disposables.push(this.mcpRegistration);
  }

  async initialize(): Promise<void> {
    if (!this.configuration.get<boolean>('enabled', true) || this.initializing) return;
    this.initializing = true;
    try {
      if (this.configuration.get<boolean>('security.requireWorkspaceTrust', true) && !vscode.workspace.isTrusted) {
        this.statusBar.setState('Workspace nicht vertraut', 'warning');
        this.logger.warn('Automatische Initialisierung wegen Workspace Trust gesperrt');
        return;
      }
      if (!vscode.workspace.workspaceFolders?.length) {
        this.statusBar.setState('Kein Workspace', 'circle-slash');
        await this.registerGlobalMemory();
        return;
      }
      const detected = await this.detector.detect();
      const existing = this.context.workspaceState.get<ProjectInfo[]>(this.projectKey) ?? [];
      this.projects = detected.map((project) => {
        const match = existing.find((item) => item.projectId === project.projectId);
        return match ? { ...project, bankId: match.bankId, status: match.status } : project;
      });
      await this.context.workspaceState.update(this.projectKey, this.projects);
      await this.ensureProjectBanks();
      await this.registerGlobalMemory();
      this.mcpProvider.setState(this.profiles, this.projects);
      this.statusBar.setState(this.projects[0]?.name ?? 'Bereit', 'database', `NexMemory – ${this.projects.length} Projekt(e)`);
    } finally {
      this.initializing = false;
    }
  }

  private async ensureProjectBanks(): Promise<void> {
    if (!this.configuration.get<boolean>('autoInitialize', true)) return;
    const client = this.client();
    if (!client) return;
    for (const project of this.projects) {
      if (!this.configuration.get<boolean>('projectMemory.enabled', true)) break;
      if (project.bankId) {
        const existing = await client.getBank(project.bankId);
        if (existing.ok) continue;
        if (existing.status === 401 || existing.status === 403) {
          this.statusBar.setState('Authentifizierung', 'error');
          return;
        }
        project.bankId = undefined;
      }
      if (!this.configuration.get<boolean>('autoCreateBank', true)) continue;
      const bankId = this.safeBankId(project.projectId);
      const preview = await client.getBank(bankId);
      if (preview.ok) {
        project.bankId = bankId;
        project.status = 'active';
        continue;
      }
      if (preview.status === 401 || preview.status === 403) return;
      if (preview.status !== 404) continue;
      const created = await client.createBank(bankId, `Projektgedächtnis für ${project.name}`);
      if (created.ok) {
        project.bankId = bankId;
        project.status = 'active';
        this.logger.info(`Projekt-Speicherbank erstellt: ${bankId}`);
      } else if (created.status !== 401 && created.status !== 403) {
        this.logger.warn(`Speicherbank konnte nicht erstellt werden: ${created.error ?? 'Unbekannter Fehler'}`);
      }
    }
    await this.context.workspaceState.update(this.projectKey, this.projects);
  }

  private async registerGlobalMemory(): Promise<void> {
    if (!this.configuration.get<boolean>('globalMemory.enabled', true)) return;
    const client = this.client();
    if (!client) return;
    const bankId = this.configuration.get<string>('globalMemory.bankId', 'global');
    const result = await client.getBank(bankId);
    if (result.status === 404) {
      await client.createBank(bankId, 'Globales projektübergreifendes Gedächtnis');
    }
  }

  private safeBankId(projectId: string): string {
    return projectId.replace(/^git:/, '').replace(/[^a-zA-Z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'projekt';
  }

  async setApiKey(): Promise<void> {
    const profile = this.configuration.getActiveProfile(this.profiles);
    if (!profile) return;
    const value = await vscode.window.showInputBox({ title: 'NexMemory API-Key', prompt: `API-Key für ${profile.name}`, password: true, ignoreFocusOut: true });
    if (value) await this.secrets.set(profile.id, value);
  }

  async removeApiKey(): Promise<void> {
    const profile = this.configuration.getActiveProfile(this.profiles);
    if (profile) await this.secrets.delete(profile.id);
  }

  async testConnection(): Promise<void> {
    const client = this.client();
    if (!client) {
      vscode.window.showErrorMessage('Kein Hindsight-Verbindungsprofil konfiguriert.');
      return;
    }
    const result = await client.test();
    if (result.ok) {
      this.statusBar.setState('Verbunden', 'check');
      vscode.window.showInformationMessage('Die Hindsight-Verbindung wurde erfolgreich geprüft.');
    } else {
      this.statusBar.setState('Offline', 'warning');
      vscode.window.showErrorMessage(`Hindsight-Verbindung fehlgeschlagen: ${result.error ?? 'Unbekannter Fehler'}`);
    }
  }

  async retainMemory(): Promise<void> {
    const text = await vscode.window.showInputBox({ title: 'Erinnerung speichern', prompt: 'Kurze, relevante Information', ignoreFocusOut: true });
    if (!text) return;
    const targets = this.projects.map((p) => p.bankId).filter((id): id is string => Boolean(id));
    const globalId = this.configuration.get<string>('globalMemory.bankId', 'global');
    const target = await vscode.window.showQuickPick([...new Set([globalId, ...targets])], { placeHolder: 'Zielspeicherbank auswählen' });
    if (!target) return;
    const result = await this.client()?.retain(target, text);
    if (result?.ok) vscode.window.showInformationMessage('Erinnerung gespeichert.');
    else vscode.window.showErrorMessage(`Erinnerung konnte nicht gespeichert werden: ${result?.error ?? 'Keine Verbindung'}`);
  }

  async recallMemory(): Promise<void> {
    const query = await vscode.window.showInputBox({ title: 'Gedächtnis durchsuchen', prompt: 'Suchtext eingeben', ignoreFocusOut: true });
    if (!query) return;
    const targets = this.projects.map((p) => p.bankId).filter((id): id is string => Boolean(id));
    const globalId = this.configuration.get<string>('globalMemory.bankId', 'global');
    const target = await vscode.window.showQuickPick([...new Set([globalId, ...targets])], { placeHolder: 'Speicherbank auswählen' });
    if (!target) return;
    const result = await this.client()?.recall(target, query);
    if (!result?.ok) {
      vscode.window.showErrorMessage(`Suche fehlgeschlagen: ${result?.error ?? 'Keine Verbindung'}`);
      return;
    }
    const text = JSON.stringify(result.data, null, 2);
    const document = await vscode.workspace.openTextDocument({ language: 'json', content: text });
    await vscode.window.showTextDocument(document);
  }

  async reflect(): Promise<void> {
    const query = await vscode.window.showInputBox({ title: 'Reflect ausführen', prompt: 'Frage oder Thema eingeben', ignoreFocusOut: true });
    if (!query) return;
    const bankId = this.projects[0]?.bankId ?? this.configuration.get<string>('globalMemory.bankId', 'global');
    const result = await this.client()?.reflect(bankId, query);
    if (!result?.ok) {
      vscode.window.showErrorMessage(`Reflect fehlgeschlagen: ${result?.error ?? 'Keine Verbindung'}`);
      return;
    }
    const document = await vscode.workspace.openTextDocument({ language: 'json', content: JSON.stringify(result.data, null, 2) });
    await vscode.window.showTextDocument(document);
  }

  async selectBank(): Promise<void> {
    const client = this.client();
    if (!client) return;
    const result = await client.listBanks();
    if (!result.ok || !result.data?.length) {
      vscode.window.showWarningMessage('Keine Speicherbanken verfügbar.');
      return;
    }
    const selected = await vscode.window.showQuickPick(result.data.map((bank) => bank.bank_id), { placeHolder: 'Speicherbank auswählen' });
    if (!selected || !this.projects[0]) return;
    this.projects[0]!.bankId = selected;
    this.projects[0]!.status = 'active';
    await this.context.workspaceState.update(this.projectKey, this.projects);
    this.mcpProvider.setState(this.profiles, this.projects);
  }

  async createBank(): Promise<void> {
    const name = await vscode.window.showInputBox({ title: 'Speicherbank erstellen', prompt: 'Speicherbank-ID', validateInput: (value) => /^[a-zA-Z0-9_.-]+$/.test(value) ? undefined : 'Nur Buchstaben, Zahlen, Punkt, Unterstrich und Bindestrich' });
    if (!name) return;
    const result = await this.client()?.createBank(name);
    if (result?.ok) vscode.window.showInformationMessage(`Speicherbank "${name}" erstellt.`);
    else vscode.window.showErrorMessage(`Speicherbank konnte nicht erstellt werden: ${result?.error ?? 'Keine Verbindung'}`);
  }

  async removeProjectMapping(): Promise<void> {
    if (!this.projects[0]) return;
    this.projects[0].bankId = undefined;
    this.projects[0].status = 'unmapped';
    await this.context.workspaceState.update(this.projectKey, this.projects);
    this.mcpProvider.setState(this.profiles, this.projects);
  }

  async resetSettings(): Promise<void> {
    const confirm = await vscode.window.showWarningMessage('Sollen alle NexMemory-Einstellungen zurückgesetzt werden?', { modal: true }, 'Zurücksetzen');
    if (confirm === 'Zurücksetzen') {
      await this.configuration.reset();
      await this.context.workspaceState.update(this.projectKey, undefined);
      await this.context.workspaceState.update(this.profileKey, undefined);
      vscode.window.showInformationMessage('NexMemory-Einstellungen wurden zurückgesetzt.');
    }
  }

  openLog(): void { this.logger.channel.show(); }
  openSettings(): void { this.settings.open(); }

  async showStatusMenu(): Promise<void> {
    const choice = await vscode.window.showQuickPick([
      'Einstellungen öffnen',
      'Verbindung testen',
      'Speicherbank wechseln',
      'Erinnerung speichern',
      'Gedächtnis durchsuchen',
      'MCP aktualisieren',
      'Diagnose öffnen'
    ], { placeHolder: 'NexMemory-Aktion auswählen' });
    const commands: Record<string, string> = {
      'Einstellungen öffnen': 'nexMemory.openSettings',
      'Verbindung testen': 'nexMemory.testConnection',
      'Speicherbank wechseln': 'nexMemory.selectBank',
      'Erinnerung speichern': 'nexMemory.retainMemory',
      'Gedächtnis durchsuchen': 'nexMemory.recallMemory',
      'MCP aktualisieren': 'nexMemory.refreshMcp',
      'Diagnose öffnen': 'nexMemory.runDiagnostics'
    };
    if (choice) await vscode.commands.executeCommand(commands[choice]!);
  }

  async diagnose(): Promise<void> {
    this.logger.channel.show();
    const client = this.client();
    this.logger.info(`Umgebung: ${vscode.env.remoteName ?? 'Lokal'}; Workspace Trust: ${vscode.workspace.isTrusted}`);
    if (!client) {
      this.logger.error('Kein aktives Verbindungsprofil');
      return;
    }
    const result = await client.test();
    this.logger.info(result.ok ? 'Hindsight-Verbindung erreichbar' : `Hindsight-Prüfung fehlgeschlagen: ${result.error ?? 'Unbekannt'}`);
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
    this.statusBar.dispose();
    this.mcpProvider.dispose();
    this.logger.dispose();
  }
}
