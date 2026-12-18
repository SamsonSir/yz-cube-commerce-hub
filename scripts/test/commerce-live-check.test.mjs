import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkCommerce } from '../commerce-live-check.mjs';
import { packageCommerceCheck } from '../protected-release/lib.mjs';

test('release packages the runnable check and locates its sibling compiled API without repo sources', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'commerce-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'api/dist'), { recursive: true });
  await writeFile(join(root, 'api/dist/cockpit-commerce-live.js'), 'exports.fixture=true');
  packageCommerceCheck(root);
  const packaged = await import(pathToFileURL(join(root, 'scripts/commerce-live-check.mjs')));
  assert.ok(packaged.runtimeRequire()('./dist/cockpit-commerce-live').fixture);
  assert.equal(typeof packaged.checkCommerce, 'function');
});
test('strict read-only checks preserve unknown limits, paginate and omit credentials and unrelated fields', async () => {
  const calls = [];
  const get = async (path, q) => {
    calls.push(path);
    if (path === 'product/get_item_limit')
      return {
        item_name_length_limit: { min_limit: 4, max_limit: 100 },
        unrelated: 'unrelated fixture',
      };
    if (path === 'product/get_attribute_tree')
      return {
        list: [{ category_id: 17, attribute_tree: [{ mandatory: true, original_attribute_name: 'Power' }] }],
      };
    if (path === 'logistics/get_channel_list')
      return {
        logistics_channel_list: [
          { enabled: true, logistics_channel_name: 'A' },
          { enabled: false, logistics_channel_name: 'hidden' },
        ],
      };
    if (path === 'discount/get_discount_list')
      return q.page_no === 1
        ? { more: true, discount_list: [{ discount_name: 'first' }] }
        : { discount_list: [{ discount_name: 'last' }] };
    if (path === 'voucher/get_voucher_list') return { voucher_list: [] };
    assert.fail('Unexpected request');
  };
  const report = await checkCommerce(get, [17]);
  assert.equal(report.failed, false);
  const output = JSON.stringify(report.rows);
  for (const v of ['4–100', '需核实', 'Power', 'first、last']) assert.ok(output.includes(v));
  assert.ok(!/unrelated|hidden/.test(output));
  assert.equal(calls.filter((v) => v === 'discount/get_discount_list').length, 2);
});

test('read-only live check distinguishes observed simultaneous memberships from market eligibility rules', async () => {
  const report = await checkCommerce(async (path) => {
    if (path === 'discount/get_discount_list')
      return { discount_list: [7, 8].map((discount_id) => ({ discount_id, discount_status: 'ongoing' })) };
    if (path === 'discount/get_discount') return { item_list: [{ item_id: 42 }] };
    if (path === 'voucher/get_voucher_list') return { voucher_list: [] };
    return {};
  }, []);
  assert.match(report.rows.at(-1).结果, /观察到 1 件/);
  assert.match(report.rows.at(-1).结果, /仍需核实/);
});
