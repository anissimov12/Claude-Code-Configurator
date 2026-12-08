/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/system/tray.ts (Windows: the running router in the notification area)
 *
 * The router is a hidden process (autostart runs it through a windowless wscript launcher), so there
 * is nothing on screen that says it is alive. A tray icon gives it a face: the menu opens ccfg,
 * opens the log, and stops the router.
 *
 * Neither Bun nor Node has a tray API, and a native one would mean FFI. Windows PowerShell ships
 * System.Windows.Forms.NotifyIcon, so the router starts one hidden powershell.exe that owns the icon
 * (~40 MB while it lives). It is tied to the router, not the other way round:
 *   - it exits by itself within a second of the router's PID going away (a hard kill included), so
 *     the router needs no shutdown hook - and the icon is removed cleanly instead of lingering;
 *   - it watches router.json and leaves when `tray` turns false, so the Tray icon row applies at once;
 *   - a named mutex keeps it to one icon: a restarted router starts a new one while the old one is
 *     still leaving, and the new one waits its turn.
 * The router token travels in the environment, never on a command line. Other OSes: nothing happens
 * (a Linux tray would be an AppIndicator/StatusNotifier client - not done). */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { CFG_FILE, LOG_FILE, PID_FILE, ROUTER_DIR, TRAY_SCRIPT } from "./paths";
import { log } from "./logging";
import { isWin, quoted, selfCommand } from "./process";
import type { RouterConfig } from "./types";

/* The menu's look: Windows' own context menu is light and boxy, so a renderer paints it dark and flat
 * (#1e1e1e, white text, grey disabled rows, hairline separators, a rounded hover). PowerShell cannot
 * subclass a renderer, hence this small C# helper, compiled once by Add-Type when the tray starts.
 * C# 5 only (the compiler of Windows PowerShell 5.1): no ?. and no $"" strings. */
const MENU_CS = `using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace Ccfg {
  public class DarkColors : ProfessionalColorTable {
    static readonly Color Bg = Color.FromArgb(30, 30, 30);
    public override Color ToolStripDropDownBackground { get { return Bg; } }
    public override Color ImageMarginGradientBegin { get { return Bg; } }
    public override Color ImageMarginGradientMiddle { get { return Bg; } }
    public override Color ImageMarginGradientEnd { get { return Bg; } }
    public override Color MenuBorder { get { return Color.FromArgb(48, 48, 48); } }
    public override Color MenuItemBorder { get { return Bg; } }
    public override Color MenuItemSelected { get { return Color.FromArgb(56, 56, 56); } }
    public override Color SeparatorDark { get { return Color.FromArgb(40, 40, 40); } }
    public override Color SeparatorLight { get { return Color.FromArgb(40, 40, 40); } }
  }

  public class DarkRenderer : ToolStripProfessionalRenderer {
    public DarkRenderer() : base(new DarkColors()) { RoundedEdges = false; }

    protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) {
      using (var b = new SolidBrush(Color.FromArgb(30, 30, 30))) e.Graphics.FillRectangle(b, e.AffectedBounds);
    }
    protected override void OnRenderImageMargin(ToolStripRenderEventArgs e) { }
    protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) {
      using (var p = new Pen(Color.FromArgb(48, 48, 48)))
        e.Graphics.DrawRectangle(p, 0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
    }
    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
      e.TextColor = e.Item.Enabled ? Color.White : Color.FromArgb(112, 112, 112);
      base.OnRenderItemText(e);
    }
    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
      if (!e.Item.Enabled || !e.Item.Selected) return;
      Graphics g = e.Graphics;
      g.SmoothingMode = SmoothingMode.AntiAlias;
      Rectangle r = new Rectangle(4, 1, e.Item.Width - 8, e.Item.Height - 2);
      using (GraphicsPath path = Round(r, 5))
      using (var b = new SolidBrush(Color.FromArgb(56, 56, 56))) g.FillPath(b, path);
    }
    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e) {
      int y = e.Item.Height / 2;
      using (var p = new Pen(Color.FromArgb(40, 40, 40), 2)) e.Graphics.DrawLine(p, 0, y, e.Item.Width, y);
    }
    static GraphicsPath Round(Rectangle r, int d) {
      GraphicsPath p = new GraphicsPath();
      p.AddArc(r.X, r.Y, d * 2, d * 2, 180, 90);
      p.AddArc(r.Right - d * 2, r.Y, d * 2, d * 2, 270, 90);
      p.AddArc(r.Right - d * 2, r.Bottom - d * 2, d * 2, d * 2, 0, 90);
      p.AddArc(r.X, r.Bottom - d * 2, d * 2, d * 2, 90, 90);
      p.CloseFigure();
      return p;
    }
  }

  public static class Dwm {
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    /* Windows 11: rounded corners and a border colour for the popup; older Windows ignores both calls */
    public static void Style(IntPtr hwnd) {
      int round = 2;           // DWMWCP_ROUND
      DwmSetWindowAttribute(hwnd, 33, ref round, 4);
      int border = 0x00303030; // COLORREF 0x00BBGGRR
      DwmSetWindowAttribute(hwnd, 34, ref border, 4);
    }
  }

  public static class Dpi {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  }

  public static class Shell {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern uint PrivateExtractIcons(string file, int index, int cx, int cy, IntPtr[] icons, uint[] ids, uint count, uint flags);
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
    /* the icon of an exe at exactly this size: its multi-size icon group has an entry for 16/20/24/32...,
       so the tray gets that one and not the 32 px picture that ExtractAssociatedIcon gives, squeezed down */
    public static Icon Extract(string file, int size) {
      IntPtr[] h = new IntPtr[1];
      uint[] id = new uint[1];
      if (PrivateExtractIcons(file, 0, size, size, h, id, 1, 0) < 1 || h[0] == IntPtr.Zero) return null;
      try { using (Icon tmp = Icon.FromHandle(h[0])) return (Icon)tmp.Clone(); }
      finally { DestroyIcon(h[0]); }
    }
  }
}`;

// plain ASCII only: Windows PowerShell 5.1 reads a script by its BOM/ANSI page, and the text must not depend on it
const TRAY_PS1 = `param([int]$RouterPid, [int]$Port)
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$token = $env:CCFG_TOKEN; $env:CCFG_TOKEN = $null
$openExe = $env:CCFG_OPEN_EXE; $openArgs = $env:CCFG_OPEN_ARGS
$logFile = $env:CCFG_LOG; $cfgFile = $env:CCFG_CFG; $iconFile = $env:CCFG_ICON
$menuCs = @'
${MENU_CS}
'@

function Test-Router {
  try { return (-not [System.Diagnostics.Process]::GetProcessById($RouterPid).HasExited) } catch { return $false }
}
if (-not (Test-Router)) { exit }

# one icon only: a restarted router starts a new tray while the old one is still leaving
$mutex = New-Object System.Threading.Mutex($false, 'Local\\ccfg-router-tray')
$got = $false
try { $got = $mutex.WaitOne(6000) } catch [System.Threading.AbandonedMutexException] { $got = $true }
if (-not $got) { exit }

# the dark flat menu and the exact-size icon need a small C# helper; without it the plain system menu
# and the 32 px icon stay (they work the same)
$styled = $false
$dpi = 1.0
try {
  Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition $menuCs
  [void][Ccfg.Dpi]::SetProcessDPIAware() # before the first window: crisp text and icon on scaled screens
  $g = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero); $dpi = $g.DpiX / 96; $g.Dispose()
  $styled = $true
} catch {}
function Px($n) { return [int][Math]::Round($n * $dpi) }

# the tray wants 16 px at 100%, 20 at 125%, 24 at 150%...: ask for that size, the exe has all of them
$icon = $null
try {
  if ($iconFile -and (Test-Path -LiteralPath $iconFile)) {
    $small = [System.Windows.Forms.SystemInformation]::SmallIconSize
    if ($iconFile -like '*.ico') { $icon = New-Object System.Drawing.Icon($iconFile, $small) }
    elseif ($styled) { $icon = [Ccfg.Shell]::Extract($iconFile, $small.Width) }
    if (-not $icon -and $iconFile -notlike '*.ico') { $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($iconFile) }
  }
} catch {}
if (-not $icon) { $icon = [System.Drawing.SystemIcons]::Application }

function Open-Ccfg {
  try {
    $a = @{ FilePath = $openExe; WorkingDirectory = $env:USERPROFILE }
    if ($openArgs) { $a.ArgumentList = $openArgs }
    Start-Process @a
  } catch {}
}

$ni = New-Object System.Windows.Forms.NotifyIcon
$ni.Icon = $icon
$ni.Text = "Claude Config Router - 127.0.0.1:$Port"
$menu = New-Object System.Windows.Forms.ContextMenuStrip
if ($styled) {
  $menu.Renderer = New-Object Ccfg.DarkRenderer
  $menu.ShowImageMargin = $false
  $menu.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
  $menu.MinimumSize = New-Object System.Drawing.Size((Px 200), 0)
  $menu.Padding = New-Object System.Windows.Forms.Padding(0, (Px 4), 0, (Px 4))
  $menu.Add_Opened({ try { [Ccfg.Dwm]::Style($script:menu.Handle) } catch {} }) # Windows 11: rounded corners
}
function Add-Row($text) {
  $it = $menu.Items.Add($text)
  if ($styled) { $it.Padding = New-Object System.Windows.Forms.Padding((Px 12), (Px 5), (Px 12), (Px 5)) }
  return $it
}
function Add-Line {
  $s = New-Object System.Windows.Forms.ToolStripSeparator
  if ($styled) { $s.Margin = New-Object System.Windows.Forms.Padding(0, (Px 3), 0, (Px 3)) }
  [void]$menu.Items.Add($s)
}

$open = Add-Row 'Open ccfg'
$open.Add_Click({ Open-Ccfg })
Add-Line
$state = Add-Row "Router running - 127.0.0.1:$Port"
$state.Enabled = $false
$logItem = Add-Row 'Open router log'
$logItem.Add_Click({ if ($logFile -and (Test-Path -LiteralPath $logFile)) { Start-Process notepad.exe -ArgumentList ('"' + $logFile + '"') } })
Add-Line
$stop = Add-Row 'Stop router'
$stop.Add_Click({
  $nl = [Environment]::NewLine
  $r = [System.Windows.Forms.MessageBox]::Show("Stop the router?" + $nl + $nl + "Claude Code cannot reach its models until the router starts again (ccfg -> Router, or the next Windows login when Autostart is on).", 'Claude Config Router', 'YesNo', 'Question')
  if ($r -eq 'Yes') {
    try { Invoke-WebRequest -Uri "http://127.0.0.1:$Port/__shutdown" -Method Post -Headers @{ Authorization = "Bearer $token" } -UseBasicParsing -TimeoutSec 3 | Out-Null } catch {}
  }
})

$ni.ContextMenuStrip = $menu
$ni.Add_DoubleClick({ Open-Ccfg })
$ni.Visible = $true

function Stop-Tray {
  $script:timer.Stop()
  $script:ni.Visible = $false
  $script:ni.Dispose()
  [System.Windows.Forms.Application]::Exit()
}

# once a second: the router still there? the tray switch still on?
$script:stamp = [System.IO.File]::GetLastWriteTimeUtc($cfgFile)
$script:timer = New-Object System.Windows.Forms.Timer
$script:timer.Interval = 1000
$script:timer.Add_Tick({
  if (-not (Test-Router)) { Stop-Tray; return }
  try {
    $t = [System.IO.File]::GetLastWriteTimeUtc($cfgFile)
    if ($t -ne $script:stamp) {
      $script:stamp = $t
      $c = Get-Content -LiteralPath $cfgFile -Raw | ConvertFrom-Json
      if ($c -and $c.tray -eq $false) { Stop-Tray }
    }
  } catch {}
})
$script:timer.Start()
[System.Windows.Forms.Application]::Run()
try { $mutex.ReleaseMutex() } catch {}
`;

/** what the tray icon shows: the exe's own icon in a compiled build, icon.ico of a source checkout, else Windows' default */
function iconSource(): string {
  const main = String((globalThis as any).Bun?.main ?? process.argv[1] ?? "");
  if (!main || /~BUN|\$bunfs/i.test(main)) return process.execPath;
  const ico = resolve(dirname(main), "..", "icon.ico"); // src/core.tsx -> the project root
  return existsSync(ico) ? ico : "";
}

/**
 * Starts the tray icon of the router with this PID (default: this process). No-op off Windows or with
 * `tray` off. Never throws: a missing tray must not hurt the router. Returns whether it was launched.
 */
export function startTray(cfg: Pick<RouterConfig, "port" | "token" | "tray">, pid = process.pid): boolean {
  if (!isWin || !cfg.tray || !(pid > 0)) return false;
  try {
    mkdirSync(ROUTER_DIR, { recursive: true });
    writeFileSync(TRAY_SCRIPT, String.fromCharCode(0xfeff) + TRAY_PS1); // UTF-8 BOM // rewritten each time: an update of ccfg updates the menu
    const open = selfCommand().slice(0, -1); // the same command without the trailing --router = the TUI
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", TRAY_SCRIPT, "-RouterPid", String(pid), "-Port", String(cfg.port)],
      {
        // NOT detached: powershell.exe is a console program, and with DETACHED_PROCESS (no console at
        // all) it exits at once with code 0. windowsHide gives it a console nobody sees; it outlives
        // the router on purpose only until its own watcher notices (a second)
        stdio: "ignore",
        windowsHide: true,
        env: {
          ...process.env,
          CCFG_TOKEN: cfg.token,
          CCFG_OPEN_EXE: open[0] ?? "",
          CCFG_OPEN_ARGS: quoted(open.slice(1)),
          CCFG_LOG: LOG_FILE,
          CCFG_CFG: CFG_FILE,
          CCFG_ICON: iconSource(),
        },
      },
    );
    child.on("error", (e) => log(`tray: ${e.message}`));
    child.unref();
    return true;
  } catch (e) {
    log(`tray: ${(e as Error).message}`);
    return false;
  }
}

/** for the configurator: the Tray icon row was switched on while the router is already running */
export function startTrayOfRunningRouter(cfg: Pick<RouterConfig, "port" | "token" | "tray">): boolean {
  try {
    return startTray(cfg, Number(readFileSync(PID_FILE, "utf8")));
  } catch {
    return false;
  }
}
