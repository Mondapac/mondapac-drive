<?php
/** Drive webhook signatures (docs/notifications/webhooks.md). No WordPress dependency. */
final class MDD_Signature
{
    private const TOLERANCE_SECONDS = 300;

    public static function verify(
        string $secret,
        string $timestamp,
        string $signature,
        string $raw_body,
        int $now
    ): bool {
        if ($secret === '' || preg_match('/^[1-9][0-9]{0,11}$/D', $timestamp) !== 1) {
            return false;
        }
        if (abs($now - (int) $timestamp) > self::TOLERANCE_SECONDS) {
            return false;
        }
        $expected = hash_hmac('sha256', $timestamp . '.' . $raw_body, $secret);
        $matched = false;
        foreach (explode(',', $signature) as $part) {
            $part = trim($part);
            if (str_starts_with($part, 'v1=') && hash_equals($expected, substr($part, 3))) {
                $matched = true;
            }
        }
        return $matched;
    }
}
