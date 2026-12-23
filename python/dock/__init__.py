"""
dock
~~~~~~~~
Official Python SDK for the Dock API v1.

Dock is delivery infrastructure for businesses.  This SDK lets
businesses quote, create, track and recover deliveries, verify webhooks, and
query account data.  JSON is snake_case throughout, exactly as the API sends it.

Quick start::

    from dock import DockClient

    client = DockClient("dk_live_your_key")

    quote = client.quotes.create(
        origin={"lat": 6.4281, "lng": 3.4219},       # Adeola Odeku St, Victoria Island
        destination={"lat": 6.4350, "lng": 3.4719},  # Admiralty Way, Lekki Phase 1
        package={"type": "small"},
    )

    delivery = client.deliveries.create(
        quote_id=quote["id"],                        # required with live keys
        order_reference="ORD-12345",
        recipient={"name": "Ngozi Adeyemi", "phone": "+2348022000002"},
        origin={
            "address": "12 Adeola Odeku St, Victoria Island, Lagos",
            "lat": 6.4281, "lng": 3.4219,
            "contact_name": "Emeka Obi", "contact_phone": "+2348011000001",
        },
        destination={"address": "45 Admiralty Way, Lekki Phase 1, Lagos",
                     "lat": 6.4350, "lng": 3.4719},
        package={"type": "small"},
        idempotency_key="ORD-12345",
    )
    print(delivery["tracking_url"])

Error handling::

    from dock import DockApiError

    try:
        client.deliveries.cancel(delivery["id"])
    except DockApiError as exc:
        print(exc.status, exc.code, exc.request_id)  # 409 cannot_cancel ...
"""

from ._version import __version__
from .client import DockClient
from .exceptions import DockApiError, DockError, WebhookSignatureError
from .resources.webhooks import construct_event, verify_signature

__all__ = [
    "DockClient",
    "DockError",
    "DockApiError",
    "WebhookSignatureError",
    "construct_event",
    "verify_signature",
    "__version__",
]
