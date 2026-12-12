param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '..\build\desktop')
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$outDir = [IO.Path]::GetFullPath($OutputDirectory)
$cache = Join-Path $root 'build\webview2'
$version = '1.0.2903.40'
$sha256 = 'ef128016dd1e51c59178c827ed5b8aa3322c57afa8675d930f8109505542ad74'
$package = Join-Path $cache "$version.nupkg"
New-Item -ItemType Directory -Force -Path $cache,$outDir | Out-Null
if (-not (Test-Path -LiteralPath $package)) {
    $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $temporary = Join-Path $cache "$version.$PID.download"
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $temporary
        if ((Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash -ne $sha256) {
            throw 'The downloaded WebView2 SDK failed its pinned SHA-256 check.'
        }
        Move-Item -LiteralPath $temporary -Destination $package
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }
    }
}
if ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne $sha256) {
    throw "Incorrect cached SDK hash. Remove $package and rebuild."
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$files = @{
    'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
    'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
    'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
    'LICENSE.txt' = 'WebView2-SDK-LICENSE.txt'
    'NOTICE.txt' = 'WebView2-SDK-NOTICE.txt'
}
$zip = [IO.Compression.ZipFile]::OpenRead($package)
try {
    foreach ($entryName in $files.Keys) {
        $entry = $zip.GetEntry($entryName)
        if (-not $entry) { throw "Missing SDK entry $entryName" }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $outDir $files[$entryName]), $true)
    }
} finally { $zip.Dispose() }
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { throw 'Install the x64 .NET Framework 4.8 developer tools.' }
$exe = Join-Path $outDir 'ECG Replay Lab.exe'
$cscArgs = @('/nologo','/target:winexe','/platform:x64','/optimize+',"/out:$exe",
    '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll',
    "/reference:$(Join-Path $outDir 'Microsoft.Web.WebView2.Core.dll')",
    "/reference:$(Join-Path $outDir 'Microsoft.Web.WebView2.WinForms.dll')")
$icon = Join-Path $PSScriptRoot 'app.ico'
if (Test-Path -LiteralPath $icon) { $cscArgs += "/win32icon:$icon" }
& $csc @cscArgs (Join-Path $PSScriptRoot 'Shell.cs')
if ($LASTEXITCODE -ne 0) { throw "Shell compilation failed ($LASTEXITCODE)." }
Write-Output $exe
