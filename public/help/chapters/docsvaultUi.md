# docsvault UI

> **Hinweis:** Alle Beispiele in diesem Kapitel sind erfunden. Die gezeigten Dokus, Versionen, Widgets, Felder und die Scripting API gibt es so nicht. Sie zeigen nur, wie man mit docsvault arbeitet.

docsvault bündelt eure Dokus an einem Ort: als MCP Server für Coding Agents und als Web Chat mit einem KI Assistenten. Der Assistent sucht und liest in den Dokus, schreibt Code als Dateien und prüft ihn.

## Auf einen Blick

![Startseite](./images/uiLanding.png)

Links stehen deine Chats, in der Mitte stellst du deine Frage, darunter siehst du alle eingebundenen Dokus. Oben rechts liegen Statusring, Änderungen, Hilfe, Bug melden und das Theme.

## Dein Browserschlüssel

![Hinweis zum Browserschlüssel](./images/uiKeyNotice.png)

Beim ersten Öffnen legt docsvault einen zufälligen Schlüssel in deinem Browser an. Er ordnet dir deine Chats zu: gleicher Browser, gleiche Chats. Ein anderer Browser oder ein privates Fenster sieht andere Chats, gelöschte Websitedaten nehmen dir den Zugriff auf deine alten Chats.

Ein Login gibt es nicht. Wer deinen Schlüssel kennt, sieht deine Chats und Dateien, deshalb gehören keine Passwörter, Zugangsdaten oder Kundendaten hinein. Chats, die 30 Tage niemand öffnet, räumt docsvault weg.

## Fragen stellen

![Eingabefeld mit zwei Zeilen](./images/uiInput.png)

- **Enter** schickt die Nachricht ab, **Shift+Enter** macht eine neue Zeile.
- Ein Chat pro Thema. Der Assistent merkt sich alles im Chat, ein neues Thema startest du oben links mit dem Plus.
- Schreib so, wie du einen Kollegen fragen würdest. Wie du gute Fragen stellst, steht im Kapitel "How to ship with docsvault".

## Eine Doku gezielt ansprechen

![Dokukarten mit gesetztem Präfix](./images/uiDocCards.png)

Unter dem Eingabefeld steht jede eingebundene Doku als Karte mit Beschreibung und Stand. Ohne weitere Angabe sucht sich der Assistent selbst die passende Doku, bei Fragen über mehrere Produkte auch mehrere.

Willst du gezielt in einer Doku fragen, klick auf ihre Karte. docsvault setzt dann "In intex Scripting API: " vor deine Frage. Du kannst das auch selbst schreiben.

## Schnell oder Gründlich

![Modus Gründlich aktiv](./images/uiSpeed.png)

Der Blitz unten im Eingabefeld steht für **Schnell**, die Lupe für **Gründlich**. Ein Klick wechselt den Modus.

- **Schnell** reicht für die meisten Fragen und antwortet in Sekunden.
- **Gründlich** denkt länger nach und liest mehr. Nimm es für Code, Fehlersuche und Fragen, bei denen viel zusammenspielen muss.

## Dateien anhängen

![Angehängtes Script im Eingabefeld](./images/uiAttach.png)

- **Büroklammer** im Eingabefeld öffnet die Dateiauswahl.
- **Drag and Drop:** Dateien einfach in das Fenster ziehen.
- **Strg+V:** einen Screenshot aus der Zwischenablage direkt einfügen.

Bis zu 10 Dateien pro Nachricht und 10 MB pro Datei. Bilder sieht der Assistent direkt, Textdateien, Scripts, Logs und PDFs liest er. Alles Angehängte landet zusätzlich im Arbeitsordner des Chats.

## Während der Assistent arbeitet

![Arbeitsblock während der Arbeit](./images/uiWorking.png)

Der Block "Arbeitet..." zeigt live, was passiert: Gedanken, gelesene Skills, Suchen, gelesene Seiten, geschriebene Dateien und Prüfungen. Gleiche Schritte stehen gebündelt da, zum Beispiel "5× Gelesen in intex Scripting API".

Mit dem roten Stoppbutton im Eingabefeld brichst du die Antwort ab.

## Nachschieben

![Nachgeschobene Nachricht](./images/uiSteer.png)

Fällt dir während der Arbeit noch etwas ein, schreib es einfach. Der Assistent baut die Nachricht in die laufende Antwort ein, statt neu anzufangen.

## Die fertige Antwort

![Fertige Antwort](./images/uiDone.png)

Am Ende klappt der Arbeitsblock zu und fasst zusammen, wie viele Gedanken und Toolaufrufe es gab, ob etwas fehlschlug und wie lange es dauerte. Darunter stehen geänderte Dateien und die Antwort. Codeblöcke kopierst du mit dem Button darunter.

## Arbeitsschritte im Detail

![Aufgeklappte Arbeitsschritte](./images/uiSteps.png)

Ein Klick auf die Zusammenfassung klappt alle Schritte auf, ein Klick auf einen Schritt zeigt, was genau gesucht, gelesen oder geschrieben wurde.

- **Skill gelesen:** Der Assistent hat eine Anleitung gelesen, etwa wie er systematisch in Dokus sucht.
- **Suche** und **Gelesen** nennen immer die Doku, aus der die Information kommt.
- **Datei geschrieben** und **Code prüfen:** Grün heißt, der Code passt zu den eingebundenen Typings. Rot zeigt die Fehler, die der Assistent normalerweise selbst behebt.
- **Rotes X:** Ein einzelner Schritt ist gescheitert, etwa weil eine Datei noch nicht existierte. Entscheidend ist das Ergebnis am Ende.

## Statusring

![Details des Statusrings](./images/uiUsage.png)

Der Ring oben rechts hat bis zu drei Bögen: den Kontext des offenen Chats, das KI Kontingent der letzten 5 Stunden und das der Woche. Fährst du mit der Maus drüber, siehst du Prozent, Tokens und wann das Kontingent zurückgesetzt wird.

- **Kontext** ist das Gedächtnis des Chats. Wird es voll, fasst docsvault den bisherigen Verlauf automatisch zusammen. Für ein neues Thema ist ein neuer Chat trotzdem besser.
- **Kontingent** teilen sich alle Nutzer dieser docsvault Instanz. Ist es leer, geht es erst nach dem Reset weiter.
- Gelb heißt knapp, rot heißt fast leer.

## Dateien im Arbeitsordner

![Dateileiste mit Arbeitsordner](./images/uiFiles.png)

Jeder Chat hat einen eigenen Arbeitsordner. Der Button ganz rechts oben öffnet ihn, die Zahl daran zeigt, wie viele Dateien drin liegen. Dort liegt alles, was der Assistent schreibt, und alles, was du hochlädst. Über den Pfeil oben lädst du weitere Dateien hoch, insgesamt bis 50 MB pro Chat.

## Dateien ansehen und bearbeiten

![Datei im Viewer](./images/uiViewer.png)

Ein Klick auf eine Datei öffnet den Viewer mit farbigem Code. Oben rechts kannst du die Datei bearbeiten, herunterladen oder schließen. Änderst du eine Datei selbst, liest der Assistent sie vor seiner nächsten Änderung neu ein. Die Breite von Chatliste, Viewer und Dateileiste ziehst du am Rand zurecht.

## Deine Chats

![Chatliste](./images/uiChatList.png)

Links stehen deine Chats nach Datum. Mit dem Stift benennst du einen Chat um, mit dem Papierkorb löschst du ihn samt Dateien. Löschst du einen Chat, während der Assistent arbeitet, bricht docsvault die Antwort sauber ab. Die Leiste klappst du oben links ein und aus.

## Änderungen an den Dokus

![Änderungen einer Doku](./images/uiChanges.png)

Das Uhrsymbol oben rechts öffnet die Änderungen. Wählst du oben eine Doku, siehst du pro Update, welche Seiten neu dazukamen, sich geändert haben oder entfernt wurden. Die Gruppen klappst du einzeln auf, ein Klick auf eine geänderte Seite zeigt den Unterschied Zeile für Zeile. So siehst du schnell, ob ein Update etwas betrifft, mit dem du gerade arbeitest.

## Bug melden

![Bug melden](./images/uiReport.png)

Der Käfer oben rechts öffnet den Bug Report. Beschreib kurz, was passiert ist und was du erwartet hättest. Chatverlauf und Logs gehen automatisch mit, du musst nichts kopieren.

## Hell, dunkel und Hilfe

Mond und Sonne oben rechts wechseln zwischen dunklem und hellem Design, docsvault merkt sich die Wahl. Das Buch öffnet diese Hilfe.
