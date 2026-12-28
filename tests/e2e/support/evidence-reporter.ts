// Custom Playwright reporter: writes compact, committed evidence under reports/e2e/:
//   - run-summary.json / run-summary.md  (per-project pass/fail/skip counts, failed test details)
//   - axe-summary.json                   (aggregated axe scans attached by support/axe.ts)
// Playwright's own HTML report and traces stay git-ignored; these files are the durable record.
import { mkdirSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';

import type { AxeScanRecord } from './axe';

interface TestRecord {
  project: string;
  browser: string;
  title: string;
  file: string;
  line: number;
  status: TestResult['status'];
  expectedStatus: TestCase['expectedStatus'];
  durationMs: number;
  retry: number;
  tags: string[];
  errors?: string[];
}

interface ProjectTotals {
  browser: string;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  flaky: number;
  timedOut: number;
  interrupted: number;
  durationMs: number;
}

interface AxeRecord extends AxeScanRecord {
  project: string;
  browser: string;
  test: string;
}

interface SmokeProjectInfo {
  name: string;
  browser: string;
  registered: boolean;
  status: 'registered' | 'skipped (opt-in)';
}

interface SmokeProjectsSummary {
  enabled: boolean;
  optInFlag: string;
  requires: string;
  projects: SmokeProjectInfo[];
  note: string;
}

// Mirrors the opt-in smoke projects in playwright.config.ts. They are only registered when
// E2E_SMOKE=1 (and after `npx playwright install firefox webkit`), so a default Chromium run
// reports them as "skipped (opt-in)" instead of a silent 0/0/0 row.
const SMOKE_PROJECTS: ReadonlyArray<{ name: string; browser: string }> = [
  { name: 'firefox-smoke', browser: 'firefox' },
  { name: 'webkit-smoke', browser: 'webkit' },
];
const SMOKE_OPT_IN_FLAG = 'E2E_SMOKE=1';
const SMOKE_REQUIRES = 'npx playwright install firefox webkit';
const SMOKE_NOTE_DISABLED =
  'Smoke projects (firefox, webkit) are opt-in via E2E_SMOKE=1 and require `npx playwright install firefox webkit`; the committed evidence is the Chromium run.';
const SMOKE_NOTE_ENABLED =
  'Smoke projects (firefox-smoke, webkit-smoke) were registered because E2E_SMOKE=1 was set (they require `npx playwright install firefox webkit`).';

const ANSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const MAX_ERROR_LINES = 25;

function cleanError(message: string): string {
  return message
    .replace(ANSI_RE, '')
    .split(/\r?\n/)
    .slice(0, MAX_ERROR_LINES)
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .slice(0, 4000);
}

function projectKey(test: TestCase): string {
  return test.parent.project()?.name ?? 'default';
}

function browserName(test: TestCase): string {
  const use = test.parent.project()?.use as { browserName?: string } | undefined;
  return use?.browserName ?? 'chromium';
}

export default class EvidenceReporter implements Reporter {
  private startedAt = '';
  private records: TestRecord[] = [];
  private axe: AxeRecord[] = [];
  private configuredProjects: Array<{ name: string; browser: string }> = [];
  private suiteFiles: string[] = [];

  onBegin(config: FullConfig, suite: Suite): void {
    this.startedAt = new Date().toISOString();
    this.records = [];
    this.axe = [];
    this.configuredProjects = config.projects.map((project) => ({
      name: project.name,
      browser: String((project.use as { browserName?: string }).browserName ?? 'chromium'),
    }));
    try {
      this.suiteFiles = suite.allTests().map((test) => this.relFile(test.location.file));
    } catch (error) {
      console.error('[evidence-reporter] could not list suite files:', error);
    }
  }

  private relFile(file: string): string {
    return relative(process.cwd(), file).split(sep).join('/');
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    try {
      this.recordTest(test, result);
    } catch (error) {
      console.error('[evidence-reporter] failed to record test result:', error);
    }
  }

  private recordTest(test: TestCase, result: TestResult): void {
    const project = projectKey(test);
    const browser = browserName(test);

    for (const attachment of result.attachments) {
      if (!attachment.name.startsWith('axe:') || !attachment.body) continue;
      try {
        const parsed = JSON.parse(attachment.body.toString('utf8')) as AxeScanRecord;
        this.axe.push({ ...parsed, project, browser, test: test.title });
      } catch {
        // Ignore malformed attachment bodies; the test itself already asserted on the scan.
      }
    }

    const record: TestRecord = {
      project,
      browser,
      title: test.title,
      file: this.relFile(test.location.file),
      line: test.location.line,
      status: result.status,
      expectedStatus: test.expectedStatus,
      durationMs: Math.round(result.duration),
      retry: result.retry,
      tags: [...test.tags],
    };
    if (result.status !== 'passed' && result.status !== 'skipped') {
      const errors = result.errors
        .map((error) => cleanError(error.message ?? String(error.value ?? '')))
        .filter((text) => text.length > 0);
      if (errors.length > 0) record.errors = errors;
      const stdout = result.stdout.map((chunk) => chunk.toString()).join('').trim();
      if (stdout) record.errors = [...(record.errors ?? []), `stdout:\n${stdout.slice(-1000)}`];
    }
    this.records.push(record);
  }

  async onEnd(result: FullResult): Promise<void> {
    try {
      this.writeEvidence(result);
    } catch (error) {
      console.error('[evidence-reporter] failed to write reports/e2e evidence:', error);
    }
  }

  private writeEvidence(result: FullResult): void {
    // `config.rootDir` is the testDir (tests/e2e); the repo root is the process cwd.
    const repoRoot = process.cwd();
    const reportsDir = resolve(repoRoot, 'reports', 'e2e');
    mkdirSync(reportsDir, { recursive: true });

    const projects: Record<string, ProjectTotals> = {};
    for (const project of this.configuredProjects) {
      projects[project.name] = {
        browser: project.browser,
        total: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        flaky: 0,
        timedOut: 0,
        interrupted: 0,
        durationMs: 0,
      };
    }
    for (const record of this.records) {
      const bucket = (projects[record.project] ??= {
        browser: record.browser,
        total: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        flaky: 0,
        timedOut: 0,
        interrupted: 0,
        durationMs: 0,
      });
      bucket.total += 1;
      bucket.durationMs += record.durationMs;
      switch (record.status) {
        case 'passed':
          if (record.retry > 0) bucket.flaky += 1;
          else bucket.passed += 1;
          break;
        case 'failed':
          bucket.failed += 1;
          break;
        case 'timedOut':
          bucket.timedOut += 1;
          break;
        case 'skipped':
          bucket.skipped += 1;
          break;
        case 'interrupted':
          bucket.interrupted += 1;
          break;
      }
    }

    const totals = Object.values(projects).reduce(
      (acc, bucket) => ({
        total: acc.total + bucket.total,
        passed: acc.passed + bucket.passed,
        failed: acc.failed + bucket.failed + bucket.timedOut,
        skipped: acc.skipped + bucket.skipped,
        flaky: acc.flaky + bucket.flaky,
      }),
      { total: 0, passed: 0, failed: 0, skipped: 0, flaky: 0 },
    );

    const generatedAt = new Date().toISOString();
    const configuredNames = new Set(this.configuredProjects.map((project) => project.name));
    const smokeEnabled = SMOKE_PROJECTS.some((project) => configuredNames.has(project.name));
    const smokeProjects: SmokeProjectsSummary = {
      enabled: smokeEnabled,
      optInFlag: SMOKE_OPT_IN_FLAG,
      requires: SMOKE_REQUIRES,
      projects: SMOKE_PROJECTS.map((project) => ({
        name: project.name,
        browser: project.browser,
        registered: configuredNames.has(project.name),
        status: configuredNames.has(project.name) ? 'registered' : 'skipped (opt-in)',
      })),
      note: smokeEnabled ? SMOKE_NOTE_ENABLED : SMOKE_NOTE_DISABLED,
    };
    const runSummary = {
      generatedAt,
      startedAt: this.startedAt,
      finishedAt: generatedAt,
      durationMs: Math.round(result.duration),
      status: result.status,
      totals,
      projects,
      smokeProjects,
      testFiles: [...new Set(this.suiteFiles)].sort(),
      tests: this.records,
    };
    writeFileSync(resolve(reportsDir, 'run-summary.json'), `${JSON.stringify(runSummary, null, 2)}\n`);

    const blockers = this.axe.flatMap((scan) =>
      scan.seriousCritical.map((violation) => ({
        scan: scan.name,
        project: scan.project,
        url: scan.url,
        id: violation.id,
        impact: violation.impact,
        nodes: violation.nodeCount,
      })),
    );
    const triage = this.axe.flatMap((scan) =>
      scan.moderateMinor.map((violation) => ({
        scan: scan.name,
        project: scan.project,
        url: scan.url,
        id: violation.id,
        impact: violation.impact,
        nodes: violation.nodeCount,
      })),
    );
    const axeSummary = {
      generatedAt,
      standard: 'WCAG 2.2 AA (axe tags: wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22a, wcag22aa)',
      failureThreshold: 'serious and critical violations fail the scan; moderate/minor are reported for triage',
      totals: {
        scans: this.axe.length,
        scansWithBlocking: this.axe.filter((scan) => scan.seriousCritical.length > 0).length,
        scansWithTriage: this.axe.filter((scan) => scan.moderateMinor.length > 0).length,
        blockingViolations: blockers.length,
        triageViolations: triage.length,
      },
      blocking: blockers,
      triage,
      scans: this.axe.map((scan) => ({
        name: scan.name,
        project: scan.project,
        browser: scan.browser,
        url: scan.url,
        seriousCritical: scan.seriousCritical.map((v) => `${v.id}(${v.impact})x${v.nodeCount}`),
        moderateMinor: scan.moderateMinor.map((v) => `${v.id}(${v.impact})x${v.nodeCount}`),
        incomplete: scan.incomplete,
      })),
    };
    writeFileSync(resolve(reportsDir, 'axe-summary.json'), `${JSON.stringify(axeSummary, null, 2)}\n`);

    writeFileSync(resolve(reportsDir, 'run-summary.md'), this.renderMarkdown(runSummary, axeSummary));
  }

  private renderMarkdown(
    run: {
      generatedAt: string;
      durationMs: number;
      status: string;
      totals: { total: number; passed: number; failed: number; skipped: number; flaky: number };
      projects: Record<string, ProjectTotals>;
      smokeProjects: SmokeProjectsSummary;
      testFiles: string[];
      tests: TestRecord[];
    },
    axe: { totals: { scans: number; blockingViolations: number; triageViolations: number } },
  ): string {
    const lines: string[] = [];
    lines.push('# E2E run summary');
    lines.push('');
    lines.push(`- Generated: ${run.generatedAt}`);
    lines.push(`- Runner status: ${run.status}`);
    lines.push(`- Duration: ${(run.durationMs / 1000).toFixed(1)} s`);
    lines.push(
      `- Totals: ${run.totals.total} tests, ${run.totals.passed} passed, ${run.totals.failed} failed, ${run.totals.skipped} skipped, ${run.totals.flaky} flaky`,
    );
    lines.push(`- ${run.smokeProjects.note}`);
    lines.push('');
    lines.push('## Projects and browsers');
    lines.push('');
    lines.push('| Project | Browser | Total | Passed | Failed | Timed out | Skipped | Flaky |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const [name, p] of Object.entries(run.projects)) {
      lines.push(
        `| ${name} | ${p.browser} | ${p.total} | ${p.passed} | ${p.failed} | ${p.timedOut} | ${p.skipped} | ${p.flaky} |`,
      );
    }
    for (const smoke of run.smokeProjects.projects) {
      if (smoke.registered) continue; // already listed from the configured projects above
      lines.push(`| ${smoke.name} | ${smoke.browser} | skipped (opt-in) | — | — | — | — | — |`);
    }
    lines.push('');
    lines.push('## Axe (WCAG 2.2 AA)');
    lines.push('');
    lines.push(
      `- Scans: ${axe.totals.scans}; serious/critical violations: ${axe.totals.blockingViolations}; moderate/minor findings for triage: ${axe.totals.triageViolations}`,
    );
    lines.push('- Details: `reports/e2e/axe-summary.json`');
    lines.push('');
    lines.push('## Test files');
    lines.push('');
    for (const file of run.testFiles) lines.push(`- ${file}`);
    lines.push('');

    const failed = run.tests.filter(
      (t) => t.status !== 'passed' && t.status !== 'skipped',
    );
    lines.push('## Failed or timed-out tests');
    lines.push('');
    if (failed.length === 0) {
      lines.push('None.');
    } else {
      for (const record of failed) {
        lines.push(`### [${record.project}] ${record.title}`);
        lines.push('');
        lines.push(`- File: ${record.file}:${record.line}`);
        lines.push(`- Status: ${record.status}`);
        if (record.tags.length > 0) lines.push(`- Tags: ${record.tags.join(' ')}`);
        for (const error of record.errors ?? []) {
          lines.push('');
          lines.push('```text');
          lines.push(error);
          lines.push('```');
        }
        lines.push('');
      }
    }
    lines.push('');
    return lines.join('\n');
  }

  printsToStdio(): boolean {
    return false;
  }
}
