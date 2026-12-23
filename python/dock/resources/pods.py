"""
dock.resources.pods
~~~~~~~~~~~~~~~~~~~~~~~
Pods: partner businesses (pharmacies, supermarkets, POS shops) that hold a
package for the recipient when a delivery attempt fails.
"""

from __future__ import annotations

from typing import Any

from .._http import HttpClient


class PodsResource:
    """Pod lookups available under ``client.pods``."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def nearby(
        self,
        lat: float,
        lng: float,
        *,
        package_type: str | None = None,
        radius_km: float | None = None,
        at: str | None = None,
    ) -> dict[str, Any]:
        """Pods near a place that can take the package: ``GET /v1/pods/nearby``.

        Parameters
        ----------
        lat, lng:
            Usually the delivery destination.
        package_type:
            ``"small"`` | ``"medium"`` | ``"large"`` | ``"extra_large"``; the
            API defaults to ``"medium"``.  Pods that cannot take it are left out.
        radius_km:
            Search radius; the API has a default and a maximum.
        at:
            ISO-8601.  Judge opening hours at this time (e.g. the quote's
            ``estimated_delivery_at``) rather than now.

        Returns
        -------
        dict
            ``{"object": "list", "data": [...], "total", "limit", "offset"}``,
            nearest first.  Each Pod has ``id`` (pass as ``fallback_pod_id``),
            ``object`` (``"pod"``), ``name``, ``address``, ``lat``, ``lng``,
            ``distance_km``, ``opening_hours`` (``None`` = always open) and
            ``max_package_type`` (``None`` = any size).

        Example::

            pods = client.pods.nearby(6.4350, 3.4719, package_type="small")["data"]
            delivery = client.deliveries.create(
                ...,
                completion_policy={"allow_pod": True},
                fallback_pod_id=pods[0]["id"],
            )
        """
        return self._http.get(
            "/pods/nearby",
            params={
                "lat": lat,
                "lng": lng,
                "package_type": package_type,
                "radius_km": radius_km,
                "at": at,
            },
        )
