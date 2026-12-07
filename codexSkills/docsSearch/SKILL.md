---
name: docsSearch
description: Systematische Recherche in der Doku des gewählten Wissensbereichs. Immer nutzen, bevor du eine technische Frage beantwortest oder Code, Konfiguration oder Eigenschaften erklärst, zum Beispiel zu PortalScripts, Gadgets, Gentables, Mappentypen, Workflows oder Properties.
---

# Doku systematisch durchsuchen

Die Doku Tools tragen den Präfix ihres Wissensbereichs, zum Beispiel `otris_search` oder `squeeze_search`. Wähl den Bereich, der zur Frage passt. Unten steht `<bereich>` dafür.

## Grundregel

Antworte nur aus gelesener Doku, nie aus dem Gedächtnis. Die Doku passt zur installierten Version, dein Trainingswissen nicht. Hör nicht beim ersten Treffer auf: Eine Pflichtvoraussetzung steht oft nicht auf der Seite, die zuerst passt, sondern auf einer Konzeptseite oder bei den Eigenschaften.

## Ablauf

1. `<bereich>_overview` ohne Parameter zeigt die Sektionen. Mit einer Sektion bekommst du deren Seitenliste. So findest du Konzeptseiten, die in der Volltextsuche untergehen.
2. `<bereich>_search` mit mehreren Begriffen:
   - deutsch und englisch, etwa Mappentyp und filetype, Eigenschaft und property, Aufteilung und split
   - Methodenname und Konzeptname, etwa `setDefinition` und Gentable Gadget
   - den exakten technischen Namen, wenn er bekannt ist, etwa `hasInvoicePlugin`. Eigenschaften findest du oft nur so.
   - bei leeren oder dünnen Treffern Synonyme und Oberbegriffe, nicht raten
3. `<bereich>_read` mit dem exakten Pfad aus dem Suchergebnis, nie selbst zusammengebaut. Lies relevante Seiten ganz, auch Hinweise und FAQ am Ende. Die Suchschnipsel reichen nicht.

## Quellentypen der otris Doku

Prüfe immer alle Typen, die zur Frage passen, nicht nur einen:

1. **Handbücher und Konzeptseiten** unter `Handbücher/`: Ablauf, Begründung, vollständige Beispiele, FAQ. Immer zuerst, hier stehen Pflichtschritte, die in der API Referenz fehlen.
2. **API Referenz** unter `Scripting/` (Portalscript API, Gadget API, Documents Client SDK): Signaturen und Parameter. Sie sagt, was es gibt, aber oft nicht Reihenfolge und Voraussetzungen.
3. **Eigenschaften** unter `Properties/`, je Objekt eine Seite, etwa `DlcFile` für Mappentypen und `DlcField` für Felder. Wird am häufigsten vergessen. Klingt eine Frage nach "irgendwo muss man etwas einstellen", hier suchen.
4. **HowTos** unter `HowTos/`: Rezepte für Spezialfälle.
5. **Module** wie `otrLogger` oder `otrTest` und die Script Extensions API.
6. **Changelogs** für die Frage, ab welcher Version es etwas gibt.

## Fertig recherchiert erst, wenn

- die Konzeptseite gelesen ist, nicht nur die API Referenz
- bei Einstellungsfragen die Eigenschaften durchsucht sind
- Hinweise und FAQ der Konzeptseite gelesen sind
- bei Versionsfragen der Changelog geprüft ist
- mehr als ein Suchbegriff probiert wurde

## Wenn die Doku nichts hergibt

Sag das nach mehreren Versuchen ehrlich. Schließ nicht von einer thematisch ähnlichen Stelle auf die Antwort. Die otris Doku beschreibt den Standard von DOCUMENTS. Firmeneigene Erweiterungen wie Toolbox Funktionen, eigene Module oder kundenspezifische Scripts stehen dort nicht. Fällt eine Frage in diesen Bereich, sag das klar, statt eine Vermutung als Fakt zu verkaufen.

## Nicht

- Code aus mitgebrachten Scripts übernehmen, ohne ihn mit der Doku abzugleichen. Entscheidende Zeilen stehen oft am Ende und gehen beim Kopieren verloren.
- nur die API Referenz lesen und sie für die ganze Wahrheit halten.
