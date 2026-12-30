"use strict";

// Makes QR codes without the internet. It covers what the contact and channel links
// need: up to 230 bytes, versions 6 to 9, error correction level L. Those versions all
// split their data into two equal blocks, which keeps this short.

const QR_SIZES = [
  // version, data bytes per block, correction bytes per block, alignment centres
  [6, 68, 18, [6, 34]],
  [7, 78, 20, [6, 22, 38]],
  [8, 97, 24, [6, 24, 42]],
  [9, 116, 30, [6, 26, 46]],
];

/** Returns rows of booleans, true for dark. */
function qrCode(text) {
  const bytes = new TextEncoder().encode(text);
  const size = QR_SIZES.find(([, data]) => bytes.length + 2 <= data * 2);
  if (!size) throw new Error("That is too long for a QR code.");
  const [version, dataLength, eccLength, centres] = size;

  // The data: "bytes" mode, the length, the bytes, and padding
  let bits = "0100" + bytes.length.toString(2).padStart(8, "0");
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  bits += "0000";
  const data = bits.match(/.{8}/g).map((byte) => parseInt(byte, 2));
  for (let pad = 0xec; data.length < dataLength * 2; pad ^= 0xec ^ 0x11) data.push(pad);

  // Error correction (Reed-Solomon), then the two blocks woven together
  const multiply = (a, b) => {
    let product = 0;
    for (; b; b >>= 1, a = (a << 1) ^ (a & 128 ? 0x11d : 0)) if (b & 1) product ^= a;
    return product;
  };
  let divisor = [1];
  for (let i = 0, root = 1; i < eccLength; i++, root = multiply(root, 2)) {
    const next = [...divisor, 0];
    divisor.forEach((value, at) => (next[at + 1] ^= multiply(value, root)));
    divisor = next;
  }
  const correct = (block) => {
    const rest = [...block, ...Array(eccLength).fill(0)];
    for (let i = 0; i < block.length; i++) {
      const lead = rest[i];
      divisor.forEach((value, at) => (rest[i + at] ^= multiply(value, lead)));
    }
    return rest.slice(block.length);
  };
  const blocks = [data.slice(0, dataLength), data.slice(dataLength)];
  const weave = ([a, b]) => a.flatMap((value, i) => [value, b[i]]);
  const stream = [...weave(blocks), ...weave(blocks.map(correct))];

  // The fixed patterns. `null` is still free.
  const width = version * 4 + 17;
  const grid = Array.from({ length: width }, () => Array(width).fill(null));
  const set = (x, y, dark) => {
    if (x >= 0 && y >= 0 && x < width && y < width) grid[y][x] = dark;
  };
  for (const [cx, cy] of [[3, 3], [width - 4, 3], [3, width - 4]]) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) set(cx + x, cy + y, ![2, 4].includes(Math.max(Math.abs(x), Math.abs(y))));
  }
  for (const cy of centres) {
    for (const cx of centres) {
      if (grid[cy][cx] !== null) continue; // a corner square is there
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
  }
  for (let i = 8; i < width - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >> 11) * 0x1f25);
    const code = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const [near, far] = [Math.floor(i / 3), width - 11 + (i % 3)];
      set(near, far, Boolean((code >> i) & 1));
      set(far, near, Boolean((code >> i) & 1));
    }
  }
  const setFormat = (target, mask) => {
    const value = (1 << 3) | mask; // level L
    let rest = value;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
    const code = ((value << 10) | rest) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const dark = Boolean((code >> i) & 1);
      target[i < 6 ? i : i < 8 ? i + 1 : width - 15 + i][8] = dark;
      target[8][i < 8 ? width - 1 - i : i === 8 ? 7 : 14 - i] = dark;
    }
    target[width - 8][8] = true;
  };
  setFormat(grid, 0);

  // The data goes in a zigzag from the bottom right, two columns at a time.
  const free = grid.map((row) => row.map((cell) => cell === null));
  let index = 0;
  for (let right = width - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let step = 0; step < width; step++) {
      const y = up ? width - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (!free[y][x]) continue;
        grid[y][x] = Boolean((stream[index >> 3] >> (7 - (index & 7))) & 1);
        index++;
      }
    }
  }

  // Of the eight masks, take the one that is easiest to scan.
  const masks = [
    (x, y) => (x + y) % 2,
    (x, y) => y % 2,
    (x) => x % 3,
    (x, y) => (x + y) % 3,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
    (x, y) => ((x * y) % 2) + ((x * y) % 3),
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2,
  ];
  let best = null;
  masks.forEach((mask, number) => {
    const result = grid.map((row, y) => row.map((cell, x) => (free[y][x] && mask(x, y) === 0 ? !cell : cell)));
    setFormat(result, number);
    const penalty = qrPenalty(result);
    if (!best || penalty < best.penalty) best = { penalty, result };
  });
  return best.result;
}

function qrPenalty(grid) {
  const width = grid.length;
  let penalty = 0;
  let dark = 0;
  const lines = [...grid, ...grid.map((_, x) => grid.map((row) => row[x]))].map((line) => line.map(Number).join(""));
  for (const line of lines) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) penalty += run.length - 2;
    penalty += 40 * (line.match(/(?=10111010000|00001011101)/g) ?? []).length;
  }
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      dark += grid[y][x];
      if (x && y && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) penalty += 3;
    }
  }
  return penalty + 10 * Math.floor(Math.abs((dark * 20) / width ** 2 - 10));
}
