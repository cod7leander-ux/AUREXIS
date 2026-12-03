/**
 * Generates a minimal, self-contained Phase 2 sample asset package under
 * data/sample-assets/. It proves the asset pipeline (manifest -> registry ->
 * loader) can accept new art without any core code change. The generated
 * images are deliberately tiny flat-colour placeholders, not final art.
 *
 * Run with: npm run sample-assets
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';

const OUT = join(process.cwd(), 'data', 'sample-assets');

function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c ^= buffer[i]!;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function png(width: number, height: number, rgba: [number, number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 4);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const o = 1 + x * 4;
      row[o] = rgba[0];
      row[o + 1] = rgba[1];
      row[o + 2] = rgba[2];
      row[o + 3] = rgba[3];
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

interface Sample {
  id: string;
  file: string;
  color: [number, number, number, number];
  width: number;
  height: number;
  note: string;
}

const samples: Sample[] = [
  { id: 'unit.mbt', file: 'unit-mbt.png', color: [122, 132, 88, 255], width: 64, height: 64, note: 'ground MBT sprite' },
  { id: 'unit.fighter', file: 'unit-fighter.png', color: [96, 120, 150, 255], width: 64, height: 64, note: 'air superiority sprite' },
  { id: 'unit.destroyer', file: 'unit-destroyer.png', color: [70, 100, 120, 255], width: 64, height: 64, note: 'naval destroyer sprite' },
  { id: 'unit.sam_mr', file: 'unit-sam.png', color: [140, 110, 80, 255], width: 64, height: 64, note: 'air-defence sprite' },
  { id: 'building.vehicle_factory', file: 'building-factory.png', color: [110, 100, 90, 255], width: 96, height: 96, note: 'building sprite' },
  { id: 'terrain.forest', file: 'terrain-forest.png', color: [60, 90, 60, 255], width: 256, height: 256, note: 'terrain tile' },
  { id: 'icon.resource.money', file: 'icon-money.png', color: [216, 180, 90, 255], width: 32, height: 32, note: 'resource icon' },
  { id: 'asset.vfx.explosion.small', file: 'vfx-explosion.png', color: [230, 150, 70, 255], width: 128, height: 128, note: 'VFX sheet' },
];

mkdirSync(OUT, { recursive: true });

const manifest = {
  name: 'AUREXIS Phase 2 sample package',
  version: 1,
  notes: [
    'Placeholder art that exercises the Phase 2 pipeline only.',
    'Replace files in place; keep ids, dimensions and pivots stable.',
  ],
  assets: samples.map((s) => {
    const path = join(OUT, s.file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, png(s.width, s.height, s.color));
    return {
      id: s.id,
      path: `./sample-assets/${s.file}`,
      width: s.width,
      height: s.height,
      pivot: { x: 0.5, y: 0.5 },
      notes: s.note,
    };
  }),
};

writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`sample asset package: ${samples.length} assets -> data/sample-assets/manifest.json`);
