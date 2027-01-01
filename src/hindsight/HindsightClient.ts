import * as vscode from 'vscode';
import { BankInfo, ConnectionProfile } from '../types';
import { Logger } from '../diagnostics/Logger';
import { SecretManager } from '../configuration/SecretManager';

export interface RequestResult<T> {
  ok: boolean;
  status?: number;
  data?: T;
  error?: string;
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
    const base = this.profile.apiBasePath.replace(/\/+$/, '') || '/v1/default';
    return `${this.profile.serverUrl.replace(/\/+$/, '')}${base}${path.startsWith('/') ? path : `/${path}`}`;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<RequestResult<T>> {
    if (!/^https?:\/\//i.test(this.profile.serverUrl)) {
      return { ok: false, error: 'Keine gültige Server-Adresse konfiguriert' };
    }
    const url = this.basePath(path);
    let remaining = Math.max(0, this.profile.maxRetries);
    while (true) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.profile.timeout);
      try {
        const response = await fetch(url, { ...init, headers: await this.headers(), signal: controller.signal });
        clearTimeout(timer);
        const text = await response.text();
        let data: T | undefined;
        if (text) {
          try { data = JSON.parse(text) as T; } catch { data = undefined; }
        }
        if (response.ok) return { ok: true, status: response.status, data };
        const error = this.httpError(response.status);
        this.logger.warn(`${error} bei ${new URL(url).pathname}`);
        if (response.status >= 500 && remaining > 0) {
          remaining--;
          await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** (this.profile.maxRetries - remaining), 8000)));
          continue;
        }
        return { ok: false, status: response.status, error };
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
    return this.request('/banks');
  }

  async listBanks(): Promise<RequestResult<BankInfo[]>> {
    const result = await this.request<unknown>('/banks');
    if (!result.ok) return result as RequestResult<BankInfo[]>;
    const data = result.data as { banks?: BankInfo[]; items?: BankInfo[] } | BankInfo[] | undefined;
    const banks = Array.isArray(data) ? data : (data?.banks ?? data?.items ?? []);
    return { ok: true, status: result.status, data: banks };
  }

  getBank(bankId: string): Promise<RequestResult<BankInfo>> {
    return this.request<BankInfo>(`/banks/${encodeURIComponent(bankId)}`);
  }

  createBank(bankId: string, description?: string): Promise<RequestResult<BankInfo>> {
    return this.request<BankInfo>(`/banks/${encodeURIComponent(bankId)}`, {
      method: 'PUT',
      body: JSON.stringify({ bank_id: bankId, ...(description ? { description } : {}) })
    });
  }

  updateBank(bankId: string, config: Record<string, unknown>): Promise<RequestResult<BankInfo>> {
    return this.request<BankInfo>(`/banks/${encodeURIComponent(bankId)}`, {
      method: 'PUT',
      body: JSON.stringify(config)
    });
  }

  retain(bankId: string, text: string, tags?: string[]): Promise<RequestResult<unknown>> {
    return this.request<unknown>(`/banks/${encodeURIComponent(bankId)}/memories`, {
      method: 'POST',
      body: JSON.stringify({ text, ...(tags ? { tags } : {}) })
    });
  }

  recall(bankId: string, query: string, budget?: number): Promise<RequestResult<unknown>> {
    return this.request<unknown>(`/banks/${encodeURIComponent(bankId)}/memories/recall`, {
      method: 'POST',
      body: JSON.stringify({ query, ...(budget ? { budget } : {}) })
    });
  }

  reflect(bankId: string, query: string): Promise<RequestResult<unknown>> {
    return this.request<unknown>(`/banks/${encodeURIComponent(bankId)}/reflect`, {
      method: 'POST',
      body: JSON.stringify({ query })
    });
  }
}
