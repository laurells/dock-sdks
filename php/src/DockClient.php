<?php

declare(strict_types=1);

namespace Dock;

use Dock\Resources\Account;
use Dock\Resources\AddressRequests;
use Dock\Resources\AddressSessions;
use Dock\Resources\Deliveries;
use Dock\Resources\DockAddresses;
use Dock\Resources\Invoices;
use Dock\Resources\Metrics;
use Dock\Resources\Pods;
use Dock\Resources\Quotes;
use Dock\Resources\Wallet;
use Dock\Resources\Webhooks;

/**
 * Official PHP client for the Dock API v1.
 *
 * Requests and responses are the API's snake_case JSON as PHP arrays. All
 * resource methods throw {@see \Dock\Exceptions\DockApiException} on
 * non-2xx responses and {@see \Dock\Exceptions\DockException} on network errors.
 *
 * @example
 * ```php
 * require_once __DIR__ . '/vendor/autoload.php';
 *
 * use Dock\DockClient;
 *
 * $client = new DockClient(getenv('DOCK_API_KEY'));
 *
 * $quote = $client->quotes->create([
 *     'origin'      => ['lat' => 6.4281, 'lng' => 3.4219],
 *     'destination' => ['lat' => 6.4350, 'lng' => 3.4719],
 *     'package'     => ['type' => 'small'],
 * ]);
 *
 * $delivery = $client->deliveries->create([
 *     'quote_id'    => $quote['id'],
 *     'recipient'   => ['name' => 'Ngozi Adeyemi', 'phone' => '+2348022000002'],
 *     'origin'      => [
 *         'address'       => '12 Adeola Odeku St, Victoria Island, Lagos',
 *         'lat'           => 6.4281,
 *         'lng'           => 3.4219,
 *         'contact_name'  => 'Emeka Obi',
 *         'contact_phone' => '+2348011000001',
 *     ],
 *     'destination' => ['address' => '45 Admiralty Way, Lekki Phase 1, Lagos', 'lat' => 6.4350, 'lng' => 3.4719],
 *     'package'     => ['type' => 'small'],
 * ]);
 * echo $delivery['tracking_url'];
 * ```
 */
class DockClient
{
    /** API base URL. Live and sandbox share it: the API key decides the environment. */
    private const BASE_URL = 'https://api.bayanddock.com/v1';

    /** dp_sandbox_ keys were issued before the Dock rename and still work. */
    private const SANDBOX_KEY_PATTERN = '/^d[kp]_sandbox_/';

    private string $baseUrl;

    private bool $sandbox;

    /** Quotes: price a route before creating a delivery. */
    public Quotes $quotes;

    /** Deliveries: create, track, cancel, reschedule, redirect; proof, events, labels. */
    public Deliveries $deliveries;

    /** Pods for a missed delivery's fallback drop point. */
    public Pods $pods;

    /** Address sessions: a customer's address step on Dock's page, for your own checkout. */
    public AddressSessions $addressSessions;

    /** Address requests: ask a customer for their address by phone number. */
    public AddressRequests $addressRequests;

    /** Dock addresses: customers' saved places they've sent you. */
    public DockAddresses $dockAddresses;

    /** Completion metrics for your deliveries. */
    public Metrics $metrics;

    /** Webhook endpoint management and inbound verification. */
    public Webhooks $webhooks;

    /** Account profile, usage, API keys and pricing. */
    public Account $account;

    /** Monthly billing invoices. */
    public Invoices $invoices;

    /** Wallet balance, transactions and top-up. */
    public Wallet $wallet;

    /**
     * @param string               $apiKey  Your Dock API key: `dk_live_…` or `dk_sandbox_…`.
     * @param array<string, mixed> $options {
     *     @type string|null $baseUrl Override the API base URL.
     *     @type bool        $sandbox Require a `dk_sandbox_…` key. The key alone decides the environment;
     *                                this only stops a live key being used by mistake. Defaults to false.
     *     @type int         $timeout Per-request timeout in seconds. Defaults to 30.
     * }
     *
     * @throws \InvalidArgumentException If $apiKey is empty, or `sandbox` is true and it is not a sandbox key.
     */
    public function __construct(string $apiKey, array $options = [])
    {
        if (trim($apiKey) === '') {
            throw new \InvalidArgumentException('Dock API key must not be empty.');
        }

        $this->sandbox = (bool) ($options['sandbox'] ?? false);
        if ($this->sandbox && preg_match(self::SANDBOX_KEY_PATTERN, $apiKey) !== 1) {
            throw new \InvalidArgumentException("'sandbox' => true needs an API key starting with 'dk_sandbox_'.");
        }
        $this->baseUrl = (string) ($options['baseUrl'] ?? self::BASE_URL);

        $timeout = isset($options['timeout']) ? (int) $options['timeout'] : 30;
        $http    = new HttpClient($this->baseUrl, $apiKey, $timeout);

        $this->quotes     = new Quotes($http);
        $this->deliveries = new Deliveries($http);
        $this->pods       = new Pods($http);
        $this->addressSessions = new AddressSessions($http);
        $this->addressRequests = new AddressRequests($http);
        $this->dockAddresses   = new DockAddresses($http);
        $this->metrics    = new Metrics($http);
        $this->webhooks   = new Webhooks($http);
        $this->account    = new Account($http);
        $this->invoices   = new Invoices($http);
        $this->wallet     = new Wallet($http);
    }

    /** The base URL this client sends requests to. */
    public function getBaseUrl(): string
    {
        return $this->baseUrl;
    }

    /** True if this client was created with `sandbox`, so its key is a sandbox key. */
    public function isSandbox(): bool
    {
        return $this->sandbox;
    }

    /**
     * Verify an inbound webhook and return its envelope. Proxy for {@see Webhooks::constructEvent()}.
     *
     * @param string      $payload         The raw request body.
     * @param string|null $signatureHeader The X-Dock-Signature header (`t=…,v1=…`).
     * @param string      $secret          The endpoint's whsec_… signing secret.
     * @param int         $tolerance       Max signature age in seconds (default 300).
     *
     * @return array<string, mixed> {id, type, api_version, created_at, data: {object}}: the Delivery
     *         for a delivery.* event, a delivery_link_submission or an address_session otherwise.
     *
     * @throws \Dock\Exceptions\WebhookSignatureException If the webhook cannot be trusted.
     */
    public static function constructWebhookEvent(
        string $payload,
        ?string $signatureHeader,
        string $secret,
        int $tolerance = Webhooks::DEFAULT_TOLERANCE
    ): array {
        return Webhooks::constructEvent($payload, $signatureHeader, $secret, $tolerance);
    }

    /**
     * Check an inbound webhook's signature. Proxy for {@see Webhooks::verifySignature()}.
     *
     * @param string      $payload         The raw request body.
     * @param string|null $signatureHeader The X-Dock-Signature header (`t=…,v1=…`).
     * @param string      $secret          The endpoint's whsec_… signing secret.
     * @param int         $tolerance       Max signature age in seconds (default 300).
     */
    public static function verifyWebhookSignature(
        string $payload,
        ?string $signatureHeader,
        string $secret,
        int $tolerance = Webhooks::DEFAULT_TOLERANCE
    ): bool {
        return Webhooks::verifySignature($payload, $signatureHeader, $secret, $tolerance);
    }
}
