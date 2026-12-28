// @vitest-environment jsdom
// DEF-01 (LCP): server-inlined event preload (#event-preload) — reader, cache seeding at boot,
// and EventDetailPage rendering from the seeded entry without a GET /api/events/:id request.
// Contract: GET/HEAD /events/<uuid> HTML carries
//   <script type="application/json" id="event-preload" data-event-id="<uuid>">{escaped JSON}</script>
// just before the module script; the JSON is the exact GET /api/events/:id body.
import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EVENT_PRELOAD_ID,
  readEventPreload,
  seedEventPreload,
} from '../../../src/web/src/api/preload';
import { createQueryClient, queryKeys } from '../../../src/web/src/api/queries';
import type { EventDetail, Seat } from '../../../src/web/src/api/types.gen';
import EventDetailPage from '../../../src/web/src/features/events/EventDetailPage';

const EVENT_A = '11111111-1111-4111-8111-111111111111';
const EVENT_B = '22222222-2222-4222-8222-222222222222';

const TITLE_A = 'همایش پیش‌بارگذاری‌شده';
const TITLE_B = 'کارگاه مسیر دوم';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
  return json({ error: { code, message } }, status);
}

function makeSeats(): Seat[] {
  return [
    { id: 's-a-1', rowLabel: 'A', seatNumber: 1, label: 'A-1', status: 'available' },
    { id: 's-a-2', rowLabel: 'A', seatNumber: 2, label: 'A-2', status: 'available' },
  ];
}

function makeEventDetail(id: string, title: string): EventDetail {
  return {
    id,
    title,
    description: 'توضیح رویداد برای آزمون پیش‌بارگذاری.',
    venue: 'سالن اصلی دانشگاه',
    // 19:00–21:30 Asia/Tehran on Saturday 12 Dey 1405 (2027-01-02).
    startAt: '2027-01-02T15:30:00.000Z',
    endAt: '2027-01-02T18:00:00.000Z',
    priceToman: 120_000,
    status: 'published',
    rows: 1,
    seatsPerRow: 2,
    seats: makeSeats(),
  };
}

/** Mirrors the server escaping: `<`, `>`, `&`, U+2028/9 become \uXXXX inside the JSON text. */
function escapeForHtmlScript(jsonText: string): string {
  return jsonText.replace(/[<>&\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function addPreloadBlock(dataEventId: string | null, textContent: string): HTMLScriptElement {
  const element = document.createElement('script');
  element.type = 'application/json';
  element.id = EVENT_PRELOAD_ID;
  if (dataEventId !== null) element.setAttribute('data-event-id', dataEventId);
  element.textContent = textContent;
  document.body.appendChild(element);
  return element;
}

function addValidPreload(event: EventDetail): void {
  addPreloadBlock(event.id, escapeForHtmlScript(JSON.stringify(event)));
}

type Handler = (url: URL, init: RequestInit) => Response | undefined;

function mockApi(handler: Handler) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname === '/api/auth/me') {
      return errorResponse(401, 'UNAUTHENTICATED', 'برای ادامه باید وارد شوید.');
    }
    return handler(url, init ?? {}) ?? errorResponse(404, 'NOT_FOUND', 'موردی یافت نشد.');
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function eventDetailCalls(fetchMock: ReturnType<typeof mockApi>, id: string): number {
  return fetchMock.mock.calls.filter(([input]) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return new URL(raw, 'http://localhost').pathname === `/api/events/${id}`;
  }).length;
}

/** Mirrors the app boot in App.tsx: create the client, then seed from #event-preload. */
function bootQueryClient() {
  const queryClient = createQueryClient();
  seedEventPreload(queryClient);
  return queryClient;
}

function renderDetail(path: string, queryClient = bootQueryClient()) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <div data-testid="events-stub" /> },
      { path: '/events/:id', element: <EventDetailPage /> },
      { path: '/login', element: <div data-testid="login-stub" /> },
      { path: '/checkout/:holdId', element: <div data-testid="checkout-stub" /> },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, queryClient };
}

beforeEach(() => {
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  document.getElementById(EVENT_PRELOAD_ID)?.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// readEventPreload
// ---------------------------------------------------------------------------

describe('readEventPreload', () => {
  it('returns null when the block is absent (dev server, older HTML, tests)', () => {
    expect(document.getElementById(EVENT_PRELOAD_ID)).toBeNull();
    expect(readEventPreload()).toBeNull();
  });

  it('parses the server-escaped JSON and returns { id, data }', () => {
    const event = makeEventDetail(EVENT_A, 'کارگاه <طراحی> & «رابط»');
    addValidPreload(event);
    expect(readEventPreload()).toEqual({ id: EVENT_A, data: event });
  });

  it('returns null (never throws) on malformed JSON', () => {
    addPreloadBlock(EVENT_A, '{"id": "broken"');
    expect(() => readEventPreload()).not.toThrow();
    expect(readEventPreload()).toBeNull();
  });

  it('returns null when data-event-id or the JSON body is missing', () => {
    const event = makeEventDetail(EVENT_A, TITLE_A);
    addPreloadBlock(null, JSON.stringify(event));
    expect(readEventPreload()).toBeNull();
    document.getElementById(EVENT_PRELOAD_ID)?.remove();

    addPreloadBlock(EVENT_A, '');
    expect(readEventPreload()).toBeNull();
  });

  it('returns null for JSON that is not an event detail (error envelope, array, null)', () => {
    for (const body of ['{"error":{"code":"NOT_FOUND","message":"x"}}', '[]', 'null', '"text"']) {
      addPreloadBlock(EVENT_A, body);
      expect(readEventPreload()).toBeNull();
      document.getElementById(EVENT_PRELOAD_ID)?.remove();
    }
  });

  it('returns null when the JSON id disagrees with data-event-id', () => {
    addPreloadBlock(EVENT_A, JSON.stringify(makeEventDetail(EVENT_B, TITLE_B)));
    expect(readEventPreload()).toBeNull();
  });

  it('returns null without a document (SSR/test safety)', () => {
    // `null` stands in for a runtime without `document` (the default parameter guards
    // `typeof document === 'undefined'`).
    expect(readEventPreload(null)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// seedEventPreload
// ---------------------------------------------------------------------------

describe('seedEventPreload', () => {
  it('seeds the event detail entry keyed by data-event-id and marks it fresh', () => {
    const event = makeEventDetail(EVENT_A, TITLE_A);
    addValidPreload(event);
    const queryClient = createQueryClient();

    expect(seedEventPreload(queryClient)).toBe(true);
    expect(queryClient.getQueryData(queryKeys.events.detail(EVENT_A))).toEqual(event);
    const state = queryClient.getQueryState(queryKeys.events.detail(EVENT_A));
    expect(state?.status).toBe('success');
    expect(state?.fetchStatus).toBe('idle');
    // Fresh for QUERY_STALE_TIME_MS (30 s), so mounting observers do not refetch immediately.
    expect(queryClient.getQueryCache().find({ queryKey: queryKeys.events.detail(EVENT_A) })?.isStale()).toBe(false);
  });

  it('is a no-op returning false when the block is absent or malformed', () => {
    const queryClient = createQueryClient();
    expect(seedEventPreload(queryClient)).toBe(false);

    addPreloadBlock(EVENT_A, '{oops');
    expect(seedEventPreload(queryClient)).toBe(false);
    expect(queryClient.getQueryData(queryKeys.events.detail(EVENT_A))).toBeUndefined();
  });

  it('seeds only under the block id — a different route id is not seeded', () => {
    addValidPreload(makeEventDetail(EVENT_A, TITLE_A));
    const queryClient = createQueryClient();

    expect(seedEventPreload(queryClient)).toBe(true);
    expect(queryClient.getQueryData(queryKeys.events.detail(EVENT_A))).toBeDefined();
    expect(queryClient.getQueryData(queryKeys.events.detail(EVENT_B))).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// EventDetailPage with / without a preload
// ---------------------------------------------------------------------------

describe('EventDetailPage preload seeding', () => {
  it('renders from the seeded entry without calling GET /api/events/:id', async () => {
    const event = makeEventDetail(EVENT_A, TITLE_A);
    addValidPreload(event);
    const fetchMock = mockApi((url) =>
      url.pathname === `/api/events/${EVENT_A}` ? json(event) : undefined,
    );
    const queryClient = createQueryClient();
    expect(seedEventPreload(queryClient)).toBe(true);

    renderDetail(`/events/${EVENT_A}`, queryClient);

    expect(
      await screen.findByRole('heading', { level: 1, name: TITLE_A }),
    ).toBeInTheDocument();
    // Flush pending effects/microtasks: nothing triggers a refetch of the fresh seeded entry.
    await act(async () => {
      await Promise.resolve();
    });
    expect(eventDetailCalls(fetchMock, EVENT_A)).toBe(0);
    expect(queryClient.getQueryState(queryKeys.events.detail(EVENT_A))?.fetchStatus).toBe('idle');
    expect(queryClient.getQueryData(queryKeys.events.detail(EVENT_A))).toEqual(event);
  });

  it('fetches normally when the block is absent', async () => {
    const event = makeEventDetail(EVENT_A, TITLE_A);
    const fetchMock = mockApi((url) =>
      url.pathname === `/api/events/${EVENT_A}` ? json(event) : undefined,
    );

    renderDetail(`/events/${EVENT_A}`);

    expect(
      await screen.findByRole('heading', { level: 1, name: TITLE_A }),
    ).toBeInTheDocument();
    expect(eventDetailCalls(fetchMock, EVENT_A)).toBe(1);
  });

  it('ignores malformed JSON, does not throw, and fetches', async () => {
    addPreloadBlock(EVENT_A, '{"id":');
    const event = makeEventDetail(EVENT_A, TITLE_A);
    const fetchMock = mockApi((url) =>
      url.pathname === `/api/events/${EVENT_A}` ? json(event) : undefined,
    );

    expect(() => renderDetail(`/events/${EVENT_A}`)).not.toThrow();

    expect(
      await screen.findByRole('heading', { level: 1, name: TITLE_A }),
    ).toBeInTheDocument();
    expect(eventDetailCalls(fetchMock, EVENT_A)).toBe(1);
  });

  it('ignores a block for another event id and fetches the routed event', async () => {
    addValidPreload(makeEventDetail(EVENT_A, TITLE_A));
    const eventB = makeEventDetail(EVENT_B, TITLE_B);
    const fetchMock = mockApi((url) =>
      url.pathname === `/api/events/${EVENT_B}` ? json(eventB) : undefined,
    );
    const queryClient = createQueryClient();
    seedEventPreload(queryClient);

    renderDetail(`/events/${EVENT_B}`, queryClient);

    expect(
      await screen.findByRole('heading', { level: 1, name: TITLE_B }),
    ).toBeInTheDocument();
    expect(eventDetailCalls(fetchMock, EVENT_B)).toBe(1);
    // The preloaded event stays keyed under its own id; the routed event got its own entry.
    expect(queryClient.getQueryData(queryKeys.events.detail(EVENT_A))).toEqual(
      makeEventDetail(EVENT_A, TITLE_A),
    );
    expect(queryClient.getQueryData(queryKeys.events.detail(EVENT_B))).toEqual(eventB);
  });

  it('keeps the preload keyed under A on client-side navigation A -> B and fetches B', async () => {
    const eventA = makeEventDetail(EVENT_A, TITLE_A);
    addValidPreload(eventA);
    const eventB = makeEventDetail(EVENT_B, TITLE_B);
    const fetchMock = mockApi((url) =>
      url.pathname === `/api/events/${EVENT_B}` ? json(eventB) : undefined,
    );
    const queryClient = createQueryClient();
    seedEventPreload(queryClient);

    const { router } = renderDetail(`/events/${EVENT_A}`, queryClient);
    expect(
      await screen.findByRole('heading', { level: 1, name: TITLE_A }),
    ).toBeInTheDocument();
    expect(eventDetailCalls(fetchMock, EVENT_A)).toBe(0);

    await act(async () => {
      await router.navigate(`/events/${EVENT_B}`);
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: TITLE_B }),
    ).toBeInTheDocument();
    expect(eventDetailCalls(fetchMock, EVENT_B)).toBe(1);
    expect(eventDetailCalls(fetchMock, EVENT_A)).toBe(0);
    expect(queryClient.getQueryData(queryKeys.events.detail(EVENT_A))).toEqual(eventA);
  });

  it('resumes the normal fetch after invalidation', async () => {
    const event = makeEventDetail(EVENT_A, TITLE_A);
    addValidPreload(event);
    const fetchMock = mockApi((url) =>
      url.pathname === `/api/events/${EVENT_A}` ? json(event) : undefined,
    );
    const queryClient = createQueryClient();
    seedEventPreload(queryClient);

    renderDetail(`/events/${EVENT_A}`, queryClient);
    expect(
      await screen.findByRole('heading', { level: 1, name: TITLE_A }),
    ).toBeInTheDocument();
    expect(eventDetailCalls(fetchMock, EVENT_A)).toBe(0);

    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.events.detail(EVENT_A) });
    });

    await waitFor(() => expect(eventDetailCalls(fetchMock, EVENT_A)).toBe(1));
  });
});

// ---------------------------------------------------------------------------
// DEF-01 lever B: no Latin text on the event detail page (Vazirmatn-latin.woff2 stays
// unrequested). Seat-map keyboard hint uses the Persian key names inside plain <kbd>.
// ---------------------------------------------------------------------------

describe('EventDetailPage Latin-free rendered text (DEF-01 font subset)', () => {
  it('renders no Latin letters for a normal published event and Persian <kbd> key names', async () => {
    const event = makeEventDetail(EVENT_A, TITLE_A);
    addValidPreload(event);
    mockApi((url) => (url.pathname === `/api/events/${EVENT_A}` ? json(event) : undefined));

    renderDetail(`/events/${EVENT_A}`);
    const heading = await screen.findByRole('heading', { level: 1, name: TITLE_A });
    const page = heading.closest('[data-page="event-detail"]');
    expect(page).not.toBeNull();
    expect((page?.textContent ?? '').match(/[A-Za-z]+/g) ?? []).toEqual([]);

    const keys = Array.from(page?.querySelectorAll('.seat-map__hint kbd') ?? []);
    expect(keys.map((key) => key.textContent)).toEqual(['اینتر', 'فاصله']);
    for (const key of keys) expect(key).not.toHaveAttribute('dir');
  });
});
