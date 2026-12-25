<p align="center"><img src="assets/icon.svg" width="112" alt=""></p>
<h1 align="center">GitFlow</h1>
<p align="center">Your repository's history, in sight and in your hands.<br>No account, no cloud and no telemetry.</p>
<p align="center">Mac · Windows · Linux</p>
<p align="center"><b>English</b> · <a href="README.es.md">Español</a></p>

![The graph of a repository, with its branches on the left and the pending work on the right](docs/img/en/graph.png)

GitFlow is a desktop app for working with Git while looking at the graph. It uses the Git you already have, with your keys and
your settings.

## What you can do

- **Read the history at a glance.** Each branch is a line. Hide the ones that don't matter or keep just one, and search by
  message, person, date or file across the whole history, not only what is on screen.
- **Commit only what you mean to.** A file, a block or two lines; the rest keeps waiting.
- **Move branches by dragging them.** Drop one on another and choose: rebase, merge, bring up to date or compare.
- **Reorder, join or edit commits** before you publish them, right from the menu of each one.
- **Stack branches.** Rewrite one and those under it go along; those that were over it come back with one click.
  And if what was under it was already joined by squash, only what is missing is redone.
- **Know about conflicts beforehand.** Before joining two branches, it tells you whether they clash and in which files.
- **Resolve conflicts** seeing whose each side is and where both started from.
- **Clean up branches** that are already joined, including those joined by squash.
- **See any file as it was** at any commit, and bring it back. Or choose a few lines and see everyone who changed them.
- **Work on several copies at once**, with worktrees, submodules, stashes, tags and bisect.
- **Go back.** Undo the last operation or return to any place your branch has been.

![One line of a file is chosen for the next commit](docs/img/en/partial.png)

## Nothing happens without you seeing it

![The plan of a rebase: which commits are redone and what will be needed afterwards](docs/img/en/rebase.png)

Before rewriting a branch, GitFlow tells you what it will do and with which commits. Looking at the plan changes nothing. If
something moved while you were reading it, it stops and shows it to you again.

- **Pushing never overwrites anybody's work.** If someone published after your review, the push is refused.
- **A padlock for the branches that matter.** A locked branch isn't moved or deleted by accident.
- **It warns you if a key slips** into what you are about to commit.
- **Someone else's repository is safe to look at**: nothing in it runs until you trust it.

## If you make a mistake

![Every place the branch has been, with a button to go back](docs/img/en/recovery.png)

Commits that seem lost rarely are. **Recovery** shows them and lets you go back. It also keeps a copy of the files you discard,
for 14 days and only on your computer. What can and can't be recovered is in [this short guide](docs/RECUPERACION.md) (in
Spanish).

## Your look

| Light or dark | Conflicts without guessing |
|---|---|
| ![The same window in dark mode](docs/img/en/dark.png) | ![Both sides of a conflict and the result](docs/img/en/conflict.png) |

| Drop one branch on another | Tidy up before publishing |
|---|---|
| ![The menu that appears when a branch is dropped](docs/img/en/drop.png) | ![The plan of a rebase, commit by commit](docs/img/en/plan.png) |

In English or Spanish, with the accent colour you like. It opens the way your system looks. Everything works from the keyboard
too: **⌘K** (Ctrl+K on Windows and Linux) finds a branch, a commit or an action.

## Light

It carries no browser inside: it uses the one your system has. Measured on a Mac with an M4 chip:

| | |
|---|---|
| Download | **5 MB** |
| Opening | **a quarter of a second** |
| Memory at rest | about **100 MB** |
| A history of 100,000 commits | on screen in **half a second** the first time, and instantly after that |

[All the figures](docs/RENDIMIENTO.md), and how to repeat them (in Spanish).

## Your data

- Your repositories stay where they are. Uninstalling GitFlow doesn't touch them.
- Passwords and keys stay in your system, where Git looks for them. GitFlow doesn't store them.
- It only connects to your remotes, and only when you ask. It sends no statistics.
- On Mac and Windows it asks GitHub whether there is a new version. It sends nothing of yours, and you can turn it off in
  **Settings › About**.

## Install

You need [Git](https://git-scm.com/downloads) 2.30 or later. Get the package for your system from the
[latest version](https://github.com/sorodriguezz/GitFlow/releases/latest).

| System | Package |
|---|---|
| Mac with an Apple chip | `GitFlow_…_macos_arm64.dmg` |
| Mac with Intel | `GitFlow_…_macos_x64.dmg` |
| Windows | `GitFlow_…_windows_x64-setup.exe` |
| Windows on ARM | `GitFlow_…_windows_arm64-setup.exe` |
| Linux | Not among the releases: [build it](docs/DESARROLLO.md#los-seis-destinos) |

**It keeps up to date** on Mac and Windows. When there is a new version a button appears at the top right: press it and GitFlow
downloads it, installs it and opens again. It only accepts versions signed by GitFlow.

The packages don't carry a distribution signature yet, so your system asks the first time. [How to install it, step by
step](docs/INSTALAR.md) and [where it has been tried](docs/PLATAFORMAS.md) (in Spanish).

## Getting started

1. Press **Open** and choose the folder of a repository, or clone one.
2. Look around. When you want to change something, press **Trust this repository**.
3. Choose what goes in the commit, write a summary and commit.

Coming from CodeFlow? **File → Import from CodeFlow** brings the list of your repositories. CodeFlow stays as it was.

## For developers

[Build and test](docs/DESARROLLO.md) · [Decisions](docs/DECISIONES.md) · [What comes from CodeFlow](docs/paridad-git.md) ·
[Limitations](docs/LIMITACIONES.md) (in Spanish)

The distribution licence is still to be decided; for now, all rights reserved ([LICENSE](LICENSE)). The third-party software it
includes is in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
