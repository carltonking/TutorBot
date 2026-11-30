# TutorBot CLI

Chat with your [TutorBot](https://github.com/carltonking/TutorBot) bots and delegate tasks from a terminal or script.

## Install

Requires Node.js 24 or later.

```sh
npm install --global @rakazo/cli
```

## Connect to TutorBot

In TutorBot, open **Settings → API keys** and create a key. Run `tutorbot login`
and enter your TutorBot server URL and API key when prompted.

```sh
tutorbot login
tutorbot bots
```

## Chat and delegate tasks

Use a bot's exact name or the ID shown by `tutorbot bots`. The examples use a bot
named `Research`.

```sh
tutorbot chat Research "Summarize this week's release notes"
tutorbot task create Research "Compare these three vendors and report back"
tutorbot task get TASK_ID
tutorbot task wait TASK_ID
tutorbot task send TASK_ID "Include pricing in the comparison"
```

Replace `TASK_ID` with the ID printed by `tutorbot task create`. Add `--wait` to
`task create` or `task send` to wait in the same command. Add `--json` to bot,
chat, or task commands for machine-readable output. For scripts, set
`RAKAZO_URL` and `RAKAZO_API_KEY` to override the saved login.

Run `tutorbot --help` for command options. See the
[TutorBot API documentation](https://github.com/carltonking/TutorBot/blob/main/docs/bot-api.md)
for more on authentication, tasks, and callbacks.
