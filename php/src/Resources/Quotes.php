<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Quotes: the price of a route before a delivery is created.
 *
 * A quote is single use, bound to its route and package type, and expires
 * in 10 minutes. Pass its `id` as `quote_id` to {@see Deliveries::create()}
 * (required with live keys).
 *
 * Access via {@see \Dock\DockClient::$quotes}.
 */
class Quotes extends AbstractResource
{
    /**
     * Price one route: POST /v1/quotes.
     *
     * @param array<string, mixed> $params {
     *     @type array      $origin      Required: lat, lng.
     *     @type array      $destination Required: lat, lng; or ['address_session' => $id] or
     *                                  ['dock_address' => $code], priced to where it will go.
     *     @type array|null $package     type (small | medium | large | extra_large), default medium;
     *                                  weight_kg, required between states over 150 km (hub to hub,
     *                                  priced by weight; the delivery must give the same weight).
     * }
     *
     * @return array<string, mixed> The Quote: id, object ("quote"), trip ("one_rider" or
     *         "hub_to_hub"), amount, currency, distance_km, duration_min,
     *         breakdown {base, distance, time, express}, estimated_pickup_at,
     *         estimated_delivery_at, expires_at; hub to hub adds charged_weight_kg and
     *         estimated_days {min, max}.
     *
     * @throws DockApiException 400 on invalid coordinates, package type or unknown fields.
     * @throws DockException    On network failure.
     *
     * @example
     * ```php
     * $quote = $client->quotes->create([
     *     'origin'      => ['lat' => 6.4281, 'lng' => 3.4219],
     *     'destination' => ['lat' => 6.4350, 'lng' => 3.4719],
     *     'package'     => ['type' => 'small'],
     * ]);
     * echo "₦{$quote['amount']}";
     * ```
     */
    public function create(array $params): array
    {
        return $this->http->request('POST', '/quotes', $params);
    }

    /**
     * Price up to 100 routes: POST /v1/quotes/bulk.
     *
     * @param array<int, array<string, mixed>> $quotes Items shaped like {@see create()} params,
     *                                                 plus an optional order_reference that is
     *                                                 echoed back on failed items.
     *
     * @return array<string, mixed> object "bulk_result", results — each {index, success: true, data}
     *         or {index, success: false, order_reference, error: {code, message}} — and
     *         summary {total, succeeded, failed}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function createBulk(array $quotes): array
    {
        return $this->http->request('POST', '/quotes/bulk', ['quotes' => array_values($quotes)]);
    }
}
