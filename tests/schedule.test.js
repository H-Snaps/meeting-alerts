import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MILLISECONDS_PER_DAY,
  MILLISECONDS_PER_MINUTE,
  currentAlertMinutes,
  describeTimeUntilStart,
  dismissAlert,
  emptyAlertState,
  evaluateAlerts,
  nextCheckMs,
  nextMinuteStartMs,
  parseScheduleText,
  pruneAlertState,
  stopOccurrence,
} from "../schedule.js";

const SCHEDULE = [15, 10, 5, 0];
const MEETING_START_MS = Date.UTC(2026, 11, 9, 10, 0);
const MEETING_LENGTH_MINUTES = 30;

function minutes(count) {
  return count * MILLISECONDS_PER_MINUTE;
}

function makeOccurrence(overrides = {}) {
  return {
    calendarId: "calendar-1",
    itemId: "item-1",
    recurrenceId: "",
    title: "Stand-up",
    location: "Room 1",
    startMs: MEETING_START_MS,
    endMs: MEETING_START_MS + minutes(MEETING_LENGTH_MINUTES),
    isAllDay: false,
    isCancelled: false,
    isDeclined: false,
    ...overrides,
  };
}

function evaluateAt(nowMs, state, occurrences = [makeOccurrence()]) {
  return evaluateAlerts({ occurrences, scheduleMinutes: SCHEDULE, state, nowMs });
}

test("parses, de-duplicates and sorts the schedule", () => {
  assert.deepEqual(parseScheduleText(" 5, 15,0,5 , 10"), { minutes: [15, 10, 5, 0] });
});

test("rejects schedule entries that are not whole numbers in range", () => {
  assert.ok(parseScheduleText("").error);
  assert.ok(parseScheduleText("5, x").error);
  assert.ok(parseScheduleText("2.5").error);
  assert.ok(parseScheduleText("-1").error);
  assert.ok(parseScheduleText("1441").error);
  assert.deepEqual(parseScheduleText("1440"), { minutes: [1440] });
});

test("the current alert time is the smallest time already passed", () => {
  const occurrence = makeOccurrence();
  assert.equal(currentAlertMinutes(occurrence, SCHEDULE, MEETING_START_MS - minutes(16)), null);
  assert.equal(currentAlertMinutes(occurrence, SCHEDULE, MEETING_START_MS - minutes(15)), 15);
  assert.equal(currentAlertMinutes(occurrence, SCHEDULE, MEETING_START_MS - minutes(7)), 10);
  assert.equal(currentAlertMinutes(occurrence, SCHEDULE, MEETING_START_MS + minutes(3)), 0);
});

test("an ended meeting is never due", () => {
  const occurrence = makeOccurrence();
  assert.equal(currentAlertMinutes(occurrence, SCHEDULE, occurrence.endMs), null);
});

test("a zero-length meeting still shows its 0-minute alert", () => {
  const occurrence = makeOccurrence({ endMs: MEETING_START_MS });
  assert.equal(currentAlertMinutes(occurrence, SCHEDULE, MEETING_START_MS), 0);
});

test("dismissing one time hides it, and the next time still fires", () => {
  const firstCheck = evaluateAt(MEETING_START_MS - minutes(15), emptyAlertState());
  const [row] = firstCheck.rows;
  const dismissed = dismissAlert(firstCheck.state, row, row.alertMinutes);

  assert.equal(evaluateAt(MEETING_START_MS - minutes(12), dismissed).rows.length, 0);
  const atTen = evaluateAt(MEETING_START_MS - minutes(10), dismissed);
  assert.equal(atTen.rows.length, 1);
  assert.equal(atTen.rows[0].alertMinutes, 10);
});

test("stopping an occurrence hides every later time", () => {
  const firstCheck = evaluateAt(MEETING_START_MS - minutes(10), emptyAlertState());
  const stopped = stopOccurrence(firstCheck.state, firstCheck.rows[0]);
  assert.equal(evaluateAt(MEETING_START_MS - minutes(5), stopped).rows.length, 0);
  assert.equal(evaluateAt(MEETING_START_MS, stopped).rows.length, 0);
});

test("stopping one occurrence of a series leaves the next one alerting", () => {
  const today = makeOccurrence({ recurrenceId: "20261209T100000Z" });
  const tomorrow = makeOccurrence({
    recurrenceId: "20261210T100000Z",
    startMs: MEETING_START_MS + MILLISECONDS_PER_DAY,
    endMs: MEETING_START_MS + MILLISECONDS_PER_DAY + minutes(MEETING_LENGTH_MINUTES),
  });
  const firstCheck = evaluateAt(MEETING_START_MS - minutes(5), emptyAlertState(), [today]);
  const stopped = stopOccurrence(firstCheck.state, firstCheck.rows[0]);

  const nextDay = evaluateAt(MEETING_START_MS + MILLISECONDS_PER_DAY - minutes(5), stopped, [
    tomorrow,
  ]);
  assert.equal(nextDay.rows.length, 1);
  assert.equal(nextDay.rows[0].recurrenceId, tomorrow.recurrenceId);
});

test("recurring occurrences are keyed separately", () => {
  const first = makeOccurrence({ recurrenceId: "a" });
  const second = makeOccurrence({ recurrenceId: "b" });
  const result = evaluateAt(MEETING_START_MS - minutes(5), emptyAlertState(), [first, second]);
  assert.notEqual(result.rows[0].key, result.rows[1].key);
});

test("after sleep, a meeting shows once with its latest missed alert", () => {
  const result = evaluateAt(MEETING_START_MS - minutes(2), emptyAlertState());
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].alertMinutes, 5);
  assert.equal(result.newlyAlertedRows.length, 1);
});

test("a moved meeting alerts again after a dismissal", () => {
  const firstCheck = evaluateAt(MEETING_START_MS - minutes(15), emptyAlertState());
  const dismissed = dismissAlert(firstCheck.state, firstCheck.rows[0], 15);
  const movedStartMs = MEETING_START_MS + minutes(60);
  const moved = makeOccurrence({ startMs: movedStartMs, endMs: movedStartMs + minutes(30) });

  const result = evaluateAt(movedStartMs - minutes(15), dismissed, [moved]);
  assert.equal(result.rows.length, 1);
  assert.equal(result.newlyAlertedRows.length, 1);
});

test("the sound plays once per new alert time, not on later checks", () => {
  const atFifteen = evaluateAt(MEETING_START_MS - minutes(15), emptyAlertState());
  assert.equal(atFifteen.newlyAlertedRows.length, 1);

  const aMinuteLater = evaluateAt(MEETING_START_MS - minutes(14), atFifteen.state);
  assert.equal(aMinuteLater.rows.length, 1);
  assert.equal(aMinuteLater.newlyAlertedRows.length, 0);

  const atTen = evaluateAt(MEETING_START_MS - minutes(10), aMinuteLater.state);
  assert.equal(atTen.newlyAlertedRows.length, 1);
});

test("all-day, cancelled and declined events never alert", () => {
  const nowMs = MEETING_START_MS - minutes(5);
  for (const flag of ["isAllDay", "isCancelled", "isDeclined"]) {
    const result = evaluateAt(nowMs, emptyAlertState(), [makeOccurrence({ [flag]: true })]);
    assert.equal(result.rows.length, 0, flag);
  }
});

test("rows are sorted by start time", () => {
  const later = makeOccurrence({ itemId: "later", startMs: MEETING_START_MS + minutes(3) });
  const earlier = makeOccurrence({ itemId: "earlier" });
  const result = evaluateAt(MEETING_START_MS - minutes(1), emptyAlertState(), [later, earlier]);
  assert.deepEqual(
    result.rows.map((row) => row.itemId),
    ["earlier", "later"]
  );
});

test("pruning removes state a day after the occurrence ends", () => {
  const occurrence = makeOccurrence();
  const checked = evaluateAt(MEETING_START_MS - minutes(15), emptyAlertState());
  const state = stopOccurrence(dismissAlert(checked.state, occurrence, 15), occurrence);

  const kept = pruneAlertState(state, occurrence.endMs + MILLISECONDS_PER_DAY - minutes(1));
  assert.equal(Object.keys(kept.dismissed).length, 1);
  assert.equal(Object.keys(kept.stopped).length, 1);
  assert.equal(Object.keys(kept.sounded).length, 1);

  const pruned = pruneAlertState(state, occurrence.endMs + MILLISECONDS_PER_DAY);
  assert.deepEqual(pruned, emptyAlertState());
});

test("the next check is at the start of the next minute", () => {
  assert.equal(nextMinuteStartMs(MEETING_START_MS - 30 * 1000), MEETING_START_MS);
  assert.equal(nextMinuteStartMs(MEETING_START_MS), MEETING_START_MS + minutes(1));
});

test("the next check is the next alert moment when it comes before the next minute", () => {
  const oddStartMs = MEETING_START_MS + 30 * 1000;
  const occurrence = makeOccurrence({ startMs: oddStartMs, endMs: oddStartMs + minutes(30) });
  const nowMs = oddStartMs - minutes(5) - 10 * 1000;
  assert.equal(
    nextCheckMs({ occurrences: [occurrence], scheduleMinutes: SCHEDULE, nowMs }),
    oddStartMs - minutes(5)
  );
});

test("the next check is the next minute when no alert comes sooner", () => {
  const nowMs = MEETING_START_MS - minutes(20) - 30 * 1000;
  assert.equal(
    nextCheckMs({ occurrences: [makeOccurrence()], scheduleMinutes: SCHEDULE, nowMs }),
    MEETING_START_MS - minutes(20)
  );
});

test("a timer firing early is aimed at the same alert moment again", () => {
  const nowMs = MEETING_START_MS - minutes(5) - 3;
  assert.equal(
    nextCheckMs({ occurrences: [makeOccurrence()], scheduleMinutes: SCHEDULE, nowMs }),
    MEETING_START_MS - minutes(5)
  );
});

test("the next check includes the moment a meeting ends", () => {
  const endMs = MEETING_START_MS + minutes(10) + 20 * 1000;
  const occurrence = makeOccurrence({ endMs });
  const nowMs = endMs - 5 * 1000;
  assert.equal(nextCheckMs({ occurrences: [occurrence], scheduleMinutes: SCHEDULE, nowMs }), endMs);
});

test("ineligible meetings don't set the next check", () => {
  const oddStartMs = MEETING_START_MS + 30 * 1000;
  const declined = makeOccurrence({ startMs: oddStartMs, isDeclined: true });
  const nowMs = oddStartMs - 10 * 1000;
  assert.equal(
    nextCheckMs({ occurrences: [declined], scheduleMinutes: SCHEDULE, nowMs }),
    nextMinuteStartMs(nowMs)
  );
});

test("meetings at the same time are sorted by title, then calendar name", () => {
  const nowMs = MEETING_START_MS - minutes(5);
  const occurrences = [
    makeOccurrence({ itemId: "c", title: "Budget", calendarName: "Work" }),
    makeOccurrence({ itemId: "b", title: "Budget", calendarName: "Home" }),
    makeOccurrence({ itemId: "a", title: "Arch review", calendarName: "Work" }),
  ];
  const result = evaluateAt(nowMs, emptyAlertState(), occurrences);
  assert.deepEqual(
    result.rows.map((row) => row.itemId),
    ["a", "b", "c"]
  );
});

test("describes the time until the start", () => {
  assert.equal(describeTimeUntilStart(MEETING_START_MS, MEETING_START_MS - minutes(5)), "in 5 min");
  assert.equal(describeTimeUntilStart(MEETING_START_MS, MEETING_START_MS + 10 * 1000), "starting now");
  assert.equal(
    describeTimeUntilStart(MEETING_START_MS, MEETING_START_MS + minutes(3)),
    "started 3 min ago"
  );
});
