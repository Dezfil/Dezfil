import { gateRequest } from "@/lib/auth/gate";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { previewBasemaps } from "@/lib/basemap-offer";
import type { RenderBrowser, RenderDriver } from "@/lib/export/render-driver";

/** A file that says it is a WebP of this size. */
export const webpOf = (width: number, height: number) => {
  const bytes = Buffer.alloc(30); bytes.write("RIFF", 0, "latin1"); bytes.write("WEBPVP8X", 8, "latin1");
  bytes.writeUIntLE(width - 1, 24, 3); bytes.writeUIntLE(height - 1, 27, 3);
  return new Uint8Array(bytes);
};

/** The server's browser for a table's picture, which draws nothing and says
 * that it drew what it was handed, or what a case has it say. */
export function tablePictureBrowser(change: { said?: object; abandoned?: string[]; meanwhile?: () => unknown; failed?: string } = {}) {
  const drawn: { table: string; theme: string; shapes: number; admitted: number }[] = [], state = { live: 0, most: 0 };
  let hold: Promise<void> | null = null, open = () => {};
  const driver: RenderDriver = { async launch() {
    state.live += 1; state.most = Math.max(state.most, state.live);
    let ended = false; const end = () => { if (!ended) { ended = true; state.live -= 1; } };
    const stopped = Promise.withResolvers<void>();
    const one: RenderBrowser = {
      async render({ url, definition, credential, picture }) {
        const table = decodeURIComponent(new URL(url).pathname.split("/").pop()!), theme = definition.appearance;
        const { features } = picture!.shapes as { features: unknown[] };
        drawn.push({ table, theme, shapes: features.length,
          admitted: gateRequest(socketRequest(new Request(url, { headers: { "x-dezfil-picture-work": credential } }))).status });
        await Promise.race([hold, stopped.promise]);
        await change.meanwhile?.();
        if (change.failed) return { failed: change.failed };
        const style = previewBasemaps()[theme];
        return { png: new Uint8Array([1]), abandoned: change.abandoned ?? [], consumed: JSON.stringify({ table, style, shapes: features.length, ...change.said }),
          encoded: picture!.sizes.map(({ width, height }) => webpOf(width, height)) };
      },
      async close() { end(); },
      kill() { stopped.resolve(); end(); },
    };
    return one;
  } };
  return { driver, drawn, state, hold() { hold = new Promise((resolve) => { open = resolve; }); }, release() { open(); hold = null; } };
}
