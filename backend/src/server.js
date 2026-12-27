import "dotenv/config";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import websocket from "@fastify/websocket";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import fs from "fs";

import { runMigrations } from "./db/migrate.js";
import { testConnection } from "./db/connection.js";
import { setFastify, broadcastStatus } from "./services/statusService.js";
import { startCronJobs } from "./services/cronService.js";
import { startBot, stopBot } from "./services/botService.js";
import {
  startDeliveryBot,
  stopDeliveryBot,
} from "./services/deliveryBotService.js";
import {
  sendStartupNotification,
  sendShutdownNotification,
} from "./services/notificationService.js";
import { runBackupSafe } from "./services/backupService.js";

// Route imports
import authRoutes from "./routes/auth.js";
import productRoutes from "./routes/products.js";
import transactionRoutes from "./routes/transactions.js";
import refundRoutes from "./routes/refunds.js";
import reportRoutes from "./routes/reports.js";
import customerRoutes from "./routes/customers.js";
import categoryRoutes from "./routes/categories.js";
import settingsRoutes from "./routes/settings.js";
import incomingRoutes from "./routes/incoming.js";
import inventoryRoutes from "./routes/inventory.js";
import barcodeRoutes from "./routes/barcode.js";
import auditRoutes from "./routes/audit.js";
import syncRoutes from "./routes/sync.js";
import notificationRoutes from "./routes/notifications.js";
import statusRoutes from "./routes/status.js";
import warehouseRoutes from "./routes/warehouses.js";
import aiRoutes from "./routes/ai.js";
import deliveryRoutes from "./routes/delivery.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || "3000");
const JWT_SECRET =
  process.env.JWT_SECRET || "pos-secret-key-change-in-production";

const isDev = process.env.NODE_ENV !== "production";

const fastify = Fastify({
  logger: isDev
    ? {
        level: "info",
        transport: {
          target: "pino-pretty",
          options: {
            colorize: true,
            translateTime: "HH:MM:ss",
            ignore: "pid,hostname",
            messageFormat: "{msg}",
          },
        },
      }
    : { level: "warn" },
  trustProxy: true,
});

// CORS
await fastify.register(cors, {
  origin: true,
  credentials: true,
  // The plugin only allows GET/HEAD/POST by default; the desktop UI is on
  // another port and also edits and deletes.
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
});

// The desktop and phone apps send `Content-Type: application/json` on DELETE
// without a body, which Fastify 5 rejects. Everything else is parsed as usual.
const parseJson = fastify.getDefaultJsonParser("error", "error");
fastify.removeContentTypeParser("application/json");
fastify.addContentTypeParser(
  "application/json",
  { parseAs: "string" },
  (req, body, done) => {
    if (body === "" && req.method === "DELETE") return done(null, undefined);
    return parseJson(req, body, done);
  },
);

// JWT
await fastify.register(jwt, { secret: JWT_SECRET });

// Decorator for authentication
fastify.decorate("authenticate", async function (req, reply) {
  try {
    await req.jwtVerify();
  } catch (err) {
    reply.code(401).send({ error: "Unauthorized" });
  }
});

// WebSocket support
await fastify.register(websocket);

// Multipart for file uploads
await fastify.register(multipart, {
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
});

// Register all routes
await fastify.register(authRoutes);
await fastify.register(productRoutes);
await fastify.register(transactionRoutes);
await fastify.register(refundRoutes);
await fastify.register(reportRoutes);
await fastify.register(customerRoutes);
await fastify.register(categoryRoutes);
await fastify.register(settingsRoutes);
await fastify.register(incomingRoutes);
await fastify.register(inventoryRoutes);
await fastify.register(barcodeRoutes);
await fastify.register(auditRoutes);
await fastify.register(syncRoutes);
await fastify.register(notificationRoutes);
await fastify.register(statusRoutes);
await fastify.register(warehouseRoutes);
await fastify.register(aiRoutes);
await fastify.register(deliveryRoutes);

// Customer mini app (delivery-miniapp, `pnpm build`)
const miniAppDir = join(__dirname, "../../delivery-miniapp/dist");
if (fs.existsSync(miniAppDir)) {
  fastify.get("/delivery", (req, reply) => reply.redirect("/delivery/"));
  await fastify.register(fastifyStatic, {
    root: miniAppDir,
    prefix: "/delivery/",
    // index.html names the hashed assets, so a stale copy breaks after updates
    setHeaders: (reply, path) => {
      if (path.endsWith(".html")) reply.header("Cache-Control", "no-cache");
    },
  });
} else {
  console.warn("[server] delivery-miniapp/dist not found; /delivery/ is off");
}

// Health check
fastify.get("/health", async () => ({
  status: "ok",
  uptime: process.uptime(),
  timestamp: new Date().toISOString(),
}));

// Startup
fastify.addHook("onReady", async () => {
  // Heartbeat broadcast every 5 seconds
  setInterval(() => {
    broadcastStatus().catch(() => {});
  }, 5000);

  // Start Telegram bot (async, non-blocking)
  startBot().catch((err) => fastify.log.error("Bot error:", err));
  startDeliveryBot();

  // Notify startup
  sendStartupNotification().catch(() => {});

  // Start cron jobs
  await startCronJobs();

  // Run backup 5 minutes after startup
  setTimeout(
    () => {
      console.log("[backup] Running startup backup (5min delay)...");
      runBackupSafe().catch(() => {});
    },
    5 * 60 * 1000,
  );
});

fastify.addHook("onClose", async () => {
  await sendShutdownNotification().catch(() => {});
  stopBot();
  stopDeliveryBot();
});

// Main startup
async function start() {
  try {
    // Test DB connection
    const dbOk = await testConnection();
    if (!dbOk) {
      console.error(
        "[server] Cannot connect to database. Check DATABASE_URL in .env",
      );
      process.exit(1);
    }

    // Run migrations
    await runMigrations();

    setFastify(fastify);

    await fastify.listen({ port: PORT, host: "0.0.0.0" });
    console.log(`[server] POS Backend running at http://0.0.0.0:${PORT}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

start();
