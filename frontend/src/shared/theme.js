(() => {
  const themes = ['claro', 'cafe-claro', 'cafe'];
  const root = document.documentElement;
  let theme = 'claro';
  try {
    const stored = localStorage.getItem('tools-theme');
    if (themes.includes(stored)) theme = stored;
  } catch {}
  root.dataset.theme = theme;
  addEventListener('DOMContentLoaded', () => {
    const select = document.querySelector('[data-theme-select]');
    select.value = theme;
    select.addEventListener('change', () => {
      root.classList.add('is-changing-theme');
      root.dataset.theme = select.value;
      void document.body.offsetHeight;
      root.classList.remove('is-changing-theme');
      try { localStorage.setItem('tools-theme', select.value); } catch {}
    });
  });
})();
