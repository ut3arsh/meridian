import { fetchApi } from './api-client.js';

export class ReadOnlyViolationError extends Error {
  constructor(public readonly method: string, public readonly endpoint: string) {
    super(
      `Read-only security violation: HTTP method "${method}" is forbidden on read-only API client (endpoint: ${endpoint})`
    );
    this.name = 'ReadOnlyViolationError';
  }
}

/**
 * Structural read-only API client class.
 * Guarantees that only HTTP GET requests can ever be dispatched.
 * Calling any mutating method (POST, PUT, PATCH, DELETE, etc.) throws ReadOnlyViolationError.
 */
export class ReadOnlyApiClient {
  async fetch<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const method = (options.method || 'GET').toUpperCase();
    if (method !== 'GET') {
      throw new ReadOnlyViolationError(method, endpoint);
    }
    return fetchApi<T>(endpoint, { ...options, method: 'GET' });
  }

  async get<T>(endpoint: string): Promise<T> {
    return this.fetch<T>(endpoint, { method: 'GET' });
  }

  async post<T>(endpoint: string, _body?: unknown): Promise<T> {
    throw new ReadOnlyViolationError('POST', endpoint);
  }

  async put<T>(endpoint: string, _body?: unknown): Promise<T> {
    throw new ReadOnlyViolationError('PUT', endpoint);
  }

  async patch<T>(endpoint: string, _body?: unknown): Promise<T> {
    throw new ReadOnlyViolationError('PATCH', endpoint);
  }

  async delete<T>(endpoint: string): Promise<T> {
    throw new ReadOnlyViolationError('DELETE', endpoint);
  }

  getCase = (id: string) => this.get<unknown>(`/api/cases/${id}`);
  listCases = (params?: { limit?: number; status?: string }) => {
    const q = new URLSearchParams();
    if (params?.limit) q.set('limit', String(params.limit));
    if (params?.status) q.set('status', params.status);
    const qs = q.toString();
    return this.get<unknown>(`/api/cases${qs ? `?${qs}` : ''}`);
  };
  verifyLedger = () => this.get<unknown>('/api/ledger/verify');
  listOpenReceivables = () => this.get<unknown>('/api/trust/receivables');
  listRuleResults = (limit = 100) => this.get<unknown>(`/api/trust/rule-results?limit=${limit}`);
}

export const readOnlyApiClient = new ReadOnlyApiClient();
