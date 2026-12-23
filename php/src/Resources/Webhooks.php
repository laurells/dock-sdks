<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;
use Dock\Exceptions\WebhookSignatureException;

/**
 * Webhook endpoint management (under /v1/account/webhooks) and inbound
 * webhook verification.
 *
 * Events: delivery.created, delivery.ready_for_pickup, delivery.accepted, delivery.assigned,
 * delivery.picked_up, delivery.en_route, delivery.arriving,
 * delivery.attempted, delivery.redirected, delivery.at_pod,
 * delivery.ready_for_handoff, delivery.rescheduled, delivery.completed,
 * delivery.return_started, delivery.returned, delivery.cancelled,
 * delivery.failed, delivery.exception, and hub to hub's delivery.at_hub,
 * delivery.linehaul_departed and delivery.linehaul_arrived (data.object is
 * the Delivery);
 * delivery_link.submitted (a delivery_link_submission) and
 * address_session.completed (an address_session) — or '*' for all.
 * {@see listEvents()} returns the live catalogue.
 *
 * Every event arrives in one envelope:
 * `{id, type, api_version, created_at, data: {object: <Delivery>}}`.
 *
 * Access via {@see \Dock\DockClient::$webhooks}.
 */
class Webhooks extends AbstractResource
{
    /** Default window, in seconds, for rejecting replayed webhooks. */
    public const DEFAULT_TOLERANCE = 300;

    /** The header Dock signs every webhook with. */
    public const SIGNATURE_HEADER = 'X-Dock-Signature';

    /**
     * Register an endpoint: POST /v1/account/webhooks.
     *
     * @param string      $url         An http(s) URL Dock will POST events to.
     * @param string[]    $events      Non-empty; ['*'] for every event.
     * @param string|null $description Optional label.
     *
     * @return array<string, mixed> The endpoint {id, object: "webhook_endpoint", url, events,
     *         description, is_active, success_count, failure_count, created_at, updated_at}
     *         plus signing_secret (whsec_…), shown only here: store it.
     *
     * @throws DockApiException 400 on an invalid URL or unknown events.
     * @throws DockException
     */
    public function create(string $url, array $events, ?string $description = null): array
    {
        $params = ['url' => $url, 'events' => array_values($events)];
        if ($description !== null) {
            $params['description'] = $description;
        }

        return $this->http->request('POST', '/account/webhooks', $params);
    }

    /**
     * All endpoints, newest first: GET /v1/account/webhooks.
     *
     * @return array<string, mixed> {object: "list", data, total, limit, offset}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function list(): array
    {
        return $this->http->request('GET', '/account/webhooks');
    }

    /**
     * Change an endpoint: PUT /v1/account/webhooks/{id}. Only the keys you pass change.
     *
     * @param array<string, mixed> $params url, events (string[]), description, is_active (bool).
     *
     * @return array<string, mixed> The updated endpoint.
     *
     * @throws \InvalidArgumentException On an unknown key.
     * @throws DockApiException        404 if the endpoint does not exist.
     * @throws DockException
     */
    public function update(string $id, array $params): array
    {
        $body = self::pickOptions($params, ['url', 'events', 'description', 'is_active']);

        return $this->http->request('PUT', self::path('account', 'webhooks', $id), $body);
    }

    /**
     * Delete an endpoint: DELETE /v1/account/webhooks/{id}.
     *
     * @return array<string, mixed> {id, object: "webhook_endpoint", deleted: true}.
     *
     * @throws DockApiException 404 if the endpoint does not exist.
     * @throws DockException
     */
    public function delete(string $id): array
    {
        return $this->http->request('DELETE', self::path('account', 'webhooks', $id));
    }

    /**
     * Queue a signed sample delivery.completed event: POST /v1/account/webhooks/{id}/test.
     * Check {@see getDeliveries()} a few seconds later for the outcome.
     *
     * @return array<string, mixed> {object: "webhook_test", type, message}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function test(string $id): array
    {
        return $this->http->request('POST', self::path('account', 'webhooks', $id, 'test'));
    }

    /**
     * Delivery log, newest first: GET /v1/account/webhooks/{id}/deliveries.
     *
     * @param array<string, mixed> $params {
     *     @type string|null $status pending | success | failed | retrying.
     *     @type int|null    $limit  1–200, default 50.
     *     @type int|null    $offset Records to skip.
     * }
     *
     * @return array<string, mixed> {object: "list", data: [{id, object: "webhook_delivery", type,
     *         delivery_id, status, attempts, last_attempt_at, next_retry_at, response_status,
     *         response_body, error_message, created_at}], total, limit, offset}.
     *
     * @throws \InvalidArgumentException On an unknown option.
     * @throws DockApiException
     * @throws DockException
     */
    public function getDeliveries(string $id, array $params = []): array
    {
        $query = self::pickOptions($params, ['status', 'limit', 'offset']);

        return $this->http->request('GET', self::path('account', 'webhooks', $id, 'deliveries'), $query);
    }

    /**
     * The event catalogue with example payloads: GET /v1/webhook-events.
     *
     * @return array<string, mixed> {object: "list", data, api_version}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function listEvents(): array
    {
        return $this->http->request('GET', '/webhook-events');
    }

    /**
     * Verify an inbound webhook and return its decoded envelope.
     *
     * Dock signs every webhook with
     * `X-Dock-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>`, the HMAC
     * computed with the endpoint's signing secret over "<t>.<raw body>".
     *
     * @param string      $payload         The raw request body. Do NOT json_decode() it first.
     * @param string|null $signatureHeader The X-Dock-Signature header value.
     * @param string      $secret          The endpoint's whsec_… signing secret.
     * @param int         $tolerance       Reject signatures more than this many seconds from
     *                                     now (default 300). 0 skips the check: replayed
     *                                     requests are then accepted, so avoid it in production.
     *
     * @return array<string, mixed> The envelope {id, type, api_version, created_at,
     *         data: {object: <Delivery>}}.
     *
     * @throws WebhookSignatureException If the webhook cannot be trusted.
     *
     * @example
     * ```php
     * try {
     *     $event = \Dock\Resources\Webhooks::constructEvent(
     *         file_get_contents('php://input'),
     *         $_SERVER['HTTP_X_DOCK_SIGNATURE'] ?? null,
     *         getenv('DOCK_WEBHOOK_SECRET')
     *     );
     * } catch (\Dock\Exceptions\WebhookSignatureException $e) {
     *     http_response_code(401);
     *     exit;
     * }
     * $delivery = $event['data']['object'];
     * ```
     */
    public static function constructEvent(
        string $payload,
        ?string $signatureHeader,
        string $secret,
        int $tolerance = self::DEFAULT_TOLERANCE
    ): array {
        if ($secret === '') {
            throw new WebhookSignatureException('The webhook signing secret is empty.');
        }
        if ($signatureHeader === null || trim($signatureHeader) === '') {
            throw new WebhookSignatureException('Missing ' . self::SIGNATURE_HEADER . ' header.');
        }

        $timestamp  = null;
        $signatures = [];
        foreach (explode(',', $signatureHeader) as $part) {
            $pair = explode('=', trim($part), 2);
            if (count($pair) !== 2) {
                continue;
            }
            if ($pair[0] === 't') {
                $timestamp = $pair[1];
            } elseif ($pair[0] === 'v1') {
                $signatures[] = $pair[1];
            }
        }

        if ($timestamp === null || !ctype_digit($timestamp) || $signatures === []) {
            throw new WebhookSignatureException(
                'Malformed ' . self::SIGNATURE_HEADER . ' header: expected t=<unix>,v1=<hex>.'
            );
        }

        if ($tolerance > 0 && abs(time() - (int) $timestamp) > $tolerance) {
            throw new WebhookSignatureException('Webhook timestamp is outside the tolerance window.');
        }

        // Signed over the timestamp exactly as sent, so no integer round-trip can alter it
        $expected = hash_hmac('sha256', $timestamp . '.' . $payload, $secret);
        $matched  = false;
        foreach ($signatures as $signature) {
            // No early exit: every candidate is compared in constant time
            $matched = hash_equals($expected, $signature) || $matched;
        }
        if (!$matched) {
            throw new WebhookSignatureException('Webhook signature does not match.');
        }

        $event = json_decode($payload, true);
        if (!is_array($event) || !isset($event['id'], $event['type'], $event['data'])) {
            throw new WebhookSignatureException('Webhook body is not a Dock event envelope.');
        }

        return $event;
    }

    /**
     * Verify an inbound webhook without decoding it. See {@see constructEvent()}.
     *
     * @return bool True if the signature is valid and fresh and the body is an event envelope.
     */
    public static function verifySignature(
        string $payload,
        ?string $signatureHeader,
        string $secret,
        int $tolerance = self::DEFAULT_TOLERANCE
    ): bool {
        try {
            self::constructEvent($payload, $signatureHeader, $secret, $tolerance);
            return true;
        } catch (WebhookSignatureException $e) {
            return false;
        }
    }
}
