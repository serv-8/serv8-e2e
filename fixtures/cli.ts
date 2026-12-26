// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/cli.ts - sentin8-cli subprocess runner + output parser.
//
// All PLATFORM setup (org/env creation, vertical init/enroll, app install,
// staff users, group membership) is driven through the real sentin8-cli
// binary, not the Dash UI. That keeps the browser reserved for the serv8 apps
// themselves (DESIGN.md §9). Every call below is a real CLI command; none of
// them touches the database directly.

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { treeRoot } from './env.js';
import { Auth8URL, DOMAIN } from './testdata.js';
import { logStep } from './log.js';

/** The CLI binary: operator override, else the sibling platform checkout. */
export const CLI_BIN =
  process.env.SENTIN8_CLI_BIN ??
  join(treeRoot(), 'sentin8', 'sentin8-cli', 'target', 'debug', 'sentin8-cli');

/**
 * An isolated HOME for this suite so the CLI's token and Acme state never
 * collide with another suite writing the same shared file.
 */
export const CLI_HOME = join(process.cwd(), '.tmp', 'cli-home');

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  json?: unknown;
  /** Full command line used to invoke the CLI (for logging). */
  cmdLine: string;
}

/**
 * Plane environment every spawned CLI inherits. The isolated HOME breaks the
 * CLI's last-resort CA fallback, and dotenvy's walk-up from this repo stops at
 * the vertical group's DSN-only `.env`, so the plane paths are passed
 * explicitly (each still overridable through the operator environment).
 */
function planeEnv(): NodeJS.ProcessEnv {
  const root = treeRoot();
  return {
    ...process.env,
    HOME: CLI_HOME,
    SENTIN8_REPO_ROOT: root,
    // The isolated HOME is for credential ISOLATION (the operator token), but
    // the CLI also needs the PLATFORM's workload identities: `vertical init`
    // opens its pool as the platform role, whose certificate pair lives in the
    // run directory. Without this the CLI cannot reach the database at all
    // ("no workload certificate pair for PostgreSQL role 'sentin8'").
    SENTIN8_M2M_CREDENTIALS_DIR:
      process.env.SENTIN8_M2M_CREDENTIALS_DIR ??
      join(process.env.SENTIN8_STATE_DIR ?? join(homedir(), '.sentin8'), 'secrets', 'm2m-credentials'),
    // The operator/DDL role (`sentin8`) presents the FIXED `postgres-ops` pair,
    // which `make infra-tls` writes to `secrets/infra-tls`, not to the m2m dir.
    SENTIN8_INFRA_TLS_DIR:
      process.env.SENTIN8_INFRA_TLS_DIR ?? join(process.env.SENTIN8_STATE_DIR ?? join(homedir(), '.sentin8'), 'secrets', 'infra-tls'),
    SENTIN8_STATE_DIR: process.env.SENTIN8_STATE_DIR ?? join(homedir(), '.sentin8'),
    SENTIN8_SECRETS_DIR: process.env.SENTIN8_SECRETS_DIR ?? join(process.env.SENTIN8_STATE_DIR ?? join(homedir(), '.sentin8'), 'secrets'),
    SENTIN8_RUN_DIR: process.env.SENTIN8_RUN_DIR ?? join(process.env.XDG_RUNTIME_DIR ?? join(root, 'tmp'), 'sentin8'),
    SENTIN8_DOMAIN: process.env.SENTIN8_DOMAIN,
    SENTIN8_TLS_PQ_MODE: process.env.SENTIN8_TLS_PQ_MODE,
    SENTIN8_TLS_CIPHER_PROFILE: process.env.SENTIN8_TLS_CIPHER_PROFILE,
    SENTIN8_TLS_CLIENT_AUTH: process.env.SENTIN8_TLS_CLIENT_AUTH,
    SENTIN8_MTLS_CLIENT_AUTH: process.env.SENTIN8_MTLS_CLIENT_AUTH,
  };
}

function parseJson(stdout: string): unknown | undefined {
  // The CLI prints a version banner line before any command output, so the
  // JSON body is never at offset 0. Find the first line that starts a JSON
  // value and parse from there to the end of the output.
  const lines = stdout.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      try {
        return JSON.parse(lines.slice(i).join('\n'));
      } catch {
        // Not the start of the body (e.g. a brace inside a log line) - keep
        // scanning.
      }
    }
  }
  return undefined;
}

/** Run the CLI once and capture its result. Never throws on a non-zero exit. */
export async function runCli(args: string[]): Promise<CliResult> {
  const cmdLine = `${CLI_BIN} ${args.join(' ')}`;
  return new Promise<CliResult>((resolve, reject) => {
    const child = spawn(CLI_BIN, args, { env: planeEnv() });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        exitCode: code ?? -1,
        stdout,
        stderr,
        json: parseJson(stdout),
        cmdLine,
      });
    });
  });
}

/** Assert a CLI result succeeded, surfacing stderr when it did not. */
export function assertCliOk(result: CliResult, label: string): void {
  if (result.exitCode !== 0) {
    throw new Error(
      `${label} failed (exit ${result.exitCode})\n` +
        `  cmd: ${result.cmdLine}\n` +
        `  stderr: ${result.stderr.slice(0, 800)}`,
    );
  }
}

/** Generic service passthrough: `call <service> <method> <path> [--body] [--env]`. */
export async function cliCall(
  service: string,
  method: string,
  path: string,
  body?: unknown,
  env?: string,
): Promise<CliResult> {
  const args = ['call', service, method, path];
  if (body !== undefined) args.push('--body', JSON.stringify(body));
  if (env) args.push('--env', env);
  return runCli(args);
}

/**
 * Declarative command: `do <command> <subcommand> <action> --field=value ...`.
 * Used for the vertical lifecycle, which has a registered command shape.
 */
export async function cliDo(
  command: string,
  subcommand: string,
  action: string,
  fields: Record<string, string | number | boolean> = {},
  env?: string,
): Promise<CliResult> {
  const args = ['do', command, subcommand, action];
  for (const [k, v] of Object.entries(fields)) {
    args.push(`--${k}=${String(v)}`);
  }
  if (env) args.push('--env', env);
  return runCli(args);
}

/**
 * A settled variant: retry a transient deny (the pre-grant identity window
 * between org create and its async access-model provisioning, or the env:admin
 * provisioning Flow). A permanent error fails after the bounded window.
 */
export async function cliDoSettled(
  command: string,
  subcommand: string,
  action: string,
  fields: Record<string, string | number | boolean> = {},
  env?: string,
  deadlineMs = 45_000,
): Promise<CliResult> {
  const deadline = Date.now() + deadlineMs;
  let last = await cliDo(command, subcommand, action, fields, env);
  while (Date.now() < deadline) {
    if (last.exitCode === 0) return last;
    // Only the transient pre-grant identity deny (403) is retried. A 409
    // conflict is permanent for a create (the row exists), so retrying it
    // is both pointless and it discards the caller's chance to reuse the
    // existing row - the caller handles 409 itself.
    if (!/HTTP 403|not a member/i.test(last.stderr + last.stdout)) {
      return last;
    }
    await new Promise((r) => setTimeout(r, 1000));
    last = await cliDo(command, subcommand, action, fields, env);
  }
  return last;
}

/** Settled `call` variant (same transient-deny retry). */
export async function cliCallSettled(
  service: string,
  method: string,
  path: string,
  body?: unknown,
  env?: string,
  deadlineMs = 45_000,
): Promise<CliResult> {
  const deadline = Date.now() + deadlineMs;
  let last = await cliCall(service, method, path, body, env);
  while (Date.now() < deadline) {
    if (last.exitCode === 0) return last;
    // Only the transient pre-grant identity deny is retried; a 4xx that is
    // not a provisioning race is returned to the caller as-is.
    if (!/HTTP 403|not a member/i.test(last.stderr + last.stdout)) {
      return last;
    }
    await new Promise((r) => setTimeout(r, 1000));
    last = await cliCall(service, method, path, body, env);
  }
  return last;
}

/** Create the isolated CLI HOME before the first spawn. */
export async function ensureCliHome(): Promise<void> {
  await mkdir(CLI_HOME, { recursive: true });
}

/**
 * Sign in the CLI via OAuth 2.0 Device Authorization Grant (RFC 8628).
 *
 * The fleet runs the FAPI profile, which forbids the password grant
 * (`unauthorized_client: grant_type 'password' is not permitted under the
 * active FAPI profile`). The device flow is the sanctioned headless path:
 * request a device code, approve it with a direct sign-in + device-verify
 * call, then poll for the token and write the credentials the CLI reads.
 */
export async function cliSignIn(email: string, password: string): Promise<void> {
  await ensureCliHome();
  // Best-effort signup - the operator may already exist from a prior run.
  await runCli(['signup', '--email', email, '--password', password,
    '--first-name', 'Test', '--last-name', 'Operator']).catch(() => undefined);

  // 1. Request a device code.
  const startResp = await fetch(`${Auth8URL}/oauth/device`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: 'sentin8-cli',
      scope: 'openid profile email offline_access',
      audience: 'sentin8',
    }),
  });
  if (!startResp.ok) {
    throw new Error(`cliSignIn: device authorize failed: HTTP ${startResp.status} ${await startResp.text()}`);
  }
  const device = (await startResp.json()) as {
    device_code: string;
    user_code: string;
    expires_in: number;
    interval: number;
  };

  // 2. Approve via the direct API: sign in, then verify the user code.
  const signInResp = await fetch(`${Auth8URL}/v1/sign-in`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-sentin8-hostname': `auth.ops.sys.${DOMAIN}`,
    },
    body: JSON.stringify({ email, password }),
  });
  if (!signInResp.ok) {
    throw new Error(`cliSignIn: sign-in failed: HTTP ${signInResp.status} ${await signInResp.text()}`);
  }
  const signIn = (await signInResp.json()) as { user_id: string; token: string };
  await fetch(`${Auth8URL}/device/verify`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${signIn.token}`,
    },
    body: JSON.stringify({ user_code: device.user_code }),
  });

  // 3. Poll for the token.
  const deadline = Date.now() + (device.expires_in ?? 900) * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    const tokenResp = await fetch(`${Auth8URL}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: device.device_code,
        client_id: 'sentin8-cli',
      }),
    });
    const token = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      expires_in?: number;
      error?: string;
    };
    if (token.access_token) {
      const credentials = {
        access_token: token.access_token,
        refresh_token: token.refresh_token ?? '',
        token_type: token.token_type ?? 'Bearer',
        expires_at: new Date(Date.now() + (token.expires_in ?? 3600) * 1000).toISOString(),
        sentin8_auth_url: Auth8URL,
        user: { email, subject_id: signIn.user_id, scopes: [], org_id: undefined, env_id: undefined },
      };
      const dir = join(CLI_HOME, '.sentin8');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'credentials'), JSON.stringify(credentials, null, 2), { mode: 0o600 });
      assertCliOk(await runCli(['whoami']), 'cliSignIn: whoami after device flow');
      logStep(`[cli] signed in as ${email}`);
      return;
    }
    if (token.error === 'authorization_pending' || token.error === 'slow_down') continue;
    if (token.error === 'expired_token' || token.error === 'access_denied') {
      throw new Error(`cliSignIn: device flow failed (${token.error})`);
    }
  }
  throw new Error('cliSignIn: device flow timed out');
}

/**
 * Refresh the CLI token after role changes (org/env create grants new scopes
 * the current access token does not carry). Re-runs the device flow.
 */
export async function cliRefreshToken(
  email: string,
  password: string,
): Promise<void> {
  await cliSignIn(email, password);
}

/** Initialize the serv8 vertical's schema (one migration per service). */
export async function verticalInit(repoDirs: string[]): Promise<CliResult> {
  return runCli(['vertical', 'init', ...repoDirs]);
}

/** Enroll the serv8 vertical (services, apps, scopes, triggers, schedules). */
export async function verticalEnroll(repoDirs: string[]): Promise<CliResult> {
  return runCli(['vertical', 'enroll', ...repoDirs]);
}
