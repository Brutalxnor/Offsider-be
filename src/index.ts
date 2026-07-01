import "dotenv/config";
import express from "express";
import cors from "cors";

// One router per Next.js API resource (src/app/api/*).
import leadsRouter from "./routes/leads.js";
import attendanceRouter from "./routes/attendance.js";
import cronAttendanceCleanupRouter from "./routes/cronAttendanceCleanup.js";
import cronAppointmentsRouter from "./routes/cronAppointments.js";
import tasksRouter from "./routes/tasks.js";
// import adminOpsRouter from "./routes/adminOps.js";
import payrollRouter from "./routes/payroll.js";
import workSummaryRouter from "./routes/workSummary.js";
import leavesRouter from "./routes/leaves.js";
import teamRouter from "./routes/team.js";
import roleTemplatesRouter from "./routes/roleTemplates.js";
import profileRouter from "./routes/profile.js";
import changePasswordRouter from "./routes/changePassword.js";
import authSignoutRouter from "./routes/authSignout.js";
import authRouter from "./routes/auth.js";
import projectsRouter from "./routes/projects.js";
import projectEngineersRouter from "./routes/projectEngineers.js";
import employeeProjectsRouter from "./routes/employeeProjects.js";
import employeeDocumentsRouter from "./routes/employeeDocuments.js";
import updatePhaseRouter from "./routes/updatePhase.js";
import contractsRouter from "./routes/contracts.js";
import portfolioReportRouter from "./routes/portfolioReport.js";
import adSpendRouter from "./routes/adSpend.js";
import marketingBoardRouter from "./routes/marketingBoard.js";
import openclawTasksRouter from "./routes/openclawTasks.js";
// import openclawAdminOpsRouter from "./routes/openclawAdminOps.js";
import openclawLeadsRouter from "./routes/openclawLeads.js";
import openclawAdminOpsRouter from "./routes/openclawAdminOps.js";
import aiAgencyRouter from "./routes/aiAgency.js";
import clientRouter from "./routes/client.js";
import saleRouter from "./routes/sale.js";
import revenueRouter from "./routes/revenue.js";
import clientDiscussionRouter from "./routes/clientDiscussion.js";
import endTimeRouter from "./routes/endTime.js";
import timerRouter from "./routes/timer.js";
import uploadRouter from "./routes/upload.js";
import dataRouter from "./routes/data.js";
import pushRouter from "./routes/push.js";
import adminOpsRouter from "./routes/adminOps.js";

const app = express();
const PORT = Number(process.env.PORT) || 4000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:5173";

app.use(
  cors({
    origin: "*"
  })
);


app.use(express.json({ limit: "10mb" }));

app.get("/health", (_req, res) => res.json({ ok: true }));

// Mounted at the same paths as the original Next.js API routes.
app.use("/api/leads", leadsRouter);
app.use("/api/attendance", attendanceRouter);
app.use("/api/cron/attendance-cleanup", cronAttendanceCleanupRouter);
app.use("/api/cron/appointments", cronAppointmentsRouter);
app.use("/api/tasks", tasksRouter);
app.use("/api/admin-ops", adminOpsRouter);
app.use("/api/payroll", payrollRouter);
app.use("/api/work-summary", workSummaryRouter);
app.use("/api/leaves", leavesRouter);
app.use("/api/team", teamRouter);
app.use("/api/role-templates", roleTemplatesRouter);
app.use("/api/profile", profileRouter);
app.use("/api/change-password", changePasswordRouter);
app.use("/api/auth/signout", authSignoutRouter);
app.use("/api/auth", authRouter);
app.use("/api/projects", projectsRouter);
app.use("/api/project-engineers", projectEngineersRouter);
app.use("/api/employee-projects", employeeProjectsRouter);
app.use("/api/employee-documents", employeeDocumentsRouter);
app.use("/api/update-phase", updatePhaseRouter);
app.use("/api/contracts", contractsRouter);
app.use("/api/portfolio-report", portfolioReportRouter);
app.use("/api/ad-spend", adSpendRouter);
app.use("/api/marketing-board", marketingBoardRouter);
app.use("/api/openclaw/tasks", openclawTasksRouter);
app.use("/api/openclaw/admin-ops", openclawAdminOpsRouter);
app.use("/api/openclaw/leads", openclawLeadsRouter);
app.use("/api/openclaw/admin-ops", openclawAdminOpsRouter);
app.use("/api/ai-agency", aiAgencyRouter);
app.use("/api/client", clientRouter);
app.use("/api/sale", saleRouter);
app.use("/api/Revenue", revenueRouter);
app.use("/api/ClientDiscussion", clientDiscussionRouter);
app.use("/api/endTime", endTimeRouter);
app.use("/api/timer", timerRouter);
app.use("/api/upload", uploadRouter);
app.use("/api/data", dataRouter);
app.use("/api/push", pushRouter);
app.use("/api/admin-ops", adminOpsRouter);

app.use((_req, res) => res.status(404).json({ error: "Not found" }));

app.listen(PORT, () => {
  console.log(`[backend] listening on http://localhost:${PORT}`);
});
