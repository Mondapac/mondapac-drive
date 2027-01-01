<?php
// Just enough of WordPress and WooCommerce to run the glue code.
define('ABSPATH', __DIR__);
define('DAY_IN_SECONDS', 86400);
$GLOBALS['wp'] = ['options' => [], 'transients' => [], 'orders' => [], 'http' => [], 'requests' => [], 'scheduled' => [], 'rates' => []];

function get_option($name, $default = false) { return $GLOBALS['wp']['options'][$name] ?? $default; }
function get_transient($key) { return $GLOBALS['wp']['transients'][$key] ?? false; }
function set_transient($key, $value, $ttl = 0) { $GLOBALS['wp']['transients'][$key] = $value; }
function home_url() { return 'https://store.example'; }
function rest_url($path) { return home_url() . '/wp-json/' . $path; }
function wc_get_order($id) { return $GLOBALS['wp']['orders'][$id] ?? false; }
function wc_get_weight($weight, $unit) { return (float) $weight * 1000; }
function wc_get_order_statuses() { return ['wc-processing' => 'Processing']; }
function get_woocommerce_currency() { return $GLOBALS['wp']['currency']; }
function wp_json_encode($value) { return json_encode($value); }
function wp_unslash($value) { return $value; }
function absint($value) { return abs((int) $value); }
function __($text) { return $text; }
function add_action() {}
function add_filter() {}
function is_wp_error($value) { return $value === null; }
function wp_remote_request($url, $args)
{
    $GLOBALS['wp']['requests'][] = [$args['method'], $url, $args];
    return array_shift($GLOBALS['wp']['http']);
}
function wp_remote_retrieve_response_code($response) { return $response[0]; }
function wp_remote_retrieve_body($response) { return $response[1]; }
function as_schedule_single_action($time, $hook, $args) { $GLOBALS['wp']['scheduled'][] = [$hook, $args]; }

class WP_REST_Response
{
    public function __construct(public $data = null, public int $status = 200) {}
}

class WC_Shipping_Method
{
    public $id; public $instance_id; public $method_title; public $method_description;
    public $supports; public $title; public $form_fields = []; public $instance_form_fields = [];
    public function init_settings() {}
    public function get_instance_option($key, $default = '') { return $default; }
    public function get_option($key, $default = '') { return MDD_Plugin::settings()[$key] ?? $default; }
    public function get_rate_id() { return $this->id . ':1'; }
    public function add_rate($rate) { $GLOBALS['wp']['rates'][] = $rate; }
}

class Fake_Order
{
    public array $meta = [];
    public array $notes = [];
    public string $status = 'processing';
    public function __construct(private int $id) {}
    public function get_id() { return $this->id; }
    public function get_meta($key) { return $this->meta[$key] ?? ''; }
    public function update_meta_data($key, $value) { $this->meta[$key] = $value; }
    public function save() {}
    public function add_order_note($note) { $this->notes[] = $note; }
    public function has_status($status) { return $this->status === $status; }
    public function has_shipping_method($id) { return true; }
    public function get_items() { return []; }
    public function get_shipping_address_1() { return '2 Other Road'; }
    public function get_shipping_address_2() { return ''; }
    public function get_shipping_first_name() { return 'Recipient'; }
    public function get_shipping_last_name() { return 'Person'; }
    public function get_shipping_city() { return 'Town'; }
    public function get_shipping_state() { return ''; }
    public function get_shipping_postcode() { return '4001'; }
    public function get_shipping_phone() { return ''; }
    public function get_billing_phone() { return '(07) 3000-0000'; }
    public function get_customer_note() { return ''; }
}
