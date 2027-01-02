# NexMemory

[![Visual Studio Marketplace](https://img.shields.io/badge/VS%20Marketplace-NexMemory-blue)](https://marketplace.visualstudio.com/)

NexMemory provides project-scoped and global AI memory through a self-hosted
Hindsight server. It includes native VS Code language model tools, a central
MCP bridge, cache synchronization, offline drafts, recall/retain/reflect
routing, and a German/English settings experience.

NexMemory ist eine eigenständige deutsche Visual-Studio-Code-Erweiterung für projektbezogene KI-Erinnerungen über einen selbst gehosteten Hindsight-Server.

## Installation

1. `npm install`
2. `npm run compile`
3. `npm run package`
4. Die erzeugte `.vsix` über **Erweiterungen: VSIX installieren** installieren.

## Funktionen

- Automatische Git-/Workspace-Projekterkennung
- SSH/HTTPS-Normalisierung auf dieselbe Projektidentität
- Hindsight-Speicherbanken und globales Gedächtnis
- Dynamischer MCP-Provider für VS Code
- SecretStorage für API-Keys
- Einstellungs-Webview mit deutscher Oberfläche
- Statusleiste, Befehle, Diagnose und Remote-Erkennung
- Keine Projektdateiänderungen und keine Telemetrie
- Benutzerweite Copilot-Agentenanweisungen und kontrollierte Hook-Installation
- Automatische SessionStart-Kontextübergabe sowie konfigurierbares Recall/Retain
- Aktivitätsprotokoll und Statusleiste mit Recall-/Retain-Zählern
- Projektbank-Missionen werden getrennt von der globalen Bank verwaltet und nach dem Speichern per Konfigurationsabruf verifiziert
- Die globale Bankkonfiguration ist standardmäßig geschützt; Schreibzugriffe erfordern eine ausdrückliche Host-seitige Bestätigung
- Persistenter lokaler Cache unter der VS-Code-globalStorageUri mit profil-, server- und bankisolierter Synchronisierung
- Benutzerweite Agentenanweisungen und unterstützte Copilot-Hooks für SessionStart, Prompt-, Tool-, Komprimierungs- und Endereignisse
- Recall-Budget: `low`, `mid` oder `high`; das Tokenlimit wird separat über `nexMemory.recall.maxTokens` konfiguriert
- Zentraler MCP-Server `NexMemory` mit getrennten Recall-, Retain-, Reflect- und Statuswerkzeugen

## Plattformstatus

- Windows: technisch implementiert und in der aktuellen Arbeitsumgebung gebaut
- Linux x64 / Linux ARM64 / macOS ARM64: technisch unterstützt; keine externen Laufzeittests durchgeführt
- Remote-SSH / WSL / Dev Container: Extension-Host läuft mit `extensionKind: ["workspace"]`; keine Remote-Live-Testumgebung ausgeführt

## Standardkonfiguration

Eine Serveradresse muss eingerichtet werden; der API-Basispfad ist standardmäßig `/v1/default`.

API-Keys werden nicht in `settings.json` gespeichert.

## Befehle

Alle Befehle beginnen mit `NexMemory:` und sind über die Befehlspalette verfügbar.

## Projektbank

Nach dem Öffnen eines vertrauten Projektordners verwendet NexMemory den
Ordnernamen als Bank-ID, beispielsweise `nexmemory`. Bei einer vorhandenen
gleichnamigen Bank wird die Zuordnung bestätigt; bestehende Zuordnungen werden
nicht automatisch umbenannt. Serverprofile gelten pro Extension Host. Um ein
Profil aus Version 0.2.0 zu übernehmen, öffnen Sie nach dem Update einmal den
Workspace, in dem das Profil gespeichert wurde. Bei Fehlern zeigt die
Statusleiste Details; weitere Hinweise stehen unter **NexMemory: Protokoll öffnen**.

## Entwicklung

```powershell
npm run typecheck
npm run compile
npm test
npm run package
```
