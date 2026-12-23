<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Pods: partner businesses (pharmacies, supermarkets, POS shops) that hold a
 * package for the recipient when a delivery attempt fails.
 *
 * Access via {@see \Dock\DockClient::$pods}.
 */
class Pods extends AbstractResource
{
    /**
     * Pods near a place that can take the package: GET /v1/pods/nearby.
     *
     * @param float                $lat     Usually the destination latitude.
     * @param float                $lng     Usually the destination longitude.
     * @param array<string, mixed> $options {
     *     @type string|null $package_type small | medium | large | extra_large; default medium.
     *                                     Pods that cannot take it are left out.
     *     @type float|null  $radius_km    Search radius; the API sets the default and maximum.
     *     @type string|null $at           ISO 8601: judge opening hours at this time (e.g. the
     *                                     quote's estimated_delivery_at). Defaults to now.
     * }
     *
     * @return array<string, mixed> {object: "list", data: [{id (pass as fallback_pod_id), object
     *         ("pod"), name, address, lat, lng, distance_km, opening_hours (null = always open),
     *         max_package_type (null = any)}], total, limit, offset}, nearest first.
     *
     * @throws \InvalidArgumentException On an unknown option.
     * @throws DockApiException        400 on bad lat/lng, package_type, radius_km or at.
     * @throws DockException           On network failure.
     *
     * @example
     * ```php
     * $pods = $client->pods->nearby(6.4350, 3.4719, ['package_type' => 'small']);
     * $delivery = $client->deliveries->create([
     *     // recipient, origin, destination, package ...
     *     'completion_policy' => ['allow_pod' => true],
     *     'fallback_pod_id'   => $pods['data'][0]['id'],
     * ]);
     * ```
     */
    public function nearby(float $lat, float $lng, array $options = []): array
    {
        $query = array_merge(
            ['lat' => $lat, 'lng' => $lng],
            self::pickOptions($options, ['package_type', 'radius_km', 'at'])
        );

        return $this->http->request('GET', '/pods/nearby', $query);
    }
}
