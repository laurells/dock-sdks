<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * The business behind the API key: profile, usage, API keys and pricing.
 *
 * Access via {@see \Dock\DockClient::$account}.
 */
class Account extends AbstractResource
{
    /**
     * The business: GET /v1/account.
     *
     * @return array<string, mixed> {id, object: "business", name, email, phone, tier, status,
     *         monthly_volume, monthly_limit, sandbox_enabled, created_at, registration (its CAC
     *         registration once activated, else null), capabilities {live_deliveries {status,
     *         requirements}, payouts {status, reason}}, requirements (what Dock asked, by when)}.
     *         Only businesses registered with CAC go live.
     *
     * @throws DockApiException 401 if the API key is invalid.
     * @throws DockException
     */
    public function get(): array
    {
        return $this->http->request('GET', '/account');
    }

    /**
     * Delivery counts: GET /v1/account/usage.
     *
     * @return array<string, mixed> {object: "usage", this_month, monthly_limit, total, tier,
     *         period_start, period_end}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function getUsage(): array
    {
        return $this->http->request('GET', '/account/usage');
    }

    /**
     * Plans, express terms and package sizes: GET /v1/pricing. A delivery's
     * price comes from quotes->create.
     *
     * @return array<string, mixed> {object: "pricing", currency, timezone, note,
     *         package_types, express, surge, tiers, your_tier (with a key)}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function getPricing(): array
    {
        return $this->http->request('GET', '/pricing');
    }

    /**
     * Where Dock delivers: GET /v1/service_areas, the states Dock delivers in,
     * all of each. A trip inside one state is served at any distance; between
     * two states, up to 150 km by road. Anything else is refused with
     * 400 outside_service_area. `label` is what messages call the state
     * ("Abuja" for the Federal Capital Territory). `center` and `radius_km`
     * are deprecated: a circle around the state's bounding box, which does
     * not say where Dock delivers.
     *
     * @return array<string, mixed> {object: "list", data: [{object: "service_area", kind: "state",
     *         name, label, center: {lat, lng}, radius_km}], total, limit, offset}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function getServiceAreas(): array
    {
        return $this->http->request('GET', '/service_areas');
    }

    /**
     * The business's API keys, newest first: GET /v1/account/keys.
     * Needs the webhooks:manage scope.
     *
     * @return array<string, mixed> {object: "list", data: [{id, object: "api_key", name,
     *         key_prefix, environment, scopes, status, last_used_at, expires_at, created_at}],
     *         total, limit, offset}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function listKeys(): array
    {
        return $this->http->request('GET', '/account/keys');
    }

    /**
     * Create an API key: POST /v1/account/keys.
     *
     * @param array<string, mixed> $options {
     *     @type string|null   $environment "live" (default) or "sandbox".
     *     @type string[]|null $scopes      Defaults to deliveries:read, deliveries:write, account:read.
     *     @type string|null   $expires_at  A future ISO-8601 date-time.
     * }
     *
     * @return array<string, mixed> The key with raw_key: shown only here, store it.
     *
     * @throws \InvalidArgumentException On an unknown option.
     * @throws DockApiException
     * @throws DockException
     */
    public function createKey(string $name, array $options = []): array
    {
        $body = array_merge(
            ['name' => $name],
            self::pickOptions($options, ['environment', 'scopes', 'expires_at'])
        );

        return $this->http->request('POST', '/account/keys', $body);
    }

    /**
     * Revoke an API key: DELETE /v1/account/keys/{id}.
     *
     * @return array<string, mixed> {id, object: "api_key", revoked: true}.
     *
     * @throws DockApiException 404 if the key does not exist.
     * @throws DockException
     */
    public function revokeKey(string $id): array
    {
        return $this->http->request('DELETE', self::path('account', 'keys', $id));
    }
}
