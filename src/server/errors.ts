/** Someone has to sign in again (or publish the link again) before syncing can go on. */
export class Disconnected extends Error {
  readonly side: "google" | "outlook";

  constructor(side: "google" | "outlook", message: string) {
    super(message);
    this.name = "Disconnected";
    this.side = side;
  }
}

/** The calendar Carryover created was deleted on Google. */
export class CalendarMissing extends Error {
  constructor() {
    super("The Google calendar Carryover writes to was deleted");
    this.name = "CalendarMissing";
  }
}

/** Google won't take this one event. The others can still go. */
export class EventRefused extends Error {
  constructor() {
    super("Google would not accept this event");
    this.name = "EventRefused";
  }
}

/** Safe to show to the person using the app. */
export class UserError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "UserError";
    this.code = code;
  }
}
