import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectCodex } from '../codex-client.mjs';

function mockNodeScript(body) {
  return [process.execPath, ['-e', body]].flat();
}

test('connectCodex captures stderr lines in error messages when child exits unexpectedly', async () => {
  const client = connectCodex({
    command: mockNodeScript(`
      console.error('Auth token expired');
      console.error('Please run codex login');
      process.exit(2);
    `),
    idleTimeoutMs: 0,
  });

  await assert.rejects(
    client.request('thread/list', {}),
    error => {
      assert.match(error.message, /exited \(2\)/);
      assert.match(error.message, /Auth token expired/);
      assert.match(error.message, /Please run codex login/);
      return true;
    },
  );
  assert.equal(client.closed, true);
});

test('connectCodex closes idle child process after idleTimeoutMs', async () => {
  const client = connectCodex({
    command: mockNodeScript(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.id !== undefined) {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n');
        }
      });
    `),
    idleTimeoutMs: 80,
    requestTimeoutMs: 2000,
  });

  await client.request('ping', {});
  assert.equal(client.closed, false);

  await new Promise(resolve => setTimeout(resolve, 180));
  assert.equal(client.closed, true);
});

test('connectCodex rejects timed out requests and includes recent stderr', async () => {
  const client = connectCodex({
    command: mockNodeScript(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n');
        } else if (msg.id !== undefined) {
          console.error('slow backend stderr');
        }
      });
    `),
    requestTimeoutMs: 90,
    idleTimeoutMs: 0,
  });

  await assert.rejects(
    client.request('thread/list', {}),
    error => {
      assert.match(error.message, /timed out on thread\/list/);
      assert.match(error.message, /slow backend stderr/);
      return true;
    },
  );
  client.close();
});
