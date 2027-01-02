import * as http from 'node:http';
import * as vscode from 'vscode';
import { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { normalizeRecallBudget, RecallBudget } from '../hindsight/RecallBudget';
import { Logger } from '../diagnostics/Logger';

export type RetainTarget = 'global' | 'project';

export function classifyRetainTarget(text: string): RetainTarget[] {
  const lower = text.toLowerCase();
  const projectSignals = ['projekt', 'architektur', 'datei', 'src/', 'open task', 'bug', 'fehler', 'migration', 'test', 'nexmemory', 'nexcook'];
  const globalSignals = ['präferenz', 'regel', 'kommunikation', 'infrastruktur', 'sicherheit', 'projektübergreifend', 'standard'];
  const project = projectSignals.some(signal => lower.includes(signal));
  const global = globalSignals.some(signal => lower.includes(signal));
  if (project && global) return ['global', 'project'];
  if (global) return ['global'];
  return ['project'];
}

export interface CentralMcpTargets {
  globalBankId?: string;
  projectBankId?: string;
  profileId?: string;
  serverUrl?: string;
}

export interface CentralMcpCallbacks {
  targets(): CentralMcpTargets;
  recall(bankId: string, query: string, budget: RecallBudget, maxTokens: number): Promise<{ ok: boolean; data?: unknown; error?: string }>;
  retain(bankId: string, text: string, tags?: string[]): Promise<{ ok: boolean; error?: string }>;
  reflect(bankId: string, query: string, budget: RecallBudget, maxTokens: number): Promise<{ ok: boolean; data?: unknown; error?: string }>;
  toolEnabled(toolName: string): boolean;
  recordTool(toolName: string, bankId: string | undefined, success: boolean, error?: string, count?: number): void;
}

export class CentralMcpServer {
  private httpServer?: http.Server;
  private port?: number;

  constructor(private readonly callbacks: CentralMcpCallbacks, private readonly logger: Logger) {}

  async start(): Promise<string> {
    if (this.httpServer && this.port) return `http://127.0.0.1:${this.port}/mcp`;

    this.httpServer = http.createServer((request, response) => {
      void this.handleRequest(request, response);
    });
    await new Promise<void>((resolve, reject) => {
      this.httpServer!.once('error', reject);
      this.httpServer!.listen(0, '127.0.0.1', resolve);
    });
    this.port = (this.httpServer.address() as AddressInfo).port;
    this.logger.info(`Zentraler NexMemory-MCP-Server gestartet: http://127.0.0.1:${this.port}/mcp`);
    return `http://127.0.0.1:${this.port}/mcp`;
  }

  getUrl(): string | undefined {
    return this.port ? `http://127.0.0.1:${this.port}/mcp` : undefined;
  }

  private async handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (!request.url?.startsWith('/mcp')) {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    let body: unknown;
    if (request.method === 'POST') {
      let text = '';
      for await (const chunk of request) text += chunk;
      try { body = text ? JSON.parse(text) : undefined; }
      catch {
        response.statusCode = 400;
        response.end(JSON.stringify({ error: 'Invalid JSON-RPC body' }));
        return;
      }
      const mcpServer = new McpServer({ name: 'NexMemory', version: '0.3.7' });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      this.registerTools(mcpServer);
      try {
        await mcpServer.connect(transport);
        await transport.handleRequest(request, response, body);
      } catch (error) {
        this.logger.error(`Zentraler MCP-Transportfehler: ${error instanceof Error ? error.message : 'Unbekannt'}`);
        if (!response.headersSent) response.statusCode = 500;
        if (!response.writableEnded) response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'MCP transport failed' }));
      } finally {
        await mcpServer.close().catch(() => undefined);
      }
      return;
    }
    response.statusCode = 405;
    response.end(JSON.stringify({ error: 'Use POST for the stateless MCP endpoint' }));
  }

  private textResult(text: string, isError = false) {
    return { content: [{ type: 'text' as const, text }], isError };
  }

  private countResults(data: unknown): number {
    if (!data || typeof data !== 'object') return 0;
    const results = (data as { results?: unknown }).results;
    return Array.isArray(results) ? results.length : 0;
  }

  private registerTools(server: McpServer): void {
    const querySchema = {
      query: z.string().trim().min(1).describe('Suchanfrage für Hindsight Recall'),
      budget: z.enum(['low', 'mid', 'high']).optional().describe('Suchaufwand; Standard ist mid'),
      max_tokens: z.number().int().positive().optional().describe('Maximales Recall-Tokenbudget')
    };
    const retainSchema = {
      text: z.string().trim().min(1).describe('Relevante, dauerhafte Information'),
      tags: z.array(z.string().trim().min(1)).optional().describe('Optionales Sichtbarkeits-Tag')
    };

    if (this.callbacks.toolEnabled('recall_global')) {
      server.registerTool('recall_global', {
        title: 'Globale Erinnerungen abrufen',
        description: 'Durchsucht ausschließlich die globale NexMemory-Speicherbank.',
        inputSchema: querySchema
      }, async ({ query, budget, max_tokens }) => {
        const target = this.callbacks.targets().globalBankId;
        if (!target) {
          this.callbacks.recordTool('recall_global', undefined, false, 'Keine globale Speicherbank konfiguriert');
          return this.textResult('Fehler: Keine globale Speicherbank konfiguriert.', true);
        }
        const result = await this.callbacks.recall(target, query, normalizeRecallBudget(budget), max_tokens ?? 4096);
        const count = this.countResults(result.data);
        this.callbacks.recordTool('recall_global', target, result.ok, result.ok ? undefined : result.error, count);
        if (!result.ok) return this.textResult(`Fehler: ${result.error ?? 'Recall fehlgeschlagen'}`, true);
        return this.textResult(JSON.stringify({ bank: 'global', bankId: target, results: result.data }));
      });
    }

    if (this.callbacks.toolEnabled('recall_project')) {
      server.registerTool('recall_project', {
        title: 'Projekt-Erinnerungen abrufen',
        description: 'Durchsucht ausschließlich die aktive Projektspeicherbank.',
        inputSchema: querySchema
      }, async ({ query, budget, max_tokens }) => {
        const target = this.callbacks.targets().projectBankId;
        if (!target) {
          this.callbacks.recordTool('recall_project', undefined, false, 'Keine Projektzuordnung');
          return this.textResult('Fehler: Keine aktive Projektspeicherbank zugeordnet.', true);
        }
        const result = await this.callbacks.recall(target, query, normalizeRecallBudget(budget), max_tokens ?? 4096);
        const count = this.countResults(result.data);
        this.callbacks.recordTool('recall_project', target, result.ok, result.ok ? undefined : result.error, count);
        if (!result.ok) return this.textResult(`Fehler: ${result.error ?? 'Recall fehlgeschlagen'}`, true);
        return this.textResult(JSON.stringify({ bank: 'project', bankId: target, results: result.data }));
      });
    }

    if (this.callbacks.toolEnabled('recall_all')) {
      server.registerTool('recall_all', {
        title: 'Globale und Projekt-Erinnerungen abrufen',
        description: 'Durchsucht globale und projektspezifische Speicherbanken parallel und kennzeichnet die Herkunft.',
        inputSchema: querySchema
      }, async ({ query, budget, max_tokens }) => {
        const targets = this.callbacks.targets();
        const requests: Promise<{ kind: 'global' | 'project'; bankId: string; result: Awaited<ReturnType<CentralMcpCallbacks['recall']>> }>[] = [];
        if (targets.globalBankId) requests.push(this.callbacks.recall(targets.globalBankId, query, normalizeRecallBudget(budget), max_tokens ?? 4096).then(result => ({ kind: 'global', bankId: targets.globalBankId!, result })));
        if (targets.projectBankId && targets.projectBankId !== targets.globalBankId) requests.push(this.callbacks.recall(targets.projectBankId, query, normalizeRecallBudget(budget), max_tokens ?? 4096).then(result => ({ kind: 'project', bankId: targets.projectBankId!, result })));
        if (!requests.length) {
          this.callbacks.recordTool('recall_all', undefined, false, 'Keine Speicherbank erreichbar');
          return this.textResult('Fehler: Weder globale noch Projekt-Speicherbank ist zugeordnet.', true);
        }
        const responses = await Promise.all(requests);
        let count = 0;
        const data = responses.map(response => {
          const found = this.countResults(response.result.data);
          count += found;
          this.callbacks.recordTool(`recall_all:${response.kind}`, response.bankId, response.result.ok, response.result.ok ? undefined : response.result.error, found);
          return { source: response.kind, bankId: response.bankId, ok: response.result.ok, results: response.result.data, error: response.result.error };
        });
        const failed = data.filter(entry => !entry.ok).length;
        if (failed === data.length) return this.textResult(`Fehler: Beide Recall-Abfragen fehlgeschlagen. ${JSON.stringify(data)}`, true);
        return this.textResult(JSON.stringify({ count, banks: data }));
      });
    }

    if (this.callbacks.toolEnabled('retain_global')) {
      server.registerTool('retain_global', {
        title: 'In globale Speicherbank speichern',
        description: 'Speichert eine dauerhafte Information ausschließlich in der globalen NexMemory-Speicherbank.',
        inputSchema: retainSchema
      }, async ({ text, tags }) => {
        const target = this.callbacks.targets().globalBankId;
        if (!target) {
          this.callbacks.recordTool('retain_global', undefined, false, 'Keine globale Speicherbank konfiguriert');
          return this.textResult('Fehler: Keine globale Speicherbank konfiguriert.', true);
        }
        const result = await this.callbacks.retain(target, text, tags);
        this.callbacks.recordTool('retain_global', target, result.ok, result.ok ? undefined : result.error);
        if (!result.ok) return this.textResult(`Fehler: ${result.error ?? 'Retain fehlgeschlagen'}`, true);
        return this.textResult(JSON.stringify({ stored: true, bank: 'global', bankId: target }));
      });
    }

    if (this.callbacks.toolEnabled('retain_project')) {
      server.registerTool('retain_project', {
        title: 'In Projekt-Speicherbank speichern',
        description: 'Speichert eine Information ausschließlich in der aktiven Projektspeicherbank.',
        inputSchema: retainSchema
      }, async ({ text, tags }) => {
        const target = this.callbacks.targets().projectBankId;
        if (!target) {
          this.callbacks.recordTool('retain_project', undefined, false, 'Keine Projektzuordnung');
          return this.textResult('Fehler: Keine aktive Projektspeicherbank zugeordnet.', true);
        }
        const targets = this.callbacks.targets();
        if (target === targets.globalBankId) {
          this.callbacks.recordTool('retain_project', target, false, 'Projektbank entspricht globaler Bank');
          return this.textResult('Fehler: Projektbank und globale Bank sind identisch.', true);
        }
        const result = await this.callbacks.retain(target, text, tags);
        this.callbacks.recordTool('retain_project', target, result.ok, result.ok ? undefined : result.error);
        if (!result.ok) return this.textResult(`Fehler: ${result.error ?? 'Retain fehlgeschlagen'}`, true);
        return this.textResult(JSON.stringify({ stored: true, bank: 'project', bankId: target }));
      });
    }

    if (this.callbacks.toolEnabled('retain_auto')) {
      server.registerTool('retain_auto', {
        title: 'Information automatisch klassifizieren und speichern',
        description: 'Klassifiziert projektbezogene oder projektübergreifende Informationen und speichert sie ausschließlich in den passenden Banken.',
        inputSchema: retainSchema
      }, async ({ text, tags }) => {
        const targets = this.callbacks.targets();
        const destinations = classifyRetainTarget(text);
        const stored: Record<string, unknown>[] = [];
        for (const destination of destinations) {
          const bankId = destination === 'global' ? targets.globalBankId : targets.projectBankId;
          if (!bankId || (destination === 'project' && bankId === targets.globalBankId)) continue;
          const result = await this.callbacks.retain(bankId, text, tags);
          this.callbacks.recordTool('retain_auto', bankId, result.ok, result.ok ? undefined : result.error);
          if (result.ok) stored.push({ bank: destination, bankId });
        }
        if (!stored.length) return this.textResult('Fehler: Keine gültige Ziel-Speicherbank für die Klassifizierung verfügbar.', true);
        return this.textResult(JSON.stringify({ stored: true, destinations: stored }));
      });
    }

    if (this.callbacks.toolEnabled('reflect_global')) {
      server.registerTool('reflect_global', {
        title: 'Globale Erinnerungen reflektieren',
        description: 'Führt eine Hindsight-Reflexion ausschließlich auf der globalen Speicherbank aus.',
        inputSchema: querySchema
      }, async ({ query, budget, max_tokens }) => {
        const target = this.callbacks.targets().globalBankId;
        if (!target) {
          this.callbacks.recordTool('reflect_global', undefined, false, 'Keine globale Speicherbank');
          return this.textResult('Fehler: Keine globale Speicherbank konfiguriert.', true);
        }
        const result = await this.callbacks.reflect(target, query, normalizeRecallBudget(budget), max_tokens ?? 4096);
        this.callbacks.recordTool('reflect_global', target, result.ok, result.ok ? undefined : result.error);
        if (!result.ok) return this.textResult(`Fehler: ${result.error ?? 'Reflect fehlgeschlagen'}`, true);
        return this.textResult(JSON.stringify({ bank: 'global', bankId: target, reflect: result.data }));
      });
    }

    if (this.callbacks.toolEnabled('reflect_project')) {
      server.registerTool('reflect_project', {
        title: 'Projekt-Erinnerungen reflektieren',
        description: 'Führt eine Hindsight-Reflexion ausschließlich auf der aktiven Projektspeicherbank aus.',
        inputSchema: querySchema
      }, async ({ query, budget, max_tokens }) => {
        const target = this.callbacks.targets().projectBankId;
        if (!target) {
          this.callbacks.recordTool('reflect_project', undefined, false, 'Keine Projektzuordnung');
          return this.textResult('Fehler: Keine aktive Projektspeicherbank zugeordnet.', true);
        }
        const result = await this.callbacks.reflect(target, query, normalizeRecallBudget(budget), max_tokens ?? 4096);
        this.callbacks.recordTool('reflect_project', target, result.ok, result.ok ? undefined : result.error);
        if (!result.ok) return this.textResult(`Fehler: ${result.error ?? 'Reflect fehlgeschlagen'}`, true);
        return this.textResult(JSON.stringify({ bank: 'project', bankId: target, reflect: result.data }));
      });
    }

    if (this.callbacks.toolEnabled('memory_status')) {
      server.registerTool('memory_status', {
        title: 'NexMemory-Status abfragen',
        description: 'Zeigt die aktuell gerouteten globalen und projektspezifischen Speicherbanken.',
        inputSchema: {}
      }, async () => {
        const targets = this.callbacks.targets();
        this.callbacks.recordTool('memory_status', targets.projectBankId ?? targets.globalBankId, true);
        return this.textResult(JSON.stringify({ status: 'configured', globalBankId: targets.globalBankId ?? null, projectBankId: targets.projectBankId ?? null, profileId: targets.profileId ?? null }));
      });
    }
  }

  async dispose(): Promise<void> {
    if (this.httpServer) await new Promise<void>(resolve => this.httpServer!.close(() => resolve()));
    this.httpServer = undefined;
    this.port = undefined;
  }
}
