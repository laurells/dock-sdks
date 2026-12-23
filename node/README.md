# @dock-sdk/node

The official TypeScript and JavaScript SDK for the [Dock API](https://bayanddock.com/docs) (v1): delivery infrastructure for businesses. Book a delivery with one call, and Dock gets it to your customer, handling the rider, missed drops, returns and cash on delivery.

Requests and responses are the API's own snake_case JSON, fully typed.

## Install

```bash
npm install @dock-sdk/node
```

Node.js 18 or later.

## Quickstart

```ts
import { DockClient } from '@dock-sdk/node';

const dock = new DockClient(process.env.DOCK_API_KEY!, {
  // sandbox: true,      // throw unless the key is a dk_sandbox_ key
  // baseUrl: '...',     // default https://api.bayanddock.com/v1
  // timeoutMs: 15_000,  // default 30 000
});

// Price the trip
const quote = await dock.quotes.create({
  origin:      { lat: 6.4281, lng: 3.4219 }, // Adeola Odeku St, Victoria Island
  destination: { lat: 6.4350, lng: 3.4719 }, // Admiralty Way, Lekki Phase 1
  package:     { type: 'small' },
});

// Book it. idempotencyKey is sent as Idempotency-Key, so a retry never books twice.
const delivery = await dock.deliveries.create({
  quote_id: quote.id, // required with live keys
  order_reference: 'ORD-12345',
  recipient: { name: 'Ngozi Adeyemi', phone: '+2348022000002' },
  origin: {
    address: '12 Adeola Odeku St, Victoria Island, Lagos',
    lat: 6.4281, lng: 3.4219,
    contact_name: 'Emeka Obi', contact_phone: '+2348011000001',
  },
  destination: { address: '45 Admiralty Way, Lekki Phase 1, Lagos', lat: 6.4350, lng: 3.4719 },
  package: { type: 'small' },
}, { idempotencyKey: 'ORD-12345' });

console.log(delivery.id, delivery.status, delivery.tracking_url);
```

Between states over 150 km a delivery goes **hub to hub**, via a Dock hub in
each state, in 2 to 3 days: give `package: { type, weight_kg }` (it is priced
by weight). Its quote has `trip: 'hub_to_hub'`, `charged_weight_kg` and
`estimated_days`; the delivery must give the same weight, and can't be express
or cash on delivery. A `Delivery` has `trip` and, hub to hub, `hub_to_hub`
(hubs, weights, `stage`); its own statuses are `at_hub` and `in_linehaul`,
announced by `delivery.at_hub`, `delivery.linehaul_departed` and
`delivery.linehaul_arrived`.

With riders of your own on Dock (added in the dashboard and approved by Dock),
pass `carrier: 'own_riders'` on the quote and the delivery, or on a run quote
and run: it is priced as Dock's fee per delivery (per stop of a run), express
at no extra charge, offered only to your riders, and can't go hub to hub. With
live keys and no approved rider of yours it is refused with `no_own_riders`
(409). Quotes, run quotes and deliveries carry `carrier` (`'dock'` or
`'own_riders'`). Until one of your riders accepts it, `deliveries.carrierQuote(id)`
prices moving it to Dock's riders and `deliveries.switchToDock(id, {
expected_amount })` moves it.

## What's in the client

| Namespace | What it does |
|---|---|
| `dock.quotes` | Price a trip, one or in bulk |
| `dock.deliveries` | Create, list, get, cancel, change the destination, correct the recipient (`changeRecipient`), move to Dock's riders (`carrierQuote`, `switchToDock`), reschedule, events, proof, label, bulk create |
| `dock.runs` | Quote, book and read multi-stop runs: up to 5 drop-offs from one pickup with one rider |
| `dock.pods` | Find drop points near an address |
| `dock.addressSessions`, `dock.dockAddresses` | Let the customer give their address on Dock's page |
| `dock.addressRequests` | Ask a customer for their address by phone number: Dock texts them your Delivery Link |
| `dock.pickupLocations` | Your saved pickups (branches); book from one with `origin: { pickup_location_id }` |
| `dock.subMerchants` | Platforms booking for their own merchants |
| `dock.metrics` | Completion rate and other delivery metrics |
| `dock.webhooks` | Register and manage webhook endpoints |
| `dock.account`, `dock.keys`, `dock.invoices`, `dock.wallet` | Your account, API keys, invoices and wallet |

Full reference: [bayanddock.com/docs](https://bayanddock.com/docs).

## Errors

Every failed request throws a `DockApiError`:

```ts
import { DockApiError } from '@dock-sdk/node';

try {
  await dock.deliveries.cancel(delivery.id, { reason: 'Customer changed their mind' });
} catch (err) {
  if (err instanceof DockApiError) {
    err.status;      // 409 (0 if the request never reached the API)
    err.code;        // "cannot_cancel"
    err.request_id;  // "req_…": quote it to support
    err.details;     // other fields of the error
    err.retry_after; // seconds, on rate_limited
  }
}
```

## Webhooks

Verify the `X-Dock-Signature` header against the **raw** request body:

```ts
import express from 'express';
import { parseWebhookEvent, DockWebhookError } from '@dock-sdk/node';

const app = express();

app.post('/webhooks/dock', express.raw({ type: 'application/json' }), (req, res) => {
  let event;
  try {
    event = parseWebhookEvent(req.body, req.header('X-Dock-Signature'), process.env.DOCK_WEBHOOK_SECRET!);
  } catch (err) {
    if (err instanceof DockWebhookError) return res.status(400).send(err.code);
    throw err;
  }

  if (event.type === 'delivery.completed') {
    console.log('Completed:', event.data.object.order_reference);
  }
  res.json({ received: true });
});
```

Only need a yes or no? `verifyWebhookSignature(rawBody, header, secret)` returns a boolean.

## Licence

MIT
