<?php

/**
 * Tests for the PHP SDK, with no test framework to install:
 *
 *     php php/tests/client_test.php
 *
 * Requests go to server.php on a local port, so nothing reaches Dock.
 */

declare(strict_types=1);

error_reporting(E_ALL);
set_error_handler(static function (int $level, string $message, string $file, int $line): bool {
    if ((error_reporting() & $level) === 0) {
        return false; // silenced with @
    }
    throw new ErrorException($message, 0, $level, $file, $line); // a deprecation fails the tests too
});

spl_autoload_register(static function (string $class): void {
    if (strncmp($class, 'Dock\\', 5) === 0) {
        require __DIR__ . '/../src/' . str_replace('\\', '/', substr($class, 5)) . '.php';
    }
});

use Dock\DockClient;
use Dock\Exceptions\DockApiException;
use Dock\Exceptions\DockException;
use Dock\Exceptions\WebhookSignatureException;
use Dock\HttpClient;
use Dock\Resources\Webhooks;

function same($expected, $actual, string $what = 'value'): void
{
    if ($expected !== $actual) {
        throw new RuntimeException("{$what}: expected " . var_export($expected, true) . ', got ' . var_export($actual, true));
    }
}

function throws(string $class, callable $call): Throwable
{
    try {
        $call();
    } catch (Throwable $e) {
        if ($e instanceof $class) {
            return $e;
        }
        throw $e;
    }
    throw new RuntimeException("expected {$class}, nothing was thrown");
}

// ── The local API ────────────────────────────────────────────────────────────

$socket = stream_socket_server('tcp://127.0.0.1:0');
$host   = stream_socket_get_name($socket, false);
fclose($socket);

$state = sys_get_temp_dir() . '/dock-sdk-' . bin2hex(random_bytes(6));
mkdir($state);
putenv("DOCK_TEST_STATE={$state}");

$pipes  = [];
$server = proc_open(
    [PHP_BINARY, '-S', $host, __DIR__ . '/server.php'],
    [['file', '/dev/null', 'r'], ['file', "{$state}/server.log", 'w'], ['file', "{$state}/server.log", 'a']],
    $pipes
);
register_shutdown_function(static function () use ($server, $state): void {
    proc_terminate($server);
    proc_close($server);
    array_map('unlink', glob("{$state}/*") ?: []);
    rmdir($state);
});
for ($i = 0; ; $i++) {
    $open = @stream_socket_client("tcp://{$host}", $errno, $error, 1);
    if ($open !== false) {
        fclose($open);
        break;
    }
    if ($i === 100) {
        fwrite(STDERR, "The test server did not start: {$error}\n");
        exit(1);
    }
    usleep(50000);
}

$url    = "http://{$host}";
$client = new DockClient('dk_sandbox_test', ['baseUrl' => $url . '/v1', 'sandbox' => true]);

// ── Tests ────────────────────────────────────────────────────────────────────

$tests = [];

$tests['the default host is the live API, for both kinds of key'] = static function (): void {
    same('https://api.bayanddock.com/v1', (new DockClient('dk_live_x'))->getBaseUrl());
    same('https://api.bayanddock.com/v1', (new DockClient('dk_sandbox_x', ['sandbox' => true]))->getBaseUrl());
};

$tests['sandbox refuses a key that is not a sandbox key, and an empty key is refused'] = static function (): void {
    throws(InvalidArgumentException::class, static function (): void {
        new DockClient('dk_live_x', ['sandbox' => true]);
    });
    throws(InvalidArgumentException::class, static function (): void {
        new DockClient(' ');
    });
};

$tests['create posts JSON with the key, the SDK version and the idempotency key'] = static function () use ($client): void {
    $sent = $client->deliveries->create(['package' => ['type' => 'small']], 'ORD-1');
    same('POST', $sent['method']);
    same('/v1/deliveries', $sent['path']);
    same('{"package":{"type":"small"}}', $sent['body']);
    same('Bearer dk_sandbox_test', $sent['headers']['authorization']);
    same('application/json', $sent['headers']['content-type']);
    same('ORD-1', $sent['headers']['idempotency-key']);
    same('php/' . HttpClient::VERSION, $sent['headers']['x-dock-sdk']);
};

$tests['a POST with nothing to send carries an empty JSON object'] = static function () use ($client): void {
    $sent = $client->deliveries->markReady('d1');
    same('/v1/deliveries/d1/ready', $sent['path']);
    same('{}', $sent['body']);
};

$tests['list sends its filters as the query'] = static function () use ($client): void {
    $sent = $client->deliveries->list(['status' => 'en_route', 'limit' => 5]);
    same('GET', $sent['method']);
    same(['status' => 'en_route', 'limit' => '5'], $sent['query']);
};

$tests['an id cannot change the path of a request'] = static function () use ($client): void {
    same('/v1/deliveries/..%2Fwallet%3Fa', $client->deliveries->retrieve('../wallet?a')['path']);
};

$tests['a refusal becomes a DockApiException with the error as sent'] = static function () use ($url): void {
    $http = new HttpClient($url, 'dk_sandbox_test');
    $e    = throws(DockApiException::class, static function () use ($http): void {
        $http->request('POST', '/conflict');
    });
    same(409, $e->getStatusCode());
    same('cannot_cancel', $e->getErrorCode());
    same('Refused: cannot_cancel', $e->getMessage());
    same('req_body', $e->getRequestId());
    same(['status' => 'en_route'], $e->getDetails());
};

$tests['rate_limited is retried, limit_reached is not'] = static function () use ($url): void {
    $http = new HttpClient($url, 'dk_sandbox_test');
    same(['attempts' => 2], $http->request('POST', '/limited'));
    $e = throws(DockApiException::class, static function () use ($http): void {
        $http->request('GET', '/quota');
    });
    same(['seen' => 1], $e->getDetails());
    same('req_header', $e->getRequestId());
};

$tests['a POST without an idempotency key is never repeated after a 500'] = static function () use ($url): void {
    $e = throws(DockApiException::class, static function () use ($url): void {
        (new HttpClient($url, 'dk_sandbox_test'))->request('POST', '/broken');
    });
    same(['seen' => 1], $e->getDetails());
};

$tests['a body that is not JSON is an error'] = static function () use ($url): void {
    throws(DockException::class, static function () use ($url): void {
        (new HttpClient($url, 'dk_sandbox_test'))->request('GET', '/html');
    });
};

$tests['webhooks: a good signature is accepted; a forged, stale or missing one is not'] = static function (): void {
    $body = '{"id":"evt_1","type":"delivery.completed","data":{"object":{"id":"d1"}}}';
    $sign = static function (int $time, string $secret) use ($body): string {
        return "t={$time},v1=" . hash_hmac('sha256', "{$time}.{$body}", $secret);
    };
    same('d1', Webhooks::constructEvent($body, $sign(time(), 'whsec_test'), 'whsec_test')['data']['object']['id']);
    foreach ([$sign(time(), 'other'), $sign(time() - 301, 'whsec_test'), 'nonsense', null] as $header) {
        throws(WebhookSignatureException::class, static function () use ($body, $header): void {
            Webhooks::constructEvent($body, $header, 'whsec_test');
        });
        same(false, Webhooks::verifySignature($body, $header, 'whsec_test'));
    }
    same(false, Webhooks::verifySignature($body . ' ', $sign(time(), 'whsec_test'), 'whsec_test'));
};

$failed = 0;
foreach ($tests as $name => $test) {
    try {
        $test();
        echo "ok   {$name}\n";
    } catch (Throwable $e) {
        $failed++;
        echo "FAIL {$name}\n     {$e->getMessage()} ({$e->getFile()}:{$e->getLine()})\n";
    }
}
echo count($tests) - $failed, ' of ', count($tests), " passed\n";
exit($failed === 0 ? 0 : 1);
