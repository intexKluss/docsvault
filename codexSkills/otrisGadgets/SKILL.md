---
name: otrisGadgets
description: Für das Bauen, Prüfen und Debuggen von DOCUMENTS Gadgets, also Scripts mit gadgetAPI, registerGadgetAction, getFormInstance, getGentableInstance oder getHTMLInstance, Gentables im Gadget und Gadgets als benutzerdefinierte Aktion. Erst die Doku lesen, dann Code schreiben.
---

# DOCUMENTS Gadgets

## Erst Doku, dann Code

Lies vor jedem Gadget im Gadgets Handbuch die Seiten "Getting started: Hello Gadget", "Aufbau eines Gadgets" und die Seite zur Gadget Konfiguration, dazu die Seite zum jeweiligen Gadgettyp. Die Pfade holst du dir mit `otris_search`. Die API Referenz unter `Scripting/Gadget API/` brauchst du nur für Signaturen. Gleiche mitgebrachten Code immer mit der Doku ab: Die entscheidende Zeile `transfer()` steht am Ende und fehlt beim Kopieren gern.

## Grundgerüst

```js
context.enableModules();
var gadgetAPI = require("gadgetAPI.module.gadgetAPI");

gadgetAPI.registerGadgetAction("show", function () {
  var gadget = gadgetAPI.getFormInstance();
  gadget.setTitle("Titel");
  return gadget;
});

context.returnValue = gadgetAPI.transfer();
```

- `registerGadgetAction` registriert nur. Erst `transfer()` führt die Action aus, die zur `gadgetAction` passt, und gibt das Ergebnis an DOCUMENTS.
- Die Action gibt das Gadget mit `return` zurück und ruft `transfer()` nie selbst auf.
- `context.returnValue = gadgetAPI.transfer();` steht genau einmal, ganz am Ende, auf oberster Ebene. Fehlt die Zeile, läuft das Script ohne Fehler durch, aber keine Action wird ausgeführt: keine Logausgabe, das Gadget bleibt leer.
- Laut Doku muss der Name des Portal Scripts mit `Gadget` beginnen, etwa `GadgetSample_HelloGadget`.
- `require` gibt es ab DOCUMENTS 5.0g. Auf manchen Servern muss es mit `context.enableModules()` als erster Zeile freigeschaltet werden, sonst kommt `require is not defined`. Die Zeile schadet nie, unter documentsOS ist sie nicht mehr nötig.
- Instanzen je Gadgettyp: `getFormInstance`, `getHTMLInstance`, `getGentableInstance`, `getMessageInstance`, `getChartInstance` und weitere, die vollständige Liste steht bei `gadgetAPI` in der API Referenz.

## Formularlayout mit setInLine

`element.setInLine(true)` zieht ein Element in die Zeile des vorigen Elements hoch. Das erste Element einer Reihe bekommt also kein `setInLine`, jedes weitere der Reihe bekommt `setInLine(true)`.

## Gadget einbinden

Die Gadget Konfiguration besteht aus Scriptname und Action, etwa `{gadgetScript: 'GadgetSample_HelloGadget', gadgetAction: 'show'}`.

- Als benutzerdefinierte Aktion am Mappentyp: Aktion vom **Typ Gadget** anlegen, im Reiter **Eigenschaften** eine Eigenschaft `gadgetConfig` mit der Konfiguration als Wert.
- Nicht mit dem Aktionstyp Portalscript verwechseln. Dann läuft das Script ohne Gadget Kontext und bricht ab, etwa mit "Missing gadgetAction".
- Am öffentlichen Ordner ebenfalls über die Eigenschaft `gadgetConfig`, optional mit `gadgetDialog: true` für ein Dialogfenster.

## Gentable: zwei getrennte Wege

Leitquelle ist die Konzeptseite "Gentable" im Gadgets Handbuch, nicht die API Seite. Lies sie ganz, auch die FAQ.

1. **Inline im Mappenformular:** Am Mappentyp die Eigenschaft `gentableDefScriptName` mit dem Namen des Definitionsscripts setzen und zusätzlich `hasInvoicePlugin = true`. Ohne `hasInvoicePlugin` rendert DOCUMENTS die Tabelle nicht und meldet keinen Fehler.
2. **Im Gadget oder als Gadgetfeld:** zwei Actions registrieren.
   - Eine Anzeigeaktion mit `gadgetAPI.getGentableInstance()`, `setStyle("height", "600px")` (ohne Höhe bleibt die Tabelle unsichtbar), `setDefinitionName("name")` (nur ein Cacheschlüssel) und `return`.
   - Die vordefinierte Action `gentableDefinition`, die die XML mit `setDefinition(xmlString)` liefert und das Gadget zurückgibt. `setDefinition` gibt es erst ab DOCUMENTS 6.0.2 und 5.0i HF7.

Die Daten liegen in beiden Fällen in einem Textfeld am Mappentyp ohne Bezeichner, damit es im Formular unsichtbar bleibt. Sein technischer Name ist der, den die Definition als Feld referenziert.

Die Buttonfunktionen `appendNewRow`, `cloneRow`, `deleteRow`, `moveUpRow` und `moveDownRow` sind vordefiniert. Eigene Funktionen und Events registrierst du clientseitig mit `documents.sdk.gentable.gentableRegistry.registerCallback(tableDefName, event, fn)`, erster Parameter ist der Name aus `<table_def>`, nicht der Mappentyp.

Greifen Änderungen an der Gentable nicht, hilft `?cacheEvent=clearAll` am Ende der Browseradresse. Eine Scriptfunktion zum Cache Leeren gibt es dafür nicht.

## Mappenfelder aus einem Gadget speichern

In einer Action, die per `submitForm` läuft, ist `context.file` eine losgelöste Kopie. Lesen geht, aber `setFieldValue` mit `sync()` oder `commit()` meldet `true` und speichert trotzdem nichts. Die Mappe deshalb frisch laden und darauf schreiben:

```js
var file = context.getFileById(context.file.getid());
file.startEdit();
file.setFieldValue("feldName", "wert");
file.commit();
```

`startEdit()` sperrt die Mappe und liefert `false`, wenn sie schon gesperrt ist, etwa weil sie im Browser bearbeitet wird. `commit()` speichert und gibt die Sperre frei, `abort()` verwirft.

## Im Chat

- Schreib das Gadget mit `workspace_write` als Datei in den Arbeitsordner und prüf es danach mit `docsvault_check` über `path`. Behebe gemeldete Fehler und prüf erneut.
- Nenne in der Antwort, was im Manager einzurichten ist (Aktion, `gadgetConfig`, Eigenschaften am Mappentyp, Felder), denn das deckt kein Code ab.
- Erscheint nach einem Klick kein Logeintrag aus der Action, wurde sie nicht ausgeführt. Typische Ursachen: fehlendes `transfer()`, falscher `gadgetAction` Name in der Konfiguration oder Aktionstyp Portalscript statt Gadget.
