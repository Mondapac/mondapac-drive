import { Temporal } from '@mondapac-drive/shared-kernel';
import { EMPTY_PAYLOAD_HASH, presignUrl, sha256Hex, signRequest, uriEncode } from './aws-sigv4';

// The worked examples of the AWS S3 documentation ("Signature Calculations for the
// Authorization Header" and "Authenticating Requests: Using Query Parameters"): public example
// credentials, not a secret.
const scope = {
  service: 's3',
  region: 'us-east-1',
  credentials: {
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  },
  now: Temporal.Instant.from('2013-05-24T00:00:00Z'),
};
const signatureOf = (authorization: string | undefined): string | undefined =>
  /Signature=([0-9a-f]{64})$/.exec(authorization ?? '')?.[1];

describe('AWS Signature Version 4 (the S3 documentation examples)', () => {
  it('signs a GET object with a range', () => {
    const headers = signRequest({
      ...scope,
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { Range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY_PAYLOAD_HASH },
      payloadHash: EMPTY_PAYLOAD_HASH,
    });
    expect(headers.authorization).toContain(
      'Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,',
    );
    expect(signatureOf(headers.authorization)).toBe(
      'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('signs a PUT object, encoding the key once', () => {
    const body = 'Welcome to Amazon S3.';
    const headers = signRequest({
      ...scope,
      method: 'PUT',
      url: new URL('https://examplebucket.s3.amazonaws.com/test$file.text'),
      headers: {
        Date: 'Fri, 24 May 2013 00:00:00 GMT',
        'x-amz-storage-class': 'REDUCED_REDUNDANCY',
        'x-amz-content-sha256': sha256Hex(body),
      },
      payloadHash: sha256Hex(body),
    });
    expect(signatureOf(headers.authorization)).toBe(
      '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd',
    );
  });

  it('signs a sub-resource with an empty value', () => {
    const headers = signRequest({
      ...scope,
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/?lifecycle'),
      headers: { 'x-amz-content-sha256': EMPTY_PAYLOAD_HASH },
      payloadHash: EMPTY_PAYLOAD_HASH,
    });
    expect(signatureOf(headers.authorization)).toBe(
      'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543',
    );
  });

  it('signs a listing, sorting the query', () => {
    const headers = signRequest({
      ...scope,
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'),
      headers: { 'x-amz-content-sha256': EMPTY_PAYLOAD_HASH },
      payloadHash: EMPTY_PAYLOAD_HASH,
    });
    expect(signatureOf(headers.authorization)).toBe(
      '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
    );
  });

  it('presigns a GET', () => {
    const url = presignUrl(
      { ...scope, method: 'GET', url: new URL('https://examplebucket.s3.amazonaws.com/test.txt') },
      86_400,
    );
    expect(url.searchParams.get('X-Amz-Credential')).toBe(
      'AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request',
    );
    expect(url.searchParams.get('X-Amz-Signature')).toBe(
      'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('adds the session token of temporary credentials to what it signs', () => {
    const withToken = signRequest({
      ...scope,
      credentials: { ...scope.credentials, sessionToken: 'token-1' },
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: {},
      payloadHash: EMPTY_PAYLOAD_HASH,
    });
    expect(withToken['x-amz-security-token']).toBe('token-1');
    expect(withToken.authorization).toContain('x-amz-security-token');
  });

  it('refuses a presigned lifetime outside SigV4 bounds', () => {
    const request = { ...scope, method: 'GET', url: new URL('https://h.example/k') };
    expect(() => presignUrl(request, 0)).toThrow(RangeError);
    expect(() => presignUrl(request, 604_801)).toThrow(RangeError);
  });

  it('encodes as RFC 3986 asks', () => {
    expect(uriEncode("a b/c!'()*~")).toBe('a%20b%2Fc%21%27%28%29%2A~');
  });
});
