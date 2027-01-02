# Vaults

A vault is a set of documents in the cloud and, on each machine that mounts
it, one folder that mirrors them.

## Mounting

Mount a vault from the desktop app with **New vault**, or from the Vaults
menu. The first vault defaults to `~/Markbase/<name>`; any folder that is not
already a vault works. Unmounting stops syncing on that machine and leaves the
files where they are. To mount from a terminal instead, see the CLI path in
the [Quick start](/docs/quick-start#with-the-cli).

## Finding a file

Press ⌘P (Ctrl+P on Windows and Linux) and type part of a file's name or
folder. Enter opens it, and ⌘Enter opens it in a new tab. With nothing typed,
the files you had open last are on top. To look for words inside documents,
use the search button above the file list.

## How sync works

A background sync keeps the folder and the cloud in step, both ways. Save a
file and it is in the browser; edit in the browser and the file changes.
Edits made at the same time, by two people or by a person and an agent, are
merged rather than overwritten. Think of it as git without push and pull.

When the same lines were changed in two places and cannot be merged, the
document keeps the cloud's text and your version is saved in a `.conflicts`
folder inside the vault, so nothing is lost.

## Formats

What a vault syncs, and what it leaves alone.

### Markdown

A vault syncs the `.md` files in its folder, one file per document:
headings, lists, task lists, tables, code blocks, links and images, in
GitHub-flavoured markdown.

Front matter you wrote stays as you wrote it. Two keys are added to each
synced file's front matter, `markbase_id` and `markbase_version`. They are how
a document survives a rename or a move: file it wherever you like, it is still
the same document.

### Images

An image a document references, `![diagram](assets/diagram.png)`, is uploaded
with it and downloaded wherever the vault is mounted, so the folder renders
offline in any editor. Images are compared by content, never by name.

### PDF, Word and PowerPoint

Press **Import files** at the top of the sidebar, or drop files on the
sidebar.

Each stays the file it is. It is listed beside your documents under its own
name, and is moved, shared and deleted like a document. Search finds the words
in it, and agents read them.

**A PDF** fills its tab with its pages. Zoom with the buttons above the pages or by pinching, type a page number to go
to it, and press ⌘F to find words in it. Nobody can change it.

**A Word document (`.docx`) or a deck (`.pptx`)** opens in an editor. What you
change is saved to the file a moment later, and **Download** gives you the file
as it is now. Agents read these files and cannot change them.

- Two people cannot type in one file at the same time. If someone else saved it
  while you were changing it, Markbase asks which copy to keep.
- Charts stay in the file, and the editor shows a grey box in their place.
  Changes that Word tracked and comments stay in it too, and you cannot add new
  ones.
- On your computer you can also open the file from the vault's `assets` folder
  in Word or PowerPoint. What you save there goes to the vault. If it was also
  changed in the vault, your copy is kept beside it with "(changed on this
  computer)" in its name.

The files are read in your browser or the desktop app.

- A scanned PDF is pictures of pages. You can read it, but search and agents
  find no text in it.
- Of a very long file, search and agents have the first 100,000 characters.
- A file with a password is refused. So are `.doc` and `.ppt`: save those as
  `.docx` or `.pptx` first.
- In a folder on your computer, each is two files: the file itself in `assets`,
  and a small one with its text, like `Plan.docx.md`.
- In a team's vault, the file opens only for the person who imported it. Move
  it to Knowledge and the team can read it.

### What is left alone

PDFs you put in the folder yourself, an Obsidian workspace, `.DS_Store`: a vault sits next to other files and
never touches them. Dotfiles and dot-folders are never synced.

### .markbaseignore

A `.markbaseignore` file at the vault root lists what else to skip, one
pattern per line. It is created with the usual build folders (`node_modules`,
`dist`, `build`) the first time a vault is mounted, and it travels with the
folder, so every machine skips the same things.

## Rules a folder follows

- A folder belongs to exactly one vault, and a vault to one account. A folder
  that already is a vault, sits inside one, or contains one is refused for
  another, at the moment you pick it.
- Deleted documents move to a `.trash` folder inside the vault.
- The vault's own state lives in a hidden `.markbase` folder. Leave it alone.
