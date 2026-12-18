import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cockpitRuntimeDeps } from '../deployment-cockpit/runtime-deps.mjs';

const root = resolve(import.meta.dirname, '../..');

test('every package the cockpit API imports is declared, so the reduced server install can start it', () => {
  const deps = cockpitRuntimeDeps(root);
  const declared = JSON.parse(readFileSync(resolve(root, 'apps/api/package.json'), 'utf8')).dependencies;
  assert.deepEqual(deps.filter(name => !declared[name]), []);
  // Parameter files (DOCX/PDF) pull these in; a hand-written list once missed fflate and the API failed to boot.
  for (const name of ['fflate', 'mammoth', 'unpdf', '@nestjs/core', 'sharp']) assert.ok(deps.includes(name), name);
  assert.ok(!deps.some(name => name.startsWith('node:') || name.startsWith('.')));
});
