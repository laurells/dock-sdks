<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Deliveries: create (single and bulk), list, retrieve, cancel, events,
 * proof, waybill label, redelivery and destination changes, plus pickup
 * slots and address validation.
 *
 * Requests and responses are the API's own snake_case JSON, sent and
 * returned unchanged. The API refuses unknown fields with 400
 * (`invalid_request`), so a misspelt key fails loudly.
 *
 * Access via {@see \Dock\DockClient::$deliveries}.
 *
 * @example
 * ```php
 * $quote = $client->quotes->create([
 *     'origin'      => ['lat' => 6.4281, 'lng' => 3.4219],
 *     'destination' => ['lat' => 6.4350, 'lng' => 3.4719],
 *     'package'     => ['type' => 'small'],
 * ]);
 *
 * $delivery = $client->deliveries->create([
 *     'quote_id'        => $quote['id'],
 *     'order_reference' => 'ORD-12345',
 *     'recipient'       => ['name' => 'Ngozi Adeyemi', 'phone' => '+2348022000002'],
 *     'origin'          => [
 *         'address'       => '12 Adeola Odeku St, Victoria Island, Lagos',
 *         'lat'           => 6.4281,
 *         'lng'           => 3.4219,
 *         'contact_name'  => 'Emeka Obi',
 *         'contact_phone' => '+2348011000001',
 *     ],
 *     'destination'     => ['address' => '45 Admiralty Way, Lekki Phase 1, Lagos', 'lat' => 6.4350, 'lng' => 3.4719],
 *     'package'         => ['type' => 'small', 'description' => 'Skincare set'],
 * ], 'ORD-12345');
 * echo $delivery['tracking_url'];
 * ```
 */
class Deliveries extends AbstractResource
{
    /**
     * Create a delivery: POST /v1/deliveries.
     *
     * @param array<string, mixed> $params {
     *     @type array       $recipient           name, phone (+234… or 0…). Required, except with a
     *                                            saved destination, where it defaults to the customer.
     *     @type array       $origin              Required: address, lat, lng, contact_name,
     *                                            contact_phone; optional instructions.
     *     @type array       $destination         Required: address, lat, lng; optional instructions.
     *                                            Or a saved destination: ['address_session' => $id]
     *                                            or ['dock_address' => $code], optional instructions.
     *     @type array       $package             Required: type (small | medium | large |
     *                                            extra_large); optional description, weight_kg.
     *     @type string|null $quote_id            From {@see Quotes::create()}. Required with live
     *                                            keys; single use, same route and package type.
     *     @type string|null $order_reference     Your own order reference.
     *     @type string|null $scheduled_pickup_at ISO 8601; omit for on-demand. See {@see pickupSlots()}.
     *     @type bool|null   $ready_for_pickup    false: booked and paid, but held (awaiting_ready) with
     *                                            no rider sought until {@see markReady()}; cancelled
     *                                            and refunded if not marked ready within 7 days.
     *                                            Default true.
     *     @type array|null  $completion_policy   max_attempts (1–5, default 2), allow_pod (default
     *                                            false), allow_authorized_recipient (default false),
     *                                            allow_reschedule (default true), return_after
     *                                            ("<n>h" or "<n>d", 1h–14d, default "72h").
     *     @type string|null $fallback_pod_id     From {@see Pods::nearby()}; needs
     *                                            completion_policy.allow_pod = true.
     * }
     * @param string|null $idempotencyKey Sent as Idempotency-Key: a success is replayed for 24 h,
     *                                    an error frees the key, a different body gets 422.
     *
     * @return array<string, mixed> The Delivery (object: "delivery").
     *
     * @throws DockApiException 400 on an invalid body or quote; 422 on a reused idempotency key.
     * @throws DockException    On network failure.
     */
    public function create(array $params, ?string $idempotencyKey = null): array
    {
        return $this->http->request('POST', '/deliveries', $params, self::idempotency($idempotencyKey));
    }

    /**
     * Create up to 100 deliveries: POST /v1/deliveries/bulk.
     *
     * Each item is validated, priced and charged on its own; a failed item does
     * not stop the rest. The call itself throws only for request-level failures
     * (auth, an empty or oversized array).
     *
     * @param array<int, array<string, mixed>> $deliveries     Items shaped like {@see create()} params.
     * @param string|null                      $idempotencyKey Optional Idempotency-Key.
     *
     * @return array<string, mixed> object "bulk_result", results — each {index, success: true, data}
     *         or {index, success: false, order_reference, error: {code, message}} — and
     *         summary {total, succeeded, failed}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function createBulk(array $deliveries, ?string $idempotencyKey = null): array
    {
        return $this->http->request(
            'POST',
            '/deliveries/bulk',
            ['deliveries' => array_values($deliveries)],
            self::idempotency($idempotencyKey)
        );
    }

    /**
     * List deliveries newest first, in the API key's environment: GET /v1/deliveries.
     *
     * @param array<string, mixed> $filters {
     *     @type string|null $status          A delivery status, e.g. "completed".
     *     @type string|null $reference       Dock's reference, e.g. "DL-7K4P-QX2M" (any case, dashes optional, with its DL).
     *     @type string|null $order_reference Your own reference: exact match.
     *     @type int|null    $limit           1–100, default 20.
     *     @type int|null    $offset          Records to skip.
     * }
     *
     * @return array<string, mixed> {object: "list", data, total, limit, offset}.
     *
     * @throws \InvalidArgumentException On an unknown filter.
     * @throws DockApiException
     * @throws DockException
     */
    public function list(array $filters = []): array
    {
        $query = self::pickOptions($filters, ['status', 'reference', 'order_reference', 'limit', 'offset']);

        return $this->http->request('GET', '/deliveries', $query);
    }

    /**
     * One delivery: GET /v1/deliveries/{id}.
     *
     * @return array<string, mixed> The Delivery.
     *
     * @throws DockApiException 404 if it does not exist or is not yours.
     * @throws DockException
     */
    public function retrieve(string $id): array
    {
        return $this->http->request('GET', self::path('deliveries', $id));
    }

    /**
     * The parcel is ready: POST /v1/deliveries/{id}/ready.
     *
     * For a delivery booked with ready_for_pickup = false: Dock starts finding a
     * rider (with a later scheduled_pickup_at, shortly before that time) and sends
     * delivery.ready_for_pickup. A run's stops are marked ready together. Calling
     * it again returns the delivery unchanged. The API answers 409
     * `not_awaiting_ready` for one booked ready, or cancelled while it waited.
     *
     * @return array<string, mixed> The Delivery.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function markReady(string $id): array
    {
        return $this->http->request('POST', self::path('deliveries', $id, 'ready'), []);
    }

    /**
     * Cancel a delivery: POST /v1/deliveries/{id}/cancel.
     *
     * Allowed while the delivery is `created` or `accepted`; a wallet-paid
     * delivery is refunded in full. Otherwise the API answers 409 `cannot_cancel`.
     *
     * @param string|null $reason Up to 500 characters.
     *
     * @return array<string, mixed> The cancelled Delivery.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function cancel(string $id, ?string $reason = null): array
    {
        $body = $reason !== null ? ['reason' => $reason] : [];

        return $this->http->request('POST', self::path('deliveries', $id, 'cancel'), $body);
    }

    /**
     * Lifecycle events and custody chain, oldest first: GET /v1/deliveries/{id}/events.
     *
     * @return array<string, mixed> {object: "delivery_timeline", delivery_id, status,
     *         events: [{id, from_status, status, actor, reason, occurred_at}],
     *         custody: [{id, from, to, occurred_at}]}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function events(string $id): array
    {
        return $this->http->request('GET', self::path('deliveries', $id, 'events'));
    }

    /**
     * Moves a sandbox delivery as a rider would: POST /v1/test/deliveries/{id}/advance.
     * Sandbox keys only. Fires the webhooks production sends.
     *
     * @param string      $action 'next' (default), 'complete', 'fail_attempt' or 'return'.
     * @param string|null $reason For 'fail_attempt': 'not_home' (default), 'wrong_address' or 'refused'.
     *
     * @return array<string, mixed> The Delivery.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function advanceTest(string $id, string $action = 'next', ?string $reason = null): array
    {
        $body = ['action' => $action];
        if ($reason !== null) {
            $body['reason'] = $reason;
        }
        return $this->http->request('POST', self::path('test', 'deliveries', $id, 'advance'), $body);
    }

    /**
     * Proof of completion (or return) and custody chain: GET /v1/deliveries/{id}/proof.
     *
     * `photo.url` is a signed link that expires at `photo.expires_at`; fetch
     * the proof again for a fresh one.
     *
     * @return array<string, mixed> {object: "delivery_proof", delivery_id, status, outcome,
     *         handed_over_at, received_by, verification, photo, signature, location, rider,
     *         custody, attempts}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function proof(string $id): array
    {
        return $this->http->request('GET', self::path('deliveries', $id, 'proof'));
    }

    /**
     * The waybill PDF: GET /v1/deliveries/{id}/label.
     *
     * @return string The PDF bytes.
     *
     * @throws DockApiException
     * @throws DockException
     *
     * @example
     * ```php
     * header('Content-Type: application/pdf');
     * echo $client->deliveries->label($deliveryId);
     * ```
     */
    public function label(string $id): string
    {
        return $this->http->requestRaw(self::path('deliveries', $id, 'label'));
    }

    /**
     * The slots {@see reschedule()} accepts now: GET /v1/deliveries/{id}/redelivery_slots.
     * Empty when the delivery cannot be rescheduled.
     *
     * @return array<string, mixed> {object: "list", data: [{object: "redelivery_slot",
     *         starts_at, ends_at}], total, limit, offset}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function redeliverySlots(string $id): array
    {
        return $this->http->request('GET', self::path('deliveries', $id, 'redelivery_slots'));
    }

    /**
     * Book or move the redelivery of a package waiting at a drop point:
     * POST /v1/deliveries/{id}/reschedule.
     *
     * @param string      $redeliveryAt   The `starts_at` of a slot from {@see redeliverySlots()}.
     * @param string|null $idempotencyKey Optional Idempotency-Key.
     *
     * @return array<string, mixed> The Delivery (status "rescheduled", redelivery_at).
     *
     * @throws DockApiException 409 `not_reschedulable`; 422 `invalid_slot` with
     *                            `available_slots` in {@see DockApiException::getDetails()}.
     * @throws DockException
     */
    public function reschedule(string $id, string $redeliveryAt, ?string $idempotencyKey = null): array
    {
        return $this->http->request(
            'POST',
            self::path('deliveries', $id, 'reschedule'),
            ['redelivery_at' => $redeliveryAt],
            self::idempotency($idempotencyKey)
        );
    }

    /**
     * Send the delivery to a new address, until pickup: POST /v1/deliveries/{id}/destination.
     *
     * The delivery is re-priced; a wallet-paid delivery is charged (or refunded)
     * the difference.
     *
     * @param array<string, mixed> $destination    address, lat, lng; optional instructions.
     * @param string|null          $quoteId        Required with live keys: a quote from the
     *                                             delivery's origin to the new destination with
     *                                             the same package type.
     * @param string|null          $idempotencyKey Optional Idempotency-Key.
     *
     * @return array<string, mixed> The re-priced Delivery.
     *
     * @throws DockApiException 400 `invalid_request`; 402 `insufficient_funds`;
     *                            409 `destination_locked`.
     * @throws DockException
     */
    public function changeDestination(
        string $id,
        array $destination,
        ?string $quoteId = null,
        ?string $idempotencyKey = null
    ): array {
        $body = ['destination' => $destination];
        if ($quoteId !== null) {
            $body['quote_id'] = $quoteId;
        }

        return $this->http->request(
            'POST',
            self::path('deliveries', $id, 'destination'),
            $body,
            self::idempotency($idempotencyKey)
        );
    }

    /**
     * What moving an own-rider delivery (with the rest of its run) to Dock's
     * riders costs now: POST /v1/deliveries/{id}/carrier/quote. Nothing changes.
     *
     * @return array<string, mixed> object "carrier_quote", carrier, amount, current,
     *         difference, currency, delivery_ids.
     *
     * @throws DockApiException 409 `carrier_locked`.
     * @throws DockException
     */
    public function carrierQuote(string $id): array
    {
        return $this->http->request('POST', self::path('deliveries', $id, 'carrier', 'quote'), []);
    }

    /**
     * Move an own-rider delivery none of your riders has accepted to Dock's
     * riders: POST /v1/deliveries/{id}/carrier.
     *
     * @param float|null  $expectedAmount The amount from {@see carrierQuote()}; required with live keys.
     * @param string|null $idempotencyKey Optional Idempotency-Key.
     *
     * @return array<string, mixed> The Delivery.
     *
     * @throws DockApiException 402 `insufficient_funds`; 409 `price_changed` (with amount) or
     *                            `carrier_locked`.
     * @throws DockException
     */
    public function switchToDock(string $id, ?float $expectedAmount = null, ?string $idempotencyKey = null): array
    {
        $body = ['carrier' => 'dock'];
        if ($expectedAmount !== null) {
            $body['expected_amount'] = $expectedAmount;
        }

        return $this->http->request('POST', self::path('deliveries', $id, 'carrier'), $body, self::idempotency($idempotencyKey));
    }

    /**
     * Correct a wrong number or name: POST /v1/deliveries/{id}/recipient.
     *
     * Allowed while the package can still reach the recipient. The new number is
     * texted the tracking link and, once the package is moving, a new delivery
     * code. A delivery can be corrected 3 times.
     *
     * @param string|null $phone          The right Nigerian mobile number (+234… or 0…).
     * @param string|null $name           The right name. Give $phone, $name or both.
     * @param string|null $idempotencyKey Optional Idempotency-Key.
     *
     * @return array<string, mixed> The Delivery.
     *
     * @throws DockApiException 400 `invalid_request`; 409 `recipient_locked` or
     *                            `recipient_change_limit`.
     * @throws DockException
     */
    public function changeRecipient(
        string $id,
        ?string $phone = null,
        ?string $name = null,
        ?string $idempotencyKey = null
    ): array {
        $recipient = [];
        if ($phone !== null) {
            $recipient['phone'] = $phone;
        }
        if ($name !== null) {
            $recipient['name'] = $name;
        }

        return $this->http->request(
            'POST',
            self::path('deliveries', $id, 'recipient'),
            ['recipient' => $recipient],
            self::idempotency($idempotencyKey)
        );
    }

    /**
     * Two-hour pickup windows over the next few days (Lagos time): GET /v1/slots.
     *
     * @return array<string, mixed> {object: "list", data: [{id (pass as scheduled_pickup_at),
     *         date, label, starts_at, ends_at, available}], timezone}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function pickupSlots(): array
    {
        return $this->http->request('GET', '/slots');
    }

    /**
     * Resolve an address: POST /v1/address/validate.
     *
     * @param float|null $lat Give lat and lng together, or neither.
     * @param float|null $lng
     *
     * @return array<string, mixed> {object: "address_validation", valid, resolved_address, lat,
     *         lng, landmark and lga (always null, kept for compatibility), warning (set when
     *         the map has no match)}.
     *
     * @throws \InvalidArgumentException If only one of lat and lng is given.
     * @throws DockApiException
     * @throws DockException
     */
    public function validateAddress(string $address, ?float $lat = null, ?float $lng = null): array
    {
        if (($lat === null) !== ($lng === null)) {
            throw new \InvalidArgumentException('Give lat and lng together, or neither.');
        }

        $params = ['address' => $address];
        if ($lat !== null) {
            $params['lat'] = $lat;
            $params['lng'] = $lng;
        }

        return $this->http->request('POST', '/address/validate', $params);
    }
}
