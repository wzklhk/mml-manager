import { createSession } from "@mml/core/session";
import { openStore } from "./indexeddb.ts";
const session = createSession(__VERSION__);
let queue = Promise.resolve();
self.onmessage = ({ data: { id, action, input } }) => {
  queue = queue.then(async () => {
    try {
      const result =
        action === "initialize" ? await session.restore(await openStore(input)) : await session.execute(action, input);
      self.postMessage({ id, result });
    } catch (e) {
      self.postMessage({
        id,
        error: (e instanceof Error ? e.message : String(e)) || "操作失败",
        errors: e instanceof Error && "errors" in e ? e.errors : undefined,
      });
    }
  });
};
