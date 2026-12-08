interface Benutzer {
  name: string;
  rollen: string[];
}

interface Beleg {
  readonly id: string;
  readonly typ: string;
  getField(name: string): any;
  setField(name: string, wert: any): void;
  lock(): boolean;
  save(): boolean;
  unlock(): void;
  getLastError(): string;
}

interface Feld {
  setRequired(pflicht: boolean): Feld;
  setReadonly(nurLesen: boolean): Feld;
}

interface Formular {
  addTextField(name: string, label: string, wert?: string | null): Feld;
  addTextArea(name: string, label: string, wert?: string | null): Feld;
  addButton(action: string, label: string): void;
}

interface Anzeige {
  append(html: string): void;
}

interface ScriptContext {
  readonly beleg: Beleg | null;
  readonly action: string;
  readonly event: string;
  readonly params: { [name: string]: string };
  readonly user: Benutzer;
}

interface P2pHelfer {
  log(text: string): void;
  cancel(text: string): void;
  getBeleg(id: string): Beleg | null;
  findBelege(typ: string, filter: string): Beleg[];
}

interface WidgetApi {
  onAction(name: string, handler: () => void): void;
  createForm(titel: string): Formular;
  createHtml(titel: string): Anzeige;
  message(text: string): void;
  render(): string;
}

declare var context: ScriptContext;
declare var p2p: P2pHelfer;
declare var widget: WidgetApi;
