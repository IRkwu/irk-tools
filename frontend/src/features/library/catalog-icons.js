import { registerIcons } from '../../shared/dom.js';

export const ICON_CATEGORIES = [
  { id: 'general', label: 'General', icons: [
    ['folder', 'Carpeta', 'archivo documentos general', '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'],
    ['box', 'Caja', 'archivo guardar varios', '<path d="M4 8h16v12H4z"/><path d="M2.5 4h19v4h-19zM10 12h4"/>'],
    ['star', 'Estrella', 'favorito importante', '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z"/>'],
    ['heart', 'Corazón', 'favorito personal amor', '<path d="M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z"/>'],
    ['flag', 'Bandera', 'meta prioridad', '<path d="M5 21V4M5 4c4-2 7 2 14 0v10c-7 2-10-2-14 0"/>'],
    ['tag', 'Etiqueta', 'categoria precio', '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9Z"/><circle cx="8" cy="8" r="1.4"/>'],
    ['bookmark', 'Marcador', 'guardar lectura', '<path d="M6 3h12v18l-6-4-6 4Z"/>'],
    ['pin', 'Ubicación', 'lugar mapa direccion', '<path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/>'],
    ['bell', 'Campana', 'aviso recordatorio', '<path d="M6 10a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 16 6 10Z"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>'],
    ['bulb', 'Idea', 'ampolleta inspiracion proyecto', '<path d="M9 18h6M10 21h4"/><path d="M8.5 14.5a6.5 6.5 0 1 1 7 0c-.7.6-1 1.4-1 2.5h-5c0-1.1-.3-1.9-1-2.5Z"/>']
  ] },
  { id: 'trabajo', label: 'Trabajo', icons: [
    ['briefcase', 'Maletín', 'trabajo reunion reuniones oficina', '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>'],
    ['calendar', 'Calendario', 'fecha agenda reunion reuniones', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/>'],
    ['clock', 'Reloj', 'tiempo hora', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>'],
    ['chart', 'Gráfico', 'datos ventas informe', '<path d="M4 4v16h16"/><path d="M8 16v-4M13 16V8M18 16v-6"/>'],
    ['target', 'Objetivo', 'diana meta', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'],
    ['clipboard', 'Portapapeles', 'lista tareas acta', '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2H9ZM9 12h6M9 16h4"/>'],
    ['mail', 'Correo', 'mensaje email', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'],
    ['building', 'Edificio', 'empresa oficina cliente', '<path d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17M3 21h18M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-5h4v5"/>'],
    ['coin', 'Moneda', 'dinero finanzas presupuesto', '<circle cx="12" cy="12" r="9"/><path d="M15 8.5c-.7-.9-1.8-1.5-3-1.5-1.7 0-3 1-3 2.4C9 13 15 11 15 14.6c0 1.4-1.3 2.4-3 2.4-1.2 0-2.3-.6-3-1.5M12 5.5V7M12 17v1.5"/>'],
    ['presentation', 'Presentación', 'charla clase pizarra', '<path d="M3 4h18M5 4v11h14V4M12 15v3M8 21l4-3 4 3"/>']
  ] },
  { id: 'estudio', label: 'Estudio', icons: [
    ['book', 'Libro', 'tesis lectura estudio', '<path d="M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2Z"/><path d="M4 20a2 2 0 0 0 2 1h14v-3M9 8h7"/>'],
    ['graduation', 'Graduación', 'tesis universidad clase', '<path d="m2 9 10-5 10 5-10 5Z"/><path d="M6 11.5V16c0 1.2 2.7 3 6 3s6-1.8 6-3v-4.5M22 9v6"/>'],
    ['pencil', 'Lápiz', 'escribir notas', '<path d="m4 20 1-4L16 5a2.1 2.1 0 0 1 3 3L8 19Z"/><path d="m14 7 3 3"/>'],
    ['notes', 'Documento', 'apuntes texto tesis', '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 16h7"/>'],
    ['flask', 'Laboratorio', 'ciencia quimica experimento', '<path d="M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9"/>'],
    ['atom', 'Átomo', 'ciencia fisica', '<circle cx="12" cy="12" r="1.5"/><ellipse cx="12" cy="12" rx="10" ry="4"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)"/>'],
    ['globe', 'Mundo', 'internacional geografia', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3Z"/>'],
    ['calculator', 'Calculadora', 'matematica numeros', '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>'],
    ['language', 'Idiomas', 'traduccion ingles', '<path d="M4 5h9M8.5 3v2c0 4-2 7-4.5 9M6 9c1 2.5 3 4.5 6 5.5"/><path d="m12 21 4.5-10 4.5 10M13.5 18h6"/>'],
    ['scale', 'Balanza', 'derecho ley legal', '<path d="M12 3v18M7 21h10M5 7h14M5 7l-3 7a3.5 3.5 0 0 0 6 0ZM19 7l-3 7a3.5 3.5 0 0 0 6 0Z"/>']
  ] },
  { id: 'juegos', label: 'Juegos', icons: [
    ['dice', 'Dado', 'rol gunrpg campaña juego', '<path d="m12 2 8.5 5v10L12 22l-8.5-5V7Z"/><path d="m12 7 4.5 8h-9Z"/><path d="M12 2v5M3.5 7l4 8M20.5 7l-4 8M7.5 15l4.5 7 4.5-7"/>'],
    ['gamepad', 'Control', 'videojuego consola', '<path d="M7 7h10a5 5 0 0 1 4.8 3.6l1 4a3 3 0 0 1-5.3 2.5L15.5 15h-7l-2 2.1a3 3 0 0 1-5.3-2.5l1-4A5 5 0 0 1 7 7Z"/><path d="M8 10v3M6.5 11.5h3M15.5 11h.01M18 12.5h.01"/>'],
    ['crosshair', 'Mira', 'gunrpg disparo armas shooter', '<circle cx="12" cy="12" r="8"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>'],
    ['sword', 'Espada', 'rol fantasia combate', '<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6M16 16l4 4M19 21l2-2"/>'],
    ['shield', 'Escudo', 'defensa seguridad', '<path d="M12 3 5 6v5c0 5 3 8.5 7 10 4-1.5 7-5 7-10V6Z"/>'],
    ['crown', 'Corona', 'rey campaña', '<path d="m3 8 4.5 4L12 5l4.5 7L21 8l-2 11H5Z"/>'],
    ['map', 'Mapa', 'aventura campaña viaje', '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3Z"/><path d="M9 3v15M15 6v15"/>'],
    ['castle', 'Castillo', 'fantasia reino', '<path d="M4 21V8h3v2h3V8h4v2h3V8h3v13Z"/><path d="M10 21v-5a2 2 0 0 1 4 0v5"/>'],
    ['potion', 'Poción', 'magia rol', '<path d="M10 3h4M11 3v5a7 7 0 1 0 2 0V3"/><path d="M6 15h12"/>'],
    ['skull', 'Calavera', 'terror enemigo', '<path d="M12 3a8 8 0 0 0-5 14.2V20h10v-2.8A8 8 0 0 0 12 3Z"/><path d="M10 20v-2M14 20v-2"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/>'],
    ['ghost', 'Fantasma', 'terror misterio', '<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.3-2-2.4 2-2.3-2-2.3 2-2.4-2Z"/><path d="M9.5 10h.01M14.5 10h.01"/>'],
    ['trophy', 'Trofeo', 'torneo victoria', '<path d="M8 4h8v6a4 4 0 0 1-8 0Z"/><path d="M8 6H4v2a4 4 0 0 0 4 4M16 6h4v2a4 4 0 0 1-4 4M12 14v4M8 21h8M10 18h4"/>']
  ] },
  { id: 'audio', label: 'Audio y video', icons: [
    ['mic', 'Micrófono', 'entrevista voz grabacion', '<path d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'],
    ['podcast', 'Podcast', 'programa emision', '<circle cx="12" cy="11" r="2"/><path d="M12 13v8M7.8 15.2a6 6 0 1 1 8.4 0M5 18a10 10 0 1 1 14 0"/>'],
    ['headphones', 'Audífonos', 'escuchar musica', '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="2.5" y="14" width="5" height="7" rx="1.5"/><rect x="16.5" y="14" width="5" height="7" rx="1.5"/>'],
    ['music', 'Música', 'cancion nota', '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'],
    ['wave', 'Onda', 'audio sonido', '<path d="M3 12h.01M7 8v8M11 4v16M15 7v10M19 10v4"/>'],
    ['speaker', 'Parlante', 'volumen sonido', '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5Z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>'],
    ['radio', 'Radio', 'programa emision', '<rect x="3" y="8" width="18" height="13" rx="2"/><path d="m7 8 10-5"/><circle cx="8.5" cy="14.5" r="2.5"/><path d="M14.5 12.5h3M14.5 16.5h3"/>'],
    ['video', 'Video', 'grabacion clase', '<rect x="2.5" y="6" width="13" height="12" rx="2"/><path d="m15.5 10.5 6-3.5v10l-6-3.5"/>'],
    ['film', 'Película', 'cine serie', '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v16M16 4v16M3 9h5M3 15h5M16 9h5M16 15h5"/>'],
    ['tv', 'Televisión', 'programa serie', '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="m8 2 4 4 4-4M8 22h8"/>'],
    ['camera', 'Cámara', 'foto', '<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/>']
  ] },
  { id: 'personas', label: 'Personas', icons: [
    ['user', 'Persona', 'perfil entrevista', '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'],
    ['users', 'Grupo', 'equipo reunion reuniones personas', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>'],
    ['chat', 'Conversación', 'charla mensaje', '<path d="M21 12a8 8 0 0 1-11.7 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>'],
    ['phone', 'Llamada', 'telefono', '<path d="M5 3h3.5l1.7 4.5-2.2 1.7a13 13 0 0 0 6.8 6.8l1.7-2.2 4.5 1.7V19a2 2 0 0 1-2.2 2A17 17 0 0 1 3 5.2 2 2 0 0 1 5 3Z"/>'],
    ['smile', 'Sonrisa', 'amigos feliz', '<circle cx="12" cy="12" r="9"/><path d="M8 14a4.5 4.5 0 0 0 8 0M9 9.5h.01M15 9.5h.01"/>'],
    ['medical', 'Salud', 'medico terapia hospital', '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>'],
    ['gift', 'Regalo', 'cumpleaños evento', '<rect x="3" y="9" width="18" height="4"/><path d="M5 13v8h14v-8M12 9v12M12 9S10.5 3 7.5 4.5 9 9 12 9ZM12 9s1.5-6 4.5-4.5S15 9 12 9Z"/>']
  ] },
  { id: 'lugares', label: 'Lugares', icons: [
    ['home', 'Casa', 'hogar familia', '<path d="m3 11 9-8 9 8"/><path d="M5 9.5V21h14V9.5M10 21v-6h4v6"/>'],
    ['car', 'Auto', 'viaje transporte', '<path d="M4 16v-3l2-6a2 2 0 0 1 1.9-1.4h8.2A2 2 0 0 1 18 7l2 6v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1ZM4.5 12.5h15"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/>'],
    ['plane', 'Avión', 'viaje vuelo enviar', '<path d="M21 3 3 10.5l7 3 3 7Z"/><path d="m10 13.5 4-4"/>'],
    ['bike', 'Bicicleta', 'deporte', '<circle cx="6" cy="16.5" r="3.5"/><circle cx="18" cy="16.5" r="3.5"/><path d="M6 16.5 10 9h5l3 7.5M10 9l3.5 7.5H6M14 5h2l-1 4"/>'],
    ['tree', 'Árbol', 'naturaleza bosque', '<path d="M12 21v-6M12 3l6 7h-3l4 5H5l4-5H6Z"/>'],
    ['leaf', 'Hoja', 'naturaleza ambiente', '<path d="M5 19C4 10 10 4 20 4c0 10-6 16-15 15ZM5 19l8-8"/>'],
    ['mountain', 'Montaña', 'naturaleza trekking', '<path d="m2 20 7-12 4 6 2.5-3.5L22 20Z"/><path d="m7.5 10.5 1.5 1.5 1.5-1.5"/>'],
    ['sun', 'Sol', 'dia clima', '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>'],
    ['moon', 'Luna', 'noche sueño', '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z"/>'],
    ['coffee', 'Café', 'pausa conversacion', '<path d="M4 9h13v7a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4ZM17 11h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12 3v3"/>'],
    ['food', 'Comida', 'cocina receta restaurante', '<path d="M6 3v7a2 2 0 0 0 4 0V3M8 3v18M17 3c-2 1.5-3 4-3 7 0 2 1 3 3 3v8"/>'],
    ['paw', 'Mascota', 'animal perro gato', '<circle cx="6" cy="11" r="1.8"/><circle cx="10" cy="6.5" r="1.8"/><circle cx="14.5" cy="6.5" r="1.8"/><circle cx="18.5" cy="11" r="1.8"/><path d="M12 12c-2.5 0-5 3-5 5.5C7 19.5 8.5 20 10 19.5c1.3-.4 2.7-.4 4 0 1.5.5 3 0 3-2 0-2.5-2.5-5.5-5-5.5Z"/>']
  ] }
];

export const CATALOG_ICONS = ICON_CATEGORIES.flatMap(category => category.icons.map(([id, label, keywords, path]) => ({
  id,
  label,
  keywords,
  path,
  category: category.id
})));

export const catalogIconPaths = Object.fromEntries(CATALOG_ICONS.map(item => [item.id, item.path]));

registerIcons(catalogIconPaths);

const iconsById = new Map(CATALOG_ICONS.map(item => [item.id, item]));
const fold = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const catalogIconLabel = id => iconsById.get(id)?.label ?? 'Carpeta';

export function iconSections(query = '', category = 'all') {
  const needle = fold(query.trim());
  return ICON_CATEGORIES
    .filter(item => needle || category === 'all' || item.id === category)
    .map(item => ({
      id: item.id,
      label: item.label,
      icons: CATALOG_ICONS.filter(icon => icon.category === item.id && (!needle || fold(`${icon.label} ${icon.keywords}`).includes(needle)))
    }))
    .filter(section => section.icons.length);
}
