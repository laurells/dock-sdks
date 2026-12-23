"""
dock.resources
~~~~~~~~~~~~~~~~~~
Resource namespace classes exposed through :class:`dock.client.DockClient`.
"""

from .account import AccountResource, InvoicesResource, KeysResource, WalletResource
from .addresses import AddressSessionsResource, DockAddressesResource
from .deliveries import DeliveriesResource
from .metrics import MetricsResource
from .pods import PodsResource
from .quotes import QuotesResource
from .webhooks import WebhooksResource

__all__ = [
    "AccountResource",
    "AddressSessionsResource",
    "DeliveriesResource",
    "DockAddressesResource",
    "InvoicesResource",
    "KeysResource",
    "MetricsResource",
    "PodsResource",
    "QuotesResource",
    "WalletResource",
    "WebhooksResource",
]
