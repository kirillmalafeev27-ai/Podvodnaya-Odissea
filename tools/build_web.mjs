import { cp, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const output = resolve(root, "dist");
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

await cp(resolve(root, "index.html"), resolve(output, "index.html"));
for (const directory of ["src", "vendor", "levels"]) {
  await cp(resolve(root, directory), resolve(output, directory), { recursive: true });
}
// Server implementation remains outside the public root. The runtime imports
// it from the repository, while Render serves only the browser bundle in dist.
await rm(resolve(output, "src", "server"), { recursive: true, force: true });
await mkdir(resolve(output, "assets"), { recursive: true });
await cp(resolve(root, "assets", "runtime"), resolve(output, "assets", "runtime"), { recursive: true });
await cp(resolve(root, "assets", "THIRD_PARTY_ASSETS.md"), resolve(output, "assets", "THIRD_PARTY_ASSETS.md"));

console.log(`Web build created: ${output}`);
