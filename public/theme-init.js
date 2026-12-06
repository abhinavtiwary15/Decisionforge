(() => {
  let theme;
  try { theme = localStorage.getItem('decisionforge_theme'); } catch { /* Use the device preference. */ }
  document.documentElement.dataset.theme = theme === 'dark' || theme === 'light'
    ? theme
    : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
})();
