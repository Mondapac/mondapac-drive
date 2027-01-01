<?php
/** The WordPress glue: settings, orders, admin and the Drive webhook route. */
defined('ABSPATH') || exit;

final class MDD_Plugin
{
    public const METHOD_ID = 'mondapac_drive';
    private const MAX_ATTEMPTS = 6;

    public static function boot(): void
    {
        add_filter('woocommerce_shipping_methods', static function (array $methods): array {
            require_once __DIR__ . '/class-mdd-shipping-method.php';
            $methods[self::METHOD_ID] = 'MDD_Shipping_Method';
            return $methods;
        });
        add_action('woocommerce_order_status_changed', [self::class, 'status_changed'], 10, 4);
        add_action('mdd_book_order', [self::class, 'book'], 10, 2);
        add_action('mdd_cancel_order', [self::class, 'cancel'], 10, 2);
        add_filter('woocommerce_order_actions', static function (array $actions): array {
            $actions['mdd_book'] = __('Book Mondapac Drive delivery', 'mondapac-drive-shipping');
            return $actions;
        });
        add_action('woocommerce_order_action_mdd_book', static function ($order): void {
            self::book($order->get_id());
        });
        add_action('woocommerce_admin_order_data_after_shipping_address', [self::class, 'admin_panel']);
        add_action('rest_api_init', static function (): void {
            register_rest_route('mondapac-drive/v1', '/webhook', [
                'methods' => 'POST',
                'callback' => [self::class, 'webhook'],
                // The signature over the raw body is the authentication.
                'permission_callback' => '__return_true',
            ]);
        });
    }

    public static function settings(): array
    {
        $saved = get_option('woocommerce_' . self::METHOD_ID . '_settings', []);
        return (is_array($saved) ? $saved : []) + [
            'base_url' => '', 'api_key' => '', 'market_id' => '', 'currency' => '',
            'webhook_secret' => '', 'pickup_address' => '', 'pickup_postcode' => '',
            'pickup_contact_name' => '', 'pickup_contact_phone' => '', 'pickup_notes' => '',
            'parcel_weight_grams' => '2000', 'parcel_volume_litres' => '10',
            'temperature' => 'ambient', 'mode' => 'on_demand', 'lead_minutes' => '120',
            'window_minutes' => '120', 'vehicle' => '', 'trigger_status' => 'processing',
            'reference_prefix' => 'wc-', 'book_all' => 'no', 'rate_tax' => 'included',
        ];
    }

    public static function client(array $settings, int $timeout = 5): MDD_Client
    {
        $transport = static function (string $method, string $url, array $headers, ?string $body, int $timeout): array {
            $response = wp_remote_request($url, [
                'method' => $method,
                'headers' => $headers,
                'body' => $body,
                'timeout' => $timeout,
                'redirection' => 0,
            ]);
            if (is_wp_error($response)) {
                throw new RuntimeException('network');
            }
            return [
                'status' => (int) wp_remote_retrieve_response_code($response),
                'body' => (string) wp_remote_retrieve_body($response),
            ];
        };
        return new MDD_Client(
            (string) $settings['base_url'],
            (string) $settings['api_key'],
            (string) $settings['market_id'],
            $transport,
            $timeout
        );
    }

    public static function status_changed($order_id, $from, $to, $order): void
    {
        if ($to === 'cancelled') {
            self::later('mdd_cancel_order', (int) $order_id, 1, 0);
            return;
        }
        $settings = self::settings();
        if ($to !== preg_replace('/^wc-/', '', $settings['trigger_status'])) {
            return;
        }
        if ($settings['book_all'] !== 'yes' && !$order->has_shipping_method(self::METHOD_ID)) {
            return;
        }
        self::later('mdd_book_order', (int) $order_id, 1, 0);
    }

    /** Off the customer's request when Action Scheduler (part of WooCommerce) is there. */
    private static function later(string $hook, int $order_id, int $attempt, int $delay): void
    {
        if (function_exists('as_schedule_single_action')) {
            as_schedule_single_action(time() + $delay, $hook, [$order_id, $attempt], 'mondapac-drive');
        } elseif ($delay === 0) {
            $hook === 'mdd_book_order' ? self::book($order_id, $attempt) : self::cancel($order_id, $attempt);
        }
    }

    public static function book($order_id, $attempt = 1): void
    {
        $order = wc_get_order($order_id);
        if (!$order || $order->get_meta('_mdd_delivery_id') !== '' || $order->has_status('cancelled')) {
            return;
        }
        $settings = self::settings();
        $body = MDD_Payload::delivery(
            $settings,
            MDD_Payload::reference($settings['reference_prefix'], $order->get_id()),
            self::recipient($order),
            self::weight_grams($order->get_items()),
            time()
        );
        if ($body === null) {
            $order->add_order_note('Mondapac Drive: not booked. Name, phone, address and postcode are required.');
            return;
        }
        // Saved before the call, so a webhook that overtakes the answer is accepted.
        $order->update_meta_data('_mdd_booking_started', '1');
        $order->save();
        try {
            $client = self::client($settings, 10);
            $delivery = $client->create_delivery($body, MDD_Payload::idempotency_key(home_url(), $order->get_id()));
        } catch (InvalidArgumentException $error) {
            $order->add_order_note('Mondapac Drive: not booked. Check the plugin settings.');
            return;
        } catch (MDD_Api_Exception $error) {
            $order->add_order_note(sprintf('Mondapac Drive: booking failed (%d %s).', $error->status, $error->problem));
            if ($error->retryable() && $attempt < self::MAX_ATTEMPTS) {
                self::later('mdd_book_order', $order->get_id(), $attempt + 1, 60 * 2 ** $attempt);
            }
            return;
        }
        $order = wc_get_order($order_id);
        $order->update_meta_data('_mdd_delivery_id', $delivery['id']);
        $order->update_meta_data('_mdd_status', (string) ($delivery['status'] ?? ''));
        self::store_tracking($order, $client, $delivery['id']);
        $order->add_order_note('Mondapac Drive: delivery booked.');
        $order->save();
        // Cancelled while the booking was under way.
        if ($order->has_status('cancelled')) {
            self::cancel($order->get_id());
        }
    }

    private static function store_tracking($order, MDD_Client $client, string $delivery_id): void
    {
        try {
            $tracking = $client->tracking($delivery_id);
            $order->update_meta_data('_mdd_tracking_url', (string) ($tracking['url'] ?? ''));
        } catch (MDD_Api_Exception $error) {
            // Not tracked yet or unreachable: the next webhook asks again.
        }
    }

    public static function cancel($order_id, $attempt = 1): void
    {
        $order = wc_get_order($order_id);
        $delivery_id = $order ? (string) $order->get_meta('_mdd_delivery_id') : '';
        if ($delivery_id === '' || $order->get_meta('_mdd_status') === 'CANCELLED') {
            return;
        }
        try {
            self::client(self::settings(), 10)->cancel_delivery($delivery_id, 'Store order cancelled');
            $order->update_meta_data('_mdd_status', 'CANCELLED');
            $order->add_order_note('Mondapac Drive: delivery cancelled.');
            $order->save();
        } catch (InvalidArgumentException $error) {
            $order->add_order_note('Mondapac Drive: not cancelled. Check the plugin settings.');
        } catch (MDD_Api_Exception $error) {
            $order->add_order_note(sprintf('Mondapac Drive: cancellation failed (%d %s).', $error->status, $error->problem));
            if ($error->retryable() && $attempt < self::MAX_ATTEMPTS) {
                self::later('mdd_cancel_order', $order->get_id(), $attempt + 1, 60 * 2 ** $attempt);
            }
        }
    }

    public static function recipient($order): array
    {
        $type = $order->get_shipping_address_1() !== '' ? 'shipping' : 'billing';
        $get = static fn (string $field): string => (string) $order->{"get_{$type}_{$field}"}();
        return [
            'name' => trim($get('first_name') . ' ' . $get('last_name')),
            'phone' => (string) ($order->get_shipping_phone() ?: $order->get_billing_phone()),
            'address' => implode(', ', array_filter([$get('address_1'), $get('address_2'), $get('city'), $get('state')])),
            'postcode' => $get('postcode'),
            'notes' => (string) $order->get_customer_note(),
        ];
    }

    /** Total weight of order items or cart lines; null when any weight is unknown. */
    public static function weight_grams(array $lines): ?int
    {
        $grams = 0;
        foreach ($lines as $line) {
            $product = is_array($line) ? ($line['data'] ?? null) : $line->get_product();
            $quantity = is_array($line) ? (int) $line['quantity'] : (int) $line->get_quantity();
            if ($product && $product->is_virtual()) {
                continue;
            }
            if (!$product || !is_numeric($product->get_weight())) {
                return null;
            }
            $grams += (int) ceil((float) wc_get_weight($product->get_weight(), 'g')) * $quantity;
        }
        return $grams > 0 ? $grams : null;
    }

    public static function admin_panel($order): void
    {
        $id = (string) $order->get_meta('_mdd_delivery_id');
        if ($id === '') {
            return;
        }
        echo '<p><strong>Mondapac Drive</strong><br>' . esc_html($id)
            . '<br>' . esc_html((string) $order->get_meta('_mdd_status'));
        $url = (string) $order->get_meta('_mdd_tracking_url');
        if ($url !== '') {
            echo '<br><a href="' . esc_url($url) . '" target="_blank" rel="noopener noreferrer">'
                . esc_html__('Track delivery', 'mondapac-drive-shipping') . '</a>';
        }
        echo '</p>';
    }

    public static function webhook($request): WP_REST_Response
    {
        $settings = self::settings();
        $raw = (string) $request->get_body();
        $verified = MDD_Signature::verify(
            (string) $settings['webhook_secret'],
            (string) $request->get_header('drive_timestamp'),
            (string) $request->get_header('drive_signature'),
            $raw,
            time()
        );
        if (!$verified) {
            return new WP_REST_Response(null, 401);
        }
        $event = json_decode($raw, true);
        $data = $event['data'] ?? null;
        // The signed id and the deduplication header must agree.
        if (!is_array($data) || !is_string($event['id'] ?? null)
            || $event['id'] !== (string) $request->get_header('drive_event_id')) {
            return new WP_REST_Response(null, 400);
        }
        $seen = 'mdd_evt_' . md5($event['id']);
        if (get_transient($seen)) {
            return new WP_REST_Response(['duplicate' => true], 200);
        }
        $order_id = MDD_Payload::order_id($settings['reference_prefix'], (string) ($data['externalReference'] ?? ''));
        $order = $order_id === null ? null : wc_get_order($order_id);
        $known = $order ? (string) $order->get_meta('_mdd_delivery_id') : '';
        $delivery_id = (string) ($data['deliveryId'] ?? '');
        // Another channel of the same merchant, or a delivery this order does not have.
        if (!$order || $delivery_id === '' || ($known !== '' && $known !== $delivery_id)
            || ($known === '' && $order->get_meta('_mdd_booking_started') !== '1')) {
            return new WP_REST_Response(['ignored' => true], 200);
        }
        $occurred = strtotime((string) ($event['occurredAt'] ?? '')) ?: 0;
        if ($occurred >= (int) $order->get_meta('_mdd_last_event_at')) {
            $status = preg_replace('/[^A-Z_]/', '', (string) ($data['status'] ?? ''));
            $order->update_meta_data('_mdd_delivery_id', $delivery_id);
            $order->update_meta_data('_mdd_status', $status);
            $order->update_meta_data('_mdd_last_event_at', (string) $occurred);
            if ((string) $order->get_meta('_mdd_tracking_url') === '' && $status !== 'CANCELLED') {
                try {
                    self::store_tracking($order, self::client($settings), $delivery_id);
                } catch (InvalidArgumentException $error) {
                    // Settings incomplete: the status is still recorded.
                }
            }
            $order->add_order_note('Mondapac Drive: ' . $status);
            $order->save();
        }
        set_transient($seen, 1, 7 * DAY_IN_SECONDS);
        return new WP_REST_Response([], 200);
    }
}
