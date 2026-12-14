import { createSession } from "./session.js";
import { openStore } from "./indexeddb.js";
const session = createSession();
let queue = Promise.resolve();
self.onmessage = ({ data: { id, action, input } }) => {
  queue = queue.then(async () => {
    try {
      const result =
        action === "initialize" ? await session.restore(await openStore(input)) : await session.execute(action, input);
      self.postMessage({ id, result });
    } catch (e) {
      self.postMessage({ id, error: e.message || "操作失败", errors: e.errors });
    }
  });
};
