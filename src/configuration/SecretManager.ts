import * as vscode from 'vscode';

export class SecretManager {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  key(profileId: string): string {
    return `nexMemory.apiKey.${profileId}`;
  }

  async get(profileId: string): Promise<string | undefined> {
    return this.secrets.get(this.key(profileId));
  }

  async set(profileId: string, value: string): Promise<void> {
    await this.secrets.store(this.key(profileId), value);
  }

  async delete(profileId: string): Promise<void> {
    await this.secrets.delete(this.key(profileId));
  }

  async getConfiguredProfiles(): Promise<Set<string>> {
    return new Set();
  }
}
