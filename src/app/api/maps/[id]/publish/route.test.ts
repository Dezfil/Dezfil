import { readDocumentRevision as readEditRevision } from "@/lib/metadata/revisions";
import { withFixtureRevision } from "@/lib/test-support/edit-basis";
import { testAccountScope, testAccountRequest } from "@/lib/test-support/accounts";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { DELETE, GET, POST } from "./route";
import { closeMetadataDb } from "@/lib/metadata/db";
import { createMap } from "@/lib/map-service";
import { getMapByToken, getPublishedTheme, getViewerControls } from "@/lib/metadata/maps";

/**
 * The publish route's body contract: bodyless and empty requests stay
 * valid for existing callers; a stated theme is validated and captured;
 * garbage answers the documented invalid_request code.
 */

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb();
});

afterEach(async () => {
  closeMetadataDb();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

function post(id: string, body: string | undefined, revision: string | null | undefined) {
  return POST(
    testAccountRequest(new Request(`http://localhost/api/maps/${id}/publish`, {
      method: "POST", headers: revision ? { "X-Edit-Revision": revision } : {},
      ...(body === undefined ? {} : { body }),
    })),
    { params: Promise.resolve({ id }) },
  );
}

describe("publish route theme body", () => {
  it("a bodyless publish stays valid and records dark", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(map.id, undefined, readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(201);
    expect(getPublishedTheme(map.id)).toBe("dark");
  });

  it("a stated theme is captured", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(map.id, JSON.stringify({ theme: "light" }), readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(201);
    expect(getPublishedTheme(map.id)).toBe("light");
  });

  it("an invalid theme answers the documented invalid_request code", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(map.id, JSON.stringify({ theme: "sepia" }), readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_request");
    expect(getPublishedTheme(map.id)).toBeNull();
  });

  it("a malformed body answers invalid_request, not a 500", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(map.id, "{not json", readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_request");
  });
});

describe("publish route body strictness", () => {
  it("JSON null answers invalid_request, not a 500", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(map.id, "null", readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_request");
    expect(getPublishedTheme(map.id)).toBeNull();
  });

  it("a primitive body answers invalid_request rather than silently publishing", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(map.id, JSON.stringify("light"), readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(400);
    expect(getPublishedTheme(map.id)).toBeNull();
  });

  it("an explicit null theme answers invalid_request", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(map.id, JSON.stringify({ theme: null }), readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(400);
    expect(getPublishedTheme(map.id)).toBeNull();
  });
});

describe("publish route viewer controls", () => {
  const state = async (id: string) => {
    const res = await GET(
      testAccountRequest(new Request(`http://localhost/api/maps/${id}/publish`)),
      { params: Promise.resolve({ id }) },
    );
    return res.status === 204
      ? null
      : ((await res.json()) as {
          theme: string;
          viewerControls: Record<string, boolean>;
        });
  };

  it("an unpublished map has no publication to describe", async () => {
    const map = createMap(testAccountScope(), "m");
    expect(await state(map.id)).toBeNull();
  });

  it("a publication that states no set reports every control on", async () => {
    const map = createMap(testAccountScope(), "m");
    await post(map.id, undefined, readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect((await state(map.id))!.viewerControls).toEqual({
      tilt: true,
      fit: true,
      tooltips: true,
      tooltipButton: true,
      basemap: true,
      coords: true,
    });
  });

  it("a stated set is captured, and its omitted members read on", async () => {
    const map = createMap(testAccountScope(), "m");
    await post(
      map.id,
      JSON.stringify({ viewerControls: { basemap: false, tilt: false } }),
     readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect((await state(map.id))!.viewerControls).toEqual({
      tilt: false,
      fit: true,
      tooltips: true,
      tooltipButton: true,
      basemap: false,
      coords: true,
    });
  });

  it("the coordinate readout can be unchecked and stays unchecked", async () => {
    const map = createMap(testAccountScope(), "m");
    await post(map.id, JSON.stringify({ viewerControls: { coords: false } }), readEditRevision({ kind: "map", id: map.id })?.editRevision);
    const after = (await state(map.id))!.viewerControls;
    expect(after.coords).toBe(false);
    expect(after.basemap).toBe(true);
  });

  it("updates in place on an active publication without moving the token", async () => {
    const map = createMap(testAccountScope(), "m");
    const first = (await (await post(map.id, undefined, readEditRevision({ kind: "map", id: map.id })?.editRevision)).json()) as { token: string };
    const res = await post(
      map.id,
      JSON.stringify({ viewerControls: { fit: false } }),
     readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(((await res.json()) as { token: string }).token).toBe(first.token);
    expect((await state(map.id))!.viewerControls.fit).toBe(false);
  });

  // The load-bearing one: the builder's workspace-theme sync sends a theme
  // and nothing else, and must not re-enable what the author unchecked.
  it("a theme-only update leaves the checklist exactly as it was", async () => {
    const map = createMap(testAccountScope(), "m");
    await post(
      map.id,
      JSON.stringify({ theme: "light", viewerControls: { basemap: false } }),
     readEditRevision({ kind: "map", id: map.id })?.editRevision);
    await post(map.id, JSON.stringify({ theme: "dark" }), readEditRevision({ kind: "map", id: map.id })?.editRevision);
    const after = (await state(map.id))!;
    expect(after.theme).toBe("dark");
    expect(after.viewerControls.basemap).toBe(false);
  });

  it("a controls-only update leaves the authored theme alone", async () => {
    const map = createMap(testAccountScope(), "m");
    await post(map.id, JSON.stringify({ theme: "light" }), readEditRevision({ kind: "map", id: map.id })?.editRevision);
    await post(map.id, JSON.stringify({ viewerControls: { tilt: false } }), readEditRevision({ kind: "map", id: map.id })?.editRevision);
    const after = (await state(map.id))!;
    expect(after.theme).toBe("light");
    expect(after.viewerControls.tilt).toBe(false);
  });

  it("unpublishing ends the link and keeps what was chosen, and publishing again goes out with it at a new link", async () => {
    const map = createMap(testAccountScope(), "m");
    const revision = () => readEditRevision({ kind: "map", id: map.id })?.editRevision;
    const first = (await (await post(map.id, JSON.stringify({ theme: "light", viewerControls: { fit: false } }), revision())).json()) as { token: string };
    const chosen = await state(map.id);
    expect(chosen).toMatchObject({ theme: "light", viewerControls: { fit: false, coords: true } });
    expect(getMapByToken(first.token)?.id).toBe(map.id);

    await DELETE(withFixtureRevision(testAccountRequest(new Request("http://localhost/x", { method: "DELETE" })), revision()), {
      params: Promise.resolve({ id: map.id }),
    });
    expect(await state(map.id)).toBeNull();
    expect(getMapByToken(first.token)).toBeNull();

    // Nothing stated: it goes out with what the map kept.
    const res = await post(map.id, undefined, revision());
    expect(res.status).toBe(201);
    const second = (await res.json()) as { token: string };
    expect(second.token).not.toBe(first.token);
    expect(await state(map.id)).toMatchObject({ theme: chosen!.theme, viewerControls: chosen!.viewerControls });
    expect([getMapByToken(first.token), getMapByToken(second.token)?.id]).toEqual([null, map.id]);
  });

  it("a non-boolean member answers invalid_request", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(
      map.id,
      JSON.stringify({ viewerControls: { fit: "yes" } }),
     readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_request");
    expect(await state(map.id)).toBeNull();
  });

  it("an unknown member answers invalid_request rather than being ignored", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(
      map.id,
      JSON.stringify({ viewerControls: { zoom: false } }),
     readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(400);
  });

  /** What calls made before the light and dark button was taken away state. */
  describe("the retired light and dark control", () => {
    const send = (id: string, viewerControls: unknown, more: object = {}) =>
      post(id, JSON.stringify({ ...more, viewerControls }), readEditRevision({ kind: "map", id })?.editRevision);
    const ALL = { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: true };

    it.each([true, false])("stated %s with others is taken without a word, and no answer names it", async (theme) => {
      const map = createMap(testAccountScope(), "m");
      const res = await send(map.id, { ...ALL, fit: false, theme });
      expect(res.status).toBe(201);
      expect((await state(map.id))!.viewerControls).toEqual({ ...ALL, fit: false });
      expect(getViewerControls(map.id)).toEqual({ ...ALL, fit: false });
    });

    it.each([true, false])("stated %s alone is no set: a live map keeps its own, and a first publication states none", async (theme) => {
      const map = createMap(testAccountScope(), "m");
      expect((await send(map.id, { theme })).status).toBe(201);
      expect(getViewerControls(map.id)).toBeNull();
      await send(map.id, { tilt: false, coords: false });
      const revision = readEditRevision({ kind: "map", id: map.id })?.editRevision;
      expect((await send(map.id, { theme })).status).toBe(201);
      expect((await state(map.id))!.viewerControls).toEqual({ ...ALL, tilt: false, coords: false });
      expect(readEditRevision({ kind: "map", id: map.id })?.editRevision).toBe(revision);
      // The mode beside it is stated all the same.
      await send(map.id, { theme }, { theme: "light" });
      expect(await state(map.id)).toMatchObject({ theme: "light", viewerControls: { tilt: false, coords: false } });
    });

    it("leaves an empty set what it was: every control on", async () => {
      const map = createMap(testAccountScope(), "m");
      await send(map.id, { tilt: false });
      await send(map.id, {});
      expect((await state(map.id))!.viewerControls).toEqual(ALL);
    });

    it.each(["yes", null, 1])("is refused as %j, alone and with others", async (theme) => {
      const map = createMap(testAccountScope(), "m");
      for (const stated of [{ theme }, { tilt: false, theme }]) {
        const res = await send(map.id, stated);
        expect([res.status, ((await res.json()) as { error: { code: string; message: string } }).error]).toMatchObject(
          [400, { code: "invalid_request", message: 'The "viewerControls.theme" field accepts true or false.' }]);
      }
      expect(await state(map.id)).toBeNull();
    });
  });

  it("a non-object controls field answers invalid_request", async () => {
    const map = createMap(testAccountScope(), "m");
    const res = await post(map.id, JSON.stringify({ viewerControls: true }), readEditRevision({ kind: "map", id: map.id })?.editRevision);
    expect(res.status).toBe(400);
  });
});
