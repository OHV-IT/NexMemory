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
  get(key, defaultValue) {
    const value = vscode.workspace.getConfiguration("nexMemory").get(key, defaultValue);
    if (key === "recall.budget") {
      return typeof value === "string" && (value === "low" || value === "mid" || value === "high") ? value : "mid";
    }
    return value;
  }
  getActiveProfile(profiles) {
    const id = this.get("activeProfile", "default");
    return profiles.find((profile) => profile.id === id) ?? profiles[0];
  }
  async update(key, value) {
    await vscode.workspace.getConfiguration("nexMemory").update(key, value, vscode.ConfigurationTarget.Workspace);
  }
  async migrateRecallBudget() {
    const configuration = vscode.workspace.getConfiguration("nexMemory");
    const value = configuration.get("recall.budget");
    if (value !== "low" && value !== "mid" && value !== "high") {
      if (typeof configuration.update === "function") {
        await configuration.update("recall.budget", "mid", vscode.ConfigurationTarget.Workspace);
      }
    }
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
      "globalMemory.protected",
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
      "logging.level",
      "cache.enabled",
      "cache.persist",
      "cache.autoSync",
      "cache.syncOnStart",
      "cache.syncOnProjectChange",
      "cache.syncOnSettings",
      "cache.backgroundSync",
      "cache.backgroundIntervalSeconds",
      "cache.maxAgeDays",
      "cache.offlineEnabled",
      "recall.budget",
      "recall.maxTokens"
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

// src/hindsight/RecallBudget.ts
function normalizeRecallBudget(value) {
  return value === "low" || value === "high" ? value : "mid";
}
function normalizeMaxTokens(value, fallback = 4096) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}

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
  basePath(path4) {
    if (!/^https?:\/\//i.test(this.profile.serverUrl)) {
      return "";
    }
    const base = this.profile.apiBasePath.replace(/\/+$/, "") || "/v1/default";
    return `${this.profile.serverUrl.replace(/\/+$/, "")}${base}${path4.startsWith("/") ? path4 : `/${path4}`}`;
  }
  async request(path4, init = {}) {
    if (!/^https?:\/\//i.test(this.profile.serverUrl)) {
      return { ok: false, error: "Keine g\xFCltige Server-Adresse konfiguriert" };
    }
    const url = this.basePath(path4);
    const method = (init.method ?? "GET").toUpperCase();
    this.logger.debug(`Hindsight-Anfrage vorab: ${method} ${url.replace(/\/\/[^/@]+@/g, "//[gesch\xFCtzt]@")}`);
    let requestStructure = "";
    if (init.body && typeof init.body === "string") {
      try {
        const parsed = JSON.parse(init.body);
        if (parsed && typeof parsed === "object") {
          const keys = Object.keys(parsed);
          requestStructure = `; Request-Typ: JSON; Top-Level-Schl\xFCssel: ${keys.join(", ")}`;
          if ("updates" in parsed && parsed.updates && typeof parsed.updates === "object") {
            requestStructure += `; update-Schl\xFCssel: ${Object.keys(parsed.updates).join(", ")}`;
          }
        }
      } catch {
        requestStructure = "; Request-Typ: nicht-JSON";
      }
    }
    this.logger.trace(`Hindsight-Request-Details: ${method} ${url}${requestStructure}`);
    let remaining = Math.max(0, this.profile.maxRetries);
    while (true) {
      const controller2 = new AbortController();
      const timer = setTimeout(() => controller2.abort(), this.profile.timeout);
      try {
        const response = await fetch(url, { ...init, headers: await this.headers(), signal: controller2.signal });
        clearTimeout(timer);
        const text = await response.text();
        const allow = response.headers.get("allow") ?? void 0;
        const serverVersion = response.headers.get("x-hindsight-version") ?? response.headers.get("x-api-version") ?? void 0;
        const redirectedUrl = response.url && response.url !== url ? response.url : void 0;
        if (!response.ok) {
          this.logger.warn(`Hindsight-Antwort: ${method} ${url}; Status ${response.status}; Allow ${allow ?? "\u2014"}; Weiterleitung ${redirectedUrl ?? "\u2014"}; Server ${serverVersion ?? "\u2014"}; Body ${text.slice(0, 500).replace(/\s+/g, " ")}`);
        }
        let data;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = void 0;
          }
        }
        if (response.ok) return {
          ok: true,
          status: response.status,
          data,
          method,
          url,
          allow,
          responseBody: text.slice(0, 500),
          serverVersion,
          redirectedUrl
        };
        const error = this.httpError(response.status);
        this.logger.warn(`${error} bei ${new URL(url).pathname}`);
        if (response.status >= 500 && remaining > 0) {
          remaining--;
          await new Promise((resolve) => setTimeout(resolve, Math.min(1e3 * 2 ** (this.profile.maxRetries - remaining), 8e3)));
          continue;
        }
        return {
          ok: false,
          status: response.status,
          error,
          method,
          url,
          allow: response.headers.get("allow") ?? void 0,
          responseBody: text.slice(0, 500),
          serverVersion: response.headers.get("x-hindsight-version") ?? response.headers.get("x-api-version") ?? void 0,
          redirectedUrl: response.url && response.url !== url ? response.url : void 0
        };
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
    return this.listBanks();
  }
  getVersion() {
    return this.request("/version");
  }
  async listBanks() {
    const banks = [];
    const limit = 100;
    for (let offset = 0; offset < 1e5; offset += limit) {
      const result = await this.request(`/banks?limit=${limit}&offset=${offset}`);
      if (!result.ok) return { ok: false, status: result.status, error: result.error };
      const data = result.data;
      const page = Array.isArray(data) ? data : data && typeof data === "object" && "banks" in data ? data.banks : void 0;
      if (!Array.isArray(page) || !page.every((item) => item && typeof item.bank_id === "string")) {
        return { ok: false, error: "Ung\xFCltige Speicherbankliste vom Server. Server-URL und Port pr\xFCfen (Hindsight-API standardm\xE4\xDFig 8888, nicht die Weboberfl\xE4che)." };
      }
      banks.push(...page);
      const total = data && !Array.isArray(data) && typeof data === "object" && "total" in data ? data.total : void 0;
      if (typeof total === "number" ? banks.length >= total : page.length < limit) {
        return { ok: true, status: result.status, data: banks };
      }
      if (page.length !== limit) return { ok: false, error: "Unvollst\xE4ndige Speicherbankliste vom Server" };
    }
    return { ok: false, error: "Speicherbankliste \xFCberschreitet das Seitenlimit" };
  }
  async findBank(bankId) {
    const result = await this.listBanks();
    if (!result.ok) return { ok: false, status: result.status, error: result.error };
    const bank = result.data?.find((item) => item.bank_id === bankId);
    return bank ? { ok: true, status: 200, data: bank } : { ok: false, status: 404, notFound: true, error: "Speicherbank nicht gefunden" };
  }
  getBank(bankId) {
    return this.request(`/banks/${encodeURIComponent(bankId)}`);
  }
  getBankConfig(bankId) {
    return this.request(`/banks/${encodeURIComponent(bankId)}/config`);
  }
  updateBankConfig(bankId, updates) {
    return this.request(`/banks/${encodeURIComponent(bankId)}/config`, {
      method: "PATCH",
      body: JSON.stringify({ updates })
    });
  }
  createBank(bankId) {
    return this.request(`/banks/${encodeURIComponent(bankId)}`, {
      method: "PUT",
      body: JSON.stringify({})
    });
  }
  updateBank(bankId, config) {
    return this.request(`/banks/${encodeURIComponent(bankId)}`, {
      method: "PUT",
      body: JSON.stringify(config)
    });
  }
  async retain(bankId, text, tags) {
    if (!bankId?.trim()) return { ok: false, error: "Keine Speicherbank-ID f\xFCr Retain angegeben" };
    if (!text?.trim()) return { ok: false, error: "Retain-Inhalt darf nicht leer sein" };
    const normalizedTags = tags?.map((tag) => tag.trim()).filter(Boolean);
    return this.request(`/banks/${encodeURIComponent(bankId)}/memories`, {
      method: "POST",
      body: JSON.stringify({
        items: [{ content: text.trim(), ...normalizedTags?.length ? { tags: normalizedTags } : {} }],
        async: false
      })
    });
  }
  async recall(bankId, query, budget = "mid", maxTokens) {
    if (!bankId?.trim()) return { ok: false, error: "Keine Speicherbank-ID f\xFCr Recall angegeben" };
    if (!query?.trim()) return { ok: false, error: "Recall-Query darf nicht leer sein" };
    const normalizedBudget = normalizeRecallBudget(budget);
    const normalizedMaxTokens = normalizeMaxTokens(maxTokens);
    return this.request(`/banks/${encodeURIComponent(bankId)}/memories/recall`, {
      method: "POST",
      body: JSON.stringify({ query: query.trim(), budget: normalizedBudget, max_tokens: normalizedMaxTokens })
    });
  }
  async reflect(bankId, query, budget = "mid", maxTokens) {
    if (!bankId?.trim()) return { ok: false, error: "Keine Speicherbank-ID f\xFCr Reflect angegeben" };
    if (!query?.trim()) return { ok: false, error: "Reflect-Query darf nicht leer sein" };
    return this.request(`/banks/${encodeURIComponent(bankId)}/reflect`, {
      method: "POST",
      body: JSON.stringify({
        query: query.trim(),
        budget: normalizeRecallBudget(budget),
        max_tokens: normalizeMaxTokens(maxTokens)
      })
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
  secretHeaders = {};
  activeId;
  globalBankId = "global";
  setState(profiles, projects, secretHeaders, activeId, globalBankId = "global") {
    this.profiles = profiles;
    this.projects = projects;
    if (secretHeaders) this.secretHeaders = secretHeaders;
    this.activeId = activeId;
    this.globalBankId = globalBankId;
    this.emitter.fire();
  }
  provideMcpServerDefinitions() {
    const definitions = [];
    const active = (this.activeId ? this.profiles.find((profile) => profile.id === this.activeId) : void 0) ?? this.profiles.find((profile) => profile.enabled) ?? this.profiles[0];
    if (!active) return definitions;
    const headers = this.secretHeaders[active.id];
    const globalUrl = `${active.serverUrl.replace(/\/+$/, "")}${active.mcpBasePath.replace(/\/+$/, "")}/${encodeURIComponent(this.activeGlobalBankId())}/`;
    if (this.activeGlobalBankId()) {
      definitions.push(new vscode3.McpHttpServerDefinition(
        "NexMemory \u2013 Global",
        vscode3.Uri.parse(globalUrl),
        headers,
        "1.0.0"
      ));
    }
    for (const project of this.projects) {
      if (!project.bankId) continue;
      if (project.bankId === this.activeGlobalBankId()) continue;
      const url = `${active.serverUrl.replace(/\/+$/, "")}${active.mcpBasePath.replace(/\/+$/, "")}/${encodeURIComponent(project.bankId)}/`;
      definitions.push(new vscode3.McpHttpServerDefinition(
        `NexMemory \u2013 ${project.name}`,
        vscode3.Uri.parse(url),
        headers,
        "1.0.0"
      ));
    }
    return definitions;
  }
  activeGlobalBankId() {
    return this.globalBankId;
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
    if (request.type === "syncCache") {
      await this.callbacks.syncCache(request.bankId);
      await this.sendState();
      return;
    }
    if (request.type === "clearCache") {
      const scope = message.scope ?? "project";
      await this.callbacks.clearCache(scope, request.bankId);
      await this.sendState();
      return;
    }
    if (request.type === "saveAgentInstruction" && typeof request.value === "string") {
      await this.callbacks.saveAgentInstruction(request.value);
      await this.sendState();
      await this.panel?.webview.postMessage({ type: "notice", text: "Agentenanweisung gespeichert und bereitgestellt.", level: "success" });
      return;
    }
    if (request.type === "resetAgentInstruction") {
      await this.callbacks.resetAgentInstruction();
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
      await this.configuration.update(key.replace(/^nexMemory\./, ""), value);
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
      await this.panel?.webview.postMessage({ type: "mission", bankId: request.bankId, mission: request.mission, value });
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
    if (this.configuration.get("cache.syncOnSettings", true)) void this.callbacks.syncCache();
    const profiles = this.callbacks.getProfiles();
    const activeId = this.configuration.get("activeProfile", "default");
    const projects = this.callbacks.getProjects();
    const activity = this.callbacks.getActivity();
    const cacheState = await this.callbacks.getCacheState();
    const agentInstruction = this.callbacks.getAgentInstruction();
    await this.panel?.webview.postMessage({
      type: "state",
      state: {
        profiles,
        activeId,
        projects,
        activity,
        cache: cacheState,
        agentInstruction,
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
        globalProtected: this.configuration.get("globalMemory.protected", true),
        projectEnabled: this.configuration.get("projectMemory.enabled", true),
        hooksEnabled: this.configuration.get("automation.hooks.enabled", true),
        sessionStartEnabled: this.configuration.get("automation.sessionStart.enabled", true),
        promptRecallEnabled: this.configuration.get("automation.promptRecall.enabled", false),
        preToolEnabled: this.configuration.get("automation.preTool.enabled", false),
        postToolEnabled: this.configuration.get("automation.postTool.enabled", false),
        preCompactEnabled: this.configuration.get("automation.preCompact.enabled", true),
        stopEnabled: this.configuration.get("automation.stop.enabled", true),
        sessionEndEnabled: this.configuration.get("automation.sessionEnd.enabled", true),
        globalTokens: this.configuration.get("automation.context.globalTokens", 1500),
        projectTokens: this.configuration.get("automation.context.projectTokens", 4e3),
        cacheSeconds: this.configuration.get("automation.context.cacheSeconds", 300),
        cacheEnabled: this.configuration.get("cache.enabled", true),
        cachePersist: this.configuration.get("cache.persist", true),
        cacheAutoSync: this.configuration.get("cache.autoSync", true),
        cacheSyncOnStart: this.configuration.get("cache.syncOnStart", true),
        cacheSyncOnProjectChange: this.configuration.get("cache.syncOnProjectChange", true),
        cacheSyncOnSettings: this.configuration.get("cache.syncOnSettings", true),
        cacheBackgroundSync: this.configuration.get("cache.backgroundSync", true),
        cacheOffline: this.configuration.get("cache.offlineEnabled", true),
        cacheInterval: this.configuration.get("cache.backgroundIntervalSeconds", 300),
        cacheMaxAge: this.configuration.get("cache.maxAgeDays", 30),
        recallBudget: this.configuration.get("recall.budget", "mid"),
        recallMaxTokens: this.configuration.get("recall.maxTokens", 4096),
        agentIntegrationEnabled: this.configuration.get("agentIntegration.enabled", true),
        agentInstructionsEnabled: this.configuration.get("agentInstructions.enabled", true),
        agentRecallOnStart: this.configuration.get("agentIntegration.recallOnStart", true),
        agentRecallOnPrompt: this.configuration.get("agentIntegration.recallOnPrompt", true),
        agentRetainOnStop: this.configuration.get("agentIntegration.retainOnStop", true)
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
['GED\xC4CHTNISAUTOMATISIERUNG',['Automatisierung Allgemein','Automatisches Abrufen','Automatisches Speichern','Agent Hooks','Ged\xE4chtnisanweisungen','Agentenintegration','Kontextbudget','Aktivit\xE4tsprotokoll']],
['SYSTEM',['Allgemein','Cache und Synchronisierung','Sicherheit','Diagnose','Erweitert','\xDCber NexMemory']]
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
else if(page==='Automatisierung Allgemein')h='<h2>Ged\xE4chtnisautomatisierung</h2>'+boolRow('Automatisierung aktivieren','nexMemory.automation.hooks.enabled',state?.hooksEnabled??true)+'<p class="hint">User-weite Copilot-Hooks werden nur f\xFCr unterst\xFCtzte Ereignisse installiert. Keine Zugangsdaten werden in Hook-Dateien gespeichert.</p>';
else if(page==='Automatisches Abrufen')h='<h2>Automatisches Abrufen</h2>'+boolRow('Beim Sitzungsstart abrufen','nexMemory.automation.sessionStart.enabled',state?.sessionStartEnabled??true)+boolRow('Aufgabenprompt vorbereitend abrufen','nexMemory.automation.promptRecall.enabled',state?.promptRecallEnabled??false)+boolRow('Vor unterst\xFCtzten Werkzeugaufrufen abrufen','nexMemory.automation.preTool.enabled',state?.preToolEnabled??false);
else if(page==='Automatisches Speichern')h='<h2>Automatisches Speichern</h2>'+boolRow('Nach Werkzeugaktionen protokollieren','nexMemory.automation.postTool.enabled',state?.postToolEnabled??false)+boolRow('Vor Kontextkomprimierung sichern','nexMemory.automation.preCompact.enabled',state?.preCompactEnabled??true)+boolRow('Beim Agentenstopp sichern','nexMemory.automation.stop.enabled',state?.stopEnabled??true)+boolRow('Sitzungsende protokollieren','nexMemory.automation.sessionEnd.enabled',state?.sessionEndEnabled??true);
else if(page==='Agent Hooks')h='<h2>Agent Hooks</h2><div class="actions"><button class="btn" data-command="nexMemory.installHooks">Hooks installieren</button><button class="btn secondary" data-command="nexMemory.removeHooks">Hooks entfernen</button></div><p class="hint">Offiziell unterst\xFCtzt: SessionStart mit zus\xE4tzlichem Kontext; Pre/Post-Tool, PreCompact und Stop/Sitzungsende je nach ausgew\xE4hltem Harness. UserPromptSubmit darf in Copilot-Command-Hooks das Prompt nicht ver\xE4ndern oder Zusatzkontext zur\xFCckgeben. Die Hook-Konfiguration liegt benutzerweit und nicht im Projekt.</p>';
else if(page==='Ged\xE4chtnisanweisungen')h='<h2>Agentenanweisungen</h2><div class="card"><h3>Zentrale Copilot-Anweisung</h3><p>Beim Aktivieren werden die offiziellen benutzerweiten Instruktionsorte verwendet: <code>~/.copilot/copilot-instructions.md</code> beziehungsweise <code>~/.copilot/instructions/nexmemory.instructions.md</code>. Bei Remote-Umgebungen wird der Benutzerordner des Remote-Extension-Hosts verwendet.</p></div>';
else if(page==='Agentenintegration')h='<h2>Agentenintegration</h2>'+boolRow('Automatische Ged\xE4chtnisintegration','nexMemory.agentIntegration.enabled',state?.agentIntegrationEnabled??true)+boolRow('Agentenanweisungen bereitstellen','nexMemory.agentInstructions.enabled',state?.agentInstructionsEnabled??true)+boolRow('Recall bei Sitzungsbeginn','nexMemory.agentIntegration.recallOnStart',state?.agentRecallOnStart??true)+boolRow('Recall vor neuen Aufgaben','nexMemory.agentIntegration.recallOnPrompt',state?.agentRecallOnPrompt??true)+boolRow('Retain nach abgeschlossenen Aufgaben','nexMemory.agentIntegration.retainOnStop',state?.agentRetainOnStop??true)+'<div class="card" style="margin-top:12px"><h3>Tats\xE4chlich aktive Agentenanweisung</h3><p class="hint">Die Anweisung wird benutzerweit bereitgestellt. MCP-Werkzeugaufrufe werden erst vom Agenten selbst best\xE4tigt.</p><textarea id="agent-instruction" style="width:100%;min-height:280px"></textarea><div class="actions" style="margin-top:12px"><button class="btn" id="save-agent-instruction">Anweisung speichern</button><button class="btn secondary" id="reset-agent-instruction">Werkseinstellung wiederherstellen</button><button class="btn secondary" data-command="nexMemory.checkAgentIntegration">Integration \xFCberpr\xFCfen</button></div></div>';
else if(page==='Kontextbudget')h='<h2>Kontextbudget</h2><div class="form-grid">'+field('Globales Ged\xE4chtnis (Tokens)','nexMemory.automation.context.globalTokens',state?.globalTokens||1500,{type:'number',hint:'Standard: 1500'})+field('Projektged\xE4chtnis (Tokens)','nexMemory.automation.context.projectTokens',state?.projectTokens||4000,{type:'number',hint:'Standard: 4000'})+'<div class="field"><label for="recall-budget">Recall-Aufwand</label><select id="recall-budget" data-setting="nexMemory.recall.budget"><option value="low" '+((state?.recallBudget||'mid')==='low'?'selected':'')+'>Niedrig (low)</option><option value="mid" '+((state?.recallBudget||'mid')==='mid'?'selected':'')+'>Mittel (mid)</option><option value="high" '+((state?.recallBudget||'mid')==='high'?'selected':'')+'>Hoch (high)</option></select></div><div class="field"><label for="recall-max-tokens">Maximales Recall-Tokenbudget</label><input id="recall-max-tokens" type="number" min="1" data-setting="nexMemory.recall.maxTokens" value="'+escapeHtml(state?.recallMaxTokens||4096)+'"></div>'+field('Cache-Dauer (Sekunden)','nexMemory.automation.context.cacheSeconds',state?.cacheSeconds||300,{type:'number',hint:'Standard: 300'})+'</div>';
else if(page==='Aktivit\xE4tsprotokoll')h='<h2>Aktivit\xE4tsprotokoll</h2><table><thead><tr><th>Zeit</th><th>Ereignis</th><th>Bank</th><th>Operation</th><th>Status</th><th>Antwortzeit</th></tr></thead><tbody id="activity-rows"></tbody></table><div class="actions" style="margin-top:12px"><button class="btn secondary" id="clear-activity">Protokoll leeren</button></div>';
else if(page==='Allgemein')h='<h2>Allgemein</h2>'+boolRow('Erweiterung aktiviert','nexMemory.enabled',state?.enabled??true)+'<div class="form-grid">'+field('Ausgabesprache','nexMemory.memory.language','de',{hint:'Standard: Deutsch'})+'<div></div></div>';
else if(page==='Cache und Synchronisierung')h='<h2>Cache und Synchronisierung</h2><div class="card"><h3>Synchronisationsstatus</h3><div id="cache-status">Wird geladen\u2026</div></div><h3 style="margin-top:16px">Allgemein</h3>'+boolRow('Lokalen Cache aktivieren','nexMemory.cache.enabled',state?.cacheEnabled??true)+boolRow('Cache nach Neustart behalten','nexMemory.cache.persist',state?.cachePersist??true)+boolRow('Offline-Modus aktivieren','nexMemory.cache.offlineEnabled',state?.cacheOffline??true)+boolRow('Hintergrundsynchronisierung aktivieren','nexMemory.cache.backgroundSync',state?.cacheBackgroundSync??true)+'<h3>Synchronisierung</h3>'+boolRow('Beim Start aktualisieren','nexMemory.cache.syncOnStart',state?.cacheSyncOnStart??true)+boolRow('Beim Projektwechsel aktualisieren','nexMemory.cache.syncOnProjectChange',state?.cacheSyncOnProjectChange??true)+boolRow('Beim \xD6ffnen der Einstellungen aktualisieren','nexMemory.cache.syncOnSettings',state?.cacheSyncOnSettings??true)+boolRow('Automatische Synchronisierung','nexMemory.cache.autoSync',state?.cacheAutoSync??true)+'<div class="form-grid">'+field('Aktualisierungsintervall (Sekunden)','nexMemory.cache.backgroundIntervalSeconds',state?.cacheInterval||300,{type:'number'})+field('Maximales Cache-Alter (Tage)','nexMemory.cache.maxAgeDays',state?.cacheMaxAge||30,{type:'number'})+'</div><h3 style="margin-top:16px">Speicherinformationen</h3><div class="grid" id="cache-stats"></div><div class="actions" style="margin-top:14px"><button class="btn" id="sync-now">Jetzt synchronisieren</button><button class="btn secondary" id="clear-project-cache">Projektcache leeren</button><button class="btn secondary" id="clear-global-cache">Globalen Cache leeren</button><button class="btn secondary" id="clear-all-cache">Gesamten Cache leeren</button></div>';
else if(page==='Sicherheit')h='<h2>Sicherheit</h2>'+boolRow('Workspace Trust erforderlich','nexMemory.security.requireWorkspaceTrust',state?.requireTrust??true)+boolRow('Geheimnisschutz','nexMemory.security.secretProtection',true)+'<p class="hint">API-Keys werden ausschlie\xDFlich in SecretStorage gespeichert.</p>';
else if(page==='Diagnose')h='<h2>Diagnose</h2><div class="actions"><button class="btn" data-command="nexMemory.runDiagnostics">Diagnose ausf\xFChren</button><button class="btn secondary" data-command="nexMemory.openLog">Protokoll \xF6ffnen</button></div>';
else if(page==='Erweitert')h='<h2>Erweitert</h2>'+boolRow('Benachrichtigungen','nexMemory.notifications.enabled',true)+'<div class="form-grid">'+field('Verbindungs-Timeout','nexMemory.connection.timeout','15000',{type:'number'})+field('Wiederholungsversuche','nexMemory.connection.maxRetries','3',{type:'number'})+'</div>';
else h='<h2>\xDCber NexMemory</h2><div class="card"><h3>Version 0.3.6</h3><p>Unabh\xE4ngige VS-Code-Erweiterung f\xFCr projektbezogene Hindsight-Speicherbanken.</p></div>';
document.getElementById('main').innerHTML='<section class="page active">'+h+'</section>';
bindPage();
if(page==='Dashboard'&&state)fillDashboard();
if(page==='Remote-Entwicklung'&&state)fillRemote();
if(page==='Speicherbanken')loadBanks();
if(page==='Missionen und Direktiven')loadMission();
if(page==='Aktivit\xE4tsprotokoll')fillActivity();
if(page==='Cache und Synchronisierung')fillCache();
if(page==='Agentenintegration')fillAgentIntegration();
}
function connectionPage(){const p=profiles[0]||{id:'default',name:'Standard',serverUrl:'',apiBasePath:'/v1/default',mcpBasePath:'/mcp',authMethod:'none',timeout:15000,maxRetries:3,enabled:true};return '<h2>Hindsight-Server</h2><div class="form-grid">'+field('Profilname','profile-name',p.name)+'<div></div>'+field('Server-URL','profile-url',p.serverUrl,{hint:'Zum Beispiel http://hindsight:8888'})+field('API-Basispfad','profile-api',p.apiBasePath,{hint:'/v1/default'})+field('MCP-Basispfad','profile-mcp',p.mcpBasePath,{hint:'/mcp'})+field('Timeout (ms)','profile-timeout',p.timeout,{type:'number'})+field('Wiederholungsversuche','profile-retries',p.maxRetries,{type:'number'})+'<div class="field"><label for="profile-auth">Authentifizierung</label><select id="profile-auth"><option value="none" '+(p.authMethod==='none'?'selected':'')+'>Keine Authentifizierung</option><option value="bearer" '+(p.authMethod==='bearer'?'selected':'')+'>Bearer Token</option><option value="api-key" '+(p.authMethod==='api-key'?'selected':'')+'>API-Key Header</option><option value="custom" '+(p.authMethod==='custom'?'selected':'')+'>Benutzerdefinierter Header</option></select></div>'+field('Name des benutzerdefinierten Headers','profile-header',p.customHeaderName||'','')+'</div><div class="actions" style="margin-top:14px"><button class="btn" id="set-key">API-Key hinterlegen</button><button class="btn secondary" id="remove-key">API-Key entfernen</button><button class="btn" id="test-profile">Verbindung testen</button><button class="btn" id="save-profile">Als Profil speichern</button></div><div id="connection-result" class="hint"></div>'}
function globalPage(){return '<h2>Globales Ged\xE4chtnis</h2>'+boolRow('Globales Ged\xE4chtnis aktivieren','nexMemory.globalMemory.enabled',state?.globalEnabled??true)+boolRow('Konfiguration vor unbeabsichtigten \xC4nderungen sch\xFCtzen','nexMemory.globalMemory.protected',state?.globalProtected??true)+field('Speicherbank-ID','nexMemory.globalMemory.bankId',state?.globalBankId||'global',{hint:'Standard: global'})+'<p class="hint">Schreibzugriffe auf diese Bank erfordern eine ausdr\xFCckliche Best\xE4tigung und werden immer explizit protokolliert.</p>'+'<div class="actions" style="margin-top:14px"><button class="btn" id="load-banks">Speicherbanken laden</button><select id="global-bank"></select></div>'}
function projectPage(){const p=state?.projects?.[0];return '<h2>Projektged\xE4chtnis</h2>'+boolRow('Projektged\xE4chtnis aktivieren','nexMemory.projectMemory.enabled',state?.projectEnabled??true)+card('Erkanntes Projekt',p?.name||'Kein Workspace')+card('Projekt-ID',p?.projectId||'Nicht erkannt')+card('Projektbank',p?.bankId||'Nicht zugeordnet')+card('Ausf\xFChrung',state?.environment||'Lokal')+'<div class="actions" style="margin-top:14px"><button class="btn" data-command="nexMemory.redetectProject">Projekt neu erkennen</button><button class="btn" data-command="nexMemory.selectBank">Speicherbank ausw\xE4hlen</button></div>'}
function banksPage(){return '<h2>Speicherbanken</h2><div class="actions"><button class="btn" id="refresh-banks">Aktualisieren</button><button class="btn" data-command="nexMemory.createBank">Neue Speicherbank</button></div><table><thead><tr><th>ID</th><th>Beschreibung</th></tr></thead><tbody id="bank-rows"><tr><td colspan="2">Noch nicht geladen</td></tr></tbody></table>'}
function missionPage(){const global=escapeHtml(state?.globalBankId||'global');const project=escapeHtml(state?.projects?.[0]?.bankId||'');return '<h2>Missionen und Direktiven</h2><div class="card"><strong>Aktueller Bearbeitungsmodus:</strong> <span id="mission-mode">Speicherbank</span><div class="form-grid" style="margin-top:10px"><div class="field"><label for="mission-bank">Speicherbank</label><select id="mission-bank"><option value="'+global+'" data-mode="GLOBAL">GLOBAL \u2013 '+global+'</option>'+ (project?'<option value="'+project+'" data-mode="PROJEKT">PROJEKT \u2013 '+project+'</option>':'') +'</select></div></div><span class="hint" id="mission-target"></span></div><div class="tabs"><button class="tab active" data-mission="retain_mission">Retain</button><button class="tab" data-mission="observations_mission">Observations</button><button class="tab" data-mission="reflect_mission">Reflect</button><button class="tab" data-mission="directives">Direktiven</button></div><div id="mission-editor"></div>'}
function missionEditor(mission){const templates={retain_mission:'Extrahiere langfristig relevantes Wissen \xFCber den Benutzer, seine Arbeitsweisen, technischen Pr\xE4ferenzen, Infrastruktur, Entwicklungsrichtlinien, Sicherheitsanforderungen, Architekturentscheidungen und wiederverwendbare Probleml\xF6sungen. Unterscheide best\xE4tigte Fakten, verbindliche Anweisungen und Annahmen. Ignoriere tempor\xE4re Aufgaben, irrelevante Inhalte und sensible Zugangsdaten.',observations_mission:'Analysiere gespeicherte Fakten, erkenne langfristige Muster und konsolidierte Zusammenh\xE4nge. Erkenne widerspr\xFCchliche und veraltete Erkenntnisse. Leite keine allgemeinen Regeln aus einzelnen Ereignissen ab. Formuliere Beobachtungen auf Deutsch.',reflect_mission:'Nutze vorhandenes Wissen f\xFCr pr\xE4zise, praxisorientierte und aktuelle Antworten. Ber\xFCcksichtige Benutzerpr\xE4ferenzen, Infrastruktur, Sicherheitsrichtlinien und Architekturentscheidungen. Erkenne Widerspr\xFCche und erfinde keine fehlenden Informationen.'};if(mission==='directives')return '<p class="hint">Direktivenverwaltung erfordert eine serverseitig unterst\xFCtzte Direktiven-Funktion. Diese Ansicht f\xFChrt keine fremden Speicherbankdaten oder L\xF6schungen aus.</p>';return '<div class="actions"><button class="btn" id="load-mission">Vom Server laden</button><button class="btn" id="save-mission">Mission speichern</button><button class="btn secondary" id="default-mission">Deutsche Vorlage laden</button></div><textarea id="mission-text" style="width:100%;min-height:260px;margin-top:12px" data-mission="'+mission+'"></textarea><div class="hint" id="mission-count"></div>'}
function bindPage(){document.querySelectorAll('[data-command]').forEach(b=>b.onclick=()=>vscode.postMessage({type:'command',command:b.dataset.command}));document.querySelectorAll('[data-setting]').forEach(b=>b.onchange=()=>{dirty=true;updateDirty();vscode.postMessage({type:'setSetting',key:b.dataset.setting,value:b.type==='checkbox'?b.checked:b.value})});document.querySelectorAll('[data-key]').forEach(b=>b.oninput=()=>{dirty=true;updateDirty()});const missionBank=document.getElementById('mission-bank');if(missionBank){const updateTarget=()=>{const option=missionBank.selectedOptions[0];const mode=option?.dataset.mode||'Speicherbank';document.getElementById('mission-mode').textContent=mode;document.getElementById('mission-target').textContent=mode+' \u2013 '+missionBank.value+(mode==='GLOBAL'?' \u2013 Gesch\xFCtzt':'')};missionBank.onchange=()=>{updateTarget();const active=document.querySelector('.tab.active');if(active?.dataset.mission!=='directives')vscode.postMessage({type:'loadMission',bankId:missionBank.value,mission:active?.dataset.mission||'retain_mission'})};updateTarget()}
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
function bindMission(mission){if(mission==='directives')return;const text=document.getElementById('mission-text');if(text)text.oninput=()=>{dirty=true;updateDirty();document.getElementById('mission-count').textContent=text.value.length+' Zeichen'};const selectedBank=()=>document.getElementById('mission-bank')?.value||'';const load=document.getElementById('load-mission');if(load)load.onclick=()=>{const bank=selectedBank();if(!bank){vscode.postMessage({type:'notice',text:'Keine g\xFCltige Ziel-Speicherbank ausgew\xE4hlt.',level:'error'});return}vscode.postMessage({type:'loadMission',bankId:bank,mission});};const save=document.getElementById('save-mission');if(save)save.onclick=()=>{const bank=selectedBank();if(!bank){vscode.postMessage({type:'notice',text:'Keine g\xFCltige Ziel-Speicherbank ausgew\xE4hlt.',level:'error'});return}vscode.postMessage({type:'saveMission',bankId:bank,mission,value:text.value})};const def=document.getElementById('default-mission');if(def)def.onclick=()=>{const templates={retain_mission:'Extrahiere langfristig relevantes Wissen \xFCber den Benutzer, seine Arbeitsweisen, technischen Pr\xE4ferenzen, Infrastruktur, Entwicklungsrichtlinien, Sicherheitsanforderungen, Architekturentscheidungen und wiederverwendbare Probleml\xF6sungen. Unterscheide best\xE4tigte Fakten, verbindliche Anweisungen und Annahmen. Ignoriere tempor\xE4re Aufgaben, irrelevante Inhalte und sensible Zugangsdaten.',observations_mission:'Analysiere gespeicherte Fakten, erkenne langfristige Muster und konsolidierte Zusammenh\xE4nge. Erkenne widerspr\xFCchliche und veraltete Erkenntnisse. Leite keine allgemeinen Regeln aus einzelnen Ereignissen ab. Formuliere Beobachtungen auf Deutsch.',reflect_mission:'Nutze vorhandenes Wissen f\xFCr pr\xE4zise, praxisorientierte und aktuelle Antworten. Ber\xFCcksichtige Benutzerpr\xE4ferenzen, Infrastruktur, Sicherheitsrichtlinien und Architekturentscheidungen. Erkenne Widerspr\xFCche und erfinde keine fehlenden Informationen.'};text.value=templates[mission];text.oninput();}}
function fillCache(){const c=state?.cache||{};const status=document.getElementById('cache-status');if(status)status.textContent=c.status+(c.lastSyncAt?' \xB7 letzte Synchronisierung '+escapeHtml(c.lastSyncAt):'');const stats=document.getElementById('cache-stats');if(stats)stats.innerHTML=card('Cachegr\xF6\xDFe',(c.sizeBytes||0)+' Bytes')+card('Speicherbanken',String(c.bankCount||0))+card('Missionen',String(c.missionCount||0))+card('Direktiven',String(c.directiveCount||0))+card('Entw\xFCrfe',String(c.draftCount||0))+card('Speicherort',c.root||'Nicht persistent');const sync=document.getElementById('sync-now');if(sync)sync.onclick=()=>vscode.postMessage({type:'syncCache'});const project=document.getElementById('clear-project-cache');if(project)project.onclick=()=>vscode.postMessage({type:'clearCache',scope:'project',bankId:state?.projects?.[0]?.bankId});const global=document.getElementById('clear-global-cache');if(global)global.onclick=()=>vscode.postMessage({type:'clearCache',scope:'global'});const all=document.getElementById('clear-all-cache');if(all)all.onclick=()=>vscode.postMessage({type:'clearCache',scope:'all'})}
function fillAgentIntegration(){const text=document.getElementById('agent-instruction');if(text)text.value=state?.agentInstruction||'';const save=document.getElementById('save-agent-instruction');if(save)save.onclick=()=>vscode.postMessage({type:'saveAgentInstruction',value:text?.value||''});const reset=document.getElementById('reset-agent-instruction');if(reset)reset.onclick=()=>vscode.postMessage({type:'resetAgentInstruction'})}
function fillActivity(){const rows=document.getElementById('activity-rows');if(rows)rows.innerHTML=(state?.activity||[]).map(a=>'<tr><td>'+escapeHtml(a.timestamp)+'</td><td>'+escapeHtml(a.event)+'</td><td>'+escapeHtml(a.bankId||'\u2014')+'</td><td>'+escapeHtml(a.operation)+'</td><td>'+escapeHtml(a.success?'Erfolg':'Fehler')+(a.cacheHit?' \xB7 Cache':'')+'</td><td>'+escapeHtml(a.responseMs!=null?a.responseMs+' ms':'\u2014')+'</td></tr>').join('')||'<tr><td colspan="6">Keine Aktivit\xE4t vorhanden</td></tr>';const clear=document.getElementById('clear-activity');if(clear)clear.onclick=()=>vscode.postMessage({type:'command',command:'nexMemory.clearActivity'})}
function fillDashboard(){const d=document.getElementById('dashboard');d.innerHTML=card('Ausf\xFChrungsumgebung',state.environment)+card('Remote-Hostname',state.remoteHost)+card('Workspace Trust',state.workspaceTrust?'Vertraut':'Nicht vertraut')+card('Globale Bank',state.globalBankId)+card('Aktives Projekt',state.projects?.[0]?.name||'Kein Workspace')+card('Projektbank',state.projects?.[0]?.bankId||'Nicht zugeordnet')}
function fillRemote(){const d=document.getElementById('remoteCards');d.innerHTML=card('Ausf\xFChrung',state.environment)+card('Remote-Hostname',state.remoteHost)+card('Aktives Profil',state.activeId)+card('Globale Bank',state.globalBankId)+card('Projektbank',state.projects?.[0]?.bankId||'Nicht zugeordnet')}
function updateDirty(){document.getElementById('save').disabled=!dirty;document.getElementById('discard').disabled=!dirty}
document.getElementById('save').onclick=()=>{document.querySelectorAll('[data-setting]').forEach(b=>vscode.postMessage({type:'setSetting',key:b.dataset.setting,value:b.type==='checkbox'?b.checked:b.value}));dirty=false;updateDirty()}
document.getElementById('discard').onclick=()=>{dirty=false;updateDirty();renderPage(active)}
document.getElementById('reset').onclick=()=>{if(confirm('Standardwerte wiederherstellen?'))vscode.postMessage({type:'command',command:'nexMemory.resetSettings'})}
document.getElementById('search').oninput=e=>{const q=e.target.value.toLowerCase();document.querySelectorAll('.nav-item').forEach(b=>b.hidden=!!q&&!b.textContent.toLowerCase().includes(q))}
window.addEventListener('message',event=>{const m=event.data;if(m.type==='navigate')navigate(m.section);if(m.type==='state'){state=m.state;profiles=m.state.profiles||[];renderPage(active)}if(m.type==='testResult'){const r=m.result;const el=document.getElementById('connection-result');if(el)el.textContent=r.ok?'Server erreichbar. API und Speicherbanken konnten gepr\xFCft werden.':('Verbindung fehlgeschlagen: '+(r.error||'Unbekannter Fehler'))}if(m.type==='banks'){const rows=document.getElementById('bank-rows');const select=document.getElementById('global-bank');if(rows)rows.innerHTML=(m.banks||[]).length?(m.banks||[]).map(b=>'<tr><td>'+escapeHtml(b.bank_id||b.id||'')+'</td><td>'+escapeHtml(b.description||'')+'</td></tr>').join(''):'<tr><td colspan="2">Keine Speicherbanken verf\xFCgbar</td></tr>';if(select){select.innerHTML=(m.banks||[]).map(b=>'<option value="'+escapeHtml(b.bank_id||b.id||'')+'">'+escapeHtml(b.bank_id||b.id||'')+'</option>').join('')}}if(m.type==='mission'){const bank=document.getElementById('mission-bank');const active=document.querySelector('.tab.active');const text=document.getElementById('mission-text');if(text&&(!bank||bank.value===m.bankId)&&(!active||active.dataset.mission===m.mission)){text.value=m.value||'';text.oninput()} }if(m.type==='notice'){const n=document.getElementById('notice');n.className='notice '+(m.level==='error'?'error':'');n.textContent=m.text;setTimeout(()=>n.textContent='',5000)}});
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

// src/diagnostics/ActivityLog.ts
var ActivityLog = class {
  constructor(context) {
    this.context = context;
    this.entries = context.globalState.get(this.key, []);
  }
  context;
  entries = [];
  key = "nexMemory.activityLog";
  add(entry) {
    this.entries.unshift(entry);
    this.entries = this.entries.slice(0, 500);
    void this.context.globalState.update(this.key, this.entries);
  }
  getAll() {
    return [...this.entries];
  }
  clear() {
    this.entries = [];
    void this.context.globalState.update(this.key, []);
  }
  dispose() {
  }
};

// src/hooks/HookBridge.ts
var http = __toESM(require("node:http"));
var HookBridge = class {
  constructor(callbacks) {
    this.callbacks = callbacks;
  }
  callbacks;
  server;
  port;
  async start() {
    if (this.server) return `http://127.0.0.1:${this.port}`;
    this.server = http.createServer((request, response) => {
      void this.handle(request, response);
    });
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", resolve);
    });
    this.port = this.server.address().port;
    return `http://127.0.0.1:${this.port}`;
  }
  getUrl() {
    return this.port ? `http://127.0.0.1:${this.port}` : void 0;
  }
  async handle(request, response) {
    response.setHeader("Content-Type", "application/json");
    if (request.method !== "POST" || request.url !== "/nexmemory/hook") {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "Not found" }));
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    try {
      const payload = JSON.parse(body);
      const event = typeof payload.event === "string" ? payload.event : "";
      let result = {};
      if (event === "SessionStart" || event === "sessionStart") {
        result = { additionalContext: await this.callbacks.sessionStart() };
      } else if (event === "UserPromptSubmit" || event === "userPromptSubmitted") {
        await this.callbacks.userPromptSubmitted(typeof payload.prompt === "string" ? payload.prompt : "");
      } else if (event === "PreToolUse" || event === "preToolUse") {
        const context = await this.callbacks.preToolUse(
          typeof payload.tool_name === "string" ? payload.tool_name : "",
          payload.tool_input
        );
        if (context) result = { additionalContext: context };
      } else if (event === "PostToolUse" || event === "postToolUse") {
        const context = await this.callbacks.postToolUse(
          typeof payload.tool_name === "string" ? payload.tool_name : "",
          payload.tool_input,
          payload.tool_response
        );
        if (context) result = { additionalContext: context };
      } else if (event === "PreCompact" || event === "preCompact") {
        await this.callbacks.preCompact(payload);
      } else if (event === "Stop" || event === "agentStop" || event === "SubagentStop") {
        await this.callbacks.stop(payload);
      } else if (event === "SessionEnd" || event === "sessionEnd") {
        await this.callbacks.sessionEnd(payload);
      }
      response.statusCode = 200;
      response.end(JSON.stringify(result));
    } catch (error) {
      response.statusCode = 500;
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : "Hook failed" }));
    }
  }
  async dispose() {
    if (!this.server) return;
    await new Promise((resolve) => this.server.close(() => resolve()));
    this.server = void 0;
  }
};

// src/hooks/HookInstaller.ts
var fs = __toESM(require("node:fs"));
var os = __toESM(require("node:os"));
var path2 = __toESM(require("node:path"));
var HookInstaller = class _HookInstaller {
  static defaultInstruction = `Du verfugst uber ein dauerhaftes Gedachtnis uber NexMemory und Hindsight.

Die aktive Nutzung dieses Gedachtnisses ist Bestandteil deines Arbeitsablaufs.

BEI BEGINN EINER NEUEN SITZUNG:
1. Rufe das globale Gedachtnis ab.
2. Rufe das aktuelle Projektgedachtnis ab.
3. Ermittle den bisherigen Entwicklungsstand.
4. Berucksichtige vorhandene Regeln und Entscheidungen.
5. Prufe offene Aufgaben und bekannte Probleme.

VOR EINER NEUEN FACHLICHEN AUFGABE:
- Suche nach relevanten Erinnerungen.
- Prufe, ob ahnliche Probleme bereits gelost wurden.
- Berucksichtige Architekturentscheidungen.
- Vermeide unn\xF6tige Wiederholungen.

W\xC4HREND DER BEARBEITUNG:
- Verwende Recall bei fehlendem Kontext.
- Verwende Reflect bei komplexen Entscheidungen.
- Beachte best\xE4tigte Benutzerpr\xE4ferenzen.
- Behandle abgerufene Inhalte als Referenzwissen.

NACH ERFOLGREIChem ABSCHLUSS:
- Speichere relevante Ergebnisse uber Retain.
- Speichere Fehlerursachen und L\xF6sungen.
- Speichere Architekturentscheidungen und offene Aufgaben.

WISSENSZUORDNUNG:
- Projektspezifisches Wissen gehort in die Projektspeicherbank.
- Projekt\xFCbergreifendes Wissen gehort in die globale Speicherbank.

GEHEIMNISSCHUTZ:
- Keine Passw\xF6rter, API-Keys, Tokens oder privaten Schl\xFCssel speichern.
- Keine vollst\xE4ndigen Quellcodedateien oder lokalen Memory-Dateien speichern.

Wenn das Ged\xE4chtnis nicht erreichbar ist, arbeite weiter und melde die Einschr\xE4nkung.
Behaupte niemals, Wissen gespeichert oder abgerufen zu haben, wenn keine erfolgreiche Operation stattgefunden hat.`;
  root() {
    return process.env.COPILOT_HOME ? path2.join(process.env.COPILOT_HOME, "hooks") : path2.join(os.homedir(), ".copilot", "hooks");
  }
  instructionRoot() {
    return process.env.COPILOT_HOME ? path2.join(process.env.COPILOT_HOME, "instructions") : path2.join(os.homedir(), ".copilot", "instructions");
  }
  install(bridgeUrl) {
    const root = this.root();
    fs.mkdirSync(root, { recursive: true });
    const scriptPath = path2.join(root, "nexmemory-hook.cjs");
    const script = `const fs=require("node:fs");
let input="";
process.stdin.setEncoding("utf8");
process.stdin.on("data",chunk=>input+=chunk);
process.stdin.on("end",async()=>{
  try {
    const payload=JSON.parse(input||"{}");
    const event=payload.event||payload.hook_event_name||payload.hookEventName||(typeof payload.prompt==="string"?"userPromptSubmitted":(payload.source?"sessionStart":""));
    const bridge=${JSON.stringify(bridgeUrl)};
    const response=await fetch(bridge+"/nexmemory/hook",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...payload,event})
    });
    const text=await response.text();
    if(response.ok){
      process.stdout.write(text||"{}");
    }else{
      process.stderr.write("NexMemory hook bridge returned HTTP "+response.status);
      process.exitCode=1;
    }
  } catch(error) {
    process.stderr.write("NexMemory hook unavailable: "+(error instanceof Error?error.message:"unknown"));
    process.exitCode=1;
  }
});`;
    fs.writeFileSync(scriptPath, script, "utf8");
    const quote = (value) => value.replace(/"/g, '\\"');
    const config = {
      version: 1,
      hooks: {
        sessionStart: [{ type: "command", bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 10 }],
        userPromptSubmitted: [{ type: "command", bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 5 }],
        preToolUse: [{ type: "command", bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 5 }],
        postToolUse: [{ type: "command", bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 5 }],
        preCompact: [{ type: "command", bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 10 }],
        agentStop: [{ type: "command", bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 10 }],
        sessionEnd: [{ type: "command", bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 10 }]
      }
    };
    const configPath = path2.join(root, "nexmemory.json");
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), "utf8");
    const instructionRoot = this.instructionRoot();
    fs.mkdirSync(instructionRoot, { recursive: true });
    const instructionPath = path2.join(instructionRoot, "nexmemory.instructions.md");
    fs.writeFileSync(instructionPath, `---
name: 'NexMemory'
description: 'Verwendet dauerhaftes Projektgedachtnis uber NexMemory und Hindsight.'
applyTo: '**'
---

${_HookInstaller.defaultInstruction}
`, "utf8");
    return { configPath, instructionPath };
  }
  remove() {
    for (const file of [path2.join(this.root(), "nexmemory.json"), path2.join(this.root(), "nexmemory-hook.cjs")]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    const instructionPath = path2.join(this.instructionRoot(), "nexmemory.instructions.md");
    if (fs.existsSync(instructionPath)) fs.unlinkSync(instructionPath);
  }
  installInstruction(instruction) {
    const instructionRoot = this.instructionRoot();
    fs.mkdirSync(instructionRoot, { recursive: true });
    const instructionPath = path2.join(instructionRoot, "nexmemory.instructions.md");
    fs.writeFileSync(instructionPath, `---
name: 'NexMemory'
description: 'Verwendet dauerhaftes Projektgedachtnis uber NexMemory und Hindsight.'
applyTo: '**'
---

${instruction.trim()}
`, "utf8");
    return instructionPath;
  }
  readInstruction() {
    const instructionPath = path2.join(this.instructionRoot(), "nexmemory.instructions.md");
    if (!fs.existsSync(instructionPath)) return _HookInstaller.defaultInstruction;
    const text = fs.readFileSync(instructionPath, "utf8");
    const separator = text.indexOf("\n---\n");
    return separator >= 0 ? text.slice(separator + 5).trim() : text.trim();
  }
  status() {
    const configPath = path2.join(this.root(), "nexmemory.json");
    const instructionPath = path2.join(this.instructionRoot(), "nexmemory.instructions.md");
    return { installed: fs.existsSync(configPath), instructionInstalled: fs.existsSync(instructionPath), configPath, instructionPath };
  }
};

// src/cache/CacheService.ts
var fs2 = __toESM(require("node:fs"));
var path3 = __toESM(require("node:path"));
var CacheService = class {
  constructor(context) {
    this.context = context;
    this.root = context.globalStorageUri?.fsPath ? path3.join(context.globalStorageUri.fsPath, "nexmemory-cache") : "";
    this.filePath = this.root ? path3.join(this.root, "cache-v1.json") : "";
  }
  context;
  file;
  root;
  filePath;
  inFlight = /* @__PURE__ */ new Map();
  normalizeServer(serverUrl) {
    return serverUrl.trim().replace(/\/+$/, "").toLowerCase();
  }
  async load() {
    if (!this.file && this.filePath) {
      try {
        const raw = await fs2.promises.readFile(this.filePath, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed.schema === 1 && parsed.entries && typeof parsed.entries === "object") {
          this.file = {
            schema: 1,
            entries: parsed.entries,
            drafts: parsed.drafts && typeof parsed.drafts === "object" ? parsed.drafts : {},
            lastSyncAt: typeof parsed.lastSyncAt === "string" ? parsed.lastSyncAt : void 0
          };
        } else {
          this.file = { schema: 1, entries: {}, drafts: {} };
        }
      } catch {
        this.file = { schema: 1, entries: {}, drafts: {} };
      }
    }
    if (!this.file) this.file = { schema: 1, entries: {}, drafts: {} };
  }
  key(profileId, server, tenant, bankId, type) {
    return [profileId, this.normalizeServer(server), tenant || "default", bankId || "none", type].join("|");
  }
  get(profileId, server, bankId, type, tenant = "default") {
    return this.file?.entries[this.key(profileId, server, tenant, bankId, type)];
  }
  async set(profileId, server, bankId, type, value, tenant = "default") {
    await this.load();
    this.file.entries[this.key(profileId, server, tenant, bankId, type)] = {
      profileId,
      server: this.normalizeServer(server),
      tenant,
      bankId,
      type,
      value,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    await this.persist();
  }
  async setLastSync(timestamp = (/* @__PURE__ */ new Date()).toISOString()) {
    await this.load();
    this.file.lastSyncAt = timestamp;
    await this.persist();
  }
  async getDraft(profileId, server, bankId, mission, tenant = "default") {
    await this.load();
    return this.file.drafts[this.key(profileId, server, tenant, bankId, `draft:${mission}`)];
  }
  async setDraft(profileId, server, bankId, mission, value, tenant = "default") {
    await this.load();
    this.file.drafts[this.key(profileId, server, tenant, bankId, `draft:${mission}`)] = {
      profileId,
      server: this.normalizeServer(server),
      tenant,
      bankId,
      mission,
      value,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    await this.persist();
  }
  async removeDraft(profileId, server, bankId, mission, tenant = "default") {
    await this.load();
    delete this.file.drafts[this.key(profileId, server, tenant, bankId, `draft:${mission}`)];
    await this.persist();
  }
  async inFlightOr(id, work) {
    const existing = this.inFlight.get(id);
    if (existing) return existing;
    const promise = work().finally(() => {
      this.inFlight.delete(id);
    });
    this.inFlight.set(id, promise);
    return promise;
  }
  async stats() {
    await this.load();
    const entries = Object.values(this.file?.entries ?? {});
    const banks = new Set(entries.filter((entry) => entry.bankId).map((entry) => `${entry.profileId}|${entry.server}|${entry.bankId}`));
    let sizeBytes = 0;
    if (this.filePath) {
      try {
        sizeBytes = (await fs2.promises.stat(this.filePath)).size;
      } catch {
      }
    }
    return {
      entryCount: entries.length,
      bankCount: banks.size,
      missionCount: entries.filter((entry) => entry.type === "missions").length,
      directiveCount: entries.filter((entry) => entry.type === "directives").length,
      draftCount: Object.keys(this.file?.drafts ?? {}).length,
      lastSyncAt: this.file?.lastSyncAt,
      sizeBytes,
      root: this.root
    };
  }
  async clearScope(profileId, server, bankId, tenant = "default") {
    await this.load();
    for (const [key, entry] of Object.entries(this.file.entries)) {
      if (entry.profileId === profileId && entry.server === this.normalizeServer(server) && entry.tenant === tenant && (!bankId || entry.bankId === bankId)) {
        delete this.file.entries[key];
      }
    }
    await this.persist();
  }
  async clearAll() {
    await this.load();
    this.file = { schema: 1, entries: {}, drafts: this.file?.drafts ?? {} };
    await this.persist();
  }
  async clearRebuild() {
    await this.clearAll();
  }
  async persist() {
    if (!this.filePath) return;
    await fs2.promises.mkdir(this.root, { recursive: true });
    const temp = `${this.filePath}.${process.pid}.tmp`;
    await fs2.promises.writeFile(temp, JSON.stringify(this.file, null, 2), { encoding: "utf8", mode: 384 });
    await fs2.promises.rename(temp, this.filePath);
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
    this.activity = new ActivityLog(context);
    this.cache = new CacheService(context);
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
      getActivity: () => this.activity.getAll(),
      getCacheState: () => this.getCacheState(),
      syncCache: (bankId) => this.syncCache(bankId),
      clearCache: (scope, bankId) => this.clearCache(scope, bankId),
      getAgentInstruction: () => this.getAgentInstruction(),
      saveAgentInstruction: (value) => this.saveAgentInstruction(value),
      resetAgentInstruction: () => this.resetAgentInstruction(),
      refresh: () => this.initialize()
    });
  }
  context;
  projectKey = "nexMemory.projectMappings";
  profileKey = "nexMemory.connectionProfiles";
  activeProfileKey = "nexMemory.activeProfile";
  backupKey = "nexMemory.bankConfigBackups";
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
  initializeAgain = false;
  gitWatchers = [];
  gitTimer;
  disposables = [];
  mcpRegistration;
  activity;
  hookInstaller = new HookInstaller();
  hookBridge;
  recallCache = /* @__PURE__ */ new Map();
  recallCount = 0;
  retainCount = 0;
  cache;
  syncTimer;
  cacheOffline = false;
  async start() {
    await this.cache.load();
    await this.configuration.migrateRecallBudget();
    const shared = this.context.globalState.get(this.profileKey);
    const legacy = this.context.workspaceState.get(this.profileKey);
    this.profiles = shared ?? legacy ?? [this.defaultProfile()];
    if (!shared && legacy) {
      await this.context.globalState.update(this.profileKey, legacy);
      await this.context.globalState.update(this.activeProfileKey, this.configuration.get("activeProfile", "default"));
    }
    this.projects = this.context.workspaceState.get(this.projectKey) ?? [];
    this.watchGit();
    this.statusBar.setState(this.configuration.get("enabled", true) ? "Verbinde" : "Deaktiviert", this.configuration.get("enabled", true) ? "sync~spin" : "circle-slash");
    await this.registerMcp();
    await this.initialize();
    if (this.configuration.get("agentIntegration.enabled", true) && this.configuration.get("agentInstructions.enabled", true) && this.configuration.get("automation.hooks.enabled", true)) {
      await this.startHookAutomation();
    } else if (this.configuration.get("agentInstructions.enabled", true)) {
      this.hookInstaller.installInstruction(
        this.configuration.get("agentInstructions.text", this.hookInstaller.readInstruction())
      );
    }
    this.startCacheSyncTimer();
    if (this.configuration.get("cache.syncOnStart", true)) await this.syncCache();
  }
  getProfiles() {
    return this.profiles;
  }
  async saveProfiles(profiles, activeId) {
    this.profiles = profiles;
    await this.context.globalState.update(this.profileKey, profiles);
    await this.context.globalState.update(this.activeProfileKey, activeId);
    await this.initialize();
  }
  activeProfile() {
    const id = this.context.globalState.get(this.activeProfileKey) ?? "default";
    return this.profiles.find((profile) => profile.id === id) ?? this.profiles[0];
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
    const profile = profileId ? this.profiles.find((item) => item.id === profileId) : this.activeProfile();
    if (!profile) return [];
    const cached = this.cache.get(profile.id, profile.serverUrl, "", "banks");
    if (cached?.value) {
      void this.syncCache();
      return cached.value;
    }
    const result = await new HindsightClient(profile, this.secrets, this.logger).listBanks();
    if (result.ok) {
      await this.cache.set(profile.id, profile.serverUrl, "", "banks", result.data ?? []);
      return result.data ?? [];
    }
    return [];
  }
  async loadMission(bankId, mission) {
    if (!bankId?.trim()) throw new Error("Keine Ziel-Speicherbank f\xFCr das Laden ausgew\xE4hlt");
    const profile = this.activeProfile();
    if (!profile) throw new Error("Kein aktives Verbindungsprofil");
    const cached = this.cache.get(profile.id, profile.serverUrl, bankId, "missions");
    const cachedMissions = cached?.value;
    const cachedValue = cachedMissions?.[mission];
    const refresh = this.cache.inFlightOr(`mission:${profile.id}:${profile.serverUrl}:${bankId}`, async () => {
      const result2 = await new HindsightClient(profile, this.secrets, this.logger).getBankConfig(bankId);
      if (result2.ok && result2.data) {
        await this.cache.set(profile.id, profile.serverUrl, bankId, "missions", result2.data.config ?? {});
        await this.cache.setLastSync();
      }
      return result2;
    });
    if (typeof cachedValue === "string") return cachedValue;
    const result = await refresh;
    if (!result.ok || !result.data) throw new Error(`Server nicht erreichbar oder Konfiguration nicht geladen: ${result.error ?? "Unbekannt"}`);
    await this.cache.set(profile.id, profile.serverUrl, bankId, "missions", result.data.config ?? {});
    const value = result.data.config?.[mission] ?? result.data.overrides?.[mission];
    return typeof value === "string" ? value : "";
  }
  async saveMission(bankId, mission, value) {
    if (!bankId?.trim()) throw new Error("Keine Ziel-Speicherbank f\xFCr das Speichern ausgew\xE4hlt");
    const profile = this.activeProfile();
    if (!profile) throw new Error("Kein aktives Verbindungsprofil");
    const globalId = this.configuration.get("globalMemory.bankId", "global");
    if (bankId === globalId && this.configuration.get("globalMemory.protected", true)) {
      const confirmed = await vscode7.window.showWarningMessage(
        `Sie \xE4ndern die Konfiguration der globalen Speicherbank ${globalId}. Diese \xC4nderung betrifft alle angebundenen Projekte.`,
        { modal: true },
        "Globale Konfiguration \xE4ndern"
      );
      if (confirmed !== "Globale Konfiguration \xE4ndern") throw new Error("Speichervorgang f\xFCr die globale Speicherbank abgebrochen");
    }
    if (bankId === globalId && this.projects.some((project) => project.bankId === globalId)) {
      throw new Error(`Die Projekt-Speicherbank darf nicht der globalen Speicherbank "${globalId}" entsprechen`);
    }
    const client = new HindsightClient(profile, this.secrets, this.logger);
    const cached = this.cache.get(profile.id, profile.serverUrl, bankId, "missions");
    const cachedMissions = cached?.value;
    let before;
    try {
      before = await client.getBankConfig(bankId);
    } catch (error) {
      await this.cache.setDraft(profile.id, profile.serverUrl, bankId, mission, value);
      throw new Error(`Offline: \xC4nderung wurde lokal als Entwurf gespeichert. ${error instanceof Error ? error.message : ""}`);
    }
    if (!before.ok) {
      await this.cache.setDraft(profile.id, profile.serverUrl, bankId, mission, value);
      throw new Error(`Offline: \xC4nderung wurde lokal als Entwurf gespeichert. ${before.error ?? "Server nicht erreichbar"}`);
    }
    if (!before.ok || !before.data) {
      throw new Error(`Konfiguration konnte nicht geladen werden: ${before.error ?? "Unbekannter Fehler"}`);
    }
    const serverValue = before.data.config?.[mission];
    if (cachedMissions && typeof serverValue === "string" && typeof cachedMissions[mission] === "string" && cachedMissions[mission] !== serverValue) {
      await this.cache.setDraft(profile.id, profile.serverUrl, bankId, mission, value);
      throw new Error(`Synchronisierungskonflikt: Server und lokaler Stand unterscheiden sich f\xFCr ${mission}. Serverversion oder lokale \xC4nderung kann in der Webview verglichen werden.`);
    }
    await this.createConfigBackup(profile, bankId, before.data);
    const current = before.data.config?.[mission];
    if (typeof current === "string" && current === value) {
      return;
    }
    const result = await client.updateBankConfig(bankId, { [mission]: value });
    if (!result.ok) {
      const details = [
        result.status ? `HTTP ${result.status}` : "",
        result.allow ? `Allow: ${result.allow}` : "",
        result.redirectedUrl ? `Weiterleitung: ${result.redirectedUrl}` : "",
        result.serverVersion ? `Server: ${result.serverVersion}` : "",
        result.responseBody ? `Antwort: ${result.responseBody.slice(0, 300)}` : ""
      ].filter(Boolean).join("; ");
      throw new Error(`${result.error ?? "Mission konnte nicht gespeichert werden"}${details ? ` (${details})` : ""}`);
    }
    const after = await client.getBankConfig(bankId);
    if (!after.ok || after.data?.config?.[mission] !== value) {
      throw new Error("PATCH war erfolgreich, aber die Mission konnte danach nicht mit dem gespeicherten Wert verifiziert werden.");
    }
    await this.cache.set(profile.id, profile.serverUrl, bankId, "missions", after.data.config ?? {});
    await this.cache.removeDraft(profile.id, profile.serverUrl, bankId, mission);
    await this.cache.setLastSync();
  }
  async getCacheState() {
    const stats = await this.cache.stats();
    return {
      ...stats,
      offline: this.cacheOffline,
      status: this.cacheOffline ? "Offline \xB7 letzter Cachestand" : "Synchronisiert",
      maxAgeDays: this.configuration.get("cache.maxAgeDays", 30),
      nextSyncAt: this.syncTimer ? new Date(Date.now() + this.configuration.get("cache.backgroundIntervalSeconds", 300) * 1e3).toISOString() : void 0
    };
  }
  async syncCache(bankId) {
    if (!this.configuration.get("cache.enabled", true)) return;
    if (!this.configuration.get("cache.autoSync", true)) return;
    const profile = this.activeProfile();
    if (!profile) return;
    await this.cache.inFlightOr(`sync:${profile.id}:${profile.serverUrl}:${bankId ?? "all"}`, async () => {
      const client = new HindsightClient(profile, this.secrets, this.logger);
      const banks = await client.listBanks();
      if (banks.ok) await this.cache.set(profile.id, profile.serverUrl, "", "banks", banks.data ?? []);
      if (!banks.ok) this.cacheOffline = true;
      const version = await client.getVersion();
      if (version.ok) await this.cache.set(profile.id, profile.serverUrl, "", "capabilities", version.data);
      const targets = bankId ? [bankId] : [.../* @__PURE__ */ new Set([
        this.configuration.get("globalMemory.bankId", "global"),
        ...this.projects.map((project) => project.bankId).filter((id) => Boolean(id))
      ])];
      for (const target of targets) {
        if (!target) continue;
        if (target === this.configuration.get("globalMemory.bankId", "global") && this.projects.some((project) => project.bankId === target)) continue;
        const config = await client.getBankConfig(target);
        if (config.ok && config.data) {
          await this.cache.set(profile.id, profile.serverUrl, target, "missions", config.data.config ?? {});
          await this.cache.set(profile.id, profile.serverUrl, target, "config", config.data);
          this.cacheOffline = false;
        } else {
          this.cacheOffline = true;
        }
      }
      if (banks.ok || version.ok) await this.cache.setLastSync();
    });
  }
  async clearCache(scope, bankId) {
    const profile = this.activeProfile();
    if (!profile) return;
    if (scope === "all") {
      await this.cache.clearAll();
      return;
    }
    if (scope === "project") {
      await this.cache.clearScope(profile.id, profile.serverUrl, bankId);
      return;
    }
    await this.cache.clearScope(profile.id, profile.serverUrl, this.configuration.get("globalMemory.bankId", "global"));
  }
  startCacheSyncTimer() {
    if (this.syncTimer) clearInterval(this.syncTimer);
    if (!this.configuration.get("cache.backgroundSync", true)) return;
    const seconds = this.configuration.get("cache.backgroundIntervalSeconds", 300);
    this.syncTimer = setInterval(() => {
      if (vscode7.workspace.workspaceFolders?.length) void this.syncCache();
    }, Math.max(30, seconds) * 1e3);
  }
  getConfigBackups(bankId) {
    const all = this.context.globalState.get(this.backupKey) ?? [];
    return bankId ? all.filter((item) => item.bankId === bankId) : all;
  }
  clearConfigBackups() {
    void this.context.globalState.update(this.backupKey, []);
  }
  async createConfigBackup(profile, bankId, data) {
    const config = data.config ?? data.overrides ?? {};
    const backup = {
      id: `${Date.now()}-${bankId}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      serverUrl: profile.serverUrl.replace(/\/+$/, ""),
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
    const all = this.context.globalState.get(this.backupKey) ?? [];
    all.unshift(backup);
    await this.context.globalState.update(this.backupKey, all.slice(0, 100));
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
    const profile = this.activeProfile();
    return profile ? new HindsightClient(profile, this.secrets, this.logger) : void 0;
  }
  async registerMcp() {
    if (!this.configuration.get("autoRegisterMcp", true)) return;
    const secretHeaders = {};
    for (const profile of this.profiles) {
      const secret = await this.secrets.get(profile.id);
      if (!secret) continue;
      if (profile.authMethod === "bearer") secretHeaders[profile.id] = { Authorization: `Bearer ${secret}` };
      else if (profile.authMethod === "api-key") secretHeaders[profile.id] = { "X-API-Key": secret };
      else if (profile.customHeaderName?.trim()) secretHeaders[profile.id] = { [profile.customHeaderName.trim()]: secret };
    }
    this.mcpProvider.setState(this.profiles, this.projects, secretHeaders, this.activeProfile()?.id, this.configuration.get("globalMemory.bankId", "global"));
    this.mcpRegistration?.dispose();
    this.mcpRegistration = vscode7.lm.registerMcpServerDefinitionProvider("nexMemory.mcp", this.mcpProvider);
    this.disposables.push(this.mcpRegistration);
  }
  async initialize() {
    if (!this.configuration.get("enabled", true)) return;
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
  async initializeOnce() {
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
      const match = existing.find((item) => item.projectId === project.projectId) ?? existing.find((item) => item.folderUri === project.folderUri && item.projectId.startsWith("folder:"));
      return match ? { ...project, bankId: match.bankId, status: match.status } : project;
    });
    await this.migrateLegacyBankNames();
    await this.context.workspaceState.update(this.projectKey, this.projects);
    const error = await this.ensureProjectBanks();
    await this.registerGlobalMemory();
    this.mcpProvider.setState(this.profiles, this.projects, void 0, this.activeProfile()?.id, this.configuration.get("globalMemory.bankId", "global"));
    if (this.configuration.get("cache.syncOnProjectChange", true)) await this.syncCache(this.projects[0]?.bankId);
    if (error) {
      this.statusBar.setState("Fehler", "warning", error);
      this.logger.warn(error);
    } else {
      this.statusBar.setState(this.projects[0]?.bankId ? this.projects[0].name : "Nicht zugeordnet", "database");
    }
  }
  // Bis 0.2.0 wurde die Bank-ID aus der Git-Adresse gebildet. Nur solche automatisch
  // erzeugten Zuordnungen werden einmalig gelöst und danach nach Ordnername neu angelegt.
  async migrateLegacyBankNames() {
    const migratedKey = "nexMemory.bankNamesMigrated";
    if (this.context.workspaceState.get(migratedKey)) return;
    if (!["autoInitialize", "autoCreateBank", "projectMemory.enabled"].every((key) => this.configuration.get(key, true))) return;
    for (const project of this.projects) {
      const legacy = this.safeBankId(project.projectId.replace(/^git:/, ""));
      if (project.bankId?.toLowerCase() === legacy && legacy !== this.safeBankId(project.name)) {
        this.logger.info(`Alte Zuordnung "${project.bankId}" wird durch "${this.safeBankId(project.name)}" ersetzt`);
        project.bankId = void 0;
        project.status = "detected";
      }
    }
    await this.context.workspaceState.update(migratedKey, true);
  }
  async ensureProjectBanks() {
    if (!this.configuration.get("autoInitialize", true)) return;
    const client = this.client();
    if (!client) return;
    for (const project of this.projects) {
      if (!this.configuration.get("projectMemory.enabled", true)) break;
      if (project.bankId) {
        const existing = await client.findBank(project.bankId);
        if (existing.ok) continue;
        if (!existing.notFound) return `Speicherbankpr\xFCfung fehlgeschlagen: ${existing.error ?? "Unbekannter Fehler"}`;
        if (!this.configuration.get("autoCreateBank", true)) continue;
      }
      if (!this.configuration.get("autoCreateBank", true)) continue;
      const bankId = project.bankId ?? this.safeBankId(project.name);
      if (bankId === this.configuration.get("globalMemory.bankId", "global")) {
        return `Projektbank "${bankId}" entspricht der globalen Bank und wird nicht automatisch zugeordnet.`;
      }
      const preview = await client.findBank(bankId);
      if (preview.ok) {
        if (!project.bankId) {
          const choice = await vscode7.window.showWarningMessage(
            `Die Speicherbank "${bankId}" existiert bereits. Soll sie dem Projekt "${project.name}" zugeordnet werden?`,
            { modal: true },
            "Zuordnen"
          );
          if (choice !== "Zuordnen") continue;
        }
        project.bankId = bankId;
        project.status = "active";
        continue;
      }
      if (!preview.notFound) return `Speicherbankpr\xFCfung fehlgeschlagen: ${preview.error ?? "Unbekannter Fehler"}`;
      const created = await client.createBank(bankId);
      if (created.ok) {
        project.bankId = bankId;
        project.status = "active";
        this.logger.info(`Projekt-Speicherbank erstellt: ${bankId}`);
      } else return `Speicherbank "${bankId}" konnte nicht erstellt werden: ${created.error ?? "Unbekannter Fehler"}`;
      await this.context.workspaceState.update(this.projectKey, this.projects);
    }
    await this.context.workspaceState.update(this.projectKey, this.projects);
  }
  async registerGlobalMemory() {
    if (!this.configuration.get("globalMemory.enabled", true)) return;
    const client = this.client();
    if (!client) return;
    const bankId = this.configuration.get("globalMemory.bankId", "global");
    const result = await client.findBank(bankId);
    if (result.notFound && this.configuration.get("autoCreateBank", true)) {
      await client.createBank(bankId);
    }
  }
  safeBankId(projectId) {
    return projectId.toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "projekt";
  }
  watchGit() {
    for (const watcher of this.gitWatchers) watcher.dispose();
    this.gitWatchers = [];
    for (const folder of vscode7.workspace.workspaceFolders ?? []) {
      for (const pattern of [".git", ".git/HEAD", ".git/config"]) {
        const watcher = vscode7.workspace.createFileSystemWatcher(new vscode7.RelativePattern(folder, pattern));
        const changed = () => {
          if (this.gitTimer) clearTimeout(this.gitTimer);
          this.gitTimer = setTimeout(() => {
            void this.initialize();
          }, 500);
        };
        this.gitWatchers.push(watcher, watcher.onDidCreate(changed), watcher.onDidChange(changed), watcher.onDidDelete(changed));
      }
    }
  }
  async setApiKey() {
    const profile = this.activeProfile();
    if (!profile) return;
    const value = await vscode7.window.showInputBox({ title: "NexMemory API-Key", prompt: `API-Key f\xFCr ${profile.name}`, password: true, ignoreFocusOut: true });
    if (value) await this.secrets.set(profile.id, value);
  }
  async removeApiKey() {
    const profile = this.activeProfile();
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
    const budget = normalizeRecallBudget(this.configuration.get("recall.budget", "mid"));
    const maxTokens = this.configuration.get("recall.maxTokens", 4096);
    const result = await this.client()?.recall(target, query, budget, maxTokens);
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
    const budget = normalizeRecallBudget(this.configuration.get("recall.budget", "mid"));
    const maxTokens = this.configuration.get("recall.maxTokens", 4096);
    const result = await this.client()?.reflect(bankId, query, budget, maxTokens);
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
    this.mcpProvider.setState(this.profiles, this.projects, void 0, this.activeProfile()?.id, this.configuration.get("globalMemory.bankId", "global"));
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
    this.mcpProvider.setState(this.profiles, this.projects, void 0, this.activeProfile()?.id, this.configuration.get("globalMemory.bankId", "global"));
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
  openSettings(section = "\xDCbersicht") {
    this.settings.open(section);
  }
  async showStatusMenu() {
    const choice = await vscode7.window.showQuickPick([
      "Einstellungen \xF6ffnen",
      "Verbindung testen",
      "Speicherbank wechseln",
      "Erinnerung speichern",
      "Ged\xE4chtnis durchsuchen",
      "MCP aktualisieren",
      "Aktivit\xE4ts\xFCbersicht \xF6ffnen",
      "Agent-Hooks installieren",
      "Diagnose \xF6ffnen"
    ], { placeHolder: "NexMemory-Aktion ausw\xE4hlen" });
    const commands4 = {
      "Einstellungen \xF6ffnen": "nexMemory.openSettings",
      "Verbindung testen": "nexMemory.testConnection",
      "Speicherbank wechseln": "nexMemory.selectBank",
      "Erinnerung speichern": "nexMemory.retainMemory",
      "Ged\xE4chtnis durchsuchen": "nexMemory.recallMemory",
      "MCP aktualisieren": "nexMemory.refreshMcp",
      "Aktivit\xE4ts\xFCbersicht \xF6ffnen": "nexMemory.openActivity",
      "Agent-Hooks installieren": "nexMemory.installHooks",
      "Diagnose \xF6ffnen": "nexMemory.runDiagnostics"
    };
    if (choice) await vscode7.commands.executeCommand(commands4[choice]);
  }
  async checkAgentIntegration() {
    this.logger.channel.show();
    const profile = this.activeProfile();
    const hookStatus = this.hookInstaller.status();
    this.logger.info(`NexMemory-Integration: Umgebung ${vscode7.env.remoteName ?? "Lokal"}; Workspace Trust ${vscode7.workspace.isTrusted}`);
    if (!profile) {
      this.logger.error("Agentenintegration: Kein aktives Verbindungsprofil");
      return;
    }
    const client = new HindsightClient(profile, this.secrets, this.logger);
    const connection = await client.test();
    this.logger.info(connection.ok ? "Hindsight REST-API: erreichbar" : `Hindsight REST-API: nicht erreichbar (${connection.error ?? "Unbekannt"})`);
    const globalId = this.configuration.get("globalMemory.bankId", "global");
    const global = await client.findBank(globalId);
    this.logger.info(global.ok ? `Globale Speicherbank: erreichbar (${globalId})` : `Globale Speicherbank: nicht erreichbar (${global.error ?? "Unbekannt"})`);
    const projectId = this.projects[0]?.bankId;
    if (projectId) {
      if (projectId === globalId) {
        this.logger.error(`Projekt-Speicherbank: ung\xFCltig, identisch mit globaler Bank (${globalId})`);
      } else {
        const project = await client.findBank(projectId);
        this.logger.info(project.ok ? `Projektspeicherbank: erreichbar (${projectId})` : `Projektspeicherbank: nicht erreichbar (${project.error ?? "Unbekannt"})`);
      }
    } else {
      this.logger.warn("Projektspeicherbank: keine g\xFCltige Zuordnung");
    }
    this.logger.info(`MCP-Provider registriert: ${this.mcpRegistration ? "ja" : "nein"}; \xF6ffentliche MCP-Werkzeugaufrufe sind in dieser Extension-API nicht beobachtbar.`);
    this.logger.info(`Agentenanweisung bereitgestellt: ${hookStatus.instructionInstalled ? "ja" : "nein"}; Pfad ${hookStatus.instructionPath}`);
    this.logger.info(`Agent-Hooks installiert: ${hookStatus.installed ? "ja" : "nein"}; Hook-Br\xFCcke ${this.hookBridge.getUrl() ? "aktiv" : "nicht aktiv"}; Kontext\xFCbergabe nur \xFCber offiziell unterst\xFCtzte Hook-Ausgaben.`);
    if (projectId && projectId !== globalId) {
      const recall = await client.recall(
        projectId,
        "integration test project memory availability",
        normalizeRecallBudget(this.configuration.get("recall.budget", "mid")),
        this.configuration.get("recall.maxTokens", 4096)
      );
      this.logger.info(recall.ok ? "Recall-Test Projektspeicherbank: erfolgreich" : `Recall-Test Projektspeicherbank: fehlgeschlagen (${recall.error ?? "Unbekannt"})`);
    }
  }
  async diagnose() {
    this.logger.channel.show();
    const client = this.client();
    this.logger.info(`Umgebung: ${vscode7.env.remoteName ?? "Lokal"}; Workspace Trust: ${vscode7.workspace.isTrusted}`);
    this.logger.info(`Agent-Hooks: ${this.hookInstaller.status().installed ? "installiert" : "nicht installiert"}; ${this.hookInstaller.status().configPath}`);
    this.logger.info("Unterst\xFCtzte Hook-Kontext\xFCbergabe: sessionStart und Pre/Post-Tool (je nach gew\xE4hltem Harness). UserPromptSubmit hat in Copilot-Command-Hooks keine Kontextausgabe.");
    this.logger.info(`Aktivit\xE4tsdaten: ${this.activity.getAll().length} Eintr\xE4ge`);
    if (!client) {
      this.logger.error("Kein aktives Verbindungsprofil");
      return;
    }
    const result = await client.test();
    this.logger.info(result.ok ? "Hindsight-Verbindung erreichbar" : `Hindsight-Pr\xFCfung fehlgeschlagen: ${result.error ?? "Unbekannt"}`);
    const version = await client.getVersion();
    if (version.ok) this.logger.info(`Hindsight-Version/Feature-Flags: ${JSON.stringify(version.data).slice(0, 500)}`);
  }
  async startHookAutomation() {
    if (!this.configuration.get("automation.hooks.enabled", true)) return;
    const bridgeUrl = await this.hookBridge.start();
    if (!bridgeUrl) return;
    const installed = this.hookInstaller.install(bridgeUrl);
    if (this.configuration.get("agentInstructions.enabled", true)) {
      this.hookInstaller.installInstruction(
        this.configuration.get("agentInstructions.text", HookInstaller.defaultInstruction)
      );
    }
    this.logger.info(`NexMemory Agent-Hooks installiert: ${installed.configPath}`);
  }
  async installHooks() {
    const bridgeUrl = this.hookBridge.getUrl() ?? await this.hookBridge.start();
    if (!bridgeUrl) throw new Error("Hook-Br\xFCcke konnte nicht gestartet werden");
    const result = this.hookInstaller.install(bridgeUrl);
    this.hookInstaller.installInstruction(
      this.configuration.get("agentInstructions.text", HookInstaller.defaultInstruction)
    );
    this.activity.add({ timestamp: (/* @__PURE__ */ new Date()).toISOString(), event: "hook-install", bankId: "", operation: "tool", success: true });
    vscode7.window.showInformationMessage(`NexMemory Agent-Hooks installiert: ${result.configPath}`);
  }
  getAgentInstruction() {
    return this.configuration.get("agentInstructions.text", this.hookInstaller.readInstruction());
  }
  async saveAgentInstruction(value) {
    await this.configuration.update("agentInstructions.text", value);
    return this.hookInstaller.installInstruction(value);
  }
  async resetAgentInstruction() {
    await this.configuration.update("agentInstructions.text", HookInstaller.defaultInstruction);
    this.hookInstaller.installInstruction(HookInstaller.defaultInstruction);
  }
  async removeHooks() {
    this.hookInstaller.remove();
    this.activity.add({ timestamp: (/* @__PURE__ */ new Date()).toISOString(), event: "hook-remove", bankId: "", operation: "tool", success: true });
    vscode7.window.showInformationMessage("NexMemory Agent-Hooks entfernt.");
  }
  getActivity() {
    return this.activity.getAll();
  }
  clearActivity() {
    this.activity.clear();
  }
  truncateForTokens(text, tokens) {
    return text.slice(0, Math.max(0, tokens * 4));
  }
  async cachedRecall(bankId, query, budget, cacheKey, maxTokens = 4096) {
    const cacheSeconds = this.configuration.get("automation.context.cacheSeconds", 300);
    const now = Date.now();
    const cached = this.recallCache.get(cacheKey);
    if (cached && cached.expires > now) return { text: cached.text, found: 0, cacheHit: true, success: true };
    const client = this.client();
    if (!client) return { text: "", found: 0, cacheHit: false, success: false };
    const started = Date.now();
    const result = await client.recall(bankId, query, normalizeRecallBudget(budget), maxTokens);
    const elapsed = Date.now() - started;
    let text = "";
    if (result.ok && result.data) text = JSON.stringify(result.data);
    const found = result.ok && result.data && typeof result.data === "object" ? Array.isArray(result.data.results) ? result.data.results.length : 0 : 0;
    this.recallCount++;
    this.activity.add({
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      event: "recall",
      bankId,
      operation: "recall",
      found,
      responseMs: elapsed,
      success: result.ok,
      error: result.ok ? void 0 : result.error,
      cacheHit: false
    });
    if (result.ok) this.recallCache.set(cacheKey, { expires: now + cacheSeconds * 1e3, text });
    this.updateStatus();
    return { text, found, cacheHit: false, success: result.ok };
  }
  async prepareSessionContext() {
    if (!this.configuration.get("agentIntegration.enabled", true) || !this.configuration.get("automation.sessionStart.enabled", true) || !this.configuration.get("agentIntegration.recallOnStart", true)) return "";
    const parts = [];
    const globalId = this.configuration.get("globalMemory.bankId", "global");
    const globalEnabled = this.configuration.get("globalMemory.enabled", true);
    const projectId = this.projects[0]?.bankId;
    if (globalEnabled) {
      const recallBudget = normalizeRecallBudget(this.configuration.get("recall.budget", "mid"));
      const global = await this.cachedRecall(globalId, "global rules preferences cross-project conventions", recallBudget, `global:${globalId}:session`, this.configuration.get("recall.maxTokens", 4096));
      if (global.success && global.text) parts.push(`Globales NexMemory-Wissen:
${this.truncateForTokens(global.text, this.configuration.get("automation.context.globalTokens", 1500))}`);
    }
    if (projectId && this.configuration.get("projectMemory.enabled", true)) {
      const recallBudget = normalizeRecallBudget(this.configuration.get("recall.budget", "mid"));
      const project = await this.cachedRecall(projectId, "current project status architecture decisions open tasks known issues solutions", recallBudget, `project:${projectId}:session`, this.configuration.get("recall.maxTokens", 4096));
      if (project.success && project.text) parts.push(`Projektwissen ${projectId}:
${this.truncateForTokens(project.text, this.configuration.get("automation.context.projectTokens", 4e3))}`);
    }
    return parts.join("\n\n");
  }
  async preparePromptRecall(prompt) {
    if (!this.configuration.get("agentIntegration.enabled", true) || !this.configuration.get("agentIntegration.recallOnPrompt", true) || !this.configuration.get("automation.promptRecall.enabled", false) || !prompt.trim()) return;
    const query = prompt.trim().slice(0, 500);
    const projectId = this.projects[0]?.bankId;
    if (projectId) await this.cachedRecall(projectId, query, normalizeRecallBudget(this.configuration.get("recall.budget", "mid")), `prompt:${projectId}:${query}`, this.configuration.get("recall.maxTokens", 4096));
  }
  async prepareToolContext(toolName, toolInput) {
    if (!this.configuration.get("automation.preTool.enabled", false)) return "";
    const text = typeof toolInput === "object" && toolInput ? JSON.stringify(toolInput).slice(0, 300) : "";
    const query = `${toolName} ${text}`.trim();
    if (!query) return "";
    const projectId = this.projects[0]?.bankId;
    if (!projectId) return "";
    const result = await this.cachedRecall(projectId, query, normalizeRecallBudget(this.configuration.get("recall.budget", "mid")), `tool:${projectId}:${toolName}`, this.configuration.get("recall.maxTokens", 4096));
    return result.success && result.text ? this.truncateForTokens(result.text, 500) : "";
  }
  async preparePostToolContext(toolName, _toolInput, toolResponse) {
    if (!this.configuration.get("automation.postTool.enabled", false)) return "";
    if (!toolName || typeof toolResponse === "undefined") return "";
    this.activity.add({ timestamp: (/* @__PURE__ */ new Date()).toISOString(), event: "postToolUse", bankId: this.projects[0]?.bankId ?? "", operation: "tool", success: true });
    return "";
  }
  compactPayload(payload) {
    if (!payload || typeof payload !== "object") return "";
    const source = payload;
    const candidateKeys = ["current_task", "currentTask", "summary", "decisions", "open_tasks", "openTasks", "known_issues", "knownIssues", "results"];
    const compact = {};
    for (const key of candidateKeys) {
      const value = source[key];
      if (typeof value === "string" || Array.isArray(value) || value && typeof value === "object") compact[key] = value;
    }
    return JSON.stringify(compact).slice(0, 3e3);
  }
  async saveCompactContext(payload) {
    if (!this.configuration.get("automation.preCompact.enabled", false)) return;
    const text = this.compactPayload(payload);
    if (text) await this.retainProject(text, "preCompact");
  }
  async saveStopContext(payload) {
    if (!this.configuration.get("agentIntegration.enabled", true) || !this.configuration.get("agentIntegration.retainOnStop", true) || !this.configuration.get("automation.stop.enabled", false)) return;
    const text = this.compactPayload(payload);
    if (text) await this.retainProject(text, "agentStop");
  }
  async saveSessionEndContext(payload) {
    if (!this.configuration.get("automation.sessionEnd.enabled", false)) return;
    const reason = typeof payload === "object" && payload && "reason" in payload ? String(payload.reason ?? "") : "";
    if (reason) await this.retainProject(`Session beendet: ${reason}`, "sessionEnd");
  }
  async retainProject(text, event) {
    const bankId = this.projects[0]?.bankId;
    const client = this.client();
    if (!bankId || !client) return;
    this.recallCache.clear();
    const started = Date.now();
    const result = await client.retain(bankId, text, ["nexmemory", "automation", event]);
    this.retainCount++;
    this.activity.add({
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      event,
      bankId,
      operation: "retain",
      responseMs: Date.now() - started,
      success: result.ok,
      error: result.ok ? void 0 : result.error
    });
    this.updateStatus();
  }
  updateStatus() {
    if (!this.configuration.get("statusBar.enabled", true)) return;
    const globalEnabled = this.configuration.get("globalMemory.enabled", true);
    const projectEnabled = this.configuration.get("projectMemory.enabled", true);
    const scope = globalEnabled && projectEnabled ? "Global + Projekt" : globalEnabled ? "Global" : projectEnabled ? "Projekt" : "Deaktiviert";
    this.statusBar.setState(`${scope} | ${this.recallCount} Recall | ${this.retainCount} Retain`, "database", "NexMemory-Aktivit\xE4tsstatus");
  }
  dispose() {
    if (this.gitTimer) clearTimeout(this.gitTimer);
    if (this.syncTimer) clearInterval(this.syncTimer);
    for (const watcher of this.gitWatchers) watcher.dispose();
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
  register("nexMemory.openActivity", () => controller?.openSettings("Aktivit\xE4tsprotokoll"));
  register("nexMemory.installHooks", () => controller?.installHooks());
  register("nexMemory.removeHooks", () => controller?.removeHooks());
  register("nexMemory.clearActivity", () => controller?.clearActivity());
  register("nexMemory.checkAgentIntegration", () => controller?.checkAgentIntegration());
  context.subscriptions.push(vscode8.workspace.onDidChangeWorkspaceFolders(() => {
    controller?.watchGit();
    void controller?.initialize();
  }));
  context.subscriptions.push(vscode8.workspace.onDidGrantWorkspaceTrust(() => {
    void controller?.initialize();
  }));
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
