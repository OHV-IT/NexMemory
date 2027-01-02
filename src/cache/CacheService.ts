import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface CacheEntry {
  profileId: string;
  server: string;
  tenant: string;
  bankId: string;
  type: string;
  value: unknown;
  updatedAt: string;
}

export interface CacheDraft {
  profileId: string;
  server: string;
  tenant: string;
  bankId: string;
  mission: string;
  value: string;
  updatedAt: string;
}

export interface PendingRetainOperation {
  operationId: string;
  profileId: string;
  server: string;
  tenant: string;
  apiBasePath?: string;
  bankId: string;
  contentHash: string;
  documentId?: string;
  status: 'submitted' | 'unknown' | 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'not_found';
  createdAt: string;
  updatedAt: string;
  lastCheckedAt?: string;
  error?: string;
}

interface CacheFile {
  schema: 1;
  entries: Record<string, CacheEntry>;
  drafts: Record<string, CacheDraft>;
  pendingRetains: Record<string, PendingRetainOperation>;
  lastSyncAt?: string;
}

export class CacheService {
  private file?: CacheFile;
  private readonly root: string;
  private readonly filePath: string;
  private inFlight = new Map<string, Promise<unknown>>();
  private loading?: Promise<void>;
  private persistence: Promise<void> = Promise.resolve();

  constructor(private readonly context: vscode.ExtensionContext) {
    this.root = context.globalStorageUri?.fsPath
      ? path.join(context.globalStorageUri.fsPath, 'nexmemory-cache')
      : '';
    this.filePath = this.root ? path.join(this.root, 'cache-v1.json') : '';
  }

  normalizeServer(serverUrl: string): string {
    return serverUrl.trim().replace(/\/+$/, '').toLowerCase();
  }

  async load(): Promise<void> {
    if (this.file) return;
    if (!this.loading) this.loading = this.loadFromDisk();
    try {
      await this.loading;
    } finally {
      this.loading = undefined;
    }
  }

  private async loadFromDisk(): Promise<void> {
    if (!this.file && this.filePath) {
      try {
        const raw = await fs.promises.readFile(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<CacheFile>;
        if (parsed.schema === 1 && parsed.entries && typeof parsed.entries === 'object') {
          this.file = {
            schema: 1,
            entries: parsed.entries,
            drafts: parsed.drafts && typeof parsed.drafts === 'object' ? parsed.drafts : {},
            pendingRetains: (parsed as Partial<CacheFile>).pendingRetains && typeof (parsed as Partial<CacheFile>).pendingRetains === 'object'
              ? (parsed as Partial<CacheFile>).pendingRetains!
              : {},
            lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : undefined
          };
        } else {
          throw new Error('Ungültiges Cache-Format.');
        }
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
          this.file = { schema: 1, entries: {}, drafts: {}, pendingRetains: {} };
        } else {
          throw new Error(`NexMemory-Cache konnte nicht geladen werden: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    if (!this.file) this.file = { schema: 1, entries: {}, drafts: {}, pendingRetains: {} };
  }

  private key(profileId: string, server: string, tenant: string, bankId: string, type: string): string {
    return [profileId, this.normalizeServer(server), tenant || 'default', bankId || 'none', type].join('|');
  }

  get(profileId: string, server: string, bankId: string, type: string, tenant = 'default'): CacheEntry | undefined {
    return this.file?.entries[this.key(profileId, server, tenant, bankId, type)];
  }

  async set(profileId: string, server: string, bankId: string, type: string, value: unknown, tenant = 'default'): Promise<void> {
    await this.load();
    this.file!.entries[this.key(profileId, server, tenant, bankId, type)] = {
      profileId,
      server: this.normalizeServer(server),
      tenant,
      bankId,
      type,
      value,
      updatedAt: new Date().toISOString()
    };
    await this.persist();
  }

  async setLastSync(timestamp = new Date().toISOString()): Promise<void> {
    await this.load();
    this.file!.lastSyncAt = timestamp;
    await this.persist();
  }

  async getDraft(profileId: string, server: string, bankId: string, mission: string, tenant = 'default'): Promise<CacheDraft | undefined> {
    await this.load();
    return this.file!.drafts[this.key(profileId, server, tenant, bankId, `draft:${mission}`)];
  }

  async setDraft(profileId: string, server: string, bankId: string, mission: string, value: string, tenant = 'default'): Promise<void> {
    await this.load();
    this.file!.drafts[this.key(profileId, server, tenant, bankId, `draft:${mission}`)] = {
      profileId,
      server: this.normalizeServer(server),
      tenant,
      bankId,
      mission,
      value,
      updatedAt: new Date().toISOString()
    };
    await this.persist();
  }

  async removeDraft(profileId: string, server: string, bankId: string, mission: string, tenant = 'default'): Promise<void> {
    await this.load();
    delete this.file!.drafts[this.key(profileId, server, tenant, bankId, `draft:${mission}`)];
    await this.persist();
  }

  async setPendingRetain(operation: PendingRetainOperation): Promise<void> {
    await this.load();
    const key = `${operation.profileId}|${this.normalizeServer(operation.server)}|${operation.tenant}|${operation.bankId}|${operation.operationId}`;
    this.file!.pendingRetains[key] = operation;
    await this.persist();
  }

  async getPendingRetains(profileId?: string, server?: string, bankId?: string): Promise<PendingRetainOperation[]> {
    await this.load();
    return Object.values(this.file!.pendingRetains ?? {}).filter(operation =>
      (!profileId || operation.profileId === profileId)
      && (!server || this.normalizeServer(operation.server) === this.normalizeServer(server))
      && (!bankId || operation.bankId === bankId)
    );
  }

  async updatePendingRetain(operationId: string, update: Partial<PendingRetainOperation>): Promise<void> {
    await this.load();
    for (const [key, operation] of Object.entries(this.file!.pendingRetains ?? {})) {
      if (operation.operationId === operationId) {
        this.file!.pendingRetains[key] = {
          ...operation,
          ...update,
          updatedAt: new Date().toISOString()
        };
        await this.persist();
        return;
      }
    }
  }

  async removePendingRetain(operationId: string): Promise<void> {
    await this.load();
    for (const [key, operation] of Object.entries(this.file!.pendingRetains ?? {})) {
      if (operation.operationId === operationId) {
        delete this.file!.pendingRetains[key];
        await this.persist();
        return;
      }
    }
  }

  async inFlightOr<T>(id: string, work: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(id);
    if (existing) return existing as Promise<T>;
    const promise = work().finally(() => { this.inFlight.delete(id); });
    this.inFlight.set(id, promise);
    return promise;
  }

  async stats(): Promise<{ entryCount: number; bankCount: number; missionCount: number; directiveCount: number; draftCount: number; pendingRetainCount: number; lastSyncAt?: string; sizeBytes: number; root: string }> {
    await this.load();
    const entries = Object.values(this.file?.entries ?? {});
    const banks = new Set(entries.filter(entry => entry.bankId).map(entry => `${entry.profileId}|${entry.server}|${entry.bankId}`));
    let sizeBytes = 0;
    if (this.filePath) {
      try { sizeBytes = (await fs.promises.stat(this.filePath)).size; } catch {}
    }
    return {
      entryCount: entries.length,
      bankCount: banks.size,
      missionCount: entries.filter(entry => entry.type === 'missions').length,
      directiveCount: entries.filter(entry => entry.type === 'directives').length,
      draftCount: Object.keys(this.file?.drafts ?? {}).length,
      pendingRetainCount: Object.values(this.file?.pendingRetains ?? {})
        .filter(operation => ['pending', 'submitted', 'processing', 'unknown', 'not_found'].includes(operation.status)).length,
      lastSyncAt: this.file?.lastSyncAt,
      sizeBytes,
      root: this.root
    };
  }

  async clearScope(profileId: string, server: string, bankId?: string, tenant = 'default'): Promise<void> {
    await this.load();
    for (const [key, entry] of Object.entries(this.file!.entries)) {
      if (entry.profileId === profileId && entry.server === this.normalizeServer(server) && entry.tenant === tenant && (!bankId || entry.bankId === bankId)) {
        delete this.file!.entries[key];
      }
    }
    await this.persist();
  }

  async clearAll(): Promise<void> {
    await this.load();
    this.file = {
      schema: 1,
      entries: {},
      drafts: this.file?.drafts ?? {},
      pendingRetains: this.file?.pendingRetains ?? {}
    };
    await this.persist();
  }

  async clearRebuild(): Promise<void> {
    await this.clearAll();
  }

  private async persist(): Promise<void> {
    if (!this.filePath) return;
    const snapshot = JSON.stringify(this.file, null, 2);
    const write = async () => {
      await fs.promises.mkdir(this.root, { recursive: true });
      const temp = `${this.filePath}.${process.pid}.tmp`;
      await fs.promises.writeFile(temp, snapshot, { encoding: 'utf8', mode: 0o600 });
      await fs.promises.rename(temp, this.filePath);
    };
    const current = this.persistence.then(write, write);
    this.persistence = current;
    await current;
  }
}
