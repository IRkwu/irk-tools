import { parseTime } from './media.js';
import { formatTimecode } from './trim-logic.js';

export const TIMECODE_MASK = '00:00:00.000';
const MAX_SECONDS = 359999.999;
const SEPARATORS = new Set([2, 5, 8]);
const TENS_LIMITED = new Set([3, 6]);
const HISTORY_LIMIT = 100;
const PASTE_INPUT_TYPES = new Set(['insertFromPaste', 'insertFromDrop', 'insertReplacementText']);
const SEGMENTS = [
  { to: 2, seconds: 3600 },
  { to: 5, seconds: 60 },
  { to: 8, seconds: 1 },
  { to: 12, seconds: 0.001 }
];

function digitAt(index, direction) {
  let position = index;
  while (SEPARATORS.has(position)) position += direction;
  return position;
}

export function normalizeTimecode(text) {
  return /^\d{2}:[0-5]\d:[0-5]\d\.\d{3}$/.test(text) ? text : TIMECODE_MASK;
}

export function clampedTimecode(seconds, max = Infinity) {
  const limit = Math.min(max, MAX_SECONDS);
  return formatTimecode(Math.min(Math.max(0, seconds), limit));
}

export function typeDigit(text, caret, digit) {
  const value = normalizeTimecode(text);
  const position = digitAt(caret, 1);
  if (position >= value.length) return { text: value, caret: value.length };
  if (TENS_LIMITED.has(position) && Number(digit) > 5) return { text: value, caret: position };
  return { text: value.slice(0, position) + digit + value.slice(position + 1), caret: digitAt(position + 1, 1) };
}

export function eraseDigits(text, from, to) {
  const characters = [...normalizeTimecode(text)];
  for (let index = from; index < to; index += 1) if (!SEPARATORS.has(index)) characters[index] = '0';
  return { text: characters.join(''), caret: from };
}

export function eraseBackward(text, caret) {
  if (caret <= 0) return { text: normalizeTimecode(text), caret: 0 };
  const position = digitAt(caret - 1, -1);
  return eraseDigits(text, position, position + 1);
}

export function eraseForward(text, caret) {
  const position = digitAt(caret, 1);
  if (position >= TIMECODE_MASK.length) return { text: normalizeTimecode(text), caret: TIMECODE_MASK.length };
  return { text: eraseDigits(text, position, position + 1).text, caret: digitAt(position + 1, 1) };
}

export function stepTimecode(text, caret, delta, max = Infinity) {
  const segment = SEGMENTS.find(item => caret <= item.to) ?? SEGMENTS.at(-1);
  return { text: clampedTimecode(parseTime(normalizeTimecode(text)) + delta * segment.seconds, max), caret };
}

export function pastedTimecode(text, max = Infinity) {
  try {
    return clampedTimecode(parseTime(text), max);
  } catch {
    return null;
  }
}

export function bindTimecodeField(input, { max = () => Infinity } = {}) {
  const undoStack = [];
  const redoStack = [];
  let composing = null;

  function caretOf() {
    return input.selectionStart ?? 0;
  }

  function write({ text, caret }) {
    const changed = input.value !== text;
    input.value = text;
    if (caret !== undefined) input.setSelectionRange(caret, caret);
    if (changed) input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function apply(state, previous = { text: input.value, caret: caretOf() }) {
    if (previous.text !== state.text) {
      undoStack.push(previous);
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
      redoStack.length = 0;
    }
    write(state);
  }

  function travel(from, to) {
    const state = from.pop();
    if (!state) return;
    to.push({ text: input.value, caret: caretOf() });
    write(state);
  }

  function typeText(state, data) {
    let next = state;
    for (const digit of data.replace(/\D/g, '')) next = typeDigit(next.text, next.caret, digit);
    return next;
  }

  input.addEventListener('beforeinput', event => {
    if (event.isComposing || event.inputType === 'insertCompositionText') return;
    event.preventDefault();
    const from = input.selectionStart ?? 0;
    const to = input.selectionEnd ?? from;
    if (event.inputType === 'historyUndo') travel(undoStack, redoStack);
    else if (event.inputType === 'historyRedo') travel(redoStack, undoStack);
    else if (event.inputType.startsWith('insert')) {
      const data = event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
      const pasted = PASTE_INPUT_TYPES.has(event.inputType) ? pastedTimecode(data, max()) : null;
      if (pasted) return apply({ text: pasted, caret: pasted.length });
      apply(typeText(to > from ? eraseDigits(input.value, from, to) : { text: input.value, caret: from }, data));
    } else if (event.inputType.startsWith('delete')) {
      if (to > from) apply(eraseDigits(input.value, from, to));
      else apply(event.inputType.endsWith('Backward') ? eraseBackward(input.value, from) : eraseForward(input.value, from));
    }
  });

  input.addEventListener('compositionstart', () => {
    const from = input.selectionStart ?? 0;
    const to = input.selectionEnd ?? from;
    composing = { text: normalizeTimecode(input.value), caret: from, to };
  });

  input.addEventListener('compositionend', event => {
    if (!composing) return;
    const { text, caret, to } = composing;
    composing = null;
    const start = to > caret ? eraseDigits(text, caret, to) : { text, caret };
    apply(typeText(start, event.data ?? ''), { text, caret });
  });

  input.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      event.preventDefault();
      if (key === 'z' && !event.shiftKey) travel(undoStack, redoStack);
      else travel(redoStack, undoStack);
      return;
    }
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    apply(stepTimecode(input.value, caretOf(), event.key === 'ArrowUp' ? 1 : -1, max()));
  });

  input.addEventListener('blur', () => {
    if (input.value) apply({ text: clampedTimecode(parseTime(normalizeTimecode(input.value)), max()) });
  });
}
