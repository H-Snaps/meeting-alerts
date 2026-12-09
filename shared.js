// Storage keys, defaults and helpers shared by the background, settings and
// alert pages.

import { DEFAULT_SCHEDULE_MINUTES, emptyAlertState } from "./schedule.js";

export const SETTING_DEFAULTS = {
  scheduleMinutes: DEFAULT_SCHEDULE_MINUTES,
  // Empty means the built-in sound.
  soundDataUrl: "",
  soundFileName: "",
  excludedCalendarIds: [],
  showMacNotification: false,
};
export const SETTING_KEYS = Object.keys(SETTING_DEFAULTS);

export const ALERT_STATE_KEY = "alertState";
// Kept in storage.session: the rows the alert window shows, and its id.
export const ALERT_ROWS_KEY = "alertRows";
export const ALERT_WINDOW_ID_KEY = "alertWindowId";
export const STARTUP_CHECK_DONE_KEY = "startupCheckDone";

export const MESSAGE_TYPES = {
  dismiss: "dismiss",
  stop: "stop",
};

const BYTES_PER_MEGABYTE = 1024 * 1024;
export const LARGEST_SOUND_FILE_MEGABYTES = 1;
export const LARGEST_SOUND_FILE_BYTES = LARGEST_SOUND_FILE_MEGABYTES * BYTES_PER_MEGABYTE;
const BUILT_IN_SOUND_PATH = "sounds/default.wav";

export async function loadSettings() {
  return browser.storage.local.get(SETTING_DEFAULTS);
}

export async function loadAlertState() {
  const stored = await browser.storage.local.get({ [ALERT_STATE_KEY]: emptyAlertState() });
  return stored[ALERT_STATE_KEY];
}

export async function saveAlertState(state) {
  await browser.storage.local.set({ [ALERT_STATE_KEY]: state });
}

export async function playAlertSound(soundDataUrl) {
  const source = soundDataUrl || browser.runtime.getURL(BUILT_IN_SOUND_PATH);
  try {
    await new Audio(source).play();
  } catch (error) {
    console.error("Meeting Alerts could not play the sound", error);
  }
}
