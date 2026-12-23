"""
dock.resources.deliveries
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
Deliveries: create, list, read, cancel, recover (reschedule, change
destination), proof and waybill, plus pickup slots and address validation.

Bodies are sent exactly as the API defines them (snake_case JSON).  The API
refuses unknown fields with ``400``, so a misspelt key fails loudly instead of
being ignored.
"""

from __future__ import annotations

from typing import Any, Iterable, Mapping

from .._http import HttpClient, compact, idempotency_header, segment


class DeliveriesResource:
    """All delivery operations available under ``client.deliveries``.

    Instantiated automatically by :class:`dock.client.DockClient`.
    """

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    # ------------------------------------------------------------------
    # Creating
    # ------------------------------------------------------------------

    def create(
        self,
        *,
        origin: Mapping[str, Any],
        destination: Mapping[str, Any],
        package: Mapping[str, Any],
        recipient: Mapping[str, Any] | None = None,
        quote_id: str | None = None,
        order_reference: str | None = None,
        scheduled_pickup_at: str | None = None,
        ready_for_pickup: bool | None = None,
        completion_policy: Mapping[str, Any] | None = None,
        fallback_pod_id: str | None = None,
        express: bool | None = None,
        carrier: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Create one delivery: ``POST /v1/deliveries``.

        Parameters
        ----------
        recipient:
            ``name`` and ``phone`` (Nigerian mobile, ``+234…`` or ``0…``).
            Required, except with a saved destination, where it defaults to
            the customer.
        origin:
            ``address``, ``lat``, ``lng``, ``contact_name``, ``contact_phone``
            (all required) and optional ``instructions``.
        destination:
            ``address``, ``lat``, ``lng`` (required) and optional
            ``instructions``; or a saved destination, ``{"address_session":
            id}`` (a completed address session) or ``{"dock_address": code}``,
            with optional ``instructions``.  A Dock address sends the rider to
            where earlier riders actually handed over.
        package:
            ``type`` (``"small"`` | ``"medium"`` | ``"large"`` |
            ``"extra_large"``, required), ``description``, ``weight_kg``.
        quote_id:
            From :meth:`dock.resources.quotes.QuotesResource.create`.
            Required with live keys.  Must match the route and package type.
        order_reference:
            Your own order reference; filterable in :meth:`list`.
        scheduled_pickup_at:
            ISO-8601; omit for on-demand.  See :meth:`pickup_slots`.
        ready_for_pickup:
            ``False`` books and pays for it, but holds it (``awaiting_ready``)
            with no rider sought until :meth:`mark_ready`; cancelled and
            refunded if not marked ready within 7 days.  Default ``True``.
        completion_policy:
            ``max_attempts`` (1–5, default 2), ``allow_pod`` (default False),
            ``allow_authorized_recipient`` (default False), ``allow_reschedule``
            (default True), ``return_after`` (``"<n>h"`` or ``"<n>d"``, 1h–14d,
            default ``"72h"``).
        fallback_pod_id:
            A Pod ``id`` from :meth:`dock.resources.pods.PodsResource.nearby`.
            Needs ``completion_policy={"allow_pod": True}``.
        express:
            Priority dispatch.  Must match the quote.
        carrier:
            ``"dock"`` (default) or ``"own_riders"``.  Must match the quote.
        idempotency_key:
            Sent as ``Idempotency-Key``.  A success is replayed for 24 h; an
            error frees the key for a corrected retry; the same key with a
            different body is refused with ``422``.

        Returns
        -------
        dict
            The Delivery (``object: "delivery"``), with ``id``, ``status``,
            ``pickup_code``, ``tracking_url``, ``pricing`` and the rest.

        Example::

            delivery = client.deliveries.create(
                quote_id=quote["id"],
                order_reference="ORD-12345",
                recipient={"name": "Ngozi Adeyemi", "phone": "+2348022000002"},
                origin={
                    "address": "12 Adeola Odeku St, Victoria Island, Lagos",
                    "lat": 6.4281, "lng": 3.4219,
                    "contact_name": "Emeka Obi", "contact_phone": "+2348011000001",
                },
                destination={"address": "45 Admiralty Way, Lekki", "lat": 6.435, "lng": 3.4719},
                package={"type": "small", "description": "Skincare set"},
                idempotency_key="ORD-12345",
            )
            print(delivery["tracking_url"], delivery["pickup_code"])
        """
        body = delivery_body(
            recipient=recipient,
            origin=origin,
            destination=destination,
            package=package,
            quote_id=quote_id,
            order_reference=order_reference,
            scheduled_pickup_at=scheduled_pickup_at,
            ready_for_pickup=ready_for_pickup,
            completion_policy=completion_policy,
            fallback_pod_id=fallback_pod_id,
            express=express,
            carrier=carrier,
        )
        return self._http.post(
            "/deliveries", json=body, extra_headers=idempotency_header(idempotency_key),
        )

    def create_bulk(
        self,
        deliveries: Iterable[Mapping[str, Any]],
        *,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Create up to 100 deliveries: ``POST /v1/deliveries/bulk``.

        Each item is a ``POST /v1/deliveries`` body: the keyword arguments of
        :meth:`create` other than ``idempotency_key``.  Items are validated,
        priced and charged one at a time; a failure does not block the rest.

        Returns
        -------
        dict
            ``{"object": "bulk_result", "results": [...], "summary": {"total",
            "succeeded", "failed"}}``.  Each result is ``{"index", "success":
            True, "data": <Delivery>}`` or ``{"index", "success": False,
            "order_reference", "error": {"code", "message"}}``.
        """
        return self._http.post(
            "/deliveries/bulk",
            json={"deliveries": [dict(d) for d in deliveries]},
            extra_headers=idempotency_header(idempotency_key),
        )

    # ------------------------------------------------------------------
    # Reading
    # ------------------------------------------------------------------

    def list(
        self,
        *,
        status: str | None = None,
        reference: str | None = None,
        order_reference: str | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> dict[str, Any]:
        """List deliveries newest first: ``GET /v1/deliveries``.

        Only deliveries in the API key's environment (live or sandbox) are
        returned.  ``status`` is a delivery status such as ``"en_route"``;
        ``reference`` is Dock's reference (``"DL-7K4P-QX2M"``: any case,
        dashes optional, with its ``DL``); ``order_reference`` is yours, an
        exact match; ``limit`` is 1–100.

        Returns
        -------
        dict
            ``{"object": "list", "data": [<Delivery>...], "total", "limit", "offset"}``.
        """
        return self._http.get(
            "/deliveries",
            params={
                "status": status,
                "reference": reference,
                "order_reference": order_reference,
                "limit": limit,
                "offset": offset,
            },
        )

    def retrieve(self, delivery_id: str) -> dict[str, Any]:
        """One delivery: ``GET /v1/deliveries/{id}``.  ``404`` if not yours."""
        return self._http.get(f"/deliveries/{segment(delivery_id)}")

    def advance_test(self, delivery_id: str, action: str = "next", reason: str | None = None) -> dict[str, Any]:
        """Move a sandbox delivery as a rider would: ``POST /v1/test/deliveries/{id}/advance``.

        Sandbox keys only. ``action`` is ``"next"`` (default), ``"complete"``,
        ``"fail_attempt"`` (with ``reason``: ``"not_home"``, ``"wrong_address"``
        or ``"refused"``) or ``"return"``. Fires the webhooks production sends
        and returns the Delivery.
        """
        body: dict[str, Any] = {"action": action}
        if reason is not None:
            body["reason"] = reason
        return self._http.post(f"/test/deliveries/{segment(delivery_id)}/advance", json=body)

    def events(self, delivery_id: str) -> dict[str, Any]:
        """Lifecycle events and custody chain: ``GET /v1/deliveries/{id}/events``.

        Returns
        -------
        dict
            ``object`` (``"delivery_timeline"``), ``delivery_id``, ``status``,
            ``events`` (``id``, ``from_status``, ``status``, ``actor``,
            ``reason``, ``occurred_at``) and ``custody`` (``id``, ``from``,
            ``to``, ``occurred_at``), oldest first.
        """
        return self._http.get(f"/deliveries/{segment(delivery_id)}/events")

    def proof(self, delivery_id: str) -> dict[str, Any]:
        """Proof of completion (or return) and custody: ``GET /v1/deliveries/{id}/proof``.

        Returns
        -------
        dict
            ``object`` (``"delivery_proof"``), ``delivery_id``, ``status``,
            ``outcome`` (``"completed"``, ``"returned"`` or ``None`` while in
            progress), ``handed_over_at``, ``received_by``, ``verification``,
            ``photo`` (``url``, ``expires_at``: a signed link, fresh on each
            call), ``signature``, ``location``, ``rider``, ``custody`` and
            ``attempts``.
        """
        return self._http.get(f"/deliveries/{segment(delivery_id)}/proof")

    def label(self, delivery_id: str) -> bytes:
        """The waybill PDF: ``GET /v1/deliveries/{id}/label``.

        Example::

            with open("waybill.pdf", "wb") as f:
                f.write(client.deliveries.label(delivery["id"]))
        """
        return self._http.get(f"/deliveries/{segment(delivery_id)}/label", raw=True)

    # ------------------------------------------------------------------
    # Changing
    # ------------------------------------------------------------------

    def mark_ready(self, delivery_id: str) -> dict[str, Any]:
        """The parcel is ready: ``POST /v1/deliveries/{id}/ready``.

        For a delivery booked with ``ready_for_pickup=False``: Dock starts
        finding a rider (with a later ``scheduled_pickup_at``, shortly before
        that time) and sends ``delivery.ready_for_pickup``.  A run's stops are
        marked ready together.  Calling it again returns the delivery
        unchanged.  Raises :class:`~dock.exceptions.DockApiError` with
        ``status == 409`` and ``code == "not_awaiting_ready"`` for one booked
        ready, or cancelled while it waited.  Returns the Delivery.
        """
        return self._http.post(f"/deliveries/{segment(delivery_id)}/ready", json={})

    def cancel(self, delivery_id: str, *, reason: str | None = None) -> dict[str, Any]:
        """Cancel a delivery: ``POST /v1/deliveries/{id}/cancel``.

        Allowed while the status is ``created`` or ``accepted``; a wallet-paid
        delivery is refunded in full.  Otherwise raises
        :class:`~dock.exceptions.DockApiError` with ``status == 409`` and
        ``code == "cannot_cancel"``.  Returns the Delivery.
        """
        return self._http.post(
            f"/deliveries/{segment(delivery_id)}/cancel", json=compact(reason=reason),
        )

    def redelivery_slots(self, delivery_id: str) -> dict[str, Any]:
        """Slots :meth:`reschedule` accepts now: ``GET /v1/deliveries/{id}/redelivery_slots``.

        Returns
        -------
        dict
            ``{"object": "list", "data": [{"object": "redelivery_slot",
            "starts_at", "ends_at"}...], ...}``; ``data`` is empty when the
            delivery cannot be rescheduled.
        """
        return self._http.get(f"/deliveries/{segment(delivery_id)}/redelivery_slots")

    def reschedule(
        self,
        delivery_id: str,
        redelivery_at: str,
        *,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Book or move a redelivery: ``POST /v1/deliveries/{id}/reschedule``.

        For a delivery waiting at a drop point (``at_pod``,
        ``ready_for_handoff``) or already ``rescheduled``, when its policy
        allows rescheduling and attempts remain.

        Parameters
        ----------
        redelivery_at:
            The ``starts_at`` of a slot from :meth:`redelivery_slots`.
        idempotency_key:
            Sent as ``Idempotency-Key``.

        Returns the Delivery (``status: "rescheduled"``).  Errors:
        ``409 not_reschedulable``; ``422 invalid_slot`` with
        ``exc.details["available_slots"]``.
        """
        return self._http.post(
            f"/deliveries/{segment(delivery_id)}/reschedule",
            json={"redelivery_at": redelivery_at},
            extra_headers=idempotency_header(idempotency_key),
        )

    def change_destination(
        self,
        delivery_id: str,
        destination: Mapping[str, Any],
        *,
        quote_id: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Send the delivery to a new address: ``POST /v1/deliveries/{id}/destination``.

        Allowed until pickup (``created``, ``accepted``, ``assigned``).  The
        delivery is re-priced; a wallet-paid delivery is charged (or refunded)
        the difference.

        Parameters
        ----------
        destination:
            ``address``, ``lat``, ``lng`` and optional ``instructions``.
        quote_id:
            Required with live keys: a quote from the delivery's origin to the
            new destination, with the same package type.
        idempotency_key:
            Sent as ``Idempotency-Key``.

        Returns the Delivery.  Errors: ``402 insufficient_funds``,
        ``409 destination_locked``.
        """
        return self._http.post(
            f"/deliveries/{segment(delivery_id)}/destination",
            json=compact(destination=dict(destination), quote_id=quote_id),
            extra_headers=idempotency_header(idempotency_key),
        )

    def change_recipient(
        self,
        delivery_id: str,
        *,
        phone: str | None = None,
        name: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Correct a wrong number or name: ``POST /v1/deliveries/{id}/recipient``.

        Allowed while the package can still reach the recipient.  The new number
        is texted the tracking link and, once the package is moving, a new
        delivery code (the one sent to the old number stops working).  A
        delivery can be corrected 3 times.

        Parameters
        ----------
        phone:
            The right Nigerian mobile number (``+234…`` or ``0…``).
        name:
            The right name.  Give ``phone``, ``name`` or both.
        idempotency_key:
            Sent as ``Idempotency-Key``.

        Returns the Delivery.  Errors: ``400 invalid_request``,
        ``409 recipient_locked``, ``409 recipient_change_limit``.
        """
        return self._http.post(
            f"/deliveries/{segment(delivery_id)}/recipient",
            json={"recipient": compact(phone=phone, name=name)},
            extra_headers=idempotency_header(idempotency_key),
        )

    def carrier_quote(self, delivery_id: str) -> dict[str, Any]:
        """What moving an own-rider delivery to Dock's riders costs now:
        ``POST /v1/deliveries/{id}/carrier/quote``.

        A delivery in a run moves with the rest of the run.  Returns
        ``{"object": "carrier_quote", "carrier": "dock", "amount", "current",
        "difference", "currency", "delivery_ids"}``.  Nothing changes.
        Errors: ``409 carrier_locked`` (already Dock's, or one of your riders
        accepted it).
        """
        return self._http.post(f"/deliveries/{segment(delivery_id)}/carrier/quote", json={})

    def switch_to_dock(
        self,
        delivery_id: str,
        *,
        expected_amount: float | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Move an own-rider delivery none of your riders has accepted to
        Dock's riders: ``POST /v1/deliveries/{id}/carrier``.

        ``expected_amount`` is the ``amount`` from :meth:`carrier_quote`,
        required with live keys; you are charged ``difference``.  Returns the
        Delivery.  Errors: ``402 insufficient_funds``, ``409 price_changed``
        (with the new ``amount``), ``409 carrier_locked``.
        """
        return self._http.post(
            f"/deliveries/{segment(delivery_id)}/carrier",
            json=compact(carrier="dock", expected_amount=expected_amount),
            extra_headers=idempotency_header(idempotency_key),
        )

    # ------------------------------------------------------------------
    # Helpers for creating deliveries
    # ------------------------------------------------------------------

    def pickup_slots(self) -> dict[str, Any]:
        """Scheduled-pickup windows (Africa/Lagos): ``GET /v1/slots``.

        Returns ``{"object": "list", "data": [...], "timezone"}``; each slot
        has ``id`` (pass as ``scheduled_pickup_at``), ``date``, ``label``,
        ``starts_at``, ``ends_at`` and ``available``.
        """
        return self._http.get("/slots")

    def validate_address(
        self,
        address: str,
        *,
        lat: float | None = None,
        lng: float | None = None,
    ) -> dict[str, Any]:
        """Resolve an address: ``POST /v1/address/validate``.

        ``lat`` and ``lng`` go together.  Returns ``object``
        (``"address_validation"``), ``valid``, ``resolved_address``, ``lat``,
        ``lng``, ``landmark`` and ``lga`` (always ``None``, kept for
        compatibility) and ``warning`` (set when the map has no match).
        """
        return self._http.post(
            "/address/validate", json=compact(address=address, lat=lat, lng=lng),
        )


def delivery_body(
    *,
    recipient: Mapping[str, Any] | None,
    origin: Mapping[str, Any],
    destination: Mapping[str, Any],
    package: Mapping[str, Any],
    quote_id: str | None = None,
    order_reference: str | None = None,
    scheduled_pickup_at: str | None = None,
    ready_for_pickup: bool | None = None,
    completion_policy: Mapping[str, Any] | None = None,
    fallback_pod_id: str | None = None,
    express: bool | None = None,
    carrier: str | None = None,
) -> dict[str, Any]:
    """Build a ``POST /v1/deliveries`` body (also a ``create_bulk`` item)."""
    return compact(
        quote_id=quote_id,
        order_reference=order_reference,
        scheduled_pickup_at=scheduled_pickup_at,
        ready_for_pickup=ready_for_pickup,
        recipient=dict(recipient) if recipient is not None else None,
        origin=dict(origin),
        destination=dict(destination),
        package=dict(package),
        completion_policy=dict(completion_policy) if completion_policy is not None else None,
        fallback_pod_id=fallback_pod_id,
        express=express,
        carrier=carrier,
    )
