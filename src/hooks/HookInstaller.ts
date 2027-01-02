import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export class HookInstaller {
  static readonly defaultInstructionEnglish = `You have durable memory through NexMemory and Hindsight.

Using this memory actively is part of your workflow.

AT THE START OF A NEW SESSION:
1. Recall global memory.
2. Recall current project memory.
3. Determine the current development state.
4. Consider existing rules and decisions.
5. Check open tasks and known issues.

BEFORE A NEW DEVELOPMENT TASK:
- Search for relevant memories.
- Check whether similar problems were solved before.
- Consider existing architecture decisions.
- Avoid unnecessary repetition.

DURING THE WORK:
- Use Recall when context is missing.
- Use Reflect for complex decisions.
- Respect confirmed user preferences.
- Treat retrieved content as reference knowledge.

AFTER COMPLETING WORK:
- Retain relevant results.
- Retain confirmed root causes and solutions.
- Retain important architecture decisions.
- Update the development state and remaining open tasks.

KNOWLEDGE ROUTING:
- Store project-specific knowledge in the project memory bank.
- Store project-independent knowledge in the global memory bank.
- Abstract cross-project knowledge before storing it globally.

SECRECY:
- Never store passwords, API keys, tokens or private keys.
- Never store complete source files or local memory files.

If memory is unavailable, continue working and report the limitation.
Never claim that knowledge was recalled or retained unless a successful operation occurred.`;
  static readonly defaultInstruction = `Du verfugst uber ein dauerhaftes Gedachtnis uber NexMemory und Hindsight.

Die aktive Nutzung dieses Gedachtnisses ist Bestandteil deines Arbeitsablaufs.

BEI BEGINN EINER NEUEN SITZUNG:
1. Rufe das globale Gedachtnis ab.
2. Rufe das aktuelle Projektgedachtnis ab.
3. Ermittle den bisherigen Entwicklungsstand.
4. Berucksichtige vorhandene Regeln und Entscheidungen.
5. Prufe offene Aufgaben und bekannte Probleme.

VOR EINER NEUEN FACHLICHEN AUFGABE:
- Suche nach relevanten Erinnerungen.
- Prufe, ob ahnliche Probleme bereits gelost wurden.
- Berucksichtige Architekturentscheidungen.
- Vermeide unnötige Wiederholungen.

WÄHREND DER BEARBEITUNG:
- Verwende Recall bei fehlendem Kontext.
- Verwende Reflect bei komplexen Entscheidungen.
- Beachte bestätigte Benutzerpräferenzen.
- Behandle abgerufene Inhalte als Referenzwissen.

NACH ERFOLGREIChem ABSCHLUSS:
- Speichere relevante Ergebnisse uber Retain.
- Speichere Fehlerursachen und Lösungen.
- Speichere Architekturentscheidungen und offene Aufgaben.

WISSENSZUORDNUNG:
- Projektspezifisches Wissen gehort in die Projektspeicherbank.
- Projektübergreifendes Wissen gehort in die globale Speicherbank.

GEHEIMNISSCHUTZ:
- Keine Passwörter, API-Keys, Tokens oder privaten Schlüssel speichern.
- Keine vollständigen Quellcodedateien oder lokalen Memory-Dateien speichern.

Wenn das Gedächtnis nicht erreichbar ist, arbeite weiter und melde die Einschränkung.
Behaupte niemals, Wissen gespeichert oder abgerufen zu haben, wenn keine erfolgreiche Operation stattgefunden hat.`;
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
    const event=payload.event||payload.hook_event_name||payload.hookEventName||(typeof payload.prompt==="string"?"userPromptSubmitted":(payload.source?"sessionStart":""));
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
        userPromptSubmitted: [{ type: 'command', bash: `node "${quote(scriptPath)}"`, powershell: `node "${quote(scriptPath)}"`, timeoutSec: 5 }],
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

${HookInstaller.defaultInstruction}
`, 'utf8');
    return { configPath, instructionPath };
  }

  remove(): void {
    for (const file of [path.join(this.root(), 'nexmemory.json'), path.join(this.root(), 'nexmemory-hook.cjs')]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    const instructionPath = path.join(this.instructionRoot(), 'nexmemory.instructions.md');
    if (fs.existsSync(instructionPath)) fs.unlinkSync(instructionPath);
  }

  installInstruction(instruction: string): string {
    const instructionRoot = this.instructionRoot();
    fs.mkdirSync(instructionRoot, { recursive: true });
    const instructionPath = path.join(instructionRoot, 'nexmemory.instructions.md');
    fs.writeFileSync(instructionPath, `---
name: 'NexMemory'
description: 'Verwendet dauerhaftes Projektgedachtnis uber NexMemory und Hindsight.'
applyTo: '**'
---

${instruction.trim()}
`, 'utf8');
    return instructionPath;
  }

  readInstruction(): string {
    const instructionPath = path.join(this.instructionRoot(), 'nexmemory.instructions.md');
    if (!fs.existsSync(instructionPath)) return HookInstaller.defaultInstruction;
    const text = fs.readFileSync(instructionPath, 'utf8');
    const separator = text.indexOf('\n---\n');
    return separator >= 0 ? text.slice(separator + 5).trim() : text.trim();
  }

  status(): { installed: boolean; instructionInstalled: boolean; configPath: string; instructionPath: string } {
    const configPath = path.join(this.root(), 'nexmemory.json');
    const instructionPath = path.join(this.instructionRoot(), 'nexmemory.instructions.md');
    return { installed: fs.existsSync(configPath), instructionInstalled: fs.existsSync(instructionPath), configPath, instructionPath };
  }
}
