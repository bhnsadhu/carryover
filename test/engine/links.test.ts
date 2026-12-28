import assert from "node:assert/strict";
import { test } from "node:test";
import { meetingLink, showMeetingLinks } from "../../src/engine/links.ts";

const ZOOM = "https://school.zoom.us/j/85112345678?pwd=Ab%2Fc.1";

/** The same way Proofpoint does it: unusual characters become stars, and the end of the link lists them. */
const proofpoint = (address: string) => {
  const kept = address.match(/%/g)?.join("") ?? "";
  return `https://urldefense.com/v3/__${address.replaceAll("%", "*")}__;${Buffer.from(kept).toString("base64url")}!!Ab1c!kQ-x_81$`;
};
const google = (address: string) => `https://www.google.com/url?q=${encodeURIComponent(address)}&sa=D&source=calendar&usg=AOvVaw0`;
const safeLinks = (address: string) => `https://nam02.safelinks.protection.outlook.com/?url=${encodeURIComponent(address)}&data=05%7C02&reserved=0`;

test("finds the meeting behind the filters that schools and companies use", () => {
  const teams = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%22Tid%22%3a%221%22%7d";
  const hidden: [string, string][] = [
    [proofpoint("https://meet.google.com/abc-defg-hij?hs=224"), "https://meet.google.com/abc-defg-hij?hs=224"],
    [proofpoint(ZOOM), ZOOM],
    [proofpoint(teams), teams],
    [safeLinks(teams), teams],
    [google(ZOOM), ZOOM],
    ["https://urldefense.proofpoint.com/v2/url?u=https-3A__school.zoom.us_j_85112345678-3Fpwd-3DAb-252Fc.1&d=DwMF&c=x", ZOOM],
    ["https://linkprotect.cudasvc.com/url?a=https%3a%2f%2fmeet.google.com%2fabc-defg-hij&c=E,1,x", "https://meet.google.com/abc-defg-hij"],
    ["https://secure-web.cisco.com/1aBc-9/https%3A%2F%2Fmeet.google.com%2Fabc-defg-hij", "https://meet.google.com/abc-defg-hij"],
  ];
  for (const [covered, address] of hidden) assert.equal(showMeetingLinks(`Join (${covered}).`), `Join (${address}).`);
});

test("looks through one filter behind another", () => {
  assert.equal(showMeetingLinks(proofpoint(google(ZOOM))), ZOOM);
  assert.equal(showMeetingLinks(safeLinks(proofpoint(google(ZOOM)))), ZOOM);
});

test("fills in several characters that Proofpoint left out in a row", () => {
  const covered = `https://urldefense.com/v3/__https://zoom.us/my/ana?a=**Ab*c__;${Buffer.from("~~~").toString("base64url")}!!x!y$`;
  assert.equal(showMeetingLinks(covered), "https://zoom.us/my/ana?a=~~b~c");
});

test("any other link stays behind its filter", () => {
  const others = [
    proofpoint("https://example.com/form"),
    safeLinks("https://example.com/login?next=https://zoom.us/j/1"),
    `https://calendar.example.com/add?location=${encodeURIComponent(ZOOM)}`,
    // Cut short, so there is no telling where the address ends.
    "https://urldefense.com/v3/__https://zoom.us/j/851123",
    "https://urldefense.com/v3/__https://zoom.us/j/1*__;%%%!!x!y$",
  ];
  for (const link of others) {
    assert.equal(showMeetingLinks(link), link);
    assert.equal(meetingLink(link), null);
  }
});

test("a help page is no meeting", () => {
  const pages = ["https://support.zoom.us/hc/en-us", "https://zoom.us/u/kdialin", "https://teams.microsoft.com/meetingOptions/?id=1", "https://meet.google.com/", "https://help.webex.com/join", "https://zoom.us.example.com/j/1"];
  assert.equal(meetingLink(pages.join("\n")), null);
  assert.equal(meetingLink([...pages, "https://acme.webex.com/acme/j.php?MTID=m1"].join("\n")), "https://acme.webex.com/acme/j.php?MTID=m1");
  assert.equal(meetingLink(null), null);
});

test("words that Google runs into a link are not part of it", () => {
  const plain = "https://zoom.us/j/1?pwd=abc";
  assert.equal(meetingLink(`You’re invited.Join Zoom Meeting${plain}Meeting ID: 1\n\nJoin Zoom Meeting\n${plain}\nMeeting ID: 1`), plain);
  assert.equal(meetingLink(`${plain}\nor without a password: https://zoom.us/j/1`), plain);
});
