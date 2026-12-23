# Dock Python SDK

Official Python client for the [Dock](https://bayanddock.com) API v1. Dock is
delivery infrastructure for businesses.

## Installation

```bash
pip install dock-sdk
```

The package installs as `dock-sdk` and imports as `dock`.

Requires Python 3.8+ and `requests >= 2.28.0`.

## Quick start

JSON is **snake_case** everywhere, in requests and responses, exactly as the
API defines it. Every method returns the API's JSON body as a `dict` (or
`bytes` for PDFs): single resources bare, with an `object` field naming their
type; lists as `{"object": "list", "data": [...], "total", "limit", "offset"}`.

```python
import os
from dock import DockClient

client = DockClient(os.environ["DOCK_API_KEY"])

# 1. Price it
quote = client.quotes.create(
    origin={"lat": 6.4281, "lng": 3.4219},       # 12 Adeola Odeku St, Victoria Island
    destination={"lat": 6.4350, "lng": 3.4719},  # 45 Admiralty Way, Lekki Phase 1
    package={"type": "small"},
)
print(f"NGN {quote['amount']}, ~{quote['duration_min']} min, expires {quote['expires_at']}")

# 2. Create it, with the quote (required with live keys)
delivery = client.deliveries.create(
    quote_id=quote["id"],
    order_reference="ORD-12345",
    recipient={"name": "Ngozi Adeyemi", "phone": "+2348022000002"},
    origin={
        "address": "12 Adeola Odeku St, Victoria Island, Lagos",
        "lat": 6.4281, "lng": 3.4219,
        "contact_name": "Emeka Obi", "contact_phone": "+2348011000001",
        "instructions": "Gate 2",                # optional
    },
    destination={"address": "45 Admiralty Way, Lekki Phase 1, Lagos", "lat": 6.4350, "lng": 3.4719},
    package={"type": "small", "description": "Skincare set", "weight_kg": 0.8},
    completion_policy={"max_attempts": 2, "allow_pod": True, "return_after": "72h"},
    idempotency_key="ORD-12345",
)
print(delivery["tracking_url"])
print(delivery["pickup_code"])  # give this to the rider at pickup
```

## Authentication

- Live keys start with `dk_live_`, sandbox keys with `dk_sandbox_`. Both use `https://api.bayanddock.com/v1`; the key decides the environment.
- The key is sent as `Authorization: Bearer <key>`.

```python
client = DockClient("dk_sandbox_...", sandbox=True)                     # ValueError unless it is a sandbox key
client = DockClient("dk_live_...", base_url="http://localhost:4000/v1")  # custom host
client = DockClient("dk_live_...", timeout=60)                          # seconds
```

## Quotes — `client.quotes`

| Method | Endpoint |
|---|---|
| `create(*, origin, destination, package=None)` | `POST /v1/quotes` |
| `create_bulk(quotes)` | `POST /v1/quotes/bulk` (up to 100) |

A Quote has `id`, `amount`, `currency`, `distance_km`, `duration_min`,
`breakdown` (`base`, `distance`, `time`), `estimated_pickup_at`,
`estimated_delivery_at` and `expires_at`. It is **single use**, bound to its
route and package type, and expires in **10 minutes**.

Between states over 150 km a delivery goes **hub to hub**, via a Dock hub in
each state, in 2 to 3 days: give `package={"type": ..., "weight_kg": ...}` (it
is priced by weight). Its quote has `trip: "hub_to_hub"`, `charged_weight_kg`
and `estimated_days`; the delivery must give the same weight, and can't be
express or cash on delivery. A Delivery has `trip` and, hub to hub, a
`hub_to_hub` object (hubs, weights, `stage`); its own statuses are `at_hub`
and `in_linehaul`, announced by `delivery.at_hub`, `delivery.linehaul_departed`
and `delivery.linehaul_arrived`.

`quotes.create` and `deliveries.create` take `express=True` for priority
dispatch, and `carrier="own_riders"` for your own riders on Dock (priced as
Dock's fee; the quote and the delivery must match). Until one of your riders
accepts it, `deliveries.carrier_quote(id)` prices moving it to Dock's riders and
`deliveries.switch_to_dock(id, expected_amount=...)` moves it.

```python
result = client.quotes.create_bulk([
    {"origin": {"lat": 6.4281, "lng": 3.4219}, "destination": {"lat": 6.4350, "lng": 3.4719},
     "package": {"type": "small"}, "order_reference": "ORD-001"},
    {"origin": {"lat": 6.4541, "lng": 3.3947}, "destination": {"lat": 6.5639, "lng": 3.3556},
     "package": {"type": "medium"}, "order_reference": "ORD-002"},
])
for r in result["results"]:          # in request order
    print(r["index"], r["data"]["id"] if r["success"] else r["error"]["message"])
```

## Deliveries — `client.deliveries`

| Method | Endpoint |
|---|---|
| `create(*, recipient, origin, destination, package, quote_id, order_reference, scheduled_pickup_at, ready_for_pickup, completion_policy, fallback_pod_id, idempotency_key)` | `POST /v1/deliveries` |
| `create_bulk(deliveries, *, idempotency_key)` | `POST /v1/deliveries/bulk` (up to 100) |
| `list(*, status, order_reference, limit=20, offset=0)` | `GET /v1/deliveries` |
| `retrieve(delivery_id)` | `GET /v1/deliveries/{id}` |
| `mark_ready(delivery_id)` | `POST /v1/deliveries/{id}/ready` |
| `cancel(delivery_id, *, reason)` | `POST /v1/deliveries/{id}/cancel` |
| `events(delivery_id)` | `GET /v1/deliveries/{id}/events` |
| `proof(delivery_id)` | `GET /v1/deliveries/{id}/proof` |
| `label(delivery_id)` → `bytes` | `GET /v1/deliveries/{id}/label` |
| `redelivery_slots(delivery_id)` | `GET /v1/deliveries/{id}/redelivery_slots` |
| `reschedule(delivery_id, redelivery_at, *, idempotency_key)` | `POST /v1/deliveries/{id}/reschedule` |
| `change_destination(delivery_id, destination, *, quote_id, idempotency_key)` | `POST /v1/deliveries/{id}/destination` |
| `change_recipient(delivery_id, *, phone, name, idempotency_key)` | `POST /v1/deliveries/{id}/recipient` |
| `carrier_quote(delivery_id)` | `POST /v1/deliveries/{id}/carrier/quote` |
| `switch_to_dock(delivery_id, *, expected_amount, idempotency_key)` | `POST /v1/deliveries/{id}/carrier` |
| `pickup_slots()` | `GET /v1/slots` |
| `validate_address(address, *, lat, lng)` | `POST /v1/address/validate` |

### Create

| Argument | Notes |
|---|---|
| `recipient` | `name`, `phone` (Nigerian mobile, `+234…` or `0…`) |
| `origin` | `address`, `lat`, `lng`, `contact_name`, `contact_phone` required; `instructions` optional |
| `destination` | `address`, `lat`, `lng` required; `instructions` optional |
| `package` | `type` (`small`, `medium`, `large`, `extra_large`) required; `description`, `weight_kg` |
| `quote_id` | Required with live keys; must match the route and package type |
| `order_reference` | Your order reference; filter with `list(order_reference=...)` |
| `scheduled_pickup_at` | ISO 8601; omit for on-demand. Use a slot `id` from `pickup_slots()` |
| `completion_policy` | `max_attempts` (1–5, default 2), `allow_pod` (default False), `allow_authorized_recipient` (default False), `allow_reschedule` (default True), `return_after` (`"<n>h"`/`"<n>d"`, 1h–14d, default `"72h"`) |
| `fallback_pod_id` | A Pod from `client.pods.nearby()`; needs `completion_policy={"allow_pod": True}` |
| `idempotency_key` | Sent as `Idempotency-Key` |

Unknown fields, anywhere in the body, are refused with `400`.

`create_bulk()` takes a list of the same bodies (the keyword arguments of
`create()` other than `idempotency_key`). Items are handled one at a time and a
failure does not block the rest:

```python
result = client.deliveries.create_bulk([...], idempotency_key="batch-2026-09-29")
print(f"{result['summary']['succeeded']}/{result['summary']['total']} created")
for item in result["results"]:
    if not item["success"]:
        print(item["index"], item.get("order_reference"), item["error"]["message"])
```

### Idempotency

`create`, `create_bulk`, `reschedule` and `change_destination` accept
`idempotency_key`. A success is replayed for 24 hours; an error frees the key
for a corrected retry; the same key with a different body gets `422`.

### Read, cancel, proof, label

```python
delivery = client.deliveries.retrieve(delivery_id)
page = client.deliveries.list(status="en_route", limit=50)
timeline = client.deliveries.events(delivery_id)   # status changes + custody chain

# Allowed while created or accepted (a wallet-paid delivery is refunded);
# otherwise 409 with code "cannot_cancel"
cancelled = client.deliveries.cancel(delivery_id, reason="Customer changed mind")

proof = client.deliveries.proof(delivery_id)
if proof["outcome"] == "completed":
    print(proof["received_by"], proof["verification"], proof["photo"]["url"])

with open("waybill.pdf", "wb") as f:
    f.write(client.deliveries.label(delivery_id))
```

### Recovery: reschedule and change destination

```python
# A package waiting at a drop point (at_pod, ready_for_handoff) or already rescheduled
slots = client.deliveries.redelivery_slots(delivery_id)["data"]   # empty when not permitted
delivery = client.deliveries.reschedule(delivery_id, slots[0]["starts_at"],
                                        idempotency_key=f"{delivery_id}-rs-1")

# Until pickup (created, accepted, assigned); re-priced, with a new quote for live keys
new_quote = client.quotes.create(origin={"lat": 6.4281, "lng": 3.4219},
                                 destination={"lat": 6.6018, "lng": 3.3515},
                                 package={"type": "small"})
delivery = client.deliveries.change_destination(
    delivery_id,
    {"address": "9 Allen Avenue, Ikeja", "lat": 6.6018, "lng": 3.3515},
    quote_id=new_quote["id"],
    idempotency_key=f"{delivery_id}-dest-1",
)
```

## Pods — `client.pods`

A Pod is a partner business near the recipient that holds the package if a
delivery attempt fails.

```python
pods = client.pods.nearby(
    6.4350, 3.4719,
    package_type="small",
    radius_km=3,
    at=quote["estimated_delivery_at"],   # judge opening hours at delivery time
)["data"]

delivery = client.deliveries.create(
    ...,
    completion_policy={"allow_pod": True},
    fallback_pod_id=pods[0]["id"],
)
```

## Address sessions and Dock addresses — `client.address_sessions`, `client.dock_addresses`

A customer's address, given on Dock's page and saved under their phone number. An
address session is your checkout's address step: Dock never sees the cart or
the payment.

```python
session = client.address_sessions.create(
    order_reference="ORD-1042",
    return_url="https://yourstore.ng/checkout/address",  # back here with ?address_session=<id>
)
# Send the customer to session["url"] (a redirect, or a pop-up). When they're back:
session = client.address_sessions.retrieve(session["id"])
print(session["status"], session["destination"], session["dock_address"])

# Book with it when the order is packed: the recipient defaults to the customer
delivery = client.deliveries.create(
    origin={...},
    package={"type": "small"},
    destination={"address_session": session["id"]},
)
```

A session is open for an hour and, once completed, bookable for 30 days.
Quotes take the same destination. `destination={"dock_address": code}` books to
a customer's Dock address they sent you; `client.dock_addresses.retrieve(code)`
reads it, with where riders actually hand over and its delivery record.

## Address requests — `client.address_requests`

For an order taken by phone or in a chat, where the customer isn't at a screen:
give their number, and Dock texts them your Delivery Link. Their address
arrives as `delivery_link.submitted` when they send it.

```python
req = client.address_requests.create(phone="08022000002")
print(req["status"])  # "texted", "already_asked" (in the last 24 hours) or "sandbox"
```

The answer is the same whether or not the customer has an address saved with
Dock. Dock texts a number once a day per business, 100 numbers a day per
business, and 3 times a day to one number from all businesses; past a limit
it raises `DockApiError` `429 limit_reached` with `details["link_url"]`, so you
can send the link yourself. That `429` is not retried.

## Metrics — `client.metrics`

Completion metrics for your deliveries created in a period, in the key's
environment (`GET /v1/metrics`, needs `account:read`). `from` is a Python
keyword, so the start of the period is `from_`; both are ISO-8601 date-times.
`to` defaults to now and `from_` to 30 days before it; the period may span at
most 366 days, otherwise `400 invalid_request`.

```python
m = client.metrics.get(from_="2026-09-01T00:00:00Z", to="2026-10-01T00:00:00Z")
print(m["completion_rate"])              # completed ÷ resolved, 0–1, or None
print(m["volume"]["completed"], m["volume"]["resolved"])
print(m["completed_via"]["drop_point"])  # completed by collection at a drop point

last_30_days = client.metrics.get()
```

Resolved = completed + returned + failed; cancellations are not counted against
completion. Every rate is `None` when there is nothing to measure yet.

## Webhooks — `client.webhooks`

```python
wh = client.webhooks.create(
    "https://yourapp.ng/webhooks/dock",
    events=["delivery.completed", "delivery.attempted", "delivery.redirected"],  # or ["*"]
    description="Production order updates",
)
secret = wh["signing_secret"]   # shown only once: store it

client.webhooks.list()
client.webhooks.update(wh["id"], is_active=False)
client.webhooks.test(wh["id"])                        # queues a signed sample delivery.completed
client.webhooks.get_deliveries(wh["id"], status="failed")
client.webhooks.list_events()                         # the events that can fire
client.webhooks.delete(wh["id"])
```

### Verifying and decoding events

Dock signs every webhook with one header:

```
X-Dock-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
```

`construct_event()` checks the signature (constant-time) and the timestamp
(default tolerance 300 s, either direction), then returns the decoded
envelope `{"id", "type", "api_version", "created_at", "data": {"object": <Delivery>}}`.
It raises `WebhookSignatureError` on any failure.

```python
from dock import WebhookSignatureError, construct_event

@app.post("/webhooks/dock")
def dock_webhook():
    try:
        event = construct_event(
            request.get_data(),                        # raw bytes, not re-serialised JSON
            request.headers.get("X-Dock-Signature"),
            os.environ["DOCK_WEBHOOK_SECRET"],
        )
    except WebhookSignatureError:
        abort(400)

    if event["type"] == "delivery.completed":
        mark_delivered(event["data"]["object"]["order_reference"])
    return "", 200
```

De-duplicate on the envelope `id`: an event can arrive more than once.
`verify_signature(payload, header, secret, tolerance=300)` runs the same
checks and returns a `bool`. Both are also available as
`WebhooksResource.construct_event` / `WebhooksResource.verify_signature`.

## API keys — `client.keys`

Needs a key with the `webhooks:manage` scope.

| Method | Endpoint |
|---|---|
| `list()` | `GET /v1/account/keys` |
| `create(*, name, environment=None, scopes=None, expires_at=None)` | `POST /v1/account/keys` |
| `revoke(key_id)` | `DELETE /v1/account/keys/{id}` |

```python
key = client.keys.create(
    name="Checkout server",
    environment="live",                                  # must be the calling key's environment (the default)
    scopes=["deliveries:read", "deliveries:write"],      # only scopes the calling key holds
    expires_at="2027-01-01T00:00:00Z",                   # optional, must be in the future
)
store_secret(key["raw_key"])   # shown only once

client.keys.list()             # {"object": "list", "data": [{"id", "name", "key_prefix", "status", ...}]}
# list() and revoke() cover only keys of the calling key's environment
client.keys.revoke(key["id"])  # {"id", "object": "api_key", "revoked": True}
```

Scopes: `deliveries:read`, `deliveries:write`, `webhooks:manage`, `account:read`.

## Account, invoices, wallet

```python
client.account.get()          # the business behind the key
client.account.get_usage()    # this_month, monthly_limit, ...
client.account.get_pricing()  # plans, express terms and package sizes

client.invoices.list()                     # {"object": "list", "data": [...]}
client.invoices.get(invoice_id)            # with items
pdf = client.invoices.get_pdf(invoice_id)  # bytes

client.wallet.get()                        # balance + latest transactions
client.wallet.get_balance()                # {"object": "wallet_balance", "balance", "currency"}
client.wallet.get_transactions(type="delivery_charge", limit=50)
top_up = client.wallet.top_up(10_000)      # Paystack; send the payer to top_up["authorization_url"]
```

## Errors

```python
from dock import DockApiError

try:
    client.deliveries.reschedule(delivery_id, "2026-09-30T08:00:00Z")
except DockApiError as exc:
    exc.status       # 422
    exc.code         # "invalid_slot"
    exc.message      # also str(exc)
    exc.request_id   # quote it to Dock support
    exc.details      # {"available_slots": [...]}
    exc.response     # the full parsed body
```

The API answers every error as
`{"error": {"code": "...", "message": "...", "request_id": "...", ...details}}`.
`exc.code` is the stable code to branch on (`invalid_request`, `unauthorized`,
`not_found`, `rate_limited`, `cannot_cancel`, `not_reschedulable`,
`invalid_slot`, `destination_locked`, `insufficient_funds`, ...). `request_id`
comes from the body, or from the `X-Request-Id` header every response carries.
Network failures raise `DockApiError` with `status == 0`. `status_code` is an
alias of `status`.

**Retries:** `429 rate_limited` is retried up to 3 times (0.5 s, 1 s, 2 s, or `Retry-After`); a `429` with another code, such as `limit_reached`, is raised at once.
`500`/`502`/`503` are retried only for `GET`/`PUT`/`DELETE` and for `POST`s
that carry an `idempotency_key`, so a retry can never create a second delivery.

## Changes in 3.1

- New: address sessions (`client.address_sessions.create()`, `retrieve()`) and Dock addresses (`client.dock_addresses.retrieve()`).
- Quotes and deliveries take a saved destination, `{"address_session": id}` or
  `{"dock_address": code}`; a delivery's recipient is then optional.
- Deliveries carry `dock_address`.
- Webhooks also send `delivery_link.submitted` and `address_session.completed`,
  whose `data.object` is not a Delivery: check `type` first.

## Changes in 3.0

A clean break to the v1 contract; nothing from 2.x is aliased.

- `client.shipments` is gone. Use `client.quotes` (`POST /v1/quotes`, nested
  `origin` / `destination` / `package`) and `client.deliveries`
  (`/v1/deliveries`).
- All bodies, params and responses are snake_case; enum values are lowercase
  (`"small"`, `"en_route"`, `"delivery_charge"`, `"paystack"`). The SDK no
  longer converts keys.
- Deliveries take `recipient`, `origin`, `destination`, `package`;
  `external_ref` is now `order_reference`; `completion_policy.return_after_hours`
  is now `return_after` (`"72h"`).
- Methods return the API body unchanged: single resources are bare (no
  `["shipment"]` / `["business"]` unwrapping); lists are list objects with `data`.
- Renamed: `get()` → `retrieve()`, `get_label()` → `label()`,
  `get_available_slots()` → `pickup_slots()`, `quote_bulk()` → `quotes.create_bulk()`.
- New: `proof()`, `redelivery_slots()`, `reschedule()`, `change_destination()`.
- New `client.keys` (`list()`, `create()`, `revoke()`) for API key management.
- Webhook events are `delivery.*`; the payload is the envelope
  `{"id", "type", "api_version", "created_at", "data": {"object"}}`.
- New `construct_event()` verifies and decodes a webhook, raising
  `WebhookSignatureError`.
- `DockApiError` gains `status`, `message`, `request_id` and `details`.

## License

MIT
