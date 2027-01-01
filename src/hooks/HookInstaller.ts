import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export class HookInstaller {
  private root(): string {
    return process.env.COPILOT_HOME
      ? path.join(process.env.COPILOT_HOME, 'hooks')
      : path.join(os.homedir(), '.copilot', 'hooks');
  }

  private instructionRoot(): string {
    return process.env.COPILOT_HOME
      ? path.join(process.env.COPILOT_HOME, 'instructions')
      : path.join(os.homedir(), '.copilot', 'instructions');
  }

  install(bridgeUrl: string): { configPath: string; instructionPath: string } {
    const root = this.root();
    fs.mkdirSync(root, { recursive: true });
    const scriptPath = path.join(root, 'nexmemory-hook.cjs');
    const script = `const fs=require("node:fs");
let input="";
process.stdin.setEncoding("utf8");
process.stdin.on("data",chunk=>input+=chunk);
process.stdin.on("end",async()=>{
  try {
    const payload=JSON.parse(input||"{}");
    const event=payload.hook_event_name||payload.hookEventName||(payload.sessionId?"sessionStart":"");
    const bridge=${JSON.stringify(bridgeUrl)};
    const response=await fetch(bridge+"/nexmemory/hook",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...payload,event})
    });
    const text=await response.text();
    if(response.ok){
      process.stdout.write(text||"{}");
    }else{
      process.stderr.write("NexMemory hook bridge returned HTTP "+response.status);
      process.exitCode=1;
    }
  } catch(error) {
    process.stderr.write("NexMemory hook unavailable: "+(error instanceof Error?error.message:"unknown"));
    process.exitCode=1;
  }
});`;
    fs.writeFileSync(scriptPath, script, 'utf8');

    const quote = (value: string) => value.replace(/"/g, '\\"');
    const config = {
      version: 1,
      hooks: {
        sessionStart: [{ type: 'command', bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 10 }],
        preToolUse: [{ type: 'command', bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 5 }],
        postToolUse: [{ type: 'command', bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 5 }],
        preCompact: [{ type: 'command', bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 10 }],
        agentStop: [{ type: 'command', bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 10 }],
        sessionEnd: [{ type: 'command', bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 10 }]
      }
    };
    const configPath = path.join(root, 'nexmemory.json');
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');

    const instructionRoot = this.instructionRoot();
    fs.mkdirSync(instructionRoot, { recursive: true });
    const instructionPath = path.join(instructionRoot, 'nexmemory.instructions.md');
    fs.writeFileSync(instructionPath, `---
name: 'NexMemory'
description: 'Verwendet dauerhaftes Projektgedachtnis uber NexMemory und Hindsight.'
applyTo: '**'
---

Du verfugst uber ein dauerhaftes Gedachtnis uber NexMemory und Hindsight.
Nutze dieses Gedachtnis aktiv und selbststandig.

Vor einer neuen fachlichen Aufgabe: Rufe relevante globale Regeln, Projektdaten,
Architekturentscheidungen, bekannte Fehler und den letzten Entwicklungsstand ab.

Wahrend der Bearbeitung: Verwende Recall bei fehlendem Kontext und Reflect bei
komplexen Entscheidungen. Vermeide bekannte Fehler und wiederholte Abfragen.

Nach abgeschlossenen Arbeiten: Speichere nur relevante Ergebnisse, Architektur-
entscheidungen, Fehlerursachen und Losungen sowie offene Aufgaben uber Retain.

Verwende die globale Speicherbank nur fur projektubergreifendes Wissen und die
Projektspeicherbank fur projektspezifische Informationen. Keine Passwörter,
Tokens, API-Keys, privaten Schlüssel oder vollständige Quellcodedateien speichern.
Wenn ein Gedachtniswerkzeug nicht erreichbar ist, weiterarbeiten und die
Einschrankung wahrheitsgemass melden.
`, 'utf8');
    return { configPath, instructionPath };
  }

  remove(): void {
    for (const file of [path.join(this.root(), 'nexmemory.json'), path.join(this.root(), 'nexmemory-hook.cjs')]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
  }

  status(): { installed: boolean; configPath: string; instructionPath: string } {
    const configPath = path.join(this.root(), 'nexmemory.json');
    const instructionPath = path.join(this.instructionRoot(), 'nexmemory.instructions.md');
    return { installed: fs.existsSync(configPath), configPath, instructionPath };
  }
}
