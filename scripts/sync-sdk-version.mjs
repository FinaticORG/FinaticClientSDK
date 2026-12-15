#!/usr/bin/env node
// Rewrite src/version.ts from package.json (name + version). Run by the release flow
// after `npm version`, and safe to run by hand. `--check` exits 1 on drift.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const target = join(root, 'src/version.ts');
const current = readFileSync(target, 'utf8');
const next = current
  .replace(
    /export const SDK_PACKAGE_NAME = '[^']*';/,
    `export const SDK_PACKAGE_NAME = '${pkg.name}';`
  )
  .replace(/export const SDK_VERSION = '[^']*';/, `export const SDK_VERSION = '${pkg.version}';`);

if (process.argv.includes('--check')) {
  if (next !== current) {
    console.error(`src/version.ts does not match package.json ${pkg.name}@${pkg.version}`);
    process.exit(1);
  }
} else if (next !== current) {
  writeFileSync(target, next);
  console.log(`src/version.ts -> ${pkg.name}@${pkg.version}`);
}
