/**
 * What an agent may reach on the person's Mac beside their vaults, each of them
 * turned on and off by the person for one agent at a time. Safe to import from
 * a page: what holds an agent to it is in ../runtime/fence.ts.
 */
export const PERMISSIONS = ["desktop", "documents", "downloads", "media", "home", "drives", "appData", "secrets", "edit", "control"] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Everything is off until the person turns it on. */
export type Permissions = ReadonlySet<Permission>;

export function isPermission(v: unknown): v is Permission {
  return PERMISSIONS.some((p) => p === v);
}

/** The settings as they were kept, which a person may have edited by hand. */
export const readPermissions = (kept: unknown): Permissions => new Set(Array.isArray(kept) ? kept.filter(isPermission) : []);

/** `name` is the switch; `reach` ends "Claude tried to …" and "Claude may …". */
export const PERMISSION_WORDS: Record<Permission, { name: string; about: string; reach: string }> = {
  desktop: { name: "Desktop", about: "Files on your desktop.", reach: "open your Desktop folder" },
  documents: { name: "Documents", about: "Your Documents folder.", reach: "open your Documents folder" },
  downloads: { name: "Downloads", about: "Your Downloads folder.", reach: "open your Downloads folder" },
  media: { name: "Photos, music and movies", about: "Your Pictures, Music and Movies folders.", reach: "open your photos, music or movies" },
  home: { name: "Other folders in your home folder", about: "Code and anything else you keep there.", reach: "open other folders in your home folder" },
  drives: { name: "External and network drives", about: "USB drives, disk images and shared folders.", reach: "open an external or network drive" },
  appData: { name: "Other apps’ data", about: "Mail, messages, browser data and iCloud Drive.", reach: "open other apps’ data" },
  secrets: { name: "Passwords and keys in files", about: "SSH keys and sign-ins for tools such as AWS, GitHub and npm.", reach: "use your saved keys" },
  edit: { name: "Change files outside your vaults", about: "Only in the places that are on above.", reach: "change files outside your vaults" },
  control: { name: "Open and control other apps", about: "An app it controls can reach places that are off here.", reach: "open or control another app" },
};

/** Folders of the home folder, by the permission they need. What is in none of them needs `home`. */
export const HOME_FOLDERS: Partial<Record<Permission, readonly string[]>> = {
  desktop: ["Desktop"],
  documents: ["Documents"],
  downloads: ["Downloads"],
  media: ["Pictures", "Music", "Movies"],
  appData: ["Library"],
  secrets: [
    ".ssh", ".aws", ".gnupg", ".kube", ".azure", ".docker/config.json", ".netrc", ".git-credentials", ".vault-token", ".terraform.d/credentials.tfrc.json", ".pgpass", ".my.cnf",
    ".config/gh", ".config/gcloud", ".config/op", ".config/git/credentials", ".config/glab-cli", ".config/hub", ".config/doctl", ".config/stripe", ".config/rclone", ".config/containers/auth.json",
    // What package managers sign in with, kept among their settings.
    ".npmrc", ".yarnrc.yml", ".pypirc", ".pip", ".config/pip", ".cargo/credentials", ".cargo/credentials.toml", ".gem/credentials", ".local/share/uv/credentials", ".cache/huggingface/token", ".cache/huggingface/stored_tokens",
  ],
};

/** Where drives are: /Volumes, and where the system mounts what a network shares. */
export const DRIVES = ["/Volumes", "/Network", "/net", "/System/Volumes/Data/home"] as const;

const REFUSED = /operation not permitted|\bEPERM\b/i;
// Inside the fence `open` fails with -54, and AppleScript finds no running app to speak to.
const NO_CONTROL = /not authori[sz]ed to send apple events|\(-1743\)|\(-10004\)|_?LSOpenURLs\w+\(\) failed.*-54\b|got an error: Application isn.t running\. \(-600\)|\/bin\/launchctl: Operation not permitted/i;

/** Is `path` named in the line, by itself or as the start of a longer one? */
function names(line: string, path: string): boolean {
  for (let at = line.indexOf(path); at !== -1; at = line.indexOf(path, at + 1)) {
    if (!/[\w.-]/.test(line[at + path.length] ?? "")) return true;
  }
  return false;
}

/**
 * Which permissions a step was refused for, read from what it printed: macOS
 * says no to the program, and the program names the file. A step that hides its
 * errors is not noticed here.
 */
export function refusedIn(output: string, on: Permissions, home: string): Permission[] {
  const found = new Set<Permission>();
  for (const line of output.split("\n")) {
    if (!on.has("control") && NO_CONTROL.test(line)) found.add("control");
    if (!REFUSED.test(line)) continue;
    const place =
      DRIVES.some((d) => names(line, d))
        ? "drives"
        : (PERMISSIONS.find((p) => HOME_FOLDERS[p]?.some((f) => names(line, `${home}/${f}`) || names(line, `~/${f}`))) ??
          (line.includes(`${home}/`) || line.includes("~/") ? "home" : null));
    if (!place) continue;
    // It may look there, so what it was refused is changing it.
    if (!on.has(place)) found.add(place);
    else if (!on.has("edit")) found.add("edit");
  }
  return PERMISSIONS.filter((p) => found.has(p));
}

/** What an agent is told of its reach, so that it neither searches the whole disk nor looks for a way round. */
export function reachNote(on: Permissions): string {
  const off = PERMISSIONS.filter((p) => !on.has(p));
  if (off.length === 0) return "";
  const list = off.map((p) => PERMISSION_WORDS[p].name).join("; ");
  return `The person has these turned off for you on this Mac: ${list}. macOS refuses them with "Operation not permitted". Do not search the whole disk or the home folder, and do not look for a way around a refusal. If you need one of them, open the exact file by its full path once, without hiding errors: the person is then asked in this chat whether to allow it. Say what you need it for, and stop there.`;
}
