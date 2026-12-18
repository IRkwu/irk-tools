const MIN_CUE_S = 0.2;
const ADDED_S = 1.5;
const MIN_ADDED_S = 0.3;
const ADDED_TEXT = 'Texto';
const PAUSE_S = 0.5;
const JOIN_GAP_S = 0.3;
const EPSILON_S = 1e-6;
const MAX_WORD_LENGTH = 200;

const round = value => Math.round(value * 1000) / 1000;

export const cueStart = cue => cue.words[0][1];
export const cueEnd = cue => cue.words.at(-1)[2];
export const cueText = cue => cue.words.map(word => word[0]).join(' ');
export const withoutFinalMark = text => text.replace(/(?<=[^.,])[.,]$/, '');
export const shownTexts = cue => cue.words.map((word, index) => index === cue.words.length - 1 ? withoutFinalMark(word[0]) : word[0]);
export const shownText = cue => shownTexts(cue).join(' ');

function tokens(text) {
  return text.trim().split(/\s+/).filter(Boolean).map(token => token.slice(0, MAX_WORD_LENGTH));
}

export function picksSeveral(event) {
  return event.ctrlKey || event.metaKey || event.shiftKey;
}

export function pickCues(picked, index, range) {
  const last = picked.at(-1) ?? index;
  if (range) {
    const step = index < last ? 1 : -1;
    return Array.from({ length: Math.abs(index - last) + 1 }, (_, offset) => index + offset * step);
  }
  if (!picked.includes(index)) return [...picked, index];
  return picked.length > 1 ? picked.filter(item => item !== index) : picked;
}

export function colorCue({ words }, color) {
  return color ? { words, highlight_color: color } : { words };
}

export function buildCues(words, perCue) {
  const cues = [];
  let current = [];
  words.forEach((word, index) => {
    current.push([...word]);
    const next = words[index + 1];
    const closes = !next
      || current.length >= perCue
      || /[.:?!…]$/.test(word[0])
      || (perCue > 1 && word[0].endsWith(','))
      || next[1] - word[2] > PAUSE_S;
    if (!closes) return;
    cues.push({ words: current });
    current = [];
  });
  return cues;
}

export function recutCues(cues, perCue) {
  const colors = cues.flatMap(cue => cue.words.map(() => cue.highlight_color));
  let first = 0;
  return buildCues(cues.flatMap(cue => cue.words), perCue).map(cue => {
    const color = colors[first];
    first += cue.words.length;
    return colorCue(cue, color);
  });
}

function spreadWords(texts, start, end) {
  const total = texts.reduce((sum, item) => sum + item.length + 2, 0);
  let used = 0;
  return texts.map(item => {
    const from = start + (end - start) * used / total;
    used += item.length + 2;
    return [item, round(from), round(start + (end - start) * used / total)];
  });
}

export function retextCue(cue, text) {
  const texts = tokens(text);
  if (!texts.length) return null;
  const lastWord = cue.words.at(-1)[0];
  if (texts.at(-1) === withoutFinalMark(lastWord)) texts[texts.length - 1] = lastWord;
  if (texts.length === cue.words.length) return { ...cue, words: cue.words.map((word, index) => [texts[index], word[1], word[2]]) };
  return { ...cue, words: spreadWords(texts, cueStart(cue), cueEnd(cue)) };
}

export function correctCues(cues, matches) {
  const words = cues.flatMap((cue, index) => cue.words.map(word => ({ index, word })));
  matches.toReversed().forEach(({ first, count, texts }) => {
    const old = words.slice(first, first + count);
    const fixed = texts.length === count
      ? old.map(({ index, word }, place) => ({ index, word: [texts[place], word[1], word[2]] }))
      : spreadWords(texts, old[0].word[1], old.at(-1).word[2]).map(word => ({ index: old[0].index, word }));
    words.splice(first, count, ...fixed);
  });
  const kept = cues.map(() => []);
  words.forEach(({ index, word }) => kept[index].push(word));
  return cues.flatMap((cue, index) => kept[index].length ? [{ ...cue, words: kept[index] }] : []);
}

function stretchCue(cue, start, end) {
  const from = cueStart(cue);
  const scale = (end - start) / Math.max(cueEnd(cue) - from, 0.001);
  return { ...cue, words: cue.words.map(([text, first, last]) => [text, round(start + (first - from) * scale), round(start + (last - from) * scale)]) };
}

const roomBefore = (cues, index) => index > 0 ? cueEnd(cues[index - 1]) : 0;
const roomAfter = (cues, index, duration) => index + 1 < cues.length ? cueStart(cues[index + 1]) : duration;

export function setCueStart(cues, index, value) {
  const cue = cues[index];
  const low = roomBefore(cues, index);
  const high = cueEnd(cue) - MIN_CUE_S;
  return high < low ? cue : stretchCue(cue, Math.min(Math.max(value, low), high), cueEnd(cue));
}

export function setCueEnd(cues, index, value, duration) {
  const cue = cues[index];
  const low = cueStart(cue) + MIN_CUE_S;
  const high = roomAfter(cues, index, duration);
  return high < low ? cue : stretchCue(cue, cueStart(cue), Math.max(Math.min(value, high), low));
}

export function moveCue(cues, index, start, duration) {
  const cue = cues[index];
  const length = cueEnd(cue) - cueStart(cue);
  const low = roomBefore(cues, index);
  const high = Math.max(low, roomAfter(cues, index, duration) - length);
  const from = Math.min(Math.max(start, low), high);
  return stretchCue(cue, from, from + length);
}

export function splitCue(cues, index, count) {
  const cue = cues[index];
  const { words } = cue;
  if (count <= 0 || count >= words.length) return null;
  return cues.toSpliced(index, 1, { ...cue, words: words.slice(0, count) }, { ...cue, words: words.slice(count) });
}

export function mergeCue(cues, index) {
  if (index + 1 >= cues.length) return null;
  const [cue, next] = cues.slice(index, index + 2);
  return cues.toSpliced(index, 2, { ...next, ...cue, words: [...cue.words, ...next.words] });
}

export function addCue(cues, time, duration) {
  const found = cues.findIndex(cue => cueStart(cue) > time + EPSILON_S);
  const index = found < 0 ? cues.length : found;
  const last = cues[index - 1];
  const free = roomBefore(cues, index);
  const limit = index < cues.length ? cueStart(cues[index]) : duration;
  const insert = (start, previous) => ({
    index,
    cues: [...cues.slice(0, index - previous.length), ...previous, { words: [[ADDED_TEXT, round(start), round(Math.min(start + ADDED_S, limit))]] }, ...cues.slice(index)]
  });
  const over = time < free - EPSILON_S;
  if (!over || time - cueStart(last) >= MIN_CUE_S - EPSILON_S) {
    if (limit - time < MIN_CUE_S - EPSILON_S) return null;
    return insert(time, over ? [stretchCue(last, cueStart(last), round(time))] : []);
  }
  if (limit - free >= MIN_ADDED_S - EPSILON_S) return insert(free, []);
  if (cueEnd(last) - cueStart(last) < 2 * MIN_ADDED_S - EPSILON_S) return null;
  const middle = round((cueStart(last) + cueEnd(last)) / 2);
  return insert(middle, [stretchCue(last, cueStart(last), middle)]);
}

export function removeCue(cues, index) {
  return cues.toSpliced(index, 1);
}

export function wordsBefore(text, caret) {
  return tokens(text.slice(0, caret)).length;
}

function displayEnd(cues, index) {
  const end = cueEnd(cues[index]);
  const next = cues[index + 1];
  return next && cueStart(next) - end <= JOIN_GAP_S + EPSILON_S ? cueStart(next) : end;
}

export function activeCueIndex(cues, time) {
  let low = 0;
  let high = cues.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (cueStart(cues[middle]) <= time + EPSILON_S) low = middle + 1;
    else high = middle - 1;
  }
  return high >= 0 && time < displayEnd(cues, high) - EPSILON_S ? high : -1;
}

export function activeWordIndex(cue, time) {
  return Math.max(0, cue.words.findLastIndex(word => word[1] <= time + EPSILON_S));
}

export function formatTimecode(seconds) {
  const total = Math.round(Math.max(seconds, 0) * 1000);
  const minutes = Math.floor(total / 60000);
  const rest = (total % 60000) / 1000;
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(3).padStart(6, '0')}`;
}

export function parseTimecode(value) {
  const match = /^(\d{1,2}):([0-5]?\d(?:[.,]\d{1,3})?)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2].replace(',', '.')) : null;
}
