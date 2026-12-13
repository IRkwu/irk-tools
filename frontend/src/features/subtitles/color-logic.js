export const QUICK_COLORS = [
  { value: '#ffffff', label: 'Blanco' },
  { value: '#000000', label: 'Negro' },
  { value: '#39e508', label: 'Verde' },
  { value: '#ffdd00', label: 'Amarillo' },
  { value: '#25f4ee', label: 'Celeste' },
  { value: '#fe2c55', label: 'Rojo' }
];

export function parseHex(text) {
  const match = /^#?([0-9a-f]{6})$/i.exec(text.trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

export function hexToHsv(hex) {
  const [red, green, blue] = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
  const value = Math.max(red, green, blue);
  const range = value - Math.min(red, green, blue);
  let hue = 0;
  if (range && value === red) hue = ((green - blue) / range + 6) % 6;
  else if (range && value === green) hue = (blue - red) / range + 2;
  else if (range) hue = (red - green) / range + 4;
  return { hue: hue * 60, saturation: value ? range / value : 0, value };
}

export function hsvToHex({ hue, saturation, value }) {
  const channel = offset => {
    const position = (offset + hue / 60) % 6;
    const level = value - value * saturation * Math.max(0, Math.min(position, 4 - position, 1));
    return Math.round(level * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}
