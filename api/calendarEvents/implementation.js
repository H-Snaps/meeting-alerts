/* global ChromeUtils, Ci */
"use strict";

var { ExtensionCommon } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionCommon.sys.mjs"
);
var { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");

const MICROSECONDS_PER_MILLISECOND = 1000;
const NO_ITEM_LIMIT = 0;
const CANCELLED_STATUS = "CANCELLED";
const DECLINED_STATUS = "DECLINED";
// Owl copies Exchange's online meeting join URL into this property.
const OWL_TEAMS_MEETING_URL_PROPERTY = "X-MICROSOFT-SKYPETEAMSMEETINGURL";
const CONFERENCE_PROPERTIES = ["CONFERENCE", "X-GOOGLE-CONFERENCE"];

function dateTimeFromMilliseconds(milliseconds) {
  const dateTime = cal.createDateTime();
  dateTime.nativeTime = milliseconds * MICROSECONDS_PER_MILLISECOND;
  return dateTime;
}

// dateTimeToJsDate reads floating times in the local time zone, which
// nativeTime alone would treat as UTC.
function millisecondsFromDateTime(dateTime) {
  return cal.dtz.dateTimeToJsDate(dateTime).getTime();
}

// The same check CalAlarmMonitor.sys.mjs uses before showing a reminder.
function isDeclinedInvitation(item) {
  const calendar = item.calendar;
  return (
    calendar instanceof Ci.calISchedulingSupport &&
    calendar.isInvitation(item) &&
    calendar.getInvitedAttendee(item)?.participationStatus == DECLINED_STATUS
  );
}

// Link data is optional, so a failure reading it must never drop the meeting
// itself. getProperty is used rather than the newer getIcalProperties, which
// older Thunderbird versions may lack.
function readMeetingLinkSources(item) {
  try {
    return {
      teamsMeetingUrl: item.getProperty(OWL_TEAMS_MEETING_URL_PROPERTY) || "",
      conferenceUrls: CONFERENCE_PROPERTIES.map((name) => item.getProperty(name)).filter(
        (value) => value
      ),
      descriptionHtml: item.descriptionHTML || "",
      descriptionText: item.descriptionText || "",
    };
  } catch (error) {
    console.error(`Meeting Alerts could not read the links of "${item.title}"`, error);
    return {};
  }
}

function describeOccurrence(calendarId, item) {
  const startDate = item.startDate;
  const endDate = item.endDate || startDate;
  return {
    calendarId,
    itemId: item.id,
    recurrenceId: item.recurrenceId ? item.recurrenceId.icalString : "",
    title: item.title || "",
    location: item.getProperty("LOCATION") || "",
    startMs: millisecondsFromDateTime(startDate),
    endMs: millisecondsFromDateTime(endDate),
    isAllDay: startDate.isDate,
    isCancelled: item.status == CANCELLED_STATUS,
    isDeclined: isDeclinedInvitation(item),
    ...readMeetingLinkSources(item),
  };
}

async function listCalendarOccurrences(calendar, rangeStart, rangeEnd) {
  const filter =
    Ci.calICalendar.ITEM_FILTER_TYPE_EVENT | Ci.calICalendar.ITEM_FILTER_CLASS_OCCURRENCES;
  const items = await calendar.getItemsAsArray(filter, NO_ITEM_LIMIT, rangeStart, rangeEnd);
  return items.filter((item) => item.startDate).map((item) => describeOccurrence(calendar.id, item));
}

this.calendarEvents = class extends ExtensionCommon.ExtensionAPI {
  getAPI() {
    return {
      calendarEvents: {
        async listCalendars() {
          return cal.manager.getCalendars().map((calendar) => ({
            id: calendar.id,
            name: calendar.name,
            disabled: Boolean(calendar.getProperty("disabled")),
          }));
        },

        async listOccurrences(rangeStartMs, rangeEndMs, calendarIds) {
          const rangeStart = dateTimeFromMilliseconds(rangeStartMs);
          const rangeEnd = dateTimeFromMilliseconds(rangeEndMs);
          const occurrences = [];
          for (const calendarId of calendarIds) {
            const calendar = cal.manager.getCalendarById(calendarId);
            if (!calendar || calendar.getProperty("disabled")) {
              continue;
            }
            // One failing calendar must not stop alerts from the others.
            try {
              occurrences.push(...(await listCalendarOccurrences(calendar, rangeStart, rangeEnd)));
            } catch (error) {
              console.error(`Meeting Alerts could not read calendar ${calendar.name}`, error);
            }
          }
          return occurrences;
        },
      },
    };
  }
};
