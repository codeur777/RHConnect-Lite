<#
.SYNOPSIS
    Déploiement de RHconnect Lite sur un serveur Windows derrière Caddy.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -Origine "https://pointage.exemple.fr" -Cible "C:\RHConnect" -InstallApiService
#>
param(
    [Parameter(Mandatory = $true)][string]$Origine,
    [string]$Cible = "C:\RHConnect",
    [string]$Source = (Split-Path -Parent $PSScriptRoot),
    [switch]$SkipBuild,
    [switch]$InstallApiService
)

$ErrorActionPreference = "Stop"
$Origine = $Origine.TrimEnd('/')
$domaine = ([Uri]$Origine).Host

function Copier-Arborescence {
    param([string]$Depuis, [string]$Vers, [string[]]$Exclure = @())

    New-Item -ItemType Directory -Force -Path $Vers | Out-Null
    Get-ChildItem -LiteralPath $Depuis -Force | Where-Object { $Exclure -notcontains $_.Name } | ForEach-Object {
        $dest = Join-Path $Vers $_.Name
        if ($_.PSIsContainer) {
            Copier-Arborescence -Depuis $_.FullName -Vers $dest -Exclure $Exclure
        } else {
            Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
        }
    }
}

Write-Host "=== RHconnect Lite - deploiement ==="
Write-Host "Origine : $Origine"
Write-Host "Source  : $Source"
Write-Host "Cible   : $Cible"

if (-not (Test-Path (Join-Path $Source "package.json"))) {
    throw "Source invalide : package.json introuvable."
}
if ($Origine -notmatch '^https://') {
    throw "L'origine doit être en HTTPS (PWA, OPFS, caméra)."
}

if (-not $SkipBuild) {
    Push-Location $Source
    try {
        npm ci
        npm run build
        npm run lint
    } finally {
        Pop-Location
    }
}

$distSource = Join-Path $Source "dist"
if (-not (Test-Path $distSource)) { throw "dist/ absent : lancer le build." }

New-Item -ItemType Directory -Force -Path $Cible | Out-Null

# dist/ est entièrement remplacé : aucun données utilisateur n'y réside.
$distCible = Join-Path $Cible "dist"
if (Test-Path $distCible) { Remove-Item -LiteralPath $distCible -Recurse -Force }
Copy-Item -LiteralPath $distSource -Destination $distCible -Recurse -Force

# Le code serveur est mis à jour SANStoucher à server/data (registre, clés, Google).
Copier-Arborescence -Depuis (Join-Path $Source "server") -Vers (Join-Path $Cible "server") -Exclure @("data")
New-Item -ItemType Directory -Force -Path (Join-Path $Cible "server\data\keys") | Out-Null

Copier-Arborescence -Depuis (Join-Path $Source "RHConnectAgent") -Vers (Join-Path $Cible "RHConnectAgent") -Exclure @("agent-token.txt", "node_modules")
Copier-Arborescence -Depuis (Join-Path $Source "deploy") -Vers (Join-Path $Cible "deploy")

# Caddyfile généré : domaine et racine adaptés, en-têtes et anti-304 conservés.
$modele = Get-Content -Raw (Join-Path $Source "deploy\Caddyfile")
$modele = $modele -replace 'pointage\.exemple\.fr', $domaine
$racine = ($Cible -replace '\\', '/') + '/dist'
$modele = $modele -replace 'C:/RHConnect/dist', $racine
Set-Content -Path (Join-Path $Cible "deploy\Caddyfile") -Value $modele -Encoding UTF8

if ($InstallApiService) {
    if (-not (Get-Command nssm -ErrorAction SilentlyContinue)) {
        Write-Warning "nssm introuvable : installer le service manuellement (voir docs/INSTALLATION.md § 3)."
    } else {
        $node = (Get-Command node).Source
        $scriptApi = Join-Path $Cible "server\server.js"
        if (-not (nssm get RHConnectLiteAPI Application 2>$null)) {
            nssm install RHConnectLiteAPI $node $scriptApi | Out-Null
        }
        nssm set RHConnectLiteAPI AppDirectory $Cible | Out-Null
        nssm set RHConnectLiteAPI AppEnvironmentExtra "GOOGLE_SERVICE_ACCOUNT_KEY=$Cible\server\data\google-service-account.json" | Out-Null
        nssm set RHConnectLiteAPI AppStdout "$Cible\logs\api-out.log" | Out-Null
        nssm set RHConnectLiteAPI AppStderr "$Cible\logs\api-err.log" | Out-Null
        nssm restart RHConnectLiteAPI | Out-Null
        Write-Host "Service RHConnectLiteAPI redémarré."
    }
} else {
    Write-Host "Service API non installé (-InstallApiService omis)."
}

Write-Host ""
Write-Host "Déploiement terminé. Vérifications :"
Write-Host "  1. Ne pas définir RHCL_SHEETS_TEST en production."
Write-Host "  2. Placer server/data/google-service-account.json et conserver licence-private.pem."
Write-Host "  3. caddy validate --config `"$Cible\deploy\Caddyfile`" puis caddy run."
Write-Host "  4. crossOriginIsolated = true et /workers/sqlite-worker.js en 200 (jamais 304)."
Write-Host "  5. Voir docs/INSTALLATION.md § 5."
