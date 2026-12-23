<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Address sessions: a store's address step on Dock's page. Start one, send the
 * customer to its url (a redirect, or a pop-up from your checkout), read it once
 * they've given their address, and book with
 * 'destination' => ['address_session' => $id]. Dock never sees the cart or the
 * payment.
 *
 * Access via {@see \Dock\DockClient::$addressSessions}.
 */
class AddressSessions extends AbstractResource
{
    /**
     * Start a customer's address step: POST /v1/address_sessions. Open for an hour.
     *
     * @param array<string, mixed> $params {
     *     @type string|null $order_reference Your order id, echoed back on the session.
     *     @type string|null $return_url      Where the customer goes back to, with
     *                                        ?address_session=<id>: https
     *                                        (http://localhost with a sandbox key).
     *     @type string|null $phone           The customer's number, if you have it: filled in for them.
     * }
     * @param string|null          $idempotencyKey Optional Idempotency-Key.
     *
     * @return array<string, mixed> The session: id, object ("address_session"), status ("open"),
     *         url (send the customer here), return_url, order_reference, expires_at, …
     *
     * @throws \InvalidArgumentException On an unknown parameter.
     * @throws DockApiException        400 on a bad return_url or phone.
     * @throws DockException           On network failure.
     *
     * @example
     * ```php
     * $session = $client->addressSessions->create([
     *     'order_reference' => 'ORD-1042',
     *     'return_url'      => 'https://yourstore.ng/checkout/address',
     * ]);
     * header('Location: ' . $session['url']);
     * // Back at return_url?address_session=<id>:
     * $session  = $client->addressSessions->retrieve($_GET['address_session']);
     * $delivery = $client->deliveries->create([
     *     'origin'      => [...],
     *     'package'     => ['type' => 'small'],
     *     'destination' => ['address_session' => $session['id']],
     * ]);
     * ```
     */
    public function create(array $params = [], ?string $idempotencyKey = null): array
    {
        $body = self::pickOptions($params, ['order_reference', 'return_url', 'phone']);

        return $this->http->request('POST', '/address_sessions', $body, self::idempotency($idempotencyKey));
    }

    /**
     * Read a session: GET /v1/address_sessions/{id}. Your own, in the key's mode.
     *
     * Once status is "completed" it carries recipient, destination and dock_address
     * (the customer's Dock address code, or null for a place for this order only).
     * Bookable for 30 days.
     *
     * @return array<string, mixed> The session.
     *
     * @throws DockApiException 404 when it isn't yours.
     * @throws DockException    On network failure.
     */
    public function retrieve(string $id): array
    {
        return $this->http->request('GET', self::path('address_sessions', $id));
    }
}
