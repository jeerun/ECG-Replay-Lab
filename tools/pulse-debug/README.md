# ECG Replay Lab · Pulse Debugger

Rewind an incorrect watchdog decision in a recorded two-request experiment. This extension runs offline. It reads only its bundled source, fixed evidence and configuration values. It never runs workspace code or connects to a target.

In VS Code, open the extracted project folder. Use **Extensions → … → Install from VSIX…** and choose `ECG-Pulse.vsix` after reviewing the package. This local build is unsigned. **Run and Debug → F5** opens a read-only C source for the selected recording. The VS Code extension is optional for the web inspector and the command line.

- In the default case the observer holds pulse 41 while ticket 42 is pending. Expand **Watchdog** and **Replay event**. Compare `warn` with `expected`.
- Use **Step Back** to rewind one recorded event. **Step Over** moves forward. Two forward steps from step 4 reach the required alert for pulse 42.
- A gutter breakpoint on a mapped send, receive, reply or predicate line stops at that statement's next recorded occurrence. **Continue** and **Reverse Continue** also stop at incorrect decisions while that exception filter is enabled. Continue once more from the last event to finish.
- Start the other launch configuration to replay the same order with the other guard. The link button copies the matching 3D web view. Opening that link is optional and requires a connection.
- The Debug Console reads named values such as `active`, `pending`, `pulse`, `warn`, `expected` and `row`. The adapter accepts no arbitrary expressions. **Loaded Scripts** and the QNX evidence scope expose the recorded source, output and hashes.

The single debug thread is a logical timeline. Locations mark statements associated with completed events. An opening, for example, maps to its pulse injection. The entry point maps to the first queued pulse. These locations do not measure CPU instructions or represent a live call stack. The result uses the selected verified C program, even if a local file has the same name. To test changed code, build the C file separately and import its `--all` output in the browser.

The adapter follows the [Debug Adapter Protocol](https://microsoft.github.io/debug-adapter-protocol/specification/) and uses the [VS Code debugger API](https://code.visualstudio.com/api/extension-guides/debugger-extension). Source and build instructions are in [ECG Replay Lab](https://github.com/jeerun/ECG-Replay-Lab).
