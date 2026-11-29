// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/apiclient.ts - the BFF-proxied HTTP client for protocol-level specs.
//
// Groups I (supplier/customer), L (MCP), M (tenancy) and N (events/audit) can
// be proven without a browser: they are about the wire contract, not the
// rendering. This client calls the SAME `/proxy/{service}/...` path the apps
// call, carrying the BFF session cookie a real sign-in produced - so it is not
// a backdoor, it is the app's own transport without the canvas.
//
// The base URL is the BFF proxy origin; the session cookie comes from a real
// sign-in done by the caller (harness.ts). Nothing here reaches a service port.

import { type APIRequestContext, request } from '@playwright/test';
import { tenantBff8URL } from './testdata.js';
import { logStep } from './log.js';

export interface ApiResult<T = unknown> {
  status: number;
  body: T;
  ok: boolean;
}

/**
 * One proxied service client. `serviceLeaf` is the enrolled leaf without the
 * vertical prefix (`ticket`, `cmdb`, ...) - the exact segment the apps use.
 */
export class ProxiedApi {
  private ctx: APIRequestContext;
  readonly bffBaseUrl: string;
  readonly cookieHeader: string;

  private constructor(ctx: APIRequestContext, bffBaseUrl: string, cookie: string) {
    this.ctx = ctx;
    this.bffBaseUrl = bffBaseUrl;
    this.cookieHeader = cookie;
  }

  /**
   * Build a client for an installed app instance from a browser context's
   * cookies (a real session the caller created by signing in).
   */
  static async forApp(
    orgDomain: string,
    envSlug: string,
    appSlug: string,
    cookieHeader: string,
  ): Promise<ProxiedApi> {
    const bffBaseUrl = tenantBff8URL(orgDomain, envSlug, appSlug);

    // The BFF requires the double-submit CSRF token on every mutating request
    // (`X-BFF-CSRF`, the same header the Flutter transport sets). The token is
    // NOT a cookie: it is minted with the session and published by
    // `GET /auth/session`, which is exactly how the apps obtain it. Reading it
    // from there keeps this client on the app's own contract.
    const probe = await request.newContext({
      baseURL: bffBaseUrl,
      ignoreHTTPSErrors: false,
      extraHTTPHeaders: { Accept: 'application/json', Cookie: cookieHeader },
    });
    let csrf = '';
    try {
      const res = await probe.get('/auth/session');
      if (res.ok()) {
        const body = (await res.json()) as { csrf_token?: string };
        csrf = body.csrf_token ?? '';
      }
    } finally {
      await probe.dispose();
    }

    const ctx = await request.newContext({
      baseURL: bffBaseUrl,
      ignoreHTTPSErrors: false, // the root CA is trusted at the OS level
      extraHTTPHeaders: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        ...(csrf ? { 'X-BFF-CSRF': decodeURIComponent(csrf) } : {}),
      },
    });
    return new ProxiedApi(ctx, bffBaseUrl, cookieHeader);
  }

  private path(serviceLeaf: string, rest: string): string {
    const suffix = rest.startsWith('/') ? rest : `/${rest}`;
    return `/proxy/${serviceLeaf}${suffix}`;
  }

  async get<T = unknown>(service: string, rest: string): Promise<ApiResult<T>> {
    const r = await this.ctx.get(this.path(service, rest));
    return this.wrap<T>(r.status(), await this.json<T>(r));
  }

  async post<T = unknown>(
    service: string,
    rest: string,
    body?: unknown,
  ): Promise<ApiResult<T>> {
    const r = await this.ctx.post(this.path(service, rest), body === undefined
      ? undefined
      : { data: body });
    return this.wrap<T>(r.status(), await this.json<T>(r));
  }

  async put<T = unknown>(
    service: string,
    rest: string,
    body?: unknown,
  ): Promise<ApiResult<T>> {
    const r = await this.ctx.put(this.path(service, rest), body === undefined
      ? undefined
      : { data: body });
    return this.wrap<T>(r.status(), await this.json<T>(r));
  }

  async patch<T = unknown>(
    service: string,
    rest: string,
    body?: unknown,
  ): Promise<ApiResult<T>> {
    const r = await this.ctx.patch(this.path(service, rest), body === undefined
      ? undefined
      : { data: body });
    return this.wrap<T>(r.status(), await this.json<T>(r));
  }

  async del<T = unknown>(service: string, rest: string): Promise<ApiResult<T>> {
    const r = await this.ctx.delete(this.path(service, rest));
    return this.wrap<T>(r.status(), await this.json<T>(r));
  }

  private async json<T>(r: { text: () => Promise<string> }): Promise<T> {
    const raw = await r.text();
    if (!raw) return undefined as unknown as T;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return raw as unknown as T;
    }
  }

  private wrap<T>(status: number, body: T): ApiResult<T> {
    return { status, body, ok: status >= 200 && status < 300 };
  }

  async dispose(): Promise<void> {
    await this.ctx.dispose();
  }
}

/**
 * Extract a `Cookie: a=b; c=d` header from a browser context's cookies, so the
 * proxied client can reuse a session the browser established through a real
 * sign-in. This is the only bridge between the two transports.
 */
export function cookieHeaderFrom(
  cookies: Array<{ name: string; value: string }>,
): string {
  const header = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  logStep(`[api] carrying ${cookies.length} cookie(s) to the proxy client`);
  return header;
}
