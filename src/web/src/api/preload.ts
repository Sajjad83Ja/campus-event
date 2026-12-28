// DEF-01 (LCP): client half of the server-inlined event preload contract.
//
// The server serves GET/HEAD `/events/<uuid>` HTML with this block injected just before the
// module script:
//   <script type="application/json" id="event-preload" data-event-id="<uuid>">{...}</script>
// where the JSON is the exact `GET /api/events/:id` body with `<`, `>`, `&` and U+2028/9
// escaped as \uXXXX, and `data-event-id` is the exact path segment from the URL (the same
// string `useParams()` gives the route).
//
// Seeding the TanStack Query cache with it at boot lets the event detail page render on its
// first paint without a `GET /api/events/:id` round-trip. The entry is fresh for the default
// `QUERY_STALE_TIME_MS`, after which (or on invalidation) the normal fetch resumes.
//
// Every failure mode degrades to "no preload": block absent (Vite dev server, unit tests,
// older cached HTML), malformed JSON, missing/inconsistent attributes -> null, never throws.
import type { QueryClient } from '@tanstack/react-query';

import { queryKeys } from './queries';
import type { EventDetail } from './types.gen';

export const EVENT_PRELOAD_ID = 'event-preload';

export interface EventPreload {
  id: string;
  data: EventDetail;
}

/** Minimal structural guard so a non-event JSON body (e.g. an error envelope) is never seeded. */
function isEventDetail(value: unknown, expectedId: string): value is EventDetail {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Partial<EventDetail>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id === expectedId &&
    typeof candidate.title === 'string' &&
    Array.isArray(candidate.seats)
  );
}

/**
 * Reads `#event-preload` from the document. Returns `{ id, data }` where `id` is the
 * `data-event-id` path segment, or `null` when the block is absent, malformed, or its JSON
 * `id` disagrees with `data-event-id`. Never throws; SSR/test-safe (`document` may be absent).
 */
export function readEventPreload(
  doc: Document | null = typeof document === 'undefined' ? null : document,
): EventPreload | null {
  if (!doc) return null;
  const element = doc.getElementById(EVENT_PRELOAD_ID);
  if (!element) return null;
  const id = element.getAttribute('data-event-id');
  if (!id) return null;
  const text = element.textContent;
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isEventDetail(parsed, id)) return null;
    return { id, data: parsed };
  } catch {
    return null;
  }
}

/**
 * Seeds the event detail cache entry keyed by the preload's own `data-event-id` (so a
 * client-side navigation from /events/A to /events/B leaves A's entry under A and fetches B
 * normally). Idempotent. Returns true when an entry was seeded.
 */
export function seedEventPreload(queryClient: QueryClient, doc?: Document | null): boolean {
  const preload = readEventPreload(doc);
  if (!preload) return false;
  queryClient.setQueryData(queryKeys.events.detail(preload.id), preload.data);
  return true;
}
