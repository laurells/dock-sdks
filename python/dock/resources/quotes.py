"""
dock.resources.quotes
~~~~~~~~~~~~~~~~~~~~~~~~~
Pricing a delivery before creating it: ``POST /v1/quotes``.

A quote is single use, bound to its route and package type, and expires in
10 minutes.  Pass its ``id`` as ``quote_id`` to
:meth:`dock.resources.deliveries.DeliveriesResource.create` (required with
live keys).
"""

from __future__ import annotations

from typing import Any, Iterable, Mapping

from .._http import HttpClient, compact


class QuotesResource:
    """Quote operations available under ``client.quotes``."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def create(
        self,
        *,
        origin: Mapping[str, Any],
        destination: Mapping[str, Any],
        package: Mapping[str, Any] | None = None,
        express: bool | None = None,
        carrier: str | None = None,
    ) -> dict[str, Any]:
        """Price one delivery: ``POST /v1/quotes``.

        Parameters
        ----------
        origin, destination:
            ``{"lat": ..., "lng": ...}`` (WGS-84 decimal degrees).  The
            destination may instead be ``{"address_session": id}`` or
            ``{"dock_address": code}``, priced to where the delivery will go;
            book with the same destination.
        package:
            ``{"type": "small" | "medium" | "large" | "extra_large",
            "weight_kg": ...}``.  The API defaults to ``"medium"``.  A delivery
            created with the quote must use the same package type.
            ``weight_kg`` is required between states over 150 km (hub to hub,
            priced by weight); the delivery must give the same weight.
        express:
            Priority dispatch.  The delivery must use the same setting.
        carrier:
            ``"dock"`` (default) or ``"own_riders"``: your own riders on Dock,
            priced as Dock's fee.  The delivery must use the same carrier.

        Returns
        -------
        dict
            The Quote: ``id``, ``object`` (``"quote"``), ``trip``
            (``"one_rider"`` or ``"hub_to_hub"``), ``amount``, ``currency``
            (``"NGN"``), ``distance_km``, ``duration_min``, ``breakdown``
            (``base``, ``distance``, ``time``, ``express``),
            ``estimated_pickup_at``, ``estimated_delivery_at``, ``expires_at``;
            hub to hub adds ``charged_weight_kg`` and ``estimated_days``
            (``{"min": 2, "max": 3}``).

        Example::

            quote = client.quotes.create(
                origin={"lat": 6.4281, "lng": 3.4219},       # Adeola Odeku St, VI
                destination={"lat": 6.4350, "lng": 3.4719},  # Admiralty Way, Lekki
                package={"type": "small"},
            )
            print(f"NGN {quote['amount']}, quote {quote['id']}")
        """
        body = compact(origin=dict(origin), destination=dict(destination),
                       package=dict(package) if package is not None else None,
                       express=express, carrier=carrier)
        return self._http.post("/quotes", json=body)

    def create_bulk(self, quotes: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
        """Price up to 100 deliveries in one call: ``POST /v1/quotes/bulk``.

        Parameters
        ----------
        quotes:
            Each item takes the keys of :meth:`create` (``origin``,
            ``destination``, ``package``) and optionally ``order_reference``,
            echoed back on a failed result so you can match it to your order.

        Returns
        -------
        dict
            ``{"object": "bulk_result", "results": [...], "summary": {"total",
            "succeeded", "failed"}}``.  Each result is ``{"index", "success":
            True, "data": <Quote>}`` or ``{"index", "success": False,
            "order_reference", "error": {"code", "message"}}``, in request order.
        """
        return self._http.post("/quotes/bulk", json={"quotes": [dict(q) for q in quotes]})
