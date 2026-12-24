What Claude writes in a Claude Project (plans, specs, notes, drafts) lands on one person's computer or in a private artifact, so your teammates and their agents never see it. The fix takes one folder and one line of instructions: link a folder that Markbase syncs, and tell every thread to save its markdown there. This is the setup we use to build Markbase.

## Step 1: Make a Markbase vault from a folder

In the Markbase desktop app, add a vault from a folder on your computer. Mine is `~/Documents/Markbase Release Target`. Markbase keeps that folder in sync with the cloud. A file saved into it becomes a Markbase document, and a document a teammate edits in Markbase shows up in the folder.

Then share the vault with your teammates from Markbase. They open the same documents in the browser or in their own synced folder. Their agents can read and edit them through the Markbase connector.

## Step 2: Link the folder to your Claude Project

Open the project and switch the right panel from **Threads** to **Context**. Click **+** at the top of **All files** and add a folder from your computer. Choose the vault folder itself (`Markbase Release Target`), not the folder above it. Claude then writes straight into the vault, not into a subfolder Markbase doesn't sync.

The folder shows up in the list as a **Linked folder** labeled **This computer**:

![The Context panel of a Claude Project, with "Markbase Release Target" linked as a folder from this computer](/blog/claude-project-context-panel.jpg)

What to check once it's linked:

- **Which folder is the Default.** One linked folder is marked **Default**. In my project it's Desktop, the first folder I linked. Claude tends to save there when nothing says otherwise, which is why step 3 names the vault folder outright.
- **Link only what the project needs.** My project links four folders: Desktop, Repo, Downloads and Markbase Release Target. Claude can read all four, but only the last one is a Markbase vault, so only files saved there are shared.
- **Use the same name in your instructions.** The instruction in step 3 refers to the folder by the name shown in this list. If you rename the folder, change the instruction too.
- **Keep the Markbase app running.** Claude saves into the folder on your disk, and the Markbase desktop app uploads it from there. If the app is closed, files wait on your computer until it opens again.
- **If there's no option to add a folder.** Depending on your plan and when the project was created, the Context menu may offer only uploads, text and GitHub. In that case, add the folder from the **+** in the message box, or start a new project from the existing folder ([Claude's project guide](https://claude.com/docs/cowork/guide/projects)).

## Step 3: Tell every thread where to save

Open **Project settings → General → Project instructions** and add one line:

> All markdown files should be added to Markbase Release Target folder. Do not create artifact.

![Project settings in a Claude Project, with the instruction "All markdown files should be added to Markbase Release Target folder. Do not create artifact."](/blog/claude-project-instructions.jpg)

Every new thread reads project instructions, so you only set this once. Each half of the line does a job:

- **"All markdown files should be added to Markbase Release Target folder."** This is the routing rule. Without it, Claude picks a folder per thread, usually whichever one it was working in, and shared docs end up scattered across Desktop and Downloads.
- **"Do not create artifact."** Artifacts are private to you by default. A markdown file in the vault is shared the moment it is saved.

Coordinator threads and the threads they start read the same instructions, so work that one thread hands to another lands in the same place.

## What your team gets

Once a file is in the vault, it is a Markbase document like any other:

- **Everyone sees it right away.** A teammate opens Markbase and the plan Claude wrote ten minutes ago is there.
- **History and credit per line.** Each edit is a version, and you can see which lines a person wrote and which an agent wrote.
- **Comments instead of rewrites.** Teammates can comment on a passage, and their agents can too, without overwriting what Claude wrote.
- **Other agents can read it.** A teammate's Claude Code, Codex or Cursor reads the same documents, as files or through the Markbase connector, so a decision made in one person's project reaches the next person's agent.
- **It stays plain markdown.** The files are on your disk. If you stop using Markbase, you keep them.

## A few things to know

- **The folder link belongs to one computer.** "This computer" means the project reads the folder on the Mac where you linked it. Teammates don't need that folder linked. They read the same documents through Markbase.
- **Keep private work out of the vault.** Anything saved in the folder is shared with everyone who has the vault. Link a separate folder for scratch work and tell Claude which is which.
- **Add more rules in the same box.** My project also tells Claude when it may merge a pull request. Project instructions are a good place for every "how we do things here" rule you would otherwise repeat in each thread.

## The short version

1. Make a Markbase vault from a folder and share it with your team.
2. Link that folder in the Claude Project's Context panel.
3. Add to the project instructions: "All markdown files should be added to [your vault] folder. Do not create artifact."

Everything Claude writes in the project is then a shared, versioned document your team and their agents can read.
