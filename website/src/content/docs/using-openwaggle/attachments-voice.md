---
title: "Attachments and voice input"
description: "Share a file or screenshot with the agent, or dictate a message and review it before sending."
order: 2
section: "Using OpenWaggle"
kind: "guide"
---

Attach a file when the agent needs something from outside the project, such as a screenshot, sample data or a document. When the file is already in your repository, reference it instead, so the agent reads the current version. You can also dictate a message instead of typing it.

## Attach files

Click **+** beside the message box to open its menu:

![The composer's + menu open, with Attach files, Reference project file, Use a skill and Start Waggle](/screenshots/composer-plus-menu.png)

1. Choose **Attach files** and pick the files, or drag files anywhere onto the chat area.
2. Check the file chips above your draft. Click a chip's X to remove a file.
3. Say what the agent should do with the files, then send the message.

For example:

```text
Compare this screenshot with the checkout page in our app.
List the differences before making any changes.
```

Once a file is attached, the cursor goes back to the message box, so you can keep typing. An image can take several seconds, because OpenWaggle reads the text in it first. Until a file is ready, its chip says **Attaching**, with a moving bar and the seconds so far. Quotes and terminal selections you add to the chat work the same way.

You can attach up to 5 files to a message. A text or PDF document can be up to 8 MiB, and those documents in one message up to 20 MiB in total. An image can be up to 100 MiB, because the agent reduces it to the size the model accepts before the request is sent. Any other file, such as a screen recording, spreadsheet or archive, can be up to 256 MiB and does not count toward the 20 MiB document total. Nothing is sent until you send the message. With a hosted model, the attachment content in the request goes to that provider.

You can also paste instead of picking a file. Press Ctrl+V, or Cmd+V on macOS, while an image is on the clipboard and OpenWaggle attaches it. Text on the clipboard is pasted as text. Screenshots work this way: press Win+Shift+S on Windows or Cmd+Shift+4 on macOS, then paste.

The rest of the **+** menu:

- **Reference project file** picks a file from your project. Typing `@` in the message box does the same.
- **Use a skill** picks a skill, a set of instructions for one kind of task. Typing `/` opens the same list, together with commands and Waggle pairs.
- **Start Waggle** starts a Sequential Waggle, so two agents work on the message in turns. The top of the message box shows the pair, and you can change it there. See [Waggle mode](/docs/using-openwaggle/waggle-mode).
- **Use MCP servers**, under **This Session**, appears once the session has started. Clear it to stop this session's MCP servers. See [MCP](/docs/configuration/mcp).

In a project session, typing `#` in the message box lists the project's open pull requests, or merge requests on GitLab. The ones linked to the session come first. Type a number or a word from a title or an author to narrow the list. The request you pick becomes a chip, and the agent receives its web address. Once the message is sent, OpenWaggle links the request to the session.

### Attach videos and other files

You can attach any file type in both project sessions and [chats](/docs/using-openwaggle/chats).

- **In a project session**, OpenWaggle copies videos and other non-text files into a session-owned folder under the [app data folder](/docs/reference/data-locations#what-is-in-the-app-data-folder) (`session-attachments/`), outside your git working tree, and tells the agent where the copy is (`Copied to: <path>`). Deleting the session removes that folder.
- **In a chat**, OpenWaggle copies every attached file into the chat's folder and tells the agent where the copy is. Its **+** menu has no **Reference project file** or **Start Waggle**.
- **Screen recordings and playable videos** (`.mp4`, `.m4v`, `.webm` and `.mov`) also extract up to 4 evenly spaced JPEG preview frames when the selected model accepts images and slots remain. If the codec cannot decode in the app (such as `.mkv`) or the model accepts text only, OpenWaggle still attaches the copied video file on its own.

Your original file is never changed.

## What the agent receives

| File type | What the agent gets |
|-----------|---------------------|
| Text and documents | The extracted text, for files such as `.txt`, `.csv`, `.json`, `.xml`, `.html`, `.docx`, `.rtf` and `.odt`. |
| PDF | The extracted text with its page structure, not the PDF itself. |
| Image | The image plus any text read from it by optical character recognition. |
| Playable video (`.mp4`, `.webm`, `.mov`) | The copied file path (`Copied to: <path>`), plus up to 4 extracted JPEG frames when the model accepts images. |
| Any other file | The copied file path (`Copied to: <path>`), in the session's attachment folder or the chat's folder. |

Images can be PNG, JPEG, WebP or GIF. A HEIC or HEIF photo from an iPhone is converted to JPEG first, so it reaches the model like any other image.

OpenWaggle saves attachments with the session, as their details and extracted text. It loads image and PDF data again when a request needs it.

Not every model can look at images. OpenWaggle checks the selected model's declared capabilities and limits from Pi. If the model does not accept images, or if the message exceeds the model's image count or request size limit, OpenWaggle refuses the image attachment and names the model and limit. Copy-only files (including videos) work on any model because they pass as a file path.

## View images in the conversation

Images you or the agent share appear in the conversation. Click one to zoom, pan, or move through that message's images. To browse every image in the session, open one from [Session Summary and resources](/docs/using-openwaggle/session-summary). The viewer can download a copy, or open the original file when it is still on your computer.

When the agent's reply shows a local image, OpenWaggle can save its own copy with the session's outputs, so the image stays after the original is deleted. [Images in the agent's replies](/docs/using-openwaggle/session-summary#images-in-the-agents-replies) lists the image formats and the folders OpenWaggle copies from.

## Dictate a message

Click the microphone beside the message box to speak instead of typing. OpenWaggle turns your speech into text on your computer.

1. Click the microphone.
2. Speak while the waveform and timer show that it is recording.
3. Click the square stop button or press `Enter` to stop. OpenWaggle writes out what you said.
4. Read the text, fix names and code terms, and send it as usual.

To skip the review, click the send button while recording. OpenWaggle stops, writes out the text and sends it in one go.

Voice input needs macOS 13.4 or later on a Mac.

### Choose the language you dictate in

OpenWaggle writes out your speech in one language, the one in **Settings > General > Voice input > Voice language**. It does not detect the language you speak. German speech with English selected comes out in English.

Until you pick a language, the setting shows your system's language and uses it. If voice input does not support your system's language, it uses English. Pick another language from the list and OpenWaggle keeps it until you change it. The list has the 99 languages Whisper supports.

### Where your voice goes

OpenWaggle uses the Whisper base model on your computer and never sends the audio to another service. It keeps the model in the `models/` folder of the [app data folder](/docs/reference/data-locations#what-is-in-the-app-data-folder) and unloads it from memory after 5 minutes without use.

The text it writes is an ordinary message. When you send it to a hosted model, that provider gets the text.

### The voice model download

The model is about 294 MB, downloaded from Hugging Face. When it is not on your computer yet, OpenWaggle starts the download in the background 10 seconds after it starts, so the model is usually there before you need it. It downloads the model once. If you quit before the download finishes, it continues the next time you open OpenWaggle and keeps the files it had already finished. There is no setting to turn the download off, so a first start costs those 294 MB of bandwidth and disk space even if you never use voice input.

If you click the microphone before the download is done, the message box shows **Downloading voice model…** with the percentage so far. Recording starts by itself once the model is ready. Click the X to stop waiting. The download carries on in the background.

The download fails when your computer is offline, when it receives nothing for 60 seconds, or when the downloaded model does not load within 5 minutes. OpenWaggle does not retry by itself and says nothing at startup. The error appears above the message box when you next click the microphone. Click **Retry** to start the download again. The next start of OpenWaggle also tries again.

### When dictation fails

If transcription fails or OpenWaggle hears no speech, a message appears above the message box. Close it, or start a new recording to clear it.
