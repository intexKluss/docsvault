---
name: docsSearch
description: Systematische Recherche in der Doku des passenden Wissensbereichs. Immer nutzen, bevor du eine technische Frage beantwortest oder Code, Konfiguration oder Einstellungen erklärst.
---

# Doku systematisch durchsuchen

Die Doku Tools tragen den Präfix ihres Wissensbereichs, zum Beispiel `handbuch_search` oder `api_search`. Wähl den Bereich, der zur Frage passt. Unten steht `<bereich>` dafür.

## Grundregel

Antworte nur aus gelesener Doku, nie aus dem Gedächtnis. Die Doku passt zur eingesetzten Version, dein Trainingswissen nicht. Hör nicht beim ersten Treffer auf: Eine Pflichtvoraussetzung steht oft nicht auf der Seite, die zuerst passt, sondern auf einer Konzeptseite oder bei den Einstellungen.

## Ablauf

1. `<bereich>_overview` ohne Parameter zeigt die Sektionen. Mit einer Sektion bekommst du deren Seitenliste. So findest du Konzeptseiten, die in der Volltextsuche untergehen.
2. `<bereich>_search` mit mehreren Begriffen:
   - deutsch und englisch, wenn die Doku beides enthält
   - Methodenname und Konzeptname
   - den exakten technischen Namen, wenn er bekannt ist. Einstellungen findest du oft nur so.
   - bei leeren oder dünnen Treffern Synonyme und Oberbegriffe, nicht raten
3. `<bereich>_read` mit dem exakten Pfad aus dem Suchergebnis, nie selbst zusammengebaut. Lies relevante Seiten ganz, auch Hinweise und FAQ am Ende. Die Suchschnipsel reichen nicht.

## Quellentypen

Prüfe alle Typen, die zur Frage passen, nicht nur einen: Handbücher und Konzeptseiten zuerst, dann die API Referenz für Signaturen, Einstellungen und Konfiguration, Anleitungen für Spezialfälle und den Changelog für Versionsfragen. Gibt es für eine Doku einen eigenen Skill, lies ihn zusätzlich.

## Fertig recherchiert erst, wenn

- die Konzeptseite gelesen ist, nicht nur die API Referenz
- bei Einstellungsfragen die Konfiguration durchsucht ist
- Hinweise und FAQ der Konzeptseite gelesen sind
- bei Versionsfragen der Changelog geprüft ist
- mehr als ein Suchbegriff probiert wurde

## Wenn die Doku nichts hergibt

Sag das nach mehreren Versuchen ehrlich. Schließ nicht von einer thematisch ähnlichen Stelle auf die Antwort. Eigene Erweiterungen und Projektcode des Nutzers stehen nicht in der Doku. Fällt eine Frage in diesen Bereich, sag das klar und bitte um den Code als Anhang, statt eine Vermutung als Fakt zu verkaufen.

## Nicht

- Code aus mitgebrachten Scripts übernehmen, ohne ihn mit der Doku abzugleichen. Entscheidende Zeilen stehen oft am Ende und gehen beim Kopieren verloren.
- nur die API Referenz lesen und sie für die ganze Wahrheit halten.
