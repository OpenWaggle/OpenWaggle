---
title: "Troubleshooting and recovery"
description: "Fix provider problems, sessions that wait, and missing or mismatched worktrees, and restore an older session database only when you need to."
order: 1
section: "Help"
kind: "guide"
---

Use this page when OpenWaggle stops doing what you expect: a model will not answer, a session sits waiting, a worktree has gone missing, or work seems to continue after you close the app. Start with the problem you can see, and read the error or the pending request before you retry. Restoring an old session database fixes none of these. The last section covers it, for the rare case where an upgrade's database migration is the problem.

## Fix an unavailable provider or model

1. Open **Settings > Connections** and find the provider you selected beside the message box.
2. For an API key provider, expand **API Key Providers** and check its status. Use the pencil icon to enter a key, choose **Test**, then **Save**. Testing a key does not save it.
3. For a provider you sign in to in the browser, expand **OAuth Providers** and check that it says **Connected**. Finish any sign-in steps it shows, or choose **Try again** after an error.
4. Under **Available Models**, turn on the model you want. The model menu beside the message box lists a model only when it is turned on and the provider's current credentials can reach it.
5. Select the model under the provider you connected, and send a short message to test it.

**Configured outside OpenWaggle** means OpenWaggle found credentials in environment variables, cloud credentials or custom provider configuration. You do not need to paste another key to change that status. If the provider belongs to one project, check that you have that project selected.

If the provider is connected but requests still fail, read the error. It usually names the cause: account access, billing, quota, rate limits or the network. Signing in does not give you access to every model. See [Providers and models](/docs/providers/overview), [API key authentication](/docs/providers/api-key-auth) and [Browser sign-in](/docs/providers/oauth-auth).

### Provider credentials expired

If a run ends with **Provider credentials expired**, renew the credentials and send your message again. For Amazon Bedrock with an AWS SSO profile, run `aws sso login` for that profile. For a provider you signed in to in the browser, sign in again in **Settings > Connections**.

When an Amazon Bedrock request fails on expired credentials, OpenWaggle tries it once more after 2 seconds before it ends the run. That way a token another request refreshed in the meantime still works. The retry reads your AWS credentials and config files again, so temporary keys that a login tool such as saml2aws replaced while OpenWaggle was running work without a restart. If AWS refuses an access key you have already replaced, for example after a key rotation, that request fails and your next message uses the new key.

### Rate limited by the provider

A provider that gets too many requests at once refuses some of them for a while and usually says how long to wait. OpenWaggle waits that long before it retries, and the status row under the reply counts down: **Rate limited by Anthropic, retrying in 7 min 40 s…**. Your other sessions on the same provider, including the workers of a Hive, hold their next request until the wait is over instead of being refused too. Their row reads **Rate limited by Anthropic, continuing in 23 s…**. **Stop** ends the wait.

OpenWaggle waits up to 15 minutes this way. A rate limit that asks for a longer wait is a usage limit, and the run stops and waits for you with the same card as a used-up plan, such as **Anthropic usage limit reached: resets in ~65 h (Fri 12:59).** See [When a usage limit or your credits run out](/docs/providers/overview#when-a-usage-limit-or-your-credits-run-out). Empty credits stop the run with that card too. Any other error that asks for a wait over 15 minutes ends the run, followed by a line such as **Anthropic asked to wait until Fri 12:59 before the next request.** OpenWaggle never retries an empty credit balance or a rejected key by itself. Add credits, or fix the key in **Settings > Connections**.

### The connection to the provider dropped

A run that ends with **The connection to the provider dropped** reached the provider, but the connection closed or stopped answering before the reply finished. This usually follows a network change, such as your computer waking from sleep or a VPN reconnecting, or a provider that is slow to answer. OpenWaggle retries the request on a new connection first and shows the error only when every retry failed. Send your message again. If it keeps happening while a model thinks for a long time before it answers, raise `httpIdleTimeoutMs` in Pi's global `settings.json` (see [Data locations](/docs/reference/data-locations)). It defaults to 300000, which is 5 minutes.

### The provider's response was damaged on the way

A run that ends with **The provider's response was damaged on the way** lost part of the provider's reply in transit. The reply failed its encryption check, so OpenWaggle discarded it. This usually follows a network change, such as your computer waking from sleep or a VPN reconnecting, or software that inspects HTTPS traffic. OpenWaggle retries the request on a new connection first, with the same automatic retries it uses for other network errors, and shows the error only when every retry failed. Send your message again. If it keeps happening on one network, check your VPN, proxy or security software.

## Answer a session that is waiting

Open the session and look above the message box for **Waiting for you** or an approval request. The agent may need an answer, a choice or your permission before it can go on.

Read the request and answer it there. For a protected action, **Allow once** lets it go ahead and **Continue without** declines it. Don't switch to full access just to get rid of a request you have not understood. See [Approvals and permissions](/docs/configuration/approvals-permissions).

Your message may be in the follow-up queue, waiting for the current work to finish. When the agent ends a run, OpenWaggle takes a moment to save it and shows **Finishing…** in place of the stop button. A message you send then waits in the queue and starts as soon as the run is saved.

When a run fails or you stop it, the follow-ups already queued pause, and the queue says why. A message you send after that counts as a retry and runs normally. The earlier follow-ups stay paused until you choose **Resume**, so look at any item that needs attention first. Sending the same task again and again can queue duplicate work. See [Conversations and tools](/docs/using-openwaggle/chat-and-tools).

## Recover a missing worktree

If the worktree of an existing session was deleted, OpenWaggle stops new messages in that session and offers two choices:

- **Recreate worktree** checks out the session's branch in a new worktree. Commits on that branch come back, but uncommitted files deleted with the old folder do not.
- **Use current checkout** moves the session to the project folder you opened. The agent's next edits change that checkout, so check its branch and uncommitted work first.

![The notice above the message box saying the session's worktree no longer exists, with Recreate worktree and Use current checkout buttons](/screenshots/missing-worktree.png)

If OpenWaggle could not create the worktree for a new session, open **More details** on the **Worktree setup failed** card. Fix the Git problem it reports and choose **Retry**. **Cancel** puts your message back in the draft. **Work locally** sends it again in the current checkout instead.

These choices change where the session works. Restoring the session database never brings back deleted files. See [Projects and worktrees](/docs/developer-workflow/projects-and-worktrees#recover-a-missing-worktree) for what a recreated worktree keeps.

## Fix a worktree that no longer matches its preparation

Each managed worktree records the folder it was prepared in. If a different folder is at that path now, new messages and project actions in the session fail with "This worktree no longer matches its saved preparation". The message gives the path. When a different folder is there, it also gives the inode and creation time of both folders.

OpenWaggle 1.0.0-beta.21 and earlier could also show this error after you restarted a Mac, when nothing had changed. If you see it right after a restart, update to a version newer than 1.0.0-beta.21 and try again before you delete anything. If you have not moved or replaced the folder and no newer version is out yet, leave the folder where it is. The worktree has not changed.

Otherwise, fix it like this:

1. If the original folder still exists somewhere else, put it back at that path in place of the folder there now, and send your message again.
2. If it does not, commit or copy out any changes you want to keep from the folder at that path, then delete the folder. Don't just move it, because a moved copy of a worktree still uses the Git data that **Recreate worktree** reuses.
3. Reopen the session and choose **Recreate worktree** or **Use current checkout**, as for a missing worktree.

The error "This worktree cannot be checked against its saved preparation" has two causes. If the message says the folder could not be read, fix the permissions of that folder or the folders above it and send your message again. Don't delete it. Otherwise the preparation never recorded this folder, so follow steps 2 and 3. If the app stopped while it was creating the worktree, versions newer than 1.0.0-beta.24 record the folder on your next message or project action instead of showing this error. A worktree an earlier version left in that state still needs steps 2 and 3.

For a worktree no session uses any more, **Remove** in **Settings > Worktrees** works as usual if no cleanup was set up when the worktree was prepared. If one was, **Settings > Worktrees** explains why that cleanup cannot run and offers **Delete anyway**. For a session's own worktree, follow the steps above.

## Check on work after closing the app

Closing or restarting the desktop window does not stop agent work. The Session Host, OpenWaggle's background service, keeps it running. Reopen the app and select the session to see how it is going.

The Session Host runs agent runs, managed project actions and terminal shells. Browser previews belong to the desktop app. Quitting the app stops its previews and asks the Session Host to stop the terminals:

```mermaid
flowchart LR
  subgraph desktop["Desktop app: stops when you quit"]
    preview["Browser previews"]
  end
  subgraph host["Session Host: runs while it has work"]
    runs["Agent runs"]
    actions["Managed project actions"]
    term["Interactive terminal shells"]
  end
  desktop <-->|"reconnects when you reopen the app"| host
```

If the app closes without quitting, the Session Host keeps the terminal shells for 10 minutes, so a reopened app finds them still running.

When no desktop app or other client is connected and no work is left, the Session Host exits after 5 minutes by default. An enabled scheduled task keeps it running.

To stop work, click the square **Cancel** button beside the message box and wait until the run has stopped. Check the last tool results and file changes before you ask the agent to carry on. Cancelling cannot undo edits already made, or take back a request already sent to an outside service.

Quitting the desktop window does not stop the Session Host. The database recovery commands below need the database to themselves, so they refuse to run while another process holds it. Don't delete ownership files or force access to get past that.

## When the app cannot reach the Session Host

If the Session Host stops or cannot start, the desktop app keeps trying to reach it and starts a new one as soon as it can. Until then, another process can hold your profile, for example a Session Host that is still shutting down.

When the app has not reached the Session Host for 5 seconds, a card at the top right of the window says **OpenWaggle can't reach its Session Host. Reconnecting…**. It goes away by itself once the Session Host answers. If you close it before that, it comes back the next time the app loses the Session Host. A Session Host that stops for an update and comes straight back does not show it. A Session Host that is stopping still answers, so it shows no card, and the actions it refuses say that it is stopping.

If the Session Host exits while a session is running, that session stops showing **Working**. Its sidebar row shows it as interrupted, and the conversation shows **Run interrupted** with "The Session Host stopped before this run finished." When a Session Host starts again, it records the run as interrupted, and its own **Run interrupted** card replaces the first one with the same words. The card says the same when the app was open but noticed the exit only after a new Session Host had started. For a run that stopped while the app was closed, the card says that OpenWaggle closed before the run finished. On macOS and Linux the new Session Host also stops each `bash` tool call that was still running when the old Session Host exited, such as a `sleep` or a test run, with the processes the call started. It also stops the MCP servers the old Session Host started and the commands it was running for itself, such as an extension build or a browser download. A process that a finished call left running in the background keeps running, as it would with the old Session Host, and so does one left by a call whose shell had already exited, because the new Session Host can no longer tell its processes from unrelated ones. On Windows the processes of an unfinished call can keep running, so end them in Task Manager. The Session Host's terminals and project actions end when it exits, but a process started from one of them that ignores the hang-up, such as one started with `nohup`, keeps running, because that is how you keep a process running after its terminal closes. A Session Host that stops responding without exiting keeps its sessions showing **Working**, because the app cannot tell it from one that is busy. To get out of that, [restart the Session Host](#restart-the-session-host).

A message you send while the app cannot reach the Session Host waits up to 30 seconds for it. If no Session Host answers in that time, OpenWaggle shows "The Session Host could not be reached, so your message was not sent." and puts the message back in the message box. Send it again once the app reaches the Session Host. Other actions wait the same 30 seconds and then say that the Session Host could not be reached.

A Session Host that stops responding without exiting never answers the app's connection, so the message never goes out. After 10 seconds, OpenWaggle shows "The Session Host could not be reached, so your message was not sent." and puts the message back in the message box.

If the message went out and the Session Host then stops answering for 10 seconds, or the connection drops and no Session Host comes back within 30 seconds, OpenWaggle shows "The Session Host did not answer, so your message may not have been sent." It puts the message back in the message box. The conversation shows the message only once the Session Host confirms it. The card has no **Retry** button, because the message may already have arrived. Once the Session Host answers again, check whether the message is in the conversation before you send it again. If the connection drops after you steer a queued message, and no Session Host comes back within 30 seconds, a notice says the message may not have steered the run. Check the conversation and the queue before you steer again.

On macOS and Linux, the app notices when a Session Host it started exits before it is ready, for example because another Session Host holds your profile. It starts a new one as soon as your profile is free. On Windows the app cannot see that exit, so it can take up to 15 minutes before it starts another Session Host.

## Restart the Session Host

On macOS the Session Host can outlive the login it started in, for example when macOS ends your login after its window server crashes, and you log in again. That Session Host is stale. It still runs your sessions, but it can no longer look up your user, so git, GitHub and your stored accounts fail in its runs.

When the app finds a stale Session Host, a card at the top right of the main window says **OpenWaggle's Session Host still belongs to a login that ended, so git, GitHub and your accounts won't work.** It lies over the app and moves nothing. If you close it, it stays closed until you reopen the app or a later Session Host is stale, and **Settings > General > Session Host** still says so. The app checks each time it connects to a Session Host: when it starts, and when it reconnects to a new one. It shows nothing when it cannot tell, and it never checks on Windows or Linux. OpenWaggle never restarts the Session Host by itself.

Choose **Restart Session Host** on the card. The same action is **Restart Session Host…** in the **OpenWaggle** menu on macOS, and **Restart** in **Settings > General > Session Host** on every system. In a terminal, run `openwaggle host restart`, described in [host restart](/docs/developer-workflow/command-line#host-restart). You can restart a Session Host that is not stale too, for example one that stopped responding.

1. With no active run, the restart begins at once. Otherwise OpenWaggle says how many runs will stop, and you choose **Restart now** or **Cancel**. When the Session Host does not answer, OpenWaggle cannot count its runs and says so.
2. The Session Host stops its runs and gets 10 seconds to finish its other work. Meanwhile the card's button reads **Restarting Session Host…** and does nothing when pressed.
3. If the process is still there 20 seconds after it was asked to stop, OpenWaggle ends it. It does that only when it can prove that the process is your profile's Session Host.
4. A new Session Host starts from your current login, and the app reconnects to it. The card goes away once the new Session Host answers.

If the restart fails, the card or the Settings row says why and what to do next, for example the command that finds the old process when OpenWaggle could not prove it was the Session Host. After a restart from the menu, a message box says it. The menu shows nothing when a restart succeeds; the Settings row does.

### What a restart leaves

Nothing resumes by itself. Sessions, worktrees and workers stay where they were.

- A run the restart stopped shows **Stopped by the Session Host restart** under its turn. Follow-ups queued behind it pause until you choose **Resume**.
- A worker's run stops like any other. It waits until you or its parent sends it something.
- Interactive terminals and project actions end with the old Session Host. Each terminal pane keeps its output and shows **Shell exited** with **Restart**.

### When OpenWaggle had to end the process

A Session Host that OpenWaggle ended had no time to save its runs. Each run it still had shows **Run interrupted** with "The Session Host stopped before this run finished.", as when a Session Host exits on its own, and the follow-ups queued behind it pause. If it had terminals open, the **Desktop tools are paused** card can appear, because OpenWaggle cannot tell whether a process started from them still runs. See the next section.

## Archive a session when desktop tools are paused

If archiving a session fails, and a card at the top right says **Desktop tools are paused**, terminals may still be running from before OpenWaggle stopped unexpectedly, or the last window closed without confirming that its previews had stopped. Archiving then fails with "Terminals of this session may still be running" or "An attached OpenWaggle desktop is required". Check that nothing you started from those terminals is still running, then choose **Recover desktop tools** on the card. See [Recover after the app closes](/docs/developer-workflow/built-in-terminal#recover-after-the-app-closes).

## Collect details before asking for help

Copy the error message, and note the provider, model, project and working folder you were using. [Data and file locations](/docs/reference/data-locations#logs) says where the logs are. Check logs for secrets and private code before you share them. For a problem with an MCP server, see [When something fails](/docs/configuration/mcp#when-something-fails).

## Recover an older session database

When an upgrade moved your sessions out of the older `openwaggle.db` database, OpenWaggle kept a recovery copy of it. The commands below inspect, restore or delete that copy. They do not undo an agent's mistake, a failed request, or changes to project files.

Restoring puts the older copy in place of your current session history. Sessions, and changes to sessions, made after the migration disappear from the restored history. So check the recovery status first, and don't restore just because a model request failed.

### Inspect the recovery copy

Run this in your terminal:

```sh
openwaggle recovery status --json
```

It shows the paths, sizes and dates of the active database and the recovery copy, and whether the active database's schema is compatible. Checking the status does not start the Session Host. A fresh install may have no recovery copy.

`legacy` in the result lists old database files left at the top of the app data folder: `openwaggle.db` and `session-host.sqlite`. Current versions write neither. A file with `"empty": true` is 0 bytes and holds nothing, and restoring and upgrading treat it as missing. An `openwaggle.db` that holds data blocks restoring until you move it somewhere else.

Save the result and back up important work before you decide to restore. The recovery copy is not a backup of your Git checkout or your worktrees.

### Restore the recovery copy

1. Let agent work finish, and quit every OpenWaggle window.
2. Make sure the Session Host has stopped. Closing a window alone may leave work running.
3. Once you accept losing newer session history, run:

```sh
openwaggle recovery restore-pre-cutover --yes --json
```

The command needs the database to itself. If it reports that another process holds it, stop the remaining OpenWaggle work or clients and try again. Don't delete lock or ownership files to force it.

Before it replaces anything, OpenWaggle saves the current database under a name with the date and time. It first removes an empty `openwaggle.db` that is in the way. Then it migrates the recovery copy again. If restoring fails, it puts the current database back.

OpenWaggle never restores the recovery copy on its own, whether after a crash, a failed agent request or a validation error.

### Delete the recovery copy

Delete the copy only after you have checked that your migrated history is right and you no longer need it. Stop the Session Host first, then run:

```sh
openwaggle recovery delete-pre-cutover --yes --json
```

This deletes the recovery copy for good, and reports the path and size it removed. Normal use of the app never needs it.

### What the upgrade keeps

The one-time migration builds a new database beside the old one. It keeps the IDs of sessions and transcripts, rebuilds which working folder each session uses and the text search index, and checks the result before it switches over. If the migration fails or is cancelled, the old database stays as it was, and OpenWaggle never opens a half-built new one.

After a successful migration, OpenWaggle uses `session-host/session-host.sqlite` in the app data folder. The recovery copy is `session-host/pre-cutover-openwaggle.sqlite` in the same folder. Normal use never reads or writes it, and a record of the migration stops the upgrade from running again.

Search by meaning needs a second index that builds in the background. It can show `preparing` or `failed` while text search keeps working.

It also needs the session search model, which OpenWaggle downloads on first use ([The session search model](/docs/configuration/security-privacy#the-session-search-model)). Until the model arrives, readiness is `preparing` while its `model.state` is `missing` or `downloading`, and `unavailable` while it is `offline` or `failed` and waiting to try again, unless the index already reports `failed` or `unavailable`. Search falls back to matching words in the meantime. Hybrid search, which combines the two, uses text search alone until enough of that index is ready. After a restart, OpenWaggle carries on building the index without running the database migration again.

### Command errors

With `--json`, a result goes to standard output in the same envelope as the [Hive CLI](/docs/developer-workflow/hive-cli#error-kinds-and-exit-codes), such as `{"schemaVersion":1,"type":"response","command":"recovery status","result":...}`. A failure goes to standard error in this shape:

```json
{"schemaVersion":1,"type":"error","error":{"kind":"usage","message":"..."}}
```

Failures include invalid options, a missing `--yes`, another process holding the database, and file or migration errors. Without `--json`, a failure prints `error [<kind>]: <message>`. Usage errors, including a missing `--yes`, exit with code `2`. Other failures exit with the code of their kind, `1` for most. Read the message before you retry, especially when it names a database or recovery path.
