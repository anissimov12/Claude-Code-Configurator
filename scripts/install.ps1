# ccfg installer (Windows, PowerShell 5.1+): downloads the compiled binary + plugins from the latest GitHub release.
#
#   irm https://raw.githubusercontent.com/anissimov12/Claude-Code-Configurator/master/scripts/install.ps1 | iex
#
# Environment:
#   $env:CCFG_VERSION = "0.5.0"        install this release instead of the latest
#   $env:CCFG_HOME = "C:\tools\ccfg"   where it goes (bin\ccfg.exe, plugins\); the binary finds ..\plugins by itself
#   $env:CCFG_BASELINE = "1"           force the build for CPUs without AVX2
#   $env:CCFG_NO_MODIFY_PATH = "1"     do not touch the user PATH
#   $env:CCFG_KEEP_NPM = "1"           leave an npm install of ccfg alone (by default it is removed)
#   $env:CCFG_BASE_URL = "..."         download from here instead of the GitHub release (mirror, tests)

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'   # the progress bar makes Invoke-WebRequest very slow on 5.1
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

  $repo = 'anissimov12/Claude-Code-Configurator'
  $homeDir = if ($env:CCFG_HOME) { $env:CCFG_HOME } else { Join-Path $env:USERPROFILE '.ccfg' }
  $version = if ($env:CCFG_VERSION) { $env:CCFG_VERSION } else { 'latest' }

  # ---- platform ----
  $cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  switch ($cpu) {
    'AMD64' { $arch = 'x64' }
    'ARM64' { $arch = 'arm64' }
    default { throw "ccfg install: unsupported CPU: $cpu" }
  }
  $baseline = ''
  if ($arch -eq 'x64') {
    if ($env:CCFG_BASELINE -eq '1') { $baseline = '-baseline' }
    else {
      # PowerShell 7 can ask the CPU; Windows PowerShell 5.1 cannot - it gets the regular build
      try { if (-not [System.Runtime.Intrinsics.X86.Avx2]::IsSupported) { $baseline = '-baseline' } } catch {}
    }
  }
  $asset = "ccfg-windows-$arch$baseline.exe"
  if ($env:CCFG_BASE_URL) { $base = $env:CCFG_BASE_URL.TrimEnd('/') }
  elseif ($version -eq 'latest') { $base = "https://github.com/$repo/releases/latest/download" }
  else { $base = "https://github.com/$repo/releases/download/v$($version.TrimStart('v'))" }

  # ---- download + verify ----
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('ccfg-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    Write-Host "ccfg: $asset ($version) -> $homeDir"
    foreach ($f in @('SHA256SUMS', $asset, 'plugins.zip')) {
      try { Invoke-WebRequest -UseBasicParsing -Uri "$base/$f" -OutFile (Join-Path $tmp $f) }
      catch { throw "ccfg install: cannot download $f from $base - does the release exist? ($($_.Exception.Message))" }
    }
    $sums = Get-Content -LiteralPath (Join-Path $tmp 'SHA256SUMS')
    foreach ($f in @($asset, 'plugins.zip')) {
      $line = $sums | Where-Object { $_ -match ('\s\*?' + [regex]::Escape($f) + '$') } | Select-Object -First 1
      if (-not $line) { throw "ccfg install: no checksum for $f in SHA256SUMS" }
      $want = ($line -split '\s+')[0].ToLower()
      $got = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $tmp $f)).Hash.ToLower()
      if ($got -ne $want) { throw "ccfg install: checksum mismatch for $f - download is corrupt, nothing installed" }
    }

    # ---- replace an npm install (@myryafka/claude-config) ----
    # Its shims (ccfg, ccfg.cmd, ccfg.ps1 in the npm folder) would sit on PATH next to ours and could win.
    if (-not $env:CCFG_KEEP_NPM) {
      $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
      $prefix = $null
      if ($npmCmd) { try { $prefix = & npm prefix -g 2>$null | Select-Object -First 1 } catch {} }
      if (-not $prefix -and $env:APPDATA) { $prefix = Join-Path $env:APPDATA 'npm' }
      $pkgDir = if ($prefix) { Join-Path $prefix 'node_modules\@myryafka\claude-config' } else { $null }
      if ($pkgDir -and (Test-Path -LiteralPath $pkgDir)) {
        Write-Host "ccfg: found the npm install ($pkgDir) - replacing it"
        # a router started from the npm copy holds its files: stop it first
        Get-Process -ErrorAction SilentlyContinue |
          Where-Object { $_.Path -and $_.Path.StartsWith($pkgDir, [StringComparison]::OrdinalIgnoreCase) } |
          Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 300
        if ($npmCmd) { try { & npm uninstall -g '@myryafka/claude-config' 2>&1 | Out-Null } catch {} }
        # what npm left (or all of it, without npm on PATH)
        foreach ($n in @('ccfg', 'ccfg.cmd', 'ccfg.ps1')) {
          Remove-Item -LiteralPath (Join-Path $prefix $n) -Force -ErrorAction SilentlyContinue
        }
        Remove-Item -LiteralPath $pkgDir -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $pkgDir) {
          Write-Warning "ccfg: could not remove $pkgDir (a ccfg process still runs from it?) - delete it by hand or run: npm uninstall -g @myryafka/claude-config"
        } else {
          Write-Host 'ccfg: npm copy removed. If Router -> Autostart was on, switch it off and on once in ccfg (it re-registers the new binary).'
        }
      }
    }

    # ---- install ----
    $bin = Join-Path $homeDir 'bin'
    New-Item -ItemType Directory -Force -Path $bin | Out-Null
    $exe = Join-Path $bin 'ccfg.exe'
    if (Test-Path -LiteralPath $exe) {
      # a running exe cannot be overwritten but can be renamed: a running router keeps its old image
      $old = "$exe.old"
      Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue
      Move-Item -LiteralPath $exe -Destination $old -Force
    }
    Copy-Item -LiteralPath (Join-Path $tmp $asset) -Destination $exe -Force

    $x = Join-Path $tmp 'x'
    Expand-Archive -LiteralPath (Join-Path $tmp 'plugins.zip') -DestinationPath $x -Force
    $pl = Join-Path $homeDir 'plugins'
    if (Test-Path -LiteralPath $pl) { Remove-Item -LiteralPath $pl -Recurse -Force }
    Move-Item -LiteralPath (Join-Path $x 'plugins') -Destination $pl

    # ---- PATH (user level) ----
    if (-not $env:CCFG_NO_MODIFY_PATH) {
      $user = [Environment]::GetEnvironmentVariable('Path', 'User')
      $parts = @()
      if ($user) { $parts = @($user -split ';' | Where-Object { $_ }) }
      if ($parts -notcontains $bin) {
        [Environment]::SetEnvironmentVariable('Path', (($parts + $bin) -join ';'), 'User')
        Write-Host "ccfg: added $bin to your user PATH - open a new terminal"
      }
      if (($env:Path -split ';') -notcontains $bin) { $env:Path = "$env:Path;$bin" }
    }
    Write-Host 'ccfg: installed. Run: ccfg'
  }
  finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}
