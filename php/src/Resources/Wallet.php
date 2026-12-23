<?php

declare(strict_types=1);

namespace Dock\Resources;

use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;

/**
 * Prepaid wallet. A live delivery is charged to the wallet when the balance
 * covers it, in the same commit as its creation; otherwise it is invoiced.
 *
 * Access via {@see \Dock\DockClient::$wallet}.
 */
class Wallet extends AbstractResource
{
    /**
     * Balance plus the 10 latest transactions: GET /v1/wallet.
     *
     * @return array<string, mixed> {object: "wallet", balance, currency, recent_transactions}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function get(): array
    {
        return $this->http->request('GET', '/wallet');
    }

    /**
     * GET /v1/wallet/balance.
     *
     * @return array<string, mixed> {object: "wallet_balance", balance, currency: "NGN"}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function getBalance(): array
    {
        return $this->http->request('GET', '/wallet/balance');
    }

    /**
     * Transaction history, newest first: GET /v1/wallet/transactions.
     *
     * @param array<string, mixed> $params {
     *     @type string|null $type   topup | delivery_charge | refund | adjustment.
     *     @type int|null    $limit  1–200, default 50.
     *     @type int|null    $offset Records to skip.
     * }
     *
     * @return array<string, mixed> {object: "list", data: [{id, object: "wallet_transaction",
     *         type, amount, balance_before, balance_after, description, reference, delivery_id,
     *         status, created_at}], total, limit, offset}. Amounts are decimal strings.
     *
     * @throws \InvalidArgumentException On an unknown option.
     * @throws DockApiException        400 on an unknown type.
     * @throws DockException
     */
    public function getTransactions(array $params = []): array
    {
        $query = self::pickOptions($params, ['type', 'limit', 'offset']);

        return $this->http->request('GET', '/wallet/transactions', $query);
    }

    /**
     * Start a top-up: POST /v1/wallet/topup.
     *
     * Only "paystack" is implemented ("flutterwave" answers 501). Send the payer
     * to the returned authorization_url; the wallet is credited once Paystack
     * confirms payment.
     *
     * @param float  $amount        Amount in naira.
     * @param string $paymentMethod "paystack" (default).
     *
     * @return array<string, mixed> {object: "wallet_topup", authorization_url, access_code,
     *         reference, amount, currency, message}.
     *
     * @throws DockApiException
     * @throws DockException
     */
    public function topUp(float $amount, string $paymentMethod = 'paystack'): array
    {
        return $this->http->request('POST', '/wallet/topup', [
            'amount'         => $amount,
            'payment_method' => $paymentMethod,
        ]);
    }
}
