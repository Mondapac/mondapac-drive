<?php
/** The Drive public API v1. No WordPress dependency: the transport is injected. */

final class MDD_Api_Exception extends RuntimeException
{
    /** Status 0 is a timeout or a network failure. */
    public function __construct(public readonly int $status, public readonly string $problem)
    {
        parent::__construct("Drive answered $status $problem");
    }

    public function retryable(): bool
    {
        return $this->status === 0 || $this->status >= 500
            || in_array($this->status, [401, 403, 408, 429], true);
    }
}

final class MDD_Client
{
    /** @var callable(string,string,array,?string,int): array{status:int,body:string} */
    private $transport;
    private string $base_url;

    public function __construct(
        string $base_url,
        private string $api_key,
        private string $market_id,
        callable $transport,
        private int $timeout = 5
    ) {
        $base_url = rtrim(trim($base_url), '/');
        $parts = parse_url($base_url);
        $local = in_array($parts['host'] ?? '', ['localhost', '127.0.0.1'], true);
        if (($parts['scheme'] ?? '') !== 'https' && !(($parts['scheme'] ?? '') === 'http' && $local)) {
            throw new InvalidArgumentException('The Drive base URL must use https');
        }
        if ($api_key === '' || $market_id === '') {
            throw new InvalidArgumentException('The API key and market id are required');
        }
        $this->base_url = $base_url;
        $this->transport = $transport;
    }

    public function quote(array $body): array
    {
        return $this->send('POST', '/v1/quotes', $body);
    }

    public function create_delivery(array $body, string $idempotency_key): array
    {
        $delivery = $this->send('POST', '/v1/deliveries', $body, ['Idempotency-Key' => $idempotency_key]);
        if (!is_string($delivery['id'] ?? null)) {
            throw new MDD_Api_Exception(0, 'bad-response');
        }
        return $delivery;
    }

    public function cancel_delivery(string $id, string $reason): array
    {
        return $this->send('POST', '/v1/deliveries/' . rawurlencode($id) . '/cancel', ['reason' => $reason]);
    }

    public function tracking(string $id): array
    {
        return $this->send('POST', '/v1/deliveries/' . rawurlencode($id) . '/tracking-link', []);
    }

    private function send(string $method, string $path, ?array $body = null, array $headers = []): array
    {
        $headers = [
            'Authorization' => 'Bearer ' . $this->api_key,
            'x-market-id' => $this->market_id,
            'Content-Type' => 'application/json',
        ] + $headers;
        try {
            $answer = ($this->transport)(
                $method,
                $this->base_url . $path,
                $headers,
                $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR),
                $this->timeout
            );
        } catch (Throwable $error) {
            throw new MDD_Api_Exception(0, 'network');
        }
        $json = json_decode($answer['body'], true);
        if ($answer['status'] < 200 || $answer['status'] > 299) {
            $code = is_array($json) && is_string($json['code'] ?? null) ? $json['code'] : 'unknown';
            throw new MDD_Api_Exception($answer['status'], $code);
        }
        if (!is_array($json)) {
            throw new MDD_Api_Exception(0, 'bad-response');
        }
        return $json;
    }
}
