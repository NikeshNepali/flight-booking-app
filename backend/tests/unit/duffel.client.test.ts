import { describe, expect, it, vi } from 'vitest';
import {
  DuffelApiError,
  DuffelClient,
  DuffelNetworkError,
} from '../../src/integrations/duffel/duffel.client.js';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function clientWith(fetchImpl: typeof fetch) {
  return new DuffelClient({ accessToken: 'duffel_test_abc', timeoutMs: 1000, fetchImpl });
}

describe('DuffelClient.request', () => {
  it('sends the Duffel headers, query string and a body wrapped in "data"', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { data: { id: 'orq_1' } }));
    const client = clientWith(fetchImpl);

    const result = await client.request('POST', '/air/offer_requests', {
      query: { return_offers: false, supplier_timeout: 20000, skipped: undefined },
      body: { cabin_class: 'economy' },
    });

    expect(result).toEqual({ data: { id: 'orq_1' } });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe(
      'https://api.duffel.com/air/offer_requests?return_offers=false&supplier_timeout=20000',
    );
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer duffel_test_abc',
      'Duffel-Version': 'v2',
      Accept: 'application/json',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(init.body)).toEqual({ data: { cabin_class: 'economy' } });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('sends no body for GET requests', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { data: [] }));
    await clientWith(fetchImpl).request('GET', '/places/suggestions', { query: { query: 'Lon' } });
    expect(fetchImpl.mock.calls[0]![1].body).toBeUndefined();
  });

  it('throws DuffelApiError with the error list and request id on non-2xx responses', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(
          422,
          {
            errors: [
              { code: 'validation_required', type: 'validation_error', message: 'Field required' },
            ],
          },
          { 'x-request-id': 'req_123' },
        ),
      );
    const error = await clientWith(fetchImpl)
      .request('GET', '/air/offers/off_1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DuffelApiError);
    const apiError = error as DuffelApiError;
    expect(apiError.status).toBe(422);
    expect(apiError.code).toBe('validation_required');
    expect(apiError.type).toBe('validation_error');
    expect(apiError.requestId).toBe('req_123');
    expect(apiError.message).toBe('Field required');
  });

  it('copes with error responses that are empty or not JSON', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 }));
    const error = (await clientWith(fetchImpl)
      .request('GET', '/air/offers/off_1')
      .catch((e: unknown) => e)) as DuffelApiError;
    expect(error).toBeInstanceOf(DuffelApiError);
    expect(error.errors).toEqual([]);
    expect(error.code).toBeUndefined();
    expect(error.message).toBe('Duffel request failed with status 502');
  });

  it('marks timeouts as timedOut network errors', async () => {
    const timeout = Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });
    const error = (await clientWith(vi.fn().mockRejectedValue(timeout))
      .request('GET', '/air/orders/ord_1')
      .catch((e: unknown) => e)) as DuffelNetworkError;
    expect(error).toBeInstanceOf(DuffelNetworkError);
    expect(error.timedOut).toBe(true);
    expect(error.message).toBe('Duffel request timed out');
  });

  it('reports other connection failures as non-timeout network errors', async () => {
    const error = (await clientWith(vi.fn().mockRejectedValue(new Error('getaddrinfo ENOTFOUND')))
      .request('GET', '/air/orders/ord_1')
      .catch((e: unknown) => e)) as DuffelNetworkError;
    expect(error.timedOut).toBe(false);
    expect(error.message).toContain('ENOTFOUND');
  });

  it('uses the global fetch when none is injected', () => {
    expect(() => new DuffelClient({ accessToken: 'x', timeoutMs: 1000 })).not.toThrow();
  });
});
