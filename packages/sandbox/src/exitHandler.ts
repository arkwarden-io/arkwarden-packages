import os from "node:os";

type ExitSignalHandler = (signal: "SIGINT" | "SIGTERM") => void | Promise<void>;

/** How long the exit handlers get to finish before the process exits anyway. */
const HANDLER_DEADLINE_MS = 10_000;

const handlers = new Set<ExitSignalHandler>();
let installed = false;

/**
 * Register a handler to run when the process receives SIGINT or SIGTERM.
 * Returns a dispose function that removes the handler.
 */
export function onExitSignal(handler: ExitSignalHandler): () => void {
  installSignalHandlers();
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

function installSignalHandlers(): void {
  if (installed) return;
  installed = true;

  async function handleSignal(signal: "SIGINT" | "SIGTERM") {
    // a handler that never settles must not keep the process alive after a signal
    // asked it to stop, so the handlers get a bounded time.
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, HANDLER_DEADLINE_MS);
      timer.unref();
    });
    await Promise.race([
      Promise.allSettled([...handlers].map((h) => Promise.try(h, signal))),
      deadline,
    ]);
    clearTimeout(timer);
    exitWithSignal(signal);
  }

  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);
}

export function exitWithSignal(signal: "SIGINT" | "SIGTERM") {
  process.exit(128 + os.constants.signals[signal]);
}
