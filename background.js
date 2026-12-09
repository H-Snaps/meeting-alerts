import {
  MILLISECONDS_PER_MINUTE,
  dismissAlert,
  evaluateAlerts,
  pruneAlertState,
  stopOccurrence,
} from "./schedule.js";
import {
  ALERT_ROWS_KEY,
  ALERT_WINDOW_ID_KEY,
  MESSAGE_TYPES,
  SETTING_KEYS,
  STARTUP_CHECK_DONE_KEY,
  loadAlertState,
  loadSettings,
  playAlertSound,
  saveAlertState,
} from "./shared.js";

const CHECK_ALARM_NAME = "meeting-alerts-check";
const CHECK_PERIOD_MINUTES = 1;
const QUERY_PADDING_MILLISECONDS = MILLISECONDS_PER_MINUTE;
const ALERT_PAGE_PATH = "alert/alert.html";
const ALERT_WINDOW_WIDTH = 480;
const ALERT_WINDOW_HEIGHT = 360;
const NOTIFICATION_ID_PREFIX = "meeting-alerts:";

// Checks and button presses all read and write the same state, so they run
// one at a time.
let taskQueue = Promise.resolve();

function runInQueue(task) {
  const result = taskQueue.then(task);
  taskQueue = result.catch((error) => console.error("Meeting Alerts check failed", error));
  return result;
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
  return occurrences.map((occurrence) => ({
    ...occurrence,
    calendarName: calendarNames.get(occurrence.calendarId) ?? "",
  }));
}

async function findAlertWindowId() {
  const stored = await browser.storage.session.get(ALERT_WINDOW_ID_KEY);
  const windowId = stored[ALERT_WINDOW_ID_KEY];
  if (windowId === undefined) {
    return null;
  }
  try {
    await browser.windows.get(windowId);
    return windowId;
  } catch {
    return null;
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
    const createdWindow = await browser.windows.create({
      url: ALERT_PAGE_PATH,
      type: "popup",
      width: ALERT_WINDOW_WIDTH,
      height: ALERT_WINDOW_HEIGHT,
    });
    await browser.storage.session.set({ [ALERT_WINDOW_ID_KEY]: createdWindow.id });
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
  const nowMs = Date.now();
  const settings = await loadSettings();
  const occurrences = await fetchOccurrences(settings, nowMs);
  const result = evaluateAlerts({
    occurrences,
    scheduleMinutes: settings.scheduleMinutes,
    state: await loadAlertState(),
    nowMs,
  });
  await saveAlertState(pruneAlertState(result.state, nowMs));

  const hasNewAlerts = result.newlyAlertedRows.length > 0;
  await showAlertWindow(result.rows, hasNewAlerts);
  if (hasNewAlerts) {
    await playAlertSound(settings.soundDataUrl);
    if (settings.showMacNotification) {
      showMacNotifications(result.newlyAlertedRows);
    }
  }
}

async function applyToAlertState(changeState) {
  await saveAlertState(changeState(await loadAlertState()));
  await runCheck();
}

function handleMessage(message) {
  if (message.type === MESSAGE_TYPES.dismiss) {
    return runInQueue(() =>
      applyToAlertState((state) =>
        message.rows.reduce((changed, row) => dismissAlert(changed, row, row.alertMinutes), state)
      )
    );
  }
  if (message.type === MESSAGE_TYPES.stop) {
    return runInQueue(() => applyToAlertState((state) => stopOccurrence(state, message.row)));
  }
  return undefined;
}

async function ensureCheckAlarm() {
  if (!(await browser.alarms.get(CHECK_ALARM_NAME))) {
    await browser.alarms.create(CHECK_ALARM_NAME, { periodInMinutes: CHECK_PERIOD_MINUTES });
  }
}

// storage.session is cleared when Thunderbird starts or the add-on is
// enabled, so this runs one check at each of those, but not every time the
// background page wakes.
async function runStartupCheckOnce() {
  const stored = await browser.storage.session.get(STARTUP_CHECK_DONE_KEY);
  if (!stored[STARTUP_CHECK_DONE_KEY]) {
    await browser.storage.session.set({ [STARTUP_CHECK_DONE_KEY]: true });
    await runInQueue(runCheck);
  }
}

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CHECK_ALARM_NAME) {
    runInQueue(runCheck);
  }
});

browser.storage.onChanged.addListener((changes, areaName) => {
  const settingChanged = SETTING_KEYS.some((key) => key in changes);
  if (areaName === "local" && settingChanged) {
    runInQueue(runCheck);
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

ensureCheckAlarm();
runStartupCheckOnce();
