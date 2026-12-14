import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { openApiSpec } from "./config/swagger.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFoundHandler } from "./middleware/notFound.js";
import { apiRateLimiter } from "./middleware/rateLimiter.js";
import {
  attachCorrelationId,
  preventNoSqlInjection,
} from "./middleware/sanitize.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { adminForecastRouter } from "./modules/admin/adminForecast.routes.js";
import { adminMetroRouter } from "./modules/admin/adminMetro.routes.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { driversRouter } from "./modules/drivers/drivers.routes.js";
import { forecastRouter } from "./modules/forecast/forecast.routes.js";
import { geoRouter } from "./modules/geo/geo.routes.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { metroRouter } from "./modules/metro/metro.routes.js";
import { operatorsRouter } from "./modules/operators/operators.routes.js";
import { poolingRouter } from "./modules/pooling/pooling.routes.js";
import { positioningRouter } from "./modules/positioning/positioning.routes.js";
import { notificationsRouter } from "./modules/rides/notifications.routes.js";
import { ridesRouter } from "./modules/rides/ride.routes.js";
import { commutesRouter } from "./modules/commutes/commute.routes.js";
import { disruptionsRouter } from "./modules/disruptions/disruption.routes.js";
import { analyticsRouter } from "./modules/analytics/analytics.routes.js";
import { safetyRouter } from "./modules/safety/safety.routes.js";
import { usersRouter } from "./modules/users/users.routes.js";
import { vehiclesRouter } from "./modules/vehicles/vehicles.routes.js";
import { verificationDocumentsRouter } from "./modules/verificationDocuments/verificationDocuments.routes.js";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(attachCorrelationId);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_URL,
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use((req,res,next)=>{
    if (/^\/api\/v1\/(?:.*\/)?(?:safety|shares)(?:\/|$)/i.test(req.path)) {
      res.setHeader("Cache-Control","private, no-store");
      res.setHeader("Referrer-Policy","no-referrer");
    }
    next();
  });
  app.use(express.json({ limit: "100kb" }));
  app.use(preventNoSqlInjection);
  app.use(apiRateLimiter);
  app.use(
    pinoHttp({
      logger,
      autoLogging: env.NODE_ENV !== "test",
      serializers: {
        req(req) {
          const url = typeof req.url === "string"
            ? req.url.replace(/([?&](?:lat|lng|minLat|maxLat|minLng|maxLng)=)[^&]+/gi, "$1[REDACTED]")
            : req.url;
          return {
            id: req.id,
            method: req.method,
            url,
          };
        },
      },
    })
  );

  app.use("/api/v1/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));
  app.use("/api/v1/health", healthRouter);
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/users", usersRouter);
  app.use("/api/v1/drivers", driversRouter);
  app.use("/api/v1/vehicles", vehiclesRouter);
  app.use("/api/v1/operators", operatorsRouter);
  app.use("/api/v1/verification-documents", verificationDocumentsRouter);
  app.use("/api/v1/metro", metroRouter);
  app.use("/api/v1/geo", geoRouter);
  app.use("/api/v1/forecast", forecastRouter);
  app.use("/api/v1/positioning", positioningRouter);
  app.use("/api/v1/pooling", poolingRouter);
  app.use("/api/v1/rides", ridesRouter);
  app.use("/api/v1/commutes", commutesRouter);
  app.use("/api/v1/disruptions", disruptionsRouter);
  app.use("/api/v1/analytics", analyticsRouter);
  app.use("/api/v1/safety", safetyRouter);
  app.use("/api/v1/notifications", notificationsRouter);
  app.use("/api/v1/admin/metro", adminMetroRouter);
  app.use("/api/v1/admin/forecast", adminForecastRouter);
  app.use("/api/v1/admin", adminRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
