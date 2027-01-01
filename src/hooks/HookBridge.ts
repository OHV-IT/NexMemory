import * as http from 'node:http';
import { AddressInfo } from 'node:net';

export interface HookBridgeCallbacks {
  sessionStart(): Promise<string>;
  userPromptSubmitted(prompt: string): Promise<void>;
  preToolUse(toolName: string, toolInput: unknown): Promise<string>;
  postToolUse(toolName: string, toolInput: unknown, toolResponse: unknown): Promise<string>;
  preCompact(payload: unknown): Promise<void>;
  stop(payload: unknown): Promise<void>;
  sessionEnd(payload: unknown): Promise<void>;
}

export class HookBridge {
  private server?: http.Server;
  private port?: number;

  constructor(private readonly callbacks: HookBridgeCallbacks) {}

  async start(): Promise<string | undefined> {
    if (this.server) return `http://127.0.0.1:${this.port}`;
    this.server = http.createServer((request, response) => {
      void this.handle(request, response);
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', resolve);
    });
    this.port = (this.server.address() as AddressInfo).port;
    return `http://127.0.0.1:${this.port}`;
  }

  getUrl(): string | undefined {
    return this.port ? `http://127.0.0.1:${this.port}` : undefined;
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    response.setHeader('Content-Type', 'application/json');
    if (request.method !== 'POST' || request.url !== '/nexmemory/hook') {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    try {
      const payload = JSON.parse(body) as Record<string, unknown>;
      const event = typeof payload.event === 'string' ? payload.event : '';
      let result: Record<string, unknown> = {};
      if (event === 'SessionStart' || event === 'sessionStart') {
        result = { additionalContext: await this.callbacks.sessionStart() };
      } else if (event === 'UserPromptSubmit' || event === 'userPromptSubmitted') {
        await this.callbacks.userPromptSubmitted(typeof payload.prompt === 'string' ? payload.prompt : '');
      } else if (event === 'PreToolUse' || event === 'preToolUse') {
        const context = await this.callbacks.preToolUse(
          typeof payload.tool_name === 'string' ? payload.tool_name : '',
          payload.tool_input
        );
        if (context) result = { additionalContext: context };
      } else if (event === 'PostToolUse' || event === 'postToolUse') {
        const context = await this.callbacks.postToolUse(
          typeof payload.tool_name === 'string' ? payload.tool_name : '',
          payload.tool_input,
          payload.tool_response
        );
        if (context) result = { additionalContext: context };
      } else if (event === 'PreCompact' || event === 'preCompact') {
        await this.callbacks.preCompact(payload);
      } else if (event === 'Stop' || event === 'agentStop' || event === 'SubagentStop') {
        await this.callbacks.stop(payload);
      } else if (event === 'SessionEnd' || event === 'sessionEnd') {
        await this.callbacks.sessionEnd(payload);
      }
      response.statusCode = 200;
      response.end(JSON.stringify(result));
    } catch (error) {
      response.statusCode = 500;
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Hook failed' }));
    }
  }

  async dispose(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = undefined;
  }
}
