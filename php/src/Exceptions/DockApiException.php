<?php

declare(strict_types=1);

namespace Dock\Exceptions;

/**
 * Thrown when the Dock API returns a non-2xx HTTP response.
 *
 * The API answers every error as
 * `{"error": {"code": "...", "message": "...", "request_id": "...", ...details}}`.
 *
 *  - getStatusCode(): the HTTP status (400, 401, 402, 404, 409, 422, 429, 5xx).
 *  - getErrorCode():  the stable code to branch on (`invalid_request`, `unauthorized`,
 *                     `not_found`, `cannot_cancel`, `not_reschedulable`, `invalid_slot`,
 *                     `destination_locked`, `insufficient_funds`, `rate_limited`, …).
 *  - getMessage():    the human-readable message.
 *  - getRequestId():  the request id (error.request_id, else the X-Request-Id header);
 *                     quote it to Dock support.
 *  - getDetails():    any other fields of `error`, e.g. `available_slots` on `invalid_slot`.
 *
 * @example
 * ```php
 * try {
 *     $client->deliveries->cancel($deliveryId);
 * } catch (\Dock\Exceptions\DockApiException $e) {
 *     echo $e->getStatusCode(); // 409
 *     echo $e->getErrorCode();  // 'cannot_cancel'
 *     echo $e->getRequestId();  // 'req_…'
 * }
 * ```
 */
class DockApiException extends DockException
{
    /** The fields of `error` that have their own getter. */
    private const STANDARD_FIELDS = ['code', 'message', 'request_id'];

    private int $statusCode;

    private ?string $errorCode;

    private ?string $requestId;

    /** @var array<string, mixed> */
    private array $details;

    /** @var array<string, mixed>|null */
    private ?array $response;

    /**
     * @param array<string, mixed>      $details  Extra fields of `error`.
     * @param array<string, mixed>|null $response The parsed response body.
     */
    public function __construct(
        string $message,
        int $statusCode,
        ?string $errorCode = null,
        ?string $requestId = null,
        array $details = [],
        ?array $response = null
    ) {
        parent::__construct($message, $statusCode);
        $this->statusCode = $statusCode;
        $this->errorCode  = $errorCode;
        $this->requestId  = $requestId;
        $this->details    = $details;
        $this->response   = $response;
    }

    /**
     * Build the exception from a raw error response.
     *
     * @param string      $rawBody         The response body.
     * @param string|null $headerRequestId The X-Request-Id response header, if any.
     */
    public static function fromResponse(int $statusCode, string $rawBody, ?string $headerRequestId = null): self
    {
        $decoded = json_decode($rawBody, true);
        $body    = is_array($decoded) ? $decoded : null;
        $error   = isset($body['error']) && is_array($body['error']) ? $body['error'] : [];

        $message   = isset($error['message']) && is_string($error['message']) ? $error['message'] : null;
        $code      = isset($error['code']) && is_string($error['code']) ? $error['code'] : null;
        $requestId = isset($error['request_id']) && is_string($error['request_id'])
            ? $error['request_id']
            : $headerRequestId;

        return new self(
            $message ?? "API request failed with HTTP {$statusCode}",
            $statusCode,
            $code,
            $requestId,
            array_diff_key($error, array_flip(self::STANDARD_FIELDS)),
            $body
        );
    }

    /** The HTTP status code. */
    public function getStatusCode(): int
    {
        return $this->statusCode;
    }

    /** The machine-readable error code, or null if the body was not the API's error shape. */
    public function getErrorCode(): ?string
    {
        return $this->errorCode;
    }

    /** The request id from error.request_id or the X-Request-Id header, or null if neither was sent. */
    public function getRequestId(): ?string
    {
        return $this->requestId;
    }

    /**
     * Fields of `error` beyond code, message and request_id (e.g. `available_slots`).
     *
     * @return array<string, mixed>
     */
    public function getDetails(): array
    {
        return $this->details;
    }

    /**
     * The parsed response body, if it was JSON.
     *
     * @return array<string, mixed>|null
     */
    public function getResponse(): ?array
    {
        return $this->response;
    }
}
