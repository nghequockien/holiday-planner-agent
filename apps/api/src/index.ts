import "dotenv/config";
import cors from "cors";
import express from "express";
import { planHolidayTrip } from "./langgraph/holidayTripGraph.js";

const app = express();

const configuredOrigins = (process.env.CORS_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

const defaultAllowedOrigins = [
  "http://localhost:5174",
  "http://localhost:5173",
  "http://localhost:3000",
];

const allowedOrigins = new Set([
  ...defaultAllowedOrigins,
  ...configuredOrigins,
]);

function isAllowedOrigin(origin: string) {
  if (allowedOrigins.has(origin)) {
    return true;
  }

  // Support local development servers that may pick a different port.
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }

  return false;
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
  }),
);
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "holiday-trip-langgraph-external-agent-demo",
  });
});

app.get("/api/plan-trip", (_req, res) => {
  res.status(405).json({
    error: "Method not allowed",
    message:
      "Use POST /api/plan-trip with JSON body: { location, startDate, days }",
  });
});

app.post("/api/plan-trip", async (req, res) => {
  try {
    const { location, startDate, days } = req.body;
    if (!location || !startDate || !days) {
      return res
        .status(400)
        .json({ error: "location, startDate and days are required" });
    }
    const result = await planHolidayTrip({
      location,
      startDate,
      days: Number(days),
    });
    res.json(result);
  } catch (error: any) {
    console.error(error);
    res.status(500).json({ error: error?.message ?? "Internal server error" });
  }
});

const port = Number(process.env.TRIP_API_PORT ?? 3101);
app.listen(port, () =>
  console.log(
    `LangGraph Holiday Trip API is running on http://localhost:${port}`,
  ),
);
