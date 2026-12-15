export type ColumnMappingToType<
    T extends (typeof ColumnMappings)[keyof typeof ColumnMappings],
> = T extends `blob${number}`
    ? string
    : T extends `double${number}`
      ? number
      : never;

/**
 * This maps logical column names to the actual column names in the data store.
 */

export const ColumnMappings = {
    /**
     * blobs
     */
    host: "blob1",
    userAgent: "blob2",
    path: "blob3",
    country: "blob4",
    referrer: "blob5",
    browserName: "blob6",
    deviceModel: "blob7",
    siteId: "blob8",
    browserVersion: "blob9",
    deviceType: "blob10",
    utmSource: "blob11",
    utmMedium: "blob12",
    utmCampaign: "blob13",
    utmTerm: "blob14",
    utmContent: "blob15",

    /**
     * doubles
     */

    // this record is a new visitor (every 24h)
    newVisitor: "double1",

    // this record is a new session (resets after 30m inactivity)
    newSession: "double2",

    // this record is the bounce value
    bounce: "double3",
} as const;

/**
 * Column mappings for the custom events dataset (eventsDataset).
 * Written by app/analytics/events.ts.
 */
export const EventColumnMappings = {
    siteId: "blob1",
    eventName: "blob2",
    host: "blob3",
    path: "blob4",
    eventData: "blob5",
    country: "blob6",
    browserName: "blob7",
    deviceType: "blob8",

    // always 1; SUM(_sample_interval) is the event count
    count: "double1",
} as const;
