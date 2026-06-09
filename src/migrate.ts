import { migrate, openDb, DB_PATH } from "./db.js";

const client = openDb();
try {
  await migrate(client);
  console.log(`migrations up to date -> ${DB_PATH}`);
} finally {
  client.close();
}
