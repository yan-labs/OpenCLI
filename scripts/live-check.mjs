#!/usr/bin/env node
/** Verify task-group cleanup, page interaction and screenshot viewport in Chrome.
 * Set OPENCLI_PROFILE to the test Chrome profile and optionally OPENCLI_ACCEPT_CLI
 * to dist/src/main.js. OPENCLI_LIVE_OUT controls the artifact directory.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const exec = promisify(execFile);
const group = `live-check-${randomBytes(6).toString('hex')}`;
const session = 'viewport-check';
const cli = process.env.OPENCLI_ACCEPT_CLI;
const out = resolve(process.env.OPENCLI_LIVE_OUT || '/tmp/opencli-live-check');
const summary = { passed: 0, artifacts: [], group, session, failures: [] };
let groupOpened = false;
let pageAttempted = false;

async function browser(...args) {
  const argv = ['browser', ...args];
  const { stdout } = await exec(cli ? process.execPath : 'opencli', cli ? [cli, ...argv] : argv, {
    timeout: 60_000, maxBuffer: 1024 * 1024, env: { ...process.env, OPENCLI_GROUP: group },
  });
  const result = JSON.parse(stdout);
  assert.equal(result.ok, true, result.error?.message);
  return result.data;
}
const page = (...args) => browser('--session', session, '--window', 'dedicated', ...args);
const viewport = () => page('eval', '({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})');
const server = createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
    <button id="click" onclick="this.dataset.clicked='yes'">Click</button>`);
});

try {
  await mkdir(out, { recursive: true });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/`;
  await browser('group', 'open', group);
  groupOpened = true;
  pageAttempted = true;
  await page('open', url);
  const natural = await viewport();

  await page('click', '#click');
  assert.equal(await page('eval', "document.querySelector('#click').dataset.clicked"), 'yes');
  summary.passed++;

  for (const width of [1440, 390]) {
    const path = join(out, `${width}.png`);
    await page('screenshot', path, '--width', String(width), '--height', '900');
    const png = await readFile(path);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), 900);
    assert.deepEqual(await viewport(), natural, 'Screenshot must restore the original viewport');
    summary.artifacts.push(path);
    summary.passed++;
  }
} catch (error) { summary.failures.push(error.stdout?.trim() || error.message); }
finally {
  if (pageAttempted) {
    try { await page('close'); } catch (error) { summary.failures.push(`close: ${error.stdout?.trim() || error.message}`); }
  }
  if (groupOpened) {
    try {
      assert.equal((await browser('group', 'close', group)).closed, true);
      summary.passed++;
    } catch (error) { summary.failures.push(`group close: ${error.stdout?.trim() || error.message}`); }
  }
  await new Promise(resolve => server.close(resolve));
}
console.log(JSON.stringify(summary));
process.exitCode = summary.failures.length ? 1 : 0;
