<?php

declare(strict_types=1);

namespace Dock\Exceptions;

/**
 * Thrown by {@see \Dock\Resources\Webhooks::constructEvent()} when an
 * inbound webhook cannot be trusted: the X-Dock-Signature header is
 * missing or malformed, the signature does not match, the timestamp is
 * outside the tolerance, or the body is not a webhook envelope.
 *
 * Answer the request with 400 or 401 and do not act on it.
 */
class WebhookSignatureException extends DockException
{
}
