<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Monthly billing invoices (under /v1/account/invoices).
 *
 * Money fields (subtotal, total, item amount) are decimal strings such as "14500.00".
 *
 * Access via {@see \Dock\DockClient::$invoices}.
 */
class Invoices extends AbstractResource
{
    /**
     * All invoices, newest period first: GET /v1/account/invoices.
     *
     * @return array<string, mixed> {object: "list", data: [{id, object: "invoice", period,
     *         period_start, period_end, delivery_count, subtotal, total, currency, status,
     *         due_at, paid_at, created_at}], total, limit, offset}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function list(): array
    {
        return $this->http->request('GET', '/account/invoices');
    }

    /**
     * One invoice with its items: GET /v1/account/invoices/{id}.
     *
     * @return array<string, mixed> The invoice, with items [{id, delivery_id, description, amount}].
     *
     * @throws DockApiException 404 if the invoice does not exist.
     * @throws DockException
     */
    public function get(string $id): array
    {
        return $this->http->request('GET', self::path('account', 'invoices', $id));
    }

    /**
     * The invoice PDF: GET /v1/account/invoices/{id}/pdf.
     *
     * @return string The PDF bytes.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function getPdf(string $id): string
    {
        return $this->http->requestRaw(self::path('account', 'invoices', $id, 'pdf'));
    }
}
