// For test preloads of a scratch server. The engine that runs people's SQL has
// a process of its own, so what is asked of it and what it answers can be seen
// where the two processes talk: this wraps the start of that process.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const ENGINE = /[\\/]src[\\/]lib[\\/]engine[\\/]process\.mjs$/;

/**
 * `asked(request)` is told of each request as it goes out, with its `name`
 * ("run", "stream", "fetch" and so on), its `sql` where it has one, and may
 * answer a function: that one gets the engine's answer before the server does,
 * and the server waits until it has settled. Where the process ends first, it
 * is called without an answer. `notice(name)` may answer false to keep back a
 * word that needs no answer. `preload` is loaded into the engine's process
 * itself. Returns the way back.
 */
export function observeEngine({ asked, notice = () => true, preload }) {
  const fork = childProcess.fork;
  childProcess.fork = (file, args, options) => {
    if (!ENGINE.test(String(file))) return fork(file, args, options);
    const child = fork(file, args, preload ? { ...options, execArgv: [...options.execArgv, `--import=${preload}`] } : options);
    const under = new Map(), { send, emit } = child;
    child.send = (message, ...more) => {
      if (!message.id) return notice(message.name) === false ? true : send.call(child, message, ...more);
      const told = asked(message);
      if (told) under.set(message.id, told);
      return send.call(child, message, ...more);
    };
    child.emit = (event, ...args) => {
      const told = event === 'message' ? under.get(args[0]?.id) : undefined;
      if (told) {
        under.delete(args[0].id);
        void Promise.resolve(told(args[0])).finally(() => emit.call(child, event, ...args));
        return true;
      }
      if (event === 'exit') { for (const one of under.values()) void one(); under.clear(); }
      return emit.call(child, event, ...args);
    };
    return child;
  };
  syncBuiltinESMExports();
  return () => { childProcess.fork = fork; syncBuiltinESMExports(); };
}
