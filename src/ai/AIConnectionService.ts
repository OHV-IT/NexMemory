import * as vscode from 'vscode';

export type AIProvider =
  | 'openai'
  | 'omlx'
  | 'ollama'
  | 'vllm'
  | 'gomodel'
  | 'bifrost'
  | 'vscode'
  | 'static';

export type AIRole = 'project' | 'incremental' | 'classification' | 'summary';

export interface AIProfile {
  id: string;
  name: string;
  provider: AIProvider;
  serverUrl: string;
  auth: 'none' | 'bearer' | 'api-key';
  model: string;
  roleModels: Partial<Record<AIRole, string>>;
  contextWindow: number;
  maxOutputTokens: number;
  temperature: number;
  parallelRequests: number;
  timeout: number;
  enabled: boolean;
}

export interface AIModel {
  id: string;
  name: string;
}

const profileKey = 'nexMemory.aiProfiles';
const activeProfileKey = 'nexMemory.aiActiveProfile';
const secretPrefix = 'nexMemory.aiApiKey.';

export class AIConnectionService {
  constructor(private readonly context: vscode.ExtensionContext) {}

  getProfiles(): AIProfile[] {
    return this.context.globalState.get<AIProfile[]>(profileKey) ?? [];
  }

  async saveProfiles(profiles: AIProfile[], activeId: string): Promise<void> {
    await this.context.globalState.update(profileKey, profiles);
    await this.context.globalState.update(activeProfileKey, activeId);
  }

  getActiveProfile(): AIProfile | undefined {
    const id = this.context.globalState.get<string>(activeProfileKey);
    const profiles = this.getProfiles();
    return profiles.find(profile => profile.id === id && profile.enabled) ?? profiles.find(profile => profile.enabled);
  }

  getProfile(profileId: string): AIProfile | undefined {
    return this.getProfiles().find(profile => profile.id === profileId);
  }

  async setApiKey(profileId: string, value: string): Promise<void> {
    await this.context.secrets.store(secretPrefix + profileId, value);
  }

  async removeApiKey(profileId: string): Promise<void> {
    await this.context.secrets.delete(secretPrefix + profileId);
  }

  async getApiKey(profileId: string): Promise<string | undefined> {
    return this.context.secrets.get(secretPrefix + profileId);
  }

  async listModels(profile: AIProfile): Promise<AIModel[]> {
    if (profile.provider === 'vscode') {
      const models = await vscode.lm.selectChatModels();
      return models.map(model => ({ id: model.id, name: model.name }));
    }
    if (profile.provider === 'static') return [{ id: 'static', name: 'Statische Analyse' }];
    if (profile.provider === 'ollama') {
      const response = await this.request(profile, '/api/tags', 'GET');
      const data = response.data as { models?: unknown[] } | undefined;
      if (!Array.isArray(data?.models)) throw new Error('Die Ollama-Modellliste enthält keine gültigen Einträge.');
      const models = data.models
        .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
        .map(entry => {
          const id = typeof entry.name === 'string' ? entry.name : typeof entry.model === 'string' ? entry.model : '';
          return id ? { id, name: id } : undefined;
        })
        .filter((entry): entry is AIModel => !!entry);
      if (!models.length) throw new Error('Ollama meldet keine verfügbaren Modelle.');
      return models;
    }
    const response = await this.request(profile, '/v1/models', 'GET');
    const data = response.data as { data?: unknown[] } | unknown[] | undefined;
    const entries = Array.isArray(data) ? data : data?.data;
    if (!Array.isArray(entries)) throw new Error('Die Modellliste enthält keine gültigen Einträge.');
    const models = entries
      .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
      .map(entry => {
        const id = typeof entry.id === 'string' ? entry.id : '';
        const name = typeof entry.name === 'string' ? entry.name : id;
        return id ? { id, name } : undefined;
      })
      .filter((entry): entry is AIModel => !!entry);
    if (!models.length) throw new Error('Der Server meldet keine verfügbaren Modelle.');
    return models;
  }

  async testConnection(profile: AIProfile): Promise<{ ok: boolean; models: AIModel[]; error?: string }> {
    try {
      const models = await this.listModels(profile);
      return { ok: true, models };
    } catch (error) {
      return { ok: false, models: [], error: error instanceof Error ? error.message : 'Verbindung fehlgeschlagen.' };
    }
  }

  async testModel(profile: AIProfile, role: AIRole = 'project'): Promise<{ ok: boolean; text?: string; error?: string }> {
    const model = this.modelFor(profile, role);
    if (!model) return { ok: false, error: 'Für diese Rolle ist kein Modell konfiguriert.' };
    try {
      const text = await this.complete(profile, role, 'Antworte mit genau einem kurzen Satz: NexMemory-KI-Verbindung erfolgreich.');
      return { ok: !!text.trim(), text };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Modelltest fehlgeschlagen.' };
    }
  }

  modelFor(profile: AIProfile, role: AIRole): string {
    return profile.roleModels[role]?.trim() || profile.model?.trim();
  }

  async complete(profile: AIProfile, role: AIRole, prompt: string): Promise<string> {
    if (!profile.enabled) throw new Error('Das ausgewählte KI-Profil ist deaktiviert.');
    if (profile.provider === 'static') {
      return this.staticAnalysis(prompt);
    }
    const model = this.modelFor(profile, role);
    if (!model) throw new Error('Für die Projektanalyse ist kein Modell konfiguriert.');
    if (profile.provider === 'vscode') {
      const [selected] = await vscode.lm.selectChatModels({ id: model });
      if (!selected) throw new Error('Das konfigurierte VS-Code-Language-Modell ist nicht verfügbar.');
      const response = await selected.sendRequest([
        vscode.LanguageModelChatMessage.User(
          'Describe only the supplied aggregate data. Do not invent details or request source code.\n' + prompt
        )
      ]);
      let text = '';
      for await (const part of response.text) {
        text += part;
        if (text.length > profile.maxOutputTokens * 4) throw new Error('Die Modellantwort ist zu lang.');
      }
      return text.trim();
    }
    if (profile.provider === 'ollama') {
      const response = await this.request(profile, '/api/chat', 'POST', {
        model,
        messages: [
          { role: 'system', content: 'Analyze aggregate project metadata only. Never request or process source code or secrets.' },
          { role: 'user', content: prompt }
        ],
        stream: false,
        options: { temperature: profile.temperature, num_predict: profile.maxOutputTokens }
      });
      const data = response.data as { message?: { content?: string }; response?: string };
      const text = data.message?.content ?? data.response ?? '';
      if (!text.trim()) throw new Error('Das Ollama-Modell lieferte keine Antwort.');
      return text.trim();
    }

    const response = await this.request(profile, '/v1/chat/completions', 'POST', {
      model,
      messages: [
        {
          role: 'system',
          content: 'You analyze aggregate project metadata only. Never request or process raw secrets, API keys, environment values or source code. Return concise factual findings.'
        },
        { role: 'user', content: prompt }
      ],
      temperature: profile.temperature,
      max_tokens: profile.maxOutputTokens
    });
    const data = response.data as {
      choices?: Array<{ message?: { content?: string }; text?: string }>;
    };
    const text = data?.choices?.[0]?.message?.content ?? data?.choices?.[0]?.text ?? '';
    if (!text.trim()) throw new Error('Das Analysemodell lieferte keine Antwort.');
    return text.trim();
  }

  private staticAnalysis(prompt: string): string {
    const lines = prompt.split(/\r?\n/).filter(line => line.trim());
    const fileTypes = lines.filter(line => /^File type:/i.test(line)).length;
    const git = lines.find(line => /^Git commits:/i.test(line));
    return [
      'Statische Projektanalyse:',
      fileTypes ? `${fileTypes} relevante Dateiarten ausgewertet.` : 'Aggregierte Dateiinformationen ausgewertet.',
      git ?? 'Keine Git-Historie ausgewertet.'
    ].join('\n');
  }

  private baseUrl(serverUrl: string): string {
    return serverUrl.trim().replace(/\/+$/, '').replace(/\/v1$/, '');
  }

  private async request(
    profile: AIProfile,
    path: string,
    method: 'GET' | 'POST',
    body?: unknown
  ): Promise<{ status: number; data: unknown }> {
    if (!/^https?:\/\//i.test(profile.serverUrl)) throw new Error('Die KI-Serveradresse ist ungültig.');
    const url = this.baseUrl(profile.serverUrl) + path;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    const apiKey = await this.getApiKey(profile.id);
    if (profile.auth === 'bearer' && apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (profile.auth === 'api-key' && apiKey) headers['X-API-Key'] = apiKey;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1000, profile.timeout));
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
      const text = await response.text();
      let data: unknown = {};
      if (text) {
        try { data = JSON.parse(text); } catch { throw new Error(`Der Server lieferte keine JSON-Antwort (${response.status}).`); }
      }
      if (!response.ok) {
        const message = data && typeof data === 'object' && 'error' in data
          ? JSON.stringify((data as { error: unknown }).error)
          : `HTTP ${response.status}`;
        throw new Error(message);
      }
      return { status: response.status, data };
    } catch (error) {
      if (controller.signal.aborted) throw new Error(`KI-Anfrage nach ${profile.timeout} ms abgebrochen.`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
