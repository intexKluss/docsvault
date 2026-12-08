# How to ship with docsvault

> **Hinweis:** Alle Beispiele in diesem Kapitel sind erfunden. Die gezeigten Dokus, Versionen, Widgets, Felder und die Scripting API gibt es so nicht. Sie zeigen nur, wie man mit docsvault arbeitet.

Der Assistent in docsvault ist kein Suchfeld, sondern eher ein Kollege, der die Doku komplett gelesen hat. Wie bei einem Kollegen gilt: Je mehr er über deine Aufgabe weiß, desto besser wird das Ergebnis.

## Kontext geben

![Frage mit Kontext](./images/shipQuestion.png)

Sag, was du bauen willst, wo es hängt, welche Felder oder Einstellungen betroffen sind und was am Ende passieren soll.

Zu dünn:

> Wie mache ich ein Widget?

Gut:

> Bau mir ein Widget für Rechnungen: ein mehrzeiliges Feld "Prüfvermerk", vorbelegt aus pruefVermerk, und einen Speichern Button, der den Wert zurück in die Rechnung schreibt.

Hilfreich sind außerdem Version, technische Namen, eure Namensregeln und was schon existiert.

## Rückfragen

![Assistent stellt Rückfragen](./images/shipQuestions.png)

Fehlt dem Assistenten wichtiger Kontext, fragt er gleich zu Beginn nach, höchstens drei Fragen. Dabei sagt er auch, was ihm helfen würde, etwa das bestehende Script, ein Beispiel aus eurem Projekt, ein Log oder ein Screenshot. Du antwortest im selben Chat. Das kostet eine Runde und spart oft drei.

- Willst du sicher Rückfragen: "Stell mir zuerst Rückfragen, bevor du Code schreibst."
- Willst du keine: "Frag nicht nach, mach einfach" oder "Das steht in der Doku, schau nach." Dann legt er sofort los, trifft sinnvolle Annahmen und nennt sie am Ende.
- Nur wenn ohne ein Teil wirklich nichts geht, etwa das Script, das er ändern soll, fragt er noch einmal gezielt danach.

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
- "Teil das in zwei Dateien: das Widget und einen Trigger, der bei der Freigabe prüft."
- "Schreib eine kurze Anleitung für Kollegen, wie man das Widget einrichtet, als `README.md`."
- Datei selbst im Viewer ändern und dann sagen: "Ich habe die Meldung in WidgetPruefVermerk.js angepasst, zieh die zweite Datei nach."
- "Vergleich meine hochgeladene Version mit deiner und erklär mir die Unterschiede."

## Nachschieben und korrigieren

- Während der Arbeit einfach weiterschreiben, etwa "Das Feld bitte als Pflichtfeld".
- Nach der Antwort im selben Chat weitermachen: "Jetzt noch eine Meldung, wenn das Speichern scheitert."
- Für ein neues Thema einen neuen Chat starten. So bleibt der Kontext sauber und der Statusring hat Luft.

## Prüfen lassen

Sind Typings eingebunden, prüft der Assistent seinen Code selbst gegen die API und behebt gefundene Fehler. Du kannst es auch ausdrücklich verlangen: "Prüf `WidgetPruefVermerk.js` noch mal." Die Prüfung findet falsche Methoden und Tippfehler, ob der Code fachlich tut, was er soll, sagt sie nicht.

## Mitnehmen

- Einzelne Dateien lädst du im Viewer herunter.
- Code aus der Antwort kopierst du mit dem Button unter dem Codeblock.
- Danach geht es in eurem gewohnten Ablauf weiter: einspielen, testen, und bei Fehlern mit Log oder Screenshot zurück in denselben Chat.

## Gute Anfragen zum Abschauen

- "Erklär mir den Unterschied zwischen `onFreigabe` und `afterFreigabe` und wann ich welches nehme."
- "Welche Einstellung muss an sein, damit Widgets laufen? Zitier die Stelle."
- "Bau mir einen Trigger, der die Freigabe abbricht, wenn `bestellNummer` leer ist. Frag nach, welche Meldung der Freigeber sehen soll."
- "Hier ist mein Script. Mach es robuster, erklär jede Änderung in einem Satz."
- "Was hat sich im letzten Update der Doku zu Widgets geändert?"

## Grenzen

- Der Assistent kennt die eingebundenen Dokus und was du ihm gibst, nicht eure Systeme. Er führt nichts aus und testet nichts zur Laufzeit.
- Eigene Erweiterungen und Projektcode stehen nicht in der Doku. Häng sie an, dann arbeitet er damit.
- Code immer selbst lesen, bevor er irgendwo produktiv läuft.
- Keine Passwörter, Zugangsdaten oder Kundendaten in den Chat.

## Mit Claude Code oder Codex

Arbeitest du schon in deinem Repo mit einem Coding Agent, bekommt er dieselben Dokus per MCP, siehe Kapitel "MCP mit Coding Agent". Dann shippt er direkt dort, wo dein Code liegt.
