using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using System.Reflection;

[assembly: AssemblyTitle("Wayfinder")]
[assembly: AssemblyProduct("Wayfinder Browser")]
[assembly: AssemblyVersion("1.3.0.0")]

internal sealed class Wayfinder : ApplicationContext {
    private readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    private readonly NotifyIcon tray;
    private readonly Control dispatcher = new Control();
    private readonly EventWaitHandle activate;
    private readonly RegisteredWaitHandle listener;
    private Process engine;
    private bool stopping;
    private DateTime firstError;
    private int attempts;

    [STAThread]
    private static void Main() {
        bool first;
        using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\Wayfinder.Browser.v1", out first)) {
            if (!first) { signal.Set(); return; }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try { Application.Run(new Wayfinder(signal)); }
            catch (Exception e) { MessageBox.Show(e.Message, "Wayfinder could not start"); }
        }
    }

    private Wayfinder(EventWaitHandle signal) {
        activate = signal;
        var handle = dispatcher.Handle;
        var menu = new ContextMenuStrip();
        menu.Items.Add("Open Wayfinder", null, (s,e)=>Open());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Stop agent and exit tray", null, (s,e)=>ExitThread());
        tray = new NotifyIcon {
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath),
            Text = "Wayfinder · Agent running",
            ContextMenuStrip = menu,
            Visible = true
        };
        tray.DoubleClick += (s,e)=>Open();
        tray.BalloonTipClicked += (s,e)=>Open();
        listener = ThreadPool.RegisterWaitForSingleObject(activate,
          (state,timeout)=>Post(Open), null, Timeout.Infinite, false);
        StartAgent(false);
    }
    private void Post(Action action) {
        if (!stopping && !dispatcher.IsDisposed) dispatcher.BeginInvoke(action);
    }
    private void StartAgent(bool recovery) {
        var info = new ProcessStartInfo(Path.Combine(root,"Runtime","node.exe"),
            "--no-warnings Agent/main.mjs" + (recovery ? " --recover" : "")) {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        info.EnvironmentVariables.Remove("NODE_USE_ENV_PROXY");
        var child = new Process { StartInfo=info, EnableRaisingEvents=true };
        engine = child;
        child.OutputDataReceived += (s,e)=>{ if (e.Data!=null) Post(()=>Notify(e.Data)); };
        child.ErrorDataReceived += (s,e)=>{ if (e.Data!=null) Debug.WriteLine(e.Data); };
        child.Exited += (s,e)=>Post(()=> {
            child.Dispose();
            if (stopping) return;
            if ((DateTime.UtcNow-firstError).TotalMinutes>2) { firstError=DateTime.UtcNow; attempts=0; }
            if (++attempts<=3) StartAgent(true);
            else {
                MessageBox.Show("The agent could not restart. Check the package files and available disk space, then reopen Wayfinder.", "Wayfinder");
                ExitThread();
            }
        });
        child.Start();
        child.BeginOutputReadLine();
        child.BeginErrorReadLine();
    }
    private void Open() {
        try { engine.StandardInput.WriteLine("open"); }
        catch (IOException) { Notify("launch-error"); }
        catch (InvalidOperationException) { Notify("launch-error"); }
    }
    private void Notify(string message) {
        if (message=="ready") return;
        var text = message=="complete" ? "Your result is ready." :
            message=="tab-done" ? "Your tab task is complete. Open the agent with Ctrl+Shift+Y." :
            message=="tab-review" ? "Your tab task needs approval. Open the agent with Ctrl+Shift+Y." :
            message=="tab-paused" ? "Your tab task has paused. Open the agent with Ctrl+Shift+Y." :
            message=="launch-error" ? "Unable to open the browser. Check the Engine folder." :
            "A task needs your attention.";
        tray.ShowBalloonTip(5000,"Wayfinder",text,ToolTipIcon.Info);
    }
    protected override void ExitThreadCore() {
        stopping=true;
        listener.Unregister(null);
        try {
            if (!engine.HasExited) {
                engine.StandardInput.WriteLine("stop");
                if (!engine.WaitForExit(4000)) engine.Kill();
            }
        } catch (IOException) {} catch (InvalidOperationException) {}
        tray.Visible=false;
        tray.Dispose();
        dispatcher.Dispose();
        base.ExitThreadCore();
    }
}
