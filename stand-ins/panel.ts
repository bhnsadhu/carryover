import { randomUUID } from "node:crypto";
import type { GraphEvent } from "../src/engine/graph.ts";
import { HOUR } from "../src/engine/time.ts";
import { sampleEvent } from "./school-year.ts";
import type { StandIns, StoredEvent } from "./server.ts";

/** The control panel for a local trial: change something in the pretend Outlook and watch the pretend Google follow. */
export async function panel(outside: StandIns, method: string, path: string, form: URLSearchParams): Promise<{ status: number; body?: string; headers?: Record<string, string> } | null> {
  if (path === "/" && method === "GET") return { status: 200, body: page(outside) };
  if (!path.startsWith("/panel/") || method !== "POST") return null;

  const event = outside.outlook.get(form.get("id") ?? "");
  switch (path) {
    case "/panel/add": {
      const start = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR;
      const id = randomUUID();
      outside.outlook.set(id, sampleEvent(id, form.get("title")?.trim() || "New invite", start, 60, { responseStatus: { response: "notResponded" } }));
      break;
    }
    case "/panel/move":
      if (event) outside.outlook.set(event.id, { ...event, start: later(event.start), end: later(event.end) });
      break;
    case "/panel/cancel":
      if (event) outside.outlook.set(event.id, { ...event, isCancelled: !event.isCancelled });
      break;
    case "/panel/delete":
      if (event) outside.outlook.delete(event.id);
      break;
    case "/panel/revoke":
      outside.revoke(form.get("provider") === "google" ? "google" : "microsoft");
      break;
    case "/panel/publish":
      outside.published = !outside.published;
      break;
    case "/panel/detail":
      outside.showsTitles = !outside.showsTitles;
      break;
    case "/panel/delete-calendar":
      outside.calendars.clear();
      break;
    default:
      return null;
  }
  // The real Outlook takes a moment to send word too.
  setTimeout(() => void outside.notify().catch(() => {}), 200);
  return { status: 303, headers: { location: "/" } };
}

const later = ({ dateTime, timeZone }: GraphEvent["start"]) => ({ dateTime: new Date(Date.parse(`${dateTime.slice(0, 19)}Z`) + HOUR).toISOString().slice(0, 19), timeZone });

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

function shortTime(value: string, allDay: boolean): string {
  const at = new Date(allDay ? `${value.slice(0, 10)}T00:00:00Z` : /Z$/.test(value) ? value : `${value.slice(0, 19)}Z`);
  return at.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", ...(allDay ? { timeZone: "UTC" } : { hour: "numeric", minute: "2-digit" }) });
}

function page(outside: StandIns): string {
  const button = (action: string, label: string, fields: Record<string, string> = {}) =>
    `<form method="post" action="/panel/${action}">${Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${name}" value="${escape(value)}">`).join("")}<button>${label}</button></form>`;

  const upcoming = [...outside.outlook.values()].sort((a, b) => a.start.dateTime.localeCompare(b.start.dateTime)).slice(0, 14);
  const inOutlook = upcoming.map((event) => {
    const title = escape(event.subject ?? "");
    return `<tr><td>${event.isCancelled ? `<s>${title}</s>` : title}</td><td>${shortTime(event.start.dateTime, Boolean(event.isAllDay))}</td><td class="buttons">${event.isAllDay ? "" : button("move", "An hour later", { id: event.id })}${button("cancel", event.isCancelled ? "Bring back" : "Cancel", { id: event.id })}${button("delete", "Delete", { id: event.id })}</td></tr>`;
  });
  const onGoogle = outside.copies().slice(0, 14).map((copy: StoredEvent) => `<tr><td>${escape(copy.summary ?? "")}${copy.status === "tentative" ? " <small>(unanswered)</small>" : ""}</td><td>${shortTime(copy.start.date ?? copy.start.dateTime ?? "", Boolean(copy.start.date))}</td></tr>`);

  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="4"><title>Pretend Outlook and Google</title>
<style>body{font:15px/1.5 system-ui;margin:32px auto;max-width:1200px;padding:0 20px;color:#0a0a0a}main{display:grid;grid-template-columns:3fr 2fr;gap:40px}table{width:100%;border-collapse:collapse}td{padding:6px 12px 6px 0;border-bottom:1px solid #eee;white-space:nowrap}.buttons,.row{display:flex;gap:6px;flex-wrap:wrap}form{display:inline-flex;gap:6px}button,input{font:inherit;padding:3px 9px}h2{margin:0 0 8px}code{background:#f2f2f2;padding:2px 6px;overflow-wrap:anywhere}</style>
<h1>Pretend Outlook and Google</h1>
<p>Nothing here is real. Carryover runs at <a href="${escape(outside.appUrl)}">${escape(outside.appUrl)}</a> and talks to these two instead of to Microsoft and Google. For the link route, paste <code>${escape(outside.link)}</code></p>
<div class="row">${button("revoke", "End Google access", { provider: "google" })}${button("revoke", "End Microsoft access", { provider: "microsoft" })}${button("publish", outside.published ? "Unpublish the link" : "Publish the link again")}${button("detail", outside.showsTitles ? "Publish busy times only" : "Publish all details again")}${button("delete-calendar", "Delete the Google calendar")}</div>
<main><section><h2>In Outlook (${outside.outlook.size})</h2><form method="post" action="/panel/add"><input name="title" placeholder="New invite" aria-label="Title"><button>Send invite</button></form><table>${inOutlook.join("")}</table></section>
<section><h2>On Google (${outside.copies().length})</h2><table>${onGoogle.join("") || "<tr><td>Nothing yet</td></tr>"}</table></section></main></html>`;
}
