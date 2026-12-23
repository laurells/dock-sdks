<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\HttpClient;

/**
 * Shared plumbing for the resource classes: the HTTP client, path building,
 * the Idempotency-Key header and option checking.
 *
 * Not part of the public API surface.
 */
abstract class AbstractResource
{
    protected HttpClient $http;

    public function __construct(HttpClient $http)
    {
        $this->http = $http;
    }

    /**
     * Join path segments, URL-encoding each: path('deliveries', $id, 'proof').
     */
    protected static function path(string ...$segments): string
    {
        return '/' . implode('/', array_map('rawurlencode', $segments));
    }

    /**
     * @return array<string, string> The Idempotency-Key header, or none.
     *
     * @throws \InvalidArgumentException If the key is empty.
     */
    protected static function idempotency(?string $key): array
    {
        if ($key === null) {
            return [];
        }
        if (trim($key) === '') {
            throw new \InvalidArgumentException('Idempotency key must not be empty; pass null to send none.');
        }

        return ['Idempotency-Key' => $key];
    }

    /**
     * Refuse options the endpoint does not take, and drop null values. The API
     * ignores unknown query parameters, so a misspelt or camelCase filter would
     * otherwise silently match everything.
     *
     * @param array<string, mixed> $options
     * @param string[]             $allowed
     *
     * @return array<string, mixed>
     *
     * @throws \InvalidArgumentException On an unknown option.
     */
    protected static function pickOptions(array $options, array $allowed): array
    {
        $unknown = array_diff(array_keys($options), $allowed);
        if ($unknown !== []) {
            throw new \InvalidArgumentException(
                'Unknown option(s): ' . implode(', ', $unknown) . '. Allowed: ' . implode(', ', $allowed) . '.'
            );
        }

        return array_filter($options, static function ($value): bool {
            return $value !== null;
        });
    }
}
