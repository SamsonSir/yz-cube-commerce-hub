import test from 'node:test';
import assert from 'node:assert/strict';
import {startOptions} from '../deployment-cockpit/ziniao/start-options.mjs';

test('both store selectors explicitly load the profile without changing the read-only mode', () => {
  for (const selector of [{browserId:'id'}, {browserOauth:'alias'}]) {
    const options = startOptions(selector);
    assert.deepEqual(options, {...selector, isHeadless:false, runMode:'1',
      isWebDriverReadOnlyMode:1, isWaitPluginUpdate:0, cookieTypeLoad:0, cookieTypeSave:0});
  }
});
