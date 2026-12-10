// Pure alert logic: which occurrences are due, which alert times are new,
// and how dismissals change the stored state. No browser APIs, so the
// current time is always passed in.

export const MILLISECONDS_PER_MINUTE = 60 * 1000;
export const MILLISECONDS_PER_DAY = 24 * 60 * MILLISECONDS_PER_MINUTE;
export const DEFAULT_SCHEDULE_MINUTES = [15, 10, 5, 0];
export const LARGEST_ALLOWED_MINUTES = 1440;

const PRUNE_AFTER_END_MILLISECONDS = MILLISECONDS_PER_DAY;
// A zero-length event would end the instant its 0-minute alert fires, so
// treat every occurrence as lasting at least this long.
const SHORTEST_OCCURRENCE_MILLISECONDS = MILLISECONDS_PER_MINUTE;
const WHOLE_NUMBER_PATTERN = /^\d+$/;

export function emptyAlertState() {
  return { dismissed: {}, stopped: {}, sounded: {} };
}

export function sortScheduleMinutes(minutes) {
  return [...new Set(minutes)].sort((first, second) => second - first);
}

export function formatScheduleMinutes(minutes) {
  return minutes.join(", ");
}

// Returns { minutes } on success or { error } with a message for the user.
export function parseScheduleText(text) {
  const parts = text.split(",").map((part) => part.trim()).filter((part) => part !== "");
  if (parts.length === 0) {
    return { error: "Enter at least one number of minutes." };
  }
  const minutes = [];
  for (const part of parts) {
    if (!WHOLE_NUMBER_PATTERN.test(part)) {
      return { error: `"${part}" is not a whole number of minutes.` };
    }
    const value = Number(part);
    if (value > LARGEST_ALLOWED_MINUTES) {
      return { error: `${value} is more than the limit of ${LARGEST_ALLOWED_MINUTES} minutes.` };
    }
    minutes.push(value);
  }
  return { minutes: sortScheduleMinutes(minutes) };
}

// The start time is part of the key so that a moved meeting alerts afresh.
export function occurrenceKey(occurrence) {
  return JSON.stringify([
    occurrence.calendarId,
    occurrence.itemId,
    occurrence.recurrenceId ?? "",
    occurrence.startMs,
  ]);
}

export function dismissalKey(occurrence, alertMinutes) {
  return JSON.stringify([occurrenceKey(occurrence), alertMinutes]);
}

function effectiveEndMs(occurrence) {
  return Math.max(occurrence.endMs, occurrence.startMs + SHORTEST_OCCURRENCE_MILLISECONDS);
}

export function hasEnded(occurrence, nowMs) {
  return nowMs >= effectiveEndMs(occurrence);
}

export function isEligible(occurrence) {
  return !occurrence.isAllDay && !occurrence.isCancelled && !occurrence.isDeclined;
}

// The smallest scheduled time whose fire moment has passed, or null when the
// occurrence is not due. Only this time counts, so after sleep each meeting
// shows once with its latest missed alert.
export function currentAlertMinutes(occurrence, scheduleMinutes, nowMs) {
  if (hasEnded(occurrence, nowMs)) {
    return null;
  }
  const passedMinutes = scheduleMinutes.filter(
    (minutes) => occurrence.startMs - minutes * MILLISECONDS_PER_MINUTE <= nowMs
  );
  if (passedMinutes.length === 0) {
    return null;
  }
  return Math.min(...passedMinutes);
}

// Returns the rows to show (sorted by start), the rows whose alert time is
// new and should play the sound, and the state with those sounds recorded.
export function evaluateAlerts({ occurrences, scheduleMinutes, state, nowMs }) {
  const sounded = { ...state.sounded };
  const rows = [];
  const newlyAlertedRows = [];

  for (const occurrence of occurrences) {
    if (!isEligible(occurrence)) {
      continue;
    }
    const alertMinutes = currentAlertMinutes(occurrence, scheduleMinutes, nowMs);
    if (alertMinutes === null) {
      continue;
    }
    const key = occurrenceKey(occurrence);
    if (key in state.stopped || dismissalKey(occurrence, alertMinutes) in state.dismissed) {
      continue;
    }
    const row = { ...occurrence, key, alertMinutes };
    rows.push(row);
    if (sounded[key]?.alertMinutes !== alertMinutes) {
      newlyAlertedRows.push(row);
      sounded[key] = { alertMinutes, endMs: occurrence.endMs };
    }
  }

  rows.sort(compareRows);
  newlyAlertedRows.sort(compareRows);
  return { rows, newlyAlertedRows, state: { ...state, sounded } };
}

// By start time, then title and calendar name, so meetings at the same time
// keep their places between checks.
export function compareRows(first, second) {
  return (
    first.startMs - second.startMs ||
    first.title.localeCompare(second.title) ||
    (first.calendarName ?? "").localeCompare(second.calendarName ?? "")
  );
}

export function dismissAlert(state, occurrence, alertMinutes) {
  return {
    ...state,
    dismissed: { ...state.dismissed, [dismissalKey(occurrence, alertMinutes)]: occurrence.endMs },
  };
}

export function stopOccurrence(state, occurrence) {
  return {
    ...state,
    stopped: { ...state.stopped, [occurrenceKey(occurrence)]: occurrence.endMs },
  };
}

function keepRecentEntries(entries, endMsOf, nowMs) {
  return Object.fromEntries(
    Object.entries(entries).filter(
      ([, value]) => endMsOf(value) + PRUNE_AFTER_END_MILLISECONDS > nowMs
    )
  );
}

// Drops state for occurrences that ended more than a day ago.
export function pruneAlertState(state, nowMs) {
  const endMsIsValue = (endMs) => endMs;
  return {
    dismissed: keepRecentEntries(state.dismissed, endMsIsValue, nowMs),
    stopped: keepRecentEntries(state.stopped, endMsIsValue, nowMs),
    sounded: keepRecentEntries(state.sounded, (entry) => entry.endMs, nowMs),
  };
}

export function nextMinuteStartMs(nowMs) {
  return (Math.floor(nowMs / MILLISECONDS_PER_MINUTE) + 1) * MILLISECONDS_PER_MINUTE;
}

// When the next check should run: the next moment an alert time is reached
// or a meeting ends, like Thunderbird's own per-reminder timers, but no later
// than the next minute, so changed meetings are picked up within a minute.
// If a timer fires a few milliseconds early, the same moment is simply
// returned again.
export function nextCheckMs({ occurrences, scheduleMinutes, nowMs }) {
  const upcomingMoments = occurrences.filter(isEligible).flatMap((occurrence) => [
    ...scheduleMinutes.map((minutes) => occurrence.startMs - minutes * MILLISECONDS_PER_MINUTE),
    effectiveEndMs(occurrence),
  ]);
  return Math.min(
    nextMinuteStartMs(nowMs),
    ...upcomingMoments.filter((moment) => moment > nowMs)
  );
}

export function describeTimeUntilStart(startMs, nowMs) {
  const minutesUntilStart = Math.round((startMs - nowMs) / MILLISECONDS_PER_MINUTE);
  if (minutesUntilStart > 0) {
    return `in ${minutesUntilStart} min`;
  }
  if (minutesUntilStart === 0) {
    return "starting now";
  }
  return `started ${-minutesUntilStart} min ago`;
}
