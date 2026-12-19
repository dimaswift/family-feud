using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle(NarodnyOtvet.Program.GameTitle)]
[assembly: System.Reflection.AssemblyProduct(NarodnyOtvet.Program.GameTitle)]

namespace NarodnyOtvet
{
    static class Program
    {
        #region Win32 API
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        const int SW_MAXIMIZE = 3;
        const int SW_RESTORE = 9;

        // Job Object for automatic child process termination
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll")]
        public static extern bool SetInformationJobObject(IntPtr hJob, int JobObjectInfoClass, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [StructLayout(LayoutKind.Sequential)]
        struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public Int64 PerProcessUserTimeLimit;
            public Int64 PerJobUserTimeLimit;
            public UInt32 LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public UInt32 ActiveProcessLimit;
            public UIntPtr Affinity;
            public UInt32 PriorityClass;
            public UInt32 SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct IO_COUNTERS
        {
            public UInt64 ReadOperationCount;
            public UInt64 WriteOperationCount;
            public UInt64 OtherOperationCount;
            public UInt64 ReadTransferCount;
            public UInt64 WriteTransferCount;
            public UInt64 OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryLimit;
            public UIntPtr PeakJobMemoryLimit;
        }

        const int JobObjectExtendedLimitInformation = 9;
        const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
        #endregion

        static Process nodeProcess = null;
        static IntPtr jobHandle = IntPtr.Zero;
        static NotifyIcon trayIcon = null;
        static string baseDir = "";
        static int activePort = 3030;
        static string browserExe = null;
        static Mutex singleMutex = null;

        // The game's name. The page title (client/index.html <title>) must be exactly this:
        // the launcher finds the game window by it.
        internal const string GameTitle = "100 к Одному";

        static readonly object logLock = new object();
        static void Log(string msg)
        {
            lock (logLock)
            {
                try
                {
                    string path = Path.Combine(baseDir, "launcher.log");
                    using (FileStream fs = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite))
                    using (StreamWriter sw = new StreamWriter(fs))
                    {
                        sw.WriteLine(DateTime.Now.ToString("HH:mm:ss.fff") + " " + msg);
                    }
                }
                catch { }
            }
        }

        [STAThread]
        static void Main()
        {
            baseDir = AppDomain.CurrentDomain.BaseDirectory;
            try { WebRequest.DefaultWebProxy = null; } catch { }
            Log("=== Launcher starting (" + GameTitle + ") ===");

            AppDomain.CurrentDomain.UnhandledException += (s, e) => {
                Log("FATAL UNHANDLED EXCEPTION: " + (e.ExceptionObject != null ? e.ExceptionObject.ToString() : "unknown"));
            };

            // Single instance check using named mutex
            bool createdNew = false;
            try
            {
                singleMutex = new Mutex(true, "NarodnyOtvet_App_SingleInstance_Mutex", out createdNew);
            }
            catch
            {
                createdNew = true;
            }

            if (!createdNew)
            {
                Log("Another instance is already running. Attempting to bring existing window to front.");
                for (int i = 0; i < 25; i++)
                {
                    IntPtr existing = FindGameWindow();
                    if (existing != IntPtr.Zero)
                    {
                        Log("Found existing window " + existing + ", bringing to foreground.");
                        ShowWindow(existing, SW_RESTORE);
                        SetForegroundWindow(existing);
                        return;
                    }
                    Thread.Sleep(100);
                }
                return;
            }

            AppDomain.CurrentDomain.ProcessExit += (s, e) => {
                Log("ProcessExit triggered");
                Cleanup();
                if (singleMutex != null)
                {
                    try { singleMutex.ReleaseMutex(); } catch { }
                }
            };

            // Kill any old node process recorded in .pid if previous launcher exited abnormally
            try
            {
                string oldPidFile = Path.Combine(baseDir, ".pid");
                if (File.Exists(oldPidFile))
                {
                    int oldPid;
                    if (int.TryParse(File.ReadAllText(oldPidFile).Trim(), out oldPid))
                    {
                        // only a leftover node.exe: by now the number may belong to another program
                        try
                        {
                            Process old = Process.GetProcessById(oldPid);
                            if (string.Equals(old.ProcessName, "node", StringComparison.OrdinalIgnoreCase))
                            {
                                Log("Cleaning up leftover node pid from previous run: " + oldPid);
                                old.Kill();
                            }
                            else
                            {
                                Log("Stale .pid " + oldPid + " belongs to '" + old.ProcessName + "', not touching it");
                            }
                        }
                        catch { }
                    }
                    try { File.Delete(oldPidFile); } catch { }
                }
            }
            catch (Exception ex) { Log("Error cleaning old pid: " + ex.Message); }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.ThreadException += (s, e) => {
                Log("Application.ThreadException: " + (e.Exception != null ? e.Exception.ToString() : "unknown"));
            };

            SetupJobObject();

            string nodeExe = FindNodeExecutable(baseDir);
            Log("nodeExe: " + (nodeExe ?? "NULL"));
            if (string.IsNullOrEmpty(nodeExe))
            {
                MessageBox.Show(
                    "Node.js не найден на вашем компьютере.\n\n" +
                    "Для запуска игры установите Node.js с https://nodejs.org\n" +
                    "или положите файл node.exe в папку 'bin'.",
                    GameTitle,
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            // Clean stale .port file
            string portFile = Path.Combine(baseDir, ".port");
            try { if (File.Exists(portFile)) File.Delete(portFile); } catch { }

            // Start Node Server
            string serverScript = Path.Combine(baseDir, "server", "index.js");
            if (!File.Exists(serverScript))
            {
                MessageBox.Show("Не найден файл server/index.js.", GameTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            ProcessStartInfo psiNode = new ProcessStartInfo();
            psiNode.FileName = nodeExe;
            psiNode.Arguments = "\"" + serverScript + "\"";
            psiNode.WorkingDirectory = baseDir;
            psiNode.CreateNoWindow = true;
            psiNode.UseShellExecute = false;
            psiNode.WindowStyle = ProcessWindowStyle.Hidden;
            psiNode.EnvironmentVariables["AUTO_OPEN"] = "false";
            psiNode.EnvironmentVariables["PORT"] = "3030";

            try
            {
                nodeProcess = Process.Start(psiNode);
                if (nodeProcess == null || nodeProcess.HasExited)
                {
                    Log("nodeProcess failed or exited immediately");
                    MessageBox.Show("Не удалось запустить игровой сервер.", GameTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }
                Log("nodeProcess started, PID=" + nodeProcess.Id);

                if (jobHandle != IntPtr.Zero)
                {
                    AssignProcessToJobObject(jobHandle, nodeProcess.Handle);
                }
            }
            catch (Exception ex)
            {
                Log("nodeProcess start exception: " + ex.Message);
                MessageBox.Show("Ошибка запуска сервера: " + ex.Message, GameTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            // Fast polling for .port file
            int attempts = 0;
            while (attempts < 200)
            {
                if (nodeProcess.HasExited)
                {
                    Log("nodeProcess exited while waiting for .port");
                    MessageBox.Show("Игровой сервер неожиданно завершил работу.", GameTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                if (File.Exists(portFile))
                {
                    try
                    {
                        string c = File.ReadAllText(portFile).Trim();
                        int p;
                        if (int.TryParse(c, out p) && p > 0)
                        {
                            activePort = p;
                            Log("Active port resolved from .port: " + activePort);
                            break;
                        }
                    }
                    catch { }
                }

                Thread.Sleep(30);
                attempts++;
            }

            Log("Waiting for HTTP ready on port " + activePort + "...");
            WaitForHttpReady(activePort, 6000);
            Log("HTTP ready!");

            browserExe = FindChromiumBrowser();
            Log("browserExe: " + (browserExe ?? "NULL (will use default shell url)"));
            OpenBrowserWindow();

            try
            {
                // Setup System Tray Icon
                trayIcon = new NotifyIcon();
                trayIcon.Text = GameTitle + " (порт " + activePort + ")";
                trayIcon.Icon = LoadAppIcon();
                trayIcon.Visible = true;

                ContextMenuStrip menu = new ContextMenuStrip();
                menu.Items.Add("Открыть окно игры", null, (s, e) => OpenBrowserWindow());
                menu.Items.Add("Открыть в обычном браузере", null, (s, e) => {
                    try {
                        ProcessStartInfo psi = new ProcessStartInfo();
                        psi.FileName = "http://localhost:" + activePort;
                        psi.UseShellExecute = true;
                        Process.Start(psi);
                    } catch { }
                });
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add("Закрыть игру", null, (s, e) => {
                    Log("Exit clicked from tray menu");
                    Cleanup();
                    try { if (trayIcon != null) trayIcon.Visible = false; } catch { }
                    Application.Exit();
                });

                trayIcon.ContextMenuStrip = menu;
                trayIcon.DoubleClick += (s, e) => OpenBrowserWindow();

                // Background monitoring thread
                Thread monitorThread = new Thread(MonitorWindow);
                monitorThread.IsBackground = true;
                monitorThread.Start();

                Log("Running Application.Run()...");
                Application.Run();
                Log("Application.Run() exited.");
            }
            catch (Exception ex)
            {
                Log("Exception in main UI loop: " + ex.ToString());
            }
        }

        static void OpenBrowserWindow()
        {
            string url = "http://localhost:" + activePort;
            if (!string.IsNullOrEmpty(browserExe))
            {
                try
                {
                    // A separate browser profile for the game window: the flags below then always
                    // apply (an already running browser would ignore them), and the music can start
                    // on the logo by itself, without waiting for a click.
                    string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"NarodnyOtvet\browser");
                    try { Directory.CreateDirectory(profile); } catch { }
                    string args = "--app=\"" + url + "\" --start-maximized" +
                                  " --user-data-dir=\"" + profile + "\"" +
                                  " --autoplay-policy=no-user-gesture-required" +
                                  " --no-first-run --no-default-browser-check";
                    Log("Launching browser: " + browserExe + " " + args);
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = browserExe;
                    psi.Arguments = args;
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                    Log("Process.Start browser completed");
                    return;
                }
                catch (Exception ex)
                {
                    Log("Failed to launch chromium browser: " + ex.Message);
                }
            }

            try
            {
                Log("Launching default browser with: " + url);
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = url;
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                Log("Failed to launch default browser: " + ex.Message);
                MessageBox.Show("Не удалось открыть окно игры: " + ex.Message, GameTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        // The icon embedded into the exe (BUILD_EXE.bat: /resource:app.ico,AppIcon.ico), at tray size
        static Icon LoadAppIcon()
        {
            try
            {
                using (Stream st = System.Reflection.Assembly.GetExecutingAssembly().GetManifestResourceStream("AppIcon.ico"))
                {
                    if (st != null) return new Icon(st, SystemInformation.SmallIconSize);
                }
            }
            catch { }
            try
            {
                Icon fromExe = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (fromExe != null) return fromExe;
            }
            catch { }
            return SystemIcons.Application;
        }

        static IntPtr FindGameWindow()
        {
            IntPtr result = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (IsWindowVisible(hWnd))
                {
                    StringBuilder sbClass = new StringBuilder(128);
                    GetClassName(hWnd, sbClass, 128);
                    string cls = sbClass.ToString();
                    if (cls == "CabinetWClass" || cls == "ExploreWClass" || cls == "Progman" || cls == "WorkerW")
                        return true;

                    StringBuilder sb = new StringBuilder(256);
                    int len = GetWindowText(hWnd, sb, 256);
                    if (len > 0)
                    {
                        string title = sb.ToString().Trim();
                        if (!string.IsNullOrEmpty(title))
                        {
                            // Editors may show a folder or file name with the game's name in their title
                            if (title.IndexOf("Visual Studio", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                title.IndexOf("Antigraviton", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                title.IndexOf("Cursor", StringComparison.OrdinalIgnoreCase) >= 0)
                                return true;

                            // The --app window shows the page title exactly; a browser tab adds " - Google Chrome"
                            bool browserWindow = cls.IndexOf("Chrome", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                                 cls.IndexOf("Mozilla", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                                 cls.IndexOf("ApplicationFrameWindow", StringComparison.OrdinalIgnoreCase) >= 0;
                            if (string.Equals(title, GameTitle, StringComparison.OrdinalIgnoreCase) ||
                                (browserWindow && (title.StartsWith(GameTitle + " - ", StringComparison.OrdinalIgnoreCase) ||
                                                   title.StartsWith(GameTitle + " — ", StringComparison.OrdinalIgnoreCase))) ||
                                title.IndexOf("localhost:" + activePort, StringComparison.OrdinalIgnoreCase) >= 0 ||
                                title.IndexOf("127.0.0.1:" + activePort, StringComparison.OrdinalIgnoreCase) >= 0)
                            {
                                result = hWnd;
                                return false; // Stop enumeration
                            }
                        }
                    }
                }
                return true;
            }, IntPtr.Zero);
            return result;
        }

        static void MonitorWindow()
        {
            try
            {
                Log("MonitorWindow started");
                IntPtr gameHwnd = IntPtr.Zero;
                for (int i = 0; i < 200; i++)
                {
                    Thread.Sleep(50);
                    gameHwnd = FindGameWindow();
                    if (gameHwnd != IntPtr.Zero) break;
                }

                if (gameHwnd != IntPtr.Zero)
                {
                    Log("Game window found: " + gameHwnd);
                    try
                    {
                        ShowWindow(gameHwnd, SW_MAXIMIZE);
                        SetForegroundWindow(gameHwnd);
                    }
                    catch { }

                    // Monitor until window is closed
                    while (IsWindow(gameHwnd))
                    {
                        Thread.Sleep(400);
                    }

                    Log("Game window was closed by user -> exiting app.");
                    Cleanup();
                    try
                    {
                        if (trayIcon != null) trayIcon.Visible = false;
                    }
                    catch { }
                    Environment.Exit(0);
                }
                else
                {
                    Log("Game window was not found within timeout.");
                }
            }
            catch (Exception ex)
            {
                Log("MonitorWindow exception: " + ex);
            }
        }

        static void SetupJobObject()
        {
            try
            {
                jobHandle = CreateJobObject(IntPtr.Zero, null);
                var info = new JOBOBJECT_BASIC_LIMIT_INFORMATION();
                info.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

                var extendedInfo = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                extendedInfo.BasicLimitInformation = info;

                int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                IntPtr extendedInfoPtr = Marshal.AllocHGlobal(length);
                Marshal.StructureToPtr(extendedInfo, extendedInfoPtr, false);

                SetInformationJobObject(jobHandle, JobObjectExtendedLimitInformation, extendedInfoPtr, (uint)length);
                Marshal.FreeHGlobal(extendedInfoPtr);
            }
            catch { }
        }

        static string FindNodeExecutable(string dir)
        {
            // 1. Check local bin/node.exe
            string binNode = Path.Combine(dir, "bin", "node.exe");
            if (File.Exists(binNode)) return binNode;

            // 2. Check local root node.exe
            string rootNode = Path.Combine(dir, "node.exe");
            if (File.Exists(rootNode)) return rootNode;

            // 3. Check standard Program Files installations
            string pfNode = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
            if (File.Exists(pfNode)) return pfNode;

            string pf86Node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe");
            if (File.Exists(pf86Node)) return pf86Node;

            string localAppDataNode = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\node\node.exe");
            if (File.Exists(localAppDataNode)) return localAppDataNode;

            string appDataNpm = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"npm\node.exe");
            if (File.Exists(appDataNpm)) return appDataNpm;

            // 4. Check Registry App Paths
            string reg = GetAppPath("node.exe");
            if (!string.IsNullOrEmpty(reg) && File.Exists(reg)) return reg;

            // 5. Check PATH safely (skipping network shares to prevent SMB timeouts)
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string part in pathEnv.Split(';'))
            {
                string trimmed = part.Trim().Trim('\"');
                if (string.IsNullOrEmpty(trimmed)) continue;
                if (trimmed.StartsWith(@"\\") || trimmed.StartsWith("//")) continue; // Avoid network timeouts
                try
                {
                    string candidate = Path.Combine(trimmed, "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }

            return null;
        }

        static string FindChromiumBrowser()
        {
            string[] candidates = new string[]
            {
                // Chrome
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe"),

                // Edge
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application\msedge.exe"),

                // Yandex Browser (Very common in CIS/Russia)
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Yandex\YandexBrowser\Application\browser.exe"),
                @"C:\Program Files (x86)\Yandex\YandexBrowser\Application\browser.exe",
                @"C:\Program Files\Yandex\YandexBrowser\Application\browser.exe",

                // Brave
                @"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
                @"C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe",
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"BraveSoftware\Brave-Browser\Application\brave.exe"),

                // Opera & Opera GX
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\Opera\launcher.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\Opera GX\launcher.exe"),
                @"C:\Program Files\Opera\launcher.exe",
                @"C:\Program Files (x86)\Opera\launcher.exe",
                @"C:\Program Files\Opera GX\launcher.exe",
                @"C:\Program Files (x86)\Opera GX\launcher.exe",

                // Vivaldi
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Vivaldi\Application\vivaldi.exe"),
                @"C:\Program Files\Vivaldi\Application\vivaldi.exe"
            };

            foreach (string p in candidates)
            {
                if (File.Exists(p)) return p;
            }

            string[] exeNames = new string[] { "chrome.exe", "msedge.exe", "browser.exe", "brave.exe", "opera.exe", "vivaldi.exe" };
            foreach (string exe in exeNames)
            {
                string reg = GetAppPath(exe);
                if (!string.IsNullOrEmpty(reg) && File.Exists(reg)) return reg;
            }

            return null;
        }

        static string GetAppPath(string exeName)
        {
            string[] subKeys = new string[]
            {
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exeName,
                @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\" + exeName
            };

            RegistryKey[] roots = new RegistryKey[] { Registry.CurrentUser, Registry.LocalMachine };

            foreach (var root in roots)
            {
                foreach (var subKey in subKeys)
                {
                    try
                    {
                        using (RegistryKey key = root.OpenSubKey(subKey))
                        {
                            if (key != null)
                            {
                                object val = key.GetValue("");
                                if (val != null)
                                {
                                    string p = val.ToString().Trim('\"');
                                    if (File.Exists(p)) return p;
                                }
                            }
                        }
                    }
                    catch { }
                }
            }
            return null;
        }

        static void WaitForHttpReady(int port, int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                try
                {
                    using (var tcp = new System.Net.Sockets.TcpClient())
                    {
                        var ar = tcp.BeginConnect("127.0.0.1", port, null, null);
                        if (ar.AsyncWaitHandle.WaitOne(80))
                        {
                            tcp.EndConnect(ar);
                            return; // TCP connection established instantly
                        }
                    }
                }
                catch { }
                Thread.Sleep(20);
            }
        }

        static void Cleanup()
        {
            try
            {
                string portFile = Path.Combine(baseDir, ".port");
                if (File.Exists(portFile)) File.Delete(portFile);
            }
            catch { }

            try
            {
                string pidFile = Path.Combine(baseDir, ".pid");
                if (File.Exists(pidFile))
                {
                    string pidStr = File.ReadAllText(pidFile).Trim();
                    int pid;
                    if (int.TryParse(pidStr, out pid))
                    {
                        try { Process.GetProcessById(pid).Kill(); } catch { }
                    }
                    try { File.Delete(pidFile); } catch { }
                }
            }
            catch { }

            try
            {
                if (nodeProcess != null && !nodeProcess.HasExited)
                {
                    Process.Start(new ProcessStartInfo("taskkill", "/pid " + nodeProcess.Id + " /T /F")
                    {
                        CreateNoWindow = true,
                        UseShellExecute = false
                    });
                }
            }
            catch { }
        }
    }
}
