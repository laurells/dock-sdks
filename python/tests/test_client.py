"""Request-shape tests: every call must send exactly what the v1 API accepts,
and errors and webhooks must be read as it sends them.

The HTTP session is replaced by a stub, so no network is used.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any

import pytest
from requests.structures import CaseInsensitiveDict

import dock
from dock import (
    DockApiError,
    DockClient,
    WebhookSignatureError,
    construct_event,
    verify_signature,
)
from dock.resources.webhooks import WebhooksResource

BASE = "http://api.test/v1"

RECIPIENT = {"name": "Ngozi Adeyemi", "phone": "+2348022000002"}
ORIGIN = {
    "address": "12 Adeola Odeku St, Victoria Island, Lagos",
    "lat": 6.4281, "lng": 3.4219,
    "contact_name": "Emeka Obi", "contact_phone": "+2348011000001",
    "instructions": "Gate 2",
}
DESTINATION = {"address": "45 Admiralty Way, Lekki", "lat": 6.435, "lng": 3.4719, "instructions": None}
PACKAGE = {"type": "small", "description": "Skincare set", "weight_kg": 0.8}


class _Response:
    def __init__(
        self,
        status: int,
        body: Any,
        content_type: str = "application/json",
        headers: dict[str, str] | None = None,
    ) -> None:
        self.status_code = status
        self.ok = 200 <= status < 300
        self.reason = "stub"
        self.headers = CaseInsensitiveDict({"Content-Type": content_type, **(headers or {})})
        self.content = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.text = self.content.decode("utf-8", "replace")

    def json(self) -> Any:
        return json.loads(self.content)


class _Session:
    def __init__(self, replies: list[_Response]) -> None:
        self.calls: list[dict[str, Any]] = []
        self._replies = replies

    def request(self, **kwargs: Any) -> _Response:
        self.calls.append(kwargs)
        return self._replies.pop(0) if len(self._replies) > 1 else self._replies[0]


def _client(*replies: _Response) -> tuple[DockClient, _Session]:
    client = DockClient("dk_sandbox_test", base_url=BASE)
    session = _Session(list(replies) or [_Response(200, {})])
    client._http._session = session  # type: ignore[assignment]
    return client, session


def _route(call: dict[str, Any]) -> tuple[str, str]:
    return call["method"], call["url"].replace(BASE, "")


# ─── Surface ─────────────────────────────────────────────────────────────────


def test_surface_has_no_shipments() -> None:
    client, _ = _client()
    assert not hasattr(client, "shipments")
    for name in (
        "quotes", "deliveries", "pods", "address_sessions", "address_requests", "dock_addresses", "metrics", "webhooks", "account", "keys",
        "invoices", "wallet",
    ):
        assert hasattr(client, name)
    assert dock.__version__ == "3.2.1"


# ─── Quotes ──────────────────────────────────────────────────────────────────


def test_quote_create() -> None:
    client, s = _client(_Response(201, {"id": "q1", "object": "quote"}))
    quote = client.quotes.create(
        origin={"lat": 6.4281, "lng": 3.4219},
        destination={"lat": 6.435, "lng": 3.4719},
        package={"type": "small"},
    )
    assert quote["id"] == "q1"
    assert _route(s.calls[0]) == ("POST", "/quotes")
    assert s.calls[0]["json"] == {
        "origin": {"lat": 6.4281, "lng": 3.4219},
        "destination": {"lat": 6.435, "lng": 3.4719},
        "package": {"type": "small"},
    }
    assert s.calls[0]["headers"] == {}


def test_quote_create_without_package_leaves_it_out() -> None:
    client, s = _client(_Response(201, {"id": "q1"}))
    client.quotes.create(origin={"lat": 1, "lng": 2}, destination={"lat": 3, "lng": 4})
    assert s.calls[0]["json"] == {"origin": {"lat": 1, "lng": 2}, "destination": {"lat": 3, "lng": 4}}


def test_quote_create_bulk() -> None:
    client, s = _client(_Response(207, {"object": "bulk_result", "results": [], "summary": {}}))
    item = {"origin": {"lat": 1, "lng": 2}, "destination": {"lat": 3, "lng": 4},
            "package": {"type": "medium"}, "order_reference": "ORD-1"}
    client.quotes.create_bulk([item])
    assert _route(s.calls[0]) == ("POST", "/quotes/bulk")
    assert s.calls[0]["json"] == {"quotes": [item]}


# ─── Deliveries ──────────────────────────────────────────────────────────────


def test_delivery_create_sends_contract_body_and_idempotency_key() -> None:
    client, s = _client(_Response(201, {"id": "d1", "object": "delivery"}))
    delivery = client.deliveries.create(
        quote_id="q1",
        order_reference="ORD-12345",
        recipient=RECIPIENT,
        origin=ORIGIN,
        destination=DESTINATION,
        package=PACKAGE,
        completion_policy={"max_attempts": 2, "allow_pod": True, "return_after": "72h"},
        fallback_pod_id="pod-1",
        idempotency_key="ORD-12345",
    )
    assert delivery == {"id": "d1", "object": "delivery"}  # bare, not wrapped
    call = s.calls[0]
    assert _route(call) == ("POST", "/deliveries")
    assert call["headers"] == {"Idempotency-Key": "ORD-12345"}
    assert call["json"] == {
        "quote_id": "q1",
        "order_reference": "ORD-12345",
        "recipient": RECIPIENT,
        "origin": ORIGIN,
        "destination": DESTINATION,
        "package": PACKAGE,
        "completion_policy": {"max_attempts": 2, "allow_pod": True, "return_after": "72h"},
        "fallback_pod_id": "pod-1",
    }


def test_delivery_create_minimal_omits_unset_fields_and_header() -> None:
    client, s = _client(_Response(201, {"id": "d1"}))
    client.deliveries.create(recipient=RECIPIENT, origin=ORIGIN, destination=DESTINATION,
                             package={"type": "small"})
    assert s.calls[0]["headers"] == {}
    assert s.calls[0]["json"] == {
        "recipient": RECIPIENT, "origin": ORIGIN, "destination": DESTINATION,
        "package": {"type": "small"},
    }


def test_delivery_create_bulk() -> None:
    client, s = _client(_Response(207, {"object": "bulk_result", "results": [], "summary": {}}))
    item = {"recipient": RECIPIENT, "origin": ORIGIN, "destination": DESTINATION,
            "package": {"type": "medium"}, "order_reference": "ORD-2"}
    client.deliveries.create_bulk([item], idempotency_key="batch-1")
    call = s.calls[0]
    assert _route(call) == ("POST", "/deliveries/bulk")
    assert call["headers"] == {"Idempotency-Key": "batch-1"}
    assert call["json"] == {"deliveries": [item]}


def test_delivery_list_uses_snake_case_params() -> None:
    client, s = _client(_Response(200, {"object": "list", "data": [], "total": 0}))
    client.deliveries.list(status="en_route", order_reference="ORD-1", limit=50)
    assert _route(s.calls[0]) == ("GET", "/deliveries")
    assert s.calls[0]["params"] == {
        "status": "en_route", "order_reference": "ORD-1", "limit": 50, "offset": 0,
    }
    client.deliveries.list(reference="DL-7K4P-QX2M")
    assert s.calls[1]["params"] == {"reference": "DL-7K4P-QX2M", "limit": 20, "offset": 0}


def test_delivery_reads() -> None:
    client, s = _client(_Response(200, {"id": "d1"}))
    assert client.deliveries.retrieve("d1") == {"id": "d1"}
    client.deliveries.events("d1")
    client.deliveries.proof("d1")
    client.deliveries.redelivery_slots("d1")
    client.deliveries.pickup_slots()
    assert [_route(c) for c in s.calls] == [
        ("GET", "/deliveries/d1"),
        ("GET", "/deliveries/d1/events"),
        ("GET", "/deliveries/d1/proof"),
        ("GET", "/deliveries/d1/redelivery_slots"),
        ("GET", "/slots"),
    ]


def test_saved_destinations_leave_the_recipient_to_the_buyer() -> None:
    client, s = _client(_Response(201, {"id": "x"}))
    client.quotes.create(origin={"lat": 6.4281, "lng": 3.4219}, destination={"address_session": "as_1"})
    client.deliveries.create(
        origin={"address": "a", "lat": 6.4281, "lng": 3.4219, "contact_name": "E", "contact_phone": "+2348011000001"},
        destination={"dock_address": "DA-7Q3M-9KXP", "instructions": "Blue gate"},
        package={"type": "small"},
    )
    assert s.calls[0]["json"]["destination"] == {"address_session": "as_1"}
    assert _route(s.calls[1]) == ("POST", "/deliveries")
    assert s.calls[1]["json"]["destination"] == {"dock_address": "DA-7Q3M-9KXP", "instructions": "Blue gate"}
    assert "recipient" not in s.calls[1]["json"]


def test_address_sessions_create_and_retrieve() -> None:
    client, s = _client(_Response(201, {"id": "as 1", "object": "address_session", "status": "open"}))
    client.address_sessions.create(
        order_reference="ORD-1042", return_url="https://store.ng/done", phone="08022000002", idempotency_key="ORD-1042",
    )
    client.address_sessions.create()
    client.address_sessions.retrieve("as 1")
    assert _route(s.calls[0]) == ("POST", "/address_sessions")
    assert s.calls[0]["json"] == {"order_reference": "ORD-1042", "return_url": "https://store.ng/done", "phone": "08022000002"}
    assert s.calls[0]["headers"]["Idempotency-Key"] == "ORD-1042"
    assert s.calls[1]["json"] == {}
    assert "Idempotency-Key" not in s.calls[1]["headers"]
    assert _route(s.calls[2]) == ("GET", "/address_sessions/as%201")


def test_address_requests_create() -> None:
    reply = {"object": "address_request", "status": "texted", "phone": "+2348022000002",
             "livemode": True, "link_url": "https://bayanddock.com/d/t"}
    client, s = _client(_Response(201, reply))
    assert client.address_requests.create(phone="08022000002", idempotency_key="ORD-77") == reply
    client.address_requests.create(phone="08022000002")
    assert _route(s.calls[0]) == ("POST", "/address_requests")
    assert s.calls[0]["json"] == {"phone": "08022000002"}
    assert s.calls[0]["headers"]["Idempotency-Key"] == "ORD-77"
    assert "Idempotency-Key" not in s.calls[1]["headers"]


def test_address_request_limit_is_raised_at_once_with_the_link(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(time, "sleep", lambda _s: None)
    client, s = _client(_Response(429, {"error": {
        "code": "limit_reached", "message": "Send the customer link_url yourself.", "limit": "number",
        "link_url": "https://bayanddock.com/d/t", "request_id": "r1"}}))
    with pytest.raises(DockApiError) as info:
        client.address_requests.create(phone="08022000002")
    assert info.value.code == "limit_reached"
    assert info.value.details == {"limit": "number", "link_url": "https://bayanddock.com/d/t"}
    assert len(s.calls) == 1  # a daily limit isn't retried


def test_rate_limited_is_retried(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(time, "sleep", lambda _s: None)
    client, s = _client(
        _Response(429, {"error": {"code": "rate_limited", "message": "Slow down", "request_id": "r1"}}),
        _Response(200, {"object": "dock_address", "code": "DA-7Q3M-9KXP"}),
    )
    assert client.dock_addresses.retrieve("DA-7Q3M-9KXP")["code"] == "DA-7Q3M-9KXP"
    assert len(s.calls) == 2


def test_dock_addresses_retrieve() -> None:
    client, s = _client(_Response(200, {"object": "dock_address", "code": "DA-7Q3M-9KXP"}))
    assert client.dock_addresses.retrieve("DA-7Q3M-9KXP")["code"] == "DA-7Q3M-9KXP"
    assert _route(s.calls[0]) == ("GET", "/dock_addresses/DA-7Q3M-9KXP")


def test_delivery_id_is_path_encoded() -> None:
    client, s = _client(_Response(200, {}))
    client.deliveries.retrieve("a/../b?x")
    assert s.calls[0]["url"] == f"{BASE}/deliveries/a%2F..%2Fb%3Fx"


def test_delivery_label_returns_pdf_bytes() -> None:
    client, s = _client(_Response(200, b"%PDF-1.4 stub", "application/pdf"))
    assert client.deliveries.label("d1") == b"%PDF-1.4 stub"
    assert _route(s.calls[0]) == ("GET", "/deliveries/d1/label")


def test_delivery_cancel() -> None:
    client, s = _client(_Response(200, {"id": "d1", "status": "cancelled"}))
    assert client.deliveries.cancel("d1", reason="Customer request")["status"] == "cancelled"
    client.deliveries.cancel("d1")
    assert _route(s.calls[0]) == ("POST", "/deliveries/d1/cancel")
    assert s.calls[0]["json"] == {"reason": "Customer request"}
    assert s.calls[1]["json"] == {}


def test_delivery_reschedule() -> None:
    client, s = _client(_Response(200, {"id": "d1", "status": "rescheduled"}))
    client.deliveries.reschedule("d1", "2026-09-30T10:00:00.000Z", idempotency_key="rs-1")
    call = s.calls[0]
    assert _route(call) == ("POST", "/deliveries/d1/reschedule")
    assert call["json"] == {"redelivery_at": "2026-09-30T10:00:00.000Z"}
    assert call["headers"] == {"Idempotency-Key": "rs-1"}


def test_delivery_change_destination() -> None:
    client, s = _client(_Response(200, {"id": "d1"}))
    new = {"address": "9 Allen Avenue, Ikeja", "lat": 6.6018, "lng": 3.3515}
    client.deliveries.change_destination("d1", new, quote_id="q2", idempotency_key="cd-1")
    client.deliveries.change_destination("d1", new)
    assert _route(s.calls[0]) == ("POST", "/deliveries/d1/destination")
    assert s.calls[0]["json"] == {"destination": new, "quote_id": "q2"}
    assert s.calls[0]["headers"] == {"Idempotency-Key": "cd-1"}
    assert s.calls[1]["json"] == {"destination": new}
    assert s.calls[1]["headers"] == {}


def test_delivery_change_recipient() -> None:
    client, s = _client(_Response(200, {"id": "d1"}))
    client.deliveries.change_recipient("d1", phone="+2348031110002", idempotency_key="rc-1")
    client.deliveries.change_recipient("d1", name="Ngozi Eze")
    assert _route(s.calls[0]) == ("POST", "/deliveries/d1/recipient")
    assert s.calls[0]["json"] == {"recipient": {"phone": "+2348031110002"}}
    assert s.calls[0]["headers"] == {"Idempotency-Key": "rc-1"}
    assert s.calls[1]["json"] == {"recipient": {"name": "Ngozi Eze"}}


def test_delivery_carrier_switch() -> None:
    client, s = _client(_Response(200, {"id": "d1"}))
    client.deliveries.carrier_quote("d1")
    client.deliveries.switch_to_dock("d1", expected_amount=2480, idempotency_key="sw-1")
    assert _route(s.calls[0]) == ("POST", "/deliveries/d1/carrier/quote")
    assert _route(s.calls[1]) == ("POST", "/deliveries/d1/carrier")
    assert s.calls[1]["json"] == {"carrier": "dock", "expected_amount": 2480}
    assert s.calls[1]["headers"] == {"Idempotency-Key": "sw-1"}


def test_quote_and_delivery_carry_express_and_carrier() -> None:
    client, s = _client(_Response(201, {"id": "q1"}))
    client.quotes.create(origin={"lat": 6.4, "lng": 3.4}, destination={"lat": 6.5, "lng": 3.5}, express=True, carrier="own_riders")
    assert s.calls[0]["json"]["express"] is True
    assert s.calls[0]["json"]["carrier"] == "own_riders"


def test_validate_address() -> None:
    client, s = _client(_Response(200, {"object": "address_validation", "valid": True}))
    client.deliveries.validate_address("45 Admiralty Way", lat=6.435, lng=3.4719)
    client.deliveries.validate_address("45 Admiralty Way")
    assert _route(s.calls[0]) == ("POST", "/address/validate")
    assert s.calls[0]["json"] == {"address": "45 Admiralty Way", "lat": 6.435, "lng": 3.4719}
    assert s.calls[1]["json"] == {"address": "45 Admiralty Way"}


# ─── Pods, account, invoices, wallet ─────────────────────────────────────────


def test_pods_nearby() -> None:
    body = {"object": "list", "data": [{"id": "pod-1", "object": "pod"}], "total": 1}
    client, s = _client(_Response(200, body))
    assert client.pods.nearby(6.435, 3.4719, package_type="small", radius_km=3,
                              at="2026-09-29T15:00:00Z") == body
    assert _route(s.calls[0]) == ("GET", "/pods/nearby")
    assert s.calls[0]["params"] == {
        "lat": 6.435, "lng": 3.4719, "package_type": "small", "radius_km": 3,
        "at": "2026-09-29T15:00:00Z",
    }


METRICS = {
    "object": "delivery_metrics",
    "period": {"from": "2026-09-01T00:00:00.000Z", "to": "2026-09-30T00:00:00.000Z"},
    "environment": "live",
    "volume": {"created": 11, "cancelled": 1, "in_progress": 1, "resolved": 9,
               "completed": 6, "returned": 2, "failed": 1},
    "completion_rate": 0.6667,
    "first_attempt_completion_rate": 0.4444,
    "exception_recovery_rate": 0.4,
    "return_rate": 0.2222,
    "cancellation_rate": 0.0909,
    "completed_via": {"door": 4, "authorized_recipient": 1, "drop_point": 1},
    "completion_time_minutes": {"median": 55, "p90": None},
    "price_per_completed_delivery": 1500,
}


def test_metrics_get_sends_from_and_to() -> None:
    client, s = _client(_Response(200, METRICS))
    assert client.metrics.get(from_="2026-09-01T00:00:00.000Z", to="2026-09-30T00:00:00.000Z") == METRICS
    assert _route(s.calls[0]) == ("GET", "/metrics")
    assert s.calls[0]["params"] == {"from": "2026-09-01T00:00:00.000Z", "to": "2026-09-30T00:00:00.000Z"}


def test_metrics_get_defaults_leave_the_period_to_the_api() -> None:
    client, s = _client(_Response(200, METRICS))
    client.metrics.get()
    client.metrics.get(to="2026-09-30T00:00:00Z")
    assert _route(s.calls[0]) == ("GET", "/metrics")
    assert s.calls[0]["params"] == {}
    assert s.calls[1]["params"] == {"to": "2026-09-30T00:00:00Z"}


def test_metrics_invalid_period_raises() -> None:
    client, _ = _client(_Response(400, {"error": {"code": "invalid_request",
                                                  "message": "from must be before to", "request_id": "r1"}}))
    with pytest.raises(DockApiError) as info:
        client.metrics.get(from_="2026-09-30T00:00:00Z", to="2026-09-01T00:00:00Z")
    assert info.value.status == 400
    assert info.value.code == "invalid_request"


def test_account_invoices_wallet() -> None:
    client, s = _client(_Response(200, {"id": "b1"}))
    assert client.account.get() == {"id": "b1"}  # bare, not wrapped
    client.account.get_usage()
    client.account.get_pricing()
    client.invoices.list()
    client.invoices.get("inv-1")
    client.wallet.get()
    client.wallet.get_balance()
    client.wallet.get_transactions(type="delivery_charge", limit=10)
    client.wallet.top_up(10_000)
    assert [_route(c) for c in s.calls] == [
        ("GET", "/account"),
        ("GET", "/account/usage"),
        ("GET", "/pricing"),
        ("GET", "/account/invoices"),
        ("GET", "/account/invoices/inv-1"),
        ("GET", "/wallet"),
        ("GET", "/wallet/balance"),
        ("GET", "/wallet/transactions"),
        ("POST", "/wallet/topup"),
    ]
    assert s.calls[7]["params"] == {"limit": 10, "offset": 0, "type": "delivery_charge"}
    assert s.calls[8]["json"] == {"amount": 10_000, "payment_method": "paystack"}


def test_keys_paths_methods_and_bodies() -> None:
    client, s = _client(_Response(200, {"object": "list", "data": []}))
    client.keys.list()
    client.keys.create(name="Checkout server")
    client.keys.create(name="Sandbox CI", environment="sandbox",
                       scopes=["deliveries:read", "deliveries:write"],
                       expires_at="2027-01-01T00:00:00Z")
    client.keys.revoke("k/1")
    assert [_route(c) for c in s.calls] == [
        ("GET", "/account/keys"),
        ("POST", "/account/keys"),
        ("POST", "/account/keys"),
        ("DELETE", "/account/keys/k%2F1"),
    ]
    assert s.calls[1]["json"] == {"name": "Checkout server"}  # unset fields are not sent
    assert s.calls[2]["json"] == {
        "name": "Sandbox CI",
        "environment": "sandbox",
        "scopes": ["deliveries:read", "deliveries:write"],
        "expires_at": "2027-01-01T00:00:00Z",
    }


def test_keys_create_returns_raw_key_body() -> None:
    body = {"id": "k1", "object": "api_key", "raw_key": "dk_live_x", "warning": "..."}
    client, _ = _client(_Response(201, body))
    assert client.keys.create(name="Checkout server") == body


def test_invoice_pdf_bytes() -> None:
    client, s = _client(_Response(200, b"%PDF invoice", "application/pdf"))
    assert client.invoices.get_pdf("inv-1") == b"%PDF invoice"
    assert _route(s.calls[0]) == ("GET", "/account/invoices/inv-1/pdf")


# ─── Webhook management ──────────────────────────────────────────────────────


def test_webhook_paths_and_bodies() -> None:
    client, s = _client(_Response(200, {"object": "list", "data": []}))
    client.webhooks.create("https://example.ng/hook", ["delivery.completed"], description="prod")
    client.webhooks.list()
    client.webhooks.update("w1", is_active=False)
    client.webhooks.test("w1")
    client.webhooks.get_deliveries("w1", status="failed")
    client.webhooks.list_events()
    client.webhooks.delete("w1")
    assert [_route(c) for c in s.calls] == [
        ("POST", "/account/webhooks"),
        ("GET", "/account/webhooks"),
        ("PUT", "/account/webhooks/w1"),
        ("POST", "/account/webhooks/w1/test"),
        ("GET", "/account/webhooks/w1/deliveries"),
        ("GET", "/webhook-events"),
        ("DELETE", "/account/webhooks/w1"),
    ]
    assert s.calls[0]["json"] == {
        "url": "https://example.ng/hook", "events": ["delivery.completed"], "description": "prod",
    }
    assert s.calls[2]["json"] == {"is_active": False}
    assert s.calls[4]["params"] == {"limit": 50, "offset": 0, "status": "failed"}


# ─── Errors ──────────────────────────────────────────────────────────────────


def test_error_carries_status_code_message_request_id_and_details() -> None:
    slots = [{"object": "redelivery_slot", "starts_at": "a", "ends_at": "b"}]
    client, _ = _client(_Response(
        422,
        {"error": {
            "code": "invalid_slot",
            "message": "That slot is not available; choose one of available_slots",
            "request_id": "req_body",
            "available_slots": slots,
        }},
        headers={"X-Request-Id": "req_header"},
    ))
    with pytest.raises(DockApiError) as info:
        client.deliveries.reschedule("d1", "2026-09-30T08:00:00Z")
    exc = info.value
    assert exc.status == 422 and exc.status_code == 422
    assert exc.code == "invalid_slot"
    assert exc.message == str(exc) == "That slot is not available; choose one of available_slots"
    assert exc.request_id == "req_body"  # body wins over header
    assert exc.details == {"available_slots": slots}
    assert "req_body" in repr(exc)


def test_error_request_id_falls_back_to_header() -> None:
    client, _ = _client(_Response(502, b"<html>Bad gateway</html>", "text/html",
                                  headers={"x-request-id": "req_hdr"}))
    with pytest.raises(DockApiError) as info:
        client.deliveries.cancel("d1")  # POST without key: not retried
    exc = info.value
    assert (exc.status, exc.code, exc.request_id) == (502, None, "req_hdr")
    assert exc.message == "stub" and exc.details == {}


def test_mark_ready_posts_empty_body() -> None:
    client, s = _client(_Response(200, {"id": "d1", "status": "created"}))
    assert client.deliveries.mark_ready("d1")["status"] == "created"
    assert _route(s.calls[0]) == ("POST", "/deliveries/d1/ready")
    assert s.calls[0]["json"] == {}
    assert s.calls[0]["headers"] == {}


def test_create_held_sends_ready_for_pickup_false() -> None:
    client, s = _client(_Response(201, {"id": "d1", "status": "awaiting_ready"}))
    client.deliveries.create(
        origin={"address": "a", "lat": 1, "lng": 2, "contact_name": "n", "contact_phone": "p"},
        destination={"address": "b", "lat": 3, "lng": 4},
        package={"type": "small"},
        recipient={"name": "r", "phone": "p"},
        ready_for_pickup=False,
    )
    assert s.calls[0]["json"]["ready_for_pickup"] is False


def test_cancel_conflict_code() -> None:
    client, _ = _client(_Response(409, {"error": {
        "code": "cannot_cancel",
        "message": "A delivery that is picked_up cannot be cancelled: a rider is already on it.",
        "request_id": "req_1",
    }}))
    with pytest.raises(DockApiError) as info:
        client.deliveries.cancel("d1")
    assert info.value.code == "cannot_cancel" and info.value.request_id == "req_1"


def test_network_error_has_status_zero() -> None:
    import requests

    client, s = _client()

    def boom(**_: Any) -> Any:
        raise requests.exceptions.ConnectionError("no route")

    s.request = boom  # type: ignore[method-assign]
    with pytest.raises(DockApiError) as info:
        client.deliveries.retrieve("d1")
    assert info.value.status == 0 and info.value.code is None and info.value.request_id is None


def test_post_without_idempotency_key_is_not_retried_on_500() -> None:
    client, s = _client(_Response(500, {"error": {"code": "internal_error", "message": "boom"}}))
    with pytest.raises(DockApiError):
        client.deliveries.create(recipient=RECIPIENT, origin=ORIGIN, destination=DESTINATION,
                                 package={"type": "small"})
    assert len(s.calls) == 1


def test_post_with_idempotency_key_is_retried_on_500(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("dock._http.time.sleep", lambda _s: None)
    client, s = _client(
        _Response(500, {"error": {"code": "internal_error", "message": "boom"}}),
        _Response(201, {"id": "d1"}),
    )
    delivery = client.deliveries.create(recipient=RECIPIENT, origin=ORIGIN, destination=DESTINATION,
                                        package={"type": "small"}, idempotency_key="k1")
    assert delivery == {"id": "d1"}
    assert len(s.calls) == 2
    assert all(c["headers"] == {"Idempotency-Key": "k1"} for c in s.calls)


# ─── Webhook signatures ──────────────────────────────────────────────────────

SECRET = "whsec_test"
ENVELOPE = {
    "id": "evt_1",
    "type": "delivery.completed",
    "api_version": "2026-09-28",
    "created_at": "2026-09-29T12:00:00.000Z",
    "data": {"object": {"id": "d1", "object": "delivery", "status": "completed"}},
}


def _sign(body: str, t: int, secret: str = SECRET) -> str:
    v1 = hmac.new(secret.encode(), f"{t}.{body}".encode(), hashlib.sha256).hexdigest()
    return f"t={t},v1={v1}"


def test_construct_event_valid_returns_envelope() -> None:
    body = json.dumps(ENVELOPE)
    header = _sign(body, int(time.time()))
    assert construct_event(body, header, SECRET) == ENVELOPE
    assert construct_event(body.encode(), header, SECRET) == ENVELOPE
    assert WebhooksResource.construct_event(body, header, SECRET)["type"] == "delivery.completed"
    assert verify_signature(body, header, SECRET)
    assert WebhooksResource.verify_signature(body, header, SECRET)


def test_construct_event_rejects_tampered_body_and_wrong_secret() -> None:
    body = json.dumps(ENVELOPE)
    header = _sign(body, int(time.time()))
    tampered = body.replace("completed", "cancelled")
    with pytest.raises(WebhookSignatureError, match="does not match"):
        construct_event(tampered, header, SECRET)
    with pytest.raises(WebhookSignatureError):
        construct_event(body, header, "whsec_other")
    assert not verify_signature(tampered, header, SECRET)


def test_construct_event_rejects_stale_and_future_timestamps() -> None:
    body = json.dumps(ENVELOPE)
    now = int(time.time())
    stale = _sign(body, now - 600)
    with pytest.raises(WebhookSignatureError, match="tolerance"):
        construct_event(body, stale, SECRET)
    with pytest.raises(WebhookSignatureError, match="tolerance"):
        construct_event(body, _sign(body, now + 600), SECRET)
    assert not verify_signature(body, stale, SECRET)
    # A wider window, or tolerance=0, accepts it
    assert construct_event(body, stale, SECRET, tolerance=900) == ENVELOPE
    assert construct_event(body, stale, SECRET, tolerance=0) == ENVELOPE


@pytest.mark.parametrize("header", [None, "", "garbage", "t=abc,v1=00", "v1=00", "t=123"])
def test_construct_event_rejects_missing_or_malformed_header(header: str | None) -> None:
    body = json.dumps(ENVELOPE)
    with pytest.raises(WebhookSignatureError):
        construct_event(body, header, SECRET)
    assert not verify_signature(body, header, SECRET)


def test_construct_event_rejects_signed_non_event_body() -> None:
    now = int(time.time())
    for body in ("not json", json.dumps([1, 2]), json.dumps({"id": "evt_1"})):
        with pytest.raises(WebhookSignatureError):
            construct_event(body, _sign(body, now), SECRET)


def test_non_ascii_signature_is_rejected_not_raised() -> None:
    body = json.dumps(ENVELOPE)
    assert not verify_signature(body, f"t={int(time.time())},v1=éé", SECRET)


def test_requests_go_to_bayanddock_for_live_and_sandbox_keys_unless_base_url_is_given() -> None:
    for client in (DockClient("dk_live_abc"), DockClient("dk_sandbox_abc", sandbox=True)):
        session = _Session([_Response(200, {})])
        client._http._session = session  # type: ignore[assignment]
        client.wallet.get_balance()
        assert session.calls[0]["url"] == "https://api.bayanddock.com/v1/wallet/balance"
    assert repr(DockClient("dk_live_abc", base_url=BASE)) == f"DockClient(base_url={BASE!r})"


def test_sandbox_mode_accepts_dock_and_pre_rename_sandbox_keys() -> None:
    dock.DockClient("dk_sandbox_abc", sandbox=True)
    dock.DockClient("dp_sandbox_abc", sandbox=True)  # issued before the Dock rename
    with pytest.raises(ValueError):
        dock.DockClient("dk_live_abc", sandbox=True)
