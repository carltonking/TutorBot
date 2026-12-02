# Install TutorBot

TutorBot is a desktop app for macOS, Windows and Linux. It runs on your own computer, so your account, courses and files stay on it.

## What you need

- 8 GB of RAM (more is better) and about 10 GB of free disk space.
- macOS 13 or newer, Windows 10 or newer, or a recent Linux distribution.
- An internet connection for the first start, which downloads what TutorBot runs on.
- An API key from an AI model provider (see step 5).

## 1. Download

Download the file for your computer (beta v0.17.0):

| Computer                     | Download                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Mac (Apple silicon or Intel) | [TutorBot-0.17.0-universal.dmg](https://github.com/carltonking/TutorBot/releases/download/v0.17.0/TutorBot-0.17.0-universal.dmg) |
| Windows 10 or newer          | [TutorBot-Setup-0.17.0.exe](https://github.com/carltonking/TutorBot/releases/download/v0.17.0/TutorBot-Setup-0.17.0.exe)         |
| Linux                        | [TutorBot-0.17.0.AppImage](https://github.com/carltonking/TutorBot/releases/download/v0.17.0/TutorBot-0.17.0.AppImage)           |

Newer versions appear on the [Releases page](https://github.com/carltonking/TutorBot/releases), at the bottom of each release under **Assets**.

Early versions are marked **Pre-release**. They are not code-signed, so your computer warns you the first time you open them. The steps below are expected, not a sign something is wrong.

## 2. Open it the first time

**macOS.** Open the `.dmg` and drag TutorBot into Applications. Then either:

- Right-click (or Control-click) TutorBot in Applications, choose **Open**, then **Open** again; or
- Try to open it normally, then go to **System Settings > Privacy & Security**, scroll down and click **Open Anyway** next to the TutorBot message.

You only do this once.

**Windows.** Run the installer. If a blue "Windows protected your PC" window appears, click **More info**, then **Run anyway**.

**Linux.** Make the file runnable and start it:

```sh
chmod +x TutorBot-*.AppImage
./TutorBot-*.AppImage
```

## 3. Install Docker Desktop if asked

TutorBot may need Docker Desktop, a free app that runs TutorBot in the background. If TutorBot says so, use its **Download Docker Desktop** button, install it, and open Docker Desktop once. Then return to TutorBot.

## 4. Choose "This computer" and create your account

On the first screen choose **This computer**. TutorBot starts, which can take a few minutes the first time. Then create your account. It stays on your computer: it is not an account on a website, and nobody else can sign in to it.

## 5. Connect an AI model

TutorBot needs an AI model to teach. Open the model settings and add a key from a provider. Anthropic is the recommended choice.

You pay the provider directly for what you use. TutorBot does not charge you, but model usage costs money, so set a spending limit with your provider. Keep your key private and never share it.

## 6. First steps

1. Open the **Counselor** and tell it your school and the classes you are taking. It creates a tutor for each class.
2. Open a tutor and add your course files under **Sources**. The tutor teaches from them.
3. Ask the tutor to teach a topic. It explains it with examples, then checks your understanding.

The [course tutor walkthrough](../examples/tutorbot/README.md) goes through this in more detail.

## Updating

This beta does not update itself. To update, download the newest file from the [Releases page](https://github.com/carltonking/TutorBot/releases) and install it over the old one. Your account and courses are kept.

## Uninstalling

- **macOS:** drag TutorBot from Applications to the Trash.
- **Windows:** open **Settings > Apps**, find TutorBot and choose **Uninstall**.
- **Linux:** delete the `.AppImage` file.

This removes the app but leaves your data. To remove the data too, quit TutorBot and delete its data folder (`~/Library/Application Support/TutorBot` on macOS, `%APPDATA%\TutorBot` on Windows, `~/.config/TutorBot` on Linux), then remove the TutorBot containers and volumes in Docker Desktop.

## Problems

Search the [issues](https://github.com/carltonking/TutorBot/issues) first, then open a new one and say what you did, what you expected, and what happened. Do not paste your API key or other private information.
