import type { FeedDay, LatestChange, SourceView } from "../ui/types.ts";

/** Made-up data for the pieces of the dashboard shown on the homepage. */

export const SAMPLE_EMAIL = "sam@example.com";

export const FIRST_COPY: SourceView = {
  id: "sample",
  kind: "link",
  label: "school.example",
  health: "syncing",
  status: "Copying your calendar for the first time",
  detail: "Soonest events go first. You can close this page.",
  progress: { done: 74, total: 119 },
  copied: 74,
  duplicates: 0,
  spotsDuplicates: false,
  skipDuplicates: true,
  fallbackReminder: 10,
  problems: [],
};

export const LATEST: LatestChange = {
  title: "Advising appointment",
  before: "Tue, Feb 9, 1:00 PM",
  when: "Tue, Feb 9, 2:30 PM",
  at: "Today, 10:15 AM",
  gone: null,
  isOver: false,
};

export const FEED: FeedDay[] = [
  {
    label: "Today",
    entries: [
      { id: 1, at: "10:15 AM", verb: "Moved", title: "Advising appointment", note: null, before: "Tue, Feb 9, 1:00 PM", when: "Tue, Feb 9, 2:30 PM", isGone: false },
      { id: 2, at: "8:45 AM", verb: "Removed", title: "Lab section", note: ", cancelled in Outlook", before: null, when: "Wed, Feb 3, 3:00 PM", isGone: true },
    ],
  },
  {
    label: "Yesterday",
    entries: [{ id: 3, at: "4:30 PM", verb: "Added", title: "Career fair", note: null, before: null, when: "Fri, Feb 12", isGone: false }],
  },
];
