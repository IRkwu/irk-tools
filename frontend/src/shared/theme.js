(() => {
  const FAMILIES = [
    { id: 'salvia', name: 'Salvia', description: 'Verde suave, el de siempre', light: ['#f6f7f3', '#405a35'], dark: ['#141a12', '#9cc283'] },
    { id: 'cafe', name: 'Café', description: 'Tonos cálidos de madera', light: ['#f6efe7', '#8a5532'], dark: ['#211511', '#c78b5b'] },
    { id: 'oceano', name: 'Océano', description: 'Azules fríos y tranquilos', light: ['#f3f6f8', '#2f5f7f'], dark: ['#0f171d', '#7fb6d9'] },
    { id: 'ciruela', name: 'Ciruela', description: 'Morado apagado', light: ['#f7f4f7', '#6d3f6b'], dark: ['#1a1219', '#d39fce'] },
    { id: 'grafito', name: 'Grafito', description: 'Grises neutros, sin color', light: ['#f5f5f4', '#2f2f2d'], dark: ['#121212', '#e4e4e0'] }
  ];
  const MODES = ['claro', 'oscuro', 'sistema'];
  const LEGACY = { claro: ['salvia', 'claro'], 'cafe-claro': ['cafe', 'claro'], cafe: ['cafe', 'oscuro'] };
  const KEYS = { family: 'tools-theme-family', mode: 'tools-theme-mode', legacy: 'tools-theme' };

  function storage() {
    try { return globalThis.localStorage ?? null; } catch { return null; }
  }

  function readChoice(store) {
    const get = key => { try { return store?.getItem(key) ?? null; } catch { return null; } };
    let family = get(KEYS.family);
    let mode = get(KEYS.mode);
    const old = get(KEYS.legacy);
    if (family === null && mode === null && old !== null && Object.hasOwn(LEGACY, old)) [family, mode] = LEGACY[old];
    return {
      family: FAMILIES.some(item => item.id === family) ? family : 'salvia',
      mode: MODES.includes(mode) ? mode : 'sistema'
    };
  }

  function writeChoice(store, choice) {
    try {
      store?.setItem(KEYS.family, choice.family);
      store?.setItem(KEYS.mode, choice.mode);
    } catch {}
  }

  function resolveTheme(choice, prefersDark) {
    const dark = choice.mode === 'oscuro' || (choice.mode === 'sistema' && prefersDark);
    return { theme: `${choice.family}-${dark ? 'oscuro' : 'claro'}`, scheme: dark ? 'dark' : 'light' };
  }

  const root = document.documentElement;
  const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  let choice = readChoice(storage());

  function apply() {
    const { theme, scheme } = resolveTheme(choice, Boolean(media?.matches));
    root.classList.add('is-changing-theme');
    root.dataset.theme = theme;
    root.dataset.scheme = scheme;
    void document.body?.offsetHeight;
    root.classList.remove('is-changing-theme');
  }

  function setChoice(next) {
    choice = { ...choice, ...next };
    writeChoice(storage(), choice);
    apply();
  }

  media?.addEventListener?.('change', () => {
    if (choice.mode === 'sistema') apply();
  });
  apply();
  globalThis.irkTheme = { FAMILIES, MODES, readChoice, resolveTheme, current: () => choice, setChoice };
})();
