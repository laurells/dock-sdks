"""
dock.resources.account
~~~~~~~~~~~~~~~~~~~~~~~~~~
Account info, usage, pricing, API keys, invoices and wallet.
"""

from __future__ import annotations

from typing import Any

from .._http import HttpClient, compact, segment


class AccountResource:
    """Business account methods available under ``client.account``."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def get(self) -> dict[str, Any]:
        """The business behind the API key: ``GET /v1/account``.

        Besides its profile: ``registration`` (its CAC registration, once it has
        activated; ``None`` before), ``capabilities`` (``live_deliveries`` and
        ``payouts``, each with a ``status`` and what's still needed), and
        ``requirements`` (what Dock asked of it, by when). Only businesses
        registered with CAC go live.
        """
        return self._http.get("/account")

    def get_usage(self) -> dict[str, Any]:
        """Delivery counts: ``GET /v1/account/usage``.

        Returns ``object`` (``"usage"``), ``this_month``, ``monthly_limit``
        and the rest of the usage record.
        """
        return self._http.get("/account/usage")

    def get_pricing(self) -> dict[str, Any]:
        """Plans, express terms and package sizes: ``GET /v1/pricing``.

        Returns ``object`` (``"pricing"``), ``currency``, ``timezone``,
        ``note``, ``package_types``, ``express``, ``surge`` and ``tiers``, and
        ``your_tier`` with a key. There are no published rates: a delivery's
        price comes from ``quotes.create``.
        """
        return self._http.get("/pricing")

    def get_service_areas(self) -> dict[str, Any]:
        """Where Dock delivers: ``GET /v1/service_areas``.

        Returns ``object`` (``"list"``) and ``data``: each state Dock delivers
        in, all of it, with ``kind`` (``"state"``), ``name`` (the state's name)
        and ``label`` (what messages call it: ``"Abuja"`` for the Federal
        Capital Territory). ``center`` and ``radius_km`` are deprecated: a
        circle around the state's bounding box, which does not say where Dock
        delivers. A trip inside one state is served at any distance; between
        two states, up to 150 km by road. Anything else is refused with
        ``400 outside_service_area``.
        """
        return self._http.get("/service_areas")


class KeysResource:
    """API key management available under ``client.keys``.

    Needs a key with the ``webhooks:manage`` scope.  A key object has ``id``,
    ``object`` (``"api_key"``), ``name``, ``key_prefix``, ``environment``,
    ``scopes``, ``status``, ``last_used_at``, ``expires_at``, ``created_at``.
    """

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def list(self) -> dict[str, Any]:
        """All keys of the business, newest first: ``GET /v1/account/keys``.

        Returns ``{"object": "list", "data": [...], "total", "limit", "offset"}``.
        """
        return self._http.get("/account/keys")

    def create(
        self,
        *,
        name: str,
        environment: str | None = None,
        scopes: list[str] | None = None,
        expires_at: str | None = None,
    ) -> dict[str, Any]:
        """Create a key: ``POST /v1/account/keys``.

        Parameters
        ----------
        name:
            A label for the key.
        environment:
            ``"live"`` or ``"sandbox"``: must be the calling key's environment,
            which is also the default.
        scopes:
            A non-empty list of ``"deliveries:read"``, ``"deliveries:write"``,
            ``"webhooks:manage"``, ``"account:read"``, each held by the calling
            key; when omitted, the API's default scopes that the calling key
            holds.
        expires_at:
            A future ISO-8601 date-time; omit for a key that does not expire.

        Returns
        -------
        dict
            The key object plus ``raw_key`` (``dk_live_…`` / ``dk_sandbox_…``)
            and ``warning``.  ``raw_key`` is shown only here: store it.
        """
        return self._http.post(
            "/account/keys",
            json=compact(name=name, environment=environment, scopes=scopes, expires_at=expires_at),
        )

    def revoke(self, key_id: str) -> dict[str, Any]:
        """Revoke a key: ``DELETE /v1/account/keys/{id}``.

        Returns ``{"id", "object": "api_key", "revoked": True}``.
        """
        return self._http.delete(f"/account/keys/{segment(key_id)}")


class InvoicesResource:
    """Invoice methods available under ``client.invoices``."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def list(self) -> dict[str, Any]:
        """All invoices, newest period first: ``GET /v1/account/invoices``.

        Returns ``{"object": "list", "data": [...], "total", "limit", "offset"}``.
        """
        return self._http.get("/account/invoices")

    def get(self, invoice_id: str) -> dict[str, Any]:
        """One invoice with its items: ``GET /v1/account/invoices/{id}``."""
        return self._http.get(f"/account/invoices/{segment(invoice_id)}")

    def get_pdf(self, invoice_id: str) -> bytes:
        """The invoice PDF: ``GET /v1/account/invoices/{id}/pdf``."""
        return self._http.get(f"/account/invoices/{segment(invoice_id)}/pdf", raw=True)


class WalletResource:
    """Prepaid wallet methods available under ``client.wallet``.

    A live delivery is charged to the wallet when the balance covers it, in
    the same commit as its creation; otherwise it is invoiced.
    """

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def get(self) -> dict[str, Any]:
        """Balance plus the latest transactions: ``GET /v1/wallet``."""
        return self._http.get("/wallet")

    def get_balance(self) -> dict[str, Any]:
        """``{"object": "wallet_balance", "balance", "currency"}``: ``GET /v1/wallet/balance``."""
        return self._http.get("/wallet/balance")

    def get_transactions(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
        type: str | None = None,
    ) -> dict[str, Any]:
        """Transaction history: ``GET /v1/wallet/transactions``.

        ``type`` is ``"topup"``, ``"delivery_charge"``, ``"refund"`` or
        ``"adjustment"``; ``limit`` is 1–200.  Returns ``{"object": "list",
        "data": [...], "total", "limit", "offset"}``.
        """
        return self._http.get(
            "/wallet/transactions",
            params={"limit": limit, "offset": offset, "type": type},
        )

    def top_up(self, amount: float, payment_method: str = "paystack") -> dict[str, Any]:
        """Start a top-up of ``amount`` naira: ``POST /v1/wallet/topup``.

        Only ``"paystack"`` is implemented; ``"flutterwave"`` returns ``501``.
        Send the payer to the returned ``authorization_url``; the wallet is
        credited when Paystack confirms payment.
        """
        return self._http.post(
            "/wallet/topup",
            json={"amount": amount, "payment_method": payment_method},
        )
