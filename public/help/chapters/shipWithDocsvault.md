# How to ship with docsvault

Der Assistent in docsvault ist kein Suchfeld, sondern eher ein Kollege, der die Doku komplett gelesen hat. Wie bei einem Kollegen gilt: Je mehr er über deine Aufgabe weiß, desto besser wird das Ergebnis. Die Beispiele nutzen die Beispieldoku "Nordlicht CRM".

## Kontext geben

![Frage mit Kontext](./images/shipQuestion.png)

Sag, was du bauen willst, wo es hängt, welche Felder oder Einstellungen betroffen sind und was am Ende passieren soll.

Zu dünn:

> Wie mache ich ein Widget?

Gut:

> Bau mir ein Widget für Kontakte: ein mehrzeiliges Feld "Bemerkung", vorbelegt aus nlBemerkung, und einen Speichern Button, der den Wert zurück in den Kontakt schreibt.

Hilfreich sind außerdem Version, technische Namen, eure Namensregeln und was schon existiert.

## Rückfragen verlangen

![Assistent stellt Rückfragen](./images/shipQuestions.png)

Ist die Aufgabe noch unscharf, lass den Assistenten zuerst fragen:

> Stell mir zuerst Rückfragen, bevor du Code schreibst.

Er listet dann, was ihm fehlt, und du antwortest im selben Chat. Das kostet eine Runde und spart oft drei.

## Eigenes mitbringen

![Hochgeladenes Script mit Fehleranalyse](./images/shipUpload.png)

Alles, was du anhängst, kann der Assistent lesen. Typische Fälle:

- **Bestehendes Script:** "Mein Widget bleibt leer und im Log steht nichts. Woran liegt das?" mit dem Script im Anhang. Er gleicht es mit der Doku ab und findet etwa die fehlende `return widget.render();` Zeile.
- **Fehlermeldung als Screenshot:** mit Strg+V einfügen und fragen, was sie bedeutet.
- **Log:** die Logdatei anhängen oder den Auszug in die Nachricht kopieren.
- **Spezifikation als PDF:** "Bau das nach dieser Spezifikation, frag nach, wo sie unklar ist."
- **Eure Konventionen:** ein Beispielscript aus eurem Projekt, damit neuer Code genauso aussieht.

## Den Arbeitsordner nutzen

![Datei im Viewer bearbeiten](./images/shipEdit.png)

Der Arbeitsordner ist euer gemeinsamer Schreibtisch. Ein paar Ideen:

- "Leg die Konfiguration als `widgetConfig.json` daneben."
- "Teil das in zwei Dateien: das Widget und einen Trigger, der beim Speichern prüft."
- "Schreib eine kurze Anleitung für Kollegen, wie man das Widget einrichtet, als `README.md`."
- Datei selbst im Viewer ändern und dann sagen: "Ich habe die Meldung in WidgetKontaktBemerkung.js angepasst, zieh die zweite Datei nach."
- "Vergleich meine hochgeladene Version mit deiner und erklär mir die Unterschiede."

## Nachschieben und korrigieren

- Während der Arbeit einfach weiterschreiben, etwa "Das Feld bitte als Pflichtfeld".
- Nach der Antwort im selben Chat weitermachen: "Jetzt noch eine Meldung, wenn das Speichern scheitert."
- Für ein neues Thema einen neuen Chat starten. So bleibt der Kontext sauber und der Statusring hat Luft.

## Prüfen lassen

Sind Typings eingebunden, prüft der Assistent seinen Code selbst gegen die API und behebt gefundene Fehler. Du kannst es auch ausdrücklich verlangen: "Prüf `WidgetKontaktBemerkung.js` noch mal." Die Prüfung findet falsche Methoden und Tippfehler, ob der Code fachlich tut, was er soll, sagt sie nicht.

## Mitnehmen

- Einzelne Dateien lädst du im Viewer herunter.
- Code aus der Antwort kopierst du mit dem Button unter dem Codeblock.
- Danach geht es in eurem gewohnten Ablauf weiter: einspielen, testen, und bei Fehlern mit Log oder Screenshot zurück in denselben Chat.

## Gute Anfragen zum Abschauen

- "Erklär mir den Unterschied zwischen `onSave` und `afterSave` und wann ich welches nehme."
- "Welche Einstellung muss an sein, damit Widgets laufen? Zitier die Stelle."
- "Bau mir einen Trigger, der beim Speichern eines Kontakts abbricht, wenn `nlFirma` leer ist. Frag nach, welche Meldung der Nutzer sehen soll."
- "Hier ist mein Script. Mach es robuster, erklär jede Änderung in einem Satz."
- "Was hat sich im letzten Update der Doku zu Widgets geändert?"

## Grenzen

- Der Assistent kennt die eingebundenen Dokus und was du ihm gibst, nicht eure Systeme. Er führt nichts aus und testet nichts zur Laufzeit.
- Eigene Erweiterungen und Projektcode stehen nicht in der Doku. Häng sie an, dann arbeitet er damit.
- Code immer selbst lesen, bevor er irgendwo produktiv läuft.
- Keine Passwörter, Zugangsdaten oder Kundendaten in den Chat.

## Mit Claude Code oder Codex

Arbeitest du schon in deinem Repo mit einem Coding Agent, bekommt er dieselben Dokus per MCP, siehe Kapitel "MCP mit Coding Agent". Dann shippt er direkt dort, wo dein Code liegt.
