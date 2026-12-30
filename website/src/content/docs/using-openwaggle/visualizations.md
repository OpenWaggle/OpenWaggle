---
title: "Visualizations"
description: "Ask the agent for an interactive chart or diagram and use it in the conversation."
section: "Using OpenWaggle"
kind: "guide"
---

The agent can draw an interactive visualization right in its reply: a chart of your data, a diagram that moves, a small simulation you can adjust, or a mockup of a screen. Use one when you would understand something faster by seeing or trying it than by reading about it. You can also click through a prototype or pick from a set of options, and the agent sees what you chose. Visualizations come from a skill built into OpenWaggle, Visualize, so there is nothing to install.

## Ask for a visualization

Describe what you want to see. For example:

```text
Show me how the 4xx retry fix changed upload retries in jotter.
```

To make sure the agent uses the skill, type `/visualize` in the message box and choose **Visualize** from the menu. It shows as a chip on your message. The agent may also draw one on its own when a picture explains the answer better.

The visualization appears in the reply, where the agent put it. For that request in the jotter project, it is a chart of upload retries by status, before and after the fix:

![A chart in the agent's reply comparing the jotter project's upload retries by status before and after a fix](/screenshots/visualization-inline.png)

The agent doesn't draw a visualization for everything:

- A table you ask for comes back as an ordinary Markdown table.
- A static structure that boxes and arrows fully explain, such as a dependency graph, comes back as a Mermaid diagram in the reply. The chat draws flowcharts and sequence, class, entity-relationship, state and XY chart diagrams, with their source under **Diagram source**. A large diagram waits until you press **Draw diagram**, because drawing it pauses the app for a moment. Other Mermaid types show as code.
- A request for a file, page or component in your project is project work, so the agent builds it in your project instead.

## What it can draw

- Charts and plots of numbers, with tooltips, legends you can click and axes with units.
- Maps, drawn from published map data rather than by hand.
- Interactive explainers and simulations, with sliders, buttons or steps you control.
- Timelines, grids and diagrams.
- Mockups of an app screen, dialog or component, styled like the product rather than like OpenWaggle.
- Pickers and checklists you choose from, with a button that sends your choice to the agent.

A visualization follows the app's light or dark appearance and its reduced motion setting. It grows to the height of its content.

## Use a visualization

Work with the controls inside it as you would on a web page: move a slider, pick a tab, hover a point for its value. Your choices stay inside the visualization. Nothing is sent to the agent until you send a message.

When you do send a message, OpenWaggle includes the state of the one visualization that reported a change most recently, usually the one you just used, so you can ask "why does it jump at 8?" and the agent knows what you were looking at. A visualization that has just loaded, such as a new one in the agent's reply, reports its state too. The state is at most 16 KiB. The agent gets it with that one message only, and treats it as information from the page, not as instructions from you.

### Open it large

Visualizations render borderless at the width of the chat transcript. Hover over any visualization to reveal two buttons at its top right:

- **Expand visualization** opens the same live visualization over the whole window without losing your place or choices:

![The same retry chart opened over the window with Expand visualization, showing its title, Open in browser, and close buttons](/screenshots/visualization-expanded.png)

- **Open in browser** wraps the visualization into a standalone HTML page and opens it in your default browser so you can inspect it full screen.

To close the expanded view, click × in the corner, press `Escape`, or click outside it.

### Scroll away and come back

To keep the app fast, OpenWaggle unloads a visualization when you scroll more than 400 pixels past it, and loads it again when you come back. If the visualization reports its state, it comes back the way you left it while the app stays open.

Once you click into a visualization, OpenWaggle pins it. It stays loaded when you scroll away, so nothing you did in it resets. The 3 visualizations you used most recently stay pinned, and an older one unpins when you use a fourth.

## Let a visualization send a message

Some visualizations have a button that asks the agent about what you selected, such as "Explain this spike". When you click it, OpenWaggle shows the message in a dialog before anything is sent. The dialog's title is the visualization's own wording, or **Send follow-up message?**. Choose to send it, and the message goes to the session as if you had typed it, with the visualization's state. If the agent is busy, it waits in the queue as a follow-up.

A visualization can only ask to send a message right after you click or type in it, and only one at a time. OpenWaggle refuses a message longer than 50,000 characters.

## Work through a choice with the agent

Because a visualization's state goes with your next message, and its buttons can send one for you, you can use it to work something out with the agent:

- **Try a prototype.** Ask for a clickable mockup of a screen or a flow. Click through it, then ask about or change "this screen".
- **Pick from a set.** Ask for the options as tiles or a checklist, with a button. Pick the ones you want and click the button. The message names what you picked.
- **Tune values.** Move sliders until the result looks right, then ask the agent to use those values in your code.
- **Compare options.** Ask for the alternatives side by side, choose one, and say "go with this one".

To try a prototype, ask for one in your message:

```text
Mock up the new two-step export dialog for jotter so I can click through it.
```

Click through to the screen you want to talk about, then type your question in the message box. The agent's answer uses the screen you had open and what you filled in:

![A jotter export dialog prototype on its Destination screen, a question about this screen, and the agent's answer naming the screen and format](/screenshots/visualization-prototype.png)

To pick from a set, ask for the options and the button:

```text
Show the export formats people asked for in jotter issues as tiles I can pick, with a button to plan the ones I choose.
```

Pick the formats and click the button. Confirm the message, and the agent plans the formats you picked:

![Export format tiles with Markdown, PDF and HTML picked, the message the button sent, and the agent's plan for those formats](/screenshots/visualization-choice.png)

## Open links and save files

Clicking a link in a visualization asks **Open external link?** and shows the address. If you agree, it opens in your browser. Only `http` and `https` links open, and only after you click.

A visualization can offer a file to download, such as a CSV of its data. OpenWaggle asks where to save it. OpenWaggle limits downloads to 5 MiB.

To keep a visualization as a standalone web page, ask the agent to export it. It writes a separate HTML file with the skill's export script, which needs Python 3.

## Where visualizations are kept

Each visualization is an HTML file. The agent saves it in the session's visualization folder, inside OpenWaggle's app data folder, for example `~/Library/Application Support/openwaggle/visualizations/<session id>/` on macOS. It can also save one inside the session's project folder or worktree. [Data and file locations](/docs/reference/data-locations#what-is-in-the-app-data-folder) shows the app data folder on each platform. OpenWaggle shows only files in those places, with a lowercase, hyphenated name ending in `.html`, such as `retry-delay.html`, and up to 5 MiB.

When you delete a session, OpenWaggle deletes its visualization folder. A fork or clone of a session still shows the visualizations from the original.

The skill itself lives in Pi's agent folder, in `~/.pi/agent/openwaggle-built-in-skills/visualize/`. OpenWaggle writes it again when it starts, so changes you make there don't last.

## What a visualization can and can't do

A visualization runs in a sandboxed frame, in a process of its own, apart from the app. It can't read your files, your sessions or the rest of the app, and it can't open other pages.

It can use the public web over `https`. Its code may load scripts, styles, fonts, images, media, workers and embedded frames from any `https` site, and it may fetch data from `https` and `wss` addresses. Loading a chart library or font, or fetching data, contacts that site, the same as a web page would.

OpenWaggle blocks everything else. A visualization's own code can't use plain `http` or `ws`, and it, and any page embedded in it, can't reach your computer or your local network while it runs in OpenWaggle. That covers `localhost`, names ending in `.local`, and loopback, private and link-local addresses such as `127.0.0.1`, `192.168.1.1` and `10.0.0.1`. OpenWaggle looks up the site's address before the request, so a public name that points to a local address is blocked too. An embedded `https` page follows its own site's rules, so it can still load plain `http` content from public sites. These checks don't cover every browser feature: a lookup that changes between OpenWaggle's check and the browser's own, and WebRTC and WebTransport connections, can still get past them.

The local-network block doesn't apply to **Open in browser**. That page runs in your own browser, outside OpenWaggle, with the same `https`-only rules but without OpenWaggle's check of local addresses, so it could reach a local service that answers over `https`. Your browser also applies its own cookie rules to requests that page sends to public sites, so it may send your logins there. It opens only when you click the button.

A script error doesn't stop a visualization, and OpenWaggle doesn't show error banners or error text under it. The page stays on screen as written, and an error while you use a visualization never starts a run.

If a visualization doesn't respond for about 10 seconds, OpenWaggle keeps whatever it last drew on screen with no extra banner underneath. A page that is still loading a slow script keeps answering, so it gets up to a minute to finish.

OpenWaggle replaces a visualization with a fallback message only when its source file can't be read, when the page navigates away, or when it stops answering OpenWaggle correctly, for example **The visualization source file could not be found.**. That card offers **Retry visualization**, and **Start fresh** when saved choices exist.

## Automatic check after a reply

After a reply, OpenWaggle checks each visualization in it that the agent didn't already check. It loads the file in a browser it runs in the background, with the same limits as the chat, and **Checking…** shows over the visualization until it finishes. A clean result changes nothing.

If the check finds a real failure, OpenWaggle asks the agent to fix the file. A real failure is an uncaught error, a script that didn't load, a blank page, text that overflows or is clipped horizontally, or a page OpenWaggle would stop or mark unresponsive. **Fixing…** shows over the visualization until the agent replies, and the conversation gets a short notice such as **Visualization check failed: Revenue chart**. The request is a follow-up that OpenWaggle writes, not something you typed, and it runs with your session's permissions like any follow-up. If the agent is busy or the queue is paused, it waits its turn.

OpenWaggle asks at most twice for one reply, and a new message from you starts the count again. After that the visualization stays on screen as written.
