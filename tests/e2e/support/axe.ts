// axe-core scan helper: WCAG 2.2 AA rule set, fails only on serious/critical violations,
// prints moderate/minor findings for triage, and attaches a compact JSON record that the
// evidence reporter aggregates into reports/e2e/axe-summary.json.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type TestInfo } from '@playwright/test';

export const WCAG22AA_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22a',
  'wcag22aa',
];

export interface AxeNodeSummary {
  target: string;
  summary: string;
}

export interface AxeViolationSummary {
  id: string;
  impact: string;
  help: string;
  nodeCount: number;
  nodes: AxeNodeSummary[];
}

export interface AxeScanRecord {
  name: string;
  url: string;
  seriousCritical: AxeViolationSummary[];
  moderateMinor: AxeViolationSummary[];
  incomplete: number;
}

export interface AxeScanOptions {
  include?: string;
  exclude?: string[];
}

const MAX_NODES = 6;

function summarizeViolations(
  violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations'],
): AxeViolationSummary[] {
  return violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact ?? 'unknown',
    help: violation.help,
    nodeCount: violation.nodes.length,
    nodes: violation.nodes.slice(0, MAX_NODES).map((node) => ({
      target: node.target.join(' '),
      summary: (node.failureSummary ?? '').split('\n').slice(0, 5).join(' | ').slice(0, 400),
    })),
  }));
}

/**
 * Waits for fonts/animations/network to settle, runs axe with WCAG 2.2 AA tags and returns the
 * compact record. Serious/critical violations fail the calling test with a readable summary.
 */
export async function runAxe(
  page: Page,
  name: string,
  testInfo: TestInfo,
  options: AxeScanOptions = {},
): Promise<AxeScanRecord> {
  // Let fonts load and in-flight data requests finish before measuring contrast/structure.
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page
    .evaluate(async () => {
      const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
      if (fonts && typeof fonts.ready?.then === 'function') await fonts.ready;
      await new Promise((resolve) => setTimeout(resolve, 150));
    })
    .catch(() => undefined);

  let builder = new AxeBuilder({ page }).withTags(WCAG22AA_TAGS);
  if (options.include) builder = builder.include(options.include);
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector);

  const results = await builder.analyze();
  const all = summarizeViolations(results.violations);
  const blocking = all.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const triage = all.filter((v) => v.impact !== 'serious' && v.impact !== 'critical');

  const record: AxeScanRecord = {
    name,
    url: page.url(),
    seriousCritical: blocking,
    moderateMinor: triage,
    incomplete: results.incomplete.length,
  };

  await testInfo.attach(`axe:${name}`, {
    body: JSON.stringify(record),
    contentType: 'application/json',
  });

  if (triage.length > 0) {
    // Triage info only: moderate/minor findings never fail a test.
    console.log(
      `[axe:triage] ${name}: ${triage
        .map((v) => `${v.id} (${v.impact}, ${v.nodeCount} node${v.nodeCount === 1 ? '' : 's'})`)
        .join(', ')}`,
    );
  }

  expect(
    blocking,
    `axe WCAG 2.2 AA serious/critical violations on "${name}" (${record.url}):\n${JSON.stringify(blocking, null, 2)}`,
  ).toEqual([]);

  return record;
}
