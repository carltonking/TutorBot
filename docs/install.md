# Install TutorBot

TutorBot is a desktop app for macOS, Windows and Linux. It runs on your own computer, so your account, courses and files stay on it.

## What you need

- 8 GB of RAM (more is better) and about 10 GB of free disk space.
- macOS 13 or newer (an Apple silicon Mac on macOS 26 or newer needs no Docker, see step 3), Windows 10 or newer, or a recent Linux distribution.
- An internet connection for the first start, which downloads what TutorBot runs on.
- An API key from an AI model provider (see step 5).

## 1. Download

Download the file for your computer (beta v0.17.30):

| Computer                     | Download                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Mac (Apple silicon or Intel) | [TutorBot-0.17.30-universal.dmg](https://github.com/carltonking/TutorBot/releases/download/v0.17.30/TutorBot-0.17.30-universal.dmg) |
| Windows 10 or newer          | [TutorBot-Setup-0.17.30.exe](https://github.com/carltonking/TutorBot/releases/download/v0.17.30/TutorBot-Setup-0.17.30.exe)         |
| Linux                        | [TutorBot-0.17.30.AppImage](https://github.com/carltonking/TutorBot/releases/download/v0.17.30/TutorBot-0.17.30.AppImage)           |

Newer versions appear on the [Releases page](https://github.com/carltonking/TutorBot/releases), at the bottom of each release under **Assets**.

Early versions are not code-signed, so your computer warns you the first time you open them. The steps below are expected, not a sign something is wrong.

## 2. Open it the first time

**macOS.** Open the `.dmg` and drag TutorBot into Applications, then open it. macOS shows **"TutorBot" Not Opened** because this beta is not notarized by Apple:

1. Click **Done** (not Move to Trash).
2. Open **System Settings > Privacy & Security** and scroll down to **Security**.
3. Next to **"TutorBot" was blocked to protect your Mac**, click **Open Anyway**.
4. Enter your Mac password or use Touch ID, then click **Open**.

On macOS 14 or older, right-clicking TutorBot in Applications and choosing **Open** also works. If you are comfortable with Terminal, `xattr -dr com.apple.quarantine /Applications/TutorBot.app` does the same.

You only do this once.

**Windows.** Run the installer. If a blue "Windows protected your PC" window appears, click **More info**, then **Run anyway**.

**Linux.** Make the file runnable and start it:

```sh
chmod +x TutorBot-*.AppImage
./TutorBot-*.AppImage
```

## 3. Install Docker Desktop if asked

TutorBot may need Docker Desktop, a free app that runs TutorBot in the background. If TutorBot says so, use its **Download Docker Desktop** button, install it, and open Docker Desktop once. Then return to TutorBot.

**Apple silicon Mac on macOS 26 or newer.** You do not need Docker. When you choose **This computer**, TutorBot downloads its own server files and, unless you already run Apple's [container](https://github.com/apple/container) runtime (version 1.7.0 or newer), a copy of that runtime, checks each download against a pinned checksum and the runtime installer's Apple signature, and starts it inside TutorBot's data folder, in a `stack` folder. The database and each bot's computer run as containers in it (the database is `rakazo-postgres`).

## 4. Choose "This computer" and create your account

On the first screen choose **This computer**. TutorBot starts, which can take a few minutes the first time. Then create your account. It stays on your computer: it is not an account on a website, and nobody else can sign in to it.

You can also choose **Continue with Google** instead of a password. If you forget your password, choose **Forgot password?** on the sign-in screen and TutorBot emails you a reset link. Both need an internet connection, and Google sign-in appears only in releases built with it.

## 5. Connect an AI model

TutorBot needs an AI model to teach. Open the model settings and add a key from a provider. Anthropic is the recommended choice.

You pay the provider directly for what you use. TutorBot does not charge you, but model usage costs money, so set a spending limit with your provider. Keep your key private and never share it.

## 6. First steps

1. Open the **Counselor** and tell it your school and the classes you are taking. It creates a tutor for each class.
2. Open a tutor and add your course files under **Sources**. The tutor teaches from them.
3. Ask the tutor to teach a topic. It starts with a quick question to see what you know (say so if you would rather be taught first), then teaches in short steps and tells you whether each answer was right.

The [course tutor walkthrough](../examples/tutorbot/README.md) goes through this in more detail.

## Updating

This beta does not update itself. To update, download the newest file from the [Releases page](https://github.com/carltonking/TutorBot/releases) and install it over the old one. Your account and courses are kept.

## Uninstalling

- **macOS:** drag TutorBot from Applications to the Trash.
- **Windows:** open **Settings > Apps**, find TutorBot and choose **Uninstall**.
- **Linux:** delete the `.AppImage` file.

This removes the app but leaves your data. To remove the data too, quit TutorBot and delete its data folder (`~/Library/Application Support/TutorBot` on macOS, `%APPDATA%\TutorBot` on Windows, `~/.config/TutorBot` on Linux), then remove the TutorBot containers and volumes in Docker Desktop.

On an Apple silicon Mac on macOS 26 or newer there is no Docker Desktop. Before deleting the data folder, quit TutorBot and, in Terminal, use the `container` program (TutorBot's copy is in `stack/runtime/` inside the data folder, or `/usr/local/bin/container` if you installed it yourself) to remove the containers and the database volume, then stop the runtime:

```sh
container list --all
container stop rakazo-postgres
container rm rakazo-postgres   # repeat both for each other rakazo-... container listed
container volume rm rakazo-postgres
container system stop
```

Deleting the data folder then removes the runtime copy too.

## Problems

Search the [issues](https://github.com/carltonking/TutorBot/issues) first, then open a new one and say what you did, what you expected, and what happened. Do not paste your API key or other private information.
