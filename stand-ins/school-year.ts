import type { GraphEvent } from "../src/engine/graph.ts";
import { DAY, HOUR, MINUTE } from "../src/engine/time.ts";
import type { StandIns } from "./server.ts";

const utc = (at: number) => ({ dateTime: new Date(at).toISOString().slice(0, 19), timeZone: "UTC" });

/** Midnight in this computer's time zone, `days` from today. */
function midnight(days: number): number {
  const date = new Date();
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}

export function sampleEvent(id: string, subject: string, start: number, minutes: number, over: Partial<GraphEvent> = {}): GraphEvent {
  return {
    id,
    type: "singleInstance",
    subject,
    start: utc(start),
    end: utc(start + minutes * MINUTE),
    isAllDay: false,
    isCancelled: false,
    showAs: "busy",
    responseStatus: { response: "accepted" },
    attendees: [],
    isReminderOn: true,
    reminderMinutesBeforeStart: 15,
    ...over,
  };
}

/** Fills the stand-in Outlook with a believable student's calendar: classes, a club, and a few one-offs. */
export function fillCalendar(outside: StandIns): void {
  const add = (event: GraphEvent) => outside.outlook.set(event.id, event);

  const weekly = (series: string, subject: string, weekdays: number[], hour: number, minutes: number, place: string) => {
    for (let day = 0; day < 116; day++) {
      const start = midnight(day) + hour * HOUR;
      if (!weekdays.includes(new Date(start).getDay())) continue;
      const { dateTime } = utc(start);
      add(sampleEvent(`${series}-${dateTime.slice(0, 10)}`, subject, start, minutes, { type: "occurrence", seriesMasterId: series, originalStart: `${dateTime}Z`, location: { displayName: place } }));
    }
  };
  weekly("data-structures", "Data structures lecture", [1, 3, 5], 11, 50, "Hall 1404");
  weekly("lab", "Lab section", [2], 15, 110, "Room 218");
  weekly("statistics", "Statistics lecture", [2, 4], 9.5, 75, "Hall 150");
  weekly("robotics", "Robotics club", [4], 18, 90, "Workshop B");

  add(sampleEvent("advising", "Advising appointment", midnight(2) + 13 * HOUR, 30, {
    location: { displayName: "Office 12" },
    organizer: { emailAddress: { name: "Advising desk", address: "advising@school.example" } },
    body: { content: "Bring your degree plan." },
  }));
  add(sampleEvent("project", "Group project check-in", midnight(1) + 16.5 * HOUR, 45, {
    responseStatus: { response: "notResponded" },
    onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/stand-in" },
  }));
  add(sampleEvent("study", "Study group", midnight(1) + 19 * HOUR, 60, {
    location: { displayName: "Library, floor 2" },
    // This one also went to the Google address, so it is already on that calendar.
    attendees: [{ emailAddress: { name: "Sam Lee", address: "sam.lee@gmail.com" } }],
  }));
  add({ ...sampleEvent("fair", "Career fair", 0, 0), isAllDay: true, start: utc(Date.parse(new Date(Date.now() + 9 * DAY).toISOString().slice(0, 10))), end: utc(Date.parse(new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10))) });
}
