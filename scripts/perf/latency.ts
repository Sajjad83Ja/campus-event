// API latency benchmark with autocannon (C2; specs/001 NFR "API latency").
//
//   npm run perf:latency            # = node scripts/perf/latency.ts (Node 24 native type stripping)
//
// What it does:
//   1. Starts the real API server in production mode (NODE_ENV=production) on a free localhost
//      port with a temp SQLite database seeded by db/seed.ts (IP_MAX_AUTH_PER_WINDOW=100000,
//      HOLD_LIMIT=100 so rate limits do not distort the numbers).
//   2. Reads (gating, p95 <= 300 ms at 50 connections, 10 s each):
//        GET /api/health, GET /api/events, GET /api/events/:id (first published seeded event).
//   3. Writes (hold create / checkout / payment confirm gating at p95 <= 500 ms; payment attempt
//      reported against the same number for information): 50 connections each run
//      flow.cyclesPerConnection cycles of the real purchase flow
//        POST /api/holds -> POST /api/holds/:id/checkout -> POST /api/orders/:id/payment-attempts
//        (success test card 4242 4242 4242 4242) -> POST /api/orders/:id/payment-confirm
//        (fresh Idempotency-Key, amount from the checkout response).
//      Fixture users/sessions and fixture events/seats are inserted into the temp DB only.
//   4. Informational (not gating): 50 concurrent unique POST /api/auth/register requests
//      (bcryptjs cost 12 is synchronous and CPU-bound; register is not in the NFR write list).
//   5. Prints a table and writes reports/perf/latency.json + reports/perf/latency.md.
//      Exits 1 when a gating endpoint misses its budget or returns non-2xx.
import autocannon from 'autocannon';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { insertLatencyFixtures, readPublishedEventId, REPO_ROOT, withTempServer } from './server.mjs';

type Group = 'read' | 'write' | 'informational';

interface LatencySummary {
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

interface ScenarioResult {
  id: string;
  group: Group;
  title: string;
  method: string;
  path: string;
  connections: number;
  requests: number;
  durationSeconds: number;
  rps: number;
  latencyMs: LatencySummary;
  statusCodes: Record<string, number>;
  non2xx: number;
  errors: number;
  timeouts: number;
  budgetMs: number | null;
  gating: boolean;
  pass: boolean | null;
  notes: string;
}

interface Budgets {
  latency: {
    connections: number;
    durationSeconds: number;
    readP95Ms: number;
    writeP95Ms: number;
    flow: {
      description: string;
      cyclesPerConnection: number;
      fixtureUsers: number;
      fixtureEvents: number;
      seatsPerFixtureEvent: number;
      priceToman: number;
    };
    informational: { id: string; endpoint: string; description: string; requests: number; timeoutSeconds: number }[];
  };
}

interface FlowContext {
  cookie?: string;
  holdId?: string;
  orderId?: string;
  amountToman?: number;
  attemptId?: string;
}

interface LatencyReport {
  generatedAt: string;
  tool: string;
  node: string;
  machine: { platform: string; release: string; arch: string; cpu: string; cpuCount: number; totalMemoryMb: number };
  target: string;
  budgets: { connections: number; readP95Ms: number; writeP95Ms: number; readDurationSeconds: number };
  flow: { connections: number; cyclesPerConnection: number; cycles: number; fixtureUsers: number; fixtureEvents: number; seatsPerFixtureEvent: number };
  scenarios: ScenarioResult[];
  pass: boolean;
}

const CSRF_TOKEN = 'perf-csrf-token';
const ZERO_UUID = '00000000-0000-4000-8000-000000000000';

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Nearest-rank percentile on an ascending-sorted array. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index] ?? 0;
}

function summarizeSamples(samples: number[]): LatencySummary {
  if (samples.length === 0) return { mean: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    mean: round2(total / sorted.length),
    p50: round2(percentile(sorted, 50)),
    p95: round2(percentile(sorted, 95)),
    p99: round2(percentile(sorted, 99)),
    max: round2(sorted[sorted.length - 1] ?? 0),
  };
}

interface ResponseCollector {
  samples: number[];
  statusCounts: Record<string, number>;
  responses: number;
  non2xx: number;
}

/**
 * Collects per-response timings from autocannon's `response` event (client, statusCode, bytes,
 * responseTimeMs). Latency statistics use 2xx responses only (autocannon's own histogram does the
 * same by default); non-2xx responses are counted separately. This also gives exact nearest-rank
 * p95 (autocannon's built-in histogram exposes p90 / p97.5 / p99 but not p95).
 */
function attachCollector(instance: any, onSample?: (sample: { index: number; statusCode: number; responseTime: number }) => void): ResponseCollector {
  const collector: ResponseCollector = { samples: [], statusCounts: {}, responses: 0, non2xx: 0 };
  instance.on('response', (client: any, statusCode: number, _resBytes: number, responseTime: number) => {
    collector.responses += 1;
    const key = String(statusCode);
    collector.statusCounts[key] = (collector.statusCounts[key] ?? 0) + 1;
    if (statusCode >= 200 && statusCode < 300) collector.samples.push(responseTime);
    else collector.non2xx += 1;
    if (onSample) onSample({ index: client?.requestIterator?.currentRequestIndex, statusCode, responseTime });
  });
  return collector;
}

function parseJsonBody(body: unknown): any {
  if (typeof body !== 'string' || body === '') return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function pad(value: string | number, width: number, alignRight = false): string {
  const text = String(value);
  return alignRight ? text.padStart(width) : text.padEnd(width);
}

function printScenario(scenario: ScenarioResult): void {
  const l = scenario.latencyMs;
  const verdict = scenario.gating
    ? `${scenario.pass ? 'PASS' : 'FAIL'} (p95 <= ${scenario.budgetMs} ms)`
    : scenario.budgetMs !== null
      ? `INFO (within ${scenario.budgetMs} ms: ${scenario.pass ? 'yes' : 'no'})`
      : 'INFO';
  console.log(
    `  [${pad(scenario.group, 13)}] ${pad(scenario.title, 52)} reqs ${pad(scenario.requests, 6, true)}  rps ${pad(scenario.rps.toFixed(1), 8, true)}  ` +
      `p50 ${pad(l.p50.toFixed(1), 7, true)}  p95 ${pad(l.p95.toFixed(1), 7, true)}  p99 ${pad(l.p99.toFixed(1), 7, true)}  ` +
      `mean ${pad(l.mean.toFixed(1), 7, true)}  non2xx ${pad(scenario.non2xx, 3, true)}  ${verdict}`,
  );
}

async function runReadScenario(
  baseUrl: string,
  id: string,
  path: string,
  budgetMs: number,
  connections: number,
  durationSeconds: number,
): Promise<ScenarioResult> {
  const instance = autocannon({
    url: baseUrl + path,
    connections,
    duration: durationSeconds,
    timeout: 10,
    headers: { accept: 'application/json' },
  });
  const collector = attachCollector(instance);
  const result: any = await instance;
  const latencyMs = summarizeSamples(collector.samples);
  return {
    id,
    group: 'read',
    title: `GET ${path}`,
    method: 'GET',
    path,
    connections,
    requests: collector.responses,
    durationSeconds: result.duration,
    rps: round1(result.requests.average),
    latencyMs,
    statusCodes: collector.statusCounts,
    non2xx: collector.non2xx,
    errors: result.errors,
    timeouts: result.timeouts,
    budgetMs,
    gating: true,
    pass: latencyMs.p95 <= budgetMs && collector.non2xx === 0 && result.errors === 0 && result.timeouts === 0,
    notes: `${durationSeconds} s at ${connections} keep-alive connections; latency over 2xx responses`,
  };
}

interface FlowEndpoint {
  id: string;
  title: string;
  method: string;
  path: string;
  budgetMs: number;
  gating: boolean;
}

async function runWriteFlow(baseUrl: string, databasePath: string, budgets: Budgets): Promise<ScenarioResult[]> {
  const cfg = budgets.latency;
  const flow = cfg.flow;
  const connections = cfg.connections;
  const writeBudget = cfg.writeP95Ms;
  const endpoints: FlowEndpoint[] = [
    { id: 'write.hold-create', title: 'POST /api/holds', method: 'POST', path: '/api/holds', budgetMs: writeBudget, gating: true },
    { id: 'write.checkout', title: 'POST /api/holds/:id/checkout', method: 'POST', path: '/api/holds/:id/checkout', budgetMs: writeBudget, gating: true },
    { id: 'write.payment-attempt', title: 'POST /api/orders/:id/payment-attempts', method: 'POST', path: '/api/orders/:id/payment-attempts', budgetMs: writeBudget, gating: false },
    { id: 'write.payment-confirm', title: 'POST /api/orders/:id/payment-confirm', method: 'POST', path: '/api/orders/:id/payment-confirm', budgetMs: writeBudget, gating: true },
  ];

  const { users, events } = insertLatencyFixtures(databasePath, {
    users: flow.fixtureUsers,
    events: flow.fixtureEvents,
    seatsPerEvent: flow.seatsPerFixtureEvent,
    priceToman: flow.priceToman,
  });
  const seats: { seatId: string; eventId: string }[] = events.flatMap((event: { id: string; seatIds: string[] }) =>
    event.seatIds.map((seatId: string) => ({ seatId, eventId: event.id })),
  );
  const cycles = connections * flow.cyclesPerConnection;
  if (seats.length < cycles) throw new Error(`not enough fixture seats (${seats.length}) for ${cycles} cycles`);

  let userCursor = 0;
  let seatCursor = 0;
  const expiryYear = new Date().getFullYear() + 8;
  const expiry = `12/${String(expiryYear % 100).padStart(2, '0')}`;
  const headersFor = (context: FlowContext): Record<string, string> => ({
    accept: 'application/json',
    'content-type': 'application/json',
    origin: baseUrl,
    cookie: context.cookie ?? `csrf=${CSRF_TOKEN}`,
    'x-csrf-token': CSRF_TOKEN,
  });

  const requests = [
    {
      // 0: hold create — picks the next fixture user + seat for this cycle.
      setupRequest(req: any, context: FlowContext) {
        const userIndex = userCursor++ % users.length;
        const seat = seats[seatCursor++ % seats.length] ?? { seatId: ZERO_UUID, eventId: ZERO_UUID };
        context.cookie = `sid=${users[userIndex]?.token ?? ''}; csrf=${CSRF_TOKEN}`;
        context.holdId = undefined;
        context.orderId = undefined;
        context.amountToman = undefined;
        context.attemptId = undefined;
        req.method = 'POST';
        req.path = '/api/holds';
        req.headers = headersFor(context);
        req.body = JSON.stringify({ eventId: seat.eventId, seatIds: [seat.seatId] });
        return req;
      },
      onResponse(status: number, body: unknown, context: FlowContext) {
        if (status !== 201) return;
        const json = parseJsonBody(body);
        if (json && typeof json.id === 'string') context.holdId = json.id;
      },
    },
    {
      // 1: checkout — order id + amount come from the hold response.
      setupRequest(req: any, context: FlowContext) {
        req.method = 'POST';
        req.path = `/api/holds/${context.holdId ?? ZERO_UUID}/checkout`;
        req.headers = headersFor(context);
        req.body = '{}';
        return req;
      },
      onResponse(status: number, body: unknown, context: FlowContext) {
        if (status !== 200 && status !== 201) return;
        const json = parseJsonBody(body);
        if (json && json.order && typeof json.order.id === 'string') {
          context.orderId = json.order.id;
          if (typeof json.order.totalToman === 'number') context.amountToman = json.order.totalToman;
        }
      },
    },
    {
      // 2: payment attempt with the success test card.
      setupRequest(req: any, context: FlowContext) {
        req.method = 'POST';
        req.path = `/api/orders/${context.orderId ?? ZERO_UUID}/payment-attempts`;
        req.headers = headersFor(context);
        req.body = JSON.stringify({
          cardNumber: '4242424242424242',
          expiry,
          cvv2: '123',
          cardholderName: 'Perf Tester',
        });
        return req;
      },
      onResponse(status: number, body: unknown, context: FlowContext) {
        if (status !== 201) return;
        const json = parseJsonBody(body);
        if (json && typeof json.id === 'string') context.attemptId = json.id;
      },
    },
    {
      // 3: payment confirm with a fresh Idempotency-Key (UUID v4).
      setupRequest(req: any, context: FlowContext) {
        req.method = 'POST';
        req.path = `/api/orders/${context.orderId ?? ZERO_UUID}/payment-confirm`;
        req.headers = { ...headersFor(context), 'idempotency-key': randomUUID() };
        req.body = JSON.stringify({ attemptId: context.attemptId ?? ZERO_UUID, amountToman: context.amountToman ?? 0 });
        return req;
      },
      onResponse() {
        // Final step of the cycle; the next request resets the context.
      },
    },
  ];

  const totalRequests = cycles * endpoints.length;
  const instance: any = autocannon({ url: baseUrl, connections, amount: totalRequests, timeout: 10, requests });
  const samples: number[][] = endpoints.map(() => []);
  const statusCounts: Record<string, number>[] = endpoints.map(() => ({}));
  const non2xxByEndpoint: number[] = endpoints.map(() => 0);
  const responseCounts: number[] = endpoints.map(() => 0);
  attachCollector(instance, ({ index, statusCode, responseTime }) => {
    if (typeof index !== 'number' || index < 0 || index >= endpoints.length) return;
    responseCounts[index] = (responseCounts[index] ?? 0) + 1;
    const key = String(statusCode);
    const counts = statusCounts[index];
    if (counts) counts[key] = (counts[key] ?? 0) + 1;
    if (statusCode >= 200 && statusCode < 300) samples[index]?.push(responseTime);
    else non2xxByEndpoint[index] = (non2xxByEndpoint[index] ?? 0) + 1;
  });
  const result: any = await instance;
  const durationSeconds = typeof result.duration === 'number' && result.duration > 0 ? result.duration : 1;

  return endpoints.map((endpoint, index) => {
    const endpointSamples = samples[index] ?? [];
    const latencyMs = summarizeSamples(endpointSamples);
    const non2xx = non2xxByEndpoint[index] ?? 0;
    const requestCount = responseCounts[index] ?? 0;
    const withinBudget = latencyMs.p95 <= endpoint.budgetMs;
    return {
      id: endpoint.id,
      group: 'write' as Group,
      title: endpoint.title,
      method: endpoint.method,
      path: endpoint.path,
      connections,
      requests: requestCount,
      durationSeconds,
      rps: round1(requestCount / durationSeconds),
      latencyMs,
      statusCodes: statusCounts[index] ?? {},
      non2xx,
      errors: result.errors,
      timeouts: result.timeouts,
      budgetMs: endpoint.budgetMs,
      gating: endpoint.gating,
      pass: endpoint.gating ? withinBudget && non2xx === 0 && result.errors === 0 && result.timeouts === 0 : withinBudget,
      notes: endpoint.gating
        ? `flow step of ${cycles} cycles (${totalRequests} requests total); errors/timeouts are totals for the whole flow run`
        : `payment attempt measured as part of the flow; compared with writeP95Ms for information only; errors/timeouts are totals for the whole flow run`,
    };
  });
}

async function runRegisterBurst(
  baseUrl: string,
  info: { id: string; endpoint: string; description: string; requests: number; timeoutSeconds: number },
): Promise<ScenarioResult> {
  const runId = randomBytes(4).toString('hex');
  let counter = 0;
  const request = {
    setupRequest(req: any) {
      counter += 1;
      const n = counter;
      req.method = 'POST';
      req.path = '/api/auth/register';
      req.headers = { accept: 'application/json', 'content-type': 'application/json', origin: baseUrl };
      req.body = JSON.stringify({ name: `Perf User ${n}`, email: `perf-reg-${runId}-${n}@perf.local`, password: 'Password1234' });
      return req;
    },
    onResponse() {},
  };
  const instance: any = autocannon({
    url: baseUrl,
    connections: info.requests,
    amount: info.requests,
    timeout: info.timeoutSeconds,
    requests: [request],
  });
  const collector = attachCollector(instance);
  const result: any = await instance;
  const latencyMs = summarizeSamples(collector.samples);
  return {
    id: info.id,
    group: 'informational',
    title: `POST /api/auth/register (burst of ${info.requests})`,
    method: 'POST',
    path: '/api/auth/register',
    connections: info.requests,
    requests: collector.responses,
    durationSeconds: result.duration,
    rps: round1(result.requests.average),
    latencyMs,
    statusCodes: collector.statusCounts,
    non2xx: collector.non2xx,
    errors: result.errors,
    timeouts: result.timeouts,
    budgetMs: null,
    gating: false,
    pass: null,
    notes: info.description,
  };
}

function toMarkdown(report: LatencyReport): string {
  const lines: string[] = [];
  lines.push('# API latency report (C2)');
  lines.push('');
  lines.push(`Generated: ${report.generatedAt} by \`${report.tool}\`.`);
  lines.push('');
  lines.push(
    `Machine: ${report.machine.cpu} (${report.machine.cpuCount} logical CPUs), ${Math.round(report.machine.totalMemoryMb / 1024)} GB RAM, ` +
      `${report.machine.platform} ${report.machine.release} ${report.machine.arch}, Node ${report.node}.`,
  );
  lines.push('');
  lines.push(`Target: ${report.target}.`);
  lines.push('');
  lines.push(
    `Budgets (specs/001/spec.md NFR): read endpoints p95 <= ${report.budgets.readP95Ms} ms; hold create, checkout and payment confirm p95 <= ${report.budgets.writeP95Ms} ms; ` +
      `measured at ${report.budgets.connections} concurrent connections. Reads run for ${report.budgets.readDurationSeconds} s each. ` +
      `The write flow runs ${report.flow.cycles} cycles (${report.flow.connections} connections x ${report.flow.cyclesPerConnection} cycles x 4 requests) against ` +
      `${report.flow.fixtureUsers} fixture users and ${report.flow.fixtureEvents} fixture events x ${report.flow.seatsPerFixtureEvent} seats inserted into the temp database.`,
  );
  lines.push('');
  lines.push('| Endpoint | Budget p95 | Requests | RPS | p50 ms | p95 ms | p99 ms | mean ms | max ms | non-2xx | Result |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const s of report.scenarios) {
    const budget = s.gating ? `<= ${s.budgetMs} ms` : s.budgetMs !== null ? `(${s.budgetMs} ms, info)` : 'informational';
    const verdict = s.gating ? (s.pass ? 'PASS' : 'FAIL') : s.budgetMs !== null ? `INFO (within budget: ${s.pass ? 'yes' : 'no'})` : 'INFO (not gating)';
    lines.push(
      `| \`${s.title}\` | ${budget} | ${s.requests} | ${s.rps.toFixed(1)} | ${s.latencyMs.p50.toFixed(1)} | ${s.latencyMs.p95.toFixed(1)} | ` +
        `${s.latencyMs.p99.toFixed(1)} | ${s.latencyMs.mean.toFixed(1)} | ${s.latencyMs.max.toFixed(1)} | ${s.non2xx} | ${verdict} |`,
    );
  }
  lines.push('');
  lines.push(`Overall: **${report.pass ? 'PASS' : 'FAIL'}** (gating scenarios only).`);
  lines.push('');
  lines.push('## Notes');
  lines.push('');
  lines.push('- Read scenarios: `GET /api/health`, `GET /api/events`, `GET /api/events/:id` for the first published seeded event, each for the full read duration at 50 keep-alive connections.');
  lines.push('- Latency statistics (p50/p95/p99/mean/max) are nearest-rank percentiles over autocannon per-response timings of 2xx responses; non-2xx responses are counted separately (any non-2xx fails a gating scenario). RPS is the mean requests per second reported by autocannon.');
  lines.push('- Write flow: per cycle `POST /api/holds` -> `POST /api/holds/:id/checkout` -> `POST /api/orders/:id/payment-attempts` (success test card 4242 4242 4242 4242) -> `POST /api/orders/:id/payment-confirm` (fresh `Idempotency-Key`, amount from the checkout response). Per-endpoint latency is taken from autocannon per-response timings; errors/timeouts columns are totals for the whole flow run.');
  lines.push('- Payment attempt is measured as part of the flow and compared with the 500 ms write budget for information only; the gating write endpoints are hold create, checkout and payment confirm (spec NFR list).');
  lines.push('- Register burst is informational and does not gate: 50 concurrent unique registrations; bcryptjs cost 12 is synchronous and CPU-bound, so they queue behind each other. Register is not in the spec NFR write list.');
  for (const s of report.scenarios) {
    if (s.group === 'informational') lines.push(`- ${s.title}: ${s.notes}`);
  }
  lines.push('- Status code distribution per scenario is recorded in `reports/perf/latency.json`.');
  lines.push('');
  lines.push('## Re-run');
  lines.push('');
  lines.push('```');
  lines.push('npm run perf:latency');
  lines.push('```');
  lines.push('');
  lines.push('Starts a temp production-mode API server on a free port with a temp seeded SQLite database, runs the scenarios, writes `reports/perf/latency.json` + `reports/perf/latency.md`, then stops the server and deletes the temp database. Local numbers vary with machine load and CPU; compare runs on the same machine.');
  lines.push('');
  return lines.join('\n');
}

async function main(): Promise<number> {
  const budgets = JSON.parse(readFileSync(join(REPO_ROOT, 'perf-budgets.json'), 'utf8')) as Budgets;
  const cfg = budgets.latency;
  const scenarios: ScenarioResult[] = [];

  console.log('Perf latency benchmark — autocannon, production-mode API on a temp port/DB (C2)');
  console.log(
    `budgets: perf-budgets.json (read p95 <= ${cfg.readP95Ms} ms, write p95 <= ${cfg.writeP95Ms} ms at ${cfg.connections} connections)\n`,
  );

  await withTempServer(
    { build: false, env: { IP_MAX_AUTH_PER_WINDOW: '100000', HOLD_LIMIT: '100' }, log: (line: string) => console.log(line) },
    async ({ baseUrl, databasePath }: { baseUrl: string; databasePath: string }) => {
      const eventId = readPublishedEventId(databasePath);
      const reads = [
        { id: 'read.health', path: '/api/health' },
        { id: 'read.events-list', path: '/api/events' },
        { id: 'read.event-detail', path: `/api/events/${eventId}` },
      ];
      for (const read of reads) {
        const scenario = await runReadScenario(baseUrl, read.id, read.path, cfg.readP95Ms, cfg.connections, cfg.durationSeconds);
        scenarios.push(scenario);
        printScenario(scenario);
      }
      const writeScenarios = await runWriteFlow(baseUrl, databasePath, budgets);
      for (const scenario of writeScenarios) {
        scenarios.push(scenario);
        printScenario(scenario);
      }
      for (const info of cfg.informational) {
        if (info.endpoint === 'POST /api/auth/register') {
          const scenario = await runRegisterBurst(baseUrl, info);
          scenarios.push(scenario);
          printScenario(scenario);
        }
      }
    },
  );

  const gating = scenarios.filter((scenario) => scenario.gating);
  const pass = gating.length > 0 && gating.every((scenario) => scenario.pass === true);
  const cpuList = cpus();
  const report: LatencyReport = {
    generatedAt: new Date().toISOString(),
    tool: 'scripts/perf/latency.ts (autocannon)',
    node: process.version,
    machine: {
      platform: platform(),
      release: release(),
      arch: arch(),
      cpu: cpuList[0]?.model?.trim() ?? 'unknown',
      cpuCount: cpuList.length,
      totalMemoryMb: Math.round(totalmem() / (1024 * 1024)),
    },
    target:
      'local production build: Express API (NODE_ENV=production) on a temp localhost port with a temp seeded SQLite database (IP_MAX_AUTH_PER_WINDOW=100000, HOLD_LIMIT=100)',
    budgets: {
      connections: cfg.connections,
      readP95Ms: cfg.readP95Ms,
      writeP95Ms: cfg.writeP95Ms,
      readDurationSeconds: cfg.durationSeconds,
    },
    flow: {
      connections: cfg.connections,
      cyclesPerConnection: cfg.flow.cyclesPerConnection,
      cycles: cfg.connections * cfg.flow.cyclesPerConnection,
      fixtureUsers: cfg.flow.fixtureUsers,
      fixtureEvents: cfg.flow.fixtureEvents,
      seatsPerFixtureEvent: cfg.flow.seatsPerFixtureEvent,
    },
    scenarios,
    pass,
  };

  const outDir = join(REPO_ROOT, 'reports', 'perf');
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, 'latency.json');
  const mdPath = join(outDir, 'latency.md');
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  writeFileSync(mdPath, toMarkdown(report), 'utf8');

  console.log('');
  for (const scenario of gating) {
    if (scenario.pass !== true) {
      console.error(
        `latency: FAIL — ${scenario.title}: p95 ${scenario.latencyMs.p95} ms vs budget ${scenario.budgetMs} ms (non-2xx ${scenario.non2xx})`,
      );
    }
  }
  console.log(`Reports: ${jsonPath}`);
  console.log(`         ${mdPath}`);
  console.log(`Result: ${pass ? 'PASS' : 'FAIL'} — gating scenarios p95 within budget`);
  return pass ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(`latency: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    process.exitCode = 1;
  },
);
