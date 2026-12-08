# docsvault: Konventionen

## Frontend

- **Header:** Jede Seite hat genau ein `<header class="app-header">`, 56 px hoch (`--header-height`). Links steht der Seitenleistenbutton, wenn die Seite eine einklappbare Seitenleiste hat, dann Logo und "docsvault". Rechts stehen nur Iconbuttons in dieser Reihenfolge: Statusring, Neuer Chat, Änderungen, Hilfe, Bug melden, Theme, Dateien oder Zurück zum Chat. Änderungen und Hilfe stehen auf jeder Seite, nur die aktuelle Seite lässt ihren eigenen weg. Sonst lässt eine Seite weg, was sie nicht braucht. Suche, Filter, Auswahl und Inhaltsverzeichnis gehören in den Seiteninhalt.
- **Variablen:** Abstände, Radien, Schriftgrößen und Höhen kommen aus `:root` in `style.css`: `--space-xs` bis `--space-xl`, `--radius-sm` bis `--radius-lg`, `--font-xs` bis `--font-xl`, `--control-height`, `--icon-size` und `--header-height`. Neue Regeln schreiben dafür keine Pixelwerte.
- **Controls:** Iconbuttons, `.overlay-btn`, `.select` und `.search-box` sind `--control-height` hoch und haben den Radius `--radius-md`.
- **Buttons:** entweder `.icon-btn` mit Icon, `aria-label` und gleichem `title` oder ein Primärbutton `.overlay-btn.primary`, höchstens einer pro Ansicht. Text hat nur der Abbrechen Button im Dialog. Der Statusring zeigt statt `title` sein Popover.
- **Dialoge:** Ein Dialog hat `role="dialog"`, genau einen Primärbutton und daneben links einen schlichten Abbrechen Button `.overlay-btn`. Ein Hinweis, den man nur bestätigt, ist kein Dialog und hat nur den Primärbutton.
- **Icons:** nur die `SVG_` Konstanten aus `public/chat/icons.js`, in HTML per `data-icon`, eingesetzt von `initPage()` aus `public/chat/page.js`. Fehlt ein Icon, kommt es dort dazu. Keine eigenen Icon SVGs in HTML oder anderen Modulen, nur der Statusring zeichnet seine Bögen selbst.
- **API:** Requests auf `/api` nur über `apiFetch` und den Token nur über `setApiToken` aus `public/chat/api.js`. Kein eigenes `fetch` mit Token und kein eigener Zugriff auf `sessionStorage`.
- **Auswahl:** Zwei Zustände sind ein Toggle `.icon-btn` mit `aria-pressed`, festem `aria-label` und einem `title`, der den aktuellen Zustand nennt, etwa Schnell und Gründlich. Ab drei Werten ein `<select class="select">` oder eine Liste. Keine Pills und keine Segmentleisten.
- **Theme:** Hell und dunkel nur über die Variablen in `:root` und `:root[data-theme='light']`, dort steht auch `color-scheme`. Keine Farbwerte in Regeln und keine Regeln nur für ein Theme. Den Theme Button verdrahtet `initPage()`.
- **Doppeltes:** Was mehrere Seiten brauchen, steht einmal in `style.css` oder in einem Modul unter `public/chat/`. Seiten CSS enthält nur, was es nur auf dieser Seite gibt.
