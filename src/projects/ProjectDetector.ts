import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as path from 'path';
import { ProjectInfo } from '../types';
import { Logger } from '../diagnostics/Logger';

export class ProjectDetector {
  constructor(private readonly logger: Logger) {}

  async detect(): Promise<ProjectInfo[]> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const results: ProjectInfo[] = [];
    for (const folder of folders) {
      const remoteType = this.remoteType();
      const name = path.basename(folder.uri.fsPath).replace(/[<>:"/\\|?*\x00-\x1F]/g, '-');
      const repository = await this.readGitRemote(folder.uri);
      const identity = repository
        ? this.normalizeRepository(repository)
        : `folder:${folder.uri.fsPath.trim().toLowerCase()}`;
      results.push({
        name,
        projectId: identity,
        repositoryUrl: repository,
        organization: repository ? this.repositoryParts(repository)?.organization : undefined,
        repositoryName: repository ? this.repositoryParts(repository)?.name : name,
        folderUri: folder.uri.toString(),
        environment: remoteType,
        lastAccess: new Date().toISOString(),
        status: 'detected'
      });
    }
    return results;
  }

  private remoteType(): ProjectInfo['environment'] {
    if (vscode.env.remoteName === 'ssh-remote') return 'ssh';
    if (vscode.env.remoteName === 'wsl') return 'wsl';
    if (vscode.env.remoteName === 'dev-container') return 'dev-container';
    if (vscode.env.remoteName) return 'codespaces';
    return 'local';
  }

  private normalizeRepository(url: string): string {
    const parts = this.repositoryParts(url);
    if (!parts) return `git:${url.trim().toLowerCase()}`;
    return `git:${parts.host.toLowerCase()}/${parts.organization.toLowerCase()}/${parts.name.toLowerCase()}`;
  }

  private repositoryParts(url: string): { host: string; organization: string; name: string } | undefined {
    let host = '';
    let pathPart = '';
    const scp = /^git@([^:]+):(.+)$/i.exec(url.trim());
    if (scp) {
      host = scp[1]!;
      pathPart = scp[2]!;
    } else {
      try {
        const parsed = new URL(url.trim());
        host = parsed.hostname;
        pathPart = parsed.pathname.replace(/^\/+/, '');
      } catch {
        return undefined;
      }
    }
    const segments = pathPart.replace(/\.git$/i, '').split('/').filter(Boolean);
    if (segments.length < 2) return undefined;
    const name = segments.at(-1)!;
    const organization = segments.slice(-2, -1)[0]!;
    return { host, organization, name };
  }

  private readGitRemote(folder: vscode.Uri): Promise<string | undefined> {
    if (folder.scheme !== 'file') return Promise.resolve(undefined);
    return new Promise((resolve) => {
      cp.execFile('git', ['-C', folder.fsPath, 'config', '--get', 'remote.origin.url'], {
        timeout: 3000,
        windowsHide: true
      }, (error, stdout) => {
        if (error) {
          this.logger.trace(`Keine Git-Remote für ${folder.fsPath}`);
          resolve(undefined);
          return;
        }
        const remote = stdout.trim();
        resolve(remote || undefined);
      });
    });
  }
}
