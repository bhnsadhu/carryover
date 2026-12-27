/** What the dashboard shows. Plain text and numbers only, so the homepage can show the same pieces with sample data. */

export interface FeedEntry {
  id: number | string;
  /** When Carryover did it, such as "2:41 PM". */
  at: string;
  verb: string;
  title: string;
  /** Why, or how much, in a few words that carry on from the title. */
  note: string | null;
  /** The time that no longer holds, when something moved. */
  before: string | null;
  when: string | null;
  /** The copy is gone, so its line is quieter. */
  isGone: boolean;
}

export interface FeedDay {
  label: string;
  entries: FeedEntry[];
}

export interface LatestChange {
  title: string;
  before: string | null;
  when: string;
  at: string;
  /** Why there is no copy any more, when there isn't one. */
  gone: string | null;
  /** The event itself is over too, so its time no longer holds. */
  isOver: boolean;
}

export type Health = "fine" | "syncing" | "holding" | "retrying" | "paused" | "waiting" | "outlook" | "calendar";

export interface SourceView {
  id: string;
  kind: "microsoft" | "link";
  label: string;
  health: Health;
  /** One line that says how it is going. */
  status: string;
  /** The line below it, when there is more to say. */
  detail: string | null;
  progress: { done: number; total: number } | null;
  copied: number;
  duplicates: number;
  /** Whether invites sent to the Google address can be told apart at all. */
  spotsDuplicates: boolean;
  skipDuplicates: boolean;
  fallbackReminder: number | null;
  problems: { title: string; reason: string }[];
}

export interface DashboardView {
  email: string;
  title: string;
  subtitle: string;
  needsGoogle: boolean;
  isBusy: boolean;
  /** At least one calendar is running, so there is something to check. */
  canCheck: boolean;
  sources: SourceView[];
  latest: LatestChange | null;
  feed: FeedDay[];
}
