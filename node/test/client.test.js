// Runs against the compiled SDK: `npm test` builds first.
// Each test swaps the axios adapter for a stub, so no network is used; the
// assertions pin the exact method, path, headers and body the API accepts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  DockClient,
  DockApiError,
  DockWebhookError,
  verifyWebhookSignature,
  parseWebhookEvent,
  isDeliveryEvent,
} = require('../dist/index.js');

const DELIVERY_REQUEST = {
  quote_id: 'q1',
  order_reference: 'ORD-12345',
  recipient: { name: 'Ngozi Adeyemi', phone: '+2348022000002' },
  origin: {
    address: '12 Adeola Odeku St, VI', lat: 6.4281, lng: 3.4219,
    contact_name: 'Emeka Obi', contact_phone: '+2348011000001', instructions: 'Gate 2',
  },
  destination: { address: '45 Admiralty Way, Lekki', lat: 6.435, lng: 3.4719, instructions: null },
  package: { type: 'small', description: 'Skincare set', weight_kg: 0.8 },
  completion_policy: { max_attempts: 2, allow_pod: true, return_after: '72h' },
  fallback_pod_id: 'pod-1',
};

/** A client whose requests are captured and answered with `reply`. */
function stubbedClient(reply = { status: 200, data: {} }) {
  const client = new DockClient('dk_sandbox_test', { baseUrl: 'http://api.test/v1' });
  const calls = [];
  client.http.defaults.adapter = async (config) => {
    calls.push({
      method: config.method.toUpperCase(),
      url: config.url,
      params: config.params,
      headers: config.headers,
      body: config.data === undefined ? undefined : JSON.parse(config.data),
    });
    const { status, data, headers = {} } = typeof reply === 'function' ? reply(config) : reply;
    const response = { status, data, headers, config, statusText: String(status) };
    if (status >= 200 && status < 300) return response;
    const err = new Error(`Request failed with status code ${status}`);
    err.response = response;
    err.config = config;
    err.isAxiosError = true;
    throw err;
  };
  return { client, calls };
}

const route = (c) => `${c.method} ${c.url}`;

// ── Client ───────────────────────────────────────────────────────────────────

test('requests go to api.bayanddock.com for live and sandbox keys, unless baseUrl is given', () => {
  assert.equal(new DockClient('dk_live_test').http.defaults.baseURL, 'https://api.bayanddock.com/v1');
  assert.equal(new DockClient('dk_sandbox_test', { sandbox: true }).http.defaults.baseURL, 'https://api.bayanddock.com/v1');
  assert.equal(new DockClient('dk_live_test', { baseUrl: 'http://api.test/v1' }).http.defaults.baseURL, 'http://api.test/v1');
});

test('sandbox: true refuses a key that is not a sandbox key', () => {
  new DockClient('dp_sandbox_test', { sandbox: true }); // issued before the Dock rename
  assert.throws(() => new DockClient('dk_live_test', { sandbox: true }), /dk_sandbox_/);
  assert.throws(() => new DockClient('dk_live_test', { sandbox: true, baseUrl: 'http://api.test/v1' }), /dk_sandbox_/);
});

// ── Quotes ───────────────────────────────────────────────────────────────────

test('quotes.create posts the nested snake_case body to /quotes and returns the bare Quote', async () => {
  const { client, calls } = stubbedClient({ status: 201, data: { id: 'q1', object: 'quote', amount: 1030 } });
  const body = { origin: { lat: 6.4281, lng: 3.4219 }, destination: { lat: 6.435, lng: 3.4719 }, package: { type: 'small' } };
  const quote = await client.quotes.create(body);
  assert.equal(quote.id, 'q1');
  assert.equal(route(calls[0]), 'POST /quotes');
  assert.deepEqual(calls[0].body, body);
});

test('quotes.createBulk wraps items in { quotes }', async () => {
  const reply = { object: 'bulk_result', results: [], summary: { total: 1, succeeded: 1, failed: 0 } };
  const { client, calls } = stubbedClient({ status: 207, data: reply });
  const item = { origin: { lat: 1, lng: 2 }, destination: { lat: 3, lng: 4 }, order_reference: 'o-1' };
  assert.deepEqual(await client.quotes.createBulk([item]), reply);
  assert.equal(route(calls[0]), 'POST /quotes/bulk');
  assert.deepEqual(calls[0].body, { quotes: [item] });
});

// ── Runs ─────────────────────────────────────────────────────────────────────

test('runs.quote posts the stops to /run_quotes and returns the RunQuote', async () => {
  const { client, calls } = stubbedClient({ status: 201, data: { id: 'rq1', object: 'run_quote', amount: 6200 } });
  const body = {
    origin: { pickup_location_id: 'pl_1' },
    stops: [{ destination: { lat: 6.435, lng: 3.4719 } }, { destination: { lat: 6.5095, lng: 3.3711 }, package: { type: 'large' } }],
  };
  assert.equal((await client.runs.quote(body)).id, 'rq1');
  assert.equal(route(calls[0]), 'POST /run_quotes');
  assert.deepEqual(calls[0].body, body);
});

test('runs.create posts the run with Idempotency-Key; runs.get reads it by its encoded id', async () => {
  const { client, calls } = stubbedClient({ status: 201, data: { id: 'r1', object: 'run', deliveries: [] } });
  const body = {
    quote_id: 'rq1', order_reference: 'RUN-7', origin: DELIVERY_REQUEST.origin,
    stops: [
      { recipient: DELIVERY_REQUEST.recipient, destination: DELIVERY_REQUEST.destination, package: { type: 'small' } },
      { destination: { dock_address: 'DA-7Q3M-9KXP' }, package: { type: 'small' }, cash_on_delivery: { amount: 5000 } },
    ],
  };
  assert.equal((await client.runs.create(body, { idempotencyKey: 'RUN-7' })).id, 'r1');
  assert.equal(route(calls[0]), 'POST /runs');
  assert.deepEqual(calls[0].body, body);
  assert.equal(calls[0].headers['Idempotency-Key'], 'RUN-7');
  await client.runs.get('r/1');
  assert.equal(route(calls[1]), 'GET /runs/r%2F1');
});

// ── Deliveries ───────────────────────────────────────────────────────────────

test('deliveries.create sends exactly the contract body with Idempotency-Key', async () => {
  const { client, calls } = stubbedClient({ status: 201, data: { id: 'd1', object: 'delivery', status: 'created' } });
  const delivery = await client.deliveries.create(DELIVERY_REQUEST, { idempotencyKey: 'ORD-12345' });

  assert.equal(delivery.id, 'd1');
  assert.equal(route(calls[0]), 'POST /deliveries');
  assert.deepEqual(calls[0].body, DELIVERY_REQUEST);
  assert.equal(calls[0].headers['Idempotency-Key'], 'ORD-12345');
  assert.equal(calls[0].headers.Authorization, 'Bearer dk_sandbox_test');
});

test('deliveries.create omits Idempotency-Key when not given', async () => {
  const { client, calls } = stubbedClient({ status: 201, data: { id: 'd1' } });
  await client.deliveries.create(DELIVERY_REQUEST);
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
});

test('deliveries.events returns the timeline with each event\'s type and changes', async () => {
  const timeline = {
    object: 'delivery_timeline',
    delivery_id: 'd1',
    status: 'assigned',
    events: [
      { id: 'e1', from_status: null, status: 'created', actor: 'business', reason: null,
        occurred_at: '2026-09-28T10:00:00.000Z', type: 'status_changed', changes: null },
      { id: 'e2', from_status: 'assigned', status: 'assigned', actor: 'business', reason: 'Destination changed',
        occurred_at: '2026-09-28T10:05:00.000Z', type: 'destination_changed',
        changes: {
          destination: {
            from: { address: '45 Admiralty Way, Lekki', lat: 6.435, lng: 3.4719 },
            to: { address: '9 Allen Avenue, Ikeja', lat: 6.6018, lng: 3.3515 },
          },
          price: { from: 1030, to: 2140, currency: 'NGN' },
          fallback_pod_cleared: true,
        } },
      { id: 'e3', from_status: 'rescheduled', status: 'rescheduled', actor: 'recipient', reason: null,
        occurred_at: '2026-09-29T08:00:00.000Z', type: 'redelivery_moved',
        changes: { redelivery_at: { from: '2026-09-29T09:00:00.000Z', to: '2026-09-29T13:00:00.000Z' } } },
    ],
    custody: [],
  };
  const { client, calls } = stubbedClient({ status: 200, data: timeline });
  const result = await client.deliveries.events('d1');
  assert.equal(route(calls[0]), 'GET /deliveries/d1/events');
  assert.deepEqual(result, timeline);
  assert.deepEqual(result.events.map((e) => e.type), ['status_changed', 'destination_changed', 'redelivery_moved']);
  assert.equal(result.events[1].changes.price.to, 2140);
});

test('deliveries.createBulk posts { deliveries } with Idempotency-Key', async () => {
  const reply = {
    object: 'bulk_result',
    results: [{ index: 0, success: true, data: { id: 'd1' } }],
    summary: { total: 1, succeeded: 1, failed: 0 },
  };
  const { client, calls } = stubbedClient({ status: 207, data: reply });
  assert.deepEqual(await client.deliveries.createBulk([DELIVERY_REQUEST], { idempotencyKey: 'batch-1' }), reply);
  assert.equal(route(calls[0]), 'POST /deliveries/bulk');
  assert.deepEqual(calls[0].body, { deliveries: [DELIVERY_REQUEST] });
  assert.equal(calls[0].headers['Idempotency-Key'], 'batch-1');
});

test('deliveries.list passes snake_case filters and returns the list', async () => {
  const reply = { object: 'list', data: [], total: 0, limit: 50, offset: 0 };
  const { client, calls } = stubbedClient({ status: 200, data: reply });
  assert.deepEqual(await client.deliveries.list({ status: 'en_route', order_reference: 'o-1', limit: 50, offset: 0 }), reply);
  assert.equal(route(calls[0]), 'GET /deliveries');
  assert.deepEqual(calls[0].params, { status: 'en_route', order_reference: 'o-1', limit: 50, offset: 0 });
});

test('deliveries.list filters by Dock\'s reference', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: { object: 'list', data: [], total: 0, limit: 20, offset: 0 } });
  await client.deliveries.list({ reference: 'DL-7K4P-QX2M' });
  assert.deepEqual(calls[0].params, { reference: 'DL-7K4P-QX2M' });
});

test('deliveries read endpoints use /deliveries/{id}/…, encoding the id', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: { object: 'x' } });
  await client.deliveries.get('d/1');
  await client.deliveries.events('d1');
  await client.deliveries.proof('d1');
  await client.deliveries.redeliverySlots('d1');
  assert.deepEqual(calls.map(route), [
    'GET /deliveries/d%2F1',
    'GET /deliveries/d1/events',
    'GET /deliveries/d1/proof',
    'GET /deliveries/d1/redelivery_slots',
  ]);
});

test('deliveries.cancel posts { reason } (or {}) and sends no Idempotency-Key', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: { id: 'd1', status: 'cancelled' } });
  assert.equal((await client.deliveries.cancel('d1', { reason: 'Customer request' })).status, 'cancelled');
  await client.deliveries.cancel('d1');
  assert.equal(route(calls[0]), 'POST /deliveries/d1/cancel');
  assert.deepEqual(calls[0].body, { reason: 'Customer request' });
  assert.deepEqual(calls[1].body, {});
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
});

test('deliveries.markReady posts {} to /ready and sends no Idempotency-Key', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: { id: 'd1', status: 'created', ready_for_pickup_at: '2026-12-07T10:00:00.000Z' } });
  assert.equal((await client.deliveries.markReady('d1')).status, 'created');
  assert.equal(route(calls[0]), 'POST /deliveries/d1/ready');
  assert.deepEqual(calls[0].body, {});
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
});

test('deliveries.create passes ready_for_pickup: false through', async () => {
  const { client, calls } = stubbedClient({ status: 201, data: { id: 'd1', status: 'awaiting_ready' } });
  await client.deliveries.create({ ...DELIVERY_REQUEST, ready_for_pickup: false }, { idempotencyKey: 'k-ready' });
  assert.equal(calls[0].body.ready_for_pickup, false);
});

test('deliveries.reschedule posts { redelivery_at } with Idempotency-Key', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: { id: 'd1', status: 'rescheduled' } });
  await client.deliveries.reschedule('d1', { redelivery_at: '2026-09-30T09:00:00.000Z' }, { idempotencyKey: 'r-1' });
  assert.equal(route(calls[0]), 'POST /deliveries/d1/reschedule');
  assert.deepEqual(calls[0].body, { redelivery_at: '2026-09-30T09:00:00.000Z' });
  assert.equal(calls[0].headers['Idempotency-Key'], 'r-1');
});

test('deliveries.changeDestination posts { destination, quote_id } with Idempotency-Key', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: { id: 'd1' } });
  const body = { destination: { address: '9 Allen Avenue, Ikeja', lat: 6.6018, lng: 3.3515, instructions: null }, quote_id: 'q2' };
  await client.deliveries.changeDestination('d1', body, { idempotencyKey: 'dest-1' });
  assert.equal(route(calls[0]), 'POST /deliveries/d1/destination');
  assert.deepEqual(calls[0].body, body);
  assert.equal(calls[0].headers['Idempotency-Key'], 'dest-1');
});

test('deliveries.changeRecipient posts { recipient } with Idempotency-Key', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: { id: 'd1' } });
  const body = { recipient: { phone: '+2348031110002', name: 'Ngozi Eze' } };
  await client.deliveries.changeRecipient('d1', body, { idempotencyKey: 'rcp-1' });
  assert.equal(route(calls[0]), 'POST /deliveries/d1/recipient');
  assert.deepEqual(calls[0].body, body);
  assert.equal(calls[0].headers['Idempotency-Key'], 'rcp-1');
});

test('deliveries.switchToDock posts { carrier: dock, expected_amount } with Idempotency-Key', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: { id: 'd1' } });
  await client.deliveries.carrierQuote('d1');
  await client.deliveries.switchToDock('d1', { expected_amount: 2480 }, { idempotencyKey: 'sw-1' });
  assert.equal(route(calls[0]), 'POST /deliveries/d1/carrier/quote');
  assert.equal(route(calls[1]), 'POST /deliveries/d1/carrier');
  assert.deepEqual(calls[1].body, { carrier: 'dock', expected_amount: 2480 });
  assert.equal(calls[1].headers['Idempotency-Key'], 'sw-1');
});

test('deliveries.label returns the PDF bytes', async () => {
  const pdf = Buffer.from('%PDF-1.4');
  const { client, calls } = stubbedClient({ status: 200, data: pdf });
  const bytes = await client.deliveries.label('d1');
  assert.equal(route(calls[0]), 'GET /deliveries/d1/label');
  assert.ok(Buffer.isBuffer(bytes));
  assert.equal(bytes.toString(), '%PDF-1.4');
});

// ── Pods and reference data ──────────────────────────────────────────────────

// ── Saved destinations, address sessions, Dock addresses ────────────────────

test('quotes and deliveries take a saved destination, the recipient left to the customer', async () => {
  const { client, calls } = stubbedClient({ status: 201, data: { id: 'x' } });
  await client.quotes.create({ origin: { lat: 6.4281, lng: 3.4219 }, destination: { address_session: 'as_1' } });
  const { recipient: _r, destination: _d, ...rest } = DELIVERY_REQUEST;
  await client.deliveries.create({ ...rest, destination: { dock_address: 'DA-7Q3M-9KXP', instructions: 'Blue gate' } }, { idempotencyKey: 'k1' });
  assert.deepEqual(calls[0].body.destination, { address_session: 'as_1' });
  assert.equal(route(calls[1]), 'POST /deliveries');
  assert.deepEqual(calls[1].body.destination, { dock_address: 'DA-7Q3M-9KXP', instructions: 'Blue gate' });
  assert.equal(calls[1].body.recipient, undefined);
});

test('addressSessions.create posts the body with Idempotency-Key; retrieve encodes the id', async () => {
  const session = { id: 'as 1', object: 'address_session', status: 'open', url: 'https://bayanddock.com/a/t' };
  const { client, calls } = stubbedClient({ status: 201, data: session });
  const body = { order_reference: 'ORD-1042', return_url: 'https://store.ng/done', phone: '08022000002' };
  assert.deepEqual(await client.addressSessions.create(body, { idempotencyKey: 'ORD-1042' }), session);
  await client.addressSessions.create();
  await client.addressSessions.retrieve('as 1');
  assert.equal(route(calls[0]), 'POST /address_sessions');
  assert.deepEqual(calls[0].body, body);
  assert.equal(calls[0].headers['Idempotency-Key'], 'ORD-1042');
  assert.deepEqual(calls[1].body, {});
  assert.equal(calls[1].headers['Idempotency-Key'], undefined);
  assert.equal(route(calls[2]), 'GET /address_sessions/as%201');
});

test('addressRequests.create posts the phone with Idempotency-Key and returns the request', async () => {
  const reply = { object: 'address_request', status: 'texted', phone: '+2348022000002', livemode: true, link_url: 'https://bayanddock.com/d/t' };
  const { client, calls } = stubbedClient({ status: 201, data: reply });
  assert.deepEqual(await client.addressRequests.create({ phone: '08022000002' }, { idempotencyKey: 'ORD-77' }), reply);
  await client.addressRequests.create({ phone: '08022000002' });
  assert.equal(route(calls[0]), 'POST /address_requests');
  assert.deepEqual(calls[0].body, { phone: '08022000002' });
  assert.equal(calls[0].headers['Idempotency-Key'], 'ORD-77');
  assert.equal(calls[1].headers['Idempotency-Key'], undefined);
});

test('addressRequests.create: a limit refusal carries link_url in details', async () => {
  const error = { code: 'limit_reached', message: 'Send the customer link_url yourself.', limit: 'number', link_url: 'https://bayanddock.com/d/t', request_id: 'req_1' };
  const { client } = stubbedClient({ status: 429, data: { error } });
  await assert.rejects(client.addressRequests.create({ phone: '08022000002' }), (err) => {
    assert.ok(err instanceof DockApiError);
    assert.equal(err.status, 429);
    assert.equal(err.code, 'limit_reached');
    assert.equal(err.details.link_url, 'https://bayanddock.com/d/t');
    assert.equal(err.details.limit, 'number');
    return true;
  });
});

test('dockAddresses.retrieve reads /dock_addresses/{code}', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: { object: 'dock_address', code: 'DA-7Q3M-9KXP' } });
  const address = await client.dockAddresses.retrieve('DA-7Q3M-9KXP');
  assert.equal(route(calls[0]), 'GET /dock_addresses/DA-7Q3M-9KXP');
  assert.equal(address.code, 'DA-7Q3M-9KXP');
});

test('pods.nearby queries /pods/nearby with snake_case params and returns the list', async () => {
  const reply = { object: 'list', data: [{ id: 'pod-1', object: 'pod', distance_km: 0.4 }], total: 1, limit: 1, offset: 0 };
  const { client, calls } = stubbedClient({ status: 200, data: reply });
  const params = { lat: 6.4281, lng: 3.4219, package_type: 'small', radius_km: 3, at: '2026-09-27T14:00:00.000Z' };
  assert.deepEqual(await client.pods.nearby(params), reply);
  assert.equal(route(calls[0]), 'GET /pods/nearby');
  assert.deepEqual(calls[0].params, params);
});

test('metrics.get queries /metrics with from/to and returns the metrics as sent', async () => {
  const metrics = {
    object: 'delivery_metrics',
    period: { from: '2026-09-01T00:00:00.000Z', to: '2026-09-30T00:00:00.000Z' },
    environment: 'live',
    volume: { created: 11, cancelled: 1, in_progress: 1, resolved: 9, completed: 6, returned: 2, failed: 1 },
    completion_rate: 0.6667,
    first_attempt_completion_rate: 0.4444,
    exception_recovery_rate: 0.4,
    return_rate: 0.2222,
    cancellation_rate: 0.0909,
    completed_via: { door: 4, authorized_recipient: 1, drop_point: 1 },
    completion_time_minutes: { median: 55, p90: null },
    price_per_completed_delivery: 1500,
  };
  const { client, calls } = stubbedClient({ status: 200, data: metrics });
  const params = { from: '2026-09-01T00:00:00.000Z', to: '2026-09-30T00:00:00.000Z' };
  assert.deepEqual(await client.metrics.get(params), metrics);
  assert.equal(route(calls[0]), 'GET /metrics');
  assert.deepEqual(calls[0].params, params);

  await client.metrics.get();
  assert.equal(route(calls[1]), 'GET /metrics');
  assert.deepEqual(calls[1].params, {});
});

test('pricing, pickup slots and address validation keep their paths', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: {} });
  await client.getPricing();
  await client.getPickupSlots();
  await client.validateAddress({ address: '12 Allen Avenue, Ikeja' });
  assert.deepEqual(calls.map(route), ['GET /pricing', 'GET /slots', 'POST /address/validate']);
  assert.deepEqual(calls[2].body, { address: '12 Allen Avenue, Ikeja' });
});

// ── Account, keys, webhooks, invoices, wallet ────────────────────────────────

test('account and key management use /account…', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: {} });
  await client.account.get();
  await client.account.usage();
  await client.keys.create({ name: 'Server', environment: 'live', scopes: ['deliveries:read'], expires_at: '2027-01-01T00:00:00.000Z' });
  await client.keys.list();
  await client.keys.revoke('k1');
  assert.deepEqual(calls.map(route), [
    'GET /account',
    'GET /account/usage',
    'POST /account/keys',
    'GET /account/keys',
    'DELETE /account/keys/k1',
  ]);
  assert.deepEqual(calls[2].body, {
    name: 'Server', environment: 'live', scopes: ['deliveries:read'], expires_at: '2027-01-01T00:00:00.000Z',
  });
});

test('webhook management uses /account/webhooks with snake_case bodies', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: {} });
  await client.webhooks.create({ url: 'https://example.ng/hook', events: ['delivery.completed'] });
  await client.webhooks.list();
  await client.webhooks.update('w1', { is_active: false });
  await client.webhooks.delete('w1');
  await client.webhooks.test('w1');
  await client.webhooks.deliveries('w1', { status: 'failed', limit: 10 });
  await client.webhooks.events();
  assert.deepEqual(calls.map(route), [
    'POST /account/webhooks',
    'GET /account/webhooks',
    'PUT /account/webhooks/w1',
    'DELETE /account/webhooks/w1',
    'POST /account/webhooks/w1/test',
    'GET /account/webhooks/w1/deliveries',
    'GET /webhook-events',
  ]);
  assert.deepEqual(calls[2].body, { is_active: false });
  assert.deepEqual(calls[5].params, { status: 'failed', limit: 10 });
});

test('invoices and wallet keep their paths', async () => {
  const { client, calls } = stubbedClient({ status: 200, data: Buffer.from('%PDF') });
  await client.invoices.list();
  await client.invoices.get('i1');
  await client.invoices.pdf('i1');
  await client.wallet.get();
  await client.wallet.balance();
  await client.wallet.transactions({ type: 'delivery_charge' });
  await client.wallet.topUp(5000);
  assert.deepEqual(calls.map(route), [
    'GET /account/invoices',
    'GET /account/invoices/i1',
    'GET /account/invoices/i1/pdf',
    'GET /wallet',
    'GET /wallet/balance',
    'GET /wallet/transactions',
    'POST /wallet/topup',
  ]);
  assert.deepEqual(calls[5].params, { type: 'delivery_charge' });
  assert.deepEqual(calls[6].body, { amount: 5000 });
});

// ── Errors ───────────────────────────────────────────────────────────────────

test('errors carry status, code, message, request_id and details from the API error shape', async () => {
  const slots = [{ object: 'redelivery_slot', starts_at: '2026-09-30T09:00:00.000Z', ends_at: '2026-09-30T11:00:00.000Z' }];
  const { client } = stubbedClient({
    status: 422,
    headers: { 'x-request-id': 'req_header' },
    data: { error: { code: 'invalid_slot', message: 'That slot is not available', request_id: 'req_body', available_slots: slots } },
  });
  await assert.rejects(client.deliveries.reschedule('d1', { redelivery_at: '2026-09-30T10:00:00Z' }), (err) => {
    assert.ok(err instanceof DockApiError);
    assert.equal(err.status, 422);
    assert.equal(err.code, 'invalid_slot');
    assert.equal(err.message, 'That slot is not available');
    assert.equal(err.request_id, 'req_body');
    assert.deepEqual(err.details, { available_slots: slots });
    return true;
  });
});

test('request_id falls back to the X-Request-Id header', async () => {
  const { client } = stubbedClient({
    status: 404,
    headers: { 'x-request-id': 'req_header' },
    data: { error: { code: 'not_found', message: 'Delivery not found' } },
  });
  await assert.rejects(client.deliveries.get('missing'), (err) => {
    assert.equal(err.request_id, 'req_header');
    assert.equal(err.code, 'not_found');
    assert.deepEqual(err.details, {});
    return true;
  });
});

test('binary endpoints parse JSON error bodies returned as bytes', async () => {
  const body = { error: { code: 'not_found', message: 'Delivery not found', request_id: 'req_1' } };
  const { client } = stubbedClient({ status: 404, data: Buffer.from(JSON.stringify(body)) });
  await assert.rejects(client.deliveries.label('d1'), (err) => {
    assert.equal(err.code, 'not_found');
    assert.equal(err.request_id, 'req_1');
    return true;
  });
});

test('a rate-limited error says how long to wait', async () => {
  const { client } = stubbedClient({
    status: 429,
    headers: { 'retry-after': '23' },
    data: { error: { code: 'rate_limited', message: 'Rate limit of 60 requests/minute exceeded.', request_id: 'r' } },
  });
  await assert.rejects(client.deliveries.list(), (err) => {
    assert.equal(err.code, 'rate_limited');
    assert.equal(err.retry_after, 23);
    return true;
  });
});

test('a request that never reached the API has status 0', async () => {
  const client = new DockClient('dk_sandbox_test', { baseUrl: 'http://api.test/v1' });
  client.http.defaults.adapter = async () => { throw Object.assign(new Error('socket hang up'), { isAxiosError: true }); };
  await assert.rejects(client.deliveries.get('d1'), (err) => {
    assert.equal(err.status, 0);
    assert.equal(err.code, undefined);
    assert.equal(err.request_id, undefined);
    return true;
  });
});

// ── Webhooks ─────────────────────────────────────────────────────────────────

const SECRET = 'whsec_test';
const EVENT = {
  id: 'evt_1',
  type: 'delivery.completed',
  api_version: '2026-09-28',
  created_at: '2026-09-28T10:00:00.000Z',
  data: { object: { id: 'd1', object: 'delivery', status: 'completed' } },
};
const sign = (t, body, secret = SECRET) => crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');

test('verifyWebhookSignature accepts a valid signature', () => {
  const body = JSON.stringify(EVENT);
  const t = Math.floor(Date.now() / 1000);
  const header = `t=${t},v1=${sign(t, body)}`;
  assert.equal(verifyWebhookSignature(body, header, SECRET), true);
  assert.equal(verifyWebhookSignature(Buffer.from(body), header, SECRET), true);
  assert.equal(verifyWebhookSignature(body, `t=${t},v1=${'0'.repeat(64)},v1=${sign(t, body)}`, SECRET), true);
});

test('verifyWebhookSignature rejects tampered bodies, wrong secrets and malformed headers', () => {
  const body = JSON.stringify(EVENT);
  const t = Math.floor(Date.now() / 1000);
  const header = `t=${t},v1=${sign(t, body)}`;
  assert.equal(verifyWebhookSignature(body.replace('completed', 'cancelled'), header, SECRET), false);
  assert.equal(verifyWebhookSignature(body, header, 'whsec_other'), false);
  assert.equal(verifyWebhookSignature(body, `t=${t + 1},v1=${sign(t, body)}`, SECRET), false);
  assert.equal(verifyWebhookSignature(body, `t=${t},v1=abc`, SECRET), false);
  assert.equal(verifyWebhookSignature(body, `v1=${sign(t, body)}`, SECRET), false);
  assert.equal(verifyWebhookSignature(body, undefined, SECRET), false);
});

test('verifyWebhookSignature rejects stale timestamps unless tolerance is 0', () => {
  const body = JSON.stringify(EVENT);
  const old = Math.floor(Date.now() / 1000) - 600;
  const header = `t=${old},v1=${sign(old, body)}`;
  assert.equal(verifyWebhookSignature(body, header, SECRET), false);
  assert.equal(verifyWebhookSignature(body, header, SECRET, 900), true);
  assert.equal(verifyWebhookSignature(body, header, SECRET, 0), true);
});

test('parseWebhookEvent returns the verified envelope', () => {
  const body = JSON.stringify(EVENT);
  const t = Math.floor(Date.now() / 1000);
  const event = parseWebhookEvent(body, `t=${t},v1=${sign(t, body)}`, SECRET);
  assert.deepEqual(event, EVENT);
  assert.equal(event.data.object.status, 'completed');
});

test('parseWebhookEvent takes the events that are not about a delivery too; isDeliveryEvent tells them apart', () => {
  const t = Math.floor(Date.now() / 1000);
  for (const [type, object] of [
    ['address_session.completed', { object: 'address_session', id: 'as_1', status: 'completed' }],
    ['delivery_link.submitted', { object: 'delivery_link_submission', id: 'ls_1', status: 'new' }],
  ]) {
    const body = JSON.stringify({ ...EVENT, type, data: { object } });
    const event = parseWebhookEvent(body, `t=${t},v1=${sign(t, body)}`, SECRET);
    assert.equal(event.type, type);
    assert.equal(event.data.object.object, object.object);
    assert.equal(isDeliveryEvent(event), false);
  }
  assert.equal(isDeliveryEvent(EVENT), true);
});

test('parseWebhookEvent throws on a tampered, stale or non-envelope body', () => {
  const t = Math.floor(Date.now() / 1000);
  const body = JSON.stringify(EVENT);
  const isError = (code) => (err) => err instanceof DockWebhookError && err.code === code;

  assert.throws(() => parseWebhookEvent(body + ' ', `t=${t},v1=${sign(t, body)}`, SECRET), isError('invalid_signature'));
  const old = t - 600;
  assert.throws(() => parseWebhookEvent(body, `t=${old},v1=${sign(old, body)}`, SECRET), isError('invalid_signature'));

  const legacy = JSON.stringify({ id: 'evt_1', event: 'shipment.delivered', data: {} });
  assert.throws(() => parseWebhookEvent(legacy, `t=${t},v1=${sign(t, legacy)}`, SECRET), isError('invalid_payload'));
  assert.throws(() => parseWebhookEvent('not json', `t=${t},v1=${sign(t, 'not json')}`, SECRET), isError('invalid_payload'));
});
