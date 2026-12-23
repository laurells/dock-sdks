<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Dock addresses: customers' places saved under their phone numbers, once they
 * have sent them to you through your Delivery Link or an address session.
 *
 * Access via {@see \Dock\DockClient::$dockAddresses}.
 */
class DockAddresses extends AbstractResource
{
    /**
     * A customer's saved place: GET /v1/dock_addresses/{code}.
     *
     * @return array<string, mixed> object ("dock_address"), code, name, phone, address, landmark,
     *         instructions, pin {lat, lng}, drop_point (where riders actually hand over; null until
     *         one has) and record {deliveries_completed, drop_point_confirmations, failed_attempts,
     *         wrong_address_attempts, last_delivered_at}.
     *
     * @throws DockApiException 404 unless the customer sent it to you (and hasn't forgotten it).
     * @throws DockException    On network failure.
     */
    public function retrieve(string $code): array
    {
        return $this->http->request('GET', self::path('dock_addresses', $code));
    }
}
