import { test } from "node:test";
import assert from "node:assert/strict";
import { findMeetingLink } from "../meeting-links.js";

const TEAMS_URL =
  "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%22Tid%22%3a%22x%22%7d";
const MEET_URL = "https://meet.google.com/abc-defg-hij";

test("uses Owl's Teams meeting URL first", () => {
  const link = findMeetingLink({
    teamsMeetingUrl: TEAMS_URL,
    descriptionText: `Or join ${MEET_URL}`,
  });
  assert.deepEqual(link, { service: "Teams", joinLabel: "Join Teams meeting", url: TEAMS_URL });
});

test("uses a conference property before the description", () => {
  const link = findMeetingLink({
    conferenceUrls: [MEET_URL],
    descriptionText: "https://us02web.zoom.us/j/123456789",
  });
  assert.equal(link.service, "Google Meet");
});

test("finds a Teams link behind link text in HTML, decoding &amp;", () => {
  const html = `<a href="https://teams.microsoft.com/l/meetup-join/abc?context=1&amp;tenant=2">Click here to join the meeting</a>`;
  const link = findMeetingLink({ descriptionHtml: html, descriptionText: "Click here to join the meeting" });
  assert.equal(link.url, "https://teams.microsoft.com/l/meetup-join/abc?context=1&tenant=2");
});

test("unwraps Microsoft Safe Links", () => {
  const wrapped = `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent(MEET_URL)}&data=05%7C01`;
  const link = findMeetingLink({ descriptionHtml: `<a href="${wrapped.replace(/&/g, "&amp;")}">Join</a>` });
  assert.deepEqual(link, { service: "Google Meet", joinLabel: "Join Google Meet", url: MEET_URL });
});

test("finds a Google Meet link in plain text, without trailing punctuation", () => {
  const link = findMeetingLink({ descriptionText: `Join with Google Meet: ${MEET_URL}.` });
  assert.equal(link.url, MEET_URL);
});

test("finds a link in the location", () => {
  const link = findMeetingLink({ location: "https://teams.microsoft.com/meet/123456?p=abc" });
  assert.equal(link.service, "Teams");
});

test("recognises Zoom links on company subdomains", () => {
  assert.equal(findMeetingLink({ descriptionText: "https://acme.zoom.us/j/987654321?pwd=x" }).service, "Zoom");
  assert.equal(findMeetingLink({ descriptionText: "https://zoom.us/my/someone" }).service, "Zoom");
  assert.equal(findMeetingLink({ descriptionText: "https://agency.zoomgov.com/j/123" }).service, "Zoom");
});

test("recognises Webex links", () => {
  assert.equal(findMeetingLink({ descriptionText: "https://acme.webex.com/meet/someone" }).service, "Webex");
  assert.equal(
    findMeetingLink({ descriptionText: "https://acme.webex.com/acme/j.php?MTID=m123" }).service,
    "Webex"
  );
  assert.equal(
    findMeetingLink({ descriptionText: "https://acme.webex.com/wbxmjs/joinservice/sites/acme/meeting/x" })
      .service,
    "Webex"
  );
});

test("skips links that aren't meeting links", () => {
  const link = findMeetingLink({
    descriptionText: `Agenda: https://docs.example.com/agenda then join ${MEET_URL}`,
  });
  assert.equal(link.url, MEET_URL);
});

test("returns null when there is no meeting link", () => {
  assert.equal(findMeetingLink({ descriptionText: "Room 4, see https://example.com" }), null);
  assert.equal(findMeetingLink({}), null);
});
