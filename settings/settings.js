import { formatScheduleMinutes, parseScheduleText } from "../schedule.js";
import {
  LARGEST_SOUND_FILE_BYTES,
  LARGEST_SOUND_FILE_MEGABYTES,
  loadSettings,
  playAlertSound,
} from "../shared.js";

const BUILT_IN_SOUND_NAME = "Built-in sound";

const scheduleInput = document.getElementById("schedule");
const scheduleMessage = document.getElementById("schedule-message");
const soundName = document.getElementById("sound-name");
const soundFileInput = document.getElementById("sound-file");
const soundMessage = document.getElementById("sound-message");
const calendarList = document.getElementById("calendars");
const macNotificationBox = document.getElementById("show-mac-notification");

function showScheduleError() {
  const parsed = parseScheduleText(scheduleInput.value);
  scheduleMessage.textContent = parsed.error ? "Error: " + parsed.error : "";
  return parsed;
}

async function saveSchedule() {
  const parsed = showScheduleError();
  if (parsed.error) {
    return;
  }
  await browser.storage.local.set({ scheduleMinutes: parsed.minutes });
  scheduleInput.value = formatScheduleMinutes(parsed.minutes);
  scheduleMessage.textContent = "Saved.";
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function saveChosenSound() {
  const file = soundFileInput.files[0];
  soundFileInput.value = "";
  if (!file) {
    return;
  }
  if (file.size > LARGEST_SOUND_FILE_BYTES) {
    soundMessage.textContent = `Error: that file is larger than ${LARGEST_SOUND_FILE_MEGABYTES} MB.`;
    return;
  }
  const soundDataUrl = await readFileAsDataUrl(file);
  await browser.storage.local.set({ soundDataUrl, soundFileName: file.name });
  soundName.textContent = file.name;
  soundMessage.textContent = "Saved.";
}

async function useBuiltInSound() {
  await browser.storage.local.set({ soundDataUrl: "", soundFileName: "" });
  soundName.textContent = BUILT_IN_SOUND_NAME;
  soundMessage.textContent = "Saved.";
}

async function testSound() {
  const settings = await loadSettings();
  await playAlertSound(settings.soundDataUrl);
}

async function saveExcludedCalendars() {
  const excludedCalendarIds = [...calendarList.querySelectorAll("input")]
    .filter((box) => !box.checked)
    .map((box) => box.value);
  await browser.storage.local.set({ excludedCalendarIds });
}

async function showCalendars(excludedCalendarIds) {
  const calendars = await browser.calendarEvents.listCalendars();
  const items = calendars
    .filter((calendar) => !calendar.disabled)
    .map((calendar) => {
      const item = document.createElement("li");
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = calendar.id;
      box.checked = !excludedCalendarIds.includes(calendar.id);
      box.addEventListener("change", saveExcludedCalendars);
      label.append(box, " ", calendar.name);
      item.append(label);
      return item;
    });
  calendarList.replaceChildren(...items);
}

async function initialise() {
  const settings = await loadSettings();
  scheduleInput.value = formatScheduleMinutes(settings.scheduleMinutes);
  soundName.textContent = settings.soundFileName || BUILT_IN_SOUND_NAME;
  macNotificationBox.checked = settings.showMacNotification;
  await showCalendars(settings.excludedCalendarIds);
}

scheduleInput.addEventListener("input", showScheduleError);
document.getElementById("save-schedule").addEventListener("click", saveSchedule);
soundFileInput.addEventListener("change", saveChosenSound);
document.getElementById("use-built-in-sound").addEventListener("click", useBuiltInSound);
document.getElementById("test-sound").addEventListener("click", testSound);
macNotificationBox.addEventListener("change", () =>
  browser.storage.local.set({ showMacNotification: macNotificationBox.checked })
);

initialise();
