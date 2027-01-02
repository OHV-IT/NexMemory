# Changelog

## 0.3.17

- Dauerhaft konfigurierbare KI-Anbindung für Projektanalysen mit OpenAI-kompatiblen APIs, Ollama, oMLX, vLLM, GoModel, Bifrost, VS Code Language Models und statischer Analyse.
- Wiederverwendbare KI-Profile mit SecretStorage-API-Key und getrennten Modellzuordnungen für Projektanalyse, inkrementelle Analyse, Klassifizierung und Zusammenfassungen.
- Projektinitialisierung verwendet kein Modellauswahlfenster mehr und greift nur auf das konfigurierte Standardmodell zurück.

## 0.3.16

- Neues NexMemory-Logo mit Cobalt-, Azure- und Cyan-Farbverlauf als Marketplace- und Extension-Symbol integriert.
- Regressionstest stellt sicher, dass das referenzierte Marketplace-Icon im Paket vorhanden ist.

## 0.3.15

- Hindsight-API-Prüfung verwendet die Version-Abfrage am Server-Root `/version` statt unter `/v1/default/version`.
- Root-Endpunkte werden bei gesetztem API-Basispfad korrekt ohne Präfix gebaut.
- Live-API-Konformität gegen Hindsight OSS 1.4.1 mit Regressionstest geprüft.

## 0.3.14

- Projektinitialisierung mit sicherer Zielbankprüfung, Projekt-/Globaltrennung und Duplikatschutz ergänzt.
- Laufende Speicheroperationen werden mit Operations-ID überwacht und nach Profil- oder Bankwechsel nicht wiederholt.
- Retain-Anfragen werden nach Server- oder Netzwerkfehlern nicht automatisch wiederholt.
- Einstellungsoberfläche und Dashboard zeigen Projektinitialisierung, Fortschritt und Hintergrundstatus.

## 0.3.13

- Getrennte konfigurierbare Timeout-Werte für Verbindung, API, Recall, Retain, Reflect und Statusabfragen.
- Retain verwendet standardmäßig asynchrone Verarbeitung mit clientseitiger Operation-ID und Duplikatschutz.
- Operation-Status wird nach Retain-Timeout in festgelegten Intervallen geprüft.
- Pending-Retain-Metadaten werden profil-, server- und bankisoliert im Cache gespeichert.
- Verarbeitungsstatus, Timeout-Zustände und ausstehende Speicherungen werden in Diagnose und Cache angezeigt.

## 0.3.12

- Marketplace-Beschreibung auf Englisch mit deutschem/englischem Sprachmodus ergänzt.
- Englische Agentenanweisung und englische Missionsvorlagen hinzugefügt.
- Werkseinstellung richtet sich bei „Zurücksetzen“ nach der gewählten Ausgabesprache.

## 0.3.11

- Marketplace-Metadaten für Publisher, Autor, Repository, Homepage, Bugtracker und Keywords ergänzt.
- Autor: Ronny Grobel.
- Native VS-Code-Sprachmodellwerkzeuge auch in älteren Hosts defensiv registriert.
- MIT-Lizenzdatei auf OHV-IT aktualisiert.

## 0.3.11

- Marketplace-Metadaten für Publisher, Autor, Repository, Homepage, Bugtracker und Keywords ergänzt.
- MIT-Lizenzdatei auf OHV-IT aktualisiert.
- Erweiterungsbeschreibung für Marketplace und README präzisiert.

## 0.3.10

- Native VS-Code-Sprachmodellwerkzeuge für alle neun NexMemory-Funktionen ergänzen.
- MCP-Server bleibt als zusätzlicher zentraler Weg aktiv; Werkzeuge erscheinen unabhängig von MCP-Inventarstatus.
- Veraltete Hook-Dateien beim Start entfernen und automatische Hook-Wiederanlage stoppen.

## 0.3.9

- Hindsight-Version wird korrekt über `/version` abgefragt; `/v1/default/version` wird nicht mehr verwendet.
- OpenAPI-Diagnose verwendet `/openapi.json` auf der Serverwurzel.
- Live-Verifikation bestätigt `/health`, `/openapi.json` und `/version` gegen Hindsight OSS 1.4.1.

## 0.3.8

- Zentraler MCP-Server wird als benannte STDIO-Bridge `NexMemory` registriert statt als dynamischer HTTP-Endpunkt.
- Veraltete NexMemory-Hook-Dateien werden beim Extension-Start entfernt; Hooks werden nicht mehr automatisch wieder angelegt.
- API-Keys bleiben in SecretStorage und werden nicht als MCP-Prozessargumente übergeben.
- Live-Tests prüfen STDIO-Provider, MCP-Initialize und `tools/list`.

## 0.3.7

- Zentraler lokaler MCP-HTTP-Server über das offizielle MCP TypeScript SDK.
- Doppelte Hindsight-MCP-Serverregistrierungen werden im zentralen Modus ersetzt.
- Neue eindeutige Werkzeuge: `recall_global`, `recall_project`, `recall_all`, `retain_global`, `retain_project`, `retain_auto`, `reflect_global`, `reflect_project`, `memory_status`.
- MCP-Betriebsmodus und individuelle Werkzeugschalter in der Einstellungsoberfläche.
- Werkzeugdiagnose mit Zielbank, Registrierungsstatus, Erfolgs-/Fehlerzählern und letztem Aufruf.

## 0.3.6

- Recall-Budget zentral auf OSS-Enum `low | mid | high` korrigiert; numerische Werte werden auf `mid` migriert.
- `budget` und `max_tokens` in Recall und Reflect getrennt validiert.
- Retain sendet ausschließlich das OSS-kompatible `items`-Array mit `content`, optionalen Tags und `async: false`.
- Kontextbudget-Seite enthält ein Recall-Budget-Dropdown und ein separates Ganzzahlfeld für `max_tokens`.

## 0.3.5

- MCP-Registrierung bietet getrennte globale und projektspezifische Serverdefinitionen mit Authentifizierungsheadern.
- Bearbeitbare Agentenanweisung wird benutzerweit für kompatible Copilot-/Agent-Harnesses bereitgestellt.
- Agent-Hooks unterstützen SessionStart, UserPromptSubmitted, Pre/Post-Tool, PreCompact und Stop/SessionEnd mit camelCase- und VS-Code-Payloads.
- Neuer Diagnosebefehl prüft REST, Banken, MCP-Registrierung, Recall, Anweisung und Hook-Zustand getrennt.
- MCP-Werkzeugaufrufe fremder Agentensitzungen können nur über öffentliche VS-Code-/Harness-Schnittstellen beobachtet werden; tatsächliche Aufrufbarkeit wird nicht simuliert.

## 0.3.4

- Zentraler persistenter Cache unter VS-Code-`globalStorageUri`, getrennt nach Profil, Server, Mandant und Speicherbank.
- Stale-While-Revalidate für Speicherbanken und Missionen sowie zusammengefasste identische Synchronisationsanfragen.
- Offline-Lokalentwürfe, Konfliktabbruch und serverseitige Erfolgverifikation vor Cache-Aktualisierung.
- Konfigurierbare Cache-/Synchronisationsoptionen und Einstellungsseite „System → Cache und Synchronisierung“.
- Hintergrund-Synchronisierung liest ausschließlich Serverdaten und führt keine automatischen Konfigurationsschreibvorgänge aus.

## 0.3.3

- Kritischer Schreibschutz für die globale Hindsight-Speicherbank implementiert.
- Projektmissionen benötigen eine explizite, nicht leere Projektbank-ID.
- Projektbank-ID gleich globaler Bank-ID wird im Extension Host blockiert.
- Missions-UI trennt GLOBAL, PROJEKT und Vorlagen und verwirft veraltete Laden-Antworten.
- Vor jeder bestehenden Bankkonfigurationsänderung wird eine versionierte Sicherung lokal gespeichert.
- Neue Regressionsfälle prüfen Ziel-URLs, fehlende Projekt-ID und globale Schreibschutzfälle.

## 0.3.2

- Projektbank-Konfiguration wird nicht mehr durch Fallback auf die globale Speicherbank überschrieben.
- Missionen und Direktiven werden nur für die ausdrücklich ausgewählte Bank über `/banks/{bank_id}/config` geändert.
- Projektinitialisierung und Vorlagenbehandlung schützen bestehende Bankkonfigurationen.
- OSS-1.4.1-Missionen werden per `PATCH` mit `updates` gespeichert und per `GET` verifiziert.
- HTTP-405-Diagnose enthält Methode, bereinigte URL, Request-Schlüssel, Status, Allow, Weiterleitung und Serverinformationen.

## 0.3.1

- Missionen werden ausschließlich über OSS-API `GET/PATCH /banks/{bank_id}/config` verwaltet.
- PATCH verwendet nur geänderte Felder in `{ "updates": {...} }`; danach erfolgt eine GET-Verifikation.
- HTTP-Diagnose protokolliert Methode, bereinigte URL, Request-Schlüssel, Status, Allow-Header, Weiterleitung und Serverinformationen.

## 0.3.0

- Automatische NexMemory-Kontextabrufe über einen lokalen Hook-Bridge und offiziell unterstützte Copilot-Hooks.
- Benutzerweite Agentenanweisung für Copilot, inklusive kontrollierter Hook-Installation und -Deinstallation.
- Einstellungsbereich für Abruf-, Speicher-, Hook-, Kontextbudget- und Aktivitätsoptionen.
- Aktivitätsprotokoll für Recall, Retain, Hook- und MCP-Aktionen.
- Statusleiste zeigt globale/projektbezogene Reichweite sowie Recall-/Retain-Zähler.
- Missions werden über den offiziellen `/banks/{id}/config`-Endpunkt geladen und gespeichert.
- MCP-Registrierungen übertragen konfigurierte API-/Bearer-/benutzerdefinierte Header.

Technische Grenze: Das VS-Code/Copilot-Hook-Schema liefert Modellkontext nur für unterstützte Ereignisse und Ausgaben. Command-Hooks können `UserPromptSubmit` nicht für Prompt-Ersetzung oder zusätzlichen Modellkontext verwenden. Die vollständige automatische Gedächtnisnutzung hängt daher vom gewählten Harness und dessen offiziell unterstützten Ausgaben ab.

## 0.2.2

- Automatisch aus der Git-Adresse gebildete Projektbank-Zuordnungen (bis 0.2.0) werden auf den Ordnernamen umgestellt; vorhandene Banken bleiben auf dem Server erhalten.
- Der Verbindungstest prüft die Antwort als Speicherbankliste, sodass ein falscher Port nicht mehr als Erfolg gilt.
- „Erinnerung speichern“ verwendet das Anfrageformat der Hindsight-API.

## 0.2.1

- Serverprofile stehen neuen Workspaces im selben Extension Host zur Verfügung.
- Bestehende Profile werden beim Öffnen ihres bisherigen Workspaces übernommen.
- Git-Initialisierung und Remote-Änderungen lösen eine erneute Projekterkennung aus.
- Neue Projektbanken verwenden den Projektnamen als ID; gleichnamige vorhandene Banken erfordern eine Bestätigung.
- Speicherbanken werden über die paginierte Hindsight-Liste geprüft; Verbindungsfehler verhindern eine Anlage.

## 0.2.0

- Vollständig überarbeitetes, gruppiertes Einstellungs-Webview
- Persistente Verbindungsprofile und native SecretStorage-API-Key-Verwaltung
- Verbindungsverbindung mit eingegebenen unspeicherten Profilwerten
- Hindsight-Speicherbanklisten und selektive Mission-Aktualisierung
- Workspace-Extension-Host-Konfiguration
- Universal-Paketierung vorbereitet

## 0.1.0

- Erste Implementierung von NexMemory
- Hindsight REST-Client
- Projekt- und Git-Erkennung
- Dynamischer MCP-Provider
- Deutsches Einstellungs-Webview
- Statusleiste und Befehle
- Remote-/Workspace-Erkennung
