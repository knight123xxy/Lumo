import express from "express";
import { randomBytes } from "node:crypto";
import { translateMessage } from "@lumo/server/i18n";

const address = process.env.VITE_LUMO_ACCOUNT_SERVICE_URL?.trim();
const service = address && URL.canParse(address) ? new URL(address) : undefined;
const accountServiceOrigin = service?.protocol === "https:" && !service.username && !service.password
  && service.pathname === "/" && !service.search && !service.hash ? service.origin : undefined;

const methods = new Map([["session", "GET"], ["balance", "GET"], ["login", "POST"], ["register", "POST"], ["sendRegistrationCode", "POST"], ["sendPasswordResetCode", "POST"], ["resetPassword", "POST"], ["logout", "POST"], ["redeemCard", "POST"]]);
const cookieName = "lumoDesktopAccount";
const sessions = new Map<string, { token: string; expiresAt: number }>();
const sessionLifetime = 8 * 60 * 60 * 1000;

export const accountServiceRouter = express.Router();
accountServiceRouter.use((req, res, next) => {
  const source = req.get("origin") ?? req.get("referer");
  const localOrigin = `http://${req.get("host")}`;
  if (req.get("x-lumo-workspace") !== "1" || !source || !URL.canParse(source) || new URL(source).origin !== localOrigin) {
    return void res.sendStatus(403);
  }
  next();
});
accountServiceRouter.use(express.json({ limit: "4kb" }));
accountServiceRouter.all("/:action", async (req, res) => {
  const action = req.params.action;
  if (!accountServiceOrigin || methods.get(action) !== req.method) return void res.sendStatus(404);

  const token = (req.get("cookie") ?? "").split(";").map(value => value.trim()).find(value => value.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  const headers: Record<string, string> = {
    "x-lumo-workspace": "1", Origin: accountServiceOrigin, Referer: `${accountServiceOrigin}/`,
    "Accept-Language": req.get("accept-language") ?? "zh-CN",
  };
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(id);
  }
  const session = token ? sessions.get(token) : undefined;
  if (session) headers.Cookie = `lumoWebSession=${session.token}`;
  if (req.method === "POST") headers["Content-Type"] = "application/json";
  const cookieOptions = { httpOnly: true, sameSite: "strict", path: "/api/desktop/account" } as const;
  try {
    const upstream = await fetch(`${accountServiceOrigin}/api/multiTenant/user/${action}`, {
      method: req.method, headers, redirect: "error",
      signal: AbortSignal.timeout((action === "sendRegistrationCode" || action === "sendPasswordResetCode") ? 24000 : 12000),
      body: req.method === "POST" ? JSON.stringify(req.body ?? {}) : undefined,
    });
    const result = await upstream.json();
    const retryAfter = upstream.headers.get("retry-after");
    if (upstream.status === 429 && retryAfter && /^\d{1,6}$/.test(retryAfter)) res.setHeader("Retry-After", retryAfter);
    if (upstream.ok && result?.code === 200 && (action === "login" || action === "register")) {
      const upstreamToken = upstream.headers.getSetCookie().map(value => /^lumoWebSession=([a-f0-9]{64});/.exec(value)?.[1]).find(Boolean);
      if (!upstreamToken) return void res.status(502).json({ code: 502, message: translateMessage("登录失败") });
      if (token) sessions.delete(token);
      const id = randomBytes(32).toString("hex");
      sessions.set(id, { token: upstreamToken, expiresAt: now + sessionLifetime });
      res.cookie(cookieName, id, { ...cookieOptions, maxAge: sessionLifetime });
    }
    if (action === "logout" && upstream.ok || upstream.status === 401 && action !== "login") {
      if (token) sessions.delete(token);
      res.clearCookie(cookieName, cookieOptions);
    }
    res.status(upstream.status).json(result);
  } catch {
    res.status(503).json({ code: 503, message: translateMessage("连接失败") });
  }
});
