import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

test('commerce uses shared view switches and product labels', () => {
  const root = new URL('../../apps/console/src/app/cockpit/commerce-ui/', import.meta.url);
  for (const name of readdirSync(root).filter(name => name.endsWith('.tsx'))) {
    const source = readFileSync(new URL(name, root), 'utf8');
    assert.doesNotMatch(source, /className\s*=\s*(?:\{\s*)?["'`][^"'`]*-tabs(?=\s|["'`])/,
      `${name}: use Segmented for view switches`);
  }

  const campaigns = readFileSync(new URL('campaigns.tsx', root), 'utf8');
  const picker = campaigns.split('function ProductChooser')[1]?.split('const kindChoices')[0];
  assert.ok(picker, 'Find the marketing product picker row');
  assert.match(picker, /<ProductCell\b/);
  assert.doesNotMatch(picker, />\s*\{\s*\w+\.(?:name|title)\s*\}\s*</);
});

test('activity wizard estimates in the product step and requires a current preview to confirm', () => {
  const root = new URL('../../apps/console/src/app/cockpit/commerce-ui/', import.meta.url);
  const campaigns = readFileSync(new URL('campaigns.tsx', root), 'utf8');
  assert.match(campaigns, /shouldPreview = stage===2/);
  assert.match(campaigns, /currentPreview = confirmedPreview.current===bodyKey/);
  assert.match(campaigns, /stage===2.*!currentPreview\?\.token/);
  assert.doesNotMatch(campaigns, /看测算','确定/);
});
