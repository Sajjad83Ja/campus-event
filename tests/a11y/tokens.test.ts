// @R53 @R57 @R58 — design tokens match docs/ux/tokens.json + design-tokens.md verbatim, contrast
// pairs meet WCAG 2.2 AA, CSS uses logical properties, and reduced-motion / focus-visible /
// skip-link / self-hosted fonts are present.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const read = (relative: string): string => readFileSync(`${ROOT}${relative}`, 'utf8');

const tokensCss = read('src/web/src/styles/tokens.css');
const baseCss = read('src/web/src/styles/base.css');
const componentsCss = read('src/web/src/styles/components.css');
const indexCss = read('src/web/src/styles/index.css');
const tokensJson = JSON.parse(read('docs/ux/tokens.json')) as {
  colour: Record<string, string>;
  contrast: Record<string, number>;
  font: { display: string; body: string; fallback: string[] };
  fontSize: Record<string, string>;
  lineHeight: Record<string, number>;
  fontWeight: Record<string, number>;
  space: Record<string, string>;
  radius: Record<string, string>;
  shadow: Record<string, string>;
  zIndex: Record<string, number>;
  focus: { ring: string; ringOnDark: string };
  size: Record<string, string>;
  motion: Record<string, string | number>;
};

/** Extracts every `--name: value;` declaration from the CSS text. */
function parseCustomProperties(css: string): Map<string, string> {
  const map = new Map<string, string>();
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match: RegExpExecArray | null = re.exec(withoutComments);
  while (match) {
    const name = match[1];
    const value = match[2];
    if (name && value) map.set(name, value.trim().replace(/\s+/g, ' '));
    match = re.exec(withoutComments);
  }
  return map;
}

const cssTokens = parseCustomProperties(tokensCss);

/** design-tokens.md writes spaces after commas in shadows/easing; tokens.json omits them. */
const compact = (value: string): string => value.replace(/,\s+/g, ',');

// ---------------------------------------------------------------------------
// WCAG 2.x relative luminance / contrast
// ---------------------------------------------------------------------------
function channelToLinear(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const channels = [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4),
  );
  return [linear[0] ?? 0, linear[1] ?? 0, linear[2] ?? 0];
}

function luminance(hex: string): number {
  const [r, g, b] = channelToLinear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

const colour = (name: keyof typeof tokensJson.colour): string => {
  const value = tokensJson.colour[name];
  if (!value) throw new Error(`Missing token colour ${String(name)}`);
  return value;
};

describe('design tokens match docs/ux/tokens.json and design-tokens.md (@R53 @R57)', () => {
  it('colour tokens are copied verbatim (all 20 values, exact case)', () => {
    const expected: Record<string, string> = {
      '--paper': colour('paper'),
      '--surface': colour('surface'),
      '--surface-sunk': colour('surfaceSunk'),
      '--ink': colour('ink'),
      '--ink-soft': colour('inkSoft'),
      '--ink-mute': colour('inkMute'),
      '--ink-on-dark': colour('inkOnDark'),
      '--lapis': colour('lapis'),
      '--lapis-deep': colour('lapisDeep'),
      '--lapis-soft': colour('lapisSoft'),
      '--saffron': colour('saffron'),
      '--saffron-soft': colour('saffronSoft'),
      '--saffron-ink': colour('saffronInk'),
      '--turquoise': colour('turquoise'),
      '--turquoise-soft': colour('turquoiseSoft'),
      '--pomegranate': colour('pomegranate'),
      '--pomegranate-soft': colour('pomegranateSoft'),
      '--held': colour('held'),
      '--border': colour('border'),
      '--border-strong': colour('borderStrong'),
    };
    for (const [token, value] of Object.entries(expected)) {
      expect(cssTokens.get(token), `${token} should be ${value}`).toBe(value);
    }
    // Focus tokens from design-tokens.md §1
    expect(cssTokens.get('--focus')).toBe(colour('ink'));
    expect(cssTokens.get('--focus-halo')).toBe(colour('saffron'));
  });

  it('typography tokens match exactly', () => {
    expect(cssTokens.get('--font-display')).toBe(
      `"${tokensJson.font.display}", "${tokensJson.font.body}", "Tahoma", sans-serif`,
    );
    expect(cssTokens.get('--font-body')).toBe(
      `"${tokensJson.font.body}", "Tahoma", "Segoe UI", sans-serif`,
    );
    expect(cssTokens.get('--fs-display')).toBe(tokensJson.fontSize.display);
    expect(cssTokens.get('--fs-h1')).toBe(tokensJson.fontSize.h1);
    expect(cssTokens.get('--fs-h2')).toBe(tokensJson.fontSize.h2);
    expect(cssTokens.get('--fs-h3')).toBe(tokensJson.fontSize.h3);
    expect(cssTokens.get('--fs-body')).toBe(tokensJson.fontSize.body);
    expect(cssTokens.get('--fs-sm')).toBe(tokensJson.fontSize.sm);
    expect(cssTokens.get('--fs-xs')).toBe(tokensJson.fontSize.xs);
    expect(cssTokens.get('--fs-price')).toBe(tokensJson.fontSize.price);
    expect(cssTokens.get('--fs-date-day')).toBe(tokensJson.fontSize.dateDay);
    expect(cssTokens.get('--fs-countdown')).toBe(tokensJson.fontSize.countdown);

    expect(cssTokens.get('--lh-tight')).toBe(String(tokensJson.lineHeight.tight));
    expect(cssTokens.get('--lh-heading')).toBe(String(tokensJson.lineHeight.heading));
    expect(cssTokens.get('--lh-body')).toBe(String(tokensJson.lineHeight.body));
    expect(cssTokens.get('--fw-regular')).toBe(String(tokensJson.fontWeight.regular));
    expect(cssTokens.get('--fw-medium')).toBe(String(tokensJson.fontWeight.medium));
    expect(cssTokens.get('--fw-bold')).toBe(String(tokensJson.fontWeight.bold));
    expect(cssTokens.get('--fw-heavy')).toBe(String(tokensJson.fontWeight.heavy));
  });

  it('spacing, radius, shadow, z-index, focus, size and motion tokens match exactly', () => {
    for (const [key, value] of Object.entries(tokensJson.space)) {
      expect(cssTokens.get(`--space-${key}`), `--space-${key}`).toBe(value);
    }
    for (const [key, value] of Object.entries(tokensJson.radius)) {
      expect(cssTokens.get(`--radius-${key}`), `--radius-${key}`).toBe(value);
    }
    for (const [key, value] of Object.entries(tokensJson.shadow)) {
      expect(compact(cssTokens.get(`--shadow-${key}`) ?? ''), `--shadow-${key}`).toBe(compact(value));
    }
    for (const [key, value] of Object.entries(tokensJson.zIndex)) {
      expect(cssTokens.get(`--z-${key}`), `--z-${key}`).toBe(String(value));
    }
    expect(cssTokens.get('--focus-ring')).toBe(tokensJson.focus.ring);
    expect(cssTokens.get('--focus-ring-on-dark')).toBe(tokensJson.focus.ringOnDark);
    expect(cssTokens.get('--tap-min')).toBe(tokensJson.size.tapMin);
    expect(cssTokens.get('--tap-seat')).toBe(tokensJson.size.tapSeat);
    expect(cssTokens.get('--container')).toBe(tokensJson.size.container);
    expect(cssTokens.get('--header-h')).toBe(tokensJson.size.header);
    expect(cssTokens.get('--dur-fast')).toBe(String(tokensJson.motion.fast));
    expect(cssTokens.get('--dur-base')).toBe(String(tokensJson.motion.base));
    expect(cssTokens.get('--dur-slow')).toBe(String(tokensJson.motion.slow));
    expect(compact(cssTokens.get('--ease') ?? '')).toBe(compact(String(tokensJson.motion.ease)));
  });

  it('index.css imports tokens -> base -> components in order', () => {
    const imports = [...indexCss.matchAll(/@import\s+["']\.\/([a-z-]+\.css)["']/g)].map((m) => m[1]);
    expect(imports).toEqual(['tokens.css', 'base.css', 'components.css']);
  });
});

describe('WCAG contrast pairs (@R53)', () => {
  const pairs: Array<{ name: string; fg: string; bg: string; min: number; documented: number }> = [
    { name: 'ink on paper (body)', fg: colour('ink'), bg: colour('paper'), min: 4.5, documented: 15.12 },
    { name: 'ink on surface', fg: colour('ink'), bg: colour('surface'), min: 4.5, documented: 16.89 },
    { name: 'ink-soft on paper (meta)', fg: colour('inkSoft'), bg: colour('paper'), min: 4.5, documented: 6.69 },
    { name: 'ink-soft on surface', fg: colour('inkSoft'), bg: colour('surface'), min: 4.5, documented: 7.47 },
    { name: 'ink-mute on paper (captions, placeholders)', fg: colour('inkMute'), bg: colour('paper'), min: 4.5, documented: 4.93 },
    { name: 'ink-mute on surface', fg: colour('inkMute'), bg: colour('surface'), min: 4.5, documented: 5.51 },
    { name: 'lapis on paper (links)', fg: colour('lapis'), bg: colour('paper'), min: 4.5, documented: 9.89 },
    { name: 'ink-on-dark on lapis (primary button)', fg: colour('inkOnDark'), bg: colour('lapis'), min: 4.5, documented: 10.46 },
    { name: 'ink-on-dark on lapis-deep (playbill, footer)', fg: colour('inkOnDark'), bg: colour('lapisDeep'), min: 4.5, documented: 13.47 },
    { name: 'saffron on lapis-deep (date chip)', fg: colour('saffron'), bg: colour('lapisDeep'), min: 4.5, documented: 7.6 },
    { name: 'ink on saffron (selected seat, date chip)', fg: colour('ink'), bg: colour('saffron'), min: 4.5, documented: 9.03 },
    { name: 'saffron-ink on saffron-soft (countdown banner, warning badge)', fg: colour('saffronInk'), bg: colour('saffronSoft'), min: 4.5, documented: 8.12 },
    { name: 'pomegranate on pomegranate-soft (error alert, error badge)', fg: colour('pomegranate'), bg: colour('pomegranateSoft'), min: 4.5, documented: 5.42 },
    { name: 'lapis on lapis-soft (info alert, refunded badge)', fg: colour('lapis'), bg: colour('lapisSoft'), min: 4.5, documented: 8.97 },
    { name: 'ink on lapis-soft', fg: colour('ink'), bg: colour('lapisSoft'), min: 4.5, documented: 13.71 },
    { name: 'white on pomegranate (error/danger button)', fg: '#FFFFFF', bg: colour('pomegranate'), min: 4.5, documented: 6.54 },
    { name: 'white on turquoise (success)', fg: '#FFFFFF', bg: colour('turquoise'), min: 4.5, documented: 6.05 },
    { name: 'turquoise on paper ("available" text)', fg: colour('turquoise'), bg: colour('paper'), min: 4.5, documented: 5.31 },
    { name: 'turquoise on surface', fg: colour('turquoise'), bg: colour('surface'), min: 4.5, documented: 5.93 },
    { name: 'turquoise on turquoise-soft (paid badge)', fg: colour('turquoise'), bg: colour('turquoiseSoft'), min: 4.5, documented: 5.0 },
    { name: 'ink on turquoise-soft (success alert)', fg: colour('ink'), bg: colour('turquoiseSoft'), min: 4.5, documented: 14.24 },
    { name: 'ink on held (held seat glyph)', fg: colour('ink'), bg: colour('held'), min: 4.5, documented: 13.12 },
    { name: 'pomegranate on paper (error text)', fg: colour('pomegranate'), bg: colour('paper'), min: 4.5, documented: 5.74 },
    // UI component outlines need ≥ 3:1 (WCAG 1.4.11)
    { name: 'border-strong on paper (control outlines)', fg: colour('borderStrong'), bg: colour('paper'), min: 3, documented: 3.28 },
    { name: 'border-strong on surface', fg: colour('borderStrong'), bg: colour('surface'), min: 3, documented: 3.66 },
    { name: 'focus ink ring on paper', fg: colour('ink'), bg: colour('paper'), min: 3, documented: 15.12 },
    { name: 'focus saffron halo on paper', fg: colour('saffron'), bg: colour('paper'), min: 1.5, documented: 1.67 },
  ];

  for (const pair of pairs) {
    it(`${pair.name}: ≥ ${pair.min}:1 (doc ${pair.documented})`, () => {
      const ratio = contrast(pair.fg, pair.bg);
      expect(ratio, `${pair.fg} on ${pair.bg} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(pair.min);
    });
  }

  it('documented contrast table in tokens.json agrees with computed values (±0.15)', () => {
    const checks: Array<[string, string, string]> = [
      ['inkOnPaper', colour('ink'), colour('paper')],
      ['inkSoftOnPaper', colour('inkSoft'), colour('paper')],
      ['inkMuteOnPaper', colour('inkMute'), colour('paper')],
      ['inkMuteOnSurface', colour('inkMute'), colour('surface')],
      ['lapisOnPaper', colour('lapis'), colour('paper')],
      ['paperOnLapisDeep', colour('paper'), colour('lapisDeep')],
      ['saffronOnLapisDeep', colour('saffron'), colour('lapisDeep')],
      ['inkOnSaffron', colour('ink'), colour('saffron')],
      ['saffronInkOnSaffronSoft', colour('saffronInk'), colour('saffronSoft')],
      ['whiteOnPomegranate', '#FFFFFF', colour('pomegranate')],
      ['whiteOnTurquoise', '#FFFFFF', colour('turquoise')],
      ['turquoiseOnPaper', colour('turquoise'), colour('paper')],
      ['inkOnTurquoiseSoft', colour('ink'), colour('turquoiseSoft')],
      ['inkOnHeld', colour('ink'), colour('held')],
      ['borderStrongOnPaper', colour('borderStrong'), colour('paper')],
    ];
    for (const [key, fg, bg] of checks) {
      const documented = tokensJson.contrast[key];
      expect(documented, `tokens.json contrast.${key}`).toBeTypeOf('number');
      const computed = contrast(fg, bg);
      expect(Math.abs(computed - (documented ?? 0)), `${key}: computed ${computed.toFixed(2)} vs doc ${documented}`).toBeLessThan(0.15);
    }
  });

  it('components.css never uses --border for a control outline (decorative only)', () => {
    // Inputs / selects / seats / buttons must use --border-strong, --ink or --pomegranate.
    expect(componentsCss).toMatch(/\.input,[\s\S]*?border:\s*1\.5px solid var\(--border-strong\)/);
    expect(componentsCss).toMatch(/\.seat\s*\{[\s\S]*?border:\s*1\.5px solid var\(--border-strong\)/);
  });
});

describe('CSS hygiene: logical properties, motion, focus, fonts (@R57 @R58)', () => {
  const allCss = `${baseCss}\n${componentsCss}`;
  const stripped = allCss.replace(/\/\*[\s\S]*?\*\//g, '');

  it('base.css and components.css use tokens only — no raw hex or rgb()/rgba() colours', () => {
    const raw = stripped.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? [];
    expect(raw, `raw colours found: ${raw.join(', ')}`).toEqual([]);
  });

  it('uses logical properties — no physical margin/padding/border-left|right or text-align left/right', () => {
    const physical = [
      /(?:^|[\s;{])(margin|padding)-(?:left|right)\s*:/g,
      /(?:^|[\s;{])border-(?:left|right)(?:-[a-z]+)?\s*:/g,
      /(?:^|[\s;{])text-align\s*:\s*(?:left|right)\b/g,
      /(?:^|[\s;{])float\s*:\s*(?:left|right)\b/g,
    ];
    const hits: string[] = [];
    for (const re of physical) {
      const matches = stripped.match(re);
      if (matches) hits.push(...matches.map((m) => m.trim()));
    }
    expect(hits, `physical properties found: ${hits.join(', ')}`).toEqual([]);
  });

  it('has no bare `left:` / `right:` layout offsets (except inside @keyframes or transforms)', () => {
    const withoutKeyframes = stripped.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    const withoutTransforms = withoutKeyframes.replace(/transform\s*:[^;]+;/g, '');
    const hits = withoutTransforms.match(/(?:^|[\s;{])(left|right)\s*:/g) ?? [];
    expect(hits.map((h) => h.trim()), `bare left/right offsets: ${hits.join(', ')}`).toEqual([]);
  });

  it('includes prefers-reduced-motion that disables transitions and animations', () => {
    expect(baseCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(baseCss).toMatch(/animation-duration:\s*0\.01ms/);
    expect(baseCss).toMatch(/transition-duration:\s*0\.01ms/);
  });

  it('has a visible :focus-visible ring that is never removed', () => {
    expect(baseCss).toContain(':focus-visible');
    expect(baseCss).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus\)/);
    expect(baseCss).toMatch(/:focus-visible\s*\{[^}]*box-shadow:\s*0 0 0 5px var\(--focus-halo\)/);
    expect(stripped).not.toMatch(/:focus-visible\s*\{[^}]*outline\s*:\s*(?:none|0)\b/);
  });

  it('styles the skip link, .sr-only and the .site-shell landmarks', () => {
    expect(baseCss).toContain('.skip-link');
    expect(baseCss).toMatch(/\.skip-link:focus/);
    expect(baseCss).toContain('.sr-only');
    expect(componentsCss).toContain('.site-shell');
    expect(allCss).toContain('.site-main');
    expect(componentsCss).toContain('.site-header');
    expect(componentsCss).toContain('.site-footer');
  });

  it('styles every B5 shell/state hook', () => {
    const hooks = [
      '.state-view',
      '.state-view--empty',
      '.state-view--error',
      '.state-view--loading',
      '.state-view__title',
      '.state-view__description',
      '.state-view__actions',
      '.state-view__icon',
      '.state-view__skeletons',
      '.skeleton-row',
      '.alert.alert--error',
      '.alert__title',
      '.error-summary',
      '.user-chip',
      '.header-badge',
      '.site-nav__link',
      '.btn.btn--primary',
      '.btn.btn--secondary',
      '.btn.btn--ghost',
      '.btn.btn--sm',
      '.status-page',
      '.status-page__code',
      '.footer-grid',
      '.footer-brand',
      '.footer-col',
      '.footer-base',
      '.brand__name',
      '.header-inner',
      '.header-user',
    ];
    for (const hook of hooks) {
      const needle = hook.replace(/\.alert\.alert--error/, '.alert--error').replace(/\.btn\.btn--/, '.btn--');
      expect(componentsCss, `missing style hook ${hook}`).toContain(needle.replace(/^\./, '.'));
    }
  });

  it('does not overuse !important (only the [hidden] override and reduced-motion)', () => {
    const importantCount = (stripped.match(/!important/g) ?? []).length;
    expect(importantCount).toBeLessThanOrEqual(8);
    // Reduced-motion block legitimately uses !important (4 declarations) + the [hidden] override.
    expect((componentsCss.match(/!important/g) ?? []).length).toBe(0);
    expect(baseCss).toMatch(/\[hidden\]\s*\{\s*display:\s*none !important;/);
  });

  it('@font-face declarations use local /fonts/*.woff2 only, with swap and unicode-range', () => {
    const faces = [...tokensCss.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(faces.length).toBe(4);
    for (const face of faces) {
      expect(face).toMatch(/url\("\/fonts\/(?:Vazirmatn|Lalezar)-(?:arabic|latin)\.woff2"\)/);
      expect(face).toContain('font-display: swap');
      expect(face).toContain('unicode-range:');
      expect(face).not.toMatch(/https?:\/\//);
    }
    expect(tokensCss).not.toMatch(/https?:\/\//);
    expect(baseCss).not.toMatch(/https?:\/\//);
    expect(componentsCss).not.toMatch(/https?:\/\//);
  });

  it('seat targets meet ≥ 40px desktop / ≥ 32px mobile and never below 24px', () => {
    expect(tokensCss).toMatch(/--tap-seat:\s*40px/);
    expect(componentsCss).toMatch(/@media \(max-width: 560px\)[\s\S]*?--tap-seat:\s*32px/);
    expect(componentsCss).toMatch(/\.seat\s*\{[\s\S]*?min-inline-size:\s*24px/);
  });

  it('no inline style attributes are required by primitives (CSP style-src self)', () => {
    const uiFiles = ['Button.tsx', 'Field.tsx', 'Input.tsx', 'PasswordInput.tsx', 'Alert.tsx', 'Badge.tsx', 'Dialog.tsx', 'Toast.tsx', 'Skeleton.tsx', 'Tabs.tsx'];
    for (const file of uiFiles) {
      const src = read(`src/web/src/components/ui/${file}`);
      expect(src, `${file} must not use style={{`).not.toMatch(/\bstyle=\{\{/);
    }
    const seatMap = read('src/web/src/components/SeatMap.tsx');
    const countdown = read('src/web/src/components/Countdown.tsx');
    expect(seatMap).not.toMatch(/\bstyle=\{\{/);
    expect(countdown).not.toMatch(/\bstyle=\{\{/);
  });
});
