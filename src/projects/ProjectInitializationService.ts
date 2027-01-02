import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type ProjectAnalysisStatus =
  | 'not_initialized'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'interrupted';

export interface ProjectInitializationOptions {
  projectName: string;
  bankId: string;
  model: string;
  intensity: 'quick' | 'standard' | 'deep';
  categories: string[];
  excludePatterns: string[];
  considerExisting: boolean;
  avoidDuplicates: boolean;
  architecture: boolean;
  database: boolean;
  gitHistory: boolean;
  openTasks: boolean;
  globalKnowledge: boolean;
  verifyStorage: boolean;
  savePersonalDefault: boolean;
  reanalyzeUnchanged?: boolean;
}

export interface ProjectInitializationState {
  status: ProjectAnalysisStatus;
  projectName: string;
  bankId: string;
  model: string;
  lastAnalysisAt?: string;
  lastFullAnalysisAt?: string;
  lastUpdatedAt?: string;
  analyzedFiles: number;
  changedFiles: number;
  savedMemories: number;
  totalFiles: number;
  recognizedInsights: number;
  pendingOperations: number;
  progress: number;
  phase: string;
  currentFile?: string;
  startedAt?: string;
  elapsedMs: number;
  estimatedRemainingMs: number;
  errors: string[];
  options?: ProjectInitializationOptions;
}

export interface ProjectInitializationCallbacks {
  getTargets(): { projectBankId?: string; globalBankId: string; profileScope: string };
  analyzeFile(model: string, facts: string): Promise<string>;
  getGlobalKnowledge?(): Promise<string[]>;
  stateChanged?(state: ProjectInitializationState): void;
  retain(bankId: string, text: string, tags: string[], operationId: string, scope: 'project' | 'global'): Promise<{ ok: boolean; operationId?: string; error?: string }>;
  recall(bankId: string, query: string): Promise<{ ok: boolean; data?: unknown; error?: string }>;
  waitForOperation?(bankId: string, operationId: string, signal: AbortSignal): Promise<'completed' | 'failed' | 'unknown'>;
}

export class ProjectInitializationService {
  private readonly stateKey: string;
  private readonly dedupKey = 'nexMemory.projectInitialization.dedupV1';
  private readonly storage: vscode.Memento;
  private state: ProjectInitializationState;
  private paused = false;
  private cancelled = false;
  private running = false;
  private startedAt = 0;
  private abortController = new AbortController();

  constructor(
    context: vscode.ExtensionContext,
    private readonly callbacks: ProjectInitializationCallbacks,
    storageScope: 'project' | 'global' = 'project'
  ) {
    this.storage = storageScope === 'global' ? context.globalState : context.workspaceState;
    this.stateKey = storageScope === 'global' ? 'nexMemory.globalInitialization' : 'nexMemory.projectInitialization';
    this.state = this.storage.get<ProjectInitializationState>(this.stateKey) ?? {
      status: 'not_initialized',
      projectName: 'Unbenanntes Projekt',
      bankId: '',
      model: 'VS Code Agent',
      analyzedFiles: 0,
      changedFiles: 0,
      savedMemories: 0,
      totalFiles: 0,
      recognizedInsights: 0,
      pendingOperations: 0,
      progress: 0,
      phase: 'Nicht initialisiert',
      elapsedMs: 0,
      estimatedRemainingMs: 0,
      errors: []
    };
    if (this.state.status === 'running' || this.state.status === 'paused') {
      this.state = { ...this.state, status: 'interrupted', phase: 'Analyse durch Neustart unterbrochen' };
    }
  }

  getState(): ProjectInitializationState {
    return { ...this.state, errors: [...this.state.errors] };
  }

  async preview(intensity: ProjectInitializationOptions['intensity'], excludePatterns: string[]): Promise<{
    fileCount: number; complete: boolean; estimatedInputTokens: number; skippedLargeFiles: number;
  }> {
    const result = await this.listRelevantFiles(intensity, excludePatterns);
    return {
      fileCount: result.files.length,
      complete: result.complete,
      estimatedInputTokens: result.files.length * 150,
      skippedLargeFiles: result.skipped.length
    };
  }

  setProject(projectName: string, bankId: string): void {
    if (!this.running) {
      this.state = {
        ...this.state,
        projectName,
        bankId,
        lastUpdatedAt: new Date().toISOString()
      };
      void this.persist();
    }
  }

  pause(): void {
    if (this.state.status === 'running') {
      this.paused = true;
      this.state.status = 'paused';
      this.state.phase = 'Analyse pausiert';
      this.state.elapsedMs = Date.now() - this.startedAt;
      this.state.lastUpdatedAt = new Date().toISOString();
      void this.persist();
    }
  }

  resume(): void {
    if (this.state.status === 'paused') {
      this.paused = false;
      this.cancelled = false;
      this.state.status = 'running';
      this.state.phase = 'Analyse wird fortgesetzt';
      this.state.lastUpdatedAt = new Date().toISOString();
      void this.persist();
    }
  }

  cancel(): void {
    if (this.running) {
      this.cancelled = true;
      this.abortController.abort();
      this.state.status = 'interrupted';
      this.state.phase = 'Analyse abgebrochen';
      this.state.elapsedMs = Date.now() - this.startedAt;
      this.state.lastUpdatedAt = new Date().toISOString();
      void this.persist();
    }
  }

  async start(options: ProjectInitializationOptions, scope: 'project' | 'global' = 'project'): Promise<ProjectInitializationState> {
    if (this.running) {
      this.state.errors = ['Eine Projektinitialisierung läuft bereits.'];
      await this.persist();
      return this.getState();
    }
    const targets = this.callbacks.getTargets();
    const bankId = options.bankId?.trim();
    const validTarget = !!targets.profileScope && (scope === 'project'
      ? !!bankId && !!targets.projectBankId && bankId === targets.projectBankId && bankId !== targets.globalBankId
      : !!bankId && bankId === targets.globalBankId);
    if (!validTarget) {
      this.state.status = 'failed';
      this.state.phase = 'Ungültige Ziel-Speicherbank';
      this.state.errors = ['Die Zielbank muss der aktiven Projektbank entsprechen und darf nicht die globale Speicherbank sein.'];
      await this.persist();
      return this.getState();
    }

    this.running = true;
    this.paused = false;
    this.cancelled = false;
    this.abortController = new AbortController();
    this.startedAt = Date.now();
    this.state = {
      ...this.state,
      status: 'running',
      projectName: options.projectName,
      bankId: options.bankId,
      model: options.model,
      lastUpdatedAt: new Date().toISOString(),
      analyzedFiles: 0,
      changedFiles: 0,
      savedMemories: 0,
      totalFiles: 0,
      recognizedInsights: 0,
      pendingOperations: 0,
      progress: 0,
      phase: 'Projektdateien werden ermittelt',
      elapsedMs: 0,
      startedAt: new Date(this.startedAt).toISOString(),
      estimatedRemainingMs: 0,
      errors: [],
      options
    };
    await this.persist();

    void this.run(options, scope, targets.profileScope);
    return this.getState();
  }

  private assertTarget(bankId: string, scope: 'project' | 'global', profileScope: string): void {
    const targets = this.callbacks.getTargets();
    const matches = targets.profileScope === profileScope && (scope === 'project'
      ? !!targets.projectBankId && targets.projectBankId === bankId && bankId !== targets.globalBankId
      : targets.globalBankId === bankId);
    if (!matches) throw new Error('Profil oder Zielbank hat sich während der Initialisierung geändert.');
  }

  private async run(options: ProjectInitializationOptions, scope: 'project' | 'global', profileScope: string): Promise<void> {
    try {
      if (scope === 'global') {
        this.state.phase = 'Globales Grundwissen wird gespeichert';
        const knowledge = await this.callbacks.getGlobalKnowledge?.();
        if (!knowledge?.length || knowledge.some(item => !item.trim())) {
          throw new Error('Kein freigegebenes globales Grundwissen hinterlegt.');
        }
        this.state.totalFiles = knowledge.length;
        this.state.analyzedFiles = 0;
        await this.persist();
        for (const summary of knowledge) {
          while (this.paused && !this.cancelled) await new Promise(resolve => setTimeout(resolve, 250));
          if (this.cancelled) {
            this.running = false;
            await this.persist();
            return;
          }
          const key = createHash('sha256')
            .update(JSON.stringify([profileScope, options.bankId, 'global', summary]))
            .digest('hex');
          const known = this.storage.get<Record<string, string>>(this.dedupKey) ?? {};
          if (known[key]?.startsWith('pending:')) {
            if (!await this.observeOperation(key, known, options.bankId, known[key].slice(8), scope, profileScope)) return;
          }
          if (known[key] === 'submitted') {
            this.state.analyzedFiles++;
            continue;
          }
          if (known[key]) throw new Error('Ein früherer globaler Speichervorgang ist unbestätigt.');
          this.assertTarget(options.bankId, scope, profileScope);
          const operationId = randomUUID();
          known[key] = `pending:${operationId}`;
          await this.storage.update(this.dedupKey, known);
          if (!await this.waitUntilReadyToWrite()) {
            delete known[key];
            await this.storage.update(this.dedupKey, known);
            return;
          }
          this.assertTarget(options.bankId, scope, profileScope);
          const retain = await this.callbacks.retain(options.bankId, summary, ['nexmemory', 'global-foundation'], operationId, scope);
          known[key] = retain.operationId ? `pending:${retain.operationId}` : retain.ok ? 'submitted' : 'unknown';
          await this.storage.update(this.dedupKey, known);
          if (retain.operationId) {
            if (!await this.observeOperation(key, known, options.bankId, retain.operationId, scope, profileScope)) return;
          }
          else if (!retain.ok) throw new Error(retain.error ?? 'Globales Grundwissen konnte nicht gespeichert werden.');
          this.state.savedMemories++;
          this.state.recognizedInsights++;
          this.state.analyzedFiles++;
        }
        this.running = false;
        this.state.status = 'completed';
        this.state.phase = 'Globales Grundwissen abgeschlossen';
        this.state.progress = 100;
        this.state.lastAnalysisAt = new Date().toISOString();
        this.state.lastUpdatedAt = new Date().toISOString();
        await this.persist();
        return;
      }
      const { files, complete, skipped } = await this.listRelevantFiles(options.intensity, options.excludePatterns);
      this.state.errors.push(...skipped);
      if (!files.length) throw new Error('Keine analysierbaren Projektdateien gefunden. Ausschlussmuster prüfen.');
      if (options.reanalyzeUnchanged && !complete) throw new Error('Vollständige Analyse nicht möglich: Dateilimit erreicht oder große Dateien übersprungen.');
      const gitFacts = options.gitHistory ? await this.summarizeGitHistory() : '';
      this.state.totalFiles = files.length;
      this.state.phase = 'Projektdateien werden analysiert';
      await this.persist();

      for (let index = 0; index < files.length; index++) {
        while (this.paused && !this.cancelled) await new Promise(resolve => setTimeout(resolve, 250));
        if (this.cancelled) break;

        const file = files[index];
        if (!file) break;
        this.state.currentFile = file.relativePath;
        this.state.analyzedFiles = index;
        this.state.progress = files.length ? Math.round((index / files.length) * 100) : 100;
        this.state.phase = 'Datei wird analysiert';
        this.state.elapsedMs = Date.now() - this.startedAt;
        await this.persist();

        const analysis = this.summarizeFile(file.absolutePath, file.relativePath, options);
        if (!analysis) continue;
        const key = createHash('sha256')
          .update(JSON.stringify([profileScope, options.bankId, file.relativePath, analysis.contentHash]))
          .digest('hex');
        const known = this.storage.get<Record<string, string>>(this.dedupKey) ?? {};
        if (known[key]?.startsWith('pending:')) {
          if (!await this.observeOperation(key, known, options.bankId, known[key].slice(8), scope, profileScope)) return;
        }
        const marker = `nexmemory-fingerprint:${key}`;
        if (known[key] === 'submitted' || known[key] === 'verified') {
          if (options.verifyStorage && known[key] !== 'verified' && !await this.verifyRecall(key, known, options.bankId, marker, scope, profileScope)) return;
          if (options.reanalyzeUnchanged) {
            await this.reanalyzeFile(options.model, analysis.facts, gitFacts, file.relativePath);
          }
          this.state.analyzedFiles = index + 1;
          this.state.progress = Math.round(((index + 1) / files.length) * 100);
          await this.persist();
          continue;
        }
        if (known[key]) throw new Error(`Ein früherer Speichervorgang für ${file.relativePath} ist unbestätigt.`);
        this.assertTarget(options.bankId, scope, profileScope);
        if (options.considerExisting) {
          const recall = await this.callbacks.recall(options.bankId, marker);
          if (!recall.ok) throw new Error(recall.error ?? 'Bestehendes Wissen konnte nicht geprüft werden.');
          if (this.recallContainsMarker(recall.data, marker)) {
            known[key] = 'verified';
            await this.storage.update(this.dedupKey, known);
            if (options.reanalyzeUnchanged) await this.reanalyzeFile(options.model, analysis.facts, gitFacts, file.relativePath);
            this.state.analyzedFiles = index + 1;
            this.state.progress = Math.round(((index + 1) / files.length) * 100);
            await this.persist();
            continue;
          }
        }
        const insight = await this.callbacks.analyzeFile(options.model, [analysis.facts, gitFacts].filter(Boolean).join('\n'));
        if (!insight.trim()) throw new Error(`Das Analysemodell lieferte kein Ergebnis für ${file.relativePath}.`);
        const summary = `Project analysis file: ${file.relativePath}\n${insight.trim()}\n${marker}`;
        this.state.recognizedInsights++;

        this.assertTarget(options.bankId, scope, profileScope);
        const operationId = randomUUID();
        known[key] = `pending:${operationId}`;
        await this.storage.update(this.dedupKey, known);
        if (!await this.waitUntilReadyToWrite()) {
          delete known[key];
          await this.storage.update(this.dedupKey, known);
          return;
        }
        this.assertTarget(options.bankId, scope, profileScope);
        const retain = await this.callbacks.retain(
          options.bankId,
          summary,
          ['nexmemory', 'project-analysis', options.projectName],
          operationId,
          scope
        );
        known[key] = retain.operationId ? `pending:${retain.operationId}` : retain.ok ? 'submitted' : 'unknown';
        await this.storage.update(this.dedupKey, known);
        if (retain.operationId) {
          if (!await this.observeOperation(key, known, options.bankId, retain.operationId, scope, profileScope)) return;
        } else if (!retain.ok) {
          throw new Error(`${file.relativePath}: ${retain.error ?? 'Speicherstatus unbestätigt'}`);
        }
        if (options.verifyStorage && !await this.verifyRecall(key, known, options.bankId, marker, scope, profileScope)) return;
        this.state.savedMemories++;
        this.state.changedFiles = this.state.savedMemories;
        this.state.analyzedFiles = index + 1;
        this.state.progress = files.length ? Math.round(((index + 1) / files.length) * 100) : 100;
        this.state.elapsedMs = Date.now() - this.startedAt;
        const averageMs = this.state.elapsedMs / Math.max(1, index + 1);
        this.state.estimatedRemainingMs = Math.max(0, Math.round(averageMs * (files.length - index - 1)));
        this.state.lastUpdatedAt = new Date().toISOString();
        await this.persist();
      }

      if (this.cancelled) {
        this.running = false;
        await this.persist();
        return;
      }
      this.running = false;
      this.state.status = 'completed';
      this.state.phase = 'Analyse abgeschlossen';
      this.state.progress = 100;
      this.state.lastAnalysisAt = new Date().toISOString();
      if (options.intensity === 'deep' && complete) {
        this.state.lastFullAnalysisAt = this.state.lastAnalysisAt;
      }
      this.state.lastUpdatedAt = new Date().toISOString();
      this.state.elapsedMs = Date.now() - this.startedAt;
      this.state.estimatedRemainingMs = 0;
      await this.persist();
    } catch (error) {
      this.running = false;
      this.state.status = this.cancelled ? 'interrupted' : 'failed';
      this.state.phase = this.cancelled ? 'Analyse abgebrochen' : 'Analyse fehlgeschlagen';
      if (!this.cancelled) this.state.errors = [error instanceof Error ? error.message : 'Unbekannter Analysefehler'];
      this.state.lastUpdatedAt = new Date().toISOString();
      await this.persist();
    }
  }

  private async observeOperation(
    key: string, known: Record<string, string>, bankId: string, operationId: string,
    scope: 'project' | 'global', profileScope: string
  ): Promise<boolean> {
    this.state.pendingOperations = 1;
    this.state.phase = 'Serververarbeitung wird überprüft';
    await this.persist();
    this.assertTarget(bankId, scope, profileScope);
    const outcome = await this.callbacks.waitForOperation?.(bankId, operationId, this.abortController.signal) ?? 'unknown';
    if (outcome === 'completed') {
      this.assertTarget(bankId, scope, profileScope);
      known[key] = 'submitted';
      await this.storage.update(this.dedupKey, known);
      this.state.pendingOperations = 0;
      if (!this.cancelled) return true;
    }
    if (outcome === 'failed') throw new Error('Hindsight meldet eine fehlgeschlagene Speicheroperation.');
    this.running = false;
    this.state.status = 'interrupted';
    this.state.phase = this.cancelled ? 'Analyse abgebrochen' : 'Verarbeitung unbestätigt';
    await this.persist();
    return false;
  }

  private async reanalyzeFile(model: string, facts: string, gitFacts: string, relativePath: string): Promise<void> {
    const insight = await this.callbacks.analyzeFile(model, [facts, gitFacts].filter(Boolean).join('\n'));
    if (!insight.trim()) throw new Error(`Das Analysemodell lieferte kein Ergebnis für ${relativePath}.`);
    this.state.recognizedInsights++;
  }

  private async waitUntilReadyToWrite(): Promise<boolean> {
    while (this.paused && !this.cancelled) await new Promise(resolve => setTimeout(resolve, 250));
    if (!this.cancelled) return true;
    this.running = false;
    await this.persist();
    return false;
  }

  private async verifyRecall(
    key: string, known: Record<string, string>, bankId: string, marker: string,
    scope: 'project' | 'global', profileScope: string
  ): Promise<boolean> {
    this.assertTarget(bankId, scope, profileScope);
    this.state.phase = 'Speicherung wird per Recall überprüft';
    await this.persist();
    const result = await this.callbacks.recall(bankId, marker);
    this.assertTarget(bankId, scope, profileScope);
    if (result.ok && this.recallContainsMarker(result.data, marker)) {
      known[key] = 'verified';
      await this.storage.update(this.dedupKey, known);
      return true;
    }
    this.running = false;
    this.state.status = 'interrupted';
    this.state.phase = 'Recall-Bestätigung ausstehend; Speicherstatus unbestätigt';
    if (!result.ok && result.error) this.state.errors.push(result.error);
    await this.persist();
    return false;
  }

  private recallContainsMarker(data: unknown, marker: string): boolean {
    if (!data || typeof data !== 'object' || !('results' in data) || !Array.isArray(data.results)) return false;
    return data.results.some((item: unknown) => {
      if (!item || typeof item !== 'object') return false;
      const record = item as { text?: unknown; content?: unknown };
      return [record.text, record.content].some(value =>
        typeof value === 'string' && value.split(/\s+/).includes(marker)
      );
    });
  }

  private async listRelevantFiles(intensity: ProjectInitializationOptions['intensity'], excludePatterns: string[]): Promise<{
    files: Array<{ absolutePath: string; relativePath: string }>;
    complete: boolean;
    skipped: string[];
  }> {
    const limits = intensity === 'quick' ? 40 : intensity === 'deep' ? 10000 : 120;
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) throw new Error('Kein Projektordner geöffnet.');
    const root = workspaceFolder.uri.fsPath;
    const excluded = ['node_modules', '.git', 'dist', 'out', 'coverage', '.venv', 'bin', 'obj'].map(name => `**/${name}/**`);
    for (const raw of excludePatterns) {
      const pattern = raw.trim().replaceAll('\\', '/');
      if (!pattern) continue;
      if (pattern.startsWith('/') || pattern.startsWith('!') || /^[A-Za-z]:\//.test(pattern) || /[{},]/.test(pattern) || pattern.split('/').includes('..')) {
        throw new Error(`Ungültiges Ausschlussmuster: ${raw}`);
      }
      excluded.push(pattern, `${pattern}/**`);
      if (!pattern.includes('/')) excluded.push(`**/${pattern}`, `**/${pattern}/**`);
    }
    const include = new vscode.RelativePattern(workspaceFolder, '**/*.{md,txt,json,yaml,yml,toml,ts,tsx,js,jsx,css,html,sql,py,php,cs,java,xml}');
    const uris = await vscode.workspace.findFiles(include, `{${excluded.join(',')}}`, 10000);
    const result: Array<{ absolutePath: string; relativePath: string }> = [];
    const skipped: string[] = [];
    for (const uri of uris) {
      const relative = path.relative(root, uri.fsPath);
      if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
        throw new Error('Eine Projektdatei liegt außerhalb des Projektordners.');
      }
      const stat = await vscode.workspace.fs.stat(uri);
      if ((stat.type & vscode.FileType.SymbolicLink) !== 0 || (stat.type & vscode.FileType.File) === 0) continue;
      let componentPath = root;
      let symbolicLink = false;
      for (const component of relative.split(path.sep)) {
        componentPath = path.join(componentPath, component);
        if (fs.lstatSync(componentPath).isSymbolicLink()) {
          symbolicLink = true;
          break;
        }
      }
      if (symbolicLink) continue;
      if (stat.size > 1024 * 1024) {
        skipped.push(`Datei wegen Größe übersprungen: ${relative}`);
        continue;
      }
      result.push({ absolutePath: uri.fsPath, relativePath: relative.replaceAll(path.sep, '/') });
      if (result.length >= limits) break;
    }
    return { files: result, complete: uris.length < 10000 && result.length < limits && skipped.length === 0, skipped };
  }

  private async summarizeGitHistory(): Promise<string> {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) throw new Error('Kein Projektordner für die Git-Analyse geöffnet.');
    try {
      const { stdout } = await execFileAsync('git', ['-C', root, 'rev-list', '--count', 'HEAD'], { timeout: 10000 });
      const count = stdout.trim();
      if (!/^\d+$/.test(count)) throw new Error('Ungültige Git-Antwort.');
      return `Git commits: ${count}`;
    } catch (error) {
      throw new Error(`Git-Historie konnte nicht analysiert werden: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private summarizeFile(absolutePath: string, relativePath: string, options: ProjectInitializationOptions): { facts: string; contentHash: string } | undefined {
    let content: string;
    try { content = fs.readFileSync(absolutePath, 'utf8'); } catch (error) {
      throw new Error(`Datei ${relativePath} konnte nicht gelesen werden: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!content.trim()) return undefined;
    const lines = content.split(/\r?\n/);
    const count = (pattern: RegExp): number => lines.filter(line => pattern.test(line)).length;
    const facts = [
      `File type: ${path.extname(relativePath).toLowerCase()}`,
      `Non-empty lines: ${lines.filter(line => line.trim()).length}`,
      options.architecture ? `Import statements: ${count(/^\s*(?:import|using|require|from)\b/)}` : '',
      options.database ? `Database-related lines: ${count(/\b(?:select|insert|update|delete|create\s+table)\b/i)}` : '',
      options.openTasks ? `Task markers: ${count(/\b(?:TODO|FIXME|@todo)\b/i)}` : ''
    ].filter(Boolean).join('\n');
    return { facts, contentHash: createHash('sha256').update(content).digest('hex') };
  }

  private async persist(): Promise<void> {
    await this.storage.update(this.stateKey, this.state);
    this.callbacks.stateChanged?.(this.getState());
  }
}
