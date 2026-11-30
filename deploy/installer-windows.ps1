<#
.SYNOPSIS
    Installeur poste Windows pour RHconnect Lite (agent d'empreinte + raccourci PWA).
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File deploy\installer-windows.ps1 -Origine "https://pointage.exemple.fr" -SdkPath "C:\RHConnect\sdk-fabricant.js"
#>
param(
    [Parameter(Mandatory = $true)][string]$Origine,
    [string]$Cible = "C:\RHConnect",
    [string]$Source = (Split-Path -Parent $PSScriptRoot),
    [string]$SdkPath = "",
    [switch]$InstallerService
)

$ErrorActionPreference = "Stop"
$Origine = $Origine.TrimEnd('/')

if ($Origine -notmatch '^https://') {
    throw "Origine HTTPS obligatoire (PWA, OPFS, caméra)."
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js introuvable : installer Node.js >= 22 avant RHconnect Lite."
}

Write-Host "=== RHconnect Lite - installateur poste Windows ==="
Write-Host "Origine : $Origine"
Write-Host "Cible   : $Cible"

$agentSource = Join-Path $Source "RHConnectAgent"
$agentCible = Join-Path $Cible "RHConnectAgent"
if (-not (Test-Path (Join-Path $agentSource "server.js"))) {
    throw "RHConnectAgent/server.js introuvable dans $agentSource"
}

New-Item -ItemType Directory -Force -Path $agentCible | Out-Null
Get-ChildItem -LiteralPath $agentSource -Force | Where-Object { $_.Name -ne 'node_modules' } | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $agentCible -Recurse -Force
}

# Jeton loopback : créé une seule fois, jamais transmis par e-mail.
$jetonPath = Join-Path $agentCible "agent-token.txt"
if (-not (Test-Path $jetonPath)) {
    $octets = [byte[]]::new(32)
    [Security.Cryptography.RandomNumberGenerator]::Fill($octets)
    $jeton = [Convert]::ToBase64String($octets)
    Set-Content -Path $jetonPath -Value $jeton -Encoding ASCII -NoNewline
    try {
        icacls $jetonPath /inheritance:r /grant "$($env:USERNAME):(R,W)" | Out-Null
    } catch {
        Write-Warning "Impossible de restreindre ACL du jeton : $($_.Exception.Message)"
    }
    Write-Host "Jeton agent généré : $jetonPath"
} else {
    Write-Host "Jeton agent existant conservé : $jetonPath"
}

$envScript = Join-Path $agentCible "environnement.ps1"
$contenu = @(
    "# Genere par deploy/installer-windows.ps1 - ne pas versionner."
    "`$env:RHCL_ORIGINS = `"$Origine`""
)
if ($SdkPath) {
    $contenu += "`$env:RHCL_FINGERPRINT_SDK = `"$SdkPath`""
}
$contenu += "# Ne jamais définir RHCL_ALLOW_SIMULATION chez un client."
Set-Content -Path $envScript -Value $contenu -Encoding UTF8

# Raccourci vers la PWA (le navigateur propose ensuite "Installer l'application").
$raccourci = [Environment]::GetFolderPath('Desktop') + "\RHconnect Lite.lnk"
$shell = New-Object -ComObject WScript.Shell
$lien = $shell.CreateShortcut($raccourci)
$lien.TargetPath = $Origine
$lien.Description = "RHconnect Lite - pointage"
$lien.Save()
Write-Host "Raccourci créé : $raccourci"

if ($InstallerService) {
    if (-not (Get-Command nssm -ErrorAction SilentlyContinue)) {
        Write-Warning "nssm introuvable : service non installé. Voir RHConnectAgent/README.md § 5."
    } else {
        $node = (Get-Command node).Source
        if (-not (nssm get RHConnectAgent Application 2>$null)) {
            nssm install RHConnectAgent $node (Join-Path $agentCible "server.js") | Out-Null
        }
        nssm set RHConnectAgent AppDirectory $agentCible | Out-Null
        nssm set RHConnectAgent AppEnvironmentExtra "RHCL_ORIGINS=$Origine" | Out-Null
        if ($SdkPath) {
            nssm set RHConnectAgent AppEnvironmentExtra "RHCL_ORIGINS=$Origine" "RHCL_FINGERPRINT_SDK=$SdkPath" | Out-Null
        }
        nssm restart RHConnectAgent | Out-Null
        Write-Host "Service RHConnectAgent redémarré."
    }
}

Write-Host ""
Write-Host "Installation terminée. Ensuite sur le poste :"
Write-Host "  1. Ouvrir le raccourci puis installer la PWA depuis le navigateur."
Write-Host "  2. Configuration initiale : code client + classeur + compte Admin."
Write-Host "  3. ⚙️ → Agent d'empreinte : URL http://127.0.0.1:37841 et jeton ci-dessus."
Write-Host "  4. Si aucun lecteur : RHCL_FINGERPRINT_SDK doit pointer vers le SDK fabricant."
