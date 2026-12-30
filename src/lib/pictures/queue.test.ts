import { afterAll, beforeEach, expect, it } from "vitest";
import { erasureLedger } from "../../../test-support/account-erasure-ledger";
import { requestPicture, getPictureState, settlePicture } from "./state";
import { EvaluationCancelled } from "@/lib/api/errors";
import { PictureRenderError } from "./card";
import { PictureQueue } from "./queue";
const f = erasureLedger(); f.db.exec("DELETE FROM map_pictures");
afterAll(() => f.dispose());
beforeEach(() => f.db.exec("DELETE FROM map_pictures"));
it("ten saves coalesce behind the quiet period and a late completion cannot settle a newer generation", async () => {
  let now = 0, launches = 0;
  const map = "target-in-target";
  let finish!: () => void;
  const queue = new PictureQueue({ db: f.db, now: () => now, available: () => true, building: () => false, held: () => false, yields: () => false, capacity: () => 1,
    run: async state => { launches++; await new Promise<void>(resolve => { finish = resolve; }); settlePicture(map, state.requestedGeneration, { state: "current", publishedGeneration: state.requestedGeneration }, f.db); } });
  for (let i = 0; i < 10; i++) { requestPicture(map, `drawing-${i}`, now, false, f.db); queue.tick(); now += 1000; }
  expect(launches).toBe(0);
  now = 14000; queue.tick(); expect(launches).toBe(1);
  requestPicture(map, "newest", now, false, f.db); now += 5000; queue.tick(); expect(launches).toBe(1);
  finish(); await queue.drain();
  expect(getPictureState(map, f.db)?.state).toBe("waiting");
  queue.tick(); expect(launches).toBe(2); finish(); await queue.drain();
  expect(getPictureState(map, f.db)?.state).toBe("current");
});
it("persists retry deadlines across queue replacement and waits for building tiles", async () => {
  const map = "target-in-target-near";
  let now = 0, builds = true, launches = 0;
  requestPicture(map, "drawing", now, false, f.db);
  const make = () => new PictureQueue({ db: f.db, now: () => now, available: () => true, building: () => builds, held: () => false, yields: () => false, capacity: () => 1, run: async () => { launches++; throw new Error("failed"); } });
  let queue = make(); now = 5000; queue.tick(); await queue.drain(); expect(launches).toBe(0);
  builds = false; queue.tick(); await queue.drain(); expect(launches).toBe(1);
  expect(getPictureState(map, f.db)).toMatchObject({ attemptCount: 1, nextAttemptAt: 5000, state: "failed" });
  queue = make(); now = 4999; queue.tick(); expect(launches).toBe(1);
  now++; queue.tick(); await queue.drain(); expect(launches).toBe(2);
  expect(getPictureState(map, f.db)?.nextAttemptAt).toBe(65000);
  queue = make(); now = 64999; queue.tick(); expect(launches).toBe(2);
  now++; queue.tick(); await queue.drain(); expect(launches).toBe(3);
  expect(getPictureState(map, f.db)?.nextAttemptAt).toBe(now + 600000);
  queue = make(); now += 599999; queue.tick(); expect(launches).toBe(3);
  now++; queue.tick(); await queue.drain(); expect(launches).toBe(4);
  expect(getPictureState(map, f.db)?.nextAttemptAt).toBe(now + 3600000);
  now++; queue.tick(); expect(launches).toBe(4);
});

it("an absent renderer changes waiting rows once and leaves repeated ticks read only", async () => {
  const map = "target-in-target";
  requestPicture(map, "drawing", 0, false, f.db);
  let launches = 0;
  const queue = new PictureQueue({ db: f.db, now: () => 5000, available: () => false, building: () => false, held: () => false, yields: () => false, capacity: () => 1, run: async () => { launches++; } });
  queue.tick();
  const writes = () => (f.db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
  const before = writes();
  for (let i = 0; i < 3600; i++) queue.tick();
  await queue.drain();
  expect(getPictureState(map, f.db)?.state).toBe("unavailable");
  expect(writes()).toBe(before);
  expect(launches).toBe(0);
});

it("unsupported drawings wait for a changed request or explicit refresh, across restarts", async () => {
  const map = "target-in-target";
  let now = 5000, launches = 0;
  requestPicture(map, "drawing", 0, false, f.db);
  const make = () => new PictureQueue({ db: f.db, now: () => now, available: () => true, building: () => false, held: () => false, yields: () => false, capacity: () => 1,
    run: async () => { launches++; throw new PictureRenderError("unsupported"); } });
  let queue = make(); queue.tick(); await queue.drain();
  expect(getPictureState(map, f.db)?.state).toBe("unsupported");
  queue = make(); now += 24 * 3600000; queue.tick(); await queue.drain();
  expect(launches).toBe(1);
  requestPicture(map, "drawing", now, true, f.db); now += 5000; queue.tick(); await queue.drain();
  expect(launches).toBe(2);
  requestPicture(map, "changed", now, false, f.db); now += 5000; queue.tick(); await queue.drain();
  expect(launches).toBe(3);
});
it("a lane interruption requeues immediately without spending a failed attempt", async () => {
  const map = "target-in-target";
  requestPicture(map, "drawing", 0, false, f.db);
  settlePicture(map, 1, { attemptCount: 2 }, f.db);
  const queue = new PictureQueue({ db: f.db, now: () => 5000, available: () => true, building: () => false, held: () => false, yields: () => false, capacity: () => 1,
    run: async () => { throw new EvaluationCancelled(); } });
  queue.tick(); await queue.drain();
  expect(getPictureState(map, f.db)).toMatchObject({ state: "waiting", attemptCount: 2, nextAttemptAt: 5000 });
});

it("storage failures never spend failed attempts or retire the previous picture", async () => {
  const map = "target-in-target";
  requestPicture(map, "drawing", 0, false, f.db);
  settlePicture(map, 1, { attemptCount: 2, publishedGeneration: 1 }, f.db);
  let now = 5000, retired = 0;
  const queue = new PictureQueue({ db: f.db, now: () => now, available: () => true, building: () => false, held: () => false, yields: () => false, capacity: () => 1,
    run: async () => { throw Object.assign(new Error("storage is full"), { code: "storage_exhausted" }); },
    failed: () => { retired++; } });
  for (let i = 0; i < 4; i++) { queue.tick(); await queue.drain(); now += 3600000; }
  expect(retired).toBe(0);
  expect(getPictureState(map, f.db)).toMatchObject({ state: "waiting", attemptCount: 2, publishedGeneration: 1 });
});

/** Two maps whose pictures are due, and a queue that would draw both at once. */
function twoDue() {
  const maps = ["target-in-target", "target-in-target-near"];
  for (const map of maps) requestPicture(map, "drawing", 0, false, f.db);
  settlePicture(maps[0], 1, { attemptCount: 2, publishedGeneration: 1 }, f.db);
  const held = { now: 5000, yields: true, building: false, launches: [] as string[], finish: [] as (() => void)[] };
  const queue = new PictureQueue({ db: f.db, now: () => held.now, available: () => true, building: () => held.building, held: () => false, yields: () => held.yields, capacity: () => 2,
    run: async state => {
      held.launches.push(state.mapId); await new Promise<void>(resolve => { held.finish.push(resolve); });
      settlePicture(state.mapId, state.requestedGeneration, { state: "current", publishedGeneration: state.requestedGeneration }, f.db);
    } });
  const rows = () => maps.map(map => getPictureState(map, f.db));
  /** A tick each second, as the timer has it. */
  const pass = (seconds: number) => { for (let i = 0; i < seconds; i++) { held.now += 1000; queue.tick(); } };
  const finish = async () => { held.finish.splice(0).forEach(go => go()); await queue.drain(); };
  return { held, queue, rows, pass, finish };
}

it("starts nothing while it yields, leaves the rows as they are, and takes both up at the next tick after", async () => {
  const { held, queue, rows, pass, finish } = twoDue(), before = rows();
  queue.tick(); pass(299);
  expect(held.launches).toEqual([]);
  expect(rows()).toEqual(before);
  held.yields = false; pass(1);
  expect(held.launches).toHaveLength(2);
  await finish();
  expect(rows().map(row => row?.state)).toEqual(["current", "current"]);
});

it("lets a picture under way go on when it has to yield", async () => {
  const { held, queue, rows, pass, finish } = twoDue();
  held.yields = false; queue.tick();
  held.yields = true; pass(1);
  await finish();
  expect(rows().map(row => row?.state)).toEqual(["current", "current"]);
});

it("starts one picture, not two, after five minutes without a break, and another five minutes later the next", async () => {
  const { held, queue, pass, finish } = twoDue();
  queue.tick(); pass(299);
  expect(held.launches).toHaveLength(0);
  pass(1);
  expect(held.launches).toHaveLength(1);
  await finish(); pass(299);
  expect(held.launches).toHaveLength(1);
  pass(1);
  expect(new Set(held.launches).size).toBe(2);
  await finish();
});

it("counts the five minutes anew after a break, also where nothing could be drawn in it", async () => {
  const { held, queue, pass, finish } = twoDue();
  queue.tick(); pass(240);
  held.yields = false; held.building = true; pass(1);
  held.yields = true; held.building = false; pass(300);
  expect(held.launches).toHaveLength(0);
  pass(1);
  expect(held.launches).toHaveLength(1);
  await finish();
});

it("says that a picture is due when only a place for it is missing", async () => {
  const map = "target-in-target", holds = { available: true, building: false, held: false, capacity: 0, yields: false };
  let now = 0;
  const run = Promise.withResolvers<void>();
  const queue = new PictureQueue({ db: f.db, now: () => now, available: () => holds.available, building: () => holds.building, held: () => holds.held,
    yields: () => holds.yields, capacity: () => holds.capacity, run: () => run.promise });
  expect(queue.due).toBe(false);
  requestPicture(map, "drawing", now, false, f.db);
  expect(queue.due).toBe(false);
  now = 5000;
  expect(queue.due).toBe(true);
  holds.yields = true; expect(queue.due).toBe(true); holds.yields = false;
  for (const reason of ["building", "held"] as const) { holds[reason] = true; expect(queue.due, reason).toBe(false); holds[reason] = false; }
  holds.available = false; expect(queue.due).toBe(false); holds.available = true;
  f.db.prepare("UPDATE accounts SET status = 'deactivated' WHERE id = 'target'").run();
  expect(queue.due).toBe(false);
  f.db.prepare("UPDATE accounts SET status = 'active' WHERE id = 'target'").run();
  // One that is being drawn holds its place on the lane; it is not due.
  holds.capacity = 1; queue.tick(); expect(queue.due).toBe(false);
  settlePicture(map, getPictureState(map, f.db)!.requestedGeneration, { state: "current" }, f.db);
  run.resolve(); await queue.drain();
  expect(queue.due).toBe(false);
});
