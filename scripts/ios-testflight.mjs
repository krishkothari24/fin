// No Apple API key, distribution certificate or personal data belongs in the repository.
// Archive locally by default. Only the explicit upload command sends an archive to Apple.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const [operation, target, ...extra] = process.argv.slice(2);
const project = "apps/web/ios/App/App.xcodeproj";
const appID = "com.krishkothari.fin";
const projectRef = "mzpnqhqgclmqddktbcvf";
const text = (path) => readFileSync(path, "utf8");
function check(ok, reason) {
  if (!ok) throw new Error(reason);
}
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
function plist(path, input) {
  return JSON.parse(
    execFileSync("plutil", ["-convert", "json", "-o", "-", "--", path], { input, encoding: "utf8" }),
  );
}
function archive(build) {
  check(/^[1-9][0-9]{0,3}$/.test(build), "Supply an unused positive build number, e.g. pnpm ios:archive 2");
  const versions = [...text(join(project, "project.pbxproj")).matchAll(/MARKETING_VERSION = ([\d.]+);/g)].map(
    (m) => m[1],
  );
  check(
    versions.length && new Set(versions).size === 1,
    "Keep the marketing version consistent between configurations.",
  );
  const dir = join(homedir(), "Library/Developer/Xcode/Archives", new Date().toISOString().slice(0, 10));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "Fin " + versions[0] + " (" + build + ").xcarchive");
  check(!existsSync(path), "This archive already exists. Verify it or choose the next build number.");
  run("pnpm", ["ios:sync"]);
  run("xcodebuild", [
    "-project",
    project,
    "-scheme",
    "App",
    "-configuration",
    "Release",
    "-destination",
    "generic/platform=iOS",
    "-allowProvisioningUpdates",
    "-onlyUsePackageVersionsFromResolvedFile",
    "-archivePath",
    path,
    "CURRENT_PROJECT_VERSION=" + build,
    "archive",
  ]);
  return path;
}
function verify(path) {
  check(path.endsWith(".xcarchive"), "Choose a Fin .xcarchive from Xcode Organizer.");
  const app = join(path, "Products/Applications/App.app");
  run("codesign", ["--verify", "--deep", "--strict", app]);
  const entitlements = plist(
    "-",
    execFileSync("codesign", ["-d", "--entitlements", ":-", app], { stdio: ["ignore", "pipe", "ignore"] }),
  );
  const team = entitlements["com.apple.developer.team-identifier"];
  const info = plist(join(app, "Info.plist"));
  const config = JSON.parse(text(join(app, "capacitor.config.json")));
  check(info.CFBundleIdentifier === appID && info.CFBundleDisplayName === "Fin", "Expected Fin Release.");
  check(
    info.CFBundleURLTypes?.some((entry) => entry.CFBundleURLSchemes?.includes(appID)),
    "Missing Google callback.",
  );
  check(
    info.FinSupabaseRef === projectRef && /^sb_publishable_[\w-]+$/.test(info.FinSupabaseKey),
    "Check Connected.xcconfig and the Fin publishable key.",
  );
  check(
    /^[A-Z0-9]{10}$/.test(team) && entitlements["application-identifier"] === team + "." + appID,
    "Unexpected signed application identifier.",
  );
  check(entitlements["com.apple.developer.applesignin"]?.includes("Default"), "Missing Sign in with Apple.");
  check(
    !info.FinMobileOrigin &&
      !info.NSLocalNetworkUsageDescription &&
      !config.server?.url &&
      config.appId === appID &&
      config.loggingBehavior === "none",
    "Expected the standalone app without a Mac or debug server.",
  );
  check(
    existsSync(join(app, "public/index.html")) &&
      plist(join(app, "PrivacyInfo.xcprivacy")).NSPrivacyTracking === false,
    "Missing embedded application or privacy manifest.",
  );
  for (const entry of readdirSync(app, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    check(
      !/\.(?:finphone|finbackup|sqlite3?|db|env|p12|xcconfig|p8|key|pem|csv|mobileconfig|map|dump|sql)$/i.test(
        entry.name,
      ),
      "Unexpected private file in archive.",
    );
    if (/\.(?:m?js|html|json|plist)$/.test(entry.name)) {
      check(
        !/sb_secret_[\w-]{10,}|-----BEGIN (?:EC |RSA )?PRIVATE KEY-----|access-(?:sandbox|production)-[a-f0-9-]{28,}/.test(
          text(join(entry.parentPath, entry.name)),
        ),
        "Unexpected private credential in app resources.",
      );
    }
  }
  console.log("Verified Fin " + info.CFBundleShortVersionString + " (" + info.CFBundleVersion + ")\n" + path);
  return team;
}
function upload(path, team) {
  const scratch = mkdtempSync(join(tmpdir(), "fin-upload-"));
  try {
    const options = join(scratch, "ExportOptions.plist");
    execFileSync("plutil", ["-convert", "xml1", "-o", options, "--", "-"], {
      input: JSON.stringify({
        method: "app-store-connect",
        destination: "upload",
        signingStyle: "automatic",
        teamID: team,
        manageAppVersionAndBuildNumber: false,
        uploadSymbols: true,
      }),
    });
    run("xcodebuild", [
      "-exportArchive",
      "-archivePath",
      path,
      "-exportOptionsPlist",
      options,
      "-exportPath",
      join(scratch, "distribution"),
      "-allowProvisioningUpdates",
    ]);
    console.log("Check processing at https://appstoreconnect.apple.com/apps/6854499797/testflight");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
try {
  check(
    ["archive", "verify", "upload"].includes(operation) && target && !extra.length,
    "Use pnpm ios:archive <build number>, pnpm ios:verify <path.xcarchive> or pnpm ios:testflight <path.xcarchive>.",
  );
  const path = operation === "archive" ? archive(target) : resolve(target);
  const team = verify(path);
  if (operation === "upload") upload(path, team);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
