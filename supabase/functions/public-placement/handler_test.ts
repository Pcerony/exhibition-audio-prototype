import assert from 'node:assert/strict';
import { createHandler } from './handler.ts';

const token = 'e'.repeat(48);
const pin = { source: 'pin', lat: 33.59, lng: 130.4 };
const placement = { mapVersion: 'fukuoka-road-73-v13', pieceCode: 'D1', x: 300, y: 400 };
const recommendation = { ...placement, state: 'assigned', confirmedLocation: pin };
const request = (suffix = `?token=${token}`, method = 'GET') => new Request(`https://local/${suffix}`, { method });
function fixture(overrides: Record<string, unknown> = {}, audioError = false) {
  const reads: string[] = [];
  const data = {
    tag: {
      id: 'tag', label: 'label', status: 'bound', createdAt: '2026-10-17', token,
      recording: { id: 'recording', createdAt: '2026-10-17', durationSeconds: 1, transcript: 'draft', object_path: 'private' },
    },
    placement, recommendation, memoryLocation: pin, ...overrides,
  };
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: reads.at(-1) === 'recording_audio_state' ? { active_version_id: 'edited' } : { duration: 2, object_path: 'private' }, error: audioError }),
  };
  const handler = createHandler(() => ({
    rpc: async (name: string, args: unknown) => {
      assert.equal(name, 'public_tag_placement');
      assert.deepEqual(args, { p_token: token });
      return { data, error: null };
    },
    from: (table: string) => { reads.push(table); return query; },
  }) as never);
  return { handler, data, reads };
}

Deno.test('only GET with a valid token reaches the RPC', async () => {
  const handler = createHandler(() => { throw Error('unexpected client'); });
  assert.equal((await handler(request('', 'POST'))).status, 405);
  for (const suffix of ['', '?token=ABC']) {
    const response = await handler(request(suffix));
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { code: 'TAG_NOT_FOUND' });
  }
});

Deno.test('returns placement, recommendation and primary duration without private fields', async () => {
  const { handler } = fixture();
  const response = await handler(request());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.placement, placement);
  assert.deepEqual(body.recommendation, recommendation);
  assert.deepEqual(body.tag.recording, { id: 'recording', createdAt: '2026-10-17', durationSeconds: 2 });
  assert.doesNotMatch(JSON.stringify(body), /token|object_path|transcript|draft/);
});

Deno.test('disabled responses are fail-closed and do not resolve audio', async () => {
  const { handler, data, reads } = fixture();
  data.tag.status = 'disabled';
  const body = await (await handler(request())).json();
  assert.equal(body.tag.status, 'disabled');
  for (const field of [body.tag.recording, body.placement, body.memoryLocation, body.recommendation]) assert.equal(field, null);
  assert.deepEqual(reads, []);
});

Deno.test('preserves memory locations without deriving unsaved recommendations', async () => {
  for (const memoryLocation of [pin, { source: 'place', placeId: 'fixture' }]) {
    const response = await fixture({ recommendation: null, memoryLocation }).handler(request());
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.recommendation, null);
    assert.deepEqual(body.memoryLocation, memoryLocation);
    assert.doesNotMatch(JSON.stringify(body), /token|object_path|transcript|draft/);
  }
});

Deno.test('RPC and primary audio failures are unavailable; missing rows are not found', async () => {
  assert.equal((await fixture({}, true).handler(request())).status, 503);
  for (const [error, status] of [[null, 404], [{}, 503]]) {
    const handler = createHandler(() => ({ rpc: async () => ({ data: null, error }) }) as never);
    assert.equal((await handler(request())).status, status);
  }
});
