import type { Server } from "node:http";

/**
 * Safely rebinds a live Node/Hono HTTP server between loopback (`127.0.0.1`) and LAN (`0.0.0.0`)
 * without severing in-flight HTTP responses or leaving the host server permanently `null` if
 * binding the new address fails (e.g. `EADDRINUSE` on a non-loopback interface or OS firewall).
 */
export interface RebindableServerController<S> {
  getServer: () => S | null;
  getHostname: () => string;
  rebind: (targetHostname: string) => Promise<S>;
  shutdown: () => Promise<void>;
}

export function createRebindableServerController<S extends { close: (cb?: (err?: Error) => void) => unknown }>(params: {
  initialServer?: S | null;
  initialHostname: string;
  listen: (hostname: string) => Promise<S>;
}): RebindableServerController<S> {
  let activeServer: S | null = params.initialServer ?? null;
  let activeHostname = params.initialHostname;
  let rebindChain: Promise<void> = Promise.resolve();

  const closeGracefullyReleasePort = (srv: S | null) => {
    if (!srv) return;
    const httpSrv = srv as unknown as Partial<Server>;
    // Close idle keep-alive sockets immediately while allowing any in-flight request
    // (such as `PUT /api/network/lan` itself) to flush its JSON response cleanly.
    httpSrv.closeIdleConnections?.();
    // `net.Server.close()` synchronously closes the listening TCP fd on the current tick,
    // immediately freeing `port` for the replacement listener.
    srv.close(() => {});
  };

  const closeForShutdown = (srv: S | null): Promise<void> => {
    if (!srv) return Promise.resolve();
    return new Promise((resolve) => {
      const httpSrv = srv as unknown as Partial<Server>;
      httpSrv.closeAllConnections?.();
      srv.close(() => resolve());
    });
  };

  return {
    getServer: () => activeServer,
    getHostname: () => activeHostname,
    rebind: (targetHostname: string): Promise<S> => {
      const run = rebindChain.then(async () => {
        if (activeServer && activeHostname === targetHostname) {
          return activeServer;
        }
        const prevServer = activeServer;
        const prevHostname = activeHostname;
        activeServer = null;
        closeGracefullyReleasePort(prevServer);

        try {
          const nextServer = await params.listen(targetHostname);
          activeServer = nextServer;
          activeHostname = targetHostname;
          return nextServer;
        } catch (bindErr) {
          // Roll back to previous working hostname so the host service never dies permanently
          if (prevServer) {
            try {
              const restored = await params.listen(prevHostname);
              activeServer = restored;
              activeHostname = prevHostname;
            } catch {
              // Ignore secondary rollback failure; primary bind error is surfaced below
            }
          }
          throw bindErr;
        }
      });
      rebindChain = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
    shutdown: async (): Promise<void> => {
      await rebindChain;
      const cur = activeServer;
      activeServer = null;
      await closeForShutdown(cur);
    },
  };
}
