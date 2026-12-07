---
status: accepted
---

# OpenWaggle Portal is a closed hosted service that introduces clients to Environments

Date: 2026-12-07

Direct addresses, Tailscale and SSH (ADR 0080) all ask the person to set something up. The goal is that someone signs in on each computer and it works from any network. That needs a service both ends can reach, so this ADR adds one, OpenWaggle Portal. The project has no budget to match T3 Code's, so Portal is designed around two limits: it cannot read what passes through it, and its bill has a ceiling.

## Decision

- **What it does.** A person signs in to the same OpenWaggle account on each Environment and each client. Portal introduces a client to an Environment. The two connect directly when the network allows and through Portal's relay when it does not. Either way the connection is sealed between the two ends, so Portal and its relay carry data they cannot read.
- **Client approval.** Signing in is not enough to reach an Environment. Each new device is approved once, and the setting is on by default. Portal alone admits no client.
- **Sign-in** is GitHub, Google, or a code sent by email. There are no passwords. Passkeys can be added later. A computer with no browser signs in with a printed link and code.
- **What it holds.** The account (email and sign-in method), its Environments (identity, public key, Environment name, online state) and its signed-in devices (public key and label). Nothing about projects, Sessions or activity reaches it unsealed, and it keeps no connection history. Deleting the account deletes all of it and tells each Environment to drop its link.
- **Service statistics carry no account.** Versions, platform, the route used, success or failure, timings and relay load are kept as daily totals under the rule Usage statistics follow (ADR 0044), and are never joined to an account or to Usage statistics. The one per-account figure is the relay data total that limits need. Help for one person comes from a diagnostic report they read and choose to send.
- **Closed source, run only by the project.** Portal's code lives outside this repository and has no self-hosted form. The app's side of it, including the sealing, stays in the open app, so anyone can check that Portal cannot read traffic. Someone who cannot use a third party's service uses a direct, Tailscale or SSH route, none of which involve Portal.
- **Every account has a Portal plan.** "Free" is the only plan at launch. Its starting limits are 3 Environments, 5 GB of relay data a month at full speed and 2 relayed connections at a time. Clients and direct connections are not limited. Past the Relay allowance the relay slows to a speed that still carries conversations and terminals. It does not cut off.
- **A Relay ceiling bounds the bill.** The project sets the most relay data Portal carries in a month. When it is reached, the relay slows for Free accounts until the month ends. The ceiling starts at 1,000 GB, which is the free monthly allowance of the relay service the numbers were priced against, so the relay bill starts at zero.
- **Limits are settings on Portal.** The app reads plan limits, the ceiling and the slow-down speed from Portal. None is built into the app, so changing one needs no release, and a paid plan is a new plan plus a payments provider.
- **The relay is the last route tried**, and a relayed connection moves to a direct one as soon as it can. New sign-ups can be paused behind a waiting list.
- **The paid plan has a trigger.** When relay use passes 60% of the ceiling two months running, the paid plan gets built. Its contents are a separate decision.
- **The hosted site** serves the browser client (ADR 0080). It is weaker than the signed desktop app, because a compromised site could misuse a device that is already approved. It needs its own hardening.

## Considered Options

- **Carrying all traffic through the service.** Rejected. It would make the bill grow with every byte and put the service in the path of every connection.
- **Trusting the route's encryption, as T3 Connect does.** Rejected. Its tunnels end TLS at a third party. A service that holds people's code and terminals should have nothing to hand over.
- **Open source under AGPL-3.0 with a setting for the Portal address.** Rejected by the maintainer, who keeps the service closed for the reason the app is GPL: holding the rights comes before adoption (ADR 0067).
- **A short per-account connection log for support.** Rejected. Anything stored beside an account is personal data, and it would show when someone works and from where.
- **No limits until costs force them.** Rejected. A limit added later is something taken away, and the relay needs a cap against misuse regardless, since sealed traffic cannot be told apart from a free tunnel.

## Consequences

- The relay prices behind the starting numbers are Cloudflare's as published on 2026-12-07: 0.05 USD per GB with the first 1,000 GB a month free. A full Free allowance then costs at most 0.25 USD a month. The provider is chosen and the prices re-checked at stage 4. Hosting, sign-in emails and the domain are not priced yet.
- The sealing layer needs an outside security review before Portal ships, and the privacy notice needs the legal review ADR 0046 already schedules.
- Support is slower. Nobody at the project can look at one person's setup.
- Portal sees Environment names. A computer named after a client or a project reveals that, and the docs say so.
- ADR 0062 kept push notifications out of v1 because they need a hosted relay. Portal is that relay. Phone notifications arrive in stage 5, with their text sealed for the device. A browser client installed to the home screen can receive Web Push from its Environment without Portal.
- "OpenWaggle Cloud" stays reserved for hosted Environments, where agents would run on machines the project provides. Portal never runs agents.
- Portal lives under `openwaggle.ai`, which the Project Owner owns, on an origin of its own (`portal.openwaggle.ai`). It never shares an origin with the website or the Usage statistics endpoint, because a browser keeps a device's keys per origin and a flaw in a docs page must not reach them.
- "OpenWaggle" is not a registered trademark yet. The Portal name is checked and registered together with it.
