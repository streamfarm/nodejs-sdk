import type { RequestOptions, RequestSpec, Transport } from '../http.js';

/** A part of the API: its methods share the client's transport. */
export abstract class Resource {
  constructor(protected readonly transport: Transport) {}

  /** The answer's `item`. */
  protected async item<T>(spec: RequestSpec, options?: RequestOptions): Promise<T> {
    return (await this.transport.request<{ item: T }>(spec, options)).item;
  }

  /** The answer's `items`. */
  protected async items<T>(spec: RequestSpec, options?: RequestOptions): Promise<T[]> {
    return (await this.transport.request<{ items: T[] }>(spec, options)).items;
  }

  /** A request answered with 204 and no body; a DELETE gone on a retry is done. */
  protected async none(spec: RequestSpec, options?: RequestOptions): Promise<void> {
    await this.transport.request<undefined>({ ...spec, goneIsDone: spec.method === 'DELETE' }, options);
  }
}
