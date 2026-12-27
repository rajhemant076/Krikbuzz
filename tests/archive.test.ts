import { it, expect } from "vitest";
import { isolatedDatabase } from "./database.js";
import { advance } from "../server/simulator.js";
import { archive, unpack } from "../server/archive.js";
import { repository } from "../server/db.js";
import { createApp } from "../server/app.js";
import request from "supertest";

it.skipIf(!process.env.TEST_DATABASE_URL)(
  "rolls back damaged archives, then replays old and recent balls identically",
  () =>
    isolatedDatabase(async (db) => {
      await db.query("UPDATE matches SET overs_limit=1");
      for (let i = 0; i < 13; i++) {
        await db.query("UPDATE matches SET next_due=now()");
        await advance(db, () => 0.5);
      }
      await db.query(
        "UPDATE commentary SET line='Validated line' WHERE seq=11",
      );
      const store = repository(db);
      const before = await store.history("demo", 0);
      expect(await archive(db)).toBe(0);
      await db.query(`CREATE FUNCTION damage() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.payload='broken'::bytea; RETURN NEW; END $$;
      CREATE TRIGGER damage BEFORE INSERT ON ball_archives FOR EACH ROW EXECUTE FUNCTION damage()`);
      await expect(archive(db, 1)).rejects.toThrow();
      expect(await store.history("demo", 0)).toEqual(before);
      expect((await db.query("SELECT * FROM ball_archives")).rowCount).toBe(0);
      await db.query("DROP TRIGGER damage ON ball_archives");
      expect(await archive(db, 1)).toBe(12);
      expect((await db.query("SELECT * FROM balls")).rowCount).toBe(1);
      expect(
        (
          await unpack(
            (await db.query("SELECT payload FROM ball_archives")).rows[0]
              .payload,
          )
        )[11],
      ).toMatchObject({ summary: { seq: 12 } });
      expect(await store.history("demo", 0)).toEqual(before);
      expect(await store.history("demo", 10, 2)).toEqual(before.slice(10, 12));
      expect(await store.history("demo", 10, 128)).toEqual(before.slice(10));
      expect(await archive(db, 1)).toBe(0);
      await db.query(`INSERT INTO balls SELECT 'demo',n,runs,legal,wicket,jsonb_set(event,'{seq}',to_jsonb(n))
      FROM balls CROSS JOIN generate_series(14,530) n WHERE seq=13`);
      await db.query("UPDATE matches SET last_seq=530");
      const { app } = createApp(store);
      const response = await request(app)
        .get("/api/matches/demo/balls?since=5")
        .expect(200);
      expect(response.body.balls).toEqual(await store.history("demo", 5));
      expect(response.body.balls).toHaveLength(525);
    }),
);
