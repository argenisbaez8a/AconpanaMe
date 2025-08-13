// server/index.ts
import express2 from "express";

// server/routes.ts
import { createServer } from "http";

// shared/schema.ts
import { pgTable, text, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
var users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull(),
  age: integer("age").notNull(),
  gender: text("gender").notNull(),
  guardianEmail: text("guardian_email"),
  // Email for parent/teacher notifications
  guardianName: text("guardian_name"),
  // Name of parent/teacher
  createdAt: timestamp("created_at").notNull().defaultNow()
});
var moodEntries = pgTable("mood_entries", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  mood: integer("mood").notNull(),
  // 1-5 scale
  notes: text("notes"),
  date: timestamp("date").notNull().defaultNow()
});
var exerciseSessions = pgTable("exercise_sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  type: text("type").notNull(),
  // 'breathing' or 'meditation'
  duration: integer("duration").notNull(),
  // in seconds
  completedAt: timestamp("completed_at").notNull().defaultNow()
});
var insertUserSchema = createInsertSchema(users).pick({
  username: true,
  age: true,
  gender: true,
  guardianEmail: true,
  guardianName: true
}).extend({
  guardianEmail: z.string().email().optional().or(z.literal("")).optional(),
  guardianName: z.string().optional().or(z.literal("")).optional()
});
var insertMoodEntrySchema = createInsertSchema(moodEntries).pick({
  userId: true,
  mood: true,
  notes: true
});
var insertExerciseSessionSchema = createInsertSchema(exerciseSessions).pick({
  userId: true,
  type: true,
  duration: true
});

// server/storage.ts
import { drizzle } from "drizzle-orm/neon-http";
import { neon } from "@neondatabase/serverless";
import { eq, desc, and, gte, lte } from "drizzle-orm";
var MemStorage = class {
  users;
  moodEntries;
  exerciseSessions;
  currentUserId;
  currentMoodEntryId;
  currentExerciseSessionId;
  constructor() {
    this.users = /* @__PURE__ */ new Map();
    this.moodEntries = /* @__PURE__ */ new Map();
    this.exerciseSessions = /* @__PURE__ */ new Map();
    this.currentUserId = 1;
    this.currentMoodEntryId = 1;
    this.currentExerciseSessionId = 1;
  }
  async getUser(id) {
    return this.users.get(id);
  }
  async createUser(insertUser) {
    const id = this.currentUserId++;
    const user = {
      ...insertUser,
      id,
      createdAt: /* @__PURE__ */ new Date(),
      guardianEmail: insertUser.guardianEmail && insertUser.guardianEmail.trim() || null,
      guardianName: insertUser.guardianName && insertUser.guardianName.trim() || null
    };
    this.users.set(id, user);
    return user;
  }
  async getMoodEntries(userId) {
    return Array.from(this.moodEntries.values()).filter((entry) => entry.userId === userId).sort((a, b) => b.date.getTime() - a.date.getTime());
  }
  async getMoodEntriesByDateRange(userId, startDate, endDate) {
    return Array.from(this.moodEntries.values()).filter(
      (entry) => entry.userId === userId && entry.date >= startDate && entry.date <= endDate
    ).sort((a, b) => b.date.getTime() - a.date.getTime());
  }
  async createMoodEntry(insertEntry) {
    const id = this.currentMoodEntryId++;
    const entry = {
      ...insertEntry,
      id,
      date: /* @__PURE__ */ new Date(),
      notes: insertEntry.notes || null
    };
    this.moodEntries.set(id, entry);
    return entry;
  }
  async getExerciseSessions(userId) {
    return Array.from(this.exerciseSessions.values()).filter((session) => session.userId === userId).sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime());
  }
  async createExerciseSession(insertSession) {
    const id = this.currentExerciseSessionId++;
    const session = {
      ...insertSession,
      id,
      completedAt: /* @__PURE__ */ new Date()
    };
    this.exerciseSessions.set(id, session);
    return session;
  }
  async getRecentMoodTrend(userId, days) {
    const startDate = /* @__PURE__ */ new Date();
    startDate.setDate(startDate.getDate() - days);
    return Array.from(this.moodEntries.values()).filter(
      (entry) => entry.userId === userId && entry.date >= startDate
    ).sort((a, b) => b.date.getTime() - a.date.getTime());
  }
  async getAllUsers() {
    return Array.from(this.users.values());
  }
  async getAllMoodEntries() {
    return Array.from(this.moodEntries.values()).sort((a, b) => b.date.getTime() - a.date.getTime());
  }
  async clearAllData() {
    this.users.clear();
    this.moodEntries.clear();
    this.exerciseSessions.clear();
    this.currentUserId = 1;
    this.currentMoodEntryId = 1;
    this.currentExerciseSessionId = 1;
  }
};
var storage = new MemStorage();

// server/email.ts
import { MailService } from "@sendgrid/mail";
if (!process.env.SENDGRID_API_KEY) {
  throw new Error("SENDGRID_API_KEY environment variable must be set");
}
var mailService = new MailService();
mailService.setApiKey(process.env.SENDGRID_API_KEY);
async function sendCriticalPatternAlert(params) {
  try {
    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; border-radius: 10px; margin-bottom: 20px;">
          <h1 style="margin: 0; font-size: 24px;">\u{1F6A8} Alerta de Bienestar Mental - MindCare</h1>
          <p style="margin: 10px 0 0 0; opacity: 0.9;">Notificaci\xF3n importante sobre ${params.studentName}</p>
        </div>

        <div style="background: #fff5f5; border: 2px solid #fed7d7; border-radius: 10px; padding: 20px; margin-bottom: 20px;">
          <h2 style="color: #e53e3e; margin-top: 0;">\u26A0\uFE0F Patr\xF3n Preocupante Detectado</h2>
          <p style="color: #2d3748; line-height: 1.6;">
            Estimado/a ${params.guardianName},
          </p>
          <p style="color: #2d3748; line-height: 1.6;">
            Nos ponemos en contacto contigo porque hemos detectado un patr\xF3n preocupante en el estado emocional de ${params.studentName} a trav\xE9s de la aplicaci\xF3n MindCare.
          </p>
          <div style="background: white; border-left: 4px solid #e53e3e; padding: 15px; margin: 15px 0;">
            <strong style="color: #e53e3e;">Patr\xF3n detectado:</strong>
            <p style="margin: 5px 0; color: #2d3748;">${params.patternDetails}</p>
          </div>
        </div>

        <div style="background: #f7fafc; border-radius: 10px; padding: 20px; margin-bottom: 20px;">
          <h3 style="color: #2d3748; margin-top: 0;">\u{1F91D} Recomendaciones Inmediatas</h3>
          <ul style="color: #2d3748; line-height: 1.6;">
            <li><strong>Conversa con ${params.studentName}</strong> de manera calmada y sin juzgar sobre c\xF3mo se siente</li>
            <li><strong>Ofrece apoyo emocional</strong> y hazle saber que est\xE1 seguro/a contigo</li>
            <li><strong>Considera buscar ayuda profesional</strong> si el patr\xF3n contin\xFAa</li>
            <li><strong>Mant\xE9n la comunicaci\xF3n abierta</strong> y revisa regularmente su bienestar</li>
          </ul>
        </div>

        <div style="background: #fed7e2; border-radius: 10px; padding: 20px; margin-bottom: 20px;">
          <h3 style="color: #97266d; margin-top: 0;">\u{1F198} \xBFNecesitas Ayuda Inmediata?</h3>
          <p style="color: #2d3748; line-height: 1.6;">
            Si ${params.studentName} est\xE1 en peligro inmediato o ha expresado ideas de autolesi\xF3n:
          </p>
          <div style="background: white; padding: 15px; border-radius: 5px; text-align: center; margin-top: 10px;">
            <strong style="color: #97266d; font-size: 18px;">\u{1F4DE} L\xEDnea de Crisis: 988</strong>
            <p style="margin: 5px 0; color: #2d3748;">Disponible 24/7 para crisis de salud mental</p>
          </div>
        </div>

        <div style="background: #e6fffa; border-radius: 10px; padding: 20px; margin-bottom: 20px;">
          <h3 style="color: #234e52; margin-top: 0;">\u{1F4F1} Sobre MindCare</h3>
          <p style="color: #2d3748; line-height: 1.6;">
            MindCare es una aplicaci\xF3n de bienestar mental que ayuda a los j\xF3venes a monitorear su estado emocional 
            y acceder a herramientas de apoyo. Este sistema de alertas est\xE1 dise\xF1ado para detectar patrones 
            que requieren atenci\xF3n y mantener informados a los cuidadores.
          </p>
        </div>

        <div style="text-align: center; color: #718096; font-size: 14px; margin-top: 30px;">
          <p>Este correo fue generado autom\xE1ticamente por MindCare cuando se detect\xF3 un patr\xF3n preocupante.</p>
          <p>Por favor, no respondas a este correo. Si necesitas soporte t\xE9cnico, contacta al administrador de la aplicaci\xF3n.</p>
          <p>Fecha: ${(/* @__PURE__ */ new Date()).toLocaleDateString("es-ES", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    })}</p>
        </div>
      </div>
    `;
    const textContent = `
ALERTA DE BIENESTAR MENTAL - MindCare

\u26A0\uFE0F PATR\xD3N PREOCUPANTE DETECTADO

Estimado/a ${params.guardianName},

Nos ponemos en contacto contigo porque hemos detectado un patr\xF3n preocupante en el estado emocional de ${params.studentName} a trav\xE9s de la aplicaci\xF3n MindCare.

PATR\xD3N DETECTADO:
${params.patternDetails}

RECOMENDACIONES INMEDIATAS:
\u2022 Conversa con ${params.studentName} de manera calmada y sin juzgar sobre c\xF3mo se siente
\u2022 Ofrece apoyo emocional y hazle saber que est\xE1 seguro/a contigo
\u2022 Considera buscar ayuda profesional si el patr\xF3n contin\xFAa
\u2022 Mant\xE9n la comunicaci\xF3n abierta y revisa regularmente su bienestar

\xBFNECESITAS AYUDA INMEDIATA?
Si ${params.studentName} est\xE1 en peligro inmediato o ha expresado ideas de autolesi\xF3n:
\u{1F4DE} L\xEDnea de Crisis: 988 (Disponible 24/7)

SOBRE MindCare:
MindCare es una aplicaci\xF3n de bienestar mental que ayuda a los j\xF3venes a monitorear su estado emocional y acceder a herramientas de apoyo.

Este correo fue generado autom\xE1ticamente el ${(/* @__PURE__ */ new Date()).toLocaleDateString("es-ES")}.
Por favor, no respondas a este correo.
    `;
    await mailService.send({
      to: params.to,
      from: "noreply-mindcare@replit.app",
      // Use a generic sender address
      subject: `\u{1F6A8} Alerta MindCare: Patr\xF3n preocupante detectado - ${params.studentName}`,
      text: textContent,
      html: htmlContent
    });
    console.log(`Critical pattern alert email sent to: ${params.to}`);
    return true;
  } catch (error) {
    console.error("SendGrid email error:", error);
    return false;
  }
}

// server/routes.ts
import { z as z2 } from "zod";
async function registerRoutes(app2) {
  app2.post("/api/users", async (req, res) => {
    try {
      const userData = insertUserSchema.parse(req.body);
      const user = await storage.createUser(userData);
      res.json(user);
    } catch (error) {
      res.status(400).json({ error: "Invalid user data" });
    }
  });
  app2.get("/api/users/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const user = await storage.getUser(id);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      res.json(user);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch user" });
    }
  });
  app2.post("/api/mood-entries", async (req, res) => {
    try {
      const entryData = insertMoodEntrySchema.parse(req.body);
      const entry = await storage.createMoodEntry(entryData);
      res.json(entry);
    } catch (error) {
      res.status(400).json({ error: "Invalid mood entry data" });
    }
  });
  app2.get("/api/mood-entries/:userId", async (req, res) => {
    try {
      const userId = parseInt(req.params.userId);
      const entries = await storage.getMoodEntries(userId);
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch mood entries" });
    }
  });
  app2.get("/api/mood-entries/:userId/trend/:days", async (req, res) => {
    try {
      const userId = parseInt(req.params.userId);
      const days = parseInt(req.params.days);
      const entries = await storage.getRecentMoodTrend(userId, days);
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch mood trend" });
    }
  });
  app2.post("/api/exercise-sessions", async (req, res) => {
    try {
      const sessionData = insertExerciseSessionSchema.parse(req.body);
      const session = await storage.createExerciseSession(sessionData);
      res.json(session);
    } catch (error) {
      res.status(400).json({ error: "Invalid exercise session data" });
    }
  });
  app2.get("/api/exercise-sessions/:userId", async (req, res) => {
    try {
      const userId = parseInt(req.params.userId);
      const sessions = await storage.getExerciseSessions(userId);
      res.json(sessions);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch exercise sessions" });
    }
  });
  app2.post("/api/send-critical-alert", async (req, res) => {
    try {
      const { userId, patternType } = z2.object({
        userId: z2.number(),
        patternType: z2.string()
      }).parse(req.body);
      const user = await storage.getUser(userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      if (!user.guardianEmail) {
        return res.status(400).json({ error: "No guardian email configured" });
      }
      const recentMoods = await storage.getRecentMoodTrend(userId, 7);
      const patternDetails = `Se detectaron ${recentMoods.filter((m) => m.mood <= 2).length} registros con estado emocional bajo en los \xFAltimos 7 d\xEDas. Los registros muestran una tendencia preocupante que requiere atenci\xF3n.`;
      const emailSent = await sendCriticalPatternAlert({
        to: user.guardianEmail,
        guardianName: user.guardianName || "Tutor/Padre",
        studentName: user.username,
        patternDetails
      });
      if (emailSent) {
        res.json({ success: true, message: "Alert email sent successfully" });
      } else {
        res.status(500).json({ error: "Failed to send alert email" });
      }
    } catch (error) {
      console.error("Error sending critical alert:", error);
      res.status(400).json({ error: "Invalid request data" });
    }
  });
  app2.get("/api/users", async (req, res) => {
    try {
      const users2 = await storage.getAllUsers();
      res.json(users2);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch users" });
    }
  });
  app2.get("/api/mood-entries", async (req, res) => {
    try {
      const entries = await storage.getAllMoodEntries();
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch mood entries" });
    }
  });
  app2.post("/api/admin/reset", async (req, res) => {
    try {
      await storage.clearAllData();
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: "Failed to reset data" });
    }
  });
  const httpServer = createServer(app2);
  return httpServer;
}

// server/vite.ts
import express from "express";
import fs from "fs";
import path2 from "path";
import { createServer as createViteServer, createLogger } from "vite";

// vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";
var vite_config_default = defineConfig({
  plugins: [
    react(),
    runtimeErrorOverlay(),
    ...process.env.NODE_ENV !== "production" && process.env.REPL_ID !== void 0 ? [
      await import("@replit/vite-plugin-cartographer").then(
        (m) => m.cartographer()
      )
    ] : []
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets")
    }
  },
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"]
    }
  }
});

// server/vite.ts
import { nanoid } from "nanoid";
var viteLogger = createLogger();
function log(message, source = "express") {
  const formattedTime = (/* @__PURE__ */ new Date()).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true
  });
  console.log(`${formattedTime} [${source}] ${message}`);
}
async function setupVite(app2, server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true
  };
  const vite = await createViteServer({
    ...vite_config_default,
    configFile: false,
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
        process.exit(1);
      }
    },
    server: serverOptions,
    appType: "custom"
  });
  app2.use(vite.middlewares);
  app2.use("*", async (req, res, next) => {
    const url = req.originalUrl;
    try {
      const clientTemplate = path2.resolve(
        import.meta.dirname,
        "..",
        "client",
        "index.html"
      );
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e);
      next(e);
    }
  });
}
function serveStatic(app2) {
  const distPath = path2.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }
  app2.use(express.static(distPath));
  app2.use("*", (_req, res) => {
    res.sendFile(path2.resolve(distPath, "index.html"));
  });
}

// server/index.ts
var app = express2();
app.use(express2.json());
app.use(express2.urlencoded({ extended: false }));
app.use((req, res, next) => {
  const start = Date.now();
  const path3 = req.path;
  let capturedJsonResponse = void 0;
  const originalResJson = res.json;
  res.json = function(bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };
  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path3.startsWith("/api")) {
      let logLine = `${req.method} ${path3} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }
      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "\u2026";
      }
      log(logLine);
    }
  });
  next();
});
(async () => {
  const server = await registerRoutes(app);
  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";
    res.status(status).json({ message });
    throw err;
  });
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen({
    port,
    host: "0.0.0.0",
    reusePort: true
  }, () => {
    log(`serving on port ${port}`);
  });
})();
