// The Windows app: one window that opens the live Harisree app, so it always shows the newest version.
// It updates itself from the shop's own server (/download/), quietly, when it is closed.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Velopack;
using Velopack.Sources;

namespace Harisree
{
    static class Program
    {
        public const string Name = "Harisree Warehouse";
        const string Live = "https://dc.tailcd67a8.ts.net/";

        /// Tests may point the app at this computer itself, and nowhere else.
        public static readonly Uri Home = Address(Environment.GetEnvironmentVariable("HARISREE_TEST_ADDRESS"));
        static Uri Address(string? test) => Uri.TryCreate(test, UriKind.Absolute, out var u) && u.Host == "127.0.0.1" ? new Uri(u, "/") : new Uri(Live);
        public static bool Ours(string? address) => Uri.TryCreate(address, UriKind.Absolute, out var u) && u.GetLeftPart(UriPartial.Authority) == Home.GetLeftPart(UriPartial.Authority);

        [STAThread]
        static void Main()
        {
            using var one = new Mutex(true, @"Local\HarisreeWarehouse", out var first);
            // Installing, updating and removing happen here. A second start must not swap the files under the open window.
            VelopackApp.Build().SetAutoApplyOnStartup(first).Run();
            using var show = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\HarisreeWarehouseShow");
            if (!first) { show.Set(); return; } // already open: bring that window to the front
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using var window = new MainWindow();
            var wait = ThreadPool.RegisterWaitForSingleObject(show, (_, _) => window.Later(window.ToFront), null, -1, false);
            Application.Run(window);
            wait.Unregister(null);
            try { ready?.Invoke(); } catch (Exception) { /* the next start puts it in */ }
        }

        static Action? ready; // a newer version is here: put in once the window is closed
        static bool looking;
        /// Called when the page has opened, so there is a connection.
        public static void LookForUpdates() { if (looking) return; looking = true; _ = Task.Run(Update); }
        static async Task Update()
        {
            while (true)
            {
                var wait = TimeSpan.FromHours(6);
                try
                {
                    var m = new UpdateManager(new SimpleWebSource(new Uri(Home, "/download/")));
                    if (!m.IsInstalled) return;
                    var found = await m.CheckForUpdatesAsync();
                    if (found != null) { await m.DownloadUpdatesAsync(found); ready = () => m.WaitExitThenApplyUpdates(found, silent: true, restart: false); return; }
                }
                catch (Exception) { wait = TimeSpan.FromMinutes(30); /* the internet went, or there is no list there yet */ }
                await Task.Delay(wait);
            }
        }
    }

    sealed class MainWindow : Form
    {
        static readonly string Folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HarisreeWarehouseData");
        readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(247, 249, 246), Visible = false };
        readonly Label words = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Font = new Font("Segoe UI", 14), Text = "Opening Harisree…" };
        readonly Button again = new Button { Dock = DockStyle.Bottom, Height = 64, Text = "Try again", Font = new Font("Segoe UI", 13, FontStyle.Bold), BackColor = Color.FromArgb(0, 119, 200), ForeColor = Color.White, FlatStyle = FlatStyle.Flat, Visible = false };
        readonly System.Windows.Forms.Timer retry = new System.Windows.Forms.Timer { Interval = 10_000 };
        readonly NotifyIcon tray = new NotifyIcon { Text = Program.Name };
        string? alertPage;

        public MainWindow()
        {
            Text = "Opening Harisree…";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor = Color.FromArgb(247, 249, 246);
            AutoScaleMode = AutoScaleMode.Dpi;
            MinimumSize = new Size(420, 560);
            var room = Screen.PrimaryScreen.WorkingArea; // never larger than a small screen
            Size = new Size(Math.Min(1280, room.Width), Math.Min(820, room.Height));
            StartPosition = FormStartPosition.CenterScreen;
            RestorePlace();
            Controls.AddRange(new Control[] { view, words, again });
            again.Click += (_, _) => Open();
            retry.Tick += (_, _) => Open();
            tray.Icon = Icon;
            tray.BalloonTipClicked += (_, _) => { ToFront(); if (alertPage != null && Program.Ours(alertPage)) view.CoreWebView2?.Navigate(alertPage); };
            tray.BalloonTipClosed += (_, _) => tray.Visible = false;
            tray.Click += (_, _) => ToFront();
            FormClosing += (_, _) => { tray.Visible = false; SavePlace(); };
        }

        public void Later(Action a) { try { if (IsHandleCreated) BeginInvoke(a); } catch (InvalidOperationException) { /* closing */ } }
        public void ToFront() { if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal; Show(); Activate(); }

        protected override async void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            try
            {
                // The tone and "Hey Sri" need no first touch here; the page is always our own.
                var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required") { AreBrowserExtensionsEnabled = false };
                await view.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, Folder, options));
            }
            catch (Exception x) when (x is WebView2RuntimeNotFoundException || x is System.Runtime.InteropServices.COMException || x is UnauthorizedAccessException)
            {
                if (IsDisposed) return;
                words.Text = x is WebView2RuntimeNotFoundException ? "A part of Windows is missing (Microsoft Edge WebView2).\nInstall Harisree again to get it." : "Harisree could not start.\nRestart the computer and try again.";
                return;
            }
            var web = view.CoreWebView2;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.PermissionRequested += OnPermission;
            web.NewWindowRequested += OnNewWindow;
            web.NavigationStarting += (_, a) => { if (!Program.Ours(a.Uri) && !a.Uri.StartsWith("blob:") && a.Uri != "about:blank") { a.Cancel = true; Outside(a.Uri); } };
            web.NavigationCompleted += (_, a) => Opened(a);
            web.DocumentTitleChanged += (_, _) => Named();
            web.ProcessFailed += (_, a) => { if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) Later(() => { Application.Restart(); }); else Later(Open); };
            web.WebMessageReceived += OnMessage;
            Open();
        }

        void Open()
        {
            retry.Stop();
            if (view.CoreWebView2 == null) return;
            if (!Program.Ours(view.CoreWebView2.Source)) view.CoreWebView2.Navigate(Program.Home.ToString()); else view.CoreWebView2.Reload();
        }

        void Opened(CoreWebView2NavigationCompletedEventArgs a)
        {
            // A cancelled page (a link that went to the browser, a download) is no fault.
            var bad = !a.IsSuccess && a.HttpStatusCode == 0 && a.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled && a.WebErrorStatus != CoreWebView2WebErrorStatus.ConnectionAborted;
            view.Visible = !bad;
            words.Visible = again.Visible = bad;
            reached = !bad;
            Named();
            if (!bad) { Program.LookForUpdates(); return; }
            words.Text = "Harisree cannot be reached.\nCheck the internet. It tries again by itself.";
            retry.Start();
        }

        bool reached;
        void Named()
        {
            var page = view.CoreWebView2.DocumentTitle;
            Text = !reached ? "Harisree: no connection" : page.Length == 0 || page.Contains("Harisree") ? Program.Name : $"{page} · Harisree";
        }

        /// Microphone, camera and messages only for our own page.
        static void OnPermission(object? s, CoreWebView2PermissionRequestedEventArgs a)
        {
            var need = a.PermissionKind == CoreWebView2PermissionKind.Microphone || a.PermissionKind == CoreWebView2PermissionKind.Camera
                || a.PermissionKind == CoreWebView2PermissionKind.Notifications || a.PermissionKind == CoreWebView2PermissionKind.ClipboardRead;
            a.State = need && Program.Ours(a.Uri) ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
        }

        /// A PDF to print opens in its own window; WhatsApp and other sites open in the normal browser.
        static void OnNewWindow(object? s, CoreWebView2NewWindowRequestedEventArgs a)
        {
            if (a.Uri.StartsWith("blob:") && Program.Ours(a.Uri.Substring(5)) || Program.Ours(a.Uri)) return;
            a.Handled = true;
            Outside(a.Uri);
        }

        static void Outside(string address)
        {
            if (!Uri.TryCreate(address, UriKind.Absolute, out var u) || !(u.Scheme == "https" || u.Scheme == "http" || u.Scheme == "tel" || u.Scheme == "mailto")) return;
            try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch (System.ComponentModel.Win32Exception) { /* no program for it */ }
        }

        /// The page tells about a new alert while this window is not in front: "title\nwords\n/page".
        void OnMessage(object? s, CoreWebView2WebMessageReceivedEventArgs a)
        {
            if (!Program.Ours(a.Source)) return;
            string text;
            try { text = a.TryGetWebMessageAsString(); } catch (ArgumentException) { return; }
            var p = text.Split('\n');
            if (p.Length != 3 || p[1].Length == 0) return;
            alertPage = new Uri(Program.Home, p[2]).ToString();
            tray.Visible = true;
            tray.ShowBalloonTip(10_000, Cut(p[0], 60), Cut(p[1], 240), ToolTipIcon.Info);
        }
        static string Cut(string s, int n) => s.Length > n ? s.Substring(0, n) : s;

        // The window opens where it was closed.
        static string PlaceFile => Path.Combine(Folder, "window.txt");
        void SavePlace()
        {
            var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            try { File.WriteAllText(PlaceFile, $"{b.X},{b.Y},{b.Width},{b.Height},{(WindowState == FormWindowState.Maximized ? 1 : 0)}"); } catch (Exception x) when (x is IOException || x is UnauthorizedAccessException) { }
        }
        void RestorePlace()
        {
            try
            {
                var n = Array.ConvertAll(File.ReadAllText(PlaceFile).Split(','), int.Parse);
                var b = new Rectangle(n[0], n[1], n[2], n[3]);
                if (!Array.Exists(Screen.AllScreens, x => x.WorkingArea.Contains(b.X + b.Width / 2, b.Y + 20))) return; // that screen is gone
                StartPosition = FormStartPosition.Manual;
                Bounds = b;
                if (n[4] == 1) WindowState = FormWindowState.Maximized;
            }
            catch (Exception x) when (x is IOException || x is UnauthorizedAccessException || x is FormatException || x is IndexOutOfRangeException || x is OverflowException) { }
        }

        protected override void Dispose(bool disposing) { if (disposing) { retry.Dispose(); tray.Dispose(); } base.Dispose(disposing); }
    }
}
