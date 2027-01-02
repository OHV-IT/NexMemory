# NexMemory

[![Visual Studio Marketplace](https://img.shields.io/badge/VS%20Marketplace-NexMemory-blue)](https://marketplace.visualstudio.com/)
[![Build](https://github.com/OHV-IT/NexMemory/actions/workflows/build.yml/badge.svg)](https://github.com/OHV-IT/NexMemory/actions/workflows/build.yml)
[![Release](https://img.shields.io/github/v/release/OHV-IT/NexMemory)](https://github.com/OHV-IT/NexMemory/releases/latest)
[![Letztes Release](https://img.shields.io/github/release-date/OHV-IT/NexMemory)](https://github.com/OHV-IT/NexMemory/releases/latest)
[![Lizenz](https://img.shields.io/github/license/OHV-IT/NexMemory)](LICENSE)

NexMemory provides project-scoped and global AI memory through a self-hosted
Hindsight server. It includes native VS Code language model tools, a central
MCP bridge, cache synchronization, offline drafts, recall/retain/reflect
routing, and a German/English settings experience.

NexMemory ist eine eigenständige deutsche Visual-Studio-Code-Erweiterung für projektbezogene KI-Erinnerungen über einen selbst gehosteten Hindsight-Server.

## Installation

1. Die VSIX des [neuesten GitHub Releases](https://github.com/OHV-IT/NexMemory/releases/latest) herunterladen.
2. In VS Code **Erweiterungen: VSIX installieren** aus der Befehlspalette ausführen und die Datei auswählen.
3. Bei Remote-SSH, WSL oder Dev Containers die Erweiterung im entsprechenden Remote-Extension-Host installieren.

Alternativ aus dem Quellcode: `npm ci`, `npm run compile`, dann `npm run package`.
Die universelle VSIX enthält keine plattformspezifischen nativen Laufzeitmodule.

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

## GitHub Actions

Der Build-Workflow prüft Typen, ESLint, Tests, VSIX-Inhalt und Geheimnisse und
stellt die VSIX, SHA256-Prüfsumme, Build-Informationen und Testergebnisse für
30 Tage als Artefakt bereit. Der Release-Workflow kann für ein passendes
Versions-Tag oder manuell gestartet werden; manuelle Versionsänderungen werden
erst nach erfolgreichem Build samt Tag gepusht. Geschützte Branches müssen
den Push durch `GITHUB_TOKEN` erlauben, andernfalls schlägt der Release
ohne Umgehung des Branch-Schutzes fehl. Die Release-Notizen stammen aus dem
passenden Abschnitt in `CHANGELOG.md`.

Neue Releases werden als Entwurf angelegt. Erst nach Upload und Prüfung der
einzelnen VSIX- und SHA256-Assets wird der Entwurf veröffentlicht; das
unterstützt auch aktivierte unveränderliche Releases.
Für ein bereits vorhandenes Tag kann `current` erneut ausgeführt werden, um
fehlende Assets aus dem getaggten Quellstand zu ergänzen. Ein älteres Tag kann
dabei im optionalen Feld `tag` angegeben werden. Eine vorhandene VSIX bleibt
erhalten; ihre Prüfsumme wird anhand des vorhandenen Assets überprüft.
Bereits veröffentlichte unveränderliche Releases können nicht nachträglich
ergänzt werden; dafür ist ein neues Versions-Tag erforderlich.
