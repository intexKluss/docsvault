document.documentElement.setAttribute('data-theme', 'dark');
try {
  document.documentElement.setAttribute('data-theme', localStorage.getItem('theme') || 'dark');
} catch {
}
