function Add-RunwireToUserPath([string]$Directory) {
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
  try {
    $current = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    $entries = @($current -split ';' | Where-Object { $_ -ne '' })
    if ($entries -contains $Directory) { return }
    $key.SetValue('Path', (($entries + $Directory) -join ';'), 'ExpandString')
  } finally {
    $key.Close()
  }
  [Environment]::SetEnvironmentVariable('RUNWIRE_PATH_REFRESH', $null, 'User')
  $env:Path = "$env:Path;$Directory"
  Write-Host "Added $Directory to your user PATH. Open a new terminal to use it everywhere."
}

function Get-Sha256([string]$Path) {
  $stream = [IO.File]::OpenRead($Path)
  $algorithm = [Security.Cryptography.SHA256]::Create()
  try {
    return [BitConverter]::ToString($algorithm.ComputeHash($stream)) -replace '-', ''
  } finally {
    $algorithm.Dispose()
    $stream.Dispose()
  }
}

function Install-Runwire {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol =
    [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  if (-not [Environment]::Is64BitOperatingSystem) {
    throw 'Runwire requires 64-bit Windows.'
  }

  $releases = 'https://github.com/guidobuilds/runwire/releases'
  if ($env:RUNWIRE_DOWNLOAD_URL) {
    $url = $env:RUNWIRE_DOWNLOAD_URL.TrimEnd('/')
  } elseif ($env:RUNWIRE_VERSION) {
    $url = "$releases/download/v$($env:RUNWIRE_VERSION -replace '^v', '')"
  } else {
    $url = "$releases/latest/download"
  }

  $installDir = $env:RUNWIRE_INSTALL_DIR
  if (-not $installDir) { $installDir = Join-Path $env:LOCALAPPDATA 'Programs\Runwire' }

  $archive = 'runwire-windows-x64.zip'
  $work = Join-Path ([IO.Path]::GetTempPath()) "runwire-$([Guid]::NewGuid())"
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    $archivePath = Join-Path $work $archive
    $checksumPath = "$archivePath.sha256"
    Write-Host "Downloading $url/$archive"
    Invoke-WebRequest -UseBasicParsing -Uri "$url/$archive" -OutFile $archivePath
    Invoke-WebRequest -UseBasicParsing -Uri "$url/$archive.sha256" -OutFile $checksumPath

    $expected = (([string](Get-Content -Raw $checksumPath)).Trim() -split '\s+')[0]
    $actual = Get-Sha256 $archivePath
    if ($expected -ne $actual) {
      throw "checksum mismatch for $archive; nothing was installed"
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($archivePath, $work)
    $downloaded = Join-Path $work 'runwire.exe'
    $version = & $downloaded --version
    if ($LASTEXITCODE -ne 0) { throw 'The downloaded binary does not run on this system.' }

    New-Item -ItemType Directory -Force -Path $installDir | Out-Null
    $destination = Join-Path $installDir 'runwire.exe'
    try {
      Copy-Item -Force -Path $downloaded -Destination $destination
    } catch {
      throw "Could not write $destination. Stop any running runwire process and try again. $_"
    }
    Write-Host "Installed runwire $version in $destination"
  } finally {
    Remove-Item -Recurse -Force -Path $work -ErrorAction SilentlyContinue
  }

  if (-not $env:RUNWIRE_NO_MODIFY_PATH) { Add-RunwireToUserPath $installDir }
  Write-Host ''
  Write-Host 'Next: runwire import; runwire serve'
}

Install-Runwire
