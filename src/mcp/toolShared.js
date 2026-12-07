export var READONLY_TOOL = { readOnlyHint: true, openWorldHint: false };

export function textContent(text) {
  return { content: [{ type: 'text', text }] };
}
