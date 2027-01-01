<?php
/** Money is integer minor units as decimal text; no floats. No WordPress dependency. */
final class MDD_Money
{
    /** ISO 4217 currencies whose exponent is not 2. */
    private const EXPONENTS = [
        'BIF' => 0, 'CLP' => 0, 'DJF' => 0, 'GNF' => 0, 'ISK' => 0, 'JPY' => 0, 'KMF' => 0,
        'KRW' => 0, 'PYG' => 0, 'RWF' => 0, 'UGX' => 0, 'VND' => 0, 'VUV' => 0, 'XAF' => 0,
        'XOF' => 0, 'XPF' => 0,
        'BHD' => 3, 'IQD' => 3, 'JOD' => 3, 'KWD' => 3, 'LYD' => 3, 'OMR' => 3, 'TND' => 3,
    ];

    public static function minor($amount): int
    {
        if (!is_string($amount) || preg_match('/^(0|[1-9][0-9]{0,15})$/D', $amount) !== 1) {
            throw new InvalidArgumentException('Not a minor-units amount');
        }
        return (int) $amount;
    }

    /** "1234" in a two-decimal currency is "12.34". */
    public static function to_decimal(string $amount, string $currency): string
    {
        self::minor($amount);
        $exponent = self::EXPONENTS[$currency] ?? 2;
        if ($exponent === 0) {
            return $amount;
        }
        $digits = str_pad($amount, $exponent + 1, '0', STR_PAD_LEFT);
        return substr($digits, 0, -$exponent) . '.' . substr($digits, -$exponent);
    }
}
