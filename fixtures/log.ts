// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/log.ts - the suite's step log.
//
// The implementation (timestamp prefix + caption sink) lives in the shared
// engine; this module re-exports it so the suite keeps one import path.

export { logStep, setCaptionSink, fmtTimestamp, type CaptionSink } from '@sentin8/e2e-engine/log';
