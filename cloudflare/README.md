# ECG Replay Lab on Cloudflare

[Wrist replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=wrist) opens three synchronized views at the first stale wrist packet. Select **QNX IPC** to compare two recorded monitor builds, or **Compare C tests** to try eight packet guards. Both comparisons work offline after you save the lab. [Reproduce the recordings and export JUnit](../docs/SENSOR-LAB.md).

[Organ replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab) plays five recorded QNX runs. It checks the bundled circulation and ventilation files in the browser. Users can scan for stale samples, reopen their exported tests locally, inspect guest timing and download CSV without sending questions or test files to a server. [Reproduce the scan](../docs/ORGAN-REPLAY.md)

[Swap lung workers](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=routing) to try a different host failure. A sample from another QNX run has the expected time and exactly the same right volume. Choose **Restore routing** to see which identifiers change. The verifier tests 251 substitutions and 251 correct bindings separately from the stale-frame scan.

**Save offline lab** downloads the standalone viewer and saves the paused position locally. The static bundle includes only the organ viewer, atlas files, attributions and recorded studies. Rebuild it with `python3 tools/build_organ_offline.py`. The portable lab makes no API requests.

The judge site also hosts two **recorded** QNX tracer studies. Both include a paired 3D atlas, a timeline, a guided replay, native measurement rows and downloadable evidence. It needs no connection to the developer's computer. Live QNX acquisition, the full Dashboard and importing other cases are available in the desktop app.

## Guided routes

The home page and the recorded studies offer **Take a tour**. The same menu opens with `?` outside a text field. Each step highlights a control in the app. Use the control itself or select **Show me**. No step submits a question to an AI provider.

| Relative URL | Where it starts |
| --- | --- |
| `/?tour=menu` | Choose a walkthrough |
| `/?tour=studio` | Inspect a regression and its worker logs |
| `/organ-lab?tour=organs` | Explore three organs and test a stale sample |
| `/organ-lab?view=sensors&replay=watchdog&panel=race&tour=race` | Step through a false alert in C |

## Debug Copilot in the organ inspector

Open the [nine-second routing case](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&walk=1) and select **Debug Copilot**. Local AI classifies a question in the browser. All modes obtain their numbers, line references and links from the same verified in-memory captures.

The public inspector offers two optional remote modes on its configured HTTPS origin. Each question uses `POST /api/replay-ai/debug`. Its JSON contains the question, organ code and replay state. Imported files, raw trace lines and earlier questions stay on the host. Remote processing uses the same billing selection and model configuration as the studio. **My API key** sends a single request through the operator’s Worker with the key in its authorization header. The inspector clears the field at submission. Only use this mode with an operator you trust.

The Worker accepts one or two predefined evidence topics from OpenAI. The browser checks this selection again. Failure switches visibly to the local classifier. Questions can contain sensitive information, so omit credentials and personal details. The offline inspector has no remote mode. See the [evidence checks](../docs/ORGAN-INSPECTOR.md).

## Reviewing a run

The demo, report text and replies in all AI modes use English only.

1. Choose **Take a tour → Read the replay**. At 5,840 ms the new gap is within budget but larger than the previous gap. Go to 6,160 ms and inspect the four QNX rows.
2. **Local AI** starts on the device. Ask “Why did this sample fail?” or “Which sample had the worst regression?”. Save the offline report if you need to leave the network.
3. **My API key** is optional. Use it only if you trust the site operator. A submitted question sends your own OpenAI API key through the operator's Worker to OpenAI, along with the question, the recorded measurements and up to four previous exchanges. Usage is billed to your key. The app keeps the entered key in page memory. Clear it or switch modes to clear both the key and API conversation. Prefer a separate limited key.
4. **Demo AI** lets anyone visiting the site use the operator’s OpenAI credits while enabled. It never switches to **My API key** automatically.

## How the assistant uses evidence

Demo AI uses [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra). Personal requests use [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini). Check the [model rates](https://developers.openai.com/api/docs/pricing) before enabling public access. An explicit model-access rejection can switch the demo to the smaller model with the same operator key. A network failure, a rate limit or a personal-key error never switches billing sources. The answer label identifies the model used.

The model selects recorded times and categories of evidence. The Worker validates them and inserts exact comparisons, changes, measurements, worker lines and repeat totals from the exported study. Numerical prose is discarded. The model's interpretation still needs review against the linked rows. The data records a software experiment and cannot indicate a patient emergency.

## Local preview

Extract the Cloudflare ZIP. In the directory containing `wrangler.jsonc`, use Node.js with Wrangler 4.

    npx wrangler@4.173.1 dev --local

Open the local address Wrangler prints. A preview still calls OpenAI if you explicitly submit a valid personal key. Use Local AI for an offline demonstration.

## Publish the site

Review the static QNX examples and their redistribution licenses first. Choose a unique Worker name in the config if necessary. To publish, deploy from the project folder to your own Cloudflare account.

    npx wrangler@4.173.1 login
    npx wrangler@4.173.1 deploy

Users open the resulting HTTPS URL. Local AI and My API key work without any operator secret. The Worker accepts only two verified studies. It fixes the provider, model, request size and output schema and checks any returned citations against the study clock. Model answers may still be incorrect. Read the linked QNX evidence to verify them.

## Enable the public demo

The app sets no question cap or expiry. Public use can continue until you disable the demo, the key expires or is revoked, credits run out, or the provider enforces a limit. Use a dedicated OpenAI key and monitor usage. In the Cloudflare dashboard, select Workers & Pages → ecg-replay-judges → Settings → Variables and Secrets → Add. Choose Secret, name it OPENAI_API_KEY, enter the key and deploy. Alternatively, use the hidden Wrangler prompt in the project folder.

    npx wrangler@4.173.1 secret put OPENAI_API_KEY

Reload the normal website and select Demo AI. A ready status confirms that a secret is configured. Only submitting a question tests whether OpenAI accepts it. Keep keys out of source control, links, analytics, chat and deployment archives.

## End the event

Delete OPENAI_API_KEY from the Worker settings and deploy that change, or run the following command in the project folder.

    npx wrangler@4.173.1 secret delete OPENAI_API_KEY

Revoke the dedicated event key in OpenAI as well. New Demo AI requests will be unavailable. The site, offline evidence, Local AI and My API key remain usable. A request already submitted to OpenAI can still complete.

## Rebuild from the source checkout

    py -3 tools/build_judge_worker.py
    node --test cloudflare/policy.test.mjs

The build reuses the desktop evidence and API schema. It emits a self-contained Worker project in build/judge-site and a ZIP with an explicit file list. Only public/ is served as static assets. Keep that directory free of secrets.

[Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Static assets](https://developers.cloudflare.com/workers/static-assets/binding/) · [OpenAI key safety](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)
