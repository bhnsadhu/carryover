import { connect } from "../src/server/db.ts";
import { migrate } from "../src/server/migrate.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("No DATABASE_URL set, so there is nothing to migrate.");
} else {
  const db = await connect(url);
  try {
    const applied = await migrate(db);
    console.log(applied.length ? `Applied ${applied.join(", ")}` : "Database is up to date.");
  } finally {
    await db.close();
  }
}
