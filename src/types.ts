export interface ConnectionProfile {
  id: string;
  name: string;
  serverUrl: string;
  apiBasePath: string;
  mcpBasePath: string;
  authMethod: 'none' | 'api-key' | 'bearer';
  timeout: number;
  maxRetries: number;
  enabled: boolean;
  trustedCaPem?: string;
  headers?: Record<string, string>;
  customHeaderName?: string;
}

export interface ProjectInfo {
  name: string;
  projectId: string;
  repositoryUrl?: string;
  organization?: string;
  repositoryName?: string;
  folderUri: string;
  environment: 'local' | 'ssh' | 'wsl' | 'dev-container' | 'codespaces';
  bankId?: string;
  lastAccess: string;
  status: 'active' | 'detected' | 'unmapped' | 'disabled';
}

export interface BankInfo {
  bank_id: string;
  name?: string;
  description?: string;
  [key: string]: unknown;
}

export type { AIProvider, AIRole, AIProfile, AIModel } from './ai/AIConnectionService';
