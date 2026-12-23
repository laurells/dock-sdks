# Dock PHP SDK

Official PHP SDK for the [Dock](https://bayanddock.com) API v1. Dock is delivery infrastructure for businesses.

## Requirements

- PHP >= 7.4
- Extensions: `ext-curl`, `ext-json`

## Installation

```bash
composer require dock/sdk
```

## Quick start

Requests and responses are the API's own **snake_case** JSON, as PHP arrays. Enum values are
lowercase (`"small"`, `"en_route"`). Money is naira (`currency: "NGN"`). The API refuses
unknown fields with `400`, so a misspelt key fails loudly instead of being ignored.

```php
require_once __DIR__ . '/vendor/autoload.php';

use Dock\DockClient;

$client = new DockClient(getenv('DOCK_API_KEY'));

// 1. Quote the route
$quote = $client->quotes->create([
    'origin'      => ['lat' => 6.4281, 'lng' => 3.4219], // 12 Adeola Odeku St, Victoria Island
    'destination' => ['lat' => 6.4350, 'lng' => 3.4719], // 45 Admiralty Way, Lekki Phase 1
    'package'     => ['type' => 'small'],
]);
echo "₦{$quote['amount']}, ~{$quote['duration_min']} min\n";

// 2. Create the delivery: same route, same package type
$delivery = $client->deliveries->create([
    'quote_id'        => $quote['id'], // required with live keys; single use; expires in 10 min
    'order_reference' => 'ORD-12345',
    'recipient'       => ['name' => 'Ngozi Adeyemi', 'phone' => '+2348022000002'],
    'origin'          => [
        'address'       => '12 Adeola Odeku St, Victoria Island, Lagos',
        'lat'           => 6.4281,
        'lng'           => 3.4219,
        'contact_name'  => 'Emeka Obi',
        'contact_phone' => '+2348011000001',
        'instructions'  => 'Gate 2',
    ],
    'destination'     => [
        'address' => '45 Admiralty Way, Lekki Phase 1, Lagos',
        'lat'     => 6.4350,
        'lng'     => 3.4719,
    ],
    'package'           => ['type' => 'small', 'description' => 'Skincare set', 'weight_kg' => 0.8],
    'completion_policy' => ['max_attempts' => 2, 'allow_pod' => true, 'return_after' => '72h'],
], 'ORD-12345'); // optional Idempotency-Key

echo $delivery['status'];       // "created"
echo $delivery['tracking_url'];
echo $delivery['pickup_code'];  // give this to the rider at pickup
```

## Configuration

Live (`dk_live_…`) and sandbox (`dk_sandbox_…`) keys both use `https://api.bayanddock.com/v1`;
the key decides the environment.

```php
$client = new DockClient('dk_sandbox_...', ['sandbox' => true]);                     // throws unless it is a sandbox key
$client = new DockClient('dk_live_...', ['timeout' => 60]);                          // seconds
$client = new DockClient('dk_live_...', ['baseUrl' => 'http://localhost:4000/v1']); // custom host
```

## Responses

- A single resource comes back bare, with an `object` field naming its type
  (`"delivery"`, `"quote"`, `"delivery_proof"`, …).
- A list is `['object' => 'list', 'data' => [...], 'total' => n, 'limit' => n, 'offset' => n]`.
- A bulk call answers `207` with `['object' => 'bulk_result', 'results' => [...], 'summary' => [...]]`;
  each result is `['index', 'success' => true, 'data']` or
  `['index', 'success' => false, 'order_reference', 'error' => ['code', 'message']]`.

## Quotes — `$client->quotes`

| method | endpoint |
|---|---|
| `create(array $params)` | `POST /v1/quotes` |
| `createBulk(array $quotes)` | `POST /v1/quotes/bulk` (up to 100) |

A Quote has `id`, `amount`, `currency`, `distance_km`, `duration_min`,
`breakdown` (`base`, `distance`, `time`), `estimated_pickup_at`, `estimated_delivery_at`
and `expires_at`. It is single use and bound to its route and package type.

Between states over 150 km a delivery goes **hub to hub**, via a Dock hub in
each state, in 2 to 3 days: give `'package' => ['type' => ..., 'weight_kg' => ...]` (it
is priced by weight). Its quote has `trip: "hub_to_hub"`, `charged_weight_kg`
and `estimated_days`; the delivery must give the same weight, and can't be
express or cash on delivery. A Delivery has `trip` and, hub to hub, a
`hub_to_hub` object (hubs, weights, `stage`); its own statuses are `at_hub`
and `in_linehaul`, announced by `delivery.at_hub`, `delivery.linehaul_departed`
and `delivery.linehaul_arrived`.

```php
$result = $client->quotes->createBulk([
    ['origin' => ['lat' => 6.4281, 'lng' => 3.4219], 'destination' => ['lat' => 6.4350, 'lng' => 3.4719],
     'package' => ['type' => 'small'], 'order_reference' => 'ORD-001'],
    ['origin' => ['lat' => 6.4541, 'lng' => 3.3947], 'destination' => ['lat' => 6.5639, 'lng' => 3.3556],
     'package' => ['type' => 'medium'], 'order_reference' => 'ORD-002'],
]);
```

## Deliveries — `$client->deliveries`

| method | endpoint |
|---|---|
| `create(array $params, ?string $idempotencyKey = null)` | `POST /v1/deliveries` |
| `createBulk(array $deliveries, ?string $idempotencyKey = null)` | `POST /v1/deliveries/bulk` (up to 100) |
| `list(array $filters = [])` | `GET /v1/deliveries` (`status`, `order_reference`, `limit`, `offset`) |
| `retrieve(string $id)` | `GET /v1/deliveries/{id}` |
| `markReady(string $id)` | `POST /v1/deliveries/{id}/ready` |
| `cancel(string $id, ?string $reason = null)` | `POST /v1/deliveries/{id}/cancel` |
| `events(string $id)` | `GET /v1/deliveries/{id}/events` |
| `proof(string $id)` | `GET /v1/deliveries/{id}/proof` |
| `label(string $id)` | `GET /v1/deliveries/{id}/label` (PDF bytes) |
| `redeliverySlots(string $id)` | `GET /v1/deliveries/{id}/redelivery_slots` |
| `reschedule(string $id, string $redeliveryAt, ?string $idempotencyKey = null)` | `POST /v1/deliveries/{id}/reschedule` |
| `changeDestination(string $id, array $destination, ?string $quoteId = null, ?string $idempotencyKey = null)` | `POST /v1/deliveries/{id}/destination` |
| `changeRecipient(string $id, ?string $phone = null, ?string $name = null, ?string $idempotencyKey = null)` | `POST /v1/deliveries/{id}/recipient` |
| `carrierQuote(string $id)` | `POST /v1/deliveries/{id}/carrier/quote` |
| `switchToDock(string $id, ?float $expectedAmount = null, ?string $idempotencyKey = null)` | `POST /v1/deliveries/{id}/carrier` |
| `pickupSlots()` | `GET /v1/slots` |
| `validateAddress(string $address, ?float $lat = null, ?float $lng = null)` | `POST /v1/address/validate` |

### Create

| key | notes |
|---|---|
| `recipient` | `name`, `phone` (`+234…` or `0…`) required |
| `origin` | `address`, `lat`, `lng`, `contact_name`, `contact_phone` required; `instructions` optional |
| `destination` | `address`, `lat`, `lng` required; `instructions` optional |
| `package` | `type` required: `small`, `medium`, `large`, `extra_large`; `description`, `weight_kg` optional |
| `quote_id` | Required with live keys |
| `order_reference` | Your order reference |
| `scheduled_pickup_at` | ISO 8601; omit for on-demand. Use a slot `id` from `pickupSlots()` |
| `completion_policy` | `max_attempts` (1–5, default 2), `allow_pod` (default false), `allow_authorized_recipient` (default false), `allow_reschedule` (default true), `return_after` (`"<n>h"` or `"<n>d"`, 1h–14d, default `"72h"`) |
| `fallback_pod_id` | A Pod from `$client->pods->nearby()`; needs `completion_policy.allow_pod = true` |

A live delivery is charged to the wallet when the balance covers it, otherwise invoiced.

### Bulk create

```php
$result = $client->deliveries->createBulk([
    [
        'order_reference' => 'ORD-002',
        'recipient'   => ['name' => 'Ngozi Eze', 'phone' => '+2348087654321'],
        'origin'      => ['address' => '3 Broad St, Lagos Island, Lagos', 'lat' => 6.4541, 'lng' => 3.3947,
                          'contact_name' => 'Tunde Bakare', 'contact_phone' => '+2348023456789'],
        'destination' => ['address' => '22 Opebi Rd, Ikeja, Lagos', 'lat' => 6.5639, 'lng' => 3.3556],
        'package'     => ['type' => 'medium'],
    ],
], 'batch-2026-09-29');

echo "{$result['summary']['succeeded']}/{$result['summary']['total']} created\n";
foreach ($result['results'] as $item) {
    if (!$item['success']) {
        error_log("Item {$item['index']} failed: {$item['error']['code']}: {$item['error']['message']}");
    }
}
```

### Read, cancel, events, proof, label

```php
$delivery = $client->deliveries->retrieve($deliveryId);
$page     = $client->deliveries->list(['status' => 'completed', 'limit' => 50]);
foreach ($page['data'] as $d) { /* … */ }

$timeline = $client->deliveries->events($deliveryId); // events + custody chain, oldest first

// Allowed while "created" or "accepted"; otherwise 409 cannot_cancel. Wallet-paid: refunded in full.
$cancelled = $client->deliveries->cancel($deliveryId, 'Customer changed mind');

$proof = $client->deliveries->proof($deliveryId);
if ($proof['outcome'] === 'completed') {
    $proof['received_by']['type'];     // recipient | authorized_recipient | drop_point_collection | sender
    $proof['verification']['method']; // delivery_code | return_code | authorized_recipient | none
    $proof['photo']['url'];            // signed link; fetch the proof again after photo.expires_at
}

header('Content-Type: application/pdf');
echo $client->deliveries->label($deliveryId); // waybill PDF bytes
```

### Reschedule a missed delivery

For a delivery waiting at a drop point (`at_pod`, `ready_for_handoff`) or already `rescheduled`:

```php
$slots = $client->deliveries->redeliverySlots($deliveryId); // empty when not permitted
if ($slots['data'] !== []) {
    $delivery = $client->deliveries->reschedule(
        $deliveryId,
        $slots['data'][0]['starts_at'],
        "reschedule-{$deliveryId}" // optional Idempotency-Key
    );
    echo $delivery['redelivery_at'];
}
```

Errors: `409 not_reschedulable`; `422 invalid_slot`, with the slots on offer in
`$e->getDetails()['available_slots']`.

### Change the destination (until pickup)

```php
$quote = $client->quotes->create([
    'origin'      => ['lat' => $delivery['origin']['lat'], 'lng' => $delivery['origin']['lng']],
    'destination' => ['lat' => 6.6018, 'lng' => 3.3515],
    'package'     => ['type' => $delivery['package']['type']],
]);

$delivery = $client->deliveries->changeDestination(
    $deliveryId,
    ['address' => '9 Allen Avenue, Ikeja', 'lat' => 6.6018, 'lng' => 3.3515],
    $quote['id'],                 // required with live keys
    "redirect-{$deliveryId}-1"    // optional Idempotency-Key
);
```

Errors: `400 invalid_request`, `402 insufficient_funds` (the wallet cannot cover a higher
price; nothing changed), `409 destination_locked`.

### Pickup slots and addresses

```php
$slots = $client->deliveries->pickupSlots(); // data: id (use as scheduled_pickup_at), label, starts_at, ends_at

$check = $client->deliveries->validateAddress('45 Admiralty Way, Lekki Phase 1, Lagos');
if ($check['warning'] !== null) {
    error_log($check['warning']); // not found on the map
}
```

## Pods — `$client->pods`

A Pod is a partner business near the recipient that holds the package if a delivery
attempt fails. Choose one in advance as the delivery's fallback:

```php
$pods = $client->pods->nearby(6.4350, 3.4719, [
    'package_type' => 'small',
    'at'           => $quote['estimated_delivery_at'], // judge opening hours at delivery time
    // 'radius_km' => 3,
]);

$delivery = $client->deliveries->create([
    // quote_id, recipient, origin, destination, package as above
    'completion_policy' => ['allow_pod' => true],
    'fallback_pod_id'   => $pods['data'][0]['id'],
]);
```

## Address sessions and Dock addresses — `$client->addressSessions`, `$client->dockAddresses`

A buyer's address, given on Dock's page and saved under their phone number. An
address session is your checkout's address step: Dock never sees the cart or
the payment.

```php
$session = $client->addressSessions->create([
    'order_reference' => 'ORD-1042',
    'return_url'      => 'https://yourstore.ng/checkout/address', // back here with ?address_session=<id>
]);
header('Location: ' . $session['url']); // or open it in a pop-up

// Back at the return URL:
$session = $client->addressSessions->retrieve($_GET['address_session']);

// Book with it when the order is packed: the recipient defaults to the buyer
$delivery = $client->deliveries->create([
    'origin'      => [/* ... */],
    'package'     => ['type' => 'small'],
    'destination' => ['address_session' => $session['id']],
]);
```

A session is open for an hour and, once completed, bookable for 30 days.
Quotes take the same destination. `'destination' => ['dock_address' => $code]`
books to a buyer's Dock address they sent you;
`$client->dockAddresses->retrieve($code)` reads it, with where riders actually
hand over and its delivery record.


## Address requests — `$client->addressRequests`

For an order taken by phone or in a chat, where the buyer isn't at a screen:
give their number, and Dock texts them your Delivery Link. Their address
arrives as `delivery_link.submitted` when they send it.

```php
$request = $client->addressRequests->create(['phone' => '08022000002']);
echo $request['status']; // "texted", "already_asked" (in the last 24 hours) or "sandbox"
```

The answer is the same whether or not the buyer has an address saved with
Dock. Dock texts a number once a day per business, 100 numbers a day per
business, and 3 times a day to one number from all businesses; past a limit
it throws `DockApiException` `429 limit_reached` with
`getDetails()['link_url']`, so you can send the link yourself. That `429` is
not retried.
## Metrics — `$client->metrics`

Completion metrics for your deliveries created in a period, in the key's environment
(`GET /v1/metrics`, needs `account:read`). `$from` and `$to` are ISO 8601 date-times;
`$to` defaults to now and `$from` to 30 days before it. The period may span at most
366 days, otherwise a `DockApiException` with `400 invalid_request`.

```php
$metrics = $client->metrics->get('2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z');
echo $metrics['completion_rate'];              // completed ÷ resolved, 0–1, or null
echo $metrics['volume']['completed'];
echo $metrics['completed_via']['drop_point'];  // completed by collection at a drop point

$last30Days = $client->metrics->get();
```

Resolved = completed + returned + failed; cancellations are not counted against
completion. Every rate is `null` when there is nothing to measure yet.

## Webhooks — `$client->webhooks`

```php
$webhook = $client->webhooks->create(
    'https://yourapp.ng/webhooks/dock',
    ['delivery.completed', 'delivery.attempted', 'delivery.redirected'], // or ['*']
    'Production order updates'
);
$secret = $webhook['signing_secret']; // shown only once: store it

$client->webhooks->list();
$client->webhooks->update($webhook['id'], ['is_active' => false]);
$client->webhooks->test($webhook['id']);   // queues a signed sample delivery.completed
$client->webhooks->getDeliveries($webhook['id'], ['status' => 'failed']);
$client->webhooks->listEvents();           // catalogue with example payloads
$client->webhooks->delete($webhook['id']);
```

Events: `delivery.created`, `delivery.accepted`, `delivery.assigned`, `delivery.picked_up`,
`delivery.en_route`, `delivery.arriving`, `delivery.attempted`, `delivery.redirected`,
`delivery.at_pod`, `delivery.ready_for_handoff`, `delivery.rescheduled`, `delivery.completed`,
`delivery.return_started`, `delivery.returned`, `delivery.cancelled`, `delivery.failed`,
`delivery.exception`, and hub to hub's `delivery.at_hub`, `delivery.linehaul_departed` and
`delivery.linehaul_arrived`.

### Receiving webhooks

Every webhook is signed with

```
X-Dock-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
```

and arrives in one envelope:
`{ "id": "evt_…", "type": "delivery.completed", "api_version": "2026-09-28", "created_at": "…", "data": { "object": <Delivery> } }`.

`constructWebhookEvent()` checks the signature in constant time, rejects timestamps more
than 5 minutes from now, and returns the decoded envelope:

```php
use Dock\DockClient;
use Dock\Exceptions\WebhookSignatureException;

$payload = file_get_contents('php://input'); // raw body: do NOT json_decode first
$header  = $_SERVER['HTTP_X_DOCK_SIGNATURE'] ?? null;

try {
    $event = DockClient::constructWebhookEvent($payload, $header, getenv('DOCK_WEBHOOK_SECRET'));
} catch (WebhookSignatureException $e) {
    http_response_code(401);
    exit;
}

$delivery = $event['data']['object'];
switch ($event['type']) {
    case 'delivery.completed':
        markOrderDelivered($delivery['order_reference']);
        break;
    case 'delivery.return_started':
        // $delivery['return_code'] is what you give the rider bringing the package back
        break;
}
http_response_code(200);
```

Use the envelope `id` to de-duplicate: an event can arrive more than once.
`DockClient::verifyWebhookSignature()` returns a bool instead, if you only need the check.

## Account, invoices, wallet

```php
$client->account->get();          // id, name, email, tier, status, monthly_volume, monthly_limit, ...
$client->account->getUsage();     // this_month, monthly_limit, total, tier, period_start, period_end
$client->account->getPricing();   // plans, express terms, package sizes
$client->account->listKeys();
$key = $client->account->createKey('Checkout server', ['environment' => 'live']); // $key['raw_key'] shown once
$client->account->revokeKey($key['id']);

$client->invoices->list();              // subtotal/total are decimal strings, e.g. "14500.00"
$client->invoices->get($invoiceId);     // with items
$pdf = $client->invoices->getPdf($invoiceId);

$client->wallet->get();                 // balance + recent_transactions
$client->wallet->getBalance();          // ['object' => 'wallet_balance', 'balance' => 25000, 'currency' => 'NGN']
$client->wallet->getTransactions(['type' => 'delivery_charge', 'limit' => 50]);
$topUp = $client->wallet->topUp(20000.00); // Paystack; send the payer to $topUp['authorization_url']
```

List filters and option arrays are checked before sending: an unknown key (for example the
old camelCase `packageType`) throws `InvalidArgumentException`.

## Error handling

Every error is `{"error": {"code": "...", "message": "...", "request_id": "...", ...details}}`.

```php
use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

try {
    $client->deliveries->cancel($deliveryId);
} catch (DockApiException $e) {
    $e->getStatusCode(); // 409
    $e->getErrorCode();  // 'cannot_cancel'
    $e->getMessage();    // 'A delivery that is assigned cannot be cancelled: ...'
    $e->getRequestId();  // error.request_id, else the X-Request-Id header: quote it to support
    $e->getDetails();    // other fields of error, e.g. ['available_slots' => [...]]
    $e->getResponse();   // the parsed body
} catch (DockException $e) {
    // network, cURL or decoding failure
}
```

**Idempotency:** `create()`, `createBulk()`, `reschedule()` and `changeDestination()` take an
optional `Idempotency-Key`. A success is replayed for 24 h; an error frees the key for a
corrected retry; the same key with a different body gets `422`; a key still in progress gets `409`.

**Retries:** `429 rate_limited` is retried up to 3 times, after `Retry-After` when sent (else 1 s, 2 s, 4 s); a `429` with another code, such as `limit_reached`, is thrown at once.
`500`/`502`/`503` and network errors are retried only for `GET`/`PUT`/`DELETE` and for `POST`s
sent with an idempotency key, so a retry can never create a second delivery.

## Changes in 3.1

- New: address sessions (`$client->addressSessions->create()`, `retrieve()`) and Dock addresses (`$client->dockAddresses->retrieve()`).
- Quotes and deliveries take a saved destination, `['address_session' => $id]` or
  `['dock_address' => $code]`; a delivery's recipient is then optional.
- Deliveries carry `dock_address`.
- Webhooks also send `delivery_link.submitted` and `address_session.completed`,
  whose `data.object` is not a Delivery: check `type` first.

## Changes in 3.0

A clean break to the v1 contract; there are no aliases for the old names.

- `$client->shipments` is gone. Use `$client->quotes` (`create`, `createBulk`) and
  `$client->deliveries` (`create`, `createBulk`, `list`, `retrieve`, `cancel`, `events`, `proof`,
  `label`, `redeliverySlots`, `reschedule`, `changeDestination`, `pickupSlots`, `validateAddress`).
- All request and response keys are snake_case; enum values are lowercase.
- Responses are returned as the API sends them: single resources bare, lists as
  `{object, data, total, limit, offset}` (no more `['shipment']`, `['pods']`, `['webhooks']` unwrapping).
- `pods->nearby()` takes `package_type`, `radius_km`, `at`.
- Webhook events are `delivery.*`, in the envelope `{id, type, api_version, created_at, data: {object}}`.
  New `constructWebhookEvent()` verifies and decodes; it throws `WebhookSignatureException`.
- `DockApiException` adds `getRequestId()` and `getDetails()`; its constructor changed.
- `webhooks->delete()` returns the API's confirmation instead of `void`.
- New: `account->listKeys()`, `createKey()`, `revokeKey()`.

## License

MIT
