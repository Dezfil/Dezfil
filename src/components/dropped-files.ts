import type { UploadQueue } from "./use-upload-queue";

/**
 * The files of one drop. A dropped folder stands for the files in it, at any
 * depth: a browser lists the folder itself as one more "file" that cannot be
 * read, so sending the plain list would send that and none of its content.
 */

/** What the system puts into folders by itself, never something a person dropped. */
const SYSTEM_FILES = new Set(["thumbs.db", "desktop.ini", "__macosx"]);
const placedBySystem = (name: string) => name.startsWith(".") || SYSTEM_FILES.has(name.toLowerCase());

const byName = (a: FileSystemEntry, b: FileSystemEntry) =>
  a.name.localeCompare(b.name, "en", { numeric: true });

/** Every entry of a folder. A browser answers in portions, and an empty one ends the list. */
async function entriesOf(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader();
  const found: FileSystemEntry[] = [];
  for (;;) {
    const portion = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (portion.length === 0) return found.sort(byName);
    found.push(...portion);
  }
}

async function collect(entry: FileSystemEntry, files: File[], unread: string[]): Promise<void> {
  try {
    if (entry.isDirectory) {
      for (const child of await entriesOf(entry as FileSystemDirectoryEntry)) {
        if (!placedBySystem(child.name)) await collect(child, files, unread);
      }
      return;
    }
    files.push(await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)));
  } catch {
    unread.push(entry.name);
  }
}

function note(files: File[], folders: string[], unread: string[]): string | null {
  if (unread.length > 0) return `Could not be read from the folder: ${unread.join(", ")}.`;
  if (files.length > 0) return null;
  return folders.length === 1
    ? `The folder "${folders[0]}" has no files to upload.`
    : "The folders have no files to upload.";
}

/**
 * Put what was dropped into the queue, each file once, in the order it was
 * dropped and by name inside a folder. A drop without a folder is added at
 * once. One with a folder is added after the folder has been read, at the
 * place the queue has kept for it since the drop, so that nothing a person
 * opens or closes meanwhile sends the files elsewhere. The page then hears
 * what was taken, with a note of what a person would otherwise miss: a folder
 * with nothing in it, or a part of it the browser could not read. It hears
 * nothing of a drop without any file, and of one that was stopped.
 */
export function takeDroppedFiles(
  transfer: Pick<DataTransfer, "files" | "items">,
  queue: Pick<UploadQueue, "add" | "reserve">,
  taken: (files: File[], note: string | null) => void,
): void {
  // The entries can only be asked for while the drop is being handled.
  const dropped = Array.from(transfer.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => ({ entry: item.webkitGetAsEntry?.() ?? null, file: item.getAsFile() }));
  const folders = dropped.flatMap(({ entry }) => (entry?.isDirectory ? [entry.name] : []));
  if (folders.length === 0) {
    const files = Array.from(transfer.files);
    if (files.length === 0) return;
    queue.add(files);
    taken(files, null);
    return;
  }
  const deliver = queue.reserve(folders.join(", "));
  void (async () => {
    const files: File[] = [];
    const unread: string[] = [];
    for (const { entry, file } of dropped) {
      if (entry?.isDirectory) await collect(entry, files, unread);
      else if (file) files.push(file);
    }
    if (deliver(files)) taken(files, note(files, folders, unread));
  })();
}
