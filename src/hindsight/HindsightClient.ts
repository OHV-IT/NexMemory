import * as vscode from 'vscode';
import { BankInfo, ConnectionProfile } from '../types';
import { Logger } from '../diagnostics/Logger';
import { SecretManager } from '../configuration/SecretManager';
import { normalizeMaxTokens, normalizeRecallBudget, RecallBudget } from './RecallBudget';
import { randomUUID } from 'node:crypto';

export interface RequestResult<T> {
  ok: boolean;
  status?: number;
  data?: T;
  error?: string;
  notFound?: boolean;
  method?: string;
  url?: string;
  allow?: string;
  responseBody?: string;
  serverVersion?: string;
  redirectedUrl?: string;
  operationId?: string;
}

export class HindsightClient {
  constructor(
    private readonly profile: ConnectionProfile,
    private readonly secrets: SecretManager,
    private readonly logger: Logger,
    private readonly apiKeyOverride?: string
  ) {}

  getProfile(): ConnectionProfile {
    return this.profile;
  }

  private async headers(): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      ...(this.profile.headers ?? {})
    };
    const secret = this.apiKeyOverride ?? await this.secrets.get(this.profile.id);
    if (secret) {
      if (this.profile.authMethod === 'bearer') headers['Authorization'] = `Bearer ${secret}`;
      else if (this.profile.authMethod === 'api-key') headers['X-API-Key'] = secret;
      else if (this.profile.customHeaderName?.trim()) headers[this.profile.customHeaderName.trim()] = secret;
    }
    return headers;
  }

  private basePath(path: string): string {
    if (!/^https?:\/\//i.test(this.profile.serverUrl)) {
      return '';
    }
    if (this.profile.apiBasePath === '') {
      return `${this.profile.serverUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
    }
    const base = this.profile.apiBasePath.replace(/\/+$/, '') || '/v1/default';
    return `${this.profile.serverUrl.replace(/\/+$/, '')}${base}${path.startsWith('/') ? path : `/${path}`}`;
  }

  private rootUrl(path: string): string {
    if (!/^https?:\/\//i.test(this.profile.serverUrl)) return '';
    return `${this.profile.serverUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
  }

  async requestRoot<T>(path: string, init: RequestInit = {}, timeoutMs?: number): Promise<RequestResult<T>> {
    const profile = { ...this.profile, apiBasePath: '' };
    const temporary = new HindsightClient(profile, this.secrets, this.logger, this.apiKeyOverride);
    return temporary.request<T>(path, init, timeoutMs);
  }

  async request<T>(path: string, init: RequestInit = {}, timeoutMs?: number, allowRetry = true): Promise<RequestResult<T>> {
    if (!/^https?:\/\//i.test(this.profile.serverUrl)) {
      return { ok: false, error: 'Keine gültige Server-Adresse konfiguriert' };
    }
    const url = this.basePath(path);
    const method = (init.method ?? 'GET').toUpperCase();
    this.logger.debug(`Hindsight-Anfrage vorab: ${method} ${url.replace(/\/\/[^/@]+@/g, '//[geschützt]@')}`);
    let requestStructure = '';
    if (init.body && typeof init.body === 'string') {
      try {
        const parsed = JSON.parse(init.body) as unknown;
        if (parsed && typeof parsed === 'object') {
          const keys = Object.keys(parsed);
          requestStructure = `; Request-Typ: JSON; Top-Level-Schlüssel: ${keys.join(', ')}`;
          if ('updates' in parsed && parsed.updates && typeof parsed.updates === 'object') {
            requestStructure += `; update-Schlüssel: ${Object.keys(parsed.updates).join(', ')}`;
          }
        }
      } catch {
        requestStructure = '; Request-Typ: nicht-JSON';
      }
    }
    this.logger.trace(`Hindsight-Request-Details: ${method} ${url}${requestStructure}`);
    let remaining = allowRetry ? Math.max(0, this.profile.maxRetries) : 0;
    while (true) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs ?? 30000);
      try {
        const response = await fetch(url, { ...init, headers: await this.headers(), signal: controller.signal });
        clearTimeout(timer);
        const text = await response.text();
        const allow = response.headers.get('allow') ?? undefined;
        const serverVersion = response.headers.get('x-hindsight-version')
          ?? response.headers.get('x-api-version')
          ?? undefined;
        const redirectedUrl = response.url && response.url !== url ? response.url : undefined;
        if (!response.ok) {
          this.logger.warn(`Hindsight-Antwort: ${method} ${url}; Status ${response.status}; Allow ${allow ?? '—'}; Weiterleitung ${redirectedUrl ?? '—'}; Server ${serverVersion ?? '—'}; Body ${text.slice(0, 500).replace(/\s+/g, ' ')}`);
        }
        let data: T | undefined;
        if (text) {
          try { data = JSON.parse(text) as T; } catch { data = undefined; }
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
          await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** (this.profile.maxRetries - remaining), 8000)));
          continue;
        }
        return {
          ok: false,
          status: response.status,
          error,
          method,
          url,
          allow: response.headers.get('allow') ?? undefined,
          responseBody: text.slice(0, 500),
          serverVersion: response.headers.get('x-hindsight-version') ?? response.headers.get('x-api-version') ?? undefined,
          redirectedUrl: response.url && response.url !== url ? response.url : undefined
        };
      } catch (error) {
        clearTimeout(timer);
        if (error instanceof Error && error.name === 'AbortError') return { ok: false, error: 'Timeout' };
        this.logger.error('Netzwerkfehler bei der Hindsight-Verbindung');
        if (remaining > 0) {
          remaining--;
          await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** (this.profile.maxRetries - remaining), 8000)));
          continue;
        }
        return { ok: false, error: 'Netzwerk nicht erreichbar' };
      }
    }
  }

  private httpError(status: number): string {
    const map: Record<number, string> = {
      400: 'Ungültige Anfrage',
      401: 'Authentifizierung fehlgeschlagen',
      403: 'Fehlende Berechtigung',
      404: 'Ressource nicht gefunden',
      409: 'Konflikt',
      429: 'Anfragelimit',
      500: 'Serverfehler'
    };
    return map[status] ?? `HTTP-Fehler ${status}`;
  }

  test(): Promise<RequestResult<unknown>> {
    return this.request<unknown>('/banks?limit=100&offset=0', {}, 10000).then(result => {
      if (!result.ok) return result;
      const data = result.data as { banks?: unknown[] } | unknown[] | undefined;
      const page = Array.isArray(data) ? data : data && typeof data === 'object' && 'banks' in data ? data.banks : undefined;
      if (!Array.isArray(page) || !page.every(item => item && typeof item === 'object' && 'bank_id' in item && typeof (item as { bank_id?: unknown }).bank_id === 'string')) {
        return { ok: false, status: result.status, error: 'Ungültige Speicherbankliste vom Server', method: result.method, url: result.url };
      }
      return result;
    });
  }

  getVersion(): Promise<RequestResult<unknown>> {
    return this.requestRoot<unknown>('/version');
  }

  getOpenApi(): Promise<RequestResult<unknown>> {
    return this.requestRoot('/openapi.json');
  }

  getOperationStatus(bankId: string, operationId: string, timeoutMs = 15000): Promise<RequestResult<unknown>> {
    if (!bankId?.trim() || !operationId?.trim()) {
      return Promise.resolve({ ok: false, error: 'Bank oder Operation-ID fehlt' });
    }
    return this.request<unknown>(
      `/banks/${encodeURIComponent(bankId)}/operations/${encodeURIComponent(operationId)}`
      ,
      {},
      timeoutMs
    );
  }

  async listBanks(): Promise<RequestResult<BankInfo[]>> {
    const banks: BankInfo[] = [];
    const limit = 100;
    for (let offset = 0; offset < 100000; offset += limit) {
      const result = await this.request<unknown>(`/banks?limit=${limit}&offset=${offset}`, {}, 30000);
      if (!result.ok) return { ok: false, status: result.status, error: result.error };
      const data = result.data;
      const page = Array.isArray(data) ? data : (data && typeof data === 'object' && 'banks' in data ? data.banks : undefined);
      if (!Array.isArray(page) || !page.every(item => item && typeof item.bank_id === 'string')) {
        return { ok: false, error: 'Ungültige Speicherbankliste vom Server. Server-URL und Port prüfen (Hindsight-API standardmäßig 8888, nicht die Weboberfläche).' };
      }
      banks.push(...page);
      const total = data && !Array.isArray(data) && typeof data === 'object' && 'total' in data ? data.total : undefined;
      if (typeof total === 'number' ? banks.length >= total : page.length < limit) {
        return { ok: true, status: result.status, data: banks };
      }
      if (page.length !== limit) return { ok: false, error: 'Unvollständige Speicherbankliste vom Server' };
    }
    return { ok: false, error: 'Speicherbankliste überschreitet das Seitenlimit' };
  }

  async findBank(bankId: string): Promise<RequestResult<BankInfo>> {
    const result = await this.listBanks();
    if (!result.ok) return { ok: false, status: result.status, error: result.error };
    const bank = result.data?.find(item => item.bank_id === bankId);
    return bank ? { ok: true, status: 200, data: bank } : { ok: false, status: 404, notFound: true, error: 'Speicherbank nicht gefunden' };
  }

  getBank(bankId: string): Promise<RequestResult<BankInfo>> {
    return this.request<BankInfo>(`/banks/${encodeURIComponent(bankId)}`);
  }

  getBankConfig(bankId: string): Promise<RequestResult<{ config?: Record<string, unknown>; overrides?: Record<string, unknown> }>> {
    return this.request<{ config?: Record<string, unknown>; overrides?: Record<string, unknown> }>(`/banks/${encodeURIComponent(bankId)}/config`, {}, 30000);
  }

  updateBankConfig(bankId: string, updates: Record<string, unknown>): Promise<RequestResult<unknown>> {
    return this.request<unknown>(`/banks/${encodeURIComponent(bankId)}/config`, {
      method: 'PATCH',
      body: JSON.stringify({ updates })
    }, 30000);
  }

  createBank(bankId: string): Promise<RequestResult<BankInfo>> {
    return this.request<BankInfo>(`/banks/${encodeURIComponent(bankId)}`, {
      method: 'PUT',
      body: JSON.stringify({})
    });
  }

  updateBank(bankId: string, config: Record<string, unknown>): Promise<RequestResult<BankInfo>> {
    return this.request<BankInfo>(`/banks/${encodeURIComponent(bankId)}`, {
      method: 'PUT',
      body: JSON.stringify(config)
    });
  }

  async retain(
    bankId: string,
    text: string,
    tags?: string[],
    options?: { async?: boolean; operationId?: string; timeoutMs?: number }
  ): Promise<RequestResult<unknown>> {
    if (!bankId?.trim()) return { ok: false, error: 'Keine Speicherbank-ID für Retain angegeben' };
    if (!text?.trim()) return { ok: false, error: 'Retain-Inhalt darf nicht leer sein' };
    const normalizedTags = tags?.map(tag => tag.trim()).filter(Boolean);
    const operationId = options?.operationId ?? randomUUID();
    const asyncRetain = options?.async ?? true;
    const result = await this.request<unknown>(`/banks/${encodeURIComponent(bankId)}/memories`, {
      method: 'POST',
      body: JSON.stringify({
        items: [{ content: text.trim(), ...(normalizedTags?.length ? { tags: normalizedTags } : {}) }],
        async: asyncRetain,
        ...(asyncRetain ? { operation_id: operationId } : {})
      })
    }, options?.timeoutMs ?? 180000, false);
    if (asyncRetain) {
      const data = result.data as { operation_id?: string; operation_ids?: string[] } | undefined;
      return { ...result, operationId: data?.operation_id ?? data?.operation_ids?.[0] ?? operationId };
    }
    return result;
  }

  async recall(bankId: string, query: string, budget: RecallBudget = 'mid', maxTokens?: number, timeoutMs = 60000): Promise<RequestResult<unknown>> {
    if (!bankId?.trim()) return { ok: false, error: 'Keine Speicherbank-ID für Recall angegeben' };
    if (!query?.trim()) return { ok: false, error: 'Recall-Query darf nicht leer sein' };
    const normalizedBudget = normalizeRecallBudget(budget);
    const normalizedMaxTokens = normalizeMaxTokens(maxTokens);
    return this.request<unknown>(`/banks/${encodeURIComponent(bankId)}/memories/recall`, {
      method: 'POST',
      body: JSON.stringify({ query: query.trim(), budget: normalizedBudget, max_tokens: normalizedMaxTokens })
    }, timeoutMs);
  }

  async reflect(bankId: string, query: string, budget: RecallBudget = 'mid', maxTokens?: number, timeoutMs = 300000): Promise<RequestResult<unknown>> {
    if (!bankId?.trim()) return { ok: false, error: 'Keine Speicherbank-ID für Reflect angegeben' };
    if (!query?.trim()) return { ok: false, error: 'Reflect-Query darf nicht leer sein' };
    return this.request<unknown>(`/banks/${encodeURIComponent(bankId)}/reflect`, {
      method: 'POST',
      body: JSON.stringify({
        query: query.trim(),
        budget: normalizeRecallBudget(budget),
        max_tokens: normalizeMaxTokens(maxTokens)
      })
    }, timeoutMs);
  }
}
