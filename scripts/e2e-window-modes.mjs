#!/usr/bin/env node
/** Check task window ownership in a dedicated test Chrome profile. Uses opencli on PATH. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const task = `window-check-${Date.now().toString(36)}`;
const sessions = ['window-check-primary', 'window-check-secondary'];
const env = { ...process.env };
delete env.OPENCLI_GROUP;
const profile = process.env.OPENCLI_PROFILE;
if (!profile) throw new Error('Set OPENCLI_PROFILE to the test Chrome profile alias or context ID.');

async function cli(args, group) {
  let stdout;
  try {
    ({ stdout } = await run('opencli', ['--profile', profile, ...args], {
      env: { ...env, ...(group && { OPENCLI_GROUP: group }) },
      timeout: 35_000,
    }));
  } catch (error) {
    if (!error.stdout) throw error;
    stdout = error.stdout;
  }
  return JSON.parse(stdout);
}

async function success(args, group) {
  const result = await cli(args, group);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return result.data;
}

assert.equal((await cli(['browser', '--session', sessions[0], 'open', 'https://example.com/'])).error.code, 'group_required');
const opened = await success(['browser', 'group', 'open', task]);
try {
  await success(['browser', '--session', sessions[0], '--window', 'dedicated', 'open', 'https://example.com/'], task);
  await success(['browser', '--session', sessions[1], 'tab', 'new', 'https://example.org/'], task);
  const leases = (await success(['browser', 'sessions'])).filter(lease => lease.group === task);
  assert.equal(leases.length, 2);
  assert(leases.every(lease => lease.windowId === opened.windowId && lease.contextId === opened.contextId));
  const blocked = await cli(['browser', 'group', 'close', task]);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'group_has_tabs');
  assert.equal(blocked.error.details.remaining, 2);
  assert.deepEqual(blocked.error.details.tabs.map(tab => tab.session).sort(), sessions);
} finally {
  for (const session of sessions) {
    await success(['browser', '--session', session, 'close'], task);
  }
  await success(['browser', 'group', 'close', task]);
}
const windows = await success(['browser', 'chrome', 'call', 'windows.getAll', '[{"populate":true}]']);
assert(!windows.some(window => window.id === opened.windowId));
console.log('Chrome task window reused and closed after both tabs were released.');
