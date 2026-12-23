import { beforeAll } from "vitest";
import { assertIsolatedLocalPostgresForDbTests } from "../server/db/testDbGuard";

export { assertIsolatedLocalPostgresForDbTests };

beforeAll(() => {
  assertIsolatedLocalPostgresForDbTests();
});
