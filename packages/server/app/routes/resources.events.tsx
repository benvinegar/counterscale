import { useMemo, useState } from "react";
import { useFetcher } from "react-router";

import type { LoaderFunctionArgs } from "react-router";

import { getFiltersFromSearchParams, paramsFromUrl } from "~/lib/utils";
import PaginatedTableCard from "~/components/PaginatedTableCard";
import { SearchFilters } from "~/lib/types";
import { requireAuth } from "~/lib/auth";
import { validateEventName } from "~/analytics/events";

export async function loader({ context, request }: LoaderFunctionArgs) {
    await requireAuth(request, context.cloudflare.env);
    const { analyticsEngine } = context;

    const { interval, site, page = 1 } = paramsFromUrl(request.url);

    const url = new URL(request.url);
    const tz = url.searchParams.get("timezone") || "UTC";
    const filters = getFiltersFromSearchParams(url.searchParams);

    // With ?event=<name>, break that event down by its property sets.
    const event = url.searchParams.get("event");
    if (event !== null) {
        // the name is interpolated into the AE query: only accept names the
        // collector would have accepted
        if (validateEventName(event)) {
            return { countsByProperty: [], page: Number(page) };
        }
        const rows: [string, number][] =
            await analyticsEngine.getCountByEventData(
                site,
                event,
                interval,
                tz,
                filters,
                Number(page),
            );
        return {
            // [key, label] tuples: the key stays unique, the label is readable
            countsByProperty: rows.map(
                ([data, count]) =>
                    [[data, formatEventData(data)], count] as [
                        [string, string],
                        number,
                    ],
            ),
            page: Number(page),
        };
    }

    return {
        countsByProperty: await analyticsEngine.getCountByEvent(
            site,
            interval,
            tz,
            filters,
            Number(page),
        ),
        page: Number(page),
    };
}

/**
 * Turns a stored eventData string into a readable label, e.g.
 * '{"app":"x","platform":"mac"}' -> "app: x · platform: mac".
 */
export function formatEventData(raw: string): string {
    if (!raw) return "(no properties)";
    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const parts = Object.entries(parsed).map(
                ([key, value]) => `${key}: ${String(value)}`,
            );
            if (parts.length) return parts.join(" · ");
        }
    } catch {
        // fall through: show the raw string
    }
    return raw;
}

// Custom events (e.g. tagged clicks). Only the path, country, browser and
// device filters apply here; referrer and UTM filters are ignored because
// events don't record them. Clicking an event shows a breakdown by its
// properties (data-counterscale-event-<key> attributes / trackEvent props).
export const EventsCard = ({
    siteId,
    interval,
    filters,
    timezone,
}: {
    siteId: string;
    interval: string;
    filters: SearchFilters;
    timezone: string;
}) => {
    const [selectedEvent, setSelectedEvent] = useState<string | null>(null);

    // memoized: PaginatedTableCard refetches whenever this object changes
    const cardFilters = useMemo(
        () => (selectedEvent ? { ...filters, event: selectedEvent } : filters),
        [filters, selectedEvent],
    );

    return (
        <PaginatedTableCard
            // remount on drill-in/out so pagination starts at page 1
            key={selectedEvent ?? ""}
            siteId={siteId}
            interval={interval}
            columnHeaders={
                selectedEvent
                    ? [
                          <button
                              key="back"
                              onClick={() => setSelectedEvent(null)}
                              className="hover:underline text-left"
                              title="Back to all events"
                          >
                              ← {selectedEvent}
                          </button>,
                          "Count",
                      ]
                    : ["Event", "Count"]
            }
            dataFetcher={useFetcher<typeof loader>()}
            filters={cardFilters}
            loaderUrl="/resources/events"
            timezone={timezone}
            onClick={selectedEvent ? undefined : setSelectedEvent}
        />
    );
};
