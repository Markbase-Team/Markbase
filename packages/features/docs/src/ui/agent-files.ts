import type { AttachmentAdapter, PendingAttachment } from "@assistant-ui/react";
import { filesNote, PICTURE_TYPES, plainName, type FileKind, type Look, type PictureType } from "@markbase/agent/core/files";
import { HOSTED_AGENT_NAME, HOSTED_FILE_BYTES, isVideoTarget, type HostedFile } from "@markbase/shared/docs";
import type { AgentFile } from "./ports";

// Making a file ready for an agent, on the page it was dropped on. A model is
// shown pictures and nothing that moves, so an image is made small enough for
// any of them, and a video becomes stills. A PDF's text is read out here too:
// Codex and Grok have no way of their own to open one on a Mac.

/** The longest side of an image that is shown, and of a video's still, in pixels. */
const IMAGE_SIDE = 2000;
const STILL_SIDE = 1024;
const PREVIEW_SIDE = 160;
/** A picture up to this size goes as it is. */
const AS_IT_IS_BYTES = 1024 * 1024;
const QUALITY = 0.85;
const MOST_STILLS = 12;
/** A video that does not get to a moment within this long is taken as far as it came. */
const SEEK_MS = 8_000;
/** Pages of a PDF whose text is read out. */
const MOST_PAGES = 500;
const MOST_FILES = 10;

const IMAGE = /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?|avif|svg)$/i;

export function kindOfFile({ type, name }: Pick<File, "type" | "name">): FileKind {
  if (type === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  if (type.startsWith("video/") || isVideoTarget(name)) return "video";
  return type.startsWith("image/") || IMAGE.test(name) ? "image" : "file";
}

export async function base64Of(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error!);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}

/** What is on it now, no side longer than `side`, as a JPEG's data URL. */
function drawn(source: CanvasImageSource, width: number, height: number, side: number): string {
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d")!;
  // A JPEG has no transparency: what is clear would come out black.
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", QUALITY);
}

const lookOf = (dataUrl: string): Look => ({ mediaType: "image/jpeg", data: dataUrl.slice(dataUrl.indexOf(",") + 1) });

type Ready = Pick<AgentFile, "looks" | "preview" | "seconds" | "stills" | "pages" | "text">;

async function readImage(file: File): Promise<Ready> {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    const type = PICTURE_TYPES.find((t): t is PictureType => t === file.type);
    const asItIs = type && file.size <= AS_IT_IS_BYTES && Math.max(width, height) <= IMAGE_SIDE;
    return {
      looks: [asItIs ? { mediaType: type, data: await base64Of(file) } : lookOf(drawn(bitmap, width, height, IMAGE_SIDE))],
      preview: drawn(bitmap, width, height, PREVIEW_SIDE),
    };
  } finally {
    bitmap.close();
  }
}

/** The next time the video says `event`; false when it fails or takes too long. */
function happens(video: HTMLVideoElement, event: string): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (ok: boolean) => {
      clearTimeout(timer);
      video.removeEventListener(event, yes);
      video.removeEventListener("error", no);
      resolve(ok);
    };
    const yes = () => settle(true);
    const no = () => settle(false);
    const timer = setTimeout(no, SEEK_MS);
    video.addEventListener(event, yes);
    video.addEventListener("error", no);
  });
}

/** Moments spread over a video: one a second of a short one, and never at the very ends, which are often black. */
export function momentsOf(seconds: number): number[] {
  const count = Math.min(MOST_STILLS, Math.max(1, Math.ceil(seconds)));
  return Array.from({ length: count }, (_, i) => ((i + 0.5) * seconds) / count);
}

async function readVideo(file: File): Promise<Ready> {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  try {
    video.muted = true;
    video.preload = "auto";
    const loaded = happens(video, "loadeddata");
    video.src = url;
    if (!(await loaded) || !video.videoWidth) return { looks: [] };
    if (!Number.isFinite(video.duration)) {
      // A recording made in a browser does not say how long it is until its end is looked for.
      const known = happens(video, "durationchange");
      video.currentTime = Number.MAX_SAFE_INTEGER;
      await known;
    }
    const seconds = Number.isFinite(video.duration) ? video.duration : 0;
    const looks: Look[] = [];
    const stills: number[] = [];
    let preview: string | undefined;
    for (const moment of momentsOf(seconds)) {
      const there = happens(video, "seeked");
      video.currentTime = moment;
      if (!(await there)) break;
      preview ??= drawn(video, video.videoWidth, video.videoHeight, PREVIEW_SIDE);
      looks.push(lookOf(drawn(video, video.videoWidth, video.videoHeight, STILL_SIDE)));
      stills.push(moment);
    }
    return { looks, stills, seconds, preview };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** How many pages, and with `text` what is written on them. Throws for one that is broken or has a password. */
async function readPdf(file: File, text: boolean): Promise<Ready> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc ||= new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdf = await task.promise;
    const pages = pdf.numPages;
    if (!text) return { looks: [], pages };
    const written: string[] = [];
    for (let n = 1; n <= Math.min(pages, MOST_PAGES); n++) {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      const words = items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("").trim();
      if (words) written.push(`[Page ${n}]\n${words}`);
      page.cleanup();
    }
    return { looks: [], pages, ...(written.length > 0 && { text: written.join("\n\n") }) };
  } finally {
    void task.destroy();
  }
}

/** Is it text? A file with no type says so by reading as it. */
async function readText(file: File): Promise<Ready> {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  return { looks: [], ...(!text.includes("\0") && { text }) };
}

/** What Markbase's own agent takes of one file, so that a free request can pay for reading it. It has no computer to open the rest on. */
const HOSTED_PAGES = 15;
const HOSTED_CHARACTERS = 40_000;

/** Bytes a file adds to a request to Markbase's own agent. */
const sentBytes = (f: AgentFile): number => (f.kind === "pdf" ? f.file.size : f.looks.reduce((n, l) => n + (l.data.length * 3) / 4, f.text?.length ?? 0));

/** Why Markbase's own agent cannot take this one, beside the ones it has. */
export function hostedRefusal(f: AgentFile, others: readonly AgentFile[]): string | null {
  const { name, kind } = f;
  if (kind === "pdf" && f.pages === undefined) return `${name} couldn't be opened. It may be damaged or have a password.`;
  if (kind === "pdf" && f.pages! > HOSTED_PAGES) return `${name} has ${f.pages} pages. ${HOSTED_AGENT_NAME} reads up to ${HOSTED_PAGES}; your own agent in the Mac app reads longer ones.`;
  if ((kind === "image" || kind === "video") && f.looks.length === 0) return `${name} is a kind of ${kind} your browser can't open.`;
  if (kind === "file" && f.text === undefined) return `${HOSTED_AGENT_NAME} can't open ${name}. It reads images, videos, PDFs and text files.`;
  if ((f.text?.length ?? 0) > HOSTED_CHARACTERS) return `${name} is too long. ${HOSTED_AGENT_NAME} reads up to ${HOSTED_CHARACTERS.toLocaleString("en-US")} characters.`;
  if ([f, ...others].reduce((n, o) => n + sentBytes(o), 0) > HOSTED_FILE_BYTES) return `${name} is too big. Files for ${HOSTED_AGENT_NAME} can be ${HOSTED_FILE_BYTES / (1024 * 1024)} MB together.`;
  return null;
}

/** What a message with files is, for Markbase's own agent: the prompt in full, and what goes beside it. */
export async function hostedFiles(files: readonly AgentFile[], prompt: string): Promise<{ prompt: string; files: HostedFile[] }> {
  const note = filesNote(files.map((f) => ({ ...f, pictures: f.looks.length })));
  const texts = files.flatMap((f) => (f.text === undefined ? [] : [`[The text of \`${plainName(f.name)}\`]\n${f.text}\n[End of \`${plainName(f.name)}\`]\n\n`]));
  const shown = await Promise.all(files.map(async (f) => (f.kind === "pdf" ? [{ mediaType: "application/pdf", data: await base64Of(f.file) }] : f.looks)));
  return { prompt: note + texts.join("") + prompt, files: shown.flat() };
}

/** Make a file ready. What cannot be looked at still goes, as a file. `hosted`: for Markbase's own agent. */
export async function readyFile(file: File, hosted: boolean): Promise<AgentFile> {
  const kind = kindOfFile(file);
  const read = (): Promise<Ready> => {
    if (kind === "image") return readImage(file);
    if (kind === "video") return readVideo(file);
    if (kind === "pdf") return readPdf(file, !hosted);
    // An agent on this machine opens it itself.
    return hosted && file.size <= HOSTED_FILE_BYTES ? readText(file) : Promise.resolve({ looks: [] });
  };
  return { name: file.name, kind, file, ...(await read().catch((): Ready => ({ looks: [] }))) };
}

/** A folder arrives as a file that cannot be read. */
const isFolder = (file: File): Promise<boolean> => file.slice(0, 1).arrayBuffer().then(() => false, () => true);

const ready = new WeakMap<File, AgentFile>();

/** What was made of the files a message was sent with. */
export const filesOf = (attachments: readonly { file?: File }[] = []): AgentFile[] => attachments.flatMap(({ file }) => (file && ready.get(file)) ?? []);

let seq = 0;

/** The message box's side of it. `held` are the files in the box; `refuse` says why one is not taken, and takes it out. */
export function fileAdapter({ hosted, held, refuse }: { hosted: boolean; held: () => readonly { id: string; file?: File }[]; refuse: (id: string, why: string) => void }): AttachmentAdapter {
  return {
    accept: "*",
    async *add({ file }) {
      const id = `file-${++seq}`;
      const attachment = { id, type: kindOfFile(file), name: file.name, contentType: file.type, file } satisfies Partial<PendingAttachment>;
      yield { ...attachment, status: { type: "running", reason: "uploading", progress: 0 } };
      if (held().findIndex((a) => a.id === id) >= MOST_FILES) return refuse(id, `A message can have up to ${MOST_FILES} files.`);
      if (await isFolder(file)) return refuse(id, `${file.name} is a folder. Drop the files in it instead.`);
      const made = await readyFile(file, hosted);
      const no = hosted ? hostedRefusal(made, filesOf(held().filter((a) => a.id !== id))) : null;
      if (no) return refuse(id, no);
      ready.set(file, made);
      yield { ...attachment, status: { type: "requires-action", reason: "composer-send" } };
    },
    async send(attachment) {
      // Refused while the message was on its way: the message comes back to the box, with why.
      if (!ready.has(attachment.file)) throw new Error(`${attachment.name} was not taken.`);
      return { ...attachment, status: { type: "complete" }, content: [] };
    },
    remove: async () => {},
  };
}

/** The picture of a file in the message box, once there is one. */
export const previewOf = (file: File | undefined): string | undefined => file && ready.get(file)?.preview;
