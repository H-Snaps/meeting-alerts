# Meeting Alerts: Thunderbird add-on specification

## Purpose

A Thunderbird add-on that shows its own alert window, with dismiss buttons
and a sound, at the user's own schedule of times before every meeting in the
user's calendars. It replaces Thunderbird's built-in reminders and
notifications for the user. It reads calendars but never writes to them.

## Background

- The user runs Thunderbird 161.0 on macOS.
- The main calendar is an Exchange calendar provided by the "Eule für Exchange"
  (Owl) add-on. Owl keeps a local cache, so reading events is cheap and works
  offline.
- That calendar is read-only. Thunderbird's own snooze saves the snooze time
  onto the event, so on a read-only calendar the snooze fails and the reminder
  is dropped. This add-on has no snooze: the user's schedule of alert times
  decides when an alert comes back, and dismissals are kept in the add-on's
  own storage.
- Exchange stores only one reminder per event, and Thunderbird's global
  "Notifications" only show macOS banners. Neither gives the user several
  reminder-window alerts per meeting.
- Unsigned add-ons install on the user's Thunderbird: a repackaged, unsigned
  Owl is already installed. Install from Add-ons Manager → gear → "Install
  Add-on From File".

## Identity

- Name: "Meeting Alerts".
- Id: `{9e789b35-f9f2-4203-a32f-db447052ea5e}` (GUID form, so it doesn't look like an email address).
- Manifest V3, module background script, `strict_min_version` 161.

## Behaviour

### Settings page (`options_ui`)

| Setting | Default | Notes |
|---|---|---|
| Alert schedule | `15, 10, 5, 0` | The user's own list of minutes before start, any length. Whole numbers 0–1440, comma-separated, de-duplicated, sorted. Show invalid input as a text message beside the field. |
| Sound | Built-in sound | The user picks an audio file. It is stored inside the add-on (size limit 1 MB, stated on the page). Add a "Test sound" button and a "Use built-in sound" button. |
| Calendars | All ticked | Tick-box list of the user's enabled calendars. Store the *unticked* calendar ids, so new calendars are included by default. |
| macOS notification | Off | Also show a macOS notification when an alert time is reached (see "macOS notification"). |

Settings take effect at the next check, with no restart.

### Checking

1. At the next moment an alert time is reached or a meeting ends, to the
   millisecond, as Thunderbird's own reminders do, but no later than the next
   minute change, so changed meetings are picked up within a minute. This is a
   one-off `browser.alarms` alarm set again at each check, because a repeating
   alarm runs at whatever second the add-on started and drifts. A repeating
   once-a-minute heartbeat alarm also runs a check: Firefox deletes a one-off
   alarm as it fires (`ext-alarms.js`), so if the sleeping background page
   isn't woken for it, nothing sets the next one, while a repeating alarm is
   never deleted.
   Checks and button presses run one at a time; any task that runs longer
   than 30 seconds is abandoned so one stalled call can't block later checks,
   and the sound isn't awaited. Each check records when it started and
   finished, the last alarm and the last error in `storage.session` under
   `checkRecord`, for reading from the add-on's console. Also check once
   at startup and once after a settings change. Each check asks for event
   occurrences that overlap the range from now to
   now + the largest time in the schedule + 1 minute.
2. Skip all-day events, cancelled events (`status == "CANCELLED"`), events the
   user has declined, and events in unticked or disabled calendars.
   Tentative and unanswered invitations, and events shown as free, still alert.
3. For each remaining occurrence, the **current alert time** is the smallest
   time in the schedule whose fire moment (start − minutes) has passed. If none
   has passed, the occurrence is not due. Once the occurrence has ended, it is
   never due.
4. An occurrence is shown in the alert window when it is due, unless its
   current alert time has been dismissed or the occurrence has been stopped.
5. Because only the current alert time counts, waking from sleep or starting
   Thunderbird late shows each meeting once, with its latest missed alert, and
   only until the meeting ends. Missed earlier alert times are not shown
   one by one.
6. A meeting that is moved, cancelled or declined is updated or removed at the
   next check. Polling replaces any need to watch calendar changes. Because the
   state key includes the start time, a moved meeting alerts again from scratch.

### Sound

- The sound plays once each time an occurrence reaches a new alert time that
  is not dismissed or stopped, whether or not the alert window is open.
- Reopening the window at a later check without a new alert time is silent.
- The add-on records, per occurrence, the last alert time it sounded for
  (in `storage.local`), so a restart doesn't replay a sound already played.
- The sound is played by the background page (`Audio` element), so it does not
  depend on the window.

### Alert window

- There is a single popup window, opened always on top through the
  `alertWindow` experiment, so it floats above other apps' windows on every
  desktop even while Thunderbird is in the background, without taking keyboard
  focus. If that fails, it falls back to `browser.windows.create`. When it is
  already open, new rows are added to it and it is brought to the front with
  `browser.windows.update(id, { focused: true })`.
- Opening doesn't wait for the window to gain focus: the window stores its own
  id when it loads, no second window is requested within 2 minutes of a
  request, and a duplicate window closes itself.
- Each time the sound plays, Thunderbird's Dock icon bounces once.
- There is one row per occurrence, sorted by start time, earliest first, then
  by title and calendar name so meetings at the same time keep their places.
  Meetings at the same time share one check, so they appear together with one
  sound. Each row shows:
  - title, start time, location and calendar name;
  - a text label, either "in N min", "starting now" or "started N min ago",
    which updates every minute.
- Each row has two buttons, plus a third when a join link is found:
  - **"Join Teams meeting"**, **"Join Google Meet"**, **"Join Zoom meeting"**
    or **"Join Webex meeting"** opens the link in the default browser
    (`windows.openDefaultBrowser`) and dismisses the current alert time.
  - **"Dismiss"** hides the row until the next time in the schedule.
  - **"Stop for this meeting"** hides it for every remaining time.
  There is also a "Dismiss all" button, which applies Dismiss to every row.
- The user is colour-blind. State must never rely on colour alone, so use text
  labels and position.
- A row is removed when it is dismissed or no longer due (for example,
  the meeting has ended, been cancelled or been declined). The window closes
  when it has no rows.
- Closing the window without choosing anything leaves the alerts active, so
  they reappear (silently) at the next check. The next alert time also
  reappears, with sound.
- Clicking the title is optional. If it is easy, it opens the event in
  Thunderbird; otherwise leave it out.

### macOS notification (optional, off by default)

- When enabled, `browser.notifications.create` shows a native macOS
  notification (title, start time, "in N min") each time the sound plays.
- The WebExtension notifications API has no sound or button options. The
  add-on's own sound plays as usual. Any sound macOS adds, and whether it is a
  temporary banner or an alert that stays until closed, are set by the user in
  macOS System Settings → Notifications → Thunderbird.
- Clicking the notification brings the alert window to the front
  (`notifications.onClicked`).
- Dismissing happens only in the alert window.

### Meeting links

`meeting-links.js` (pure, Node-tested) finds the first link that matches a
recognised service, looking in this order:

1. Owl's `X-MICROSOFT-SKYPETEAMSMEETINGURL`, Exchange's own Teams join URL.
   Owl fills it in only with its OWA or Graph connection, not EWS
   (`webapi/calendar/calendar.js`, `owa/calendar.js`, `graph/calendar.js`
   in Owl 1.6.1).
2. `CONFERENCE` and `X-GOOGLE-CONFERENCE` properties.
3. Links in the location.
4. Links in the description HTML, after decoding `&amp;` and other entities,
   so links behind "Click here to join" are found.
5. Links in the description text.

Microsoft Safe Links (`*.safelinks.protection.outlook.com/?url=…`) are
unwrapped first. Recognised services:

- Teams: `teams.microsoft.com/l/meetup-join/…`, `teams.microsoft.com/meet/…`,
  `teams.live.com/meet/…`;
- Google Meet: `meet.google.com/abc-defg-hij`;
- Zoom: `*.zoom.us/j/…`, `*.zoom.us/my/…`, `*.zoomgov.com/j/…`;
- Webex: `*.webex.com/meet/…`, `*.webex.com/…/j.php?MTID=…`,
  `*.webex.com/wbxmjs/joinservice/…`.

External Google invites carry their Meet link only in the description.
The background keeps only the found link, not the raw description.

### Dismissing

- **Dismiss** acknowledges the occurrence's current alert time only, so the
  next time in the schedule still fires.
- **Stop for this meeting** acknowledges every time in the schedule for that
  occurrence. Later occurrences of a recurring meeting still alert.
- **State key:**
  - occurrence key: calendar id + item id + recurrence id (empty for a
    non-recurring event) + start time (ms);
  - dismissals: occurrence key + alert minutes;
  - stops: the occurrence key.
  Store both in `storage.local`, so they survive restarts, with the
  occurrence's end time for pruning.
- **Pruning:** at each check, remove state for occurrences that ended more
  than a day ago.

### Out of scope

- Writing anything to any calendar or to Exchange.
- Tasks or to-dos.
- Changing Thunderbird's own reminder or notification settings. The user turns
  off Thunderbird's notifications by hand.

## Design

### Files

```
manifest.json
background.js            scheduling loop, state, sound, window management
schedule.js              pure due/acknowledgement logic, no browser APIs
meeting-links.js         pure join-link finder, no browser APIs
settings/                settings page (html, js, css)
alert/                   alert window (html, js, css)
sounds/default.<ext>     built-in sound, generated by a script in the repo
api/calendarEvents/      privileged experiment: read calendars
api/alertWindow/         privileged experiment: always-on-top window, Dock bounce
tests/                   node:test tests for schedule.js, no dependencies
.github/workflows/       GitHub Action: test and build the xpi
```

### Calendar access

Thunderbird has no built-in calendar WebExtension API (checked on master), so
calendars are read through the privileged experiment `calendarEvents`, kept as
small as possible because it is the only part that depends on Thunderbird
internals:

- **`listCalendars()`** returns `[{ id, name, disabled }]`, from
  `cal.manager.getCalendars()`.
- **`listOccurrences(rangeStartMs, rangeEndMs, calendarIds)`** returns plain
  objects:
  `{ calendarId, itemId, recurrenceId, title, location, startMs, endMs, isAllDay, isCancelled, isDeclined, teamsMeetingUrl, conferenceUrls, descriptionHtml, descriptionText }`.
  - The link fields are read with `getProperty` and the description
    getters, inside their own error handling, so a failure there leaves the
    meeting without a Join button rather than dropping it.
  - It queries each calendar with the event and occurrence filters, so that
    recurring series are expanded.
  - `isDeclined` follows Thunderbird's own check in
    `CalAlarmMonitor.sys.mjs` `onNotification`. The calendar must support
    scheduling (`calISchedulingSupport`), `isInvitation(item)` must be true,
    and `getInvitedAttendee(item)?.participationStatus == "DECLINED"`.
- `openEvent(...)` is optional.

### Privileged experiment, `alertWindow`

- **`open(path, width, height)`** opens one of the add-on's own pages the way
  Thunderbird's `windows.create` does (`ext-windows.js`: the
  `extensionPopup.xhtml` window, the same arguments and helpers from
  `ExtensionUtilities.sys.mjs`), plus the `alwaysontop` feature. Gecko then
  sets the macOS window to `NSFloatingWindowLevel` and lets it join all
  desktops (`nsCocoaWindow.mm`). `windows.create` can't ask for this, and
  Gecko can't change it after the window is open.
- **`requestAttention()`** calls `getAttention()` on a Thunderbird window,
  which bounces the Dock icon once.
- Bringing Thunderbird itself to the front doesn't work: Gecko calls
  `activateIgnoringOtherApps`, which recent macOS no longer honours for a
  background app.

Everything else uses standard WebExtension APIs: `alarms`, `storage`,
`windows`, `notifications` and `runtime` messaging.

### Build automation

A GitHub Action runs the tests and builds `meeting-alerts-<version>.xpi` on every push
and pull request, keeping it as a downloadable workflow artifact. Pushing a
tag `v<version>` that matches `manifest.json` also publishes a GitHub release
with the xpi attached.

### Implementation notes

- **Thunderbird interfaces were verified against the source** at
  https://github.com/mozilla/releases-comm-central `master` (164.0a1 when
  checked), fetched anonymously; that mirror has no 161 tag. Differences
  from 161 show up in the manual tests. Verified:
  - `calICalendar.getItemsAsArray(filter, count, rangeStart, rangeEndEx)`
    returns a Promise of an array;
  - filters `ITEM_FILTER_TYPE_EVENT | ITEM_FILTER_CLASS_OCCURRENCES`;
  - range queries return occurrences that overlap the range (end after its
    start, start before its end; `cal.item.checkIfInRange` and the storage
    provider used by Owl's cache);
  - `nativeTime` is in microseconds; `cal.dtz.dateTimeToJsDate` converts to a
    JS date and handles floating times;
  - all-day is `startDate.isDate`;
  - the declined check in `CalAlarmMonitor.sys.mjs` `onNotification`.
- Still to confirm in Thunderbird: that the MV3 background page can play
  `Audio` without a user gesture.
- Store the sound as a data URL in `storage.local`.
- `schedule.js` takes the current time as a parameter, so its tests need no
  clock mocking. Test at least:
  - the current alert time;
  - dismissing one time while later ones still fire;
  - stopping an occurrence, while the next occurrence of the series still
    alerts;
  - the missed-alert rule after sleep;
  - an ended meeting not being due;
  - recurring occurrences being keyed separately;
  - a moved meeting alerting again;
  - when the sound should play (new alert time vs silent reopen);
  - pruning.

## Manual test checklist (in Thunderbird)

1. An event 16 minutes away alerts at 15, 10, 5 and 0 minutes, with the sound
   each time.
2. Dismissing at 15 still leaves the alert at 10. "Stop for this meeting" at
   10 means no alerts at 5 or 0.
3. Restarting Thunderbird after a dismissal doesn't bring the alert back.
4. Cancelling a meeting in Outlook removes its row after Owl syncs.
5. Recurring meetings and a changed single occurrence each alert correctly.
6. All-day events and declined meetings don't alert.
7. Sleeping the laptop through an alert shows only the latest alert on wake.
8. The alert window appears above another macOS app that is focused, without
   taking its keyboard focus, and the Dock icon bounces.
9. Unticking a calendar in settings stops its alerts at the next check.
10. Closing the window without choosing reopens it silently within a minute;
    the next alert time plays the sound with the window closed.
11. Moving a dismissed meeting later makes it alert again.
12. With the macOS notification on, a notification appears with each sound,
    and clicking it brings the alert window forward.
13. A Teams meeting, an external Google Meet invite and a Zoom invite each
    show the right "Join" button, which opens the meeting in the browser and
    dismisses that alert time.

## Open questions to settle during the build

- **Always-on-top window.** It copies Thunderbird's popup-opening code, so a
  Thunderbird update could break it; the add-on then falls back to an
  ordinary popup, and the macOS notification setting remains available.
