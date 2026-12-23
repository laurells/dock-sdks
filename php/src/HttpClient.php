<?php

declare(strict_types=1);

namespace Dock;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Internal HTTP client used by all Dock resource classes.
 *
 * Wraps cURL to provide JSON request/response handling, Bearer token
 * injection, and retries with exponential back-off.
 *
 * Retry policy:
 *  - 429 `rate_limited` (or a 429 with no code) is retried, after Retry-After
 *    when the API sends it: the API refused the request before doing any
 *    work. A 429 with another code (`limit_reached`: a daily quota such as
 *    address requests) won't clear by waiting, so it is thrown at once.
 *  - 500/502/503 and network errors are retried only when a retry cannot
 *    duplicate work: GET/PUT/DELETE, or a POST carrying an Idempotency-Key.
 *
 * This class is not part of the public API surface. Use {@see DockClient}
 * and its resource properties instead.
 */
class HttpClient
{
    /** SDK version sent in the User-Agent and X-Dock-SDK headers. */
    public const VERSION = '3.2.1';

    /** @var string Base URL for all requests. */
    private string $baseUrl;

    /** @var string API key used in the Authorization header. */
    private string $apiKey;

    /** @var int cURL request timeout in seconds. */
    private int $timeout;

    /** Maximum number of retry attempts. */
    private const MAX_RETRIES = 3;

    /** Longest Retry-After, in seconds, the client will sleep for before retrying a 429. */
    private const MAX_RETRY_AFTER = 30;

    /** @var int[] Always safe to retry, for the codes below. */
    private const ALWAYS_RETRYABLE = [429];

    /** @var array<int, string|null> The 429 codes a wait clears. */
    private const RETRYABLE_429_CODES = [null, 'rate_limited'];

    /** @var int[] Retried only when the request is safe to repeat. */
    private const RETRYABLE_IF_SAFE = [500, 502, 503];

    /** @var string[] Methods that are safe to repeat. */
    private const SAFE_METHODS = ['GET', 'PUT', 'DELETE'];

    /**
     * @param string $baseUrl Fully-qualified base URL including version path (e.g. https://api.bayanddock.com/v1).
     * @param string $apiKey  Dock API key (dk_live_… or dk_sandbox_…).
     * @param int    $timeout Per-request timeout in seconds. Defaults to 30.
     */
    public function __construct(string $baseUrl, string $apiKey, int $timeout = 30)
    {
        $this->baseUrl = rtrim($baseUrl, '/');
        $this->apiKey  = $apiKey;
        $this->timeout = $timeout;
    }

    /**
     * Execute an HTTP request and return the parsed JSON response body.
     *
     * @param string                $method  GET, POST, PUT or DELETE.
     * @param string                $path    API path relative to the base URL (e.g. '/deliveries').
     * @param array<string, mixed>  $data    Request body (POST/PUT) or query params (GET/DELETE).
     * @param array<string, string> $headers Additional headers.
     *
     * @return array<string, mixed> Parsed response body.
     *
     * @throws DockApiException If the API returns a non-2xx status code.
     * @throws DockException    If cURL fails or the body is not JSON.
     */
    public function request(string $method, string $path, array $data = [], array $headers = []): array
    {
        $raw = $this->send($method, $path, $data, $headers);
        if ($raw === '') {
            return [];
        }

        $decoded = json_decode($raw, true);
        if (json_last_error() !== JSON_ERROR_NONE) {
            throw new DockException('Failed to decode API response: ' . json_last_error_msg());
        }

        return is_array($decoded) ? $decoded : ['result' => $decoded];
    }

    /**
     * Execute a GET request and return the raw response body (used for PDFs).
     *
     * @param string               $path  API path relative to the base URL.
     * @param array<string, mixed> $query Optional query parameters.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function requestRaw(string $path, array $query = []): string
    {
        return $this->send('GET', $path, $query, ['Accept' => 'application/pdf, application/json']);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Private helpers
    // ─────────────────────────────────────────────────────────────────────────

    /**
     * Send a request with retries and return the raw body of a 2xx response.
     *
     * @param array<string, mixed>  $data
     * @param array<string, string> $headers
     *
     * @throws DockApiException
     * @throws DockException
     */
    private function send(string $method, string $path, array $data, array $headers): string
    {
        $method = strtoupper($method);
        $url    = $this->baseUrl . '/' . ltrim($path, '/');

        if (in_array($method, ['GET', 'DELETE'], true) && !empty($data)) {
            $url .= '?' . http_build_query($data);
        }

        $repeatable = in_array($method, self::SAFE_METHODS, true)
            || array_key_exists('Idempotency-Key', $headers);

        $body = null;
        if ($method === 'POST' || $method === 'PUT') {
            // An empty PHP array must go out as a JSON object, not []
            $body = empty($data) ? '{}' : json_encode($data);
            if ($body === false) {
                throw new DockException('Failed to encode request body: ' . json_last_error_msg());
            }
        }

        $attempt       = 0;
        $lastException = null;
        $retryAfter    = null;

        while ($attempt <= self::MAX_RETRIES) {
            if ($attempt > 0) {
                $delay = $retryAfter ?? 2 ** ($attempt - 1); // Retry-After, else 1 s, 2 s, 4 s
                usleep((int) (1000000 * $delay));
            }
            $retryAfter = null;

            try {
                $result = $this->executeCurl($method, $url, $body, $headers);
            } catch (DockException $e) {
                if (!$repeatable) {
                    throw $e;
                }
                $attempt++;
                $lastException = $e;
                continue;
            }

            $status = $result['statusCode'];
            if ($status >= 200 && $status < 300) {
                return $result['body'];
            }

            $exception = DockApiException::fromResponse(
                $status,
                $result['body'],
                $result['headers']['x-request-id'] ?? null
            );
            $retryable = (in_array($status, self::ALWAYS_RETRYABLE, true)
                    && in_array($exception->getErrorCode(), self::RETRYABLE_429_CODES, true))
                || ($repeatable && in_array($status, self::RETRYABLE_IF_SAFE, true));

            if (!$retryable) {
                throw $exception;
            }

            $retryAfter = self::retryAfterSeconds($result['headers']['retry-after'] ?? null);
            $attempt++;
            $lastException = $exception;
        }

        throw $lastException ?? new DockException('Request failed after ' . self::MAX_RETRIES . ' retries.');
    }

    /**
     * Execute a single cURL request and return the status code, lower-cased
     * response headers and raw body.
     *
     * @param string|null           $body         JSON body for POST/PUT; null otherwise.
     * @param array<string, string> $extraHeaders
     *
     * @return array{statusCode: int, headers: array<string, string>, body: string}
     *
     * @throws DockException On cURL errors.
     */
    private function executeCurl(string $method, string $url, ?string $body, array $extraHeaders): array
    {
        $ch = curl_init();

        if ($ch === false) {
            throw new DockException('Failed to initialise cURL handle.');
        }

        $headers = array_merge([
            'Authorization' => 'Bearer ' . $this->apiKey,
            'Content-Type'  => 'application/json',
            'Accept'        => 'application/json',
            'User-Agent'    => 'dock-php/' . self::VERSION,
            'X-Dock-SDK'  => 'php/' . self::VERSION,
        ], $extraHeaders);

        $headerLines = [];
        foreach ($headers as $name => $value) {
            $headerLines[] = "{$name}: {$value}";
        }

        $responseHeaders = [];
        $options = [
            CURLOPT_URL            => $url,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT        => $this->timeout,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_HTTPHEADER     => $headerLines,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS      => 3,
            CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$responseHeaders): int {
                // A status line starts each response (redirects included): keep only the last one's headers
                if (strncmp($line, 'HTTP/', 5) === 0) {
                    $responseHeaders = [];
                } elseif (strpos($line, ':') !== false) {
                    [$name, $value] = explode(':', $line, 2);
                    $responseHeaders[strtolower(trim($name))] = trim($value);
                }
                return strlen($line);
            },
        ];

        if ($body !== null) {
            $options[CURLOPT_CUSTOMREQUEST] = $method;
            $options[CURLOPT_POSTFIELDS]    = $body;
        } elseif ($method === 'DELETE') {
            $options[CURLOPT_CUSTOMREQUEST] = 'DELETE';
        }

        curl_setopt_array($ch, $options);

        $rawResponse = curl_exec($ch);
        $curlErrno   = curl_errno($ch);
        $curlError   = curl_error($ch);
        $statusCode  = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);

        // A no-op since PHP 8.0 and deprecated in 8.5, where the handle closes when it goes out of scope
        if (PHP_VERSION_ID < 80000) {
            curl_close($ch);
        }

        if ($curlErrno !== 0) {
            throw new DockException("cURL error [{$curlErrno}]: {$curlError}");
        }

        if ($rawResponse === false) {
            throw new DockException('cURL returned no response.');
        }

        return ['statusCode' => $statusCode, 'headers' => $responseHeaders, 'body' => (string) $rawResponse];
    }

    /**
     * Seconds to wait from a Retry-After header in its delta-seconds form;
     * null when absent, an HTTP date, or longer than is sensible to block for.
     */
    private static function retryAfterSeconds(?string $header): ?int
    {
        if ($header === null || !ctype_digit($header)) {
            return null;
        }
        $seconds = (int) $header;

        return $seconds <= self::MAX_RETRY_AFTER ? $seconds : null;
    }
}
