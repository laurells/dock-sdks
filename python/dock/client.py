"""
dock.client
~~~~~~~~~~~~~~~
Main entry point for the Dock Python SDK.

Usage::

    from dock import DockClient

    client = DockClient("dk_live_your_key")
    quote = client.quotes.create(
        origin={"lat": 6.4281, "lng": 3.4219},
        destination={"lat": 6.4350, "lng": 3.4719},
        package={"type": "small"},
    )
    delivery = client.deliveries.create(quote_id=quote["id"], ...)
    print(delivery["tracking_url"])
"""

from __future__ import annotations

import requests

from ._http import HttpClient
from ._version import __version__
from .resources.account import AccountResource, InvoicesResource, KeysResource, WalletResource
from .resources.addresses import AddressRequestsResource, AddressSessionsResource, DockAddressesResource
from .resources.deliveries import DeliveriesResource
from .resources.metrics import MetricsResource
from .resources.pods import PodsResource
from .resources.quotes import QuotesResource
from .resources.webhooks import WebhooksResource

# Live and sandbox share one host: the API key decides the environment.
_BASE_URL = "https://api.bayanddock.com/v1"

_USER_AGENT = f"dock-python/{__version__}"


class DockClient:
    """Official Python client for the Dock public API v1.

    All API operations are grouped into resource namespaces:

    - :attr:`quotes` — :class:`~dock.resources.quotes.QuotesResource`
    - :attr:`deliveries` — :class:`~dock.resources.deliveries.DeliveriesResource`
    - :attr:`pods` — :class:`~dock.resources.pods.PodsResource`
    - :attr:`metrics` — :class:`~dock.resources.metrics.MetricsResource`
    - :attr:`webhooks` — :class:`~dock.resources.webhooks.WebhooksResource`
    - :attr:`account` — :class:`~dock.resources.account.AccountResource`
    - :attr:`keys` — :class:`~dock.resources.account.KeysResource`
    - :attr:`invoices` — :class:`~dock.resources.account.InvoicesResource`
    - :attr:`wallet` — :class:`~dock.resources.account.WalletResource`

    Every method returns the API's JSON body as a ``dict`` (snake_case keys,
    exactly as documented), or ``bytes`` for PDFs.

    Parameters
    ----------
    api_key:
        Your Dock API key.  Live keys start with ``dk_live_``; sandbox keys
        start with ``dk_sandbox_``.  Keep this secret — never embed it in
        client-side code or commit it to source control.  Use environment
        variables::

            import os
            client = DockClient(os.environ["DOCK_API_KEY"])

    base_url:
        Override the API base URL.  Useful for on-premise deployments or
        integration test servers.  Defaults to ``https://api.bayanddock.com/v1``.
    sandbox:
        When ``True``, require an API key starting with ``dk_sandbox_``.  The
        key alone decides the environment, so this only stops a live key being
        used by mistake.  Sandbox deliveries are never dispatched to real
        riders.
    timeout:
        Per-request timeout in seconds.  Defaults to ``30``.

    Raises
    ------
    ValueError
        If ``sandbox=True`` but ``api_key`` does not start with
        ``"dk_sandbox_"``.

    Examples
    --------
    Sandbox mode::

        client = DockClient("dk_sandbox_test_key", sandbox=True)

    Custom base URL (e.g. local dev server)::

        client = DockClient("dk_live_key", base_url="http://localhost:4000/v1")
    """

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str | None = None,
        sandbox: bool = False,
        timeout: int = 30,
    ) -> None:
        # dp_sandbox_ keys were issued before the Dock rename and still work
        if sandbox and not api_key.startswith(("dk_sandbox_", "dp_sandbox_")):
            raise ValueError(
                "sandbox=True requires an API key starting with 'dk_sandbox_'. "
                "Live keys (dk_live_...) cannot be used in sandbox mode."
            )

        session = requests.Session()
        session.headers.update(
            {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "User-Agent": _USER_AGENT,
                "X-Dock-SDK": f"python/{__version__}",
            }
        )

        self._http = HttpClient(session, base_url if base_url is not None else _BASE_URL, timeout=timeout)

        # Resource namespaces
        self.quotes = QuotesResource(self._http)
        self.deliveries = DeliveriesResource(self._http)
        self.pods = PodsResource(self._http)
        self.address_sessions = AddressSessionsResource(self._http)
        self.address_requests = AddressRequestsResource(self._http)
        self.dock_addresses = DockAddressesResource(self._http)
        self.metrics = MetricsResource(self._http)
        self.webhooks = WebhooksResource(self._http)
        self.account = AccountResource(self._http)
        self.keys = KeysResource(self._http)
        self.invoices = InvoicesResource(self._http)
        self.wallet = WalletResource(self._http)

    def __repr__(self) -> str:
        base = self._http._base_url
        return f"DockClient(base_url={base!r})"
