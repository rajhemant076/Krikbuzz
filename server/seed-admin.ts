import { bodies } from "../shared/contract.js";
import { register } from "./auth.js";
import { database, migrate } from "./db.js";
const input = bodies.signup.safeParse({
  email: process.env.ADMIN_EMAIL,
  name: process.env.ADMIN_NAME ?? "Match admin",
  password: process.env.ADMIN_PASSWORD,
});
if (!input.success)
  throw Error(
    "Provide ADMIN_EMAIL and ADMIN_PASSWORD (8–128 characters) through a private environment",
  );
const db = database();
try {
  await migrate(db);
  const user = await register(db, input.data, "admin");
  if (!user)
    throw Error(
      "Email already registered. Existing accounts cannot be promoted by this command.",
    );
  console.log("Created admin", user.id);
} finally {
  await db.end();
}
