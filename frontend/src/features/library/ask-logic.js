import { clock } from '../../shared/time.js';
import { plural, shortDate } from './library-logic.js';

export const NEW_CONVERSATION_TITLE = 'Conversación nueva';
export const ASK_SUGGESTIONS = ['Resume el catálogo', '¿Qué temas se repiten?', '¿Qué decisiones se tomaron?', '¿Qué se dijo sobre la entrega?'];
const CITATION = /\[(\d+)\]/g;
const CLOCK = String.raw`\d{1,2}:\d{2}(?::\d{2})?`;
const MARK = new RegExp(String.raw`\[(\d+)\]|\((${CLOCK}(?:,\s*${CLOCK})*)\)`, 'g');

export function createLineReader() {
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    push(chunk, done = false) {
      buffer += chunk ? decoder.decode(chunk, { stream: !done }) : decoder.decode();
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop();
      return lines.filter(line => line.trim()).map(line => JSON.parse(line));
    }
  };
}

export function clockSeconds(text) {
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

function momentSource(matches, index, text, numbers) {
  for (const next of matches.slice(index + 1)) {
    const between = text.slice(matches[index].index, next.index);
    if (/[.!?\n]/.test(between)) break;
    if (next[1] && numbers.has(Number(next[1]))) return Number(next[1]);
  }
  return numbers.size === 1 ? [...numbers][0] : null;
}

export function answerParts(text, numbers) {
  const parts = [];
  const add = part => {
    const previous = parts.at(-1);
    if (part.text !== undefined && previous?.text !== undefined) previous.text += part.text;
    else parts.push(part);
  };
  const matches = [...text.matchAll(MARK)];
  let last = 0;
  matches.forEach((match, index) => {
    let pieces;
    if (match[1]) {
      const n = Number(match[1]);
      if (!numbers.has(n)) return;
      pieces = [{ cite: n }];
    } else {
      const n = momentSource(matches, index, text, numbers);
      if (n === null) return;
      pieces = match[2].split(/(,\s*)/).map((piece, position) =>
        (position % 2 ? { text: piece } : { moment: piece, n, start: clockSeconds(piece) }));
      pieces = [{ text: '(' }, ...pieces, { text: ')' }];
    }
    if (match.index > last) add({ text: text.slice(last, match.index) });
    pieces.forEach(add);
    last = match.index + match[0].length;
  });
  if (last < text.length) add({ text: text.slice(last) });
  return parts;
}

export function citedSources(text, sources) {
  const cited = new Set([...text.matchAll(CITATION)].map(match => Number(match[1])));
  return sources.filter(source => cited.has(source.n));
}

export const sourceTime = source => clock(source.start_s);

export function relativeTime(iso, now = new Date()) {
  const date = new Date(iso);
  const minutes = Math.floor((now - date) / 60000);
  if (minutes < 1) return 'Ahora';
  if (minutes < 60) return `Hace ${minutes} min`;
  if (date.toDateString() === now.toDateString()) return `Hace ${Math.floor(minutes / 60)} h`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Ayer';
  return shortDate(iso);
}

export function threadRowMeta(conversation, now = new Date()) {
  const questions = conversation.questions ? plural(conversation.questions, 'pregunta', 'preguntas') : 'Sin preguntas';
  return `${relativeTime(conversation.updated_at, now)} · ${questions}`;
}

export function threadMeta(conversation, total, now = new Date()) {
  return `${threadRowMeta(conversation, now)} · ${plural(total, 'conversación', 'conversaciones')}`;
}

export function askStatus(status) {
  if (!status) return { tone: 'idle', model: null, text: 'Revisando Ollama…' };
  if (!status.reachable) return { tone: 'off', model: null, text: 'No se pudo conectar con Ollama. Ábrelo y vuelve a intentar.' };
  if (status.models_missing.length) {
    const model = status.models_missing[0];
    return { tone: 'off', model: null, text: `Falta el modelo ${model}. Instálalo con: ollama pull ${model}` };
  }
  if (status.pending) {
    const rest = status.ready
      ? `Mientras tanto, las respuestas usan ${status.ready === 1 ? 'la otra' : `las otras ${status.ready}`}.`
      : 'Las preguntas estarán disponibles al terminar.';
    return { tone: 'idle', model: null, text: `Preparando ${plural(status.pending, 'transcripción', 'transcripciones')}… ${rest}` };
  }
  if (!status.ready) return { tone: 'idle', model: null, text: 'Este catálogo todavía no tiene transcripciones.' };
  const summaries = status.summaries;
  const failed = summaries?.failed ?? 0;
  const progress = summaries?.pending ? ` · resúmenes ${summaries.ready} de ${summaries.ready + summaries.pending + failed}` : '';
  const broken = failed ? ` · ${failed === 1 ? '1 resumen falló' : `${failed} resúmenes fallaron`}` : '';
  return { tone: 'on', model: status.model, text: ` · ${plural(status.ready, 'transcripción lista', 'transcripciones listas')}${progress}${broken}` };
}

export function remainingText(seconds) {
  if (seconds === null) return 'Calculando el tiempo…';
  if (seconds < 90) return `quedan unos ${Math.max(5, Math.round(seconds / 5) * 5)} s`;
  return `quedan unos ${Math.max(2, Math.round(seconds / 60))} min`;
}

export function estimateSeconds(first, now) {
  if (!first || first.title !== now.title) return null;
  const gained = now.percent - first.percent;
  const elapsed = now.at - first.at;
  if (gained <= 0 || elapsed < 3000) return null;
  return ((100 - now.percent) * elapsed) / gained / 1000;
}

export function askProgress(status, seconds) {
  if (!status?.progress || askStatus(status).tone === 'off') return null;
  const { percent, title, paused, stage } = status.progress;
  if (paused) {
    return { percent, paused: true, text: 'En pausa mientras se transcribe un audio.', detail: 'Sigue cuando termine la transcripción.' };
  }
  const summarizing = stage === 'summary';
  const pending = summarizing ? status.summaries?.pending ?? 1 : status.pending;
  const text = summarizing
    ? `Resumiendo ${plural(pending, 'transcripción', 'transcripciones')} para preguntas generales…`
    : askStatus(status).text;
  const detail = pending > 1 ? `${title} · luego ${pending - 1} más` : remainingText(seconds);
  return { percent, paused: false, text, detail };
}

export function askScope(total, catalogName) {
  const target = total === 1 ? 'la transcripción' : `las ${total.toLocaleString('es-CL')} transcripciones`;
  return `Busca en ${target} de ${catalogName}. Las preguntas generales usan un resumen de cada una.`;
}

export function scopeNote(scope) {
  if (!scope) return null;
  const failed = scope.failed ?? 0;
  const pending = scope.total - scope.used - failed;
  if (pending <= 0 && failed <= 0) return `Con todo el catálogo · ${plural(scope.total, 'transcripción', 'transcripciones')}`;
  const head = `Con ${scope.used} de ${scope.total} transcripciones`;
  if (failed <= 0) {
    const others = pending === 1 ? 'la otra aún se está preparando' : `las otras ${pending} aún se están preparando`;
    return `${head} · ${others}.`;
  }
  const lost = failed === 1 ? '1 no se pudo resumir' : `${failed} no se pudieron resumir`;
  if (pending <= 0) return `${head} · ${lost}.`;
  const waiting = pending === 1 ? '1 aún se está preparando' : `${pending} aún se están preparando`;
  return `${head} · ${waiting} y ${lost}.`;
}

export function pendingText(pending, catalogName) {
  if (pending.stage) return `${pending.stage}…`;
  if (pending.scope) {
    const target = pending.scope.used === 1 ? 'la transcripción' : `las ${pending.scope.used.toLocaleString('es-CL')} transcripciones`;
    return `Leyendo ${target} de ${catalogName}…`;
  }
  return `Buscando en ${catalogName}…`;
}
