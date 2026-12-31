<?php
defined('ABSPATH') || exit;

final class MDD_Shipping_Method extends WC_Shipping_Method
{
    public function __construct($instance_id = 0)
    {
        $this->id = MDD_Plugin::METHOD_ID;
        $this->instance_id = absint($instance_id);
        $this->method_title = __('Mondapac Drive', 'mondapac-drive-shipping');
        $this->method_description = __('Local courier delivery priced by Mondapac Drive.', 'mondapac-drive-shipping');
        $this->supports = ['shipping-zones', 'instance-settings', 'settings'];
        $this->instance_form_fields = [
            'title' => ['title' => 'Title', 'type' => 'text', 'default' => 'Mondapac Drive'],
        ];
        $this->init_form_fields();
        $this->init_settings();
        $this->title = $this->get_instance_option('title', 'Mondapac Drive');
        add_action('woocommerce_update_options_shipping_' . $this->id, [$this, 'process_admin_options']);
    }

    public function init_form_fields()
    {
        $text = static fn (string $title, string $default = '', string $description = ''): array =>
            ['title' => $title, 'type' => 'text', 'default' => $default, 'description' => $description];
        $select = static fn (string $title, array $options, string $default): array =>
            ['title' => $title, 'type' => 'select', 'options' => $options, 'default' => $default];
        $same = static fn (array $values): array => array_combine($values, $values);
        $this->form_fields = [
            'base_url' => $text('Drive API base URL', '', 'https://...'),
            'api_key' => ['title' => 'Merchant API key', 'type' => 'mdd_secret', 'default' => ''],
            'market_id' => $text('Market id'),
            'currency' => $text('Currency (ISO 4217)', '', 'Must equal the store currency.'),
            'webhook_secret' => [
                'title' => 'Webhook secret', 'type' => 'mdd_secret', 'default' => '',
                'description' => 'Webhook URL: ' . rest_url('mondapac-drive/v1/webhook'),
            ],
            'pickup_address' => $text('Pickup address'),
            'pickup_postcode' => $text('Pickup postcode'),
            'pickup_contact_name' => $text('Pickup contact name'),
            'pickup_contact_phone' => $text('Pickup contact phone'),
            'pickup_notes' => $text('Pickup notes'),
            'parcel_weight_grams' => $text('Default parcel weight (g)', '2000'),
            'parcel_volume_litres' => $text('Parcel volume (L)', '10'),
            'temperature' => $select('Temperature', $same(['ambient', 'chilled', 'frozen']), 'ambient'),
            'mode' => $select('Mode', $same(['on_demand', 'scheduled']), 'on_demand'),
            'lead_minutes' => $text('Scheduled: minutes until the window starts', '120'),
            'window_minutes' => $text('Scheduled: window length in minutes', '120'),
            'vehicle' => $select('Vehicle', ['' => 'Any'] + $same(['bicycle', 'motorbike', 'car', 'van']), ''),
            'trigger_status' => $select('Book when the order becomes', wc_get_order_statuses(), 'wc-processing'),
            'book_all' => ['title' => 'Book every order', 'type' => 'checkbox', 'label' => 'Also orders with another shipping method', 'default' => 'no'],
            'reference_prefix' => $text('Order reference prefix', 'wc-', 'Unique per store using the same Drive account.'),
            'rate_tax' => $select('Rate tax', ['included' => 'Charge the Drive total (tax included)', 'woocommerce' => 'Charge total less tax; WooCommerce adds tax'], 'included'),
        ];
    }

    /** A secret is never printed back; an empty field keeps the saved one. */
    public function generate_mdd_secret_html($key, $data)
    {
        $name = $this->get_field_key($key);
        $saved = $this->get_option($key) !== '' ? 'Saved. Leave empty to keep it.' : '';
        return '<tr valign="top"><th scope="row" class="titledesc"><label for="' . esc_attr($name) . '">'
            . esc_html($data['title']) . '</label></th><td class="forminp"><input type="password" class="input-text regular-input" '
            . 'autocomplete="new-password" name="' . esc_attr($name) . '" id="' . esc_attr($name) . '" value="" placeholder="'
            . esc_attr($saved) . '"><p class="description">' . esc_html($data['description'] ?? '') . '</p></td></tr>';
    }

    public function validate_mdd_secret_field($key, $value)
    {
        $value = trim(wp_unslash((string) $value));
        return $value === '' ? $this->get_option($key) : $value;
    }

    public function calculate_shipping($package = [])
    {
        $settings = MDD_Plugin::settings();
        $currency = strtoupper(trim((string) $settings['currency']));
        if ($currency === '' || $currency !== get_woocommerce_currency()) {
            return;
        }
        $body = MDD_Payload::quote(
            $settings,
            (string) ($package['destination']['postcode'] ?? ''),
            MDD_Plugin::weight_grams($package['contents'] ?? []),
            time()
        );
        if ($body === null) {
            return;
        }
        // One cart, one request: the key covers everything the price depends on.
        $key = 'mdd_quote_' . md5((string) wp_json_encode([$settings['base_url'], $settings['market_id'], $body]));
        $quote = get_transient($key);
        try {
            if (!is_array($quote)) {
                $quote = MDD_Plugin::client($settings)->quote($body);
                set_transient($key, $quote, 300);
            }
            if (($quote['total']['currency'] ?? '') !== $currency) {
                return;
            }
            $cost = (string) ($quote['total']['amount'] ?? '');
            $rate = ['id' => $this->get_rate_id(), 'label' => $this->title, 'package' => $package];
            if ($settings['rate_tax'] === 'woocommerce') {
                $cost = (string) (MDD_Money::minor($cost) - MDD_Money::minor($quote['tax']['amount'] ?? null));
            } else {
                $rate['taxes'] = false;
            }
            $rate['cost'] = MDD_Money::to_decimal($cost, $currency);
            $this->add_rate($rate);
        } catch (MDD_Api_Exception | InvalidArgumentException $error) {
            // Outside the area, a timeout or incomplete settings: no Drive rate.
            return;
        }
    }
}
