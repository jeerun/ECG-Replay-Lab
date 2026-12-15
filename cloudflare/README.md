# ECG Replay Lab on Cloudflare

**[Open the public replay](https://ecg-replay-lab.pages.dev/)** · [Take a tour](https://ecg-replay-lab.pages.dev/?tour=quick) · [Test a fix](https://ecg-replay-lab.pages.dev/?view=simulation&panel=trial)

The primary address is a Cloudflare Pages project. The existing Worker continues to serve older links and handles the AI requests through a [service binding](https://developers.cloudflare.com/pages/functions/bindings/#service-bindings). Only `/api/*` invokes the Pages function. The three replay endpoints pass a same-origin request to the Worker. The API key stays on the Worker. Preview deployments have no AI binding.

[Wrist replay](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=wrist) opens three synchronized views at the first stale wrist packet. Select **QNX IPC** to compare two recorded monitor builds, or **Compare C tests** to try eight packet guards. Both comparisons work offline after you save the lab. [Reproduce the recordings and export JUnit](../docs/SENSOR-LAB.md).

[Organ replay](https://ecg-replay-lab.pages.dev/organ-lab) plays five recorded QNX runs. It checks the bundled circulation and ventilation files in the browser. Users can scan for stale samples, reopen their exported tests locally, inspect guest timing and download CSV without sending questions or test files to a server. [Reproduce the scan](../docs/ORGAN-REPLAY.md)

[Swap lung workers](https://ecg-replay-lab.pages.dev/organ-lab?test=routing) to try a different host failure. A sample from another QNX run has the expected time and exactly the same right volume. Choose **Restore routing** to see which identifiers change. The verifier tests 251 substitutions and 251 correct bindings separately from the stale-frame scan.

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

## Ask AI in the simulation

[Open a paused fault on the Worker](https://ecg-replay-judges.ember-hosted-preview.workers.dev/?view=simulation&camera=chest&channel=left&mode=faults&ms=2380&panel=assistant). Select **Ask AI** next to **QNX trace**. Ask “What happened at 2.380 s in the fault run?”, “What did QNX do?” or “Would the total pass?”. Only selecting a result changes the displayed frame. A request between recorded 4 ms ticks stays on the device and prompts for an exact time.

Local AI uses a small text classifier and fixed checks. Demo AI and My API key send a question and the `frame` tool name to `/api/replay-ai/debug`. The provider can select a test and an optional named event. The browser resolves the time, looks up messages and computes the chart from verified recordings. A network error falls back to local analysis. A one-use personal key passes through the Worker for that request. The offline file and imported captures use the local path only.

## Debug Copilot in the organ inspector

Open the [nine-second routing case](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&walk=1) and select **Debug Copilot**. Local AI classifies a question in the browser. All modes obtain their numbers, line references and links from the same verified in-memory captures.

The public inspector offers two optional remote modes on its configured HTTPS origin. Each question uses `POST /api/replay-ai/debug`. Its JSON contains the question, organ code and replay state. Imported files, raw trace lines and earlier questions stay on the host. Remote processing uses the same billing selection and model configuration as the studio. **My API key** sends a single request through the operator’s Worker with the key in its authorization header. The inspector clears the field at submission. Only use this mode with an operator you trust.

The Worker accepts one or two predefined evidence topics from OpenAI. The browser checks this selection again. Failure switches visibly to the local classifier. Questions can contain sensitive information, so omit credentials and personal details. The offline inspector has no remote mode. See the [evidence checks](../docs/ORGAN-INSPECTOR.md).

## Questions about QNX reply times

[Reply limit](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=deadline&ask=1) opens with Local AI. The two recorded examples on the configured site also support Demo AI and My API key. An explicit remote question uses the same debug endpoint with only `{"tool":"reply","question":"Compare both runs"}` in the body. An allowlist restricts the response to one or two evidence topics. Only the browser selects a packet, resolves trace links and performs arithmetic.

Questions that preview a numeric limit run locally. Applying a new limit takes a separate click. The offline file and imported captures offer only Local AI. The assistant never attaches the selection, threshold, logs or headers to the question. Never put personal information or a key in the question.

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

## Publish the Worker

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

## Publish a Pages address

After the Worker is available in the same account, build the site from the repository. Choose your own project name and supply it consistently to the build and deployment. If you changed the Worker name, first update its name in `cloudflare/wrangler.jsonc` so the service binding points to it.

    python tools/build_judge_pages.py --project your-project
    node --test cloudflare/pages.test.mjs

The output directory is `build/judge-pages`. The Pages config, the route allowlist and the binding travel together. Use Wrangler with a Cloudflare account that has Pages project access. From that directory, create a [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) project once if needed. With Wrangler 4.173.1, `--force` explicitly selects Pages when the CLI would otherwise create a Workers deployment.

    npx wrangler@4.173.1 pages project create your-project --production-branch main --force
    npx wrangler@4.173.1 pages deploy --project-name your-project --branch main --force

If Pages assigns a suffixed domain, rerun the build with `--project your-project --host your-project-suffix.pages.dev` before deploying. The host setting controls the offline web links and which production hostname may reach the Worker. Leave the production dashboard secret in one place. No key is needed to build the project or run the tests.

## Use a team domain

The normal build keeps the existing public address. To use a second HTTPS hostname on the **same Worker**, configure the [custom domain in Cloudflare](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) for this project. Keep the original Worker address active for existing links and offline files. The commands below only build local files. They never change DNS, register a domain or deploy anything.

Replace `ecg.example.org` with the name you control. Use a bare DNS hostname on both commands.

    py -3 tools/build_judge_worker.py --public-host ecg.example.org
    py -3 tools/build_organ_offline.py --public-host ecg.example.org

The portable file uses that address for web links. The hosted Debug Copilot accepts the configured HTTPS origin and the original deployment. Requests go to the relative `/api/replay-ai/debug` endpoint on the site the visitor opened. The portable viewer keeps only local question processing. Rebuild without the switch to restore the original configuration.

After deploying a new address, check **Replay fault → Test a fix → Reproduce → Save offline test**. Open the downloaded file and use **Copy this test link**. Confirm the URL includes the intended host, rule, run and time. Check that old links still open before updating any external references.

## Rebuild from the source checkout

    py -3 tools/build_judge_worker.py
    node --test cloudflare/policy.test.mjs

The build reuses the desktop evidence and API schema. It emits a self-contained Worker project in build/judge-site and a ZIP with an explicit file list. Only public/ is served as static assets. Keep that directory free of secrets.

[Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Static assets](https://developers.cloudflare.com/workers/static-assets/binding/) · [OpenAI key safety](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)
