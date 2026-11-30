var SANITIZE_OPTIONS = {
  ALLOWED_URI_REGEXP: /^(?:https?|mailto|tel|#|\/|\.\/|\.\.\/)/i,
  FORBID_TAGS: ['svg', 'math', 'form', 'iframe', 'object', 'embed'],
  FORBID_ATTR: ['style'],
  ADD_ATTR: ['target', 'rel'],
};

export function renderMarkdown(markdown, markedParser, sanitizer) {
  var renderer = new markedParser.Renderer();
  renderer.html = escapeHtml;

  var html = markedParser.parse(markdown, { renderer: renderer });
  return sanitizer.sanitize(html, SANITIZE_OPTIONS);
}

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
