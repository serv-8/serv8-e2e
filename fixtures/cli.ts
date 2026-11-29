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
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { treeRoot } from './env.js';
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
    SENTIN8_DOMAIN: process.env.SENTIN8_DOMAIN,
    SENTIN8_TLS_PQ_MODE: process.env.SENTIN8_TLS_PQ_MODE,
    SENTIN8_TLS_CIPHER_PROFILE: process.env.SENTIN8_TLS_CIPHER_PROFILE,
    SENTIN8_TLS_CLIENT_AUTH: process.env.SENTIN8_TLS_CLIENT_AUTH,
    SENTIN8_MTLS_CLIENT_AUTH: process.env.SENTIN8_MTLS_CLIENT_AUTH,
  };
}

function parseJson(stdout: string): unknown | undefined {
  const trimmed = stdout.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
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
    if (!/HTTP 403|HTTP 409|not a member|transient/i.test(last.stderr + last.stdout)) {
      return last; // a real error, not a provisioning race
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
    if (!/HTTP 403|HTTP 409|not a member|transient/i.test(last.stderr + last.stdout)) {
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

/** Sign in (or sign up first, best-effort) as an operator. */
export async function cliSignIn(email: string, password: string): Promise<void> {
  await ensureCliHome();
  // Best-effort signup - the operator may already exist from a prior run.
  await runCli(['signup', '--email', email, '--password', password,
    '--first-name', 'Dana', '--last-name', 'Operator']).catch(() => undefined);
  // Non-interactive password grant (the device flow needs a human browser).
  const signIn = await runCli([
    'signin-password', '--username', email, '--password', password,
  ]);
  assertCliOk(signIn, `cliSignIn(${email})`);
  logStep(`[cli] signed in as ${email}`);
}

/**
 * Refresh the CLI token after role changes (org/env create grants new scopes
 * the current access token does not carry). Re-authenticates silently.
 */
export async function cliRefreshToken(
  email: string,
  password: string,
): Promise<void> {
  const r = await runCli([
    'signin-password', '--username', email, '--password', password,
  ]);
  if (r.exitCode !== 0) {
    logStep(`[cli] token refresh returned ${r.exitCode} (continuing)`);
  }
}

/** Initialize the serv8 vertical's schema (all 11 migrations). */
export async function verticalInit(repoDirs: string[]): Promise<CliResult> {
  return runCli(['vertical', 'init', ...repoDirs]);
}

/** Enroll the serv8 vertical (services, apps, scopes, triggers, schedules). */
export async function verticalEnroll(repoDirs: string[]): Promise<CliResult> {
  return runCli(['vertical', 'enroll', ...repoDirs]);
}
