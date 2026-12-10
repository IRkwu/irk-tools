export const MAX_SCAN_BYTES = 4 * 1024 * 1024;
export const MAX_CHUNK_BYTES = 256 * 1024;

const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder('utf-8');
const text = bytes => latin1.decode(bytes);
const startsWith = (bytes, signature, at = 0) => text(bytes.subarray(at, at + signature.length)) === signature;
const u32le = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const u32be = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const synchsafe = (b, at) => (b[at] << 21) | (b[at + 1] << 14) | (b[at + 2] << 7) | b[at + 3];
const addAll = (target, source) => source.forEach(item => target.add(item));

const XMP_SIGNATURE = 'http://ns.adobe.com/xap/1.0/\0';
const PNG_TEXT = {
  Author: 'author', Copyright: 'author', Software: 'software', 'Creation Time': 'date', Title: 'title', Description: 'title', Comment: 'title'
};
const WAV_INFO = {
  INAM: 'title', IPRD: 'title', ICMT: 'title', ISBJ: 'title', IART: 'author', ICOP: 'author', IENG: 'author', ICRD: 'date', ISFT: 'software'
};
const ID3_FRAMES = {
  TIT1: 'title', TIT2: 'title', TIT3: 'title', TALB: 'title', COMM: 'title',
  TPE1: 'author', TPE2: 'author', TPE3: 'author', TCOM: 'author', TEXT: 'author', TCOP: 'author',
  TDRC: 'date', TYER: 'date', TDAT: 'date', TDOR: 'date', TDRL: 'date', TORY: 'date',
  TSSE: 'software', TENC: 'software', APIC: 'cover',
  TT1: 'title', TT2: 'title', TT3: 'title', TAL: 'title', COM: 'title',
  TP1: 'author', TP2: 'author', TP3: 'author', TCM: 'author', TCR: 'author',
  TYE: 'date', TDA: 'date', TSS: 'software', TEN: 'software', PIC: 'cover'
};
const MP4_CONTAINERS = new Set(['moov', 'udta', 'meta', 'ilst']);
const MP4_ITEMS = {
  '©nam': 'title', '©alb': 'title', '©cmt': 'title', desc: 'title',
  '©ART': 'author', aART: 'author', '©wrt': 'author', '©aut': 'author', cprt: 'author',
  '©day': 'date', '©too': 'software', '©enc': 'software', '©swr': 'software',
  covr: 'cover', '©xyz': 'location'
};
const VORBIS_KEYS = {
  TITLE: 'title', ALBUM: 'title', DESCRIPTION: 'title', COMMENT: 'title',
  ARTIST: 'author', ALBUMARTIST: 'author', COMPOSER: 'author', PERFORMER: 'author', COPYRIGHT: 'author', AUTHOR: 'author',
  DATE: 'date', YEAR: 'date', CREATION_TIME: 'date',
  ENCODER: 'software', ENCODED_BY: 'software',
  LOCATION: 'location',
  METADATA_BLOCK_PICTURE: 'cover', COVERART: 'cover'
};

export function createReader(blob) {
  let used = 0;
  return {
    size: blob.size,
    async read(start, length) {
      const end = Math.min(blob.size, start + length);
      if (!(start >= 0) || start >= end) return new Uint8Array(0);
      used += end - start;
      if (used > MAX_SCAN_BYTES) throw new Error('Se alcanzó el límite de lectura.');
      return new Uint8Array(await blob.slice(start, end).arrayBuffer());
    }
  };
}

function exifCategories(tiff) {
  const found = new Set();
  const little = startsWith(tiff, 'II');
  if (tiff.length < 8 || (!little && !startsWith(tiff, 'MM'))) return found;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const directory = offset => {
    const tags = new Map();
    if (!(offset >= 8 && offset + 2 <= tiff.length)) return tags;
    const count = view.getUint16(offset, little);
    for (let index = 0; index < count; index += 1) {
      const entry = offset + 2 + index * 12;
      if (entry + 12 > tiff.length) break;
      tags.set(view.getUint16(entry, little), { count: view.getUint32(entry + 4, little), value: view.getUint32(entry + 8, little) });
    }
    return tags;
  };
  const main = directory(view.getUint32(4, little));
  const exif = directory(main.get(0x8769)?.value);
  const gps = directory(main.get(0x8825)?.value);
  const has = (tags, ...ids) => ids.some(id => (tags.get(id)?.count ?? 0) > 0);
  if (has(gps, 0x0002, 0x0004)) found.add('location');
  if (has(main, 0x010f, 0x0110)) found.add('device');
  if (has(main, 0x0132) || has(exif, 0x9003, 0x9004)) found.add('date');
  if (has(main, 0x013b, 0x8298)) found.add('author');
  if (has(main, 0x010e)) found.add('title');
  if (has(main, 0x0131)) found.add('software');
  return found;
}

function xmpCategories(value) {
  const found = new Set();
  if (/exif:GPSLatitude|exif:GPSLongitude/.test(value)) found.add('location');
  if (/tiff:Make|tiff:Model/.test(value)) found.add('device');
  if (/xmp:CreateDate|photoshop:DateCreated|exif:DateTimeOriginal/.test(value)) found.add('date');
  if (/dc:creator|dc:rights/.test(value)) found.add('author');
  if (/dc:title|dc:description/.test(value)) found.add('title');
  if (/xmp:CreatorTool/.test(value)) found.add('software');
  return found;
}

async function scanJpeg(reader, found) {
  let at = 2;
  while (at + 4 <= reader.size) {
    const head = await reader.read(at, 4);
    if (head[0] !== 0xff) return;
    const marker = head[1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return;
    const length = (head[2] << 8) | head[3];
    if (length < 2) return;
    if (marker === 0xe1) {
      const body = await reader.read(at + 4, Math.min(length - 2, MAX_CHUNK_BYTES));
      if (startsWith(body, 'Exif\0\0')) addAll(found, exifCategories(body.subarray(6)));
      else if (startsWith(body, XMP_SIGNATURE)) addAll(found, xmpCategories(utf8.decode(body)));
    }
    at += 2 + length;
  }
}

async function scanPng(reader, found) {
  let at = 8;
  while (at + 8 <= reader.size) {
    const head = await reader.read(at, 8);
    const length = u32be(head, 0);
    const type = text(head.subarray(4, 8));
    if (type === 'IEND') return;
    if (type === 'eXIf') addAll(found, exifCategories(await reader.read(at + 8, Math.min(length, MAX_CHUNK_BYTES))));
    if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
      const body = await reader.read(at + 8, Math.min(length, MAX_CHUNK_BYTES));
      const end = body.indexOf(0);
      const key = text(body.subarray(0, end < 0 ? body.length : end));
      if (key === 'XML:com.adobe.xmp') addAll(found, xmpCategories(utf8.decode(body)));
      else if (Object.hasOwn(PNG_TEXT, key)) found.add(PNG_TEXT[key]);
    }
    at += 12 + length;
  }
}

function wavInfo(body, found) {
  if (!startsWith(body, 'INFO')) return;
  let at = 4;
  while (at + 8 <= body.length) {
    const id = text(body.subarray(at, at + 4));
    const size = u32le(body, at + 4);
    const value = body.subarray(at + 8, at + 8 + size);
    if (WAV_INFO[id] && value.some(byte => byte !== 0)) found.add(WAV_INFO[id]);
    at += 8 + size + (size % 2);
  }
}

async function scanRiff(reader, found, form) {
  let at = 12;
  while (at + 8 <= reader.size) {
    const head = await reader.read(at, 8);
    const id = text(head.subarray(0, 4));
    const length = u32le(head, 4);
    const start = at + 8;
    if (form === 'WEBP' && (id === 'EXIF' || id === 'XMP ')) {
      const body = await reader.read(start, Math.min(length, MAX_CHUNK_BYTES));
      if (id === 'XMP ') addAll(found, xmpCategories(utf8.decode(body)));
      else addAll(found, exifCategories(startsWith(body, 'Exif\0\0') ? body.subarray(6) : body));
    }
    if (form === 'WAVE' && id === 'LIST') wavInfo(await reader.read(start, Math.min(length, MAX_CHUNK_BYTES)), found);
    if (form === 'WAVE' && (id === 'id3 ' || id === 'ID3 ')) await scanId3v2(reader, start, found);
    at = start + length + (length % 2);
  }
}

async function scanId3v2(reader, start, found) {
  const head = await reader.read(start, 10);
  if (head.length < 10 || !startsWith(head, 'ID3')) return start;
  const version = head[3];
  const end = Math.min(reader.size, start + 10 + synchsafe(head, 6));
  const headerSize = version === 2 ? 6 : 10;
  let at = start + 10;
  if (version !== 2 && head[5] & 0x40) {
    const extended = await reader.read(at, 4);
    if (extended.length < 4) return end;
    at += version === 4 ? synchsafe(extended, 0) : u32be(extended, 0) + 4;
  }
  while (at + headerSize <= end) {
    const frame = await reader.read(at, headerSize);
    if (frame.length < headerSize || frame[0] === 0) break;
    const id = text(frame.subarray(0, version === 2 ? 3 : 4));
    const length = version === 2
      ? (frame[3] << 16) | (frame[4] << 8) | frame[5]
      : version === 4 ? synchsafe(frame, 4) : u32be(frame, 4);
    if (length > 0 && ID3_FRAMES[id]) found.add(ID3_FRAMES[id]);
    at += headerSize + length;
  }
  return end;
}

async function scanId3v1(reader, found) {
  if (reader.size < 128) return;
  const tag = await reader.read(reader.size - 128, 128);
  if (!startsWith(tag, 'TAG')) return;
  const filled = (from, to) => tag.subarray(from, to).some(byte => byte !== 0 && byte !== 0x20);
  if (filled(3, 33) || filled(63, 93) || filled(97, 125)) found.add('title');
  if (filled(33, 63)) found.add('author');
  if (filled(93, 97)) found.add('date');
}

async function scanAtoms(reader, start, end, found, depth) {
  let at = start;
  while (at + 8 <= end) {
    const head = await reader.read(at, 16);
    if (head.length < 8) return;
    let size = u32be(head, 0);
    let headerSize = 8;
    const type = text(head.subarray(4, 8));
    if (size === 1) {
      if (head.length < 16) return;
      size = u32be(head, 8) * 2 ** 32 + u32be(head, 12);
      headerSize = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < headerSize) return;
    if (depth > 0 && MP4_ITEMS[type]) found.add(MP4_ITEMS[type]);
    if (MP4_CONTAINERS.has(type) && depth < 4) {
      let child = at + headerSize;
      if (type === 'meta' && text(await reader.read(child + 4, 4)) !== 'hdlr') child += 4;
      await scanAtoms(reader, child, Math.min(end, at + size), found, depth + 1);
    }
    at += size;
  }
}

function vorbisComments(bytes, found) {
  if (bytes.length < 8) return;
  let at = 4 + u32le(bytes, 0);
  if (at + 4 > bytes.length) return;
  const count = u32le(bytes, at);
  at += 4;
  for (let index = 0; index < count && at + 4 <= bytes.length; index += 1) {
    const length = u32le(bytes, at);
    at += 4;
    const comment = text(bytes.subarray(at, Math.min(bytes.length, at + Math.min(length, 64))));
    const equals = comment.indexOf('=');
    const key = equals >= 0 ? comment.slice(0, equals).toUpperCase() : '';
    if (equals >= 0 && length > equals + 1 && VORBIS_KEYS[key]) found.add(VORBIS_KEYS[key]);
    at += length;
  }
}

async function scanFlac(reader, found, start) {
  let at = start;
  for (let block = 0; block < 128; block += 1) {
    const head = await reader.read(at, 4);
    if (head.length < 4) return;
    const type = head[0] & 0x7f;
    const length = (head[1] << 16) | (head[2] << 8) | head[3];
    if (type === 4) vorbisComments(await reader.read(at + 4, Math.min(length, MAX_CHUNK_BYTES)), found);
    if (type === 6) found.add('cover');
    if (head[0] & 0x80) return;
    at += 4 + length;
  }
}

async function scanOgg(reader, found) {
  const data = await reader.read(0, MAX_CHUNK_BYTES);
  const parts = [];
  let at = 0;
  while (at + 27 <= data.length && startsWith(data, 'OggS', at)) {
    const tableEnd = at + 27 + data[at + 26];
    if (tableEnd > data.length) break;
    let length = 0;
    for (let index = at + 27; index < tableEnd; index += 1) length += data[index];
    parts.push(data.subarray(tableEnd, Math.min(data.length, tableEnd + length)));
    at = tableEnd + length;
  }
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  const haystack = text(joined);
  for (const marker of ['OpusTags', '\u0003vorbis']) {
    const index = haystack.indexOf(marker);
    if (index >= 0) {
      vorbisComments(joined.subarray(index + marker.length), found);
      return;
    }
  }
}

export async function scanMetadata(blob) {
  const reader = createReader(blob);
  const head = await reader.read(0, 12);
  const found = new Set();
  if (head[0] === 0xff && head[1] === 0xd8) {
    await scanJpeg(reader, found);
  } else if (head[0] === 0x89 && startsWith(head, 'PNG', 1)) {
    await scanPng(reader, found);
  } else if (startsWith(head, 'RIFF') && (startsWith(head, 'WEBP', 8) || startsWith(head, 'WAVE', 8))) {
    await scanRiff(reader, found, text(head.subarray(8, 12)));
  } else if (startsWith(head, 'fLaC')) {
    await scanFlac(reader, found, 4);
  } else if (startsWith(head, 'OggS')) {
    await scanOgg(reader, found);
  } else if (startsWith(head, 'ftyp', 4)) {
    await scanAtoms(reader, 0, reader.size, found, 0);
  } else if (startsWith(head, 'ID3') || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) {
    const end = await scanId3v2(reader, 0, found);
    if (startsWith(await reader.read(end, 4), 'fLaC')) await scanFlac(reader, found, end + 4);
    else await scanId3v1(reader, found);
  } else {
    throw new Error('Formato no reconocido.');
  }
  return { categories: [...found] };
}
