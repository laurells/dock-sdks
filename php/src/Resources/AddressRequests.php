<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Address requests: ask a customer for their address by phone number, for an
 * order taken by phone or in a chat. Dock texts the customer your Delivery Link
 * in your business's name; their address arrives as delivery_link.submitted
 * when they send it. The answer is the same whether or not anything is saved
 * under the number.
 *
 * Access via {@see \Dock\DockClient::$addressRequests}.
 */
class AddressRequests extends AbstractResource
{
    /**
     * Ask a customer for their address: POST /v1/address_requests.
     *
     * @param array<string, mixed> $params {
     *     @type string $phone A Nigerian mobile number in any common form
     *                         (08022000002, +2348022000002).
     * }
     * @param string|null          $idempotencyKey Optional Idempotency-Key: a retry returns
     *                                             the first answer and texts nothing.
     *
     * @return array<string, mixed> object ("address_request"), status ("texted", 201;
     *         "already_asked": asked in the last 24 hours, not texted again; "sandbox":
     *         sandbox keys never text), phone (+234…), livemode, link_url (your Delivery Link).
     *
     * @throws \InvalidArgumentException On an unknown parameter.
     * @throws DockApiException        429 limit_reached (getDetails()['limit'] is "business"
     *                                 or "number") and 403 account_pending_verification carry
     *                                 getDetails()['link_url'] to send yourself, and are not
     *                                 retried; 409 no_delivery_link; 400 on a bad number.
     * @throws DockException           On network failure.
     *
     * @example
     * ```php
     * $request = $client->addressRequests->create(['phone' => '08022000002']);
     * if ($request['status'] === 'sandbox') {
     *     echo 'Send this yourself: ' . $request['link_url'];
     * }
     * ```
     */
    public function create(array $params, ?string $idempotencyKey = null): array
    {
        $body = self::pickOptions($params, ['phone']);

        return $this->http->request('POST', '/address_requests', $body, self::idempotency($idempotencyKey));
    }
}
