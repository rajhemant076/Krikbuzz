import express, { type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { sharedLimit } from "./limits.js";
import { hash, verify, argon2id } from "argon2";
import { jwtVerify, SignJWT } from "jose";
import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { bodies } from "../shared/contract.js";

const options = {
  type: argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;
const issuer = "krikbuzz",
  audience = "krikbuzz-api";
type User = { id: string; email: string; name: string; role: "fan" | "admin" };
export async function register(
  db: Pool,
  input: typeof bodies.signup._output,
  role: User["role"] = "fan",
) {
  const digest = await hash(input.password, options);
  const { rows } = await db.query<User>(
    "INSERT INTO users(email,name,password_hash,role) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING id,email,name,role",
    [input.email, input.name, digest, role],
  );
  return rows[0];
}

export function authentication(db: Pool, secret = process.env.JWT_SECRET) {
  if (!secret || Buffer.byteLength(secret) < 32)
    throw Error("Set JWT_SECRET to at least 32 random bytes");
  const key = new TextEncoder().encode(secret);
  const dummy = hash(randomBytes(32), options);
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 30,
      store: sharedLimit(db, "auth"),
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: "Too many attempts. Try again in a minute." },
    }),
  );
  router.use(express.json({ limit: "8kb" }));
  async function session(user: User) {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);
    return { token, user };
  }
  router.post("/signup", async (req, res) => {
    const parsed = bodies.signup.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Provide a valid name, email and password (8–128 characters).",
      });
      return;
    }
    const user = await register(db, parsed.data);
    if (!user) {
      res.status(409).json({ error: "Email already registered" });
      return;
    }
    res.json(await session(user));
  });
  router.post("/login", async (req, res) => {
    const parsed = bodies.login.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid credentials format" });
      return;
    }
    const {
      rows: [row],
    } = await db.query<User & { password_hash: string }>(
      "SELECT id,email,name,role,password_hash FROM users WHERE email=$1",
      [parsed.data.email],
    );
    const valid = await verify(
      row?.password_hash ?? (await dummy),
      parsed.data.password,
    );
    if (!row || !valid) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }
    const { id, name, email, role } = row;
    res.json(await session({ id, name, email, role }));
  });
  function requireRole(role?: User["role"]): RequestHandler {
    return async (req, res, next) => {
      const token = /^Bearer (\S+)$/i.exec(req.get("authorization") ?? "")?.[1];
      const claims = token
        ? await jwtVerify(token, key, {
            algorithms: ["HS256"],
            issuer,
            audience,
            requiredClaims: ["sub", "exp"],
          }).catch(() => null)
        : null;
      const user = claims?.payload.sub
        ? (
            await db.query<User>(
              "SELECT id,email,name,role FROM users WHERE id=$1",
              [claims.payload.sub],
            )
          ).rows[0]
        : null;
      if (!user) {
        res.status(401).json({ error: "Authentication required" });
        return;
      }
      if (role && user.role !== role) {
        res.status(403).json({ error: "Insufficient permissions" });
        return;
      }
      res.locals.user = user;
      next();
    };
  }
  return { router, requireRole };
}
