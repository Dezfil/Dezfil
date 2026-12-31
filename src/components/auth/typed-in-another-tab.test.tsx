import { setTimeout as pause } from "node:timers/promises";
import { act, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountForm } from "../testing/field-host";
import { TextInput } from "../ui/Field";
import { useMaySignOut } from "./may-sign-out";
import { OPEN_WORK_CHANNEL } from "./other-tabs";

/**
 * This tab is asked by another one of the browser whether signing out there
 * would lose something here. A name half typed counts, though its field saves
 * by itself: nobody leaves it here. A browser that takes the focus from a
 * field with its window has it saved by then, and one that does not, not.
 */

const saved = vi.fn();
function Page() {
  const [name, setName] = useState("Ports");
  const { question } = useMaySignOut();
  return <>
    <TextInput tier="place" aria-label="Map name" value={name} accepted="Ports" onChange={(event) => setName(event.target.value)} onBlur={() => saved(name)} />
    <button>Elsewhere</button>
    {question}
  </>;
}

let page: ReturnType<typeof mountForm>, other: BroadcastChannel;
beforeEach(async () => {
  saved.mockReset();
  page = mountForm();
  other = new BroadcastChannel(OPEN_WORK_CHANNEL);
  await page.render(<Page />);
});
afterEach(() => { other.close(); page.unmount(); });

/** What the other tab hears before it stops waiting. */
let asked = 0;
const busyHere = () => act(async () => {
  const ask = `ask ${asked += 1}`;
  const heard = new Promise<boolean>((resolve) => { other.onmessage = ({ data }) => { if (data.busy === ask) resolve(true); }; });
  other.postMessage({ ask, from: "another tab" });
  return Promise.race([heard, pause(150, false)]);
});
const field = () => page.all("input")[0];

it("counts a name that is half typed, and none that is not", async () => {
  await act(async () => field().focus());
  expect(await busyHere()).toBe(false);
  await page.typeIn(field(), "Ports of Crete");
  expect(await busyHere()).toBe(true);
  // Typed back to what it was, there is nothing to lose.
  await page.typeIn(field(), "Ports");
  expect(await busyHere()).toBe(false);
});

it("counts what is typed after the window came back, and not what was saved as it went", async () => {
  await page.typeIn(field(), "Ports of Crete");
  await act(async () => page.props(field()).onBlur?.({ target: field(), currentTarget: field() }));
  expect([saved.mock.calls, await busyHere()]).toEqual([[["Ports of Crete"]], false]);
  await page.typeIn(field(), "Ports of Crete and Rhodes");
  expect(await busyHere()).toBe(true);
  await page.leave(field(), page.button("Elsewhere"));
  expect(await busyHere()).toBe(false);
});
