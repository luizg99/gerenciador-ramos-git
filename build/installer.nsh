; Incluído automaticamente pelo electron-builder (nsis.include padrão).
; Troca a checagem "o app está aberto?" do instalador e do desinstalador: a padrão faz várias chamadas ao PowerShell
; (cerca de 1 s cada, ~7 s numa atualização mesmo com o app já fechado). Esta usa tasklist/taskkill (~0,3 s).
; Na atualização automática o app já foi fechado pelo script de atualização; aqui só sobra garantir.
!macro customCheckAppRunning
  StrCpy $R1 0
  ramosCheckLoop:
    nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
    Pop $R0
    ${if} $R0 == 0
      ${if} $R1 == 0
      ${andIfNot} ${isUpdated}
        MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK ramosStop
        Quit
      ${endIf}
      ramosStop:
      IntOp $R1 $R1 + 1
      ${if} $R1 > 20
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY ramosRetry
        Quit
        ramosRetry:
        StrCpy $R1 1
      ${endIf}
      ; Primeiro pede para fechar; a partir da 3ª volta, força.
      ${if} $R1 < 3
        nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
      ${else}
        nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
      ${endIf}
      Pop $R0
      Sleep 500
      Goto ramosCheckLoop
    ${endIf}
!macroend
