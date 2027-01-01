<?php
/** Request bodies and keys. No WordPress dependency. Quotes carry no personal data. */
final class MDD_Payload
{
    private const POSTCODE = '/^[0-9A-Za-z -]{3,10}$/D';

    public static function idempotency_key(string $site, int $order_id): string
    {
        return 'wc-' . substr(hash('sha256', $site), 0, 16) . '-' . $order_id;
    }

    public static function reference(string $prefix, int $order_id): string
    {
        return $prefix . $order_id;
    }

    /** The order id of one of this store's references, or null. */
    public static function order_id(string $prefix, string $reference): ?int
    {
        $rest = str_starts_with($reference, $prefix) ? substr($reference, strlen($prefix)) : '';
        return preg_match('/^[1-9][0-9]{0,17}$/D', $rest) === 1 ? (int) $rest : null;
    }

    /** Plain text within Drive's limits: no control or invisible formatting characters. */
    public static function plain(string $value, int $max): string
    {
        $value = preg_replace('/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/u', ' ', $value) ?? '';
        $value = trim(preg_replace('/ {2,}/', ' ', $value) ?? '');
        preg_match('/^.{0,' . $max . '}/us', $value, $cut);
        return trim($cut[0] ?? '');
    }

    public static function phone(string $value): ?string
    {
        $value = trim(str_replace(['(', ')', '.', '-'], '', $value));
        return preg_match('/^\+?[0-9 ]{6,20}$/D', $value) === 1 ? $value : null;
    }

    /** The postcode stands in for the drop-off address, as the Drive carrier API expects. */
    public static function quote(array $settings, string $postcode, ?int $weight_grams, int $now): ?array
    {
        $postcode = trim($postcode);
        if (preg_match(self::POSTCODE, $postcode) !== 1) {
            return null;
        }
        return [
            'pickup' => [
                'postcode' => trim((string) $settings['pickup_postcode']),
                'address' => self::plain((string) $settings['pickup_address'], 300),
            ],
            'dropoff' => ['postcode' => $postcode, 'address' => $postcode],
            'parcel' => self::parcel($settings, $weight_grams),
        ] + self::service($settings, $now);
    }

    /** A booking, or null when the order lacks what a courier needs. */
    public static function delivery(
        array $settings,
        string $reference,
        array $recipient,
        ?int $weight_grams,
        int $now
    ): ?array {
        $name = self::plain($recipient['name'] ?? '', 120);
        $phone = self::phone($recipient['phone'] ?? '');
        $address = self::plain($recipient['address'] ?? '', 300);
        $postcode = trim($recipient['postcode'] ?? '');
        if ($name === '' || $phone === null || strlen($address) < 3 || preg_match(self::POSTCODE, $postcode) !== 1) {
            return null;
        }
        $pickup = [
            'address' => self::plain((string) $settings['pickup_address'], 300),
            'postcode' => trim((string) $settings['pickup_postcode']),
            'contactName' => self::plain((string) $settings['pickup_contact_name'], 120),
            'contactPhone' => self::phone((string) $settings['pickup_contact_phone']) ?? '',
        ];
        $notes = self::plain((string) ($settings['pickup_notes'] ?? ''), 500);
        if ($notes !== '') {
            $pickup['notes'] = $notes;
        }
        $dropoff = [
            'address' => $address,
            'postcode' => $postcode,
            'contactName' => $name,
            'contactPhone' => $phone,
        ];
        $dropoff_notes = self::plain($recipient['notes'] ?? '', 500);
        if ($dropoff_notes !== '') {
            $dropoff['notes'] = $dropoff_notes;
        }
        return [
            'externalReference' => $reference,
            'pickup' => $pickup,
            'dropoff' => $dropoff,
            'parcel' => self::parcel($settings, $weight_grams),
        ] + self::service($settings, $now);
    }

    private static function parcel(array $settings, ?int $weight_grams): array
    {
        return [
            'weightGrams' => $weight_grams !== null && $weight_grams > 0
                ? $weight_grams : max(1, (int) $settings['parcel_weight_grams']),
            'volumeLitres' => max(1, (int) $settings['parcel_volume_litres']),
            'temperature' => $settings['temperature'],
        ];
    }

    private static function service(array $settings, int $now): array
    {
        $vehicle = ($settings['vehicle'] ?? '') === '' ? [] : ['vehicle' => $settings['vehicle']];
        if (($settings['mode'] ?? '') !== 'scheduled') {
            return ['mode' => 'on_demand'] + $vehicle;
        }
        // Whole quarter hours, so that quotes of one checkout ask for the same window.
        $start = intdiv($now + max(1, (int) $settings['lead_minutes']) * 60 + 899, 900) * 900;
        $end = $start + max(1, (int) $settings['window_minutes']) * 60;
        return [
            'mode' => 'scheduled',
            'window' => ['start' => gmdate('Y-m-d\TH:i:s\Z', $start), 'end' => gmdate('Y-m-d\TH:i:s\Z', $end)],
        ] + $vehicle;
    }
}
