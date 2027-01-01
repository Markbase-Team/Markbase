// The agents as apps of their own (agents/agent.c), for macOS to name in what it
// asks: "Claude in Markbase" would like to access files in your Desktop folder.
// electron-builder packs build/agents into Contents/Resources/agents and signs
// what is in it with the app.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(APP, "build/agents");
const pkg = JSON.parse(readFileSync(join(APP, "package.json"), "utf8"));
/** As in CHAT_AGENTS (@markbase/agent/core/agents). */
const AGENTS = { claude: "Claude", codex: "Codex", grok: "Grok" };

/** What macOS shows under its question. */
const WHY = {
  NSDesktopFolderUsageDescription: "your Desktop folder",
  NSDocumentsFolderUsageDescription: "your Documents folder",
  NSDownloadsFolderUsageDescription: "your Downloads folder",
  NSRemovableVolumesUsageDescription: "an external drive",
  NSNetworkVolumesUsageDescription: "a network drive",
  NSAppDataUsageDescription: "another app’s data",
  NSAppleEventsUsageDescription: "another app",
};

const plist = (agent, name) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${Object.entries({
  CFBundleIdentifier: `${pkg.build.appId}.agent.${agent}`,
  CFBundleName: `${name} in Markbase`,
  CFBundleDisplayName: `${name} in Markbase`,
  CFBundleExecutable: "agent",
  CFBundlePackageType: "APPL",
  CFBundleShortVersionString: pkg.version,
  CFBundleVersion: pkg.version,
  LSMinimumSystemVersion: "11.0",
  ...Object.fromEntries(Object.entries(WHY).map(([key, what]) => [key, `${name} wants to use ${what} for a conversation you have with it in Markbase.`])),
})
  .map(([key, value]) => `  <key>${key}</key>\n  <string>${value}</string>`)
  .join("\n")}
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
`;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
if (process.platform !== "darwin") {
  console.log("make-agents: skipped (only macOS has them)");
} else {
  for (const [agent, name] of Object.entries(AGENTS)) {
    const contents = join(OUT, `${name} in Markbase.app/Contents`);
    mkdirSync(join(contents, "MacOS"), { recursive: true });
    writeFileSync(join(contents, "Info.plist"), plist(agent, name));
    // A failure here fails the build: without it macOS would ask in Markbase's name.
    execFileSync("clang", ["-O2", "-Wall", "-Werror", "-arch", "arm64", "-mmacosx-version-min=11.0", "-o", join(contents, "MacOS/agent"), join(APP, "agents/agent.c")], { stdio: "inherit" });
    execFileSync("codesign", ["--force", "--sign", "-", join(contents, "..")], { stdio: "inherit" });
  }
  console.log("make-agents: wrote", OUT);
}
