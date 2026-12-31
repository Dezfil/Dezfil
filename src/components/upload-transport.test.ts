import { afterEach, expect, it, vi } from "vitest";
import { xhrTransport } from "./upload-transport";
import { createUploadQueue } from "./upload-queue";

class UploadRequest {
  static sent: UploadRequest[] = [];
  upload = {}; status = 0; responseText = "";
  onload?: () => void; onerror?: () => void;
  open = vi.fn(); setRequestHeader = vi.fn(); send() { UploadRequest.sent.push(this); }
  answer(status: number, body: unknown) { this.status = status; this.responseText = typeof body === "string" ? body : JSON.stringify(body); this.onload?.(); }
}
afterEach(() => { vi.unstubAllGlobals(); UploadRequest.sent = []; });
function upload(accountId: string | null = null) {
  vi.stubGlobal("XMLHttpRequest", UploadRequest);
  const handlers = { progress: vi.fn(), refused: vi.fn(), lost: vi.fn(), imported: vi.fn() };
  xhrTransport(new File(["lon,lat\n1,2\n"], "points.csv"), handlers, { projectId: null, accountId });
  return { handlers, request: UploadRequest.sent.at(-1)! };
}
it.each(["upload_stalled", "data_processing_timeout", "upload_too_large"])("shows the application's %s sentence", code => {
  const { handlers, request } = upload();
  request.answer(code === "upload_too_large" ? 413 : 422, { error: { code, message: "The admitted upload limit was reached." } });
  expect(handlers.refused).toHaveBeenCalledExactlyOnceWith("The admitted upload limit was reached."); expect(handlers.lost).not.toHaveBeenCalled();
});
it.each(["<html>Gateway timeout</html>", { error: "proxy timeout" }, { message: "Gateway timeout" }, { error: { code: "upstream_timeout", message: "Gateway timeout" } }])("keeps an intermediary answer as a transport loss: %j", body => {
  const { handlers, request } = upload(); request.answer(504, body);
  expect(handlers.lost).toHaveBeenCalledOnce(); expect(handlers.refused).not.toHaveBeenCalled();
});
it.each([429, 503])("says that the server is busy when a proxy hands no file on: %i", status => {
  const { handlers, request } = upload(); request.answer(status, "<html>Come back later</html>");
  expect(handlers.refused).toHaveBeenCalledExactlyOnceWith("The server is busy. Try again in a moment."); expect(handlers.lost).not.toHaveBeenCalled();
});
it("says that the project is no longer available where the server does not find it", () => {
  const { handlers, request } = upload(); request.answer(404, { error: { code: "not_found", message: "The requested resource was not found." } });
  expect(handlers.refused).toHaveBeenCalledExactlyOnceWith("This project is no longer available.");
});
it("says whose file it is, so that a session of somebody else refuses it", () => {
  expect(upload("alice").request.setRequestHeader).toHaveBeenCalledExactlyOnceWith("x-dezfil-account", "alice");
  expect(upload().request.setRequestHeader).not.toHaveBeenCalled();
});
it("keeps a disconnected response as a transport loss", () => {
  const { handlers, request } = upload(); request.onerror?.();
  expect(handlers.lost).toHaveBeenCalledOnce(); expect(handlers.refused).not.toHaveBeenCalled();
});
it("hands on what one table lacks of its file, and nothing where it lacks nothing", () => {
  const skipped = [{ layer: "points.csv", reason: "1 of 3 rows has no geometry", imported: true }], short = upload(), whole = upload();
  short.request.answer(201, { id: "a", name: "points", skipped });
  whole.request.answer(201, { id: "b", name: "points_2" });
  expect(short.handlers.imported).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "a" })], skipped);
  expect(whole.handlers.imported).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "b" })], []);
});
it("settles a typed refusal and imports the next file", () => {
  vi.stubGlobal("XMLHttpRequest", UploadRequest);
  const queue = createUploadQueue(xhrTransport);
  queue.add([new File(["x"], "first.csv"), new File(["y"], "second.csv")]);
  UploadRequest.sent[0].answer(422, { error: { code: "upload_stalled", message: "The upload sent no body bytes for 60 s. Retry the upload." } });
  UploadRequest.sent[1].answer(201, { id: "second", name: "second" });
  const entries = queue.getSnapshot().entries;
  expect(entries.map(entry => entry.state)).toEqual(["failed", "imported"]);
  expect(entries[0].error).toBe("The upload sent no body bytes for 60 s. Retry the upload.");
});
