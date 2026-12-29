---
title: "Session pop-out"
description: "Move one session's chat into a small window that stays above other apps, and bring it back to the app when you want the whole workspace."
order: 11
section: "Using OpenWaggle"
kind: "guide"
---

A session pop-out is a small window that holds one session's chat and floats above your other apps. Use it to watch a long run or answer the agent while you work in a browser, an editor or a meeting. The session leaves the main window while it is popped out, and it goes back when you return it. Nothing is mirrored, so you never type in two copies of one session.

The pop-out is not the Browser preview's picture-in-picture window. That window shows a web page. The pop-out shows a conversation.

## Pop out a session

Any session in the sidebar can pop out, even one with no messages yet. The **New session** screen has no session until you send its first message, so its **Pop out** button stays off until then.

Use any of these:

- The **Pop out** button in the session's header.
- The pop-out icon on the session's row in the sidebar. It appears when you point at the row.
- **Pop out** in the row's **...** menu. Sessions in the Hive panel have the same menu.
- **Pop out session** in the command palette.
- The **Pop out session** shortcut. It has no keys until you assign them in **Settings > Shortcuts**.

The chat moves into the pop-out with its message draft, attachments included. If the main window was showing that session, it goes to the home screen, and the session's row stays in the sidebar with the pop-out icon beside its time. In [**Compact**](/docs/using-openwaggle/sidebar#turn-on-detailed-rows) layout, the card says **Popped out** in its bottom bar. In **3-Zone** layout, an idle card shows **Popped out** in its top strip and an active card keeps it in the bottom bar. Any session can pop out: a project session, a chat, a Queen or a worker.

Only one session is popped out at a time. If you pop out a second one, the first becomes an ordinary session again, with its draft kept, and the main window does not open it.

## What the pop-out shows

The pop-out has a header, the transcript and the composer. It has no sidebar, terminal, right panel or Browser preview.

The header shows what fits:

- The session's title and **Return to app**, always. In a narrow pop-out the title shortens to make room for **Return to app**.
- The branch and the project, from about 560 pixels wide.
- The Session Summary, from about 750 pixels wide. Where it does not fit beside the chat, the pop-out does not offer it.
- For a Queen or a worker, the line under the title, such as **3 Workers running**.

Those widths are for the default **Interface scale** of 100%. A larger scale needs a wider window. At 125% the branch and project show from about 700 pixels and the Session Summary from about 835.

On macOS, to move the pop-out, drag any part of its header except its buttons. The title drags the window too, so a double-click on it doesn't rename the session as it does in the main window. To rename the session from the pop-out, press Tab until the title is focused, press Enter, type the new title and press Enter again. On Windows and Linux, drag the pop-out by its title bar, and double-click the title to rename the session, as in the main window.

The pop-out opens 420 pixels wide and 600 high. It can't get smaller than 420 by 400. You can maximize it, but it has no full-screen mode. It reopens at the size and place where you last left it, made no larger than that screen. A maximized or minimized pop-out reopens at the size it had before. The first time, it opens in the bottom right corner of the screen that holds the main window. If the top of the saved place, where you drag the window from, is no longer on any screen, as after you unplug one, it opens in that corner instead.

Settings you change in one window reach the other. A new model, a different interface scale or a rebound shortcut shows up in both.

## Work in a small pop-out

The chat fits itself to its own size, so a small pop-out and a narrow chat column in the main window look the same. When the chat is less than 480 pixels wide or tall, or 600 at an interface scale of 125%:

- The transcript keeps at least three lines. Requests and queued messages above the composer scroll in their own space, and the composer stays whole. Your queued messages sit right on the composer, and a request or question shows above them, in the main window too. In a very small pop-out an open request uses all but about one of those lines until you answer or hide it. While a notification shows, the transcript keeps room for it instead. Where the request needs more room, the notification shrinks to its title and the first line of its message, then to its title. In the smallest pop-out, with touch and an interface scale of 110% or more, a notification can leave an open request or queue too little room. Dismiss the notification or make the window taller. When you tab from the request into the transcript, the transcript gets its lines back so you can see where you are.
- A request or question that waits for you arrives opened, in a short chat too, so you see what it asks and your choices without a click. It leaves the caret where it is, so you can finish what you are typing. In a short chat, press **Hide** to fold it to one line with the tool and what it asks, and **Review** to open it again. A question's line has **Answer**, and what you typed or chose is still there when you open it again. The next request arrives opened again. The branch summary keeps **Summarize** on its line while it asks, and folds to a line while it summarizes or waits for your custom instructions too. The queued messages fold to a line that says how many wait. When the queue is paused because its first message needs you, the line says that first, as **Needs you** where the whole sentence does not fit. In a very small chat, **Resume** then shows as its icon.
- When a request is open, what it is stays at the top, its decisions stay at the bottom, and the rest of it scrolls between them. What it asks stays at the top too, unless that leaves no room to reach its details. A very long request shows its first three lines there. When you open the queue, it starts at its first message unless a request above it is open too, which then shows first. The queue keeps its heading or its line in view while its messages scroll.
- In a short chat only one request or queue is open at a time. Opening one folds the others to their lines, and a request that arrives folds the open queue. The folded request's line stays in view, and so does the folded queue's line where the chat has room for it, so you can open another card without scrolling. Where the chat has no room for it, the queue's line waits just below the open request. If you opened both while the chat was bigger, the request stays open.
- A question from the agent shows its whole text. If its choices are too long for a drop-down list, each choice shows in full as an option you select. A long list scrolls.
- The slash command list gets shorter and scrolls, so the composer stays whole.
- While you edit a queued message in a short chat, the queue folds to its line and the editing controls take the composer's toolbar.
- Agent notifications show one at a time. A long notification shows its first three lines, and **Show more** shows the rest. **N more behind** brings the next notification to the front. After you use it, a new notification comes to the front when it arrives, unless you are tabbing through or pressing the one in front. Then it comes forward when you leave it.

Menus such as the thinking level, the model list and **+** open inside the window at every size, and a long one scrolls.

When touch is your main input, at any size:

- Message actions such as **Edit from here**, **Fork from here** and **Copy message** stay visible instead of showing on hover. With a mouse, they show on hover and when you tab to them.
- Buttons get a touch-sized area of at least 40 pixels square around them.

## Return to app

Press **Return to app** in the pop-out's header, or run the **Pop out session** shortcut inside it. The pop-out closes and the main window opens the session with its draft, in front of your other apps. If you closed the main window, OpenWaggle opens it again.

Opening the popped-out session in the main window does the same. Click its row in the sidebar, follow a link to it, or pick it in the command palette or the Hive panel.

## Close the pop-out

Close the window, or press `Cmd+W` on macOS or `Ctrl+W` on Windows and Linux. The main window keeps showing what it shows, and the session becomes an ordinary row again. Its run continues. Your draft goes back to the main window, and so does a follow-up you were editing. OpenWaggle waits up to 1.5 seconds for the pop-out to hand the draft over.

`Cmd+W` and `Ctrl+W` are the **Close right panel** shortcut, so rebinding that command moves the key. The [keyboard shortcuts](/docs/getting-started/keyboard-shortcuts#default-shortcuts) page lists the few shortcuts that work in the pop-out.

## Click something the pop-out cannot show

When you click something that needs the main window, the session returns there with that thing open, and the pop-out closes. This covers:

- **Open diff** on a changed-files card, which opens that turn and file.
- A link to a file.
- A Session Summary item that opens a panel or the terminal.
- The running workers in the header, which open the Hive panel with only those workers listed.

A link to another session, Settings or a new session opens in the main window, and the pop-out stays where it is. A fork or a copy you make in the pop-out also opens in the main window.

## Work with the main window closed

Closing the main window leaves the pop-out open, and the run keeps going. You can keep chatting in the pop-out. **Return to app** opens the main window again on the session. A click on the Dock icon on macOS, or starting OpenWaggle a second time, opens the main window on the home screen and leaves the pop-out.

On Windows and Linux, OpenWaggle quits when its last window closes. With the pop-out open, closing the main window doesn't quit the app. If the main window is already closed, closing the pop-out does quit it, and the draft in it is lost. **Return to app** opens the main window first and keeps the draft. Runs go on in the Session Host either way, so only unsent drafts are at risk.

Quitting OpenWaggle, on any system, loses unsent drafts and does not reopen the pop-out at the next launch. The session comes back as an ordinary row.

## Notifications

A popped-out session notifies like any other. It counts as the session on screen only while the pop-out itself has focus, and a session on screen does not notify. With the main window or another app in front, it notifies even though the pop-out is visible, because the pop-out is small and easy to miss. With the main window in front, your **While OpenWaggle is focused** setting applies. A notification plays its sound once, even with both windows open.

Clicking a notification for the popped-out session focuses the pop-out and leaves the session there. Clicking one for any other session opens it in the main window, which OpenWaggle opens again if you closed it. [Notifications](/docs/using-openwaggle/notifications) has the rules for what notifies.

## Archive or delete the session

Archiving or deleting the popped-out session from the sidebar or the Hive panel closes the pop-out and discards its draft. If the session is deleted somewhere else, the pop-out closes as well. If something else archives it, such as the CLI or Hive cleanup, the pop-out stays open with the archived notice and its **Restore** button.

Hive cleanup does not archive a worker while it is popped out, because the pop-out counts as having it open in the app.

## Where the pop-out floats

The pop-out is an ordinary window that asks the system to keep it on top. The table lists what OpenWaggle asks each system for, and how far the pop-out follows you depends on what the system allows. There is no setting to turn staying on top off.

| System | Above other apps | On every desktop | Over full-screen apps |
| --- | --- | --- | --- |
| macOS | Yes | Yes | Yes |
| Windows | Yes | No, it stays on the desktop where it opened | Not tested |
| Linux with X11 | Yes | Yes | Not tested |
| Linux with Wayland | No, it goes behind a window you click | Not tested | No |

On macOS the pop-out is a panel, so it floats without taking OpenWaggle to the front, and you can type in it while another app stays in front. It also shows over a full-screen presentation or a screen share until you close it or return it. On Windows and Linux it has its own taskbar entry, so you can find it when the main window is closed.

On Wayland the window cannot stay on top, so it works like any other window there. It still pops out and returns in the same way.

## Limits

- The pop-out holds a chat only. Diffs, files, the terminal, the Browser preview and the Hive panel are in the main window.
- A Browser preview that a run opens for the popped-out session appears in the main window, and shows when the session comes back. With the main window closed, that call fails.
- No menu bar item opens or closes the pop-out.
- When a run fails before any reply is saved, its error card shows only in the window that was showing the session at that moment. A failed reply's card comes back wherever the session is shown, and **Dismiss** closes it in both windows.

## Related pages

- [Keyboard shortcuts](/docs/getting-started/keyboard-shortcuts) for **Pop out session**.
- [Notifications](/docs/using-openwaggle/notifications) for what notifies and when.
- [Hives and sessions](/docs/using-openwaggle/hives-and-sessions) for Queens and workers.
- [Session Summary](/docs/using-openwaggle/session-summary) for what the pop-out docks at 750 pixels.
