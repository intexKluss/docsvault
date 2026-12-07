document.documentElement.setAttribute('data-theme', 'dark');
try {
  document.documentElement.setAttribute('data-theme', localStorage.getItem('theme') || 'dark');
  document.documentElement.style.setProperty('--sidebar-width', localStorage.getItem('docsvaultSidebarWidth'));
  document.documentElement.style.setProperty('--files-width', localStorage.getItem('docsvaultFilesWidth'));
  document.documentElement.style.setProperty('--file-viewer-width', localStorage.getItem('docsvaultViewerWidth'));
} catch {
}
