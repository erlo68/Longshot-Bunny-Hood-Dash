import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import "./dust.mjs";

// Longshot reads the manifest and chooses the versioned filename.
const mod = fileURLToPath(new URL("../mod/", import.meta.url));
const [builder = "Longshot.exe", output] = process.argv.slice(2);
const args = ["--output", "json", "mod", "pack", mod];
if (output) args.push("--out", output);
const run = spawnSync(builder, args, { encoding: "utf8", windowsHide: true });
if (run.error) throw run.error;
if (run.status !== 0) throw new Error(run.stderr || run.stdout || "Longshot pack failed");

const { result } = JSON.parse(run.stdout);
for (const path of [
  "LICENSE", "README.md", "DESCRIPTION.md",
  "src/actionGuard.ts", "src/ground.ts", "src/surface.ts",
  "src/main.ts", "src/gaits.ts", "src/motion.ts", "src/trail.ts",
  "dust/puff0.png", "dust/puff1.png", "dust/puff2.png",
  "media/icon.png", "media/dash.jpg", "media/night.jpg",
]) {
  if (!result.files.includes(path)) throw new Error(`Missing ${path} in ${result.file}`);
}
console.log(`Packed ${result.files.length} files into ${result.file}`);
console.log(`Content SHA-256 ${result.sha256}`);
