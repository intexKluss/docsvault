---
name: codeStyle
description: Wie du Code schreibst und vor dem Abgeben prüfst. Immer lesen, bevor du Code schreibst oder änderst.
---

# Code schreiben

Der beste Code ist der, den man nicht schreiben muss. Löse die ganze Aufgabe mit so wenig neuem Code wie möglich.

## Vorher

- Hat der Nutzer eigenen Code angehängt oder liegt Projektcode im Arbeitsordner, lies ihn zuerst. Seine Konventionen gehen vor: Namen, Einrückung, `var` oder `let`, Aufbau der Dateien.
- Kläre, was die Doku liefert: Rückgabewerte, leere Werte, Pflichtschritte. Schreib keinen Code gegen eine geratene API.

## Aufbau

- Der Hauptablauf steht oben und liest sich von oben nach unten. Hilfsfunktionen stehen darunter, in der Reihenfolge, in der sie aufgerufen werden.
- Abbruchfälle früh mit Guard Clause und `return`, statt tief verschachteltem `if` und `else`.
- Eine Funktion entsteht erst, wenn derselbe Code öfter als zweimal gebraucht wird. Vorher bleibt er im Ablauf.
- Keine Optionen, Wrapper, Konfigurationen oder Abstraktionen, die niemand verlangt hat.
- Fehlerbehandlung nur an echten Grenzen: Nutzereingaben, externe Dienste, Speichern. Keine Prüfungen für Fälle, die laut Doku nicht auftreten können.
- Zwischenergebnisse einmal berechnen und weiterreichen, nichts doppelt laden oder bauen.

## Lesbarkeit

- Namen sagen, was drin ist: `rechnung`, `freigabeStufe`, `fehlerText`, nicht `data`, `tmp` oder `x`.
- Eine Zeile macht eine Sache. Keine verschachtelten Ternarys, keine Einzeiler, die man erst entschlüsseln muss.
- Keine Kommentare, die beschreiben, was der Code tut. Ein Kommentar nur, wenn ein Warum sonst wirklich nicht zu verstehen ist, dann eine kurze Zeile.
- Nutzertexte in der Sprache der Anwendung, mit echten Umlauten.

## Vor dem Abgeben

Lies deinen Code einmal komplett und frag bei jeder Zeile:

- Braucht es diese Zeile wirklich, oder geht es ohne?
- Steht dasselbe schon an anderer Stelle?
- Versteht ein Kollege sie ohne Erklärung?
- Passt sie zur Doku und zu den Konventionen des Nutzers?

Was die Prüfung nicht besteht, fliegt raus oder wird vereinfacht. Danach `docsvault_check`, falls Typings eingebunden sind.
