import { describeTimeUntilStart } from "../schedule.js";
import {
  ALERT_ROWS_KEY,
  ALERT_WINDOW_ID_KEY,
  ALERT_WINDOW_OPENING_SINCE_KEY,
  MESSAGE_TYPES,
  findAlertWindowId,
} from "../shared.js";

// More often than once a minute, so the label never lags far behind.
const LABEL_REFRESH_MILLISECONDS = 15 * 1000;
const START_TIME_FORMAT = { weekday: "short", hour: "2-digit", minute: "2-digit" };

let currentRows = [];

function fillRow(element, row, nowMs) {
  element.querySelector(".title").textContent = row.title || "(no title)";
  element.querySelector(".time-until-start").textContent = describeTimeUntilStart(row.startMs, nowMs);
  element.querySelector(".start-time").textContent =
    "Starts " + new Date(row.startMs).toLocaleString([], START_TIME_FORMAT);
  element.querySelector(".location").textContent = row.location ? "Location: " + row.location : "";
  element.querySelector(".calendar-name").textContent = row.calendarName
    ? "Calendar: " + row.calendarName
    : "";
  if (row.meetingLink) {
    const joinButton = element.querySelector(".join");
    joinButton.textContent = row.meetingLink.joinLabel;
    joinButton.hidden = false;
    joinButton.addEventListener("click", () => {
      browser.runtime.sendMessage({ type: MESSAGE_TYPES.join, row });
    });
  }
  element.querySelector(".dismiss").addEventListener("click", () => {
    browser.runtime.sendMessage({ type: MESSAGE_TYPES.dismiss, rows: [row] });
  });
  element.querySelector(".stop").addEventListener("click", () => {
    browser.runtime.sendMessage({ type: MESSAGE_TYPES.stop, row });
  });
}

function render() {
  const template = document.getElementById("row-template");
  const list = document.getElementById("rows");
  const nowMs = Date.now();
  const elements = currentRows.map((row) => {
    const element = template.content.firstElementChild.cloneNode(true);
    fillRow(element, row, nowMs);
    return element;
  });
  list.replaceChildren(...elements);
}

async function loadRows() {
  const stored = await browser.storage.session.get({ [ALERT_ROWS_KEY]: [] });
  currentRows = stored[ALERT_ROWS_KEY];
  render();
}

document.getElementById("dismiss-all").addEventListener("click", () => {
  browser.runtime.sendMessage({ type: MESSAGE_TYPES.dismiss, rows: currentRows });
});

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "session" && ALERT_ROWS_KEY in changes) {
    currentRows = changes[ALERT_ROWS_KEY].newValue ?? [];
    render();
  }
});

// The background can't learn this window's id itself (see openAlertWindow),
// so the window stores it, and closes itself if another alert window is open.
async function registerWindow() {
  const ownWindow = await browser.windows.getCurrent();
  const registeredWindowId = await findAlertWindowId();
  if (registeredWindowId !== null && registeredWindowId !== ownWindow.id) {
    await browser.windows.remove(ownWindow.id);
    return;
  }
  await browser.storage.session.set({ [ALERT_WINDOW_ID_KEY]: ownWindow.id });
  await browser.storage.session.remove(ALERT_WINDOW_OPENING_SINCE_KEY);
}

setInterval(render, LABEL_REFRESH_MILLISECONDS);
registerWindow();
loadRows();
