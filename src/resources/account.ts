import type { RequestOptions } from '../http.js';
import { paginate } from '../pagination.js';
import type {
  Broadcast,
  BroadcastListParams,
  Connection,
  Page,
  PageParams,
  Payment,
  Plan,
  Region,
  Stats as StatsReport,
  StatsParams,
} from '../types.js';
import { Resource } from './base.js';

/** The regions a stream can be made in. Any key may read them. */
export class Regions extends Resource {
  async list(options?: RequestOptions): Promise<Region[]> {
    return this.items({ method: 'GET', path: '/regions' }, options);
  }
}

/** The account's social network connections (`connections:read`). */
export class Connections extends Resource {
  /** Which platforms can be added without a server and key. */
  async list(options?: RequestOptions): Promise<Connection[]> {
    return this.items({ method: 'GET', path: '/connections' }, options);
  }
}

/** Time on air, traffic and broadcasts (`streams:read`). */
export class Stats extends Resource {
  /** A period's totals, by day or month. */
  async get(params: StatsParams = {}, options?: RequestOptions): Promise<StatsReport> {
    const { from, to, interval, timeZone, streamUuid } = params;
    return this.item({ method: 'GET', path: '/stats', query: { from, to, interval, timeZone, streamUuid } }, options);
  }
}

/** The broadcast history, newest first (`streams:read`). */
export class Broadcasts extends Resource {
  async list(params: BroadcastListParams = {}, options?: RequestOptions): Promise<Page<Broadcast>> {
    const { page, size, streamUuid, from, to } = params;
    return this.transport.request({ method: 'GET', path: '/broadcasts', query: { page, size, streamUuid, from, to } }, options);
  }

  /** Every broadcast that fits, page after page. */
  all(params: Omit<BroadcastListParams, 'page'> = {}, options?: RequestOptions): AsyncGenerator<Broadcast, void, undefined> {
    return paginate((page) => this.list({ ...params, page }, options));
  }
}

/** The account's tariff and payments (`billing:read`). */
export class Account extends Resource {
  /** Its add-ons, limits and how much of them is used, what is on sale. */
  async plan(options?: RequestOptions): Promise<Plan> {
    return this.item({ method: 'GET', path: '/account/plan' }, options);
  }

  /** A page of payments, newest first. */
  async payments(params: PageParams = {}, options?: RequestOptions): Promise<Page<Payment>> {
    const { page, size } = params;
    return this.transport.request({ method: 'GET', path: '/account/payments', query: { page, size } }, options);
  }

  /** Every payment, page after page. */
  allPayments(params: Omit<PageParams, 'page'> = {}, options?: RequestOptions): AsyncGenerator<Payment, void, undefined> {
    return paginate((page) => this.payments({ ...params, page }, options));
  }
}
