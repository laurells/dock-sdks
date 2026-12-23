"""
dock._http
~~~~~~~~~~~~~~
Internal HTTP layer wrapping ``requests``.

Not part of the public API — do not import this directly. Use
:class:`dock.client.DockClient` instead.
"""

from __future__ import annotations

import time
from typing import Any
from urllib.parse import quote

import requests

from .exceptions import DockApiError

_ERROR_KEYS = {"code", "message", "request_id"}

# Rate-limited requests were refused before any work was done: always safe to
# retry. A 429 with another code (``limit_reached``: a daily quota such as
# address requests) won't clear by waiting seconds, so it is raised at once.
_ALWAYS_RETRYABLE = {429}
_RETRYABLE_429_CODES = {None, "rate_limited"}

# Server errors may have happened after the work was done. Retried only when a
# retry cannot duplicate anything: a safe method, or a POST with an Idempotency-Key.
_RETRYABLE_IF_SAFE = {500, 502, 503}
_SAFE_METHODS = {"GET", "PUT", "DELETE"}

# Exponential backoff delays in seconds: attempt 1, 2, 3.
_BACKOFF_DELAYS = (0.5, 1.0, 2.0)

# Default request timeout in seconds.
_DEFAULT_TIMEOUT = 30


class HttpClient:
    """Thin wrapper around a :class:`requests.Session` with automatic retry
    logic and error normalisation.

    Parameters
    ----------
    session:
        A pre-configured ``requests.Session`` (auth headers already attached).
    base_url:
        Absolute base URL for every request, e.g. ``"https://api.bayanddock.com/v1"``.
    timeout:
        Per-request timeout in seconds.  Defaults to ``30``.
    """

    def __init__(
        self,
        session: requests.Session,
        base_url: str,
        timeout: int = _DEFAULT_TIMEOUT,
    ) -> None:
        self._session = session
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout

    # ------------------------------------------------------------------
    # Public interface used by resource classes
    # ------------------------------------------------------------------

    def request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json: Any = None,
        extra_headers: dict[str, str] | None = None,
        raw: bool = False,
    ) -> Any:
        """Execute an HTTP request, retrying on transient errors.

        Parameters
        ----------
        method:
            HTTP verb, e.g. ``"GET"``, ``"POST"``, ``"DELETE"``.
        path:
            URL path relative to ``base_url``, e.g. ``"/deliveries"``.
        params:
            Query-string parameters.  ``None`` values are dropped.
        json:
            Request body that will be JSON-serialised.
        extra_headers:
            Additional headers merged into the request (e.g. idempotency key).
        raw:
            Return the response body as ``bytes`` (for PDF endpoints).

        Raises
        ------
        DockApiError
            On any non-2xx response or when the request cannot be completed.
        """
        method = method.upper()
        url = f"{self._base_url}{path}"
        headers = extra_headers or {}
        retry_server_errors = method in _SAFE_METHODS or "Idempotency-Key" in headers

        last_exc: DockApiError | None = None

        for backoff in (*_BACKOFF_DELAYS, None):
            try:
                resp = self._session.request(
                    method=method,
                    url=url,
                    params=self._clean_params(params),
                    json=json,
                    headers=headers,
                    timeout=self._timeout,
                )
            except requests.exceptions.Timeout as exc:
                raise DockApiError(
                    f"Request timed out after {self._timeout}s: {exc}", status=0,
                ) from exc
            except requests.exceptions.RequestException as exc:
                raise DockApiError(f"Request failed: {exc}", status=0) from exc

            if resp.ok:
                if raw:
                    return resp.content
                return self._parse_response(resp)

            last_exc = self._build_error(resp)

            retryable = (
                resp.status_code in _ALWAYS_RETRYABLE and last_exc.code in _RETRYABLE_429_CODES
            ) or (retry_server_errors and resp.status_code in _RETRYABLE_IF_SAFE)
            if not retryable or backoff is None:
                raise last_exc

            retry_after = resp.headers.get("Retry-After")
            time.sleep(float(retry_after) if retry_after else backoff)

        raise last_exc  # type: ignore[misc]  # unreachable: the loop always raises or returns

    # ------------------------------------------------------------------
    # Convenience shorthands
    # ------------------------------------------------------------------

    def get(self, path: str, *, params: dict[str, Any] | None = None, **kwargs: Any) -> Any:
        """Perform a GET request."""
        return self.request("GET", path, params=params, **kwargs)

    def post(self, path: str, *, json: Any = None, **kwargs: Any) -> Any:
        """Perform a POST request."""
        return self.request("POST", path, json=json, **kwargs)

    def put(self, path: str, *, json: Any = None, **kwargs: Any) -> Any:
        """Perform a PUT request."""
        return self.request("PUT", path, json=json, **kwargs)

    def delete(self, path: str, **kwargs: Any) -> Any:
        """Perform a DELETE request."""
        return self.request("DELETE", path, **kwargs)

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _build_error(resp: requests.Response) -> DockApiError:
        """Build the error from the API's
        ``{"error": {"code", "message", "request_id", ...details}}``.

        ``request_id`` falls back to the ``X-Request-Id`` header, which every
        response carries, so it is set even when the body is not JSON.
        """
        body: Any = None
        try:
            body = resp.json()
        except ValueError:
            pass
        record = body if isinstance(body, dict) else {}
        error = record.get("error") if isinstance(record.get("error"), dict) else {}

        def text(value: Any) -> str | None:
            return value if isinstance(value, str) and value else None

        return DockApiError(
            text(error.get("message")) or resp.reason or "Unknown API error",
            status=resp.status_code,
            code=text(error.get("code")),
            request_id=text(error.get("request_id")) or text(resp.headers.get("X-Request-Id")),
            details={k: v for k, v in error.items() if k not in _ERROR_KEYS},
            response=record or None,
        )

    @staticmethod
    def _parse_response(resp: requests.Response) -> Any:
        if resp.status_code == 204 or not resp.content:
            return None
        if "json" in resp.headers.get("Content-Type", ""):
            return resp.json()
        return resp.text

    @staticmethod
    def _clean_params(params: dict[str, Any] | None) -> dict[str, Any] | None:
        """Strip ``None`` values from query params so they are not sent."""
        if params is None:
            return None
        return {k: v for k, v in params.items() if v is not None}


def segment(value: str) -> str:
    """Percent-encode one path segment (an id), so it cannot change the path."""
    return quote(str(value), safe="")


def idempotency_header(key: str | None) -> dict[str, str]:
    """``{"Idempotency-Key": key}``, or nothing when no key is given."""
    return {"Idempotency-Key": key} if key is not None else {}


def compact(**fields: Any) -> dict[str, Any]:
    """A request body of the fields that were given (``None`` is left out)."""
    return {k: v for k, v in fields.items() if v is not None}
