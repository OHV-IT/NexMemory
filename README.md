# NexMemory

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

## Plattformstatus

- Windows: technisch implementiert und in der aktuellen Arbeitsumgebung gebaut
- Linux x64 / Linux ARM64 / macOS ARM64: technisch unterstützt; keine externen Laufzeittests durchgeführt
- Remote-SSH / WSL / Dev Container: Extension-Host läuft mit `extensionKind: ["workspace"]`; keine Remote-Live-Testumgebung ausgeführt

## Standardkonfiguration

Der Standard ist `http://127.0.0.1:8888` und der API-Basispfad `/v1/default`. Beide Werte können in der Erweiterung angepasst werden.

API-Keys werden nicht in `settings.json` gespeichert.

## Befehle

Alle Befehle beginnen mit `NexMemory:` und sind über die Befehlspalette verfügbar.

## Entwicklung

```powershell
npm run typecheck
npm run compile
npm test
npm run package
```
