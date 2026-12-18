import { initializePilot } from "./services/pilotImport.js";
import http from "node:http";
import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/db.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { reconcileExpiredRidesAndOffers } from "./modules/rides/rideHelpers.js";
import {
  runCommuteSchedulerTick,
  startCommuteSchedulerWorker,
} from "./modules/commutes/commuteLifecycle.service.js";
import {
  runDisruptionReconciliationTick,
  startDisruptionWorker,
} from "./modules/disruptions/disruptionPropagation.service.js";
import {
  runAnalyticsWorkerTick,
  startAnalyticsWorker,
} from "./modules/analytics/analyticsReconciliation.service.js";
import {
  runSafetyWorkerTick,
  startSafetyWorker,
} from "./modules/safety/safetyReconciliation.service.js";
import { initializeSocketServer } from "./sockets/index.js";

async function startServer(): Promise<void> {
  const connected = await connectDatabase();
  if (connected) {
    await initializePilot();
    await reconcileExpiredRidesAndOffers().catch((err) => {
      logger.warn({ err: String(err) }, "Startup ride reconciliation sweep skipped");
    });
    await runCommuteSchedulerTick().catch((err) => {
      logger.warn({ err: String(err) }, "Startup commute scheduler reconciliation skipped");
    });
    await runDisruptionReconciliationTick().catch((err) => {
      logger.warn({ err: String(err) }, "Startup disruption reconciliation skipped");
    });
    await runAnalyticsWorkerTick().catch((err) => {
      logger.warn({ err: String(err) }, "Startup analytics reconciliation skipped");
    });
    await runSafetyWorkerTick().catch((err) => {
      logger.warn({ err: String(err) }, "Startup safety reconciliation skipped");
    });
  }

  const app = createApp();
  const httpServer = http.createServer(app);
  initializeSocketServer(httpServer);

  const sweepTimer = setInterval(() => {
    void reconcileExpiredRidesAndOffers().catch(() => undefined);
  }, 30_000);
  sweepTimer.unref();
  const stopCommuteWorker = startCommuteSchedulerWorker();
  const stopDisruptionWorker = startDisruptionWorker();
  const stopAnalyticsWorker = startAnalyticsWorker();
  const stopSafetyWorker = startSafetyWorker();

  httpServer.listen(env.PORT, env.HOST, () => {
    logger.info(
      {
        host: env.HOST,
        port: env.PORT,
        dataMode: env.METRO_DATA_MODE,
        demoMode: env.DEMO_MODE,
      },
      "MetroPulse API server listening"
    );
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down MetroPulse API server");
    clearInterval(sweepTimer);
    stopCommuteWorker();
    stopDisruptionWorker();
    stopAnalyticsWorker();
    stopSafetyWorker();
    httpServer.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void startServer();
