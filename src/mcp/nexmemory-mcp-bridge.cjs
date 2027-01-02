let url = '';
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--url') url = args[i + 1] || '';
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  while (true) {
    const newline = buffer.indexOf('\n');
    if (newline < 0) break;
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    void forward(line);
  }
});

async function forward(line) {
  if (!url) {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32603, message: 'NexMemory MCP bridge URL is missing' }
    }) + '\n');
    return;
  }
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' }
    }) + '\n');
    return;
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-06-18'
      },
      body: JSON.stringify(request)
    });
    const text = await response.text();
    const payloadLines = text.split(/\r?\n/);
    for (const payloadLine of payloadLines) {
      if (!payloadLine.startsWith('data:')) continue;
      const data = payloadLine.slice(5).trim();
      if (data) process.stdout.write(data + '\n');
    }
    if (!payloadLines.some(payloadLine => payloadLine.startsWith('data:')) && text) {
      process.stdout.write(text.trim() + '\n');
    }
  } catch (error) {
    if (typeof request.id !== 'undefined') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: request.id,
        error: { code: -32603, message: error instanceof Error ? error.message : 'NexMemory MCP bridge failed' }
      }) + '\n');
    }
  }
}
