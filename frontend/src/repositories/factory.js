import { adapter, workspace } from "#mml-adapter";
import { operations } from "./interfaces.js";

export function createRepository(source) {
  return Object.freeze(
    Object.fromEntries(
      operations.map((key) => {
        if (typeof source[key] !== "function") throw Error("Missing repository method " + key);
        return [key, async (input) => source[key](input)];
      }),
    ),
  );
}
export const repository = createRepository(adapter);
export { workspace };
