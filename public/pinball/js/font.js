/** Bitmap font, five by seven pixels, capitals only. Each glyph is seven rows of five bits. */
const GLYPHS = Object.fromEntries(`A 0E11111F111111|B 1E11111E11111E|C 0E11101010110E|D 1E11111111111E|E 1F10101E10101F|F 1F10101E101010
G 0E11101711110F|H 1111111F111111|I 0E04040404040E|J 0702020202120C|K 11121418141211|L 1010101010101F
M 111B1515111111|N 11191513111111|O 0E11111111110E|P 1E11111E101010|Q 0E11111115120D|R 1E11111E141211
S 0F10100E01011E|T 1F040404040404|U 1111111111110E|V 11111111110A04|W 111111151B1111|X 11110A040A1111
Y 11110A04040404|Z 1F01020408101F|0 0E11131519110E|1 040C040404040E|2 0E11010608101F|3 1F02040201110E
4 02060A121F0202|5 1F101E0101110E|6 0608101E11110E|7 1F010204080808|8 0E11110E11110E|9 0E11110F01020C
. 00000000000C0C|, 000000000C0408|: 000C0C000C0C00|! 04040404040004|? 0E110102040004|- 0000001F000000
/ 01010204081010|( 02040808080402|) 08040202020408|' 04040800000000|+ 0004041F040400|% 18190204081303
= 00001F001F0000|← 0004081F080400|→ 0004021F020400|↑ 040E1504040400|↓ 00040404150E04`.split(/[|\n]/).map((entry) => {
  const [ch, hex] = entry.split(" ");
  return [ch, hex.match(/../g).map((h) => parseInt(h, 16))];
}));

const clean = (text) => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

export const textWidth = (text, scale = 1) => clean(text).length * 6 * scale - scale;

/** Draws text pixel by pixel. `color` is one colour, or seven for a vertical fade. */
export function drawText(c, text, x, y, color, scale = 1) {
  let left = Math.round(x);
  const top = Math.round(y);
  for (const ch of clean(text)) {
    const rows = GLYPHS[ch] ?? (ch === " " ? null : GLYPHS["?"]);
    rows?.forEach((bits, row) => {
      c.fillStyle = Array.isArray(color) ? color[row] : color;
      for (let col = 0; col < 5; col++) if (bits & (16 >> col)) c.fillRect(left + col * scale, top + row * scale, scale, scale);
    });
    left += 6 * scale;
  }
}

/** Raised letters with a lit edge and a deep side. */
export function drawBlock(c, text, x, y, color, scale, side = "#3a0a2c") {
  for (let d = scale + 1; d > 0; d--) drawText(c, text, x + d, y + d, d > 1 ? side : "#7a1a4a", scale);
  drawText(c, text, x - 1, y - 1, "#fffbe0", scale);
  drawText(c, text, x, y, color, scale);
}

/** Breaks text into lines of at most `width` characters. */
export function wrap(text, width) {
  const lines = [""];
  for (const word of text.split(" ")) {
    const line = lines.at(-1);
    if (line && line.length + word.length + 1 > width) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return lines;
}

export const FIRE = ["#fff6c0", "#ffe070", "#ffc23a", "#ff9a28", "#f0661e", "#d23a2c", "#9c1f3c"];
export const ICE = ["#f0ffff", "#b8fff4", "#6cf0e8", "#35c8e0", "#2a8ce0", "#3a58d8", "#4a30b0"];
