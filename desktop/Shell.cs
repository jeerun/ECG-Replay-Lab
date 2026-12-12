using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ECGReplayLab {
    static class Program {
        [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

        [STAThread] static void Main(string[] args) {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try { Application.Run(new LabWindow(LaunchOptions.Parse(args))); }
            catch (Exception ex) { MessageBox.Show(ex.Message, "ECG Replay Lab", MessageBoxButtons.OK, MessageBoxIcon.Error); }
        }
    }

    sealed class LaunchOptions {
        public string Host, Config;
        public static LaunchOptions Parse(string[] args) {
            var options = new LaunchOptions();
            bool hostOnly = false;
            for (int i = 0; i < args.Length; i++) {
                if (args[i] == "--host") hostOnly = true;
                else if (args[i] == "--qnx-ssh" && i + 1 < args.Length) options.Host = args[++i];
                else if (args[i] == "--ssh-config" && i + 1 < args.Length) options.Config = Path.GetFullPath(args[++i]);
                else throw new ArgumentException("Use --host or --qnx-ssh ALIAS [--ssh-config PATH].");
            }
            if (hostOnly) return new LaunchOptions();
            if (options.Config == null) {
                var dir = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory);
                string local = Path.Combine(dir.FullName, "target-ssh-config");
                string env = Environment.GetEnvironmentVariable("ECG_SSH_CONFIG");
                if (File.Exists(local)) options.Config = local;
                else if (!String.IsNullOrWhiteSpace(env)) options.Config = Path.GetFullPath(env);
                else if (dir.Name.Equals("desktop", StringComparison.OrdinalIgnoreCase) && dir.Parent != null &&
                         dir.Parent.Name.Equals("build", StringComparison.OrdinalIgnoreCase)) {
                    string project = Path.Combine(dir.Parent.FullName, "target", "ssh_config");
                    if (File.Exists(project)) options.Config = project;
                }
            }
            if (options.Config != null && options.Host == null) options.Host = "ecg-bench";
            if (options.Host != null && !Regex.IsMatch(options.Host, @"^[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*$"))
                throw new ArgumentException("Invalid QNX SSH alias or host.");
            return options;
        }
    }

    sealed class Backend : IDisposable {
        readonly Process process = new Process();
        readonly TaskCompletionSource<string> banner = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        static readonly Regex ready = new Regex(@"^ECG Replay Lab \| ([^|\r\n]+) \| (http://127\.0\.0\.1:\d{1,5}/)$");
        volatile string error;
        bool started;
        public string Name;
        public Uri Address;
        public bool Exited { get { return started && process.HasExited; } }

        public async Task Start(string host, string config) {
            string dir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "backend");
            string exe = Path.Combine(dir, "ecg-backend.exe");
            if (!File.Exists(exe)) throw new FileNotFoundException("The backend is missing. Extract the entire app folder and reopen it.", exe);
            string args = "--port 0 --desktop-stdin";
            if (host != null) {
                args += " --qnx-ssh " + host;
                if (config != null) args += " --ssh-config \"" + config + "\"";
            }
            process.StartInfo = new ProcessStartInfo(exe, args) {
                WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            process.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) {
                if (e.Data == null) banner.TrySetResult(null);
                else if (ready.IsMatch(e.Data)) banner.TrySetResult(e.Data);
            };
            process.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) {
                if (!String.IsNullOrWhiteSpace(e.Data)) error = e.Data;
            };
            process.Start();
            started = true;
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            if (await Task.WhenAny(banner.Task, Task.Delay(15000)) != banner.Task)
                throw new TimeoutException("The backend did not report a listening port within 15 seconds.");
            string line = await banner.Task;
            if (line == null) throw new InvalidOperationException(error ?? "The backend stopped before the monitor was ready.");
            Match report = ready.Match(line);
            Address = new Uri(report.Groups[2].Value);
            Name = report.Groups[1].Value.Trim();
        }
        public void Dispose() {
            banner.TrySetCanceled();
            if (started) {
                try { process.StandardInput.Close(); } catch (IOException) { }
            }
            process.Dispose();
        }
    }

    sealed class LabWindow : Form {
        readonly LaunchOptions options;
        readonly Label status = new Label();
        readonly WebView2 browser = new WebView2();
        readonly Timer health = new Timer();
        Backend backend;
        bool closing;
        bool fullscreen;
        Rectangle normalBounds;
        FormWindowState normalState;
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        public LabWindow(LaunchOptions launch) {
            options = launch;
            Text = "ECG Replay Lab";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.CenterScreen;
            Size area = Screen.FromPoint(Cursor.Position).WorkingArea.Size;
            Size = new Size(Math.Min(1360, area.Width), Math.Min(880, area.Height));
            MinimumSize = new Size(Math.Min(640, area.Width), Math.Min(450, area.Height));
            BackColor = Color.FromArgb(240, 246, 247);
            status.Dock = DockStyle.Fill;
            status.TextAlign = ContentAlignment.MiddleCenter;
            status.Font = new Font("Segoe UI", 14);
            status.ForeColor = Color.FromArgb(22, 65, 74);
            browser.Dock = DockStyle.Fill;
            browser.DefaultBackgroundColor = BackColor;
            Controls.Add(browser);
            Controls.Add(status);
            status.BringToFront();
            Shown += async delegate { await OpenLab(); };
            FormClosing += delegate { closing = true; health.Stop(); CloseBackend(); };
            FormClosed += delegate { health.Dispose(); };
            health.Interval = 1000;
            health.Tick += delegate {
                if (backend != null && backend.Exited) {
                    ShowStatus("Monitor disconnected. Close and reopen ECG Replay Lab to start a new session.");
                    Text = "ECG Replay Lab  |  Monitor disconnected";
                    health.Stop();
                }
            };
        }

        protected override void OnHandleCreated(EventArgs e) {
            base.OnHandleCreated(e);
            int title = ColorTranslator.ToWin32(Color.FromArgb(21, 53, 65));
            int text = ColorTranslator.ToWin32(Color.White);
            try {
                DwmSetWindowAttribute(Handle, 35, ref title, 4);
                DwmSetWindowAttribute(Handle, 36, ref text, 4);
            } catch (DllNotFoundException) { }
        }

        void ShowStatus(string message) {
            status.Text = message;
            status.Visible = true;
            status.BringToFront();
        }
        void CloseBackend() {
            if (backend == null) return;
            backend.Dispose();
            backend = null;
        }

        async Task OpenLab() {
            bool fallback = false;
            try {
                string runtime = CoreWebView2Environment.GetAvailableBrowserVersionString();
                if (String.IsNullOrEmpty(runtime)) throw new WebView2RuntimeNotFoundException();
                backend = new Backend();
                ShowStatus(options.Host != null ? "Connecting to the QNX monitor…" : "Starting the local monitor…");
                try { await backend.Start(options.Host, options.Config); }
                catch (Exception) {
                    if (closing || options.Host == null) throw;
                    CloseBackend();
                    fallback = true;
                }
                if (fallback) {
                    ShowStatus("QNX is unavailable. Starting host simulation…");
                    backend = new Backend();
                    await backend.Start(null, null);
                }
                if (closing) return;
                Text = "ECG Replay Lab  |  " + backend.Name + (fallback ? "  ·  QNX unavailable" : "");
                ShowStatus("Opening telemetry console…");
                string cache = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                            "ECG Replay Lab", "WebView2");
                var env = await CoreWebView2Environment.CreateAsync(null, cache);
                if (closing) return;
                await browser.EnsureCoreWebView2Async(env);
                if (closing) return;
                var core = browser.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e) {
                    if (LocalAddress(e.Uri)) return;
                    e.Cancel = true;
                    if (e.IsUserInitiated) OpenExternal(e.Uri);
                };
                core.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) {
                    e.Handled = true;
                    if (!e.IsUserInitiated) return;
                    if (LocalAddress(e.Uri)) core.Navigate(e.Uri);
                    else OpenExternal(e.Uri);
                };
                core.DownloadStarting += ChooseDownload;
                core.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e) {
                    if (closing || e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                    if (e.IsSuccess) { status.Visible = false; browser.Focus(); }
                    else ShowStatus("The local page could not load (" + e.WebErrorStatus + "). Press F5 to retry.");
                };
                core.WebMessageReceived += delegate(object s, CoreWebView2WebMessageReceivedEventArgs e) {
                    if (LocalAddress(e.Source) && e.WebMessageAsJson == "\"fullscreen\"") ToggleFullscreen();
                };
                await core.AddScriptToExecuteOnDocumentCreatedAsync(
                    "addEventListener('keydown',e=>{if(e.key==='F11'){e.preventDefault();if(!e.repeat)chrome.webview.postMessage('fullscreen');}},true);");
                if (closing) return;
                core.Navigate(backend.Address.AbsoluteUri);
                health.Start();
            } catch (Exception ex) {
                if (closing) return;
                CloseBackend();
                ShowStatus(ex is WebView2RuntimeNotFoundException
                    ? "Install the Microsoft Edge WebView2 Runtime, then reopen ECG Replay Lab."
                    : "Could not open ECG Replay Lab.\r\n\r\n" + ex.Message);
            }
        }

        bool LocalAddress(string url) {
            Uri uri;
            return backend != null && backend.Address != null && Uri.TryCreate(url, UriKind.Absolute, out uri) &&
                   uri.Scheme == "http" && uri.Host == backend.Address.Host && uri.Port == backend.Address.Port && uri.UserInfo == "";
        }
        void OpenExternal(string url) {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || (uri.Scheme != "https" && uri.Scheme != "http")) return;
            BeginInvoke(new Action(delegate {
                try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
                catch (System.ComponentModel.Win32Exception ex) { MessageBox.Show(this, ex.Message, "Open link"); }
            }));
        }

        void ChooseDownload(object sender, CoreWebView2DownloadStartingEventArgs e) {
            string source = e.DownloadOperation.Uri;
            if (source.StartsWith("blob:", StringComparison.OrdinalIgnoreCase)) source = source.Substring(5);
            if (!LocalAddress(source)) { e.Cancel = true; return; }
            var deferred = e.GetDeferral();
            e.Handled = true;
            BeginInvoke(new Action(delegate {
                try {
                    using (var dialog = new SaveFileDialog()) {
                        dialog.Title = "Save ECG Replay Lab export";
                        dialog.FileName = Path.GetFileName(e.ResultFilePath);
                        string extension = Path.GetExtension(dialog.FileName).ToLowerInvariant();
                        switch (extension) {
                            case ".html": dialog.DefaultExt = "html"; dialog.Filter = "Review report (*.html)|*.html"; break;
                            case ".dcm": dialog.DefaultExt = "dcm"; dialog.Filter = "DICOM cine (*.dcm)|*.dcm"; break;
                            case ".png": dialog.DefaultExt = "png"; dialog.Filter = "PNG image (*.png)|*.png"; break;
                            default: dialog.DefaultExt = "json"; dialog.Filter = "JSON files (*.json)|*.json"; break;
                        }
                        dialog.Filter += "|All files (*.*)|*.*";
                        dialog.RestoreDirectory = true;
                        if (!closing && dialog.ShowDialog(this) == DialogResult.OK) e.ResultFilePath = dialog.FileName;
                        else e.Cancel = true;
                    }
                } finally { deferred.Complete(); }
            }));
        }

        void ToggleFullscreen() {
            if (!fullscreen) {
                normalState = WindowState;
                normalBounds = normalState == FormWindowState.Normal ? Bounds : RestoreBounds;
                Rectangle screen = Screen.FromControl(this).Bounds;
                WindowState = FormWindowState.Normal;
                FormBorderStyle = FormBorderStyle.None;
                Bounds = screen;
            } else {
                FormBorderStyle = FormBorderStyle.Sizable;
                Bounds = normalBounds;
                WindowState = normalState;
            }
            fullscreen = !fullscreen;
        }
        protected override bool ProcessCmdKey(ref Message msg, Keys key) {
            if (key == Keys.F11) { ToggleFullscreen(); return true; }
            if (key == Keys.F5 && browser.CoreWebView2 != null) { browser.CoreWebView2.Reload(); return true; }
            return base.ProcessCmdKey(ref msg, key);
        }
    }
}
