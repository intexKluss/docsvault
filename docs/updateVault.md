# Vaults pflegen

Jeder Unterordner im Vaults Verzeichnis ist ein Vault mit eigenen MCP Tools, im Container ist das `/app/vaults`. Darin zählen alle `.md` Dateien und PDFs, auch in Unterordnern. Ordner, die mit `.` oder `_` beginnen, sowie `crawl` und `node_modules` überspringt der Server. Ein Vault ohne eine einzige `.md` Datei taucht nicht auf.

Der Server liest alles beim Start. Neue oder geänderte Doku braucht deshalb einen Neustart, aber nie einen Neubau des Images. So sehen alle Nutzer immer denselben Stand, und der Neustart dauert nur Sekunden. Nur beim ersten Start ohne PDF Cache kommt das Lesen der PDFs dazu.

## `_meta.json`

Jeder Vault sollte im Root eine `_meta.json` haben:

```json
{
  "name": "Team Notes",
  "description": "Interne Richtlinien und Team Konventionen.",
  "toolPrefix": "team_notes",
  "searchHint": "Bei Fragen zu Releases zuerst den Bereich Prozesse lesen."
}
```

| Feld | Default | Wirkung |
|---|---|---|
| `name` | Ordnername | Anzeigename im Chat und in `/api/vaults` |
| `description` | `Documentation vault '<name>'.` | Steht in den Tool Beschreibungen. Davon hängt ab, ob das Modell den richtigen Vault wählt |
| `toolPrefix` | Ordnername klein, alles außer `a-z` und `0-9` wird `_` | Präfix der Tool Namen (`<prefix>_search` und so weiter), muss `^[a-z][a-z0-9_]*$` erfüllen |
| `searchHint` | kein | Rechercheregel für diesen Vault, steht einmal in den MCP `instructions` |

Ohne `_meta.json` läuft der Vault mit den Defaults, das Modell weiß dann aber nicht, worum es darin geht. Einen Vault mit ungültigem oder schon vergebenem `toolPrefix` überspringt der Server mit einer Warnung im Log. Bringt dein Vault Repo die Datei schon mit, musst du nichts anlegen.

Liegt im Vault Root zusätzlich eine `manifest.json` mit `crawledAt` (ISO Datum), zeigt `<prefix>_overview` das Datum als Stand der Doku an, etwa `# otris DOCUMENTS (Stand 03.12.2026)`, und `/api/vaults` sowie `welcome` liefern es als `crawledAt`, ohne Manifest `null`. Der OtrisDokuCrawler schreibt sie bei jedem `promote`.

## Vault anlegen

Am saubersten hat jeder Vault sein eigenes Git Repo:

```bash
git clone https://github.com/<org>/<repo>.git /srv/docsvault/vaults/docs
docker restart docsvault
```

Ein normaler Ordner geht genauso:

```bash
mkdir -p /srv/docsvault/vaults/teamNotes
cat > /srv/docsvault/vaults/teamNotes/_meta.json <<'EOF'
{
  "name": "Team Notes",
  "description": "Interne Richtlinien und Team Konventionen.",
  "toolPrefix": "team_notes"
}
EOF
```

Markdown Dateien reinlegen, dann `docker restart docsvault`.

## Vault aktualisieren

Mit Git:

```bash
cd /srv/docsvault/vaults/docs
git pull
docker restart docsvault
```

Ohne Git tauschst du die Dateien im Ordner und startest neu. Mit `DATA_DIR` vergleicht jeder Start den Vault mit dem letzten Stand, was sich geändert hat, zeigt `/changes.html`.

## Vault entfernen

```bash
rm -rf /srv/docsvault/vaults/<name>
docker restart docsvault
```

## Inhalte erzeugen

Wie die Dateien entstehen, ist docsvault egal: von Hand geschrieben, aus einer bestehenden Doku exportiert oder von einem eigenen Crawler erzeugt. Den Ablauf beschreibt dann das README des Vault Repos. Liegt die Doku dort in einem Unterordner, ist nur dieser Ordner der Vault. Beispiel otris: Das Repo `OtrisDokuCrawler` crawlt nach `doku/`, sein `Dockerfile.vault` baut daraus ein reines Datenimage, und dessen Inhalt landet auf dem Server unter `vaults/otris`.

Nach dem Erzeugen committen und pushen, auf dem Server dann `git pull` und Neustart wie oben.
