@echo off
chcp 65001 >nul
title Instalador CRM MARKTVISION
color 0F
echo.
echo  ==========================================================
echo                 INSTALADOR - CRM MARKTVISION
echo  ==========================================================
echo.
echo  Este instalador faz tudo sozinho:
echo    1. Baixa o programa do GitHub
echo    2. Coloca em C:\Marktvision
echo    3. Monta e liga o sistema
echo    4. Cria o atalho CRM MARKTVISION na Area de Trabalho
echo.
echo  Deixe o Docker Desktop instalado e esta janela aberta ate o final.
echo.
pause

set "DESTINO=C:\Marktvision"
set "PASTA=C:\Marktvision\marktvision-leads-ia-main"
set "ZIP=%TEMP%\crm-marktvision.zip"
set "URL=https://github.com/julianavdiassilva-hue/marktvision-leads-ia/archive/refs/heads/main.zip"

if exist "%PASTA%\.env" (
  echo.
  echo  Instalacao anterior encontrada em %PASTA%
  echo  Seus dados e configuracoes serao mantidos.
)

echo.
echo  [1/3] Baixando o programa... aguarde
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -OutFile '%ZIP%'; exit 0 } catch { Write-Host ('  ' + $_.Exception.Message); exit 1 }"
if errorlevel 1 (
  echo.
  echo  ERRO: nao foi possivel baixar o programa. Verifique a internet e tente de novo.
  echo.
  pause
  exit /b 1
)

echo  [2/3] Extraindo para %DESTINO%...
if exist "%PASTA%\infra\backup\backup-loop.sh\" rmdir /s /q "%PASTA%\infra\backup\backup-loop.sh"
if not exist "%DESTINO%" mkdir "%DESTINO%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Expand-Archive -LiteralPath '%ZIP%' -DestinationPath '%DESTINO%' -Force; exit 0 } catch { Write-Host ('  ' + $_.Exception.Message); exit 1 }"
if errorlevel 1 (
  echo.
  echo  ERRO: nao foi possivel extrair o programa em %DESTINO%.
  echo  Feche janelas ou programas que estejam usando essa pasta e tente de novo.
  echo.
  pause
  exit /b 1
)
del "%ZIP%" >nul 2>&1
rem Pasta ja ligada ao GitHub (tentativa anterior): alinha o vinculo com a versao baixada
if exist "%PASTA%\.git" (
  git -C "%PASTA%" fetch -q origin main >nul 2>&1 && git -C "%PASTA%" reset -q origin/main >nul 2>&1
)
if not exist "%PASTA%\INSTALAR.bat" (
  echo.
  echo  ERRO: os arquivos do programa nao foram encontrados em %PASTA%.
  echo.
  pause
  exit /b 1
)

echo  [3/3] Iniciando a instalacao do sistema...
echo.
call "%PASTA%\INSTALAR.bat"
exit /b
