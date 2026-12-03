@echo off
chcp 65001 >nul
title CRM MARKTVISION - Redefinir senha do administrador
echo.
echo  ==== CRM MARKTVISION - Redefinir senha do administrador ====
echo.
set "PASTA="
if exist "%~dp0docker-compose.yml" set "PASTA=%~dp0"
if not defined PASTA if exist "C:\Marktvision\marktvision-leads-ia-main\docker-compose.yml" set "PASTA=C:\Marktvision\marktvision-leads-ia-main"
if not defined PASTA (
  echo  ERRO: pasta do programa nao encontrada em C:\Marktvision\marktvision-leads-ia-main
  echo.
  pause
  exit /b 1
)
cd /d "%PASTA%"
set "LOG=%PASTA%\diagnostico_login.txt"
echo  Pasta do programa: %PASTA%
echo.
echo  [1/4] Situacao dos servicos:
docker compose ps --format "table {{.Service}}\t{{.Status}}"
docker compose ps --format "{{.Service}} {{.Status}}" > "%LOG%" 2>&1
echo.
echo  [2/4] Usuarios cadastrados ANTES:
docker compose exec -T postgres psql -U mv_owner -d marktvision -c "select username, is_platform_admin as admin_geral, is_active as ativo from users order by created_at"
echo.
echo  Digite a NOVA senha do administrador (minimo 8 caracteres).
echo  Use apenas letras e numeros. Ela APARECE enquanto voce digita.
set /p "SENHA=  Nova senha: "
echo.
echo  [3/4] Liberando bloqueio por tentativas e gravando a senha...
docker compose exec -T postgres psql -U mv_owner -d marktvision -q -c "delete from login_attempts where username = 'admin'"
docker compose exec -T -e "ADMIN_USERNAME=admin" -e "ADMIN_PASSWORD=%SENHA%" app npm run --silent admin >> "%LOG%" 2>&1
type "%LOG%"
echo.
echo  [4/4] Usuarios cadastrados DEPOIS:
docker compose exec -T postgres psql -U mv_owner -d marktvision -c "select username, is_platform_admin as admin_geral, is_active as ativo from users order by created_at"
set "SENHA="
echo.
echo  Se apareceu "redefinida" ou "criado" acima: abra localhost:3000 e entre com
echo     Login: admin
echo     Senha: a que voce acabou de digitar
echo.
echo  Se nao deu certo: tire uma FOTO desta janela e envie.
echo.
pause
