<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Completion metrics for your deliveries: how many completed, how many came
 * back, and how the exceptions were recovered. Needs the account:read scope.
 *
 * Access via {@see \Dock\DockClient::$metrics}.
 */
class Metrics extends AbstractResource
{
    /**
     * Completion metrics for your deliveries created in a period, in the key's
     * environment: GET /v1/metrics.
     *
     * @param string|null $from ISO 8601 date-time. Defaults to 30 days before $to.
     * @param string|null $to   ISO 8601 date-time. Defaults to now. At most 366 days after $from.
     *
     * @return array<string, mixed> {object: "delivery_metrics", period: {from, to}, environment,
     *         volume: {created, cancelled, in_progress, resolved, completed, returned, failed},
     *         completion_rate, first_attempt_completion_rate, exception_recovery_rate, return_rate,
     *         cancellation_rate, completed_via: {door, authorized_recipient, drop_point},
     *         completion_time_minutes: {median, p90}, price_per_completed_delivery}. Rates are
     *         0–1, or null when there is nothing to measure yet.
     *
     * @throws DockApiException 400 invalid_request when a date is malformed, $from is not
     *                            before $to, or the period is longer than 366 days.
     * @throws DockException    On network failure.
     *
     * @example
     * ```php
     * $metrics = $client->metrics->get('2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z');
     * echo $metrics['completion_rate'];
     *
     * $last30Days = $client->metrics->get();
     * ```
     */
    public function get(?string $from = null, ?string $to = null): array
    {
        $query = array_filter(['from' => $from, 'to' => $to], static function (?string $value): bool {
            return $value !== null;
        });

        return $this->http->request('GET', '/metrics', $query);
    }
}
