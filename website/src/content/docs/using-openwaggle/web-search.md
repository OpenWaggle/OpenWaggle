---
title: "Web search"
description: "Let the agent look things up and read web pages, choose the search service, and see where your question goes."
order: 10
section: "Using OpenWaggle"
kind: "guide"
---

Web search lets the agent look something up and read the pages it finds. It is on in every chat and every session in a project until you turn it off, and it needs no key. The agent decides when a search helps, and each search shows as a line in the conversation.

## Know where your question goes

Each search sends the agent's question to a search service. The agent writes that question from your conversation, so it can contain details you gave it. With **Automatic**, the default, the service is OpenAI's own search when the session's model runs on a ChatGPT sign-in. Otherwise it is Exa, and DuckDuckGo when Exa is at its limit or down. An OpenAI model on an API key or on Azure starts with Exa too, since on those accounts each OpenAI search costs extra. If you add a key for OpenAI, **OpenAI** joins **Order for Automatic**, and **Automatic** then tries it only at its place in that order, whatever the model. The line in the conversation names the service that answered, for example **Searched the web with Exa**.

Your computer fetches the pages the agent reads, so those sites see your IP address, as they would in your browser. Some settings under **Advanced** send more to other services. They are described in [Change the advanced settings](#change-the-advanced-settings).

Web search is not a protected action. The agent searches and reads pages without asking you, in **Ask for Approval** as in **YOLO**.

## Choose a service

Open **Settings > Web search**. Under **Search with**, keep **Automatic** or pick one service. The list starts with the common ones, and the button below it, such as **21 more services**, shows the rest.

A service that needs a key can't be picked until you add one. Exa works without a key, up to a limit, and DuckDuckGo, AnySearch and Keenable take no key. DuckDuckGo answers a program that searches too often with a robot check instead of results. OpenWaggle sends it at most 10 searches in 10 minutes, and after a robot check waits at least 30 minutes before it tries DuckDuckGo again. To add a key, choose **Add key** beside the service, paste the key and choose **Save**. The row then shows **Key saved**, and **Remove** deletes the key. OpenWaggle never shows a saved key again. It keeps keys encrypted, like MCP secrets, in `web-search-keys.host.json` in the [app data folder](/docs/reference/data-locations#what-is-in-the-app-data-folder).

A change applies from the next message, in every session.

If you use `pi-web-access` with the `pi` command, OpenWaggle ignores its `web-search.json` and environment variables such as `EXA_API_KEY`, and doesn't load that copy of the package. Set it up here instead.

## When a service reaches its limit

Exa's free use has a limit, and Exa does not publish the number. With **Automatic**, when a service reaches its limit, is down or can't be reached, OpenWaggle tries the next one in **Order for Automatic**, under **Advanced**. At first that order is Exa, then DuckDuckGo. A free service you gave no key, such as Exa or DuckDuckGo, hands the search on whatever went wrong. Any other service ends the search with its error when it refuses the search, for example because its key is wrong, so that you can fix it. A service you picked yourself under **Search with** has no next one.

When no service is left, the search line says so, for example **Exa and DuckDuckGo reached their free limit**. The agent then searches in the [browser preview](/docs/developer-workflow/browser-preview) and tells you once that it did, and that adding a key or another service avoids it. That works, but it is slower. If you turned off **Let agents open and drive the preview browser** in **Settings > Browser**, the agent tells you that the service reached its limit instead.

To avoid the limit, add a key for Exa, or add a key for another service and keep it checked under **Order for Automatic**.

## Turn web search off

Turn off the switch at the top of **Settings > Web search**. From the next message, no session gets the web search tools. The agent can still open pages in the browser preview if you let it, and its shell commands, such as `curl`, can still reach the network.

## Change the advanced settings

**Advanced**, at the bottom of **Settings > Web search**, holds the settings most people never need.

| Setting | What it does |
| --- | --- |
| **Order for Automatic** | The services **Automatic** tries, in order. Check a service to use it and move it with the arrows. A service you add a key for, or your own service, joins checked, above the services at the end of the list that take no key. A free one joins unchecked. At first Exa and DuckDuckGo are checked, in that order. |
| **Your own search service** | **Add service** adds a service by name and `https://` address. |
| **PDFs** | Where a PDF is turned into text. **Read on this computer**, the default, sends it nowhere. **Datalab (needs a key)** and **Gemini (needs a key)** send it to that service, once its key is saved. |
| **Pages that refuse a visit** | Lets a hosted reader fetch a page that blocks a direct visit. The page's address goes to that service. Off by default. |
| **GitHub links** | Clones the repository to read its files, instead of reading the web page. On by default. |
| **YouTube and video** | Has Gemini answer questions about a video. On by default, but it works only when Gemini has a key or **Browser sign-in for Gemini** is on. |
| **Browser sign-in for Gemini** | Uses the Google sign-in in your browser instead of a key. It reads that browser's cookies. Off by default. |
| **Summaries** | Has a small model summarize results before the agent reads them. It uses your model's credits. Off by default. |

Your own search service needs a name, which OpenWaggle cuts to 40 characters, and an `https://` address without a query string. It gets each question as the `GET` parameters `q` and `count`, and must return JSON with a `results` list whose items have `title`, `url` and `snippet`.
