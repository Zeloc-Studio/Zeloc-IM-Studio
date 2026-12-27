; Keep the standard NSIS pages and install logic. The hook supplies LabDeck's
; palette, text and branding to the pages rendered by Modern UI.
!define MUI_BGCOLOR "EDF0F1"
!define MUI_TEXTCOLOR "233037"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_INSTFILESPAGE_COLORS "D7E6ED 20262B"
!define MUI_WELCOMEPAGE_TITLE "$(LabDeckWelcome)"
!define MUI_WELCOMEPAGE_TEXT "$(LabDeckWelcomeBody)"
!define MUI_FINISHPAGE_TITLE "$(LabDeckReady)"
!define MUI_FINISHPAGE_TEXT "$(LabDeckReadyBody)"
!define MUI_CUSTOMFUNCTION_GUIINIT LabDeckInstallerFooter
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.LabDeckInstallerFooter

SetFont /LANG=1033 "Segoe UI" 9
SetFont /LANG=2052 "Microsoft YaHei UI" 9

LangString LabDeckWelcome 1033 "Set up Zeloc I&M Studio"
LangString LabDeckWelcomeBody 1033 "Install the instrument workbench and its offline simulation environment.$\r$\n$\r$\nSelect Next to continue."
LangString LabDeckReady 1033 "Zeloc I&M Studio is ready"
LangString LabDeckReadyBody 1033 "Launch the workbench to explore the simulated instruments."
LangString LabDeckWelcome 2052 "安装 Zeloc I&M Studio"
LangString LabDeckWelcomeBody 2052 "安装仪器工作台及随附的离线模拟环境。$\r$\n$\r$\n点击「下一步」继续。"
LangString LabDeckReady 2052 "Zeloc I&M Studio 安装完成"
LangString LabDeckReadyBody 2052 "打开工作台即可体验模拟仪器。"

!macro LabDeckInstallerFooter prefix
  Function ${prefix}LabDeckInstallerFooter
    SetCtlColors $mui.Branding.Text "C8D0D4" "20262B"
    SetCtlColors $mui.Branding.Background "" "20262B"
  FunctionEnd
!macroend

!insertmacro LabDeckInstallerFooter ""

Function un.LabDeckInstallerFooter
  !if /FileExists "$%LABDECK_UNINSTALL_UI%"
    ${un.GetParameters} $R3
    ${un.GetOptions} $R3 "/P" $R4
    ${If} ${Errors}
      ${un.GetOptions} $R3 "/UPDATE" $R4
    ${EndIf}
    ${If} ${Errors}
      ClearErrors
      InitPluginsDir
      File "/oname=$PLUGINSDIR\LabDeckUninstall.exe" "$%LABDECK_UNINSTALL_UI%"
      CopyFiles /SILENT "$INSTDIR\uninstall.exe" "$PLUGINSDIR"
      ${IfNot} ${Errors}
        StrCpy $R0 0
        ${un.GetOptions} $R3 "/DELETEAPPDATA" $R4
        ${IfNot} ${Errors}
          StrCpy $R0 1
        ${EndIf}
        HideWindow
        ClearErrors
        ExecWait '"$PLUGINSDIR\LabDeckUninstall.exe" "$INSTDIR" "$PLUGINSDIR\uninstall.exe" "$R0"' $R1
        ${IfNot} ${Errors}
        ${AndIf} $R1 = 0
          Quit
        ${EndIf}
      ${EndIf}
      ClearErrors
      BringToFront
    ${EndIf}
  !endif
  SetCtlColors $mui.Branding.Text "C8D0D4" "20262B"
  SetCtlColors $mui.Branding.Background "" "20262B"
FunctionEnd

; Tauri runs this section after checking/installing the WebView2 runtime.
!macro NSIS_HOOK_PREINSTALL
  !if /FileExists "$%LABDECK_OFFLINE_WEBVIEW%"
    Push $R0
    SetRegView 32
    ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
    ${If} $R0 == ""
    ${OrIf} $R0 == "0.0.0.0"
      ReadRegStr $R0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
    ${EndIf}
    SetRegView 64
    ${If} $R0 == ""
    ${OrIf} $R0 == "0.0.0.0"
      InitPluginsDir
      File "/oname=$PLUGINSDIR\MicrosoftEdgeWebView2RuntimeInstallerX64.exe" "$%LABDECK_OFFLINE_WEBVIEW%"
      ClearErrors
      ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebView2RuntimeInstallerX64.exe" /silent /install' $R0
      ${If} ${Errors}
      ${OrIf} $R0 != 0
        DetailPrint "WebView2: $R0"
        SetErrorLevel 1
        Abort
      ${EndIf}
    ${EndIf}
    Pop $R0
    ClearErrors
  !endif
  ${IfNot} ${Errors}
    Push $R0
    Push $R1
    ReadEnvStr $R0 "LABDECK_SETUP_STAGE"
    ${If} $R0 != ""
      FileOpen $R1 $R0 w
      ${IfNot} ${Errors}
        FileWrite $R1 "files"
        FileClose $R1
      ${EndIf}
    ${EndIf}
    ClearErrors
    Pop $R1
    Pop $R0
  ${EndIf}
!macroend

; Let the uninstaller's language loader skip the stock language prompt.
!macro NSIS_HOOK_POSTINSTALL
  !if /FileExists "$%LABDECK_UNINSTALL_UI%"
    WriteRegStr HKCU "${MANUPRODUCTKEY}" "Installer Language" "$LANGUAGE"
  !endif
  ; Retire only an old registration that points to this same installation.
  ReadRegStr $R0 SHCTX "${WINDOWSUNINSTKEY}\LabDeck" "InstallLocation"
  ${If} "${PRODUCTNAME}" == "Zeloc I&M Studio"
  ${AndIf} $R0 == '$\"$INSTDIR$\"'
    DeleteRegKey SHCTX "${WINDOWSUNINSTKEY}\LabDeck"
    !insertmacro ZelocRemoveOldShortcut "$DESKTOP\LabDeck.lnk"
    !insertmacro ZelocRemoveOldShortcut "$SMPROGRAMS\LabDeck.lnk"
    !insertmacro ZelocRemoveOldShortcut "$SMPROGRAMS\LabDeck\LabDeck.lnk"
    RMDir "$SMPROGRAMS\LabDeck"
  ${EndIf}
!macroend

!macro ZelocRemoveOldShortcut shortcut
  !insertmacro IsShortcutTarget "${shortcut}" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $R0
  ${If} $R0 = 1
    !insertmacro UnpinShortcut "${shortcut}"
    Delete "${shortcut}"
  ${EndIf}
!macroend

; Keep the portable profile on ordinary uninstall and during updates.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    RMDir /r "$INSTDIR\Data\WebView2"
    RMDir /r "$INSTDIR\Data\Temp"
    RMDir "$INSTDIR\Data"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
