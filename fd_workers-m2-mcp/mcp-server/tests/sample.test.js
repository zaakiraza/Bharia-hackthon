// Sample tests. They start your server the way the grader does and call it with an MCP client.
// Start the platform first (see the README), then run: npm test
// The real grading suite is hidden; each push shows how many hidden checks pass.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

let client;
before(async () => {
  client = new Client({ name: 'sample-tests', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: 'npm',
      args: ['start', '--silent'],
      env: {
        ...process.env,
        LM_URL: process.env.LM_URL ?? 'http://localhost:3000',
        LM_USER: 'dispatch@lastmile.pk',
        LM_PASSWORD: 'Password123!',
      },
    }),
  );
});
after(() => client?.close());

const json = (r) => JSON.parse(r.content[0].text);

test('the server lists search_shipments', async () => {
  const { tools } = await client.listTools();
  assert.ok(tools.some((t) => t.name === 'search_shipments'));
});

test('search_shipments returns an array', async () => {
  const r = await client.callTool({ name: 'search_shipments', arguments: { zone: 'north' } });
  assert.equal(r.isError ?? false, false);
  assert.ok(Array.isArray(json(r)));
});

test('get_shipment returns the shipment asked for', async () => {
  const r = await client.callTool({ name: 'get_shipment', arguments: { shipment_id: 'SHP-000001' } });
  assert.equal(json(r).id, 'SHP-000001');
});
