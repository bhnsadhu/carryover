/**
 * Messages that arrive on the dashboard after a redirect. The address bar only ever carries
 * a code from this list, so a link can't put words in Carryover's mouth.
 */
export const NOTICES = {
  not_ready: {
    title: "Sign-in isn’t switched on yet",
    detail: "This copy of Carryover still needs its Google sign-in set up. Please come back soon.",
  },
  in_app: {
    title: "Open this page in Safari or Chrome",
    detail: "Google doesn’t allow sign-ins inside another app. Use this app’s menu to open the page in your browser, or copy the address below.",
  },
  cancelled: { title: "Nothing was connected", detail: "You left before finishing. Start again whenever you like." },
  expired: { title: "That sign-in ran out", detail: "It took more than ten minutes, or it began in another browser. Please try once more." },
  google_failed: { title: "Google didn’t finish the sign-in", detail: "This is usually over in a minute. Please try again." },
  calendar_box: {
    title: "The calendar box was left unchecked",
    detail: "Google signed you in without letting Carryover make a calendar. Try again and check the box next to the calendar permission.",
  },
  full: { title: "Every place is taken", detail: "Carryover runs on free hosting and has no room for new accounts right now. You can run your own copy from the code." },
  school_approval: {
    title: "Your school or work has to approve apps",
    detail: "Microsoft won’t let you connect this one by yourself. A calendar link works without any approval, so use that instead.",
  },
  microsoft_failed: { title: "Microsoft didn’t finish the sign-in", detail: "Please try again. If it keeps happening, a calendar link does the same job." },
  microsoft_offline: { title: "Microsoft didn’t allow lasting access", detail: "Try again and accept every permission, or syncing would stop within an hour." },
  too_many: { title: "That’s as many calendars as fit", detail: "You can connect up to five Outlook calendars. Disconnect one to make room." },
  deleted: { title: "Your account is deleted", detail: "Everything Carryover stored about you is erased, and it can no longer reach your calendars." },
  calendar_left: {
    title: "The copies are still on Google",
    detail: "Syncing has stopped, but Google wouldn’t delete the calendar. You can do it yourself: in Google Calendar, go to Settings, pick the Outlook calendar, then Remove calendar.",
  },
  deleted_calendar_left: {
    title: "Your account is deleted, but the copies are still on Google",
    detail: "Everything Carryover stored about you is erased. Google wouldn’t delete the calendar, so please do that yourself: in Google Calendar, go to Settings, pick the Outlook calendar, then Remove calendar.",
  },
  busy_only: {
    title: "Outlook is only sharing when you’re busy",
    detail: "Every copy will just say Busy. For real titles, publish the calendar again with “Can view all details”, then connect the new link.",
  },
} as const satisfies Record<string, { title: string; detail: string }>;

export type NoticeCode = keyof typeof NOTICES;

export function isNotice(code: unknown): code is NoticeCode {
  return typeof code === "string" && Object.hasOwn(NOTICES, code);
}
