"""
dock.resources.webhooks
~~~~~~~~~~~~~~~~~~~~~~~~~~~
Webhook endpoint management and inbound signature verification.

Dock signs every webhook with one header::

    X-Dock-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">

keyed with the endpoint's ``whsec_…`` signing secret.  The body is the event
envelope ``{"id", "type", "api_version", "created_at", "data": {"object": ...}}``:
the Delivery for a ``delivery.*`` event, a ``delivery_link_submission`` for
``delivery_link.submitted``, an ``address_session`` for ``address_session.completed``.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any

from .._http import HttpClient, compact, segment
from ..exceptions import WebhookSignatureError

#: Default window, in seconds, for rejecting replayed webhooks.
DEFAULT_TOLERANCE_SECONDS = 300


def construct_event(
    payload: str | bytes,
    signature_header: str | None,
    secret: str,
    tolerance: int = DEFAULT_TOLERANCE_SECONDS,
) -> dict[str, Any]:
    """Verify an inbound webhook and return its decoded event envelope.

    Parameters
    ----------
    payload:
        The raw request body, exactly as received (never re-serialised JSON).
    signature_header:
        The ``X-Dock-Signature`` header value.
    secret:
        The endpoint's ``whsec_…`` signing secret.
    tolerance:
        Reject a signature whose timestamp is more than this many seconds
        from now (default 300), which stops replays.  ``0`` skips the check.

    Returns
    -------
    dict
        The envelope: ``id`` (de-duplicate on it: an event can arrive more
        than once), ``type`` (e.g. ``"delivery.completed"``),
        ``api_version``, ``created_at`` and ``data["object"]`` (the Delivery).

    Raises
    ------
    WebhookSignatureError
        The header is missing or malformed, the signature does not match,
        the timestamp is outside ``tolerance``, or the body is not an event.

    Example (Flask)::

        from dock import WebhookSignatureError, construct_event

        @app.post("/webhooks/dock")
        def dock_webhook():
            try:
                event = construct_event(
                    request.get_data(),
                    request.headers.get("X-Dock-Signature"),
                    DOCK_WEBHOOK_SECRET,
                )
            except WebhookSignatureError:
                abort(400)
            if event["type"] == "delivery.completed":
                mark_delivered(event["data"]["object"]["order_reference"])
            return "", 200
    """
    body = payload.encode("utf-8") if isinstance(payload, str) else payload
    _verify(body, signature_header, secret, tolerance)

    try:
        event = json.loads(body)
    except ValueError as exc:
        raise WebhookSignatureError("Webhook body is not valid JSON") from exc
    if not (
        isinstance(event, dict)
        and isinstance(event.get("type"), str)
        and isinstance(event.get("data"), dict)
    ):
        raise WebhookSignatureError("Webhook body is not a Dock event envelope")
    return event


def verify_signature(
    payload: str | bytes,
    signature_header: str | None,
    secret: str,
    tolerance: int = DEFAULT_TOLERANCE_SECONDS,
) -> bool:
    """``True`` when the webhook was signed by Dock within ``tolerance``.

    Same checks as :func:`construct_event`, without decoding the body.
    """
    body = payload.encode("utf-8") if isinstance(payload, str) else payload
    try:
        _verify(body, signature_header, secret, tolerance)
    except WebhookSignatureError:
        return False
    return True


def _verify(body: bytes, signature_header: str | None, secret: str, tolerance: int) -> None:
    if not signature_header:
        raise WebhookSignatureError("Missing X-Dock-Signature header")

    parts: dict[str, str] = {}
    for item in signature_header.split(","):
        key, sep, value = item.strip().partition("=")
        if sep:
            parts[key] = value
    try:
        timestamp = int(parts["t"])
        signature = parts["v1"]
    except (KeyError, ValueError) as exc:
        raise WebhookSignatureError("Malformed X-Dock-Signature header") from exc

    if tolerance > 0 and abs(time.time() - timestamp) > tolerance:
        raise WebhookSignatureError("Webhook timestamp is outside the tolerance window")

    expected = hmac.new(
        secret.encode("utf-8"), f"{timestamp}.".encode("utf-8") + body, hashlib.sha256,
    ).hexdigest()
    # Compare bytes, so a non-ASCII header cannot raise TypeError
    if not hmac.compare_digest(expected.encode("ascii"), signature.encode("utf-8")):
        raise WebhookSignatureError("Webhook signature does not match")


class WebhooksResource:
    """Webhook management methods available under ``client.webhooks``.

    Events: ``delivery.created``, ``delivery.ready_for_pickup``, ``delivery.accepted``, ``delivery.assigned``,
    ``delivery.picked_up``, ``delivery.en_route``, ``delivery.arriving``,
    ``delivery.attempted``, ``delivery.redirected``, ``delivery.at_pod``,
    ``delivery.ready_for_handoff``, ``delivery.rescheduled``,
    ``delivery.completed``, ``delivery.return_started``, ``delivery.returned``,
    ``delivery.cancelled``, ``delivery.failed``, ``delivery.exception``, and
    hub to hub's ``delivery.at_hub``, ``delivery.linehaul_departed`` and
    ``delivery.linehaul_arrived``, whose ``data.object`` is the Delivery; ``delivery_link.submitted`` (a
    ``delivery_link_submission``) and ``address_session.completed`` (an
    ``address_session``) — or ``"*"`` for all.  :meth:`list_events` returns the
    live catalogue.
    """

    #: See :func:`construct_event`.
    construct_event = staticmethod(construct_event)
    #: See :func:`verify_signature`.
    verify_signature = staticmethod(verify_signature)

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def create(
        self,
        url: str,
        events: list[str],
        *,
        description: str | None = None,
    ) -> dict[str, Any]:
        """Register an endpoint: ``POST /v1/account/webhooks``.

        Returns the endpoint (``id``, ``object``, ``url``, ``events``,
        ``description``, ``is_active``, ...) with ``signing_secret``
        (``whsec_…``).  The secret is shown only here: store it for
        :func:`construct_event`.
        """
        return self._http.post(
            "/account/webhooks", json=compact(url=url, events=events, description=description),
        )

    def list(self) -> dict[str, Any]:
        """All endpoints, newest first: ``GET /v1/account/webhooks``.

        Returns ``{"object": "list", "data": [...], "total", "limit", "offset"}``.
        """
        return self._http.get("/account/webhooks")

    def update(
        self,
        webhook_id: str,
        *,
        url: str | None = None,
        events: list[str] | None = None,
        description: str | None = None,
        is_active: bool | None = None,
    ) -> dict[str, Any]:
        """Change an endpoint: ``PUT /v1/account/webhooks/{id}``.

        Only the fields you pass change.  Returns the endpoint.
        """
        return self._http.put(
            f"/account/webhooks/{segment(webhook_id)}",
            json=compact(url=url, events=events, description=description, is_active=is_active),
        )

    def delete(self, webhook_id: str) -> dict[str, Any]:
        """Delete an endpoint: ``DELETE /v1/account/webhooks/{id}``.

        Returns ``{"id", "object": "webhook_endpoint", "deleted": True}``.
        """
        return self._http.delete(f"/account/webhooks/{segment(webhook_id)}")

    def test(self, webhook_id: str) -> dict[str, Any]:
        """Queue a signed sample ``delivery.completed`` event: ``POST /v1/account/webhooks/{id}/test``.

        Check :meth:`get_deliveries` a few seconds later for the outcome.
        """
        return self._http.post(f"/account/webhooks/{segment(webhook_id)}/test")

    def get_deliveries(
        self,
        webhook_id: str,
        *,
        limit: int = 50,
        offset: int = 0,
        status: str | None = None,
    ) -> dict[str, Any]:
        """Delivery log: ``GET /v1/account/webhooks/{id}/deliveries``.

        ``status`` is ``"pending"``, ``"success"``, ``"failed"`` or
        ``"retrying"``; ``limit`` is 1–200.  Returns ``{"object": "list",
        "data": [...], "total", "limit", "offset"}``.
        """
        return self._http.get(
            f"/account/webhooks/{segment(webhook_id)}/deliveries",
            params={"limit": limit, "offset": offset, "status": status},
        )

    def list_events(self) -> dict[str, Any]:
        """Event catalogue: ``GET /v1/webhook-events``.

        Returns ``{"object": "list", "data": [...], "api_version"}``.
        """
        return self._http.get("/webhook-events")
