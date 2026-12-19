$ErrorActionPreference = "Stop"

$frontendRoot = Split-Path -Parent $PSScriptRoot
$buildRoot = Join-Path $frontendRoot "dist-landing"
$zipPath = Join-Path (Split-Path -Parent $frontendRoot) "toojunto-landing-build.zip"

if (-not (Test-Path -LiteralPath (Join-Path $buildRoot "index.html"))) {
  throw "Build institucional ausente. Execute npm run build:landing antes do empacotamento."
}

$forbidden = Get-ChildItem -LiteralPath $buildRoot -Recurse -File | Where-Object {
  $_.Name -match '(^\.env|\.test\.|\.spec\.)' -or
  $_.FullName -match '[\\/](node_modules|backend|src|tests?)[\\/]'
}
if ($forbidden) {
  throw "O build contém arquivos proibidos: $($forbidden.FullName -join ', ')"
}

if (Test-Path -LiteralPath $zipPath) {
  Remove-Item -LiteralPath $zipPath
}
Compress-Archive -Path (Join-Path $buildRoot "*") -DestinationPath $zipPath -CompressionLevel Optimal
Write-Output $zipPath
