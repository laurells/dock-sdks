"""
dock.resources.addresses
~~~~~~~~~~~~~~~~~~~~~~~~~~~~
Address sessions, address requests and Dock addresses: a customer's address,
given on Dock's page and saved under their phone number.

An address session is a store's address step: start one, send the customer to
its ``url`` (a redirect, or a pop-up from your checkout), read it once they've
given their address, and book with ``destination={"address_session": id}``.
Dock never sees the cart or the payment.
"""

from __future__ import annotations

from typing import Any

from .._http import HttpClient, compact, idempotency_header, segment


class AddressSessionsResource:
    """Address sessions available under ``client.address_sessions``."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def create(
        self,
        *,
        order_reference: str | None = None,
        return_url: str | None = None,
        phone: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Start a customer's address step: ``POST /v1/address_sessions``.

        Parameters
        ----------
        order_reference:
            Your order id, echoed back on the session.
        return_url:
            Where the customer goes back to, with ``?address_session=<id>``.
            ``https`` (``http://localhost`` works with a sandbox key).
        phone:
            The customer's number, if you have it: filled in for them.
        idempotency_key:
            Sent as ``Idempotency-Key``.

        Returns
        -------
        dict
            The session (``object: "address_session"``, ``status: "open"``),
            open for an hour.  Send the customer to its ``url``.

        Example::

            session = client.address_sessions.create(
                order_reference="ORD-1042",
                return_url="https://yourstore.ng/checkout/address",
            )
            # redirect the customer to session["url"]; when they come back:
            session = client.address_sessions.retrieve(session["id"])
            delivery = client.deliveries.create(
                origin={...}, package={"type": "small"},
                destination={"address_session": session["id"]},
            )
        """
        return self._http.post(
            "/address_sessions",
            json=compact(order_reference=order_reference, return_url=return_url, phone=phone),
            extra_headers=idempotency_header(idempotency_key),
        )

    def retrieve(self, session_id: str) -> dict[str, Any]:
        """Read a session: ``GET /v1/address_sessions/{id}``.

        Once ``status`` is ``"completed"`` it carries ``recipient``,
        ``destination`` and ``dock_address`` (the customer's Dock address code, or
        ``None`` for a place for this order only).  Bookable for 30 days.
        """
        return self._http.get(f"/address_sessions/{segment(session_id)}")


class AddressRequestsResource:
    """Address requests available under ``client.address_requests``."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def create(self, *, phone: str, idempotency_key: str | None = None) -> dict[str, Any]:
        """Ask a customer for their address by phone number: ``POST /v1/address_requests``.

        Dock texts the customer your Delivery Link in your business's name; their
        address arrives as ``delivery_link.submitted`` when they send it.  The
        answer is the same whether or not anything is saved under the number.

        Parameters
        ----------
        phone:
            A Nigerian mobile number in any common form (``08022000002``,
            ``+2348022000002``).
        idempotency_key:
            Sent as ``Idempotency-Key``: a retry returns the first answer and
            texts nothing.

        Returns
        -------
        dict
            ``object: "address_request"``, with ``status`` ``"texted"`` (201),
            ``"already_asked"`` (asked in the last 24 hours, not texted again)
            or ``"sandbox"`` (sandbox keys never text), ``phone`` as ``+234…``,
            ``livemode`` and ``link_url``, your Delivery Link.

        Raises
        ------
        DockApiError
            ``429 limit_reached`` (``details["limit"]`` is ``"business"`` or
            ``"number"``) and ``403 account_pending_verification`` carry
            ``details["link_url"]``, so you can send the link yourself; these
            are not retried.  ``409 no_delivery_link`` when the key's mode has
            no Delivery Link yet.

        Example::

            req = client.address_requests.create(phone="08022000002")
            if req["status"] == "sandbox":
                print("Send this yourself:", req["link_url"])
        """
        return self._http.post(
            "/address_requests",
            json={"phone": phone},
            extra_headers=idempotency_header(idempotency_key),
        )


class DockAddressesResource:
    """Dock addresses available under ``client.dock_addresses``."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def retrieve(self, code: str) -> dict[str, Any]:
        """A customer's saved place they sent you: ``GET /v1/dock_addresses/{code}``.

        ``404`` unless the customer sent it to you through your Delivery Link or
        an address session (and hasn't forgotten it).  Carries the ``pin``, the
        ``drop_point`` riders actually hand over at (``None`` until one has)
        and the ``record`` of deliveries to it.
        """
        return self._http.get(f"/dock_addresses/{segment(code)}")
