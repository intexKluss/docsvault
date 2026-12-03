# LM Studio

LM Studio kann als MCP Client auf docsvault zugreifen. Das Modell läuft komplett lokal, nur die Doku kommt vom Server.

## Voraussetzungen

- LM Studio ab 0.3.17, vorher gibt es kein MCP
- Ein Modell mit **Tool Calling**, andere Modelle nutzen die docsvault Tools nicht
- Dein Rechner erreicht den Server, also im Firmennetz oder per VPN

## Einrichten

1. Rechts den Tab **Program** öffnen
2. Bei **Install** auf **Edit mcp.json** klicken
3. Den Server eintragen und speichern:

```json
{
  "mcpServers": {
    "docsvault": {
      "url": "http://<server>:3000/mcp"
    }
  }
}
```

LM Studio lädt die Datei beim Speichern neu. Ersetze `<server>` durch die IP deines Servers, zum Beispiel `192.168.2.100`.

### Mit Token

Läuft der Server mit `API_TOKEN`, schickst du den Token als Header mit:

```json
{
  "mcpServers": {
    "docsvault": {
      "url": "http://<server>:3000/mcp",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

## Benutzen

1. Ein Modell mit Tool Calling laden
2. Prüfen, dass `docsvault` im Chat aktiv ist
3. Eine Frage zur Doku stellen, das Modell ruft dann `..._search` und `..._read` auf

Vor jedem Tool Aufruf fragt LM Studio nach. Du siehst die Argumente und erlaubst den Aufruf einmal oder dauerhaft. Dauerhafte Freigaben änderst du unter **App Settings > Tools & Integrations**.

## Tipps für lokale Modelle

- **Context Länge hochstellen.** Suchergebnisse und gelesene Seiten landen im Context, mit dem Standardwert ist er schnell voll. 16k sind das Minimum, besser 32k oder mehr, solange der VRAM reicht.
- **Größere Modelle machen weniger Fehler.** Kleine Modelle rufen Tools oft falsch auf oder erfinden Pfade. Dann hilft meist ein größeres Modell oder eins mit besserem Tool Calling.
- **Erst suchen, dann lesen.** Die Pfade für `..._read` kommen aus den Suchergebnissen. Geratene Pfade enden mit einem Fehler.

## Prüfen

Frag zum Beispiel: "Such in der Dokumentation nach X und fass die erste Seite zusammen." Siehst du einen Aufruf von `..._search` mit Ergebnissen, passt alles.

Kommt kein Tool Aufruf, prüf zuerst, ob das Modell Tool Calling kann, und dann, ob `http://<server>:3000/api/vaults` im Browser antwortet. Klappt die Verbindung trotzdem nicht, trag den älteren Endpunkt `http://<server>:3000/sse` ein.
