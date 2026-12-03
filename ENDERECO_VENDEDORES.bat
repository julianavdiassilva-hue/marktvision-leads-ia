@echo off
chcp 65001 >nul
title CRM MARKTVISION - Endereco para os vendedores
net session >nul 2>&1
if errorlevel 1 (
  echo  Pedindo permissao de administrador do Windows... clique em SIM.
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f='%~f0'; $c=[IO.File]::ReadAllText($f); iex $c.Substring($c.LastIndexOf('#==PS==#')+8)"
echo.
pause
exit /b
#==PS==#
$ErrorActionPreference = 'Continue'
function Passo($t) { Write-Host ''; Write-Host "  >> $t" -ForegroundColor Cyan }
Write-Host ''
Write-Host '  ==== CRM MARKTVISION - endereco para os vendedores ====' -ForegroundColor Green

$pasta = @('C:\Marktvision\marktvision-leads-ia-main', (Split-Path $f)) | Where-Object { Test-Path (Join-Path $_ 'docker-compose.yml') } | Select-Object -First 1
if (-not $pasta) { Write-Host '  ERRO: pasta do programa nao encontrada (C:\Marktvision\marktvision-leads-ia-main).' -ForegroundColor Red; return }
Set-Location $pasta

Passo 'Verificando se o sistema esta ligado'
function Saude { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 'http://localhost:3000/api/health').StatusCode -eq 200 } catch { $false } }
if (-not (Saude)) {
  Write-Host '  Ligando o sistema (abra o Docker Desktop se ele estiver fechado)...'
  cmd /c "docker compose up -d >nul 2>&1"
  for ($i = 0; $i -lt 60 -and -not (Saude); $i++) { Start-Sleep 5 }
}
if (Saude) { Write-Host '  Sistema ligado.' -ForegroundColor Green } else { Write-Host '  ERRO: o sistema nao respondeu. Abra o Docker Desktop, espere ficar pronto e rode este arquivo de novo.' -ForegroundColor Red; return }

Passo 'Liberando o acesso pela rede do escritorio (Firewall do Windows)'
Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.NetworkCategory -eq 'Public' } | ForEach-Object {
  Set-NetConnectionProfile -InterfaceIndex $_.InterfaceIndex -NetworkCategory Private -ErrorAction SilentlyContinue
  Write-Host "  Rede '$($_.Name)' marcada como Privada (rede de confianca do escritorio)."
}
cmd /c 'netsh advfirewall firewall delete rule name="Marktvision Leads IA" >nul 2>&1'
cmd /c 'netsh advfirewall firewall add rule name="Marktvision Leads IA" dir=in action=allow protocol=TCP localport=3000 profile=private >nul 2>&1'
Write-Host '  Porta 3000 liberada somente em redes privadas.' -ForegroundColor Green
$ip = (Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress

Passo 'Gerando o endereco de internet (gratuito, com HTTPS)'
$envf = Join-Path $pasta '.env'
if (Test-Path $envf) {
  $l = @(Get-Content $envf | Where-Object { $_ -notmatch '^ACESSO_REMOTO=' }) + 'ACESSO_REMOTO=temporario'
  Set-Content -Path $envf -Value $l -Encoding ASCII
}
cmd /c "docker compose --profile remoto up -d tunel >nul 2>&1"
$url = $null
for ($i = 0; $i -lt 40 -and -not $url; $i++) {
  Start-Sleep 3
  $url = (cmd /c "docker compose --profile remoto logs tunel 2>&1") | Select-String -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches | ForEach-Object { $_.Matches } | Select-Object -Last 1 | ForEach-Object { $_.Value }
}

$slugs = @()
try { $slugs = @(cmd /c 'docker compose exec -T postgres psql -U mv_owner -d marktvision -tAc "select slug from companies where is_active order by created_at" 2>nul') | Where-Object { $_ -match '^[a-z0-9-]+$' } } catch {}

$m = @('CRM MARKTVISION - acesso dos vendedores', '')
if ($ip)  { $m += "No escritorio (mesma rede/Wi-Fi):  http://$($ip):3000" }
if ($url) { $m += "De qualquer lugar (internet):      $url" } else { $m += 'Internet: nao foi possivel gerar agora (tente rodar este arquivo de novo).' }
if ($slugs.Count -gt 0 -and $url) { $m += '', 'Tela de login de cada empresa:'; foreach ($s in $slugs) { $m += "  $url/entrar/$s" } }
$m += '', 'Entre com o login e a senha que o administrador passou para voce.'
if ($url) { $m += '', '(O endereco de internet muda quando o computador do escritorio reinicia; se nao abrir, peca o novo.)' }

$arq = Join-Path $pasta 'ENDERECOS_VENDEDORES.txt'
Set-Content -Path $arq -Value $m -Encoding UTF8
try { Set-Clipboard -Value ($m -join "`r`n") } catch {}
Write-Host ''
Write-Host '  =========================================================' -ForegroundColor Green
$m | ForEach-Object { Write-Host "  $_" }
Write-Host '  =========================================================' -ForegroundColor Green
Write-Host ''
Write-Host '  PRONTO! A mensagem acima ja foi COPIADA. Abra o WhatsApp do vendedor e cole (Ctrl+V).' -ForegroundColor Yellow
Write-Host "  Ela tambem foi salva em: $arq"
Start-Process notepad.exe $arq
