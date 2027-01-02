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
import { ActivityLog, ActivityEntry } from '../diagnostics/ActivityLog';
import { HookBridge } from '../hooks/HookBridge';
import { HookInstaller } from '../hooks/HookInstaller';
import { CacheService, PendingRetainOperation } from '../cache/CacheService';
import { normalizeRecallBudget, RecallBudget } from '../hindsight/RecallBudget';
import { createHash, randomUUID } from 'node:crypto';
import { CentralMcpServer } from '../mcp/CentralMcpServer';
import { ProjectInitializationService, ProjectInitializationOptions, ProjectInitializationState, ProjectInitializationCallbacks } from '../projects/ProjectInitializationService';
import { AIConnectionService, AIProfile, AIRole, AIModel } from '../ai/AIConnectionService';

interface BankConfigBackup {
  id: string;
  timestamp: string;
  serverUrl: string;
  profileId: string;
  bankId: string;
  missions: Record<string, unknown>;
  directives: unknown;
  mentalModels: unknown;
}

export class ExtensionController {
  private readonly projectKey = 'nexMemory.projectMappings';
  private readonly profileKey = 'nexMemory.connectionProfiles';
  private readonly activeProfileKey = 'nexMemory.activeProfile';
  private readonly backupKey = 'nexMemory.bankConfigBackups';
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
  private initializeAgain = false;
  private gitWatchers: vscode.Disposable[] = [];
  private gitTimer: ReturnType<typeof setTimeout> | undefined;
  private disposables: vscode.Disposable[] = [];
  private mcpRegistration: vscode.Disposable | undefined;
  private readonly activity: ActivityLog;
  private readonly hookInstaller = new HookInstaller();
  private readonly hookBridge: HookBridge;
  private readonly recallCache = new Map<string, { expires: number; text: string }>();
  private recallCount = 0;
  private retainCount = 0;
  private readonly cache: CacheService;
  private syncTimer: ReturnType<typeof setInterval> | undefined;
  private cacheOffline = false;
  private pendingPollTimers: ReturnType<typeof setTimeout>[] = [];
  private centralMcpServer: CentralMcpServer | undefined;
  private readonly lmToolDisposables: vscode.Disposable[] = [];
  private readonly projectInitialization: ProjectInitializationService;
  private readonly globalInitialization: ProjectInitializationService;
  private readonly aiConnections: AIConnectionService;
  private approvedGlobalKnowledge: string[] = [];
  private readonly centralToolStats = new Map<string, {
    bankId?: string;
    lastCall?: string;
    lastError?: string;
    successCount: number;
    failureCount: number;
  }>();

  constructor(
    private readonly context: vscode.ExtensionContext
  ) {
    this.logger = new Logger();
    this.secrets = new SecretManager(context.secrets);
    this.configuration = new ConfigurationService();
    this.detector = new ProjectDetector(this.logger);
    this.mcpProvider = new McpDefinitionProvider();
    this.activity = new ActivityLog(context);
    this.cache = new CacheService(context);
    this.aiConnections = new AIConnectionService(context);
    const initializationCallbacks: ProjectInitializationCallbacks = {
      getTargets: () => this.initializationTargets(),
      analyzeFile: async (model, facts) => {
        const profile = this.aiConnections.getActiveProfile();
        if (!profile) throw new Error('Kein KI-Profil für die Projektanalyse konfiguriert.');
        return this.aiConnections.complete(profile, 'project',
          `Describe only the supplied aggregate project file statistics. Do not invent details.\n${facts}`);
      },
      getGlobalKnowledge: async () => {
        const approved = this.approvedGlobalKnowledge;
        this.approvedGlobalKnowledge = [];
        return approved;
      },
      stateChanged: state => this.settings?.updateInitializationState(state),
      retain: (bankId, text, tags, operationId, scope) => this.retainInitialization(bankId, text, tags, operationId, scope),
      recall: async (bankId, query) => {
        const client = this.client();
        if (!client) return { ok: false, error: 'Kein aktives Hindsight-Profil.' };
        const result = await client.recall(bankId, query, 'mid', 4096, this.configuration.get<number>('timeout.recall', 60000));
        return { ok: result.ok, data: result.data, error: result.error };
      },
      waitForOperation: (bankId, operationId, signal) => this.waitForInitializationOperation(bankId, operationId, signal)
    };
    this.projectInitialization = new ProjectInitializationService(context, initializationCallbacks);
    this.globalInitialization = new ProjectInitializationService(context, {
      ...initializationCallbacks,
      stateChanged: state => this.settings?.updateGlobalInitializationState(state)
    }, 'global');
    this.hookBridge = new HookBridge({
      sessionStart: () => this.prepareSessionContext(),
      userPromptSubmitted: (prompt) => this.preparePromptRecall(prompt),
      preToolUse: (toolName, toolInput) => this.prepareToolContext(toolName, toolInput),
      postToolUse: (toolName, toolInput, toolResponse) => this.preparePostToolContext(toolName, toolInput, toolResponse),
      preCompact: (payload) => this.saveCompactContext(payload),
      stop: (payload) => this.saveStopContext(payload),
      sessionEnd: (payload) => this.saveSessionEndContext(payload)
    });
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
      getVersion: () => {
        const version: unknown = this.context.extension.packageJSON.version;
        if (typeof version !== 'string') throw new Error('Die Erweiterungsversion ist nicht verfügbar.');
        return version;
      },
      getInitializationState: () => this.projectInitialization.getState(),
      getGlobalInitializationState: () => this.globalInitialization.getState(),
      getInitializationDefaults: () => this.context.globalState.get<Partial<ProjectInitializationOptions>>('nexMemory.projectInitialization.defaults') ?? {},
      getAIProfiles: () => this.aiConnections.getProfiles(),
      getActiveAIProfile: () => this.aiConnections.getActiveProfile(),
      saveAIProfiles: (profiles, activeId) => this.aiConnections.saveProfiles(profiles, activeId),
      setAIApiKey: (profileId, value) => this.aiConnections.setApiKey(profileId, value),
      removeAIApiKey: profileId => this.aiConnections.removeApiKey(profileId),
      listAIModels: profile => this.aiConnections.listModels(profile),
      testAIConnection: profile => this.aiConnections.testConnection(profile),
      testAIModel: (profile, role) => this.aiConnections.testModel(profile, role),
      previewInitialization: async options => {
        if (!vscode.workspace.isTrusted) throw new Error('Die Projektanalyse erfordert einen vertrauenswürdigen Workspace.');
        return this.projectInitialization.preview(
          options.intensity === 'quick' || options.intensity === 'deep' ? options.intensity : 'standard',
          options.excludePatterns ?? []
        );
      },
      checkInitializationGaps: () => this.checkInitializationGaps(),
      startInitialization: options => this.startProjectInitialization(options),
      startGlobalInitialization: text => this.startGlobalInitialization(text),
      pauseInitialization: () => this.projectInitialization.pause(),
      resumeInitialization: async () => {
        const state = this.projectInitialization.getState();
        if (state.status === 'paused') {
          this.projectInitialization.resume();
        } else if (state.options) {
          await this.startProjectInitialization(state.options);
        } else {
          throw new Error('Keine fortsetzbare Projektanalyse vorhanden.');
        }
      },
      cancelInitialization: () => this.projectInitialization.cancel(),
      getActivity: () => this.activity.getAll(),
      getCacheState: () => this.getCacheState(),
      syncCache: (bankId?) => this.syncCache(bankId),
      clearCache: (scope, bankId?) => this.clearCache(scope, bankId),
      getAgentInstruction: () => this.getAgentInstruction(),
      saveAgentInstruction: (value) => this.saveAgentInstruction(value),
      resetAgentInstruction: () => this.resetAgentInstruction(),
      getCentralToolDiagnostics: () => this.getCentralToolDiagnostics(),
      refresh: () => this.initialize()
    });
  }

  async start(): Promise<void> {
    await this.cache.load();
    this.hookInstaller.remove();
    this.hookInstaller.remove();
    this.hookInstaller.remove();
    await this.configuration.migrateRecallBudget();
    const shared = this.context.globalState.get<ConnectionProfile[]>(this.profileKey);
    const legacy = this.context.workspaceState.get<ConnectionProfile[]>(this.profileKey);
    this.profiles = shared ?? legacy ?? [this.defaultProfile()];
    if (!shared && legacy) {
      await this.context.globalState.update(this.profileKey, legacy);
      await this.context.globalState.update(this.activeProfileKey, this.configuration.get<string>('activeProfile', 'default'));
    }
    this.projects = this.context.workspaceState.get<ProjectInfo[]>(this.projectKey) ?? [];
    this.watchGit();
    this.statusBar.setState(this.configuration.get<boolean>('enabled', true) ? 'Verbinde' : 'Deaktiviert', this.configuration.get<boolean>('enabled', true) ? 'sync~spin' : 'circle-slash');
    await this.registerMcp();
    this.registerLanguageModelTools();
    await this.initialize();
    if (this.configuration.get<boolean>('agentInstructions.enabled', true)) {
      this.hookInstaller.installInstruction(
        this.configuration.get<string>('agentInstructions.text', this.hookInstaller.readInstruction())
      );
    }
    this.startCacheSyncTimer();
    this.startPendingRetainChecks();
    if (this.configuration.get<boolean>('cache.syncOnStart', true)) await this.syncCache();
  }

  getProfiles(): ConnectionProfile[] {
    return this.profiles;
  }

  async saveProfiles(profiles: ConnectionProfile[], activeId: string): Promise<void> {
    this.profiles = profiles;
    await this.context.globalState.update(this.profileKey, profiles);
    await this.context.globalState.update(this.activeProfileKey, activeId);
    await this.initialize();
    this.startPendingRetainChecks();
  }

  private activeProfile(): ConnectionProfile | undefined {
    const id = this.context.globalState.get<string>(this.activeProfileKey) ?? 'default';
    return this.profiles.find(profile => profile.id === id) ?? this.profiles[0];
  }

  private initializationTargets(): { projectBankId?: string; globalBankId: string; profileScope: string } {
    const profile = this.activeProfile();
    return {
      projectBankId: this.configuration.get<boolean>('projectMemory.enabled', true) ? this.projects[0]?.bankId : undefined,
      globalBankId: this.configuration.get<string>('globalMemory.bankId', 'global'),
      profileScope: profile?.enabled && /^https?:\/\//i.test(profile.serverUrl)
        ? JSON.stringify([profile.id, profile.serverUrl, profile.apiBasePath])
        : ''
    };
  }

  private async retainInitialization(
    bankId: string, text: string, tags: string[], operationId: string, scope: 'project' | 'global'
  ): Promise<{ ok: boolean; operationId?: string; error?: string }> {
    const profile = this.activeProfile();
    const initial = this.initializationTargets();
    const targetMatches = () => {
      const current = this.initializationTargets();
      return !!initial.profileScope && current.profileScope === initial.profileScope && (scope === 'project'
        ? current.projectBankId === bankId && bankId !== current.globalBankId
        : current.globalBankId === bankId);
    };
    if (!profile || !targetMatches()) return { ok: false, error: 'Profil oder Zielbank ist ungültig.' };
    const now = new Date().toISOString();
    const operation: PendingRetainOperation = {
      operationId, profileId: profile.id, server: this.cache.normalizeServer(profile.serverUrl),
      tenant: 'default', apiBasePath: profile.apiBasePath, bankId,
      contentHash: createHash('sha256').update(text).digest('hex'),
      status: 'pending', createdAt: now, updatedAt: now
    };
    await this.cache.setPendingRetain(operation);
    if (!targetMatches()) {
      await this.cache.updatePendingRetain(operationId, { status: 'cancelled', error: 'Profil oder Zielbank geändert; nichts übertragen.' });
      return { ok: false, error: 'Profil oder Zielbank hat sich vor der Übertragung geändert.' };
    }
    const client = this.client();
    if (!client) {
      await this.cache.updatePendingRetain(operationId, { status: 'cancelled', error: 'Kein aktives Hindsight-Profil.' });
      return { ok: false, error: 'Kein aktives Hindsight-Profil.' };
    }
    const asyncRetain = this.configuration.get<boolean>('retain.asyncPreferred', true);
    const result = await client.retain(bankId, text, tags, {
      async: asyncRetain, operationId,
      timeoutMs: this.configuration.get<number>('timeout.retain', 180000)
    });
    const status: PendingRetainOperation['status'] = result.ok ? asyncRetain ? 'submitted' : 'completed' : 'unknown';
    if (result.operationId && result.operationId !== operationId) {
      await this.cache.updatePendingRetain(operationId, { status: 'unknown', error: 'Server meldet eine abweichende Operation-ID.' });
      await this.cache.setPendingRetain({ ...operation, operationId: result.operationId, status, error: result.error });
    } else {
      await this.cache.updatePendingRetain(operationId, { status, error: result.error });
    }
    return { ok: result.ok, operationId: result.operationId, error: result.error };
  }

  private async waitForInitializationOperation(
    bankId: string, operationId: string, signal: AbortSignal
  ): Promise<'completed' | 'failed' | 'unknown'> {
    const profileScope = this.initializationTargets().profileScope;
    const maxDuration = Math.max(0, this.configuration.get<number>('retain.maxVerificationMs', 300000));
    const started = Date.now();
    for (const delay of [5000, 10000, 15000, 30000, 60000]) {
      if (Date.now() - started + delay > maxDuration || signal.aborted) break;
      const continued = await new Promise<boolean>(resolve => {
        const abort = () => { clearTimeout(timer); resolve(false); };
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', abort);
          resolve(true);
        }, delay);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      });
      if (!continued || this.initializationTargets().profileScope !== profileScope) break;
      const client = this.client();
      if (!client) break;
      const result = await client.getOperationStatus(bankId, operationId, this.configuration.get<number>('timeout.status', 15000));
      if (result.ok && result.data && typeof result.data === 'object' && 'status' in result.data) {
        const status = (result.data as { status?: unknown }).status;
        if (status === 'completed' || status === 'failed' || status === 'cancelled' || status === 'pending' || status === 'processing') {
          await this.cache.updatePendingRetain(operationId, { status, lastCheckedAt: new Date().toISOString() });
          if (status === 'completed') return 'completed';
          if (status === 'failed' || status === 'cancelled') return 'failed';
          continue;
        }
      }
      await this.cache.updatePendingRetain(operationId, { status: 'unknown', lastCheckedAt: new Date().toISOString(), error: result.error });
    }
    return 'unknown';
  }

  private async startProjectInitialization(input: Partial<ProjectInitializationOptions>): Promise<ProjectInitializationState> {
    if (!vscode.workspace.isTrusted) throw new Error('Die Projektanalyse erfordert einen vertrauenswürdigen Workspace.');
    if (['running', 'paused'].includes(this.globalInitialization.getState().status)) throw new Error('Eine globale Initialisierung läuft bereits.');
    if (['running', 'paused'].includes(this.projectInitialization.getState().status)) throw new Error('Eine Projektanalyse läuft bereits.');
    const project = this.projects[0];
    if (!project?.bankId) throw new Error('Keine Projektspeicherbank zugeordnet.');
    const aiProfile = this.aiConnections.getActiveProfile();
    if (!aiProfile) throw new Error('Keine feste KI-Anbindung für die Projektanalyse konfiguriert. Öffnen Sie Einstellungen → KI-Anbindung → Projektanalyse.');
    const fixedModel = aiProfile.provider === 'static' ? 'static' : this.aiConnections.modelFor(aiProfile, 'project');
    if (!fixedModel) throw new Error('Das konfigurierte Projektanalysemodell fehlt. Öffnen Sie Einstellungen → KI-Anbindung → Projektanalyse.');
    if (input.bankId && input.bankId !== project.bankId) throw new Error('Die Zielbank entspricht nicht der aktuellen Projektbank.');
    if (input.globalKnowledge || input.categories?.length) {
      throw new Error('Eine gewählte Analyseoption ist noch nicht verfügbar.');
    }
    const options: ProjectInitializationOptions = {
      projectName: project.name,
      bankId: project.bankId,
      model: fixedModel,
      intensity: input.intensity === 'quick' || input.intensity === 'deep' ? input.intensity : 'standard',
      categories: [],
      excludePatterns: input.excludePatterns ?? [],
      considerExisting: input.considerExisting === true,
      avoidDuplicates: true,
      architecture: input.architecture === true,
      database: input.database === true,
      gitHistory: input.gitHistory === true,
      openTasks: input.openTasks === true,
      globalKnowledge: false,
      verifyStorage: input.verifyStorage === true,
      savePersonalDefault: input.savePersonalDefault === true,
      reanalyzeUnchanged: input.reanalyzeUnchanged === true
    };
    const result = await this.projectInitialization.start(options);
    if (options.savePersonalDefault && result.status === 'running') {
      const { projectName: _projectName, bankId: _bankId, ...defaults } = options;
      await this.context.globalState.update('nexMemory.projectInitialization.defaults', defaults);
    }
    return result;
  }

  private async startGlobalInitialization(text: string): Promise<void> {
    if (!this.configuration.get<boolean>('globalMemory.enabled', true)) throw new Error('Das globale Gedächtnis ist deaktiviert.');
    if (['running', 'paused'].includes(this.projectInitialization.getState().status)) throw new Error('Eine Projektanalyse läuft bereits.');
    if (['running', 'paused'].includes(this.globalInitialization.getState().status)) throw new Error('Eine globale Initialisierung läuft bereits.');
    if (!text.trim()) throw new Error('Kein freigegebenes globales Grundwissen eingegeben.');
    const bankId = this.initializationTargets().globalBankId;
    const choice = await vscode.window.showWarningMessage(
      `Freigegebenes globales Grundwissen in die Speicherbank "${bankId}" übertragen?`,
      { modal: true }, 'Übertragen'
    );
    if (choice !== 'Übertragen') return;
    if (['running', 'paused'].includes(this.projectInitialization.getState().status)
      || ['running', 'paused'].includes(this.globalInitialization.getState().status)) {
      throw new Error('Eine Initialisierung läuft bereits.');
    }
    this.approvedGlobalKnowledge = [text.trim()];
    const result = await this.globalInitialization.start({
      projectName: 'Globales Grundwissen',
      bankId,
      model: '',
      intensity: 'quick',
      categories: [],
      excludePatterns: [],
      considerExisting: false,
      avoidDuplicates: true,
      architecture: false,
      database: false,
      gitHistory: false,
      openTasks: false,
      globalKnowledge: true,
      verifyStorage: false,
      savePersonalDefault: false
    }, 'global');
    if (result.status === 'failed') {
      this.approvedGlobalKnowledge = [];
      throw new Error(result.errors.join(' ') || 'Globales Grundwissen konnte nicht initialisiert werden.');
    }
  }

  private async checkInitializationGaps(): Promise<string> {
    const targets = this.initializationTargets();
    const bankId = targets.projectBankId;
    if (!targets.profileScope || !bankId || bankId === targets.globalBankId) throw new Error('Keine gültige Projektbank oder Serververbindung konfiguriert.');
    const client = this.client();
    if (!client) throw new Error('Kein aktives Hindsight-Profil.');
    const counts: string[] = [];
    for (const [label, query] of [['Architektur', 'project architecture'], ['Datenbank', 'project database'], ['Aufgaben', 'project open tasks']] as const) {
      const current = this.initializationTargets();
      if (current.profileScope !== targets.profileScope || current.projectBankId !== bankId || bankId === current.globalBankId) {
        throw new Error('Profil oder Projektbank hat sich während der Prüfung geändert.');
      }
      const result = await client.recall(bankId, query, 'low', 512, this.configuration.get<number>('timeout.recall', 60000));
      const after = this.initializationTargets();
      if (after.profileScope !== targets.profileScope || after.projectBankId !== bankId || bankId === after.globalBankId) {
        throw new Error('Profil oder Projektbank hat sich während der Prüfung geändert.');
      }
      if (!result.ok || !result.data || typeof result.data !== 'object'
        || !('results' in result.data) || !Array.isArray(result.data.results)) {
        throw new Error(result.error ?? 'Die Wissensprüfung lieferte keine auswertbare Antwort.');
      }
      counts.push(`${label}: ${result.data.results.length}`);
    }
    return `${counts.join(' · ')} Treffer. Fehlende Treffer beweisen keine Wissenslücke.`;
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
    const profile = profileId ? this.profiles.find((item) => item.id === profileId) : this.activeProfile();
    if (!profile) return [];
    const cached = this.cache.get(profile.id, profile.serverUrl, '', 'banks');
    if (cached?.value) {
      void this.syncCache();
      return cached.value as unknown[];
    }
    const result = await new HindsightClient(profile, this.secrets, this.logger).listBanks();
    if (result.ok) {
      await this.cache.set(profile.id, profile.serverUrl, '', 'banks', result.data ?? []);
      return result.data ?? [];
    }
    return [];
  }

  async loadMission(bankId: string, mission: 'retain_mission' | 'observations_mission' | 'reflect_mission'): Promise<string> {
    if (!bankId?.trim()) throw new Error('Keine Ziel-Speicherbank für das Laden ausgewählt');
    const profile = this.activeProfile();
    if (!profile) throw new Error('Kein aktives Verbindungsprofil');
    const cached = this.cache.get(profile.id, profile.serverUrl, bankId, 'missions');
    const cachedMissions = cached?.value as Record<string, unknown> | undefined;
    const cachedValue = cachedMissions?.[mission];
    const refresh = this.cache.inFlightOr(`mission:${profile.id}:${profile.serverUrl}:${bankId}`, async () => {
      const result = await new HindsightClient(profile, this.secrets, this.logger).getBankConfig(bankId);
      if (result.ok && result.data) {
        await this.cache.set(profile.id, profile.serverUrl, bankId, 'missions', result.data.config ?? {});
        await this.cache.setLastSync();
      }
      return result;
    });
    if (typeof cachedValue === 'string') return cachedValue;
    const result = await refresh;
    if (!result.ok || !result.data) throw new Error(`Server nicht erreichbar oder Konfiguration nicht geladen: ${result.error ?? 'Unbekannt'}`);
    await this.cache.set(profile.id, profile.serverUrl, bankId, 'missions', result.data.config ?? {});
    const value = result.data.config?.[mission] ?? result.data.overrides?.[mission];
    return typeof value === 'string' ? value : '';
  }

  async saveMission(bankId: string, mission: 'retain_mission' | 'observations_mission' | 'reflect_mission', value: string): Promise<void> {
    if (!bankId?.trim()) throw new Error('Keine Ziel-Speicherbank für das Speichern ausgewählt');
    const profile = this.activeProfile();
    if (!profile) throw new Error('Kein aktives Verbindungsprofil');
    const globalId = this.configuration.get<string>('globalMemory.bankId', 'global');
    if (bankId === globalId && this.configuration.get<boolean>('globalMemory.protected', true)) {
      const confirmed = await vscode.window.showWarningMessage(
        `Sie ändern die Konfiguration der globalen Speicherbank ${globalId}. Diese Änderung betrifft alle angebundenen Projekte.`,
        { modal: true },
        'Globale Konfiguration ändern'
      );
      if (confirmed !== 'Globale Konfiguration ändern') throw new Error('Speichervorgang für die globale Speicherbank abgebrochen');
    }
    if (bankId === globalId && this.projects.some(project => project.bankId === globalId)) {
      throw new Error(`Die Projekt-Speicherbank darf nicht der globalen Speicherbank "${globalId}" entsprechen`);
    }
    const client = new HindsightClient(profile, this.secrets, this.logger);
    const cached = this.cache.get(profile.id, profile.serverUrl, bankId, 'missions');
    const cachedMissions = cached?.value as Record<string, unknown> | undefined;
    let before;
    try {
      before = await client.getBankConfig(bankId);
    } catch (error) {
      await this.cache.setDraft(profile.id, profile.serverUrl, bankId, mission, value);
      throw new Error(`Offline: Änderung wurde lokal als Entwurf gespeichert. ${error instanceof Error ? error.message : ''}`);
    }
    if (!before.ok) {
      await this.cache.setDraft(profile.id, profile.serverUrl, bankId, mission, value);
      throw new Error(`Offline: Änderung wurde lokal als Entwurf gespeichert. ${before.error ?? 'Server nicht erreichbar'}`);
    }
    if (!before.ok || !before.data) {
      throw new Error(`Konfiguration konnte nicht geladen werden: ${before.error ?? 'Unbekannter Fehler'}`);
    }
    const serverValue = before.data.config?.[mission];
    if (cachedMissions && typeof serverValue === 'string' && typeof cachedMissions[mission] === 'string'
      && cachedMissions[mission] !== serverValue) {
      await this.cache.setDraft(profile.id, profile.serverUrl, bankId, mission, value);
      throw new Error(`Synchronisierungskonflikt: Server und lokaler Stand unterscheiden sich für ${mission}. Serverversion oder lokale Änderung kann in der Webview verglichen werden.`);
    }
    await this.createConfigBackup(profile, bankId, before.data);
    const current = before.data.config?.[mission];
    if (typeof current === 'string' && current === value) {
      return;
    }
    const result = await client.updateBankConfig(bankId, { [mission]: value });
    if (!result.ok) {
      const details = [
        result.status ? `HTTP ${result.status}` : '',
        result.allow ? `Allow: ${result.allow}` : '',
        result.redirectedUrl ? `Weiterleitung: ${result.redirectedUrl}` : '',
        result.serverVersion ? `Server: ${result.serverVersion}` : '',
        result.responseBody ? `Antwort: ${result.responseBody.slice(0, 300)}` : ''
      ].filter(Boolean).join('; ');
      throw new Error(`${result.error ?? 'Mission konnte nicht gespeichert werden'}${details ? ` (${details})` : ''}`);
    }
    const after = await client.getBankConfig(bankId);
    if (!after.ok || after.data?.config?.[mission] !== value) {
      throw new Error('PATCH war erfolgreich, aber die Mission konnte danach nicht mit dem gespeicherten Wert verifiziert werden.');
    }
    await this.cache.set(profile.id, profile.serverUrl, bankId, 'missions', after.data.config ?? {});
    await this.cache.removeDraft(profile.id, profile.serverUrl, bankId, mission);
    await this.cache.setLastSync();
  }

  async getCacheState(): Promise<unknown> {
    const stats = await this.cache.stats();
    return {
      ...stats,
      offline: this.cacheOffline,
      status: this.cacheOffline ? 'Offline · letzter Cachestand' : 'Synchronisiert',
      maxAgeDays: this.configuration.get<number>('cache.maxAgeDays', 30),
      nextSyncAt: this.syncTimer
        ? new Date(Date.now() + this.configuration.get<number>('cache.backgroundIntervalSeconds', 300) * 1000).toISOString()
        : undefined
    };
  }

  async syncCache(bankId?: string): Promise<void> {
    if (!this.configuration.get<boolean>('cache.enabled', true)) return;
    if (!this.configuration.get<boolean>('cache.autoSync', true)) return;
    const profile = this.activeProfile();
    if (!profile) return;
    await this.cache.inFlightOr(`sync:${profile.id}:${profile.serverUrl}:${bankId ?? 'all'}`, async () => {
      const client = new HindsightClient(profile, this.secrets, this.logger);
      const banks = await client.listBanks();
      if (banks.ok) await this.cache.set(profile.id, profile.serverUrl, '', 'banks', banks.data ?? []);
      if (!banks.ok) this.cacheOffline = true;
      const version = await client.getVersion();
      if (version.ok) await this.cache.set(profile.id, profile.serverUrl, '', 'capabilities', version.data);
      const targets = bankId
        ? [bankId]
        : [...new Set([
            this.configuration.get<string>('globalMemory.bankId', 'global'),
            ...this.projects.map(project => project.bankId).filter((id): id is string => Boolean(id))
          ])];
      for (const target of targets) {
        if (!target) continue;
        if (target === this.configuration.get<string>('globalMemory.bankId', 'global')
          && this.projects.some(project => project.bankId === target)) continue;
        const config = await client.getBankConfig(target);
        if (config.ok && config.data) {
          await this.cache.set(profile.id, profile.serverUrl, target, 'missions', config.data.config ?? {});
          await this.cache.set(profile.id, profile.serverUrl, target, 'config', config.data);
          this.cacheOffline = false;
        } else {
          this.cacheOffline = true;
        }
      }
      if (banks.ok || version.ok) await this.cache.setLastSync();
    });
  }

  async clearCache(scope: 'project' | 'global' | 'all', bankId?: string): Promise<void> {
    const profile = this.activeProfile();
    if (!profile) return;
    if (scope === 'all') {
      await this.cache.clearAll();
      return;
    }
    if (scope === 'project') {
      await this.cache.clearScope(profile.id, profile.serverUrl, bankId);
      return;
    }
    await this.cache.clearScope(profile.id, profile.serverUrl, this.configuration.get<string>('globalMemory.bankId', 'global'));
  }

  private async recordPendingRetain(
    bankId: string,
    text: string,
    result: { ok: boolean; operationId?: string; error?: string }
  ): Promise<void> {
    const profile = this.activeProfile();
    if (!profile) return;
    const operationId = result.operationId;
    if (!operationId) return;
    const contentHash = createHash('sha256').update(text).digest('hex');
    const operation: PendingRetainOperation = {
      operationId,
      profileId: profile.id,
      server: this.cache.normalizeServer(profile.serverUrl),
      tenant: 'default',
      apiBasePath: profile.apiBasePath,
      bankId,
      contentHash,
      status: result.ok ? 'submitted' : 'unknown',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      error: result.error
    };
    await this.cache.setPendingRetain(operation);
    if (this.configuration.get<boolean>('retain.verifyAfterTimeout', true)) this.pollPendingRetain(operation);
    this.activity.add({
      timestamp: new Date().toISOString(),
      event: result.ok ? 'retain-accepted' : 'retain-timeout-unknown',
      bankId,
      operation: 'retain',
      success: result.ok,
      error: result.error
    });
  }

  private startPendingRetainChecks(): void {
    for (const timer of this.pendingPollTimers) clearTimeout(timer);
    this.pendingPollTimers = [];
    void this.schedulePendingRetainChecks();
  }

  private async schedulePendingRetainChecks(): Promise<void> {
    const profile = this.activeProfile();
    if (!profile || !this.configuration.get<boolean>('retain.verifyAfterTimeout', true)) return;
    const pending = await this.cache.getPendingRetains(profile.id, profile.serverUrl);
    for (const operation of pending) {
      if (!['submitted', 'unknown', 'pending', 'processing'].includes(operation.status)) continue;
      if (Date.now() - new Date(operation.createdAt).getTime() > this.configuration.get<number>('retain.maxVerificationMs', 300000)) continue;
      void this.pollPendingRetain(operation);
    }
  }

  private pollPendingRetain(operation: PendingRetainOperation): void {
    const delays = [5000, 10000, 15000, 30000, 60000];
    const next = (index: number) => {
      if (index >= delays.length) return;
      const timer = setTimeout(() => {
        void this.checkPendingRetain(operation).then(keepChecking => {
          if (keepChecking) next(index + 1);
        }).catch(error => this.logger.error(`Retain-Status konnte nicht geprüft werden: ${error instanceof Error ? error.message : String(error)}`));
      }, delays[index]);
      this.pendingPollTimers.push(timer);
    };
    next(0);
  }

  private async checkPendingRetain(operation: PendingRetainOperation): Promise<boolean> {
    const profile = this.activeProfile();
    if (!profile || profile.id !== operation.profileId
      || this.cache.normalizeServer(profile.serverUrl) !== this.cache.normalizeServer(operation.server)) return false;
    if (!operation.apiBasePath || profile.apiBasePath !== operation.apiBasePath) {
      this.logger.warn('Retain-Status bleibt unbestätigt: API-Basispfad fehlt oder hat sich geändert.');
      return false;
    }
    if (Date.now() - new Date(operation.createdAt).getTime() > this.configuration.get<number>('retain.maxVerificationMs', 300000)) return false;
    const client = this.client();
    if (!client) return false;
    const result = await client.getOperationStatus(operation.bankId, operation.operationId, this.configuration.get<number>('timeout.status', 15000));
    const active = this.activeProfile();
    if (!active || active.id !== operation.profileId
      || this.cache.normalizeServer(active.serverUrl) !== this.cache.normalizeServer(operation.server)
      || active.apiBasePath !== operation.apiBasePath) return false;
    if (!result.ok || !result.data) {
      await this.cache.updatePendingRetain(operation.operationId, { status: 'unknown', lastCheckedAt: new Date().toISOString(), error: result.error });
      return true;
    }
    const data = result.data as { status?: string };
    const knownStatuses: PendingRetainOperation['status'][] = ['pending', 'processing', 'completed', 'failed', 'cancelled', 'not_found'];
    const status = knownStatuses.includes(data.status as PendingRetainOperation['status'])
      ? data.status as PendingRetainOperation['status']
      : 'unknown';
    await this.cache.updatePendingRetain(operation.operationId, {
      status,
      lastCheckedAt: new Date().toISOString(),
      error: status === 'failed' ? 'Hindsight processing failed' : undefined
    });
    return !['completed', 'failed', 'cancelled'].includes(status);
  }

  private startCacheSyncTimer(): void {
    if (this.syncTimer) clearInterval(this.syncTimer);
    if (!this.configuration.get<boolean>('cache.backgroundSync', true)) return;
    const seconds = this.configuration.get<number>('cache.backgroundIntervalSeconds', 300);
    this.syncTimer = setInterval(() => {
      if (vscode.workspace.workspaceFolders?.length) void this.syncCache();
    }, Math.max(30, seconds) * 1000);
  }

  getConfigBackups(bankId?: string): BankConfigBackup[] {
    const all = this.context.globalState.get<BankConfigBackup[]>(this.backupKey) ?? [];
    return bankId ? all.filter((item) => item.bankId === bankId) : all;
  }

  clearConfigBackups(): void {
    void this.context.globalState.update(this.backupKey, []);
  }

  private async createConfigBackup(
    profile: ConnectionProfile,
    bankId: string,
    data: { config?: Record<string, unknown>; overrides?: Record<string, unknown> }
  ): Promise<void> {
    const config = data.config ?? data.overrides ?? {};
    const backup: BankConfigBackup = {
      id: `${Date.now()}-${bankId}`,
      timestamp: new Date().toISOString(),
      serverUrl: profile.serverUrl.replace(/\/+$/, ''),
      profileId: profile.id,
      bankId,
      missions: {
        retain_mission: config.retain_mission,
        observations_mission: config.observations_mission,
        reflect_mission: config.reflect_mission
      },
      directives: config.directives,
      mentalModels: config.mental_models
    };
    const all = this.context.globalState.get<BankConfigBackup[]>(this.backupKey) ?? [];
    all.unshift(backup);
    await this.context.globalState.update(this.backupKey, all.slice(0, 100));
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
    const profile = this.activeProfile();
    return profile ? new HindsightClient(profile, this.secrets, this.logger) : undefined;
  }

  private recordLmTool(name: string, bankId: string | undefined, success: boolean, error?: string, data?: unknown): void {
    const current = this.centralToolStats.get(name) ?? { successCount: 0, failureCount: 0 };
    current.bankId = bankId;
    current.lastCall = new Date().toISOString();
    current.lastError = success ? undefined : error;
    if (success) current.successCount++;
    else current.failureCount++;
    this.centralToolStats.set(name, current);
    let found: number | undefined;
    if (data && typeof data === 'object') {
      const results = (data as { results?: unknown }).results;
      if (Array.isArray(results)) found = results.length;
    }
    this.activity.add({
      timestamp: current.lastCall,
      event: 'language-model-tool',
      bankId: bankId ?? '',
      operation: name.startsWith('retain') ? 'retain' : name.startsWith('reflect') ? 'reflect' : 'recall',
      found,
      success,
      error
    });
  }

  private registerLanguageModelTools(): void {
    if (!vscode.lm || typeof vscode.lm.registerTool !== 'function') return;
    for (const tool of this.lmToolDisposables) tool.dispose();
    this.lmToolDisposables.length = 0;

    const register = <T>(name: string, description: string, invoke: (input: T) => Promise<unknown>, prepare?: (input: T) => { invocationMessage?: string; confirmationMessages?: { title: string; message: string } }) => {
      if (!this.configuration.get<boolean>(`mcp.tools.${name}`, true)) return;
      const disposable = vscode.lm.registerTool<T>(name, {
        invoke: async (options) => {
          const data = await invoke(options.input);
          return new vscode.LanguageModelToolResult([
            new vscode.LanguageModelTextPart(typeof data === 'string' ? data : JSON.stringify(data))
          ]);
        },
        prepareInvocation: prepare ? options => prepare(options.input) : undefined
      });
      this.lmToolDisposables.push(disposable);
      this.disposables.push(disposable);
    };

    const targets = () => ({
      globalBankId: this.configuration.get<string>('globalMemory.bankId', 'global'),
      projectBankId: this.projects[0]?.bankId
    });

    register<{ query: string; budget?: 'low' | 'mid' | 'high'; max_tokens?: number }>('recall_global', 'Globale NexMemory-Erinnerungen abrufen', async input => {
      const bankId = targets().globalBankId;
      if (!bankId) throw new Error('Keine globale Speicherbank konfiguriert');
      const result = await this.client()?.recall(bankId, input.query, normalizeRecallBudget(input.budget), input.max_tokens ?? 4096, this.configuration.get<number>('timeout.recall', 60000));
      this.recordLmTool('recall_global', bankId, Boolean(result?.ok), result?.error, result?.data);
      if (!result?.ok) throw new Error(result?.error ?? 'Recall fehlgeschlagen');
      return { bank: 'global', bankId, results: result.data };
    });

    register<{ query: string; budget?: 'low' | 'mid' | 'high'; max_tokens?: number }>('recall_project', 'Projekt-NexMemory-Erinnerungen abrufen', async input => {
      const bankId = targets().projectBankId;
      if (!bankId) throw new Error('Keine aktive Projektspeicherbank');
      const result = await this.client()?.recall(bankId, input.query, normalizeRecallBudget(input.budget), input.max_tokens ?? 4096, this.configuration.get<number>('timeout.recall', 60000));
      this.recordLmTool('recall_project', bankId, Boolean(result?.ok), result?.error, result?.data);
      if (!result?.ok) throw new Error(result?.error ?? 'Recall fehlgeschlagen');
      return { bank: 'project', bankId, results: result.data };
    });

    register<{ query: string; budget?: 'low' | 'mid' | 'high'; max_tokens?: number }>('recall_all', 'Globale und projektbezogene NexMemory-Erinnerungen abrufen', async input => {
      const bankTargets = targets();
      const responses: unknown[] = [];
      if (bankTargets.globalBankId) {
        const global = await this.client()?.recall(bankTargets.globalBankId, input.query, normalizeRecallBudget(input.budget), input.max_tokens ?? 4096, this.configuration.get<number>('timeout.recall', 60000));
        this.recordLmTool('recall_all', bankTargets.globalBankId, Boolean(global?.ok), global?.error, global?.data);
        responses.push({ source: 'global', bankId: bankTargets.globalBankId, ok: global?.ok, results: global?.data, error: global?.error });
      }
      if (bankTargets.projectBankId && bankTargets.projectBankId !== bankTargets.globalBankId) {
        const project = await this.client()?.recall(bankTargets.projectBankId, input.query, normalizeRecallBudget(input.budget), input.max_tokens ?? 4096, this.configuration.get<number>('timeout.recall', 60000));
        this.recordLmTool('recall_all', bankTargets.projectBankId, Boolean(project?.ok), project?.error, project?.data);
        responses.push({ source: 'project', bankId: bankTargets.projectBankId, ok: project?.ok, results: project?.data, error: project?.error });
      }
      if (!responses.length) throw new Error('Weder globale noch Projekt-Speicherbank ist zugeordnet');
      return { banks: responses };
    });

    register<{ text: string; tags?: string[] }>('retain_global', 'In globale NexMemory-Speicherbank speichern', async input => {
      const bankId = targets().globalBankId;
      if (!bankId) throw new Error('Keine globale Speicherbank konfiguriert');
      const result = await this.client()?.retain(bankId, input.text, input.tags, {
        async: this.configuration.get<boolean>('retain.asyncPreferred', true),
        timeoutMs: this.configuration.get<number>('timeout.retain', 180000)
      });
      if (result) await this.recordPendingRetain(bankId, input.text, result);
      this.recordLmTool('retain_global', bankId, Boolean(result?.ok), result?.error);
      if (!result?.ok) throw new Error(result?.error ?? 'Retain fehlgeschlagen');
      return { stored: true, bank: 'global', bankId };
    }, () => ({ invocationMessage: 'Die globale NexMemory-Speicherbank wird beschrieben.', confirmationMessages: { title: 'Globale Speicherbank ändern', message: 'Diese Änderung betrifft alle angebundenen Projekte. Fortfahren?' } }));

    register<{ text: string; tags?: string[] }>('retain_project', 'In Projekt-NexMemory-Speicherbank speichern', async input => {
      const bankTargets = targets();
      const bankId = bankTargets.projectBankId;
      if (!bankId) throw new Error('Keine aktive Projektspeicherbank');
      if (bankId === bankTargets.globalBankId) throw new Error('Projektbank entspricht der globalen Speicherbank');
      const result = await this.client()?.retain(bankId, input.text, input.tags, {
        async: this.configuration.get<boolean>('retain.asyncPreferred', true),
        timeoutMs: this.configuration.get<number>('timeout.retain', 180000)
      });
      if (result) await this.recordPendingRetain(bankId, input.text, result);
      this.recordLmTool('retain_project', bankId, Boolean(result?.ok), result?.error);
      if (!result?.ok) throw new Error(result?.error ?? 'Retain fehlgeschlagen');
      return { stored: true, bank: 'project', bankId };
    });

    register<{ text: string; tags?: string[] }>('retain_auto', 'Automatisch in NexMemory-Speicherbanken speichern', async input => {
      const bankTargets = targets();
      const lower = input.text.toLowerCase();
      const project = /projekt|architektur|datei|src\/|bug|fehler|migration|test|nexmemory|nexcook/.test(lower);
      const global = /präferenz|regel|kommunikation|infrastruktur|sicherheit|projektübergreifend|standard/.test(lower);
      const destinations = project && global ? ['global', 'project'] : global ? ['global'] : ['project'];
      const stored: unknown[] = [];
      for (const destination of destinations) {
        const bankId = destination === 'global' ? bankTargets.globalBankId : bankTargets.projectBankId;
        if (!bankId || (destination === 'project' && bankId === bankTargets.globalBankId)) continue;
        const result = await this.client()?.retain(bankId, input.text, input.tags, {
          async: this.configuration.get<boolean>('retain.asyncPreferred', true),
          timeoutMs: this.configuration.get<number>('timeout.retain', 180000)
        });
        if (result) await this.recordPendingRetain(bankId, input.text, result);
        this.recordLmTool('retain_auto', bankId, Boolean(result?.ok), result?.error);
        if (result?.ok) stored.push({ bank: destination, bankId });
      }
      if (!stored.length) throw new Error('Keine gültige Ziel-Speicherbank');
      return { stored: true, destinations: stored };
    }, () => ({ invocationMessage: 'NexMemory klassifiziert und speichert die Information.', confirmationMessages: { title: 'Information speichern', message: 'Die klassifizierte Information wird in die betroffenen Speicherbanken geschrieben.' } }));

    register<{ query: string; budget?: 'low' | 'mid' | 'high'; max_tokens?: number }>('reflect_global', 'Globale NexMemory-Reflexion', async input => {
      const bankId = targets().globalBankId;
      if (!bankId) throw new Error('Keine globale Speicherbank');
      const result = await this.client()?.reflect(bankId, input.query, normalizeRecallBudget(input.budget), input.max_tokens ?? 4096, this.configuration.get<number>('timeout.reflect', 300000));
      this.recordLmTool('reflect_global', bankId, Boolean(result?.ok), result?.error);
      if (!result?.ok) throw new Error(result?.error ?? 'Reflect fehlgeschlagen');
      return { bank: 'global', bankId, reflect: result.data };
    });

    register<{ query: string; budget?: 'low' | 'mid' | 'high'; max_tokens?: number }>('reflect_project', 'Projekt-NexMemory-Reflexion', async input => {
      const bankId = targets().projectBankId;
      if (!bankId) throw new Error('Keine aktive Projektspeicherbank');
      const result = await this.client()?.reflect(bankId, input.query, normalizeRecallBudget(input.budget), input.max_tokens ?? 4096, this.configuration.get<number>('timeout.reflect', 300000));
      this.recordLmTool('reflect_project', bankId, Boolean(result?.ok), result?.error);
      if (!result?.ok) throw new Error(result?.error ?? 'Reflect fehlgeschlagen');
      return { bank: 'project', bankId, reflect: result.data };
    });

    register<Record<string, never>>('memory_status', 'NexMemory-Status', async () => {
      const bankTargets = targets();
      this.recordLmTool('memory_status', bankTargets.projectBankId ?? bankTargets.globalBankId, true);
      return { status: 'configured', globalBankId: bankTargets.globalBankId ?? null, projectBankId: bankTargets.projectBankId ?? null };
    });
  }

  async registerMcp(): Promise<void> {
    if (!this.configuration.get<boolean>('autoRegisterMcp', true)) return;
    const mode = this.configuration.get<'central' | 'separate' | 'disabled'>('mcp.mode', 'central');
    if (mode === 'disabled') {
      this.mcpRegistration?.dispose();
      this.mcpProvider.setState(this.profiles, this.projects, undefined, this.activeProfile()?.id, this.configuration.get<string>('globalMemory.bankId', 'global'), 'disabled');
      await this.centralMcpServer?.dispose();
      this.centralMcpServer = undefined;
      return;
    }
    if (mode === 'central') {
      if (!this.centralMcpServer) {
        this.centralMcpServer = new CentralMcpServer({
          targets: () => ({
            globalBankId: this.configuration.get<string>('globalMemory.bankId', 'global'),
            projectBankId: this.projects[0]?.bankId,
            profileId: this.activeProfile()?.id,
            serverUrl: this.activeProfile()?.serverUrl
          }),
          recall: async (bankId, query, budget, maxTokens) => {
            const client = this.client();
            if (!client) return { ok: false, error: 'Kein aktives Hindsight-Profil' };
            return client.recall(bankId, query, budget, maxTokens, this.configuration.get<number>('timeout.recall', 60000));
          },
          retain: async (bankId, text, tags) => {
            const client = this.client();
            if (!client) return { ok: false, error: 'Kein aktives Hindsight-Profil' };
            const result = await client.retain(bankId, text, tags, {
              async: this.configuration.get<boolean>('retain.asyncPreferred', true),
              timeoutMs: this.configuration.get<number>('timeout.retain', 180000)
            });
            await this.recordPendingRetain(bankId, text, result);
            return result;
          },
          reflect: async (bankId, query, budget, maxTokens) => {
            const client = this.client();
            if (!client) return { ok: false, error: 'Kein aktives Hindsight-Profil' };
            return client.reflect(bankId, query, budget, maxTokens, this.configuration.get<number>('timeout.reflect', 300000));
          },
          toolEnabled: (toolName) => this.configuration.get<boolean>(`mcp.tools.${toolName}`, true),
          recordTool: (toolName, bankId, success, error, count) => {
            const current = this.centralToolStats.get(toolName) ?? {
              successCount: 0,
              failureCount: 0
            };
            current.bankId = bankId;
            current.lastCall = new Date().toISOString();
            current.lastError = success ? undefined : error;
            if (success) current.successCount++;
            else current.failureCount++;
            this.centralToolStats.set(toolName, current);
            this.activity.add({
              timestamp: current.lastCall,
              event: 'central-mcp-tool',
              bankId: bankId ?? '',
              operation: toolName.startsWith('retain') ? 'retain' : toolName.startsWith('reflect') ? 'reflect' : 'recall',
              found: count,
              success,
              error
            });
          }
        }, this.logger);
      }
      const centralUrl = await this.centralMcpServer.start();
      this.mcpProvider.setState(this.profiles, this.projects, undefined, this.activeProfile()?.id, this.configuration.get<string>('globalMemory.bankId', 'global'), 'central', centralUrl);
      this.mcpRegistration?.dispose();
      this.mcpRegistration = vscode.lm.registerMcpServerDefinitionProvider('nexMemory.mcp', this.mcpProvider);
      this.disposables.push(this.mcpRegistration);
      return;
    }
    const secretHeaders: Record<string, Record<string, string>> = {};
    for (const profile of this.profiles) {
      const secret = await this.secrets.get(profile.id);
      if (!secret) continue;
      if (profile.authMethod === 'bearer') secretHeaders[profile.id] = { Authorization: `Bearer ${secret}` };
      else if (profile.authMethod === 'api-key') secretHeaders[profile.id] = { 'X-API-Key': secret };
      else if (profile.customHeaderName?.trim()) secretHeaders[profile.id] = { [profile.customHeaderName.trim()]: secret };
    }
    this.mcpProvider.setState(this.profiles, this.projects, secretHeaders, this.activeProfile()?.id, this.configuration.get<string>('globalMemory.bankId', 'global'), 'separate');
    this.mcpRegistration?.dispose();
    this.mcpRegistration = vscode.lm.registerMcpServerDefinitionProvider('nexMemory.mcp', this.mcpProvider);
    this.disposables.push(this.mcpRegistration);
  }

  async initialize(): Promise<void> {
    if (!this.configuration.get<boolean>('enabled', true)) return;
    if (this.initializing) {
      this.initializeAgain = true;
      return;
    }
    this.initializing = true;
    try {
      do {
        this.initializeAgain = false;
        await this.initializeOnce();
      } while (this.initializeAgain);
    } finally {
      this.initializing = false;
    }
  }

  private async initializeOnce(): Promise<void> {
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
        const match = existing.find((item) => item.projectId === project.projectId)
          ?? existing.find((item) => item.folderUri === project.folderUri && item.projectId.startsWith('folder:'));
        return match ? { ...project, bankId: match.bankId, status: match.status } : project;
      });
      await this.migrateLegacyBankNames();
      await this.context.workspaceState.update(this.projectKey, this.projects);
      const error = await this.ensureProjectBanks();
      await this.registerGlobalMemory();
      this.mcpProvider.setState(this.profiles, this.projects, undefined, this.activeProfile()?.id, this.configuration.get<string>('globalMemory.bankId', 'global'));
      if (this.configuration.get<boolean>('cache.syncOnProjectChange', true)) await this.syncCache(this.projects[0]?.bankId);
      if (error) {
        this.statusBar.setState('Fehler', 'warning', error);
        this.logger.warn(error);
      } else {
        this.statusBar.setState(this.projects[0]?.bankId ? this.projects[0].name : 'Nicht zugeordnet', 'database');
      }
  }

  // Bis 0.2.0 wurde die Bank-ID aus der Git-Adresse gebildet. Nur solche automatisch
  // erzeugten Zuordnungen werden einmalig gelöst und danach nach Ordnername neu angelegt.
  private async migrateLegacyBankNames(): Promise<void> {
    const migratedKey = 'nexMemory.bankNamesMigrated';
    if (this.context.workspaceState.get<boolean>(migratedKey)) return;
    if (!['autoInitialize', 'autoCreateBank', 'projectMemory.enabled'].every(key => this.configuration.get<boolean>(key, true))) return;
    for (const project of this.projects) {
      const legacy = this.safeBankId(project.projectId.replace(/^git:/, ''));
      if (project.bankId?.toLowerCase() === legacy && legacy !== this.safeBankId(project.name)) {
        this.logger.info(`Alte Zuordnung "${project.bankId}" wird durch "${this.safeBankId(project.name)}" ersetzt`);
        project.bankId = undefined;
        project.status = 'detected';
      }
    }
    await this.context.workspaceState.update(migratedKey, true);
  }

  private async ensureProjectBanks(): Promise<string | undefined> {
    if (!this.configuration.get<boolean>('autoInitialize', true)) return;
    const client = this.client();
    if (!client) return;
    for (const project of this.projects) {
      if (!this.configuration.get<boolean>('projectMemory.enabled', true)) break;
      if (project.bankId) {
        const existing = await client.findBank(project.bankId);
        if (existing.ok) continue;
        if (!existing.notFound) return `Speicherbankprüfung fehlgeschlagen: ${existing.error ?? 'Unbekannter Fehler'}`;
        if (!this.configuration.get<boolean>('autoCreateBank', true)) continue;
      }
      if (!this.configuration.get<boolean>('autoCreateBank', true)) continue;
      const bankId = project.bankId ?? this.safeBankId(project.name);
      if (bankId === this.configuration.get<string>('globalMemory.bankId', 'global')) {
        return `Projektbank "${bankId}" entspricht der globalen Bank und wird nicht automatisch zugeordnet.`;
      }
      const preview = await client.findBank(bankId);
      if (preview.ok) {
        if (!project.bankId) {
          const choice = await vscode.window.showWarningMessage(
            `Die Speicherbank "${bankId}" existiert bereits. Soll sie dem Projekt "${project.name}" zugeordnet werden?`,
            { modal: true }, 'Zuordnen'
          );
          if (choice !== 'Zuordnen') continue;
        }
        project.bankId = bankId;
        project.status = 'active';
        continue;
      }
      if (!preview.notFound) return `Speicherbankprüfung fehlgeschlagen: ${preview.error ?? 'Unbekannter Fehler'}`;
      const created = await client.createBank(bankId);
      if (created.ok) {
        project.bankId = bankId;
        project.status = 'active';
        this.logger.info(`Projekt-Speicherbank erstellt: ${bankId}`);
      } else return `Speicherbank "${bankId}" konnte nicht erstellt werden: ${created.error ?? 'Unbekannter Fehler'}`;
      await this.context.workspaceState.update(this.projectKey, this.projects);
    }
    await this.context.workspaceState.update(this.projectKey, this.projects);
  }

  private async registerGlobalMemory(): Promise<void> {
    if (!this.configuration.get<boolean>('globalMemory.enabled', true)) return;
    const client = this.client();
    if (!client) return;
    const bankId = this.configuration.get<string>('globalMemory.bankId', 'global');
    const result = await client.findBank(bankId);
    if (result.notFound && this.configuration.get<boolean>('autoCreateBank', true)) {
      await client.createBank(bankId);
    }
  }

  private safeBankId(projectId: string): string {
    return projectId.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'projekt';
  }

  watchGit(): void {
    for (const watcher of this.gitWatchers) watcher.dispose();
    this.gitWatchers = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      for (const pattern of ['.git', '.git/HEAD', '.git/config']) {
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, pattern));
        const changed = () => {
          if (this.gitTimer) clearTimeout(this.gitTimer);
          this.gitTimer = setTimeout(() => { void this.initialize(); }, 500);
        };
        this.gitWatchers.push(watcher, watcher.onDidCreate(changed), watcher.onDidChange(changed), watcher.onDidDelete(changed));
      }
    }
  }

  async setApiKey(): Promise<void> {
    const profile = this.activeProfile();
    if (!profile) return;
    const value = await vscode.window.showInputBox({ title: 'NexMemory API-Key', prompt: `API-Key für ${profile.name}`, password: true, ignoreFocusOut: true });
    if (value) await this.secrets.set(profile.id, value);
  }

  async removeApiKey(): Promise<void> {
    const profile = this.activeProfile();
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
    const result = await this.client()?.retain(target, text, undefined, {
      async: this.configuration.get<boolean>('retain.asyncPreferred', true),
      timeoutMs: this.configuration.get<number>('timeout.retain', 180000)
    });
    if (result) await this.recordPendingRetain(target, text, result);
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
    const budget = normalizeRecallBudget(this.configuration.get<unknown>('recall.budget', 'mid'));
    const maxTokens = this.configuration.get<number>('recall.maxTokens', 4096);
    const result = await this.client()?.recall(target, query, budget, maxTokens, this.configuration.get<number>('timeout.recall', 60000));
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
    const budget = normalizeRecallBudget(this.configuration.get<unknown>('recall.budget', 'mid'));
    const maxTokens = this.configuration.get<number>('recall.maxTokens', 4096);
    const result = await this.client()?.reflect(bankId, query, budget, maxTokens, this.configuration.get<number>('timeout.reflect', 300000));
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
    this.mcpProvider.setState(this.profiles, this.projects, undefined, this.activeProfile()?.id, this.configuration.get<string>('globalMemory.bankId', 'global'));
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
    this.mcpProvider.setState(this.profiles, this.projects, undefined, this.activeProfile()?.id, this.configuration.get<string>('globalMemory.bankId', 'global'));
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
  openSettings(section = 'Übersicht'): void { this.settings.open(section); }

  async showStatusMenu(): Promise<void> {
    const choice = await vscode.window.showQuickPick([
      'Einstellungen öffnen',
      'Verbindung testen',
      'Speicherbank wechseln',
      'Erinnerung speichern',
      'Gedächtnis durchsuchen',
      'MCP aktualisieren',
      'Aktivitätsübersicht öffnen',
      'Agent-Hooks installieren',
      'Diagnose öffnen'
    ], { placeHolder: 'NexMemory-Aktion auswählen' });
    const commands: Record<string, string> = {
      'Einstellungen öffnen': 'nexMemory.openSettings',
      'Verbindung testen': 'nexMemory.testConnection',
      'Speicherbank wechseln': 'nexMemory.selectBank',
      'Erinnerung speichern': 'nexMemory.retainMemory',
      'Gedächtnis durchsuchen': 'nexMemory.recallMemory',
      'MCP aktualisieren': 'nexMemory.refreshMcp',
      'Aktivitätsübersicht öffnen': 'nexMemory.openActivity',
      'Agent-Hooks installieren': 'nexMemory.installHooks',
      'Diagnose öffnen': 'nexMemory.runDiagnostics'
    };
    if (choice) await vscode.commands.executeCommand(commands[choice]!);
  }

  async checkAgentIntegration(): Promise<void> {
    this.logger.channel.show();
    const profile = this.activeProfile();
    const hookStatus = this.hookInstaller.status();
    this.logger.info(`NexMemory-Integration: Umgebung ${vscode.env.remoteName ?? 'Lokal'}; Workspace Trust ${vscode.workspace.isTrusted}`);
    if (!profile) {
      this.logger.error('Agentenintegration: Kein aktives Verbindungsprofil');
      return;
    }
    const client = new HindsightClient(profile, this.secrets, this.logger);
    const connection = await client.test();
    this.logger.info(connection.ok ? 'Hindsight REST-API: erreichbar' : `Hindsight REST-API: nicht erreichbar (${connection.error ?? 'Unbekannt'})`);
    const globalId = this.configuration.get<string>('globalMemory.bankId', 'global');
    const global = await client.findBank(globalId);
    this.logger.info(global.ok ? `Globale Speicherbank: erreichbar (${globalId})` : `Globale Speicherbank: nicht erreichbar (${global.error ?? 'Unbekannt'})`);
    const projectId = this.projects[0]?.bankId;
    if (projectId) {
      if (projectId === globalId) {
        this.logger.error(`Projekt-Speicherbank: ungültig, identisch mit globaler Bank (${globalId})`);
      } else {
        const project = await client.findBank(projectId);
        this.logger.info(project.ok ? `Projektspeicherbank: erreichbar (${projectId})` : `Projektspeicherbank: nicht erreichbar (${project.error ?? 'Unbekannt'})`);
      }
    } else {
      this.logger.warn('Projektspeicherbank: keine gültige Zuordnung');
    }
    this.logger.info(`MCP-Provider registriert: ${this.mcpRegistration ? 'ja' : 'nein'}; öffentliche MCP-Werkzeugaufrufe sind in dieser Extension-API nicht beobachtbar.`);
    const toolMode = this.configuration.get<'central' | 'separate' | 'disabled'>('mcp.mode', 'central');
    this.logger.info(`MCP-Modus: ${toolMode}; zentraler Endpunkt ${toolMode === 'central' ? (this.centralMcpServer?.getUrl() ?? 'nicht gestartet') : 'nicht aktiv'}`);
    for (const tool of this.getCentralToolDiagnostics()) {
      this.logger.info(`MCP-Werkzeug ${tool.name}: ${tool.registration}; Zielbank ${tool.bankId ?? '—'}; aktiviert ${tool.enabled ? 'ja' : 'nein'}; Erfolg ${tool.successCount}; Fehler ${tool.failureCount}; letzter Fehler ${tool.lastError ?? '—'}`);
    }
    this.logger.info(`Agentenanweisung bereitgestellt: ${hookStatus.instructionInstalled ? 'ja' : 'nein'}; Pfad ${hookStatus.instructionPath}`);
    this.logger.info(`Agent-Hooks installiert: ${hookStatus.installed ? 'ja' : 'nein'}; Hook-Brücke ${this.hookBridge.getUrl() ? 'aktiv' : 'nicht aktiv'}; Kontextübergabe nur über offiziell unterstützte Hook-Ausgaben.`);
    if (projectId && projectId !== globalId) {
      const recall = await client.recall(
        projectId,
        'integration test project memory availability',
        normalizeRecallBudget(this.configuration.get<unknown>('recall.budget', 'mid')),
        this.configuration.get<number>('recall.maxTokens', 4096)
      );
      this.logger.info(recall.ok ? 'Recall-Test Projektspeicherbank: erfolgreich' : `Recall-Test Projektspeicherbank: fehlgeschlagen (${recall.error ?? 'Unbekannt'})`);
    }
  }

  async diagnose(): Promise<void> {
    this.logger.channel.show();
    const client = this.client();
    this.logger.info(`Umgebung: ${vscode.env.remoteName ?? 'Lokal'}; Workspace Trust: ${vscode.workspace.isTrusted}`);
    this.logger.info(`Agent-Hooks: ${this.hookInstaller.status().installed ? 'installiert' : 'nicht installiert'}; ${this.hookInstaller.status().configPath}`);
    this.logger.info('Unterstützte Hook-Kontextübergabe: sessionStart und Pre/Post-Tool (je nach gewähltem Harness). UserPromptSubmit hat in Copilot-Command-Hooks keine Kontextausgabe.');
    this.logger.info(`Aktivitätsdaten: ${this.activity.getAll().length} Einträge`);
    if (!client) {
      this.logger.error('Kein aktives Verbindungsprofil');
      return;
    }
    const result = await client.test();
    this.logger.info(result.ok ? 'Hindsight-Verbindung erreichbar' : `Hindsight-Prüfung fehlgeschlagen: ${result.error ?? 'Unbekannt'}`);
    const version = await client.getVersion();
    if (version.ok) this.logger.info(`Hindsight-Version/Feature-Flags: ${JSON.stringify(version.data).slice(0, 500)}`);
  }

  private async startHookAutomation(): Promise<void> {
    if (!this.configuration.get<boolean>('automation.hooks.enabled', true)) return;
    const bridgeUrl = await this.hookBridge.start();
    if (!bridgeUrl) return;
    const installed = this.hookInstaller.install(bridgeUrl);
    if (this.configuration.get<boolean>('agentInstructions.enabled', true)) {
      this.hookInstaller.installInstruction(
        this.configuration.get<string>('agentInstructions.text', HookInstaller.defaultInstruction)
      );
    }
    this.logger.info(`NexMemory Agent-Hooks installiert: ${installed.configPath}`);
  }

  async installHooks(): Promise<void> {
    const bridgeUrl = this.hookBridge.getUrl() ?? await this.hookBridge.start();
    if (!bridgeUrl) throw new Error('Hook-Brücke konnte nicht gestartet werden');
    const result = this.hookInstaller.install(bridgeUrl);
    this.hookInstaller.installInstruction(
      this.configuration.get<string>('agentInstructions.text', HookInstaller.defaultInstruction)
    );
    this.activity.add({ timestamp: new Date().toISOString(), event: 'hook-install', bankId: '', operation: 'tool', success: true });
    vscode.window.showInformationMessage(`NexMemory Agent-Hooks installiert: ${result.configPath}`);
  }

  getAgentInstruction(): string {
    const saved = this.configuration.get<string>('agentInstructions.text', '');
    if (saved.trim()) return saved;
    return this.configuration.get<string>('memory.language', 'de') === 'en'
      ? HookInstaller.defaultInstructionEnglish
      : this.hookInstaller.readInstruction();
  }

  async saveAgentInstruction(value: string): Promise<string> {
    await this.configuration.update('agentInstructions.text', value);
    return this.hookInstaller.installInstruction(value);
  }

  async resetAgentInstruction(): Promise<void> {
    const language = this.configuration.get<string>('memory.language', 'de');
    const instruction = language === 'en' ? HookInstaller.defaultInstructionEnglish : HookInstaller.defaultInstruction;
    await this.configuration.update('agentInstructions.text', instruction);
    this.hookInstaller.installInstruction(instruction);
  }

  async removeHooks(): Promise<void> {
    this.hookInstaller.remove();
    this.activity.add({ timestamp: new Date().toISOString(), event: 'hook-remove', bankId: '', operation: 'tool', success: true });
    vscode.window.showInformationMessage('NexMemory Agent-Hooks entfernt.');
  }

  getActivity(): ActivityEntry[] {
    return this.activity.getAll();
  }

  getCentralToolDiagnostics(): Array<{
    name: string;
    mode: 'central' | 'separate' | 'disabled';
    enabled: boolean;
    bankId?: string;
    registration: 'registered' | 'disabled' | 'unknown';
    lastCall?: string;
    lastError?: string;
    successCount: number;
    failureCount: number;
  }> {
    const mode = this.configuration.get<'central' | 'separate' | 'disabled'>('mcp.mode', 'central');
    const names = [
      'recall_global', 'recall_project', 'recall_all',
      'retain_global', 'retain_project', 'retain_auto',
      'reflect_global', 'reflect_project', 'memory_status'
    ];
    return names.map(name => {
      const enabled = this.configuration.get<boolean>(`mcp.tools.${name}`, true);
      const stat = this.centralToolStats.get(name);
      const targets = mode === 'central' ? {
        global: this.configuration.get<string>('globalMemory.bankId', 'global'),
        project: this.projects[0]?.bankId
      } : undefined;
      let bankId = stat?.bankId;
      if (!bankId && targets) {
        if (name.includes('global')) bankId = targets.global;
        if (name.includes('project')) bankId = targets.project;
      }
      return {
        name,
        mode,
        enabled,
        bankId,
        registration: mode === 'central' ? (enabled ? 'registered' : 'disabled') : 'unknown',
        lastCall: stat?.lastCall,
        lastError: stat?.lastError,
        successCount: stat?.successCount ?? 0,
        failureCount: stat?.failureCount ?? 0
      };
    });
  }

  clearActivity(): void {
    this.activity.clear();
  }

  private truncateForTokens(text: string, tokens: number): string {
    return text.slice(0, Math.max(0, tokens * 4));
  }

  private async cachedRecall(
    bankId: string,
    query: string,
    budget: RecallBudget,
    cacheKey: string,
    maxTokens = 4096
  ): Promise<{ text: string; found: number; cacheHit: boolean; success: boolean }> {
    const cacheSeconds = this.configuration.get<number>('automation.context.cacheSeconds', 300);
    const now = Date.now();
    const cached = this.recallCache.get(cacheKey);
    if (cached && cached.expires > now) return { text: cached.text, found: 0, cacheHit: true, success: true };
    const client = this.client();
    if (!client) return { text: '', found: 0, cacheHit: false, success: false };
    const started = Date.now();
    const result = await client.recall(
      bankId,
      query,
      normalizeRecallBudget(budget),
      maxTokens,
      this.configuration.get<number>('timeout.recall', 60000)
    );
    const elapsed = Date.now() - started;
    let text = '';
    if (result.ok && result.data) text = JSON.stringify(result.data);
    const found = result.ok && result.data && typeof result.data === 'object'
      ? Array.isArray((result.data as { results?: unknown[] }).results) ? (result.data as { results: unknown[] }).results.length : 0
      : 0;
    this.recallCount++;
    this.activity.add({
      timestamp: new Date().toISOString(), event: 'recall', bankId, operation: 'recall',
      found, responseMs: elapsed, success: result.ok, error: result.ok ? undefined : result.error,
      cacheHit: false
    });
    if (result.ok) this.recallCache.set(cacheKey, { expires: now + cacheSeconds * 1000, text });
    this.updateStatus();
    return { text, found, cacheHit: false, success: result.ok };
  }

  private async prepareSessionContext(): Promise<string> {
    if (!this.configuration.get<boolean>('agentIntegration.enabled', true)
      || !this.configuration.get<boolean>('automation.sessionStart.enabled', true)
      || !this.configuration.get<boolean>('agentIntegration.recallOnStart', true)) return '';
    const parts: string[] = [];
    const globalId = this.configuration.get<string>('globalMemory.bankId', 'global');
    const globalEnabled = this.configuration.get<boolean>('globalMemory.enabled', true);
    const projectId = this.projects[0]?.bankId;
    if (globalEnabled) {
      const recallBudget = normalizeRecallBudget(this.configuration.get<unknown>('recall.budget', 'mid'));
      const global = await this.cachedRecall(globalId, 'global rules preferences cross-project conventions', recallBudget, `global:${globalId}:session`, this.configuration.get<number>('recall.maxTokens', 4096));
      if (global.success && global.text) parts.push(`Globales NexMemory-Wissen:\n${this.truncateForTokens(global.text, this.configuration.get<number>('automation.context.globalTokens', 1500))}`);
    }
    if (projectId && this.configuration.get<boolean>('projectMemory.enabled', true)) {
      const recallBudget = normalizeRecallBudget(this.configuration.get<unknown>('recall.budget', 'mid'));
      const project = await this.cachedRecall(projectId, 'current project status architecture decisions open tasks known issues solutions', recallBudget, `project:${projectId}:session`, this.configuration.get<number>('recall.maxTokens', 4096));
      if (project.success && project.text) parts.push(`Projektwissen ${projectId}:\n${this.truncateForTokens(project.text, this.configuration.get<number>('automation.context.projectTokens', 4000))}`);
    }
    return parts.join('\n\n');
  }

  private async preparePromptRecall(prompt: string): Promise<void> {
    if (!this.configuration.get<boolean>('agentIntegration.enabled', true)
      || !this.configuration.get<boolean>('agentIntegration.recallOnPrompt', true)
      || !this.configuration.get<boolean>('automation.promptRecall.enabled', false)
      || !prompt.trim()) return;
    const query = prompt.trim().slice(0, 500);
    const projectId = this.projects[0]?.bankId;
    if (projectId) await this.cachedRecall(projectId, query, normalizeRecallBudget(this.configuration.get<unknown>('recall.budget', 'mid')), `prompt:${projectId}:${query}`, this.configuration.get<number>('recall.maxTokens', 4096));
  }

  private async prepareToolContext(toolName: string, toolInput: unknown): Promise<string> {
    if (!this.configuration.get<boolean>('automation.preTool.enabled', false)) return '';
    const text = typeof toolInput === 'object' && toolInput ? JSON.stringify(toolInput).slice(0, 300) : '';
    const query = `${toolName} ${text}`.trim();
    if (!query) return '';
    const projectId = this.projects[0]?.bankId;
    if (!projectId) return '';
    const result = await this.cachedRecall(projectId, query, normalizeRecallBudget(this.configuration.get<unknown>('recall.budget', 'mid')), `tool:${projectId}:${toolName}`, this.configuration.get<number>('recall.maxTokens', 4096));
    return result.success && result.text ? this.truncateForTokens(result.text, 500) : '';
  }

  private async preparePostToolContext(toolName: string, _toolInput: unknown, toolResponse: unknown): Promise<string> {
    if (!this.configuration.get<boolean>('automation.postTool.enabled', false)) return '';
    if (!toolName || typeof toolResponse === 'undefined') return '';
    this.activity.add({ timestamp: new Date().toISOString(), event: 'postToolUse', bankId: this.projects[0]?.bankId ?? '', operation: 'tool', success: true });
    return '';
  }

  private compactPayload(payload: unknown): string {
    if (!payload || typeof payload !== 'object') return '';
    const source = payload as Record<string, unknown>;
    const candidateKeys = ['current_task', 'currentTask', 'summary', 'decisions', 'open_tasks', 'openTasks', 'known_issues', 'knownIssues', 'results'];
    const compact: Record<string, unknown> = {};
    for (const key of candidateKeys) {
      const value = source[key];
      if (typeof value === 'string' || Array.isArray(value) || (value && typeof value === 'object')) compact[key] = value;
    }
    return JSON.stringify(compact).slice(0, 3000);
  }

  private async saveCompactContext(payload: unknown): Promise<void> {
    if (!this.configuration.get<boolean>('automation.preCompact.enabled', false)) return;
    const text = this.compactPayload(payload);
    if (text) await this.retainProject(text, 'preCompact');
  }

  private async saveStopContext(payload: unknown): Promise<void> {
    if (!this.configuration.get<boolean>('agentIntegration.enabled', true)
      || !this.configuration.get<boolean>('agentIntegration.retainOnStop', true)
      || !this.configuration.get<boolean>('automation.stop.enabled', false)) return;
    const text = this.compactPayload(payload);
    if (text) await this.retainProject(text, 'agentStop');
  }

  private async saveSessionEndContext(payload: unknown): Promise<void> {
    if (!this.configuration.get<boolean>('automation.sessionEnd.enabled', false)) return;
    const reason = typeof payload === 'object' && payload && 'reason' in payload
      ? String((payload as { reason?: unknown }).reason ?? '')
      : '';
    if (reason) await this.retainProject(`Session beendet: ${reason}`, 'sessionEnd');
  }

  private async retainProject(text: string, event: string): Promise<void> {
    const bankId = this.projects[0]?.bankId;
    const client = this.client();
    if (!bankId || !client) return;
    this.recallCache.clear();
    const started = Date.now();
    const result = await client.retain(bankId, text, ['nexmemory', 'automation', event], {
      async: this.configuration.get<boolean>('retain.asyncPreferred', true),
      timeoutMs: this.configuration.get<number>('timeout.retain', 180000)
    });
    await this.recordPendingRetain(bankId, text, result);
    this.retainCount++;
    this.activity.add({
      timestamp: new Date().toISOString(), event, bankId, operation: 'retain',
      responseMs: Date.now() - started, success: result.ok, error: result.ok ? undefined : result.error
    });
    this.updateStatus();
  }

  private updateStatus(): void {
    if (!this.configuration.get<boolean>('statusBar.enabled', true)) return;
    const globalEnabled = this.configuration.get<boolean>('globalMemory.enabled', true);
    const projectEnabled = this.configuration.get<boolean>('projectMemory.enabled', true);
    const scope = globalEnabled && projectEnabled ? 'Global + Projekt' : globalEnabled ? 'Global' : projectEnabled ? 'Projekt' : 'Deaktiviert';
    this.statusBar.setState(`${scope} | ${this.recallCount} Recall | ${this.retainCount} Retain`, 'database', 'NexMemory-Aktivitätsstatus');
  }

  dispose(): void {
    if (this.gitTimer) clearTimeout(this.gitTimer);
    if (this.syncTimer) clearInterval(this.syncTimer);
    void this.centralMcpServer?.dispose();
    for (const watcher of this.gitWatchers) watcher.dispose();
    for (const disposable of this.disposables) disposable.dispose();
    this.statusBar.dispose();
    this.mcpProvider.dispose();
    this.logger.dispose();
  }
}
