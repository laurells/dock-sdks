"""
dock.resources.metrics
~~~~~~~~~~~~~~~~~~~~~~~~~~
Completion metrics for your deliveries: how many completed, how many came
back, and how the exceptions were recovered.
"""

from __future__ import annotations

from typing import Any

from .._http import HttpClient


class MetricsResource:
    """Completion metrics available under ``client.metrics``.  Needs the
    ``account:read`` scope."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def get(self, *, from_: str | None = None, to: str | None = None) -> dict[str, Any]:
        """Completion metrics for your deliveries created in a period:
        ``GET /v1/metrics``, in the key's environment.

        Parameters
        ----------
        from_:
            ISO-8601 date-time, sent as the ``from`` query parameter (``from``
            is a Python keyword).  Defaults to 30 days before ``to``.
        to:
            ISO-8601 date-time.  Defaults to now.  The period may span at most
            366 days.

        Returns
        -------
        dict
            ``{"object": "delivery_metrics", "period": {"from", "to"},
            "environment", "volume": {"created", "cancelled", "in_progress",
            "resolved", "completed", "returned", "failed"}, "completion_rate",
            "first_attempt_completion_rate", "exception_recovery_rate",
            "return_rate", "cancellation_rate", "completed_via": {"door",
            "authorized_recipient", "drop_point"}, "completion_time_minutes":
            {"median", "p90"}, "price_per_completed_delivery"}``.  Rates are
            0–1, or ``None`` when there is nothing to measure yet.

        Raises
        ------
        DockApiError
            400 ``invalid_request`` when a date is malformed, ``from`` is not
            before ``to``, or the period is longer than 366 days.

        Example::

            m = client.metrics.get(from_="2026-09-01T00:00:00Z", to="2026-10-01T00:00:00Z")
            print(m["completion_rate"], m["volume"]["completed"])
        """
        return self._http.get("/metrics", params={"from": from_, "to": to})
