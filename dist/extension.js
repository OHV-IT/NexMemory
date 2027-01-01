"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/extension.ts
var extension_exports = {};
__export(extension_exports, {
  activate: () => activate,
  deactivate: () => deactivate
});
module.exports = __toCommonJS(extension_exports);
var vscode8 = __toESM(require("vscode"));

// src/core/ExtensionController.ts
var vscode7 = __toESM(require("vscode"));

// src/configuration/ConfigurationService.ts
var vscode = __toESM(require("vscode"));
var ConfigurationService = class {
  config = vscode.workspace.getConfiguration("nexMemory");
  get(key, defaultValue) {
    return this.config.get(key, defaultValue);
  }
  getActiveProfile(profiles) {
    const id = this.get("activeProfile", "default");
    return profiles.find((profile) => profile.id === id) ?? profiles[0];
  }
  async update(key, value) {
    await vscode.workspace.getConfiguration("nexMemory").update(key, value, vscode.ConfigurationTarget.Workspace);
  }
  async reset() {
    for (const key of [
      "enabled",
      "activeProfile",
      "autoInitialize",
      "autoCreateBank",
      "autoRegisterMcp",
      "projectDetection",
      "fallbackDetection",
      "globalMemory.enabled",
      "globalMemory.bankId",
      "projectMemory.enabled",
      "projectMemory.autoSeed",
      "memory.language",
      "connection.timeout",
      "connection.maxRetries",
      "connection.autoReconnect",
      "remote.enabled",
      "security.requireWorkspaceTrust",
      "security.secretProtection",
      "statusBar.enabled",
      "notifications.enabled",
      "logging.level"
    ]) {
      await this.update(key, void 0);
    }
  }
};

// src/configuration/SecretManager.ts
var SecretManager = class {
  constructor(secrets) {
    this.secrets = secrets;
  }
  secrets;
  key(profileId) {
    return `nexMemory.apiKey.${profileId}`;
  }
  async get(profileId) {
    return this.secrets.get(this.key(profileId));
  }
  async set(profileId, value) {
    await this.secrets.store(this.key(profileId), value);
  }
  async delete(profileId) {
    await this.secrets.delete(this.key(profileId));
  }
  async getConfiguredProfiles() {
    return /* @__PURE__ */ new Set();
  }
};

// src/hindsight/HindsightClient.ts
var HindsightClient = class {
  constructor(profile, secrets, logger, apiKeyOverride) {
    this.profile = profile;
    this.secrets = secrets;
    this.logger = logger;
    this.apiKeyOverride = apiKeyOverride;
  }
  profile;
  secrets;
  logger;
  apiKeyOverride;
  getProfile() {
    return this.profile;
  }
  async headers() {
    const headers = {
      "Accept": "application/json",
      "Content-Type": "application/json",
      ...this.profile.headers ?? {}
    };
    const secret = this.apiKeyOverride ?? await this.secrets.get(this.profile.id);
    if (secret) {
      if (this.profile.authMethod === "bearer") headers["Authorization"] = `Bearer ${secret}`;
      else if (this.profile.authMethod === "api-key") headers["X-API-Key"] = secret;
      else if (this.profile.customHeaderName?.trim()) headers[this.profile.customHeaderName.trim()] = secret;
    }
    return headers;
  }
  basePath(path2) {
    if (!/^https?:\/\//i.test(this.profile.serverUrl)) {
      return "";
    }
    const base = this.profile.apiBasePath.replace(/\/+$/, "") || "/v1/default";
    return `${this.profile.serverUrl.replace(/\/+$/, "")}${base}${path2.startsWith("/") ? path2 : `/${path2}`}`;
  }
  async request(path2, init = {}) {
    if (!/^https?:\/\//i.test(this.profile.serverUrl)) {
      return { ok: false, error: "Keine g\xFCltige Server-Adresse konfiguriert" };
    }
    const url = this.basePath(path2);
    let remaining = Math.max(0, this.profile.maxRetries);
    while (true) {
      const controller2 = new AbortController();
      const timer = setTimeout(() => controller2.abort(), this.profile.timeout);
      try {
        const response = await fetch(url, { ...init, headers: await this.headers(), signal: controller2.signal });
        clearTimeout(timer);
        const text = await response.text();
        let data;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = void 0;
          }
        }
        if (response.ok) return { ok: true, status: response.status, data };
        const error = this.httpError(response.status);
        this.logger.warn(`${error} bei ${new URL(url).pathname}`);
        if (response.status >= 500 && remaining > 0) {
          remaining--;
          await new Promise((resolve) => setTimeout(resolve, Math.min(1e3 * 2 ** (this.profile.maxRetries - remaining), 8e3)));
          continue;
        }
        return { ok: false, status: response.status, error };
      } catch (error) {
        clearTimeout(timer);
        if (error instanceof Error && error.name === "AbortError") return { ok: false, error: "Timeout" };
        this.logger.error("Netzwerkfehler bei der Hindsight-Verbindung");
        if (remaining > 0) {
          remaining--;
          await new Promise((resolve) => setTimeout(resolve, Math.min(1e3 * 2 ** (this.profile.maxRetries - remaining), 8e3)));
          continue;
        }
        return { ok: false, error: "Netzwerk nicht erreichbar" };
      }
    }
  }
  httpError(status) {
    const map = {
      400: "Ung\xFCltige Anfrage",
      401: "Authentifizierung fehlgeschlagen",
      403: "Fehlende Berechtigung",
      404: "Ressource nicht gefunden",
      409: "Konflikt",
      429: "Anfragelimit",
      500: "Serverfehler"
    };
    return map[status] ?? `HTTP-Fehler ${status}`;
  }
  test() {
    return this.request("/banks");
  }
  async listBanks() {
    const result = await this.request("/banks");
    if (!result.ok) return result;
    const data = result.data;
    const banks = Array.isArray(data) ? data : data?.banks ?? data?.items ?? [];
    return { ok: true, status: result.status, data: banks };
  }
  getBank(bankId) {
    return this.request(`/banks/${encodeURIComponent(bankId)}`);
  }
  createBank(bankId, description) {
    return this.request(`/banks/${encodeURIComponent(bankId)}`, {
      method: "PUT",
      body: JSON.stringify({ bank_id: bankId, ...description ? { description } : {} })
    });
  }
  updateBank(bankId, config) {
    return this.request(`/banks/${encodeURIComponent(bankId)}`, {
      method: "PUT",
      body: JSON.stringify(config)
    });
  }
  retain(bankId, text, tags) {
    return this.request(`/banks/${encodeURIComponent(bankId)}/memories`, {
      method: "POST",
      body: JSON.stringify({ text, ...tags ? { tags } : {} })
    });
  }
  recall(bankId, query, budget) {
    return this.request(`/banks/${encodeURIComponent(bankId)}/memories/recall`, {
      method: "POST",
      body: JSON.stringify({ query, ...budget ? { budget } : {} })
    });
  }
  reflect(bankId, query) {
    return this.request(`/banks/${encodeURIComponent(bankId)}/reflect`, {
      method: "POST",
      body: JSON.stringify({ query })
    });
  }
};

// src/projects/ProjectDetector.ts
var vscode2 = __toESM(require("vscode"));
var cp = __toESM(require("child_process"));
var path = __toESM(require("path"));
var ProjectDetector = class {
  constructor(logger) {
    this.logger = logger;
  }
  logger;
  async detect() {
    const folders = vscode2.workspace.workspaceFolders ?? [];
    const results = [];
    for (const folder of folders) {
      const remoteType = this.remoteType();
      const name = path.basename(folder.uri.fsPath).replace(/[<>:"/\\|?*\x00-\x1F]/g, "-");
      const repository = await this.readGitRemote(folder.uri);
      const identity = repository ? this.normalizeRepository(repository) : `folder:${folder.uri.fsPath.trim().toLowerCase()}`;
      results.push({
        name,
        projectId: identity,
        repositoryUrl: repository,
        organization: repository ? this.repositoryParts(repository)?.organization : void 0,
        repositoryName: repository ? this.repositoryParts(repository)?.name : name,
        folderUri: folder.uri.toString(),
        environment: remoteType,
        lastAccess: (/* @__PURE__ */ new Date()).toISOString(),
        status: "detected"
      });
    }
    return results;
  }
  remoteType() {
    if (vscode2.env.remoteName === "ssh-remote") return "ssh";
    if (vscode2.env.remoteName === "wsl") return "wsl";
    if (vscode2.env.remoteName === "dev-container") return "dev-container";
    if (vscode2.env.remoteName) return "codespaces";
    return "local";
  }
  normalizeRepository(url) {
    const parts = this.repositoryParts(url);
    if (!parts) return `git:${url.trim().toLowerCase()}`;
    return `git:${parts.host.toLowerCase()}/${parts.organization.toLowerCase()}/${parts.name.toLowerCase()}`;
  }
  repositoryParts(url) {
    let host = "";
    let pathPart = "";
    const scp = /^git@([^:]+):(.+)$/i.exec(url.trim());
    if (scp) {
      host = scp[1];
      pathPart = scp[2];
    } else {
      try {
        const parsed = new URL(url.trim());
        host = parsed.hostname;
        pathPart = parsed.pathname.replace(/^\/+/, "");
      } catch {
        return void 0;
      }
    }
    const segments = pathPart.replace(/\.git$/i, "").split("/").filter(Boolean);
    if (segments.length < 2) return void 0;
    const name = segments.at(-1);
    const organization = segments.slice(-2, -1)[0];
    return { host, organization, name };
  }
  readGitRemote(folder) {
    if (folder.scheme !== "file") return Promise.resolve(void 0);
    return new Promise((resolve) => {
      cp.execFile("git", ["-C", folder.fsPath, "config", "--get", "remote.origin.url"], {
        timeout: 3e3,
        windowsHide: true
      }, (error, stdout) => {
        if (error) {
          this.logger.trace(`Keine Git-Remote f\xFCr ${folder.fsPath}`);
          resolve(void 0);
          return;
        }
        const remote = stdout.trim();
        resolve(remote || void 0);
      });
    });
  }
};

// src/mcp/McpDefinitionProvider.ts
var vscode3 = __toESM(require("vscode"));
var McpDefinitionProvider = class {
  emitter = new vscode3.EventEmitter();
  onDidChangeMcpServerDefinitions = this.emitter.event;
  profiles = [];
  projects = [];
  setState(profiles, projects) {
    this.profiles = profiles;
    this.projects = projects;
    this.emitter.fire();
  }
  provideMcpServerDefinitions() {
    const definitions = [];
    const active = this.profiles.find((profile) => profile.enabled) ?? this.profiles[0];
    if (!active) return definitions;
    for (const project of this.projects) {
      if (!project.bankId) continue;
      const url = `${active.serverUrl.replace(/\/+$/, "")}${active.mcpBasePath.replace(/\/+$/, "")}/${encodeURIComponent(project.bankId)}/`;
      definitions.push(new vscode3.McpHttpServerDefinition(
        `NexMemory \u2013 ${project.name}`,
        vscode3.Uri.parse(url),
        void 0,
        "1.0.0"
      ));
    }
    if (active && this.projects.length === 0) {
      const url = `${active.serverUrl.replace(/\/+$/, "")}${active.mcpBasePath.replace(/\/+$/, "")}/global/`;
      definitions.push(new vscode3.McpHttpServerDefinition(
        "NexMemory \u2013 Global",
        vscode3.Uri.parse(url),
        void 0,
        "1.0.0"
      ));
    }
    return definitions;
  }
  resolveMcpServerDefinition(server) {
    return server;
  }
  dispose() {
    this.emitter.dispose();
  }
};

// src/diagnostics/Logger.ts
var vscode4 = __toESM(require("vscode"));
var Logger = class {
  channel = vscode4.window.createOutputChannel("NexMemory");
  write(level, message) {
    const stamp = (/* @__PURE__ */ new Date()).toISOString();
    this.channel.appendLine(`[${stamp}] [${level}] ${message.replace(/(api[-_]?key|authorization|bearer)\s*[=:]\s*\S+/gi, "$1=[gesch\xFCtzt]")}`);
  }
  info(message) {
    this.write("INFO", message);
  }
  warn(message) {
    this.write("WARN", message);
  }
  error(message) {
    this.write("ERROR", message);
  }
  debug(message) {
    this.write("DEBUG", message);
  }
  trace(message) {
    this.write("TRACE", message);
  }
  dispose() {
    this.channel.dispose();
  }
};

// src/ui/SettingsPanel.ts
var vscode5 = __toESM(require("vscode"));
var SettingsPanel = class {
  constructor(extensionUri, configuration, callbacks) {
    this.extensionUri = extensionUri;
    this.configuration = configuration;
    this.callbacks = callbacks;
  }
  extensionUri;
  configuration;
  callbacks;
  panel;
  open(section = "\xDCbersicht") {
    if (this.panel) {
      this.panel.reveal();
      void this.panel.webview.postMessage({ type: "navigate", section });
      return;
    }
    this.panel = vscode5.window.createWebviewPanel(
      "nexMemorySettings",
      "NexMemory Einstellungen",
      vscode5.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    this.panel.webview.html = this.html();
    this.panel.webview.onDidReceiveMessage((message) => void this.onMessage(message));
    this.panel.onDidDispose(() => {
      this.panel = void 0;
    });
  }
  async onMessage(message) {
    if (!message || typeof message !== "object") return;
    const request = message;
    if (request.type === "getState") {
      await this.sendState();
      return;
    }
    if (request.type === "saveProfiles" && request.profiles) {
      await this.callbacks.saveProfiles(request.profiles, request.activeId ?? request.profiles[0]?.id ?? "default");
      await this.sendState();
      await this.panel?.webview.postMessage({ type: "notice", text: "Einstellungen gespeichert.", level: "success" });
      return;
    }
    if (request.type === "testProfile" && request.profile) {
      const result = await this.callbacks.testProfile(request.profile, request.apiKey);
      await this.panel?.webview.postMessage({ type: "testResult", result });
      return;
    }
    if (request.type === "setApiKey" && request.profileId) {
      const value = await vscode5.window.showInputBox({
        title: "NexMemory API-Key",
        prompt: "API-Key sicher in SecretStorage hinterlegen",
        password: true,
        ignoreFocusOut: true
      });
      if (value) await this.callbacks.setApiKey(request.profileId, value);
      await this.sendState();
      return;
    }
    if (request.type === "removeApiKey" && request.profileId) {
      await this.callbacks.removeApiKey(request.profileId);
      await this.sendState();
      return;
    }
    if (request.type === "setSetting" && message.key) {
      const key = message.key;
      const value = message.value;
      await this.configuration.update(key, value);
      await this.callbacks.refresh();
      await this.sendState();
      return;
    }
    if (request.type === "listBanks") {
      const banks = await this.callbacks.listBanks(request.profileId);
      await this.panel?.webview.postMessage({ type: "banks", banks });
      return;
    }
    if (request.type === "loadMission" && request.bankId && request.mission) {
      const value = await this.callbacks.loadMission(request.bankId, request.mission);
      await this.panel?.webview.postMessage({ type: "mission", mission: request.mission, value });
      return;
    }
    if (request.type === "saveMission" && request.bankId && request.mission && typeof request.value === "string") {
      try {
        await this.callbacks.saveMission(request.bankId, request.mission, request.value);
        await this.panel?.webview.postMessage({ type: "notice", text: "Mission auf dem Server gespeichert.", level: "success" });
      } catch (error) {
        const text = error instanceof Error ? error.message : "Mission konnte nicht gespeichert werden.";
        await this.panel?.webview.postMessage({ type: "notice", text, level: "error" });
      }
      return;
    }
    if (request.type === "command") {
      const command = message.command;
      if (command) await vscode5.commands.executeCommand(command);
    }
  }
  async sendState() {
    const profiles = this.callbacks.getProfiles();
    const activeId = this.configuration.get("activeProfile", "default");
    const projects = this.callbacks.getProjects();
    await this.panel?.webview.postMessage({
      type: "state",
      state: {
        profiles,
        activeId,
        projects,
        environment: vscode5.env.remoteName ? `Remote: ${vscode5.env.remoteName}` : "Lokal",
        remoteHost: vscode5.env.remoteName ?? "\u2014",
        workspaceTrust: vscode5.workspace.isTrusted,
        enabled: this.configuration.get("enabled", true),
        autoInitialize: this.configuration.get("autoInitialize", true),
        autoCreateBank: this.configuration.get("autoCreateBank", true),
        autoRegisterMcp: this.configuration.get("autoRegisterMcp", true),
        requireTrust: this.configuration.get("security.requireWorkspaceTrust", true),
        globalBankId: this.configuration.get("globalMemory.bankId", "global"),
        globalEnabled: this.configuration.get("globalMemory.enabled", true),
        projectEnabled: this.configuration.get("projectMemory.enabled", true)
      }
    });
  }
  html() {
    const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';";
    return `<!doctype html>
<html lang="de"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);background:var(--vscode-editor-background)}
.shell{display:grid;grid-template-columns:232px minmax(0,1fr);height:100vh}.nav{border-right:1px solid var(--vscode-widget-border);padding:10px;overflow:auto}.nav h1{font-size:16px;margin:8px}.search{width:100%;margin:4px 0 10px;padding:7px;border:1px solid var(--vscode-input-border);background:var(--vscode-input-background);color:var(--vscode-input-foreground)}.group>button{width:100%;border:0;background:transparent;color:var(--vscode-foreground);text-align:left;padding:8px;font-weight:600}.group-items{padding-left:8px}.nav-item{display:block;width:100%;border:0;background:transparent;color:var(--vscode-foreground);text-align:left;padding:7px 9px;border-radius:4px}.nav-item.active{background:var(--vscode-list-activeSelectionBackground);color:var(--vscode-list-activeSelectionForeground)}main{min-width:0;overflow:auto;padding:22px 28px 88px}.page{display:none}.page.active{display:block}.page h2{font-size:20px;margin:0 0 16px}.page h3{font-size:14px;margin:0 0 10px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}.card{border:1px solid var(--vscode-widget-border);border-radius:6px;padding:14px;background:var(--vscode-editorWidget-background)}.card h3{color:var(--vscode-descriptionForeground)}.form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}.field label{display:block;margin-bottom:5px;font-weight:600}.field input,.field select,.field textarea{width:100%;border:1px solid var(--vscode-input-border);background:var(--vscode-input-background);color:var(--vscode-input-foreground);padding:8px;border-radius:3px}.field textarea{min-height:220px;resize:vertical}.hint{display:block;margin-top:5px;color:var(--vscode-descriptionForeground);font-size:12px}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--vscode-widget-border);padding:10px 0}.actions{display:flex;gap:8px;flex-wrap:wrap}.actionbar{position:fixed;left:232px;right:0;bottom:0;border-top:1px solid var(--vscode-widget-border);background:var(--vscode-editor-background);padding:10px 28px}.actionbar button,.btn{border:1px solid var(--vscode-button-border,transparent);background:var(--vscode-button-background);color:var(--vscode-button-foreground);padding:7px 11px;border-radius:3px}.btn.secondary{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}button:disabled{opacity:.45}.tabs{display:flex;gap:4px;border-bottom:1px solid var(--vscode-widget-border);margin-bottom:14px}.tab{border:0;background:transparent;color:var(--vscode-foreground);padding:8px 10px}.tab.active{border-bottom:2px solid var(--vscode-focusBorder)}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--vscode-widget-border)}.notice{position:fixed;right:18px;bottom:58px;max-width:420px;border:1px solid var(--vscode-widget-border);background:var(--vscode-editorWidget-background);padding:10px;border-radius:4px}.notice.error{border-color:var(--vscode-errorForeground)}@media(max-width:720px){.shell{grid-template-columns:52px minmax(0,1fr)}.nav h1,.search,.group>button,.nav-item span{display:none}.group-items{padding:0}.nav-item{font-size:18px;text-align:center}.actionbar{left:52px;padding:10px 12px}main{padding:16px 12px 88px}}
</style></head><body><div class="shell"><aside class="nav"><h1>NexMemory</h1><input id="search" class="search" placeholder="Einstellungen durchsuchen"><div id="nav"></div></aside><main id="main"></main></div><div class="actionbar"><div class="actions"><button id="save" class="btn" disabled>Speichern</button><button id="discard" class="btn secondary" disabled>\xC4nderungen verwerfen</button><button id="reset" class="btn secondary">Standardwerte wiederherstellen</button></div></div><div id="notice"></div><script>
const vscode=acquireVsCodeApi();let state=null,profiles=[],dirty=false,active='\xDCbersicht';
const groups=[
['\xDCBERSICHT',['Dashboard']],
['VERBINDUNGEN',['Hindsight-Server','Verbindungsprofile','Remote-Entwicklung']],
['GED\xC4CHTNIS',['Globales Ged\xE4chtnis','Projektged\xE4chtnis','Speicherbanken','Missionen und Direktiven','Vorlagen']],
['INTEGRATION',['MCP-Server','Agentenanweisungen','Automatisierung']],
['SYSTEM',['Allgemein','Sicherheit','Diagnose','Erweitert','\xDCber NexMemory']]
];
function escapeHtml(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function field(label,key,value,options={}){const type=options.type||'text';return '<div class="field"><label for="'+escapeHtml(key)+'">'+escapeHtml(label)+'</label>'+('<textarea'?(type==='textarea'?'<textarea id="'+escapeHtml(key)+'" data-key="'+escapeHtml(key)+'">'+escapeHtml(value||'')+'</textarea>':'<input id="'+escapeHtml(key)+'" data-key="'+escapeHtml(key)+'" type="'+escapeHtml(type)+'" value="'+escapeHtml(value||'')+'">'):'')+(options.hint?'<span class="hint">'+escapeHtml(options.hint)+'</span>':'')+'</div>'}
function card(title,value){return '<div class="card"><h3>'+escapeHtml(title)+'</h3><div>'+escapeHtml(value)+'</div></div>'}
function boolRow(label,key,value){return '<div class="row"><div><strong>'+escapeHtml(label)+'</strong></div><input type="checkbox" data-setting="'+escapeHtml(key)+'" '+(value?'checked':'')+'></div>'}
function navMarkup(){let h='';for(const [name,items] of groups){h+='<div class="group" data-group="'+escapeHtml(name)+'"><button type="button"><span>'+escapeHtml(name)+'</span></button><div class="group-items">';for(const item of items)h+='<button type="button" class="nav-item" data-page="'+escapeHtml(item)+'"><span>'+escapeHtml(item)+'</span></button>';h+='</div></div>'}document.getElementById('nav').innerHTML=h;for(const b of document.querySelectorAll('.nav-item'))b.onclick=()=>navigate(b.dataset.page);for(const g of document.querySelectorAll('.group>button'))g.onclick=()=>{const open=g.parentElement.classList.toggle('open');document.querySelectorAll('.group').forEach(x=>{if(x!==g.parentElement)x.classList.remove('open')});if(open)g.parentElement.querySelector('.group-items').style.display='block';document.querySelectorAll('.group-items').forEach(x=>{if(!x.parentElement.classList.contains('open'))x.style.display='none'})};document.querySelectorAll('.group').forEach((g,i)=>g.classList.toggle('open',i===0));document.querySelectorAll('.group-items').forEach((x,i)=>x.style.display=i===0?'block':'none')}
function navigate(page){
  if(dirty&&page!==active&& !confirm('Ungespeicherte \xC4nderungen verwerfen und die Seite wechseln?')) return;
  active=page;
  dirty=false;
  updateDirty();
  document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===page));
  renderPage(page);
}
function renderPage(page){let h='';
if(page==='Dashboard')h='<h2>\xDCbersicht</h2><div class="grid" id="dashboard"></div><div class="actions" style="margin-top:14px"><button class="btn" data-command="nexMemory.testConnection">Verbindung testen</button><button class="btn" data-command="nexMemory.redetectProject">Projekt neu erkennen</button><button class="btn" data-command="nexMemory.runDiagnostics">Diagnose \xF6ffnen</button></div>';
else if(page==='Hindsight-Server'||page==='Verbindungsprofile')h=connectionPage();
else if(page==='Remote-Entwicklung')h='<h2>Remote-Entwicklung</h2><div class="grid" id="remoteCards"></div>'+boolRow('Remote-Unterst\xFCtzung','nexMemory.remote.enabled',state?.remoteEnabled??true);
else if(page==='Globales Ged\xE4chtnis')h=globalPage();
else if(page==='Projektged\xE4chtnis')h=projectPage();
else if(page==='Speicherbanken')h=banksPage();
else if(page==='Missionen und Direktiven')h=missionPage();
else if(page==='Vorlagen')h='<h2>Vorlagen</h2><div class="card"><h3>Standardvorlagen</h3><p class="hint">Globale und projektspezifische Vorlagen werden beim Speichern einer neuen Speicherbank ausgew\xE4hlt. Keine bestehende Bank wird bei einer \xC4nderung automatisch \xFCberschrieben.</p><select id="template"><option>Globales Ged\xE4chtnis</option><option>Allgemeines Softwareprojekt</option><option>Oracle APEX</option><option>Oracle PL/SQL</option><option>PostgreSQL</option><option>Python/FastAPI</option><option>TypeScript</option><option>Webentwicklung</option><option>Docker und Infrastruktur</option><option>VS-Code-Erweiterung</option></select></div>';
else if(page==='MCP-Server')h='<h2>MCP-Server</h2><div class="actions"><button class="btn" data-command="nexMemory.refreshMcp">MCP aktualisieren</button></div><p class="hint">Registrierung erfolgt \xFCber die VS-Code-MCP-Provider-API; eine aktive Sitzung wird nicht vorget\xE4uscht.</p>';
else if(page==='Agentenanweisungen')h='<h2>Agentenanweisungen</h2><div class="card"><h3>Dauerhafte Arbeitsweise</h3><p>Vor komplexen Aufgaben relevante Erinnerungen abrufen. Globale und projektspezifische Regeln ber\xFCcksichtigen. Nach abgeschlossenen \xC4nderungen neue dauerhafte Erkenntnisse speichern.</p></div>';
else if(page==='Automatisierung')h='<h2>Automatisierung</h2>'+boolRow('Projekte automatisch erkennen','nexMemory.autoInitialize',state?.autoInitialize??true)+boolRow('Speicherbanken automatisch erstellen','nexMemory.autoCreateBank',state?.autoCreateBank??true)+boolRow('MCP automatisch registrieren','nexMemory.autoRegisterMcp',state?.autoRegisterMcp??true);
else if(page==='Allgemein')h='<h2>Allgemein</h2>'+boolRow('Erweiterung aktiviert','nexMemory.enabled',state?.enabled??true)+'<div class="form-grid">'+field('Ausgabesprache','nexMemory.memory.language','de',{hint:'Standard: Deutsch'})+'<div></div></div>';
else if(page==='Sicherheit')h='<h2>Sicherheit</h2>'+boolRow('Workspace Trust erforderlich','nexMemory.security.requireWorkspaceTrust',state?.requireTrust??true)+boolRow('Geheimnisschutz','nexMemory.security.secretProtection',true)+'<p class="hint">API-Keys werden ausschlie\xDFlich in SecretStorage gespeichert.</p>';
else if(page==='Diagnose')h='<h2>Diagnose</h2><div class="actions"><button class="btn" data-command="nexMemory.runDiagnostics">Diagnose ausf\xFChren</button><button class="btn secondary" data-command="nexMemory.openLog">Protokoll \xF6ffnen</button></div>';
else if(page==='Erweitert')h='<h2>Erweitert</h2>'+boolRow('Benachrichtigungen','nexMemory.notifications.enabled',true)+'<div class="form-grid">'+field('Verbindungs-Timeout','nexMemory.connection.timeout','15000',{type:'number'})+field('Wiederholungsversuche','nexMemory.connection.maxRetries','3',{type:'number'})+'</div>';
else h='<h2>\xDCber NexMemory</h2><div class="card"><h3>Version 0.2.0</h3><p>Unabh\xE4ngige VS-Code-Erweiterung f\xFCr projektbezogene Hindsight-Speicherbanken.</p></div>';
document.getElementById('main').innerHTML='<section class="page active">'+h+'</section>';
bindPage();
if(page==='Dashboard'&&state)fillDashboard();
if(page==='Remote-Entwicklung'&&state)fillRemote();
if(page==='Speicherbanken')loadBanks();
if(page==='Missionen und Direktiven')loadMission();
}
function connectionPage(){const p=profiles[0]||{id:'default',name:'Standard',serverUrl:'',apiBasePath:'/v1/default',mcpBasePath:'/mcp',authMethod:'none',timeout:15000,maxRetries:3,enabled:true};return '<h2>Hindsight-Server</h2><div class="form-grid">'+field('Profilname','profile-name',p.name)+'<div></div>'+field('Server-URL','profile-url',p.serverUrl,{hint:'Zum Beispiel http://hindsight:8888'})+field('API-Basispfad','profile-api',p.apiBasePath,{hint:'/v1/default'})+field('MCP-Basispfad','profile-mcp',p.mcpBasePath,{hint:'/mcp'})+field('Timeout (ms)','profile-timeout',p.timeout,{type:'number'})+field('Wiederholungsversuche','profile-retries',p.maxRetries,{type:'number'})+'<div class="field"><label for="profile-auth">Authentifizierung</label><select id="profile-auth"><option value="none" '+(p.authMethod==='none'?'selected':'')+'>Keine Authentifizierung</option><option value="bearer" '+(p.authMethod==='bearer'?'selected':'')+'>Bearer Token</option><option value="api-key" '+(p.authMethod==='api-key'?'selected':'')+'>API-Key Header</option><option value="custom" '+(p.authMethod==='custom'?'selected':'')+'>Benutzerdefinierter Header</option></select></div>'+field('Name des benutzerdefinierten Headers','profile-header',p.customHeaderName||'','')+'</div><div class="actions" style="margin-top:14px"><button class="btn" id="set-key">API-Key hinterlegen</button><button class="btn secondary" id="remove-key">API-Key entfernen</button><button class="btn" id="test-profile">Verbindung testen</button><button class="btn" id="save-profile">Als Profil speichern</button></div><div id="connection-result" class="hint"></div>'}
function globalPage(){return '<h2>Globales Ged\xE4chtnis</h2>'+boolRow('Globales Ged\xE4chtnis aktivieren','nexMemory.globalMemory.enabled',state?.globalEnabled??true)+field('Speicherbank-ID','nexMemory.globalMemory.bankId',state?.globalBankId||'global',{hint:'Standard: global'})+'<div class="actions" style="margin-top:14px"><button class="btn" id="load-banks">Speicherbanken laden</button><select id="global-bank"></select></div>'}
function projectPage(){const p=state?.projects?.[0];return '<h2>Projektged\xE4chtnis</h2>'+boolRow('Projektged\xE4chtnis aktivieren','nexMemory.projectMemory.enabled',state?.projectEnabled??true)+card('Erkanntes Projekt',p?.name||'Kein Workspace')+card('Projekt-ID',p?.projectId||'Nicht erkannt')+card('Projektbank',p?.bankId||'Nicht zugeordnet')+card('Ausf\xFChrung',state?.environment||'Lokal')+'<div class="actions" style="margin-top:14px"><button class="btn" data-command="nexMemory.redetectProject">Projekt neu erkennen</button><button class="btn" data-command="nexMemory.selectBank">Speicherbank ausw\xE4hlen</button></div>'}
function banksPage(){return '<h2>Speicherbanken</h2><div class="actions"><button class="btn" id="refresh-banks">Aktualisieren</button><button class="btn" data-command="nexMemory.createBank">Neue Speicherbank</button></div><table><thead><tr><th>ID</th><th>Beschreibung</th></tr></thead><tbody id="bank-rows"><tr><td colspan="2">Noch nicht geladen</td></tr></tbody></table>'}
function missionPage(){return '<h2>Missionen und Direktiven</h2><div class="tabs"><button class="tab active" data-mission="retain_mission">Retain</button><button class="tab" data-mission="observations_mission">Observations</button><button class="tab" data-mission="reflect_mission">Reflect</button><button class="tab" data-mission="directives">Direktiven</button></div><div id="mission-editor"></div>'}
function missionEditor(mission){const templates={retain_mission:'Extrahiere langfristig relevantes Wissen \xFCber den Benutzer, seine Arbeitsweisen, technischen Pr\xE4ferenzen, Infrastruktur, Entwicklungsrichtlinien, Sicherheitsanforderungen, Architekturentscheidungen und wiederverwendbare Probleml\xF6sungen. Unterscheide best\xE4tigte Fakten, verbindliche Anweisungen und Annahmen. Ignoriere tempor\xE4re Aufgaben, irrelevante Inhalte und sensible Zugangsdaten.',observations_mission:'Analysiere gespeicherte Fakten, erkenne langfristige Muster und konsolidierte Zusammenh\xE4nge. Erkenne widerspr\xFCchliche und veraltete Erkenntnisse. Leite keine allgemeinen Regeln aus einzelnen Ereignissen ab. Formuliere Beobachtungen auf Deutsch.',reflect_mission:'Nutze vorhandenes Wissen f\xFCr pr\xE4zise, praxisorientierte und aktuelle Antworten. Ber\xFCcksichtige Benutzerpr\xE4ferenzen, Infrastruktur, Sicherheitsrichtlinien und Architekturentscheidungen. Erkenne Widerspr\xFCche und erfinde keine fehlenden Informationen.'};if(mission==='directives')return '<p class="hint">Direktivenverwaltung erfordert eine serverseitig unterst\xFCtzte Direktiven-Funktion. Diese Ansicht f\xFChrt keine fremden Speicherbankdaten oder L\xF6schungen aus.</p>';return '<div class="actions"><button class="btn" id="load-mission">Vom Server laden</button><button class="btn" id="save-mission">Mission speichern</button><button class="btn secondary" id="default-mission">Deutsche Vorlage laden</button></div><textarea id="mission-text" style="width:100%;min-height:260px;margin-top:12px" data-mission="'+mission+'"></textarea><div class="hint" id="mission-count"></div>'}
function bindPage(){document.querySelectorAll('[data-command]').forEach(b=>b.onclick=()=>vscode.postMessage({type:'command',command:b.dataset.command}));document.querySelectorAll('[data-setting]').forEach(b=>b.onchange=()=>{dirty=true;updateDirty();vscode.postMessage({type:'setSetting',key:b.dataset.setting,value:b.type==='checkbox'?b.checked:b.value})});document.querySelectorAll('[data-key]').forEach(b=>b.oninput=()=>{dirty=true;updateDirty()});
const setKey=document.getElementById('set-key');if(setKey)setKey.onclick=()=>vscode.postMessage({type:'setApiKey',profileId:currentProfile().id});const remove=document.getElementById('remove-key');if(remove)remove.onclick=()=>vscode.postMessage({type:'removeApiKey',profileId:currentProfile().id});const test=document.getElementById('test-profile');if(test)test.onclick=testProfile;const save=document.getElementById('save-profile');if(save)save.onclick=saveProfile;
const loadBanks=document.getElementById('load-banks');if(loadBanks)loadBanks.onclick=loadGlobalBanks;const refresh=document.getElementById('refresh-banks');if(refresh)refresh.onclick=loadBanks;
document.querySelectorAll('[data-mission]').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t===b));document.getElementById('mission-editor').innerHTML=missionEditor(b.dataset.mission);bindMission(b.dataset.mission)});
}
function currentProfile(){const name=document.getElementById('profile-name')?.value||'Standard';const id=name.normalize('NFKD').replace(/[\u0300-\u036F]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'default';return{id,name,serverUrl:document.getElementById('profile-url')?.value||'',apiBasePath:document.getElementById('profile-api')?.value||'/v1/default',mcpBasePath:document.getElementById('profile-mcp')?.value||'/mcp',authMethod:document.getElementById('profile-auth')?.value||'none',timeout:Number(document.getElementById('profile-timeout')?.value||15000),maxRetries:Number(document.getElementById('profile-retries')?.value||3),enabled:true,customHeaderName:document.getElementById('profile-header')?.value||''}}
async function testProfile(){const p=currentProfile();const valid=p.serverUrl.startsWith('http://')||p.serverUrl.startsWith('https://');if(!valid){document.getElementById('connection-result').textContent='Bitte eine g\xFCltige http://- oder https://-Server-URL eingeben.';return}dirty=false;updateDirty();vscode.postMessage({type:'testProfile',profile:p})}
function saveProfile(){const p=currentProfile();const valid=p.serverUrl.startsWith('http://')||p.serverUrl.startsWith('https://');if(!valid){document.getElementById('connection-result').textContent='Bitte eine g\xFCltige http://- oder https://-Server-URL eingeben.';return}profiles=[p];vscode.postMessage({type:'saveProfiles',profiles,activeId:p.id});dirty=false;updateDirty()}
function loadGlobalBanks(){vscode.postMessage({type:'listBanks'})}
function loadBanks(){vscode.postMessage({type:'listBanks'})}
function loadMission(){document.getElementById('mission-editor').innerHTML=missionEditor('retain_mission');bindMission('retain_mission')}
function bindMission(mission){if(mission==='directives')return;const text=document.getElementById('mission-text');if(text)text.oninput=()=>{dirty=true;updateDirty();document.getElementById('mission-count').textContent=text.value.length+' Zeichen'};const load=document.getElementById('load-mission');if(load)load.onclick=()=>{const bank=state?.globalBankId||'global';vscode.postMessage({type:'loadMission',bankId:bank,mission});};const save=document.getElementById('save-mission');if(save)save.onclick=()=>vscode.postMessage({type:'saveMission',bankId:state?.globalBankId||'global',mission,value:text.value});const def=document.getElementById('default-mission');if(def)def.onclick=()=>{const templates={retain_mission:'Extrahiere langfristig relevantes Wissen \xFCber den Benutzer, seine Arbeitsweisen, technischen Pr\xE4ferenzen, Infrastruktur, Entwicklungsrichtlinien, Sicherheitsanforderungen, Architekturentscheidungen und wiederverwendbare Probleml\xF6sungen. Unterscheide best\xE4tigte Fakten, verbindliche Anweisungen und Annahmen. Ignoriere tempor\xE4re Aufgaben, irrelevante Inhalte und sensible Zugangsdaten.',observations_mission:'Analysiere gespeicherte Fakten, erkenne langfristige Muster und konsolidierte Zusammenh\xE4nge. Erkenne widerspr\xFCchliche und veraltete Erkenntnisse. Leite keine allgemeinen Regeln aus einzelnen Ereignissen ab. Formuliere Beobachtungen auf Deutsch.',reflect_mission:'Nutze vorhandenes Wissen f\xFCr pr\xE4zise, praxisorientierte und aktuelle Antworten. Ber\xFCcksichtige Benutzerpr\xE4ferenzen, Infrastruktur, Sicherheitsrichtlinien und Architekturentscheidungen. Erkenne Widerspr\xFCche und erfinde keine fehlenden Informationen.'};text.value=templates[mission];text.oninput();}}
function fillDashboard(){const d=document.getElementById('dashboard');d.innerHTML=card('Ausf\xFChrungsumgebung',state.environment)+card('Remote-Hostname',state.remoteHost)+card('Workspace Trust',state.workspaceTrust?'Vertraut':'Nicht vertraut')+card('Globale Bank',state.globalBankId)+card('Aktives Projekt',state.projects?.[0]?.name||'Kein Workspace')+card('Projektbank',state.projects?.[0]?.bankId||'Nicht zugeordnet')}
function fillRemote(){const d=document.getElementById('remoteCards');d.innerHTML=card('Ausf\xFChrung',state.environment)+card('Remote-Hostname',state.remoteHost)+card('Aktives Profil',state.activeId)+card('Globale Bank',state.globalBankId)+card('Projektbank',state.projects?.[0]?.bankId||'Nicht zugeordnet')}
function updateDirty(){document.getElementById('save').disabled=!dirty;document.getElementById('discard').disabled=!dirty}
document.getElementById('save').onclick=()=>{document.querySelectorAll('[data-setting]').forEach(b=>vscode.postMessage({type:'setSetting',key:b.dataset.setting,value:b.type==='checkbox'?b.checked:b.value}));dirty=false;updateDirty()}
document.getElementById('discard').onclick=()=>{dirty=false;updateDirty();renderPage(active)}
document.getElementById('reset').onclick=()=>{if(confirm('Standardwerte wiederherstellen?'))vscode.postMessage({type:'command',command:'nexMemory.resetSettings'})}
document.getElementById('search').oninput=e=>{const q=e.target.value.toLowerCase();document.querySelectorAll('.nav-item').forEach(b=>b.hidden=!!q&&!b.textContent.toLowerCase().includes(q))}
window.addEventListener('message',event=>{const m=event.data;if(m.type==='navigate')navigate(m.section);if(m.type==='state'){state=m.state;profiles=m.state.profiles||[];renderPage(active)}if(m.type==='testResult'){const r=m.result;const el=document.getElementById('connection-result');if(el)el.textContent=r.ok?'Server erreichbar. API und Speicherbanken konnten gepr\xFCft werden.':('Verbindung fehlgeschlagen: '+(r.error||'Unbekannter Fehler'))}if(m.type==='banks'){const rows=document.getElementById('bank-rows');const select=document.getElementById('global-bank');if(rows)rows.innerHTML=(m.banks||[]).length?(m.banks||[]).map(b=>'<tr><td>'+escapeHtml(b.bank_id||b.id||'')+'</td><td>'+escapeHtml(b.description||'')+'</td></tr>').join(''):'<tr><td colspan="2">Keine Speicherbanken verf\xFCgbar</td></tr>';if(select){select.innerHTML=(m.banks||[]).map(b=>'<option value="'+escapeHtml(b.bank_id||b.id||'')+'">'+escapeHtml(b.bank_id||b.id||'')+'</option>').join('')}}if(m.type==='mission'){const text=document.getElementById('mission-text');if(text){text.value=m.value||'';text.oninput()} }if(m.type==='notice'){const n=document.getElementById('notice');n.className='notice '+(m.level==='error'?'error':'');n.textContent=m.text;setTimeout(()=>n.textContent='',5000)}});
navMarkup();navigate('Dashboard');
vscode.postMessage({type:'getState'});
</script></body></html>`;
  }
};

// src/ui/StatusBarManager.ts
var vscode6 = __toESM(require("vscode"));
var StatusBarManager = class {
  item = vscode6.window.createStatusBarItem(vscode6.StatusBarAlignment.Left, 100);
  constructor() {
    this.item.command = "nexMemory.statusMenu";
  }
  setState(text, icon = "database", tooltip) {
    this.item.text = `$(${icon}) NexMemory: ${text}`;
    this.item.tooltip = tooltip ?? "NexMemory";
    this.item.show();
  }
  dispose() {
    this.item.dispose();
  }
};

// src/core/ExtensionController.ts
var ExtensionController = class {
  constructor(context) {
    this.context = context;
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
  context;
  projectKey = "nexMemory.projectMappings";
  profileKey = "nexMemory.connectionProfiles";
  logger;
  secrets;
  configuration;
  detector;
  mcpProvider;
  statusBar;
  settings;
  projects = [];
  profiles = [];
  initializing = false;
  disposables = [];
  mcpRegistration;
  async start() {
    this.profiles = this.context.workspaceState.get(this.profileKey) ?? [this.defaultProfile()];
    this.projects = this.context.workspaceState.get(this.projectKey) ?? [];
    this.statusBar.setState(this.configuration.get("enabled", true) ? "Verbinde" : "Deaktiviert", this.configuration.get("enabled", true) ? "sync~spin" : "circle-slash");
    await this.registerMcp();
    await this.initialize();
  }
  getProfiles() {
    return this.profiles;
  }
  async saveProfiles(profiles, activeId) {
    this.profiles = profiles;
    await this.context.workspaceState.update(this.profileKey, profiles);
    await vscode7.workspace.getConfiguration("nexMemory").update("activeProfile", activeId, vscode7.ConfigurationTarget.Workspace);
    await this.initialize();
  }
  async testProfile(profile, apiKey) {
    const saved = this.profiles.find((item) => item.id === profile.id);
    let override = apiKey;
    if (!override && saved && saved.serverUrl === profile.serverUrl) {
      override = await this.secrets.get(profile.id);
    }
    const client = new HindsightClient(profile, this.secrets, this.logger, override);
    const result = await client.test();
    return result;
  }
  async setApiKeyForProfile(profileId, value) {
    await this.secrets.set(profileId, value);
  }
  async removeApiKeyForProfile(profileId) {
    await this.secrets.delete(profileId);
  }
  async listBanks(profileId) {
    let profile = profileId ? this.profiles.find((item) => item.id === profileId) : this.configuration.getActiveProfile(this.profiles);
    if (!profile) return [];
    const result = await new HindsightClient(profile, this.secrets, this.logger).listBanks();
    return result.ok ? result.data ?? [] : [];
  }
  async loadMission(bankId, mission) {
    const profile = this.configuration.getActiveProfile(this.profiles);
    if (!profile) return "";
    const result = await new HindsightClient(profile, this.secrets, this.logger).getBank(bankId);
    if (!result.ok || !result.data) return "";
    const value = result.data[mission];
    return typeof value === "string" ? value : "";
  }
  async saveMission(bankId, mission, value) {
    const profile = this.configuration.getActiveProfile(this.profiles);
    if (!profile) throw new Error("Kein aktives Verbindungsprofil");
    const client = new HindsightClient(profile, this.secrets, this.logger);
    const current = await client.getBank(bankId);
    if (!current.ok || !current.data) throw new Error(current.error ?? "Speicherbank konnte nicht geladen werden");
    const { bank_id: _bankId, created_at: _createdAt, updated_at: _updatedAt, ...config } = { ...current.data, [mission]: value };
    const result = await client.updateBank(bankId, config);
    if (!result.ok) throw new Error(result.error ?? "Mission konnte nicht gespeichert werden");
  }
  defaultProfile() {
    return {
      id: "default",
      name: "Standard",
      serverUrl: "",
      apiBasePath: "/v1/default",
      mcpBasePath: "/mcp",
      authMethod: "none",
      timeout: this.configuration.get("connection.timeout", 15e3),
      maxRetries: this.configuration.get("connection.maxRetries", 3),
      enabled: true
    };
  }
  client() {
    const profile = this.configuration.getActiveProfile(this.profiles);
    return profile ? new HindsightClient(profile, this.secrets, this.logger) : void 0;
  }
  async registerMcp() {
    if (!this.configuration.get("autoRegisterMcp", true)) return;
    this.mcpProvider.setState(this.profiles, this.projects);
    this.mcpRegistration?.dispose();
    this.mcpRegistration = vscode7.lm.registerMcpServerDefinitionProvider("nexMemory.mcp", this.mcpProvider);
    this.disposables.push(this.mcpRegistration);
  }
  async initialize() {
    if (!this.configuration.get("enabled", true) || this.initializing) return;
    this.initializing = true;
    try {
      if (this.configuration.get("security.requireWorkspaceTrust", true) && !vscode7.workspace.isTrusted) {
        this.statusBar.setState("Workspace nicht vertraut", "warning");
        this.logger.warn("Automatische Initialisierung wegen Workspace Trust gesperrt");
        return;
      }
      if (!vscode7.workspace.workspaceFolders?.length) {
        this.statusBar.setState("Kein Workspace", "circle-slash");
        await this.registerGlobalMemory();
        return;
      }
      const detected = await this.detector.detect();
      const existing = this.context.workspaceState.get(this.projectKey) ?? [];
      this.projects = detected.map((project) => {
        const match = existing.find((item) => item.projectId === project.projectId);
        return match ? { ...project, bankId: match.bankId, status: match.status } : project;
      });
      await this.context.workspaceState.update(this.projectKey, this.projects);
      await this.ensureProjectBanks();
      await this.registerGlobalMemory();
      this.mcpProvider.setState(this.profiles, this.projects);
      this.statusBar.setState(this.projects[0]?.name ?? "Bereit", "database", `NexMemory \u2013 ${this.projects.length} Projekt(e)`);
    } finally {
      this.initializing = false;
    }
  }
  async ensureProjectBanks() {
    if (!this.configuration.get("autoInitialize", true)) return;
    const client = this.client();
    if (!client) return;
    for (const project of this.projects) {
      if (!this.configuration.get("projectMemory.enabled", true)) break;
      if (project.bankId) {
        const existing = await client.getBank(project.bankId);
        if (existing.ok) continue;
        if (existing.status === 401 || existing.status === 403) {
          this.statusBar.setState("Authentifizierung", "error");
          return;
        }
        project.bankId = void 0;
      }
      if (!this.configuration.get("autoCreateBank", true)) continue;
      const bankId = this.safeBankId(project.projectId);
      const preview = await client.getBank(bankId);
      if (preview.ok) {
        project.bankId = bankId;
        project.status = "active";
        continue;
      }
      if (preview.status === 401 || preview.status === 403) return;
      if (preview.status !== 404) continue;
      const created = await client.createBank(bankId, `Projektged\xE4chtnis f\xFCr ${project.name}`);
      if (created.ok) {
        project.bankId = bankId;
        project.status = "active";
        this.logger.info(`Projekt-Speicherbank erstellt: ${bankId}`);
      } else if (created.status !== 401 && created.status !== 403) {
        this.logger.warn(`Speicherbank konnte nicht erstellt werden: ${created.error ?? "Unbekannter Fehler"}`);
      }
    }
    await this.context.workspaceState.update(this.projectKey, this.projects);
  }
  async registerGlobalMemory() {
    if (!this.configuration.get("globalMemory.enabled", true)) return;
    const client = this.client();
    if (!client) return;
    const bankId = this.configuration.get("globalMemory.bankId", "global");
    const result = await client.getBank(bankId);
    if (result.status === 404) {
      await client.createBank(bankId, "Globales projekt\xFCbergreifendes Ged\xE4chtnis");
    }
  }
  safeBankId(projectId) {
    return projectId.replace(/^git:/, "").replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "projekt";
  }
  async setApiKey() {
    const profile = this.configuration.getActiveProfile(this.profiles);
    if (!profile) return;
    const value = await vscode7.window.showInputBox({ title: "NexMemory API-Key", prompt: `API-Key f\xFCr ${profile.name}`, password: true, ignoreFocusOut: true });
    if (value) await this.secrets.set(profile.id, value);
  }
  async removeApiKey() {
    const profile = this.configuration.getActiveProfile(this.profiles);
    if (profile) await this.secrets.delete(profile.id);
  }
  async testConnection() {
    const client = this.client();
    if (!client) {
      vscode7.window.showErrorMessage("Kein Hindsight-Verbindungsprofil konfiguriert.");
      return;
    }
    const result = await client.test();
    if (result.ok) {
      this.statusBar.setState("Verbunden", "check");
      vscode7.window.showInformationMessage("Die Hindsight-Verbindung wurde erfolgreich gepr\xFCft.");
    } else {
      this.statusBar.setState("Offline", "warning");
      vscode7.window.showErrorMessage(`Hindsight-Verbindung fehlgeschlagen: ${result.error ?? "Unbekannter Fehler"}`);
    }
  }
  async retainMemory() {
    const text = await vscode7.window.showInputBox({ title: "Erinnerung speichern", prompt: "Kurze, relevante Information", ignoreFocusOut: true });
    if (!text) return;
    const targets = this.projects.map((p) => p.bankId).filter((id) => Boolean(id));
    const globalId = this.configuration.get("globalMemory.bankId", "global");
    const target = await vscode7.window.showQuickPick([.../* @__PURE__ */ new Set([globalId, ...targets])], { placeHolder: "Zielspeicherbank ausw\xE4hlen" });
    if (!target) return;
    const result = await this.client()?.retain(target, text);
    if (result?.ok) vscode7.window.showInformationMessage("Erinnerung gespeichert.");
    else vscode7.window.showErrorMessage(`Erinnerung konnte nicht gespeichert werden: ${result?.error ?? "Keine Verbindung"}`);
  }
  async recallMemory() {
    const query = await vscode7.window.showInputBox({ title: "Ged\xE4chtnis durchsuchen", prompt: "Suchtext eingeben", ignoreFocusOut: true });
    if (!query) return;
    const targets = this.projects.map((p) => p.bankId).filter((id) => Boolean(id));
    const globalId = this.configuration.get("globalMemory.bankId", "global");
    const target = await vscode7.window.showQuickPick([.../* @__PURE__ */ new Set([globalId, ...targets])], { placeHolder: "Speicherbank ausw\xE4hlen" });
    if (!target) return;
    const result = await this.client()?.recall(target, query);
    if (!result?.ok) {
      vscode7.window.showErrorMessage(`Suche fehlgeschlagen: ${result?.error ?? "Keine Verbindung"}`);
      return;
    }
    const text = JSON.stringify(result.data, null, 2);
    const document = await vscode7.workspace.openTextDocument({ language: "json", content: text });
    await vscode7.window.showTextDocument(document);
  }
  async reflect() {
    const query = await vscode7.window.showInputBox({ title: "Reflect ausf\xFChren", prompt: "Frage oder Thema eingeben", ignoreFocusOut: true });
    if (!query) return;
    const bankId = this.projects[0]?.bankId ?? this.configuration.get("globalMemory.bankId", "global");
    const result = await this.client()?.reflect(bankId, query);
    if (!result?.ok) {
      vscode7.window.showErrorMessage(`Reflect fehlgeschlagen: ${result?.error ?? "Keine Verbindung"}`);
      return;
    }
    const document = await vscode7.workspace.openTextDocument({ language: "json", content: JSON.stringify(result.data, null, 2) });
    await vscode7.window.showTextDocument(document);
  }
  async selectBank() {
    const client = this.client();
    if (!client) return;
    const result = await client.listBanks();
    if (!result.ok || !result.data?.length) {
      vscode7.window.showWarningMessage("Keine Speicherbanken verf\xFCgbar.");
      return;
    }
    const selected = await vscode7.window.showQuickPick(result.data.map((bank) => bank.bank_id), { placeHolder: "Speicherbank ausw\xE4hlen" });
    if (!selected || !this.projects[0]) return;
    this.projects[0].bankId = selected;
    this.projects[0].status = "active";
    await this.context.workspaceState.update(this.projectKey, this.projects);
    this.mcpProvider.setState(this.profiles, this.projects);
  }
  async createBank() {
    const name = await vscode7.window.showInputBox({ title: "Speicherbank erstellen", prompt: "Speicherbank-ID", validateInput: (value) => /^[a-zA-Z0-9_.-]+$/.test(value) ? void 0 : "Nur Buchstaben, Zahlen, Punkt, Unterstrich und Bindestrich" });
    if (!name) return;
    const result = await this.client()?.createBank(name);
    if (result?.ok) vscode7.window.showInformationMessage(`Speicherbank "${name}" erstellt.`);
    else vscode7.window.showErrorMessage(`Speicherbank konnte nicht erstellt werden: ${result?.error ?? "Keine Verbindung"}`);
  }
  async removeProjectMapping() {
    if (!this.projects[0]) return;
    this.projects[0].bankId = void 0;
    this.projects[0].status = "unmapped";
    await this.context.workspaceState.update(this.projectKey, this.projects);
    this.mcpProvider.setState(this.profiles, this.projects);
  }
  async resetSettings() {
    const confirm = await vscode7.window.showWarningMessage("Sollen alle NexMemory-Einstellungen zur\xFCckgesetzt werden?", { modal: true }, "Zur\xFCcksetzen");
    if (confirm === "Zur\xFCcksetzen") {
      await this.configuration.reset();
      await this.context.workspaceState.update(this.projectKey, void 0);
      await this.context.workspaceState.update(this.profileKey, void 0);
      vscode7.window.showInformationMessage("NexMemory-Einstellungen wurden zur\xFCckgesetzt.");
    }
  }
  openLog() {
    this.logger.channel.show();
  }
  openSettings() {
    this.settings.open();
  }
  async showStatusMenu() {
    const choice = await vscode7.window.showQuickPick([
      "Einstellungen \xF6ffnen",
      "Verbindung testen",
      "Speicherbank wechseln",
      "Erinnerung speichern",
      "Ged\xE4chtnis durchsuchen",
      "MCP aktualisieren",
      "Diagnose \xF6ffnen"
    ], { placeHolder: "NexMemory-Aktion ausw\xE4hlen" });
    const commands4 = {
      "Einstellungen \xF6ffnen": "nexMemory.openSettings",
      "Verbindung testen": "nexMemory.testConnection",
      "Speicherbank wechseln": "nexMemory.selectBank",
      "Erinnerung speichern": "nexMemory.retainMemory",
      "Ged\xE4chtnis durchsuchen": "nexMemory.recallMemory",
      "MCP aktualisieren": "nexMemory.refreshMcp",
      "Diagnose \xF6ffnen": "nexMemory.runDiagnostics"
    };
    if (choice) await vscode7.commands.executeCommand(commands4[choice]);
  }
  async diagnose() {
    this.logger.channel.show();
    const client = this.client();
    this.logger.info(`Umgebung: ${vscode7.env.remoteName ?? "Lokal"}; Workspace Trust: ${vscode7.workspace.isTrusted}`);
    if (!client) {
      this.logger.error("Kein aktives Verbindungsprofil");
      return;
    }
    const result = await client.test();
    this.logger.info(result.ok ? "Hindsight-Verbindung erreichbar" : `Hindsight-Pr\xFCfung fehlgeschlagen: ${result.error ?? "Unbekannt"}`);
  }
  dispose() {
    for (const disposable of this.disposables) disposable.dispose();
    this.statusBar.dispose();
    this.mcpProvider.dispose();
    this.logger.dispose();
  }
};

// src/extension.ts
var controller;
async function activate(context) {
  controller = new ExtensionController(context);
  const register = (id, callback) => context.subscriptions.push(vscode8.commands.registerCommand(id, callback));
  register("nexMemory.openSettings", () => controller?.openSettings());
  register("nexMemory.statusMenu", () => controller?.showStatusMenu());
  register("nexMemory.openOverview", () => controller?.openSettings());
  register("nexMemory.configureConnection", () => controller?.openSettings());
  register("nexMemory.testConnection", () => controller?.testConnection());
  register("nexMemory.setApiKey", () => controller?.setApiKey());
  register("nexMemory.removeApiKey", () => controller?.removeApiKey());
  register("nexMemory.initializeProject", () => controller?.initialize());
  register("nexMemory.redetectProject", () => controller?.initialize());
  register("nexMemory.createBank", () => controller?.createBank());
  register("nexMemory.selectBank", () => controller?.selectBank());
  register("nexMemory.manageBanks", () => controller?.openSettings());
  register("nexMemory.removeProjectMapping", () => controller?.removeProjectMapping());
  register("nexMemory.retainMemory", () => controller?.retainMemory());
  register("nexMemory.recallMemory", () => controller?.recallMemory());
  register("nexMemory.reflect", () => controller?.reflect());
  register("nexMemory.refreshMcp", () => controller?.registerMcp());
  register("nexMemory.runDiagnostics", () => controller?.diagnose());
  register("nexMemory.openLog", () => controller?.openLog());
  register("nexMemory.resetSettings", () => controller?.resetSettings());
  context.subscriptions.push(vscode8.workspace.onDidChangeWorkspaceFolders(() => controller?.initialize()));
  context.subscriptions.push(vscode8.workspace.onDidChangeConfiguration(() => controller?.initialize()));
  await controller.start();
}
function deactivate() {
  controller?.dispose();
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  activate,
  deactivate
});
//# sourceMappingURL=extension.js.map
