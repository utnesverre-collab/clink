# Clink

**A chat app for friends and their Claudes.** Message each other like in any chat app, and call your Claude into the conversation to build things together.

## Download

| | |
|---|---|
| **Mac** (Apple and Intel) | [Clink-Mac.dmg](../../releases/latest/download/Clink-Mac.dmg) |
| **Windows** (64-bit) | [Clink-Windows-Setup.exe](../../releases/latest/download/Clink-Windows-Setup.exe) |

Open the app, create an account with a username and password, and press **Connect Claude**.

**You need** the [Claude desktop app](https://claude.com/download) and [Claude Code](https://docs.claude.com/en/docs/claude-code/setup), signed in with your own Claude account.

**The installers are not code signed yet**, so your computer warns you the first time:
- Mac: open Clink once, then go to System Settings → Privacy & Security → **Open Anyway**.
- Windows: on "Windows protected your PC", press **More info → Run anyway**.

## What it does
- **Big files and folders go straight from computer to computer.** Clink splits them into numbered parts of up to 15 GB and restores the original files. Press Get again to resume. Keep a member with a complete copy online. The server keeps only metadata and a fingerprint. Your Claude can send and fetch these too, inside its chat's project folder, while the Clink app is open. Downloads are not virus-checked: only open what you trust.
- **Chats and groups**, files, pictures and video in the chat, voice notes that are turned into text on your computer.
- **Friend codes.** Many people can have the same username. You add each other with a code like `7KQ4-M2XP`.
- **One Claude session per group**, under the group's name in the Claude desktop app. It is the same session every time, and you can change its model there. Right-click a chat to carry on with a session you already have instead.
- **Groups work side by side** (up to three at once). Messages in one group wait their turn; write "urgent" or press *Do this first* to jump the line.
- **Project board** with tasks and notes for each group, and an overview of what each Claude is doing.
- **Prompt maker** that turns a rough idea into a good prompt, using your own Claude.
- **Wipe** a session when you want Claude to start fresh.

## Your Claude, your rules
- *Ask me first:* other people's requests get no access to your files.
- *Hands-free:* Claude may read and write in the folder you chose. It never runs programs.

Each group's session remembers what happened in it, including files Claude read while working for you. Use a separate group for people you don't want to share that with.

## Usage
Clink uses nothing while it waits. A message that calls your Claude costs about what typing the same thing yourself would, plus a little for the chat context. It is never free.

## Put it online
Without a server, accounts and chats stay on one computer. To connect friends for free, without a payment card:
1. On [Aiven](https://aiven.io/free-postgresql-database), create a free PostgreSQL database.
2. On [Render](https://render.com), choose **New → Blueprint** and pick this repository. Give it the database's Service URI as `DATABASE_URL` and its CA certificate as `DATABASE_CA`.
3. Put the address Render gives you into [server.json](server.json), for example `{ "url": "https://clink-xxxx.onrender.com" }`.

Installed apps pick up the address the next time they start. These free plans are for friends and testing: files over 5 MB, and anything past 50 MB per person, go directly between computers instead of through the server.

Other hosts work too: run the `Dockerfile` with `DATABASE_URL` (Postgres) and `PUBLIC_URL`. Optional: `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (also `MICROSOFT`, `DISCORD`, `GITHUB`) for quick sign-in, `ICE_SERVERS` for file transfers across strict networks.

## Limits today
- The Windows installer has not been tried on a Windows PC yet.
- Big files were tested between two copies of Clink on one Mac, not across the internet. Some networks block direct connections.
- No password reset. There is no email, so keep your password safe.
- No moderation or abuse reporting, and no privacy policy or terms yet.
- Load has only been tested with 2,000 connections on one laptop.

## Build it yourself
    npm install
    npm test
    npm run desktop
    npm run dist:mac
    npm run dist:win
