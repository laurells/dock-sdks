"""
dock.exceptions
~~~~~~~~~~~~~~~~~~~
Exception hierarchy for the Dock Python SDK.

All exceptions raised by this SDK are subclasses of :class:`DockError`.
Network-level errors from ``requests`` are caught and re-raised as
:class:`DockApiError` with ``status=0``.
"""

from __future__ import annotations

from typing import Any


class DockError(Exception):
    """Base class for all Dock SDK exceptions.

    Catch this to handle any error raised by the SDK in a single ``except``
    block.

    Example::

        from dock import DockClient, DockError

        client = DockClient("dk_live_...")
        try:
            delivery = client.deliveries.retrieve("bad-id")
        except DockError as exc:
            print(f"Dock error: {exc}")
    """


class DockApiError(DockError):
    """Raised when the Dock API returns a non-2xx response, or when a
    network-level error prevents the request from completing.

    The API answers every error as
    ``{"error": {"code": ..., "message": ..., "request_id": ..., ...details}}``.

    Attributes
    ----------
    status : int
        HTTP status code.  ``0`` if the request never reached the server
        (DNS failure, connection error, timeout).
    code : str or None
        Stable, machine-readable code to branch on, e.g. ``"invalid_request"``,
        ``"not_found"``, ``"cannot_cancel"``, ``"not_reschedulable"``,
        ``"invalid_slot"``, ``"destination_locked"``, ``"insufficient_funds"``,
        ``"rate_limited"``.  ``None`` only when the request never reached the API.
    message : str
        Human-readable explanation (also ``str(exc)``).
    request_id : str or None
        The request's id, from ``error.request_id`` or the ``X-Request-Id``
        response header.  Quote it to Dock support.
    details : dict
        Any other fields of ``error``, e.g. ``available_slots`` on a ``422
        invalid_slot``.  Empty when there are none.
    response : dict or None
        The full parsed response body, if there was one.

    Example::

        from dock import DockApiError

        try:
            client.deliveries.cancel(delivery_id)
        except DockApiError as exc:
            print(exc.status, exc.code, exc.request_id)  # 409 cannot_cancel req_...
    """

    def __init__(
        self,
        message: str,
        status: int,
        *,
        code: str | None = None,
        request_id: str | None = None,
        details: dict[str, Any] | None = None,
        response: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code
        self.request_id = request_id
        self.details: dict[str, Any] = details or {}
        self.response = response

    @property
    def status_code(self) -> int:
        """Alias of :attr:`status`."""
        return self.status

    def __repr__(self) -> str:
        return (
            f"DockApiError(status={self.status!r}, code={self.code!r}, "
            f"request_id={self.request_id!r}, message={self.message!r})"
        )


class WebhookSignatureError(DockError):
    """Raised by :func:`dock.construct_event` when an inbound webhook's
    ``X-Dock-Signature`` is missing, malformed, wrong or outside the
    timestamp tolerance, or when the verified body is not a Dock event.

    Answer the request with ``400`` (or ``401``) and do not process it.
    """
