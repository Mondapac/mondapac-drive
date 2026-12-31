<?php
// php tests/run.php — no PHPUnit, no network.
error_reporting(E_ALL);
set_error_handler(static function ($severity, $message, $file, $line) {
    throw new ErrorException($message, 0, $severity, $file, $line);
});
require __DIR__ . '/stubs.php';
$plugin = __DIR__ . '/../mondapac-drive-shipping';
require $plugin . '/mondapac-drive-shipping.php';
require $plugin . '/includes/class-mdd-shipping-method.php';

$failed = 0;
$count = 0;
function check(string $name, $actual, $expected): void
{
    global $failed, $count;
    $count++;
    if ($actual !== $expected) {
        $failed++;
        echo "FAIL $name\n  expected " . var_export($expected, true) . "\n  actual   " . var_export($actual, true) . "\n";
    }
}
function throws(callable $run): ?Throwable
{
    try {
        $run();
    } catch (Throwable $error) {
        return $error;
    }
    return null;
}

// Money
foreach ([['1234', 'AUD', '12.34'], ['5', 'AUD', '0.05'], ['0', 'USD', '0.00'], ['1234', 'JPY', '1234'],
    ['1234', 'KWD', '1.234'], ['9007199254740993', 'AUD', '90071992547409.93']] as [$minor, $currency, $decimal]) {
    check("money $minor $currency", MDD_Money::to_decimal($minor, $currency), $decimal);
}
foreach (['1.5', '-1', '', '01', "1\n"] as $bad) {
    check('money refuses ' . json_encode($bad), throws(fn () => MDD_Money::minor($bad)) !== null, true);
}

// Signature
$now = 1800000000;
$body = '{"id":"e"}';
$hex = hash_hmac('sha256', "$now.$body", 's');
$verify = fn (string $signature, int $at = 1800000000, string $secret = 's') =>
    MDD_Signature::verify($secret, (string) $now, $signature, $body, $at);
check('signature good', $verify("v1=$hex"), true);
check('signature rotated secret list', $verify('v1=' . str_repeat('0', 64) . ",v1=$hex"), true);
check('signature bad', $verify('v1=' . str_repeat('0', 64)), false);
check('signature other secret', $verify("v1=$hex", $now, 'x'), false);
check('signature other scheme', $verify("v2=$hex"), false);
check('signature at the edge', $verify("v1=$hex", $now + 300), true);
check('signature stale', $verify("v1=$hex", $now + 301), false);
check('signature from the future', $verify("v1=$hex", $now - 301), false);
check('signature without secret', $verify("v1=$hex", $now, ''), false);
check('signature bad timestamp', MDD_Signature::verify('s', '1e9', "v1=$hex", $body, $now), false);

// Keys and references
$key = MDD_Payload::idempotency_key('https://a.example', 7);
check('key is stable', MDD_Payload::idempotency_key('https://a.example', 7), $key);
check('key differs by site', MDD_Payload::idempotency_key('https://b.example', 7) === $key, false);
check('key differs by order', MDD_Payload::idempotency_key('https://a.example', 8) === $key, false);
check('reference round trip', MDD_Payload::order_id('wc-', MDD_Payload::reference('wc-', 42)), 42);
check('foreign reference', MDD_Payload::order_id('wc-', 'shopify-42'), null);

// Client request shape, both markets
foreach ([['AU', '4000'], ['ZZ', 'ZZ1 9']] as [$market, $postcode]) {
    $seen = [];
    $client = new MDD_Client('https://drive.example/', 'mk1_k', $market, function (...$args) use (&$seen) {
        $seen[] = $args;
        return ['status' => 201, 'body' => '{"id":"d-1"}'];
    });
    $client->create_delivery(['a' => 1], 'key-1');
    check("$market request", $seen[0], ['POST', 'https://drive.example/v1/deliveries', [
        'Authorization' => 'Bearer mk1_k', 'x-market-id' => $market,
        'Content-Type' => 'application/json', 'Idempotency-Key' => 'key-1',
    ], '{"a":1}', 5]);
    $client->cancel_delivery('d/1', 'why');
    check("$market cancel", [$seen[1][1], $seen[1][3]], ['https://drive.example/v1/deliveries/d%2F1/cancel', '{"reason":"why"}']);
    $client->tracking('d-1');
    check("$market tracking", [$seen[2][0], $seen[2][1], $seen[2][3]], ['POST', 'https://drive.example/v1/deliveries/d-1/tracking-link', '[]']);
    $client->quote(['b' => 2]);
    check("$market quote path", $seen[3][1], 'https://drive.example/v1/quotes');
}
$problem = new MDD_Client('https://d.example', 'k', 'ZZ', fn () => ['status' => 422, 'body' => '{"code":"area.not-served"}']);
$error = throws(fn () => $problem->quote([]));
check('problem code', [$error->status, $error->problem, $error->retryable()], [422, 'area.not-served', false]);
$slow = new MDD_Client('https://d.example', 'k', 'ZZ', fn () => throw new RuntimeException('timeout'));
$error = throws(fn () => $slow->quote([]));
check('timeout', [$error->status, $error->retryable()], [0, true]);
check('http refused', throws(fn () => new MDD_Client('http://d.example', 'k', 'ZZ', 'strlen')) !== null, true);

// Glue code over stubs, both markets
foreach ([['AU', 'AUD', '4000', '12.95', '11.77'], ['ZZ', 'JPY', 'ZZ1 9', '1295', '1177']] as [$market, $currency, $postcode, $full, $net]) {
    $settings = [
        'base_url' => 'https://drive.example', 'api_key' => 'mk1_k', 'market_id' => $market, 'currency' => $currency,
        'webhook_secret' => 's', 'pickup_address' => '1 Example Street', 'pickup_postcode' => $postcode,
        'pickup_contact_name' => 'Shop', 'pickup_contact_phone' => '+10000000000',
    ];
    $option = 'woocommerce_mondapac_drive_settings';
    $GLOBALS['wp'] = ['options' => [$option => $settings], 'transients' => [], 'orders' => [], 'requests' => [],
        'scheduled' => [], 'rates' => [], 'currency' => $currency, 'http' => []];
    $quote = [200, json_encode(['total' => ['amount' => '1295', 'currency' => $currency], 'tax' => ['amount' => '118', 'currency' => $currency]])];
    $package = ['destination' => ['postcode' => $postcode, 'address' => '2 Other Road'], 'contents' => []];

    $GLOBALS['wp']['http'] = [$quote];
    $method = new MDD_Shipping_Method(1);
    $method->calculate_shipping($package);
    $method->calculate_shipping($package);
    check("$market rate", [$GLOBALS['wp']['rates'][0]['cost'], $GLOBALS['wp']['rates'][0]['taxes']], [$full, false]);
    check("$market quote cached", count($GLOBALS['wp']['requests']), 1);
    check("$market quote has no personal data", str_contains($GLOBALS['wp']['requests'][0][2]['body'], 'Other Road'), false);

    $GLOBALS['wp']['options'][$option]['rate_tax'] = 'woocommerce';
    $method->calculate_shipping($package);
    check("$market rate net of tax", end($GLOBALS['wp']['rates'])['cost'], $net);

    $GLOBALS['wp']['transients'] = [];
    $GLOBALS['wp']['rates'] = [];
    $GLOBALS['wp']['http'] = [[422, '{"code":"area.not-served"}'], null];
    $method->calculate_shipping($package);
    $method->calculate_shipping($package);
    check("$market no rate on refusal or timeout", $GLOBALS['wp']['rates'], []);

    $order = new Fake_Order(7);
    $GLOBALS['wp']['orders'][7] = $order;
    MDD_Plugin::status_changed(7, 'pending', 'processing', $order);
    check("$market booking scheduled", $GLOBALS['wp']['scheduled'], [['mdd_book_order', [7, 1]]]);
    $GLOBALS['wp']['http'] = [null];
    MDD_Plugin::book(7);
    check("$market retry after timeout", end($GLOBALS['wp']['scheduled']), ['mdd_book_order', [7, 2]]);
    $GLOBALS['wp']['requests'] = [];
    $GLOBALS['wp']['http'] = [[201, '{"id":"d-1","status":"DISPATCHING"}'], [200, '{"url":"https://t.example/x"}']];
    MDD_Plugin::book(7, 2);
    MDD_Plugin::book(7, 2);
    check("$market booked once", count($GLOBALS['wp']['requests']), 2);
    $sent = json_decode($GLOBALS['wp']['requests'][0][2]['body'], true);
    check("$market booking body", [$sent['externalReference'], $sent['dropoff']['contactPhone'], $sent['mode']], ['wc-7', '07 30000000', 'on_demand']);
    check("$market booking key", $GLOBALS['wp']['requests'][0][2]['headers']['Idempotency-Key'], MDD_Payload::idempotency_key('https://store.example', 7));
    check("$market meta", [$order->get_meta('_mdd_delivery_id'), $order->get_meta('_mdd_tracking_url')], ['d-1', 'https://t.example/x']);

    $hook = static function (string $id, string $status, string $at, string $secret = 's', string $delivery = 'd-1') {
        $raw = json_encode(['id' => $id, 'type' => 'delivery.status-changed', 'occurredAt' => $at,
            'data' => ['deliveryId' => $delivery, 'externalReference' => 'wc-7', 'status' => $status]]);
        $ts = (string) time();
        return MDD_Plugin::webhook(new class ($raw, ['drive_timestamp' => $ts, 'drive_event_id' => $id,
            'drive_signature' => 'v1=' . hash_hmac('sha256', "$ts.$raw", $secret)]) {
            public function __construct(private string $raw, private array $headers) {}
            public function get_body() { return $this->raw; }
            public function get_header($name) { return $this->headers[$name] ?? null; }
        })->status;
    };
    check("$market webhook bad signature", $hook('e0', 'DELIVERED', '2027-01-01T00:00:00Z', 'x'), 401);
    check("$market webhook", $hook('e1', 'DELIVERED', '2027-01-01T00:00:00Z'), 200);
    $notes = count($order->notes);
    $hook('e1', 'DELIVERED', '2027-01-01T00:00:00Z');
    $hook('e2', 'PICKED_UP', '2026-01-01T00:00:00Z');
    $hook('e3', 'CANCELLED', '2027-02-01T00:00:00Z', 's', 'other');
    check("$market duplicates, old and foreign events ignored", [count($order->notes), $order->get_meta('_mdd_status')], [$notes, 'DELIVERED']);

    $order->update_meta_data('_mdd_status', 'DISPATCHING');
    $order->status = 'cancelled';
    $GLOBALS['wp']['requests'] = [];
    $GLOBALS['wp']['http'] = [[200, '{"id":"d-1"}']];
    MDD_Plugin::cancel(7);
    check("$market cancel", [$GLOBALS['wp']['requests'][0][1], $order->get_meta('_mdd_status')], ['https://drive.example/v1/deliveries/d-1/cancel', 'CANCELLED']);
}

echo $failed === 0 ? "OK $count checks\n" : "$failed of $count checks failed\n";
exit($failed === 0 ? 0 : 1);
