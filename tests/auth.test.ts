import { it, expect } from "vitest";
import request from "supertest";
import express from "express";
import { authentication, register } from "../server/auth.js";
import { isolatedDatabase } from "./database.js";
import fixtures from "./fixtures.json";
import { SignJWT } from "jose";

it.skipIf(!process.env.TEST_DATABASE_URL)(
  "hashes credentials, verifies tokens and enforces current database roles",
  () =>
    isolatedDatabase(async (db) => {
      const key = crypto.randomUUID();
      const auth = authentication(db, key);
      const app = express();
      app.use("/api/auth", auth.router);
      app.get("/private", auth.requireRole("admin"), (_req, res) => {
        res.sendStatus(204);
      });
      const api = request(app);
      const signup = fixtures.signup;
      await api
        .post("/api/auth/signup")
        .send({ ...signup, role: "admin" })
        .expect(400);
      await api
        .post("/api/auth/signup")
        .send({ ...signup, password: "short" })
        .expect(400);
      const results = await Promise.all(
        [signup, { ...signup, email: signup.email.toUpperCase() }].map((body) =>
          api.post("/api/auth/signup").send(body),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const { user, token } = results.find((r) => r.status === 200)!.body;
      expect(user).toEqual({
        id: expect.any(String),
        role: "fan",
        email: signup.email,
        name: signup.name,
      });
      expect(
        (await db.query("SELECT password_hash FROM users")).rows[0]
          .password_hash,
      ).toMatch(/^\$argon2id\$/);
      await api
        .post("/api/auth/login")
        .send({ ...fixtures.login, password: "wrong" })
        .expect(401);
      await api
        .post("/api/auth/login")
        .send({ ...fixtures.login, email: "missing@example.com" })
        .expect(401);
      expect(
        (await api.post("/api/auth/login").send(fixtures.login).expect(200))
          .body.user,
      ).toEqual(user);
      const restricted = (jwt: string) =>
        api.get("/private").set("Authorization", "Bearer " + jwt);
      await api.get("/private").expect(401);
      await restricted(token).expect(403);
      await restricted(token + "x").expect(401);
      const expired = await new SignJWT({})
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer("krikbuzz")
        .setAudience("krikbuzz-api")
        .setSubject(user.id)
        .setExpirationTime(1)
        .sign(new TextEncoder().encode(key));
      await restricted(expired).expect(401);
      const email = "admin@example.test";
      await register(db, { ...signup, email }, "admin");
      const admin = (
        await api
          .post("/api/auth/login")
          .send({ ...fixtures.login, email })
          .expect(200)
      ).body;
      await restricted(admin.token).expect(204);
      await db.query("UPDATE users SET role='fan' WHERE id=$1", [
        admin.user.id,
      ]);
      await restricted(admin.token).expect(403);
    }),
);
