<?php

/**
 * A stand-in for the Dock API, run by client_test.php with PHP's built-in web
 * server. It answers with the request it received, or with the response named
 * by the first path segment.
 */

declare(strict_types=1);

header('Content-Type: application/json');
header('X-Request-Id: req_header');

$path = (string) parse_url((string) $_SERVER['REQUEST_URI'], PHP_URL_PATH);

/** Requests seen so far on a path, this one included. */
$count = static function () use ($path): int {
    $file = getenv('DOCK_TEST_STATE') . '/' . sha1($path);
    $seen = (is_file($file) ? (int) file_get_contents($file) : 0) + 1;
    file_put_contents($file, (string) $seen);
    return $seen;
};

$fail = static function (int $status, string $code, array $extra = []): void {
    http_response_code($status);
    echo json_encode(['error' => ['code' => $code, 'message' => "Refused: {$code}"] + $extra]);
};

switch (explode('/', $path)[1] ?? '') {
    case 'conflict':
        $fail(409, 'cannot_cancel', ['request_id' => 'req_body', 'status' => 'en_route']);
        break;
    case 'limited': // refused once, then served
        if ($count() === 1) {
            header('Retry-After: 0');
            $fail(429, 'rate_limited');
            break;
        }
        echo json_encode(['attempts' => 2]);
        break;
    case 'quota':
        $fail(429, 'limit_reached', ['seen' => $count()]);
        break;
    case 'broken':
        $fail(500, 'internal_error', ['seen' => $count()]);
        break;
    case 'html':
        echo '<html></html>';
        break;
    default:
        echo json_encode([
            'method'  => $_SERVER['REQUEST_METHOD'],
            'path'    => $path,
            'query'   => $_GET,
            'body'    => file_get_contents('php://input'),
            'headers' => array_change_key_case(getallheaders(), CASE_LOWER),
        ]);
}
