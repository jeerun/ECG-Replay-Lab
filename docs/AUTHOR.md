# Write a test

In **Describe a scenario**, enter timed stages and select **Generate plan**. Inspect the preview, including the replay window and total replay duration, before pressing **Run**. To repeat a test offline, save its plan JSON and paste it into the structured editor on a later run. The four-stage preset is also available in [scenarios/replay-loss-recovery.json](../scenarios/replay-loss-recovery.json).

### Offline examples

> Run normally for five seconds. Replay the last three seconds twice, disconnect for two seconds, then recover for four seconds.

> เริ่มด้วยข้อมูลสด 5 วินาที เล่นข้อมูล 3 วินาทีล่าสุดซ้ำสองรอบ แล้วตัดสัญญาณ 2 วินาที ก่อนกลับมาส่งข้อมูลสด 4 วินาที

Both produce 5 s of LIVE, 6 s of REPLAY using the last 3 s of originals, 2 s of DISCONNECT and 4 s of LIVE. Change the disconnect from two to six seconds to extend the silence. The offline author accepts these sentence patterns and short instructions such as `Live 5s, replay last 3s for 4.4s, disconnect 520ms, recover 1s`. Give each stage a duration and each replay an explicit duration or repeat count. Use the JSON editor for other combinations.

### Plan limits

Each stage has a mode, `duration_ms` and `replay_window_ms`. Set the window to `null` for LIVE and DISCONNECT. Durations and replay windows use whole multiples of 40 ms, the packet interval. Plans have 1–16 stages, each up to 60 seconds, and can run for up to 120 seconds total. Only LIVE contributes original packets to the 10-second history ring, which starts empty on every new run. These checks also apply to model output, edited JSON and the preset.

### Optional OpenAI author

Set `OPENAI_API_KEY` in the host server's environment before launch to enable broader English and Thai phrasing. Set `OPENAI_MODEL` to select a Responses model with Structured Outputs support. The default is `gpt-5.4-mini`. Set `ECG_AUTHOR_OFFLINE=1` to use the local grammar even when a key is present. [GPT-5.4 mini model capabilities](https://developers.openai.com/api/docs/models/gpt-5.4-mini)

One Generate action makes one host-side HTTPS request using Python's standard library and the Responses API. It sends the scenario text with the translation instructions and strict JSON schema, with storage disabled. A valid response becomes a preview. An unsupported action, ambiguous duration, refusal, timeout or invalid response produces a message in the author panel. The preset and editable JSON stay available. The model has no tools and receives no waveform, evidence export, credentials for the target or shell access. [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [Create a response](https://developers.openai.com/api/reference/resources/responses/methods/create)

### Verification

From the project directory, run `py -m unittest discover -s tests -p test_plans.py -v` on Windows or replace `py` with `python3` on other hosts. Tests exercise both languages, duration edits, plan bounds, ring history, the outgoing request shape and successful and failed Responses fixtures. A live account check requires starting the host with an API key, pressing **Generate plan** and inspecting the OpenAI origin and preview.
