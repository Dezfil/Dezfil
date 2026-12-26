// Loaded into the engine's process by the storage proof: writes down how much it has computed.
import fs from 'node:fs';
const file = new URL(import.meta.url).searchParams.get('file');
setInterval(() => {
  const { user, system } = process.cpuUsage();
  // A rename never shows the reader a half-written file.
  fs.writeFileSync(`${file}.next`, JSON.stringify({ cpuMicros: user + system }));
  fs.renameSync(`${file}.next`, file);
}, 10).unref();
