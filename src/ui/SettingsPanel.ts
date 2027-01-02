import * as vscode from 'vscode';
import { ConfigurationService } from '../configuration/ConfigurationService';
import { ConnectionProfile, ProjectInfo } from '../types';
import { ProjectInitializationOptions, ProjectInitializationState } from '../projects/ProjectInitializationService';
import { AIProfile, AIModel, AIRole } from '../ai/AIConnectionService';

interface SettingsCallbacks {
  getProfiles(): ConnectionProfile[];
  saveProfiles(profiles: ConnectionProfile[], activeId: string): Promise<void>;
  testProfile(profile: ConnectionProfile, apiKey?: string): Promise<{ ok: boolean; status?: number; error?: string }>;
  setApiKey(profileId: string, value: string): Promise<void>;
  removeApiKey(profileId: string): Promise<void>;
  listBanks(profileId?: string): Promise<unknown[]>;
  loadMission(bankId: string, mission: 'retain_mission' | 'observations_mission' | 'reflect_mission'): Promise<string>;
  saveMission(bankId: string, mission: 'retain_mission' | 'observations_mission' | 'reflect_mission', value: string): Promise<void>;
  getProjects(): ProjectInfo[];
  getVersion(): string;
  getInitializationState(): ProjectInitializationState;
  getGlobalInitializationState(): ProjectInitializationState;
  getInitializationDefaults(): Partial<ProjectInitializationOptions>;
  getAIProfiles(): AIProfile[];
  getActiveAIProfile(): AIProfile | undefined;
  saveAIProfiles(profiles: AIProfile[], activeId: string): Promise<void>;
  setAIApiKey(profileId: string, value: string): Promise<void>;
  removeAIApiKey(profileId: string): Promise<void>;
  listAIModels(profile: AIProfile): Promise<AIModel[]>;
  testAIConnection(profile: AIProfile): Promise<{ ok: boolean; models: AIModel[]; error?: string }>;
  testAIModel(profile: AIProfile, role: AIRole): Promise<{ ok: boolean; text?: string; error?: string }>;
  previewInitialization(options: Partial<ProjectInitializationOptions>): Promise<{
    fileCount: number; complete: boolean; estimatedInputTokens: number; skippedLargeFiles: number;
  }>;
  checkInitializationGaps(): Promise<string>;
  startInitialization(options: Partial<ProjectInitializationOptions>): Promise<ProjectInitializationState>;
  startGlobalInitialization(text: string): Promise<void>;
  pauseInitialization(): void;
  resumeInitialization(): Promise<void>;
  cancelInitialization(): void;
  getActivity(): Array<{ timestamp: string; event: string; bankId: string; operation: string; found?: number; tokens?: number; responseMs?: number; success: boolean; error?: string; cacheHit?: boolean }>;
  getCacheState(): Promise<unknown>;
  syncCache(bankId?: string): Promise<void>;
  clearCache(scope: 'project' | 'global' | 'all', bankId?: string): Promise<void>;
  getAgentInstruction(): string;
  saveAgentInstruction(value: string): Promise<string>;
  resetAgentInstruction(): Promise<void>;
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
  }>;
  refresh(): Promise<void>;
}

export class SettingsPanel {
  private panel: vscode.WebviewPanel | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly configuration: ConfigurationService,
    private readonly callbacks: SettingsCallbacks
  ) {}

  updateInitializationState(state: ProjectInitializationState): void {
    void this.panel?.webview.postMessage({ type: 'initializationState', state });
  }

  updateGlobalInitializationState(state: ProjectInitializationState): void {
    void this.panel?.webview.postMessage({ type: 'globalInitializationState', state });
  }

  open(section = 'Übersicht'): void {
    if (this.panel) {
      this.panel.reveal();
      void this.panel.webview.postMessage({ type: 'navigate', section });
      return;
    }
    this.panel = vscode.window.createWebviewPanel(
      'nexMemorySettings',
      'NexMemory Einstellungen',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    this.panel.webview.html = this.html();
    this.panel.webview.onDidReceiveMessage((message) => void this.onMessage(message));
    this.panel.onDidDispose(() => { this.panel = undefined; });
  }

  private async onMessage(message: unknown): Promise<void> {
    if (!message || typeof message !== 'object') return;
    const request = message as {
      type?: string; profile?: ConnectionProfile; profiles?: ConnectionProfile[];
      activeId?: string; profileId?: string; apiKey?: string;
      bankId?: string; mission?: 'retain_mission' | 'observations_mission' | 'reflect_mission'; value?: string;
      section?: string;
    };
    if (request.type === 'getState') {
      await this.sendState();
      return;
    }
    if (request.type === 'saveAIProfiles' && Array.isArray((message as { profiles?: AIProfile[] }).profiles)) {
      const payload = message as { profiles: AIProfile[]; activeId: string };
      await this.callbacks.saveAIProfiles(payload.profiles, payload.activeId);
      await this.sendState();
      await this.panel?.webview.postMessage({ type: 'notice', text: 'KI-Anbindung gespeichert.', level: 'success' });
      return;
    }
    if (request.type === 'setAIApiKey' && typeof (message as { profileId?: string }).profileId === 'string') {
      const value = await vscode.window.showInputBox({
        title: 'NexMemory KI-API-Key',
        prompt: 'API-Key sicher in SecretStorage hinterlegen',
        password: true,
        ignoreFocusOut: true
      });
      if (value) await this.callbacks.setAIApiKey((message as { profileId: string }).profileId, value);
      await this.sendState();
      return;
    }
    if (request.type === 'removeAIApiKey' && typeof (message as { profileId?: string }).profileId === 'string') {
      await this.callbacks.removeAIApiKey((message as { profileId: string }).profileId);
      await this.sendState();
      return;
    }
    if (request.type === 'testAIConnection' && (message as { profile?: AIProfile }).profile) {
      const result = await this.callbacks.testAIConnection((message as { profile: AIProfile }).profile);
      await this.panel?.webview.postMessage({ type: 'aiTestResult', result });
      return;
    }
    if (request.type === 'listAIModels' && (message as { profile?: AIProfile }).profile) {
      try {
        const models = await this.callbacks.listAIModels((message as { profile: AIProfile }).profile);
        await this.panel?.webview.postMessage({ type: 'aiModels', models });
      } catch (error) {
        await this.panel?.webview.postMessage({ type: 'aiTestResult', result: { ok: false, models: [], error: error instanceof Error ? error.message : 'Modellliste konnte nicht geladen werden.' } });
      }
      return;
    }
    if (request.type === 'testAIModel' && (message as { profile?: AIProfile }).profile) {
      const payload = message as { profile: AIProfile; role: AIRole };
      const result = await this.callbacks.testAIModel(payload.profile, payload.role ?? 'project');
      await this.panel?.webview.postMessage({ type: 'aiTestResult', result });
      return;
    }
    if (request.type === 'previewInitialization') {
      const { options, previewId } = message as { options?: Partial<ProjectInitializationOptions>; previewId?: number };
      try {
        const preview = await this.callbacks.previewInitialization(options ?? {});
        await this.panel?.webview.postMessage({ type: 'initializationPreview', previewId, preview });
      } catch (error) {
        await this.panel?.webview.postMessage({ type: 'initializationPreview', previewId, error: error instanceof Error ? error.message : 'Vorschau nicht verfügbar.' });
      }
      return;
    }
    if (request.type === 'checkInitializationGaps') {
      try {
        await this.panel?.webview.postMessage({ type: 'notice', level: 'success', text: await this.callbacks.checkInitializationGaps() });
      } catch (error) {
        await this.panel?.webview.postMessage({ type: 'notice', level: 'error', text: error instanceof Error ? error.message : 'Wissensprüfung fehlgeschlagen.' });
      }
      return;
    }
    if (request.type === 'startGlobalInitialization' && typeof request.value === 'string') {
      try {
        await this.callbacks.startGlobalInitialization(request.value);
        this.updateGlobalInitializationState(this.callbacks.getGlobalInitializationState());
      } catch (error) {
        await this.panel?.webview.postMessage({ type: 'notice', level: 'error', text: error instanceof Error ? error.message : 'Globale Initialisierung fehlgeschlagen.' });
      }
      return;
    }
    if (request.type === 'startInitialization' || request.type === 'resumeInitialization') {
      try {
        if (request.type === 'startInitialization') {
          const options = (message as { options?: Partial<ProjectInitializationOptions> }).options ?? {};
          await this.callbacks.startInitialization(options);
        } else {
          await this.callbacks.resumeInitialization();
        }
        this.updateInitializationState(this.callbacks.getInitializationState());
        await this.panel?.webview.postMessage({ type: 'initializationDefaults', defaults: this.callbacks.getInitializationDefaults() });
      } catch (error) {
        await this.panel?.webview.postMessage({ type: 'notice', level: 'error', text: error instanceof Error ? error.message : 'Initialisierung konnte nicht gestartet werden.' });
      }
      return;
    }
    if (request.type === 'pauseInitialization' || request.type === 'cancelInitialization') {
      if (request.type === 'pauseInitialization') this.callbacks.pauseInitialization();
      else this.callbacks.cancelInitialization();
      this.updateInitializationState(this.callbacks.getInitializationState());
      return;
    }
    if (request.type === 'syncCache') {
      await this.callbacks.syncCache(request.bankId);
      await this.sendState();
      return;
    }
    if (request.type === 'clearCache') {
      const scope = (message as { scope?: 'project' | 'global' | 'all' }).scope ?? 'project';
      await this.callbacks.clearCache(scope, request.bankId);
      await this.sendState();
      return;
    }
    if (request.type === 'saveAgentInstruction' && typeof request.value === 'string') {
      await this.callbacks.saveAgentInstruction(request.value);
      await this.sendState();
      await this.panel?.webview.postMessage({ type: 'notice', text: 'Agentenanweisung gespeichert und bereitgestellt.', level: 'success' });
      return;
    }
    if (request.type === 'resetAgentInstruction') {
      await this.callbacks.resetAgentInstruction();
      await this.sendState();
      return;
    }
    if (request.type === 'saveProfiles' && request.profiles) {
      await this.callbacks.saveProfiles(request.profiles, request.activeId ?? request.profiles[0]?.id ?? 'default');
      await this.sendState();
      await this.panel?.webview.postMessage({ type: 'notice', text: 'Einstellungen gespeichert.', level: 'success' });
      return;
    }
    if (request.type === 'testProfile' && request.profile) {
      const result = await this.callbacks.testProfile(request.profile, request.apiKey);
      await this.panel?.webview.postMessage({ type: 'testResult', result });
      return;
    }
    if (request.type === 'setApiKey' && request.profileId) {
      const value = await vscode.window.showInputBox({
        title: 'NexMemory API-Key',
        prompt: 'API-Key sicher in SecretStorage hinterlegen',
        password: true,
        ignoreFocusOut: true
      });
      if (value) await this.callbacks.setApiKey(request.profileId, value);
      await this.sendState();
      return;
    }
    if (request.type === 'removeApiKey' && request.profileId) {
      await this.callbacks.removeApiKey(request.profileId);
      await this.sendState();
      return;
    }
    if (request.type === 'setSetting' && (message as { key?: string }).key) {
      const key = (message as { key: string }).key;
      const value = (message as { value: unknown }).value;
      await this.configuration.update(key.replace(/^nexMemory\./, ''), value);
      await this.callbacks.refresh();
      await this.sendState();
      return;
    }
    if (request.type === 'listBanks') {
      const banks = await this.callbacks.listBanks(request.profileId);
      await this.panel?.webview.postMessage({ type: 'banks', banks });
      return;
    }
    if (request.type === 'loadMission' && request.bankId && request.mission) {
      const value = await this.callbacks.loadMission(request.bankId, request.mission);
      await this.panel?.webview.postMessage({ type: 'mission', bankId: request.bankId, mission: request.mission, value });
      return;
    }
    if (request.type === 'saveMission' && request.bankId && request.mission && typeof request.value === 'string') {
      try {
        await this.callbacks.saveMission(request.bankId, request.mission, request.value);
        await this.panel?.webview.postMessage({ type: 'notice', text: 'Mission auf dem Server gespeichert.', level: 'success' });
      } catch (error) {
        const text = error instanceof Error ? error.message : 'Mission konnte nicht gespeichert werden.';
        await this.panel?.webview.postMessage({ type: 'notice', text, level: 'error' });
      }
      return;
    }
    if (request.type === 'command') {
      const command = (message as { command?: string }).command;
      if (command) await vscode.commands.executeCommand(command);
    }
  }

  private async sendState(): Promise<void> {
    if (this.configuration.get<boolean>('cache.syncOnSettings', true)) void this.callbacks.syncCache();
    const profiles = this.callbacks.getProfiles();
    const activeId = this.configuration.get<string>('activeProfile', 'default');
    const projects = this.callbacks.getProjects();
    const activity = this.callbacks.getActivity();
    const cacheState = await this.callbacks.getCacheState();
    const agentInstruction = this.callbacks.getAgentInstruction();
    const centralToolDiagnostics = this.callbacks.getCentralToolDiagnostics();
    const aiProfiles = this.callbacks.getAIProfiles();
    const activeAIProfile = this.callbacks.getActiveAIProfile();
    await this.panel?.webview.postMessage({
      type: 'state',
      state: {
        profiles,
        activeId,
        aiProfiles,
        activeAIProfileId: activeAIProfile?.id ?? '',
        projects,
        version: this.callbacks.getVersion(),
        projectInitialization: this.callbacks.getInitializationState(),
        globalInitialization: this.callbacks.getGlobalInitializationState(),
        initializationDefaults: this.callbacks.getInitializationDefaults(),
        activity,
        cache: cacheState,
        agentInstruction,
        centralToolDiagnostics,
        environment: vscode.env.remoteName ? `Remote: ${vscode.env.remoteName}` : 'Lokal',
        remoteHost: vscode.env.remoteName ?? '—',
        workspaceTrust: vscode.workspace.isTrusted,
        enabled: this.configuration.get<boolean>('enabled', true),
        autoInitialize: this.configuration.get<boolean>('autoInitialize', true),
        autoCreateBank: this.configuration.get<boolean>('autoCreateBank', true),
        autoRegisterMcp: this.configuration.get<boolean>('autoRegisterMcp', true),
        requireTrust: this.configuration.get<boolean>('security.requireWorkspaceTrust', true),
        globalBankId: this.configuration.get<string>('globalMemory.bankId', 'global'),
        globalEnabled: this.configuration.get<boolean>('globalMemory.enabled', true),
        globalProtected: this.configuration.get<boolean>('globalMemory.protected', true),
        projectEnabled: this.configuration.get<boolean>('projectMemory.enabled', true)
        ,
        hooksEnabled: this.configuration.get<boolean>('automation.hooks.enabled', true),
        sessionStartEnabled: this.configuration.get<boolean>('automation.sessionStart.enabled', true),
        promptRecallEnabled: this.configuration.get<boolean>('automation.promptRecall.enabled', false),
        preToolEnabled: this.configuration.get<boolean>('automation.preTool.enabled', false),
        postToolEnabled: this.configuration.get<boolean>('automation.postTool.enabled', false),
        preCompactEnabled: this.configuration.get<boolean>('automation.preCompact.enabled', true),
        stopEnabled: this.configuration.get<boolean>('automation.stop.enabled', true),
        sessionEndEnabled: this.configuration.get<boolean>('automation.sessionEnd.enabled', true),
        globalTokens: this.configuration.get<number>('automation.context.globalTokens', 1500),
        projectTokens: this.configuration.get<number>('automation.context.projectTokens', 4000),
        cacheSeconds: this.configuration.get<number>('automation.context.cacheSeconds', 300)
        ,
        cacheEnabled: this.configuration.get<boolean>('cache.enabled', true),
        cachePersist: this.configuration.get<boolean>('cache.persist', true),
        cacheAutoSync: this.configuration.get<boolean>('cache.autoSync', true),
        cacheSyncOnStart: this.configuration.get<boolean>('cache.syncOnStart', true),
        cacheSyncOnProjectChange: this.configuration.get<boolean>('cache.syncOnProjectChange', true),
        cacheSyncOnSettings: this.configuration.get<boolean>('cache.syncOnSettings', true),
        cacheBackgroundSync: this.configuration.get<boolean>('cache.backgroundSync', true),
        cacheOffline: this.configuration.get<boolean>('cache.offlineEnabled', true),
        cacheInterval: this.configuration.get<number>('cache.backgroundIntervalSeconds', 300),
        cacheMaxAge: this.configuration.get<number>('cache.maxAgeDays', 30),
        memoryLanguage: this.configuration.get<string>('memory.language', 'de'),
        timeoutConnectionTest: this.configuration.get<number>('timeout.connectionTest', 10000),
        timeoutApi: this.configuration.get<number>('timeout.api', 30000),
        timeoutRecall: this.configuration.get<number>('timeout.recall', 60000),
        timeoutRetain: this.configuration.get<number>('timeout.retain', 180000),
        timeoutReflect: this.configuration.get<number>('timeout.reflect', 300000),
        timeoutStatus: this.configuration.get<number>('timeout.status', 15000),
        retainAsyncPreferred: this.configuration.get<boolean>('retain.asyncPreferred', true),
        retainVerifyAfterTimeout: this.configuration.get<boolean>('retain.verifyAfterTimeout', true),
        retainMaxVerificationMs: this.configuration.get<number>('retain.maxVerificationMs', 300000),
        retainDuplicateProtection: this.configuration.get<boolean>('retain.duplicateProtection', true)
        ,
        recallBudget: this.configuration.get<string>('recall.budget', 'mid'),
        recallMaxTokens: this.configuration.get<number>('recall.maxTokens', 4096),
        agentIntegrationEnabled: this.configuration.get<boolean>('agentIntegration.enabled', true),
        agentInstructionsEnabled: this.configuration.get<boolean>('agentInstructions.enabled', true),
        agentRecallOnStart: this.configuration.get<boolean>('agentIntegration.recallOnStart', true),
        agentRecallOnPrompt: this.configuration.get<boolean>('agentIntegration.recallOnPrompt', true),
        agentRetainOnStop: this.configuration.get<boolean>('agentIntegration.retainOnStop', true)
        ,
        mcpMode: this.configuration.get<string>('mcp.mode', 'central')
      }
    });
  }

  private html(): string {
    const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';";
    return `<!doctype html>
<html lang="de"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);background:var(--vscode-editor-background)}
.shell{display:grid;grid-template-columns:232px minmax(0,1fr);height:100vh}.nav{border-right:1px solid var(--vscode-widget-border);padding:10px;overflow:auto}.nav h1{font-size:16px;margin:8px}.search{width:100%;margin:4px 0 10px;padding:7px;border:1px solid var(--vscode-input-border);background:var(--vscode-input-background);color:var(--vscode-input-foreground)}.group>button{width:100%;border:0;background:transparent;color:var(--vscode-foreground);text-align:left;padding:8px;font-weight:600}.group-items{padding-left:8px}.nav-item{display:block;width:100%;border:0;background:transparent;color:var(--vscode-foreground);text-align:left;padding:7px 9px;border-radius:4px}.nav-item.active{background:var(--vscode-list-activeSelectionBackground);color:var(--vscode-list-activeSelectionForeground)}main{min-width:0;overflow:auto;padding:22px 28px 88px}.page{display:none}.page.active{display:block}.page h2{font-size:20px;margin:0 0 16px}.page h3{font-size:14px;margin:0 0 10px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}.card{border:1px solid var(--vscode-widget-border);border-radius:6px;padding:14px;background:var(--vscode-editorWidget-background)}.card h3{color:var(--vscode-descriptionForeground)}.form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}.field label{display:block;margin-bottom:5px;font-weight:600}.field input,.field select,.field textarea{width:100%;border:1px solid var(--vscode-input-border);background:var(--vscode-input-background);color:var(--vscode-input-foreground);padding:8px;border-radius:3px}.field textarea{min-height:220px;resize:vertical}.hint{display:block;margin-top:5px;color:var(--vscode-descriptionForeground);font-size:12px}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--vscode-widget-border);padding:10px 0}.actions{display:flex;gap:8px;flex-wrap:wrap}.actionbar{position:fixed;left:232px;right:0;bottom:0;border-top:1px solid var(--vscode-widget-border);background:var(--vscode-editor-background);padding:10px 28px}.actionbar button,.btn{border:1px solid var(--vscode-button-border,transparent);background:var(--vscode-button-background);color:var(--vscode-button-foreground);padding:7px 11px;border-radius:3px}.btn.secondary{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}button:disabled{opacity:.45}.tabs{display:flex;gap:4px;border-bottom:1px solid var(--vscode-widget-border);margin-bottom:14px}.tab{border:0;background:transparent;color:var(--vscode-foreground);padding:8px 10px}.tab.active{border-bottom:2px solid var(--vscode-focusBorder)}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--vscode-widget-border)}.notice{position:fixed;right:18px;bottom:58px;max-width:420px;border:1px solid var(--vscode-widget-border);background:var(--vscode-editorWidget-background);padding:10px;border-radius:4px}.notice.error{border-color:var(--vscode-errorForeground)}@media(max-width:720px){.shell{grid-template-columns:52px minmax(0,1fr)}.nav h1,.search,.group>button,.nav-item span{display:none}.group-items{padding:0}.nav-item{font-size:18px;text-align:center}.actionbar{left:52px;padding:10px 12px}main{padding:16px 12px 88px}}
</style></head><body><div class="shell"><aside class="nav"><h1>NexMemory</h1><input id="search" class="search" placeholder="Einstellungen durchsuchen"><div id="nav"></div></aside><main id="main"></main></div><div class="actionbar"><div class="actions"><button id="save" class="btn" disabled>Speichern</button><button id="discard" class="btn secondary" disabled>Änderungen verwerfen</button><button id="reset" class="btn secondary">Standardwerte wiederherstellen</button></div></div><div id="notice"></div><script>
const vscode=acquireVsCodeApi();let state=null,profiles=[],aiProfiles=[],dirty=false,active='Übersicht',initializationModels=[],initializationPreviewId=0;
const groups=[
['ÜBERSICHT',['Dashboard']],
['VERBINDUNGEN',['Hindsight-Server','Verbindungsprofile','Remote-Entwicklung']],
['KI-ANBINDUNG',['Projektanalyse KI']],
['GEDÄCHTNIS',['Globales Gedächtnis','Projektgedächtnis','Speicherbanken','Missionen und Direktiven','Vorlagen']],
['INTEGRATION',['MCP-Server','Agentenanweisungen','Automatisierung']],
['GEDÄCHTNISAUTOMATISIERUNG',['Automatisierung Allgemein','Automatisches Abrufen','Automatisches Speichern','Agent Hooks','Gedächtnisanweisungen','Agentenintegration','Kontextbudget','Aktivitätsprotokoll']],
['SYSTEM',['Allgemein','Cache und Synchronisierung','Sicherheit','Diagnose','Erweitert','Über NexMemory']]
];
function escapeHtml(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function tr(de,en){return state?.memoryLanguage==='en'?en:de}
function field(label,key,value,options={}){const type=options.type||'text';return '<div class="field"><label for="'+escapeHtml(key)+'">'+escapeHtml(label)+'</label>'+('<textarea'?(type==='textarea'?'<textarea id="'+escapeHtml(key)+'" data-key="'+escapeHtml(key)+'">'+escapeHtml(value||'')+'</textarea>':'<input id="'+escapeHtml(key)+'" data-key="'+escapeHtml(key)+'" type="'+escapeHtml(type)+'" value="'+escapeHtml(value||'')+'">'):'')+(options.hint?'<span class="hint">'+escapeHtml(options.hint)+'</span>':'')+'</div>'}
function card(title,value){return '<div class="card"><h3>'+escapeHtml(title)+'</h3><div>'+escapeHtml(value)+'</div></div>'}
function boolRow(label,key,value){return '<div class="row"><div><strong>'+escapeHtml(label)+'</strong></div><input type="checkbox" data-setting="'+escapeHtml(key)+'" '+(value?'checked':'')+'></div>'}
function navMarkup(){let h='';for(const [name,items] of groups){h+='<div class="group" data-group="'+escapeHtml(name)+'"><button type="button"><span>'+escapeHtml(name)+'</span></button><div class="group-items">';for(const item of items)h+='<button type="button" class="nav-item" data-page="'+escapeHtml(item)+'"><span>'+escapeHtml(item)+'</span></button>';h+='</div></div>'}document.getElementById('nav').innerHTML=h;for(const b of document.querySelectorAll('.nav-item'))b.onclick=()=>navigate(b.dataset.page);for(const g of document.querySelectorAll('.group>button'))g.onclick=()=>{const open=g.parentElement.classList.toggle('open');document.querySelectorAll('.group').forEach(x=>{if(x!==g.parentElement)x.classList.remove('open')});if(open)g.parentElement.querySelector('.group-items').style.display='block';document.querySelectorAll('.group-items').forEach(x=>{if(!x.parentElement.classList.contains('open'))x.style.display='none'})};document.querySelectorAll('.group').forEach((g,i)=>g.classList.toggle('open',i===0));document.querySelectorAll('.group-items').forEach((x,i)=>x.style.display=i===0?'block':'none')}
function navigate(page){
  if(dirty&&page!==active&& !confirm('Ungespeicherte Änderungen verwerfen und die Seite wechseln?')) return;
  active=page;
  dirty=false;
  updateDirty();
  document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===page));
  renderPage(page);
}
function renderPage(page){let h='';
if(page==='Dashboard')h='<h2>Übersicht</h2><div class="grid" id="dashboard"></div><div class="actions" style="margin-top:14px"><button class="btn" data-command="nexMemory.testConnection">Verbindung testen</button><button class="btn" data-command="nexMemory.redetectProject">Projekt neu erkennen</button><button class="btn" data-command="nexMemory.runDiagnostics">Diagnose öffnen</button></div>';
else if(page==='Hindsight-Server'||page==='Verbindungsprofile')h=connectionPage();
else if(page==='Projektanalyse KI')h=aiPage();
else if(page==='Remote-Entwicklung')h='<h2>Remote-Entwicklung</h2><div class="grid" id="remoteCards"></div>'+boolRow('Remote-Unterstützung','nexMemory.remote.enabled',state?.remoteEnabled??true);
else if(page==='Globales Gedächtnis')h=globalPage();
else if(page==='Projektgedächtnis')h=projectPage();
else if(page==='Speicherbanken')h=banksPage();
else if(page==='Missionen und Direktiven')h=missionPage();
else if(page==='Vorlagen')h='<h2>Vorlagen</h2><div class="card"><h3>Standardvorlagen</h3><p class="hint">Globale und projektspezifische Vorlagen werden beim Speichern einer neuen Speicherbank ausgewählt. Keine bestehende Bank wird bei einer Änderung automatisch überschrieben.</p><select id="template"><option>Globales Gedächtnis</option><option>Allgemeines Softwareprojekt</option><option>Oracle APEX</option><option>Oracle PL/SQL</option><option>PostgreSQL</option><option>Python/FastAPI</option><option>TypeScript</option><option>Webentwicklung</option><option>Docker und Infrastruktur</option><option>VS-Code-Erweiterung</option></select></div>';
else if(page==='MCP-Server')h='<h2>MCP-Server</h2><div class="field"><label for="mcp-mode">Betriebsmodus</label><select id="mcp-mode" data-setting="nexMemory.mcp.mode"><option value="central" '+((state?.mcpMode||'central')==='central'?'selected':'')+'>Zentraler NexMemory-MCP-Server (empfohlen)</option><option value="separate" '+((state?.mcpMode||'central')==='separate'?'selected':'')+'>Separate Hindsight-MCP-Server</option><option value="disabled" '+((state?.mcpMode||'central')==='disabled'?'selected':'')+'>Deaktiviert</option></select></div><div class="actions" style="margin-top:12px"><button class="btn" data-command="nexMemory.refreshMcp">MCP aktualisieren</button><button class="btn secondary" data-command="nexMemory.checkAgentIntegration">Werkzeugdiagnose</button></div><h3 style="margin-top:16px">Zentrale Werkzeuge</h3><div id="mcp-tool-table"></div>';
else if(page==='Agentenanweisungen')h='<h2>Agentenanweisungen</h2><div class="card"><h3>Dauerhafte Arbeitsweise</h3><p>Vor komplexen Aufgaben relevante Erinnerungen abrufen. Globale und projektspezifische Regeln berücksichtigen. Nach abgeschlossenen Änderungen neue dauerhafte Erkenntnisse speichern.</p></div>';
else if(page==='Automatisierung')h='<h2>Automatisierung</h2>'+boolRow('Projekte automatisch erkennen','nexMemory.autoInitialize',state?.autoInitialize??true)+boolRow('Speicherbanken automatisch erstellen','nexMemory.autoCreateBank',state?.autoCreateBank??true)+boolRow('MCP automatisch registrieren','nexMemory.autoRegisterMcp',state?.autoRegisterMcp??true);
else if(page==='Automatisierung Allgemein')h='<h2>Gedächtnisautomatisierung</h2>'+boolRow('Automatisierung aktivieren','nexMemory.automation.hooks.enabled',state?.hooksEnabled??true)+'<p class="hint">User-weite Copilot-Hooks werden nur für unterstützte Ereignisse installiert. Keine Zugangsdaten werden in Hook-Dateien gespeichert.</p>';
else if(page==='Automatisches Abrufen')h='<h2>Automatisches Abrufen</h2>'+boolRow('Beim Sitzungsstart abrufen','nexMemory.automation.sessionStart.enabled',state?.sessionStartEnabled??true)+boolRow('Aufgabenprompt vorbereitend abrufen','nexMemory.automation.promptRecall.enabled',state?.promptRecallEnabled??false)+boolRow('Vor unterstützten Werkzeugaufrufen abrufen','nexMemory.automation.preTool.enabled',state?.preToolEnabled??false);
else if(page==='Automatisches Speichern')h='<h2>Automatisches Speichern</h2>'+boolRow('Nach Werkzeugaktionen protokollieren','nexMemory.automation.postTool.enabled',state?.postToolEnabled??false)+boolRow('Vor Kontextkomprimierung sichern','nexMemory.automation.preCompact.enabled',state?.preCompactEnabled??true)+boolRow('Beim Agentenstopp sichern','nexMemory.automation.stop.enabled',state?.stopEnabled??true)+boolRow('Sitzungsende protokollieren','nexMemory.automation.sessionEnd.enabled',state?.sessionEndEnabled??true);
else if(page==='Agent Hooks')h='<h2>Agent Hooks</h2><div class="actions"><button class="btn" data-command="nexMemory.installHooks">Hooks installieren</button><button class="btn secondary" data-command="nexMemory.removeHooks">Hooks entfernen</button></div><p class="hint">Offiziell unterstützt: SessionStart mit zusätzlichem Kontext; Pre/Post-Tool, PreCompact und Stop/Sitzungsende je nach ausgewähltem Harness. UserPromptSubmit darf in Copilot-Command-Hooks das Prompt nicht verändern oder Zusatzkontext zurückgeben. Die Hook-Konfiguration liegt benutzerweit und nicht im Projekt.</p>';
else if(page==='Gedächtnisanweisungen')h='<h2>Agentenanweisungen</h2><div class="card"><h3>Zentrale Copilot-Anweisung</h3><p>Beim Aktivieren werden die offiziellen benutzerweiten Instruktionsorte verwendet: <code>~/.copilot/copilot-instructions.md</code> beziehungsweise <code>~/.copilot/instructions/nexmemory.instructions.md</code>. Bei Remote-Umgebungen wird der Benutzerordner des Remote-Extension-Hosts verwendet.</p></div>';
else if(page==='Agentenintegration')h='<h2>Agentenintegration</h2>'+boolRow('Automatische Gedächtnisintegration','nexMemory.agentIntegration.enabled',state?.agentIntegrationEnabled??true)+boolRow('Agentenanweisungen bereitstellen','nexMemory.agentInstructions.enabled',state?.agentInstructionsEnabled??true)+boolRow('Recall bei Sitzungsbeginn','nexMemory.agentIntegration.recallOnStart',state?.agentRecallOnStart??true)+boolRow('Recall vor neuen Aufgaben','nexMemory.agentIntegration.recallOnPrompt',state?.agentRecallOnPrompt??true)+boolRow('Retain nach abgeschlossenen Aufgaben','nexMemory.agentIntegration.retainOnStop',state?.agentRetainOnStop??true)+'<div class="card" style="margin-top:12px"><h3>Tatsächlich aktive Agentenanweisung</h3><p class="hint">Die Anweisung wird benutzerweit bereitgestellt. MCP-Werkzeugaufrufe werden erst vom Agenten selbst bestätigt.</p><textarea id="agent-instruction" style="width:100%;min-height:280px"></textarea><div class="actions" style="margin-top:12px"><button class="btn" id="save-agent-instruction">Anweisung speichern</button><button class="btn secondary" id="reset-agent-instruction">Werkseinstellung wiederherstellen</button><button class="btn secondary" data-command="nexMemory.checkAgentIntegration">Integration überprüfen</button></div></div>';
else if(page==='Kontextbudget')h='<h2>Kontextbudget</h2><div class="form-grid">'+field('Globales Gedächtnis (Tokens)','nexMemory.automation.context.globalTokens',state?.globalTokens||1500,{type:'number',hint:'Standard: 1500'})+field('Projektgedächtnis (Tokens)','nexMemory.automation.context.projectTokens',state?.projectTokens||4000,{type:'number',hint:'Standard: 4000'})+'<div class="field"><label for="recall-budget">Recall-Aufwand</label><select id="recall-budget" data-setting="nexMemory.recall.budget"><option value="low" '+((state?.recallBudget||'mid')==='low'?'selected':'')+'>Niedrig (low)</option><option value="mid" '+((state?.recallBudget||'mid')==='mid'?'selected':'')+'>Mittel (mid)</option><option value="high" '+((state?.recallBudget||'mid')==='high'?'selected':'')+'>Hoch (high)</option></select></div><div class="field"><label for="recall-max-tokens">Maximales Recall-Tokenbudget</label><input id="recall-max-tokens" type="number" min="1" data-setting="nexMemory.recall.maxTokens" value="'+escapeHtml(state?.recallMaxTokens||4096)+'"></div>'+field('Cache-Dauer (Sekunden)','nexMemory.automation.context.cacheSeconds',state?.cacheSeconds||300,{type:'number',hint:'Standard: 300'})+'</div>';
else if(page==='Aktivitätsprotokoll')h='<h2>Aktivitätsprotokoll</h2><table><thead><tr><th>Zeit</th><th>Ereignis</th><th>Bank</th><th>Operation</th><th>Status</th><th>Antwortzeit</th></tr></thead><tbody id="activity-rows"></tbody></table><div class="actions" style="margin-top:12px"><button class="btn secondary" id="clear-activity">Protokoll leeren</button></div>';
else if(page==='Allgemein')h='<h2>Allgemein</h2>'+boolRow('Erweiterung aktiviert','nexMemory.enabled',state?.enabled??true)+'<div class="form-grid"><div class="field"><label for="memory-language">Ausgabesprache</label><select id="memory-language" data-setting="nexMemory.memory.language"><option value="de" '+((state?.memoryLanguage||'de')==='de'?'selected':'')+'>Deutsch</option><option value="en" '+((state?.memoryLanguage||'de')==='en'?'selected':'')+'>English</option></select></div></div>';
else if(page==='Cache und Synchronisierung')h='<h2>Cache und Synchronisierung</h2><div class="card"><h3>Synchronisationsstatus</h3><div id="cache-status">Wird geladen…</div></div><h3 style="margin-top:16px">Allgemein</h3>'+boolRow('Lokalen Cache aktivieren','nexMemory.cache.enabled',state?.cacheEnabled??true)+boolRow('Cache nach Neustart behalten','nexMemory.cache.persist',state?.cachePersist??true)+boolRow('Offline-Modus aktivieren','nexMemory.cache.offlineEnabled',state?.cacheOffline??true)+boolRow('Hintergrundsynchronisierung aktivieren','nexMemory.cache.backgroundSync',state?.cacheBackgroundSync??true)+'<h3>Synchronisierung</h3>'+boolRow('Beim Start aktualisieren','nexMemory.cache.syncOnStart',state?.cacheSyncOnStart??true)+boolRow('Beim Projektwechsel aktualisieren','nexMemory.cache.syncOnProjectChange',state?.cacheSyncOnProjectChange??true)+boolRow('Beim Öffnen der Einstellungen aktualisieren','nexMemory.cache.syncOnSettings',state?.cacheSyncOnSettings??true)+boolRow('Automatische Synchronisierung','nexMemory.cache.autoSync',state?.cacheAutoSync??true)+'<div class="form-grid">'+field('Aktualisierungsintervall (Sekunden)','nexMemory.cache.backgroundIntervalSeconds',state?.cacheInterval||300,{type:'number'})+field('Maximales Cache-Alter (Tage)','nexMemory.cache.maxAgeDays',state?.cacheMaxAge||30,{type:'number'})+'</div><h3 style="margin-top:16px">Speicherinformationen</h3><div class="grid" id="cache-stats"></div><div class="actions" style="margin-top:14px"><button class="btn" id="sync-now">Jetzt synchronisieren</button><button class="btn secondary" id="clear-project-cache">Projektcache leeren</button><button class="btn secondary" id="clear-global-cache">Globalen Cache leeren</button><button class="btn secondary" id="clear-all-cache">Gesamten Cache leeren</button></div>';
else if(page==='Sicherheit')h='<h2>Sicherheit</h2>'+boolRow('Workspace Trust erforderlich','nexMemory.security.requireWorkspaceTrust',state?.requireTrust??true)+boolRow('Geheimnisschutz','nexMemory.security.secretProtection',true)+'<p class="hint">API-Keys werden ausschließlich in SecretStorage gespeichert.</p>';
else if(page==='Diagnose')h='<h2>Diagnose</h2><div class="actions"><button class="btn" data-command="nexMemory.runDiagnostics">Diagnose ausführen</button><button class="btn secondary" data-command="nexMemory.openLog">Protokoll öffnen</button></div>';
else if(page==='Erweitert')h='<h2>Erweitert</h2>'+boolRow('Benachrichtigungen','nexMemory.notifications.enabled',true)+'<h3>Zeitüberschreitungen</h3><div class="form-grid">'+field('Verbindungstest (ms)','nexMemory.timeout.connectionTest',state?.timeoutConnectionTest||10000,{type:'number'})+field('Allgemeiner API-Timeout (ms)','nexMemory.timeout.api',state?.timeoutApi||30000,{type:'number'})+field('Recall-Timeout (ms)','nexMemory.timeout.recall',state?.timeoutRecall||60000,{type:'number'})+field('Retain-Timeout (ms)','nexMemory.timeout.retain',state?.timeoutRetain||180000,{type:'number'})+field('Reflect-Timeout (ms)','nexMemory.timeout.reflect',state?.timeoutReflect||300000,{type:'number'})+field('Statusabfrage-Timeout (ms)','nexMemory.timeout.status',state?.timeoutStatus||15000,{type:'number'})+'</div><h3>Asynchrone Speicherung</h3>'+boolRow('Asynchrone Speicherung bevorzugen','nexMemory.retain.asyncPreferred',state?.retainAsyncPreferred??true)+boolRow('Nach Timeout status prüfen','nexMemory.retain.verifyAfterTimeout',state?.retainVerifyAfterTimeout??true)+boolRow('Duplikatschutz','nexMemory.retain.duplicateProtection',state?.retainDuplicateProtection??true)+field('Maximale Überprüfungsdauer (ms)','nexMemory.retain.maxVerificationMs',state?.retainMaxVerificationMs||300000,{type:'number'});
else h='<h2>Über NexMemory</h2><div class="card"><h3>Version '+escapeHtml(state?.version||'–')+'</h3><p>'+((state?.memoryLanguage||'de')==='en'?'Standalone VS Code extension for project-scoped Hindsight memory banks.':'Unabhängige VS-Code-Erweiterung für projektbezogene Hindsight-Speicherbanken.')+'</p><p><strong>Autor:</strong> Ronny Grobel</p><p><a href="https://www.apex-project.de" target="_blank">https://www.apex-project.de</a></p><p><strong>GitHub:</strong> <a href="https://github.com/OHV-IT/NexMemory" target="_blank">OHV-IT/NexMemory</a></p></div>';
if(page==='Dashboard'||page==='Projektgedächtnis')h+='<div id="initialization-card" style="margin-top:14px"></div>';
if(page==='Projektgedächtnis')h+='<div style="margin-top:18px">'+(state?.projects?.[0]?.bankId&&state.projects[0].bankId!==state.globalBankId?missionPage(true):'<p class="hint">Für Projektmissionen ist eine gültige Projektbank erforderlich.</p>')+'</div>';
if(page==='Globales Gedächtnis')h+='<div id="global-initialization-card" style="margin-top:14px"></div>';
document.getElementById('main').innerHTML='<section class="page active">'+h+'</section>';
bindPage();
refreshInitializationCard();
refreshGlobalInitializationCard();
if(page==='Projektanalyse KI')bindAIPage();
if(page==='Dashboard'&&state)fillDashboard();
if(page==='Remote-Entwicklung'&&state)fillRemote();
if(page==='Speicherbanken')loadBanks();
if((page==='Missionen und Direktiven'||page==='Projektgedächtnis')&&document.getElementById('mission-editor'))loadMission();
if(page==='Aktivitätsprotokoll')fillActivity();
if(page==='Cache und Synchronisierung')fillCache();
if(page==='Agentenintegration')fillAgentIntegration();
if(page==='MCP-Server')fillMcpTools();
}
function refreshGlobalInitializationCard(){
  const target=document.getElementById('global-initialization-card');if(!target)return;
  const s=state?.globalInitialization;
  target.innerHTML='<div class="card"><h3>Globales Grundwissen initialisieren</h3><p>Zielbank: <strong>'+escapeHtml(state?.globalBankId||'Nicht konfiguriert')+'</strong></p><p class="hint">Nur ausdrücklich eingegebene und bestätigte globale Erkenntnisse werden übertragen. Projektdateien sowie Missionen und Direktiven bleiben unverändert.</p><p>'+escapeHtml(s?.phase||'Nicht initialisiert')+(s?.pendingOperations?' · Verarbeitung unbestätigt':'')+'</p>'+(s?.errors||[]).map(e=>'<p class="hint">'+escapeHtml(e)+'</p>').join('')+'<button class="btn" id="global-initialization-start">Globales Grundwissen initialisieren</button></div>';
  document.getElementById('global-initialization-start').onclick=openGlobalInitializationDialog;
}
function openGlobalInitializationDialog(){
  const dialog=document.createElement('dialog');dialog.style.cssText='max-width:620px;width:90%;background:var(--vscode-editor-background);color:var(--vscode-foreground);border:1px solid var(--vscode-widget-border);padding:20px';
  dialog.innerHTML='<h3>Globales Grundwissen freigeben</h3><p>Zielbank: <strong>'+escapeHtml(state?.globalBankId||'Nicht konfiguriert')+'</strong></p><div class="field"><label for="global-knowledge">Ausdrücklich freigegebene globale Erkenntnis</label><textarea id="global-knowledge" style="min-height:120px"></textarea></div><div class="actions"><button class="btn secondary" id="global-close">Abbrechen</button><button class="btn" id="global-start">Weiter zur Bestätigung</button></div>';
  document.body.appendChild(dialog);dialog.showModal();
  dialog.querySelector('#global-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove());
  dialog.querySelector('#global-start').onclick=()=>{const value=dialog.querySelector('#global-knowledge').value.trim();if(!value)return;vscode.postMessage({type:'startGlobalInitialization',value});dialog.close()};
}
function refreshInitializationCard(){
  const target=document.getElementById('initialization-card');if(!target)return;
  const project=state?.projects?.[0], saved=state?.projectInitialization;
  const s=saved?.bankId===project?.bankId?saved:null;
  const status=s?.status||'not_initialized';
  const labels={not_initialized:tr('Noch nicht initialisiert','Not initialized'),running:tr('Analyse läuft','Analysis running'),paused:tr('Analyse pausiert','Analysis paused'),completed:tr('Abgeschlossen','Completed'),failed:tr('Fehlgeschlagen','Failed'),interrupted:tr('Unterbrochen / unbestätigt','Interrupted / unconfirmed')};
  const action={not_initialized:tr('Projekt initialisieren','Initialize project'),running:tr('Analyse pausieren','Pause analysis'),paused:tr('Analyse fortsetzen','Resume analysis'),completed:tr('Projektwissen aktualisieren','Update project knowledge'),failed:tr('Erneut versuchen','Retry'),interrupted:tr('Analyse fortsetzen','Resume analysis')};
  target.innerHTML='<div class="card"><h3>Projektinitialisierung</h3><p><strong>Projekt:</strong> '+escapeHtml(project?.name||'Kein Workspace')+'<br><strong>Zielbank:</strong> '+escapeHtml(project?.bankId||'Nicht zugeordnet')+'<br><strong>Status:</strong> '+escapeHtml(labels[status]||status)+'</p>'
    +(!s?'<p>Für dieses Projekt wurde noch keine Projektanalyse durchgeführt.</p>':'<p>'+escapeHtml(s.phase)+' · '+escapeHtml(s.progress||0)+' %<br>'+escapeHtml(s.currentFile||'')+'<br>Dateien: '+escapeHtml(s.analyzedFiles||0)+' / '+escapeHtml(s.totalFiles||0)+' · Geändert: '+escapeHtml(s.changedFiles||0)+' · Erkenntnisse: '+escapeHtml(s.recognizedInsights||0)+' · Gespeichert: '+escapeHtml(s.savedMemories||0)+' · Ausstehend: '+escapeHtml(s.pendingOperations||0)+' · Fehler: '+escapeHtml((s.errors||[]).length)+'</p><progress max="100" value="'+escapeHtml(s.progress||0)+'"></progress><p class="hint">Vergangen: <span id="initialization-elapsed">'+escapeHtml(Math.round((s.elapsedMs||0)/1000))+'</span> s · Restzeit: '+escapeHtml(Math.round((s.estimatedRemainingMs||0)/1000))+' s<br>Modell: '+escapeHtml(s.model||'–')+' · Letzte vollständige Analyse: '+escapeHtml(s.lastFullAnalysisAt||'–')+' · Letzte Aktualisierung: '+escapeHtml(s.lastUpdatedAt||'–')+'</p>'+(s.errors||[]).map(e=>'<p class="hint">'+escapeHtml(e)+'</p>').join(''))
    +'<div class="actions"><button class="btn" id="initialization-primary">'+escapeHtml(action[status]||action.not_initialized)+'</button>'+(status==='running'||status==='paused'?'<button class="btn secondary" id="initialization-cancel">Abbrechen</button>':'')+(!project?.bankId?'<button class="btn secondary" id="initialization-bank">Projektbank zuordnen</button>':'')+'<button class="btn secondary" id="initialization-server">Server konfigurieren</button></div><details><summary>Weitere Aktionen</summary><div class="actions" style="margin-top:8px">'+(status==='running'||status==='paused'?'':'<button class="btn secondary" id="initialization-full">Vollständig neu analysieren</button><button class="btn secondary" id="initialization-configure">Analyse konfigurieren</button>')+'<button class="btn secondary" id="initialization-gaps">Wissenslücken prüfen</button><button class="btn secondary" id="initialization-log">Analyseprotokoll anzeigen</button></div></details></div>';
  document.getElementById('initialization-primary').onclick=()=>{if(status==='running')vscode.postMessage({type:'pauseInitialization'});else if(status==='paused'||status==='interrupted')vscode.postMessage({type:'resumeInitialization'});else openInitializationDialog()};
  const cancel=document.getElementById('initialization-cancel');if(cancel)cancel.onclick=()=>vscode.postMessage({type:'cancelInitialization'});
  const bank=document.getElementById('initialization-bank');if(bank)bank.onclick=()=>vscode.postMessage({type:'command',command:'nexMemory.selectBank'});
  document.getElementById('initialization-server').onclick=()=>navigate('Hindsight-Server');
  const full=document.getElementById('initialization-full');if(full)full.onclick=()=>openInitializationDialog(true);
  const configure=document.getElementById('initialization-configure');if(configure)configure.onclick=()=>openInitializationDialog(false);
  document.getElementById('initialization-gaps').onclick=()=>vscode.postMessage({type:'checkInitializationGaps'});
  document.getElementById('initialization-log').onclick=()=>vscode.postMessage({type:'command',command:'nexMemory.openLog'});
}
function openInitializationDialog(full=false){
  const project=state?.projects?.[0];if(!project?.bankId){const n=document.getElementById('notice');n.className='notice error';n.textContent='Bitte zuerst eine Projektbank zuordnen.';setTimeout(()=>n.textContent='',5000);return}
  const aiProfile=aiProfiles.find(profile=>profile.id===state?.activeAIProfileId)||aiProfiles.find(profile=>profile.enabled);
  if(!aiProfile||!aiProfile.model&&!aiProfile.roleModels?.project&&aiProfile.provider!=='static'){
    navigate('Projektanalyse KI');
    const n=document.getElementById('notice');n.className='notice error';n.textContent='Keine feste KI-Anbindung für die Projektanalyse konfiguriert.';
    setTimeout(()=>n.textContent='',7000);return;
  }
  const dialog=document.createElement('dialog');dialog.style.cssText='max-width:620px;width:90%;background:var(--vscode-editor-background);color:var(--vscode-foreground);border:1px solid var(--vscode-widget-border);padding:20px';
  dialog.innerHTML='<h3>Projekt initialisieren</h3><p>Projekt: '+escapeHtml(project.name)+'<br>Zielbank: <strong>'+escapeHtml(project.bankId)+'</strong></p><p class="hint">Feste KI-Anbindung: <strong>'+escapeHtml(aiProfile.name)+'</strong> · Modell: <strong>'+escapeHtml(aiProfile.roleModels?.project||aiProfile.model||'Statisch')+'</strong></p><p class="hint">Das Modell erhält ausschließlich aggregierte Dateistatistiken, keine Dateiinhalte. Die Analyse beschreibt daher keine vollständige Projektarchitektur.</p><div class="field"><label for="init-intensity">Analyseintensität</label><select id="init-intensity"><option value="quick">Schnell</option><option value="standard" selected>Standard</option><option value="deep">Umfangreich</option></select></div><div class="field"><label for="init-exclude">Ausschlussmuster (eines pro Zeile)</label><textarea id="init-exclude" style="min-height:70px"></textarea></div><label><input id="init-architecture" type="checkbox" checked> Importstatistiken berücksichtigen</label><br><label><input id="init-database" type="checkbox" checked> Datenbankstatistiken berücksichtigen</label><br><label><input id="init-tasks" type="checkbox" checked> Aufgabenmarkierungen zählen</label><br><label><input id="init-existing" type="checkbox"> Bereits gekennzeichnete Erinnerungen prüfen</label><br><label><input id="init-verify" type="checkbox"> Speicherung per Recall bestätigen</label><p class="hint">Duplikatschutz ist immer aktiv.</p><p class="hint" id="init-error"></p><div class="actions"><button class="btn secondary" id="init-close">Abbrechen</button><button class="btn" id="init-start">Initialisierung starten</button></div>';
  dialog.querySelector('#init-error').insertAdjacentHTML('beforebegin','<label><input id="init-git" type="checkbox"> Git-Commits zählen</label><br><label><input id="init-default" type="checkbox"> Einstellungen als persönlichen Standard speichern</label><br><p class="hint" id="init-preview">Dateien werden ermittelt …</p>');
  const defaults=state?.initializationDefaults||{};
  if(['quick','standard','deep'].includes(defaults.intensity))dialog.querySelector('#init-intensity').value=defaults.intensity;
  if(full)dialog.querySelector('#init-intensity').value='deep';
  if(Array.isArray(defaults.excludePatterns))dialog.querySelector('#init-exclude').value=defaults.excludePatterns.join('\\n');
  for(const [id,key] of [['init-architecture','architecture'],['init-database','database'],['init-tasks','openTasks'],['init-git','gitHistory'],['init-existing','considerExisting'],['init-verify','verifyStorage'],['init-default','savePersonalDefault']])if(typeof defaults[key]==='boolean')dialog.querySelector('#'+id).checked=defaults[key];
  const preview=()=>{const previewId=++initializationPreviewId;dialog.querySelector('#init-preview').textContent='Dateien werden ermittelt …';vscode.postMessage({type:'previewInitialization',previewId,options:{intensity:dialog.querySelector('#init-intensity').value,excludePatterns:dialog.querySelector('#init-exclude').value.split(/\\r?\\n/).map(x=>x.trim()).filter(Boolean)}})};
  let previewTimer;dialog.querySelector('#init-intensity').onchange=preview;dialog.querySelector('#init-exclude').oninput=()=>{clearTimeout(previewTimer);previewTimer=setTimeout(preview,300)};
  document.body.appendChild(dialog);dialog.showModal();
  dialog.querySelector('#init-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{clearTimeout(previewTimer);initializationPreviewId++;dialog.remove()});
  dialog.querySelector('#init-start').onclick=()=>{vscode.postMessage({type:'startInitialization',options:{bankId:project.bankId,model:aiProfile.roleModels?.project||aiProfile.model||'static',intensity:dialog.querySelector('#init-intensity').value,excludePatterns:dialog.querySelector('#init-exclude').value.split(/\\r?\\n/).map(x=>x.trim()).filter(Boolean),architecture:dialog.querySelector('#init-architecture').checked,database:dialog.querySelector('#init-database').checked,openTasks:dialog.querySelector('#init-tasks').checked,gitHistory:dialog.querySelector('#init-git').checked,considerExisting:dialog.querySelector('#init-existing').checked,verifyStorage:dialog.querySelector('#init-verify').checked,savePersonalDefault:dialog.querySelector('#init-default').checked,reanalyzeUnchanged:full}});dialog.close()};
  preview();
}
setInterval(()=>{const s=state?.projectInitialization,el=document.getElementById('initialization-elapsed');if(el&&s?.status==='running'&&s.startedAt){const start=Date.parse(s.startedAt);if(Number.isFinite(start))el.textContent=String(Math.max(0,Math.round((Date.now()-start)/1000)))}},1000);
function connectionPage(){const p=profiles[0]||{id:'default',name:'Standard',serverUrl:'',apiBasePath:'/v1/default',mcpBasePath:'/mcp',authMethod:'none',timeout:15000,maxRetries:3,enabled:true};return '<h2>Hindsight-Server</h2><div class="form-grid">'+field('Profilname','profile-name',p.name)+'<div></div>'+field('Server-URL','profile-url',p.serverUrl,{hint:'Zum Beispiel http://hindsight:8888'})+field('API-Basispfad','profile-api',p.apiBasePath,{hint:'/v1/default'})+field('MCP-Basispfad','profile-mcp',p.mcpBasePath,{hint:'/mcp'})+field('Timeout (ms)','profile-timeout',p.timeout,{type:'number'})+field('Wiederholungsversuche','profile-retries',p.maxRetries,{type:'number'})+'<div class="field"><label for="profile-auth">Authentifizierung</label><select id="profile-auth"><option value="none" '+(p.authMethod==='none'?'selected':'')+'>Keine Authentifizierung</option><option value="bearer" '+(p.authMethod==='bearer'?'selected':'')+'>Bearer Token</option><option value="api-key" '+(p.authMethod==='api-key'?'selected':'')+'>API-Key Header</option><option value="custom" '+(p.authMethod==='custom'?'selected':'')+'>Benutzerdefinierter Header</option></select></div>'+field('Name des benutzerdefinierten Headers','profile-header',p.customHeaderName||'','')+'</div><div class="actions" style="margin-top:14px"><button class="btn" id="set-key">API-Key hinterlegen</button><button class="btn secondary" id="remove-key">API-Key entfernen</button><button class="btn" id="test-profile">Verbindung testen</button><button class="btn" id="save-profile">Als Profil speichern</button></div><div id="connection-result" class="hint"></div>'}
function aiPage(){return '<h2>Projektanalyse KI</h2><div class="form-grid"><div class="field"><label for="ai-profile-select">KI-Profil</label><select id="ai-profile-select"></select></div><div class="actions" style="align-items:end"><button class="btn secondary" id="ai-new-profile">Neues Profil</button></div></div><div class="form-grid" style="margin-top:14px">'+field('Profilname','ai-name','')+'<div class="field"><label for="ai-provider">Anbieter</label><select id="ai-provider"><option value="openai">OpenAI-kompatible API</option><option value="omlx">oMLX</option><option value="ollama">Ollama</option><option value="vllm">vLLM</option><option value="gomodel">GoModel</option><option value="bifrost">Bifrost</option><option value="vscode">VS Code Language Model API</option><option value="static">Statische Analyse ohne KI</option></select></div>'+field('Server-URL','ai-server','',{hint:'Beispiel: http://localhost:11434 oder https://host/v1'})+'<div class="field"><label for="ai-auth">Authentifizierung</label><select id="ai-auth"><option value="none">Keine</option><option value="bearer">Bearer Token</option><option value="api-key">API-Key Header</option></select></div>'+field('Modell','ai-model','')+field('Standardmodell','ai-default-model','')+field('Kontextfenster','ai-context','128000',{type:'number'})+field('Maximale Ausgabetokens','ai-max-output','4096',{type:'number'})+field('Temperature','ai-temperature','0.2',{type:'number'})+field('Parallele Anfragen','ai-parallel','2',{type:'number'})+field('Timeout (ms)','ai-timeout','120000',{type:'number'})+'</div><h3>Modellzuordnungen</h3><div class="form-grid">'+field('Projektinitialisierung','ai-role-project','')+field('Inkrementelle Projektanalyse','ai-role-incremental','')+field('Wissensklassifizierung','ai-role-classification','')+field('Zusammenfassungen','ai-role-summary','')+'</div><label><input id="ai-enabled" type="checkbox" checked> Profil aktivieren</label><div class="actions" style="margin-top:14px"><button class="btn" id="ai-test-connection">Verbindung testen</button><button class="btn secondary" id="ai-refresh-models">Modelle aktualisieren</button><button class="btn secondary" id="ai-test-model">Modell testen</button><button class="btn" id="ai-set-key">API-Key hinterlegen</button><button class="btn secondary" id="ai-remove-key">API-Key entfernen</button><button class="btn" id="ai-save">Speichern</button><button class="btn secondary" id="ai-reset">Standardwerte wiederherstellen</button></div><div id="ai-test-result" class="hint"></div>'}
function aiProfileFromForm(){const name=document.getElementById('ai-name').value.trim();const id=document.getElementById('ai-profile-select').value||name.normalize('NFKD').replace(/[^\u0021-\u007E]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'ai-default';return{id,name:name||'KI-Profil',provider:document.getElementById('ai-provider').value,serverUrl:document.getElementById('ai-server').value.trim(),auth:document.getElementById('ai-auth').value,model:document.getElementById('ai-model').value.trim()||document.getElementById('ai-default-model').value.trim(),roleModels:{project:document.getElementById('ai-role-project').value.trim(),incremental:document.getElementById('ai-role-incremental').value.trim(),classification:document.getElementById('ai-role-classification').value.trim(),summary:document.getElementById('ai-role-summary').value.trim()},contextWindow:Number(document.getElementById('ai-context').value||128000),maxOutputTokens:Number(document.getElementById('ai-max-output').value||4096),temperature:Number(document.getElementById('ai-temperature').value||0.2),parallelRequests:Math.max(1,Number(document.getElementById('ai-parallel').value||1)),timeout:Number(document.getElementById('ai-timeout').value||120000),enabled:document.getElementById('ai-enabled').checked}}
function fillAIProfile(profile){const set=(id,value)=>{const el=document.getElementById(id);if(el)el.value=value};set('ai-name',profile?.name||'');set('ai-provider',profile?.provider||'openai');set('ai-server',profile?.serverUrl||'');set('ai-auth',profile?.auth||'none');set('ai-model',profile?.model||'');set('ai-default-model',profile?.model||'');set('ai-context',profile?.contextWindow||128000);set('ai-max-output',profile?.maxOutputTokens||4096);set('ai-temperature',profile?.temperature??0.2);set('ai-parallel',profile?.parallelRequests||1);set('ai-timeout',profile?.timeout||120000);set('ai-role-project',profile?.roleModels?.project||profile?.model||'');set('ai-role-incremental',profile?.roleModels?.incremental||profile?.model||'');set('ai-role-classification',profile?.roleModels?.classification||profile?.model||'');set('ai-role-summary',profile?.roleModels?.summary||profile?.model||'');const enabled=document.getElementById('ai-enabled');if(enabled)enabled.checked=profile?.enabled!==false}
function bindAIPage(){const select=document.getElementById('ai-profile-select');if(!select)return;select.innerHTML=(aiProfiles.length?aiProfiles:[{id:'',name:'Neues Profil'}]).map(profile=>'<option value="'+escapeHtml(profile.id)+'">'+escapeHtml(profile.name)+'</option>').join('');const active=aiProfiles.find(profile=>profile.id===state?.activeAIProfileId)||aiProfiles[0];if(active){select.value=active.id;fillAIProfile(active)}else fillAIProfile({provider:'openai',auth:'none',enabled:true,contextWindow:128000,maxOutputTokens:4096,temperature:0.2,parallelRequests:1,timeout:120000});select.onchange=()=>fillAIProfile(aiProfiles.find(profile=>profile.id===select.value));document.getElementById('ai-new-profile').onclick=()=>{select.value='';fillAIProfile({provider:'openai',auth:'none',enabled:true,contextWindow:128000,maxOutputTokens:4096,temperature:0.2,parallelRequests:1,timeout:120000})};document.getElementById('ai-set-key').onclick=()=>{const profile=aiProfileFromForm();if(!profile.id)return;vscode.postMessage({type:'setAIApiKey',profileId:profile.id})};document.getElementById('ai-remove-key').onclick=()=>{const profile=aiProfileFromForm();if(profile.id)vscode.postMessage({type:'removeAIApiKey',profileId:profile.id})};document.getElementById('ai-test-connection').onclick=()=>vscode.postMessage({type:'testAIConnection',profile:aiProfileFromForm()});document.getElementById('ai-refresh-models').onclick=()=>vscode.postMessage({type:'listAIModels',profile:aiProfileFromForm()});document.getElementById('ai-test-model').onclick=()=>vscode.postMessage({type:'testAIModel',profile:aiProfileFromForm(),role:'project'});document.getElementById('ai-save').onclick=()=>{const profile=aiProfileFromForm();if(profile.provider!=='static'&&!profile.serverUrl&&profile.provider!=='vscode'){document.getElementById('ai-test-result').textContent='Bitte eine Server-URL eingeben.';return}if(profile.provider!=='static'&&!profile.model){document.getElementById('ai-test-result').textContent='Bitte ein Modell oder Standardmodell angeben.';return}const others=aiProfiles.filter(item=>item.id!==profile.id);const profiles=[...others,profile];vscode.postMessage({type:'saveAIProfiles',profiles,activeId:profile.id})};document.getElementById('ai-reset').onclick=()=>fillAIProfile({name:document.getElementById('ai-name').value,provider:'openai',auth:'none',serverUrl:'',model:'',roleModels:{},contextWindow:128000,maxOutputTokens:4096,temperature:0.2,parallelRequests:1,timeout:120000,enabled:true})}
function globalPage(){return '<h2>Globales Gedächtnis</h2>'+boolRow('Globales Gedächtnis aktivieren','nexMemory.globalMemory.enabled',state?.globalEnabled??true)+boolRow('Konfiguration vor unbeabsichtigten Änderungen schützen','nexMemory.globalMemory.protected',state?.globalProtected??true)+field('Speicherbank-ID','nexMemory.globalMemory.bankId',state?.globalBankId||'global',{hint:'Standard: global'})+'<p class="hint">Schreibzugriffe auf diese Bank erfordern eine ausdrückliche Bestätigung und werden immer explizit protokolliert.</p>'+'<div class="actions" style="margin-top:14px"><button class="btn" id="load-banks">Speicherbanken laden</button><select id="global-bank"></select></div>'}
function projectPage(){const p=state?.projects?.[0];return '<h2>Projektgedächtnis</h2>'+boolRow('Projektgedächtnis aktivieren','nexMemory.projectMemory.enabled',state?.projectEnabled??true)+card('Erkanntes Projekt',p?.name||'Kein Workspace')+card('Projekt-ID',p?.projectId||'Nicht erkannt')+card('Projektbank',p?.bankId||'Nicht zugeordnet')+card('Ausführung',state?.environment||'Lokal')+'<div class="actions" style="margin-top:14px"><button class="btn" data-command="nexMemory.redetectProject">Projekt neu erkennen</button><button class="btn" data-command="nexMemory.selectBank">Speicherbank auswählen</button></div>'}
function banksPage(){return '<h2>Speicherbanken</h2><div class="actions"><button class="btn" id="refresh-banks">Aktualisieren</button><button class="btn" data-command="nexMemory.createBank">Neue Speicherbank</button></div><table><thead><tr><th>ID</th><th>Beschreibung</th></tr></thead><tbody id="bank-rows\"><tr><td colspan=\"2\">Noch nicht geladen</td></tr></tbody></table>'}
function missionPage(preferProject=false){const global=escapeHtml(state?.globalBankId||'global');const project=escapeHtml(state?.projects?.[0]?.bankId||'');return '<h2>Missionen und Direktiven</h2><div class="card"><strong>Aktueller Bearbeitungsmodus:</strong> <span id="mission-mode">Speicherbank</span><div class="form-grid" style="margin-top:10px"><div class="field"><label for="mission-bank">Speicherbank</label><select id="mission-bank"><option value="'+global+'" data-mode="GLOBAL">GLOBAL – '+global+'</option>'+ (project?'<option value="'+project+'" data-mode="PROJEKT" '+(preferProject?'selected':'')+'>PROJEKT – '+project+'</option>':'') +'</select></div></div><span class="hint" id="mission-target"></span></div><div class="tabs"><button class="tab active" data-mission="retain_mission">Retain</button><button class="tab" data-mission="observations_mission">Observations</button><button class="tab" data-mission="reflect_mission">Reflect</button><button class="tab" data-mission="directives">Direktiven</button></div><div id="mission-editor"></div>'}
function missionEditor(mission){const english=state?.memoryLanguage==='en';const templates=english?{retain_mission:'Extract durable knowledge about the user, working methods, technical preferences, infrastructure, development rules, security requirements, architecture decisions and reusable solutions. Distinguish confirmed facts, binding instructions and assumptions. Ignore temporary tasks, irrelevant content and sensitive credentials.',observations_mission:'Analyze stored facts, identify durable patterns and consolidated relationships. Detect contradictory or outdated knowledge. Do not derive general rules from isolated events. Formulate observations in English.',reflect_mission:'Use existing knowledge for accurate, practical and current answers. Consider user preferences, infrastructure, security rules and architecture decisions. Detect contradictions and do not invent missing information.'}:{retain_mission:'Extrahiere langfristig relevantes Wissen über den Benutzer, seine Arbeitsweisen, technischen Präferenzen, Infrastruktur, Entwicklungsrichtlinien, Sicherheitsanforderungen, Architekturentscheidungen und wiederverwendbare Problemlösungen. Unterscheide bestätigte Fakten, verbindliche Anweisungen und Annahmen. Ignoriere temporäre Aufgaben, irrelevante Inhalte und sensible Zugangsdaten.',observations_mission:'Analysiere gespeicherte Fakten, erkenne langfristige Muster und konsolidierte Zusammenhänge. Erkenne widersprüchliche und veraltete Erkenntnisse. Leite keine allgemeinen Regeln aus einzelnen Ereignissen ab. Formuliere Beobachtungen auf Deutsch.',reflect_mission:'Nutze vorhandenes Wissen für präzise, praxisorientierte und aktuelle Antworten. Berücksichtige Benutzerpräferenzen, Infrastruktur, Sicherheitsrichtlinien und Architekturentscheidungen. Erkenne Widersprüche und erfinde keine fehlenden Informationen.'};if(mission==='directives')return '<p class="hint">'+(english?'Directive management requires a server-supported directive API. No foreign bank data or deletions are performed.':'Direktivenverwaltung erfordert eine serverseitig unterstützte Direktiven-Funktion. Diese Ansicht führt keine fremden Speicherbankdaten oder Löschungen aus.')+'</p>';return '<div class="actions"><button class="btn" id="load-mission">'+(english?'Load from server':'Vom Server laden')+'</button><button class="btn" id="save-mission">'+(english?'Save mission':'Mission speichern')+'</button><button class="btn secondary" id="default-mission">'+(english?'Load English template':'Deutsche Vorlage laden')+'</button></div><textarea id="mission-text" style="width:100%;min-height:260px;margin-top:12px" data-mission="'+mission+'"></textarea><div class="hint" id="mission-count"></div>'}
function bindPage(){document.querySelectorAll('[data-command]').forEach(b=>b.onclick=()=>vscode.postMessage({type:'command',command:b.dataset.command}));document.querySelectorAll('[data-setting]').forEach(b=>b.onchange=()=>{dirty=true;updateDirty();vscode.postMessage({type:'setSetting',key:b.dataset.setting,value:b.type==='checkbox'?b.checked:b.value})});document.querySelectorAll('[data-key]').forEach(b=>b.oninput=()=>{dirty=true;updateDirty()});const missionBank=document.getElementById('mission-bank');if(missionBank){const updateTarget=()=>{const option=missionBank.selectedOptions[0];const mode=option?.dataset.mode||'Speicherbank';document.getElementById('mission-mode').textContent=mode;document.getElementById('mission-target').textContent=mode+' – '+missionBank.value+(mode==='GLOBAL'?' – Geschützt':'')};missionBank.onchange=()=>{updateTarget();const active=document.querySelector('.tab.active');if(active?.dataset.mission!=='directives')vscode.postMessage({type:'loadMission',bankId:missionBank.value,mission:active?.dataset.mission||'retain_mission'})};updateTarget()}
const setKey=document.getElementById('set-key');if(setKey)setKey.onclick=()=>vscode.postMessage({type:'setApiKey',profileId:currentProfile().id});const remove=document.getElementById('remove-key');if(remove)remove.onclick=()=>vscode.postMessage({type:'removeApiKey',profileId:currentProfile().id});const test=document.getElementById('test-profile');if(test)test.onclick=testProfile;const save=document.getElementById('save-profile');if(save)save.onclick=saveProfile;
const loadBanks=document.getElementById('load-banks');if(loadBanks)loadBanks.onclick=loadGlobalBanks;const refresh=document.getElementById('refresh-banks');if(refresh)refresh.onclick=loadBanks;
document.querySelectorAll('[data-mission]').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t===b));document.getElementById('mission-editor').innerHTML=missionEditor(b.dataset.mission);bindMission(b.dataset.mission)});
}
function currentProfile(){const name=document.getElementById('profile-name')?.value||'Standard';const id=name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'default';return{id,name,serverUrl:document.getElementById('profile-url')?.value||'',apiBasePath:document.getElementById('profile-api')?.value||'/v1/default',mcpBasePath:document.getElementById('profile-mcp')?.value||'/mcp',authMethod:document.getElementById('profile-auth')?.value||'none',timeout:Number(document.getElementById('profile-timeout')?.value||15000),maxRetries:Number(document.getElementById('profile-retries')?.value||3),enabled:true,customHeaderName:document.getElementById('profile-header')?.value||''}}
async function testProfile(){const p=currentProfile();const valid=p.serverUrl.startsWith('http://')||p.serverUrl.startsWith('https://');if(!valid){document.getElementById('connection-result').textContent='Bitte eine gültige http://- oder https://-Server-URL eingeben.';return}dirty=false;updateDirty();vscode.postMessage({type:'testProfile',profile:p})}
function saveProfile(){const p=currentProfile();const valid=p.serverUrl.startsWith('http://')||p.serverUrl.startsWith('https://');if(!valid){document.getElementById('connection-result').textContent='Bitte eine gültige http://- oder https://-Server-URL eingeben.';return}profiles=[p];vscode.postMessage({type:'saveProfiles',profiles,activeId:p.id});dirty=false;updateDirty()}
function loadGlobalBanks(){vscode.postMessage({type:'listBanks'})}
function loadBanks(){vscode.postMessage({type:'listBanks'})}
function loadMission(){document.getElementById('mission-editor').innerHTML=missionEditor('retain_mission');bindMission('retain_mission')}
function bindMission(mission){if(mission==='directives')return;const text=document.getElementById('mission-text');if(text)text.oninput=()=>{dirty=true;updateDirty();document.getElementById('mission-count').textContent=text.value.length+(state?.memoryLanguage==='en'?' characters':' Zeichen')};const selectedBank=()=>document.getElementById('mission-bank')?.value||'';const load=document.getElementById('load-mission');if(load)load.onclick=()=>{const bank=selectedBank();if(!bank){vscode.postMessage({type:'notice',text:state?.memoryLanguage==='en'?'No valid target memory bank selected.':'Keine gültige Ziel-Speicherbank ausgewählt.',level:'error'});return}vscode.postMessage({type:'loadMission',bankId:bank,mission});};const save=document.getElementById('save-mission');if(save)save.onclick=()=>{const bank=selectedBank();if(!bank){vscode.postMessage({type:'notice',text:state?.memoryLanguage==='en'?'No valid target memory bank selected.':'Keine gültige Ziel-Speicherbank ausgewählt.',level:'error'});return}vscode.postMessage({type:'saveMission',bankId:bank,mission,value:text.value})};const def=document.getElementById('default-mission');if(def)def.onclick=()=>{const english=state?.memoryLanguage==='en';const templates=english?{retain_mission:'Extract durable knowledge about the user, working methods, technical preferences, infrastructure, development rules, security requirements, architecture decisions and reusable solutions. Distinguish confirmed facts, binding instructions and assumptions. Ignore temporary tasks, irrelevant content and sensitive credentials.',observations_mission:'Analyze stored facts, recognize durable patterns and consolidated relationships. Detect contradictory or outdated knowledge. Do not derive general rules from isolated events. Formulate observations in English.',reflect_mission:'Use existing knowledge for accurate, practical and current answers. Consider user preferences, infrastructure, security rules and architecture decisions. Detect contradictions and do not invent missing information.'}:{retain_mission:'Extrahiere langfristig relevantes Wissen über den Benutzer, seine Arbeitsweisen, technischen Präferenzen, Infrastruktur, Entwicklungsrichtlinien, Sicherheitsanforderungen, Architekturentscheidungen und wiederverwendbare Problemlösungen. Unterscheide bestätigte Fakten, verbindliche Anweisungen und Annahmen. Ignoriere temporäre Aufgaben, irrelevante Inhalte und sensible Zugangsdaten.',observations_mission:'Analysiere gespeicherte Fakten, erkenne langfristige Muster und konsolidierte Zusammenhänge. Erkenne widersprüchliche und veraltete Erkenntnisse. Leite keine allgemeinen Regeln aus einzelnen Ereignissen ab. Formuliere Beobachtungen auf Deutsch.',reflect_mission:'Nutze vorhandenes Wissen für präzise, praxisorientierte und aktuelle Antworten. Berücksichtige Benutzerpräferenzen, Infrastruktur, Sicherheitsrichtlinien und Architekturentscheidungen. Erkenne Widersprüche und erfinde keine fehlenden Informationen.'};text.value=templates[mission];text.oninput();}}
function fillCache(){const c=state?.cache||{};const status=document.getElementById('cache-status');if(status)status.textContent=c.status+(c.lastSyncAt?' · letzte Synchronisierung '+escapeHtml(c.lastSyncAt):'');const stats=document.getElementById('cache-stats');if(stats)stats.innerHTML=card('Cachegröße',(c.sizeBytes||0)+' Bytes')+card('Speicherbanken',String(c.bankCount||0))+card('Missionen',String(c.missionCount||0))+card('Direktiven',String(c.directiveCount||0))+card('Entwürfe',String(c.draftCount||0))+card('Ausstehende Speicherungen',String(c.pendingRetainCount||0))+card('Speicherort',c.root||'Nicht persistent');const sync=document.getElementById('sync-now');if(sync)sync.onclick=()=>vscode.postMessage({type:'syncCache'});const project=document.getElementById('clear-project-cache');if(project)project.onclick=()=>vscode.postMessage({type:'clearCache',scope:'project',bankId:state?.projects?.[0]?.bankId});const global=document.getElementById('clear-global-cache');if(global)global.onclick=()=>vscode.postMessage({type:'clearCache',scope:'global'});const all=document.getElementById('clear-all-cache');if(all)all.onclick=()=>vscode.postMessage({type:'clearCache',scope:'all'})}
function fillMcpTools(){const table=document.getElementById('mcp-tool-table');if(table)table.innerHTML='<table><thead><tr><th>Werkzeug</th><th>Aktiv</th><th>Registrierung</th><th>Zielbank</th><th>Letzter Aufruf</th><th>Erfolg</th><th>Fehler</th></tr></thead><tbody>'+((state?.centralToolDiagnostics||[]).map(tool=>'<tr><td>'+escapeHtml(tool.name)+'</td><td><input type="checkbox" data-setting="nexMemory.mcp.tools.'+escapeHtml(tool.name)+'" '+(tool.enabled?'checked':'')+'></td><td>'+escapeHtml(tool.registration)+'</td><td>'+escapeHtml(tool.bankId||'—')+'</td><td>'+escapeHtml(tool.lastCall||'—')+'</td><td>'+escapeHtml(String(tool.successCount))+'</td><td>'+escapeHtml(tool.lastError||String(tool.failureCount))+'</td></tr>').join('')||'<tr><td colspan="7">Keine Diagnosedaten</td></tr>')+'</tbody></table>';document.querySelectorAll('#mcp-tool-table [data-setting]').forEach(input=>input.onchange=()=>vscode.postMessage({type:'setSetting',key:input.dataset.setting,value:input.checked}))}
function fillAgentIntegration(){const text=document.getElementById('agent-instruction');if(text)text.value=state?.agentInstruction||'';const save=document.getElementById('save-agent-instruction');if(save)save.onclick=()=>vscode.postMessage({type:'saveAgentInstruction',value:text?.value||''});const reset=document.getElementById('reset-agent-instruction');if(reset)reset.onclick=()=>vscode.postMessage({type:'resetAgentInstruction'})}
function fillActivity(){const rows=document.getElementById('activity-rows');if(rows)rows.innerHTML=(state?.activity||[]).map(a=>'<tr><td>'+escapeHtml(a.timestamp)+'</td><td>'+escapeHtml(a.event)+'</td><td>'+escapeHtml(a.bankId||'—')+'</td><td>'+escapeHtml(a.operation)+'</td><td>'+escapeHtml(a.success?'Erfolg':'Fehler')+(a.cacheHit?' · Cache':'')+'</td><td>'+escapeHtml(a.responseMs!=null?a.responseMs+' ms':'—')+'</td></tr>').join('')||'<tr><td colspan="6">Keine Aktivität vorhanden</td></tr>';const clear=document.getElementById('clear-activity');if(clear)clear.onclick=()=>vscode.postMessage({type:'command',command:'nexMemory.clearActivity'})}
function fillDashboard(){const d=document.getElementById('dashboard');d.innerHTML=card('Ausführungsumgebung',state.environment)+card('Remote-Hostname',state.remoteHost)+card('Workspace Trust',state.workspaceTrust?'Vertraut':'Nicht vertraut')+card('Globale Bank',state.globalBankId)+card('Aktives Projekt',state.projects?.[0]?.name||'Kein Workspace')+card('Projektbank',state.projects?.[0]?.bankId||'Nicht zugeordnet')}
function fillRemote(){const d=document.getElementById('remoteCards');d.innerHTML=card('Ausführung',state.environment)+card('Remote-Hostname',state.remoteHost)+card('Aktives Profil',state.activeId)+card('Globale Bank',state.globalBankId)+card('Projektbank',state.projects?.[0]?.bankId||'Nicht zugeordnet')}
function updateDirty(){document.getElementById('save').disabled=!dirty;document.getElementById('discard').disabled=!dirty}
document.getElementById('save').onclick=()=>{document.querySelectorAll('[data-setting]').forEach(b=>vscode.postMessage({type:'setSetting',key:b.dataset.setting,value:b.type==='checkbox'?b.checked:b.value}));dirty=false;updateDirty()}
document.getElementById('discard').onclick=()=>{dirty=false;updateDirty();renderPage(active)}
document.getElementById('reset').onclick=()=>{if(confirm('Standardwerte wiederherstellen?'))vscode.postMessage({type:'command',command:'nexMemory.resetSettings'})}
document.getElementById('search').oninput=e=>{const q=e.target.value.toLowerCase();document.querySelectorAll('.nav-item').forEach(b=>b.hidden=!!q&&!b.textContent.toLowerCase().includes(q))}
window.addEventListener('message',event=>{const m=event.data;if(m.type==='initializationState'&&state){state.projectInitialization=m.state;refreshInitializationCard()}if(m.type==='globalInitializationState'&&state){state.globalInitialization=m.state;refreshGlobalInitializationCard()}if(m.type==='initializationDefaults'&&state)state.initializationDefaults=m.defaults;if(m.type==='initializationPreview'&&m.previewId===initializationPreviewId){const el=document.getElementById('init-preview');if(el)el.textContent=m.error||('Relevante Dateien: '+m.preview.fileCount+(m.preview.complete?'':' (Auswahl begrenzt)')+' · geschätzte Eingabetokens: ca. '+m.preview.estimatedInputTokens+' (ohne Ausgabe) · große Dateien übersprungen: '+m.preview.skippedLargeFiles)}});
window.addEventListener('message',event=>{const m=event.data;if(m.type==='navigate')navigate(m.section);if(m.type==='state'){state=m.state;profiles=m.state.profiles||[];aiProfiles=m.state.aiProfiles||[];renderPage(active)}if(m.type==='testResult'){const r=m.result;const el=document.getElementById('connection-result');if(el)el.textContent=r.ok?'Server erreichbar. API und Speicherbanken konnten geprüft werden.':('Verbindung fehlgeschlagen: '+(r.error||'Unbekannter Fehler'))}if(m.type==='aiTestResult'){const r=m.result;const el=document.getElementById('ai-test-result');if(el)el.textContent=r.ok?(r.text||'Verbindung erfolgreich. '+(r.models?.length||0)+' Modelle verfügbar.'):('Fehlgeschlagen: '+(r.error||'Unbekannter Fehler'))}if(m.type==='aiModels'){const select=document.getElementById('ai-model');if(select&&m.models?.length){const current=select.value;select.innerHTML=m.models.map(model=>'<option value="'+escapeHtml(model.id)+'">'+escapeHtml(model.name||model.id)+'</option>').join('');if(m.models.some(model=>model.id===current))select.value=current}}if(m.type==='banks'){const rows=document.getElementById('bank-rows');const select=document.getElementById('global-bank');if(rows)rows.innerHTML=(m.banks||[]).length?(m.banks||[]).map(b=>'<tr><td>'+escapeHtml(b.bank_id||b.id||'')+'</td><td>'+escapeHtml(b.description||'')+'</td></tr>').join(''):'<tr><td colspan=\"2\">Keine Speicherbanken verfügbar</td></tr>';if(select){select.innerHTML=(m.banks||[]).map(b=>'<option value="'+escapeHtml(b.bank_id||b.id||'')+'">'+escapeHtml(b.bank_id||b.id||'')+'</option>').join('')}}if(m.type==='mission'){const bank=document.getElementById('mission-bank');const active=document.querySelector('.tab.active');const text=document.getElementById('mission-text');if(text&&(!bank||bank.value===m.bankId)&&(!active||active.dataset.mission===m.mission)){text.value=m.value||'';text.oninput()} }if(m.type==='notice'){const n=document.getElementById('notice');n.className='notice '+(m.level==='error'?'error':'');n.textContent=m.text;setTimeout(()=>n.textContent='',5000)}});
navMarkup();navigate('Dashboard');
vscode.postMessage({type:'getState'});
</script></body></html>`;
  }
}
