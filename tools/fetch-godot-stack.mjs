#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'godot', 'toolchain', 'aurexis_godot_stack.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const outDir = path.join(root, 'godot', '_downloads');
fs.mkdirSync(outDir, { recursive: true });

const dryRun = !process.argv.includes('--download');
const downloads = [
  ...manifest.runtime_tools.filter((t) => t.download).map((t) => ({ id: t.id, url: t.download })),
  ...manifest.offline_art_tools.filter((t) => t.download).map((t) => ({ id: t.id, url: t.download })),
];

console.log(`AUREXIS Godot stack manifest: ${manifestPath}`);
for (const item of [...manifest.runtime_tools, ...manifest.offline_art_tools]) {
  console.log(`- ${item.id} ${item.version}: ${item.integration ?? item.exports_to}`);
}

if (dryRun) {
  console.log('\nDry run only. Pass --download to fetch archives into godot/_downloads.');
  process.exit(0);
}

for (const item of downloads) {
  const filename = path.basename(new URL(item.url).pathname);
  const target = path.join(outDir, filename);
  if (fs.existsSync(target)) {
    console.log(`skip ${item.id}: ${filename} already exists`);
    continue;
  }
  console.log(`download ${item.id}: ${item.url}`);
  await download(item.url, target);
}

function download(url, target) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(target);
    https.get(url, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        file.close();
        fs.rmSync(target, { force: true });
        download(response.headers.location, target).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        file.close();
        fs.rmSync(target, { force: true });
        reject(new Error(`HTTP ${response.statusCode} for ${url}`));
        return;
      }
      response.pipe(file);
      file.on('finish', () => file.close(resolve));
    }).on('error', (error) => {
      file.close();
      fs.rmSync(target, { force: true });
      reject(error);
    });
  });
}
