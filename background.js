import {
  MILLISECONDS_PER_MINUTE,
  dismissAlert,
  evaluateAlerts,
  nextCheckMs,
  nextMinuteStartMs,
  pruneAlertState,
  stopOccurrence,
} from "./schedule.js";
import { findMeetingLink } from "./meeting-links.js";
import {
  ALERT_ROWS_KEY,
  ALERT_WINDOW_OPENING_SINCE_KEY,
  MESSAGE_TYPES,
  SETTING_KEYS,
  STARTUP_CHECK_DONE_KEY,
  findAlertWindowId,
  loadAlertState,
  loadSettings,
  playAlertSound,
  saveAlertState,
} from "./shared.js";

const CHECK_ALARM_NAME = "meeting-alerts-check";
const HEARTBEAT_ALARM_NAME = "meeting-alerts-heartbeat";
const HEARTBEAT_PERIOD_MINUTES = 1;
const ALARM_NAMES = [CHECK_ALARM_NAME, HEARTBEAT_ALARM_NAME];
const QUERY_PADDING_MILLISECONDS = MILLISECONDS_PER_MINUTE;
const ALERT_PAGE_PATH = "alert/alert.html";
const ALERT_WINDOW_WIDTH = 480;
const ALERT_WINDOW_HEIGHT = 360;
const NOTIFICATION_ID_PREFIX = "meeting-alerts:";
// How long a requested window has to register itself before another is opened.
const WINDOW_OPENING_TIMEOUT_MILLISECONDS = 2 * MILLISECONDS_PER_MINUTE;

// A task that hasn't finished by then is abandoned, so one stalled call
// can't hold up every later check.
const TASK_TIMEOUT_MILLISECONDS = 30 * 1000;
const MILLISECONDS_PER_SECOND = 1000;
// Kept in storage.session, for reading from the add-on's console when
// alerts don't come.
const CHECK_RECORD_KEY = "checkRecord";

async function recordCheckEvent(details) {
  const stored = await browser.storage.session.get({ [CHECK_RECORD_KEY]: {} });
  await browser.storage.session.set({
    [CHECK_RECORD_KEY]: { ...stored[CHECK_RECORD_KEY], ...details },
  });
}

function withTimeout(promise) {
  let timeoutId;
  const timeout = new Promise((resolve, reject) => {
    timeoutId = setTimeout(() => {
      const seconds = TASK_TIMEOUT_MILLISECONDS / MILLISECONDS_PER_SECOND;
      reject(new Error(`a check took longer than ${seconds} s and was abandoned`));
    }, TASK_TIMEOUT_MILLISECONDS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

// Checks and button presses all read and write the same state, so they run
// one at a time.
let taskQueue = Promise.resolve();

function runInQueue(task) {
  const result = taskQueue.then(() => withTimeout(task()));
  taskQueue = result.catch((error) => {
    console.error("Meeting Alerts:", error);
    return recordCheckEvent({ lastErrorAt: new Date().toISOString(), lastError: String(error) });
  });
  return result;
}

// For callers that don't use the result: the queue has already logged any
// failure, so it isn't reported again as an unhandled rejection.
function queueCheck() {
  runInQueue(runCheck).catch(() => {});
}

async function fetchOccurrences(settings, nowMs) {
  const calendars = await browser.calendarEvents.listCalendars();
  const includedCalendarIds = calendars
    .filter((calendar) => !calendar.disabled && !settings.excludedCalendarIds.includes(calendar.id))
    .map((calendar) => calendar.id);
  const largestMinutes = Math.max(...settings.scheduleMinutes);
  const rangeEndMs = nowMs + largestMinutes * MILLISECONDS_PER_MINUTE + QUERY_PADDING_MILLISECONDS;
  const occurrences = await browser.calendarEvents.listOccurrences(
    nowMs,
    rangeEndMs,
    includedCalendarIds
  );
  const calendarNames = new Map(calendars.map((calendar) => [calendar.id, calendar.name]));
  // The raw link sources can be large, so only the found link is kept.
  return occurrences.map(
    ({ teamsMeetingUrl, conferenceUrls, descriptionHtml, descriptionText, ...occurrence }) => ({
      ...occurrence,
      calendarName: calendarNames.get(occurrence.calendarId) ?? "",
      meetingLink: findMeetingLink({
        teamsMeetingUrl,
        conferenceUrls,
        location: occurrence.location,
        descriptionHtml,
        descriptionText,
      }),
    })
  );
}

// Opening doesn't wait for the new window to gain focus, which on macOS may
// not happen while another app is active: the window stores its own id when
// it loads, and a recent request stops another window being opened meanwhile.
async function openAlertWindow() {
  const stored = await browser.storage.session.get(ALERT_WINDOW_OPENING_SINCE_KEY);
  const openingSinceMs = stored[ALERT_WINDOW_OPENING_SINCE_KEY];
  if (openingSinceMs !== undefined && Date.now() - openingSinceMs < WINDOW_OPENING_TIMEOUT_MILLISECONDS) {
    return;
  }
  await browser.storage.session.set({ [ALERT_WINDOW_OPENING_SINCE_KEY]: Date.now() });
  try {
    await browser.alertWindow.open(ALERT_PAGE_PATH, ALERT_WINDOW_WIDTH, ALERT_WINDOW_HEIGHT);
  } catch (error) {
    // The always-on-top window copies Thunderbird internals, so fall back to
    // an ordinary popup if a Thunderbird update breaks it. windows.create
    // waits for focus, so it isn't awaited.
    console.error("Meeting Alerts could not open an always-on-top window", error);
    browser.windows
      .create({
        url: ALERT_PAGE_PATH,
        type: "popup",
        width: ALERT_WINDOW_WIDTH,
        height: ALERT_WINDOW_HEIGHT,
      })
      .catch((fallbackError) =>
        console.error("Meeting Alerts could not open its window", fallbackError)
      );
  }
}

async function showAlertWindow(rows, bringToFront) {
  await browser.storage.session.set({ [ALERT_ROWS_KEY]: rows });
  const windowId = await findAlertWindowId();
  if (rows.length === 0) {
    if (windowId !== null) {
      await browser.windows.remove(windowId);
    }
    return;
  }
  if (windowId === null) {
    await openAlertWindow();
  } else if (bringToFront) {
    await browser.windows.update(windowId, { focused: true });
  }
}

function showMacNotifications(rows) {
  for (const row of rows) {
    const startTime = new Date(row.startMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    browser.notifications.create(NOTIFICATION_ID_PREFIX + row.key, {
      type: "basic",
      title: row.title,
      message: `${startTime}${row.location ? ` · ${row.location}` : ""}`,
    });
  }
}

async function runCheck() {
  await recordCheckEvent({ lastCheckStartedAt: new Date().toISOString() });
  await performCheck();
  await recordCheckEvent({ lastCheckFinishedAt: new Date().toISOString() });
}

async function performCheck() {
  const nowMs = Date.now();
  const settings = await loadSettings();
  const occurrences = await fetchOccurrences(settings, nowMs);
  await scheduleCheckAt(
    nextCheckMs({ occurrences, scheduleMinutes: settings.scheduleMinutes, nowMs })
  );
  const result = evaluateAlerts({
    occurrences,
    scheduleMinutes: settings.scheduleMinutes,
    state: await loadAlertState(),
    nowMs,
  });
  await saveAlertState(pruneAlertState(result.state, nowMs));

  // Sound first, so nothing the window does can hold it up.
  const hasNewAlerts = result.newlyAlertedRows.length > 0;
  if (hasNewAlerts) {
    // Not awaited: a sound that never starts mustn't stall the check.
    playAlertSound(settings.soundDataUrl);
    browser.alertWindow
      .requestAttention()
      .catch((error) => console.error("Meeting Alerts could not bounce the Dock icon", error));
    if (settings.showMacNotification) {
      showMacNotifications(result.newlyAlertedRows);
    }
  }
  await showAlertWindow(result.rows, hasNewAlerts);
}

async function applyToAlertState(changeState) {
  await saveAlertState(changeState(await loadAlertState()));
  await runCheck();
}

function dismissRows(rows) {
  return runInQueue(() =>
    applyToAlertState((state) =>
      rows.reduce((changed, row) => dismissAlert(changed, row, row.alertMinutes), state)
    )
  );
}

async function joinMeeting(row) {
  await browser.windows.openDefaultBrowser(row.meetingLink.url);
  await dismissRows([row]);
}

function handleMessage(message) {
  if (message.type === MESSAGE_TYPES.dismiss) {
    return dismissRows(message.rows);
  }
  if (message.type === MESSAGE_TYPES.join) {
    return joinMeeting(message.row);
  }
  if (message.type === MESSAGE_TYPES.stop) {
    return runInQueue(() => applyToAlertState((state) => stopOccurrence(state, message.row)));
  }
  return undefined;
}

// One-off alarms, set again by every check: a repeating alarm would run at
// whatever second the add-on started, and drift later each time, because
// Firefox schedules each repeat from when the last one fired.
async function scheduleCheckAt(whenMs) {
  await browser.alarms.create(CHECK_ALARM_NAME, { when: whenMs });
}

// Keeps checks going if a check fails before it can set the exact alarm.
async function scheduleNextMinuteCheck() {
  await scheduleCheckAt(nextMinuteStartMs(Date.now()));
}

// Firefox deletes a one-off alarm as it fires, so the exact alarm only goes
// on if the sleeping background page is woken and sets the next one. When a
// wake-up was lost, checks stopped for good. A repeating alarm is never
// deleted, so this heartbeat runs a check, which sets the exact alarm again,
// within a minute of one being lost.
async function ensureHeartbeatAlarm() {
  if (!(await browser.alarms.get(HEARTBEAT_ALARM_NAME))) {
    await browser.alarms.create(HEARTBEAT_ALARM_NAME, {
      periodInMinutes: HEARTBEAT_PERIOD_MINUTES,
    });
  }
}

// Alarms are only kept in memory, so after a restart there are none.
async function ensureAlarmsScheduled() {
  await ensureHeartbeatAlarm();
  if (!(await browser.alarms.get(CHECK_ALARM_NAME))) {
    await scheduleNextMinuteCheck();
  }
}

// storage.session is cleared when Thunderbird starts or the add-on is
// enabled, so this runs one check at each of those, but not every time the
// background page wakes.
async function runStartupCheckOnce() {
  const stored = await browser.storage.session.get(STARTUP_CHECK_DONE_KEY);
  if (!stored[STARTUP_CHECK_DONE_KEY]) {
    await browser.storage.session.set({ [STARTUP_CHECK_DONE_KEY]: true });
    queueCheck();
  }
}

browser.alarms.onAlarm.addListener((alarm) => {
  if (ALARM_NAMES.includes(alarm.name)) {
    recordCheckEvent({ lastAlarm: alarm.name, lastAlarmAt: new Date().toISOString() });
    ensureAlarmsScheduled();
    queueCheck();
  }
});

browser.storage.onChanged.addListener((changes, areaName) => {
  const settingChanged = SETTING_KEYS.some((key) => key in changes);
  if (areaName === "local" && settingChanged) {
    queueCheck();
  }
});

browser.runtime.onMessage.addListener(handleMessage);

browser.notifications.onClicked.addListener(async (notificationId) => {
  if (!notificationId.startsWith(NOTIFICATION_ID_PREFIX)) {
    return;
  }
  const windowId = await findAlertWindowId();
  if (windowId !== null) {
    await browser.windows.update(windowId, { focused: true });
  }
});

ensureAlarmsScheduled();
runStartupCheckOnce();
