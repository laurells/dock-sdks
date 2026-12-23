<?php

declare(strict_types=1);

namespace Dock\Exceptions;

/**
 * Base exception for all Dock SDK errors, and the type thrown for network,
 * cURL and response-decoding failures.
 *
 * Catch this to handle any Dock-related error, including
 * {@see DockApiException}.
 */
class DockException extends \RuntimeException
{
}
