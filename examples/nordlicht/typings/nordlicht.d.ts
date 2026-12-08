interface NlUser {
  name: string;
  roles: string[];
}

interface NlRecord {
  readonly id: string;
  readonly type: string;
  getField(name: string): any;
  setField(name: string, value: any): void;
  lock(): boolean;
  save(): boolean;
  unlock(): void;
  getLastError(): string;
}

interface NlField {
  setRequired(required: boolean): NlField;
  setReadonly(readonly: boolean): NlField;
}

interface NlForm {
  addTextField(name: string, label: string, value?: string | null): NlField;
  addTextArea(name: string, label: string, value?: string | null): NlField;
  addButton(action: string, label: string): void;
}

interface NlHtml {
  append(html: string): void;
}

interface NlContext {
  readonly record: NlRecord | null;
  readonly action: string;
  readonly event: string;
  readonly params: { [name: string]: string };
  readonly user: NlUser;
}

interface NlHelpers {
  log(message: string): void;
  cancel(message: string): void;
  getRecord(id: string): NlRecord | null;
  findRecords(type: string, filter: string): NlRecord[];
}

interface NlWidget {
  onAction(name: string, handler: () => void): void;
  createForm(title: string): NlForm;
  createHtml(title: string): NlHtml;
  message(text: string): void;
  render(): string;
}

declare var context: NlContext;
declare var nl: NlHelpers;
declare var widget: NlWidget;
