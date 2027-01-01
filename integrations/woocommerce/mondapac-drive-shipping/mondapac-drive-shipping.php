<?php
/**
 * Plugin Name: Mondapac Drive Shipping
 * Description: Live Mondapac Drive delivery rates, booking and tracking for WooCommerce.
 * Version: 0.1.0
 * Requires PHP: 8.1
 * Requires Plugins: woocommerce
 * License: Proprietary
 * Text Domain: mondapac-drive-shipping
 */
defined('ABSPATH') || exit;

require_once __DIR__ . '/includes/class-mdd-money.php';
require_once __DIR__ . '/includes/class-mdd-signature.php';
require_once __DIR__ . '/includes/class-mdd-client.php';
require_once __DIR__ . '/includes/class-mdd-payload.php';
require_once __DIR__ . '/includes/class-mdd-plugin.php';

add_action('before_woocommerce_init', static function (): void {
    if (class_exists(\Automattic\WooCommerce\Utilities\FeaturesUtil::class)) {
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('custom_order_tables', __FILE__, true);
    }
});
add_action('plugins_loaded', static function (): void {
    if (class_exists('WooCommerce')) {
        MDD_Plugin::boot();
    }
});
