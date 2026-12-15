// Generate the translucent world sprites from overlapping turbulent lobes.
// Run with Node 22.15+ from any folder.
import { mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const dir = new URL("../mod/dust/", import.meta.url);
mkdirSync(dir, { recursive: true });

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function chunk(name, data) {
  const payload = Buffer.concat([Buffer.from(name), data]);
  return Buffer.concat([u32(data.length), payload, u32(crc32(payload))]);
}

const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => x * x * (3 - 2 * x);
const mix = (a, b, t) => a + (b - a) * t;
let seed = 1030;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const lattice = Array.from({ length: 65536 }, () => random() - 0.5);
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  const sample = (a, b) => lattice[(a & 255) + (b & 255) * 256];
  const row = (k) => mix(sample(i, k), sample(i + 1, k), smooth(x - i));
  return mix(row(j), row(j + 1), smooth(y - j));
}

const n = 96;
for (let variant = 0; variant < 3; variant++) {
  const lobes = [[0, 0.07, 0.58]];
  for (let i = 0; i < 13; i++) {
    const theta = i * 2.4;
    const r = 0.29 + random() * 0.34;
    lobes.push([Math.cos(theta) * r, Math.sin(theta) * r * 0.76, 0.23 + random() * (0.77 - r) * 0.68]);
  }
  const data = Buffer.alloc((1 + n * 4) * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (2 * i + 1) / n - 1, y = (2 * j + 1) / n - 1;
      const u = x + 17 * variant, v = y + 9 * variant;
      const turbulence = noise(u * 5, v * 5) + 0.55 * noise(u * 11, v * 11)
        + 0.3 * noise(u * 21, v * 21) + 0.15 * noise(u * 42, v * 42);
      let density = 0;
      for (const [cx, cy, r] of lobes) {
        const d = Math.hypot(x - cx, y - cy) / r;
        density += smooth(clamp(1.05 - d + turbulence * 0.4));
      }
      const light = clamp(0.65 - 0.45 * y + 0.28 * turbulence);
      const edge = smooth(clamp((1 - Math.max(Math.abs(x), Math.abs(y))) * 6));
      const opacity = edge * clamp(1 - Math.exp(-1.6 * density)) * clamp(0.85 + 0.32 * turbulence);
      const offset = (1 + n * 4) * j + 1 + i * 4;
      data.set([193 + light * 62, 156 + light * 92, 111 + light * 108, opacity * 255], offset);
    }
  }
  const header = Buffer.concat([u32(n), u32(n), Buffer.from([8, 6, 0, 0, 0])]);
  writeFileSync(new URL(`puff${variant}.png`, dir), Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(data, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]));
}
